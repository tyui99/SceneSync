import { createVideoRelay } from './scenesync-video.js';
import { createFieldGateway } from './scenesync-field.js';
import { randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ServiceError } from './errors.js';
import { readBody, waitForClient } from './http.js';
import {
  callbackOrigin,
  confirmedCount,
  entryDiagnostics,
  hasPhoto,
  matchesTaskPhoto,
  pendingTasks,
  readScene,
  reminderKind,
  reminderDue,
} from './scenesync-assistant.js';
import { photoMimeType } from './sessions.js';
import { scenarios } from './scenesync-prompt.js';
import { speechSampleRate, synthesize } from './tts.js';
import { transcriptSnapshot } from '../../src/transcripts.js';

const API = '/api/scenesync';
const WEB = '/scenesync';
const WEB_ROOT = fileURLToPath(new URL('./scenesync-web/', import.meta.url));
const MODES = new Set(['silent', 'collab', 'active', 'paused']);
const PHASES = ['preparation', 'adjustment', 'ready', 'rolling', 'review'];
// Each shooting phase carries a default assistance level; the director can override it.
const PHASE_AI = {
  preparation: 'collab',
  adjustment: 'collab',
  ready: 'active',
  rolling: 'silent',
  review: 'collab',
};
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_IMAGES_BYTES = 64 * 1024 * 1024;
const MAX_FRAMES = 8;
const MAX_ITEMS = 100;
const HUD_LEASE = 15_000;
const REMINDER_COOLDOWN = 30_000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function fail(status, code) {
  throw new ServiceError(status, code);
}

function object(value, keys, error) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    fail(400, error);
  return value;
}

function text(value, max, error) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(400, error);
  return value.trim();
}

function image(value) {
  if (typeof value !== 'string') fail(400, 'INVALID_FRAME');
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) fail(400, 'INVALID_FRAME');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > MAX_IMAGE) fail(413, 'BODY_TOO_LARGE');
  if (photoMimeType(bytes) !== match[1]) fail(400, 'INVALID_FRAME');
  return { bytes, mime: match[1] };
}

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function reply(response, status, body) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function staticFile(path, request, response, webRoot, rehearsal) {
  if (request.method !== 'GET' && request.method !== 'HEAD') fail(405, 'METHOD_NOT_ALLOWED');
  if (path === WEB) {
    response.writeHead(308, { ...headers, Location: `${WEB}/` });
    return response.end();
  }
  // Serve the exact SDK in the lockfile. A crowded venue should not require a separate CDN.
  if (path === WEB + '/vendor/agora-rtc.js') {
    const bytes = await readFile(new URL(import.meta.resolve('agora-rtc-sdk-ng')));
    response.writeHead(200, {
      ...headers,
      'Content-Type': MIME['.js'],
      'Content-Length': bytes.length,
    });
    return response.end(request.method === 'HEAD' ? undefined : bytes);
  }
  const name = path.slice(WEB.length + 1) || 'index.html';
  if (!/^(?:[\w-]+\/)*[\w.-]+$/.test(name)) fail(404, 'NOT_FOUND');
  if (!rehearsal && name.startsWith('rehearsal')) fail(404, 'NOT_FOUND');
  const mime = name === 'rtc-voice-check.pcm' ? 'audio/pcm' : MIME[extname(name)];
  if (!mime) fail(404, 'NOT_FOUND');
  let bytes;
  try {
    const root = await realpath(webRoot);
    const file = await realpath(`${root}${sep}${name}`);
    if (!file.startsWith(`${root}${sep}`)) fail(404, 'NOT_FOUND');
    bytes = await readFile(file);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES'].includes(error.code)) fail(404, 'NOT_FOUND');
    throw error;
  }
  response.writeHead(200, { ...headers, 'Content-Type': mime, 'Content-Length': bytes.length });
  response.end(request.method === 'HEAD' ? undefined : bytes);
}

