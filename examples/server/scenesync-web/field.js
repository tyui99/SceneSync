import { createDirectorRtc } from './rtc.js';

const $ = (id) => document.getElementById(id);
const phases = ['preparation', 'adjustment', 'ready', 'rolling', 'review'];
const scenarios = {
  film: ['片场', '准备', '调整', '开拍前核验', '开拍', '复盘'],
  retail: ['门店', '巡店', '补货理货', '陈列核验', '营业', '交接'],
  event: ['会场', '进场', '布场', '开场前核验', '开场', '复盘'],
};
const modes = { silent: '静默', active: '主动', collab: '协作', paused: '暂停' };
const taskStates = { confirmed: '已确认', acknowledged: '已签收', revoked: '已撤回' };
const normalize = (value) => value.replace(/[\s-]/g, '').toUpperCase();
let active;
let noticeTimer;
const pairGuide = $('pair-guide').textContent;
const validCode = (code) => /^[A-HJ-NP-Z2-9]{10}$/.test(code);

function updatePairing() {
  const ready = validCode(normalize($('code').value));
  $('pair-guide').textContent = ready ? '配对码已填好，确认后加入负责人的工作台。' : pairGuide;
  $('pair-note').textContent = '';
}
$('code').addEventListener('input', updatePairing);

if (location.hash) {
  const code = new URLSearchParams(location.hash.slice(1)).get('pair');
  history.replaceState(null, '', location.pathname + location.search);
  if (code) {
    $('code').value = normalize(code).slice(0, 24);
    updatePairing();
  }
}
$('insecure').hidden = window.isSecureContext;

function notice(message) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => {
    $('notice').hidden = true;
  }, 4200);
}

function node(tag, text, classes) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (classes) item.className = classes;
  return item;
}

async function request(s, action, body) {
  const stopping = action === 'stop';
  const controller = new AbortController();
  const abort = () => controller.abort();
  // A late join response carries the token we need to release the new session.
  if (!stopping && action !== 'join')
    s.abort.signal.addEventListener('abort', abort, { once: true });
  if (action === 'frames') s.cancelUpload = abort;
  const timer = setTimeout(abort, ['frames', 'start'].includes(action) ? 30000 : 10000);
  try {
    const response = await fetch('/api/scenesync/field/' + action, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(s.token && { Authorization: 'Bearer ' + s.token }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      keepalive: stopping,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
    });
    const data = response.status === 204 ? {} : await response.json();
    if (!response.ok) {
      if (
        s.token &&
        !stopping &&
        [401, 403, 404, 410].includes(response.status) &&
        data.error !== 'TASK_NOT_FOUND'
      ) {
        end(s, '会话已过期，请重新配对。');
      }
      throw Object.assign(new Error(action), { status: response.status, code: data.error });
    }
    return data;
  } finally {
    clearTimeout(timer);
    s.abort.signal.removeEventListener('abort', abort);
    if (s.cancelUpload === abort) s.cancelUpload = null;
  }
}

function end(s, message) {
  if (!s || active !== s) return;
  active = null;
  clearTimeout(s.poll);
  clearTimeout(s.renewal);
  s.abort.abort();
  void s.rtc?.leave();
  if (s.token) {
    void request(s, 'stop', {}).catch((error) => {
      if (!active && ![401, 404, 410].includes(error.status)) {
        $('pair-note').textContent = message + ' 现场端已退出，服务端结束状态待核对。';
      }
    });
  }
  clearPhoto(s);
  $('commands').replaceChildren();
  $('tasks').replaceChildren();
  $('notice').hidden = $('live').hidden = $('stop').hidden = true;
  $('pairing').hidden = $('join').disabled = $('code').disabled = false;
  $('pair-note').textContent = message;
  $('join-label').textContent = '加入现场';
  $('pair-guide').textContent = pairGuide;
  $('code').value = '';
  $('sync').textContent = $('network').textContent = '';
  for (const id of ['local-level', 'remote-level']) $(id).style.removeProperty('--level');
}

