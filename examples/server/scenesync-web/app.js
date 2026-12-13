'use strict';
import { scenes, phaseModes, demoFrame, demoSnapshot } from './scenarios.js';

const localPass =
  location.hostname === '127.0.0.1' && /^#desk=([\w-]{86})$/.exec(location.hash)?.[1];
if (location.hash.startsWith('#desk='))
  history.replaceState(null, '', location.pathname + location.search);
const params = new URLSearchParams(location.search);
const initialScene = Object.hasOwn(scenes, params.get('scene')) ? params.get('scene') : 'film';
const standalone =
  location.protocol === 'file:' || document.documentElement.hasAttribute('data-offline');

// A local rehearsal is provisioned by a same-origin parent on a separate
// loopback listener. A URL parameter alone can never select its media adapter.
const rehearsal =
  !standalone && location.hostname === '127.0.0.1' && window.frameElement?.sceneRehearsal;
if (rehearsal) document.documentElement.classList.add('rehearsal');
const API = '/api/scenesync';
const MAX_FEED_ITEMS = 150;
const $ = (id) => document.getElementById(id);
const icons = {
  more: '<circle cx="4" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="20" cy="12" r="1.3"/>',
  cup: '<path d="M4 7h13v7q0 6-6 6h-1q-6 0-6-6zM17 9h2a3 3 0 0 1 0 6h-2M3 21h16M8 2v2m5-2v2"/>',
  focus: '<path d="M3 9V4h6M15 4h6v5M3 15v5h6m6 0h6v-5M7 12h10m-5-5v10"/>',
  insert: '<path d="M19 5v6a4 4 0 0 1-4 4H4m5-5-5 5 5 5"/>',
  tag: '<path d="M3 4l9-1 9 10-8 8L3 11Z"/><circle cx="8" cy="8" r="1"/>',
  table: '<path d="M3 8h18v4H3zm2 5v8m14-8v8M8 8V4h8v4"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3"/>',
  hangup: '<path d="M2 13Q12 4 22 13l-2 4-5-2v-2Q12 12 9 13v2l-5 2Z"/>',
  slate: '<path d="M3 10h18v10H3zM3 10l-1-5 18-3 1 5zM8 4l4 4m2-5 4 4M3 14h18"/>',
  flag: '<path d="M5 21V4m0 1c5-5 9 4 15 0v10c-6 4-10-5-15 0"/>',
  shop: '<path d="M4 11v9h16v-9M3 8l2-5h14l2 5c0 4-5 5-6 1-1 4-5 4-6 0-1 4-6 3-6-1zM9 20v-5h6v5"/>',
  route:
    '<rect x="3" y="4" width="7" height="6" rx="1"/><rect x="14" y="14" width="7" height="6" rx="1"/><path d="M6 10v7h8M10 7h8v7"/>',
  play: '<path d="M6 4v16l13-8z"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  pin: '<circle cx="12" cy="12" r="8"/><path d="M2 12h5m10 0h5M12 2v5m0 10v5"/><circle cx="12" cy="12" r="1"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4m-5 0h10M2 13h20"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
  glasses:
    '<path d="M2 11l2-6h3m15 6-2-6h-3M2 11h8v3a4 4 0 0 1-8 0zm12 0h8v3a4 4 0 0 1-8 0zm-4 1q2-2 4 0"/>',
  pen: '<path d="m4 16 12-12 4 4-12 12-5 1zM13 7l4 4"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  brand:
    '<path d="M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3M4 16v3a1 1 0 0 0 1 1h3"/><path d="m12 8 4 4-4 4-4-4z"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.7 1.7m2.4 4.6a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.7-1.7"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16m-10 0v10"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1"/><path d="m3 16 5-4 4 4 3-3 6 5"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  camera:
    '<path d="M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3"/>',
  signal: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  send: '<path d="m3 11 18-8-8 18-2-8-8-2Zm8 2L21 3"/>',
  controls: '<path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 3v6m8 0v6m-6 0v6"/>',
  mute: '<path d="M10 8 6 10H3v4h3l4 2V8Zm5 2 4 4m0-4-4 4"/>',
  spark: '<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8z"/>',
  pause: '<path d="M9 5v14m6-14v14"/>',
  task: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="m9 13 2 2 4-4M10 4V3h4v1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  terminal: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m-4-2a7 7 0 0 1 12-3l3 5m-16 0 3 5a7 7 0 0 0 12-3"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  text: '<path d="M4 5h16v11H9l-5 4V5Zm4 4h8m-8 3h5"/>',
};

function drawIcon(node, name) {
  node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

document.querySelectorAll('[data-icon]').forEach((node) => drawIcon(node, node.dataset.icon));

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, className) {
  const node = element('span', className);
  node.dataset.icon = name;
  node.setAttribute('aria-hidden', 'true');
  drawIcon(node, name);
  return node;
}

const valueLabels = {
  silent: '静默',
  collab: '协作',
  active: '主动',
  paused: '暂停',
  draft: '草稿',
  sent: '已发送',
  acknowledged: '已签收',
  confirmed: '已确认',
  revoked: '已撤回',
  queued: '待送达',
  delivered: '已送达',
  completed: '已完成',
  failed: '失败',
  idle: '未加入',
  joining: '正在加入',
  joined: '已加入',
  reconnecting: '正在重连',
  leaving: '正在退出',
  disconnected: '已断开',
  error: '错误',
  valid: '有效',
  expiring: '即将过期',
  expired: '已过期',
  glasses_manual: '眼镜端手动截图',
  'Director capture': '导演截图',
  'Director request': '导演请求',
  'session.state': '会话快照',
  'session.status': '会话状态更新',
  'session.ended': '会话结束',
  'task.updated': '任务更新',
  'command.updated': '指令更新',
  'command.removed': '指令移除',
  'frame.captured': '关键帧截取',
  'frame.created': '关键帧新增',
  'frame.removed': '关键帧移除',
  'ai.insight': 'AI 分析',
  'insight.created': 'AI 分析新增',
  'transcript.delta': '转写片段',
  'caption.live': '声网实时字幕',
  'assistant.updated': '助手查询或提醒',
  'agent.context': '助手任务同步',
  'transcript.updated': '转写更新',
  'mode.updated': 'AI 模式更新',
  'visual-sharing.updated': '画面共享设置更新',
};

const phaseKeys = Object.keys(phaseModes);
const modeNotes = {
  silent: '仅在被点名时回应，麦克风仍可用。',
  collab: '试问「现场助手，下一件事是什么？」',
  active: '进入核验时检查漏项，平时空闲再提醒。',
  paused: '暂停回应与新画面分析，不会关闭通话。',
};

function labelFor(value) {
  return Object.hasOwn(valueLabels, value) ? valueLabels[value] : value || '—';
}

function clock(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : '';
}

function timeNode(value) {
  const node = element('time', '', clock(value));
  if (node.textContent) node.dateTime = new Date(value).toISOString();
  return node;
}

function timeValue(item) {
  return new Date(timestamp(item)).getTime() || 0;
}

function timestamp(item) {
  return item.updatedAt ?? item.createdAt ?? item.capturedAt ?? item.timestamp;
}

function snapshotOf(body) {
  return body?.snapshot ?? body?.session ?? body;
}

const selectedScene = () =>
  state.snapshot && !state.ended ? (state.snapshot.production?.scenario ?? 'film') : state.scene;
const currentScene = () => scenes[selectedScene()] ?? scenes.film;
const isPhone = () => state.snapshot?.fieldDevice === 'phone';
const displayDevice = () => (rehearsal ? '虚拟眼镜' : isPhone() ? '手机现场端' : 'Rokid 眼镜');
const slate = () => {
  const p = state.snapshot?.production;
  return p
    ? [p.scene, p.shot, '第 ' + p.take + ' ' + currentScene().fields[2]]
        .filter(Boolean)
        .join('  /  ')
    : '';
};

const state = {
  source: standalone ? 'demo' : 'real',
  token: '',
  sessions: [],
  sessionId: '',
  snapshot: standalone ? demoSnapshot(initialScene) : null,
  scene: initialScene,
  connection: standalone ? 'demo' : 'offline',
  error: '',
  feed: 'transcript',
  view: standalone ? 'frame' : 'rtc',
  frameId: '',
  transcript: [],
  stream: null,
  generation: 0,
  lastEvent: '',
  lastSnapshot: '',
  eventCount: 0,
  reconnects: 0,
  pending: false,
  ended: false,
  rtc: 'idle',
  rtcError: '',
};

const connectionLabels = {
  demo: ['模拟演示', 'demo'],
  offline: ['未连接', 'neutral'],
  connecting: ['正在连接后端', 'busy'],
  syncing: ['正在同步会话', 'busy'],
  live: ['现场端在线', 'live'],
  reconnecting: ['正在重连', 'busy'],
  empty: ['等待现场端', 'neutral'],
  error: ['后端连接失败', 'error'],
  auth: ['后端认证失败', 'error'],
  ended: ['会话已结束', 'neutral'],
};
function connectionStatus() {
  if (state.connection === 'live' && state.snapshot?.glassesOnline === false) {
    return ['现场端离线', 'neutral'];
  }
  return connectionLabels[state.connection];
}

const entryHelp = {
  starting: '正在核对域名是否指向这台电脑，保持启动窗口开启。',
  changed: '发现网络变化，正在重新连接。固定域名包无需重装。',
  dns: '域名解析失败，请先完成 Wi-Fi 登录，或改用手机热点。',
  timeout: '回连超时，请检查电脑网络或切换至手机热点。',
  network: '请完成场地 Wi-Fi 登录，或将电脑切到手机热点。',
  process: '正在重启隧道，请保持启动窗口开启。',
  http: '入口没有正常响应，请检查 Wi-Fi 登录页或隧道。',
  mismatch: '域名指向另一台服务，请关闭旧隧道，再重新启动。',
};
function entryTip(probe) {
  return entryHelp[probe?.reason] || '正在重新核对固定域名，请保持启动窗口开启。';
}
function onlineGlasses(sessions) {
  return sessions.filter((s) => s.glassesOnline && s.fieldDevice !== 'phone');
}
function onlyGlasses(sessions) {
  if (rehearsal && sessions.length === 1) return sessions[0];
  const online = onlineGlasses(sessions);
  return online.length === 1 ? online[0] : null;
}
function connectionDetail() {
  if (['empty', 'ended'].includes(state.connection) && onlineGlasses(state.sessions).length > 1)
    return '多副眼镜在线，请在右上角选择会话。';
  if (state.error) return state.error;
  if (['empty', 'ended'].includes(state.connection) && state.entryStatus === 'checking')
    return entryTip(state.entryDiagnostics);
  if (['empty', 'ended'].includes(state.connection) && state.entryStatus === 'changed')
    return '电脑 IP 已变化，请重打局域网包或改用固定域名。';
  if (state.connection === 'empty') return '打开眼镜里的「片场同频」，点「接入现场」。';
  if (state.connection === 'ended') return '等待现场端发起下一次 SceneSync 通话。';
  if (state.connection === 'live' && state.snapshot?.glassesOnline === false) {
    return isPhone()
      ? '请让手机现场端回到前台。'
      : '还没收到现场回执，请在眼镜「现场」点「重新同步」。';
  }
  if (state.connection === 'connecting' || state.connection === 'syncing')
    return connectionLabels[state.connection][0];
  return '';
}

const real = () => state.source === 'real';
const attached = () => real() && Boolean(state.token && state.sessionId && state.snapshot);
const canAct = () =>
  !state.pending && !state.ended && (!real() || (attached() && state.connection === 'live'));
const sharing = () =>
  state.snapshot?.visualSharing === true || state.snapshot?.visualSharing?.enabled === true;
const sessionPath = (id = state.sessionId) => `/sessions/${encodeURIComponent(id)}`;
const list = (key) => (Array.isArray(state.snapshot?.[key]) ? state.snapshot[key] : []);

let toastTimer;
function toast(message, error = false) {
  const node = $('toast');
  node.hidden = false;
  node.textContent = message;
  node.dataset.error = String(error);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      node.hidden = true;
    },
    error ? 6000 : 3500,
  );
}

function setPressed(node, active) {
  node.setAttribute('aria-pressed', String(active));
}

function renderHeader() {
  document.body.classList.toggle('live-workbench', real());

  $('rtc-view').hidden = !real();
  $('connection-button').hidden = standalone;
  setPressed($('demo-mode'), !real());
  setPressed($('real-mode'), real());
  const [text, tone] = connectionStatus();
  const indicator = $('connection-state');
  indicator.dataset.tone = tone;
  indicator.querySelector('span').textContent = text;
  $('connection-label').textContent = real() && state.token ? '断开连接' : '手动连接';
  const snapshot = state.snapshot;
  const scene = currentScene();
  if (rehearsal && snapshot) rehearsal.observe(snapshot, state.connection);
  const entry = attached() && !state.ended ? snapshot?.entryStatus : state.entryStatus;
  const routes = {
    verified: '固定域名已回连',
    checking: '固定域名连接中',
    lan: '局域网地址有效',
    changed: '局域网地址已变',
    local: '本机服务',
  };
  const indicatorRoute = $('entry-status');
  indicatorRoute.textContent = rehearsal ? '本机联演' : routes[entry] || '';
  indicatorRoute.hidden =
    !real() || !state.token || !routes[entry] || state.connection === 'reconnecting';
  indicatorRoute.dataset.tone = ['changed', 'checking'].includes(entry) ? 'busy' : 'neutral';
  document.querySelectorAll('[data-scenario]').forEach((button) => {
    setPressed(button, button.dataset.scenario === selectedScene());
    button.disabled = state.pending;
  });
  $('session-title').textContent = real() ? scene.role + '监看' : scene.name;
  $('session-meta').textContent = real()
    ? connectionDetail() ||
      (!snapshot
        ? {
            film: '远程对讲，核对道具位置和镜头衔接',
            retail: '指点货架空位，核对补货后的陈列',
            event: '远程指挥布场，开场前核对入口与指引牌',
          }[selectedScene()]
        : '') ||
      [slate(), scene.progress, scene.phases[phaseKeys.indexOf(snapshot?.production?.phase)]]
        .filter(Boolean)
        .join('  ·  ')
    : scene.subtitle;
  $('tour').hidden = $('demo-reset').hidden = real();
  $('pair-open').hidden = !real() || !state.token || !!rehearsal;
  $('report').disabled = !snapshot;
  $('report').hidden = !snapshot;
  const hasSelection = !state.ended && state.sessions.some((s) => s.sessionId === state.sessionId);
  $('picker').hidden =
    !real() || !state.sessions.length || (hasSelection && state.sessions.length === 1);
  const sessions = $('sessions');
  const options = state.sessions.map((session) => {
    const name = session.fieldDevice === 'phone' ? '手机' : '眼镜';
    const option = element(
      'option',
      '',
      name + (session.glassesOnline ? '在线' : '待接入') + ' · ' + session.sessionId.slice(0, 8),
    );
    option.value = session.sessionId;
    return option;
  });
  if (!hasSelection && options.length) {
    const hint = element('option', '', '选择会话');
    hint.value = '';
    hint.disabled = true;
    options.unshift(hint);
  }
  sessions.replaceChildren(...options);
  sessions.value = hasSelection ? state.sessionId : '';
  sessions.disabled = !options.length;
}

function frameKey(frame) {
  return (
    frame.id ?? frame.frameId ?? `${frame.url ?? frame.imageUrl ?? ''}:${timestamp(frame) ?? ''}`
  );
}

const sameScene = (item) =>
  !state.snapshot?.sceneRevision || item.sceneRevision === state.snapshot.sceneRevision;
function proofFor(task) {
  if (!task || !sharing()) return undefined;
  if (!real()) return framesByTime().findLast((f) => timeValue(f) >= timeValue(task));
  if (task.status === 'confirmed') return list('frames').find((f) => f.id === task.frameId);
  return framesByTime().findLast(
    (f) => f.taskId === task.id && f.taskRevision === task.revision && sameScene(f),
  );
}
function displayedFrame() {
  const frames = framesByTime();
  return frames.find((f) => frameKey(f) === state.frameId) ?? frames.at(-1);
}
function viewed(frame) {
  return (
    frame &&
    state.view === 'frame' &&
    frame.id === displayedFrame()?.id &&
    frameLoad?.key === state.source + ':' + state.sessionId + ':' + frameKey(frame) &&
    $('frame-image').dataset.ready === 'true'
  );
}
function attachable(task, frame) {
  return (
    real() &&
    sharing() &&
    task?.requiresPhoto &&
    task.status === 'acknowledged' &&
    frame?.attachable &&
    !frame.taskId &&
    sameScene(frame) &&
    sameScene(task) &&
    timeValue(frame) >= timeValue(task) &&
    list('tasks').filter((t) => t.status === 'acknowledged').length === 1
  );
}
function framesByTime() {
  return [...list('frames')].sort((a, b) => timeValue(a) - timeValue(b));
}

let frameLoad = null;
function clearFrame() {
  frameLoad?.controller.abort();
  if (frameLoad?.objectUrl) URL.revokeObjectURL(frameLoad.objectUrl);
  frameLoad = null;
  const image = $('frame-image');
  image.dataset.ready = 'false';
  image.removeAttribute('src');
  image.onload = null;
  image.onerror = null;
}

function showFrameMessage(title, description) {
  const empty = $('frame-empty');
  empty.hidden = false;
  empty.querySelector('strong').textContent = title;
  empty.lastElementChild.textContent = description;
  $('frame-overlay').hidden = true;
}

function loadFrame(frame) {
  const source = frame.imageUrl ?? frame.url;
  const key = `${state.source}:${state.sessionId}:${frameKey(frame)}`;
  if (frameLoad?.key === key) return;
  clearFrame();
  showFrameMessage('正在加载关键帧', '');
  const handle = { key, controller: new AbortController(), objectUrl: '' };
  frameLoad = handle;
  const image = $('frame-image');
  image.dataset.demo = String(!real());
  image.dataset.after = String(!!frame.after);
  const display = (url) => {
    if (frameLoad !== handle) return;
    image.onload = () => {
      if (frameLoad !== handle) return;
      image.dataset.ready = 'true';
      $('frame-empty').hidden = true;
      $('frame-overlay').hidden = false;
      if (real()) renderMission();
    };
    image.onerror = () => {
      if (frameLoad === handle) showFrameMessage('关键帧不可用', '无法显示这张图片。');
    };
    image.src = url;
  };
  if (!real()) {
    display(source);
    return;
  }
  (async () => {
    if (typeof source !== 'string' || !source) throw new Error('关键帧缺少图片地址。');
    const url = new URL(source, location.origin);
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol))
      throw new Error('关键帧图片地址必须与工作台同源。');
    const response = await request(url, { signal: handle.controller.signal });
    const blob = await response.blob();
    if (frameLoad !== handle) return;
    handle.objectUrl = URL.createObjectURL(blob);
    display(handle.objectUrl);
  })().catch(() => {
    if (frameLoad === handle) showFrameMessage('关键帧不可用', '后端未返回可访问的关键帧图片。');
  });
}

