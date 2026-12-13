import { createFieldRtc } from './rehearsal-rtc.js';
import { mountHud } from '/ink/hud.js';
const $ = (id) => document.getElementById(id);
const desk = $('desk');
let room,
  field,
  hud,
  scene,
  photo,
  askId = 0,
  noticeTimer,
  connected = false,
  closed = false,
  ready = false;
const url = () => '/api/scenesync/sessions/' + room.id;
const params = new URLSearchParams(location.search);
const stage = params.has('stage');
const startedEmpty = stage || params.has('empty');
const practice = !startedEmpty && !params.has('cup');
const full = practice && params.has('full');
$('full').textContent = full ? '快速练习' : '完整排练';
const casting = () => field?.getState().cameraSource === 'visor';
let answerKey,
  practiceId,
  answerVisible = false;
let initialCast = practice;
for (const id of ['screen', 'camera', 'choose', 'capture']) $(id).hidden = practice;
$('cast').hidden = !practice;
if (practice) $('media-title').textContent = '眼镜投屏 · 仅本机';
$('exercise').textContent = practice ? '蓝杯实操' : '免相机练习';
const current = () =>
  scene?.tasks?.filter(
    (t) =>
      t.sceneRevision === scene.sceneRevision && t.status !== 'revoked' && t.status !== 'draft',
  ) || [];
const pending = () =>
  current()
    .filter((t) => t.status === 'sent')
    .sort((a, b) => a.updatedAt - b.updatedAt);
const signed = () => current().filter((t) => t.status === 'acknowledged' && t.requiresPhoto);
const hasProof = (t) =>
  scene.frames?.some((f) => f.taskId === t.id && f.taskRevision === t.revision);
