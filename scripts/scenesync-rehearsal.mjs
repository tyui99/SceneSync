// One isolated, short-lived room per browser page. No production config,
// Agora credentials, cloud calls, public tunnel or automatic media access.
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createSceneSyncHandler } from '../examples/server/scenesync.js';
import { ServiceError } from '../examples/server/errors.js';
import { prepareInk } from './rehearsal-ink.mjs';

delete process.env.SCENESYNC_PUBLIC_ORIGIN;
delete process.env.SCENESYNC_ENTRY_DIAGNOSTICS;
process.env.SCENESYNC_ENTRY = 'local';
const host = '127.0.0.1';
const rooms = new Map();
let lastActive = Date.now();
function roomFor(id, key) {
  const room = rooms.get(id);
  if (!room || room.token !== key) throw new ServiceError(404, 'SESSION_NOT_FOUND');
  return room;
}
function authorize(req) {
  const key = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
  const room = [...rooms.values()].find((r) => r.token === key);
  if (!room) return null;
  room.lastUse = Date.now();
  return key;
}
const service = {
  listSessionMetadata(key) {
    return [...rooms.values()].filter((r) => r.token === key).map((r) => r.meta);
  },
  getSessionMetadata(id, key) {
    return roomFor(id, key).meta;
  },
  authorizeSceneReader(id, key) {
    return roomFor(id, key).token;
  },
  createDirectorToken(id, key) {
    return { uid: 'desk', channel: roomFor(id, key).meta.channel };
  },
};
const scene = createSceneSyncHandler({ service, authorize, rehearsal: true });
const ink = await prepareInk();
function json(res, body, status = 200) {
  res
    .writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    .end(JSON.stringify(body));
}
const server = createServer(async (req, res) => {
  try {
    const origin = 'http://' + host + ':' + server.address().port;
    // Permit links into the landing page. The API, embedded desk and Ink
    // resources still require same-origin requests.
    const landing =
      req.method === 'GET' &&
      req.headers['sec-fetch-dest'] === 'document' &&
      req.headers['sec-fetch-mode'] === 'navigate' &&
      req.url.split('?')[0] === '/';
    if (
      req.headers.host !== host + ':' + server.address().port ||
      (req.headers.origin && req.headers.origin !== origin) ||
      (!landing &&
        req.headers['sec-fetch-site'] &&
        !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))
    ) {
      return res.writeHead(403).end();
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const path = new URL(req.url, origin).pathname;
    if (path === '/lab/room' && req.method === 'POST' && req.headers.origin === origin) {
      if (rooms.size >= 16) return json(res, { error: 'ROOM_LIMIT' }, 429);
      const id = randomUUID(),
        token = randomBytes(32).toString('base64url');
      lastActive = Date.now();
      rooms.set(id, {
        token,
        lastUse: Date.now(),
        meta: {
          sessionId: id,
          channel: id,
          rtcUid: 'visor',
          videoUid: 'visor',
          convoiRunning: false,
          rehearsal: true,
        },
      });
      return json(res, { id, token }, 201);
    }
    if (path === '/lab/room' && req.method === 'DELETE') {
      const key = authorize(req);
      for (const [id, room] of rooms) if (room.token === key) rooms.delete(id);
      return res.writeHead(204).end();
    }
    if (path.startsWith('/ink/')) {
      if (!(await ink(req, res)) && !res.headersSent) res.writeHead(404).end();
      return;
    }
    if (path === '/') req.url = '/scenesync/rehearsal.html';
    if (
      path === '/' ||
      (path.startsWith('/scenesync/') && !path.includes('/vendor/')) ||
      /^\/api\/scenesync\/(?:assistant\/[\w-]+|events|sessions(?:\/[\w-]+(?:\/(?:commands|tasks|production|mode|visual-sharing|reminder|hud-sync|director-token|video-decoded|frames(?:\/[\w-]+\/image)?))?)?)$/.test(
        path,
      )
    )
      return await scene.handle(req, res);
    res.writeHead(404).end();
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
setInterval(() => {
  for (const [id, r] of rooms) if (Date.now() - r.lastUse > 120000) rooms.delete(id);
  if (rooms.size) lastActive = Date.now();
  else if (process.argv.includes('--no-open') && Date.now() - lastActive > 30 * 60000) shutdown();
}, 30000).unref();
for (const port of [8794, 0]) {
  try {
    server.listen(port, host);
    await once(server, 'listening');
    break;
  } catch (error) {
    if (!port || error.code !== 'EADDRINUSE') throw error;
  }
}
const url =
  'http://' +
  host +
  ':' +
  server.address().port +
  '/' +
  (process.argv.includes('--stage') ? '?stage=1' : '');
console.log('SceneSync · 双端联演  ' + url);
console.log('只在本机运行。刷新开始新会话，按 Control + C 关闭。');
if (!process.argv.includes('--no-open') && process.platform === 'darwin') {
  execFile('open', ['-a', 'Google Chrome', url], (error) => {
    if (error) execFile('open', [url]);
  });
}
function shutdown() {
  scene.close();
  rooms.clear();
  server.close();
  server.closeAllConnections();
  process.exitCode = 0;
}
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, shutdown);