function renew(s, ms) {
  if (!Number.isFinite(ms) || ms <= 0) return end(s, '会话有效期异常，请重新配对。');
  clearTimeout(s.renewal);
  s.renewal = setTimeout(async () => {
    if (active !== s) return;
    try {
      const result = await request(s, 'renew', {});
      if (active === s) {
        s.renewFailures = 0;
        renew(s, result.renewAfterMs);
      }
    } catch {
      if (active !== s) return;
      if (++s.renewFailures < 4) renew(s, 3000);
      else end(s, '会话续期失败，已退出。请检查网络后重新配对。');
    }
  }, ms);
}

async function refreshRtc(s) {
  if (active !== s) throw new Error('已离开现场。');
  const { rtc, renewAfterMs } = await request(s, 'renew', { rtc: true });
  if (
    active !== s ||
    rtc?.uid !== s.credentials.uid ||
    rtc.channel !== s.credentials.channel ||
    rtc.appId !== s.credentials.appId ||
    !rtc.token ||
    !(rtc.tokenExpiresAt > Date.now())
  ) {
    throw new Error('现场音视频凭证无效。');
  }
  s.credentials = rtc;
  s.renewFailures = 0;
  renew(s, renewAfterMs);
  return rtc;
}

$('pair-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (active) return;
  const code = normalize($('code').value);
  if (!validCode(code)) {
    $('pair-note').textContent = '请输入 10 位配对码，不含 O、I、0、1。';
    return;
  }
  $('code').value = '';
  $('join').disabled = $('code').disabled = true;
  $('join-label').textContent = '正在配对…';
  $('pair-note').textContent = '';
  $('stop').hidden = false;
  const s = {
    abort: new AbortController(),
    commands: [],
    seen: new Set(),
    signing: new Set(),
    renewFailures: 0,
  };
  active = s;
  try {
    const result = await request(s, 'join', { code });
    s.token = result.token;
    if (active !== s) {
      if (s.token) void request(s, 'stop', {}).catch(() => {});
      return;
    }
    if (!s.token || !result.sessionId || !Number.isFinite(result.rtc?.tokenExpiresAt)) {
      throw new Error('join');
    }
    s.id = result.sessionId;
    s.credentials = result.rtc;
    renew(s, result.renewAfterMs);
    if (active !== s) return;
    s.lastSync = Date.now();
    s.rtc = createDirectorRtc({
      cameraTarget: $('local-camera'),
      canPublishCamera: () => allowed(s),
      renewCredentials: () => refreshRtc(s),
      onState() {
        if (active !== s) return;
        renderVoice(s);
      },
      onMetrics({ localLevel, remoteLevel, sentVideoKbps, sentVideoFps, uplink, downlink, rttMs }) {
        if (active !== s) return;
        $('local-level').style.setProperty('--level', (localLevel ?? 0) + '%');
        $('remote-level').style.setProperty('--level', (remoteLevel ?? 0) + '%');
        const weak = uplink >= 4 || downlink >= 4;
        const network = weak ? '网络较弱' : rttMs > 0 ? rttMs + ' ms' : '';
        if (network !== $('network').textContent) {
          $('network').textContent = network;
          $('network').classList.toggle('caution', weak);
          $('network').title = weak ? '声网上行或下行网络不稳定' : '到声网边缘节点的往返时延';
        }
        const rate = sentVideoKbps > 0 ? sentVideoKbps + ' kbps' : null;
        const fps = sentVideoFps > 0 ? sentVideoFps + ' fps' : null;
        const sent = [rate, fps].filter(Boolean).join(' · ');
        if (s.sent !== sent) {
          s.sent = sent;
          renderCamera(s, s.rtc.getState());
        }
      },
    });
    $('sync').textContent = '同步中';
    $('sync').className = '';
    $('pairing').hidden = true;
    $('live').hidden = false;
    renderHud(s);
    void poll(s);
    void joinVoice(s);
  } catch (error) {
    const message =
      error.status === 429
        ? '请求过多，请稍后重新配对。'
        : error.status
          ? '配对码无效或已过期，请向负责人索取新码。'
          : '无法连接，请检查网络后获取新配对码。';
    end(s, message);
  }
});

$('stop').onclick = () => end(active, '已退出现场会话。');
window.addEventListener('pagehide', () => end(active, '已离开现场，请重新配对。'));