const permitted = () => !closed && connected && scene?.visualSharing === true;
function note(message) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  $('notice').hidden = !message;
  if (message)
    noticeTimer = setTimeout(() => {
      $('notice').hidden = true;
    }, 4600);
}
function errorMessage(error) {
  note(error?.message || '操作未完成，请稍后重试。');
}
const act = (fn) => () => Promise.resolve().then(fn).catch(errorMessage);
async function request(path, body, query = false) {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(room &&
        (query ? { 'X-SceneSync-Key': room.token } : { Authorization: 'Bearer ' + room.token })),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
    cache: 'no-store',
    redirect: 'error',
  });
  const value = await response.json();
  if (!response.ok)
    throw new Error(
      {
        AGENT_QUIET: '助手已暂停。',
        VISUAL_SHARING_DISABLED: '工作台已关闭共享。',
        TASK_REVISION_CONFLICT: '任务已更新，请重新选择。',
        SCENE_CHANGED: '场次已变化，请重新选择。',
      }[value.error] || '联演请求失败，请重新联演。',
    );
  return value;
}
function setLight(id, on, text) {
  $(id).classList.toggle('on', on);
  $(id).textContent = text;
}
function showHud(value) {
  document.body.classList.toggle('hud', value);
  $('hud-tab').setAttribute('aria-pressed', String(value));
  $('desk-tab').setAttribute('aria-pressed', String(!value));
}
$('hud-tab').onclick = () => showHud(true);
$('desk-tab').onclick = () => showHud(false);
showHud(true);
function director(id) {
  const button = desk.contentDocument?.getElementById(id);
  if (!button || button.disabled) return note('请等待工作台同步。');
  showHud(false);
  button.click();
}
function step(n, title, text, label, click) {
  $('counter').textContent = n ? n + ' / 4' : '';
  $('step-title').textContent = title;
  $('step-text').textContent = text;
  $('step').hidden = !label;
  $('step').textContent = label || '';
  $('step').onclick = click ?? null;
}
function guide() {
  const online = connected && scene?.glassesOnline;
  if (ready) setLight('hud-state', online, online ? 'Ink 已接入' : '等待设备回执');
  const t = pending()[0],
    proof = signed().find((item) => !hasProof(item));
  if (!connected) return step(0, '等待工作台', '正在连接本机服务。');
  if (!online) return step(0, '等待眼镜', '正在接入任务服务，请保持页面打开。');
  const jump = () => {
    showHud(false);
    desk.contentDocument.querySelector('[data-desk="work"]')?.click();
  };
  if (t)
    return step(
      1,
      '镜腿点按一次，签收任务',
      '看眼镜下方的绿色箭头。指向「签收」时点按，左右滑动可以换选项。',
    );
  if (!current().length && full)
    return step(
      0,
      '先点选画面中的位置',
      '点「指点现场」，再点画面右上角，输入「核对连接状态并回图」并下发。',
      matchMedia('(max-width:1130px)').matches ? '打开协作 →' : '',
      jump,
    );
  if (!current().length)
    return step(1, '从工作台下发任务', '选择一个常用任务，或自己写一条。', '打开协作 →', jump);
  if (proof) {
    if (!scene.visualSharing)
      return step(2, '开启回图权限', '工作台已关闭画面共享。', '允许接收画面 →', () =>
        director('visual-sharing'),
      );
    if (practice && !casting())
      return step(2, '投送眼镜画面', '投屏只会显示虚拟眼镜内容。', '恢复投屏 →', () =>
        $('cast').click(),
      );
    if (proof.id === practiceId) {
      if (scene.production.phase !== 'ready')
        return step(
          2,
          '已签收，等负责人核验',
          '可直接点按「截屏回传」。想体验缺图提醒，先在工作台点「进入核验」。',
        );
      return step(
        3,
        '镜腿再点按，回传截图',
        '选中「截屏回传」后点按。真机上对应「拍照回传」，拍摄眼前实物。',
      );
    }
    return step(
      3,
      '在眼镜上回传画面',
      practice
        ? '在镜腿选「截屏回传」并点按。'
        : '打开视频后，在镜腿选「拍照回传」并点按。真机提示停视频时先停再拍。',
    );
  }
  if (signed().length)
    return step(
      4,
      '已回传，等待负责人确认',
      '眼镜端操作已完成。负责人在工作台查看本次回图，确认调整结果。',
      matchMedia('(max-width:1130px)').matches ? '切到工作台 →' : '',
      jump,
    );
  if (current().some((t) => t.status === 'acknowledged'))
    return step(4, '确认任务', '请负责人在工作台清单中核对结果。', '回到工作台 →', jump);
  step(4, '本次任务已确认', '已完成下发、签收、回传和人工核验。可以继续下发或重新联演。');
}
function observe(snapshot, status) {
  if (closed || snapshot?.sessionId !== room.id) return;
  scene = snapshot;
  if (
    full &&
    pending().length &&
    !current().some((t) => t.id === practiceId && t.status !== 'confirmed')
  ) {
    practiceId = pending()[0].id;
    desk.sceneRehearsal.practiceId = practiceId;
  }
  connected = status === 'live';
  // The director mutates snapshots in place, so retain an independent version key.
  const key = JSON.stringify([
    connected,
    scene.sceneRevision,
    scene.visualSharing,
    scene.aiMode === 'paused',
    current().map((t) => [t.id, t.revision, t.status, hasProof(t)]),
  ]);
  if (answerKey && key !== answerKey) {
    ++askId;
    if (answerVisible) $('answer').textContent = '任务状态有变化，可重新查单。';
    hud?.clearAnswer();
  }
  answerKey = key;
  if (!permitted()) {
    if (
      field?.getState().cameraStatus === 'published' ||
      field?.getState().cameraStatus === 'starting'
    )
      void field.setCameraEnabled(false);
    $('confirm').close();
    photo = null;
  }
  if (!connected && field?.getState().micEnabled) void field.setMicEnabled(false);
  guide();
  renderMedia();
}
function renderMedia() {
  const media = field?.getState() ?? {};
  const active = media.cameraStatus === 'published';
  const busy = media.cameraStatus === 'starting';
  const usable = media.peerConnected && permitted();
  // Mirror the simulator's own canvas once. Never open a device or start
  // sharing again after a user stop, consent change or reconnection.
  if (initialCast && ready && usable && media.cameraStatus === 'off') {
    initialCast = false;
    void field.setCameraEnabled(true, 'visor').catch(errorMessage);
    return;
  }
  $('cast').disabled = busy || !practice || !usable || (active && !casting()) || !ready;
  $('cast').textContent = active && casting() ? '停止投屏' : '投眼镜屏';
  $('capture').textContent = active && casting() ? '截屏回传' : '拍照回传';
  $('camera').disabled = busy || !usable || (active && media.cameraSource !== 'camera');
  $('screen').disabled = busy || !usable || (active && media.cameraSource !== 'screen');
  $('choose').disabled = !permitted();
  $('mic').disabled = $('play').disabled = !connected || !media.peerConnected;
  $('capture').disabled = !active || !usable;
  $('camera').textContent = active && media.cameraSource === 'camera' ? '关闭相机' : '摄像头';
  $('screen').textContent = active && media.cameraSource === 'screen' ? '停止共享' : '共享窗口';
  $('mic').textContent = media.micEnabled ? '关麦' : '开麦';
  $('play').textContent = media.playbackEnabled ? '静音' : '收听';
  for (const [key, v] of Object.entries({
    mic: media.micEnabled,
    play: media.playbackEnabled,
    cast: active && casting(),
    screen: active && media.cameraSource === 'screen',
    camera: active && media.cameraSource === 'camera',
  }))
    $(key).setAttribute('aria-pressed', String(!!v));
  setLight(
    'media-state',
    !!media.peerConnected,
    media.peerConnected ? 'WebRTC 已连接' : '等待本机对端',
  );
  $('help').textContent = !permitted()
    ? '需在工作台打开「共享画面」。'
    : active
      ? casting()
        ? '只传眼镜屏幕，不开启摄像头或桌面共享。'
        : '用镜腿选择「拍照回传」，抓取当前画面。'
      : practice
        ? '免相机练习只投送虚拟眼镜。'
        : '仅采集你开启的设备。同机对讲请戴耳机。';
  for (const name of ['next', 'count']) $(name).disabled = !connected || scene?.aiMode === 'paused';
}
function key(name) {
  if (!ready || !hud) return note('眼镜正在连接。');
  if (name === 'tap') hud.tap();
  else hud.swipe(name);
}
for (const name of ['tap', 'left', 'right']) $(name).onclick = () => key(name);
document.addEventListener('keydown', (ev) => {
  if (stage || $('confirm').open || ev.repeat || ev.target.closest('input,button')) return;
  const which = { Enter: 'tap', ArrowLeft: 'left', ArrowRight: 'right' }[ev.key];
  if (which) {
    ev.preventDefault();
    key(which);
  }
});
async function ask(count) {
  const seq = ++askId;
  const result = await request(
    '/api/scenesync/assistant/' + room.id,
    { name: 'getSceneTasks', page: 1 },
    true,
  );
  if (closed || seq !== askId) return;
  const first = result.待办[0];
  const text = count
    ? !result.待签收 && !result.已签收待核验 && result.已确认
      ? '已确认 ' + result.已确认 + ' 项，没有待办。'
      : '还有 ' + result.待签收 + ' 项未签收，' + result.已签收待核验 + ' 项等核验。'
    : first
      ? first.回传要求 === '待拍照回传'
        ? '已签收，还缺回图。' + first.内容
        : first.状态 + ' · ' + first.内容 + '。' + (first.回传要求 === '无' ? '' : first.回传要求)
      : '没有已下发的待办。';
  $('answer').textContent = text;
  answerVisible = true;
  // Preserve the full response on the desk. The one-line task overlay already
  // shows the title and direction, so use the remaining space for the next action.
  const brief = count
    ? result.待签收 + ' 待签收 · ' + result.已签收待核验 + ' 待核验'
    : first?.回传要求 === '待拍照回传'
      ? '已签收，还缺一张回图'
      : first?.回传要求 === '签收后回传照片'
        ? '请先签收，再回传照片'
        : first?.回传要求 === '无'
          ? first.状态
          : first?.回传要求;
  hud?.caption(text.length > 17 ? brief || text : text);
}
$('next').onclick = act(() => ask(false));
$('count').onclick = act(() => ask(true));
$('mic').onclick = act(() => field.setMicEnabled(!field.getState().micEnabled));
$('play').onclick = act(() => field.setPlaybackEnabled(!field.getState().playbackEnabled));
for (const source of ['camera', 'screen', 'cast'])
  $(source).onclick = act(() =>
    field.setCameraEnabled(
      field.getState().cameraStatus === 'off',
      source === 'camera' ? 'user' : source === 'cast' ? 'visor' : 'screen',
    ),
  );

