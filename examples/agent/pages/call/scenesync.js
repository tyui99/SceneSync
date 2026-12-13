import { acquire, checkSignal } from '../../lib/agora-aiui/errors.js';
import { tunnelHeaders } from '../../lib/agora-aiui/http-backend.js';

export const SCENESYNC_FRAME_BYTES = 8 * 1024 * 1024;

// Backend URL and authorization come from the same configuration as the voice backend.
export function createSceneSyncClient({
  baseURL,
  fallbackURL,
  getActiveURL,
  authorization,
  fetch: fetcher = globalThis.fetch,
}) {
  const roots = [baseURL, fallbackURL]
    .filter((value) => typeof value === 'string' && value)
    .map((value) => new URL(value).href.replace(/\/$/, '') + '/api/scenesync/sessions');
  if (!roots.length) throw new TypeError('SceneSync needs a backend URL.');
  // A venue network can isolate devices; switch to the reachable address and stay there.
  let root = roots[0];
  let activeSession;

  async function send(auth, sessionId, operation, body, signal) {
    if (activeSession !== sessionId) {
      activeSession = sessionId;
      const selected = getActiveURL?.();
      const match =
        selected && new URL(selected).href.replace(/\/$/, '') + '/api/scenesync/sessions';
      if (roots.includes(match)) root = match;
    }
    const attempt = async (origin) => {
      const response = await acquire(
        fetcher(`${origin}/${encodeURIComponent(sessionId)}${operation}`, {
          method: body ? 'POST' : 'GET',
          headers: {
            Authorization: auth,
            Accept: 'application/json',
            ...tunnelHeaders(origin),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          redirect: 'error',
          credentials: 'omit',
          cache: 'no-store',
          signal,
        }),
        signal,
        undefined,
        (late) => late.body?.cancel(),
      );
      return { origin, response };
    };
    try {
      return await attempt(root);
    } catch (error) {
      const other = roots.find((origin) => origin !== root);
      if (!other || signal.aborted) throw error;
      // A lost response does not mean the photo or task receipt was lost.
      // Refresh via the other address before accepting another explicit tap.
      if (operation === '/frames' || operation === '/tasks') {
        root = other;
        throw error;
      }
      const response = await attempt(other);
      root = other;
      return response;
    }
  }

  async function request(sessionId, { operation = '', body, signal, timeout = 12000 } = {}) {
    if (typeof sessionId !== 'string' || !sessionId || sessionId === '.' || sessionId === '..')
      throw new TypeError('Invalid SceneSync session ID.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, timeout);
    try {
      checkSignal(controller.signal);
      const auth = await acquire(
        typeof authorization === 'function' ? authorization() : authorization,
        controller.signal,
      );
      checkSignal(controller.signal);
      if (typeof auth !== 'string' || !/^Bearer [^\s]+$/i.test(auth)) {
        throw new TypeError('Invalid SceneSync authorization.');
      }
      const { response, origin } = await send(auth, sessionId, operation, body, controller.signal);
      if (!response.ok) {
        const error = new Error('SceneSync request failed.');
        if (response.status === 409) {
          const details = await acquire(response.json(), controller.signal).catch(() => null);
          error.code = details?.error;
        } else void response.body?.cancel().catch(() => {});
        // The fixed-domain tunnel may briefly return an HTML 404 during reconnect.
        error.status =
          response.status === 404 &&
          !response.headers?.get?.('content-type')?.includes('application/json')
            ? 503
            : response.status;
        throw error;
      }
      const value = await acquire(response.json(), controller.signal);
      if (operation !== '/video-token') return value;
      // The same server that issued this one-use ticket handles its WebSocket.
      // Never follow a relay destination supplied by the response body.
      const backend = new URL(origin);
      const relayURL =
        backend.protocol === 'https:' ? `wss://${backend.host}/api/scenesync/video` : '';
      return { ...value, relayURL };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      controller.abort();
    }
  }

  return Object.freeze({
    getSnapshot({ sessionId, signal }) {
      return request(sessionId, { signal });
    },
    preview({ sessionId, data, revision, signal, sequence }) {
      return request(sessionId, {
        operation: '/video-preview',
        body: { data, revision, sequence },
        signal,
        timeout: 7500,
      });
    },
    power({ sessionId, enabled, signal }) {
      return request(sessionId, {
        operation: '/agent-power',
        body: { enabled },
        signal,
        timeout: 18000,
      });
    },
    videoToken({ sessionId, signal }) {
      return request(sessionId, { operation: '/video-token', body: {}, signal, timeout: 8000 });
    },
    async syncHud({ sessionId, commandIds = [], after, signal, playback, audioAck }) {
      const wait = !commandIds.length && Number.isSafeInteger(after) && after >= 0;
      const snapshot = await request(sessionId, {
        operation: '/hud-sync',
        ...(wait
          ? { body: { commandIds, after, waitMs: 1800, playback, audioAck } }
          : commandIds.length
            ? { body: { commandIds } }
            : {}),
        timeout: wait ? 6200 : 5000,
        signal,
      });
      if (
        snapshot?.sessionId !== sessionId ||
        typeof snapshot.visualSharing !== 'boolean' ||
        !Array.isArray(snapshot.tasks) ||
        !Array.isArray(snapshot.commands)
      )
        throw new Error('Invalid SceneSync HUD snapshot.');
      return snapshot;
    },
    async pushFrame({ sessionId, imageDataUrl, signal, task, sceneRevision }) {
      const { frame } = await request(sessionId, {
        operation: '/frames',
        body: {
          imageDataUrl,
          trigger: 'glasses_manual',
          sceneRevision,
          ...(task && { taskId: task.id, taskRevision: task.revision }),
        },
        signal,
        timeout: 30000,
      });
      if (!frame || typeof frame.id !== 'string') throw new Error('Invalid SceneSync frame.');
      return frame;
    },
    async acknowledgeTask({ sessionId, task, signal }) {
      const { id, revision } = task;
      if (typeof id !== 'string' || !id || !Number.isSafeInteger(revision))
        throw new TypeError('Invalid SceneSync task.');
      const response = await request(sessionId, {
        operation: '/tasks',
        body: { action: 'acknowledge', task: { id, revision } },
        signal,
      });
      if (
        response?.task?.id !== id ||
        !['acknowledged', 'confirmed'].includes(response.task.status) ||
        !Number.isSafeInteger(response.task.revision) ||
        response.task.revision < revision
      )
        throw new Error('Invalid SceneSync acknowledgement.');
      return response.task;
    },
  });
}
