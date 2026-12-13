<script setup>
  import { createAgoraVoiceSession, createHttpVoiceBackend } from '../../lib/agora-aiui/voice.js';
  import { getCallCopy } from './copy.js';
  import { createCallTools } from './tools.js';
  import wx from 'wx';
  import { AudioPlayer } from 'audio';
  import { captureInkPhoto, capturePhoto } from './photo.js';
  import configuration from '../../configuration.js';
  import { createSceneSyncClient, SCENESYNC_FRAME_BYTES } from './scenesync.js';
  import { createVideoPublisher } from './video.js';
  import { changedFields, createCaptionReader, presentCall } from './presentation.js';

  const copy = getCallCopy(configuration.provider, configuration.name);
  const sceneEnabled = Boolean(!configuration.directConnection && configuration.backendURL && configuration.sceneSync !== false);
  const directions = ['左上方', '上方', '右上方', '左侧', '中央', '右侧', '左下方', '下方', '右下方'];

  // The workbench marks video coordinates, not a tracked object in the wearer's view.
  function markedCommand(value) {
    const prefix = value.trim().match(/^【画面([^】]{2,3})】/);
    const target = directions.indexOf(prefix?.[1]);
    if (target < 0) return { target, text: value };
    return { target, text: value.trim().slice(prefix[0].length).trim() || prefix[0] };
  }

  function sceneHeading(production) {
    const labels = copy.sceneLabels[production?.scenario] ?? copy.sceneLabels.film;
    const phase = labels[production?.phase] ?? labels.preparation;
    const location = Array.from([production?.scene, production?.shot].filter(Boolean).join('/').replace(/\s+/g, ' '));
    const short = location.length > 9 ? location.slice(0, 8).join('') + '…' : location.join('');
    const take = labels === copy.sceneLabels.film && production?.take ? '#' + production.take : '';
    return [labels.name, phase, short, take].filter(Boolean).join(' · ');
  }

  // The compact 448 x 150 canvas can fit only three lines below the status row.
  function scenePages(value, columns, lines = 2) {
    const chars = Array.from(value.trim().replace(/\s+/g, ' '));
    const pages = [];
    for (let i = 0; i < chars.length; i += columns * lines) {
      pages.push(chars.slice(i, i + columns * lines).join(''));
    }
    return pages;
  }

  // A task and its spoken instruction often contain exactly the same words.
  // Keep the task's receipt status and the workbench marker, and show the text once.
  function sceneWork({ task, command, requested, sent, position, width, height, page }) {
    const action = markedCommand(task?.title || '');
    const note = markedCommand(command?.text || '');
    const same = Boolean(action.text && action.text === note.text &&
      (action.target < 0 || note.target < 0 || action.target === note.target));
    const taskLabel = (copy.sceneTaskStatuses[task?.status] || '') + position;
    const noteLabel = sent ? copy.scenePhotoSent : requested ? copy.scenePhotoLabel : copy.sceneCommandLabel;
    const noteFirst = command && (!task || requested || (task.status !== 'sent' && !same && command.createdAt >= task.updatedAt));
    const lead = noteFirst ? note : action;
    const other = noteFirst ? action : note;
    const target = lead.target >= 0 ? lead.target : same ? other.target : -1;
    const columns = Math.max(8, Math.floor((width - 40) / 22));
    const leadPages = scenePages(lead.text, columns);
    const context = same ? '' : other.target >= 0 ? directions[other.target] + ' · ' + other.text : other.text;
    const detailLines = height < 170 && Array.from(lead.text).length > columns ? 1 : 2;
    const detailPages = scenePages(context, Math.max(8, Math.floor((width - 120) / 17)), detailLines);
    const count = Math.max(1, leadPages.length, detailPages.length);
    const index = Math.min(page, count - 1);
    return {
      sceneTitle: leadPages[Math.min(index, leadPages.length - 1)] || '',
      sceneLabel: (same && requested) ? noteLabel + ' · ' + taskLabel : noteFirst ? noteLabel :
        task?.status === 'acknowledged' && !position ? copy.sceneAwaitingReview : taskLabel,
      sceneDetail: detailPages[Math.min(index, detailPages.length - 1)] || '',
      sceneDetailLabel: noteFirst ? taskLabel || '' : noteLabel,
      sceneTarget: target, sceneDirection: directions[target] || '',
      scenePage: index + 1, scenePages: count,
    };
  }

  // Give the mounted camera a short warm-up before asking the native context for one still.
  function waitForCamera(signal) {
    return new Promise((resolve) => {
      const cancel = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', cancel);
        resolve(true);
      }, 700);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  export default {
    data: {
      ...presentCall({}, false, {}, configuration.provider),
      copy,
      sceneEnabled,
      photoFirstTrial: configuration.photoFirstTrial === true,
      inkCamera: configuration.cameraCapture === 'ink-camera' && !configuration.photoFirstTrial,
      cameraOpen: false,
      closing: false,
      trialStartLabel: copy.photoTrial,
      micMuted: false,
      micSuppressed: false,
      speakerMuted: false,
      clock: '00:00',
      callState: '',
      orbColor: 'default',
      pressed: '',
      captionSpeaker: '',
      captionLines: [],
      readingCaptions: false,
      controlFocus: 'photo',
      voiceFocus: 'end',
      captionPage: 0,
      captionTotal: 0,
      captionFollowing: true,
      reviewAfterCall: false,
      captionStatus: '',
      captionLastLine: '',
      captionDelayed: false,
      photoReady: false,
      photoBusy: false,
      photoStatus: '',
      sceneAvailable: false,
      sceneAgentReady: true,
      sceneAgentStarting: false,
      sceneAskTip: '',
      sceneReminder: '',
      sceneTaskTotal: 0,
      sceneRefreshing: false,
      sceneOpen: false,
      sceneFocus: 'back',
      sceneVisualSharing: false,
      videoConfirm: false,
      videoActive: false,
      videoStatus: '',
      sceneReady: false,
      sceneMode: '', scenePowerBusy: false, sceneAiOn: false,
      sceneTitle: '',
      sceneLabel: '',
      sceneDetail: '',
      sceneDetailLabel: '',
      sceneSlate: '',
      sceneHint: '',
      sceneTarget: -1,
      sceneDirection: '',
      targetGrid: [[0, 1, 2], [3, 4, 5], [6, 7, 8]],
      sceneRequested: false,
      sceneOtherPhoto: false,
      scenePage: 1,
      scenePages: 1,
      sceneCanAck: false,
      sceneCanFrame: false,
      sceneUnseen: false,
      sceneOffline: false,
      sceneAcknowledging: false,
      sceneNotice: '',
    },
    onLoad() {
      this.unloaded = false;
      this.readWindowInfo();
      this.nextStartAt = 0;
      this.nextControlAt = 0;
      this.readerClock = setInterval(() => {
        if (this.unloaded || this.pageHidden) return;
        const now = Date.now();
        if (this.photoNoticeUntil && now >= this.photoNoticeUntil) {
          this.photoNoticeUntil = 0;
          if (!this.data.photoBusy) this.setData({ photoStatus: '' });
        }
        if (this.sceneNoticeUntil && now >= this.sceneNoticeUntil) {
          this.sceneNoticeUntil = 0;
          this.setData({ sceneNotice: '' });
        }
        if (this.reminderUntil && now >= this.reminderUntil) {
          this.reminderUntil = 0;
          this.setData({ sceneReminder: '' });
        }
        if ((this.data.canControl || this.data.reviewAfterCall) && !this.data.cameraOpen && this.reader) this.renderCaptions(now);
      }, 100);
      // Direct mode skips the business backend entirely: useful when the set's
      // network cannot reach it, because audio only needs the Agora channel.
      const direct = configuration.directConnection;
      this.backend = direct
        ? null
        : createHttpVoiceBackend({
            baseURL: configuration.backendURL,
            fallbackURL: configuration.backendFallbackURL,
            allowPrivateHttp: true,
            authorization: configuration.authorization,
          });
      if (sceneEnabled) {
        this.sceneClient = createSceneSyncClient({
          baseURL: configuration.backendURL,
          fallbackURL: configuration.backendFallbackURL,
          getActiveURL: () => this.backend?.getActiveURL?.(),
          authorization: configuration.authorization,
        });
      }
    },
    onKeyUp(event) {
      if (this.unloaded || this.pageHidden) return;
      if (this.data.closing) {
        if (event.code !== 'Backspace' || this.closeThroughWindow) event.preventDefault();
        return;
      }
      if (event.code === 'Backspace') {
        // At the root Ink closes on an unhandled Back. Keep the JS context alive
        // while an active call releases its microphone, WHIP and cloud session.
        if (this.data.active || this.photoController || this.data.photoBusy) {
          this.closeThroughWindow = typeof window !== 'undefined' && typeof window.close === 'function';
          if (this.closeThroughWindow) event.preventDefault();
          this.setData({ closing: true });
          this.releaseForExit().then(() => {
            if (this.closeThroughWindow && !this.unloaded) window.close();
          });
        }
        return;
      }
      if (this.data.sceneOpen && this.data.canControl && !this.data.cameraOpen) {
        if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
          event.preventDefault();
          if (!this.data.photoBusy || this.data.videoActive) this.moveFocus(this.sceneControls(), 'sceneFocus', event.code);
        } else if (event.code === 'Enter') {
          event.preventDefault();
          this.activateSceneControl(this.data.sceneFocus);
        }
        return;
      }
      if ((event.code === 'ArrowUp' || event.code === 'ArrowDown') && this.reader && !this.data.cameraOpen &&
          ((this.data.canControl && (this.data.photoReady || this.data.readingCaptions)) || this.data.reviewAfterCall)) {
        event.preventDefault();
        if (this.data.photoBusy) return;
        if (this.data.readingCaptions) {
          const now = Date.now();
          this.reader.move(event.code === 'ArrowUp' ? -1 : 1, now);
          this.renderCaptions(now);
        } else {
          const controls = this.data.reviewAfterCall ? ['start', 'captions'] : ['photo', 'captions', 'end'];
          if (this.data.sceneAvailable && !this.data.reviewAfterCall) controls.splice(1, 0, 'scene');
          this.moveFocus(controls, 'controlFocus', event.code);
        }
        return;
      }
      if (this.data.active && !this.data.readingCaptions && !this.data.reviewAfterCall && !(this.data.canControl && this.data.photoReady)) {
        if ((event.code === 'ArrowUp' || event.code === 'ArrowDown') && this.data.canControl) {
          event.preventDefault();
          this.moveFocus(this.voiceControls(), 'voiceFocus', event.code);
          return;
        }
        if (event.code === 'Enter') {
          event.preventDefault();
          this.activateVoiceControl(this.data.voiceFocus);
          return;
        }
      }
      // GlobalHook also occurs for gestures other than confirmation.
      if (!sceneEnabled && !this.data.inkCamera && !this.data.photoFirstTrial && event.code === 'GlobalHook' && ['idle', 'failed'].includes(this.data.phase)) {
        void this.connect();
        return;
      }
      if (event.code !== 'Enter') return;
      if (this.data.readingCaptions || this.data.reviewAfterCall || (this.data.canControl && this.data.photoReady)) {
        event.preventDefault();
        this.activateSelection();
      } else if (!this.data.active && !this.data.busy) {
        event.preventDefault();
        void this.connect();
      }
    },
    activateSelection(requested) {
      if (this.unloaded || this.pageHidden || this.data.closing || this.data.cameraOpen || this.data.photoBusy || this.data.busy) return;
      if (Date.now() < this.nextControlAt || Date.now() < this.nextStartAt) return;
      if (this.data.sceneOpen) return;
      if (this.data.readingCaptions) {
        this.leaveReading();
        return;
      }
      if (!this.data.reviewAfterCall && !(this.data.canControl && (this.data.photoReady ||
          (requested === 'captions' && this.data.captionTotal)))) return;
      const control = typeof requested === 'string' ? requested : this.data.controlFocus;
      if (control === 'scene') this.selectScene();
      else if (control === 'captions' && this.reader) {
        const now = Date.now();
        this.nextControlAt = now + 350;
        this.reader.hold(now);
        this.setData({ readingCaptions: true, controlFocus: 'captions' });
        this.renderCaptions(now);
      } else if (control === 'start' && !this.data.active) {
        void this.connect();
      } else if (control === 'end' && this.data.active) {
        this.nextControlAt = Date.now() + 350;
        this.stop();
      } else if (control === 'photo' && this.data.canControl) {
        if (this.data.controlFocus !== 'photo') this.setData({ controlFocus: 'photo' });
        this.activatePhotoControl();
      }
    },
    moveFocus(controls, field, code) {
      const delta = code === 'ArrowUp' ? -1 : 1;
      const index = Math.max(0, controls.indexOf(this.data[field]));
      if (this.sceneRun) this.sceneRun.holdUntil = Date.now() + 3000;
      this.setData({ [field]: controls[(index + delta + controls.length) % controls.length] });
    },
    voiceControls() {
      if (!this.data.canControl) return ['end'];
      const controls = this.data.micSuppressed ? ['end', 'sound'] : ['microphone', 'end', 'sound'];
      if (this.data.sceneAvailable) controls.push('scene');
      if (this.data.sceneAvailable && !this.data.photoReady && this.data.captionTotal) controls.push('captions');
      return controls;
    },
    activateVoiceControl(control) {
      const now = Date.now();
      if (this.unloaded || this.pageHidden || this.data.closing || !this.data.active || this.data.phase === 'stopping' ||
          now < this.nextStartAt || now < this.nextControlAt || !this.voiceControls().includes(control)) return;
      if (control === 'scene') return this.selectScene();
      if (control === 'captions') return this.selectCaptions();
      this.nextControlAt = now + 350;
      this.setData({ voiceFocus: control });
      if (control === 'end') this.stop();
      else if (control === 'microphone') this.toggleMicrophone();
      else if (this.data.canResume) void this.resumeAudio();
      else this.toggleSpeaker();
    },
    selectVoiceEnd() { this.activateVoiceControl('end'); },
    selectVoiceMic() { this.activateVoiceControl('microphone'); },
    selectVoiceSound() { this.activateVoiceControl('sound'); },
    selectEnd() { this.activateSelection('end'); },
    selectPhoto() { this.activateSelection('photo'); },
    selectCaptions() { this.activateSelection('captions'); },
    selectStart() { this.activateSelection('start'); },
    leaveReading() {
      const now = Date.now();
      this.nextControlAt = now + 350;
      if (this.data.canControl) this.reader.jumpToLatest(now);
      this.setData({ readingCaptions: false, controlFocus: 'captions' });
      this.renderCaptions(now);
    },
    activatePhotoControl() {
      if (this.unloaded || this.pageHidden || this.data.closing || !this.data.canControl || !this.data.photoReady) return;
      const now = Date.now();
      if (now < this.nextControlAt || now < this.nextStartAt || this.data.photoBusy) return;
      // A host can deliver both the confirmation key and a completed tap.
      this.nextControlAt = now + 450;
      if (this.data.canResume) void this.resumeAudio();
      else if (this.data.speakerMuted) this.toggleSpeaker();
      else if (this.data.sceneAgentStarting) this.photoNotice(copy.sceneAgentJoining);
      else if (this.sceneRun && this.data.sceneReady && !this.data.sceneOffline) void this.switchAssistant(this.sceneRun);
      else if (!this.data.sceneAgentReady) this.photoNotice(copy.sceneAgentRetry);
      else void this.takePhoto();
    },
    closeViewfinder() {
      if (!this.unloaded && this.data.cameraOpen) this.setData({ cameraOpen: false });
    },
    readWindowInfo() {
      if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) return;
      try {
        if (typeof wx !== 'undefined') this.windowInfo = wx.getWindowInfo?.();
      } catch {
        // Some hosts expose neither window size API.
      }
    },
    onShow() {
      this.readWindowInfo();
      this.pageHidden = false;
      this.resumePhoto?.();
      this.refreshScene(this.sceneRun);
    },
    onNetworkStatus(event) {
      if (event.online && !this.pageHidden) this.refreshScene(this.sceneRun);
    },
    onHide() {
      // The native viewfinder or permission dialog can temporarily cover this page.
      this.pageHidden = true;
      this.closeIntercom(this.sceneRun);
      if (this.sceneRun?.waiting) this.sceneRun.pollController?.abort();
      this.stopSceneVideo('stopped');
      if (this.data.inkCamera && (this.data.cameraOpen || this.photoController)) this.cancelPhoto();
    },
    onUnload() {
      this.unloaded = true;
      void this.releaseForExit();
    },
    releaseForExit() {
      if (this.readerClock != null) clearInterval(this.readerClock);
      this.readerClock = null;
      this.reader = null;
      this.clearLevelTimer();
      if (this.pressTimer != null) clearTimeout(this.pressTimer);
      this.pressTimer = null;
      this.detachVoice();
      return this.stopVoice();
    },
    stopVoice() {
      if (!this.voice) return Promise.resolve();
      if (this.stoppingVoice !== this.voice) {
        this.stoppingVoice = this.voice;
        this.voiceCleanup = (async () => {
          try { await this.voice.stop(); } catch { /* The host must still be able to close. */ }
        })();
      }
      return this.voiceCleanup;
    },
    detachVoice() {
      if (this.voice && this.update) this.voice.removeEventListener('statechange', this.update);
    },
    clearLevelTimer(keepPhoto = false) {
      if (!keepPhoto) this.cancelPhoto();
      if (this.sceneRun) this.stopScene();
      this.photoSessionId = null;
      if (this.levelTimer != null) clearInterval(this.levelTimer);
      this.levelTimer = null;
      this.captionController?.abort();
      this.captionController = null;
      if (this.captionTimer != null) clearInterval(this.captionTimer);
      if (this.captionRetry != null) clearTimeout(this.captionRetry);
      this.captionTimer = this.captionRetry = null;
    },
    startScene(id) {
      const run = { id, controller: new AbortController(), displayed: new Set(), page: 0 };
      this.sceneRun = run;
      const agent = this.voice.getState().agent;
      run.agent = agent;
      this.setData({
        sceneAvailable: true, sceneAgentReady: agent === 'running', sceneAgentStarting: agent === 'starting',
        controlFocus: 'scene', voiceFocus: 'scene',
      });
      void this.pollScene(run);
    },
    closeIntercom(run) {
      for (const key of ['directorPlayer','agentPlayer']) {
        const player = run?.[key];
        if (!player) continue;
        run[key] = null;
        try { player.destroy(); } catch {}
      }
    },
    playIntercom(run, packet) {
      if (!this.voice || this.voice.getState().speakerMuted || this.pageHidden) return;
      const key = packet.agent ? 'agentPlayer' : 'directorPlayer';
      let stage = 8;
      try {
        const raw = atob(packet.pcm);
        const bytes = new Uint8Array(raw.length);
        for (let n=0;n<raw.length;n++) bytes[n]=raw.charCodeAt(n);
        stage = 16;
        let player = run[key];
        const fresh = !player;
        if (fresh) {
          player = new AudioPlayer({format:'pcm',sample_rate:16000,number_of_channels:1,sample_format:'s16'});
          run[key] = player;
          player.onError?.(() => {
            if (run[key] !== player) return;
            run.audioAck |= 128;
            run[key]=null;
            try { player.destroy(); } catch {}
          });
        }
        stage = 32;
        player.append(bytes);
        stage = 64;
        if (fresh) player.play();
        if (packet.agent) this.voice.holdRtcPlayback();
        run.audioAck |= packet.agent ? 2 : 1;
      } catch {
        run.audioAck |= stage;
        const player=run[key];
        run[key]=null;
        try { player?.destroy(); } catch {}
        try {
          if(this.voice.playDirectorAudio(packet.pcm,packet.agent)) run.audioAck |= packet.agent ? 2 : 1;
        } catch { run.audioAck |= 4; }
      }
    },
    stopScene() {
      const run = this.sceneRun;
      if (!run) return;
      this.closeIntercom(run);
      this.sceneRun = null;
      this.reminderUntil = 0;
      run.video?.stop();
      if (run.timer != null) clearTimeout(run.timer);
      run.controller.abort();
      if (!this.unloaded) this.setData({
        sceneAvailable: false, sceneAgentReady: true, sceneOpen: false, sceneVisualSharing: false, sceneReady: false, sceneMode: '',
        sceneAgentStarting: false, sceneAskTip: '', sceneReminder: '', sceneTaskTotal: 0, sceneRefreshing: false,
        videoConfirm: false, videoActive: false, videoStatus: '',
        sceneTitle: '', sceneLabel: '', sceneDetail: '', sceneDetailLabel: '', sceneCanAck: false, sceneCanFrame: false, sceneTarget: -1, sceneDirection: '',
        sceneSlate: '', sceneHint: '', sceneRequested: false, sceneOtherPhoto: false, scenePage: 1, scenePages: 1,
        sceneUnseen: false, sceneOffline: false, sceneAcknowledging: false, sceneNotice: '',
      });
    },
    // Interrupt only a passive wait, never a request carrying display receipts.
    refreshScene(run) {
      if (!run || run !== this.sceneRun || this.pageHidden || this.unloaded) return;
      run.immediate = true;
      if (run.waiting) run.pollController?.abort();
      if (!run.polling) void this.pollScene(run);
    },
    async pollScene(run) {
      if (!run || run !== this.sceneRun || run.polling || this.pageHidden) return;
      if (run.timer != null) clearTimeout(run.timer);
      run.timer = null;
      run.polling = true;
      const started = Date.now();
      const commandIds = [...run.displayed];
      run.waiting = !run.immediate && !commandIds.length && Number.isSafeInteger(run.revision);
      run.immediate = false;
      const controller = new AbortController();
      run.pollController = controller;
      const signal = controller.signal;
      const abort = () => controller.abort();
      run.controller.signal.addEventListener('abort', abort, { once: true });
      try {
        const snapshot = await this.sceneClient.syncHud({
          audioAck: run.audioAck || 0,
          playback: this.playback?.muted ? 'muted' : Date.now() - this.playback?.remoteAt < 3000 ? 'sound' : 'quiet',
          sessionId: run.id, commandIds, signal, after: run.waiting ? run.revision : undefined,
        });
        if (signal.aborted) return;
        run.audioAck = 0;
        if (run === this.sceneRun && !this.pageHidden && !this.unloaded) {
          for (const packet of snapshot.talkPackets || []) {
            this.playIntercom(run,packet);
          }
        }
        delete snapshot.talkPackets;
        run.revision = Number.isSafeInteger(snapshot.hudRevision) && snapshot.hudRevision >= 0
          ? snapshot.hudRevision : undefined;
        for (const id of commandIds) run.displayed.delete(id);
        // A poll started before a receipt can finish after it, even after
        // several different tasks have been accepted.
        const previous = new Map(run.snapshot?.tasks.map((item) => [item.id, item]));
        snapshot.tasks = snapshot.tasks.map((item) => {
          const newer = previous.get(item.id);
          return newer?.revision > item.revision ? newer : item;
        });
        run.snapshot = snapshot;
        if (!snapshot.visualSharing) this.stopSceneVideo('disabled');
        else run.video?.sync(snapshot);
        run.failures = 0;
        this.renderScene(run);
      } catch (error) {
        if (!signal.aborted) {
          run.failures = Math.min(5, (run.failures || 0) + 1);
          run.revision = undefined;
          // Retry transient HUD failures inside the publisher's original 12 s lease.
          // The wearer keeps the stop control. Never reopen a stopped camera.
          if (run.video && run.failures <= 2 && (!error?.status || error.status >= 500 || [408,429].includes(error.status))) {
            run.immediate = run.failures === 1;
            return;
          }
          this.stopSceneVideo('offline');
          this.setData({
            sceneOffline: true, sceneVisualSharing: false, sceneCanAck: false, sceneCanFrame: false, sceneRefreshing: false,
            sceneFocus: this.data.sceneFocus === 'sound' ? 'sound' :
              this.data.sceneOffline && this.data.sceneFocus === 'back' ? 'back' : 'retry',
            sceneReminder: '', sceneAskTip: '',
            sceneNotice: '', sceneHint: copy.sceneUnavailable, sceneUnseen: false, scenePages: 1,
          });
        }
      } finally {
        run.controller.signal.removeEventListener('abort', abort);
        run.pollController = null;
        run.waiting = false;
        run.polling = false;
        const delay = run.immediate ? 50 : run.failures ? Math.min(6500, 250 * 2 ** run.failures) :
          run.revision != null ? Math.max(35, 200 - (Date.now() - started)) : run.video ? 900 : 1400;
        if (!run.controller.signal.aborted && !this.pageHidden)
          run.timer = setTimeout(() => void this.pollScene(run), delay);
      }
    },
    renderScene(run, advance = false) {
      if (!run.snapshot || run !== this.sceneRun) return;
      const { tasks, commands, visualSharing, aiMode, aiModeApplied, production } = run.snapshot;
      const visibleTasks = tasks.filter((task) =>
        task?.id && task.status !== 'draft' && typeof task.title === 'string' && task.title.trim());
      visibleTasks.sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
      const pending = visibleTasks.filter((item) => item.status === 'sent');
      // Stable selection across updates, pending first, then work awaiting the lead's review.
      const open = [...pending, ...visibleTasks.filter((item) => item.status === 'acknowledged').reverse()];
      const selected = open.find((item) => item.id === run.selectedTaskId);
      if (!selected || (selected.id === run.task?.id && selected.status !== 'sent' && !selected.requiresPhoto && run.task.status === 'sent'))
        run.selectedTaskId = null;
      const task = (run.selectedTaskId ? selected : open[0]) ?? visibleTasks.slice(-1)[0];
      run.taskIds = open.map((item) => item.id);
      const position = open.length > 1 ? ' ' + (open.indexOf(task) + 1) + '/' + open.length : '';
      const taskChanged = task?.id !== run.task?.id || task?.revision !== run.task?.revision;
      // A request for a different task is a hint only. Do not mark it seen or
      // change what a tap will do until the wearer explicitly selects Next.
      const available = commands.filter((item) => item?.id && item.status === 'queued' &&
        !run.displayed.has(item.id) && typeof item.text === 'string' && item.text.trim() &&
        (!item.requestFrame || (visualSharing && (!item.taskId || open.some((target) =>
          target.id === item.taskId && target.revision === item.taskRevision && target.status === 'acknowledged')))));
      const requested = available.find((item) => item.requestFrame && item.taskId && item.taskId !== task?.id);
      const jumping = Boolean(advance && run.nextPhotoId && run.nextPhotoId === task?.id);
      run.nextPhotoId = requested?.taskId;
      const queued = available.filter((item) => !item.taskId || item.taskId === task?.id);
      if (jumping) {
        const index = queued.findIndex((item) => item.requestFrame && item.taskId === task.id);
        if (index > 0) queued.unshift(queued.splice(index, 1)[0]);
      }
      // Do not carry a previous task's position or actions into its replacement.
      if ((!visualSharing && run.lastCommand?.requestFrame) ||
          (taskChanged && (run.task?.id !== task?.id || ['confirmed', 'revoked'].includes(task?.status)))) {
        run.lastCommand = null;
      }
      // Posting an immediate display receipt must not flash through a queue of
      // short directions faster than a wearer can read them.
      if (run.lastCommand && Date.now() < run.commandUntil && queued[0]?.id !== run.lastCommand.id)
        queued.length = 0;
      if (!visualSharing || (run.request?.taskId && (run.request.taskId !== task?.id || run.request.taskRevision !== task?.revision))) run.request = null;
      const command = queued[0] ?? run.request ?? run.lastCommand;
      const commandChanged = run.commandId !== command?.id;
      if (taskChanged || commandChanged) run.page = 0;
      run.task = task;
      run.commandId = command?.id;
      if (visualSharing && queued[0]?.requestFrame && command.id !== run.completedRequestId) run.request = command;
      const sceneRequested = Boolean(run.request && command?.id === run.request.id);
      const width = typeof window !== 'undefined' && window.innerWidth || this.windowInfo?.windowWidth || 448;
      const height = typeof window !== 'undefined' && window.innerHeight || this.windowInfo?.windowHeight || 150;
      const work = sceneWork({
        task, command, requested: sceneRequested, sent: Boolean(command && command.id === run.completedRequestId),
        position, width, height, page: run.page,
      });
      run.page = work.scenePage - 1;
      if (task?.status === 'acknowledged' && task.requiresPhoto && !sceneRequested) {
        const received = task.photoReceived ?? (run.proofKey === task.id + '/' + task.revision);
        work.sceneLabel = (!visualSharing ? copy.sceneShareRequired :
          received ? copy.sceneAwaitingReview : copy.sceneProofDue) + position;
      }
      const finalPage = work.scenePage === work.scenePages;
      const sceneCanAck = finalPage && task?.status === 'sent' && Number.isSafeInteger(task.revision);
      // A required proof can only be attached to an accepted task revision.
      const sceneCanFrame = visualSharing && !(task?.status === 'sent' && task.requiresPhoto);
      const taskKey = task?.status === 'sent' ? task.id + '/' + task.revision : '';
      const incoming = (taskKey && taskKey !== run.seenTask) || (queued.length && command.id !== run.seenCommand);
      const now = Date.now();
      const ready = this.data.canControl && !this.pageHidden && !this.unloaded && !this.data.closing &&
        !this.data.readingCaptions && !this.data.cameraOpen && !this.data.videoConfirm;
      const surface = Boolean(incoming && ready && !this.data.photoBusy && !this.data.videoActive &&
        !this.data.sceneAcknowledging && !this.data.canResume && !this.data.speakerMuted &&
        now >= this.nextControlAt && now >= (run.holdUntil || 0));
      const sceneOpen = this.data.sceneOpen || surface;
      let sceneFocus = this.data.sceneFocus;
      // Never let a tap intended for one task acknowledge its replacement.
      if (sceneFocus === 'retry' || (sceneFocus === 'next' && open.length < 2) ||
          (sceneFocus === 'ack' && (!sceneCanAck || taskChanged)) ||
          (sceneFocus === 'frame' && !sceneCanFrame) ||
          (['frame', 'video', 'cancelVideo', 'startVideo'].includes(sceneFocus) && !visualSharing) ||
          (sceneFocus === 'page' && work.scenePages === 1)) sceneFocus = 'back';
      const afterReceipt = sceneOpen && ready && this.data.sceneAcknowledging && taskChanged && !this.data.videoActive;
      if (sceneFocus !== 'sound' && (surface || afterReceipt || (advance && finalPage))) {
        if (!finalPage) sceneFocus = 'page';
        else if (sceneRequested && sceneCanFrame) sceneFocus = 'frame';
        else if (sceneCanAck) sceneFocus = 'ack';
        else if (afterReceipt && visualSharing && task?.status === 'acknowledged') sceneFocus = 'frame';
        else sceneFocus = 'back';
      }
      // A delayed tap on the former screen must not open a camera or sign a replacement.
      if (surface || (advance && finalPage) || (sceneOpen && ready && !this.data.videoActive && (taskChanged || commandChanged))) {
        this.nextControlAt = Math.max(this.nextControlAt, now + 800);
      }
      const sceneHint = sceneRequested ? copy.scenePhotoRequest : requested ? copy.sceneNextPhoto : queued.length
        ? work.sceneDirection ? copy.sceneCommandLabel + ' · ' + work.sceneDirection : copy.sceneNew
        : pending.length ? copy.scenePending + ' ' + pending.length : '';
      const { taskLookup, agentContextStatus, assistantNotice } = run.snapshot;
      const agentState = this.voice?.getState().agent;
      const agentReady = run.snapshot.convoiRunning ?? (agentState === 'running');
      const agentStarting = !agentReady && !run.snapshot.agentStartFailed && agentState === 'starting';
      const canAsk = agentReady && aiMode !== 'paused' && (taskLookup === 'tool' ||
        (taskLookup === 'context' && agentContextStatus === 'applied'));
      const sceneAskTip = canAsk ? (pending.length > 1 ? copy.sceneAskCount : copy.sceneAskNext) : '';
      let reminder = this.data.sceneReminder;
      if (!assistantNotice) {
        this.reminderUntil = 0;
        reminder = '';
      }
      else if (assistantNotice.id && assistantNotice.id !== run.seenNotice && typeof assistantNotice.text === 'string') {
        run.seenNotice = assistantNotice.id;
        const text = Array.from(assistantNotice.text.trim().replace(/\s+/g, ' '));
        reminder = text.length > 18 ? text.slice(0, 17).join('') + '…' : text.join('');
        this.reminderUntil = now + 8000;
      }
      const mode = aiModeApplied === aiMode && copy.sceneModes[aiMode];
      const patch = {
        sceneVisualSharing: visualSharing, sceneReady: true, sceneOffline: false, sceneAgentReady: agentReady,
        sceneAiOn: agentReady && aiMode !== 'paused', scenePowerBusy: !!run.powerPending,
        sceneAgentStarting: agentStarting, sceneAskTip, sceneTaskTotal: open.length,
        sceneReminder: reminder, sceneRefreshing: false,
        videoConfirm: visualSharing && this.data.videoConfirm,
        videoStatus: visualSharing ? this.data.videoStatus : '',
        sceneMode: agentStarting ? copy.sceneJoining : !agentReady ? copy.sceneModeOffline :
          agentContextStatus === 'failed' ? copy.sceneContextFailed : mode || copy.sceneModePending,
        ...work, sceneOpen, sceneSlate: sceneHeading(production), sceneCanAck, sceneCanFrame, sceneRequested, sceneHint, sceneFocus,
        sceneUnseen: Boolean(sceneHint), sceneOtherPhoto: Boolean(requested),
      };
      const markVisible = () => {
        if (run !== this.sceneRun || !ready || !this.data.sceneOpen || this.pageHidden || this.data.sceneOffline ||
            this.data.videoConfirm || this.data.cameraOpen || !this.data.canControl) return;
        if (taskKey && run.task === task) run.seenTask = taskKey;
        if (!queued.length || run.commandId !== command.id) return;
        if (run.seenCommand !== command.id) {
          run.commandUntil = Date.now() + Math.max(1700, Math.min(4000, command.text.length * 110));
          run.seenCommand = command.id;
        }
        run.lastCommand = command;
        if (finalPage && this.data.scenePage === work.scenePage && !run.displayed.has(command.id)) {
          run.displayed.add(command.id);
          this.refreshScene(run);
        }
      };
      const changes = changedFields(this.data, patch);
      if (Object.keys(changes).length) this.setData(changes, markVisible);
      else markVisible();
    },
    sceneControls() {
      if (this.data.videoConfirm) return ['cancelVideo', 'startVideo'];
      const controls = this.data.canResume || this.data.speakerMuted ? ['sound'] : [];
      if (this.data.sceneOffline) return [...controls, 'retry', 'back'];
      if (this.data.scenePages > 1 && !this.data.sceneOffline) controls.push('page');
      if (this.data.sceneTaskTotal > 1 && !this.data.sceneAcknowledging) controls.push('next');
      if (this.data.sceneCanAck && !this.data.sceneAcknowledging && !this.data.sceneOffline) controls.push('ack');
      if (this.data.sceneCanFrame && !this.data.sceneAcknowledging) controls.push('frame');
      if (this.data.sceneVisualSharing) controls.push('video');
      if (this.data.sceneReady) controls.push('assistant');
      controls.push('back');
      return controls;
    },
    selectScene() {
      if (!this.data.sceneAvailable || !this.data.canControl || this.data.cameraOpen || this.data.photoBusy ||
          this.pageHidden || this.unloaded || this.data.closing || Date.now() < this.nextControlAt) return;
      this.nextControlAt = Date.now() + 600;
      let focus = this.data.sceneCanFrame && !this.data.sceneAcknowledging ? 'frame' : 'back';
      if (this.data.sceneCanAck && (!this.data.sceneRequested || !this.data.sceneCanFrame)) focus = 'ack';
      if (this.data.scenePage < this.data.scenePages) focus = 'page';
      if (this.data.sceneOffline) focus = 'retry';
      this.setData({ sceneOpen: true, sceneFocus: focus });
      if (!this.data.sceneOffline) this.renderScene(this.sceneRun);
      this.refreshScene(this.sceneRun);
    },
    selectAssistant() { this.activateSceneControl('assistant'); },
    async switchAssistant(run) {
      if (!run?.snapshot || run.powerPending || this.data.sceneOffline) return;
      const enabled = !this.data.sceneAiOn;
      run.powerPending = true;
      this.setData({scenePowerBusy:true});
      try {
        const result = await this.sceneClient.power({sessionId:run.id,enabled,signal:run.controller.signal});
        if (run !== this.sceneRun) return;
        this.setData({sceneAiOn:result.running,sceneAgentReady:result.running});
        this.photoNotice(result.running ? '助手已开' : '助手已关 · 对讲保留');
      } catch(error) {
        if (run === this.sceneRun) this.photoNotice(error?.code === 'AGENT_QUIET' ? '拍摄中 · 保持安静' : '切换未确认 · 正在同步');
      } finally {
        run.powerPending = false;
        if (run === this.sceneRun) { this.setData({scenePowerBusy:false}); this.refreshScene(run); }
      }
    },
    selectSceneBack() { this.activateSceneControl('back'); },
    selectSceneSound() { this.activateSceneControl('sound'); },
    selectScenePage() { this.activateSceneControl('page'); },
    selectSceneNext() { this.activateSceneControl('next'); },
    retryScene() { this.activateSceneControl('retry'); },
    selectSceneFrame() { this.activateSceneControl('frame'); },
    selectSceneVideo() { this.activateSceneControl('video'); },
    confirmSceneVideo() { this.activateSceneControl('startVideo'); },
    cancelSceneVideo() { this.activateSceneControl('cancelVideo'); },
    selectSceneAck() { this.activateSceneControl('ack'); },
    activateSceneControl(control) {
      const stopping = this.data.videoActive && (control === 'video' || control === 'back');
      if (!this.data.sceneOpen || !this.data.canControl || !this.sceneRun || (this.data.photoBusy && !stopping) ||
          this.data.cameraOpen || this.data.closing || this.unloaded || this.pageHidden ||
          Date.now() < this.nextControlAt || !this.sceneControls().includes(control)) return;
      this.nextControlAt = Date.now() + 450;
      if (control === 'sound') {
        this.setData({ sceneFocus: 'sound' });
        void this.resumeAudio(true);
      } else if (control === 'assistant') {
        void this.switchAssistant(this.sceneRun);
      } else if (control === 'back') {
        this.sceneRun.holdUntil = Date.now() + 2000;
        this.stopSceneVideo();
        this.setData({ sceneOpen: false, sceneNotice: '', videoStatus: '', controlFocus: 'scene', voiceFocus: 'scene' });
      } else if (control === 'video') {
        if (this.sceneRun.video) {
          this.stopSceneVideo('stopped');
          this.focusMissingPhoto(this.sceneRun.task?.id);
        }
        else this.setData({ videoConfirm: true, sceneFocus: 'cancelVideo', videoStatus: '', sceneNotice: '' });
      } else if (control === 'cancelVideo') {
        this.setData({ videoConfirm: false, sceneFocus: 'video' });
      } else if (control === 'startVideo') {
        this.startSceneVideo(this.sceneRun);
      } else if (control === 'retry') {
        if (this.data.sceneRefreshing) return;
        this.setData({ sceneRefreshing: true });
        this.refreshScene(this.sceneRun);
      } else if (control === 'next') {
        const run = this.sceneRun;
        const index = run.taskIds.indexOf(run.task?.id);
        if (index < 0 || run.taskIds.length < 2) return;
        const target = run.nextPhotoId;
        run.selectedTaskId = target || run.taskIds[(index + 1) % run.taskIds.length];
        run.holdUntil = Date.now() + 3000;
        this.setData({ sceneFocus: target ? 'page' : 'next', sceneNotice: '' });
        this.renderScene(run, Boolean(target));
      } else if (control === 'page') {
        this.sceneRun.page = (this.sceneRun.page + 1) % this.data.scenePages;
        this.renderScene(this.sceneRun, true);
      } else if (control === 'frame') void this.takePhoto(false, this.sceneRun);
      else void this.acknowledgeSceneTask(this.sceneRun);
    },
    startSceneVideo(run) {
      if (run.video || !this.data.videoConfirm || !this.data.sceneVisualSharing || this.data.sceneOffline) return;
      this.setData({ videoConfirm: false, sceneFocus: 'video' });
      const revision = run.snapshot?.sharingRevision;
      const video = createVideoPublisher({
        revision,
        parallelPreview: run.snapshot?.parallelPreview === true,
        sendPreview: (data, signal, sequence) => this.sceneClient.preview({sessionId: run.id, data, revision, signal, sequence}),
        getToken: (signal) => this.sceneClient.videoToken({ sessionId: run.id, signal }),
        onStatus: (status, active) => {
          if (this.unloaded || run !== this.sceneRun || video !== run.video) return;
          if (!active) run.video = null;
          this.setData({ videoActive: active, videoStatus: copy.sceneVideoStates[status] || '' });
        },
      });
      run.video = video;
      void video.start().catch(() => video.stop('network'));
    },
    stopSceneVideo(reason = '') {
      if (this.data.videoConfirm && !this.unloaded) this.setData({ videoConfirm: false, sceneFocus: 'back' });
      if (this.sceneRun?.video) {
        if (this.data.photoBusy) this.cancelPhoto();
        this.sceneRun.video.stop(reason);
      }
    },
    focusMissingPhoto(taskId) {
      const run = this.sceneRun;
      const task = run?.task;
      if (!task || task.id !== taskId || task.status !== 'acknowledged' || !task.requiresPhoto ||
          (task.photoReceived ?? (run.proofKey === task.id + '/' + task.revision)) ||
          !this.data.sceneOpen || !this.data.sceneCanFrame || this.data.sceneAcknowledging ||
          this.data.sceneFocus === 'sound' || this.data.videoConfirm || this.data.photoBusy || this.pageHidden || this.data.closing || this.unloaded) return;
      this.setData({ sceneFocus: 'frame' });
      this.nextControlAt = Math.max(this.nextControlAt, Date.now() + 800);
    },
    async acknowledgeSceneTask(run) {
      const task = run.task;
      if (task?.status !== 'sent' || this.data.sceneAcknowledging) return;
      // A concurrent HUD poll may deliver the accepted revision before this POST returns.
      if (task.requiresPhoto) run.selectedTaskId = task.id;
      const signal = run.controller.signal;
      this.setData({ sceneAcknowledging: true, sceneNotice: '' });
      try {
        const updated = await this.sceneClient.acknowledgeTask({ sessionId: run.id, task, signal });
        if (!signal.aborted) {
          run.snapshot.tasks = run.snapshot.tasks.map((current) =>
            current.id === updated.id && current.revision < updated.revision ? updated : current);
          const current = run.snapshot.tasks.find((item) => item.id === updated.id);
          if (!this.data.sceneOffline) this.renderScene(run);
          this.showSceneNotice(current?.revision === updated.revision ? copy.sceneTaskStatuses[updated.status] : copy.sceneChanged);
        }
      } catch (error) {
        if (!signal.aborted) {
          const changed = [404, 409].includes(error?.status);
          if (changed) this.setData({ sceneFocus: this.data.sceneFocus === 'sound' ? 'sound' : 'back', sceneCanAck: false });
          this.showSceneNotice(changed ? copy.sceneChanged : copy.sceneAckFailed);
        }
      } finally {
        if (!signal.aborted) {
          this.setData({ sceneAcknowledging: false });
          this.focusMissingPhoto(task.id);
          this.refreshScene(run);
        }
      }
    },
    showSceneNotice(message) {
      this.sceneNoticeUntil = Date.now() + 1800;
      this.setData({ sceneNotice: message });
    },
    photoNotice(message) {
      this.photoNoticeUntil = Date.now() + ([copy.sceneProofSent, copy.sceneSnapshotOnly].includes(message) ? 1700 : 4500);
      this.setData({ photoStatus: message });
    },
    cancelPhoto() {
      this.closeViewfinder();
      this.preCallImage = null;
      this.photoController?.abort();
      this.resumePhoto?.();
      this.resumePhoto = null;
      this.photoController = null;
      if (this.photoTimer != null) clearTimeout(this.photoTimer);
      this.photoTimer = null;
      if (!this.unloaded && this.data.photoBusy) this.setData({ photoBusy: false, photoStatus: '' });
    },
    async takePhoto(beforeCall = false, sceneRun) {
      if (this.unloaded || this.pageHidden || this.data.closing || this.photoController) return;
      if (beforeCall ? (!this.data.photoFirstTrial || this.data.active) : (!this.data.canControl || !(sceneRun?.id || this.photoSessionId))) return;
      if (sceneRun && (sceneRun !== this.sceneRun || !this.data.sceneCanFrame || this.data.sceneAcknowledging ||
          !this.data.sceneVisualSharing || this.data.sceneOffline)) return;
      const requestId = this.data.sceneRequested ? sceneRun?.request?.id : null;
      // Pin the task before opening the viewfinder. A later sync can change
      // selection while the user is taking the picture.
      const target = sceneRun?.task;
      const proof = target?.status === 'acknowledged' && target.requiresPhoto ?
        { id: target.id, revision: target.revision } : null;
      const sceneRevision = sceneRun?.snapshot?.sceneRevision;
      let sessionId = sceneRun?.id ?? this.photoSessionId;
      const isSameSession = () => sceneRun ? sceneRun === this.sceneRun : this.photoSessionId === sessionId;
      const borrowedTrack = sceneRun?.video?.track;
      if (sceneRun?.video && (!borrowedTrack || typeof ImageCapture !== 'function')) {
        this.photoNotice(copy.sceneVideoPhoto);
        return;
      }
      const useInk = this.data.inkCamera && !beforeCall && !borrowedTrack;
      const controller = new AbortController();
      this.photoController = controller;
      const signal = controller.signal;
      this.press('photo');
      this.photoNoticeUntil = 0;
      this.setData({ photoBusy: true, cameraOpen: useInk, photoStatus: copy.photoTaking });
      this.photoTimer = setTimeout(() => {
        if (this.photoController !== controller) return;
        this.cancelPhoto();
        if (beforeCall && this.voice?.getState().lifecycle === 'starting') void this.stopVoice();
        this.photoNotice(copy.photoTimedOut);
      }, 45000);
      let sending = false;
      try {
        if (useInk) {
          if (!await waitForCamera(signal) || signal.aborted) return;
          if (this.unloaded || this.pageHidden || !this.data.canControl || !isSameSession()) {
            this.photoNotice(copy.photoCancelled);
            return;
          }
        }
        const options = sceneRun ? { dataUrl: true, maxBytes: SCENESYNC_FRAME_BYTES } : undefined;
        let image;
        if (!useInk) image = await capturePhoto(signal, options, borrowedTrack);
        else {
          try { image = await captureInkPhoto(wx, signal, options); }
          catch (error) {
            if (!sceneRun || signal.aborted || this.pageHidden || !isSameSession() ||
                !(error?.name === 'NotSupportedError' || error?.message === 'Rokid camera unavailable.')) throw error;
            this.closeViewfinder();
            if (!await waitForCamera(signal) || signal.aborted || this.pageHidden || !isSameSession() || !this.data.sceneVisualSharing) return;
            image = await capturePhoto(signal, options);
          }
        }
        if (signal.aborted) return;
        if (useInk) {
          if (this.pageHidden || !this.data.canControl || !isSameSession()) {
            this.photoNotice(copy.photoCancelled);
            return;
          }
          this.closeViewfinder();
        }
        if (beforeCall) {
          // capturePhoto has released its video track. Only now may the voice session acquire audio.
          this.preCallImage = image;
          image = null;
          if (this.pageHidden) {
            await new Promise((resolve) => { this.resumePhoto = resolve; });
            if (signal.aborted) return;
            this.resumePhoto = null;
          }
          await this.startVoice(controller);
          if (signal.aborted) return;
          sessionId = this.photoSessionId;
          if (!sessionId) {
            this.photoNotice('Could not start a photo-enabled call.');
            return;
          }
          image = this.preCallImage;
          this.preCallImage = null;
        }
        sending = true;
        this.setData({ photoStatus: copy.photoSending });
        if (sceneRun) {
          if (!isSameSession() || !this.data.sceneVisualSharing || this.data.sceneOffline) {
            this.photoNotice(copy.sceneFrameDisabled);
            return;
          }
          const frame = await this.sceneClient.pushFrame({ sessionId, imageDataUrl: image, signal, task: proof, sceneRevision });
          const attached = proof && frame.taskId === proof.id && frame.taskRevision === proof.revision;
          if (!signal.aborted) {
            if (requestId && requestId === sceneRun.request?.id) {
              sceneRun.completedRequestId = requestId;
              sceneRun.request = null;
              if (!this.data.sceneOffline) this.renderScene(sceneRun);
            }
            if (this.data.sceneFocus === 'frame') {
              const sceneFocus = this.data.videoActive ? 'frame' : this.data.sceneCanAck ? 'ack' : 'back';
              this.setData({ sceneFocus });
              this.nextControlAt = Date.now() + 800;
            }
            if (attached) {
              sceneRun.proofKey = proof.id + '/' + proof.revision;
              // The upload receipt is newer than the snapshot on screen.
              // The next full HUD sync can still supersede it, including false.
              sceneRun.snapshot.tasks = sceneRun.snapshot.tasks.map((item) =>
                item.id === proof.id && item.revision === proof.revision ? { ...item, photoReceived: true } : item);
              if (sceneRun.selectedTaskId === proof.id) sceneRun.selectedTaskId = null;
              this.renderScene(sceneRun);
            }
            this.photoNotice(attached ? copy.sceneProofSent : copy.sceneSnapshotOnly);
            this.refreshScene(sceneRun);
          }
          return;
        }
        await this.backend.sendPhoto({
          sessionId, image, signal,
          ...(useInk ? { capturePhase: 'ink-camera' } : this.data.photoFirstTrial ? { capturePhase: beforeCall ? 'before-call' : 'during-call' } : {}),
        });
        if (!signal.aborted) this.photoNotice(copy.photoReceived);
      } catch (error) {
        if (signal.aborted) return;
        let message = sending ? copy.photoSendFailed : copy.photoCaptureFailed;
        if (sceneRun && sending) this.refreshScene(sceneRun);
        if (sceneRun && error?.status === 409) {
          message = error?.code === 'VISUAL_SHARING_DISABLED' || !this.data.sceneVisualSharing ? copy.sceneFrameDisabled : copy.sceneChanged;
          this.refreshScene(sceneRun);
        }
        else if (useInk && error?.code === 'PHOTO_DARK') message = copy.photoDark;
        else if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError')
          message = copy.photoPermission;
        else if (borrowedTrack && !sending) message = copy.sceneVideoPhoto;
        else if (!sending && error?.name === 'AbortError')
          message = copy.photoCancelled;
        else if (!sending && Object.prototype.hasOwnProperty.call(copy.photoErrors, error?.message))
          message = copy.photoErrors[error.message];
        this.photoNotice(message);
      } finally {
        if (this.photoController === controller) {
          if (useInk) this.closeViewfinder();
          this.preCallImage = null;
          clearTimeout(this.photoTimer);
          this.photoTimer = null;
          this.photoController = null;
          // Ignore the gesture that dismissed the system viewfinder.
          this.nextControlAt = Math.max(this.nextControlAt, Date.now() + 450);
          this.setData({ photoBusy: false });
        }
      }
    },
    showCaptions(messages, source) {
      if (!this.reader || !messages.length) return;
      this.reader.ingest(messages, source);
      if (this.data.captionStatus !== source && (source === 'live' || !this.relayLive))
        this.setData({ captionStatus: source });
      if (!this.pageHidden && !this.data.cameraOpen) this.renderCaptions(Date.now());
    },
    renderCaptions(now) {
      const width = typeof window !== 'undefined' && window.innerWidth || this.windowInfo?.windowWidth || 448;
      const height = typeof window !== 'undefined' && window.innerHeight || this.windowInfo?.windowHeight || 150;
      if (this.captionWidth !== width || this.captionHeight !== height) {
        this.captionWidth = width;
        this.captionHeight = height;
        // The header, controls, padding and gaps take 62px. Each caption row takes 25px.
        this.reader.setLayout({
          columns: Math.max(8, Math.floor((width - 32) / 13)),
          lines: Math.max(1, Math.floor((height - 62) / 25)),
        });
      }
      const playback = sceneEnabled && !this.data.reviewAfterCall ? this.playback : null;
      const { speaker, lines, page, total, following, history } = this.reader.tick(now, playback);
      // The task overlay has one line. Only show a delayed reply belonging to
      // the current burst of speech. Older turns remain available in History.
      const showLine = history ? history === 'recent' : !this.data.captionDelayed;
      const chars = lines.length && showLine ? Array.from(lines.join('')) : [];
      const soundAction = this.data.sceneOpen && (this.data.canResume || this.data.speakerMuted);
      const limit = (history ? 13 : 17) - (soundAction ? 4 : 0);
      const last = chars.length > limit ? '…' + chars.slice(1 - limit).join('').replace(/^[，。！？、,.!?\s]+/, '') : chars.join('');
      const patch = changedFields(this.data, {
        captionSpeaker: speaker,
        captionLastLine: last ? (history ? copy.captionLate + ' · ' : '') + (speaker === 'user' ? copy.user : 'AI') + ' · ' + last : '',
        captionPage: page,
        captionTotal: total,
        captionFollowing: following,
      });
      const displayed = this.data.captionLines;
      if (lines.length !== displayed.length || lines.some((line, index) => line !== displayed[index]))
        patch.captionLines = lines;
      if (Object.keys(patch).length) this.setData(patch);
    },
    async checkCaptionHistory(voice, signal) {
      if (signal.aborted || this.captionRequest === voice || this.pageHidden ||
          this.data.sceneAgentStarting || !this.data.sceneAgentReady) return;
      // An empty or failed lookup should not silence subsequent spoken turns.
      // Limit fallback to one probe per distinct burst while RTM is connected.
      const now = Date.now();
      const speech = this.playback.remoteStart;
      const probe = this.relayLive && speech > this.probedSpeech && !this.data.readingCaptions && !this.data.captionLastLine &&
        now - this.lastLiveAt >= 2400 && this.playback.remoteAt > this.lastLiveAt && now - this.playback.remoteAt < 3500;
      if (this.relayLive && !probe) return;
      if (probe) this.probedSpeech = speech;
      const revision = this.liveRevision;
      this.captionRequest = voice;
      try {
        const messages = await voice.getTranscripts({ signal });
        if (!signal.aborted && this.voice === voice && !this.pageHidden && (!this.relayLive || probe) &&
            revision === this.liveRevision && (!probe || (speech === this.playback.remoteStart &&
              this.playback.localAt <= this.playback.remoteAt && Date.now() - this.playback.remoteAt < 3500))) {
          this.showCaptions(messages, 'history');
          if (messages.length && !this.data.captionDelayed && (!probe || this.data.captionPage))
            this.setData({ captionDelayed: true });
        }
      } catch {
        if (!signal.aborted && !this.relayLive && !this.data.captionPage &&
            this.data.captionStatus !== 'Captions unavailable') {
          this.setData({ captionStatus: 'Captions unavailable' });
        }
      } finally {
        if (this.captionRequest === voice) this.captionRequest = null;
      }
    },
    async pollCaptions(sessionId, after, signal, failures = 0) {
      if (signal.aborted) return;
      const requestedAt = Date.now();
      let delay = 0;
      try {
        const frame = await this.backend.getCaptions({ sessionId, after, signal });
        if (signal.aborted) return;
        this.relayLive = frame.status === 'connected';
        if (this.relayLive && this.data.captionStatus === 'Captions unavailable') this.setData({ captionStatus: '' });
        if (this.relayLive && this.data.captionDelayed && (!this.data.captionPage || frame.revision > after))
          this.setData({ captionDelayed: false });
        if (frame.revision > after && frame.messages.length && this.relayLive) {
          this.lastLiveAt = Date.now();
          this.showCaptions(frame.messages, 'live');
        }
        if (frame.revision === after) delay = Math.max(0, 120 - (Date.now() - requestedAt));
        this.liveRevision = frame.revision;
        after = frame.revision;
        failures = this.relayLive || frame.status === 'connecting' ? 0 : Math.min(4, failures + 1);
      } catch {
        if (signal.aborted) return;
        this.relayLive = false;
        failures = Math.min(4, failures + 1);
      }
      if (failures) {
        delay = 100 * 2 ** failures;
        if (failures >= 2 && !this.data.captionDelayed) this.setData({ captionDelayed: true });
      }
      // Keep just one request open. A new word returns immediately; silence returns a heartbeat.
      this.captionRetry = setTimeout(() => void this.pollCaptions(sessionId, after, signal, failures), delay);
    },
    renderCall(state, speaking = false) {
      const elapsed = this.startedAt ? Math.floor((Date.now() - this.startedAt) / 1000) : 0;
      const minutes = String(Math.floor(elapsed / 60)).padStart(2, '0');
      const seconds = String(elapsed % 60).padStart(2, '0');
      const presented = presentCall(state, speaking, {}, configuration.provider);
      if (sceneEnabled && this.data.canControl && !presented.canControl)
        this.nextControlAt = Math.max(this.nextControlAt, Date.now() + 700);
      if (!presented.canControl && (this.sceneRun?.video || this.data.videoConfirm)) this.stopSceneVideo('offline');
      if (sceneEnabled && presented.phase === 'connecting') {
        presented.hint = state.media === 'connected' ? copy.sceneMediaReady :
          state.media === 'connecting' ? copy.sceneRtcStarting : copy.sceneLinking;
      }
      const patch = changedFields(this.data, {
        ...presented,
        callState: !sceneEnabled ? '' : presented.phase === 'listening'
          ? copy.sceneTalking : presented.phase === 'speaking' ? copy.sceneSpeaker : '',
        micMuted: state.microphoneMuted,
        micSuppressed: state.microphoneSuppressed,
        speakerMuted: state.speakerMuted,
        clock: `${minutes}:${seconds}`,
      });
      if (patch.canControl === false || (state.microphoneSuppressed && this.data.voiceFocus === 'microphone'))
        patch.voiceFocus = 'end';
      // When the temporary action disappears, a second tap must never sign or open the camera.
      if (this.data.sceneFocus === 'sound' && (!presented.canControl || (!presented.canResume && !state.speakerMuted))) {
        patch.sceneFocus = 'back';
        this.nextControlAt = Math.max(this.nextControlAt, Date.now() + 800);
      }
      if (this.data.photoStatus === copy.resumeFailed && !presented.canResume && !state.speakerMuted) {
        this.photoNoticeUntil = 0;
        patch.photoStatus = '';
      }
      if (Object.keys(patch).length) this.setData(patch);
    },
    async connect() {
      const now = Date.now();
      if (this.unloaded || this.pageHidden || this.data.closing || this.data.active || this.data.busy || this.photoController || now < this.nextStartAt || now < this.nextControlAt) return;
      // Some hosts deliver both a temple key and a tap for one press.
      this.nextStartAt = now + 350;
      if (this.data.photoFirstTrial) return this.takePhoto(true);
      return this.startVoice();
    },
    async startVoice(preCallController) {
      this.press('start');
      this.clearLevelTimer(Boolean(preCallController));
      this.detachVoice();
      this.liveRevision = 0;
      this.probedSpeech = 0;
      this.lastLiveAt = Date.now();
      this.reader = createCaptionReader();
      this.playback = { remoteStart: 0, remoteAt: 0, localAt: 0, localSince: 0, muted: false };
      this.captionWidth = this.captionHeight = 0;
      this.photoNoticeUntil = 0;
      this.relayLive = false;
      this.setData({
        captionSpeaker: '', captionLines: [], captionPage: 0, readingCaptions: false, controlFocus: 'photo', voiceFocus: 'end',
        captionTotal: 0, captionFollowing: true, reviewAfterCall: false, captionStatus: '', captionLastLine: '',
        captionDelayed: false, photoReady: false,
        photoStatus: preCallController ? copy.startingVoice : '',
      });
      this.startedAt = 0;
      this.speakingUntil = 0;
      const backend = this.backend;
      let reservationId;
      let captionSessionId;
      const voice = createAgoraVoiceSession({
        ...(configuration.directConnection
          ? { connection: configuration.directConnection }
          : { backend: {
          ...backend,
          async createSession(options) {
            const reservation = await backend.createSession({ ...options, captionMode: 'relay' });
            reservationId = reservation.id;
            if (reservation.captionMode === 'relay') captionSessionId = reservation.id;
            return reservation;
          },
        } }),
        timeout: 45000,
        ...(this.sceneClient ? { keepMediaOnAgentFailure: true, backgroundAgent: true, retryLeaseRenewal: true } : {}),
        microphoneMode: configuration.microphoneMode ?? 'full-duplex',
        ...(configuration.localTools
          ? {
              tools: createCallTools((color) => {
                if (!this.unloaded && this.voice === voice) this.setData({ orbColor: color });
              }),
            }
          : {}),
      });
      this.voice = voice;
      this.update = () => {
        if (this.unloaded || this.voice !== voice) return;
        const state = voice.getState();
        if (state.lifecycle !== 'running') {
          this.clearLevelTimer(state.lifecycle === 'starting' && preCallController != null && this.photoController === preCallController);
          this.speakingUntil = 0;
        } else if (this.sceneRun && this.sceneRun.agent !== state.agent) {
          this.sceneRun.agent = state.agent;
          if (this.data.sceneAgentStarting && state.agent !== 'starting') {
            this.setData({
              sceneAgentStarting: false,
              sceneAgentReady: state.agent === 'running' || this.sceneRun.snapshot?.convoiRunning === true,
            });
          }
          this.refreshScene(this.sceneRun);
        }
        this.renderCall(state, Date.now() < this.speakingUntil);
      };
      voice.addEventListener('statechange', this.update);
      try {
        await voice.start();
        if (this.unloaded || this.voice !== voice || voice.getState().lifecycle !== 'running') return;
        this.startedAt = Date.now();
        this.levelTimer = setInterval(() => this.refreshAudio(voice), sceneEnabled ? 100 : 160);
        this.captionController = new AbortController();
        const signal = this.captionController.signal;
        if (captionSessionId) {
          this.photoSessionId = captionSessionId;
          this.setData({ photoReady: true });
          void this.pollCaptions(captionSessionId, 0, signal);
        }
        if (this.sceneClient && reservationId) this.startScene(reservationId);
        if (backend) this.captionTimer = setInterval(() => void this.checkCaptionHistory(voice, signal), 2400);
        this.refreshAudio(voice);
      } catch {
        if (this.voice === voice) this.update();
      }
    },
    refreshAudio(voice) {
      if (this.unloaded || this.voice !== voice) return;
      const state = voice.getState();
      const audible = state.audio === 'running' && state.media === 'connected';
      const levels = audible ? voice.getAudioLevels(sceneEnabled ? { realtime: true } : undefined) : { local: -60, remote: -60 };
      const now = Date.now();
      this.playback.muted = !audible || state.speakerMuted;
      if (!this.playback.muted && levels.remote > -46) {
        if (!this.playback.remoteAt || now - this.playback.remoteAt > 1200) this.playback.remoteStart = now;
        this.playback.remoteAt = now;
        this.speakingUntil = now + 350;
      }
      if (audible && !state.microphoneMuted && !state.microphoneSuppressed && levels.local > -34) {
        if (!this.playback.localSince) this.playback.localSince = now;
        if (now - this.playback.localSince >= 150) this.playback.localAt = now;
      } else this.playback.localSince = 0;
      if (!audible || state.speakerMuted) this.speakingUntil = 0;
      const speaking = Date.now() < this.speakingUntil;
      this.renderCall(state, speaking);
    },

    press(control) {
      if (this.pressTimer != null) clearTimeout(this.pressTimer);
      this.setData({ pressed: control });
      this.pressTimer = setTimeout(() => {
        this.pressTimer = null;
        if (!this.unloaded) this.setData({ pressed: '' });
      }, 220);
    },
    // The primary button also serves clients that bind the SDK’s original action.
    activateOrb() {
      if (this.data.canControl && this.data.photoReady) {
        this.activatePhotoControl();
        return;
      }
      const action = this.data.orbAction;
      if (!action || this.unloaded || this.data.closing) return;
      if (action === 'start') void this.connect();
      else if (action === 'resume') void this.resumeAudio();
      else if (action === 'soundOn') this.toggleSpeaker();
      else this.toggleMicrophone();
      this.press('orb');
    },
    toggleMicrophone() {
      if (!this.data.canControl || this.data.micSuppressed) return;
      this.press('microphone');
      this.voice?.setMicrophoneMuted(!this.data.micMuted);
    },
    toggleSpeaker() {
      if (!this.data.canControl) return;
      this.press('speaker');
      if (!this.data.speakerMuted) this.closeIntercom(this.sceneRun);
      this.voice?.setSpeakerMuted(!this.data.speakerMuted);
    },
    async resumeAudio(restoreSound = false) {
      const voice = this.voice;
      const unmute = restoreSound && this.data.speakerMuted;
      if ((!this.data.canResume && !unmute) || !voice || this.resumingVoice === voice) return;
      this.resumingVoice = voice;
      this.press('resume');
      try {
        if (this.data.canResume) await voice.resumeAudio();
        if (unmute && this.voice === voice && !this.unloaded && !this.pageHidden && !this.data.closing &&
            this.data.sceneOpen && this.data.canControl) voice.setSpeakerMuted(false);
      } catch {
        if (!this.unloaded && this.voice === voice && this.data.canControl) {
          if (restoreSound && !this.data.photoBusy) this.photoNotice(copy.resumeFailed);
          else this.setData({ hint: copy.resumeHint });
        }
      } finally {
        if (this.resumingVoice === voice) this.resumingVoice = null;
      }
    },
    stop() {
      if (this.data.captionTotal || this.data.readingCaptions) {
        this.setData({ reviewAfterCall: this.data.captionTotal > 0, readingCaptions: false, controlFocus: 'start' });
        if (this.data.captionTotal && this.reader) {
          this.reader.hold(Date.now());
          this.renderCaptions(Date.now());
        }
      }
      this.press('end');
      this.clearLevelTimer();
      void this.stopVoice();
    },
  };
