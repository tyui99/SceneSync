// Local rehearsal only. Serve the same Ink runtime used by aix preview without
// its CDN bootstrap or an AIX archive containing a device's configuration.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const inkVersion = '0.21.1';
const digest = '2a30b0f2868db5b71d6733bc87b998a8b03d2a9355e212f01c3ded5a110d5aa8';
const source = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const jsType = 'text/javascript; charset=utf-8';

async function loadRuntime(resources) {
  const cwd = await mkdtemp(join(tmpdir(), 'scenesync-ink-'));
  try {
    // Never fetch missing dependencies on the network during a rehearsal.
    const tarball = 'yodaos-pkg-ink-' + inkVersion + '.tgz';
    try {
      await copyFile(
        new URL('../../.scenesync-tools/' + tarball, import.meta.url),
        join(cwd, tarball),
      );
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await execute(
        'npm',
        ['pack', '--offline', '--ignore-scripts', '--silent', '@yodaos-pkg/ink@' + inkVersion],
        { cwd },
      );
    }
    const hash = createHash('sha256')
      .update(await readFile(join(cwd, tarball)))
      .digest('hex');
    if (hash !== digest) throw new Error('Ink 离线运行时校验失败。');
    await execute('tar', ['-xzf', tarball], { cwd });
    async function walk(folder, prefix) {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) await walk(path, prefix + entry.name + '/');
        else if (entry.isFile() && /\.(js|wasm)$/.test(entry.name)) {
          resources.set(prefix + entry.name, {
            type: entry.name.endsWith('.wasm') ? 'application/wasm' : jsType,
            body: await readFile(path),
          });
        }
      }
    }
    await walk(join(cwd, 'package'), '/ink/runtime/');
  } catch (error) {
    throw new Error('无法加载 Ink ' + inkVersion + '。请检查本机 npm 离线缓存和 tar。', {
      cause: error,
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// Positive list only. Never traverse the agent directory or read configuration,
// project identities, generated bundles, credentials or the native media stack.
async function hudBundle() {
  const files = {};
  for (const path of [
    'app.js',
    'app.json',
    'assets/scene-join.svg',
    'assets/shenzhen-tower.svg',
    'pages/call/index.ink',
    'pages/call/copy.js',
    'pages/call/presentation.js',
    'pages/call/tools.js',
    'pages/call/scenesync.js',
  ])
    files[path] = await source('examples/agent/' + path);
  const manifest = JSON.parse(files['app.json']);
  manifest.permissions = ['INTERNET'];
  files['app.json'] = JSON.stringify(manifest);
  for (const name of ['errors.js', 'http-backend.js', 'transcripts.js'])
    files['lib/agora-aiui/' + name] = await source('src/' + name);

  files['lib/agora-aiui/voice.js'] = await source(
    'examples/server/scenesync-web/rehearsal-adapter.js',
  );
  files['pages/call/photo.js'] =
    "export { capturePhoto, captureInkPhoto } from '../../lib/agora-aiui/voice.js';";
  files['pages/call/video.js'] =
    "export { createVideoPublisher } from '../../lib/agora-aiui/voice.js';";
  files['pages/call/production-copy.js'] = files['pages/call/copy.js'];
  files['pages/call/copy.js'] = `
    import { getCallCopy as original } from './production-copy.js';
    import configuration from '../../configuration.js';
    export function getCallCopy(provider, name) {
      return { ...original(provider, name), cloud: '模拟', sceneTalking: '已连接',
        sceneIdle: '等待工作台派发任务', sceneAgentHint: '任务会自动显示，点「现场」可回传照片。',
        sceneIntro: '正在连接本机工作台', scenePrivacy: '模拟眼镜，视频和照片由你控制。',
        sceneCameraOff: '手动回图', sceneModeOffline: '本机查单', sceneAim: '先选照片或开视频，再点「拍照回传」。',
        sceneRetry: '点「重新同步」找回现场任务。', photoCaptureFailed: '请先选照片或开视频',
        mute: '模拟静音', unmute: '模拟开麦', sound: '模拟声音', soundOn: '模拟放音',
        sceneVideoConsent: '将视频画面共享给本机工作台？',
        sceneVideoExit: '退出「现场」或点击「停视频」停止共享。',
        sceneVideoLive: '正在共享演示画面', sceneVideoTip: '点「停视频」关闭演示画面。',
        ...(configuration.slateOnly ? {
          sceneCameraOff: '未共享', sceneAim: '右滑到「开视频」，点按确认共享。',
          sceneVideoConsent: '将电子场记板共享给导演？', sceneVideoExit: '只共享场记板，随时可停。',
          sceneVideoLive: '正在共享场记板', photoCaptureFailed: '请先共享场记板',
        } : {}),
        ...(configuration.screenOnly ? {
          sceneFrame: '截屏回传', sceneProofDue: '已签收 · 待回图', sceneProofSent: '截图已关联任务',
          sceneVideoConsent: '投送本机虚拟眼镜画面？', sceneVideoExit: '本机练习只传眼镜屏幕。',
          sceneVideoOpen: '投屏', sceneVideoStop: '停止投屏', sceneCameraOff: '仅眼镜屏',
          sceneAim: '点按「截屏回传」发送眼镜画面。', photoCaptureFailed: '请先投送眼镜画面',
        } : {}) };
    }
  `;
  const page = files['pages/call/index.ink'];
  if (!page.includes('onLoad() {') || /\bon(?:Ready|Message)\s*\(/.test(page))
    throw new Error('眼镜页面入口已变化，请更新本机预览适配器。');
  // The browser provides a JPEG directly even while sharing a video source.
  files['pages/call/index.ink'] = page
    .replace("import { AudioPlayer } from 'audio';", 'const AudioPlayer = null;')
    .replace(
      '<script setup>',
      "<script setup>\n  import { openPreview, receivePreview } from '../../lib/agora-aiui/voice.js';",
    )
    .replace(
      'onLoad() {',
      'onReady() { openPreview(this); },\n    onMessage(event) { receivePreview(this, event.data); },\n    onLoad() {',
    )
    .replace(/<camera(\s[^>]*)><\/camera>/g, '<view$1></view>')
    .replace("typeof ImageCapture !== 'function'", "typeof capturePhoto !== 'function'");
  return files;
}

export async function prepareInk() {
  const resources = new Map();
  await loadRuntime(resources);
  resources.set('/ink/hud.js', {
    type: jsType,
    body: await source('examples/server/scenesync-web/rehearsal-ink.js'),
  });
  resources.set('/ink/bundle.json', {
    type: 'application/json; charset=utf-8',
    body: JSON.stringify(await hudBundle()),
  });

  return async (req, res) => {
    const path = req.url.split('?')[0];
    if (!path.startsWith('/ink/')) return false;
    const local =
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
      /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host || '');
    const item = local && resources.get(path);
    if (!item || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, {
      'Content-Type': item.type,
      'Content-Length': Buffer.byteLength(item.body),
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : item.body);
    return true;
  };
}
