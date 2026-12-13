// macOS operator entry point. This module opens nothing until launch() is called.
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { lanAddress, networkSignature, release, root } from './scenesync-network.mjs';

const loopback = '127.0.0.1';
const workbench = (port) => 'http://' + loopback + ':' + port + '/scenesync/?live=1';
// Neither ngrok nor the browser needs the server's environment or credentials.
const childEnv = { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: tmpdir() };

function open(port, code) {
  const url = workbench(port);
  console.log('负责人工作台 ' + url);
  // Pass the fragment over a pipe, never argv, environment or the clipboard.
  const browser = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-'], {
    env: childEnv,
    stdio: ['pipe', 'ignore', 'ignore'],
    timeout: 15000,
  });
  browser.on('error', () => {});
  browser.once('close', (status) => {
    if (status !== 0) console.log('请用浏览器打开上面的本机地址，手动登录。');
  });
  browser.stdin.on('error', () => {});
  browser.stdin.end(`
    ObjC.import('AppKit');
    var workspace = $.NSWorkspace.sharedWorkspace;
    var target = $.NSURL.URLWithString(${JSON.stringify(url + '#desk=' + code)});
    var withoutAddingToRecents = 0x100;
    var opened = false;
    try {
      opened = workspace.openURLsWithAppBundleIdentifierOptionsAdditionalEventParamDescriptorLaunchIdentifiers(
        $.NSArray.arrayWithObject(target), 'com.google.Chrome', withoutAddingToRecents, null, null);
    } catch (e) {}
    if (!opened && !workspace.openURL(target)) throw new Error('open failed');
  `);
}

function available(port, host = loopback) {
  return new Promise((resolve) => {
    const socket = createServer();
    socket.once('error', () => resolve(false));
    socket.listen(port, host, () => socket.close(() => resolve(true)));
  });
}

