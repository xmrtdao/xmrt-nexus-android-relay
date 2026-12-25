#!/usr/bin/env node
// supervisor-termux.mjs — Termux/Android adaptation of mobilemonero relay supervisor
// Single long-running process that keeps the relay (and other services) alive.
// Health-check loop restarts services that go down.
// Survives Termux session close when run under termux-services (runit).

import { spawn, execSync, execFileSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, createWriteStream, statSync, renameSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import http from 'http';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');            // ~/mobilemonero
const RELAY_DIR = join(ROOT, 'relay');         // ~/mobilemonero/relay
const DATA_DIR = join(ROOT, 'relay-data');
const LOGS_DIR = join(DATA_DIR, 'logs');
const STATE_FILE = join(DATA_DIR, 'supervisor-state.json');
const PID_FILE = join(DATA_DIR, 'supervisor.pid');
const LOG_FILE = join(LOGS_DIR, 'supervisor.log');
mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(LOGS_DIR, { recursive: true });

// ── Config ──────────────────────────────────────────────────
const CHECK_INTERVAL_MS = 30_000;              // 30s health loop
const RELAY_STARTUP_GRACE_MS = 8_000;
const HEALTH_STARTUP_GRACE_MS = 3_000;
const CRON_STARTUP_GRACE_MS = 4_000;
const ALERT_COOLDOWN_MS = 30 * 60_000;         // 30min between repeat log alerts
const MAX_RESTARTS_PER_HOUR = 6;
const PGDATA = '/data/data/com.termux/files/usr/var/lib/postgresql';
const PG_STARTUP_GRACE_MS = 6_000;

// ── Env ─────────────────────────────────────────────────────
function loadEnv() {
  const envPath = join(RELAY_DIR, '.env');
  const out = {};
  if (!existsSync(envPath)) return out;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 0) continue;
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^[\"']|[\"']$/g, '');
  }
  return out;
}
const ENV = loadEnv();

// ── Services to supervise (Termux/Android subset) ───────────
const SERVICES = [
  {
    name: 'pg',
    cmd: 'postgres',
    args: ['-D', PGDATA, '-p', '5432'],
    cwd: '/data/data/com.termux/files/usr',
    healthCheck: () => checkPg(),
    startupGrace: PG_STARTUP_GRACE_MS,
    maxRestartsPerHour: MAX_RESTARTS_PER_HOUR,
  },
  {
    name: 'relay',
    cmd: 'node',
    args: ['server.js'],
    cwd: RELAY_DIR,
    healthCheck: () => checkHttp('http://127.0.0.1:8080/health', 2000),
    startupGrace: RELAY_STARTUP_GRACE_MS,
    maxRestartsPerHour: MAX_RESTARTS_PER_HOUR,
  },
  {
    name: 'health-server',
    cmd: 'node',
    args: ['health-server.mjs'],
    cwd: RELAY_DIR,
    healthCheck: () => checkHttp('http://127.0.0.1:8088/', 2000),
    startupGrace: HEALTH_STARTUP_GRACE_MS,
    maxRestartsPerHour: MAX_RESTARTS_PER_HOUR,
  },
  {
    name: 'cron-engine-v2',
    cmd: 'node',
    args: ['cron-engine-v2.mjs'],
    cwd: RELAY_DIR,
    healthCheck: () => checkProcessByScript('cron-engine-v2.mjs'),
    startupGrace: CRON_STARTUP_GRACE_MS,
    maxRestartsPerHour: MAX_RESTARTS_PER_HOUR,
  },
  {
    name: 'cuttlefish-mcp',
    cmd: 'node',
    args: ['cuttlefish-mcp.mjs', '--http', '--port', '3120'],
    cwd: RELAY_DIR,
    healthCheck: () => checkHttp('http://127.0.0.1:3120/health', 2000),
    startupGrace: 4_000,
    maxRestartsPerHour: MAX_RESTARTS_PER_HOUR,
  },
  {
    name: 'suite-mcp',
    cmd: 'node',
    args: ['xmrtdao-suite-mcp.mjs', '--http', '--port', '3121'],
    cwd: RELAY_DIR,
    healthCheck: () => checkHttp('http://127.0.0.1:3121/health', 2000),
    startupGrace: 4_000,
    maxRestartsPerHour: MAX_RESTARTS_PER_HOUR,
  },
];

// ── State ───────────────────────────────────────────────────
function loadState() {
  const defaults = { services: {}, alerts: {} };
  try {
    if (existsSync(STATE_FILE)) {
      return { ...defaults, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) };
    }
  } catch {}
  return defaults;
}
function saveState(s) {
  try { writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); } catch {}
}
const state = loadState();
for (const svc of SERVICES) {
  if (!state.services[svc.name]) {
    state.services[svc.name] = { childPid: null, startedAt: 0, restartTimestamps: [] };
  }
}