function renderViewport() {
  const rtc = state.view === 'rtc';
  setPressed($('frame-view'), state.view === 'frame');
  setPressed($('rtc-view'), rtc);
  $('keyframe-stage').hidden = rtc;
  const background = !rtc && real() && sharing() && !state.ended;
  $('rtc-stage').classList.toggle('background-video', background);
  $('rtc-stage').inert = !rtc;
  $('rtc-stage').hidden = !rtc && !background;
  const frames = sharing() ? framesByTime() : [];
  const selected = frames.findIndex((frame) => frameKey(frame) === state.frameId);
  const index = selected === -1 ? frames.length - 1 : selected;
  const frame = frames[index];
  const prior = frames[index - 1];
  renderFrameTools(frame, real() && prior?.sceneRevision !== frame?.sceneRevision ? null : prior);
  renderMission();
  $('frame-count').textContent = `${index + 1} / ${frames.length}`;
  $('frame-prev').disabled = rtc || index <= 0;
  $('frame-next').disabled = rtc || index >= frames.length - 1;
  $('photo-n').textContent = frames.length ? ' ' + frames.length : '';
  $('frame-view').disabled = real() && !frames.length && rtc;
  $('frame-view').title = frames.length ? '查看现场回传的照片' : '收到照片后可查看';
  $('capture').disabled = !canAct() || !sharing();
  $('capture').title = sharing() ? '由现场人员手动拍照回传' : '请先开启画面共享';
  if (frame) {
    $('frame-label').textContent = displayDevice() + (real() ? ' · 关键帧' : ' · 模拟画面');
    $('frame-trigger').textContent =
      {
        glasses_manual: rehearsal ? '本机手动回传' : '眼镜拍照回传',
        phone_manual: '手机照片回传',
        ink_screen: '眼镜屏幕截图',
      }[frame.trigger] ?? labelFor(frame.trigger);
    $('frame-time').replaceWith(Object.assign(timeNode(timestamp(frame)), { id: 'frame-time' }));
    loadFrame(frame);
  } else {
    if (frameLoad) clearFrame();
    if (state.snapshot && !sharing())
      showFrameMessage('画面共享已关闭', '开启共享后，可接收现场主动上传的照片。');
    else if (!state.snapshot) showFrameMessage('未选择会话', '先在眼镜上开始通话，连接实况会话。');
    else showFrameMessage('等待关键帧', '点「请求拍照」，等现场人员回传。');
  }
  renderRtc();
}

function moveFrame(offset) {
  const frames = framesByTime();
  const selected = frames.findIndex((frame) => frameKey(frame) === state.frameId);
  const index = selected === -1 ? frames.length - 1 : selected;
  const next = index + offset;
  if (next >= 0 && next < frames.length) {
    state.view = 'frame';
    state.frameId = next === frames.length - 1 ? '' : frameKey(frames[next]);
    renderViewport();
  }
}

const feedConfig = {
  insights: ['spark', 'AI 分析', 'AI 分析结果会显示在这里。'],
  transcript: ['text', '语音转写', '启用声网对话式 AI 后，这里显示现场人员与助手的对话记录。'],
  commands: ['send', '现场指令', '发往此会话的现场指令会显示在这里。'],
};

function draftFromRecord(text) {
  if (!canAct()) return;
  if (real() && !stepIndex() && !$('draft').value.trim()) {
    showDesk('work');
    prepareDraft(text);
  } else {
    openTask();
    $('task-title').value = text.slice(0, 200);
    $('task-shot').value = slate().slice(0, 200);
  }
  if (text.length > 200) toast('已取前 200 字，请核对并精简任务。');
}

function renderFeed() {
  const [mark, heading, empty] = feedConfig[state.feed];
  const items =
    state.feed === 'transcript' && real()
      ? state.transcript
      : state.feed === 'insights' && !sharing()
        ? []
        : list(state.feed);
  document
    .querySelectorAll('[data-feed]')
    .forEach((button) => setPressed(button, button.dataset.feed === state.feed));
  const history = real() && state.feed === 'transcript';
  const ordered = history
    ? [...items].reverse()
    : [...items].sort((a, b) => timeValue(b) - timeValue(a));
  const nodes = ordered.slice(0, MAX_FEED_ITEMS).map((item) => {
    const row = element('article', 'feed-row');
    let title =
      item.title ||
      item.speaker ||
      (item.role === 'assistant' ? 'AI 助手' : item.role === 'user' ? currentScene().worker : '') ||
      (item.status && state.feed === 'commands'
        ? `${heading} · ${labelFor(item.status)}`
        : heading);
    if (state.feed === 'commands' && item.deliveredAt) title += ' · 回执 ' + deliveryTime(item);
    if (state.feed === 'commands' && item.speakToGlasses) {
      title +=
        ' · ' +
        (real()
          ? (speech.get(item.id) ?? (item.speech === 'text' ? '仅发文字' : '已请求播报'))
          : '模拟播报');
    }
    const text =
      item.text ??
      item.insight ??
      item.message ??
      item.transcript ??
      item.delta ??
      item.content ??
      item.summary ??
      '';
    if (item.interrupted) title += ' · 已打断';
    const words = element('div');
    words.append(element('h3', '', title), element('p', '', text));
    const meta = element('div', 'feed-meta');
    if (!history) meta.append(timeNode(timestamp(item)));
    if (text && !item.interrupted && !['in-progress', 'interrupted'].includes(item.status)) {
      const convert = element('button', 'bare', '转为任务');
      convert.disabled = !canAct();
      convert.onclick = () => draftFromRecord(text);
      meta.append(convert);
    }
    row.append(icon(mark, 'feed-icon'), words, meta);
    return row;
  });
  $('activity').replaceChildren(...(nodes.length ? nodes : [element('p', 'empty-list', empty)]));
  $('command-form')
    .querySelectorAll('input, button')
    .forEach((node) => {
      node.disabled = !canAct();
    });
}

function taskActions(status) {
  if (status === 'draft')
    return [
      ['编辑', 'update'],
      ['发送', 'send'],
      ['撤回', 'revoke'],
    ];
  if (status === 'sent' || status === 'acknowledged')
    return [
      ['编辑', 'update'],
      ['确认', 'confirm'],
      ['撤回', 'revoke'],
    ];
  if (status === 'confirmed')
    return [
      ['编辑', 'update'],
      ['撤回', 'revoke'],
    ];
  return [];
}

function renderTasks() {
  const tasks = list('tasks');
  const valid = tasks.filter(
    (t) => t.status !== 'revoked' && (t.status === 'draft' || sameScene(t)),
  );
  $('task-count').textContent =
    valid.filter((t) => t.status === 'confirmed').length + ' / ' + valid.length;
  $('pending-dot').hidden = !valid.some((task) => task.status !== 'confirmed');
  $('new-task').disabled = !canAct();
  $('tasks').replaceChildren(
    ...(tasks.length
      ? tasks.map((task) => {
          const row = element('article', 'task');
          const info = element('div', 'task-info');
          info.append(element('h3', '', task.title || '未命名任务'));
          if (task.sceneShot)
            info.append(
              element(
                'p',
                '',
                typeof task.sceneShot === 'object'
                  ? [task.sceneShot.scene, task.sceneShot.shot].filter(Boolean).join(' · ')
                  : task.sceneShot,
              ),
            );
          const status = task.status ?? 'draft';
          const badge = element(
            'span',
            'tag',
            (status !== 'draft' && !sameScene(task) ? '往场 · ' : '') + labelFor(status),
          );
          badge.dataset.kind = status;
          row.append(icon('task', 'task-icon'), info, badge);
          const actions = taskActions(status).filter(
            ([, action]) => !task.requiresPhoto || action !== 'confirm',
          );
          if (task.requiresPhoto && ['sent', 'acknowledged'].includes(status))
            actions.unshift(['查看核验', 'guide']);
          if (
            task.frameId &&
            sharing() &&
            list('frames').some((frame) => frame.id === task.frameId)
          )
            actions.unshift(['查看凭据', 'photo']);
          if (actions.length) {
            const bar = element('div', 'task-actions');
            for (const [label, action] of actions) {
              const button = element('button', 'button', label);
              button.type = 'button';
              button.disabled = !canAct();
              button.setAttribute('aria-label', `${label}「${task.title || '未命名任务'}」`);
              button.addEventListener('click', () => {
                if (action === 'guide' || action === 'photo') {
                  if (action === 'guide') flow = { taskId: task.id };
                  state.view = 'frame';
                  state.frameId = action === 'photo' ? task.frameId : (proofFor(task)?.id ?? '');
                  render();
                  showDesk('work');
                } else if (action === 'update') openTask(task);
                else
                  void runAction(() =>
                    submitTask(action, { id: task.id, revision: task.revision }),
                  );
              });
              bar.append(button);
            }
            row.append(bar);
          }
          return row;
        })
      : [element('p', 'empty-list', '暂无场景任务。')]),
  );
}

function renderProduction() {
  const production = state.snapshot?.production;
  const phase = production?.phase ?? 'preparation';
  const scene = currentScene();
  $('production-phase').textContent = scene.phases[phaseKeys.indexOf(phase)];
  $('phase-label').textContent = scene.progress;
  $('ready-check').textContent = '核对清单';
  document.querySelectorAll('.shot-field span').forEach((node, i) => {
    node.textContent = scene.fields[i];
  });
  $('shot-scene').placeholder = scene.location[0];
  $('shot-shot').placeholder = scene.location[1];
  // Keep the fields as typed while a request is in flight or the user is editing.
  if (!state.pending && document.activeElement !== $('shot-scene'))
    $('shot-scene').value = production?.scene ?? '';
  if (!state.pending && document.activeElement !== $('shot-shot'))
    $('shot-shot').value = production?.shot ?? '';
  if (!state.pending && document.activeElement !== $('shot-take'))
    $('shot-take').value = String(production?.take ?? 1);
  document.querySelectorAll('[data-phase]').forEach((button) => {
    button.textContent = scene.phases[phaseKeys.indexOf(button.dataset.phase)];
    setPressed(button, button.dataset.phase === phase);
    button.disabled = !canAct();
  });
  $('shot-scene').disabled = !canAct();
  $('shot-shot').disabled = !canAct();
  $('shot-take').disabled = !canAct();
  $('ready-check').disabled = !canAct();
  const open = list('tasks').filter(
    (task) => !['confirmed', 'revoked'].includes(task.status),
  ).length;
  const confirmed = list('tasks').some((task) => task.status === 'confirmed' && sameScene(task));
  const automatic = !state.snapshot?.aiModeOverride || state.snapshot?.aiMode === 'active';
  $('ready-result').textContent = open
    ? real() && automatic && phase !== 'ready' && ['preparation', 'adjustment'].includes(phase)
      ? open + ' 项未确认 · 核验时自动查漏'
      : '尚有 ' + open + ' 项未确认'
    : confirmed
      ? '任务已全部确认'
      : '暂无待核验的任务';
}

function lookupReceipt(lookup) {
  if (!lookup?.count) return '';
  const origin = lookup.source === 'rehearsal' ? '本机' : '云端';
  const kind = lookup.name === 'getSceneTasks' ? '查单' : '查场';
  const summary =
    [
      lookup.pendingAck && lookup.pendingAck + ' 待签收',
      lookup.missingPhotos && lookup.missingPhotos + ' 缺图',
      lookup.pendingReview > (lookup.missingPhotos ?? 0) &&
        lookup.pendingReview - (lookup.missingPhotos ?? 0) + ' 待核验',
    ]
      .filter(Boolean)
      .join(' · ') || (lookup.confirmed ? lookup.confirmed + ' 已确认' : '无待办');
  return '上次' + origin + kind + ' #' + lookup.count + ' · ' + clock(lookup.at) + ' · ' + summary;
}

function renderControls() {
  const mode = state.snapshot?.aiMode;
  const override = state.snapshot?.aiModeOverride;
  $('auto-mode').textContent = override ? '恢复随阶段切换' : '跟随阶段';
  $('auto-mode').disabled = !canAct() || !override;
  const sync = {
    applied: '已同步',
    pending: '同步中',
    waiting: '等待助手',
    failed: '同步失败，将重试',
  };
  const status = !real()
    ? '模拟'
    : (sync[state.snapshot?.agentContextStatus] ??
      (state.snapshot?.convoiRunning ? '助手运行中' : '未启动'));
  $('ai-mode-note').textContent =
    status + ' · ' + (modeNotes[mode] ?? '接入后可调节助手的介入方式。');
  if (real() && state.snapshot?.agentContextStatus === 'applied') {
    const snap = state.snapshot;
    const active = mode === 'active';
    const quiet = ['rolling', 'review'].includes(snap.production?.phase);
    const lookup = snap.taskLookup === 'tool' ? '可实时查单' : '按最近同步';
    if (mode === 'collab')
      $('ai-mode-note').textContent = lookup + ' · 「现场助手，下一件事是什么？」';
    if (active)
      $('ai-mode-note').textContent = quiet
        ? '此阶段不催办，仍可询问任务。'
        : '进入核验时提醒漏项，平时空闲再提醒。';
  }
  if (rehearsal)
    $('ai-mode-note').textContent =
      mode === 'paused' ? '暂停中 · 不接受查单或催办' : '本机规则查询 · 未连接声网云端 AI';
  if (!real() && mode === 'collab' && stepIndex() <= 2) {
    const example = currentScene();
    $('ai-mode-note').textContent =
      stepIndex() === 0
        ? '模拟提问 · “' + example.question + '”'
        : '模拟回答 · “' + (selectedTask()?.title ?? example.answer) + '”';
  }
  const agentDown = state.snapshot?.agentStartFailed;
  const quiet =
    ['paused', 'silent'].includes(mode) || state.snapshot?.production?.phase === 'rolling';
  const receipt = lookupReceipt(state.snapshot?.lastLookup);
  const showReceipt =
    real() &&
    !quiet &&
    !agentDown &&
    receipt &&
    (rehearsal ||
      (state.snapshot?.taskLookup === 'tool' && state.snapshot?.agentContextStatus !== 'failed'));
  if (showReceipt) $('ai-mode-note').textContent = receipt;
  $('ai-mode-note').title = showReceipt ? '最近一次工具查询的结果，当前状态见任务栏。' : '';
  $('ai-mode-note').classList.toggle('has-receipt', Boolean(showReceipt));
  $('retry-agent').hidden = !agentDown || isPhone() || state.ended || quiet;
  $('retry-agent').disabled = !canAct();
  if (agentDown)
    $('ai-mode-note').textContent = quiet
      ? '当前保持安静。结束拍摄并切回「协作」后可重试。'
      : isPhone()
        ? '助手未启动，可在手机上重试。'
        : '助手未接通，真人对讲可继续。';
  $('ai-mode-note').classList.toggle(
    'warn',
    agentDown || state.snapshot?.agentContextStatus === 'failed',
  );

  document.querySelectorAll('[data-ai-mode]').forEach((button) => {
    setPressed(button, button.dataset.aiMode === mode);
    button.disabled = !canAct();
  });
  $('agent-panel').classList.toggle('waiting', real() && (!attached() || state.ended));
  $('visual-sharing').setAttribute('aria-checked', String(sharing()));
  $('visual-sharing').disabled = !canAct();
  renderProduction();
}

function deliveryTime(command) {
  if (!command?.deliveredAt || command.deliveredAt < command.createdAt) return '';
  const ms = command.deliveredAt - command.createdAt;
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' 秒';
}
function reminderLabel(reminder) {
  const source = { manual: '手动', phase: '核验', timer: '定时' }[reminder.source] || '定时';
  const voice = { text: '仅文字', requesting: '正在请求播报', requested: '已请求播报，忙时跳过' };
  return (
    source +
    (reminder.kind === 'photo' ? '提醒回图' : '提醒签收') +
    ' · ' +
    (voice[reminder.voice] || '文字提示')
  );
}

// Fixed local speech, sent only by an explicit user action. Do not use the
// command endpoint or cloud TTS when isolating the RTC downlink.
let samplePcm,
  sampleLoading = false,
  sampleUnavailable = false;
let sampleSending = false,
  sampleReceipt = '';
async function prepareSample() {
  sampleLoading = true;
  try {
    const response = await fetch('./rtc-voice-check.pcm', { signal: AbortSignal.timeout(6000) });
    if (!response.ok || response.headers.get('content-type') !== 'audio/pcm')
      throw new Error('Missing soundcheck');
    const data = await response.arrayBuffer();
    if (data.byteLength !== 120816) throw new Error('Incomplete soundcheck');
    samplePcm = data;
  } catch {
    sampleUnavailable = true;
  } finally {
    sampleLoading = false;
    if ($('diagnostics').open) renderSoundcheck();
  }
}
function sampleBlock() {
  if (state.rtc !== 'joined' || !rtcHandle?.announce) return '请先加入声网通话。';
  if (!attached() || state.ended || state.connection !== 'live' || !state.snapshot?.glassesOnline)
    return '请等待眼镜接入本次通话。';
  if (state.snapshot.production?.phase === 'rolling') return '请等当前工作阶段结束再试音。';
  if (rtcDetails.micEnabled) return '请先关闭电脑麦克风，或直接开麦让佩戴者复述。';
  if (sampleSending) return '正在向本次频道播放电脑样音…';
  if (state.pending) return '请等当前操作结束。';
  if (sampleUnavailable) return '样音加载失败，重新打开连接详情可重试。';
  if (!samplePcm) return '正在准备样音…';
  return '';
}
function renderSoundcheck() {
  const panel = $('soundcheck');
  panel.hidden = standalone || !real() || Boolean(rehearsal) || isPhone();
  $('agent-monitor-row').hidden = panel.hidden || !state.snapshot?.agentUid;
  $('agent-monitor').disabled = state.rtc !== 'joined';
  $('agent-relay').disabled = state.rtc !== 'joined' || !state.snapshot?.intercom;
  if (panel.hidden) return;
  // Preload before the click so AudioContext.resume stays on the user gesture.
  if (!samplePcm && !sampleLoading && !sampleUnavailable && state.rtc === 'joined')
    void prepareSample();
  const reason = sampleBlock();
  $('send-sample').disabled = !!reason;
  $('sample-status').textContent =
    reason || sampleReceipt || '向当前频道发送“电脑试音，四二九”。不开麦，不调用 AI。';
}
$('agent-relay').onchange = async () => {
  const box = $('agent-relay');
  if (!rtcHandle) {
    box.checked = false;
    return;
  }
  try {
    await rtcHandle.setAgentRelay(box.checked);
  } catch (error) {
    box.checked = false;
    toast(error.message, true);
  }
};
$('agent-monitor').onchange = () => {
  rtcHandle?.setAgentMonitor?.($('agent-monitor').checked);
  renderRtc();
};
$('send-sample').onclick = async () => {
  if (!$('diagnostics').open || $('soundcheck').hidden || isPhone() || rehearsal || sampleBlock())
    return;
  const handle = rtcHandle,
    version = rtcVersion;
  sampleSending = true;
  sampleReceipt = '';
  renderSoundcheck();
  try {
    await handle.announce(samplePcm, { sampleRate: 16000 });
    if (version === rtcVersion) sampleReceipt = '样音已发送，请佩戴者复述听到的三个数字。';
  } catch {
    if (version === rtcVersion) sampleReceipt = '样音发送失败，请检查通话状态或开麦对讲。';
  } finally {
    if (version === rtcVersion) {
      sampleSending = false;
      renderSoundcheck();
    }
  }
};
let agentCaption = null;
function renderAgentAudio(snap, ready, joined) {
  const label = $('diag-agent-audio');
  const tip = $('diag-agent-tip');
  const show = (text, hint = '', status = '') => {
    label.textContent = text;
    label.dataset.status = status;
    tip.textContent = hint;
  };
  if (rehearsal) return show('本机联演 · 助手仅文字，不合成语音');
  if (!ready) return show('等待接入现场');
  if (!joined) return show('工作台未加入通话', '加入通话后可检查助手音轨，无需开麦。');
  if (!snap.agentUid || snap.agentUid === snap.rtcUid) return show('无法单独识别助手音轨');

  const now = Date.now();
  const recent = (at, ms) => at > 0 && now >= at && now - at < ms;
  const subscribed = rtcDetails.audioUids?.includes(snap.agentUid);
  const audio = subscribed && metrics.agentAudio;
  const packet = recent(audio?.packetAt, 4500);
  const sound = audio?.sound;
  const caption = recent(agentCaption?.at, 15_000);
  const peak = recent(sound?.at, 15_000);
  // The transcript can trail audio. Keep the timestamp visible without
  // assigning an earlier peak to this answer or claiming there was no audio.
  const preceding = peak && caption && sound.at < agentCaption.start;
  const detected = peak && !preceding;
  const waiting = caption && now - agentCaption.start < 3000;
  const silent = caption && !waiting && !detected;
  const blocked = rtcDetails.autoplayBlocked;
  const parts = [subscribed ? '工作台已订阅' : '工作台未订阅'];
  if (caption) parts.push('字幕 ' + clock(agentCaption.at));
  if (subscribed) parts.push(packet ? '已收包' : '未见新包');
  if (detected) parts.push('有声 ' + clock(sound.at) + ' · 峰值 ' + sound.level + '/100');
  else if (preceding) parts.push('上次音量峰值 ' + clock(sound.at) + ' · 早于本轮字幕');
  else if (subscribed) parts.push(waiting ? '等待声音' : '未测到声音');
  if (blocked) parts.push('自动播放受阻');
  const device = isPhone() ? '手机' : '眼镜';
  let hint = '只反映工作台收音，' + device + '是否播放需现场确认。';
  if (blocked) hint = '点「播放音频」恢复工作台播放。' + device + '播放需另行确认。';
  else if (silent && preceding) hint = '字幕可能晚到。请听一次完整回答，确认这次有无声音。';
  else if (silent)
    hint = '工作台收到字幕但未测到声音，请检查语音合成和 RTC 下行。' + device + '播放需另行确认。';
  show(parts.join(' · '), hint, blocked || silent ? 'warn' : detected ? 'ok' : '');
}

