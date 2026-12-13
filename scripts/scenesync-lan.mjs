// Local by default. Only the explicit "public" action can launch the tunnel.
import { execFileSync } from 'node:child_process';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import {
  root,
  release,
  fixedOrigin,
  lanAddress,
  lanOrigin,
  venueSettings,
} from './scenesync-network.mjs';

function certificate(address) {
  const dir = resolve(root, '../.scenesync-tools/certs');
  const explicitCert = process.env.SCENESYNC_LAN_CERT_PATH;
  const explicitKey = process.env.SCENESYNC_LAN_KEY_PATH;
  if (!!explicitCert !== !!explicitKey) throw new Error('请同时指定证书与私钥的路径。');
  const cert = explicitCert || resolve(dir, address + '.crt');
  const key = explicitKey || resolve(dir, address + '.key');
  if (!explicitCert && !existsSync(cert) && !existsSync(key)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const config = resolve(dir, address + '.cnf');
    writeFileSync(
      config,
      `[req]
prompt = no
distinguished_name = dn
x509_extensions = ext
[dn]
CN = ${address}
[ext]
subjectAltName = IP:${address}
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
`,
      { mode: 0o600 },
    );
    try {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-nodes',
          '-newkey',
          'rsa:2048',
          '-days',
          '30',
          '-sha256',
          '-config',
          config,
          '-keyout',
          key,
          '-out',
          cert,
        ],
        { stdio: 'pipe' },
      );
      chmodSync(key, 0o600);
    } catch {
      throw new Error('无法生成局域网证书，请检查 openssl 或指定受信证书。');
    }
  }
  try {
    const leaf = new X509Certificate(readFileSync(cert));
    if (
      !leaf.checkIP(address) ||
      !leaf.checkPrivateKey(createPrivateKey(readFileSync(key))) ||
      Date.parse(leaf.validFrom) > Date.now() ||
      Date.parse(leaf.validTo) < Date.now() + 3600000
    ) {
      throw new Error();
    }
    console.log((leaf.issuer === leaf.subject ? '自签证书' : '本地证书') + '，仍需现场设备信任。');
    console.log('SHA-256 指纹 ' + leaf.fingerprint256);
    return { cert, key, fingerprint: leaf.fingerprint256 };
  } catch {
    throw new Error('本地证书过期、缺失或与私钥/IP 不符。请指定受信证书或改用固定域名。');
  }
}

// Check the compiled configuration in memory. Never print unzip output, pass a
// credential in argv, or extract the package to a shared folder.
function matchesPackage(path, origin, token) {
  let config;
  try {
    config = execFileSync('/usr/bin/unzip', ['-p', path, 'configuration.js'], {
      env: { PATH: '/usr/bin:/bin' },
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024,
      timeout: 3000,
    });
    // AIUI's optimizer may emit backticks. Require literal boundaries so a
    // similar IP, port or credential prefix cannot pass this check.
    const literal = (value) => ['"', "'", '`'].some((q) => config.includes(q + value + q));
    return literal(origin) && literal('Bearer ' + token);
  } catch {
    return false;
  } finally {
    config?.fill(0);
  }
}

const action = process.argv[2] ?? 'lan';
if (!['preview', 'lan', 'public', 'pack', 'pack-public'].includes(action)) {
  throw new Error('可用操作为 preview、lan、public、pack、pack-public。');
}
// A versioned launcher checks once before handing off. Recheck here in case
// the source tree changed meanwhile. Direct CLI calls use the current tree.
const expectedRelease = process.argv[3] ?? release;
if (expectedRelease !== release) {
  console.error(`入口版本与当前源码不符。请使用 ${release} 入口。未启动服务或更改眼镜包。`);
  process.exit(1);
}
const { settings, env } = await venueSettings();
const external = action === 'public' || action === 'pack-public';
const preview = action === 'preview';
const address = external || preview ? null : lanAddress();
const origin = preview
  ? 'http://127.0.0.1:8790'
  : external
    ? fixedOrigin(settings)
    : lanOrigin(address);
const folder = resolve(root, '../SceneSync-交付');
const name = 'scenesync-hud-' + release + '-' + (external ? 'public' : 'lan-' + address) + '.aix';
const output = resolve(folder, name);
const rebuild = release + (external ? '-重打固定域名包.command' : '-重打局域网包.command');

if (action.startsWith('pack')) {
  // Keep a previous good package intact if the build fails or Wi-Fi changes.
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stage = mkdtempSync(resolve(folder, '.private-aix-'));
  const pending = resolve(stage, name);
  try {
    process.env.SCENESYNC_HUD_ORIGIN = origin;
    process.argv[2] = pending;
    await import('./pack-agent.js');
    if (!matchesPackage(pending, origin, env.BACKEND_API_TOKEN)) {
      throw new Error('未能核对包内的目标地址与本机凭据，保留原包。请核对配置及本机 unzip。');
    }
    if (address && lanOrigin() !== origin) {
      throw new Error('打包期间网卡地址变了，保留原包。请在连好目标 Wi-Fi 后重打。');
    }
    chmodSync(pending, 0o600);
    renameSync(pending, output);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  console.log('已核对目标地址及本机凭据，生成 ' + output);
  console.log('在 Studio 上传并保存，用同账号手机更新资源包，下载成功后退出并重开眼镜应用。');
  console.log('包内含调试凭据，仅供本人上传 Rokid AIUI Studio。');
} else {
  const tls = address ? certificate(address) : null;
  if (!preview) {
    if (matchesPackage(output, origin, env.BACKEND_API_TOKEN)) {
      console.log('本机已核对 ' + name + ' 的地址与凭据。请在眼镜上确认已同步此包。');
    } else {
      console.log(
        '本机缺少匹配的 ' + name + '。若眼镜尚未装好，请双击 ' + rebuild + ' 并同步新包。',
      );
    }
  }
  const { launch } = await import('./scenesync-venue.mjs');
  await launch({ env, origin, tls, address, preview });
}