// ── Logging ─────────────────────────────────────────────────
const isDaemon = process.argv.includes('--daemon');
function log(level, msg) {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}`;
  try { writeFileSync(LOG_FILE, line + '\n', { flag: 'a' }); } catch {}
  if (!isDaemon) console.log(line);
}

// ── Health checks ───────────────────────────────────────────
function checkHttp(url, timeoutMs) {
  return new Promise((resolve) => {
    const parsed = new URL(url);
    const req = http.request({
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname,
      method: 'GET',
      timeout: timeoutMs,
    }, (res) => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 400); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end();
  });
}

function checkProcessByScript(scriptName) {
  try {
    const out = execFileSync('pgrep', ['-f', scriptName], { encoding: 'utf8', timeout: 5000 });
    return out.trim().length > 0;
  } catch { return false; }
}

// pg_ctl status exits 0 when the cluster is up, non-zero otherwise.
function checkPg() {
  try {
    execFileSync('pg_ctl', ['-D', PGDATA, 'status'], { encoding: 'utf8', timeout: 5000 });
    return true;
  } catch { return false; }
}

function pidAlive(pid) {
  if (!pid || !Number.isFinite(pid)) return false;
  try { execSync(`kill -0 ${pid}`, { stdio: 'ignore', timeout: 3000 }); return true; }
  catch { return false; }
}

function pruneOldRestarts(svcState) {
  const cutoff = Date.now() - 60 * 60_000;
  svcState.restartTimestamps = (svcState.restartTimestamps || []).filter(t => t > cutoff);
}

function reconcileStalePids() {
  let touched = 0;
  for (const svc of SERVICES) {
    const svcState = state.services[svc.name];
    if (svcState.childPid && !pidAlive(svcState.childPid)) {
      svcState.childPid = null;
      touched++;
    }
  }
  if (touched > 0) saveState(state);
  return touched;
}

// ── Start service ───────────────────────────────────────────
function startService(svc) {
  const svcState = state.services[svc.name];
  pruneOldRestarts(svcState);
  if (svcState.restartTimestamps.length >= svc.maxRestartsPerHour) {
    log('WARN', `${svc.name}: hit ${svc.maxRestartsPerHour} restarts/hr, cooling off`);
    return;
  }
  log('INFO', `Starting ${svc.name}: ${svc.cmd} ${svc.args.join(' ')}`);
  try {
    const logBase = join(LOGS_DIR, svc.name);
    const logPath = `${logBase}.log`;
    try {
      const stats = statSync(logPath);
      if (stats.size > 10 * 1024 * 1024) {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        renameSync(logPath, `${logBase}-${timestamp}.log`);
      }
    } catch {}
    const logStream = createWriteStream(logPath, { flags: 'a' });
    const child = spawn(svc.cmd, svc.args, {
      cwd: svc.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...ENV },
    });
    child.stdout.pipe(logStream);
    child.stderr.pipe(logStream);
    child.unref();
    child.on('exit', (code, signal) => {
      const reason = code !== null ? `exit_code_${code}` : `signal_${signal}`;
      log('WARN', `${svc.name} exited (code=${code} signal=${signal})`);
      svcState.childPid = null;
      svcState.restartReason = reason;
      saveState(state);
    });
    svcState.childPid = child.pid;
    svcState.startedAt = Date.now();
    svcState.restartTimestamps.push(Date.now());
    saveState(state);
    log('INFO', `${svc.name} started with PID ${child.pid}, logging to ${logPath}`);
  } catch (e) {
    log('ERROR', `Failed to start ${svc.name}: ${e.message}`);
  }
}

// ── Supervise loop ──────────────────────────────────────────
async function superviseLoop() {
  reconcileStalePids();
  for (const svc of SERVICES) {
    const svcState = state.services[svc.name];
    const healthy = await svc.healthCheck();
    if (!healthy) {
      if (svcState.childPid && pidAlive(svcState.childPid)) {
        log('WARN', `${svc.name} health check failed (pid ${svcState.childPid}). Restarting.`);
        try { execSync(`kill ${svcState.childPid}`, { stdio: 'ignore', timeout: 3000 }); } catch {}
      } else {
        log('WARN', `${svc.name} health check failed (no tracked pid). Restarting.`);
      }
      const alertKey = `${svc.name}-down`;
      if (Date.now() - (state.alerts[alertKey] || 0) > ALERT_COOLDOWN_MS) {
        log('WARN', `${svc.name} was down. supervisor-termux.mjs is restarting it.`);
        state.alerts[alertKey] = Date.now();
        saveState(state);
      }
      setTimeout(() => startService(svc), svc.startupGrace);
    } else {
      state.alerts[`${svc.name}-down`] = 0;
    }
  }
}

// ── Main ────────────────────────────────────────────────────
async function main() {
  log('INFO', `supervisor-termux starting (pid ${process.pid}, daemon=${isDaemon})`);

  if (process.argv.includes('--status')) {
    console.log('=== supervisor-termux Status ===');
    for (const svc of SERVICES) {
      const s = state.services[svc.name];
      const healthy = await svc.healthCheck();
      console.log(`  ${svc.name}: ${healthy ? '[OK] healthy' : '[!!] DOWN'}  pid=${s.childPid}  restarts/hr=${s.restartTimestamps.length}`);
    }
    return;
  }

  reconcileStalePids();
  for (const svc of SERVICES) {
    const healthy = await svc.healthCheck();
    if (!healthy) {
      log('WARN', `Pre-flight: ${svc.name} not running. Starting.`);
      startService(svc);
      await new Promise(r => setTimeout(r, svc.startupGrace));
    } else {
      log('INFO', `Pre-flight: ${svc.name} healthy`);
    }
  }

  // Write PID file for duplicate guarding
  try { writeFileSync(PID_FILE, String(process.pid)); } catch {}

  setInterval(superviseLoop, CHECK_INTERVAL_MS);
  log('INFO', `Supervisor running. Health checks every ${CHECK_INTERVAL_MS / 1000}s.`);

  process.on('SIGINT', () => { log('INFO', 'SIGINT, exiting'); process.exit(0); });
  process.on('SIGTERM', () => { log('INFO', 'SIGTERM, exiting'); process.exit(0); });
}

main().catch(err => {
  log('ERROR', `Fatal: ${err.message}\n${err.stack}`);
  process.exit(1);
});
