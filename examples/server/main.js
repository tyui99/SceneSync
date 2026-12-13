import { createSceneReaders } from './scenesync-assistant.js';
import dns from 'node:dns';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createAgoraAgentFactory } from './agora.js';
import { bearerAuthorizer, createVoiceHandler, readBody } from './http.js';
import { createSessionService } from './sessions.js';
import { createDiagnosticLogger } from './logging.js';
import { createSceneSyncHandler } from './scenesync.js';
import { createSceneSyncVision } from './scenesync-vision.js';

// The venue network advertises IPv6 without a working route, and the default
// dual-stack attempt makes outbound speech calls time out.
dns.setDefaultResultOrder('ipv4first');

const log = createDiagnosticLogger();
const appId = process.env.AGORA_APP_ID;
const certificate = process.env.AGORA_APP_CERTIFICATE;
const area = process.env.AGORA_AREA || 'CN';
const profile =
  process.env.AGORA_AGENT_PROFILE ||
  (process.env.AGORA_PIPELINE_ID ? 'pipeline' : 'shenzhen-guide');
if (!['shenzhen-guide', 'pipeline'].includes(profile))
  throw new Error('Set AGORA_AGENT_PROFILE to shenzhen-guide or pipeline.');
const shenzhenGuide = profile !== 'pipeline';
const whipBaseURL =
  process.env.AGORA_WHIP_BASE_URL ||
  (area === 'CN' ? undefined : 'https://ap-webrtc-whip.ap.sd-rtn.com');
if (!whipBaseURL) throw new Error('Set AGORA_WHIP_BASE_URL to the enabled China WHIP endpoint.');
const createAgent = createAgoraAgentFactory({
  appId,
  certificate,
  pipelineId: process.env.AGORA_PIPELINE_ID,
  shenzhenGuide,
  area,
  enableRtm: shenzhenGuide,
  enableInterruption: true,
  asrLanguage: process.env.AGORA_ASR_LANGUAGE || undefined,
  log,
});
const captionBrowser = shenzhenGuide
  ? (await import('./caption-browser.js')).createCaptionBrowser({
      executablePath: process.env.CAPTION_CHROME_PATH,
    })
  : undefined;
const service = createSessionService({
  appId,
  certificate,
  createAgent,
  createReaders:
    shenzhenGuide && process.env.SCENESYNC_PROFILE === '1' ? createSceneReaders : undefined,
  captionBrowser,
  baseURL: whipBaseURL,
  keepMediaOnAgentFailure: process.env.SCENESYNC_PROFILE === '1',
  toolsPublicURL: process.env.VOICE_TOOLS_PUBLIC_URL,
  log,
});
const authorize = bearerAuthorizer(process.env.BACKEND_API_TOKEN);
const voice = createVoiceHandler({
  service,
  log,
  authorize,
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
});
const scenesync = createSceneSyncHandler({
  service,
  authorize,
  log,
  analyzeFrame: createSceneSyncVision(process.env),
});
// An optional TLS listener lets the glasses reach the laptop over the LAN,
// because the AIUI runtime only issues HTTPS requests.
const tlsCert = process.env.TLS_CERT_PATH;
const tlsKey = process.env.TLS_KEY_PATH;
const loginPath = '/api/scenesync/local-login';
let redeemDeskCode;

// Only the venue launcher installs the verifier. No HTTP endpoint issues codes.
export function enableLocalLogin(redeem) {
  redeemDeskCode = redeem;
}

async function localLogin(request, response) {
  const { headers, socket } = request;
  const host = '127.0.0.1:' + socket.localPort;
  const reply = (status, body = {}) => {
    if (response.destroyed || response.writableEnded) return;
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      Connection: 'close',
    });
    response.end(JSON.stringify(body));
  };
  if (
    request.method !== 'POST' ||
    socket.localAddress !== '127.0.0.1' ||
    socket.remoteAddress !== '127.0.0.1' ||
    socket.localPort !== Number(process.env.PORT) ||
    headers.host !== host ||
    request.headersDistinct.host?.length !== 1 ||
    headers.origin !== 'http://' + host ||
    (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') ||
    Object.keys(headers).some((name) =>
      /^(?:via$|forwarded$|x-forwarded|x-real-ip|x-original-|x-proxy-|ngrok-|cf-)/.test(name),
    )
  )
    return reply(403);
  try {
    const body = await readBody(request, 512, 3000);
    if (typeof body?.code !== 'string' || Object.keys(body).length !== 1) return reply(400);
    if (!redeemDeskCode(body.code)) return reply(401);
    reply(200, { token: process.env.BACKEND_API_TOKEN });
  } catch {
    reply(400);
  }
}

const handleRequest = (request, response) => {
  let path;
  try {
    path = new URL(request.url, 'http://server.invalid').pathname;
  } catch {
    response.writeHead(400).end();
    return;
  }
  if (path === loginPath) {
    response.writeHead(404).end();
    return;
  }
  void (scenesync.matches(path) ? scenesync.handle(request, response) : voice(request, response));
};
const server = createHttpServer((request, response) => {
  if (request.url === loginPath && redeemDeskCode) return void localLogin(request, response);
  handleRequest(request, response);
});
// Never point ngrok at the operator's listener. The shared public/LAN router
// has no login handler, even if a proxy rewrites Host, Origin or forwarding headers.
const upstreamServer =
  process.env.SCENESYNC_ENTRY === 'public' ? createHttpServer(handleRequest) : null;
const tlsServer =
  tlsCert && tlsKey
    ? createHttpsServer({ cert: readFileSync(tlsCert), key: readFileSync(tlsKey) }, handleRequest)
    : null;
for (const listener of [server, tlsServer, upstreamServer].filter(Boolean)) {
  listener.on('upgrade', scenesync.upgrade);
  listener.requestTimeout = 20_000;
  listener.headersTimeout = 10_000;
}
const sweeper = setInterval(() => {
  void service.sweep();
}, 10_000);
sweeper.unref();
server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1', () => {
  log('server.listening', {
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 8787),
    area,
    pipelineId: process.env.AGORA_PIPELINE_ID,
  });
});
upstreamServer?.listen(0, '127.0.0.1');
if (upstreamServer && captionBrowser?.warmup) {
  void captionBrowser.warmup().then((ok) => {
    if (!ok) log('captions.warmup_unavailable');
  });
}
if (tlsServer) {
  tlsServer.listen(
    Number(process.env.TLS_PORT || 8443),
    process.env.TLS_HOST || process.env.HOST || '0.0.0.0',
    () => {
      log('server.tls_listening', { port: Number(process.env.TLS_PORT || 8443) });
    },
  );
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    log('server.stopping', { signal });
    clearInterval(sweeper);
    scenesync.close();
    server.close();
    tlsServer?.close();
    upstreamServer?.close();
    const deadline = setTimeout(() => process.exit(1), 20_000);
    try {
      await service.close();
      await captionBrowser?.close();
      log('server.stopped');
      clearTimeout(deadline);
      process.exitCode = 0;
    } catch {
      console.error('Cloud cleanup is unconfirmed; reconcile active sessions before restarting.');
      process.exitCode = 1;
    }
  });
}

export { server, tlsServer, upstreamServer };