function selectedProof() {
  const tasks = signed(),
    without = tasks.filter((t) => !hasProof(t));
  if (without.length > 1 || (!without.length && tasks.length > 1))
    throw new Error('多项待核验，请在眼镜选中任务后拍照。');
  const task = without[0] || tasks[0];
  if (!task && pending().length) throw new Error('请先在眼镜上签收任务。');
  return { sceneRevision: scene.sceneRevision, task };
}
function preview(context, data, visor = false) {
  $('preview-title').textContent = visor ? '回传眼镜屏幕截图' : '确认回传照片';
  if (!permitted()) return note('工作台已关闭共享。');
  photo = { context, data, visor };
  $('preview').src = data;
  $('match').textContent = context.task
    ? '照片将关联「' + context.task.title + '」'
    : '普通照片，不作为任务回图。';
  $('confirm').showModal();
}
$('capture').onclick = act(async () => {
  const visor = casting();
  preview(selectedProof(), await field.captureFrame(), visor);
});
let chooseContext;
$('choose').onclick = act(() => {
  chooseContext = selectedProof();
  $('photo').value = '';
  $('photo').click();
});
$('photo').onchange = act(async () => {
  const file = $('photo').files[0];
  if (!file) return;
  const context = chooseContext;
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    preview(context, canvas.toDataURL('image/jpeg', 0.86));
  } finally {
    bitmap.close();
  }
});
$('confirm').onclose = () => {
  photo = null;
  $('preview').removeAttribute('src');
};
$('cancel').onclick = () => $('confirm').close();
$('send').onclick = act(async () => {
  if (!permitted() || !photo) return;
  const {
    context: { sceneRevision, task },
    data,
    visor,
  } = photo;
  $('send').disabled = true;
  try {
    await request(url() + '/frames', {
      sceneRevision,
      trigger: visor ? 'ink_screen' : 'glasses_manual',
      imageDataUrl: data,
      ...(task && { taskId: task.id, taskRevision: task.revision }),
    });
    $('confirm').close();
    showHud(false);
  } catch (err) {
    $('match').textContent = err.message;
  } finally {
    $('send').disabled = false;
  }
});