// Prove that a listener was started by this launcher in the same mode, with
// this local project. A plain HTTP 200 (including an ngrok notice) is not enough.
// A new random challenge on every probe avoids sending a bearer to unknown ports.
function identity(token, origin, tls) {
  const key = createHmac('sha256', token)
    .update(JSON.stringify(['SceneSync-' + release, root, origin, tls?.fingerprint]))
    .digest();
  const boot = randomBytes(16).toString('hex');
  const redeemed = new Set();
  const ttl = 45000;
  const proof = (port, nonce, id, external) =>
    createHmac('sha256', key).update(['probe', port, nonce, id, external].join(':')).digest('hex');
  const signature = (port, id, payload) =>
    createHmac('sha256', key)
      .update('desk:' + port + ':' + id + ':')
      .update(payload)
      .digest();
  return {
    boot,
    // A subsequent launcher can sign for a verified, still-running instance.
    // Each boot identifier is random and invalidated on restart.
    code(port, id) {
      const payload = randomBytes(32);
      payload.writeBigUInt64BE(BigInt(Date.now()));
      return Buffer.concat([payload, signature(port, id, payload)]).toString('base64url');
    },
    redeem(port, code) {
      if (!/^[a-zA-Z0-9_-]{86}$/.test(code)) return false;
      const raw = Buffer.from(code, 'base64url');
      if (raw.length !== 64 || raw.toString('base64url') !== code) return false;
      const payload = raw.subarray(0, 32);
      const age = Date.now() - Number(payload.readBigUInt64BE());
      if (
        age < 0 ||
        age >= ttl ||
        !timingSafeEqual(raw.subarray(32), signature(port, boot, payload))
      )
        return false;
      const nonce = payload.toString('hex');
      if (redeemed.has(nonce)) return false;
      redeemed.add(nonce);
      setTimeout(() => redeemed.delete(nonce), ttl).unref();
      return true;
    },
    attach(server, port, external = false) {
      server.prependListener('request', (req, res) => {
        const nonce = req.headers['x-scenesync-probe'];
        if (req.method === 'HEAD' && req.url === '/scenesync/' && /^[a-f0-9]{32}$/.test(nonce)) {
          res.setHeader('X-SceneSync-Boot', boot);
          res.setHeader('X-SceneSync-Instance', proof(port, nonce, boot, external));
        }
      });
    },
    async probe(port, external = false, signal) {
      const base = external ? origin : 'http://' + loopback + ':' + port;
      const nonce = randomBytes(16).toString('hex');
      const limit = external ? 5000 : 1500;
      const timeout = AbortSignal.timeout(limit);
      const expires = Date.now() + limit;
      const start = performance.now();
      try {
        const response = await fetch(base + '/scenesync/', {
          method: 'HEAD',
          headers: { 'X-SceneSync-Probe': nonce, 'ngrok-skip-browser-warning': '1' },
          redirect: 'error',
          cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (timeout.aborted || Date.now() >= expires) return { reason: 'timeout' };
        if (response.status !== 200) return { reason: 'http' };
        const id = response.headers.get('x-scenesync-boot');
        const signature = response.headers.get('x-scenesync-instance');
        if (!/^[a-f0-9]{32}$/.test(id) || signature !== proof(port, nonce, id, external))
          return { reason: 'mismatch' };
        return { id, roundTripMs: Math.round(performance.now() - start) };
      } catch (error) {
        if (timeout.aborted) return { reason: 'timeout' };
        if (['ENOTFOUND', 'EAI_AGAIN'].includes(error.cause?.code)) return { reason: 'dns' };
        return { reason: 'network' };
      }
    },
  };
}

// Keep this public summary free of addresses, tokens and vendor diagnostics.
function publish(state, reason = null, failures = 0, roundTripMs = null) {
  process.env.SCENESYNC_ENTRY_DIAGNOSTICS = JSON.stringify({
    state,
    reason,
    failures,
    roundTripMs,
    checkedAt: Date.now(),
  });
}

const tips = {
  changed: '网络地址已变，正在重新核对固定域名。无需重打眼镜包。',
  dns: '域名解析失败，请完成场地 Wi-Fi 登录，或换为手机热点。',
  timeout: '固定域名回连超时，请检查电脑网络、VPN 和场地限制。',
  http: '固定域名未正常响应，请检查隧道状态和场地网络登录页。',
  mismatch: '固定域名未回到本次工作台。请确认是否有旧隧道占用，先不要同步眼镜包。',
  network: '未能回连，请检查网络登录页、VPN 或切换至手机热点。',
  process: '隧道已退出。请核对本机 ngrok 登录状态及固定域名占用。',
};

function superviseTunnel(binary, origin, port, upstreamPort, instance, stop) {
  let child, retry, probeTimer, pending;
  let network = networkSignature(),
    lastVerified = 0,
    previous = 'starting';
  let failures = 0,
    backoff = 1500;

  function checking(reason) {
    delete process.env.SCENESYNC_PUBLIC_ORIGIN;
    lastVerified = 0;
    failures = reason === 'changed' ? 0 : failures + 1;
    publish('checking', reason, failures);
    if (reason !== previous) console.log(tips[reason] + ' 工作台保留，继续自动重连。');
    previous = reason;
  }

  function verified(roundTripMs) {
    lastVerified = Date.now();
    process.env.SCENESYNC_PUBLIC_ORIGIN = origin;
    publish('verified', null, 0, roundTripMs);
    if (previous !== 'verified') {
      console.log('固定域名已回到本次工作台。电脑回连 ' + roundTripMs + ' ms。');
      console.log('在眼镜打开 ' + release + '，发起通话。以工作台收到眼镜回执为准。');
      console.log('手机现场端 ' + origin + '/scenesync/field.html');
    }
    previous = 'verified';
    failures = 0;
    backoff = 1500;
  }

  function cancelProbe() {
    clearTimeout(probeTimer);
    pending?.abort();
    pending = null;
  }

  function schedule(wait) {
    cancelProbe();
    if (!child || stop.aborted) return;
    probeTimer = setTimeout(async () => {
      const owner = child;
      if (!owner || stop.aborted) return;
      const request = new AbortController();
      pending = request;
      const result = await instance.probe(port, true, request.signal);
      // Do not let an old response re-enable tool callbacks after Wi-Fi changes,
      // an ngrok restart, or operator shutdown.
      if (
        request.signal.aborted ||
        stop.aborted ||
        owner !== child ||
        owner.exitCode !== null ||
        owner.signalCode !== null
      )
        return;
      pending = null;
      if (networkChanged()) return;
      if (result.id === instance.boot) verified(result.roundTripMs);
      else checking(result.reason || 'mismatch');
      schedule(lastVerified ? 8000 : 2500);
    }, wait);
  }

  function networkChanged() {
    const current = networkSignature();
    if (current === network) return false;
    network = current;
    checking('changed');
    if (child) schedule(350);
    else {
      clearTimeout(retry);
      retry = setTimeout(start, 500);
    }
    return true;
  }

  function start() {
    if (stop.aborted || child) return;
    const owned = spawn(
      binary,
      [
        'http',
        '--url=' + origin,
        '--inspect=false',
        '--log=false',
        'http://' + loopback + ':' + upstreamPort,
      ],
      { env: childEnv, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    child = owned;
    let reason = '';
    owned.stderr.on('data', (chunk) => {
      reason ||= chunk.toString().match(/ERR_NGROK_\d+/)?.[0] || '';
    });
    function ended() {
      if (owned !== child) return;
      child = null;
      cancelProbe();
      if (stop.aborted) return;
      checking('process');
      console.log((reason ? reason + ' · ' : '') + backoff / 1000 + ' 秒后重启本次隧道。');
      retry = setTimeout(start, backoff);
      backoff = Math.min(20000, backoff * 2);
    }
    owned.on('error', () => {}); // A failed spawn also emits close.
    owned.once('exit', ended);
    owned.once('close', ended);
    schedule(900);
  }

  // The agent owns reconnection. Never tear down an active voice session merely
  // because a probe from the laptop has failed.
  const watcher = setInterval(() => {
    if (networkChanged()) return;
    const age = Date.now() - lastVerified;
    if (lastVerified && (age < 0 || age > 18000)) {
      checking('timeout');
      schedule(0);
    }
  }, 1500);
  stop.addEventListener(
    'abort',
    () => {
      clearInterval(watcher);
      clearTimeout(retry);
      cancelProbe();
      delete process.env.SCENESYNC_PUBLIC_ORIGIN;
      const owned = child;
      if (!owned?.pid || owned.exitCode !== null || owned.signalCode !== null) return;
      owned.kill('SIGTERM');
      // Only the child launched by this instance. Never signal an old terminal or
      // any process selected by a port or a pid file.
      const deadline = setTimeout(() => {
        if (owned === child && owned.exitCode === null && owned.signalCode === null)
          owned.kill('SIGKILL');
      }, 3000);
      deadline.unref();
      owned.once('exit', () => clearTimeout(deadline));
    },
    { once: true },
  );
  start();
}

export async function launch({ env, origin, tls, address, preview = false }) {
  const instance = identity(env.BACKEND_API_TOKEN, origin, tls);
  const ports = preview ? [8790, 8791] : [8787, 8796, 8797, 8798, 8799];
  const listeners = await Promise.all(
    ports.map(async (port) => {
      const free = await available(port);
      return { port, free, reuse: !free && (await instance.probe(port)).id };
    }),
  );
  const existing = listeners.find((item) => item.reuse);
  if (existing) {
    console.log('已识别同一模式的 ' + release + '。请保持原终端开启，正在重新打开工作台。');
    open(existing.port, instance.code(existing.port, existing.reuse));
    if (!preview && !tls) {
      const result = await instance.probe(existing.port, true);
      if (result.id === existing.reuse) {
        console.log('固定域名已回到本次工作台。请在眼镜发起通话并查看工作台回执。');
      } else {
        console.log(tips[result.reason || 'mismatch'] + ' 请查看原终端的自动重连提示。');
      }
    }
    return;
  }
  const port = listeners.find((item) => item.free)?.port;
  if (!port) throw new Error('工作台端口均被占用。未复用未知服务，请检查其他终端。');
  if (port !== ports[0])
    console.log(ports[0] + ' 已被其他进程占用，另开 ' + port + '，原进程保持运行。');

  const binary = [
    join(homedir(), '.local/bin/ngrok'),
    '/Applications/ngrok',
    '/opt/homebrew/bin/ngrok',
    '/usr/local/bin/ngrok',
  ].find(existsSync);
  if (!preview && !tls && !binary) throw new Error('未找到本地 ngrok。请改用局域网入口。');
  const tlsPort = Number(new URL(origin).port);
  if (tls && !(await available(tlsPort, address))) {
    throw new Error('局域网 HTTPS 端口已被占用，请查看原终端。未复用未知服务。');
  }
  Object.assign(process.env, env, {
    HOST: loopback,
    PORT: String(port),
    SCENESYNC_PROFILE: '1',
    SCENESYNC_ENTRY: preview ? 'local' : tls ? 'lan' : 'public',
    TLS_HOST: address ?? '',
    TLS_PORT: String(tlsPort),
    TLS_CERT_PATH: tls?.cert ?? '',
    TLS_KEY_PATH: tls?.key ?? '',
  });
  delete process.env.SCENESYNC_PUBLIC_ORIGIN;
  delete process.env.SCENESYNC_LAN_ORIGIN;
  publish(preview ? 'local' : tls ? 'changed' : 'checking', preview ? null : 'starting');
  const { server, tlsServer, upstreamServer, enableLocalLogin } =
    await import('../examples/server/main.js');
  if (!server.listening) await once(server, 'listening');
  if (tlsServer && !tlsServer.listening) await once(tlsServer, 'listening');
  if (upstreamServer && !upstreamServer.listening) await once(upstreamServer, 'listening');
  enableLocalLogin((code) => instance.redeem(port, code));
  instance.attach(server, port);
  if (upstreamServer) instance.attach(upstreamServer, port, true);
  const stop = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => stop.abort());
  process.once('SIGHUP', () => process.emit('SIGINT'));
  console.log('终端请保持开启。结束演示先挂断通话，再按 Control + C。');
  if (preview) {
    console.log('仅限本机预览。接入眼镜请使用 ' + release + '-启动固定域名.command。');
  } else if (tls) {
    let online;
    function checkAddress() {
      let current = false;
      try {
        current = lanAddress() === address;
      } catch {
        /* Wi-Fi disconnected. */
      }
      publish(current ? 'lan' : 'changed', current ? null : 'changed');
      if (current === online) return;
      online = current;
      if (current) {
        process.env.SCENESYNC_LAN_ORIGIN = origin;
        console.log('局域网地址与本机相符。请在眼镜上发起通话，等待工作台收到回执。');
        console.log('局域网现场端 ' + origin + '/scenesync/field.html');
      } else {
        delete process.env.SCENESYNC_LAN_ORIGIN;
        console.log(
          '网卡地址已变化。请回到原网络，或挂断后重新打包、启动并同步局域网包。固定域名包换网无需重打。',
        );
      }
    }
    checkAddress();
    const timer = setInterval(checkAddress, 2000);
    timer.unref();
    stop.signal.addEventListener(
      'abort',
      () => {
        clearInterval(timer);
        delete process.env.SCENESYNC_LAN_ORIGIN;
      },
      { once: true },
    );
  } else {
    console.log('正在连接已核对的固定 HTTPS 域名。请等待本机回连确认。');
    superviseTunnel(binary, origin, port, upstreamServer.address().port, instance, stop.signal);
  }
  open(port, instance.code(port, instance.boot));
}
