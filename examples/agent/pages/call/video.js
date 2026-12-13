import { acquire, bounded, checkSignal } from '../../lib/agora-aiui/errors.js';
import { agoraEndpoint, whipOptions } from '../../lib/agora-aiui/agora.js';

import { readCameraFrame, registerPreview, validatePhoto } from './photo.js';

const formats = ['video/webm;codecs=vp8', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
const MAX_BUFFER = 2 * 1024 * 1024;
const MAX_BACKLOG = 512 * 1024;
const CHUNK_MS = 320;

function release(stream) {
  for (const track of stream?.getTracks() ?? []) {
    try {
      track.stop();
    } catch {
      /* Already released by the host. */
    }
  }
}

async function camera(signal) {
  const devices = globalThis.navigator?.mediaDevices;
  if (!devices?.getUserMedia) throw new Error('unsupported');
  const request = (video) =>
    acquire(devices.getUserMedia({ audio: false, video }), signal, undefined, release);
  try {
    return await request({
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 12 },
    });
  } catch (error) {
    checkSignal(signal);
    if (['NotAllowedError', 'SecurityError', 'NotReadableError'].includes(error?.name)) throw error;
    return request(true);
  }
}

function delay(ms, signal) {
  return new Promise((resolve) => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

// Native Ink currently publishes audio only. A host with video transceivers
// can use the same Agora channel under a different UID without touching audio.
// Never treat an SDP answer or a connected transport as a decoded picture.
async function tryDirect(grant, stream, signal, report, received) {
  if (typeof globalThis.WHIPSession !== 'function') return;
  let whip;
  try {
    const capabilities = globalThis.RTCRtpSender?.getCapabilities?.('video');
    if (capabilities?.codecs?.length === 0) return;
    const endpoint = agoraEndpoint(grant).replace(/&duplex=true$/, '');
    whip = new WHIPSession(endpoint, { ...whipOptions(grant), mediaMode: 'ingest' });
    const peer = whip.peerConnection;
    peer.addTransceiver(stream.getVideoTracks()[0], { direction: 'sendonly', streams: [stream] });
    const options = { signal, timeout: 6500 };
    await acquire(whip.connect(options), signal);
    checkSignal(signal);
    await acquire(whip.waitForConnection(options), signal);
    let lastFrame = Date.now();
    while (!signal.aborted && !['failed', 'closed'].includes(peer.connectionState)) {
      const seen = received();
      if (seen) lastFrame = Date.now();
      else if (Date.now() - lastFrame > 9000) break;
      report(seen ? 'received' : 'waiting');
      await delay(500, signal);
    }
  } catch {
    // Reuse the camera track with the recorder on audio-only WebRTC hosts.
  } finally {
    if (whip) await bounded(() => whip.close(), 1200);
  }
}

// Compatibility path for hosts with a camera track but no video encoder.
// One grab and one encode at a time. Never invoke the still-photo shutter.
function previewRecorder(stream) {
  const track = stream.getVideoTracks()[0];
  const capture = new ImageCapture(track);
  if (typeof capture.grabFrame !== 'function') return;
  let timer, feed;
  const recorder = {
    state: 'inactive',
    start() {
      feed = registerPreview(track);
      recorder.state = 'recording';
      void next();
    },
    stop() {
      feed?.close();
      recorder.state = 'inactive';
      clearTimeout(timer);
    },
  };
  async function next() {
    const started = Date.now();
    try {
      const data = await readCameraFrame(
        track,
        capture,
        () => recorder.state === 'recording',
        480,
        0.48,
      );
      if (recorder.state !== 'recording') return;
      feed.frame(data);
      await recorder.ondataavailable?.({ data });
      if (recorder.state !== 'recording') return;
      timer = setTimeout(next, Math.max(20, 125 - (Date.now() - started)));
    } catch {
      if (recorder.state === 'recording') recorder.onerror?.();
    }
  }
  return recorder;
}
function recorderFor(stream, skipped) {
  for (const mime of formats) {
    if (skipped.has(mime)) continue;
    try {
      if (MediaRecorder.isTypeSupported(mime))
        return { mime, recorder: new MediaRecorder(stream, { mimeType: mime }) };
    } catch {
      /* An advertised codec may require an audio track. Never open one. */
    }
  }
  if (!skipped.has('image/jpeg') && typeof ImageCapture === 'function') {
    try {
      const recorder = previewRecorder(stream);
      if (recorder) return { mime: 'image/jpeg', recorder };
    } catch {
      /* No frame capture on this runtime. */
    }
  }
}

// Accept a Blob or a view into a native buffer without sending adjacent bytes.
async function packetBytes(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data))
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  if (data?.data) return packetBytes(data.data);
  return data.arrayBuffer();
}