function renderPath() {
  const snap = state.snapshot;
  const ready = attached() && !state.ended && state.connection === 'live';
  const online = ready && snap.glassesOnline;
  const mic = rtcDetails.micEnabled;
  const joined = state.rtc === 'joined';
  renderAgentAudio(snap, ready, joined);
  renderSoundcheck();
  const entry = ready ? snap.entryStatus : state.entryStatus;
  const probe = ready ? snap.entryDiagnostics : state.entryDiagnostics;
  const route = {
    verified: '固定域名已回连',
    checking: '正在核对固定域名',
    lan: '局域网地址有效',
    changed: '局域网地址已变',
    local: '仅限本机',
  };
  $('diag-entry').textContent = state.token ? (route[entry] ?? '连接工作台中') : '工作台尚未连接';
  $('diag-probe').textContent = !state.token
    ? '用启动器自动连接，或点「连接工作台」'
    : entry === 'verified' && probe?.roundTripMs != null
      ? '电脑回连 ' + probe.roundTripMs + ' ms · ' + clock(probe.checkedAt)
      : entry === 'checking'
        ? entryTip(probe)
        : entry === 'lan'
          ? '请确认设备在同一个 Wi-Fi 下'
          : '';
  const lookup = ready && snap.lastLookup;
  const reminder = ready && snap.lastReminder;
  const mode =
    !ready || snap.taskLookup === 'off'
      ? '未启用'
      : snap.taskLookup === 'tool'
        ? '已挂载实时工具'
        : snap.agentContextStatus === 'applied'
          ? '仅使用最近同步的摘要'
          : '摘要待同步';
  $('diag-lookup').textContent =
    (rehearsal ? '本机模拟查单' : mode) +
    (lookup
      ? ' · ' + (lookupReceipt(lookup) || clock(lookup.at) + ' 已查询')
      : ready && snap.taskLookup === 'tool'
        ? ' · 尚未收到调用'
        : ready && snap.taskLookup === 'context' && entry === 'verified' && !snap.sceneReaders
          ? ' · 若需实时查询，可重新接入现场'
          : '');
  $('diag-reminder').textContent = reminder
    ? clock(reminder.at) + ' ' + reminderLabel(reminder)
    : ready && snap.aiMode === 'active' && ['rolling', 'review'].includes(snap.production?.phase)
      ? '当前阶段不提醒'
      : ready && snap.aiMode === 'active'
        ? '核验时查漏，定时提醒间隔至少 30 秒'
        : '可手动提醒签收，跟随阶段时进入核验会自动查漏';
  const receipt =
    ready &&
    list('commands')
      .filter((c) => c.deliveredAt)
      .sort((a, b) => b.deliveredAt - a.deliveredAt)[0];
  const guide = {
    hud: online
      ? clock(snap.hudSeenAt) +
        ' 收到同步请求。' +
        (receipt ? '上次指令回执用时 ' + deliveryTime(receipt) + '。' : '下发任务后查看回执。')
      : !state.token
        ? '请用本机启动器连接工作台。'
        : entry === 'checking'
          ? entryTip(probe)
          : entry === 'changed'
            ? '电脑 IP 已变。重打局域网包或改用固定域名。'
            : ready
              ? isPhone()
                ? '请让手机现场端回到前台。'
                : '眼镜点「现场 → 重新同步」。通话断开时点「重新连接」。'
              : entry === 'local'
                ? '当前仅本机可用。接入眼镜需打开固定域名启动器。'
                : '请在眼镜上打开「片场同频」，点「接入现场」。',
    audio: !joined
      ? state.rtcError ||
        (ready ? '点「加入通话」收听，开麦后才能对讲。' : '接入设备后，由电脑加入通话。')
      : rtcDetails.autoplayBlocked
        ? '浏览器拦截了声音，点「播放音频」恢复。'
        : !rtcDetails.audioUids?.includes(snap?.rtcUid)
          ? '还没收到现场音轨，请对方检查麦克风。'
          : mic
            ? '电脑麦克风已开。双方各说一句确认声音。'
            : '电脑正在收听。点「开麦」可让对方听到你。',
    video: !ready
      ? '现场同意共享后才会有画面。'
      : !sharing()
        ? '打开「共享画面」只允许接收，相机由对方开启。'
        : directVideo()
          ? relayInfo.bridge
            ? '已收到转推后的声网画面。'
            : '已收到同频道的实时画面。'
          : relayVideo()
            ? '电脑正在解码眼镜视频。加入通话后可选择转推到声网。'
            : relayInfo.warning ||
              (isPhone()
                ? '请在手机现场端点「开视频」。'
                : '眼镜点「现场 → 开视频」，滑到「开始共享」再点按。'),
    agent: !ready
      ? '接入后可让助手复述任务。'
      : snap.agentStartFailed
        ? '助手暂不可用。保持对讲，在协作模式重试。'
        : !snap.convoiRunning
          ? isPhone()
            ? '请在手机上点「启用 AI」。'
            : '正在等待助手启动。'
          : snap.agentContextStatus === 'failed'
            ? '任务同步失败，等自动重试后再问。'
            : snap.aiModeApplied === 'paused'
              ? '助手已暂停，点「协作」恢复问答。'
              : '试问「现场助手，还有几项没签收？」',
  };
  if (rehearsal) {
    $('diag-entry').textContent = '本机联演 · 仅浏览器';
    $('diag-probe').textContent = '未连接声网或真实眼镜';
    guide.agent = '右侧快捷提问直接查询本机会话，不调用云端模型。';
    guide.video = directVideo()
      ? '已收到本机传输的画面。'
      : '在右侧投送眼镜屏、开启摄像头或共享窗口。';
    guide.audio = rtcDetails.peerConnected
      ? '浏览器已连通。使用耳机并手动开麦和收听。'
      : '正在等待两个浏览器端建立连接。';
  }
  for (const key of Object.keys(guide)) {
    const node = $('path-' + key);
    const signal = $('link-' + key);
    node.dataset.status = signal.parentElement.parentElement.dataset.status;
    node.querySelector('strong').textContent = signal.textContent;
    node.querySelector('p').textContent = guide[key];
  }
}

function renderDebug() {
  if (!$('diagnostics').open) return;
  renderPath();
  const snapshot = state.snapshot;
  const yesNo = (value) => (typeof value === 'boolean' ? (value ? '是' : '否') : '—');
  const pairs = [
    ['数据来源', rehearsal ? '本机联演，云端未启用' : real() ? '实况模式' : '演示模式'],
    ['连接状态', connectionStatus()[0]],
    ['现场端在线', yesNo(snapshot?.glassesOnline)],
    ['频道', snapshot?.channel ?? '—'],
    ['会话', snapshot?.sessionId ?? '—'],
    ['ConvoAI 正在运行', yesNo(snapshot?.convoiRunning ?? snapshot?.convoAIRunning)],
    ['已应用的 AI 模式', labelFor(snapshot?.aiModeApplied)],
    ['RTC 通话', labelFor(state.rtc)],
    ['现场音频', $('link-audio').textContent],
    ['实时视频', $('link-video').textContent],
    ['实际视频参数', liveVideo() ? $('video-telemetry').textContent || '采样中' : '—'],
    ['声网转推', relayInfo.bridge === 'published' ? '已发布' : '未发布'],
    ['RTC 令牌', labelFor(rtcDetails.tokenStatus)],
    ['最近快照', clock(state.lastSnapshot) || '—'],
    ['最近事件', labelFor(state.lastEvent)],
    ['事件数 / 重试次数', `${state.eventCount} / ${state.reconnects}`],
  ];
  if (state.error) pairs.push(['连接提示', state.error]);
  if (state.rtcError) pairs.push(['RTC 错误', state.rtcError]);
  $('debug-data').replaceChildren(
    ...pairs.map(([label, value]) => {
      const row = element('div', 'debug-row');
      row.append(element('dt', '', label), element('dd', '', value));
      return row;
    }),
  );
  $('refresh-snapshot').hidden = !real() || !state.sessionId || !state.token || state.ended;
}

function render() {
  renderHeader();
  renderViewport();
  renderFeed();
  renderTasks();
  renderControls();
  renderDebug();
  carryScene();
}

const requestMessages = {
  AGENT_RECONCILING: '正在核对上一次启动，请在一分钟后重试。语音对讲可继续。',
  AGENT_NOT_RETRYABLE: '助手状态已变更，请刷新会话。',
  AGENT_START_FAILED: '助手启动失败，已保留对讲。请检查声网项目与模型配置。',
  AGENT_QUIET: '当前处于静默阶段，切回协作并离开开拍阶段后再启用助手。',
  ALREADY_REMINDED: '这项任务已提醒过，请等待现场签收。',
  REMINDER_OFFLINE: '暂时没有收到现场同步，请先确认设备在线。',
  REMINDER_QUIET: '当前不催办，请在准备或调整阶段使用协作或主动模式。',
  FRAME_STORAGE_LIMIT: '照片槽正在等待人工核验。请先完成一项核验。',
  TASK_PHOTO_REQUIRED: '请先签收，并查看与这项任务对应的回图。',
  TASKS_NOT_READY: '当前场次仍未通过核验。请先在清单中完成或撤回未确认项。',
  SCENE_TASKS_OPEN: '还有任务在执行，请先确认或撤回，再切换场次。',
  SCENE_CHANGED: '场次已切换，请核对当前场次后再操作。',
  PHOTO_ATTACH_CONFLICT: '这张图无法唯一对应本任务，请重新拍照回传。',
  TASK_REVISION_CONFLICT: '此任务已变更，请重新打开后再试。',
  INVALID_TASK_TRANSITION: '当前任务状态不支持此操作。',
  VISUAL_SHARING_DISABLED: '请开启画面共享后再请求关键帧。',
};

class RequestError extends Error {
  constructor(status, code) {
    const detail =
      status === 401 || status === 403
        ? `SceneSync 后端拒绝访问（HTTP ${status}）。请核对当前后端配置中的 BACKEND_API_TOKEN。`
        : Object.hasOwn(requestMessages, code)
          ? requestMessages[code]
          : `SceneSync 后端请求失败（HTTP ${status}）。`;
    super(detail);
    this.status = status;
  }
}

async function request(path, { body, headers, signal } = {}) {
  const stream = headers?.Accept === 'text/event-stream';
  if (!stream) {
    const timeout = AbortSignal.timeout(
      /\/(?:tts|agent-retry)$/.test(path.toString()) ? 35000 : 12000,
    );
    signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  }
  const response = await fetch(typeof path === 'string' ? `${API}${path}` : path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${state.token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal,
  }).catch((error) => {
    if (signal?.reason?.name === 'TimeoutError')
      throw new Error(
        localDirector
          ? '请求超时，请关闭重复工作台，核对当前状态后重试。'
          : '连接超时，请核对回执后再操作。',
      );
    if (signal?.aborted) throw error;
    throw new Error(
      '无法访问 SceneSync 后端。请确认后端已启动，并通过该后端的 /scenesync/ 地址打开工作台。',
    );
  });
  if (!response.ok) {
    const problem = response.headers.get('content-type')?.includes('application/json')
      ? await response.json().catch(() => null)
      : null;
    throw new RequestError(response.status, problem?.error);
  }
  return response;
}

async function json(path, options) {
  const response = await request(path, options);
  if (response.status === 204) return null;
  return response.json().catch(() => {
    throw new Error('SceneSync 后端未返回有效的 JSON 数据，请核对工作台地址。');
  });
}

function denied(error) {
  return error instanceof RequestError && (error.status === 401 || error.status === 403);
}

function clearDeskDrafts() {
  drafts.clear();
  $('draft').value = '';
  draftScene = undefined;
  requestedScene = null;
  $('draft-voice').checked = false;
  $('undo-draft').hidden = true;
  draftUndo = '';
}
function stopSession() {
  if (state.sessionId && !state.ended) clearDeskDrafts();
  resetFlow();
  if ($('instruction-dialog').open) $('instruction-dialog').close();
  if ($('pair-dialog').open) $('pair-dialog').close();
  state.generation += 1;
  state.stream?.abort();
  state.stream = null;
  state.sessionId = '';
  state.pending = false;
  state.ended = false;
  state.snapshot = null;
  state.view = real() ? 'rtc' : 'frame';
  endRelay();
  clearTimeout(subtitleTimer);
  $('live-caption').textContent = '';
  captionId = '';
  state.transcript = [];
  state.frameId = '';
  state.lastEvent = '';
  state.lastSnapshot = '';
  state.eventCount = 0;
  state.reconnects = 0;
  clearFrame();
  void leaveRtc();
  if ($('task-dialog').open) $('task-dialog').close();
  $('command-form').reset();
}

function changeSource(source) {
  if (state.source === source || (!standalone && source === 'demo')) return;
  stopSession();
  state.source = source;
  state.token = '';
  state.sessions = [];
  state.error = '';
  state.feed = 'transcript';
  state.view = real() ? 'rtc' : 'frame';
  $('token').value = '';
  if ($('connection-dialog').open) $('connection-dialog').close();
  if (real()) state.connection = 'offline';
  else {
    state.snapshot = demoSnapshot(state.scene);
    state.connection = 'demo';
  }
  render();
}

function forgetProvisionedToken() {
  try {
    localStorage.removeItem('scenesync.director');
  } catch {
    /* Storage disabled. */
  }
}

function rejectToken(error) {
  stopSession();
  state.token = '';
  state.sessions = [];
  state.connection = 'auth';
  state.error = error.message;
  forgetProvisionedToken();
  render();
  showConnectError(error.message);
  if (!$('connection-dialog').open) $('connection-dialog').showModal();
  $('token').focus();
}

function applySnapshot(body) {
  const snapshot = snapshotOf(body);
  if (!snapshot || snapshot.sessionId !== state.sessionId) return false;
  if (state.snapshot && state.snapshot.sceneRevision !== snapshot.sceneRevision) {
    resetFlow();
    state.frameId = '';
    if (real()) state.view = 'rtc';
  }
  state.snapshot = snapshot;
  if (!flow.taskId) {
    const active = snapshot.tasks?.findLast(
      (task) => task.requiresPhoto && ['sent', 'acknowledged'].includes(task.status),
    );
    if (active) flow.taskId = active.id;
  }
  state.scene = snapshot.production?.scenario ?? 'film';
  state.lastSnapshot = new Date().toISOString();
  const transcript = snapshot.transcripts ?? snapshot.transcript;
  if (Array.isArray(transcript)) replaceTranscript(transcript);
  rtcHandle?.setVideoEnabled(sharing());
  return true;
}

function upsert(key, item) {
  if (!state.snapshot || !item || typeof item !== 'object') return;
  const items = list(key);
  const id = key === 'frames' ? frameKey(item) : item.id;
  const index =
    id == null
      ? -1
      : items.findIndex((entry) => (key === 'frames' ? frameKey(entry) : entry.id) === id);
  if (index === -1) state.snapshot[key] = [...items, item];
  else {
    const previous = items[index];
    if (key === 'commands' && previous.status === 'delivered' && item.status === 'queued') return;
    if (
      Number.isFinite(item.revision) &&
      Number.isFinite(previous.revision) &&
      item.revision < previous.revision
    )
      return;
    state.snapshot[key] = items.map((entry, i) => (i === index ? { ...entry, ...item } : entry));
  }
}

function replaceTranscript(lines) {
  state.transcript = [];
  for (const line of lines) updateTranscript(line);
}

function updateTranscript(line) {
  if (typeof line === 'string') line = { text: line };
  if (!line || typeof line !== 'object') return;
  const id = line.id ?? line.segmentId ?? line.utteranceId;
  const index = id == null ? -1 : state.transcript.findIndex((entry) => entry.id === id);
  const previous = state.transcript[index];
  const text = line.text ?? line.transcript ?? line.content ?? line.delta;
  if (typeof text !== 'string') return;
  const entry = {
    ...previous,
    ...line,
    id,
    text: line.text == null && line.delta != null && previous ? previous.text + text : text,
    createdAt: timestamp(line) ?? previous?.createdAt,
  };
  if (index === -1) state.transcript = [...state.transcript, entry].slice(-MAX_FEED_ITEMS);
  else state.transcript[index] = entry;
}

