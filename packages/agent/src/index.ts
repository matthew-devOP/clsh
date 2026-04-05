// @mtwsh/agent -- entry point
// Starts the local server, PTY sessions, tunnel, and prints QR code

import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { loadConfig } from './config.js';
import { initDatabase } from './db.js';
import { generateBootstrapToken, hashToken } from './auth.js';
import { createAppServer, startServer, updateAllowedOrigins } from './server.js';
import { setupWebSocketHandler } from './ws-handler.js';
import { PTYManager } from './pty-manager.js';
import { createTunnel, printAccessInfo, startTunnelMonitor, registerShutdownHandlers, getTunnelUrl } from './tunnel.js';
import { isTmuxAvailable, ensureTmuxConfig } from './tmux.js';
import { checkNetworkPersistence } from './power.js';
import { getOrCreateTLSCredentials } from './tls.js';
import { initAuditLog } from './audit.js';

/**
 * Prevents macOS from sleeping while the agent is running.
 * Flags: -d (display), -i (idle), -s (system/lid-close on AC power).
 * The caffeinate process is killed automatically when the agent exits (-w).
 */
function preventSleep(): (() => void) | null {
  if (process.platform !== 'darwin') return null;
  try {
    const child = spawn('caffeinate', ['-dis', '-w', String(process.pid)], {
      stdio: 'ignore',
      detached: false,
    });
    child.on('error', () => { /* ignore */ });
    const pid = child.pid;
    console.log(`  Sleep prevention active (caffeinate pid=${String(pid ?? '?')})`);
    return () => {
      try {
        if (child.pid && !child.killed) {
          child.kill('SIGKILL');
          console.log(`  Caffeinate stopped (pid=${String(pid ?? '?')})`);
        }
      } catch { /* ignore */ }
    };
  } catch {
    console.log('  Warning: could not start caffeinate — machine may sleep');
    return null;
  }
}

/**
 * npm may strip execute permission from node-pty's spawn-helper binary
 * when installed via npx. This causes posix_spawnp to fail on all PTY
 * spawns. Fix permissions at startup if needed.
 */
function fixNodePtyPermissions(): void {
  try {
    const require = createRequire(import.meta.url);
    const ptyPkg = require.resolve('node-pty/package.json');
    const ptyDir = dirname(ptyPkg);
    const arch = process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
    const helper = join(ptyDir, 'prebuilds', arch, 'spawn-helper');
    const st = statSync(helper);
    if (!(st.mode & 0o111)) {
      chmodSync(helper, st.mode | 0o755);
    }
  } catch {
    // Not critical if we can't find/fix the helper (e.g. non-darwin, different node-pty version)
  }
}