</script>
<page>
  <view ink:if="{{closing}}" class="screen closing-screen"><text class="prompt">{{copy.closing}}</text></view>
  <view ink:else class="screen tone-{{orbColor}}" bindtap="activateSelection">
    <view ink:if="{{sceneEnabled && !active && !reviewAfterCall}}" class="header">
      <text class="speaker">{{copy.name}}</text>
      <text class="state">{{cloud}} RTC · v20.10</text>
    </view>
    <view ink:elif="{{!active && !reviewAfterCall}}" class="home-heading">
      <image class="home-tower" src="/assets/shenzhen-tower.svg" mode="aspectFit" />
      <view class="home-title">
        <text class="name">{{copy.name}}</text>
        <text class="state">{{title}}</text>
      </view>
      <text class="version">v20.10</text>
    </view>
    <view ink:else class="header">
      <text ink:if="{{!cameraOpen && active && photoStatus}}" class="state">{{photoStatus}}</text>
      <text ink:elif="{{sceneOpen && sceneNotice && canControl && !cameraOpen && !captionLastLine}}" class="speaker">{{sceneNotice}}</text>
      <text ink:elif="{{sceneReminder && canControl && !cameraOpen && !videoConfirm && !sceneOffline && ((sceneOpen && (sceneDetail || scenePages > 1)) || (!sceneOpen && captionPage && !readingCaptions))}}" class="scene-subtitle">{{sceneReminder}}</text>
      <text ink:elif="{{sceneOpen && canControl && !cameraOpen && !videoConfirm && !sceneOffline && (captionLastLine || captionDelayed)}}" class="scene-subtitle">{{captionLastLine || copy.captionDelay}}</text>
      <text ink:elif="{{sceneOpen && canControl && !cameraOpen}}" class="speaker">{{sceneOffline ? copy.sceneUnavailable : !videoConfirm && (canResume || speakerMuted) ? copy.swipeSelect : sceneSlate || copy.scene}}</text>
      <text ink:else class="speaker">{{!cameraOpen && captionPage && (canControl || reviewAfterCall) ? (captionSpeaker === 'user' ? copy.user : copy.name) : copy.name}}</text>
      <text ink:if="{{!cameraOpen && !sceneOpen && !readingCaptions && !photoStatus && sceneHint && canControl}}" class="speaker">{{sceneHint}}</text>
      <text ink:elif="{{!cameraOpen && !sceneOpen && !photoStatus && (readingCaptions || reviewAfterCall)}}" class="hint">{{copy.captionReview}}</text>
      <text ink:elif="{{!cameraOpen && !sceneOpen && !photoStatus && canControl && captionDelayed}}" class="hint">{{copy.captionDelay}}</text>
      <text ink:elif="{{!cameraOpen && !sceneOpen && !photoStatus && canControl && photoReady}}" class="hint">{{sceneAvailable ? clock : copy.swipeSelect}}</text>
      <view ink:if="{{sceneOpen && canControl && !cameraOpen && !videoConfirm && (canResume || speakerMuted)}}" class="action scene-action sound-action {{sceneFocus === 'sound' ? 'scene-focus' : ''}}" catchtap="selectSceneSound">
        <text class="cursor">{{sceneFocus === 'sound' ? '>' : ''}}</text>
        <text class="action-label">{{title}} · {{copy.resumeSound}}</text>
      </view>
      <view ink:else class="agent-state">
        <text ink:if="{{sceneEnabled}}" class="state">{{cloud}} ·</text>
        <image ink:else class="status-tower" src="/assets/shenzhen-tower.svg" mode="aspectFit" />
        <text class="state">{{callState || title}}</text>
      </view>
    </view>

    <view class="body {{(!cameraOpen && !sceneOpen && captionPage && (canControl || reviewAfterCall)) ? 'caption-body' : ''}}">
      <camera ink:if="{{cameraOpen}}" class="camera-preview"></camera>
      <view ink:elif="{{sceneOpen && canControl}}" class="scene-panel">
        <text ink:if="{{sceneOffline}}" class="prompt">{{sceneRefreshing ? copy.sceneConnecting : copy.sceneRetry}}</text>
        <text ink:elif="{{!sceneReady}}" class="prompt">{{copy.sceneConnecting}}</text>
        <view ink:elif="{{videoConfirm}}" class="video-confirm">
          <text class="scene-title">{{copy.sceneVideoConsent}}</text>
          <text class="scene-meta">{{copy.sceneVideoExit}}</text>
        </view>
        <view ink:else class="scene-panel">
          <view class="scene-info">
            <view class="scene-signals">
              <view ink:if="{{sceneTarget >= 0}}" class="target-grid">
                <view ink:for="{{targetGrid}}" ink:for-item="row" class="target-row">
                  <view ink:for="{{row}}" ink:for-item="cell" class="target-cell {{cell === sceneTarget ? 'target-lit' : ''}}"></view>
                </view>
              </view>
              <text ink:if="{{sceneDirection}}" class="scene-alert">{{sceneDirection}}</text>
              <text ink:if="{{sceneLabel}}" class="scene-meta">{{sceneLabel}}</text>
              <text ink:if="{{scenePages > 1}}" class="scene-meta">{{scenePage}} / {{scenePages}}</text>
            </view>
            <view class="scene-signals">
              <text ink:if="{{sceneOtherPhoto}}" class="scene-alert">{{copy.sceneNextPhoto}}</text>
              <text ink:elif="{{!videoStatus && !sceneDirection && !sceneRequested}}" class="scene-meta">AI {{sceneMode}}</text>
              <text ink:if="{{videoStatus && sceneVisualSharing}}" class="scene-alert">{{videoStatus}}</text>
              <text ink:elif="{{!photoBusy && !sceneOtherPhoto}}" class="scene-meta">{{sceneVisualSharing ? copy.sceneCameraOff : copy.sceneSharingOff}}</text>
            </view>
          </view>
          <text ink:if="{{sceneTitle}}" class="scene-title">{{sceneTitle}}</text>
          <view ink:else class="scene-empty">
            <text class="scene-title">{{videoActive ? copy.sceneVideoLive : sceneReminder || copy.sceneIdle}}</text>
            <text class="scene-caption">{{videoActive ? copy.sceneVideoTip : sceneAskTip || (sceneVisualSharing ? copy.sceneAim : copy.sceneOffTip)}}</text>
          </view>
          <view ink:if="{{sceneDetail}}" class="scene-row">
            <text class="scene-key">{{sceneDetailLabel}}</text>
            <text class="scene-detail">{{sceneDetail}}</text>
          </view>
          <text ink:elif="{{sceneTitle && scenePages === 1 && !photoBusy && (sceneReminder || sceneAskTip)}}" class="scene-extra">{{sceneReminder || sceneAskTip}}</text>
        </view>
      </view>
      <view ink:elif="{{(canControl || reviewAfterCall) && captionPage}}" class="reader">
        <text ink:for="{{captionLines}}" class="caption-line">{{item}}</text>
      </view>
      <text ink:elif="{{readingCaptions}}" class="prompt">{{copy.captionsWaiting}}</text>
      <text ink:elif="{{!active && photoStatus}}" class="prompt">{{photoStatus}}</text>
      <view ink:elif="{{sceneEnabled && phase === 'failed'}}" class="scene-empty">
        <text class="scene-title">{{title}}</text>
        <text class="scene-caption">{{hint}}</text>
      </view>
      <view ink:elif="{{sceneEnabled && !active && !reviewAfterCall && !photoFirstTrial && phase !== 'failed'}}" class="scene-welcome">
        <view class="scene-welcome-text">
          <text class="scene-title">{{copy.sceneIntro}}</text>
          <text class="scene-caption">{{copy.scenePrivacy}}</text>
        </view>
        <image class="join-graphic" src="/assets/scene-join.svg" mode="aspectFit" />
      </view>
      <view ink:elif="{{canControl && sceneReminder && !photoBusy}}" class="scene-empty">
        <text class="scene-meta">{{copy.scenePrompt}}</text>
        <text class="scene-title">{{sceneReminder}}</text>
      </view>
      <text ink:elif="{{canControl && !sceneAgentReady && phase === 'listening'}}" class="prompt">{{sceneAgentStarting ? copy.sceneAgentJoining : copy.sceneAgentHint}}</text>
      <text ink:elif="{{canControl && captionStatus === 'Captions unavailable'}}" class="prompt">{{copy.transcriptFailed}}</text>
      <view ink:elif="{{canControl && sceneAvailable && phase === 'listening'}}" class="scene-empty">
        <text class="scene-title">{{copy.sceneIdle}}</text>
        <text class="scene-caption">{{sceneAskTip || (sceneVisualSharing ? copy.sceneCallTip : copy.sceneIdleTip)}}</text>
      </view>
      <text ink:else class="prompt">{{photoFirstTrial && !active && phase !== 'failed' ? copy.photoTrialHint : hint}}</text>
    </view>

    <view ink:if="{{cameraOpen}}" class="controls call-footer">
      <text>{{copy.photoTaking}}</text>
      <text class="hint">{{copy.exitHint}}</text>
    </view>
    <view ink:elif="{{sceneOpen && canControl && videoConfirm}}" class="controls">
      <view class="action {{sceneFocus === 'cancelVideo' ? 'scene-focus' : ''}}" catchtap="cancelSceneVideo">
        <text class="cursor">{{sceneFocus === 'cancelVideo' ? '>' : ''}}</text>
        <text class="action-label">{{copy.cancel}}</text>
      </view>
      <view class="action {{sceneFocus === 'startVideo' ? 'scene-focus' : ''}}" catchtap="confirmSceneVideo">
        <text class="cursor">{{sceneFocus === 'startVideo' ? '>' : ''}}</text>
        <text class="action-label">{{copy.sceneVideoStart}}</text>
      </view>
      <text class="hint">{{copy.swipeSelect}}</text>
    </view>
    <view ink:elif="{{sceneOpen && canControl}}" class="controls call-footer">
      <view class="action-strip">
        <view ink:if="{{sceneOffline}}" class="action scene-action {{sceneFocus === 'retry' ? 'scene-focus' : ''}}" catchtap="retryScene">
          <text class="cursor">{{sceneFocus === 'retry' ? '>' : ''}}</text>
          <text class="action-label">{{sceneRefreshing ? copy.sceneRefreshing : copy.sceneRefresh}}</text>
        </view>
        <view ink:if="{{scenePages > 1}}" class="action scene-action {{sceneFocus === 'page' ? 'scene-focus' : ''}}" catchtap="selectScenePage">
          <text class="cursor">{{sceneFocus === 'page' ? '>' : ''}}</text>
          <text class="action-label">{{copy.sceneMore}}</text>
        </view>
        <view ink:if="{{!sceneOffline && sceneTaskTotal > 1 && !sceneAcknowledging}}" class="action scene-action {{sceneFocus === 'next' ? 'scene-focus' : ''}}" catchtap="selectSceneNext">
          <text class="cursor">{{sceneFocus === 'next' ? '>' : ''}}</text>
          <text class="action-label">{{copy.sceneNext}}</text>
        </view>
        <view ink:if="{{!sceneOffline && (sceneCanAck || sceneAcknowledging)}}" class="action scene-action {{sceneFocus === 'ack' ? 'scene-focus' : ''}}" catchtap="selectSceneAck">
          <text class="cursor">{{sceneFocus === 'ack' ? '>' : ''}}</text>
          <text class="action-label">{{sceneAcknowledging ? copy.sceneWorking : copy.sceneAck}}</text>
        </view>
        <view ink:if="{{sceneCanFrame && !sceneAcknowledging}}" class="action scene-action {{sceneFocus === 'frame' ? 'scene-focus' : ''}}" catchtap="selectSceneFrame">
          <text class="cursor">{{sceneFocus === 'frame' ? '>' : ''}}</text>
          <text class="action-label">{{videoActive ? copy.sceneGrab : copy.sceneFrame}}</text>
        </view>
        <view ink:if="{{sceneVisualSharing}}" class="action scene-action {{sceneFocus === 'video' ? 'scene-focus' : ''}}" catchtap="selectSceneVideo">
          <text class="cursor">{{sceneFocus === 'video' ? '>' : ''}}</text>
          <text class="action-label">{{videoActive ? copy.sceneVideoStop : copy.sceneVideoOpen}}</text>
        </view>
        <view ink:if="{{sceneReady && !sceneOffline}}" class="action scene-action {{sceneFocus === 'assistant' ? 'scene-focus' : ''}}" catchtap="selectAssistant">
          <text class="cursor">{{sceneFocus === 'assistant' ? '>' : ''}}</text>
          <text class="action-label">{{scenePowerBusy ? '切换中' : sceneAiOn ? '关AI' : '开AI'}}</text>
        </view>
        <view class="action scene-action {{sceneFocus === 'back' ? 'scene-focus' : ''}}" catchtap="selectSceneBack">
          <text class="cursor">{{sceneFocus === 'back' ? '>' : ''}}</text>
          <text class="action-label">{{copy.back}}</text>
        </view>
      </view>
    </view>
    <view ink:elif="{{readingCaptions}}" class="controls call-footer">
      <view class="action scene-focus" catchtap="activateSelection">
        <text class="cursor">&gt;</text>
        <text class="action-label">{{active ? copy.backToLive : copy.back}}</text>
      </view>
      <view class="page-info">
        <text class="hint">{{copy.swipeRead}}</text>
        <text ink:if="{{captionPage}}" class="page-number">{{captionPage}} / {{captionTotal}}</text>
      </view>
      <text class="hint">{{copy.exitHint}}</text>
    </view>
    <view ink:elif="{{(canControl && photoReady) || (reviewAfterCall && !active)}}" class="controls call-footer">
      <view class="action-strip">
        <view ink:if="{{active}}" class="action {{controlFocus === 'photo' ? 'scene-focus' : ''}}" catchtap="selectPhoto">
          <text class="cursor">{{controlFocus === 'photo' ? '>' : ''}}</text>
          <text class="action-label">{{canResume || speakerMuted ? copy.resumeSound : sceneAgentStarting ? copy.sceneJoining : sceneAvailable && sceneReady ? (scenePowerBusy ? '切换中' : sceneAiOn ? '关AI' : '开AI') : !sceneAgentReady ? copy.sceneAgentOff : sceneAvailable ? copy.sceneAsk : copy.takePhoto}}</text>
        </view>
        <view ink:else class="action {{controlFocus === 'start' ? 'scene-focus' : ''}}" catchtap="selectStart">
          <text class="cursor">{{controlFocus === 'start' ? '>' : ''}}</text>
          <text class="action-label">{{copy.restart}}</text>
        </view>
        <view ink:if="{{active && sceneAvailable}}" class="action {{controlFocus === 'scene' ? 'scene-focus' : ''}}" catchtap="selectScene">
          <text class="cursor">{{controlFocus === 'scene' ? '>' : ''}}</text>
          <text class="action-label">{{sceneUnseen ? copy.sceneUpdate : copy.scene}}</text>
        </view>
        <view class="action {{controlFocus === 'captions' ? 'scene-focus' : ''}}" catchtap="selectCaptions">
          <text class="cursor">{{controlFocus === 'captions' ? '>' : ''}}</text>
          <text class="action-label">{{copy.captions}}</text>
        </view>
        <view ink:if="{{active}}" class="action {{controlFocus === 'end' ? 'scene-focus' : ''}}" catchtap="selectEnd">
          <text class="cursor">{{controlFocus === 'end' ? '>' : ''}}</text>
          <text class="action-label">{{copy.end}}</text>
        </view>
      </view>
      <text class="hint">{{copy.exitHint}}</text>
    </view>
    <view ink:elif="{{active}}" class="controls">
      <view ink:if="{{canControl}}" class="action {{voiceFocus === 'microphone' ? 'scene-focus' : ''}}" catchtap="selectVoiceMic">
        <text class="cursor">{{voiceFocus === 'microphone' ? '>' : ''}}</text>
        <text class="action-label">{{micSuppressed ? copy.suppressed : micMuted ? copy.unmute : copy.mute}}</text>
      </view>
      <view class="action {{voiceFocus === 'end' ? 'scene-focus' : ''}}" catchtap="selectVoiceEnd">
        <text class="cursor">{{voiceFocus === 'end' ? '>' : ''}}</text>
        <text class="action-label">{{phase === 'connecting' ? copy.cancel : copy.end}}</text>
      </view>
      <view ink:if="{{canControl}}" class="action {{voiceFocus === 'sound' ? 'scene-focus' : ''}}" catchtap="selectVoiceSound">
        <text class="cursor">{{voiceFocus === 'sound' ? '>' : ''}}</text>
        <text class="action-label">{{canResume ? copy.resume : speakerMuted ? copy.soundOn : copy.sound}}</text>
      </view>
      <view ink:if="{{canControl && sceneAvailable}}" class="action {{voiceFocus === 'scene' ? 'scene-focus' : ''}}" catchtap="selectScene">
        <text class="cursor">{{voiceFocus === 'scene' ? '>' : ''}}</text>
        <text class="action-label">{{sceneUnseen ? copy.sceneUpdate : copy.scene}}</text>
      </view>
      <view ink:if="{{canControl && sceneAvailable && !photoReady && captionTotal}}" class="action {{voiceFocus === 'captions' ? 'scene-focus' : ''}}" catchtap="selectCaptions">
        <text class="cursor">{{voiceFocus === 'captions' ? '>' : ''}}</text>
        <text class="action-label">{{copy.captions}}</text>
      </view>
      <text ink:else class="hint exit-hint">{{copy.exitHint}}</text>
    </view>
    <view ink:else class="controls call-footer">
      <view class="action scene-focus join-button" catchtap="activateOrb">
        <text class="cursor">&gt;</text>
        <text class="action-label">{{photoFirstTrial ? trialStartLabel : phase === 'failed' ? copy.retry : sceneEnabled ? copy.sceneStart : phase === 'stopped' ? copy.restart : copy.start}}</text>
      </view>
      <text class="hint">{{copy.exitHint}}</text>
    </view>
  </view>