async function joinVoice(s) {
  try {
    if (s.credentials.tokenExpiresAt <= Date.now() + 5000) await refreshRtc(s);
    if (active === s) await s.rtc.join(s.credentials);
  } catch {
    // The RTC adapter has already cleared tracks. Keep this HUD lease for non-voice tasks.
    if (active === s) renderVoice(s);
  }
}

$('retry').onclick = () => joinVoice(active);

function renderVoice(s) {
  const rtc = s.rtc.getState();
  renderCamera(s, rtc);
  const joined = rtc.status === 'joined';
  const failed = ['disconnected', 'error'].includes(rtc.status);
  const running = s.agentStarted || s.hud?.convoiRunning;
  const rolling = s.hud?.production?.phase === 'rolling';
  const mode = s.hud?.aiMode;
  $('fallback').hidden = $('retry').hidden = !failed;
  let status = '连接中';
  if (failed) status = '音视频不可用';
  else if (rtc.status === 'reconnecting') status = '重连中';
  else if (rtc.autoplayBlocked) status = '等待播放';
  else if (joined) status = rtc.audioUids.length ? '已订阅远端音频' : '已连接 · 等待来声';
  $('rtc-state').textContent = status;
  $('rtc-state').className = joined && !rtc.autoplayBlocked ? 'good' : 'caution';
  $('play').hidden = !rtc.autoplayBlocked;
  $('network').hidden = !joined || rtc.autoplayBlocked;
  $('mic-label').textContent = s.micBusy ? '切换中…' : rtc.micEnabled ? '关麦' : '开麦对讲';
  $('mic').setAttribute('aria-pressed', String(rtc.micEnabled));
  $('mic').disabled = s.micBusy || (!rtc.micEnabled && (!joined || !window.isSecureContext));
  const quiet = rolling || ['silent', 'paused'].includes(mode);
  $('agent').disabled = !joined || !s.hud || s.aiBusy || running || quiet;
  $('agent').classList.toggle('running', Boolean(running));
  $('agent-label').textContent = running ? 'AI 已启用' : s.aiBusy ? '启用中…' : '启用 AI';
  const hint = $('ai-hint');
  const failedContext = running && s.hud?.agentContextStatus === 'failed';
  hint.classList.toggle('caution', Boolean(failedContext));
  if (running) {
    const applied = modes[s.hud?.aiModeApplied];
    hint.textContent = failedContext
      ? 'AI 现场信息未同步，请向负责人核对。'
      : '开麦语音由云端 AI 处理' + (applied ? ' · ' + applied : '。');
  } else {
    hint.textContent = quiet
      ? '当前阶段暂停启用 AI。'
      : '启用后，开麦语音由云端 AI 处理至会话结束。';
  }
}

// An explicit camera start needs recent authorization. A long-pending request
// cannot sustain a stream once business connectivity to the supervisor is lost.
function allowed(s) {
  return (
    active === s &&
    !document.hidden &&
    !s.syncFailed &&
    s.hud?.visualSharing === true &&
    Date.now() - s.lastSync < 6000
  );
}

function renderCamera(s, rtc) {
  const publishing = rtc.cameraStatus === 'published';
  const busy = rtc.cameraStatus === 'starting';
  const on = publishing || busy;
  const ready = allowed(s) && rtc.status === 'joined' && window.isSecureContext;
  if (!publishing) s.sent = '';
  $('local-camera').hidden = !on;
  $('camera-toggle').disabled = !ready && !on;
  $('camera-label').textContent = publishing ? '停视频' : busy ? '取消开启' : '开视频';
  $('camera-toggle').setAttribute('aria-pressed', String(on));
  $('facing').hidden = !ready || on;
  const status = $('camera-state');
  const hint = $('camera-hint');
  status.hidden = !on;
  status.className = publishing && s.sent ? 'good' : '';
  status.textContent = publishing ? s.sent || '等待发送数据' : '正在开启…';
  hint.classList.toggle('caution', Boolean(rtc.cameraError));
  if (on) {
    hint.textContent = publishing ? '本机预览，切到后台即停视频。' : '请允许浏览器使用相机。';
  } else if (!s.hud?.visualSharing || !window.isSecureContext || !ready) {
    hint.textContent = '';
  } else {
    hint.textContent = (rtc.cameraError ?? '') + '开视频即同意向声网频道共享画面。';
  }
}