export async function main(): Promise<void> {
  // 0. Fix node-pty spawn-helper permissions (npm/npx can strip +x)
  fixNodePtyPermissions();

  // 0a. Check if macOS is configured for lid-close networking
  checkNetworkPersistence();

  // 0b. Prevent macOS from sleeping while the agent is running
  const stopCaffeinate = preventSleep();

  // 1. Load configuration
  const config = loadConfig();

  // 2. Initialize database
  const { db, statements } = initDatabase(config.dbPath);

  // 3. Generate bootstrap token and store its hash
  let currentBootstrapToken = generateBootstrapToken();
  const tokenId = randomUUID();
  const tokenHash = hashToken(currentBootstrapToken);
  statements.insertBootstrapToken.run(tokenId, tokenHash);

  // 4. tmux session persistence (control mode -CC for scrollback support)
  //    Falls back to raw PTY if tmux is not installed or MTWSH_NO_TMUX=1
  let tmuxEnabled = false;
  let tmuxConfPath: string | null = null;

  if (config.tmuxDisabled) {
    console.log('  Session persistence disabled (MTWSH_NO_TMUX=1)');
  } else if (!isTmuxAvailable()) {
    console.log('  Sessions are ephemeral (tmux not found — install tmux for session persistence)');
  } else {
    tmuxConfPath = ensureTmuxConfig();
    tmuxEnabled = true;
    console.log('  Session persistence active (tmux control mode)');
  }

  // 5. Create HTTP(S) + WebSocket server
  // Only use self-signed TLS for local Wi-Fi mode (when no tunnel provides HTTPS).
  // When Tailscale/ngrok/SSH handles HTTPS, we serve plain HTTP on localhost.
  const useLocalTLS = config.tunnelMethod === 'local';
  const tlsCredentials = useLocalTLS ? getOrCreateTLSCredentials() : null;
  const auditStatements = initAuditLog(db);
  const { httpServer, wss } = createAppServer(config, statements, tlsCredentials, auditStatements);

  // 6. Set up PTY manager and WebSocket handler
  const ptyManager = new PTYManager({
    tmuxEnabled,
    tmuxConfPath,
    dbStatements: statements,
    defaultShell: config.defaultShell,
  });

  // 7. Recover sessions from previous server run (tmux sessions survive restarts)
  if (tmuxEnabled) {
    const recovered = ptyManager.rediscoverAll();
    if (recovered.length > 0) {
      console.log(`  Recovered ${String(recovered.length)} session(s) from previous run`);
    }
  }

  const isTokenRevoked = (jti: string): boolean => !!statements.isTokenRevoked.get(jti);
  setupWebSocketHandler(wss, ptyManager, config.jwtSecret, isTokenRevoked);

  // 8. Start HTTP server (auto-finds open port if configured port is busy)
  const actualPort = await startServer(httpServer, config.port);
  if (actualPort !== config.port) {
    console.log(`  Agent running on port ${String(actualPort)} (${String(config.port)} was busy)`);
  }

  // 9. Create tunnel — default: Tailscale (private network). Use TUNNEL=ngrok|ssh|local to override.
  const tunnelPort = config.webPort !== config.port ? config.webPort : actualPort;
  if (!config.tunnelMethod) {
    console.log('  Connecting via Tailscale (private network)...');
  } else {
    console.log(`  Tunnel mode: ${config.tunnelMethod}`);
  }
  const tunnel = await createTunnel(tunnelPort, config.ngrokAuthtoken, config.ngrokStaticDomain, config.tunnelMethod, !!tlsCredentials);

  // 10. Set allowed origins for CORS and WebSocket origin checks
  updateAllowedOrigins(actualPort, tunnel.url, config.webPort);

  // 11. Print clean startup info
  printAccessInfo(tunnel.url, currentBootstrapToken, tunnel.method);

  // 12. Monitor tunnel health — auto-recovers after sleep/wake or SSH death
  const stopTunnelMonitor = startTunnelMonitor((newUrl, method) => {
    // Tunnel was recreated with a (possibly new) URL — reprint access info and update origins
    updateAllowedOrigins(actualPort, newUrl, config.webPort);
    printAccessInfo(newUrl, currentBootstrapToken, method);
  });

  // 13. Listen for Enter key to regenerate QR code with new one-time token.
  //     Works in both TTY mode (npx mtwsh-dev) and piped mode (turbo / npm run dev).
  try {
    if (process.stdin.setRawMode) process.stdin.setRawMode(true);
  } catch { /* not a TTY — line-buffered input still works */ }
  process.stdin.resume();
  process.stdin.on('data', (key: Buffer) => {
    const ch = key[0];
    // Ctrl+C or 'q' → graceful shutdown
    if (ch === 3 || ch === 113 /* q */ || ch === 81 /* Q */) {
      process.kill(process.pid, 'SIGINT');
      return;
    }
    // Enter key: \r in raw mode, \n in line-buffered/piped mode
    if (ch === 13 || ch === 10) {
      currentBootstrapToken = generateBootstrapToken();
      const newTokenId = randomUUID();
      const newTokenHash = hashToken(currentBootstrapToken);
      statements.insertBootstrapToken.run(newTokenId, newTokenHash);
      const tunnelUrl = getTunnelUrl();
      if (tunnelUrl) {
        printAccessInfo(tunnelUrl, currentBootstrapToken, tunnel.method);
      }
    }
  });
  {
    const dim = '\x1b[2m';
    const o = '\x1b[38;5;208m';
    const r = '\x1b[0m';
    console.log(`${dim}  Commands:${r}`);
    console.log(`${dim}    ${o}Enter${r}${dim} — generate new QR code${r}`);
    console.log(`${dim}    ${o}q${r}${dim}     — quit (clean shutdown)${r}`);
    console.log(`${dim}    ${o}Ctrl+C${r}${dim} — quit (clean shutdown)${r}`);
    console.log('');
  }

  // 14. Register graceful shutdown handlers
  registerShutdownHandlers(() => {
    try {
      if (process.stdin.setRawMode) process.stdin.setRawMode(false);
    } catch { /* ignore */ }
    process.stdin.pause();
    stopCaffeinate?.();
    stopTunnelMonitor();
    ptyManager.destroyAll(); // Kills control clients but leaves tmux sessions alive
    db.close();
    httpServer.close();
  });
}

// Auto-run when this file is the direct entry point (e.g. `tsx src/index.ts` or `node dist/index.js`).
// When imported by the CLI package, MTWSH_CLI=1 is set so we skip auto-run.
if (!process.env['MTWSH_CLI']) {
  main().catch((err: unknown) => {
    console.error('Fatal error starting mtwsh agent:', err);
    process.exit(1);
  });
}