// Preview frames use the same single-use ticket and consent lifetime as video.
function relay(grant, stream, signal, report, received, skipped) {
  const { relayURL, relayTicket } = grant;
  if (!relayURL || !relayTicket || typeof globalThis.WebSocket !== 'function')
    return Promise.resolve('transport');
  const format = recorderFor(stream, skipped);
  if (!format) return Promise.resolve('encoder');
  const { mime } = format;
  return new Promise((resolve) => {
    let socket;
    let recorder;
    let timer;
    let stopped = false;
    let ready = false;
    let lastPacket = Date.now();
    let sent = false;

    function stopRecorder() {
      const previous = recorder;
      recorder = null;
      if (!previous) return;
      previous.ondataavailable = previous.onerror = previous.onstop = null;
      try {
        if (previous.state !== 'inactive') previous.stop();
      } catch {
        /* Already ended. */
      }
    }

    function finish(result = 'network') {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      signal.removeEventListener('abort', abort);
      stopRecorder();
      if (socket) {
        socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
        try {
          socket.close();
        } catch {
          /* Network route already closed. */
        }
      }
      resolve(result);
    }
    const abort = () => finish('stopped');
    function codecFailure() {
      if (mime === 'image/jpeg') return finish('encoder');
      for (const candidate of formats)
        if (candidate.split(';')[0] === mime.split(';')[0]) skipped.add(candidate);
      finish('codec');
    }

    function record(reset) {
      stopRecorder();
      let current;
      try {
        current = !reset
          ? format.recorder
          : mime === 'image/jpeg'
            ? previewRecorder(stream)
            : new MediaRecorder(stream, { mimeType: mime });
      } catch {
        return codecFailure();
      }
      recorder = current;
      lastPacket = Date.now();
      sent = false;
      let pending = 0;
      let tail = Promise.resolve();
      current.onerror = () => {
        if (recorder === current) codecFailure();
      };
      current.onstop = () => {
        if (recorder === current) finish();
      };
      current.ondataavailable = ({ data }) => {
        const size = data?.size ?? data?.byteLength ?? data?.data?.byteLength;
        if (recorder !== current || !size) return;
        // Do not drop interdependent frames. Restart on a fresh ticket instead
        // of buffering delayed footage when the network cannot keep up.
        const backlog = pending + (socket.bufferedAmount || 0);
        if (mime === 'image/jpeg' && backlog > 65536) return;
        if (backlog > MAX_BACKLOG || backlog + size > MAX_BUFFER) return finish('slow');
        pending += size;
        tail = tail
          .then(async () => {
            if (recorder !== current) return;
            const bytes = await packetBytes(data);
            pending -= size;
            if (recorder !== current || signal.aborted) return;
            if (socket.readyState !== 1 || bytes.byteLength > MAX_BUFFER) return finish();
            socket.send(bytes);
            lastPacket = Date.now();
            sent = true;
            report(
              mime === 'image/jpeg'
                ? received()
                  ? 'previewLive'
                  : 'preview'
                : received()
                  ? 'received'
                  : 'waiting',
            );
          })
          .catch(() => {
            if (recorder === current) finish();
          });
      };
      try {
        if (reset) socket.send(JSON.stringify({ type: 'reset' }));
        current.start(CHUNK_MS);
      } catch {
        codecFailure();
      }
    }

    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) return abort();
    try {
      socket = new WebSocket(relayURL);
    } catch {
      return finish();
    }
    timer = setInterval(() => {
      if (Date.now() - lastPacket < (ready ? 9000 : 4500)) return;
      if (ready && !sent) codecFailure();
      else finish();
    }, 1000);
    socket.onopen = () => {
      try {
        socket.send(JSON.stringify({ ticket: relayTicket, mime }));
      } catch {
        finish();
      }
    };
    socket.onmessage = ({ data }) => {
      if (stopped) return;
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return finish();
      }
      if (message?.type === 'ready' && !ready) {
        ready = true;
        record(false);
      } else if (message?.type === 'codec' && ready && sent) {
        // All WebM aliases use the same video codec. Prefer another container
        // after a fresh header also failed to produce a decoded frame.
        for (const candidate of formats) {
          if (candidate.split(';')[0] === mime.split(';')[0]) skipped.add(candidate);
        }
        codecFailure();
      } else if (message?.type === 'restart' && ready) {
        report('waiting');
        record(true);
      }
    };
    socket.onerror = () => finish();
    socket.onclose = ({ code }) => finish([1000, 1008].includes(code) ? 'disabled' : 'network');
  });
}