/** In-memory business state attached to authenticated, leased voice sessions. */
export function createSceneSyncHandler({
  service,
  authorize,
  analyzeFrame,
  webRoot = WEB_ROOT,
  rehearsal = false,
  now = Date.now,
  log = () => {},
}) {
  const states = new Map();
  const streams = new Set();
  const video = createVideoRelay({
    now,
    allowed(id) {
      const state = states.get(id);
      if (!state?.visualSharing) return false;
      try {
        return service.getSessionMetadata(id, state.owner).fieldDevice !== 'phone';
      } catch {
        return false;
      }
    },
  });
  let imageBytes = 0;
  let lastHeartbeat = now();

  function entryStatus() {
    if (process.env.SCENESYNC_ENTRY === 'public') return callbackOrigin() ? 'verified' : 'checking';
    if (process.env.SCENESYNC_ENTRY === 'lan')
      return process.env.SCENESYNC_LAN_ORIGIN ? 'lan' : 'changed';
    return 'local';
  }

  function taskLookup(meta, state) {
    if (!meta.convoiRunning || state?.aiMode === 'paused') return 'off';
    return meta.sceneReaders && callbackOrigin() ? 'tool' : 'context';
  }

  function status(meta, state) {
    return {
      ...meta,
      glassesOnline: Boolean(
        state && state.hudSeenAt !== null && now() - state.hudSeenAt < HUD_LEASE,
      ),
      agentStartFailed: Boolean(
        meta.agentStartFailed || (meta.agentStartMissing && state?.hudSeenAt != null),
      ),
      entryStatus: entryStatus(),
      entryDiagnostics: entryDiagnostics(),
      hudSeenAt: state?.hudSeenAt ?? null,
      intercom: Boolean(state?.intercom),
      heardAgentAt: state?.heardAgentAt ?? null,
      audioFailedAt: state?.audioFailedAt ?? null,
      audioStage: state?.audioStage ?? null,
      heardDirectorAt: state?.heardDirectorAt ?? null,
      playback: state?.playback ?? null,
      playbackAt: state?.playbackAt ?? null,
      taskLookup: taskLookup(meta, state),
      rtcConnected: null,
    };
  }

  function getState(id, owner) {
    const meta = service.getSessionMetadata(id, owner);
    let state = states.get(id);
    if (!state) {
      state = {
        owner,
        aiMode: PHASE_AI.preparation,
        aiModeApplied: null,
        aiModeOverride: false,
        agentRevision: 0,
        agentQueue: Promise.resolve(),
        agentFailures: 0,
        retryAgentAt: 0,
        observation: null,
        // Older clients omit the scenario. Its implicit value is film.
        production: { scene: '', shot: '', take: 1, phase: 'preparation' },
        sceneRevision: 1,
        visualSharing: false,
        sharingRevision: 0,
        hudSeenAt: null,
        hudRevision: 0,
        hudWaiters: new Set(),
        reminded: new Map(),
        lastReminder: null,
        lookupCount: 0,
        lastLookup: null,
        notice: null,
        commands: [],
        tasks: [],
        images: new Map(),
        insights: [],
        transcript: [],
        transcriptPromise: null,
        nextTranscriptPoll: 0,
        transcriptFailures: 0,
        analysis: null,
      };
      state.unobserve = service.observeLiveCaptions?.(id, owner, () => {
        state.lastSpeechAt = now();
      });
      state.lastStatus = status(meta, state);
      states.set(id, state);
    }
    return { state, meta };
  }

  function snapshot(meta, state) {
    return {
      ...status(meta, state),
      lastLookup: state.lastLookup,
      lastReminder: state.lastReminder,
      reminded: Object.fromEntries(state.reminded),
      aiMode: state.aiMode,
      aiModeApplied: state.aiModeApplied,
      aiModeOverride: state.aiModeOverride,
      agentContextStatus: state.agentContextStatus,
      production: state.production,
      sceneRevision: state.sceneRevision,
      visualSharing: state.visualSharing,
      lastVideoDecodedAt: state.lastDecodedAt ?? null,
      lastPreviewUploadAt: state.previewAt ?? null,
      tasks: state.tasks,
      commands: state.commands,
      frames: state.visualSharing ? [...state.images.values()].map(({ frame }) => frame) : [],
      insights: state.visualSharing ? state.insights : [],
      transcript: state.transcript,
    };
  }

  function writeEvent(response, chunk) {
    // A disconnected or lagging client can reconnect to a fresh authoritative snapshot.
    if (response.destroyed || response.writableEnded) return;
    if (response.writableLength > 512 * 1024) response.destroy();
    else response.write(chunk);
  }

  function wakeHud(state) {
    state.hudRevision++;
    for (const finish of state.hudWaiters) finish();
  }

  function waitForHud(state, after, waitMs, signal) {
    if (signal.aborted || after !== state.hudRevision || !waitMs) return;
    if (state.hudWaiters.size >= 4) fail(429, 'HUD_LIMIT');
    return new Promise((resolve) => {
      const timer = setTimeout(finish, Math.min(waitMs, 2500));
      function finish() {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        state.hudWaiters.delete(finish);
        resolve();
      }
      state.hudWaiters.add(finish);
      signal.addEventListener('abort', finish, { once: true });
    });
  }

  const hudEvents = new Set([
    'task.updated',
    'production.updated',
    'agent.context',
    'visual-sharing.updated',
    'command.updated',
    'frame.created',
    'frame.updated',
  ]);
  function emit(sessionId, name, data = {}) {
    const state = states.get(sessionId);
    if (state && hudEvents.has(name)) wakeHud(state);
    const message = `event: ${name}\ndata: ${JSON.stringify({ ...data, sessionId })}\n\n`;
    for (const stream of streams) {
      if (stream.id === sessionId) writeEvent(stream.response, message);
    }
  }

  function updateStatus(meta, state) {
    const next = status(meta, state);
    if (
      next.intercom !== state.lastStatus.intercom ||
      next.playback !== state.lastStatus.playback ||
      next.glassesOnline !== state.lastStatus.glassesOnline ||
      next.taskLookup !== state.lastStatus.taskLookup ||
      next.hudSeenAt - (state.lastStatus.hudSeenAt ?? 0) >= 3600 ||
      next.entryDiagnostics?.checkedAt !== state.lastStatus.entryDiagnostics?.checkedAt ||
      next.entryStatus !== state.lastStatus.entryStatus ||
      next.agentStartFailed !== state.lastStatus.agentStartFailed ||
      next.convoiRunning !== state.lastStatus.convoiRunning
    ) {
      if (
        next.taskLookup !== state.lastStatus.taskLookup ||
        next.convoiRunning !== state.lastStatus.convoiRunning ||
        next.agentStartFailed !== state.lastStatus.agentStartFailed
      )
        wakeHud(state);
      const changeReaders =
        next.taskLookup !== state.lastStatus.taskLookup &&
        next.taskLookup !== 'off' &&
        state.lastStatus.taskLookup !== 'off';
      const lostAgent = state.lastStatus.convoiRunning && !next.convoiRunning;
      state.lastStatus = next;
      if (lostAgent) {
        state.agentRevision++;
        state.retryAgentAt = 0;
        contextStatus(meta.sessionId, state, 'waiting');
      }
      if (changeReaders) void refreshAgentContext(meta, state);
      emit(meta.sessionId, 'session.status', next);
    }
  }

  function dropImage(state, id) {
    imageBytes -= state.images.get(id).bytes.length;
    state.images.delete(id);
  }

  function dropState(id, state) {
    video.drop(id);
    state.analysis?.abort();
    state.talkWake?.();
    state.unobserve?.();
    wakeHud(state);
    for (const frameId of state.images.keys()) dropImage(state, frameId);
    states.delete(id);
    emit(id, 'session.ended');
    for (const stream of streams) {
      if (stream.id === id) stream.response.end();
    }
  }

  function pollTranscript(meta, state) {
    const { sessionId } = meta;
    if (!meta.convoiRunning || state.transcriptPromise || now() < state.nextTranscriptPoll) return;
    state.transcriptPromise = Promise.resolve()
      .then(() => service.getTranscripts(sessionId, state.owner))
      .then(({ transcripts }) => {
        if (states.get(sessionId) !== state) return;
        service.getSessionMetadata(sessionId, state.owner);
        const previous = new Map(state.transcript.map((line) => [line.id, JSON.stringify(line)]));
        state.transcript = transcriptSnapshot(transcripts);
        state.transcriptFailures = 0;
        for (const transcript of state.transcript) {
          if (previous.get(transcript.id) !== JSON.stringify(transcript)) {
            emit(sessionId, 'transcript.delta', { transcript });
          }
        }
      })
      .catch(() => {
        state.transcriptFailures = Math.min(3, state.transcriptFailures + 1);
      })
      .finally(() => {
        state.nextTranscriptPoll = now() + 4_000 * 2 ** state.transcriptFailures;
        state.transcriptPromise = null;
      });
  }

  function sweep() {
    const observed = new Set([...streams].map(({ id }) => id));
    for (const [id, state] of states) {
      try {
        const meta = service.getSessionMetadata(id, state.owner);
        // Retry a rejected update, or apply a choice made before the voice agent started.
        if (
          meta.convoiRunning &&
          (!state.agentContextStatus || ['waiting', 'failed'].includes(state.agentContextStatus)) &&
          now() >= state.retryAgentAt
        ) {
          void refreshAgentContext(meta, state);
        }
        if (state.intercom && now() - state.talkReadAt > 10000) state.intercom = false;
        if (state.talkQueue?.length && now() - state.talkQueue.at(-1).at > 1500)
          state.talkQueue.length = 0;
        updateStatus(meta, state);
        if (observed.has(id)) pollTranscript(meta, state);
        considerReminder(meta, state);
      } catch (error) {
        if (!(error instanceof ServiceError) || ![404, 410].includes(error.status)) throw error;
        dropState(id, state);
      }
    }
    if (now() - lastHeartbeat >= 15_000) {
      lastHeartbeat = now();
      for (const { response } of streams) writeEvent(response, ': heartbeat\n\n');
    }
  }

  const ticker = setInterval(() => {
    try {
      sweep();
    } catch (error) {
      log('scenesync.sweep_failed', { code: error.code ?? 'INTERNAL_ERROR' });
    }
  }, 2_000);
  ticker.unref();

  function events(id, owner, response) {
    const { state, meta } = getState(id, owner);
    if (streams.size >= 100) fail(429, 'STREAM_LIMIT');
    response.writeHead(200, {
      ...headers,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
    });
    const stream = { id, response };
    streams.add(stream);
    // Forward only fresh RTM text. The history poll is not time-aligned to media.
    const unobserve = service.observeLiveCaptions?.(id, owner, (line) => {
      writeEvent(
        response,
        'event: caption.live\ndata: ' + JSON.stringify({ sessionId: id, line }) + '\n\n',
      );
    });
    response.once('close', () => {
      unobserve?.();
      streams.delete(stream);
    });
    writeEvent(
      response,
      `event: session.state\ndata: ${JSON.stringify({ snapshot: snapshot(meta, state), sessionId: id })}\n\n`,
    );
    pollTranscript(meta, state);
  }

  function updateTask(id, state, body) {
    const error = 'INVALID_TASK';
    const { action, task: value } = object(body, ['action', 'task'], error);
    const input = object(
      value,
      ['id', 'title', 'sceneShot', 'revision', 'requiresPhoto', 'frameId'],
      error,
    );
    if (
      input.requiresPhoto !== undefined &&
      (action !== 'create' || typeof input.requiresPhoto !== 'boolean')
    )
      fail(400, error);
    if (
      input.frameId !== undefined &&
      (action !== 'confirm' || typeof input.frameId !== 'string' || !ID.test(input.frameId))
    )
      fail(400, error);
    const editable = action === 'create' || action === 'update';
    if (!editable && !['send', 'confirm', 'revoke', 'acknowledge'].includes(action))
      fail(400, error);
    if (input.id !== undefined && (typeof input.id !== 'string' || !ID.test(input.id)))
      fail(400, error);
    if (
      input.revision !== undefined &&
      (!Number.isSafeInteger(input.revision) || input.revision < 1)
    )
      fail(400, error);
    const index = state.tasks.findIndex((task) => task.id === input.id);
    const prior = state.tasks[index];
    if (action === 'create') {
      if (prior) fail(409, 'TASK_EXISTS');
      if (state.tasks.length >= MAX_ITEMS) fail(429, 'TASK_LIMIT');
    } else {
      if (!prior) fail(404, 'TASK_NOT_FOUND');
      if (input.revision !== undefined && input.revision !== prior.revision)
        fail(409, 'TASK_REVISION_CONFLICT');
    }

    let title = prior?.title;
    let sceneShot = prior?.sceneShot ?? '';
    let taskStatus = prior?.status ?? 'draft';
    let proof;
    if (editable) {
      if (prior?.status === 'revoked') fail(409, 'INVALID_TASK_TRANSITION');
      if (input.title !== undefined || !prior) title = text(input.title, 240, error);
      if (input.sceneShot !== undefined) {
        if (typeof input.sceneShot !== 'string' || input.sceneShot.length > 2_000) fail(400, error);
        sceneShot = input.sceneShot.trim();
      }
      // Receipts and approvals refer to the exact text and location the field saw.
      if (prior && prior.title === title && prior.sceneShot === sceneShot) return prior;
      if (prior) taskStatus = 'draft';
    } else {
      const transitions = {
        send: ['sent', ['draft']],
        confirm: ['confirmed', ['sent', 'acknowledged']],
        revoke: ['revoked', ['draft', 'sent', 'confirmed', 'acknowledged']],
        acknowledge: ['acknowledged', ['sent']],
      };
      const [next, allowed] = transitions[action];
      if (taskStatus === next || (action === 'acknowledge' && taskStatus === 'confirmed'))
        return prior;
      if (!allowed.includes(taskStatus)) fail(409, 'INVALID_TASK_TRANSITION');
      if (action === 'confirm' && prior.requiresPhoto) {
        proof = state.images.get(input.frameId)?.frame;
        if (!state.visualSharing || !matchesTaskPhoto(state, prior, proof))
          fail(409, 'TASK_PHOTO_REQUIRED');
      }
      taskStatus = next;
    }
    const task = {
      id: prior?.id ?? input.id ?? randomUUID(),
      title,
      sceneShot,
      sceneRevision: editable || action === 'send' ? state.sceneRevision : prior.sceneRevision,
      status: taskStatus,
      ...((prior?.requiresPhoto || input.requiresPhoto) && {
        requiresPhoto: true,
        frameId: proof?.id ?? null,
      }),
      revision: (prior?.revision ?? 0) + 1,
      updatedAt: now(),
    };
    // Only a receipt or approval continues this send. Edits and revocations
    // discard the timeline, and only the validated frame can supply proofAt.
    if (task.requiresPhoto && !editable && action !== 'revoke') {
      if (action === 'send') task.sentAt = task.updatedAt;
      else if (Number.isFinite(prior.sentAt)) task.sentAt = prior.sentAt;
      if (action === 'acknowledge') task.acknowledgedAt = task.updatedAt;
      if (proof) {
        if (Number.isFinite(prior.acknowledgedAt)) task.acknowledgedAt = prior.acknowledgedAt;
        task.proofAt = proof.createdAt;
        task.confirmedAt = task.updatedAt;
      }
    }
    if (prior) state.tasks[index] = task;
    else state.tasks.push(task);
    if (state.observation?.taskId === task.id) forgetObservation(state);
    if (prior?.status === 'acknowledged') {
      for (const saved of state.images.values()) {
        if (saved.candidate !== prior) continue;
        delete saved.candidate;
        delete saved.frame.attachable;
        if (state.visualSharing) emit(id, 'frame.updated', { frame: saved.frame });
      }
    }
    // Never deliver a stale paired instruction after the text was withdrawn
    // or edited. Preserve already received commands for the session log.
    if (!['sent', 'acknowledged'].includes(task.status)) {
      state.commands = state.commands.filter((c) => {
        if (c.taskId !== task.id || c.status !== 'queued') return true;
        emit(id, 'command.removed', { commandId: c.id });
        return false;
      });
    }
    emit(id, 'task.updated', { task });
    return task;
  }

  function currentNotice(state) {
    const notice = state.notice;
    if (!notice) return null;
    const task = state.tasks.find((t) => t.id === notice.taskId);
    if (
      now() - notice.createdAt >= 8000 ||
      task?.revision !== notice.revision ||
      (notice.source !== 'manual' && state.aiMode !== 'active') ||
      reminderKind(state, task) !== notice.kind
    ) {
      state.notice = null;
      return null;
    }
    const { id, text, createdAt } = notice;
    return { id, text, createdAt };
  }

  function recentlyOnline(state, time) {
    return state.hudSeenAt !== null && time - state.hudSeenAt <= 6000;
  }

  // The timer stays quiet during conversation. Starting a pre-flight check
  // is a separate work event and can surface an omission without a countdown.
  function considerReminder(meta, state, source = 'timer') {
    const time = now();
    if (state.aiMode !== 'active' || !recentlyOnline(state, time)) return;
    if (
      source === 'timer' &&
      (time - (state.lastReminder?.at ?? -Infinity) < REMINDER_COOLDOWN ||
        time - (state.lastSpeechAt ?? -Infinity) < 5000 ||
        time - (state.commands.at(-1)?.createdAt ?? -Infinity) < 7000)
    )
      return;
    const task = pendingTasks(state).find(
      (t) =>
        state.reminded.get(t.id) !== t.revision &&
        (source === 'timer' ? reminderDue(state, t, time) : reminderKind(state, t)),
    );
    if (task) return sendReminder(meta, state, task, source, time);
  }

  function manualReminder(meta, state, body) {
    const { id, revision } = object(body, ['id', 'revision'], 'INVALID_REMINDER');
    const task = state.tasks.find((t) => t.id === id);
    if (!task || task.revision !== revision || task.status !== 'sent')
      fail(409, 'TASK_REVISION_CONFLICT');
    if (!reminderKind(state, task)) fail(409, 'REMINDER_QUIET');
    const time = now();
    if (!recentlyOnline(state, time)) fail(409, 'REMINDER_OFFLINE');
    if (state.reminded.get(task.id) === task.revision) fail(409, 'ALREADY_REMINDED');
    return {
      lastReminder: sendReminder(meta, state, task, 'manual', time),
      reminded: Object.fromEntries(state.reminded),
    };
  }

  function sendReminder(meta, state, task, source, time) {
    const kind = reminderKind(state, task);
    const manual = source === 'manual';
    // Keep short task labels on the HUD. Only a manual nudge may speak one.
    const short = Array.from(
      task.title
        .replace(/^【画面[^】]*】/, '')
        .replace(/[<>\r\n]/g, ' ')
        .trim(),
    );
    const label = short.length <= 11 ? short.join('') : '';
    const liveGlasses =
      !rehearsal && !meta.fieldDevice && state.lastDecodedAt && time - state.lastDecodedAt < 5500;
    const prompt =
      kind === 'photo'
        ? liveGlasses
          ? '请回传照片，无法拍照时再停视频重试'
          : '请查看已签收任务并回传照片'
        : '请查看现场任务并签收';
    const text = !label
      ? prompt
      : kind === 'photo'
        ? '请回传「' + label + '」照片'
        : '请签收「' + label + '」';
    const id = meta.sessionId;
    // The HUD carries one revision. Resolving it must leave the other tasks
    // eligible for their own notice after the cooldown or an explicit nudge.
    state.reminded.set(task.id, task.revision);
    state.notice = {
      id: randomUUID(),
      taskId: task.id,
      revision: task.revision,
      kind,
      source,
      createdAt: time,
      text,
    };
    // Never enqueue a stale cloud utterance. An accepted request isn't proof
    // of playback. Keep the HUD notice available even when speech is busy.
    const prior = state.commands.at(-1);
    const busy =
      time - (state.lastSpeechAt ?? -Infinity) < 1300 ||
      (!manual && time - (state.lastReminder?.at ?? -Infinity) < REMINDER_COOLDOWN) ||
      (prior?.speakToGlasses && time - prior.createdAt < 7000);
    const speak =
      meta.convoiRunning &&
      !busy &&
      ['active', 'collab'].includes(state.aiModeApplied ?? state.lastAppliedMode);
    const last = (state.lastReminder = {
      at: time,
      kind,
      source,
      taskId: task.id,
      revision: task.revision,
      voice: speak ? 'requesting' : 'text',
    });
    const notify = () =>
      emit(id, 'assistant.updated', {
        lastReminder: last,
        reminded: Object.fromEntries(state.reminded),
      });
    wakeHud(state);
    notify();
    if (speak) {
      void service
        .speak(id, state.owner, manual ? text : prompt, { priority: 'IGNORE', interruptable: true })
        .then(
          () => {
            last.voice = 'requested';
          },
          () => {
            last.voice = 'text';
          },
        )
        .then(() => {
          if (states.get(id) === state && last === state.lastReminder) notify();
        });
    }
    return last;
  }

  function hudSync(meta, state, body) {
    if (body !== undefined) {
      const { commandIds } = object(
        body,
        ['commandIds', 'after', 'waitMs', 'playback', 'audioAck'],
        'INVALID_HUD_SYNC',
      );
      if (
        !Array.isArray(commandIds) ||
        commandIds.length > MAX_ITEMS ||
        commandIds.some((id) => typeof id !== 'string' || !ID.test(id))
      )
        fail(400, 'INVALID_HUD_SYNC');
      if (Number.isInteger(body.audioAck) && body.audioAck >= 0 && body.audioAck <= 255) {
        state.hudTalk = state.intercom = true;
        state.talkReadAt = now();
        if (body.audioAck & 1) state.heardDirectorAt = now();
        if (body.audioAck & 2) state.heardAgentAt = now();
        if (body.audioAck & 252) {
          state.audioFailedAt = now();
          state.audioStage = body.audioAck & 252;
        }
      }
      if (['muted', 'sound', 'quiet'].includes(body.playback)) {
        state.playback = body.playback;
        state.playbackAt = now();
      }
      const ids = new Set(commandIds);
      for (const command of state.commands) {
        if (command.status === 'queued' && ids.has(command.id)) {
          command.status = 'delivered';
          command.deliveredAt = now();
          emit(meta.sessionId, 'command.updated', { command });
        }
      }
    }
    state.hudSeenAt = now();
    updateStatus(meta, state);
    return {
      sessionId: meta.sessionId,
      hudRevision: state.hudRevision,
      sharingRevision: state.sharingRevision,
      parallelPreview: true,
      ...(state.hudTalk &&
        body?.audioAck !== undefined && {
          talkPackets: (state.talkQueue ?? []).splice(0).filter((p) => now() - p.at < 1400),
        }),
      assistantNotice: currentNotice(state),
      taskLookup: taskLookup(meta, state),
      agentStartFailed: state.lastStatus.agentStartFailed,
      aiMode: state.aiMode,
      aiModeApplied: state.aiModeApplied,
      aiModeOverride: state.aiModeOverride,
      agentContextStatus: state.agentContextStatus,
      convoiRunning: meta.convoiRunning,
      videoReceived: Boolean(
        state.visualSharing && state.lastDecodedAt && now() - state.lastDecodedAt < 5500,
      ),
      production: { scenario: 'film', ...state.production },
      sceneRevision: state.sceneRevision,
      visualSharing: state.visualSharing,
      tasks: state.tasks
        .filter((task) => task.status !== 'draft' && task.sceneRevision === state.sceneRevision)
        .map((task) =>
          task.status === 'acknowledged' && task.requiresPhoto
            ? { ...task, photoReceived: hasPhoto(state, task) }
            : task,
        ),
      commands: state.commands.filter((command) => command.status === 'queued'),
    };
  }

  function launchAnalysis(meta, state, frame, imageDataUrl) {
    if (!analyzeFrame || state.aiMode === 'paused') return;
    // Keep the latest frame's analysis and suppress stale results after privacy changes.
    state.analysis?.abort();
    const controller = new AbortController();
    state.analysis = controller;
    const { sessionId, channel } = meta;
    const task = state.tasks.find((item) => matchesTaskPhoto(state, item, frame));
    const scenario = state.production.scenario ?? 'film';
    const recent = latestInstruction(state);
    const recentCommand = !task && !recent?.taskId ? recent?.text : undefined;
    const aiMode = state.aiMode;
    void Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return;
        const result = await analyzeFrame({
          sessionId,
          channel,
          frame,
          imageDataUrl,
          signal: controller.signal,
          aiMode,
          task,
          scenario,
          recentCommand,
        });
        if (
          !result ||
          typeof result !== 'object' ||
          Array.isArray(result) ||
          controller.signal.aborted
        )
          return;
        if (
          !state.visualSharing ||
          state.aiMode === 'paused' ||
          state.sceneRevision !== frame.sceneRevision ||
          !state.images.has(frame.id)
        )
          return;
        if (frame.taskId && !state.tasks.some((item) => matchesTaskPhoto(state, item, frame)))
          return;
        const current = service.getSessionMetadata(sessionId, state.owner);
        const insight = {
          ...result,
          id: randomUUID(),
          frameId: frame.id,
          sceneRevision: frame.sceneRevision,
          createdAt: now(),
        };
        // The stored association is authoritative, including a manual attachment
        // made during an in-flight analysis. Model output never assigns a photo.
        delete insight.taskId;
        delete insight.taskRevision;
        if (frame.taskId)
          Object.assign(insight, { taskId: frame.taskId, taskRevision: frame.taskRevision });
        if (state.insights.length >= MAX_ITEMS) state.insights.shift();
        state.insights.push(insight);
        emit(sessionId, 'insight.created', { insight });
        if (typeof insight.summary === 'string' && insight.summary.trim()) {
          state.observation = {
            summary: insight.summary.trim().slice(0, 240),
            frameId: frame.id,
            taskId: frame.taskId,
            at: frame.createdAt,
          };
          void refreshAgentContext(current, state);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          log('scenesync.analysis_failed', { sessionId, code: error.code ?? 'INTERNAL_ERROR' });
      })
      .finally(() => {
        if (state.analysis === controller) state.analysis = null;
      });
  }

  function signedTasks(state) {
    return state.tasks.filter(
      (t) => t.status === 'acknowledged' && t.sceneRevision === state.sceneRevision,
    );
  }

  function clearPhotoRequests(id, state, frame) {
    if (!frame.taskId) return;
    state.commands = state.commands.filter((command) => {
      if (
        !command.requestFrame ||
        command.status !== 'queued' ||
        command.taskId !== frame.taskId ||
        command.taskRevision !== frame.taskRevision
      )
        return true;
      emit(id, 'command.removed', { commandId: command.id });
      return false;
    });
  }

  function photoTask(state, taskId, taskRevision) {
    if (
      typeof taskId !== 'string' ||
      !ID.test(taskId) ||
      !Number.isSafeInteger(taskRevision) ||
      taskRevision < 1
    )
      fail(400, 'INVALID_TASK');
    const task = state.tasks.find((t) => t.id === taskId);
    if (
      task?.revision !== taskRevision ||
      task.status !== 'acknowledged' ||
      task.sceneRevision !== state.sceneRevision
    )
      fail(409, 'TASK_REVISION_CONFLICT');
    return task;
  }

  function attachPhoto(meta, state, body) {
    const { task: value } = object(body, ['action', 'task'], 'INVALID_TASK');
    const { id, revision, frameId } = object(value, ['id', 'revision', 'frameId'], 'INVALID_TASK');
    if (typeof frameId !== 'string' || !ID.test(frameId)) fail(400, 'INVALID_FRAME');
    if (!state.visualSharing) fail(409, 'VISUAL_SHARING_DISABLED');
    const task = photoTask(state, id, revision);
    const saved = state.images.get(frameId);
    const frame = saved?.frame;
    if (matchesTaskPhoto(state, task, frame)) return { task, frame };
    // Legacy clients supply no reference. Accept an explicit director choice
    // only if the same task was the sole candidate at upload and still is.
    if (
      !frame?.attachable ||
      frame.taskId ||
      frame.sceneRevision !== state.sceneRevision ||
      saved.candidate !== task ||
      signedTasks(state).length !== 1
    )
      fail(409, 'PHOTO_ATTACH_CONFLICT');
    delete saved.candidate;
    delete frame.attachable;
    const link = { taskId: id, taskRevision: revision };
    Object.assign(frame, link);
    clearPhotoRequests(meta.sessionId, state, frame);
    emit(meta.sessionId, 'frame.updated', { frame });
    const insight = state.insights.find((item) => item.frameId === frameId);
    if (insight) {
      Object.assign(insight, link);
      emit(meta.sessionId, 'insight.created', { insight });
    }
    if (state.observation?.frameId === frameId) {
      state.observation.taskId = id;
      void refreshAgentContext(meta, state);
    }
    return { task, frame };
  }

  // Record eligibility before reading a potentially slow image body. A stale
  // upload must not inherit a new scene, a new permission or a later receipt.
  function beginFrame(id, owner) {
    const { state } = getState(id, owner);
    if (!state.visualSharing) fail(409, 'VISUAL_SHARING_DISABLED');
    const { sceneRevision, sharingRevision } = state;
    const signed = signedTasks(state);
    return (body) => {
      const current = getState(id, owner);
      if (state !== current.state || state.sceneRevision !== sceneRevision)
        fail(409, 'SCENE_CHANGED');
      if (!state.visualSharing || state.sharingRevision !== sharingRevision)
        fail(409, 'VISUAL_SHARING_DISABLED');
      return { frame: storeFrame(current.meta, state, body, signed) };
    };
  }

  function storeFrame(meta, state, body, signed) {
    const { imageDataUrl, trigger, taskId, taskRevision, sceneRevision } = object(
      body,
      ['imageDataUrl', 'trigger', 'taskId', 'taskRevision', 'sceneRevision'],
      'INVALID_FRAME',
    );
    if (
      !['glasses_manual', 'phone_manual'].includes(trigger) &&
      !(rehearsal && trigger === 'ink_screen')
    )
      fail(400, 'INVALID_FRAME');
    if (!state.visualSharing) fail(409, 'VISUAL_SHARING_DISABLED');
    if (sceneRevision !== undefined && sceneRevision !== state.sceneRevision)
      fail(409, 'SCENE_CHANGED');
    const linked = taskId !== undefined || taskRevision !== undefined;
    if (linked && !signed.includes(photoTask(state, taskId, taskRevision)))
      fail(409, 'TASK_REVISION_CONFLICT');
    const candidate = signed[0];
    const attachable =
      !linked &&
      sceneRevision === undefined &&
      signed.length === 1 &&
      candidate.requiresPhoto &&
      signedTasks(state).length === 1 &&
      state.tasks.includes(candidate);
    const payload = image(imageDataUrl);
    // Preserve the most recent evidence for every task awaiting human review.
    // If all slots are awaiting review, report capacity rather than losing proof.
    let oldest;
    if (state.images.size >= MAX_FRAMES) {
      const frames = [...state.images.values()].map((item) => item.frame);
      const reserved = new Set(
        signedTasks(state)
          .filter((task) => task.requiresPhoto && task.id !== taskId)
          .map((task) => frames.findLast((frame) => matchesTaskPhoto(state, task, frame))),
      );
      oldest = frames.find((frame) => !reserved.has(frame))?.id;
      if (!oldest) fail(429, 'FRAME_STORAGE_LIMIT');
    }
    const reclaimed = oldest ? state.images.get(oldest).bytes.length : 0;
    if (imageBytes + payload.bytes.length - reclaimed > MAX_IMAGES_BYTES)
      fail(429, 'FRAME_STORAGE_LIMIT');
    if (oldest) {
      dropImage(state, oldest);
      emit(meta.sessionId, 'frame.removed', { frameId: oldest });
    }
    const id = randomUUID();
    const frame = {
      id,
      trigger,
      sceneRevision: state.sceneRevision,
      ...(linked && { taskId, taskRevision }),
      ...(attachable && { attachable: true }),
      createdAt: now(),
      imageUrl: `${API}/sessions/${meta.sessionId}/frames/${id}/image`,
    };
    state.images.set(id, { ...payload, frame, ...(attachable && { candidate }) });
    imageBytes += payload.bytes.length;
    clearPhotoRequests(meta.sessionId, state, frame);
    emit(meta.sessionId, 'frame.created', { frame });
    if (state.observation) {
      state.observation = null;
      void refreshAgentContext(meta, state);
    }
    launchAnalysis(meta, state, frame, imageDataUrl);
    return frame;
  }

  function latestInstruction(state) {
    // A request to take a photo must not displace the actual work instruction.
    return state.commands.findLast(
      (item) =>
        item.sceneRevision === state.sceneRevision &&
        !item.requestFrame &&
        (item.taskId
          ? state.tasks.some(
              (t) =>
                t.id === item.taskId &&
                t.title === item.text &&
                ['sent', 'acknowledged'].includes(t.status),
            )
          : !state.tasks.some(
              (t) => t.title === item.text && ['confirmed', 'revoked', 'draft'].includes(t.status),
            )),
    );
  }

  function agentContext(state) {
    const pending = pendingTasks(state);
    const recent = latestInstruction(state);
    const command = recent?.taskId ? undefined : recent;
    const observation = state.visualSharing && state.aiMode !== 'paused' && state.observation;
    return {
      ...state.production,
      sharing: state.visualSharing,
      tasks: pending.slice(0, 5).map(({ title, status, sceneShot, requiresPhoto }) => ({
        requiresPhoto: Boolean(requiresPhoto),
        title,
        status,
        sceneShot: sceneShot.slice(0, 80),
      })),
      openCount: pending.length,
      sentCount: pending.filter((t) => t.status === 'sent').length,
      confirmedCount: confirmedCount(state),
      recentCommand: command?.text,
      observation: observation
        ? {
            描述: observation.summary,
            所属任务: observation.taskId
              ? pending.find((t) => t.id === observation.taskId)?.title
              : '普通现场照片，未关联任务',
            回传早于最近指令: command ? observation.at < command.createdAt : undefined,
          }
        : undefined,
    };
  }

  function forgetObservation(state) {
    state.analysis?.abort();
    state.observation = null;
  }

  function contextStatus(id, state, status) {
    state.agentContextStatus = status;
    state.aiModeApplied = status === 'applied' ? state.aiMode : null;
    if (status === 'applied' || status === 'waiting' || ['silent', 'paused'].includes(state.aiMode))
      state.lastAppliedMode = state.aiModeApplied;
    const mode = { aiMode: state.aiMode, aiModeApplied: state.aiModeApplied };
    emit(id, 'agent.context', {
      ...mode,
      aiModeOverride: state.aiModeOverride,
      agentContextStatus: status,
    });
    if (status !== 'pending') emit(id, 'mode.updated', mode);
  }

  // ConvoAI updates replace the whole system message. Serialize per session and
  // skip stale requests so a late response cannot restore a previous observation.
  function refreshAgentContext(meta, state) {
    const id = meta.sessionId;
    const revision = ++state.agentRevision;
    const current = () => states.get(id) === state && revision === state.agentRevision;
    if (!meta.convoiRunning) {
      contextStatus(id, state, 'waiting');
      return Promise.resolve();
    }
    contextStatus(id, state, 'pending');
    const update = state.agentQueue.then(async () => {
      if (!current()) return;
      const mode = state.aiMode;
      try {
        await service.applyAgentMode(id, state.owner, mode, {
          ...agentContext(state),
          sceneReaders: taskLookup(meta, state) === 'tool',
        });
      } catch (error) {
        if (!current()) return;
        if (error.code === 'AGENT_NOT_STARTED') {
          contextStatus(id, state, 'waiting');
          return;
        }
        state.retryAgentAt = now() + 2_000 * 2 ** Math.min(state.agentFailures++, 4);
        contextStatus(id, state, 'failed');
        log('scenesync.mode_unapplied', {
          sessionId: id,
          mode,
          code: error.code ?? 'AGENT_MODE_FAILED',
        });
        throw error instanceof ServiceError ? error : new ServiceError(502, 'AGENT_MODE_FAILED');
      }
      if (current()) {
        state.agentFailures = 0;
        state.retryAgentAt = 0;
        contextStatus(id, state, 'applied');
      }
    });
    // Manual mode changes report failure via HTTP, background updates via SSE.
    state.agentQueue = update.catch(() => {});
    return update;
  }

  function readiness(state) {
    const open = state.tasks.filter((task) =>
      ['draft', 'sent', 'acknowledged'].includes(task.status),
    );
    return {
      ready: !open.length && confirmedCount(state) > 0,
      open: open.length,
      unconfirmed: open.map(({ id, title, status }) => ({ id, title, status })),
      frames: state.visualSharing
        ? [...state.images.values()].filter(
            ({ frame }) => frame.sceneRevision === state.sceneRevision,
          ).length
        : 0,
      visualSharing: state.visualSharing,
    };
  }

  async function updateProduction(meta, state, body) {
    const error = 'INVALID_PRODUCTION';
    const { action, scene, shot, take, phase, scenario, sceneRevision } = object(
      body,
      ['action', 'scene', 'shot', 'take', 'phase', 'scenario', 'sceneRevision'],
      error,
    );
    if (sceneRevision !== undefined && sceneRevision !== state.sceneRevision)
      fail(409, 'SCENE_CHANGED');
    if (action === 'check') {
      return { snapshot: snapshot(meta, state), readiness: readiness(state) };
    }
    const next = { ...state.production };
    if (action === 'scenario') {
      if (typeof scenario !== 'string' || !Object.hasOwn(scenarios, scenario)) fail(400, error);
      next.scenario = scenario;
    } else if (action === 'shot') {
      if (scene !== undefined) {
        if (typeof scene !== 'string' || scene.length > 80) fail(400, error);
        next.scene = scene.trim();
      }
      if (shot !== undefined) {
        if (typeof shot !== 'string' || shot.length > 80) fail(400, error);
        next.shot = shot.trim();
      }
      if (take !== undefined) {
        if (!Number.isSafeInteger(take) || take < 1 || take > 9_999) fail(400, error);
        next.take = take;
      }
    } else if (action === 'phase' && PHASES.includes(phase)) {
      // The quick action and the phase tab use the same atomic server check.
      // A new draft can arrive between a previous preflight and this request.
      if (phase === 'rolling' && !readiness(state).ready) fail(409, 'TASKS_NOT_READY');
      next.phase = phase;
      if (!state.aiModeOverride) state.aiMode = PHASE_AI[phase];
    } else {
      fail(400, error);
    }
    const changed =
      (next.scenario ?? 'film') !== (state.production.scenario ?? 'film') ||
      ['scene', 'shot', 'take'].some((key) => next[key] !== state.production[key]);
    if (changed) {
      if (pendingTasks(state).length) fail(409, 'SCENE_TASKS_OPEN');
      // Keep history for the director. Even a return to the same slate starts
      // fresh: no queued instruction, old photo or confirmation carries over.
      state.sceneRevision++;
      next.phase = 'preparation';
      if (!state.aiModeOverride) state.aiMode = PHASE_AI.preparation;
      forgetObservation(state);
      state.notice = state.lastLookup = state.lastReminder = null;
      state.reminded.clear();
      state.commands = state.commands.filter((command) => {
        if (command.status !== 'queued') return true;
        emit(meta.sessionId, 'command.removed', { commandId: command.id });
        return false;
      });
      emit(meta.sessionId, 'assistant.updated', {
        lastLookup: null,
        lastReminder: null,
        reminded: {},
      });
    }
    const enteringCheck = next.phase === 'ready' && state.production.phase !== 'ready';
    state.production = next;
    emit(meta.sessionId, 'production.updated', {
      production: next,
      sceneRevision: state.sceneRevision,
    });
    const reminder = enteringCheck ? considerReminder(meta, state, 'phase') : undefined;
    // A skipped reminder should tell the desk what to do, not start a wait.
    let checkHint;
    if (enteringCheck && !reminder) {
      const open = pendingTasks(state);
      if (!open.length) checkHint = 'none';
      else if (state.aiMode !== 'active') checkHint = 'mode';
      else if (!recentlyOnline(state, now())) checkHint = 'offline';
      else if (open.some((t) => reminderKind(state, t))) checkHint = 'reminded';
      else if (!state.visualSharing && open.some((t) => t.requiresPhoto)) checkHint = 'sharing';
      else checkHint = 'review';
    }
    // A rejected agent update must not undo the operator's change.
    void refreshAgentContext(meta, state);
    return {
      snapshot: snapshot(meta, state),
      ...(reminder && { reminder }),
      ...(checkHint && { checkHint }),
    };
  }

  function mutate(meta, state, action, body) {
    const id = meta.sessionId;
    switch (action) {
      case 'mode': {
        const { mode } = object(body, ['mode'], 'INVALID_MODE');
        if (mode !== 'auto' && !MODES.has(mode)) fail(400, 'INVALID_MODE');
        state.aiModeOverride = mode !== 'auto';
        state.aiMode = state.aiModeOverride ? mode : PHASE_AI[state.production.phase];
        if (state.aiMode === 'paused') forgetObservation(state);
        return refreshAgentContext(meta, state).then(() => ({ snapshot: snapshot(meta, state) }));
      }
      case 'visual-sharing': {
        const { enabled } = object(body, ['enabled'], 'INVALID_VISUAL_SHARING');
        if (typeof enabled !== 'boolean') fail(400, 'INVALID_VISUAL_SHARING');
        if (enabled !== state.visualSharing) {
          state.sharingRevision++;
          state.previewSequence = state.previewAt = null;
        }
        state.visualSharing = enabled;
        if (!enabled) {
          video.drop(id);
          state.lastDecodedAt = null;
          forgetObservation(state);
        }
        void refreshAgentContext(meta, state);
        const updated = snapshot(meta, state);
        emit(id, 'visual-sharing.updated', {
          visualSharing: enabled,
          frames: updated.frames,
          insights: updated.insights,
        });
        return { snapshot: updated };
      }
      case 'commands': {
        const error = 'INVALID_COMMAND';
        const input = object(
          body,
          ['text', 'requestFrame', 'speakToGlasses', 'taskId', 'taskRevision'],
          error,
        );
        if (input.taskRevision !== undefined && input.taskId === undefined) fail(400, error);
        if (input.taskId !== undefined && input.requestFrame) {
          photoTask(state, input.taskId, input.taskRevision);
          if (!state.visualSharing) fail(409, 'VISUAL_SHARING_DISABLED');
        } else if (
          input.taskId !== undefined &&
          !state.tasks.some(
            (t) =>
              t.id === input.taskId &&
              (input.taskRevision === undefined || t.revision === input.taskRevision) &&
              t.title === input.text &&
              ['sent', 'acknowledged'].includes(t.status),
          )
        )
          fail(409, 'TASK_REVISION_CONFLICT');
        const command = {
          id: randomUUID(),
          text: text(input.text, 500, error),
          sceneRevision: state.sceneRevision,
          ...(input.taskId && { taskId: input.taskId }),
          ...(input.taskRevision !== undefined && { taskRevision: input.taskRevision }),
          requestFrame: input.requestFrame ?? false,
          speakToGlasses: input.speakToGlasses ?? false,
          status: 'queued',
          createdAt: now(),
        };
        if (
          ['requestFrame', 'speakToGlasses'].some(
            (key) => Object.hasOwn(input, key) && typeof input[key] !== 'boolean',
          )
        )
          fail(400, error);
        if (state.commands.length >= MAX_ITEMS) {
          const index = state.commands.findIndex((item) => item.status === 'delivered');
          if (index < 0) fail(429, 'COMMAND_LIMIT');
          const [removed] = state.commands.splice(index, 1);
          emit(id, 'command.removed', { commandId: removed.id });
        }
        const relay =
          command.speakToGlasses &&
          meta.convoiRunning &&
          state.aiMode !== 'paused' &&
          state.aiMode !== 'silent' &&
          state.production.phase !== 'rolling' &&
          recentlyOnline(state, now());
        if (command.speakToGlasses) command.speech = relay ? 'requesting' : 'text';
        state.commands.push(command);
        emit(id, 'command.updated', { command });
        if (relay) {
          const message = '导演提醒，' + command.text + (command.taskId ? ' 请签收。' : '');
          return service
            .speak(id, state.owner, message, { priority: 'INTERRUPT', interruptable: true })
            .then(
              () => {
                command.speech = 'requested';
              },
              () => {
                command.speech = 'text';
              },
            )
            .then(() => {
              if (states.get(id) === state && state.commands.includes(command))
                emit(id, 'command.updated', { command });
              return { command };
            });
        }
        if (!command.requestFrame && !command.taskId) void refreshAgentContext(meta, state);
        return { command };
      }
      case 'reminder':
        return manualReminder(meta, state, body);
      case 'production':
        return updateProduction(meta, state, body);
      case 'tasks': {
        if (body?.action === 'attach') return attachPhoto(meta, state, body);
        const task = updateTask(id, state, body);
        if (body.action !== 'create') void refreshAgentContext(meta, state);
        return { task };
      }
      case 'frames':
        return beginFrame(id, state.owner)(body);
      case 'hud-sync':
        return hudSync(meta, state, body);
      default:
        fail(404, 'NOT_FOUND');
    }
  }

  // Internal entry point. The caller must authorize the owner, action and payload.
  function fieldAction(id, owner, action, body) {
    const { state, meta } = getState(id, owner);
    if (action === 'start') {
      if (
        !meta.convoiRunning &&
        (state.production.phase === 'rolling' || ['paused', 'silent'].includes(state.aiMode))
      ) {
        fail(409, 'AGENT_QUIET');
      }
      return service.startAgent(id, owner);
    }
    return mutate(meta, state, action, body);
  }

  const field = createFieldGateway({ service, authorize, fieldAction, beginFrame, now });
  const fieldPrefix = `${API}/field/`;

  async function api(request, response, url) {
    if (url.pathname.startsWith(fieldPrefix)) {
      const operation = url.pathname.slice(fieldPrefix.length);
      return reply(response, 200, await field(request, operation));
    }
    const reader = /^\/api\/scenesync\/assistant\/([a-zA-Z0-9_-]{1,80})$/.exec(url.pathname);
    if (reader && request.method === 'POST') {
      const id = reader[1];
      const owner = service.authorizeSceneReader(id, request.headers['x-scenesync-key']);
      const body = object(
        await readBody(request, 1024, 2000),
        ['name', 'page', 'receipt'],
        'INVALID_QUERY',
      );
      const { state } = getState(id, owner);
      if (body.name === 'acknowledgeSceneTask') {
        if (
          !recentlyOnline(state, now()) ||
          state.aiMode === 'paused' ||
          state.production.phase === 'rolling'
        )
          fail(409, 'AGENT_QUIET');
        const task = pendingTasks(state).find(
          (t) => t.status === 'sent' && t.id + '.' + t.revision === body.receipt,
        );
        if (!task) fail(409, 'TASK_REVISION_CONFLICT');
        const result = mutate(service.getSessionMetadata(id, owner), state, 'tasks', {
          action: 'acknowledge',
          task: { id: task.id, revision: task.revision },
        });
        return reply(response, 200, {
          签收: result.task.status === 'acknowledged',
          任务: task.title,
          需要回图: task.requiresPhoto,
        });
      }
      // Template substitution can deliver the tool's page as a string.
      // Only accept canonical decimal digits, leaving range checks to readScene.
      if (
        body.name === 'getSceneTasks' &&
        typeof body.page === 'string' &&
        /^[1-9]\d?$/.test(body.page)
      )
        body.page = Number(body.page);
      const answer = readScene(state, body);
      // Count successful reads across scene changes. Only the aggregate fields
      // from this answer belong in the desk event, never the task list or key.
      state.lastLookup = {
        name: body.name,
        at: now(),
        count: ++state.lookupCount,
        pendingAck: answer.待签收,
        pendingReview: answer.已签收待核验,
        confirmed: answer.已确认,
        missingPhotos: answer.已签收缺回图,
        source: rehearsal ? 'rehearsal' : 'cloud',
      };
      emit(id, 'assistant.updated', { lastLookup: state.lastLookup });
      return reply(response, 200, answer);
    }
    const owner = await authorize(request);
    if (typeof owner !== 'string' || !owner) {
      response.setHeader('WWW-Authenticate', 'Bearer');
      fail(401, 'UNAUTHORIZED');
    }
    const path = url.pathname.slice(API.length);
    const method = request.method;
    if (method === 'GET' && path === '/sessions') {
      const sessions = service
        .listSessionMetadata(owner)
        .map((meta) => status(meta, states.get(meta.sessionId)));
      return reply(response, 200, {
        sessions,
        entryStatus: entryStatus(),
        entryDiagnostics: entryDiagnostics(),
      });
    }
    if (method === 'GET' && path === '/events') {
      const ids = url.searchParams.getAll('sessionId');
      if (ids.length !== 1 || !ID.test(ids[0])) fail(400, 'INVALID_SESSION_ID');
      return events(ids[0], owner, response);
    }
    const match =
      /^\/sessions\/([a-zA-Z0-9_-]{1,80})(?:\/([a-z-]+))?(?:\/([a-zA-Z0-9_-]{1,80})\/image)?$/.exec(
        path,
      );
    if (!match) fail(404, 'NOT_FOUND');
    const [, id, action, frameId] = match;
    if (method === 'GET') {
      const { state, meta } = getState(id, owner);
      if (action === 'frames' && frameId) {
        if (!state.visualSharing) fail(409, 'VISUAL_SHARING_DISABLED');
        const saved = state.images.get(frameId);
        if (!saved) fail(404, 'FRAME_NOT_FOUND');
        response.writeHead(200, {
          ...headers,
          'Content-Type': saved.mime,
          'Content-Length': saved.bytes.length,
          'Cross-Origin-Resource-Policy': 'same-origin',
        });
        return response.end(saved.bytes);
      }
      if (!action && !frameId) {
        pollTranscript(meta, state);
        return reply(response, 200, snapshot(meta, state));
      }
      if (action === 'hud-sync' && !frameId) return reply(response, 200, hudSync(meta, state));
      fail(404, 'NOT_FOUND');
    }
    if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
    if (
      frameId ||
      ![
        'mode',
        'commands',
        'tasks',
        'visual-sharing',
        'agent-retry',
        'agent-power',
        'director-token',
        'talk-send',
        'talk-read',
        'video-token',
        'video-preview',
        'video-view',
        'video-bridge',
        'video-decoded',
        'frames',
        'hud-sync',
        'reminder',
        'tts',
        'production',
      ].includes(action)
    )
      fail(404, 'NOT_FOUND');
    service.getSessionMetadata(id, owner);
    const hasBody =
      request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) > 0;
    if (action === 'tts') {
      const input = object(await readBody(request), ['text'], 'INVALID_SPEECH');
      const spoken = text(input.text, 200, 'INVALID_SPEECH');
      let pcm;
      try {
        pcm = await synthesize(spoken, {
          apiKey: process.env.OPENDEV_API_KEY,
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        fail(503, 'SPEECH_UNAVAILABLE');
      }
      response.writeHead(200, {
        'Content-Type': 'audio/pcm',
        'Content-Length': pcm.length,
        'Cache-Control': 'no-store',
        'X-Sample-Rate': String(speechSampleRate),
      });
      return response.end(pcm);
    }
    if (action === 'agent-power') {
      const { enabled } = object(await readBody(request), ['enabled'], 'INVALID_AGENT_REQUEST');
      const { meta, state } = getState(id, owner);
      if (typeof enabled !== 'boolean' || meta.fieldDevice === 'phone')
        fail(400, 'INVALID_AGENT_REQUEST');
      if (state.powerPending) fail(409, 'AGENT_BUSY');
      state.powerPending = true;
      try {
        if (!enabled) {
          await service.pauseAgent(id, owner);
          forgetObservation(state);
        } else {
          if (state.production.phase === 'rolling') fail(409, 'AGENT_QUIET');
          await service.startAgent(id, owner);
        }
        const current = service.getSessionMetadata(id, owner);
        updateStatus(current, state);
        if (enabled && state.aiMode === 'paused')
          await mutate(current, state, 'mode', { mode: 'auto' });
        else await refreshAgentContext(current, state);
        return reply(response, 200, { running: current.convoiRunning });
      } finally {
        state.powerPending = false;
      }
    }
    if (action === 'agent-retry') {
      if (hasBody) object(await readBody(request), [], 'INVALID_AGENT_REQUEST');
      const { meta, state } = getState(id, owner);
      if (!status(meta, state).agentStartFailed || meta.fieldDevice === 'phone')
        fail(409, 'AGENT_NOT_RETRYABLE');
      await fieldAction(id, owner, 'start');
      const current = service.getSessionMetadata(id, owner);
      updateStatus(current, state);
      return reply(response, 200, { snapshot: snapshot(current, state) });
    }
    if (action === 'talk-send' || action === 'talk-read') {
      const input = object(
        await readBody(request, 20000),
        action === 'talk-read' ? ['played'] : ['pcm', 'agent'],
        'INVALID_AUDIO',
      );
      const { meta, state } = getState(id, owner);
      if (meta.fieldDevice === 'phone') fail(409, 'NOT_GLASSES_SESSION');
      const queue = (state.talkQueue ??= []);
      if (action === 'talk-send') {
        if (!state.intercom || !recentlyOnline(state, now())) fail(409, 'HUD_OFFLINE');
        if (
          typeof input.pcm !== 'string' ||
          !/^[a-zA-Z0-9+/]+={0,2}$/.test(input.pcm) ||
          input.pcm.length > 12000
        )
          fail(400, 'INVALID_AUDIO');
        if (input.agent && !state.hudTalk) fail(409, 'UPDATE_REQUIRED');
        queue.push({ pcm: input.pcm, agent: input.agent === true, at: now() });
        if (queue.length > 22) queue.shift();
        if (state.hudTalk && state.hudWaiters.size) wakeHud(state);
        state.talkWake?.();
        return reply(response, 200, { sent: true });
      }
      state.talkReadAt = now();
      if (!state.intercom) {
        state.intercom = true;
        updateStatus(meta, state);
      }
      if (input.played === true) state.heardDirectorAt = now();
      if (!queue.length)
        await waitForClient(
          response,
          (signal) =>
            new Promise((resolve) => {
              state.talkWake?.();
              function finish() {
                clearTimeout(timer);
                signal.removeEventListener('abort', finish);
                if (state.talkWake === finish) state.talkWake = null;
                resolve();
              }
              const timer = setTimeout(finish, 2400);
              state.talkWake = finish;
              signal.addEventListener('abort', finish, { once: true });
              if (signal.aborted) finish();
            }),
        );
      if (response.destroyed) return;
      service.getSessionMetadata(id, owner);
      return reply(response, 200, {
        packets: queue
          .splice(0)
          .filter((p) => now() - p.at < 1400)
          .map((p) => p.pcm),
      });
    }
    if (action === 'director-token') {
      const input = hasBody
        ? object(await readBody(request), ['uid'], 'INVALID_DIRECTOR_TOKEN_REQUEST')
        : {};
      return reply(response, 200, service.createDirectorToken(id, owner, input.uid));
    }
    if (action === 'video-preview') {
      const { meta, state } = getState(id, owner);
      if (!state.visualSharing || meta.fieldDevice === 'phone')
        fail(409, 'VISUAL_SHARING_DISABLED');
      const { data, revision, sequence } = object(
        await readBody(request, 524288, 6500),
        ['data', 'revision', 'sequence'],
        'INVALID_FRAME',
      );
      if (
        !state.visualSharing ||
        revision !== state.sharingRevision ||
        getState(id, owner).state !== state
      )
        fail(409, 'VISUAL_SHARING_DISABLED');
      const { bytes } = image(data);
      if (sequence !== undefined) {
        if (!Number.isSafeInteger(sequence) || sequence < 0) fail(400, 'INVALID_FRAME');
        if (sequence <= (state.previewSequence ?? -1)) return reply(response, 200, { stale: true });
        state.previewSequence = sequence;
      }
      state.previewAt = now();
      return reply(response, 200, { delivered: video.preview(id, bytes) });
    }
    if (action.startsWith('video-')) {
      const input = hasBody
        ? object(
            await readBody(request),
            action === 'video-bridge' ? ['viewerId'] : [],
            'INVALID_VIDEO_REQUEST',
          )
        : {};
      const { state, meta } = getState(id, owner);
      if (!state.visualSharing) fail(409, 'VISUAL_SHARING_DISABLED');
      if (meta.fieldDevice === 'phone') fail(409, 'NOT_GLASSES_SESSION');
      if (action === 'video-decoded') {
        if (!state.lastDecodedAt || now() - state.lastDecodedAt >= 5500) wakeHud(state);
        state.lastDecodedAt = now();
        return reply(response, 200, { received: true });
      }
      if (action === 'video-token') {
        state.lastDecodedAt = null;
        return reply(response, 200, {
          ...service.createCameraToken(id, owner),
          relayTicket: video.ticket(id, 'camera'),
        });
      }
      if (action === 'video-bridge') {
        video.claim(id, input.viewerId);
        return reply(response, 200, service.createCameraToken(id, owner, true));
      }
      return reply(response, 200, { ticket: video.ticket(id, 'viewer') });
    }
    if (action === 'frames') {
      const finish = beginFrame(id, owner);
      const input = await readBody(request, Math.ceil(MAX_IMAGE / 3) * 4 + 512, 15_000);
      return reply(response, 201, finish(input));
    }
    const body = await readBody(request);
    if (action === 'hud-sync' && body?.after !== undefined) {
      const {
        after,
        waitMs = 0,
        commandIds,
      } = object(
        body,
        ['after', 'waitMs', 'commandIds', 'playback', 'audioAck'],
        'INVALID_HUD_SYNC',
      );
      if (
        !Number.isSafeInteger(after) ||
        after < 0 ||
        !Number.isSafeInteger(waitMs) ||
        waitMs < 0 ||
        !Array.isArray(commandIds)
      )
        fail(400, 'INVALID_HUD_SYNC');
      if (!commandIds.length && waitMs) {
        const { state } = getState(id, owner);
        if (!state.hudTalk || !state.talkQueue?.length)
          await waitForClient(response, (signal) => waitForHud(state, after, waitMs, signal));
        if (response.destroyed) return;
      }
    }
    // A session can close while the body is arriving.
    const code =
      action === 'commands' || (action === 'tasks' && body?.action === 'create') ? 201 : 200;
    return reply(response, code, await fieldAction(id, owner, action, body));
  }

  function matches(path) {
    return path === WEB || path.startsWith(`${WEB}/`) || path === API || path.startsWith(`${API}/`);
  }

  async function handle(request, response) {
    try {
      const url = new URL(request.url, 'http://server.invalid');
      if (url.pathname === WEB || url.pathname.startsWith(`${WEB}/`))
        await staticFile(url.pathname, request, response, webRoot, rehearsal);
      else await api(request, response, url);
    } catch (error) {
      const known = error instanceof ServiceError;
      if (!known) log('scenesync.request_failed', { code: error.code ?? 'INTERNAL_ERROR' });
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) return response.destroy();
      if (!request.complete) response.setHeader('Connection', 'close');
      reply(response, known ? error.status : 500, { error: known ? error.code : 'INTERNAL_ERROR' });
    }
  }

  function close() {
    clearInterval(ticker);
    video.close();
    for (const [id, state] of states) dropState(id, state);
    streams.clear();
  }

  return { matches, handle, close, upgrade: video.upgrade };
}