// Only offer a draft from a complete, uninterrupted field utterance.
let quoteTimer;
let quoteText = '';
function clearQuote() {
  clearTimeout(quoteTimer);
  quoteText = '';
  $('voice-quote').hidden = true;
  $('quote-text').textContent = '';
  $('quote-text').removeAttribute('title');
}
function liveQuote(line) {
  if (line?.role === 'assistant' && (line.interrupted || line.status === 'interrupted'))
    agentCaption = null;
  if (
    state.rtc !== 'joined' ||
    !line?.text ||
    line.interrupted ||
    state.ended ||
    line.status === 'interrupted' ||
    !['user', 'assistant'].includes(line.role)
  )
    return clearQuote();
  const user = line.role === 'user';
  if (!user) {
    const at = Date.now();
    const start = agentCaption && agentCaption.id === line.id ? agentCaption.start : at;
    agentCaption = { id: line.id, start, at };
  }
  $('quote-role').textContent = user ? currentScene().worker : '现场助手';
  $('quote-text').textContent = line.text;
  $('quote-text').title = line.text;
  quoteText = user && line.status === 'final' ? line.text : '';
  $('quote-draft').hidden = !quoteText;
  $('voice-quote').hidden = false;
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(clearQuote, 10000);
}
$('quote-draft').onclick = () => {
  if (!quoteText || !canAct()) return;
  draftFromRecord(quoteText);
  clearQuote();
};

function consumeEvent(event) {
  if (event.sessionId && event.sessionId !== state.sessionId) return;
  state.eventCount += 1;
  state.lastEvent = event.type;
  switch (event.type) {
    case 'caption.live':
      liveQuote(event.line);
      // Do not redraw the task editor or replace the transcript on every partial word.
      if (subtitles && typeof event.line?.text === 'string' && !state.ended) {
        const line = event.line;
        const key = line.id + ' ' + line.text;
        if (captionId !== key || line.interrupted) {
          captionId = key;
          clearTimeout(subtitleTimer);
          $('live-caption').textContent = line.interrupted
            ? ''
            : (line.role === 'assistant' ? '现场助手　' : currentScene().worker + '　') +
              line.text.slice(-68);
          $('live-caption').hidden = !liveVideo() || line.interrupted;
          subtitleTimer = setTimeout(clearCaption, 6500);
        }
      }
      return;
    case 'session.state':
      applySnapshot(event);
      break;
    case 'task.updated':
      upsert('tasks', event.task ?? event);
      break;
    case 'command.updated':
      upsert('commands', event.command ?? event);
      break;
    case 'command.removed':
      state.snapshot.commands = list('commands').filter(
        (command) => command.id !== event.commandId,
      );
      break;
    case 'frame.updated':
      upsert('frames', { ...event.frame, attachable: false });
      break;
    case 'frame.captured':
    case 'frame.created':
      upsert('frames', event.frame ?? event);
      if (
        (selectedTask() && proofFor(selectedTask())?.id === event.frame?.id) ||
        (!flow.taskId && (state.view === 'compare' || flow.requested))
      ) {
        flow.requested = false;
        state.frameId = event.frame?.id ?? '';
        if (real() && state.view === 'rtc') toast('回图已收到，可在「现场照片」查看。');
        else state.view = 'frame';
      }
      break;
    case 'frame.removed':
      state.snapshot.frames = list('frames').filter((frame) => frameKey(frame) !== event.frameId);
      break;
    case 'ai.insight':
    case 'insight.created':
      upsert('insights', typeof event.insight === 'object' ? event.insight : event);
      break;
    case 'transcript.delta':
      updateTranscript(
        event.segment ?? (typeof event.transcript === 'object' ? event.transcript : event),
      );
      break;
    case 'transcript.updated':
      if (Array.isArray(event.transcript)) replaceTranscript(event.transcript);
      else updateTranscript(event.transcript ?? event);
      break;
    case 'production.updated':
      if (event.production) {
        if (
          selectedScene() !== (event.production.scenario ?? 'film') ||
          (event.sceneRevision && event.sceneRevision !== state.snapshot.sceneRevision)
        ) {
          resetFlow();
          state.frameId = '';
          if (real()) state.view = 'rtc';
        }
        if (event.sceneRevision) state.snapshot.sceneRevision = event.sceneRevision;
        state.snapshot.production = event.production;
        state.scene = selectedScene();
      }
      break;
    case 'agent.context':
    case 'assistant.updated':
    case 'session.status':
    case 'mode.updated':
    case 'visual-sharing.updated': {
      if (event.snapshot && applySnapshot(event)) break;
      const fields = event.status && typeof event.status === 'object' ? event.status : event;
      for (const key of [
        'aiMode',
        'aiModeApplied',
        'aiModeOverride',
        'agentContextStatus',
        'frames',
        'insights',
        'visualSharing',
        'glassesOnline',
        'convoiRunning',
        'agentStartFailed',
        'entryStatus',
        'entryDiagnostics',
        'taskLookup',
        'sceneReaders',
        'hudSeenAt',
        'playback',
        'playbackAt',
        'intercom',
        'heardDirectorAt',
        'heardAgentAt',
        'audioFailedAt',
        'lastLookup',
        'lastReminder',
        'reminded',
        'convoAIRunning',
        'rtcConnected',
      ]) {
        if (Object.hasOwn(fields, key)) state.snapshot[key] = fields[key];
      }
      if (event.type === 'visual-sharing.updated') rtcHandle?.setVideoEnabled(sharing());
      if (event.type === 'assistant.updated') {
        if (rehearsal) rehearsal.observe(state.snapshot, state.connection);
        if (event.lastReminder) renderMission();
        if ('lastLookup' in event) renderControls();
        renderDebug();
        renderSignals();
        return;
      }
      break;
    }
    case 'session.ended':
      if (event.snapshot) applySnapshot(event);
      state.ended = true;
      clearDeskDrafts();
      state.connection = 'ended';
      state.stream?.abort();
      void leaveRtc();
      if ($('task-dialog').open) $('task-dialog').close();
      waitForReplacementSession();
      break;
    default:
      break;
  }
  render();
}

async function readStream(response, onEvent, heartbeat) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('后端未开启事件流。');
  const decoder = new TextDecoder();
  let buffer = '';
  let data = [];
  let kind = '';
  function line(value) {
    if (value === '') {
      if (data.length) {
        try {
          const parsed = JSON.parse(data.join('\n'));
          if (parsed && typeof parsed === 'object')
            onEvent({ ...parsed, type: parsed.type ?? kind });
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      data = [];
      kind = '';
      return;
    }
    const index = value.indexOf(':');
    const field = index < 0 ? value : value.slice(0, index);
    const contents = index < 0 ? '' : value.slice(index + 1).replace(/^ /, '');
    if (field === 'data') data.push(contents);
    if (field === 'event') kind = contents;
  }
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) return;
      heartbeat();
      buffer += decoder.decode(result.value, { stream: true });
      let boundary;
      while ((boundary = buffer.search(/[\r\n]/)) >= 0) {
        if (buffer[boundary] === '\r' && boundary === buffer.length - 1) break;
        line(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + (buffer.slice(boundary, boundary + 2) === '\r\n' ? 2 : 1));
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function retryDelay(milliseconds, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, milliseconds);
    signal.addEventListener('abort', done, { once: true });
    window.addEventListener('online', done, { once: true });
  });
}

function idleMonitor() {
  return (
    localDirector &&
    !rehearsal &&
    document.hidden &&
    !state.pending &&
    ['idle', 'error', 'disconnected'].includes(state.rtc)
  );
}
function waitForForeground(signal) {
  return new Promise((resolve) => {
    function done() {
      document.removeEventListener('visibilitychange', done);
      signal.removeEventListener('abort', done);
      resolve();
    }
    document.addEventListener('visibilitychange', done);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted || !document.hidden) done();
  });
}
async function maintainSession(generation, id, signal) {
  let failures = 0;
  while (!signal.aborted && generation === state.generation) {
    if (idleMonitor()) {
      endRelay();
      await waitForForeground(signal);
      continue;
    }
    const streamWatch = new AbortController();
    const yieldIdle = () => {
      if (idleMonitor()) streamWatch.abort();
    };
    document.addEventListener('visibilitychange', yieldIdle);
    let watchdog;
    const arm = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => streamWatch.abort(), 22000);
    };
    try {
      // Rehydrate on every reconnect. The stream sends its own initial snapshot too.
      const snapshot = await json(sessionPath(id), { signal });
      if (signal.aborted || generation !== state.generation) return;
      if (!applySnapshot(snapshot)) throw new Error('后端返回的会话快照格式无效。');
      render();
      arm();
      const response = await request(`/events?${new URLSearchParams({ sessionId: id })}`, {
        headers: { Accept: 'text/event-stream' },
        signal: AbortSignal.any([signal, streamWatch.signal]),
      });
      if (signal.aborted || generation !== state.generation) return;
      if (!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream'))
        throw new Error('后端未返回 SSE 事件流。');
      state.connection = 'live';
      state.error = '';
      render();
      if (rehearsal && !rehearsal.autoJoined) {
        rehearsal.autoJoined = true;
        void rtcModule.then(() => {
          if (!signal.aborted && attached()) return joinRtc();
        });
      }
      await readStream(
        response,
        (event) => {
          if (signal.aborted || generation !== state.generation) return;
          failures = 0;
          consumeEvent(event);
        },
        arm,
      );
      throw new Error('事件流已断开。');
    } catch (error) {
      if (signal.aborted || generation !== state.generation) return;
      if (denied(error)) return rejectToken(error);
      if (error instanceof RequestError && [404, 410].includes(error.status)) {
        state.connection = 'ended';
        state.ended = true;
        clearDeskDrafts();
        void leaveRtc();
        waitForReplacementSession();
        render();
        return;
      }
      if (idleMonitor()) continue;
      state.connection = 'reconnecting';
      state.error = streamWatch.signal.aborted
        ? '现场同步未收到心跳，正在恢复。'
        : error instanceof Error
          ? error.message
          : '事件流暂不可用。';
      state.reconnects += 1;
      render();
      await retryDelay(Math.min(8000, 800 * 2 ** Math.min(failures++, 4)), signal);
    } finally {
      document.removeEventListener('visibilitychange', yieldIdle);
      clearTimeout(watchdog);
      streamWatch.abort();
    }
  }
}

function selectSession(id) {
  if (!id || !state.token) return;
  stopSession();
  state.sessionId = id;
  state.connection = 'syncing';
  state.error = '';
  state.stream = new AbortController();
  render();
  void maintainSession(state.generation, id, state.stream.signal);
  void discoverReplacement(id, state.stream.signal);
}

// If the glasses redial before the old lease expires, make the fresh session
// selectable immediately. Never switch an open microphone to a different room.
async function discoverReplacement(id, signal) {
  while (!signal.aborted) {
    await retryDelay(4000, signal);
    if (signal.aborted || !attached() || state.ended || state.sessionId !== id) return;
    if (state.snapshot.glassesOnline && !isPhone()) continue;
    try {
      const result = await json('/sessions', { signal });
      if (signal.aborted || state.sessionId !== id) return;
      const known = new Set(state.sessions.map((entry) => entry.sessionId));
      state.sessions = sessionList(result);
      if (
        state.sessions.some((entry) => !known.has(entry.sessionId) && entry.fieldDevice !== 'phone')
      )
        toast('检测到新眼镜会话，请在右上方选择新会话后加入频道。');
      renderHeader();
    } catch {
      /* The main stream owns connection recovery. */
    }
  }
}

function openConnection() {
  if (standalone) {
    toast('此文件用于离线演示，实况请打开本机服务的 /scenesync/。');
    return;
  }
  changeSource('real');
  if (localDirector && !state.token) {
    let saved;
    try {
      saved = localStorage.getItem('scenesync.director');
    } catch {
      /* storage unavailable */
    }
    if (saved) {
      $('token').value = saved;
      $('connection-form').requestSubmit();
      return;
    }
  }
  $('connect-error').hidden = true;
  if (!$('connection-dialog').open) $('connection-dialog').showModal();
  $('token').focus();
}

function disconnect() {
  forgetProvisionedToken();
  stopSession();
  state.token = '';
  state.sessions = [];
  state.connection = 'offline';
  state.error = '';
  render();
}

function waitForReplacementSession() {
  state.stream?.abort();
  state.stream = new AbortController();
  state.error = '';
  void waitForGlasses(state.generation, state.stream.signal, state.sessionId);
}

async function waitForGlasses(generation, signal, previousId) {
  while (!signal.aborted && generation === state.generation) {
    await retryDelay(2500, signal);
    if (signal.aborted || generation !== state.generation) return;
    try {
      const result = await json('/sessions', { signal });
      if (signal.aborted || generation !== state.generation) return;
      state.sessions = sessionList(result);
      const replacements = state.sessions.filter(
        (entry) => entry.sessionId && entry.sessionId !== previousId,
      );
      state.sessions = replacements;
      const session = onlyGlasses(replacements);
      if (session) {
        selectSession(session.sessionId);
        return;
      }
      state.connection = previousId ? 'ended' : 'empty';
      state.error = '';
    } catch (error) {
      if (signal.aborted || generation !== state.generation) return;
      if (denied(error)) return rejectToken(error);
      state.connection = 'reconnecting';
      state.error = `暂时无法获取会话列表，正在重试。${error.message}`;
    }
    render();
  }
}

function sessionList(result) {
  if (!Array.isArray(result?.sessions)) throw new Error('后端返回的会话列表格式无效。');
  state.entryStatus = result.entryStatus;
  state.entryDiagnostics = result.entryDiagnostics;
  return result.sessions
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({ ...entry, sessionId: entry.sessionId ?? entry.id }))
    .filter((entry) => entry.sessionId);
}

function showConnectError(message) {
  $('connect-error').textContent = message;
  $('connect-error').hidden = false;
}

async function connect(event) {
  event.preventDefault();
  const token = $('token')
    .value.trim()
    .replace(/^Bearer\s+/i, '');
  if (!token || /^Bearer$/i.test(token)) {
    showConnectError('请输入当前 SceneSync 后端的 BACKEND_API_TOKEN。');
    return;
  }
  stopSession();
  const generation = state.generation;
  const controller = new AbortController();
  state.stream = controller;
  state.token = token;
  state.connection = 'connecting';
  state.error = '';
  $('connect-error').hidden = true;
  $('connect-submit').disabled = true;
  render();
  try {
    const result = await json('/sessions', { signal: controller.signal });
    if (generation !== state.generation) return;
    state.sessions = sessionList(result);
    $('token').value = '';
    if ($('connection-dialog').open) $('connection-dialog').close();
    const session = onlyGlasses(state.sessions);
    if (session) selectSession(session.sessionId);
    else {
      state.connection = 'empty';
      state.error = '';
      render();
      void waitForGlasses(generation, controller.signal);
    }
  } catch (error) {
    if (generation !== state.generation) return;
    state.token = '';
    state.sessions = [];
    const unauthorized = denied(error);
    state.connection = unauthorized ? 'auth' : 'error';
    state.error = error.message;
    showConnectError(state.error);
    if (unauthorized) {
      forgetProvisionedToken();
      $('token').value = '';
      render();
      if (!$('connection-dialog').open) $('connection-dialog').showModal();
      $('token').focus();
    }
    render();
  } finally {
    $('connect-submit').disabled = false;
  }
}

async function runAction(action, onError = (error) => toast(error.message, true)) {
  if (!canAct()) return;
  const generation = state.generation;
  state.pending = true;
  render();
  try {
    await action(generation);
  } catch (error) {
    if (generation !== state.generation) return;
    if (denied(error)) return rejectToken(error);
    onError(error);
  } finally {
    if (generation === state.generation) {
      state.pending = false;
      render();
    }
  }
}

async function submitSetting(path, body) {
  if (!real()) {
    if (path === 'mode') {
      state.snapshot.aiModeOverride = body.mode !== 'auto';
      state.snapshot.aiMode = state.snapshot.aiModeApplied =
        body.mode === 'auto' ? phaseModes[state.snapshot.production.phase] : body.mode;
    } else if (path === 'production') {
      const { action, ...fields } = body;
      Object.assign(state.snapshot.production, fields);
      if (fields.phase && !state.snapshot.aiModeOverride) {
        state.snapshot.aiMode = state.snapshot.aiModeApplied = phaseModes[fields.phase];
      }
    } else state.snapshot.visualSharing = body.enabled;
    return;
  }
  const generation = state.generation;
  if (path === 'production' && state.snapshot?.sceneRevision)
    body = { ...body, sceneRevision: state.snapshot.sceneRevision };
  const result = await json(`${sessionPath()}/${path}`, { body, signal: state.stream.signal });
  if (generation === state.generation && !state.ended) {
    applySnapshot(result);
    if (result.reminder) toast(reminderLabel(result.reminder));
    else if (result.checkHint) {
      const hints = {
        none: '没有已下发的待办。草稿不会提醒现场人员。',
        mode: '已保留手动模式，未自动提醒。下次核验前可点「恢复随阶段切换」。',
        offline: '暂时没有收到现场同步，请检查设备连接。',
        reminded: '这批待办已经提醒过，不重复催办。',
        sharing: '还缺照片，请先开启画面共享，再请求拍照。',
        review: '没有需要催办的事项，请人工核对任务。',
      };
      toast(hints[result.checkHint], ['offline', 'sharing'].includes(result.checkHint));
    }
  }
}

async function submitCommand(text, { requestFrame = false, speakToGlasses = false, taskId } = {}) {
  const generation = state.generation;
  if (rehearsal) speakToGlasses = false;
  if (speakToGlasses && text.length > 200)
    throw new Error('语音播报最多 200 字，请精简或只发文字。');

  const linked = requestFrame && selectedTask();
  const payload = {
    text,
    requestFrame,
    speakToGlasses,
    ...(taskId && { taskId }),
    ...(linked?.status === 'acknowledged' &&
      linked.requiresPhoto && { taskId: linked.id, taskRevision: linked.revision }),
  };
  let command;
  if (!real()) {
    const id = crypto.randomUUID?.() ?? 'demo-' + Date.now();
    command = { id, ...payload, status: 'delivered', createdAt: Date.now() };
    if (requestFrame) {
      const frame = demoFrame(selectedScene(), true);
      upsert('frames', frame);
      if (state.snapshot.aiMode !== 'paused')
        upsert('insights', {
          id: 'demo-after',
          frameId: frame.id,
          title: '调整后 · 画面观察',
          summary: currentScene().after,
          createdAt: frame.createdAt,
        });
    }
  } else {
    const result = await json(sessionPath() + '/commands', {
      body: payload,
      signal: state.stream.signal,
    });
    if (generation !== state.generation || state.ended) return;
    command = result.command;
  }
  upsert('commands', command);
  if (requestFrame) {
    state.frameId = '';
    if (!real()) state.view = list('frames').length > 1 ? 'compare' : 'frame';
    else flow.requested = true;
    if (!real()) setWipe();
    if (real()) toast('请求已提交，等待现场人员拍照回传。');
  } else {
    state.feed = 'commands';
    $('command-text').value = '';
    if (speakToGlasses && real()) {
      const ok = command.speech === 'requested';
      speech.set(command.id, ok ? '助手已接收播报请求' : '仅发文字');
      toast(ok ? '文字已发，助手已接收代传请求。' : '已发文字。助手未接通、静默或播报失败。', !ok);
    } else if (real()) toast('文字指令已提交，送达状态见指令回执。');
  }
  return command;
}