$('camera-toggle').onclick = async () => {
  const s = active;
  const open = s.rtc.getState().cameraStatus === 'off';
  if (open && !allowed(s)) return notice('请等待工作台重新授权。');
  try {
    await s.rtc.setCameraEnabled(open, $('facing').value);
  } catch {
    if (active === s) notice('视频未开启，请检查相机权限与网络。');
  }
};

function stopCamera() {
  if (active?.rtc) void active.rtc.setCameraEnabled(false);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera();
});
window.addEventListener('offline', stopCamera);

$('play').onclick = () => active?.rtc.retryPlayback();
$('mic').onclick = async () => {
  const s = active;
  s.micBusy = true;
  renderVoice(s);
  try {
    await s.rtc.setMicEnabled(!s.rtc.getState().micEnabled);
  } catch {
    if (active === s) notice('麦克风不可用，请检查浏览器权限。');
  } finally {
    s.micBusy = false;
    if (active === s) renderVoice(s);
  }
};

$('agent').onclick = async () => {
  const s = active;
  s.aiBusy = true;
  renderVoice(s);
  try {
    await request(s, 'start', {});
    if (active !== s) return;
    s.agentStarted = true;
    s.aiBusy = false;
    renderVoice(s);
  } catch (error) {
    if (active !== s) return;
    if (error.code === 'AGENT_QUIET') {
      s.aiBusy = false;
      renderVoice(s);
      return notice('当前阶段已切换为静默或暂停，保留文字协作。');
    }
    s.aiBusy = false;
    renderVoice(s);
    notice(
      error.code === 'AGENT_RECONCILING'
        ? '正在核对上次启动，请一分钟后再试。'
        : '助手启动未确认，可继续对讲并稍后再试。',
    );
  }
};

async function poll(s) {
  if (active !== s) return;
  // A receipt means the instruction was onscreen, not that the task was accepted.
  const commandIds = [...s.seen];
  try {
    const hud = await request(s, 'hud-sync', commandIds.length ? { commandIds } : undefined);
    if (active !== s) return;
    if (hud.sessionId !== s.id || !Array.isArray(hud.tasks) || !Array.isArray(hud.commands)) {
      return end(s, '会话数据异常，请重新配对。');
    }
    for (const id of commandIds) s.seen.delete(id);
    // The response to a concurrent acknowledgement may already be newer than this poll.
    const previous = new Map(s.hud?.tasks.map((task) => [task.id, task]));
    hud.tasks = hud.tasks.map((task) => {
      const known = previous.get(task.id);
      return known?.revision > task.revision ? known : task;
    });
    s.hud = hud;
    if (hud.agentStartFailed) s.agentStarted = false;
    if (hud.assistantNotice?.id && hud.assistantNotice.id !== s.lastNotice) {
      s.lastNotice = hud.assistantNotice.id;
      notice(hud.assistantNotice.text);
    }
    s.lastSync = Date.now();
    s.syncFailed = false;
    if (!hud.visualSharing) stopCamera();
    $('sync').textContent = '已同步';
    $('sync').className = 'good';
    renderHud(s);
  } catch {
    if (active !== s) return;
    $('sync').textContent = '重试中';
    $('sync').className = 'caution';
    s.syncFailed = true;
    stopCamera();
    renderHud(s);
    if (Date.now() - s.lastSync >= 35000) return end(s, '同步失败，已退出。请检查网络并重新配对。');
  }
  s.poll = setTimeout(() => poll(s), 1500);
}

function renderHud(s) {
  const { production = {}, tasks = [], commands = [], visualSharing = false } = s.hud ?? {};
  const scenario = production.scenario ?? s.hud?.scenario ?? 'film';
  const labels = scenarios[scenario] ?? scenarios.film;
  const step = phases.indexOf(production.phase);
  const round = production.take && '第' + production.take + (scenario === 'film' ? '条' : '轮');
  $('scene').textContent = !s.hud
    ? ''
    : [labels[0], production.scene, production.shot, round].filter(Boolean).join(' · ');
  $('scene').title = $('scene').textContent;
  $('phase').textContent = step < 0 ? '同步现场…' : labels[step + 1];
  [...$('progress').children].forEach((part, i) => {
    part.className = i === step ? 'current' : i < step ? 'past' : '';
  });
  if (!visualSharing && (s.photo || s.file || !$('photo-note').hidden)) clearPhoto(s);
  renderVoice(s);
  addCommands(s, commands);
  renderTasks(s, tasks);
  renderPhotos(s);
}