export function createVideoPublisher({
  getToken,
  onStatus,
  sendPreview,
  revision,
  parallelPreview,
}) {
  const controller = new AbortController();
  const { signal } = controller;
  let stream;
  let lastSync = Date.now();
  let decoded = false;
  let status;
  let watch;

  function report(next) {
    if (!signal.aborted && next !== status) {
      status = next;
      onStatus(next, true);
    }
  }

  function stop(reason = '') {
    if (signal.aborted) return;
    clearInterval(watch);
    controller.abort();
    release(stream);
    stream = null;
    onStatus(reason, false);
  }

  async function start() {
    if (status || signal.aborted) return;
    report('camera');
    const deadline = setTimeout(() => stop('permission'), 25000);
    watch = setInterval(() => {
      if (Date.now() - lastSync >= 12000) stop('offline');
      else if (stream && stream.getVideoTracks()[0]?.readyState === 'ended') stop('lost');
    }, 750);
    try {
      const captured = await camera(signal);
      if (signal.aborted) return release(captured);
      stream = captured;
      if (stream.getAudioTracks().length || !stream.getVideoTracks()[0]) return stop('unsupported');
    } catch (error) {
      if (['NotAllowedError', 'SecurityError'].includes(error?.name)) return stop('permission');
      return stop(error?.name === 'NotReadableError' ? 'busy' : 'unsupported');
    } finally {
      clearTimeout(deadline);
    }

    const skipped = new Set();
    for (let attempt = 0; attempt < 3 && !signal.aborted; attempt++) {
      if (attempt) {
        report('retry');
        await delay(attempt * 1500, signal);
        if (signal.aborted) return;
      }
      report('connecting');
      let failure = 'network';
      try {
        let grant = await getToken(signal);
        checkSignal(signal);
        decoded = false;
        if (!attempt) {
          const issued = Date.now();
          await tryDirect(grant, stream, signal, report, () => decoded);
          checkSignal(signal);
          if (Date.now() - issued > 45000) grant = await getToken(signal);
          checkSignal(signal);
        }
        decoded = false;
        report('connecting');
        failure = await relay(grant, stream, signal, report, () => decoded, skipped);
      } catch (error) {
        if (signal.aborted) return;
        if ([401, 403, 404, 409, 410].includes(error?.status)) return stop('disabled');
      }
      if (failure === 'disabled') return stop(failure);
      if (failure !== 'codec' && !(attempt === 0 && failure === 'slow')) break;
    }
    if (signal.aborted) return;
    if (!sendPreview || !Number.isSafeInteger(revision)) return stop('server');
    let recorder;
    try {
      recorder = previewRecorder(stream);
    } catch {
      return stop('capture');
    }
    if (!recorder) return stop('capture');
    signal.addEventListener('abort', () => recorder.stop(), { once: true });
    recorder.onerror = () => stop('encoder');
    let failures = 0;
    decoded = false;
    report('https');
    const pending = new Set();
    let lastSent = 0,
      lastAck = 0;
    recorder.ondataavailable = async ({ data }) => {
      const sequence = Math.max(Date.now(), lastSent + 1);
      lastSent = sequence;
      const job = upload(data, sequence).catch(() => stop('encoder'));
      pending.add(job);
      void job.then(() => pending.delete(job));
      if (pending.size >= (parallelPreview ? 3 : 1)) await Promise.race(pending);
    };
    async function upload(data, sequence) {
      const bytes = new Uint8Array(await packetBytes(data));
      const frame = validatePhoto(bytes, { dataUrl: true, maxBytes: 380 * 1024 });
      if (signal.aborted) return;
      try {
        const ack = await sendPreview(frame, signal, parallelPreview ? sequence : undefined);
        if (signal.aborted || ack.stale || sequence <= lastAck) return;
        lastAck = sequence;
        failures = 0;
        report(!ack.delivered ? 'viewer' : decoded ? 'previewLive' : 'preview');
      } catch (error) {
        if ([401, 403, 404, 409, 410].includes(error?.status)) return stop('disabled');
        if (signal.aborted || sequence <= lastAck) return;
        if (++failures >= 5 || [400, 413, 415].includes(error?.status)) return stop('upload');
        report('retry');
        await delay(Math.min(2500, 400 * 2 ** (failures - 1)), signal);
      }
    }
    recorder.start();
  }

  return {
    start,
    stop,
    sync(snapshot) {
      lastSync = Date.now();
      decoded = snapshot.videoReceived === true;
      if (!snapshot.visualSharing || snapshot.sharingRevision !== revision) stop('disabled');
    },
    get track() {
      return stream?.getVideoTracks()[0];
    },
  };
}
