import { randomBytes } from 'node:crypto';
import qrcode from 'qrcode-generator';
import { readBody } from './http.js';
import { ServiceError } from './errors.js';
import { scenarios } from './scenesync-prompt.js';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const deny = (status, code) => {
  throw new ServiceError(status, code);
};

// Pairing creates a fresh session. A phone never receives the director credential,
// access to another session, or the right to create or confirm tasks.
export function createFieldGateway({ service, authorize, fieldAction, beginFrame, now }) {
  const invites = new Map();
  const devices = new Map();
  const attempts = new Map();

  function prune(map) {
    for (const [key, entry] of map) if (entry.expiresAt <= now()) map.delete(key);
  }

  async function invite(request) {
    const owner = await authorize(request);
    if (!owner) deny(401, 'UNAUTHORIZED');
    const { scenario = 'film' } = (await readBody(request)) ?? {};
    if (typeof scenario !== 'string' || !Object.hasOwn(scenarios, scenario))
      deny(400, 'INVALID_SCENARIO');
    prune(invites);
    if (invites.size >= 40) deny(429, 'INVITE_LIMIT');
    const code = [...randomBytes(10)].map((byte) => alphabet[byte & 31]).join('');
    const expiresAt = now() + 5 * 60_000;
    invites.set(code, { owner, scenario, expiresAt });
    const fieldOrigin = process.env.SCENESYNC_PUBLIC_ORIGIN || process.env.SCENESYNC_LAN_ORIGIN;
    let qr;
    if (fieldOrigin?.startsWith('https://')) {
      // Never send a pairing credential to a third-party QR service. Only
      // advertise the origin verified by the launcher, never the Host header.
      try {
        const link = new URL('/scenesync/field.html', fieldOrigin);
        link.hash = 'pair=' + code;
        const symbol = qrcode(0, 'M');
        symbol.addData(link.href);
        symbol.make();
        qr = symbol.createDataURL(6, 24);
      } catch {
        // The short code and existing manual pairing remain available.
      }
    }
    return {
      code,
      expiresAt,
      fieldOrigin,
      qr,
    };
  }

  async function pair(request) {
    const ip = request.socket.remoteAddress;
    prune(attempts);
    if (attempts.size >= 512 && !attempts.has(ip)) deny(429, 'PAIR_LIMIT');
    const bucket = attempts.get(ip) ?? { expiresAt: now() + 60_000, count: 0 };
    attempts.set(ip, bucket);
    if (++bucket.count > 20) deny(429, 'PAIR_LIMIT');
    const input = await readBody(request, 512);
    const code =
      typeof input?.code === 'string' ? input.code.toUpperCase().replace(/[\s-]/g, '') : '';
    prune(invites);
    const issued = invites.get(code);
    if (!issued) deny(401, 'INVALID_PAIR');
    invites.delete(code);
    const { owner, scenario } = issued;
    const { id, lease } = service.createSession(owner, { phone: true });
    try {
      const rtc = service.createFieldToken(id, owner);
      await fieldAction(id, owner, 'production', { action: 'scenario', scenario });
      const token = randomBytes(32).toString('base64url');
      devices.set(token, { id, owner, expiresAt: lease.expiresAt });
      return { sessionId: id, token, rtc, renewAfterMs: lease.renewAfterMs };
    } catch (error) {
      await service.stopSession(id, owner).catch(() => {});
      throw error;
    }
  }

  return async (request, operation) => {
    if (request.method !== 'POST' && !(operation === 'hud-sync' && request.method === 'GET'))
      deny(405, 'METHOD_NOT_ALLOWED');
    prune(devices);
    if (operation === 'invite') return invite(request);
    if (operation === 'join') return pair(request);
    const token = /^Bearer ([\w-]+)$/.exec(request.headers.authorization ?? '')?.[1];
    const device = devices.get(token);
    if (!device) deny(401, 'INVALID_DEVICE');
    const { id, owner } = device;
    const finishFrame = operation === 'frames' ? beginFrame(id, owner) : null;
    const body =
      request.method === 'GET'
        ? undefined
        : await (operation === 'frames'
            ? readBody(request, Math.ceil((8 * 1024 * 1024) / 3) * 4 + 512, 15_000)
            : readBody(request));
    if (devices.get(token) !== device) deny(401, 'INVALID_DEVICE');
    const meta = service.getSessionMetadata(id, owner);
    switch (operation) {
      case 'renew': {
        const { lease } = service.renewSession(id, owner);
        device.expiresAt = lease.expiresAt;
        return {
          renewAfterMs: lease.renewAfterMs,
          ...(body?.rtc === true && { rtc: service.createFieldToken(id, owner) }),
        };
      }
      case 'stop':
        devices.delete(token);
        return service.stopSession(id, owner);
      case 'start':
        return fieldAction(id, owner, operation);
      case 'hud-sync':
        return { ...fieldAction(id, owner, operation, body), convoiRunning: meta.convoiRunning };
      case 'tasks': {
        const task = body?.task;
        if (
          body?.action !== 'acknowledge' ||
          typeof task?.id !== 'string' ||
          !Number.isSafeInteger(task.revision)
        )
          deny(400, 'INVALID_TASK');
        return fieldAction(id, owner, operation, {
          action: 'acknowledge',
          task: { id: task.id, revision: task.revision },
        });
      }
      case 'frames': {
        if (body?.trigger !== 'phone_manual') deny(400, 'INVALID_FRAME');
        if (device.nextFrameAt > now()) deny(429, 'FRAME_RATE_LIMIT');
        const result = finishFrame(body);
        device.nextFrameAt = now() + 1500;
        return result;
      }
      default:
        deny(404, 'NOT_FOUND');
    }
  };
}