// Keep controls reachable even with a long history. Only the selected item
// enters the document and can generate a receipt.
function page(kind, items, selected, show) {
  const index = Math.max(
    0,
    items.findIndex((item) => item.id === selected),
  );
  $(kind + '-nav').hidden = items.length < 2;
  $(kind + '-count').textContent = items.length ? index + 1 + '/' + items.length : '';
  for (const [label, delta] of [
    ['prev', -1],
    ['next', 1],
  ]) {
    const target = items[index + delta];
    const button = $(kind + '-' + label);
    button.disabled = !target;
    button.onclick = target ? () => show(target.id) : null;
  }
  return items[index];
}

// Page through unusually long notes without moving the phone controls off screen.
function fitNote(panel) {
  const row = panel.firstElementChild;
  if (row?.tagName !== 'ARTICLE' || !row.clientHeight) return;
  const button = row.nextElementSibling;
  button.hidden = row.scrollHeight <= row.clientHeight + 1;
  if (!button.hidden) {
    const end = row.scrollTop + row.clientHeight >= row.scrollHeight - 1;
    button.textContent = end ? '开头' : '下段';
    button.onclick = () => {
      row.scrollTop = end ? 0 : row.scrollTop + Math.max(16, row.clientHeight - 22);
    };
  }
}

function displayNote(panel, row) {
  const more = node('button', '下段', 'continuation');
  more.hidden = true;
  panel.replaceChildren(row, more);
  row.onscroll = () => fitNote(panel);
  requestAnimationFrame(() => fitNote(panel));
}
if (window.ResizeObserver) {
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) fitNote(entry.target);
  });
  observer.observe($('commands'));
  observer.observe($('tasks'));
}

function addCommands(s, commands) {
  for (const command of commands) {
    if (s.commands.some((item) => item.id === command.id)) continue;
    s.commands.unshift({ ...command });
    s.commandId = command.id;
  }
  s.commands.length = Math.min(s.commands.length, 100);
  const command = page('command', s.commands, s.commandId, (id) => {
    s.commandId = id;
    addCommands(s, []);
    renderPhotos(s);
  });
  const index = s.commands.indexOf(command);
  $('command-prev').classList.toggle(
    'unseen',
    s.commands.slice(0, index).some((item) => !item.shown),
  );
  $('command-next').classList.toggle(
    'unseen',
    s.commands.slice(index + 1).some((item) => !item.shown),
  );
  const list = $('commands');
  if (!command) {
    if (!list.firstChild) list.append(node('p', '等待负责人发来指令'));
    $('command-meta').textContent = '';
    return;
  }
  if (list.firstChild?.dataset?.id !== command.id) {
    const time = new Date(command.createdAt).toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    });
    $('command-meta').textContent = command.requestFrame ? '请回传照片' : time;
    const row = node('article', command.text);
    row.dataset.id = command.id;
    row.title = time;
    displayNote(list, row);
  }
  requestAnimationFrame(markVisible);
}

function markVisible() {
  const s = active;
  if (!s || document.hidden || $('live').hidden || $('work').hidden) return;
  const command = s.commands.find((item) => item.id === s.commandId);
  const row = $('commands').firstElementChild;
  if (!command || command.shown || row?.dataset.id !== command.id) return;
  const rect = row.getBoundingClientRect();
  if (!rect.height || rect.top < 0 || rect.bottom > window.innerHeight) return;
  if (row.scrollTop + row.clientHeight < row.scrollHeight - 1) return;
  command.shown = true;
  s.seen.add(command.id);
}
document.addEventListener('scroll', markVisible, { capture: true, passive: true });
document.addEventListener('visibilitychange', markVisible);
window.addEventListener('resize', markVisible);