async function announce(text, generation) {
  const handle = rtcHandle;
  if (state.ended || !handle || state.rtc !== 'joined') return false;
  try {
    const response = await request(`${sessionPath()}/tts`, {
      headers: { Accept: 'audio/pcm' },
      body: { text },
      signal: state.stream.signal,
    });
    if (!response.ok) return false;
    const pcm = new Uint8Array(await response.arrayBuffer());
    if (generation !== state.generation || state.ended || handle !== rtcHandle) return false;
    await handle.announce(pcm, {
      sampleRate: Number(response.headers.get('x-sample-rate')) || 24_000,
    });
    return true;
  } catch {
    return false;
  }
}

let editingTask = null;
function openTask(task) {
  if (!canAct()) return;
  editingTask = task ?? null;
  $('task-title').value = task?.title ?? '';
  $('task-shot').value = typeof task?.sceneShot === 'string' ? task.sceneShot : '';
  $('task-dialog-title').textContent = task ? '编辑场景任务' : '新建场景任务';
  $('task-submit').textContent = task ? '保存任务' : '创建任务';
  $('task-error').hidden = true;
  $('task-dialog').showModal();
  $('task-title').focus();
}

async function submitTask(action, task, quiet = false) {
  let updated;
  if (!real()) {
    const previous = list('tasks').find((entry) => entry.id === task.id);
    const changed = previous?.title !== task.title || previous?.sceneShot !== task.sceneShot;
    const statuses = {
      create: 'draft',
      update: changed ? 'draft' : previous?.status,
      send: 'sent',
      acknowledge: 'acknowledged',
      confirm: 'confirmed',
      revoke: 'revoked',
    };
    updated = {
      ...previous,
      ...task,
      id: task.id ?? crypto.randomUUID?.() ?? 'demo-' + Date.now(),
      status: statuses[action],
      revision: (previous?.revision ?? 0) + 1,
      updatedAt: Date.now(),
    };
    if (updated.status !== 'confirmed') updated.frameId = null;
  } else {
    const generation = state.generation;
    const result = await json(sessionPath() + '/tasks', {
      body: { action, task },
      signal: state.stream.signal,
    });
    if (generation !== state.generation || state.ended) return;
    updated = result.task;
    if (result.frame) upsert('frames', { ...result.frame, attachable: false });
  }
  upsert('tasks', updated);
  if (!quiet)
    toast(
      {
        create: '已创建草稿。',
        update: updated.status === 'draft' ? '已保存草稿，请重新发送。' : '已保存任务。',
        send: '已发送任务。',
        confirm: '已确认任务。',
        revoke: '已撤回任务。',
      }[action],
    );
  return updated;
}

const speech = new Map();
let metrics = {};

let rtcHandle = null;
let rtcVersion = 0;
let rtcTeardown = Promise.resolve();
let rtcDetails = {};
const rtcModule = standalone
  ? Promise.resolve(null)
  : (rehearsal ? import('./rehearsal-rtc.js') : import('./rtc.js'))
      .then((module) => module.createDirectorRtc)
      .catch(() => null);
let rtcAvailable = false;
void rtcModule.then((factory) => {
  rtcAvailable = typeof factory === 'function';
  renderRtc();
});

let relay = null;
let relayInfo = {};
let relaySession;
let relayGeneration = 0;
let ackAt = 0;
let liveMark = null;
let subtitles = false;
let subtitleTimer;
let captionId = '';
function clearCaption() {
  clearTimeout(subtitleTimer);
  $('live-caption').textContent = '';
  $('live-caption').hidden = true;
}
const localDirector = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const directVideo = () => sharing() && state.rtc === 'joined' && rtcDetails.videoUid != null;
const relayVideo = () => sharing() && relayInfo.status === 'live';
const liveVideo = () => directVideo() || relayVideo();

function endRelay() {
  ++relayGeneration;
  relaySession = null;
  relay?.close();
  relay = null;
  relayInfo = {};
  ackAt = 0;
}

// The independent WebSocket stays usable if voice joins late or RTC reconnects.
function syncRelay() {
  if (rehearsal) return;
  const id =
    attached() && !idleMonitor() && !state.ended && sharing() && !isPhone()
      ? state.sessionId
      : null;
  if (id === relaySession) return;
  endRelay();
  if (!id) return;
  relaySession = id;
  const generation = state.generation;
  const signal = state.stream.signal;
  const relayId = relayGeneration;
  const active = () =>
    relayId === relayGeneration &&
    relaySession === id &&
    state.generation === generation &&
    !signal.aborted;
  import('./live-video.js')
    .then(({ watchCamera }) => {
      if (!active()) return;
      relay = watchCamera({
        player: $('camera-relay'),
        post: (action, body = {}) => json(sessionPath(id) + '/' + action, { body, signal }),
        report(data) {
          if (!active()) return;
          if (data.interrupted) toast('声网转推已中断，画面恢复后请重新开启。', true);
          relayInfo = data;
          renderRtc();
        },
      });
    })
    .catch(() => {
      if (!active()) return;
      relayInfo = { status: 'failed', warning: '未加载视频中继，请刷新页面。' };
      renderRtc();
    });
}

function videoReadout() {
  const visible = liveVideo();
  const useRtc = directVideo();
  const sample = useRtc ? metrics : relayInfo;
  $('rtc-mount').style.opacity = useRtc ? '1' : '0';
  $('camera-relay').style.opacity = !useRtc && relayVideo() ? '1' : '0';
  $('rtc-empty').hidden = visible;
  $('rtc-stage').classList.toggle('receiving', visible);
  $('rtc-media-status').hidden = $('video-telemetry').hidden = !visible;
  $('rtc-media-status').textContent = useRtc
    ? relayInfo.bridge
      ? '声网 RTC · 转推回看'
      : rehearsal
        ? '本机 WebRTC · 实时'
        : '声网 RTC · 实时'
    : relayInfo.preview
      ? '眼镜 · 低帧预览'
      : '眼镜中继 · 实时';
  $('video-telemetry').textContent = !visible
    ? ''
    : [
        sample.videoWidth && sample.videoHeight
          ? sample.videoWidth + '×' + sample.videoHeight
          : null,
        sample.videoFps != null ? sample.videoFps + ' fps' : null,
        sample.videoKbps != null ? sample.videoKbps + ' kb/s' : null,
      ]
        .filter(Boolean)
        .join('   /   ');
  // Only report a rendered frame, never a socket open, track event or cached image.
  const lastFrame = sample.lastVideoFrameAt;
  if (
    visible &&
    lastFrame > ackAt &&
    !isPhone() &&
    attached() &&
    !state.ended &&
    Date.now() - ackAt > 1750
  ) {
    ackAt = Date.now();
    void json(sessionPath() + '/video-decoded', { body: {}, signal: state.stream.signal }).catch(
      () => {},
    );
  }
}

function setLink(name, text, status) {
  const label = $('link-' + name);
  label.textContent = text;
  label.parentElement.parentElement.dataset.status = status;
}

function renderSignals() {
  const snap = state.snapshot;
  const ready = attached() && !state.ended && state.connection === 'live';
  const field = ready && snap.glassesOnline;
  setLink(
    'hud',
    field ? '在线' : ready ? '离线' : state.connection === 'reconnecting' ? '正在重连' : '等待连接',
    field ? 'ok' : ready || state.connection === 'reconnecting' ? 'warn' : '',
  );
  const subscribed = state.rtc === 'joined' && rtcDetails.audioUids?.includes(snap?.rtcUid);
  const received = subscribed && metrics.fieldLevel != null;
  setLink(
    'audio',
    received
      ? metrics.fieldLevel > 4
        ? '现场有声'
        : '已收音频'
      : subscribed
        ? '已订阅'
        : state.rtc === 'joined'
          ? '等开麦'
          : '未加入',
    received ? 'ok' : subscribed ? 'wait' : '',
  );
  const stalled =
    rtcDetails.videoStatus === 'stalled' ||
    ['stalled', 'failed', 'recovering'].includes(relayInfo.status);
  setLink(
    'video',
    directVideo()
      ? rehearsal
        ? '本机实况'
        : '声网 RTC'
      : relayVideo()
        ? '眼镜中继'
        : !sharing()
          ? '共享关闭'
          : stalled
            ? '画面中断'
            : '等待首帧',
    liveVideo() ? 'ok' : stalled ? 'warn' : '',
  );

  const agent = ready && snap.convoiRunning;
  const agentAudio = agent && rtcDetails.audioUids?.includes(snap.agentUid);
  const route = ready ? snap.entryStatus : state.entryStatus;
  const desk =
    state.token &&
    !['auth', 'reconnecting', 'error', 'offline', 'connecting'].includes(state.connection) &&
    (['verified', 'lan'].includes(route) || field);
  $('join-device').textContent = isPhone() ? '手机' : '眼镜';
  const done = [rehearsal ? ready : desk, field, received, liveVideo()];
  const next = done.findIndex((v) => !v);
  for (const [i, li] of [...$('join-steps').children].entries()) {
    const step = done[i] ? 'ok' : i === next ? 'next' : '';
    if (li.dataset.step !== step) {
      li.dataset.step = step;
      li.querySelector('i').textContent = done[i] ? '✓' : String(i + 1);
      if (step === 'next') li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    }
  }
  if (rehearsal) {
    setLink('agent', snap?.lastLookup ? '本机已查单' : '本机模拟', '');
    return;
  }
  setLink(
    'agent',
    agent
      ? snap.agentContextStatus === 'failed'
        ? '上下文异常'
        : snap.aiMode === 'paused'
          ? '已暂停'
          : snap.taskLookup === 'tool' && snap.lastLookup
            ? snap.lastLookup.name === 'getSceneTasks'
              ? '已查任务'
              : '已查现场'
            : agentAudio
              ? '已订阅语音'
              : '已启动'
      : snap?.agentStartFailed
        ? '启动未成功'
        : '待启动',
    agent
      ? snap.agentContextStatus === 'failed'
        ? 'warn'
        : 'ok'
      : snap?.agentStartFailed
        ? 'warn'
        : '',
  );
}

function renderRtc() {
  const canJoin = attached() && !state.ended && state.connection === 'live';
  const busy = ['joining', 'reconnecting', 'leaving'].includes(state.rtc);
  const connected = state.rtc === 'joined';
  renderVoicePanel(connected, busy, canJoin);
  syncRelay();
  const rtc = state.view === 'rtc';
  $('signal-strip').hidden = !real();
  $('observation').hidden = rtc;
  $('live-tools').hidden = !rtc;
  document.querySelector('.frame-navigation').hidden = rtc;
  $('mark').hidden = rtc;
  const phone = isPhone();
  $('monitor-device').parentElement.classList.toggle('phone-art', phone);
  if (phone) drawIcon($('monitor-device'), 'phone');
  let title = '连接 Rokid 眼镜';
  let detail = '先连接工作台，再在眼镜上点「接入现场」。';
  let setup = !state.token ? '连接工作台' : '';
  if (state.token && !canJoin) {
    title =
      state.connection === 'empty' || state.ended ? '在眼镜上接入现场' : connectionStatus()[0];
    detail =
      state.connection === 'empty' || state.ended
        ? '打开「片场同频」，点「接入现场」即可。'
        : connectionDetail() || '正在获取现场会话…';
    if (['empty', 'ended'].includes(state.connection)) {
      if (state.entryStatus === 'checking' || state.entryStatus === 'changed') {
        title = state.entryStatus === 'checking' ? '正在连接固定域名' : '电脑地址已变化';
        detail = connectionDetail();
      } else if (state.entryStatus === 'local') {
        title = '本机预览';
        detail = '接入眼镜，请在电脑上双击「v20.10-启动固定域名」。';
        setup = '查看眼镜接入状态';
      }
    }
  } else if (canJoin && !rtcAvailable) {
    title = '正在加载声网组件';
    detail = '若长时间未加载，请刷新工作台。';
  } else if (canJoin) {
    title = displayDevice() + ' · ' + (state.snapshot.glassesOnline ? '已接入' : '等待设备回执');
    detail = '加入通话即可收听，电脑麦克风默认关闭。';
  }
  if (busy) {
    title = labelFor(state.rtc) + '声网频道';
    detail = '通话和视频状态独立显示。';
  } else if (['error', 'disconnected'].includes(state.rtc)) {
    title = '重新加入通话';
    detail = state.rtcError || '请重新加入频道。';
  } else if (connected) {
    title = sharing() ? '等待现场开启视频' : '已加入声网通话';
    detail = !sharing()
      ? '开启画面共享后，仍需现场人员同意才能看到画面。'
      : phone
        ? '请现场人员在手机上开启摄像头。'
        : '眼镜点「现场 → 开视频」，滑到「开始共享」再点按。';
    if (!sharing() && canJoin) setup = '开启画面共享';
    if (!sharing() && !rtcDetails.audioUids?.includes(state.snapshot.rtcUid)) {
      title = '已入频道，等待现场声音';
      detail = phone ? '请在手机端开启麦克风。' : '请确认眼镜的麦克风权限，并说一句话。';
    }
    if (sharing() && (rtcDetails.videoStatus === 'buffering' || relayInfo.status === 'buffering'))
      title = '正在解码首帧';
    if (
      sharing() &&
      (rtcDetails.videoStatus === 'stalled' || ['stalled', 'recovering'].includes(relayInfo.status))
    ) {
      title = '视频中断，正在恢复';
      detail = relayInfo.preview
        ? '等待下一帧，语音可继续。若眼镜已停，请重新开视频。'
        : '已隐藏停滞画面。语音对讲可继续。';
    }
    if (sharing() && relayInfo.status === 'reconnecting') {
      title = '正在重连视频中继';
      detail = '检查电脑和眼镜网络，连接恢复后重新确认共享。';
    }
    if (sharing() && relayInfo.status === 'failed') {
      title = '暂时无法播放视频';
      detail = relayInfo.warning;
    }
  }
  if (canJoin && !state.snapshot?.glassesOnline && !busy && !phone && !connected) {
    title = '等待眼镜回执';
    detail = '在眼镜「现场」点「重新同步」。语音断开时点「重新连接」。';
  }
  if (rehearsal && canJoin && !state.rtcError) {
    title = connected ? (rtcDetails.peerConnected ? '双端已连通' : '连接虚拟眼镜中') : '本机联演';
    detail = !sharing()
      ? '打开画面共享后，可从右侧接入摄像头或窗口。'
      : '右侧点「投眼镜屏」，观察镜腿操作如何同步到这里。';
  }
  $('rtc-message').textContent = title;
  $('rtc-detail').textContent = detail;
  $('rtc-join').hidden = !canJoin || !rtcAvailable || connected || busy;
  $('setup-next').hidden = !setup;
  $('setup-next').textContent = setup;
  $('setup-next').disabled = state.pending;
  $('rtc-leave').hidden = !connected && !busy;
  $('rtc-play').hidden = !connected || !rtcDetails.autoplayBlocked;
  $('rtc-mic').hidden = !connected;
  $('rtc-mic').replaceChildren(icon('mic'), rtcDetails.micEnabled ? '关麦' : '开麦');
  $('rtc-mic').title = rtcDetails.micEnabled ? '关闭电脑麦克风' : '开启电脑麦克风，与现场对讲';
  $('rtc-leave').replaceChildren(icon('hangup'), '退出');
  $('rtc-leave').title = '退出通话，保留任务和照片';
  $('rtc-open').hidden = real() && (!canJoin || connected || busy || (rtc && !liveVideo()));
  $('voice-panel').classList.toggle('in-call', connected || busy);
  if (!connected || state.ended) clearQuote();
  $('quote-draft').disabled = !canAct();
  $('compact-call').hidden = !connected;
  $('compact-call').replaceChildren(
    icon('mic'),
    rtcDetails.autoplayBlocked ? '播放音频' : rtcDetails.micEnabled ? '关麦' : '开麦',
  );
  setPressed($('compact-call'), !!rtcDetails.micEnabled);
  if (!standalone) updateDraft();
  setPressed($('rtc-mic'), Boolean(rtcDetails.micEnabled));
  $('expand-monitor').hidden = !liveVideo() || !document.fullscreenEnabled;
  $('point-live').disabled = !liveVideo() || !canAct();
  $('live-caption-toggle').hidden = !!rehearsal || !liveVideo() || isPhone();
  $('live-caption-toggle').title = '显示本次通话新收到的声网 RTM 字幕';
  if (!liveVideo() || !rtc) clearPoint();
  const bridge = relayInfo.bridge;
  $('bridge-rtc').hidden =
    !bridge && !(localDirector && connected && relayVideo() && !directVideo());
  $('bridge-rtc').textContent =
    bridge === 'published' ? '停止转推' : bridge ? '取消转推' : '转推到声网';
  $('bridge-rtc').title = '将眼镜中继画面作为真实视频轨发布给同一声网频道的成员';
  setPressed($('bridge-rtc'), Boolean(bridge));
  videoReadout();
  renderSignals();
  renderDebug();
  if (!liveVideo() || state.ended || !subtitles) clearCaption();
}

$('compact-call').onclick = () => {
  if (state.rtc === 'joined') $(rtcDetails.autoplayBlocked ? 'rtc-play' : 'rtc-mic').click();
};
$('setup-next').onclick = () =>
  !state.token
    ? openConnection()
    : !attached() || state.ended
      ? document.querySelector('[data-diagnostics]').click()
      : !sharing() && $('visual-sharing').click();
$('live-caption-toggle').onclick = () => {
  subtitles = !subtitles;
  clearCaption();
  setPressed($('live-caption-toggle'), subtitles);
  renderRtc();
};
$('bridge-rtc').onclick = async () => {
  try {
    await relay?.forward();
  } catch (error) {
    toast(error.message, true);
  }
};
$('expand-monitor').onclick = () => {
  const action = document.fullscreenElement
    ? document.exitFullscreen()
    : $('rtc-stage').requestFullscreen();
  void action.catch(() => toast('浏览器未允许全屏。', true));
};

