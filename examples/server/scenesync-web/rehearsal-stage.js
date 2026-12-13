// A working electronic slate is the only video source in this isolated exercise.
// Its pixels go through the same peer and JPEG capture as the local field camera.
function createSlate() {
  const canvas = document.createElement('canvas');
  canvas.width = 1152;
  canvas.height = 648;
  canvas.setAttribute('aria-label', '电子场记板，点按增加条次');
  const c = canvas.getContext('2d');
  const paper = '#ecece5',
    black = '#12181d',
    yellow = '#ffce53';
  let take = 1;
  const box = (x, y, w, h, color) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  function label(text, x, y, size, color = black, align = 'left', font = 'Helvetica Neue') {
    c.fillStyle = color;
    c.font = 'bold ' + size + 'px "' + font + '", "PingFang SC", sans-serif';
    c.textAlign = align;
    c.fillText(text, x, y);
  }
  function draw() {
    box(0, 0, 1152, 648, black);
    for (let i = 0; i < 12; i++) {
      const x = 104 * i;
      c.fillStyle = i === 7 ? yellow : paper;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x + 52, 0);
      c.lineTo(x + 103, 78);
      c.lineTo(x + 51, 78);
      c.fill();
    }
    box(0, 91, 1152, 453, paper);
    label('片场同频', 42, 165, 46);
    label('A   /   CAM', 1106, 163, 31, black, 'right');
    box(0, 197, 1152, 6, black);
    box(768, 203, 384, 341, yellow);
    const values = ['03', '12', String(take).padStart(2, '0')];
    ['场次     SCENE', '镜号     SHOT', '条次     TAKE'].forEach((name, i) => {
      if (i) box(i * 384 - 3, 199, 6, 347, black);
      label(name, 192 + 384 * i, 269, 31, black, 'center');
      label(values[i], 192 + 384 * i, 487, 198, black, 'center');
    });
    const clock = new Date().toTimeString().slice(0, 8);
    label('电子场记板', 42, 611, 34, paper);
    label(clock, 1102, 616, 54, yellow, 'right', 'Menlo');
  }
  draw();
  const clock = setInterval(draw, 250);
  document.addEventListener('stage-stop', () => clearInterval(clock), { once: true });
  return {
    canvas,
    change(step) {
      take = Math.min(99, Math.max(1, take + step));
      draw();
    },
  };
}

function temple(surface, key) {
  let start;
  surface.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    surface.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  surface.addEventListener('pointerup', (e) => {
    if (start?.id !== e.pointerId) return;
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy)) key(dx < 0 ? 'left' : 'right');
    else if (Math.hypot(dx, dy) < 18) key('tap');
  });
  surface.addEventListener('pointercancel', () => {
    start = null;
  });
}

export function mountStage({ desk, key, ask }) {
  const slate = createSlate();
  const body = document.body;
  body.classList.add('stage');
  body.classList.remove('hud');
  const title = document.querySelector('.ribbon h1');
  title.lastChild.textContent = '片场同频';
  document.querySelector('.flag').textContent = '本机排练';
  const scope = document.querySelector('.scope');
  const hint = document.createElement('span');
  hint.id = 'stage-hint';
  document.querySelector('.ribbon').append(hint);
  const cover = document.createElement('section');
  cover.id = 'stage-cover';
  cover.innerHTML = `<div><small>SCENESYNC　 /　 ROKID × 声网</small>
    <h2>片场同频</h2><p>导演指位置，场务抬眼接单。<br>开拍前，双方看同一张回图。</p>
    <em>本机模拟 · Ink 眼镜界面 · WebRTC · 未接入声网云端</em></div>`;
  const prop = document.createElement('div');
  prop.id = 'stage-slate';
  prop.append(slate.canvas);
  const glass = document.querySelector('.glass');
  const pad = document.createElement('div');
  pad.id = 'temple';
  glass.append(pad);
  document.querySelector('main').append(prop, cover);
  const roles = {
    cover: ['项目介绍', '按回车，从佩戴者视角开始'],
    desk: ['导演监看　 /　 本机 WebRTC · 电子场记板', 'G 看眼镜　 B 看场记板　 H 隐藏提示'],
    glass: [
      '佩戴者视角　 /　 Ink 模拟 · 本机查单',
      '点按或左右滑　 Q 查单　 B 场记板　 D 导演　 H 隐藏提示',
    ],
    slate: ['现场操作　 /　 电子场记板', '点按加一条　 ← 减一条　 G 眼镜　 D 导演　 H 隐藏提示'],
  };
  let role, timer;
  function changeView(next) {
    role = next;
    body.dataset.view = next;
    scope.textContent = roles[next][0];
    hint.textContent = roles[next][1];
    desk.inert = next !== 'desk';
    if (next !== 'desk') desk.blur();
    else desk.focus();
    clearTimeout(timer);
  }
  function gesture(action) {
    if (role !== 'glass') return;
    key(action);
    scope.textContent =
      roles.glass[0] + '　　 ' + { tap: '镜腿点按', left: '镜腿左滑', right: '镜腿右滑' }[action];
    clearTimeout(timer);
    timer = setTimeout(() => {
      scope.textContent = roles[role][0];
    }, 1200);
  }
  function keyboard(e) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.isComposing) return;
    if (e.target.closest('input,textarea,select,[contenteditable="true"]')) return;
    const k = e.key.toLowerCase();
    const dest = { d: 'desk', g: 'glass', b: 'slate' }[k];
    if (k === 'h') hint.hidden = !hint.hidden;
    else if (dest) changeView(dest);
    else if (role === 'cover' && k === 'enter') changeView('glass');
    else if (role === 'glass' && k === 'q') ask();
    else if (role === 'glass' && ['enter', 'arrowleft', 'arrowright'].includes(k))
      gesture({ enter: 'tap', arrowleft: 'left', arrowright: 'right' }[k]);
    else if (role === 'slate' && ['enter', 'arrowleft', 'arrowright'].includes(k))
      slate.change(k === 'arrowleft' ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  desk.addEventListener('load', () => {
    const doc = desk.contentDocument;
    doc.addEventListener('keydown', keyboard, true);
    const style = doc.createElement('link');
    style.rel = 'stylesheet';
    style.href = '/scenesync/rehearsal-stage.css';
    doc.head.append(style);
  });
  document.addEventListener('keydown', keyboard, true);
  cover.onclick = () => changeView('glass');
  slate.canvas.onclick = () => slate.change(1);
  temple(pad, gesture);
  changeView('cover');
  return slate.canvas;
}
