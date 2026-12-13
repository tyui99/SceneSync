import { randomUUID } from 'node:crypto';
import agoraToken from 'agora-token';
import { agoraEndpoint, isAgoraUid } from '../../src/agora.js';
import { createWhipToken } from './token.js';
import { toolDefinitions } from '../../src/tool-schema.js';
import { createToolRelay, publicToolsURL } from './tools.js';
import { createLiveCaptions } from './live-captions.js';
import { ServiceError } from './errors.js';
import { sceneSyncModeInstructions } from './scenesync-prompt.js';
import { errorInfo } from './logging.js';
export { ServiceError } from './errors.js';

export function photoMimeType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return 'image/png';
  if (
    bytes.length >= 20 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.readUInt32LE(4) === bytes.length - 8 &&
    bytes.toString('latin1', 8, 12) === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('latin1', 12, 16))
  ) {
    const chunkSize = bytes.readUInt32LE(16);
    if (chunkSize > 0 && chunkSize + (chunkSize % 2) <= bytes.length - 20) return 'image/webp';
  }
  return null;
}

/** Allocate distinct string accounts for the client and the cloud agent. */
export function participantUids(id = randomUUID()) {
  const uid = `aiui-${id}`;
  const botUid = `agent-${id}`;
  if (typeof id !== 'string' || !id || !isAgoraUid(uid) || !isAgoraUid(botUid)) {
    throw new RangeError('Participant IDs must produce valid string accounts.');
  }
  return { uid, botUid };
}

