import { writeFileSync, realpathSync } from 'node:fs';
import { relative, join, sep } from 'node:path';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { beforeEach } from 'node:test';

const out = process.env.PG_HEALTH_DIR;
const isolated = Boolean(process.env.NODE_TEST_CONTEXT);
const shared = process.execArgv.some((arg, index, args) => {
  const [option, value = args[index + 1]] = arg.split('=');
  return ['--test-isolation', '--experimental-test-isolation'].includes(option) && value === 'none';
});

function childCpu(require) {
  if (!['arm64', 'x64'].includes(process.arch) || !['darwin', 'linux'].includes(process.platform)) return;
  try {
    const original = process.emitWarning;
    let ffi;
    try {
      process.emitWarning = function (warning, ...args) {
        if (!String(warning).includes('FFI')) original.call(this, warning, ...args);
      };
      ffi = require('node:ffi');
    } finally {
      process.emitWarning = original;
    }
    const darwin = process.platform === 'darwin';
    const library = darwin ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6';
    const { functions } = ffi.dlopen(library, { getrusage: { arguments: ['int32', 'buffer'], return: 'int32' } });
    const usec = (buffer, offset) => darwin ? buffer.readInt32LE(offset) : Number(buffer.readBigInt64LE(offset));
    return () => {
      const buffer = Buffer.alloc(256);
      if (functions.getrusage(-1, buffer) !== 0) return;
      return Number(buffer.readBigInt64LE(0)) + usec(buffer, 8) / 1e6 +
        Number(buffer.readBigInt64LE(16)) + usec(buffer, 24) / 1e6;
    };
  } catch {
    return undefined;
  }
}

if (out && (isolated || shared)) {
  const require = createRequire(import.meta.url);
  const root = realpathSync(process.env.PG_HEALTH_ROOT || process.cwd());
  const entry = process.argv[1];
  const item = isolated && entry ? relative(root, realpathSync(entry)).split(sep).join('/') : process.env.PG_HEALTH_ONLY || '(suite)';
  delete process.env.PG_HEALTH_DIR;

  let executed = 0;
  beforeEach(() => { executed++; });
  let spawns = 0;
  const childProcess = require('node:child_process');
  const proto = childProcess.ChildProcess.prototype;
  const spawn = proto.spawn;
  proto.spawn = function (...args) { spawns++; return spawn.apply(this, args); };
  for (const name of ['spawnSync', 'execSync', 'execFileSync']) {
    const original = childProcess[name];
    childProcess[name] = function (...args) { spawns++; return original.apply(this, args); };
  }
  syncBuiltinESMExports();

  const childSeconds = childCpu(require);
  process.on('exit', (code) => {
    if (!executed) return;
    const record = {
      wall: { [item]: performance.now() / 1000 },
      spawns: { [item]: spawns },
      executed: { [item]: executed },
      failed: code ? [item] : [],
      complete: code === 0,
      runtime: process.versions.node.split('.').slice(0, 2).join('.'),
    };
    if (childSeconds && item !== '(suite)') {
      const children = childSeconds();
      if (children !== undefined) {
        const cpu = process.cpuUsage();
        record.cpu = { [item]: (cpu.user + cpu.system) / 1e6 + children };
      }
    }
    writeFileSync(join(out, `node-${process.pid}.json`), JSON.stringify(record));
  });
}
