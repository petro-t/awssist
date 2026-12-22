import { randomUUID } from 'node:crypto';
import { ChildProcess, spawn } from 'node:child_process';
import { createConnection, createServer } from 'node:net';
import { BrowserWindow, ipcMain } from 'electron';
import { makeCredentialsProvider } from '../aws/credentials';
import type { TunnelRequest, TunnelStatus } from '@shared/types';

/**
 * Briefly bind a TCP server on 127.0.0.1:<port> to probe availability. If
 * something else is already listening, bind returns EADDRINUSE and we know
 * not to even spawn the AWS CLI — otherwise `aws ssm start-session` would
 * hang indefinitely in "starting", since the wrapper python process doesn't
 * always exit when session-manager-plugin's bind fails.
 */
async function probePort(port: number): Promise<{ ok: true } | { ok: false; reason: string }> {
  return new Promise((resolve) => {
    const probe = createServer();
    const done = (result: { ok: true } | { ok: false; reason: string }): void => {
      try {
        probe.removeAllListeners();
      } catch {
        /* ignore */
      }
      try {
        probe.close();
      } catch {
        /* ignore */
      }
      resolve(result);
    };
    probe.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        done({
          ok: false,
          reason:
            `Local port ${port} is already in use on 127.0.0.1. ` +
            `Stop whatever is bound to it (e.g. an older AWSsist tunnel, or a local server) — or pick a different local port and try again.`,
        });
      } else if (err.code === 'EACCES') {
        done({
          ok: false,
          reason: `Permission denied binding port ${port}. Ports below 1024 require sudo; pick a higher port (e.g. 15432).`,
        });
      } else {
        done({ ok: false, reason: `${err.code ?? 'Error'}: ${err.message}` });
      }
    });
    probe.once('listening', () => done({ ok: true }));
    probe.listen(port, '127.0.0.1');
  });
}

/**
 * The bind probe above isn't enough on macOS/BSD: Node binds with SO_REUSEADDR,
 * so 127.0.0.1:<port> binds fine even when another process listens on the
 * wildcard address (*:<port>) or on ::1 — and session-manager-plugin then
 * fails to bind and loops. Actually connecting catches those listeners.
 */
function probeConnect(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = createConnection({ host, port });
    const finish = (inUse: boolean): void => {
      sock.removeAllListeners();
      sock.destroy();
      resolve(inUse);
    };
    sock.setTimeout(timeoutMs, () => finish(false));
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}

async function checkPortFree(port: number): Promise<{ ok: true } | { ok: false; reason: string }> {
  const [v4, v6] = await Promise.all([probeConnect('127.0.0.1', port), probeConnect('::1', port)]);
  if (v4 || v6) {
    return {
      ok: false,
      reason:
        `Local port ${port} is already in use (something is accepting connections on ${v4 ? '127.0.0.1' : '[::1]'}:${port}). ` +
        `Stop whatever is bound to it — or pick a different local port and retry.`,
    };
  }
  return probePort(port);
}

/** How long a tunnel may sit in "starting" before we give up. No auto-retry. */
const STARTUP_TIMEOUT_MS = 5_000;

/**
 * Output that means the session can never come up. session-manager-plugin
 * keeps retrying on its own after a failed local bind instead of exiting, so
 * we kill it on the first sign of trouble and leave retrying to the user.
 */
const FATAL_STARTUP_OUTPUT = /address already in use|bind: |retrying|reconnect|unable to start|cannot perform start session/i;
const FATAL_RUNNING_OUTPUT = /address already in use|bind: /i;

interface Tunnel {
  status: TunnelStatus;
  proc?: ChildProcess;
  killTimer?: NodeJS.Timeout;
}

const tunnels = new Map<string, Tunnel>();

function broadcast(payload: TunnelStatus): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('tunnel:update', payload);
  }
}

function broadcastRemoval(id: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('tunnel:remove', id);
  }
}

function snapshot(t: Tunnel): TunnelStatus {
  return { ...t.status };
}

/**
 * Kill the tunnel and every child it spawned (notably session-manager-plugin,
 * which actually holds the local listening socket). We rely on `detached: true`
 * having put the aws CLI process into its own process group so we can address
 * the whole group with a negative PID.
 */
function killTunnelTree(t: Tunnel): void {
  const proc = t.proc;
  if (!proc || proc.exitCode !== null) return;
  const pid = proc.pid;
  if (!pid) return;

  // Try graceful first: SIGTERM to the whole process group.
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }

  // If it doesn't die within the grace period, escalate to SIGKILL on the group.
  if (t.killTimer) clearTimeout(t.killTimer);
  t.killTimer = setTimeout(() => {
    if (proc.exitCode === null) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
    }
  }, 3000);
}