function renderTasks(s, tasks) {
  const key = JSON.stringify([tasks, s.taskId, s.syncFailed, ...s.signing]);
  if (key === s.tasksKey) return;
  const priority = { sent: 0, acknowledged: 1, confirmed: 2, revoked: 3 };
  const ordered = [...tasks].sort(
    (a, b) => priority[a.status] - priority[b.status] || b.updatedAt - a.updatedAt,
  );
  // Present new work immediately, but preserve a deliberate look back between polls.
  const selected = tasks.find((t) => t.id === s.taskId);
  if (
    ordered[0]?.status === 'sent' &&
    ordered[0].id !== s.newestPending &&
    !(selected?.status === 'acknowledged' && selected.requiresPhoto)
  ) {
    s.taskId = ordered[0].id;
  }
  s.newestPending = ordered[0]?.status === 'sent' ? ordered[0].id : null;
  const task = page('task', ordered, s.taskId, (id) => {
    s.taskId = id;
    renderTasks(s, s.hud.tasks);
    renderPhotos(s);
  });
  s.taskId = task?.id;
  s.tasksKey = JSON.stringify([tasks, s.taskId, s.syncFailed, ...s.signing]);
  const list = $('tasks');
  list.replaceChildren();
  const pending = tasks.filter((item) => item.status === 'sent').length;
  $('pending').textContent = pending ? pending + ' 待签收' : '';
  if (!task) {
    list.append(node('p', '暂无待办任务'));
    return;
  }
  const text = node('article', task.title);
  if (task.sceneShot) text.append(node('p', task.sceneShot));
  displayNote(list, text);
  if (task.status === 'sent') {
    const busy = s.signing.has(task.id);
    const sign = node('button', busy ? '签收中' : '签收', 'primary');
    sign.disabled = busy || !!s.syncFailed;
    sign.setAttribute('aria-label', '签收 ' + task.title);
    sign.onclick = () => acknowledge(s, task);
    list.append(sign);
  } else {
    const needsPhoto = task.status === 'acknowledged' && task.requiresPhoto;
    const status = needsPhoto
      ? task.photoReceived || s.sentProof === task.id + '/' + task.revision
        ? '已回图 · 待核验'
        : '已签收 · 需照片'
      : taskStates[task.status];
    list.append(
      node('span', status, needsPhoto ? 'caution' : task.status === 'confirmed' ? 'good' : ''),
    );
  }
}

async function acknowledge(s, { id, revision }) {
  if (active !== s || s.signing.has(id)) return;
  s.signing.add(id);
  renderTasks(s, s.hud.tasks);
  try {
    const { task } = await request(s, 'tasks', { action: 'acknowledge', task: { id, revision } });
    if (active !== s) return;
    if (task.id !== id || task.status !== 'acknowledged') throw new Error('task');
    s.hud.tasks = s.hud.tasks.map((item) =>
      item.id === id && item.revision === revision ? task : item,
    );
    if (task.requiresPhoto) s.taskId = id;
    notice(task.requiresPhoto ? '已签收，请拍照回传给负责人核验。' : '已签收，等待负责人核验。');
  } catch (error) {
    if (active === s)
      notice(error.status === 409 ? '任务已更新，请核对后重新签收。' : '签收失败，请重试。');
  } finally {
    s.signing.delete(id);
    if (active === s) {
      renderTasks(s, s.hud.tasks);
      renderPhotos(s);
    }
  }
}

function renderPhotos(s) {
  const enabled = s.hud?.visualSharing && !s.syncFailed;
  const preview = Boolean(s.photo);
  $('work').hidden = $('pick').hidden = preview;
  $('preview').hidden = $('confirm').hidden = !preview;
  $('shoot').disabled = $('choose').disabled = !enabled || Boolean(s.file);
  $('send').disabled = !enabled || !!s.uploading;
  $('discard').disabled = !!s.uploading;
  const command = s.commands.find((item) => item.id === s.commandId);
  const task = s.hud?.tasks.find((item) => item.id === s.taskId);
  const requested =
    command?.requestFrame || (task?.status === 'acknowledged' && task.requiresPhoto);
  $('shoot').classList.toggle('primary', Boolean(requested && enabled));
  $('privacy').textContent = s.syncFailed
    ? '现场同步中断，恢复后可继续回传。'
    : !s.hud
      ? '正在同步画面共享权限…'
      : !enabled
        ? '请负责人开启画面共享，才能拍照或开视频。'
        : preview
          ? '确认后负责人可见，云端模型可能分析照片，请避开个人信息。'
          : '照片确认后才上传，负责人可见，可能由云端 AI 分析。';
  if (!preview) requestAnimationFrame(markVisible);
}