function clearPoint() {
  liveMark = null;
  $('live-target').hidden = true;
  setPressed($('point-live'), false);
  $('point-live').lastElementChild.textContent = '指点现场';
}
function pointAt(x, y, done) {
  if (!liveMark || !liveVideo() || !canAct()) return;
  const player = directVideo() ? $('rtc-mount').querySelector('video') : $('camera-relay');
  if (!player?.videoWidth) return;
  const box = $('live-target').getBoundingClientRect();
  const scale = Math.min(box.width / player.videoWidth, box.height / player.videoHeight);
  const w = player.videoWidth * scale,
    h = player.videoHeight * scale;
  const px = (x * box.width - (box.width - w) / 2) / w;
  const py = (y * box.height - (box.height - h) / 2) / h;
  if (px < 0 || py < 0 || px > 1 || py > 1) return toast('请点选视频范围内的位置。');
  const direction = [
    ['左上方', '上方', '右上方'],
    ['左侧', '中央', '右侧'],
    ['左下方', '下方', '右下方'],
  ][Math.min(2, Math.floor(py * 3))][Math.min(2, Math.floor(px * 3))];
  liveMark = [x, y];
  $('live-pin').style.left = x * 100 + '%';
  $('live-pin').style.top = y * 100 + '%';
  $('live-pin').textContent = direction;
  $('live-pin').hidden = false;
  if (!done) return;
  const prefix = '【画面' + direction + '】';
  clearPoint();
  if (!stepIndex()) {
    showDesk('work');
    prepareDraft(prefix + $('draft').value.replace(/^【画面[^】]+】/, ''));
    return;
  }
  openInstruction();
  $('instruction').value = prefix;
  $('instruction').setSelectionRange(prefix.length, prefix.length);
  $('instruction-note').textContent =
    '按现场人员的视角描述动作，例如“把立牌移到右侧”。只发送方位文字，不截取视频。';
}
$('point-live').onclick = () => {
  if (liveMark) return clearPoint();
  liveMark = [0.5, 0.5];
  $('live-target').hidden = false;
  $('live-target').focus();
  $('point-live').lastElementChild.textContent = '取消指点';
  setPressed($('point-live'), true);
  pointAt(0.5, 0.5, false);
};
$('live-target').onclick = (event) => {
  if (!event.detail) return;
  const rect = event.currentTarget.getBoundingClientRect();
  pointAt((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, true);
};
$('live-target').onkeydown = (event) => {
  if (!liveMark) return;
  if (event.key === 'Escape') return clearPoint();
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;
  event.preventDefault();
  const [x, y] = liveMark;
  pointAt(
    x + (event.key === 'ArrowRight' ? 0.05 : event.key === 'ArrowLeft' ? -0.05 : 0),
    y + (event.key === 'ArrowDown' ? 0.05 : event.key === 'ArrowUp' ? -0.05 : 0),
    event.key === 'Enter',
  );
};
async function leaveRtc() {
  relay?.stopForward();
  const version = ++rtcVersion;
  sampleSending = false;
  sampleReceipt = '';
  const handle = rtcHandle;
  $('agent-monitor').checked = false;
  $('agent-relay').checked = false;
  rtcHandle = null;
  rtcDetails = {};
  metrics = {};
  agentCaption = null;
  state.rtc = 'idle';
  state.rtcError = '';
  $('rtc-mount').replaceChildren();
  renderRtc();
  if (handle) rtcTeardown = rtcTeardown.then(() => handle.leave()).catch(() => {});
  await rtcTeardown;
  if (version === rtcVersion) renderDebug();
}

async function joinRtc() {
  if (
    !rtcAvailable ||
    !attached() ||
    state.connection !== 'live' ||
    ['joining', 'joined', 'reconnecting', 'leaving'].includes(state.rtc)
  )
    return;
  const oldHandle = rtcHandle;
  const generation = state.generation;
  if (oldHandle) await leaveRtc();
  if (generation !== state.generation || !attached() || state.connection !== 'live') return;
  const version = ++rtcVersion;
  state.rtc = 'joining';
  renderRtc();
  try {
    await rtcTeardown;
    if (version !== rtcVersion) return;
    const credentials = await json(`${sessionPath()}/director-token`, {
      body: {},
      signal: state.stream.signal,
    });
    if (version !== rtcVersion) return;
    const createDirectorRtc = await rtcModule;
    if (version !== rtcVersion) return;
    const mount = element('div', 'rtc-surface');
    $('rtc-mount').replaceChildren(mount);
    const remoteUid = state.snapshot?.rtcUid;
    const agentUid = state.snapshot?.agentUid;
    let nextDiagnostics = 0;
    if (!remoteUid || !state.snapshot?.videoUid)
      throw new Error('请使用 v20.10 启动器重新启动电脑服务。');
    const id = state.sessionId,
      signal = state.stream.signal;
    const directorSend = (pcm, abort, agent) =>
      json(sessionPath(id) + '/talk-send', { body: { pcm, agent }, signal: abort });
    directorSend.enabled = () =>
      Boolean(state.snapshot?.intercom && !isPhone() && !$('rtc-only').checked);
    rtcHandle = createDirectorRtc({
      directorSend,
      videoTarget: mount,
      remoteUid,
      agentUid,
      remoteVideoUid: state.snapshot.videoUid,
      async renewCredentials({ uid }) {
        if (version !== rtcVersion || signal.aborted) throw new Error('会话已切换');
        return json(sessionPath(id) + '/director-token', { body: { uid }, signal });
      },
      onMetrics(sample) {
        if (version !== rtcVersion) return;
        metrics = agentUid === state.snapshot?.agentUid ? sample : { ...sample, agentAudio: null };
        renderMetrics();
        videoReadout();
        renderSignals();
        if ($('diagnostics').open && Date.now() >= nextDiagnostics) {
          nextDiagnostics = Date.now() + 1000;
          renderPath();
        }
      },
      onState(details) {
        if (version !== rtcVersion) return;
        rtcDetails = details;
        state.rtc = details.status;
        if (details.status !== 'joined') agentCaption = null;
        if (metrics.agentAudio && !details.audioUids?.includes(agentUid))
          metrics = { ...metrics, agentAudio: null };
        if (['error', 'leaving', 'disconnected', 'idle'].includes(details.status))
          relay?.stopForward(true);
        state.rtcError = details.error?.message ?? details.error ?? '';
        renderRtc();
        renderDebug();
      },
    });
    rtcHandle.setVideoEnabled(sharing());
    await rtcHandle.join(credentials);
  } catch (error) {
    if (version !== rtcVersion) return;
    if (denied(error)) return rejectToken(error);
    $('rtc-mount').replaceChildren();
    relay?.stopForward(true);
    state.rtc = 'error';
    state.rtcError = error.message || '无法加入 RTC 频道。';
  }
  renderRtc();
  renderDebug();
}

async function runRtcAction(action) {
  try {
    if (rtcHandle) await action(rtcHandle);
  } catch (error) {
    toast(error.message || 'RTC 操作失败。', true);
  }
}

$('retry-agent').onclick = () => runAction(() => submitSetting('agent-retry', {}));
$('demo-mode').addEventListener('click', () => changeSource('demo'));
$('real-mode').addEventListener('click', () => {
  if (standalone) return openConnection();
  if (!real()) changeSource('real');
  if (!state.token) openConnection();
});
$('connection-button').addEventListener('click', () =>
  real() && state.token ? disconnect() : openConnection(),
);
$('connection-form').addEventListener('submit', connect);
$('connection-dialog').addEventListener('close', () => {
  if (state.connection === 'connecting') disconnect();
  $('token').value = '';
});
document
  .querySelectorAll('[data-close]')
  .forEach((button) => button.addEventListener('click', () => $(button.dataset.close).close()));
$('sessions').addEventListener('change', (event) => selectSession(event.target.value));
$('frame-view').addEventListener('click', () => {
  state.view = 'frame';
  renderViewport();
});
$('rtc-view').addEventListener('click', () => {
  state.view = 'rtc';
  renderViewport();
});
$('rtc-join').addEventListener('click', joinRtc);
$('rtc-leave').addEventListener('click', leaveRtc);
$('rtc-play').addEventListener(
  'click',
  () => void runRtcAction((handle) => handle.retryPlayback()),
);
$('rtc-mic').addEventListener(
  'click',
  () => void runRtcAction((handle) => handle.setMicEnabled(!rtcDetails.micEnabled)),
);
$('frame-prev').addEventListener('click', () => moveFrame(-1));
$('frame-next').addEventListener('click', () => moveFrame(1));
$('capture').addEventListener('click', () => {
  if (sharing())
    void runAction(() => submitCommand('请回传一张现场照片。', { requestFrame: true }));
});
document.querySelectorAll('[data-ai-mode]').forEach((button) =>
  button.addEventListener('click', () => {
    const mode = button.dataset.aiMode;
    if (mode !== state.snapshot?.aiMode || state.snapshot?.agentContextStatus === 'failed')
      void runAction(() => submitSetting('mode', { mode }));
  }),
);
$('visual-sharing').addEventListener(
  'click',
  () => void runAction(() => submitSetting('visual-sharing', { enabled: !sharing() })),
);
document.querySelectorAll('[data-feed]').forEach((button) =>
  button.addEventListener('click', () => {
    state.feed = button.dataset.feed;
    renderFeed();
  }),
);
$('command-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('command-text').value.trim();
  if (text)
    void runAction(() => submitCommand(text, { speakToGlasses: $('command-speak').checked }));
});
$('new-task').addEventListener('click', () => openTask());
$('task-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const title = $('task-title').value.trim();
  const sceneShot = $('task-shot').value.trim();
  if (!title) return;
  const current = editingTask;
  $('task-error').hidden = true;
  $('task-submit').disabled = true;
  void runAction(
    async (generation) => {
      await submitTask(
        current ? 'update' : 'create',
        current
          ? { id: current.id, revision: current.revision, title, sceneShot }
          : { title, sceneShot },
      );
      if (generation === state.generation && $('task-dialog').open) $('task-dialog').close();
    },
    (error) => {
      $('task-error').textContent = error.message;
      $('task-error').hidden = false;
    },
  ).finally(() => {
    $('task-submit').disabled = false;
  });
});

$('refresh-snapshot').addEventListener('click', () => selectSession(state.sessionId));

function submitShot() {
  const take = Number($('shot-take').value);
  void runAction(() =>
    submitSetting('production', {
      action: 'shot',
      scene: $('shot-scene').value.trim(),
      shot: $('shot-shot').value.trim(),
      take: Number.isSafeInteger(take) && take > 0 ? take : 1,
    }),
  );
}
$('shot-scene').addEventListener('change', submitShot);
$('shot-shot').addEventListener('change', submitShot);
$('shot-take').addEventListener('change', submitShot);
document
  .querySelectorAll('[data-phase]')
  .forEach((button) =>
    button.addEventListener(
      'click',
      () =>
        void runAction(() =>
          submitSetting('production', { action: 'phase', phase: button.dataset.phase }),
        ),
    ),
  );
$('ready-check').onclick = () =>
  runAction(async () => {
    const check = await readiness();
    if (!check) return;
    if (check.open) showDesk('list');
    toast(
      check.ready
        ? '任务已全部确认，可由负责人决定是否' + currentScene().end + '。'
        : check.open
          ? '还有 ' + check.open + ' 项未确认，已打开清单。'
          : '请先下发并确认至少一项任务。',
      !check.ready,
    );
  });

// The walkthrough follows one particular task, never the first pending task in a list.
let flow = {};
let tourTimer;
function stopTour() {
  clearTimeout(tourTimer);
  tourTimer = null;
  $('tour-label').textContent = '自动演示';
  setPressed($('tour'), false);
}

function resetFlow() {
  stopTour();
  flow = {};
  speech.clear();
  stopCompare();
  stopMarking();
  $('wipe').value = 50;
  $('wipe').dispatchEvent(new Event('input'));
}

function startDemo(scene = selectedScene()) {
  if (real()) return;
  stopSession();
  state.scene = scene;
  state.snapshot = demoSnapshot(scene);
  state.view = 'frame';
  state.feed = 'transcript';
  render();
}

async function readiness() {
  if (!real()) {
    const active = list('tasks').filter((t) => t.status !== 'revoked');
    const open = active.filter((t) => t.status !== 'confirmed').length;
    return { ready: !!active.length && !open, open };
  }
  const generation = state.generation;
  const result = await json(sessionPath() + '/production', {
    body: { action: 'check' },
    signal: state.stream.signal,
  });
  if (generation !== state.generation || state.ended) return;
  applySnapshot(result);
  return result.readiness;
}

const taskRef = ({ id, revision }) => ({ id, revision });
function selectedTask() {
  return list('tasks').find((t) => t.id === flow.taskId && t.status !== 'revoked');
}

function stepIndex() {
  const task = selectedTask();
  if (!task || task.status === 'draft') return 0;
  if (task.status === 'sent') return 1;
  if (task.status === 'acknowledged') {
    return proofFor(task) ? 3 : 2;
  }
  return state.snapshot.production.phase === 'rolling' ? 5 : 4;
}

// Drafts live only in this tab. A draft prepared before the first call follows
// the chosen scene, while switching away from an existing room clears its text.
const starters = {
  film: [
    ['cup', '道具复位', '请把蓝杯移到白纸右侧，杯柄朝外。', '蓝杯要放在哪边？'],
    ['focus', '清理穿帮', '请把画面下方的电线移出镜头。', '画面里哪里要清理？'],
    ['slate', '衔接核对', '按上一条还原桌面，再拍照。', '这条需要核对什么？'],
  ],
  retail: [
    ['shop', '补齐空位', '补齐中层右侧饮料，瓶标朝外。', '要补哪一层的货？'],
    ['tag', '核对价签', '对齐下排价签，拍清品名和价格。', '需要拍清哪些信息？'],
    ['grid', '整理排面', '同款商品放一起，前排对齐。', '这一排怎么摆？'],
  ],
  event: [
    ['flag', '调转路牌', '入口立牌靠右，箭头指向签到台。', '路牌应该指向哪儿？'],
    ['table', '准备签到', '签到表放左侧，名牌放右侧。', '名牌放在哪一边？'],
    ['focus', '核对舞台', '背景板对齐讲台，拍正面全景。', '从哪个方向拍照？'],
  ],
};
const drafts = new Map();
let draftScene;
let requestedScene;
let deskTab = 'work';
const compactDesk = matchMedia(
  '(max-width: 850px) and (orientation: portrait), (max-width: 650px)',
);
const deskTabs = [...document.querySelectorAll('[data-desk]')];
function showDesk(name) {
  deskTab = name === 'voice' && !compactDesk.matches ? 'work' : name;
  for (const tab of deskTabs) {
    const key = tab.dataset.desk;
    setPressed(tab, key === deskTab);
    $('desk-' + key).hidden = key !== deskTab;
  }
  if (deskTab === 'log') renderFeed();
  if (deskTab === 'list') renderTasks();
  if (deskTab === 'phase') renderProduction();
}
function fitDesk() {
  const host = compactDesk.matches ? $('desk-voice') : document.querySelector('.dashboard');
  host.append($('voice-panel'), $('agent-panel'));
  showDesk(deskTab);
}
for (const tab of deskTabs) tab.onclick = () => showDesk(tab.dataset.desk);
compactDesk.addEventListener('change', fitDesk);
document.querySelectorAll('[data-diagnostics]').forEach(
  (button) =>
    (button.onclick = () => {
      sampleUnavailable = false;
      if (!sampleSending) sampleReceipt = '';
      $('diagnostics').showModal();
      renderDebug();
    }),
);
$('desk-menu').addEventListener('click', () => $('desk-menu').hidePopover());
function updateDraft() {
  const input = $('draft');
  const text = input.value.trim();
  const busy = state.pending || !canAct();
  const voice = $('draft-voice');
  if (!attached()) voice.checked = false;
  voice.disabled = busy;
  $('voice-choice').title = '用现场助手的声音转述，眼镜同步显示文字';
  $('draft-state').textContent = text ? text.length + ' / 200' : '点选示例可修改';
  $('send-draft').disabled = busy || !text;
  $('draft-hint').textContent =
    !attached() || state.ended
      ? '可以先写好，现场接入后再下发。'
      : voice.checked
        ? '发送后助手代传，现场签收。静默时只发文字。'
        : '现场签收并回图后，你再确认结果。';
  for (const [i, button] of [...$('templates').children].entries()) {
    setPressed(button, starters[selectedScene()][i][2] === text);
  }
  const template = starters[selectedScene()].find(([, , sample]) => sample === text);
  $('assistant-prompt').textContent =
    '“现场助手，' +
    (template?.[3] ?? (text ? '刚才要我做什么？' : starters[selectedScene()][0][3])) +
    '”';
}
function prepareDraft(text) {
  $('draft').value = text.slice(0, 200);
  $('draft-voice').checked = false;
  updateDraft();
  $('draft').focus({ preventScroll: true });
  $('draft').setSelectionRange($('draft').value.length, $('draft').value.length);
}
function renderDraft() {
  const scene = selectedScene();
  if (scene !== draftScene) {
    if (draftScene) drafts.set(draftScene, $('draft').value);
    draftScene = scene;
    $('draft').value = drafts.get(scene) ?? '';
    $('draft-voice').checked = false;
    $('templates').replaceChildren(
      ...starters[scene].map(([glyph, label, sample]) => {
        const b = element('button', 'preset');
        b.type = 'button';
        const copy = element('span', 'preset-copy');
        copy.append(element('strong', '', label), element('span', '', sample));
        b.append(icon(glyph, 'glyph'), copy, icon('insert'));
        b.title = sample;
        b.setAttribute('aria-label', '填入任务 ' + sample);
        b.onclick = () => {
          const prior = $('draft').value.trim();
          if (prior && !starters[scene].some(([, , value]) => value === prior)) {
            const prefix = prior.match(/^【画面[^】]+】/)?.[0] || '';
            if (prior !== prefix) {
              draftUndo = prior;
              $('undo-draft').hidden = false;
            }
            prepareDraft(prefix + sample);
          } else prepareDraft(sample);
        };
        return b;
      }),
    );
  }
  $('task-heading').textContent = '给' + currentScene().worker + '派任务';
  updateDraft();
}
let draftUndo;
$('undo-draft').onclick = () => {
  if (draftUndo) prepareDraft(draftUndo);
  draftUndo = '';
  $('undo-draft').hidden = true;
};
let dictating;
function dictate(button, field, voice, label) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition || rehearsal) {
    button.hidden = true;
    return;
  }
  button.onclick = () => {
    if (dictating) {
      dictating.stop();
      return;
    }
    if (rtcDetails.micEnabled)
      return toast('先关电脑对讲麦，避免原话和助手重复播放。AI 可保持开启。');
    const session = state.generation,
      original = field.value;
    const rec = new Recognition();
    rec.lang = 'zh-CN';
    rec.continuous = false;
    rec.interimResults = false;
    const finish = () => {
      if (dictating === rec) {
        dictating = null;
        button.textContent = label;
      }
    };
    rec.onresult = (event) => {
      if (session !== state.generation || field.value !== original || dictating !== rec) return;
      const words = event.results[0]?.[0]?.transcript?.trim();
      if (!words) return;
      const text = (original.trim() + ' ' + words).trim();
      if (text.length > 200) return toast('请说短一点，代传最多 200 字。', true);
      field.value = text;
      voice.checked = true;
      updateDraft();
      field.focus();
      toast('已听写，核对文字后再发送。');
    };
    rec.onerror = () => {
      finish();
      toast('听写不可用，请直接输入或使用系统听写。', true);
    };
    rec.onend = finish;
    dictating = rec;
    button.textContent = '听写中 · 停止';
    try {
      rec.start();
    } catch {
      finish();
      toast('请使用系统听写或输入文字。', true);
    }
  };
}
dictate($('dictate-task'), $('draft'), $('draft-voice'), '说任务');
dictate($('dictate-note'), $('command-text'), $('command-speak'), '说提醒');
$('draft').oninput = updateDraft;
$('draft-voice').onchange = updateDraft;
$('draft').onkeydown = (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault();
    $('compose').requestSubmit();
  }
};
$('compose').onsubmit = (event) => {
  event.preventDefault();
  const text = $('draft').value.trim();
  if (!text || !canAct()) return;
  if (/^【画面[^】]+】$/.test(text)) return toast('请补充要执行的动作。', true);
  const voice = $('draft-voice').checked;
  void runAction(async (generation) => {
    await issueTask(text, voice, generation);
    if (generation !== state.generation || $('draft').value.trim() !== text) return;
    $('draft').value = '';
    $('draft-voice').checked = false;
    draftUndo = '';
    $('undo-draft').hidden = true;
  });
};