function fail(tunnel: Tunnel, reason: string): TunnelStatus {
  tunnel.status.state = 'error';
  tunnel.status.error = reason;
  broadcast(snapshot(tunnel));
  return snapshot(tunnel);
}

async function startTunnel(req: TunnelRequest): Promise<TunnelStatus> {
  const id = randomUUID();
  const status: TunnelStatus = {
    id,
    label: req.label,
    profile: req.profile,
    region: req.region,
    bastionInstanceId: req.bastionInstanceId,
    targetHost: req.targetHost,
    remotePort: req.remotePort,
    localPort: req.localPort,
    state: 'starting',
    startedAt: new Date().toISOString(),
  };
  const tunnel: Tunnel = { status };
  tunnels.set(id, tunnel);
  broadcast(snapshot(tunnel));

  // Pre-flight port checks. Fail fast and cleanly when the port is taken — the
  // alternative is `aws ssm start-session` hanging/retrying in "starting".
  // Errored entries stay in the registry until the user retries or dismisses.
  const clash = Array.from(tunnels.values()).find(
    (t) =>
      t.status.id !== id &&
      t.status.localPort === req.localPort &&
      (t.status.state === 'starting' || t.status.state === 'running'),
  );
  if (clash) {
    return fail(
      tunnel,
      `Local port ${req.localPort} is already used by the AWSsist tunnel "${clash.status.label}". ` +
        `Stop that tunnel or pick a different local port and retry.`,
    );
  }
  const probe = await checkPortFree(req.localPort);
  if (!probe.ok) return fail(tunnel, probe.reason);

  const args = [
    'ssm',
    'start-session',
    '--target',
    req.bastionInstanceId,
    '--document-name',
    'AWS-StartPortForwardingSessionToRemoteHost',
    '--parameters',
    `host=${req.targetHost},portNumber=${req.remotePort},localPortNumber=${req.localPort}`,
    '--region',
    req.region,
  ];

  // Resolve fresh credentials via AWSsist's own refresh-aware resolver and pass
  // them as env vars rather than `--profile`. Passing the profile would let the
  // AWS CLI pick up expired temp creds left in ~/.aws/credentials by
  // "Start session", which fails the SSM handshake with ExpiredTokenException.
  let credentialEnv: Record<string, string>;
  try {
    const creds = await makeCredentialsProvider(req.profile)();
    credentialEnv = {
      AWS_ACCESS_KEY_ID: creds.accessKeyId,
      AWS_SECRET_ACCESS_KEY: creds.secretAccessKey,
      AWS_REGION: req.region,
      AWS_DEFAULT_REGION: req.region,
    };
    if (creds.sessionToken) credentialEnv.AWS_SESSION_TOKEN = creds.sessionToken;
  } catch (err) {
    return fail(
      tunnel,
      err instanceof Error ? err.message : `Failed to resolve credentials for ${req.profile}`,
    );
  }

  // Start from our own env, drop any inherited profile selection, then layer in
  // the freshly-resolved keys so the CLI uses those rather than a config profile.
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...credentialEnv, AWS_PAGER: '' };
  delete childEnv.AWS_PROFILE;
  delete childEnv.AWS_DEFAULT_PROFILE;

  const proc = spawn('aws', args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
    // detached: true puts the child (and its session-manager-plugin grandchild)
    // into its own process group, which we can later signal as a unit.
    detached: true,
  });
  tunnel.proc = proc;
  status.pid = proc.pid;

  let bootBuffer = '';
  const tail = (): string => bootBuffer.split('\n').slice(-5).join('\n').trim();

  // Give up on the first fatal line rather than letting the plugin retry.
  const checkFatal = (): void => {
    if (bootBuffer.length > 16_384) bootBuffer = bootBuffer.slice(-8_192);
    const pattern =
      status.state === 'starting' ? FATAL_STARTUP_OUTPUT : status.state === 'running' ? FATAL_RUNNING_OUTPUT : null;
    if (pattern && pattern.test(bootBuffer)) {
      status.state = 'error';
      status.error = tail() || `Tunnel failed on local port ${req.localPort}.`;
      broadcast(snapshot(tunnel));
      killTunnelTree(tunnel);
    }
  };

  proc.stdout?.on('data', (chunk: Buffer) => {
    bootBuffer += chunk.toString();
    // session-manager-plugin prints "Waiting for connections..." when bound.
    if (status.state === 'starting' && /Waiting for connections/i.test(bootBuffer)) {
      status.state = 'running';
      broadcast(snapshot(tunnel));
    }
    checkFatal();
  });
  proc.stderr?.on('data', (chunk: Buffer) => {
    bootBuffer += chunk.toString();
    checkFatal();
  });

  proc.on('error', (err) => {
    status.state = 'error';
    status.error = err.message;
    broadcast(snapshot(tunnel));
  });

  // Hard startup deadline: if there's no "Waiting for connections" line within
  // STARTUP_TIMEOUT_MS, tear it down and report. The user can retry manually.
  const startupTimer = setTimeout(() => {
    if (status.state === 'starting') {
      const t = tail();
      status.state = 'error';
      status.error =
        `Tunnel did not establish within ${STARTUP_TIMEOUT_MS / 1000} seconds.` +
        (t ? `\n\n${t}` : ' The bastion may not have SSM access, or the local port may be taken.');
      broadcast(snapshot(tunnel));
      killTunnelTree(tunnel);
    }
  }, STARTUP_TIMEOUT_MS);

  proc.on('close', (code) => {
    if (tunnel.killTimer) {
      clearTimeout(tunnel.killTimer);
      tunnel.killTimer = undefined;
    }
    clearTimeout(startupTimer);
    if (status.state !== 'error') {
      const exitedDuringStartup = status.state === 'starting';
      if (code !== 0 && code !== null) {
        status.state = 'error';
        status.error = tail() || `aws ssm start-session exited with code ${code}`;
      } else if (exitedDuringStartup) {
        // Clean exit before we ever saw "Waiting for connections" — something
        // gave up before binding. Treat as a failure so the dialog shows red
        // rather than a misleading "stopped" green-tinged neutral.
        status.state = 'error';
        status.error =
          tail() || 'aws ssm start-session exited before the tunnel finished establishing.';
      } else {
        status.state = 'stopped';
      }
    }
    tunnel.proc = undefined;
    broadcast(snapshot(tunnel));

    // Stopped tunnels drop out of the registry once the process is gone so the
    // next tunnel on this port doesn't see a phantom. Errored ones stay until
    // the user retries or dismisses them.
    if (status.state === 'stopped') {
      setTimeout(() => {
        if (tunnels.get(id) === tunnel) {
          tunnels.delete(id);
          broadcastRemoval(id);
        }
      }, 1500);
    }
  });

  return snapshot(tunnel);
}

