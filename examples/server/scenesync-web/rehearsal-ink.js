// Ink's fetch interceptor is global to this browser realm. Keep exactly one
// rehearsal HUD here, with an authorization grant scoped to its room and routes.
let active;

export async function mountHud({
  canvas,
  screenOnly = false,
  slateOnly = false,
  sessionId,
  token,
  onVideo,
  onPhoto,
  onExit,
  onError,
  onReady,
}) {
  active?.destroy();
  let view, runtime, timeout, unbindDom;
  let closed = false;
  let ready = false;
  let sharing = false;
  const release = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    if (active === controls) {
      active = undefined;
      runtime?.clearInkRequestInterceptor();
    }
    if (sharing) void switchVideo(false).catch(() => {});
    unbindDom?.();
    view?.destroy();
    view = undefined;
  };
  const exit = () => {
    if (closed) return;
    release();
    onExit?.();
  };
  const fail = (error) => {
    if (closed) return;
    release();
    onError?.(error);
  };
  const press = (code) => {
    if (!view || closed) return;
    view.dispatchInput('keydown', code);
    view.dispatchInput('keyup', code);
  };
  function dispatch(data) {
    if (view && !closed) view.dispatchMessageEvent(data, 'rehearsal-host');
  }
  async function switchVideo(enabled) {
    // Stop immediately, even while the browser is still asking for permission.
    if (!enabled && !sharing) return;
    sharing = enabled;
    if (!onVideo) throw new Error('本机视频不可用');
    return onVideo(enabled);
  }
  async function receive(message) {
    if (closed || !message) return;
    if (message.type === 'ready') {
      clearTimeout(timeout);
      if (!ready) {
        ready = true;
        onReady?.();
      }
    } else if (message.type === 'exit') exit();
    else if (message.type === 'error') fail(new Error('眼镜页面未能启动'));
    else if (message.type === 'photo' || message.type === 'video') {
      const { id } = message;
      try {
        let value;
        if (message.type === 'photo') {
          value = await onPhoto();
          if (
            typeof value !== 'string' ||
            !value.startsWith('data:image/jpeg;base64,') ||
            value.length > Math.ceil((8 * 1024 * 1024) / 3) * 4 + 23
          )
            throw new Error('照片格式不符');
        } else await switchVideo(message.enabled === true);
        if (id) dispatch({ type: 'reply', id, ok: true, value });
      } catch (error) {
        if (id) dispatch({ type: 'reply', id, ok: false, cancelled: error?.name === 'AbortError' });
      }
    }
  }
  const controls = {
    tap: () => press('Enter'),
    swipe: (direction) => {
      if (direction === 'left' || direction === 'right')
        press(direction === 'left' ? 'ArrowUp' : 'ArrowDown');
    },
    doubleTap: () => press('Backspace'),
    videoStopped() {
      if (!sharing) return;
      sharing = false;
      dispatch({ type: 'videoStopped' });
    },
    clearAnswer() {
      if (ready) dispatch({ type: 'clearAnswer' });
    },
    caption(text, role = 'assistant') {
      if (ready && typeof text === 'string' && text.trim()) {
        dispatch({
          type: 'caption',
          text: text.trim().slice(0, 2000),
          role: role === 'user' ? role : 'assistant',
        });
      }
    },
    destroy: release,
  };
  active = controls;
  try {
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) ||
      !/^[\w-]+$/.test(sessionId || '') ||
      typeof token !== 'string' ||
      !token ||
      /\s/.test(token)
    )
      throw new Error('请从本机联演页面进入');
    const base = location.origin + '/api/scenesync/sessions/' + sessionId;
    function authorize({ url, method, headers }) {
      const permitted =
        (url === base + '/hud-sync' && ['GET', 'POST'].includes(method)) ||
        (method === 'POST' && [base + '/frames', base + '/tasks'].includes(url));
      if (closed || !permitted) return { action: 'block' };
      const updated = new Headers(headers);
      updated.set('Authorization', 'Bearer ' + token);
      return { action: 'rewrite', headers: updated };
    }

    const [ink, response] = await Promise.all([
      import('/ink/runtime/index.js'),
      fetch('/ink/bundle.json', { cache: 'no-store', redirect: 'error' }),
    ]);
    if (!response.ok) throw new Error('找不到本机眼镜页面');
    const files = await response.json();
    if (closed) return controls;
    // Only the isolated Ink exercise uses its own live pixels as the camera.
    // Never label a canvas capture as a photo taken on physical glasses.
    if (screenOnly) {
      const client = 'pages/call/scenesync.js';
      const trigger = "trigger: 'glasses_manual'";
      if (!files[client]?.includes(trigger)) throw new Error('请检查联演回图适配。');
      files[client] = files[client].replace(trigger, "trigger: 'ink_screen'");
    }
    files['configuration.js'] =
      'export default ' +
      JSON.stringify({
        name: '虚拟眼镜',
        provider: 'shengwang',
        sessionId,
        screenOnly,
        slateOnly,
        sceneSync: true,
        backendURL: location.origin,
        authorization: 'Bearer rehearsal',
      }) +
      ';';
    runtime = ink;
    runtime.setInkRequestInterceptor(authorize);
    const instance = await runtime.createInkView({
      canvas,
      width: 448,
      height: 150,
      layoutMode: 'bounded',
      scaleFactor: 2,
      appFps: 30,
      themeName: 'yodaos-sprite-greenonly',
      scriptExecution: { timeoutMs: 10000 },
      wasm: { requestInterceptor: authorize },
      onMessage(event) {
        // Defer until Wasm has released the page's mutable borrow.
        queueMicrotask(() => {
          void receive(event.data).catch(fail);
        });
      },
    });
    if (closed) {
      instance.destroy();
      return controls;
    }
    view = instance;
    view.onClosed = () => queueMicrotask(exit);
    // Keep the surrounding page in charge of keyboard shortcuts. Let Ink hit
    // test its own buttons at the actual CSS size of this canvas.
    unbindDom = view.bindDomEvents({ canvas, keyboardTarget: canvas, syncFocus: false });
    view.startRendering();
    view.openBundle({
      appId: 'scenesync-rehearsal',
      files,
      initialPage: 'pages/call/index',
      hostOptions: { initialTarget: '_current', initialFocus: 'focus' },
    });
    timeout = setTimeout(() => fail(new Error('眼镜同步超时，请重新连接本机工作台')), 15000);
    return controls;
  } catch (error) {
    fail(error);
    throw error;
  }
}