// Applying a preset to an existing call needs an explicit scene switch. Only
// carry a pre-call choice to a fresh room that has no work from another user.
function carryScene() {
  if (!requestedScene || !canAct() || !attached()) return;
  const scenario = requestedScene;
  requestedScene = null;
  if (selectedScene() === scenario) return;
  if (list('tasks').length || list('frames').length || list('commands').length) {
    toast('已保留此会话原来的场景。切换顶部场景可找回预写任务。');
    return;
  }
  void runAction(() => submitSetting('production', { action: 'scenario', scenario }));
}

function taskReceipts(task) {
  if (!real() || !task?.requiresPhoto || !task.sentAt) return [];
  return [
    ['发送', task.sentAt],
    ['签收', task.acknowledgedAt],
    ['回图', sharing() && (task.proofAt || proofFor(task)?.createdAt)],
    ['完成', task.confirmedAt],
  ];
}
function renderReceipts(task) {
  const panel = $('task-receipt');
  const items = taskReceipts(task);
  panel.hidden = !items.length;
  panel.replaceChildren(
    ...items.map(([label, at]) => {
      const li = element('li', at ? 'recorded' : '', label);
      li.append(element('b', '', at ? clock(at) : '待处理'));
      return li;
    }),
  );
}
function offerReview(task) {
  if (real() && !rehearsal) return false;
  return (
    real() &&
    task?.requiresPhoto &&
    sharing() &&
    !flow.requested &&
    (state.snapshot?.aiMode === 'active' || !state.snapshot?.aiModeOverride) &&
    ['preparation', 'adjustment'].includes(state.snapshot?.production?.phase)
  );
}
function renderMission() {
  const index = stepIndex();
  const compose = real() && (index === 0 || state.ended);
  document.querySelector('.action-panel').hidden = compose;
  $('compose').hidden = !compose;
  renderDraft();
  if (compose) {
    $('hud-preview').hidden = true;
    return;
  }
  const s = currentScene();
  const task = selectedTask();
  const ready = !real() || (attached() && !state.ended && state.connection === 'live');
  const cmd = list('commands').find((item) => item.id === flow.commandId);
  const commandState = [
    cmd && labelFor(cmd.status),
    deliveryTime(cmd),
    cmd?.speakToGlasses && (real() ? speech.get(cmd.id) : '模拟播报'),
  ]
    .filter(Boolean)
    .join(' · ');
  const online = !real() || state.snapshot?.glassesOnline;
  const already = task && state.snapshot?.reminded?.[task.id] === task.revision;
  const quiet =
    ['rolling', 'review'].includes(state.snapshot?.production?.phase) ||
    ['paused', 'silent'].includes(state.snapshot?.aiMode);
  const nudgeAllowed = online && !quiet && !already;
  const pending = list('tasks').filter((t) => !['confirmed', 'revoked'].includes(t.status)).length;
  const stage = [
    [
      s.role + ' → ' + s.worker,
      task?.title || s.command,
      real()
        ? '核对内容后下发给现场，文字和语音可分别使用。'
        : '指令同步到' + displayDevice() + '，同时创建一条可签收的任务。',
      real() ? '编辑并下发任务' : '下发指令与任务',
    ],
    [
      s.worker + ' · 等待签收',
      task?.title,
      (commandState ? commandState + '。' : '') +
        (real()
          ? isPhone()
            ? '请现场人员在手机上点「签收」。'
            : '请在眼镜上进入「现场」并点「签收」。'
          : '现场人员看到指令后，主动签收。'),
      real()
        ? already
          ? '已提醒，等待签收'
          : nudgeAllowed
            ? '提醒签收'
            : '等待现场端签收'
        : '模拟现场签收',
    ],
    [
      s.worker + ' · 已签收',
      real() ? '请回传调整后的现场照片' : '调整完成，回传一张照片',
      !sharing()
        ? '开启共享后，现场人员可选择拍照回传。'
        : flow.requested
          ? '拍照请求已提交，等待现场人员手动回传。'
          : '现场人员决定何时拍照。共享关闭时仍可通话。',
      !sharing()
        ? '开启画面共享'
        : real()
          ? flow.requested
            ? '再次请求拍照'
            : '请求现场拍照'
          : '模拟拍照回传',
    ],
    [
      s.role + ' · 人工核验',
      task?.title,
      real() ? '只使用本次任务的回图。请核对实物位置与朝向。' : s.check,
      real() && !viewed(proofFor(task)) ? '查看本任务回图' : '确认调整结果',
    ],
    [
      s.role + ' · 已确认',
      '准备' + s.end,
      pending
        ? '还有 ' + pending + ' 项未确认，请先处理任务清单。'
        : state.snapshot?.aiModeOverride
          ? '已手动指定 AI 模式，将保留当前设置。'
          : '进入' + s.end + '阶段后，助手默认只在被点名时回应。',
      pending ? '查看待办' : '核验并' + s.end,
    ],
    [
      s.role + ' · 已' + s.end,
      '调整已确认，进入' + s.end + '阶段',
      '助手' +
        (real()
          ? rehearsal
            ? '本机模式为' + labelFor(state.snapshot?.aiMode)
            : '实际模式为' + labelFor(state.snapshot?.aiModeApplied)
          : '模拟模式为' + labelFor(state.snapshot?.aiMode)) +
        '。可导出记录用于复盘。',
      real() ? '继续下发新任务' : '再演示一次',
    ],
  ][index];
  renderReceipts(task);
  if (index === 2 && offerReview(task)) {
    stage[1] = '已签收，还缺一张回图';
    stage[2] = '进入核验可提醒佩戴者回图。请等看过照片再确认。';
    stage[3] = '进入核验';
  }
  if (rehearsal && rehearsal.practiceId && task?.id === rehearsal.practiceId) {
    if (index === 1)
      stage[2] = (commandState ? commandState + '。' : '') + '请佩戴者在镜腿点按签收。';
    if (index === 2 && sharing()) {
      stage[1] = '还缺签收画面';
      stage[2] =
        state.snapshot?.production.phase === 'ready'
          ? '已进入核验。等佩戴者点按回传。'
          : '负责人可进入核验，检查这项任务还缺什么。';
      stage[3] = offerReview(task) ? '进入核验' : flow.requested ? '再次请求回图' : '请求回图';
    }
    if (index === 3) stage[2] = '核对截图中的任务内容和「已签收」状态，再确认。';
  }
  const reminder = state.snapshot?.lastReminder;
  if (
    index === 2 &&
    sharing() &&
    reminder?.kind === 'photo' &&
    reminder.taskId === task?.id &&
    reminder.revision === task?.revision
  )
    stage[2] = clock(reminder.at) + ' · ' + reminderLabel(reminder) + '。等待佩戴者回传。';
  if (index >= 4 && task?.sentAt && task.confirmedAt >= task.sentAt && !pending)
    stage[2] =
      '下发至确认用时 ' + Math.ceil((task.confirmedAt - task.sentAt) / 1000) + ' 秒。' + stage[2];
  const simple = real() && !rehearsal;
  if (simple && task) {
    stage[1] = task.title;
    if (index === 1) {
      stage[0] = '等待现场签收';
      stage[2] = already
        ? '已提醒，签收后会自动更新。'
        : '现场可点「签收」，或对助手说「帮我签收这条任务」。';
    } else if (index === 2) {
      stage[0] = '已签收 · 等待照片';
      stage[2] = !sharing()
        ? '先允许接收照片。摄像头仍由现场控制。'
        : flow.requested
          ? '已提醒现场回图，收到后会自动更新。'
          : '现场点「拍照回传」，视频中点「截帧回传」。';
      stage[3] = !sharing() ? '允许接收画面' : flow.requested ? '再次提醒回图' : '提醒现场回图';
    } else if (index === 3) {
      stage[0] = '已回图 · 等你确认';
      stage[2] = viewed(proofFor(task))
        ? '核对无误即可完成任务。如需调整，可继续对讲。'
        : '请先看这条任务的照片，再确认结果。';
      stage[3] = viewed(proofFor(task)) ? '确认完成' : '查看回图';
    } else if (index >= 4) {
      stage[0] = '任务已完成';
      stage[2] = pending
        ? '还有 ' + pending + ' 项待处理。'
        : '所有任务已处理。需要开拍时请切到「进度」。';
      stage[3] = pending ? '查看待办' : '发新任务';
    }
  }
  $('steps').hidden = simple;
  $('step-count').hidden = simple;
  const steps = ['下发', '签收', '回传', '核验', s.end];
  $('steps').replaceChildren(
    ...steps.map((name, i) => {
      const step = element('li', i < index ? 'done' : i === index ? 'current' : '');
      const dot = element('b', '', i < index ? '' : String(i + 1));
      if (i < index) dot.append(icon('check'));
      if (i === index) step.setAttribute('aria-current', 'step');
      step.append(dot, element('span', '', name));
      return step;
    }),
  );
  $('step-count').textContent = index === 5 ? '已完成' : '0' + (index + 1) + ' / 05';
  $('step-speaker').textContent = ready ? stage[0] : '实况接入';
  $('quick-title-text').textContent = ready
    ? real() && index === 0 && !task
      ? '把下一项调整发给' + s.worker
      : stage[1]
    : state.token
      ? '等待现场人员上线'
      : '让' + s.worker + '看到下一步';
  $('quick-status').textContent = ready
    ? !online
      ? '现场端离线，已提交的消息需等设备恢复后才能送达。'
      : stage[2]
    : state.token
      ? '在眼镜上点「接入现场」，工作台会自动发现本次通话。'
      : '在视频上点选位置，下达带方位的任务。现场人员签收后，拍照回传供你对照。';
  $('next-label').textContent = state.pending
    ? '处理中…'
    : !ready
      ? state.token
        ? '查看眼镜接入状态'
        : '连接后台'
      : stage[3];
  $('quick-next').disabled =
    state.pending ||
    (index === 1 && real() && !nudgeAllowed) ||
    (real() && !ready && state.connection === 'reconnecting');
  const bind = index === 2 && attachable(task, displayedFrame()) && state.view === 'frame';
  $('quick-edit').hidden = real() ? !bind : index !== 0;
  $('quick-edit').lastChild.textContent = bind ? '关联此照片' : '编辑';
  $('quick-next').hidden = real() && (!ready || (simple && index === 1 && !nudgeAllowed));
  $('step-count').textContent = ready ? $('step-count').textContent : '等待现场';
  if (!ready) $('steps').querySelector('.current')?.classList.remove('current');
  $('quick-edit').disabled = !canAct();
  const hud = $('hud-preview');
  hud.hidden = real() || ![1, 2].includes(index) || state.view !== 'frame' || !sharing() || marking;
  if (!hud.hidden) {
    $('hud-label').textContent = displayDevice() + ' · ' + (index === 1 ? '模拟收件' : '模拟签收');
    $('hud-command').textContent = task.title;
    $('hud-badge').textContent = index === 1 ? '待签收' : '已签收';
  }
}

function openInstruction(title = currentScene().command) {
  stopTour();
  if (!canAct()) return;
  $('instruction').value = real() && !selectedTask() ? '' : title;
  $('instruction').placeholder = '例如 ' + currentScene().command;
  $('instruction-voice').checked =
    !rehearsal && !rtcDetails.micEnabled && state.snapshot?.production.phase !== 'rolling';
  $('instruction-voice').disabled = false;
  $('instruction-note').textContent = rehearsal
    ? '仅下发给本机虚拟眼镜。'
    : !real()
      ? '仅在本地演示，不发送到声网或设备。'
      : '勾选后由声网助手转述，眼镜同时收到文字。静默或拍摄时仅发文字。';
  $('instruction-dialog').showModal();
  $('instruction').focus();
}

async function issueTask(title, voice, generation) {
  let task = selectedTask();
  if (!task || task.status !== 'draft' || task.title !== title) {
    task = await submitTask('create', { title, sceneShot: slate(), requiresPhoto: true }, true);
    if (!task || generation !== state.generation) return;
    flow = { taskId: task.id };
  }
  const sent = await submitTask('send', taskRef(task), true);
  if (!sent || generation !== state.generation) return;
  try {
    const command = await submitCommand(sent.title, { speakToGlasses: voice, taskId: sent.id });
    if (generation === state.generation && command) flow.commandId = command.id;
  } catch (error) {
    if (denied(error)) throw error;
    throw new Error('任务已下发，附加指令未确认。请查看指令回执后决定是否重发。');
  }
}

$('instruction-form').onsubmit = (event) => {
  event.preventDefault();
  const title = $('instruction').value.trim();
  if (!title || !canAct()) return;
  if (/^【画面[^】]+】$/.test(title)) return toast('请补充要执行的动作。', true);
  $('instruction-dialog').close();
  void runAction((g) => issueTask(title, $('instruction-voice').checked, g));
};
$('quick-edit').onclick = () => {
  const task = selectedTask(),
    frame = displayedFrame();
  if (!real()) return openInstruction(task?.title);
  if (!attachable(task, frame) || !viewed(frame)) return toast('请先核对当前照片和任务。', true);
  void runAction(async (g) => {
    await submitTask('attach', { ...taskRef(task), frameId: frame.id }, true);
    if (state.generation === g) toast('已关联所选照片，请核对后再确认。');
  });
};
$('demo-reset').onclick = () => startDemo();
$('auto-mode').onclick = () => runAction(() => submitSetting('mode', { mode: 'auto' }));
$('principle').onclick = () => {
  stopTour();
  $('map-dialog').showModal();
};
$('quick-next').onclick = () => {
  stopTour();
  void advance();
};

async function advance() {
  if (!canAct()) {
    if (state.token && state.connection === 'empty')
      return document.querySelector('[data-diagnostics]').click();
    if (state.token) return;
    return openConnection();
  }
  const step = stepIndex();
  const task = selectedTask();
  if (!step && real()) return openInstruction(task?.title);
  if (real() && !rehearsal && step >= 4) {
    if (list('tasks').some((t) => !['confirmed', 'revoked'].includes(t.status)))
      return showDesk('list');
    flow = {};
    renderMission();
    $('draft').focus();
    return;
  }
  if (step === 5) {
    if (!real()) return startDemo();
    flow = {};
    renderMission();
    return openInstruction();
  }
  await runAction(async (generation) => {
    if (step === 0) return issueTask(task?.title ?? currentScene().command, true, generation);
    if (step === 1 && !real()) return submitTask('acknowledge', taskRef(task), true);
    if (step === 1) {
      const result = await json(sessionPath() + '/reminder', {
        body: taskRef(task),
        signal: state.stream.signal,
      });
      if (generation !== state.generation || state.ended) return;
      state.snapshot.reminded = { ...state.snapshot.reminded, ...result.reminded };
      if (!state.snapshot.lastReminder || state.snapshot.lastReminder.at < result.lastReminder.at)
        state.snapshot.lastReminder = result.lastReminder;
      toast(reminderLabel(state.snapshot.lastReminder));
      return;
    }
    if (step === 2) {
      if (!sharing()) return submitSetting('visual-sharing', { enabled: true });
      if (offerReview(task))
        return submitSetting('production', { action: 'phase', phase: 'ready' });
      flow.requested = true;
      try {
        await submitCommand(
          rehearsal && task?.id === rehearsal.practiceId
            ? '请回传签收画面。'
            : '请拍一张调整后的现场照片。',
          { requestFrame: true },
        );
      } catch (error) {
        if (state.generation === generation) flow.requested = false;
        throw error;
      }
      if (!real() && generation === state.generation) {
        state.feed = 'insights';
        await submitSetting('production', { action: 'phase', phase: 'ready' });
      }
    }
    if (step === 3) {
      const proof = proofFor(task);
      if (!proof) return toast('未收到本任务的回图。', true);
      if (real() && !viewed(proof)) {
        state.frameId = proof.id;
        state.view = 'frame';
        toast('请查看本任务照片后，再确认调整结果。');
        return;
      }
      await submitTask('confirm', { ...taskRef(task), frameId: proof.id }, true);
      if (generation !== state.generation) return;
      state.view = 'frame';
      state.frameId = proof.id;
    }
    if (step === 4) {
      const check = await readiness();
      if (!check) return;
      if (!check.ready) {
        toast('请先确认所有有效任务。', true);
        showDesk('list');
        return;
      }
      await submitSetting('production', { action: 'phase', phase: 'rolling' });
    }
  });
}

$('tour').onclick = () => {
  if (tourTimer) return stopTour();
  startDemo();
  const generation = state.generation;
  $('tour-label').textContent = '停止演示';
  setPressed($('tour'), true);
  const next = async () => {
    if (real() || generation !== state.generation || !tourTimer) return;
    await advance();
    if (generation !== state.generation || !tourTimer) return;
    if (stepIndex() === 5) return stopTour();
    if (stepIndex() === 3 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const start = performance.now();
      const base = Number($('wipe').value);
      const swipe = (now) => {
        if (!tourTimer || state.generation !== generation || state.view !== 'compare') return;
        const t = Math.min(1, (now - start) / 4950);
        $('wipe').value = base + (92 - base) * Math.sin(2 * Math.PI * t);
        $('wipe').dispatchEvent(new Event('input'));
        if (t < 1) requestAnimationFrame(swipe);
      };
      requestAnimationFrame(swipe);
    }
    tourTimer = setTimeout(next, stepIndex() === 3 ? 5600 : 3400);
  };
  tourTimer = setTimeout(next, 1600);
};
document.addEventListener(
  'pointerdown',
  (event) => {
    if (tourTimer && !event.target.closest('#tour')) stopTour();
  },
  true,
);
document.addEventListener(
  'click',
  (event) => {
    if (tourTimer && !event.target.closest('#tour')) stopTour();
  },
  true,
);

document.querySelectorAll('[data-scenario]').forEach((button) => {
  button.onclick = () => {
    const scenario = button.dataset.scenario;
    if (scenario === selectedScene()) return;
    if (!real()) return startDemo(scenario);
    if (!attached() || state.ended) {
      requestedScene = scenario;
      state.scene = scenario;
      showDesk('work');
      render();
      return;
    }
    void runAction(async (generation) => {
      await submitSetting('production', { action: 'scenario', scenario });
      if (generation !== state.generation) return;
      if (state.snapshot?.production?.scenario !== scenario)
        throw new Error('当前后端不支持切换场景，请重启新版服务。');
      resetFlow();
      toast('已切换工作流程和助手角色，原会话中的任务、照片仍保留。');
    });
  };
});

// Load the comparison image through the same authenticated path as the main frame.
let comparison;
let marking = false;
let pin;
function stopCompare() {
  comparison?.controller.abort();
  if (comparison?.objectUrl) URL.revokeObjectURL(comparison.objectUrl);
  comparison = null;
  $('prior-image').removeAttribute('src');
  $('comparison').classList.remove('flipped');
  $('comparison').hidden = true;
}