async function stopTunnel(id: string): Promise<void> {
  const t = tunnels.get(id);
  if (!t) return;
  killTunnelTree(t);
}

function waitForExit(t: Tunnel, timeoutMs: number): Promise<void> {
  const proc = t.proc;
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    proc.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function removeEntry(id: string): void {
  if (tunnels.delete(id)) broadcastRemoval(id);
}

/** Manually re-run a failed/stopped tunnel with the same parameters. */
async function retryTunnel(id: string): Promise<TunnelStatus> {
  const t = tunnels.get(id);
  if (!t) throw new Error('Tunnel not found — it may have been dismissed.');
  if (t.status.state === 'running' || t.status.state === 'starting') {
    throw new Error('Tunnel is still active. Stop it before retrying.');
  }
  // Make sure the previous process (if any) has released the port first.
  killTunnelTree(t);
  await waitForExit(t, 3500);
  removeEntry(id);
  const s = t.status;
  return startTunnel({
    profile: s.profile,
    region: s.region,
    bastionInstanceId: s.bastionInstanceId,
    targetHost: s.targetHost,
    remotePort: s.remotePort,
    localPort: s.localPort,
    label: s.label,
  });
}

/** Remove a failed/stopped tunnel from the list. */
function dismissTunnel(id: string): void {
  const t = tunnels.get(id);
  if (!t) return;
  if (t.status.state === 'running' || t.status.state === 'starting') return;
  killTunnelTree(t);
  removeEntry(id);
}

function listTunnels(): TunnelStatus[] {
  return Array.from(tunnels.values()).map((t) => snapshot(t));
}

/** Stop every tunnel that runs under one of these profiles. */
export function stopTunnelsForProfiles(profiles: string[]): void {
  const set = new Set(profiles);
  for (const t of tunnels.values()) {
    if (set.has(t.status.profile)) killTunnelTree(t);
  }
}

export function shutdownAllTunnels(): void {
  for (const t of tunnels.values()) killTunnelTree(t);
}

export function registerTunnelHandlers(): void {
  ipcMain.handle('tunnel:start', (_e, req: TunnelRequest) => startTunnel(req));
  ipcMain.handle('tunnel:stop', (_e, id: string) => stopTunnel(id));
  ipcMain.handle('tunnel:list', () => listTunnels());
  ipcMain.handle('tunnel:retry', (_e, id: string) => retryTunnel(id));
  ipcMain.handle('tunnel:dismiss', (_e, id: string) => dismissTunnel(id));
}