/** Single-process reference store. Replace with durable storage and a scheduled reconciler when deploying. */
export function createSessionService({
  appId,
  certificate,
  baseURL,
  createAgent,
  createReaders,
  captionBrowser,
  toolsPublicURL,
  leaseMs = 90_000,
  maxDurationMs = 30 * 60_000,
  maxSessions = 20,
  keepMediaOnAgentFailure = false,
  tokenLifetime = 600,
  now = Date.now,
  log = () => {},
}) {
  if (typeof createAgent !== 'function') throw new TypeError('createAgent is required.');
  if (
    !Number.isFinite(leaseMs) ||
    leaseMs < 100 ||
    !Number.isFinite(maxDurationMs) ||
    maxDurationMs < leaseMs ||
    !Number.isInteger(maxSessions) ||
    maxSessions < 1
  )
    throw new TypeError('Invalid session limits.');
  // Validate at startup before accepting requests, using placeholder session identities.
  agoraEndpoint({ baseURL, channel: 'validation', uid: 'aiui-validation' });
  createWhipToken({
    appId,
    certificate,
    channel: 'validation',
    uid: 'aiui-validation',
    lifetime: tokenLifetime,
  });
  const records = new Map();
  const toolsRoot = publicToolsURL(toolsPublicURL);
  let closing = false;

  function lookup(id, owner, open = true) {
    const record = records.get(id);
    if (!record || record.owner !== owner) throw new ServiceError(404, 'SESSION_NOT_FOUND');
    if (open && (record.closing || record.expiresAt <= now() || record.deadline <= now())) {
      void stopRecord(record).catch(() => {});
      throw new ServiceError(410, 'SESSION_ENDED');
    }
    return record;
  }

  function lease(record) {
    return {
      expiresAt: record.expiresAt,
      renewAfterMs: Math.max(1, Math.floor((record.expiresAt - now()) / 3)),
    };
  }

  function token(record) {
    return createWhipToken({
      appId,
      certificate,
      channel: record.channel,
      uid: record.uid,
      lifetime: tokenLifetime,
      now: now(),
    });
  }

  function rtmToken(record) {
    const token = agoraToken.RtcTokenBuilder.buildTokenWithRtm(
      appId,
      certificate,
      record.channel,
      record.uid,
      agoraToken.RtcRole.PUBLISHER,
      tokenLifetime,
      tokenLifetime,
    );
    if (!token) throw new ServiceError(500, 'TOKEN_FAILED');
    return { token, tokenExpiresAt: now() + tokenLifetime * 1000 };
  }

  function stopRecord(record) {
    record.closing = true;
    record.tools?.close();
    record.readers = null;
    if (record.stopped) return Promise.resolve();
    if (record.stopPromise) return record.stopPromise;
    const captionsClosed = record.captions?.close().catch(() => {
      log('captions.close_failed', { sessionId: record.id });
    });
    record.stopPromise = Promise.resolve()
      .then(async () => {
        // A delayed start must finish before stopping its returned cloud resource.
        if (record.startPromise) {
          try {
            await record.startPromise;
          } catch {
            /* No confirmed start. */
          }
        }
        await record.stoppingAgent?.catch(() => {});
        if (record.agent) await record.agent.stop();
        record.stopped = true;
        record.closedAt = now();
        log('session.stopped', { sessionId: record.id, channel: record.channel });
      })
      .catch((error) => {
        log('session.stop_failed', { sessionId: record.id, ...errorInfo(error) });
        throw error;
      })
      .finally(async () => {
        await captionsClosed;
        record.stopPromise = null;
      });
    return record.stopPromise;
  }

  function browserToken(record, uid, maxSeconds) {
    const issuedAt = now();
    const lifetime = Math.min(maxSeconds, Math.ceil((record.deadline - issuedAt) / 1000));
    const token = agoraToken.RtcTokenBuilder.buildTokenWithUserAccount(
      appId,
      certificate,
      record.channel,
      uid,
      agoraToken.RtcRole.PUBLISHER,
      lifetime,
      lifetime,
    );
    if (!token) throw new ServiceError(500, 'TOKEN_FAILED');
    return {
      appId,
      channel: record.channel,
      uid,
      token,
      tokenExpiresAt: issuedAt + lifetime * 1000,
    };
  }

  // A missing history page or a network timeout alone does not mean a bot
  // vanished. Confirm the actual agent ID before offering a fresh start.
  function checkExited(record, agent, error) {
    if (
      !keepMediaOnAgentFailure ||
      !record.started ||
      record.closing ||
      record.agent !== agent ||
      error?.statusCode !== 404 ||
      !agent?.hasExited ||
      record.checkingExit ||
      (record.nextExitCheck ?? 0) > now()
    )
      return;
    record.checkingExit = true;
    record.nextExitCheck = now() + 15000;
    void agent
      .hasExited()
      .then((exited) => {
        if (!exited || record.closing || record.agent !== agent) return;
        record.started = false;
        record.readers = null;
        record.startPromise = null;
        record.agent = null;
        record.agentStartFailed = true;
        log('agent.exited', { sessionId: record.id });
      })
      .catch(() => {})
      .finally(() => {
        record.checkingExit = false;
      });
  }

  function metadata(record) {
    return {
      sessionId: record.id,
      channel: record.channel,
      convoiRunning: record.started === true,
      ...(record.started && record.readers && { sceneReaders: true }),
      ...(keepMediaOnAgentFailure &&
        !record.phone &&
        !record.agentOff &&
        !record.started &&
        !record.startPromise &&
        now() - record.createdAt >= 8_000 && { agentStartMissing: true }),
      ...(record.agentStartFailed && { agentStartFailed: true }),
      rtcUid: record.uid,
      videoUid: record.phone ? record.uid : `camera-${record.id}`,
      agentUid: record.botUid,
      ...(record.phone && { fieldDevice: 'phone' }),
    };
  }

  return {
    listSessionMetadata(owner) {
      const time = now();
      return [...records.values()]
        .filter(
          (record) =>
            record.owner === owner &&
            !record.closing &&
            record.expiresAt > time &&
            record.deadline > time,
        )
        .map(metadata);
    },

    getSessionMetadata(id, owner) {
      return metadata(lookup(id, owner));
    },

    createDirectorToken(id, owner, uid) {
      const record = lookup(id, owner);
      // A director renewal can only extend an account issued for this very session.
      record.directors ??= new Map();
      for (const [key, until] of record.directors) {
        if (until < now()) record.directors.delete(key);
      }
      if (uid === undefined) {
        if (record.directors.size >= 64) throw new ServiceError(429, 'DIRECTOR_LIMIT');
        uid = `director-${randomUUID()}`;
      } else if (!record.directors.has(uid)) {
        throw new ServiceError(409, 'DIRECTOR_EXPIRED');
      }
      const credentials = browserToken(record, uid, tokenLifetime);
      record.directors.set(uid, credentials.tokenExpiresAt + 90_000);
      return credentials;
    },

    createCameraToken(id, owner, bridge = false) {
      const record = lookup(id, owner);
      if (record.phone) throw new ServiceError(409, 'NOT_GLASSES_SESSION');
      const uid = `camera-${id}`;
      if (bridge) return browserToken(record, uid, tokenLifetime);
      return { baseURL, channel: record.channel, uid, ...token({ ...record, uid }) };
    },

    createFieldToken(id, owner) {
      const record = lookup(id, owner);
      if (!record.phone) throw new ServiceError(403, 'NOT_PHONE_SESSION');
      return browserToken(record, record.uid, tokenLifetime);
    },

    createSession(owner, { tools = [], captionMode, phone = false } = {}) {
      if (closing) throw new ServiceError(503, 'SERVER_STOPPING');
      if (captionMode !== undefined && captionMode !== 'relay')
        throw new ServiceError(400, 'INVALID_SESSION_OPTIONS');
      let definitions;
      try {
        definitions = toolDefinitions(tools);
      } catch {
        throw new ServiceError(400, 'INVALID_TOOLS');
      }
      if (definitions.length && !toolsRoot) throw new ServiceError(503, 'LOCAL_TOOLS_UNAVAILABLE');
      if (
        records.size >= maxSessions * 4 ||
        [...records.values()].filter((r) => !r.stopped).length >= maxSessions
      ) {
        throw new ServiceError(429, 'SESSION_LIMIT');
      }
      const id = randomUUID();
      const { uid, botUid } = participantUids(id);
      const record = {
        createdAt: now(),
        phone,
        id,
        owner,
        channel: `aiui-${id}`,
        uid,
        botUid,
        expiresAt: now() + leaseMs,
        deadline: now() + maxDurationMs,
        closing: false,
        stopped: false,
      };
      if (definitions.length)
        record.tools = createToolRelay({
          definitions,
          url: `${toolsRoot}/voice/sessions/${id}/tools/invoke`,
        });
      const rtm = {
        appId,
        channel: record.channel,
        userId: record.uid,
        agentUserId: record.botUid,
        ...rtmToken(record),
      };
      const whip = { baseURL, channel: record.channel, uid, ...token(record) };
      records.set(id, record);
      if (captionMode === 'relay' && captionBrowser) {
        record.captions = createLiveCaptions(
          captionBrowser,
          { ...rtm, token: () => rtmToken(lookup(id, owner)).token },
          (status) => log('captions.state', { sessionId: id, status }),
          (trial, source, sent) =>
            log('photo.luminance', { sessionId: id, ...trial, source, sent }),
        );
      }
      log('session.created', {
        sessionId: id,
        channel: record.channel,
        uid,
        botUid,
        expiresAt: record.expiresAt,
      });
      return {
        id,
        ...(record.tools ? { tools: true } : {}),
        ...(captionMode ? { captionMode: record.captions ? 'relay' : 'unavailable' } : {}),
        whip,
        rtm,
        lease: lease(record),
      };
    },

    async pauseAgent(id, owner) {
      const record = lookup(id, owner);
      if (record.stoppingAgent) return record.stoppingAgent;
      const pending = Promise.resolve().then(async () => {
        await record.startPromise?.catch(() => {});
        if (record.agent) await record.agent.stop();
        record.agent = record.readers = record.startPromise = null;
        record.started = record.agentStartFailed = false;
        record.agentOff = true;
      });
      record.stoppingAgent = pending;
      try {
        await pending;
      } finally {
        record.stoppingAgent = null;
      }
    },

    async startAgent(id, owner) {
      const record = lookup(id, owner);
      if (record.stoppingAgent) throw new ServiceError(409, 'AGENT_STOPPING');
      record.agentOff = false;
      if (!record.startPromise) {
        // Assign before invoking external code to make concurrent starts idempotent.
        record.startPromise = Promise.resolve().then(async () => {
          // Reconcile any ambiguous previous start before allocating another bot.
          if (record.agentStartFailed && record.agent) {
            await record.agent.stop();
            record.agent = null;
          }
          // Give the subscriber a chance to receive the opening words without blocking voice.
          if (record.captions)
            await record.captions.waitForGreeting(keepMediaOnAgentFailure ? 700 : 1500);
          if (record.closing || record.expiresAt <= now())
            throw new ServiceError(410, 'SESSION_ENDED');
          log('session.starting', { sessionId: id, channel: record.channel });
          // Keep the glasses' optional local-tool protocol independent of these
          // cloud readers. A relay-less client never polls for a tool to execute.
          record.readers = !record.tools && createReaders?.(id);
          const build = () =>
            createAgent({
              sessionId: id,
              channel: record.channel,
              uid: record.uid,
              botUid: record.botUid,
              maxDurationSeconds: Math.ceil(maxDurationMs / 1000),
              tools: record.tools?.cloudTools ?? record.readers?.cloudTools,
              sceneReaders: Boolean(record.readers),
            });
          record.agent = build();
          try {
            await record.agent.start();
          } catch (error) {
            // Only an explicit rejection permits another join. Ambiguous network
            // errors must retain the original handle for reconciliation.
            if (!record.readers || ![400, 422].includes(error?.statusCode) || record.closing)
              throw error;
            lookup(id, owner);
            log('agent.readers_rejected', { sessionId: id, status: error.statusCode });
            record.readers = null;
            record.agent = build();
            await record.agent.start();
          }
          record.started = true;
          record.agentStartFailed = false;
          log('session.started', { sessionId: id, channel: record.channel });
        });
      }
      const pending = record.startPromise;
      try {
        await pending;
      } catch (error) {
        log('session.start_failed', { sessionId: id, ...errorInfo(error) });
        if (keepMediaOnAgentFailure && !record.closing) {
          // Keep the original agent handle for cleanup, even on an ambiguous response.
          if (record.startPromise === pending) {
            record.agentStartFailed = true;
            record.startPromise = null;
          }
          if (error?.code === 'CLOUD_START_RECONCILIATION_PENDING')
            throw new ServiceError(409, 'AGENT_RECONCILING');
        } else void stopRecord(record).catch(() => {});
        throw new ServiceError(502, 'AGENT_START_FAILED');
      }
      if (record.closing) throw new ServiceError(410, 'SESSION_ENDED');
      return { agent: 'running' };
    },

    async applyAgentMode(id, owner, mode, context) {
      const record = lookup(id, owner);
      if (record.closing || record.expiresAt <= now()) throw new ServiceError(410, 'SESSION_ENDED');
      if (!record.started || !record.agent) throw new ServiceError(409, 'AGENT_NOT_STARTED');
      const agent = record.agent;
      try {
        await agent.updateSystemMessages([
          { role: 'system', content: sceneSyncModeInstructions(mode, context) },
        ]);
      } catch (error) {
        checkExited(record, agent, error);
        log('agent.mode_failed', { sessionId: id, mode, ...errorInfo(error) });
        throw new ServiceError(502, 'AGENT_MODE_FAILED');
      }
      log('agent.mode_applied', {
        sessionId: id,
        mode,
        slate: [context?.scene, context?.shot].filter(Boolean).join('/') || null,
        phase: context?.phase ?? null,
        openTasks: context?.tasks?.length ?? 0,
      });
      return { mode };
    },

    async speak(id, owner, text, options) {
      const record = lookup(id, owner);
      if (record.closing || record.expiresAt <= now()) throw new ServiceError(410, 'SESSION_ENDED');
      if (!record.started || !record.agent) throw new ServiceError(409, 'AGENT_NOT_STARTED');
      const agent = record.agent;
      try {
        await agent.speak(text, options);
      } catch (error) {
        checkExited(record, agent, error);
        log('agent.speak_failed', { sessionId: id, ...errorInfo(error) });
        throw new ServiceError(502, 'AGENT_SPEAK_FAILED');
      }
      log('agent.spoke', { sessionId: id, length: text.length });
      return { spoken: true };
    },

    async stopSession(id, owner) {
      const record = lookup(id, owner, false);
      try {
        await stopRecord(record);
      } catch {
        throw new ServiceError(502, 'AGENT_STOP_UNCONFIRMED');
      }
      return { stopped: true };
    },

    authorizeSceneReader(id, key) {
      const record = records.get(id);
      if (!record?.readers) throw new ServiceError(404, 'SESSION_NOT_FOUND');
      record.readers.authorize(key);
      lookup(id, record.owner);
      if (!record.startPromise) throw new ServiceError(409, 'AGENT_NOT_STARTED');
      return record.owner;
    },

    authorizeToolCall(id, authorization) {
      const record = records.get(id);
      if (!record?.tools) throw new ServiceError(404, 'SESSION_NOT_FOUND');
      record.tools.authorize(authorization);
      lookup(id, record.owner);
      if (!record.startPromise) throw new ServiceError(409, 'AGENT_NOT_STARTED');
      return record.tools;
    },

    nextToolCall(id, owner, signal) {
      const relay = lookup(id, owner).tools;
      if (!relay) throw new ServiceError(404, 'TOOLS_UNAVAILABLE');
      return relay.next(signal);
    },

    submitToolResult(id, owner, result) {
      const relay = lookup(id, owner).tools;
      if (!relay) throw new ServiceError(404, 'TOOLS_UNAVAILABLE');
      return relay.submit(result);
    },

    async getTranscripts(id, owner) {
      const record = lookup(id, owner);
      if (typeof record.agent?.getTranscripts !== 'function') {
        throw new ServiceError(501, 'TRANSCRIPTS_UNAVAILABLE');
      }
      const agent = record.agent;
      try {
        if (!record.transcriptPromise) {
          record.transcriptPromise = Promise.resolve()
            .then(() => agent.getTranscripts())
            .finally(() => {
              record.transcriptPromise = null;
            });
        }
        const transcripts = await record.transcriptPromise;
        lookup(id, owner);
        return { transcripts };
      } catch (error) {
        if (error instanceof ServiceError) throw error;
        checkExited(record, agent, error);
        throw new ServiceError(502, 'TRANSCRIPTS_UNAVAILABLE');
      }
    },

    async sendPhoto(id, owner, image, photoTrial) {
      const record = lookup(id, owner);
      if (
        photoTrial !== undefined &&
        !['1.0.9/before-call', '1.0.9/during-call', '1.0.10/ink-camera'].includes(photoTrial)
      )
        throw new ServiceError(400, 'INVALID_PHOTO_TRIAL');
      if (!record.captions) throw new ServiceError(404, 'PHOTOS_UNAVAILABLE');
      if (!record.started) throw new ServiceError(409, 'AGENT_NOT_STARTED');
      if (record.photoPending) throw new ServiceError(409, 'PHOTO_BUSY');
      if (
        typeof image !== 'string' ||
        !image ||
        image.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(image)
      )
        throw new ServiceError(400, 'INVALID_PHOTO');
      const buf = Buffer.from(image, 'base64');
      if (buf.length > 8 * 1024 * 1024) throw new ServiceError(413, 'BODY_TOO_LARGE');
      const type = photoMimeType(buf);
      if (!type) throw new ServiceError(400, 'INVALID_PHOTO');
      const trial = photoTrial === undefined ? null : { photoTrial, photoId: randomUUID() };
      record.photoPending = true;
      try {
        await record.captions.sendPhoto(image, type, trial);
        lookup(id, owner);
        log('photo.received', { sessionId: id, bytes: buf.length, ...trial });
        return { received: true };
      } finally {
        record.photoPending = false;
      }
    },

    observeLiveCaptions(id, owner, listener) {
      return lookup(id, owner).captions?.observe(listener);
    },

    async getLiveCaptions(id, owner, after, signal, compact = false) {
      const record = lookup(id, owner);
      if (!record.captions) throw new ServiceError(404, 'CAPTIONS_UNAVAILABLE');
      if (!Number.isSafeInteger(after) || after < 0)
        throw new ServiceError(400, 'INVALID_CAPTION_REVISION');
      // Return silent polls before the glasses' roughly five-second request timeout.
      const timeout = Math.min(3000, record.expiresAt - now(), record.deadline - now());
      const result = await record.captions.read(after, signal, timeout, compact);
      lookup(id, owner);
      return result;
    },

    renewSession(id, owner) {
      const record = lookup(id, owner);
      record.expiresAt = Math.min(now() + leaseMs, record.deadline);
      return { lease: lease(record) };
    },

    refreshToken(id, owner) {
      return token(lookup(id, owner));
    },

    refreshRtmToken(id, owner) {
      return rtmToken(lookup(id, owner));
    },

    async sweep() {
      const jobs = [];
      for (const [id, record] of records) {
        if (record.stopped && now() - record.closedAt >= leaseMs) records.delete(id);
        else if (
          !record.stopped &&
          (record.closing || record.expiresAt <= now() || record.deadline <= now())
        ) {
          jobs.push(stopRecord(record));
        }
      }
      return Promise.allSettled(jobs);
    },

    async close() {
      closing = true;
      const results = await Promise.allSettled([...records.values()].map(stopRecord));
      if (results.some((result) => result.status === 'rejected'))
        throw new ServiceError(502, 'AGENT_STOP_UNCONFIRMED');
    },
  };
}
