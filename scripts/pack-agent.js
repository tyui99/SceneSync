import './prepare-agent.js';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../examples/agent/', import.meta.url));
const output = path.resolve(process.argv[2] || 'shenzhen-guide.aix');
const override = process.env.SCENESYNC_HUD_ORIGIN;
const config = override
  ? await (await import('./scenesync-network.mjs')).hudSource(override)
  : null;
const stage = await mkdtemp(path.join(tmpdir(), 'shenzhen-guide-'));
try {
  // Each build uses a fresh staging directory but shares the project's AIX identity.
  const identityDirectory = path.join(app, '.aix');
  await mkdir(identityDirectory, { recursive: true });
  await symlink(identityDirectory, path.join(stage, '.aix'), 'junction');
  for (const name of [
    'app.js',
    'app.json',
    'package.json',
    'pages',
    'workers',
    'assets',
    'lib/agora-aiui',
  ]) {
    await cp(path.join(app, name), path.join(stage, name), { recursive: true });
  }
  const target = path.join(stage, 'configuration.js');
  if (config) {
    await writeFile(target, config, { mode: 0o600 });
  } else {
    const local = path.join(app, 'configuration.local.js');
    await copyFile(existsSync(local) ? local : path.join(app, 'configuration.js'), target);
  }
  const cli = fileURLToPath(import.meta.resolve('@yodaos-pkg/aix-cli'));
  if (!config) {
    execFileSync(process.execPath, [cli, 'pack', stage, '-o', output, '-O'], { stdio: 'inherit' });
  } else {
    // Commit only a completed private AIX. Never pass credentials on the command line.
    const scratch = await mkdtemp(path.join(path.dirname(output), '.venue-'));
    const packed = path.join(scratch, 'hud.aix');
    const mask = process.umask(0o077);
    try {
      execFileSync(process.execPath, [cli, 'pack', stage, '-o', packed, '-O'], { stdio: 'pipe' });
      await rename(packed, output);
    } catch {
      throw new Error('AIX 打包失败。请检查 AIUI 页面、SDK 与交付目录权限，原调试包保持不变。');
    } finally {
      process.umask(mask);
      await rm(scratch, { recursive: true, force: true });
    }
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
