// Rehearsal only. Two tabs in one browser use a random, same-origin channel
// for signaling. No application token, vendor SDK, STUN, TURN or media server.
const blank = () => ({
  status: 'idle',
  peerConnected: false,
  micEnabled: false,
  playbackEnabled: false,
  autoplayBlocked: false,
  audioUids: [],
  videoUid: null,
  videoStatus: 'off',
  lastVideoFrameAt: null,
  cameraStatus: 'off',
  cameraSource: null,
  cameraError: null,
  tokenStatus: null,
  tokenExpiresAt: null,
  error: null,
});

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

// A browser prompt can outlive the HUD's 20 s request, a revoked share,
// or even the room. Stop a late grant before mounting or publishing it.
function getDevice(item, request) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => item.cancel?.(), 18000);
    item.cancel = () => {
      clearTimeout(timer);
      item.cancel = null;
      reject(new Error('媒体授权已取消。'));
    };
    request.then((stream) => {
      if (!item.cancel) return stopStream(stream);
      clearTimeout(timer);
      item.cancel = null;
      resolve(stream);
    }, item.cancel);
  });
}

function live(track) {
  return track?.readyState === 'live' && track.enabled && !track.muted;
}

function mountVideo(target, track) {
  const video = target?.tagName === 'VIDEO' ? target : document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  if (video !== target)
    video.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain';
  video.srcObject = new MediaStream([track]);
  if (target && target !== video) target.replaceChildren(video);
  void video.play().catch(() => {});
  return video;
}

function detach(player) {
  if (!player) return;
  player.pause();
  player.srcObject = null;
}

// Both camera and window capture use the actual selected video track. Never
// ask for new permissions, substitute an image, or upload a frame here.
function jpeg(video, track) {
  if (
    !live(track) ||
    !video ||
    video.srcObject?.getVideoTracks()[0] !== track ||
    video.paused ||
    video.readyState < 2 ||
    !video.videoWidth ||
    !video.videoHeight
  )
    throw new Error('还没有可用画面，请先投送眼镜屏、开启相机或共享窗口并等待预览。');
  const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(scale * video.videoWidth));
  canvas.height = Math.max(1, Math.round(scale * video.videoHeight));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const data = canvas.toDataURL('image/jpeg', 0.85);
  if (!data.startsWith('data:image/jpeg;base64,') || data.length * 0.75 >= 8 * 1024 * 1024)
    throw new Error('无法截取当前画面，请重新选择视频源。');
  return data;
}

function rate(row, old, key) {
  const elapsed = row.timestamp - old?.timestamp;
  const bytes = row[key] - old?.[key];
  return elapsed > 0 && bytes >= 0 ? Math.round((bytes * 8) / elapsed) : null;
}

function audioLevel(row, old) {
  if (Number.isFinite(row.audioLevel)) return Math.round(row.audioLevel * 100);
  const duration = row.totalSamplesDuration - old?.totalSamplesDuration;
  const energy = row.totalAudioEnergy - old?.totalAudioEnergy;
  return duration > 0 && energy >= 0 ? Math.round(100 * Math.sqrt(energy / duration)) : null;
}

function readStats(rows, previous) {
  const sample = {};
  rows.forEach((row) => {
    const old = previous?.get(row.id);
    const kind = row.kind ?? row.mediaType;
    if (
      row.type === 'candidate-pair' &&
      row.nominated &&
      row.state === 'succeeded' &&
      Number.isFinite(row.currentRoundTripTime)
    )
      sample.rttMs = Math.round(row.currentRoundTripTime * 1000);
    if (row.type === 'media-source' && kind === 'audio') sample.localLevel = audioLevel(row, old);
    if (row.type === 'inbound-rtp' && kind === 'audio') {
      sample.audioKbps = rate(row, old, 'bytesReceived');
      if (row.bytesReceived > (old?.bytesReceived ?? 0)) sample.remoteLevel = audioLevel(row, old);
    }
    if (row.type === 'inbound-rtp' && kind === 'video') {
      sample.videoKbps = rate(row, old, 'bytesReceived');
      sample.videoFps = row.framesPerSecond;
    }
    if (row.type === 'outbound-rtp' && kind === 'video') {
      sample.sentVideoKbps = rate(row, old, 'bytesSent');
      sample.sentVideoFps = row.framesPerSecond;
    }
  });
  return sample;
}

