const SDK_URL = '/scenesync/vendor/agora-rtc.js';
let sdkLoad;

function loadSdk() {
  if (globalThis.AgoraRTC) return Promise.resolve(globalThis.AgoraRTC);
  sdkLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SDK_URL;
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('无法加载声网 RTC SDK，请检查网络后重试。'));
    };
    const timeout = setTimeout(fail, 15_000);
    script.onload = () => {
      clearTimeout(timeout);
      if (globalThis.AgoraRTC) resolve(globalThis.AgoraRTC);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  }).catch((error) => {
    sdkLoad = undefined;
    throw error;
  });
  return sdkLoad;
}

function initialState() {
  return {
    status: 'idle',
    micEnabled: false,
    audioUids: [],
    videoUid: null,
    videoStatus: 'off',
    lastVideoFrameAt: null,
    cameraStatus: 'off',
    cameraError: null,
    autoplayBlocked: false,
    tokenStatus: null,
    tokenExpiresAt: null,
    error: null,
  };
}

function failure(message, error) {
  // SDK messages can contain connection details. Only expose its error code.
  const code = error?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)
    ? `${message} (${code})`
    : message;
}

// Track and network statistics may be unavailable while the SDK replaces transports.
function readMetric(read) {
  try {
    return read();
  } catch {
    return null;
  }
}

async function within(operation, ms) {
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('声网连接超时。')), ms);
    });
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function networkGrade(value) {
  return Number.isInteger(value) && value >= 1 && value <= 6 ? value : null;
}

function peakLevel(tracks) {
  let peak = null;
  for (const track of tracks) {
    if (!track || track.enabled === false || track.muted) continue;
    const stream = readMetric(() => track.getMediaStreamTrack?.());
    if (stream && (stream.muted || stream.readyState === 'ended' || stream.enabled === false))
      continue;
    const level = readMetric(() => track.getVolumeLevel?.());
    if (Number.isFinite(level) && level >= 0 && level <= 1) {
      peak = Math.max(peak ?? 0, Math.round(level * 100));
    }
  }
  return peak;
}

function speaker(local, remote) {
  if (local === null && remote === null) return null;
  // Agora recommends an audio level above 0.6 as an indication of speech.
  if (local > 60) return remote > 60 ? 'both' : 'local';
  return remote > 60 ? 'remote' : 'none';
}

