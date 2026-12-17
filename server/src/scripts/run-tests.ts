/**
 * Runs every src/scripts/test-phase*.ts suite against an ISOLATED test database.
 *
 *   npm test                 # all suites
 *   npm test -- 2 3 54       # only phases 2, 3 and 54
 *
 * Each run: drops the test database (default mongodb://localhost:27017/kpriet-fms-test,
 * override with TEST_MONGODB_URI), seeds it with the base + full sample data, starts a
 * private API server on TEST_API_PORT (default 5099) connected to it, runs the suites, and
 * stops the server. Your development database is never touched.
 */
import { spawn, spawnSync, ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';

const SCRIPTS_DIR = path.resolve(process.cwd(), 'src', 'scripts');
const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://localhost:27017/kpriet-fms-test';
const TEST_API_PORT = Number(process.env.TEST_API_PORT || 5099);
const TEST_API_URL = `http://localhost:${TEST_API_PORT}/api`;
const SUITE_TIMEOUT_MS = 180_000;
// Every multi-institution test database starts with this; only these are ever dropped
const TEST_DB_PREFIX = 'fctest_';
const TEST_FILE_ROOT = path.resolve(process.cwd(), 'test-files');

// Suites report results in a few different formats; any of these means a failure
const FAILURE_PATTERNS = [
  /✗ FAIL/,
  /\[FAIL\]/,
  /execution failed/i,
  /\b[1-9]\d* FAILED\b/,
  /Total Failed:\s*[1-9]/i,
  /FAILED:\s*[1-9]/,
];

// Every child process gets the test database; the API URL points at the private test server
const testEnv: NodeJS.ProcessEnv = {
  ...process.env,
  MONGODB_URI: TEST_DB_URI,
  // HTTP calls go through institution A's URL; TEST_API_ROOT is the bare API for cross-institution tests
  TEST_API_URL: `${TEST_API_URL}/t/testa`,
  TEST_API_ROOT: TEST_API_URL,
  PORT: String(TEST_API_PORT),
  NODE_ENV: 'development',
  // Emails go to a separate outbox folder that phase 60 reads
  MAIL_OUTBOX_DIR: 'mail-outbox-test',
  SMTP_HOST: '',
  // The test API never backs up on a timer; phase 79 runs the scheduler directly
  BACKUP_EVERY_HOURS: '0',
  AUTOMATION_EVERY_HOURS: '0',
  // Licensed sources point at the Phase 7 suite's local stand-in, never the real services
  SCOPUS_API_BASE: `http://127.0.0.1:${Number(process.env.TEST_STUB_PORT || 5098)}/scopus`,
  WOS_API_BASE: `http://127.0.0.1:${Number(process.env.TEST_STUB_PORT || 5098)}/wos`,
  // The ERP suite's stand-in runs on this machine
  ERP_ALLOW_PRIVATE_HOSTS: `127.0.0.1:${Number(process.env.TEST_STUB_PORT || 5098)}`,
  // Every test institution may use one-click demo sign-in, whatever the local .env limits it to
  DEMO_INSTITUTIONS: '',
  // Tests never call the paid AI service; phase 61 checks the AI routes with AI switched off
  GEMINI_API_KEY: '',
  // Multi-institution: a separate platform registry and test-only institution databases.
  // Suites run as institution A ("testa"); institution B ("testb") exists for isolation tests.
  PLATFORM_DB_NAME: `${TEST_DB_PREFIX}platform`,
  TENANT_DB_PREFIX: `${TEST_DB_PREFIX}t_`,
  FC_TENANT: 'testa',
  TENANT_STATUS_CACHE_MS: '0',
  // Files written by tests and seeds go to a throwaway folder, never the real institution folders
  FILE_STORAGE_ROOT: TEST_FILE_ROOT,
  BACKUP_DIR: path.join(TEST_FILE_ROOT, 'backups'),
};

interface SuiteResult {
  name: string;
  ok: boolean;
  reason?: string;
  durationMs: number;
}

const phaseNumber = (file: string) => Number(/test-phase(\d+)/.exec(file)?.[1] ?? 0);

function discoverSuites(filter: string[]): string[] {
  return fs
    .readdirSync(SCRIPTS_DIR)
    .filter((f) => /^test-phase[\w-]+\.ts$/.test(f))
    .filter((f) => filter.length === 0 || filter.includes(String(phaseNumber(f))))
    .sort((a, b) => phaseNumber(a) - phaseNumber(b) || a.localeCompare(b));
}

function runTsx(
  script: string,
  timeoutMs = SUITE_TIMEOUT_MS,
  args: string[] = [],
  env: NodeJS.ProcessEnv = {}
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    // Quote arguments with spaces: on Windows the command goes through a shell
    const quoted = args.map((a) => (/\s/.test(a) ? `"${a}"` : a));
    const child = spawn('npx', ['tsx', script, ...quoted], {
      cwd: process.cwd(),
      shell: process.platform === 'win32',
      // Own process group on Linux/macOS so a timeout can stop npx, tsx and node together
      detached: process.platform !== 'win32',
      env: { ...testEnv, ...env },
    });
    let output = '';
    let timedOut = false;
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const timer = setTimeout(() => {
      timedOut = true;
      output += `\n✗ FAIL: suite timed out after ${timeoutMs / 1000}s\n`;
      stopProcessTree(child, 'SIGKILL');
    }, timeoutMs);
    // 'exit' rather than 'close': a leftover grandchild holding the pipes must not stall the run
    child.on('exit', (code) => {
      clearTimeout(timer);
      setTimeout(() => resolve({ code: timedOut ? 1 : code, output }), 200);
    });
  });
}