// With host candidates only, exchange SDP once gathering completes. This
// avoids signaling candidates before the other tab has installed its offer.
async function localDescription(pc, description) {
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState !== 'complete') {
    await new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => {
        if (pc.iceGatheringState === 'complete') finish();
      };
      const timer = setTimeout(finish, 2500);
      pc.addEventListener('icegatheringstatechange', check);
      check();
    });
  }
  return pc.localDescription?.sdp;
}

function createPeer(
  director,
  {
    videoTarget,
    cameraTarget,
    visorCanvas,
    remoteUid,
    remoteVideoUid = remoteUid,
    onState = () => {},
    onMetrics,
    canPublishCamera,
  } = {},
) {
  let session;
  let state = blank();
  let receiveVideo = director && Boolean(videoTarget);

  const getState = () => ({ ...state, audioUids: [...state.audioUids] });
  function update(patch) {
    if (Object.keys(patch).every((key) => state[key] === patch[key])) return;
    state = { ...state, ...patch };
    try {
      onState(getState());
    } catch {
      /* A UI callback must not hold a device open. */
    }
  }

  function permitted() {
    try {
      return !canPublishCamera || canPublishCamera() === true;
    } catch {
      return false;
    }
  }

  function post(s, type, extra = {}) {
    if (session !== s) return;
    s.bus.postMessage({
      type,
      from: s.id,
      director,
      to: s.link?.id,
      epoch: s.link?.epoch,
      ...extra,
    });
  }

  function pulse(s) {
    const link = s.link;
    if (!link) return post(s, 'hello');
    post(s, 'media', {
      audio: live(link.audioSender?.track),
      video: live(link.videoSender?.track),
      receiveVideo,
    });
  }

  // Keep the transceiver layout stable while the user starts/stops devices.
  function publish(s) {
    const link = s.link;
    if (!link?.negotiated) return Promise.resolve();
    const operation = link.writes.then(async () => {
      if (session !== s || s.link !== link) return;
      const audio = s.announcement?.track ?? s.mic?.track ?? null;
      const video = link.receiveVideo && permitted() ? (s.camera?.track ?? null) : null;
      if (link.audioSender.track !== audio) await link.audioSender.replaceTrack(audio);
      if (link.videoSender && link.videoSender.track !== video)
        await link.videoSender.replaceTrack(video);
      if (s.link === link) pulse(s);
    });
    link.writes = operation.catch(() => {});
    return operation;
  }

  function hidePicture(s) {
    const item = s.picture;
    s.picture = null;
    if (item) {
      if (item.frame != null) item.video.cancelVideoFrameCallback?.(item.frame);
      detach(item.video);
      if (item.video !== videoTarget) item.video.remove();
    }
    update({
      videoStatus: receiveVideo ? 'waiting' : 'off',
      videoUid: null,
      lastVideoFrameAt: null,
    });
  }

  function newFrame(s, item) {
    const video = item.video;
    if (
      session !== s ||
      item !== s.picture ||
      !state.peerConnected ||
      !receiveVideo ||
      document.hidden ||
      !live(item.track) ||
      video.readyState < 2 ||
      video.paused ||
      !video.videoWidth ||
      !video.videoHeight
    )
      return;
    item.last = Date.now();
    state.lastVideoFrameAt = item.last;
    video.style.opacity = '1';
    update({ videoStatus: 'live', videoUid: remoteVideoUid ?? 'field' });
  }

  function checkPicture(s) {
    const item = s.picture;
    if (!item) return;
    const quality = item.video.getVideoPlaybackQuality?.();
    const count = quality
      ? quality.totalVideoFrames - quality.droppedVideoFrames
      : item.video.webkitDecodedFrameCount;
    if (Number.isFinite(count)) {
      if (count > (item.count ?? 0)) newFrame(s, item);
      item.count = count;
    }
    if (document.hidden || Date.now() - (item.last ?? item.start) > 3000) {
      item.video.style.opacity = '0';
      update({ videoStatus: 'stalled', videoUid: null, lastVideoFrameAt: null });
    }
  }

  function play(s) {
    if (!s.audio.srcObject || !state.playbackEnabled) return;
    const source = s.audio.srcObject;
    void s.audio.play().catch(() => {
      if (session === s && source === s.audio.srcObject)
        update({ playbackEnabled: false, autoplayBlocked: true });
    });
  }

  function syncIncoming(s) {
    if (session !== s) return;
    const link = state.peerConnected ? s.link : null;
    const audio = link?.sendAudio && live(link.audio) ? link.audio : null;
    if (s.audio.srcObject?.getAudioTracks()[0] !== audio && (audio || s.audio.srcObject)) {
      detach(s.audio);
      if (audio) {
        s.audio.srcObject = new MediaStream([audio]);
        play(s);
      }
      update({
        audioUids: audio ? [remoteUid ?? (director ? 'field' : 'director')] : [],
        autoplayBlocked: Boolean(audio && !state.playbackEnabled),
      });
    }
    const track = receiveVideo && link?.sendVideo && live(link.video) ? link.video : null;
    if (!track) return hidePicture(s);
    if (s.picture?.track === track) return;
    hidePicture(s);
    const video = mountVideo(videoTarget, track);
    video.style.opacity = '0';
    const item = (s.picture = { video, track, start: Date.now() });
    const frame = () => {
      if (s.picture !== item) return;
      newFrame(s, item);
      item.frame = video.requestVideoFrameCallback(frame);
    };
    item.frame = video.requestVideoFrameCallback?.(frame);
    update({ videoStatus: 'buffering' });
  }

  async function metrics(s) {
    if (!onMetrics || s.sampling) return;
    const link = s.link;
    let sample = {};
    if (link && state.peerConnected) {
      s.sampling = true;
      try {
        const rows = await link.pc.getStats();
        sample = readStats(rows, link.previous);
        link.previous = rows;
      } catch {
        /* Unsupported counters stay empty. */
      } finally {
        s.sampling = false;
      }
    }
    if (session !== s || s.link !== link) return;
    const local = state.micEnabled ? (sample.localLevel ?? null) : null;
    const remote = state.audioUids.length ? (sample.remoteLevel ?? null) : null;
    const video = state.videoStatus === 'live' && s.picture?.video;
    try {
      onMetrics({
        uplink: null,
        downlink: null,
        rttMs: sample.rttMs ?? null,
        userCount: state.peerConnected ? 2 : 1,
        lastVideoFrameAt: state.lastVideoFrameAt,
        videoWidth: video?.videoWidth ?? null,
        videoHeight: video?.videoHeight ?? null,
        videoFps: video ? (sample.videoFps ?? null) : null,
        videoKbps: video ? (sample.videoKbps ?? null) : null,
        sentVideoKbps: s.camera?.track ? (sample.sentVideoKbps ?? null) : null,
        sentVideoFps: s.camera?.track ? (sample.sentVideoFps ?? null) : null,
        audioKbps: state.audioUids.length ? (sample.audioKbps ?? null) : null,
        localLevel: local,
        remoteLevel: remote,
        fieldLevel: director ? remote : local,
      });
    } catch {
      /* UI errors do not affect the transport. */
    }
  }

  function dropLink(s) {
    const link = s.link;
    if (!link) return;
    s.link = null;
    s.announcement?.cancel();
    link.pc.close();
    update({ peerConnected: false, playbackEnabled: false });
    syncIncoming(s);
    // Do not deliver an already open device to a different peer after a reload.
    stopMic(s);
    stopCamera(s);
    void metrics(s);
  }

  function failLink(s, link) {
    if (session !== s || link !== s.link) return;
    post(s, 'bye');
    dropLink(s);
    update({ error: '本机音视频未接通，正在等待另一页重新连接。' });
  }

  async function negotiate(s, message) {
    const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
    const link = (s.link = {
      pc,
      id: message.from,
      epoch: director ? crypto.randomUUID() : message.epoch,
      lastSeen: Date.now(),
      waiting: Date.now(),
      writes: Promise.resolve(),
      receiveVideo: message.receiveVideo === true,
    });
    const current = () => session === s && s.link === link;
    pc.ontrack = ({ track }) => {
      if (!current()) return;
      link[track.kind] = track;
      track.onmute =
        track.onunmute =
        track.onended =
          () => {
            if (current()) syncIncoming(s);
          };
      syncIncoming(s);
    };
    pc.onconnectionstatechange = pc.oniceconnectionstatechange = () => {
      if (!current()) return;
      const states = [pc.connectionState, pc.iceConnectionState];
      if (states.includes('failed') || states.includes('closed')) return failLink(s, link);
      const connected =
        !states.includes('disconnected') &&
        (pc.connectionState === 'connected' ||
          (!pc.connectionState && ['connected', 'completed'].includes(pc.iceConnectionState)));
      if (connected) link.waiting = 0;
      else if (!link.waiting) link.waiting = Date.now();
      update({ peerConnected: connected, ...(connected && { error: null }) });
      syncIncoming(s);
    };
    try {
      if (director) {
        link.audioSender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
        pc.addTransceiver('video', { direction: 'recvonly' });
        const sdp = await localDescription(pc, await pc.createOffer());
        if (current()) post(s, 'offer', { sdp, receiveVideo });
      } else {
        await pc.setRemoteDescription({ type: 'offer', sdp: message.sdp });
        if (!current()) return;
        for (const transceiver of pc.getTransceivers()) {
          const audio = transceiver.receiver.track.kind === 'audio';
          transceiver.direction = audio ? 'sendrecv' : 'sendonly';
          if (audio) link.audioSender = transceiver.sender;
          else link.videoSender = transceiver.sender;
        }
        const sdp = await localDescription(pc, await pc.createAnswer());
        if (!current()) return;
        post(s, 'answer', { sdp });
        link.negotiated = true;
        await publish(s);
      }
    } catch {
      failLink(s, link);
    }
  }

  async function signal(s, data) {
    if (
      session !== s ||
      !data ||
      data.director !== !director ||
      typeof data.from !== 'string' ||
      (data.to && data.to !== s.id)
    )
      return;
    const link = s.link;
    if (link && data.from !== link.id) return;
    if (!link) {
      if (data.type === 'hello') {
        if (director) await negotiate(s, data);
        else post(s, 'hello', { to: data.from });
      } else if (
        !director &&
        data.type === 'offer' &&
        data.to === s.id &&
        typeof data.epoch === 'string'
      )
        await negotiate(s, data);
      return;
    }
    if (data.epoch !== link.epoch || data.to !== s.id) return;
    link.lastSeen = Date.now();
    if (data.type === 'bye') return dropLink(s);
    if (director && data.type === 'answer' && !link.negotiated) {
      await link.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      if (s.link !== link) return;
      link.negotiated = true;
      await publish(s);
    }
    if (data.type === 'media') {
      link.sendAudio = data.audio === true;
      link.sendVideo = data.video === true;
      if (!director && link.receiveVideo !== (data.receiveVideo === true)) {
        link.receiveVideo = data.receiveVideo === true;
        if (!link.receiveVideo) stopCamera(s, '工作台已停止画面共享。');
        await publish(s);
      }
      syncIncoming(s);
    }
  }

  async function join({ channel, uid } = {}) {
    if (session) throw new Error('请先退出上一次本机演练。');
    if (typeof channel !== 'string' || !/^[a-zA-Z0-9_-]{16,128}$/.test(channel))
      throw new Error('请使用两页共用的随机演练编号。');
    if (
      !globalThis.isSecureContext ||
      !globalThis.RTCPeerConnection ||
      !globalThis.BroadcastChannel ||
      !globalThis.crypto?.randomUUID
    )
      throw new Error('请在同一浏览器的本机地址打开演练。');
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname))
      throw new Error('本机演练仅支持本机回环地址。');
    const s = (session = {
      id: crypto.randomUUID(),
      audio: new Audio(),
      bus: new BroadcastChannel('scenesync-rehearsal-rtc:' + channel),
    });
    s.bus.onmessage = ({ data }) => {
      const link = s.link;
      void signal(s, data).catch(() => {
        if (session === s && link === s.link) failLink(s, link);
      });
    };
    window.addEventListener('pagehide', leave);
    s.timer = setInterval(() => {
      if (s.camera && !permitted()) stopCamera(s, '画面共享已关闭。');
      checkPicture(s);
      const now = Date.now();
      if (
        s.link &&
        (now - s.link.lastSeen > 12000 || (s.link.waiting && now - s.link.waiting > 12000))
      )
        failLink(s, s.link);
      if (!s.sentAt || now - s.sentAt > 1200) {
        pulse(s);
        s.sentAt = now;
      }
      void metrics(s);
    }, 400);
    update({ ...blank(), status: 'joined', videoStatus: receiveVideo ? 'waiting' : 'off' });
    pulse(s);
    return uid;
  }

  function setVideoEnabled(enabled) {
    receiveVideo = director && Boolean(enabled && videoTarget);
    if (session) {
      syncIncoming(session);
      pulse(session);
    }
  }

  function stopCamera(s, cameraError = null) {
    const camera = s.camera;
    if (!camera) return;
    s.camera = null;
    camera.cancel?.();
    stopStream(camera.stream);
    detach(camera.video);
    if (camera.video && camera.video !== cameraTarget) camera.video.remove();
    update({ cameraStatus: 'off', cameraSource: null, cameraError });
    void publish(s).catch(() => {});
  }

  async function setCameraEnabled(enabled, source = 'environment') {
    const s = session;
    if (!enabled) return s && stopCamera(s);
    if (!s || director || !permitted()) throw new Error('请等待工作台允许画面共享。');
    if (s.camera) return;
    const screen = source === 'screen';
    const visor = source === 'visor';
    const item = (s.camera = {});
    update({
      cameraStatus: 'starting',
      cameraSource: visor ? 'visor' : screen ? 'screen' : 'camera',
      cameraError: null,
    });
    try {
      // Invoke from the user's click, before yielding to a timer or signaling request.
      const stream = await getDevice(
        item,
        visor
          ? Promise.resolve(visorCanvas.captureStream(12))
          : screen
            ? navigator.mediaDevices.getDisplayMedia({
                video: { frameRate: { ideal: 12, max: 15 } },
                audio: false,
                selfBrowserSurface: 'exclude',
                monitorTypeSurfaces: 'exclude',
                systemAudio: 'exclude',
              })
            : navigator.mediaDevices.getUserMedia({
                video: {
                  facingMode: source === 'user' ? 'user' : 'environment',
                  width: { ideal: 960 },
                  height: { ideal: 540 },
                  frameRate: { ideal: 15 },
                },
                audio: false,
              }),
      );
      if (session !== s || s.camera !== item) return stopStream(stream);
      item.stream = stream;
      if (!permitted()) return stopCamera(s, '画面共享已关闭。');
      const track = (item.track = stream.getVideoTracks()[0]);
      if (stream.getAudioTracks().length || !track || track.readyState !== 'live')
        throw new Error();
      track.onended = () => {
        if (s.camera === item) stopCamera(s, '视频源已停止。');
      };
      item.video = mountVideo(cameraTarget, track);
      await publish(s);
      if (s.camera === item) update({ cameraStatus: 'published' });
    } catch {
      if (s.camera !== item) return;
      const text = visor
        ? '无法投送眼镜画面，请用本机 Chrome 打开。'
        : screen
          ? '未共享窗口，请检查浏览器和系统录屏权限。'
          : '相机未开启，请检查权限或设备占用。';
      stopCamera(s, text);
      throw new Error(text);
    }
  }

  function stopMic(s) {
    if (!s.mic) return;
    const mic = s.mic;
    s.mic = null;
    mic.cancel?.();
    stopStream(mic.stream);
    update({ micEnabled: false });
    void publish(s).catch(() => {});
  }

  async function setMicEnabled(enabled) {
    const s = session;
    if (!enabled) return s && stopMic(s);
    if (!s) throw new Error('请先加入本机演练。');
    if (s.announcement) throw new Error('播报中，请稍后开麦。');
    if (s.mic) return;
    const item = (s.mic = {});
    try {
      const stream = await getDevice(
        item,
        navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        }),
      );
      if (session !== s || s.mic !== item) return stopStream(stream);
      item.stream = stream;
      const track = (item.track = stream.getAudioTracks()[0]);
      if (!track || track.readyState !== 'live') throw new Error();
      track.onended = () => {
        if (s.mic === item) stopMic(s);
      };
      await publish(s);
      if (s.mic === item) update({ micEnabled: true });
    } catch {
      if (s.mic !== item) return;
      stopMic(s);
      throw new Error('麦克风未开启，请检查权限或设备占用。');
    }
  }

  function setPlaybackEnabled(enabled) {
    const s = session;
    if (!s) return;
    if (!enabled) s.audio.pause();
    update({ playbackEnabled: !!enabled, autoplayBlocked: !enabled && !!s.audio.srcObject });
    if (enabled) play(s);
  }

  // If the dashboard already has PCM, publish it via the existing audio
  // transceiver. This adapter never contacts a speech provider.
  async function announce(pcm, { sampleRate = 24000 } = {}) {
    const s = session;
    if (!director || !s?.link?.negotiated || !state.peerConnected)
      throw new Error('请先接通虚拟眼镜。');
    if (s.mic || s.announcement) throw new Error('请先关麦或等待上次播报结束。');
    if (!pcm?.byteLength) throw new Error('没有可播放的音频。');
    const context = new AudioContext({ sampleRate });
    let source;
    let timer;
    let cancel;
    const interrupted = new Promise((_, reject) => {
      cancel = () => reject(new Error('播报中断。'));
    });
    const item = (s.announcement = { cancel });
    try {
      const samples = new Int16Array(
        pcm.buffer ?? pcm,
        pcm.byteOffset ?? 0,
        Math.floor(pcm.byteLength / 2),
      );
      const buffer = context.createBuffer(1, samples.length, sampleRate);
      const content = buffer.getChannelData(0);
      for (let i = 0; i < content.length; i++) content[i] = samples[i] / 32768;
      const output = context.createMediaStreamDestination();
      source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(output);
      item.track = output.stream.getAudioTracks()[0];
      timer = setTimeout(cancel, 5000 + buffer.duration * 1000);
      await Promise.race([context.resume(), interrupted]);
      await Promise.race([publish(s), interrupted]);
      const done = new Promise((resolve) => {
        source.onended = resolve;
      });
      source.start();
      await Promise.race([done, interrupted]);
      return buffer.duration;
    } finally {
      clearTimeout(timer);
      if (source) {
        try {
          source.stop();
        } catch {
          /* Never started. */
        }
        source.disconnect();
      }
      item.track?.stop();
      void context.close().catch(() => {});
      s.announcement = null;
      if (session === s) void publish(s).catch(() => {});
    }
  }

  async function captureFrame() {
    const s = session;
    if (director) {
      if (
        !s?.picture ||
        !receiveVideo ||
        state.videoStatus !== 'live' ||
        Date.now() - s.picture.last > 3000
      )
        throw new Error('请等待现场视频接通。');
      return jpeg(s.picture.video, s.picture.track);
    }
    if (!s?.camera || !permitted() || state.cameraStatus !== 'published')
      throw new Error('请先投送眼镜屏、开启相机或共享窗口。');
    return jpeg(s.camera.video, s.camera.track);
  }

  async function leave() {
    const s = session;
    if (!s) return;
    clearInterval(s.timer);
    window.removeEventListener('pagehide', leave);
    if (s.link) post(s, 'bye');
    s.bus.close();
    s.bus.onmessage = null;
    dropLink(s);
    stopCamera(s);
    stopMic(s);
    detach(s.audio);
    session = null;
    update(blank());
  }

  return {
    join,
    leave,
    getState,
    setMicEnabled,
    setCameraEnabled,
    captureFrame,
    setVideoEnabled,
    setPlaybackEnabled,
    retryPlayback: () => setPlaybackEnabled(true),
    announce,
  };
}

export function createDirectorRtc(options) {
  return createPeer(true, options);
}
export function createFieldRtc(options) {
  return createPeer(false, options);
}