function positive(value) {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

function kbps(bps) {
  return Number.isFinite(bps) && bps >= 0 ? Math.round(bps / 1000) : null;
}

function observeMetrics(session, onMetrics) {
  const { client, media, fieldUid, agentUid } = session;
  let nextStats = 0;
  let quality;
  let stats;
  let sent, micBytes, micPacketAt, micSoundAt;
  function report(localLevel, remoteLevel, fieldLevel, agentAudio = null) {
    const video = session.video;
    const live = video?.lastFrameAt && Date.now() - video.lastFrameAt < 3000;
    const audioRates = Array.from(media.audio.values(), (entry) =>
      entry.lastPacketAt && Date.now() - entry.lastPacketAt < 4500
        ? entry.stats?.receiveBitrate
        : null,
    ).filter((value) => Number.isFinite(value) && value >= 0);
    const camera = session.camera?.published && session.camera === sent?.camera ? sent.stats : null;
    try {
      onMetrics({
        uplink: networkGrade(quality?.uplinkNetworkQuality),
        downlink: networkGrade(quality?.downlinkNetworkQuality),
        rttMs: Number.isFinite(stats?.RTT) && stats.RTT > 0 ? Math.round(stats.RTT) : null,
        userCount:
          Number.isInteger(stats?.UserCount) && stats.UserCount > 0 ? stats.UserCount : null,
        lastVideoFrameAt: live ? video.lastFrameAt : null,
        videoWidth: live ? positive(video.player?.videoWidth) : null,
        videoHeight: live ? positive(video.player?.videoHeight) : null,
        videoFps: live ? positive(video.stats?.receiveFrameRate) : null,
        videoKbps: live ? kbps(video.stats?.receiveBitrate) : null,
        talk: !!session.talk,
        talkSent: session.talkSent,
        micPacketAt,
        micSoundAt,
        sentVideoKbps: kbps(camera?.sendBitrate),
        sentVideoFps: positive(camera?.sendFrameRate),
        audioKbps: audioRates.length ? kbps(audioRates.reduce((sum, v) => sum + v, 0)) : null,
        agentAudio,
        fieldLevel,
        localLevel,
        remoteLevel,
        speaking: speaker(localLevel, remoteLevel),
      });
    } catch {
      // A dashboard error must not interrupt a call or session cleanup.
      console.error('导演端 RTC 指标回调失败');
    }
  }

  const timer = setInterval(() => {
    const now = Date.now();
    // An assistant is identified by the server, never inferred from the loudest
    // speaker. Keep evidence on this subscription so it cannot survive a rejoin.
    const agent = agentUid != null && agentUid !== fieldUid && media.audio.get(agentUid);
    const level = agent?.track ? peakLevel([agent.track]) : null;
    if (level > 4 && (!agent.peak || level >= agent.peak.level)) {
      agent.peak = { level, at: now };
    }
    if (now >= nextStats) {
      quality = readMetric(() => client.getNetworkQuality?.());
      stats = readMetric(() => client.getRTCStats?.());
      if (session.video) {
        session.video.stats = readMetric(() => client.getRemoteVideoStats?.()?.[session.video.uid]);
      }
      const camera = session.camera;
      const localStats = camera?.published ? readMetric(() => client.getLocalVideoStats?.()) : null;
      sent =
        localStats?.sendBytes > (camera?.lastBytes ?? 0) ? { camera, stats: localStats } : null;
      if (camera && localStats) camera.lastBytes = localStats.sendBytes;
      const micStats = session.mic ? readMetric(() => client.getLocalAudioStats?.()) : null;
      if (micStats?.sendBytes > (micBytes ?? 0) || micStats?.sendBitrate > 0) micPacketAt = now;
      micBytes = micStats?.sendBytes;
      const audio = readMetric(() => client.getRemoteAudioStats?.());
      for (const entry of media.audio.values()) {
        if (!entry.track) continue;
        const next = audio?.[entry.uid];
        const advanced =
          next?.receiveBytes > (entry.lastBytes ?? 0) ||
          next?.receivePackets > (entry.lastPackets ?? 0);
        if (advanced) entry.lastPacketAt = now;
        if (Number.isFinite(next?.receiveBytes)) entry.lastBytes = next.receiveBytes;
        if (Number.isFinite(next?.receivePackets)) entry.lastPackets = next.receivePackets;
        if (entry === agent) {
          // Corroborate short utterances with fresh counters in the same sample
          // window. A cached level after packets have stopped is not evidence.
          if (advanced && entry.peak && now - entry.peak.at < 4500) entry.sound = entry.peak;
          entry.peak = null;
        }
        entry.stats = next;
      }
      nextStats = now + 2000;
    }
    // Include published announcements. Only measure remote tracks we subscribed to.
    const local = peakLevel(
      session.talk ? [session.mic] : (readMetric(() => client.localTracks) ?? []),
    );
    if (session.mic && local > 4) micSoundAt = now;
    let remote = null;
    let field = null;
    for (const entry of media.audio.values()) {
      if (!entry.lastPacketAt || now - entry.lastPacketAt >= 4500) continue;
      const volume = entry === agent ? level : peakLevel([entry.track]);
      if (volume === null) continue;
      remote = Math.max(remote ?? 0, volume);
      if (entry.uid === fieldUid) field = volume;
    }
    const agentAudio = agent?.track
      ? {
          packetAt: now - agent.lastPacketAt < 4500 ? agent.lastPacketAt : null,
          sound: agent.sound && now - agent.sound.at < 15_000 ? agent.sound : null,
        }
      : null;
    report(local, remote, field, agentAudio);
  }, 200);

  return () => {
    clearInterval(timer);
    quality = null;
    stats = null;
    sent = null;
    report(null, null, null);
  };
}

/**
 * Join with the director-token response. Joins are listen-only until setMicEnabled(true).
 * remoteUid identifies the field audio meter. Video is limited to remoteVideoUid
 * (defaults to remoteUid). A field browser needs explicit camera permission per start.
 * agentUid enables separate packet and recent audio peak evidence for the assistant.
 * Call retryPlayback synchronously from a click when autoplayBlocked is true.
 * renewCredentials({uid}) must return a fresh token for this same UID, app and channel.
 * Optional onMetrics reports aggregate levels (0–100), network grades (1 best to 6 offline),
 * edge RTT in ms and channel membership. Unavailable or disconnected readings are null.
 */
export function createDirectorRtc({
  onState = () => {},
  onMetrics,
  videoTarget,
  remoteUid,
  remoteVideoUid,
  agentUid,
  renewCredentials,
  cameraTarget,
  canPublishCamera,
  directorSend,
  sdk,
} = {}) {
  let state = initialState();
  let videoEnabled = Boolean(videoTarget);
  let monitorAgent = false;
  function playRemote(session, entry) {
    if (!entry.track) return;
    if (entry.uid === session.agentUid && session.agentUid !== session.fieldUid && !monitorAgent) {
      entry.track.stop();
      return;
    }
    entry.track.play();
  }
  async function setAgentRelay(enabled) {
    const session = active;
    if (!session) return;
    session.agentRelay?.abort();
    if (!enabled) return;
    const track = session.media.audio.get(session.agentUid)?.track;
    if (!track || !directorSend?.enabled())
      throw new Error('等待新版眼镜和助手接入，请关闭仅声网选项。');
    try {
      await within(startTalk(session, track, true), 5000);
    } catch (error) {
      session.agentRelay?.abort();
      throw error;
    }
  }
  function setAgentMonitor(enabled) {
    monitorAgent = Boolean(enabled);
    const entry = active?.media.audio.get(active.agentUid);
    if (entry) playRemote(active, entry);
  }
  let active = null;
  let leaving = null;
  let stopMetrics = null;

  function getState() {
    return { ...state, audioUids: [...state.audioUids] };
  }

  function update(patch) {
    const previousStatus = state.status;
    state = { ...state, ...patch };
    if (state.status !== previousStatus && typeof onMetrics === 'function') {
      const stop = stopMetrics;
      stopMetrics = state.status === 'joined' ? observeMetrics(active, onMetrics) : null;
      stop?.();
    }
    try {
      onState(getState());
    } catch (error) {
      console.error('导演端 RTC 状态回调失败', error);
    }
  }

  function videoState(videoStatus, entry) {
    const live = videoStatus === 'live';
    const videoUid = live ? entry.uid : null;
    if (state.videoStatus !== videoStatus || state.videoUid !== videoUid) {
      if (videoTarget) videoTarget.style.opacity = live ? '1' : '0';
      update({ videoStatus, videoUid, lastVideoFrameAt: live ? entry.lastFrameAt : null });
    }
  }

  function updateMedia(session) {
    const audioUids = Array.from(session.media.audio.values())
      .filter((entry) => entry.track)
      .map((entry) => entry.uid);
    update({
      audioUids,
      ...(!audioUids.length && !session.video && { autoplayBlocked: false }),
    });
  }

  // A subscription, a decoded key frame, or a running video clock alone cannot
  // establish that a new frame has reached the visible player.
  function monitorPlayer(session, entry) {
    const player = videoTarget.querySelector('video');
    if (!player) return;
    if (entry.player !== player) {
      entry.player?.cancelVideoFrameCallback?.(entry.frameCallback);
      entry.player = player;
      entry.lastCount = null;
      entry.lastFrameAt = null;
      videoState('buffering');
      if (player.requestVideoFrameCallback) {
        const presented = () => {
          if (active !== session || session.video !== entry || entry.player !== player) return;
          markFrame(session, entry);
          entry.frameCallback = player.requestVideoFrameCallback(presented);
        };
        entry.frameCallback = player.requestVideoFrameCallback(presented);
      }
    }
    // Some browsers throttle compositor callbacks on invisible video elements.
    // Require an advancing counter and exclude frames dropped before presentation.
    const quality = player.getVideoPlaybackQuality?.();
    const count = quality
      ? quality.totalVideoFrames - quality.droppedVideoFrames
      : player.webkitDecodedFrameCount;
    if (Number.isFinite(count)) {
      if (entry.lastCount != null && count > entry.lastCount) markFrame(session, entry);
      entry.lastCount = count;
    }
  }

  function markFrame(session, entry) {
    if (session.video !== entry || state.status !== 'joined' || !videoEnabled) return;
    if (globalThis.document?.hidden || !videoTarget.getClientRects().length) return;
    const player = entry.player;
    if (player.paused || player.readyState < 2 || !player.videoWidth || !player.videoHeight) return;
    const stream = readMetric(() => entry.track.getMediaStreamTrack());
    if (stream?.muted || stream?.readyState === 'ended') return;
    entry.lastFrameAt = Date.now();
    state.lastVideoFrameAt = entry.lastFrameAt;
    session.retry.delete('video');
    videoState('live', entry);
  }

  function removeMedia(session, uid, kind, next = 'waiting') {
    const media = session.media[kind];
    const entry = media?.get(uid);
    if (!entry) return;
    media.delete(uid);
    if (kind === 'audio' && uid === session.agentUid) session.agentRelay?.abort();
    entry.detach?.();
    if (kind === 'video') {
      session.video = null;
      entry.player?.cancelVideoFrameCallback?.(entry.frameCallback);
    }
    entry.track?.stop();
    if (kind === 'video') {
      videoTarget.replaceChildren();
      if (active === session) videoState(videoEnabled ? next : 'off');
    }
    if (active === session) updateMedia(session);
  }

  function retryLater(session, kind, uid) {
    const key = kind === 'video' ? 'video' : uid;
    const wait = Math.min(8000, (session.retry.get(key)?.wait ?? 500) * 2);
    session.retry.set(key, { wait, until: Date.now() + wait });
  }

  function unsubscribeVideo(session, uid, next) {
    removeMedia(session, uid, 'video', next);
    if (session.unsubscribing) return;
    session.unsubscribing = within(session.client.unsubscribe(uid, 'video'), 5000)
      .catch(() => {})
      .finally(() => {
        session.unsubscribing = null;
        reconcile(session);
      });
  }

  async function subscribe(session, user, kind) {
    if (active !== session || state.status !== 'joined') return;
    const uid = user.uid;
    if (kind !== 'audio' && kind !== 'video') return;
    if (kind === 'video' && (!videoEnabled || uid !== session.videoUid || session.unsubscribing))
      return;
    if (session.retry.get(kind === 'video' ? 'video' : uid)?.until > Date.now()) return;
    const media = session.media[kind];
    if (media.has(uid)) return;
    const entry = { uid, track: null, started: Date.now() };
    media.set(uid, entry);
    if (kind === 'video') videoState('subscribing');
    try {
      const existing = kind === 'video' ? user.videoTrack : user.audioTrack;
      const track = existing ?? (await within(session.client.subscribe(user, kind), 10000));
      if (active !== session || media.get(uid) !== entry) {
        if (active === session && kind === 'video' && !videoEnabled) {
          await session.client.unsubscribe(uid, kind).catch(() => {});
        }
        return;
      }
      entry.track = track;
      if (kind === 'audio') {
        if (uid === session.agentUid) {
          // A replacement track may retain the old UID's cumulative counters.
          const baseline = readMetric(() => session.client.getRemoteAudioStats?.()?.[uid]);
          entry.lastBytes = baseline?.receiveBytes;
          entry.lastPackets = baseline?.receivePackets;
        }
        playRemote(session, entry);
        session.retry.delete(uid);
      } else {
        session.video = entry;
        const native = track.getMediaStreamTrack();
        const gap = () => {
          if (active !== session || session.video !== entry) return;
          entry.lastFrameAt = null;
          entry.started = Date.now();
          videoState('stalled');
        };
        native.addEventListener('mute', gap);
        native.addEventListener('ended', gap);
        entry.detach = () => {
          native.removeEventListener('mute', gap);
          native.removeEventListener('ended', gap);
        };
        videoState('buffering');
        track.play(videoTarget, { mirror: false, fit: 'contain' });
        monitorPlayer(session, entry);
      }
      if (state.error?.startsWith('无法接入远端')) update({ error: null });
      updateMedia(session);
    } catch (error) {
      if (active !== session || media.get(uid) !== entry) return;
      retryLater(session, kind, uid);
      removeMedia(session, uid, kind, 'error');
      update({
        error: failure(
          kind === 'audio' ? '无法接入远端音频，正在重试。' : '无法接入远端视频，正在重试。',
          error,
        ),
      });
    }
  }

  // Recover missed events and transient subscription failures without republishing
  // local devices. The SDK can emit user-published before the join promise settles.
  function reconcile(session) {
    if (active !== session || state.status !== 'joined') return;
    const users = session.client.remoteUsers ?? [];
    for (const kind of ['audio', 'video']) {
      const flag = kind === 'audio' ? 'hasAudio' : 'hasVideo';
      for (const entry of session.media[kind].values()) {
        const user = users.find((candidate) => candidate.uid === entry.uid);
        const track = kind === 'audio' ? user?.audioTrack : user?.videoTrack;
        if (!user?.[flag] || (entry.track && track && track !== entry.track)) {
          removeMedia(session, entry.uid, kind);
        }
      }
      for (const user of users) if (user[flag]) void subscribe(session, user, kind);
    }
  }

  function checkMedia(session) {
    if (active !== session || state.status !== 'joined') return;
    const now = Date.now();
    if (session.credentials.tokenExpiresAt <= now) return rejoin(session, true);
    if (session.camera && !cameraAllowed(session))
      closeCamera(session, '共享授权失效，相机已关闭。');
    const entry = session.media.video.get(session.videoUid);
    if (entry) {
      if (entry.track) monitorPlayer(session, entry);
      const age = now - (entry.lastFrameAt ?? entry.started);
      if (age >= (entry.lastFrameAt ? 3000 : 9000)) {
        // Hide immediately. Do not churn subscriptions in background tabs.
        videoState('stalled');
        if (!globalThis.document?.hidden && videoTarget.getClientRects().length && age >= 5000) {
          retryLater(session, 'video', entry.uid);
          unsubscribeVideo(session, entry.uid, 'stalled');
        }
      }
    }
    if (now >= session.nextSync) {
      session.nextSync = now + 1500;
      reconcile(session);
    }
  }

  function watch(session, target, event, callback) {
    const listener = (...args) => {
      if (active === session) callback(...args);
    };
    target.on(event, listener);
    session.unwatch.push(() => target.off(event, listener));
  }

  function closeLocal(track) {
    if (!track) return;
    try {
      track.stop();
    } catch {
      // The player can already be detached during SDK disconnect.
    }
    track.close();
  }

  function stopTalk(session) {
    session.talk?.abort();
    session.talk = null;
  }
  function startTalk(session, track, agent = false) {
    const ctx = new AudioContext({ sampleRate: 16000 });
    const input = ctx.createMediaStreamSource(new MediaStream([track.getMediaStreamTrack()]));
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const cancel = new AbortController();
    if (agent) session.agentRelay = cancel;
    else session.talk = cancel;
    cancel.signal.addEventListener(
      'abort',
      () => {
        processor.onaudioprocess = null;
        input.disconnect();
        processor.disconnect();
        void ctx.close().catch(() => {});
      },
      { once: true },
    );
    let busy = false;
    processor.onaudioprocess = (event) => {
      if (
        busy ||
        cancel.signal.aborted ||
        (agent
          ? session.media.audio.get(session.agentUid)?.track !== track
          : session.mic !== track || !state.micEnabled)
      )
        return;
      const samples = event.inputBuffer.getChannelData(0);
      const bytes = new Uint8Array(samples.length * 2);
      for (let j = 0; j < samples.length; j++) {
        const value = Math.round(Math.min(1, Math.max(-1, samples[j])) * 32767);
        bytes[j * 2] = value;
        bytes[j * 2 + 1] = value >> 8;
      }
      if (agent && !samples.some((v) => Math.abs(v) > 0.001)) return;
      busy = true;
      directorSend(btoa(String.fromCharCode(...bytes)), cancel.signal, agent)
        .then(() => {
          if (!agent && !cancel.signal.aborted) session.talkSent = Date.now();
        })
        .catch(() => {
          if (!agent && !cancel.signal.aborted) session.talkSent = 0;
        })
        .finally(() => {
          busy = false;
        });
    };
    input.connect(processor);
    processor.connect(ctx.destination);
    return ctx.resume();
  }

  function closeMic(session) {
    stopTalk(session);
    const track = session.mic;
    session.mic = null;
    closeLocal(track);
  }

  function cameraAllowed(session) {
    return (
      active === session &&
      state.status === 'joined' &&
      cameraTarget &&
      !globalThis.document?.hidden &&
      canPublishCamera?.() === true
    );
  }

  function closeCamera(session, cameraError = null) {
    const camera = session.camera;
    if (!camera) return;
    session.camera = null;
    if (camera.track) {
      camera.track.off('track-ended', camera.ended);
      // Release the device immediately, even if the network is unavailable.
      if (camera.published) void session.client.unpublish(camera.track).catch(() => {});
      closeLocal(camera.track);
    }
    cameraTarget.replaceChildren();
    if (active === session) update({ cameraStatus: 'off', cameraError });
  }

  // Called only from a field user's direct opt-in. A late permission result
  // cannot resume a revoked share, a backgrounded page, or a previous call.
  async function setCameraEnabled(enabled, facingMode = 'environment') {
    const session = active;
    if (!enabled) {
      if (session) closeCamera(session);
      return;
    }
    if (!session || !cameraAllowed(session)) throw new Error('请等待工作台允许共享。');
    if (!globalThis.isSecureContext) throw new Error('请在可信 HTTPS 或本机打开。');
    if (session.camera) return;
    const camera = { published: false };
    session.camera = camera;
    update({ cameraStatus: 'starting', cameraError: null });
    try {
      const track = await session.sdk.createCameraVideoTrack({
        facingMode,
        encoderConfig: { width: 640, height: 360, frameRate: 12, bitrateMin: 80, bitrateMax: 400 },
        optimizationMode: 'motion',
      });
      if (session.camera !== camera) return closeLocal(track);
      camera.track = track;
      camera.ended = () => {
        if (session.camera === camera) closeCamera(session, '相机已停止，请检查设备与权限。');
      };
      track.on('track-ended', camera.ended);
      if (!cameraAllowed(session)) return closeCamera(session);
      track.play(cameraTarget, { mirror: false, fit: 'contain' });
      await within(session.client.publish(track), 12000);
      if (session.camera !== camera) {
        void session.client.unpublish(track).catch(() => {});
        return;
      }
      camera.published = true;
      if (!cameraAllowed(session)) return closeCamera(session);
      update({ cameraStatus: 'published' });
    } catch (error) {
      if (session.camera !== camera) return;
      const detail = failure('无法开启视频，请检查相机权限与网络。', error);
      closeCamera(session, detail);
      throw new Error(detail);
    }
  }

  function interruptMedia(session) {
    session.cancelAnnouncement?.();
    closeCamera(session, '连接中断，相机已关闭。');
    for (const kind of ['audio', 'video']) {
      for (const uid of session.media[kind].keys()) removeMedia(session, uid, kind);
    }
    session.retry.clear();
  }

  function endSession(session, finalState = {}) {
    active = null;
    clearInterval(session.timer);
    clearTimeout(session.rejoinTimer);
    clearTimeout(session.renewTimer);
    interruptMedia(session);
    // A pending microphone permission prompt cannot be cancelled. Its track is
    // closed as soon as it resolves, even if another session has already joined.
    const cleanup = Promise.resolve().then(async () => {
      try {
        // Do not race Agora leave against an in-flight Agora join.
        if (session.joinRequest) await within(session.joinRequest, 3000).catch(() => {});
        if (session.client && session.client.connectionState !== 'DISCONNECTED') {
          await within(session.client.leave(), 5000);
        }
      } catch (error) {
        finalState = {
          ...finalState,
          status: 'error',
          error: failure('无法退出 RTC 预览。', error),
        };
      } finally {
        leaving = null;
        update({ ...initialState(), ...finalState });
      }
    });
    leaving = cleanup;
    session.agentRelay?.abort();
    for (const remove of session.unwatch) remove();
    closeMic(session);
    update({ ...initialState(), status: 'leaving' });
    return cleanup;
  }

  async function freshCredentials(session) {
    const { appId, channel, uid } = session.credentials;
    const next = await within(renewCredentials({ uid }), 12000);
    if (
      next?.uid !== uid ||
      next.channel !== channel ||
      next.appId !== appId ||
      typeof next.token !== 'string' ||
      !next.token ||
      !Number.isFinite(next.tokenExpiresAt) ||
      next.tokenExpiresAt <= Date.now()
    ) {
      throw new Error('声网续签凭证无效。');
    }
    return next;
  }

  function scheduleRenewal(session, delay) {
    clearTimeout(session.renewTimer);
    if (!renewCredentials) return;
    const remaining = session.credentials.tokenExpiresAt - Date.now();
    // A session near its hard deadline cannot be extended indefinitely.
    if (delay == null && remaining <= 45000) return;
    session.renewTimer = setTimeout(() => void renewSession(session), delay ?? remaining - 45000);
  }

  async function renewSession(session) {
    if (active !== session || session.renewing || session.recovering) return;
    if (!renewCredentials) return update({ tokenStatus: 'expiring' });
    const round = session.round;
    session.renewing = true;
    try {
      const next = await freshCredentials(session);
      if (active !== session || session.round !== round) return;
      await within(session.client.renewToken(next.token), 8000);
      if (active !== session || session.round !== round) return;
      session.credentials = next;
      update({ tokenStatus: 'valid', tokenExpiresAt: next.tokenExpiresAt });
      scheduleRenewal(session);
    } catch {
      if (active !== session || session.round !== round) return;
      update({ tokenStatus: 'expiring' });
      scheduleRenewal(session, 5000);
    } finally {
      session.renewing = false;
    }
  }

  function connected(session) {
    session.joined = true;
    session.recovering = false;
    session.nextSync = 0;
    update({
      status: 'joined',
      tokenStatus: 'valid',
      error: null,
      tokenExpiresAt: session.credentials.tokenExpiresAt,
      videoStatus: videoEnabled ? 'waiting' : 'off',
    });
    scheduleRenewal(session);
    reconcile(session);
  }

  // The SDK performs transient reconnection itself. Only rejoin on a terminal
  // network failure or token expiry. Do not reopen the microphone or camera.
  function rejoin(session, expired) {
    if (active !== session || session.recovering || !session.joined) return;
    session.recovering = true;
    session.joined = false;
    session.round++;
    clearTimeout(session.renewTimer);
    interruptMedia(session);
    closeMic(session);
    session.micChange = null;
    update({ status: 'reconnecting', micEnabled: false, autoplayBlocked: false });
    let attempts = 0;
    const attempt = async () => {
      if (active !== session) return;
      try {
        const client = session.client;
        if (client.connectionState !== 'DISCONNECTED') await within(client.leave(), 5000);
        if (active !== session) return;
        if (expired || session.credentials.tokenExpiresAt <= Date.now() + 5000) {
          if (!renewCredentials) throw new Error('需要重新获取凭证。');
          session.credentials = await freshCredentials(session);
        }
        if (active !== session) return;
        const { appId, channel, token, uid } = session.credentials;
        session.joinRequest = client.join(appId, channel, token, uid);
        await within(session.joinRequest, 25000);
        if (active === session) connected(session);
      } catch {
        if (active !== session) return;
        if (++attempts < 4 && (!expired || renewCredentials)) {
          session.rejoinTimer = setTimeout(attempt, 1000 * 2 ** attempts);
          return;
        }
        void endSession(session, {
          status: 'disconnected',
          tokenStatus: expired ? 'expired' : null,
          error: expired ? '声网凭证已过期，请重新加入。' : '网络恢复失败，请检查网络后重新加入。',
        });
      }
    };
    session.rejoinTimer = setTimeout(attempt, 500);
  }

  async function join(credentials) {
    if (active || leaving) throw new Error('请先退出当前 RTC 预览，再重新加入。');
    const { appId, channel, uid, token, tokenExpiresAt } = credentials ?? {};
    if (
      ![appId, channel, uid, token].every((value) => typeof value === 'string' && value.length) ||
      !Number.isFinite(tokenExpiresAt)
    ) {
      const error = '后端返回的导演端 RTC 凭证格式无效。';
      update({ ...initialState(), status: 'error', error });
      throw new Error(error);
    }
    if (tokenExpiresAt <= Date.now()) {
      const error = '导演端 RTC 令牌已过期，请重新加入预览以获取新令牌。';
      update({ ...initialState(), status: 'error', tokenStatus: 'expired', tokenExpiresAt, error });
      throw new Error(error);
    }
    const session = {
      unwatch: [],
      agentUid,
      fieldUid: remoteUid ?? credentials.remoteUid,
      videoUid: remoteVideoUid ?? credentials.remoteVideoUid ?? remoteUid ?? credentials.remoteUid,
      credentials,
      retry: new Map(),
      nextSync: 0,
      round: 0,
      media: { audio: new Map(), video: new Map() },
      video: null,
      mic: null,
      micChange: null,
      cancelAnnouncement: null,
      joined: false,
    };
    active = session;
    update({ ...initialState(), status: 'joining', tokenStatus: 'valid', tokenExpiresAt });
    let message = '无法加载声网 RTC SDK，请检查网络后重试。';
    try {
      session.sdk = sdk ?? (await loadSdk());
      if (active !== session) return;
      message = '无法加入 RTC 频道。';
      if (session.sdk.checkSystemRequirements?.() === false) {
        message = '此浏览器不满足声网 RTC 的运行要求。';
        throw new Error(message);
      }
      const client = (session.client = session.sdk.createClient({ mode: 'rtc', codec: 'vp8' }));
      watch(session, client, 'user-published', (user, kind) => void subscribe(session, user, kind));
      watch(session, client, 'user-unpublished', (user, kind) =>
        removeMedia(session, user.uid, kind),
      );
      watch(session, client, 'user-left', (user) => {
        removeMedia(session, user.uid, 'audio');
        removeMedia(session, user.uid, 'video');
      });
      watch(session, client, 'connection-state-change', (current, previous, reason) => {
        if (!session.joined) return;
        if (current === 'RECONNECTING') {
          interruptMedia(session);
          update({ status: 'reconnecting' });
        }
        if (current === 'CONNECTED' && state.status === 'reconnecting') connected(session);
        if (current === 'DISCONNECTED') {
          if (reason === 'TOKEN_EXPIRE' || reason === 'NETWORK_ERROR') {
            rejoin(session, reason === 'TOKEN_EXPIRE');
          } else {
            void endSession(session, { status: 'disconnected' });
          }
        }
      });
      watch(session, client, 'token-privilege-will-expire', () => void renewSession(session));
      watch(session, client, 'token-privilege-did-expire', () => rejoin(session, true));
      watch(session, session.sdk, 'autoplay-failed', () => {
        if (session.media.audio.size || session.media.video.size) update({ autoplayBlocked: true });
      });
      session.joinRequest = client.join(appId, channel, token, uid);
      await within(session.joinRequest, 25000);
      if (active !== session) return;
      if (videoTarget) {
        const hideOldFrame = () => {
          if (document.hidden && session.video) {
            session.video.lastFrameAt = null;
            session.video.started = Date.now();
            videoState('buffering');
          }
        };
        document.addEventListener('visibilitychange', hideOldFrame);
        session.unwatch.push(() => document.removeEventListener('visibilitychange', hideOldFrame));
      }
      session.timer = setInterval(() => checkMedia(session), 450);
      connected(session);
      return uid;
    } catch (error) {
      if (active !== session) return;
      const detail = failure(message, error);
      await endSession(session, { status: 'error', error: detail });
      throw new Error(detail);
    }
  }

  function setMicEnabled(enabled) {
    const session = active;
    if (!session || !session.joined)
      return Promise.reject(new Error('加入 RTC 预览后即可使用麦克风。'));
    if (enabled && session.cancelAnnouncement)
      return Promise.reject(new Error('正在播报，请稍后再开启麦克风。'));
    const round = session.round;
    const change = (session.micChange ?? Promise.resolve()).then(async () => {
      if (active !== session || session.round !== round || enabled === state.micEnabled) return;
      let message = enabled ? '无法开启 RTC 麦克风。' : '无法关闭 RTC 麦克风。';
      try {
        if (enabled && session.mic && directorSend?.enabled()) closeMic(session);
        if (enabled && !session.mic) {
          if (globalThis.isSecureContext === false) {
            message = '麦克风权限要求使用 HTTPS 或本机回环地址。';
            throw new Error(message);
          }
          const track = await session.sdk.createMicrophoneAudioTrack();
          if (active !== session || session.round !== round || state.status !== 'joined') {
            closeLocal(track);
            return;
          }
          session.mic = track;
          track.on('track-ended', () => {
            if (active !== session || session.mic !== track) return;
            closeMic(session);
            update({ micEnabled: false, error: '麦克风已断开，请重新开启。' });
          });
          if (directorSend?.enabled()) await within(startTalk(session, track), 5000);
          else await session.client.publish(track);
        } else if (session.talk) {
          closeMic(session);
        } else {
          // setEnabled(false) stops publishing the mic while retaining it for reuse.
          await session.mic.setEnabled(enabled);
        }
        if (active === session && session.round === round && (session.mic || !enabled))
          update({ micEnabled: enabled, error: null });
      } catch (error) {
        if (active !== session || session.round !== round) return;
        closeMic(session);
        const detail = failure(message, error);
        update({ micEnabled: false, error: detail });
        throw new Error(detail);
      }
    });
    const queued = change.catch(() => {});
    session.micChange = queued;
    return change.finally(() => {
      if (session.micChange === queued) session.micChange = null;
    });
  }

  function setVideoEnabled(enabled) {
    videoEnabled = Boolean(enabled && videoTarget);
    const session = active;
    if (!session) return;
    if (!videoEnabled) {
      if (session.media.video.has(session.videoUid))
        unsubscribeVideo(session, session.videoUid, 'off');
      videoState('off');
      return;
    }
    if (state.videoStatus === 'off') videoState('waiting');
    reconcile(session);
  }

  /**
   * Publish a spoken announcement into the channel from this browser, so the set
   * hears it over Agora RTC without any public TTS callback URL.
   */
  async function announce(pcm, { sampleRate = 24_000 } = {}) {
    const session = active;
    if (!session?.joined || state.status !== 'joined') throw new Error('请先接入 RTC 再播报。');
    if (state.micEnabled) throw new Error('请先关闭麦克风再播报。');
    if (session.micChange) throw new Error('麦克风正在切换，请稍后再播报。');
    if (session.cancelAnnouncement) throw new Error('正在播报，请稍后再试。');
    if (!pcm?.byteLength) throw new Error('播报音频为空。');

    let context;
    let source;
    let mediaStreamTrack;
    let track;
    let published = false;
    function release(close) {
      try {
        close();
      } catch {
        // A partially constructed or already closed track must not block the other releases.
      }
    }
    function stopSource() {
      if (!source) return;
      source.onended = null;
      release(() => source.stop());
      release(() => source.disconnect());
      source = null;
    }

    // Reserve the audio path before the first await. Leaving must also interrupt
    // a pending browser autoplay prompt or an unfinished SDK publish.
    const interrupted = new Error('播报已中断。');
    const timedOut = new Error('播报超时，请检查音频播放权限和网络。');
    const stopped = new Promise((resolve) => {
      session.cancelAnnouncement = () => {
        stopSource();
        resolve(interrupted);
      };
    });
    async function waitFor(operation, ms = 10000) {
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(timedOut), ms);
      });
      try {
        const result = await Promise.race([operation, stopped, timeout]);
        if (active !== session || state.status !== 'joined' || result === interrupted)
          throw interrupted;
        if (result === timedOut) throw timedOut;
      } finally {
        clearTimeout(timer);
      }
    }

    try {
      context = new AudioContext({ sampleRate });
      if (context.state === 'suspended') await waitFor(context.resume());
      if (active !== session || state.status !== 'joined') throw interrupted;
      const samples = new Int16Array(
        pcm.buffer ?? pcm,
        pcm.byteOffset ?? 0,
        Math.floor(pcm.byteLength / 2),
      );
      const buffer = context.createBuffer(1, samples.length, sampleRate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) channel[i] = samples[i] / 32_768;
      source = context.createBufferSource();
      source.buffer = buffer;
      const destination = context.createMediaStreamDestination();
      mediaStreamTrack = destination.stream.getAudioTracks()[0];
      source.connect(destination);
      track = session.sdk.createCustomAudioTrack({ mediaStreamTrack });
      await waitFor(session.client.publish(track));
      published = true;
      if (!source) throw interrupted;
      const finished = new Promise((resolve) => {
        source.onended = resolve;
      });
      source.start();
      await waitFor(finished, buffer.duration * 1000 + 3000);
      return buffer.duration;
    } catch (error) {
      if (error === interrupted || error === timedOut) throw error;
      throw new Error(failure('声网播报失败。', error));
    } finally {
      stopSource();
      try {
        if (published && active === session) await waitFor(session.client.unpublish(track), 3000);
      } catch {
        /* The channel may already be closed. */
      } finally {
        release(() => track?.close());
        release(() => mediaStreamTrack?.stop());
        release(() => context?.close().catch(() => {}));
        session.cancelAnnouncement = null;
      }
    }
  }

  function retryPlayback() {
    const session = active;
    if (!session) return;
    update({ autoplayBlocked: false });
    try {
      session.sdk?.resumeAudioContext?.();
      for (const entry of session.media.audio.values()) playRemote(session, entry);
      if (session.video?.track) {
        session.video.track.play(videoTarget, { mirror: false, fit: 'contain' });
        monitorPlayer(session, session.video);
      }
    } catch (error) {
      if (active === session) update({ error: failure('无法恢复 RTC 播放。', error) });
    }
  }

  function leave() {
    if (active) return endSession(active);
    if (leaving) return leaving;
    if (state.status !== 'idle') update(initialState());
    return Promise.resolve();
  }

  return {
    join,
    setMicEnabled,
    setVideoEnabled,
    setCameraEnabled,
    setAgentMonitor,
    setAgentRelay,
    retryPlayback,
    announce,
    getState,
    leave,
  };
}
