// Mounted as lib/agora-aiui/voice.js in the local Ink VFS only.
// Media stays in the browser host. Task selection, receipts, and frame uploads
// run in the original Ink page and its SceneSync client.
import configuration from '../../configuration.js';

let send, lastCaption;
let serial = 0;
const pending = new Map();

export async function openPreview(page) {
  send = (message) => page.postMessage(message);
  try {
    await page.connect();
    if (!page.sceneRun) throw new Error();
    const watcher = setInterval(() => {
      if (page.unloaded || !page.sceneRun) return clearInterval(watcher);
      if (!page.data.sceneReady && !page.data.sceneOffline) return;
      if (!page.data.sceneOpen) page.selectScene();
      if (!page.data.sceneReady) return;
      clearInterval(watcher);
      send({ type: 'ready' });
    }, 100);
  } catch {
    send({ type: 'error' });
  }
}

export function receivePreview(page, message) {
  if (message?.type === 'caption') {
    const role = message.role === 'user' ? 'user' : 'assistant';
    const text = String(message.text || '').trim();
    if (text) {
      lastCaption = { id: role + ':' + ++serial + ':0', text, role, status: 'final' };
      page.showCaptions([lastCaption], 'live');
    }
  } else if (message?.type === 'clearAnswer' && lastCaption) {
    page.showCaptions([{ ...lastCaption, status: 'interrupted' }], 'live');
    lastCaption = null;
  } else if (message?.type === 'videoStopped') page.stopSceneVideo('stopped');
  else if (message?.type === 'reply') pending.get(message.id)?.(message);
}

function request(type, fields, signal) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const finish = (message) => {
      if (!pending.delete(id)) return;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (message?.ok) resolve(message.value);
      else if (message?.cancelled)
        reject(Object.assign(new Error('已取消'), { name: 'AbortError' }));
      else reject(new Error('本机演示媒体暂不可用'));
    };
    const abort = () => finish(null);
    const timer = setTimeout(abort, type === 'photo' ? 44000 : 20000);
    pending.set(id, finish);
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    send({ type, id, ...fields });
  });
}

export function createHttpVoiceBackend() {
  return {
    getActiveURL: () => configuration.backendURL,
    async createSession() {
      return { id: configuration.sessionId, captionMode: 'unavailable' };
    },
  };
}

export function createAgoraVoiceSession({ backend }) {
  const state = {
    lifecycle: 'idle',
    media: 'disconnected',
    audio: 'idle',
    agent: 'unknown',
    speakerMuted: false,
    microphoneMuted: false,
    microphoneSuppressed: false,
  };
  const listeners = new Set();
  function update(patch) {
    Object.assign(state, patch);
    for (const listener of listeners) listener();
  }
  return {
    addEventListener(type, listener) {
      if (type === 'statechange') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.delete(listener);
    },
    getState: () => ({ ...state }),
    getAudioLevels: () => ({ local: -60, remote: -60 }),
    async getTranscripts() {
      return [];
    },
    async start() {
      await backend.createSession({});
      update({ lifecycle: 'running', media: 'connected', audio: 'running' });
    },
    async stop() {
      if (state.lifecycle === 'stopped') return;
      update({ lifecycle: 'stopped', media: 'disconnected', audio: 'idle' });
      send({ type: 'exit' });
    },
    setMicrophoneMuted(microphoneMuted) {
      update({ microphoneMuted });
    },
    setSpeakerMuted(speakerMuted) {
      update({ speakerMuted });
    },
    async resumeAudio() {},
  };
}

export async function capturePhoto(signal, options) {
  const jpeg = await request('photo', {}, signal);
  if (
    typeof jpeg !== 'string' ||
    !jpeg.startsWith('data:image/jpeg;base64,') ||
    jpeg.length > Math.ceil(options.maxBytes / 3) * 4 + 23
  )
    throw new Error('演示照片格式不符');
  return jpeg;
}

export const captureInkPhoto = (_wx, signal, options) => capturePhoto(signal, options);

export function createVideoPublisher({ onStatus }) {
  let closed = false;
  let connected = false;
  const controller = new AbortController();
  function stop(reason = 'stopped') {
    if (closed) return;
    closed = true;
    controller.abort();
    send({ type: 'video', enabled: false });
    onStatus(reason, false);
  }
  return {
    async start() {
      onStatus('connecting', true);
      await request('video', { enabled: true }, controller.signal);
      if (closed) return;
      connected = true;
      onStatus('waiting', true);
    },
    stop,
    sync(snapshot) {
      if (!snapshot.visualSharing) stop('disabled');
      else if (!closed && connected)
        onStatus(snapshot.videoReceived ? 'received' : 'waiting', true);
    },
    // The host can extract a JPEG from its active source without opening another camera.
    get track() {
      return connected && !closed ? 'preview' : null;
    },
  };
}