</page>
<style>
  .screen {
    width: 100%;
    height: 100vh;
    box-sizing: border-box;
    padding: 4px 16px;
    gap: 3px;
    flex-direction: column;
    background-color: var(--color-background);
    color: var(--color-text-primary);
    --tower-tint: var(--color-text-primary);
  }
  .home-heading, .header, .agent-state, .controls, .page-info, .action-strip {
    flex-direction: row;
    align-items: center;
  }
  .home-heading, .header, .controls { width: 100%; flex-shrink: 0; }
  .home-heading { gap: 10px; }
  .home-title { flex: 1; }
  .home-tower, .status-tower { flex-shrink: 0; --image-svg-tint: var(--tower-tint); }
  .home-tower { width: 38px; height: 52px; }
  .status-tower { width: 16px; height: 22px; }
  .name { font-size: 24px; line-height: 28px; font-weight: 600; }
  .version, .hint, .state { font-size: 14px; color: var(--color-text-secondary); }
  .version { align-self: flex-start; }
  .header { height: 20px; justify-content: space-between; }
  .speaker { font-size: 16px; font-weight: 600; }
  .agent-state { gap: 5px; }
  .body { width: 100%; flex: 1; justify-content: center; }
  .caption-body { justify-content: flex-start; }
  .reader { width: 100%; }
  .caption-line { width: 100%; font-size: 19px; line-height: 25px; }
  .prompt { width: 100%; font-size: 17px; line-height: 22px; }
  .video-confirm, .scene-empty { width: 100%; gap: 6px; }
  .scene-welcome { width: 100%; flex-direction: row; gap: 10px; align-items: center; }
  .scene-welcome-text { flex: 1; gap: 6px; }
  .join-graphic { width: 106px; height: 58px; flex-shrink: 0; --image-svg-tint: var(--tower-tint); }
  .scene-panel { width: 100%; gap: 1px; }
  .scene-info, .scene-row { width: 100%; flex-direction: row; gap: 6px; }
  .scene-info { height: 19px; justify-content: space-between; }
  .scene-signals { flex-direction: row; align-items: center; gap: 7px; }
  .target-grid, .target-row { gap: 2px; }
  .target-row { flex-direction: row; }
  .target-cell { width: 5px; height: 5px; background-color: var(--color-text-secondary); opacity: 0.4; }
  .target-lit { background-color: var(--color-text-primary); opacity: 1; }
  .scene-key { width: 76px; flex-shrink: 0; font-size: 14px; line-height: 18px; color: var(--color-text-secondary); }
  .scene-meta { font-size: 14px; line-height: 18px; color: var(--color-text-secondary); }
  .scene-alert { color: var(--color-text-primary); font-size: 15px; line-height: 18px; font-weight: 600; }
  .scene-title { width: 100%; font-size: 21px; line-height: 24px; font-weight: 600; }
  .scene-detail { flex: 1; font-size: 16px; line-height: 18px; }
  .scene-caption { width: 100%; font-size: 16px; line-height: 20px; color: var(--color-text-secondary); }
  .scene-subtitle { flex: 1; font-size: 14px; line-height: 18px; }
  .scene-extra { width: 100%; font-size: 15px; line-height: 18px; color: var(--color-text-secondary); }
  .camera-preview { width: 100%; height: 100%; }
  .controls { height: 28px; gap: 7px; }
  .action-strip { gap: 7px; }
  .call-footer, .page-info { justify-content: space-between; }
  .page-info { gap: 10px; }
  .page-number { font-size: 15px; }
  .exit-hint { flex: 1; text-align: right; }
  .closing-screen { justify-content: center; }
  .action {
    position: relative; height: 28px; box-sizing: border-box; padding: 0 10px 0 14px; border-radius: 4px;
    flex-direction: row; align-items: center; justify-content: center;
    border-width: 1px; border-style: solid; border-color: var(--color-text-secondary);
    background-color: transparent;
  }
  .action-label, .cursor { color: var(--color-text-primary); font-size: 14px; line-height: 18px; text-align: center; }
  .scene-action { padding: 0 4px 0 11px; }
  .sound-action { height: 20px; flex-shrink: 0; }
  .sound-action .cursor { top: 0; }
  .scene-focus { border-color: var(--color-text-primary); background-color: rgba(64,255,94,0.12); }
  .scene-focus .action-label { font-weight: 600; }
  .join-button { padding: 0 20px 0 26px; border-radius: 7px; }
  .join-button .action-label { font-size: 16px; }
  .join-button .cursor { left: 9px; }
  .cursor { position: absolute; left: 3px; top: 4px; width: 10px; font-weight: 700; }
</style>