async function prepareDatabase() {
  if (!/test/i.test(new URL(TEST_DB_URI.replace(/^mongodb(\+srv)?:\/\//, 'http://')).pathname)) {
    throw new Error(`Refusing to reset "${TEST_DB_URI}": the test database name must contain "test".`);
  }
  await mongoose.connect(TEST_DB_URI);
  await mongoose.connection.dropDatabase();
  // Drop the previous run's platform registry and institution databases (test prefix only)
  const client = mongoose.connection.getClient();
  for (const { name } of (await client.db('admin').admin().listDatabases()).databases) {
    if (name.startsWith(TEST_DB_PREFIX)) await client.db(name).dropDatabase();
  }
  await mongoose.disconnect();
  fs.rmSync(TEST_FILE_ROOT, { recursive: true, force: true });

  const step = async (script: string, args: string[] = [], env: NodeJS.ProcessEnv = {}) => {
    const { code, output } = await runTsx(script, 300_000, args, env);
    if (code !== 0) throw new Error(`${script} ${args.join(' ')} failed:\n${output.slice(-2000)}`);
  };
  // Two institutions: A gets the full sample data, B only the base seed (same account emails on purpose)
  await step('src/scripts/tenant-register.ts', ['--code', 'testa', '--name', 'Test Institution A', '--domain', 'college.edu']);
  await step('src/scripts/tenant-register.ts', ['--code', 'testb', '--name', 'Test Institution B', '--domain', 'college.edu']);
  await step('src/scripts/seed.ts', [], { FC_TENANT: 'testa' });
  await step('src/scripts/seed-sample.ts', [], { FC_TENANT: 'testa' });
  await step('src/scripts/seed.ts', [], { FC_TENANT: 'testb' });
}

const API_LOG = path.resolve(process.cwd(), 'test-api.log');
let apiExited: string | null = null;

async function startTestApi(): Promise<ChildProcess> {
  // A server already on the port (e.g. left over from an interrupted run) would be tested
  // instead of the current code, so refuse to start rather than test the wrong thing.
  const existing = await fetch(`${TEST_API_URL}/health`).then(() => true, () => false);
  if (existing) {
    throw new Error(
      `Port ${TEST_API_PORT} is already in use, probably by a test API left over from an earlier run. ` +
        'Stop that process (or set TEST_API_PORT) and run the tests again.'
    );
  }
  const child = spawn('npx', ['tsx', 'src/server.ts'], {
    cwd: process.cwd(),
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
    env: testEnv,
  });
  let log = '';
  const logFile = fs.createWriteStream(API_LOG);
  child.stdout?.on('data', (d) => { log += d; logFile.write(d); });
  child.stderr?.on('data', (d) => { log += d; logFile.write(d); });
  child.on('exit', (code) => {
    apiExited = `Test API exited unexpectedly (code ${code}). Last log lines:\n${log.split('\n').slice(-15).join('\n')}`;
  });
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${TEST_API_URL}/health`);
      const body = (await res.json()) as { message?: string };
      if (body.message?.includes('API is running')) return child;
      throw new Error(`Port ${TEST_API_PORT} is used by another application (set TEST_API_PORT).`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Port')) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  child.kill();
  throw new Error(`Test API did not start on port ${TEST_API_PORT}:\n${log.slice(-1500)}`);
}

/** Stops a child and everything it started (npx → tsx → node). */
function stopProcessTree(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM') {
  if (!child.pid) return;
  // Wait for taskkill: the runner exits right after this, and an async kill could leave the API running
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: true, stdio: 'ignore' });
  else {
    try {
      process.kill(-child.pid, signal); // the whole process group (spawned with detached: true)
    } catch {
      child.kill(signal);
    }
  }
}

async function main() {
  const filter = process.argv.slice(2);
  const suites = discoverSuites(filter);
  if (suites.length === 0) {
    console.error('No matching test suites found.');
    process.exit(1);
  }

  console.log(`Preparing isolated test database ${TEST_DB_URI} ...`);
  await prepareDatabase();
  console.log(`Starting test API on port ${TEST_API_PORT} ...\n`);
  const api = await startTestApi();

  const results: SuiteResult[] = [];
  try {
    for (const suite of suites) {
      process.stdout.write(`▶ ${suite.padEnd(24)} `);
      const started = Date.now();
      const { code, output } = await runTsx(path.join('src', 'scripts', suite));
      const durationMs = Date.now() - started;
      const failedLine = output.split('\n').find((line) => FAILURE_PATTERNS.some((p) => p.test(line)));
      const ok = code === 0 && !failedLine;
      results.push({ name: suite, ok, reason: failedLine?.trim() || (ok ? undefined : `exit code ${code}`), durationMs });
      const secs = (durationMs / 1000).toFixed(1);
      console.log(ok ? `✓ passed (${secs}s)` : `✗ FAILED (${secs}s)\n    ${results[results.length - 1].reason}`);
      if ((!ok && process.env.TEST_VERBOSE) || process.env.TEST_VERBOSE === 'all') console.log(output.slice(-8000));
      if (apiExited) {
        console.log(`\n${apiExited}\n(full log: ${API_LOG})`);
        break;
      }
    }
  } finally {
    apiExited = apiExited ?? 'stopped';
    stopProcessTree(api);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} suites passed (test database: ${TEST_DB_URI}).`);
  if (failed.length > 0) {
    console.log(`Failed: ${failed.map((r) => r.name).join(', ')}`);
    console.log(`Re-run one with: MONGODB_URI=${TEST_DB_URI} PLATFORM_DB_NAME=${TEST_DB_PREFIX}platform TENANT_DB_PREFIX=${TEST_DB_PREFIX}t_ FC_TENANT=testa TEST_API_URL=${TEST_API_URL}/t/testa npx tsx src/scripts/<suite>`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
