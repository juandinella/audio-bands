import { copyFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const repoRoot = process.cwd();
const tempRoot = mkdtempSync(join(tmpdir(), 'audio-bands-release-'));
const sharedEnv = {
  ...process.env,
  npm_config_cache: join(tempRoot, '.npm-cache'),
};

function run(command, args, cwd = repoRoot) {
  execFileSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: sharedEnv,
  });
}

function runJson(command, args, cwd = repoRoot) {
  return execFileSync(command, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    env: sharedEnv,
  });
}

try {
  run('npm', ['run', 'build']);
  const packOutput = runJson('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', tempRoot]);
  const [{ filename, files, size }] = Object.values(JSON.parse(packOutput));
  const tarballPath = join(tempRoot, filename);
  for (const required of ['LICENSE', 'README.md', 'dist/index.js', 'dist/core-entry.js', 'dist/react-entry.js']) {
    if (!files.some((file) => file.path === required)) {
      throw new Error(`Missing published file: ${required}`);
    }
  }

  console.log(`${filename}: ${size} bytes packed`);
  const modules = join(tempRoot, 'node_modules');
  const pkg = join(modules, '@juandinella/audio-bands');
  mkdirSync(pkg, { recursive: true });
  run('tar', ['-xzf', tarballPath, '--strip-components=1', '-C', pkg]);

  // Compile against the declarations in the tarball, outside the repo's tsconfig.
  function checkConsumer(fixture) {
    const file = `${fixture}.mts`;
    copyFileSync(resolve('tests/consumer', file), join(tempRoot, file));
    run(process.execPath, [
      resolve('node_modules/typescript/bin/tsc'), '--strict', '--module', 'NodeNext',
      '--target', 'ES2022', '--verbatimModuleSyntax', file,
    ], tempRoot);
    run(process.execPath, [`${fixture}.mjs`], tempRoot);
  }
  run(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    assert.throws(() => require.resolve('react'), { code: 'MODULE_NOT_FOUND' });
    assert.equal(typeof require('@juandinella/audio-bands').AudioBands, 'function');
    assert.equal(typeof require('@juandinella/audio-bands/core').AudioBands, 'function');
  `], tempRoot);
  checkConsumer('core');
  console.log('Root and core without React: TypeScript, ESM and CommonJS OK');

  symlinkSync(resolve('node_modules/react'), join(modules, 'react'), 'dir');
  checkConsumer('react');
  run(process.execPath, ['-e', `
    require('node:assert/strict').equal(typeof require('@juandinella/audio-bands/react').useAudioBands, 'function');
  `], tempRoot);
  console.log('React hook: TypeScript, ESM and CommonJS OK');

  // Bundle each public entry independently, including shared chunks but excluding React.
  for (const entry of ['@juandinella/audio-bands', '@juandinella/audio-bands/core', '@juandinella/audio-bands/react']) {
    const { outputFiles } = await build({
      absWorkingDir: tempRoot, entryPoints: [entry], platform: 'browser', format: 'esm',
      bundle: true, minify: true, write: false, external: ['react'],
    });
    const bytes = outputFiles[0].contents;
    console.log(`${entry}: ${bytes.length} bytes minified, ${gzipSync(bytes).length} bytes gzip`);
  }
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