function clearPhoto(s) {
  s.cancelUpload?.();
  s.file = s.photo = s.photoContext = null;
  s.uploading = false;
  $('photo').removeAttribute('src');
  $('camera').value = $('gallery').value = '';
  $('photo-note').hidden = true;
  renderPhotos(s);
}

function photoNote(text, error = false) {
  $('photo-note').textContent = text;
  $('photo-note').className = error ? 'caution' : '';
  $('photo-note').hidden = false;
}

async function preparePhoto(file) {
  const s = active;
  if (!file || !s?.hud?.visualSharing) return;
  const target = s.pickerContext;
  s.pickerContext = null;
  if (!target) return;
  clearPhoto(s);
  s.photoContext = target;
  s.file = file;
  renderPhotos(s);
  photoNote('正在本机处理照片…');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (active !== s || s.file !== file || !s.hud.visualSharing) return;
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', 0.83);
    if (!data.startsWith('data:image/jpeg;base64,') || data.length * 0.75 >= 8 * 1024 * 1024) {
      throw new Error('photo');
    }
    s.photo = data;
    $('photo').src = data;
    renderPhotos(s);
    photoNote(
      target.taskId
        ? '本次回图对应「' + target.title.slice(0, 26) + '」'
        : '普通现场照片，不关联任务。',
    );
  } catch {
    if (active === s && s.file === file)
      photoNote('无法读取照片，请换一张较小的 JPG 或 PNG。', true);
  } finally {
    URL.revokeObjectURL(url);
    if (active === s && s.file === file) {
      s.file = null;
      $('camera').value = $('gallery').value = '';
      renderPhotos(s);
    }
  }
}

function pickPhoto(source) {
  const s = active;
  if (!s?.hud?.visualSharing || s.syncFailed) return;
  const t = s.hud.tasks.find((t) => t.id === s.taskId);
  s.pickerContext = {
    sceneRevision: s.hud.sceneRevision,
    ...(t?.status === 'acknowledged' &&
      t.requiresPhoto && { taskId: t.id, taskRevision: t.revision, title: t.title }),
  };
  if (source === 'camera') stopCamera();
  $(source).click();
}
$('shoot').onclick = () => pickPhoto('camera');
$('choose').onclick = () => pickPhoto('gallery');
$('discard').onclick = () => clearPhoto(active);
for (const source of ['camera', 'gallery']) {
  $(source).onchange = (event) => preparePhoto(event.target.files?.[0]);
}

$('send').onclick = async () => {
  const s = active;
  if (!s?.hud?.visualSharing || s.syncFailed || s.uploading || !s.photo) return;
  const imageDataUrl = s.photo;
  s.uploading = true;
  renderPhotos(s);
  photoNote('正在上传…');
  try {
    const { taskId, taskRevision, sceneRevision } = s.photoContext;
    const { frame } = await request(s, 'frames', {
      imageDataUrl,
      trigger: 'phone_manual',
      taskId,
      taskRevision,
      sceneRevision,
    });
    if (active !== s || imageDataUrl !== s.photo) return;
    if (!frame?.id) throw new Error('frame');
    clearPhoto(s);
    if (frame.taskId) {
      s.sentProof = frame.taskId + '/' + frame.taskRevision;
      s.tasksKey = null;
      renderTasks(s, s.hud.tasks);
    }
    notice(frame.taskId ? '照片已关联任务，等待负责人核验。' : '已发送普通现场照片。');
  } catch (error) {
    if (active !== s || imageDataUrl !== s.photo) return;
    if (['TASK_REVISION_CONFLICT', 'SCENE_CHANGED'].includes(error.code)) {
      clearPhoto(s);
      notice('任务或场次已变，请核对后重新选择照片。');
    } else if (error.code === 'VISUAL_SHARING_DISABLED') {
      s.hud.visualSharing = false;
      stopCamera();
      renderHud(s);
      notice('画面共享已关闭，未上传。');
    } else {
      s.uploading = false;
      renderPhotos(s);
      photoNote('上传未确认，请先与负责人核对再重试。', true);
    }
  }
};