async function stop() {
  if (closed) return;
  closed = true;
  connected = false;
  ready = false;
  hud?.destroy();
  void field?.leave();
  if (stage) document.dispatchEvent(new Event('stage-stop'));
  if (room)
    await fetch('/lab/room', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + room.token },
      keepalive: true,
    }).catch(() => {});
}
window.addEventListener('pagehide', () => void stop());
for (const btn of ['full', 'exercise', 'empty', 'reset'])
  $(btn).onclick = async () => {
    await stop();
    if (btn === 'reset' || (btn === 'empty' && startedEmpty)) location.reload();
    else if (btn === 'full') location.replace(full ? '/' : '/?full=1');
    else location.replace(btn === 'empty' ? '/?empty=1' : practice ? '/?cup=1' : '/');
  };
function hudError(err) {
  $('loading').hidden = false;
  $('loading').textContent =
    err?.message || (stage ? '眼镜已退出，请刷新重新排练。' : '眼镜已退出，点击「重新联演」。');
  setLight('hud-state', false, '未接入');
}
async function boot() {
  const slate = stage
    ? (await import('./rehearsal-stage.js')).mountStage({
        desk,
        key,
        ask: act(() => ask(!pending().length && !signed().length)),
      })
    : null;
  room = await request('/lab/room', {});
  await request(url() + '/visual-sharing', { enabled: true });
  if (!startedEmpty && !full) {
    const { task } = await request(url() + '/tasks', {
      action: 'create',
      task: { title: practice ? '回传眼镜签收画面' : '蓝杯移到白纸右侧', requiresPhoto: true },
    });
    const { task: sent } = await request(url() + '/tasks', {
      action: 'send',
      task: { id: task.id, revision: task.revision },
    });
    if (practice) practiceId = sent.id;
    await request(url() + '/commands', { taskId: sent.id, text: sent.title });
  }
  field = createFieldRtc({
    cameraTarget: $('local'),
    visorCanvas: slate || $('visor'),
    canPublishCamera: permitted,
    onState: (state) => {
      if (state.cameraStatus === 'off') hud?.videoStopped?.();
      guide();
      renderMedia();
    },
  });
  renderMedia();
  await field.join({ channel: room.id, uid: 'visor' }).catch(errorMessage);
  desk.sceneRehearsal = { token: room.token, observe, practiceId };
  desk.src = '/scenesync/';
  hud = await mountHud({
    canvas: $('visor'),
    screenOnly: practice,
    slateOnly: stage,
    sessionId: room.id,
    token: room.token,
    onVideo: async (enabled) => {
      if (enabled && field.getState().cameraStatus === 'published') return;
      if (enabled && !permitted()) throw new Error('尚未允许共享。');
      await field.setCameraEnabled(enabled, stage || practice ? 'visor' : 'user').catch((e) => {
        errorMessage(e);
        throw e;
      });
    },
    onPhoto: async () =>
      field.captureFrame().catch((e) => {
        errorMessage(e);
        throw e;
      }),
    onExit: () => {
      void stop();
      hudError();
    },
    onError: hudError,
    onReady: () => {
      ready = true;
      renderMedia();
      $('loading').hidden = true;
      guide();
    },
  });
}
boot().catch(hudError);
