// For Ink versions that can record a camera stream but cannot send a WebRTC
// video transceiver. Low-rate previews are sampled from the authorized camera track.
const supported = (mime) => globalThis.MediaSource?.isTypeSupported(mime);
const webm = 'video/webm;codecs="vp8"';
const mp4 = 'video/mp4;codecs="avc1.42E01E"';
function codec(mime, head) {
  if (mime !== 'video/mp4') return webm;
  // An AVC configuration record carries the actual profile/level of the device.
  const bytes = new Uint8Array(head);
  for (let i = 4; i < Math.min(bytes.length - 7, 65536); i++) {
    if (bytes[i] === 97 && bytes[i + 1] === 118 && bytes[i + 2] === 99 && bytes[i + 3] === 67) {
      const profile = Array.from(bytes.slice(i + 5, i + 8), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
      return 'video/mp4;codecs="avc1.' + profile + '"';
    }
  }
  return mp4;
}

export function watchCamera({ player, post, report }) {
  let closed = false;
  let socket;
  let viewerId;
  let reconnect;
  let retries = 0;
  let active;
  let bridge;
  let lastRestart = 0;
  let restarts = 0;
  let nextSample = 0;
  let status = 'waiting';
  let stats = {};
  let warning = '';

  function update(next) {
    status = next;
    if (!closed)
      report({
        ...stats,
        preview: Boolean(active?.canvas),
        lastVideoFrameAt: active?.last,
        status,
        warning,
        bridge: bridge?.status,
      });
  }

  function stopForward(interrupted = false) {
    const flow = bridge;
    bridge = null;
    if (!flow) return;
    clearTimeout(flow.timeout);
    if (socket?.readyState === WebSocket.OPEN) socket.send('release');
    if (!closed && interrupted) report({ interrupted: true, status });
    flow.track?.stop();
    flow.track?.close();
    flow.stream?.getTracks().forEach((t) => t.stop());
    void flow.client?.leave().catch(() => {});
    update(status);
  }

  function release() {
    const item = active;
    active = null;
    stats = {};
    if (!item) return;
    if (bridge) {
      status = 'waiting';
      stopForward(true);
    }
    if (item.frameId != null) player.cancelVideoFrameCallback?.(item.frameId);
    player.onerror = null;
    player.pause();
    player.removeAttribute('src');
    player.load();
    if (item.canvas) {
      player.srcObject?.getTracks().forEach((track) => track.stop());
      player.srcObject = null;
      item.pending = null;
    } else URL.revokeObjectURL(item.url);
  }

  function restart(reason) {
    // A recorder can accept the MIME type but produce a container that MSE
    // cannot stream. Retry a clean header once before changing containers.
    const incompatible = active && !active.last && active.bytes > 0 && restarts >= 1;
    release();
    warning = reason;
    if (incompatible && socket?.readyState === WebSocket.OPEN) {
      socket.send('codec');
      warning = '未能解码首帧，正在请求切换编码格式。若设备不支持，请改用拍照回传。';
      restarts = 2;
      lastRestart = Date.now();
      return update('recovering');
    }
    if (restarts >= 2 || socket?.readyState !== WebSocket.OPEN) return update('failed');
    restarts++;
    lastRestart = Date.now();
    socket.send('restart');
    update('recovering');
  }

  async function drawPreview(item, bytes) {
    if (item.decoding) {
      item.pending = bytes;
      return;
    }
    item.decoding = true;
    let frame;
    try {
      frame = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      if (active !== item) return;
      const canvas = item.canvas;
      if (!player.srcObject) {
        const ratio = Math.min(1, 960 / Math.max(frame.width, frame.height));
        canvas.width = Math.round(frame.width * ratio);
        canvas.height = Math.round(frame.height * ratio);
        player.muted = true;
        player.srcObject = canvas.captureStream(10);
        void player.play().catch(() => {
          if (active === item) restart('预览播放失败，请重新开启。');
        });
      }
      canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
      item.drawn = Date.now();
      if (player.requestVideoFrameCallback && item.frameId == null) {
        item.frameId = player.requestVideoFrameCallback(() => {
          item.frameId = null;
          if (
            active !== item ||
            item.drawn <= (item.last ?? 0) ||
            !player.videoWidth ||
            player.paused
          )
            return;
          item.last = item.drawn;
          item.frames++;
          restarts = 0;
          if (status !== 'live') update('live');
        });
      }
    } catch {
      if (active === item) restart('预览解码失败，请改用拍照回传。');
    } finally {
      frame?.close();
      item.decoding = false;
      const next = item.pending;
      item.pending = null;
      if (active === item && next) void drawPreview(item, next);
    }
  }

  function start(mime) {
    release();
    if (mime === 'image/jpeg') {
      warning = '';
      active = {
        canvas: document.createElement('canvas'),
        bytes: 0,
        frames: 0,
        since: Date.now(),
        started: Date.now(),
      };
      return update('buffering');
    }
    if (!supported(mime === 'video/mp4' ? mp4 : webm)) {
      warning = '浏览器不支持此视频格式，请使用新版 Chrome 或改用现场拍照。';
      return update('failed');
    }
    warning = '';
    const source = new MediaSource();
    const url = URL.createObjectURL(source);
    const item = {
      source,
      mime,
      url,
      chunks: [],
      size: 0,
      bytes: 0,
      frames: 0,
      since: Date.now(),
      started: Date.now(),
    };
    active = item;
    const error = () => {
      if (active === item) restart('视频解码中断，可在眼镜上停止后再开视频。');
    };
    item.pump = () => {
      if (active !== item || source.readyState !== 'open' || item.buffer?.updating) return;
      try {
        if (!item.buffer) {
          if (!item.chunks.length) return;
          item.buffer = source.addSourceBuffer(codec(mime, item.chunks[0]));
          item.buffer.addEventListener('error', error);
          item.buffer.addEventListener('updateend', item.pump);
        }
        const { buffered } = item.buffer;
        if (buffered.length) {
          const end = buffered.end(buffered.length - 1);
          const lead = end - player.currentTime;
          if (lead > 1.8 && !player.seeking)
            player.currentTime = Math.max(buffered.start(buffered.length - 1), end - 0.45);
          player.playbackRate = lead > 0.95 ? 1.08 : 1;
          if (player.paused) void player.play().catch(() => {});
          if (player.currentTime - buffered.start(0) > 15) {
            item.buffer.remove(0, player.currentTime - 6);
            return;
          }
        }
        if (!item.chunks.length) return;
        const part = item.chunks.shift();
        item.size -= part.byteLength;
        item.buffer.appendBuffer(part);
      } catch {
        error();
      }
    };
    source.addEventListener('sourceopen', item.pump, { once: true });
    player.muted = true;
    player.onerror = error;
    player.src = url;
    void player.play().catch(() => {});
    const frame = () => {
      if (active !== item) return;
      if (player.readyState >= 2 && player.videoWidth > 0 && !player.paused) {
        item.last = Date.now();
        item.frames++;
        restarts = 0;
        warning = '';
        if (status !== 'live') update('live');
      }
      item.frameId = player.requestVideoFrameCallback?.(frame);
    };
    item.frameId = player.requestVideoFrameCallback?.(frame);
    update('buffering');
  }

  function retry() {
    if (closed) return;
    release();
    update('reconnecting');
    clearTimeout(reconnect);
    reconnect = setTimeout(connect, Math.min(10000, 850 * 2 ** Math.min(retries++, 4)));
  }

  async function connect() {
    try {
      const { ticket } = await post('video-view');
      if (closed) return;
      const url = new URL('/api/scenesync/video', location.origin);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(url);
      socket = ws;
      ws.binaryType = 'arraybuffer';
      const timeout = setTimeout(() => ws.close(), 10000);
      ws.onopen = () => ws.send(JSON.stringify({ ticket }));
      ws.onclose = () => {
        clearTimeout(timeout);
        if (socket === ws) retry();
      };
      ws.onmessage = ({ data }) => {
        if (closed || socket !== ws) return;
        if (typeof data === 'string') {
          let msg;
          try {
            msg = JSON.parse(data);
          } catch {
            return ws.close();
          }
          if (msg.type === 'ready' || msg.type === 'ended') {
            if (msg.type === 'ready') viewerId = msg.viewerId;
            clearTimeout(timeout);
            retries = restarts = 0;
            release();
            warning = '';
            update('waiting');
          } else if (msg.type === 'stream') start(msg.mime);
          return;
        }
        if (!active) return;
        if (active.canvas) {
          active.bytes += data.byteLength;
          return void drawPreview(active, data);
        }
        active.size += data.byteLength;
        if (active.size > 4 * 1024 * 1024 || active.chunks.length > 24)
          return restart('接收缓冲已满，正在请求新的关键帧。');
        active.bytes += data.byteLength;
        active.chunks.push(data);
        active.pump();
      };
    } catch {
      retry();
    }
  }

  const timer = setInterval(() => {
    const now = Date.now();
    if (!active) {
      if (status === 'recovering' && now - lastRestart > 6000)
        restart('未能恢复视频，请在眼镜端重新开视频。');
      return;
    }
    const quality = player.getVideoPlaybackQuality?.();
    const count = quality
      ? quality.totalVideoFrames - quality.droppedVideoFrames
      : player.webkitDecodedFrameCount;
    if (Number.isFinite(count)) {
      if (
        active.count != null &&
        count > active.count &&
        (!active.canvas || active.drawn > (active.last ?? 0)) &&
        !player.paused &&
        player.videoWidth &&
        player.readyState >= 2
      ) {
        // A background tab may throttle compositor callbacks during a live forward.
        if (active.canvas || !player.requestVideoFrameCallback || now - (active.last ?? 0) > 800)
          active.frames += count - active.count;
        active.last = active.canvas ? active.drawn : now;
        restarts = 0;
        if (status !== 'live') update('live');
      }
      active.count = count;
    }
    const gap = now - (active.last ?? active.started);
    if (gap > 3000 && status === 'live') {
      stopForward(true);
      stats = {};
      update('stalled');
    }
    // Each preview image is independently decodable. Keep the viewer ready for
    // the next frame after a tunnel interruption instead of requesting keyframes.
    if (active.canvas && gap > 7000) {
      if (status !== 'stalled') update('stalled');
      if (gap > 15000 && status !== 'waiting') {
        release();
        update('waiting');
        socket?.close();
      }
      return;
    }
    if (gap > 7000 && !document.hidden) return restart('暂时没有新画面。');
    if (now < nextSample || status !== 'live') return;
    nextSample = now + 1000;
    const elapsed = now - active.since;
    if (elapsed < 750) return;
    stats = {
      videoWidth: player.videoWidth,
      videoHeight: player.videoHeight,
      videoFps: Math.round((active.frames * 1000) / elapsed),
      videoKbps: Math.round((active.bytes * 8) / elapsed),
    };
    active.since = now;
    active.frames = active.bytes = 0;
    update('live');
  }, 400);

  // Explicit opt-in bridge for devices whose WHIP implementation is audio-only.
  // Capture the playing, muted video element only. Do not capture the screen,
  // microphone or desktop camera. No bridge is started by opening the dashboard.
  async function forward() {
    if (bridge) return stopForward();
    if (closed || status !== 'live' || !globalThis.AgoraRTC || !player.captureStream)
      throw new Error('请在电脑 Chrome 中加入声网频道，并等待眼镜视频播放。');
    const flow = { status: 'joining' };
    bridge = flow;
    update(status);
    const fail = () => {
      if (bridge === flow) stopForward(true);
    };
    try {
      const credentials = await post('video-bridge', { viewerId });
      if (bridge !== flow) {
        if (!bridge && socket?.readyState === WebSocket.OPEN) socket.send('release');
        return;
      }
      const sdk = globalThis.AgoraRTC;
      flow.stream = active?.canvas ? active.canvas.captureStream(10) : player.captureStream();
      const [mediaStreamTrack] = flow.stream.getVideoTracks();
      if (!mediaStreamTrack || mediaStreamTrack.readyState !== 'live') throw new Error();
      mediaStreamTrack.addEventListener('ended', fail, { once: true });
      flow.track = sdk.createCustomVideoTrack({ mediaStreamTrack, optimizationMode: 'motion' });
      const client = (flow.client = sdk.createClient({ mode: 'rtc', codec: 'vp8' }));
      client.on('token-privilege-will-expire', async () => {
        try {
          const fresh = await post('video-bridge', { viewerId });
          if (
            bridge === flow &&
            fresh.uid === credentials.uid &&
            fresh.channel === credentials.channel
          )
            await client.renewToken(fresh.token);
        } catch {
          fail();
        }
      });
      client.on('token-privilege-did-expire', fail);
      client.on('connection-state-change', (value) => {
        if (bridge !== flow || flow.status === 'joining') return;
        if (value === 'DISCONNECTED') return fail();
        flow.status = value === 'CONNECTED' ? 'published' : 'reconnecting';
        update(status);
      });
      flow.timeout = setTimeout(fail, 18000);
      const { appId, channel, token, uid } = credentials;
      await client.join(appId, channel, token, uid);
      if (bridge !== flow) return void client.leave().catch(() => {});
      await client.publish(flow.track);
      if (bridge !== flow) return void client.leave().catch(() => {});
      clearTimeout(flow.timeout);
      flow.status = 'published';
      update(status);
    } catch {
      if (bridge !== flow) return;
      stopForward();
      throw new Error('转推未启动，保留眼镜直连画面。请检查频道与 Chrome 视频捕获能力。');
    }
  }

  void connect();
  return {
    forward,
    stopForward,
    close() {
      closed = true;
      clearTimeout(reconnect);
      clearInterval(timer);
      socket?.close();
      release();
    },
  };
}
