// Shared by the offline packer and the macOS venue launcher. Never source a shell env file.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const release = 'v20.10';
const envFile = new URL('../examples/server/.env.shengwang', import.meta.url);

// Pin the exact HTTPS origin independently verified in this project's private
// local configuration and deployment notes. Never accept a random tunnel URL.
const pinnedOrigin = process.env.SCENESYNC_ORIGIN_SHA256 || '';

export function fixedOrigin(settings) {
  for (const url of [settings.backendURL, settings.backendFallbackURL]) {
    if (
      typeof url === 'string' &&
      /^https:\/\/[a-z0-9-]+\.ngrok-free\.dev$/.test(url) &&
      createHash('sha256').update(url).digest('hex') === pinnedOrigin
    )
      return url;
  }
  throw new Error('本机配置与已核对的固定域名不一致，未启用公网。');
}

export function lanAddress() {
  const interfaces = networkInterfaces();
  const device = process.env.SCENESYNC_INTERFACE;
  const privateAddresses = (name) =>
    (interfaces[name] ?? []).filter(
      (row) =>
        row.family === 'IPv4' &&
        !row.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(row.address),
    );
  // Some Macs use en1 for Wi-Fi. Never silently choose a VPN or a bridge.
  let addresses = privateAddresses(device || 'en0');
  if (!device && !addresses.length) {
    addresses = Object.keys(interfaces)
      .filter((name) => /^en\d+$/.test(name))
      .flatMap(privateAddresses);
  }
  if (addresses.length !== 1) {
    throw new Error(
      '未找到唯一的局域网 IPv4。请接入 Wi-Fi 或指定 SCENESYNC_INTERFACE，也可改用固定域名。',
    );
  }
  return addresses[0].address;
}

// Compared in memory only. A DHCP/VPN change invalidates old return-path probes.
export function networkSignature() {
  try {
    return Object.entries(networkInterfaces())
      .flatMap(([name, rows]) =>
        (rows ?? [])
          .filter((row) => !row.internal && !row.address.startsWith('fe80:'))
          .map((row) => name + '/' + row.address),
      )
      .sort()
      .join('|');
  } catch {
    return '';
  }
}

export function lanOrigin(address = lanAddress()) {
  const port = Number(process.env.TLS_PORT || '8446');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('TLS_PORT 无效。');
  return 'https://' + address + ':' + port;
}

export async function venueSettings() {
  let settings, env, authorization;
  try {
    env = parseEnv(readFileSync(envFile, 'utf8'));
    settings = (await import('../examples/agent/configuration.local.js')).default;
    authorization = await settings.authorization();
  } catch {
    throw new Error('请核对本机 configuration.local.js 和 .env.shengwang，未打印配置内容。');
  }
  if (
    !/^\S{24,}$/.test(env.BACKEND_API_TOKEN ?? '') ||
    authorization !== 'Bearer ' + env.BACKEND_API_TOKEN ||
    settings.directConnection ||
    settings.sceneSync === false ||
    settings.provider !== 'shengwang' ||
    env.AGORA_AREA !== 'CN'
  )
    throw new Error('本机眼镜和后端配置不一致。请检查中国站、现场模式和调试令牌。');
  return { settings, env };
}

// Reconstruct only the fields needed on the device. No outdated URL, fallback,
// server secrets or extra local modules survive in the compiled package.
export async function hudSource(origin) {
  const { settings, env } = await venueSettings();
  const allowed =
    origin.startsWith('https://') && origin.endsWith('.ngrok-free.dev')
      ? fixedOrigin(settings)
      : lanOrigin();
  if (origin !== allowed) throw new Error('拒绝向未核对的地址配置调试令牌。');
  const { provider, name, localTools, photoFirstTrial, cameraCapture, microphoneMode } = settings;
  const options = {
    provider,
    name,
    localTools,
    photoFirstTrial,
    cameraCapture,
    microphoneMode,
    sceneSync: true,
    backendURL: origin,
    backendFallbackURL: '',
  };
  return `export default {
  ...${JSON.stringify(options)},
  async authorization() { return ${JSON.stringify('Bearer ' + env.BACKEND_API_TOKEN)}; },
};
`;
}