async function compare(prior) {
  const key = frameKey(prior);
  if (comparison?.key === key) return;
  stopCompare();
  setWipe();
  const handle = { key, controller: new AbortController() };
  comparison = handle;
  try {
    let src = prior.imageUrl ?? prior.url;
    if (real()) {
      const url = new URL(src, location.origin);
      if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) throw new Error();
      const response = await request(url, { signal: handle.controller.signal });
      const blob = await response.blob();
      if (handle !== comparison) return;
      handle.objectUrl = src = URL.createObjectURL(blob);
    }
    const image = $('prior-image');
    image.dataset.demo = String(!real());
    image.dataset.after = String(!!prior.after);
    image.src = src;
    await image.decode();
    if (handle === comparison) $('comparison').hidden = false;
  } catch {
    if (handle !== comparison) return;
    state.view = 'frame';
    renderViewport();
    toast('无法显示上一帧，请重新选择。', true);
  }
}

function stopMarking() {
  marking = false;
  pin = null;
  $('mark-surface').hidden = true;
  $('frame-pin').hidden = true;
}

function renderFrameTools(frame, prior) {
  if (state.view === 'compare' && !prior) state.view = 'frame';
  const comparing = state.view === 'compare';
  setPressed($('frame-view'), state.view === 'frame');
  setPressed($('compare-view'), comparing);
  $('compare-view').disabled = !prior;
  $('compare-view').title = prior ? '与上一张照片对照' : '收到第二张照片后可用';
  $('frame-overlay').classList.toggle('comparing', comparing);
  if (comparing) void compare(prior);
  else if (comparison) stopCompare();
  if (!frame || state.view !== 'frame' || (pin && pin.id !== frame.id)) stopMarking();
  $('mark').disabled = !frame || !canAct() || state.view !== 'frame';
  $('mark-label').textContent = marking ? '取消标记' : '标记位置';
  setPressed($('mark'), marking);
  $('mark-surface').hidden = !marking;
  $('frame-slate').textContent =
    real() && frame && !sameScene(frame) ? '历史画面 · 非本场' : slate();
  const highlight = pin?.coords ?? frame?.highlight;
  const reticle = $('frame-pin');
  reticle.hidden = !highlight || comparing;
  if (highlight) {
    const [x, y, w, h] = highlight;
    Object.assign(reticle.style, { left: x + '%', top: y + '%', width: w + '%', height: h + '%' });
    reticle.classList.toggle('right-edge', x > 82);
    reticle.classList.toggle('low-label', y - h / 2 < 18);
    reticle.classList.toggle('after', !!frame.after);
    $('pin-text').textContent = pin?.description ?? frame.note;
  }
  const insight = frame && list('insights').findLast((item) => item.frameId === frame.id);
  const note = insight?.summary ?? insight?.text;
  $('observation-text').textContent = !sharing()
    ? '共享关闭，通话和文字仍可使用。'
    : comparing
      ? '拖动分界线，对照两次回传。' + (note || '')
      : marking
        ? '点击画面中的位置，生成带方位的文字指令。'
        : note ||
          (rehearsal
            ? '本机未启用云端视觉分析，请负责人核对回图。'
            : state.snapshot?.aiMode === 'paused'
              ? 'AI 已暂停，未分析新画面。'
              : '等待本帧的视觉分析，最终结果由负责人核验。');
}

function setWipe() {
  const key = selectedScene();
  $('comparison').classList.toggle('flipped', !real() && key === 'film');
  $('wipe').value = !real() && key !== 'film' ? 66 : 50;
  $('wipe').dispatchEvent(new Event('input'));
}
$('wipe').oninput = () => $('comparison').style.setProperty('--wipe', $('wipe').value + '%');
$('compare-view').onclick = () => {
  if (state.view !== 'compare') {
    state.view = 'compare';
    // Reveal the changed area of both photos on the first comparison.
    setWipe();
  } else state.view = 'frame';
  renderViewport();
};
$('mark').onclick = () => {
  if (marking) stopMarking();
  else marking = true;
  renderViewport();
  if (marking) $('mark-surface').focus();
};

function locate(x, y, done) {
  if (!marking) return;
  const image = $('frame-image');
  if (image.dataset.ready !== 'true') return;
  const { width, height } = image.getBoundingClientRect();
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const w = real() ? scale * image.naturalWidth : width;
  const h = real() ? scale * image.naturalHeight : height;
  const px = (x * width - (width - w) / 2) / w;
  const py = (y * height - (height - h) / 2) / h;
  if (px < 0 || px > 1 || py < 0 || py > 1) return toast('请标记照片内的位置。');
  const description = [
    ['左上方', '上方', '右上方'],
    ['左侧', '中央', '右侧'],
    ['左下方', '下方', '右下方'],
  ][Math.min(2, Math.floor(py * 3))][Math.min(2, Math.floor(px * 3))];
  const frame =
    list('frames').find((item) => frameKey(item) === state.frameId) ?? framesByTime().at(-1);
  pin = { id: frame.id, coords: [x * 100, y * 100, 7, 12], description };
  if (done) {
    marking = false;
    const draft = $('command-text');
    draft.value = (
      '【画面' +
      description +
      '】' +
      draft.value.replace(/^【画面[^】]+】/, '')
    ).slice(0, 500);
    state.feed = 'commands';
    showDesk('log');
    draft.focus({ preventScroll: true });
  }
  renderViewport();
}
$('mark-surface').onclick = (event) => {
  if (!event.detail) return;
  const rect = event.currentTarget.getBoundingClientRect();
  locate((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, true);
};
$('mark-surface').onkeydown = (event) => {
  const { key } = event;
  if (key === 'Escape') return $('mark').click();
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(key)) return;
  event.preventDefault();
  const [x, y] = pin?.coords ?? [50, 50];
  locate(
    (x + (key === 'ArrowRight' ? 4 : key === 'ArrowLeft' ? -4 : 0)) / 100,
    (y + (key === 'ArrowDown' ? 4 : key === 'ArrowUp' ? -4 : 0)) / 100,
    key === 'Enter',
  );
};

function renderMetrics() {
  const grades = ['—', '优', '良', '一般', '较差', '很差', '断开'];
  $('quality').textContent =
    '上行 ' + grades[metrics.uplink ?? 0] + '  ·  下行 ' + grades[metrics.downlink ?? 0];
  $('rtt').textContent =
    (rehearsal ? '本机往返 ' : '节点往返 ') + (metrics.rttMs == null ? '—' : metrics.rttMs + ' ms');
  $('members').textContent = '频道成员 ' + (metrics.userCount ?? '—');
  for (const side of ['local', 'remote']) {
    const level = side === 'remote' ? metrics.fieldLevel : metrics.localLevel;
    const rail = $(side + '-level');
    rail.style.setProperty('--volume', (level ?? 0) + '%');
    rail.title =
      (side === 'local' ? '本端' : '远端') + '音量 ' + (level == null ? '暂无采样' : level + '%');
    rail.classList.toggle('speaking', level != null && level > 4);
  }
}

function renderVoicePanel(connected, busy, canJoin) {
  const demo = !real();
  $('owner').textContent = currentScene().role;
  $('device').textContent = state.snapshot ? displayDevice() : '现场端';
  drawIcon($('device-icon'), isPhone() ? 'phone' : 'glasses');
  $('network-stats').hidden = !connected;
  $('rtc-open').textContent = demo
    ? '通话示意  ↗'
    : labelFor(state.rtc) === '未加入'
      ? '加入频道'
      : connected
        ? '已加入'
        : busy
          ? labelFor(state.rtc)
          : '重新加入';
  $('rtc-open').disabled = !demo && (!canJoin || busy || connected || !rtcAvailable);
  $('rtc-toolbar').hidden = !connected && !busy;
  document.querySelector('.topology').dataset.state = demo
    ? 'demo'
    : connected
      ? 'connected'
      : 'idle';
  $('voice-note').textContent = demo
    ? '声网 RTC 传递双方语音与指令播报 · 当前为模拟'
    : state.rtcError ||
      (relayInfo.bridge === 'published' && '眼镜视频已转推到当前声网频道，停止共享即结束。') ||
      (!connected
        ? canJoin
          ? '加入后即可收听，电脑麦克风默认关闭。'
          : '接入后可双向对讲，电脑默认不开麦。'
        : rtcDetails.autoplayBlocked
          ? '浏览器拦截音频，请点「播放音频」。'
          : rtcDetails.audioUids?.length
            ? '已订阅 ' + rtcDetails.audioUids.length + ' 路远端音频。'
            : '已加入频道，等待远端发布音频。');
  if (
    connected &&
    !rehearsal &&
    !isPhone() &&
    !rtcDetails.autoplayBlocked &&
    !state.rtcError &&
    rtcDetails.audioUids?.includes(state.snapshot?.agentUid) &&
    rtcDetails.audioUids.includes(state.snapshot?.rtcUid) &&
    !relayInfo.bridge
  ) {
    $('voice-note').textContent = $('agent-monitor').checked
      ? '正在播放现场和助手语音，建议戴耳机。'
      : '只听现场。助手在眼镜端播放，可在连接详情开启监听。';
  }
  if (connected && rtcDetails.micEnabled && !state.rtcError && !rehearsal) {
    const now = Date.now();
    const uplink = !(now - metrics.micSoundAt < 4500)
      ? '电脑未测到说话声'
      : now - metrics.micPacketAt < 4500
        ? '电脑有声 · 已发包'
        : '有声 · 等待上行数据';
    const down = !(now - state.snapshot?.playbackAt < 7500)
      ? '等待眼镜回执'
      : state.snapshot.playback === 'muted'
        ? '眼镜静音或暂停'
        : state.snapshot.playback === 'sound'
          ? '眼镜下行有声（含 AI）'
          : '眼镜下行未测到声音';
    $('voice-note').textContent = metrics.talk
      ? (now - metrics.talkSent < 3000 ? '导演对讲 · 已送出' : '导演对讲 · 等待上行') +
        (now - state.snapshot?.heardDirectorAt < 7000 ? ' · 眼镜已排入播放' : ' · 等待眼镜回执')
      : uplink + ' · ' + down;
  }
  if (rehearsal)
    $('voice-note').textContent =
      state.rtcError ||
      (rtcDetails.peerConnected
        ? '本机直连 · 请戴耳机，开麦和播放需分别授权。'
        : '两个浏览器端建立连接后，可开麦对讲。');
  $('voice-note').classList.toggle('warn', Boolean(state.rtcError || rtcDetails.autoplayBlocked));
  if (connected && rtcDetails.tokenStatus === 'expiring') {
    $('voice-note').textContent = '频道凭证续期中，若持续失败请重新加入。';
    $('voice-note').classList.add('warn');
  }
  renderMetrics();
}
$('rtc-open').onclick = () => (real() ? joinRtc() : $('principle').click());

let inviteRequest;
async function openPair() {
  if (!real() || !state.token) return;
  if ($('pair-dialog').open) return;
  $('pair-dialog').showModal();
  $('pair-instruction').textContent = '手机会建立独立会话，不影响眼镜通话。';
  $('pair-link').hidden = $('pair-copy').hidden = true;
  $('pair-code').textContent = '生成中…';
  $('pair-status').textContent = '';
  const controller = new AbortController();
  inviteRequest = controller;
  try {
    const invite = await json('/field/invite', {
      body: { scenario: selectedScene() },
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const link = new URL('./field.html', location.href);
    const lan =
      local && invite.fieldOrigin ? new URL('/scenesync/field.html', invite.fieldOrigin) : null;
    if (invite.qr && lan?.protocol === 'https:' && invite.qr.startsWith('data:image/gif;base64,')) {
      $('pair-qr').src = invite.qr;
      $('pair-qr').hidden = false;
      $('pair-instruction').textContent = '用手机相机扫码，再点「加入现场」。';
    }
    $('pair-address').hidden = !lan;
    if (lan) $('pair-address').textContent = lan.href;
    if (lan && lan.protocol === 'https:') lan.hash = 'pair=' + invite.code;
    link.hash = 'pair=' + invite.code;
    $('pair-link').href = link.href;
    $('pair-link').textContent = local ? '本机打开现场端' : '打开现场端';
    $('pair-copy').hidden = local && !lan;
    $('pair-copy').dataset.link = lan?.href || link.href;
    $('pair-link').hidden = false;
    $('pair-code').textContent = invite.code.slice(0, 5) + ' ' + invite.code.slice(5);
    $('pair-status').textContent =
      '一次有效，' +
      clock(invite.expiresAt) +
      ' 过期。' +
      (local
        ? lan
          ? lan.host.endsWith('.ngrok-free.dev')
            ? '手机可用移动数据。先核对终端显示的域名。'
            : '手机需与电脑同网，并信任本地证书。也可直接在本机双窗口演示。'
          : '手机请用同一服务的可信 HTTPS 地址打开 /scenesync/field.html。'
        : '仅与现场人员分享。手机开麦需要可信 HTTPS。');
    if (attached()) void watchPhones(state.stream.signal, invite.expiresAt);
  } catch (error) {
    if (controller.signal.aborted) return;
    $('pair-code').textContent = '暂不可用';
    $('pair-status').textContent = error.message;
  }
}
async function watchPhones(signal, expiresAt) {
  const previous = new Set(state.sessions.map((x) => x.sessionId));
  while (!signal.aborted && attached() && Date.now() < expiresAt) {
    await retryDelay(2500, signal);
    if (signal.aborted) break;
    try {
      const sessions = sessionList(await json('/sessions', { signal }));
      if (signal.aborted) return;
      if (sessions.some((x) => x.fieldDevice === 'phone' && !previous.has(x.sessionId))) {
        state.sessions = sessions;
        renderHeader();
        if ($('pair-dialog').open) $('pair-dialog').close();
        toast('有新手机接入，请在会话列表中选择。');
        return;
      }
    } catch {
      if (signal.aborted) break;
    }
  }
}

$('pair-open').onclick = openPair;
$('pair-dialog').onclose = () => {
  inviteRequest?.abort();
  $('pair-qr').hidden = true;
  $('pair-qr').removeAttribute('src');
  $('pair-code').textContent = '';
  $('pair-code').textContent = '';
  $('pair-link').removeAttribute('href');
  delete $('pair-copy').dataset.link;
  $('pair-address').hidden = true;
};
$('pair-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('pair-copy').dataset.link);
    $('pair-status').textContent = '已复制，仅与本次接入的现场人员分享。';
  } catch {
    $('pair-status').textContent = '请手动输入配对码。';
  }
};

$('report').onclick = () => {
  if (!state.snapshot) return;
  const scene = currentScene();
  const tasks = list('tasks').filter((t) => t.status !== 'revoked');
  const rows = [
    'SceneSync · ' +
      (rehearsal ? '本机联演记录 · 未连接声网云端' : real() ? '现场记录' : '模拟演示记录'),
    ...(state.snapshot.lastLookup
      ? [
          '最近查询  ' +
            (lookupReceipt(state.snapshot.lastLookup) || clock(state.snapshot.lastLookup.at)),
        ]
      : []),
    new Date().toLocaleString('zh-CN') + ' · ' + scene.progress + ' · ' + slate(),
    '阶段 ' +
      scene.phases[phaseKeys.indexOf(state.snapshot.production?.phase)] +
      '  /  助手应用模式 ' +
      labelFor(state.snapshot.aiModeApplied),
    '',
    '任务  ' +
      tasks.filter((t) => t.status === 'confirmed').length +
      ' / ' +
      tasks.length +
      ' 已确认',
    ...list('tasks').map((t) => {
      const proof = sharing() && t.frameId && list('frames').find((f) => f.id === t.frameId);
      return [
        clock(timestamp(t)),
        labelFor(t.status),
        t.sceneShot,
        t.title,
        ...(t.sentAt
          ? taskReceipts(t)
              .filter(([, at]) => at)
              .map(([label, at]) => label + ' ' + clock(at))
          : [proof && '核验照片回传于 ' + clock(timestamp(proof))]),
      ]
        .filter(Boolean)
        .join('  ');
    }),
    '',
    '指令与送达回执',
    ...list('commands').map((c) =>
      [clock(timestamp(c)), labelFor(c.status), c.text, speech.get(c.id)]
        .filter(Boolean)
        .join('  '),
    ),
    '',
    '照片回传  ' + (sharing() ? list('frames').length + ' 张' : '共享已关闭'),
    '不含照片、对话转写或接入凭据。签收由现场端完成，最终确认由负责人操作。',
  ];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([rows.join('\n')], { type: 'text/plain;charset=utf-8' }),
  );
  link.download = 'SceneSync-' + (real() ? '现场' : '模拟') + '-' + Date.now() + '.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

fitDesk();
render();
// Legacy private links sign in once without saving the bearer in browser storage.
const carried = !standalone && /(?:^|[#&])t=([A-Za-z0-9_-]{16,200})/.exec(location.hash);
if (carried) history.replaceState(null, '', location.pathname + location.search);
if (rehearsal) {
  document.title = 'SceneSync · 本机联演工作台';
  $('token').value = rehearsal.token;
  $('connection-form').requestSubmit();
  for (const key of ['draft-voice', 'command-speak', 'instruction-voice']) {
    const checkbox = $(key);
    checkbox.closest('label')?.setAttribute('hidden', '');
    checkbox.checked = false;
  }
  for (const el of document.querySelectorAll(
    '.voice-heading h2,.control-heading h3 span,#signal-strip span,#path-audio span,#path-agent span',
  )) {
    for (const text of el.childNodes)
      if (text.nodeType === 3)
        text.textContent = text.textContent
          .replace('声网 RTC', '本机 WebRTC')
          .replace(/(?:声网 )?ConvoAI/, '模拟助手');
  }
} else if (localPass && !standalone) {
  // Never store a launcher credential. The one-time exchange is only available
  // at the precise loopback listener that opened this tab.
  const attempt = state.generation;
  void (async () => {
    try {
      const reply = await fetch(API + '/local-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: localPass }),
        referrerPolicy: 'same-origin',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5500),
      });
      if (!reply.ok) throw new Error();
      const { token } = await reply.json();
      if (!token || typeof token !== 'string') throw new Error();
      if (attempt !== state.generation || $('connection-dialog').open) return;
      $('token').value = token;
      $('connection-form').requestSubmit();
    } catch {
      if (attempt === state.generation) toast('自动连接已失效，请再开一次启动器或手动连接。', true);
    }
  })();
} else if (carried) {
  $('token').value = carried[1];
  $('connection-form').requestSubmit();
} else if (!standalone && localDirector) {
  let saved;
  try {
    saved = localStorage.getItem('scenesync.director');
  } catch {
    /* Storage disabled. */
  }
  if (saved) {
    changeSource('real');
    $('token').value = saved;
    $('connection-form').requestSubmit();
  }
}

// A direct walkthrough link never enters the provisioned live session.
if (!real() && params.has('tour')) $('tour').click();
if (params.has('diagram')) $('principle').click();
else if (params.has('diagnostics')) document.querySelector('[data-diagnostics]').click();

window.addEventListener('pagehide', () => {
  if (real()) {
    state.ended = true;
    state.stream?.abort();
    endRelay();
    void leaveRtc();
  }
});
window.addEventListener('pageshow', (event) => {
  if (real() && event.persisted) location.reload();
});
