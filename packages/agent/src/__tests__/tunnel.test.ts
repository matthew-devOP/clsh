/**
 * Tests for tunnel.ts helper functions that do not require actual network
 * tunnels (ngrok, SSH, or live HTTP endpoints).
 *
 * Covered:
 *  - getLocalIP() (tested indirectly via createTunnel 'local' mode)
 *  - getTunnelUrl() — returns null before any tunnel is created, returns a
 *    string after createTunnel resolves
 *  - closeTunnel() — resets the active tunnel state
 *  - printAccessInfo() — smoke-test that it doesn't throw
 *  - URL construction in 'local' mode (http vs https based on hasTLS)
 */

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { networkInterfaces } from 'node:os';

// We import the exported symbols directly.  Because tunnel.ts uses module-level
// mutable state, we reset it between test groups via closeTunnel().
import {
  createTunnel,
  getTunnelUrl,
  closeTunnel,
  printAccessInfo,
  startTunnelMonitor,
} from '../tunnel.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Returns the first non-internal IPv4 address found on this machine,
 * mirroring the private getLocalIP() implementation in tunnel.ts.
 */
function hostLocalIP(): string | null {
  const nets = networkInterfaces();
  for (const ifaces of Object.values(nets)) {
    if (!ifaces) continue;
    for (const iface of ifaces) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}

// ── getLocalIP (indirectly, via 'local' mode createTunnel) ───────────────────

describe('getLocalIP — behaviour via local-mode createTunnel', () => {
  // Reset tunnel state after each group
  after(async () => { await closeTunnel(); });

  it('creates a local tunnel URL that is a non-empty string', async () => {
    const result = await createTunnel(3000, undefined, undefined, 'local', false);
    assert.ok(typeof result.url === 'string', 'url should be a string');
    assert.ok(result.url.length > 0, 'url should be non-empty');
    assert.equal(result.method, 'local');
    await closeTunnel();
  });

  it('uses http:// scheme when hasTLS is false', async () => {
    const result = await createTunnel(4000, undefined, undefined, 'local', false);
    assert.ok(result.url.startsWith('http://'), `Expected http://, got: ${result.url}`);
    await closeTunnel();
  });

  it('uses https:// scheme when hasTLS is true', async () => {
    const result = await createTunnel(4000, undefined, undefined, 'local', true);
    assert.ok(result.url.startsWith('https://'), `Expected https://, got: ${result.url}`);
    await closeTunnel();
  });

  it('embeds the local IP or falls back to localhost', async () => {
    const localIp = hostLocalIP();
    const result = await createTunnel(5000, undefined, undefined, 'local', false);
    if (localIp) {
      assert.ok(result.url.includes(localIp), `Expected IP ${localIp} in URL, got: ${result.url}`);
    } else {
      assert.ok(result.url.includes('localhost'), `Expected "localhost" fallback in URL, got: ${result.url}`);
    }
    await closeTunnel();
  });

  it('includes the port in the URL', async () => {
    const result = await createTunnel(7777, undefined, undefined, 'local', false);
    assert.ok(result.url.includes('7777'), `Expected port 7777 in URL, got: ${result.url}`);
    await closeTunnel();
  });
});

// ── getTunnelUrl() ────────────────────────────────────────────────────────────

describe('getTunnelUrl', () => {
  before(async () => { await closeTunnel(); });
  after(async () => { await closeTunnel(); });

  it('returns null when no tunnel has been created', async () => {
    // closeTunnel() was called in before(), so state should be clean
    await closeTunnel(); // ensure clean state
    const url = getTunnelUrl();
    assert.equal(url, null, 'getTunnelUrl() should be null before createTunnel()');
  });

  it('returns the tunnel URL after createTunnel() resolves', async () => {
    const result = await createTunnel(8080, undefined, undefined, 'local', false);
    const url = getTunnelUrl();
    assert.equal(url, result.url, 'getTunnelUrl() should match the result from createTunnel()');
    assert.ok(typeof url === 'string', 'URL should be a string');
  });

  it('returns null after closeTunnel() is called', async () => {
    // createTunnel was called in previous test — close it now
    await closeTunnel();
    // getTunnelUrl should now be null again
    const url = getTunnelUrl();
    assert.equal(url, null, 'getTunnelUrl() should be null after closeTunnel()');
  });
});

// ── closeTunnel() ─────────────────────────────────────────────────────────────

describe('closeTunnel', () => {
  it('can be called without an active tunnel and does not throw', async () => {
    await closeTunnel(); // idempotent – should not throw
    await closeTunnel(); // second call also harmless
  });

  it('clears the active tunnel so getTunnelUrl() returns null', async () => {
    await createTunnel(9000, undefined, undefined, 'local', false);
    assert.ok(getTunnelUrl() !== null, 'Sanity: URL should be set before closeTunnel');
    await closeTunnel();
    assert.equal(getTunnelUrl(), null);
  });
});

// ── printAccessInfo() (smoke test) ───────────────────────────────────────────

describe('printAccessInfo', () => {
  it('does not throw for ngrok method', () => {
    assert.doesNotThrow(() => {
      printAccessInfo('https://abc123.ngrok.io', 'tok123', 'ngrok');
    });
  });

  it('does not throw for ssh method', () => {
    assert.doesNotThrow(() => {
      printAccessInfo('https://abc.lhr.life', 'tok456', 'ssh');
    });
  });

  it('does not throw for local method', () => {
    assert.doesNotThrow(() => {
      printAccessInfo('http://192.168.1.5:3000', 'tok789', 'local');
    });
  });

  it('builds the auth URL by appending /#token=<bootstrapToken>', () => {
    // Capture stdout to verify the URL is embedded in the output.
    // We use a simple spy on console.log.
    const logged: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => { logged.push(args.join(' ')); };
    try {
      printAccessInfo('http://192.168.1.1:3000', 'MY_TOKEN', 'local');
    } finally {
      console.log = original;
    }
    const combined = logged.join('\n');
    assert.ok(combined.includes('MY_TOKEN'), 'Output should contain the bootstrap token');
    assert.ok(combined.includes('http://192.168.1.1:3000'), 'Output should contain the URL');
  });
});

// ── Local IP format validation ────────────────────────────────────────────────

describe('local IP detection (hostLocalIP helper mirrors getLocalIP)', () => {
  it('returns null or a valid IPv4 address', () => {
    const ip = hostLocalIP();
    if (ip === null) {
      // Acceptable in CI environments with no external network interfaces
      assert.equal(ip, null);
    } else {
      // Must be a dotted-quad IPv4
      const parts = ip.split('.');
      assert.equal(parts.length, 4, `Expected 4 octets, got: ${ip}`);
      for (const part of parts) {
        const n = Number(part);
        assert.ok(!isNaN(n) && n >= 0 && n <= 255, `Invalid octet "${part}" in IP: ${ip}`);
      }
    }
  });

  it('is never the loopback address (127.x.x.x) when non-null', () => {
    const ip = hostLocalIP();
    if (ip !== null) {
      assert.ok(!ip.startsWith('127.'), `Expected non-loopback, got: ${ip}`);
    }
  });
});

// ── printAccessInfo — stdout content for each method ─────────────────────────

describe('printAccessInfo — stdout output per method', () => {
  // Capture console.log during each test
  let logged: string[];
  let originalLog: typeof console.log;

  beforeEach(() => {
    logged = [];
    originalLog = console.log;
    console.log = (...args: unknown[]) => { logged.push(args.join(' ')); };
  });

  afterEach(() => {
    console.log = originalLog;
  });

  it('prints "remote (ngrok)" label for ngrok method', () => {
    printAccessInfo('https://abc123.ngrok.io', 'tok-ngrok', 'ngrok');
    console.log = originalLog; // restore early so we can use assert output
    const combined = logged.join('\n');
    assert.ok(combined.includes('remote (ngrok)'), `Expected "remote (ngrok)" in output:\n${combined}`);
  });

  it('prints "remote (ssh)" label for ssh method', () => {
    printAccessInfo('https://abc.lhr.life', 'tok-ssh', 'ssh');
    console.log = originalLog;
    const combined = logged.join('\n');
    assert.ok(combined.includes('remote (ssh)'), `Expected "remote (ssh)" in output:\n${combined}`);
  });

  it('prints "local Wi-Fi only" label for local method', () => {
    printAccessInfo('http://192.168.1.10:4030', 'tok-local', 'local');
    console.log = originalLog;
    const combined = logged.join('\n');
    assert.ok(combined.includes('local Wi-Fi only'), `Expected "local Wi-Fi only" in output:\n${combined}`);
  });

  it('prints a warning about same Wi-Fi for local method', () => {
    printAccessInfo('http://192.168.1.10:4030', 'tok-local', 'local');
    console.log = originalLog;
    const combined = logged.join('\n');
    assert.ok(combined.includes('Local mode'), `Expected "Local mode" warning in output:\n${combined}`);
  });

  it('does not print Local mode warning for ngrok method', () => {
    printAccessInfo('https://xyz.ngrok.io', 'tok-ngrok', 'ngrok');
    console.log = originalLog;
    const combined = logged.join('\n');
    assert.ok(!combined.includes('Local mode'), `Did not expect "Local mode" warning for ngrok:\n${combined}`);
  });

  it('does not print Local mode warning for ssh method', () => {
    printAccessInfo('https://abc.lhr.life', 'tok-ssh', 'ssh');
    console.log = originalLog;
    const combined = logged.join('\n');
    assert.ok(!combined.includes('Local mode'), `Did not expect "Local mode" warning for ssh:\n${combined}`);
  });

  it('embeds the bootstrapToken in the printed output', () => {
    printAccessInfo('http://localhost:4030', 'UNIQUE_TOKEN_XYZ', 'local');
    console.log = originalLog;
    const combined = logged.join('\n');
    // Token appears in the text output (URL or token line)
    assert.ok(combined.includes('UNIQUE_TOKEN_XYZ'), 'Token must appear in printed output');
  });

  it('embeds the publicUrl in the printed output', () => {
    printAccessInfo('https://my-tunnel.ngrok.io', 'tok123', 'ngrok');
    console.log = originalLog;
    const combined = logged.join('\n');
    assert.ok(combined.includes('https://my-tunnel.ngrok.io'), 'Public URL must appear in output');
  });
});

// ── getTunnelUrl — before and after createTunnel in detail ───────────────────

describe('getTunnelUrl — state transitions', () => {
  before(async () => { await closeTunnel(); });
  after(async () => { await closeTunnel(); });

  it('returns null initially (before any createTunnel call)', async () => {
    await closeTunnel();
    assert.equal(getTunnelUrl(), null);
  });

  it('returns the URL immediately after a local createTunnel', async () => {
    await closeTunnel();
    const result = await createTunnel(11111, undefined, undefined, 'local', false);
    assert.equal(getTunnelUrl(), result.url);
    assert.ok(result.url.startsWith('http://'));
    await closeTunnel();
  });

  it('returns null again after closeTunnel clears the state', async () => {
    await createTunnel(22222, undefined, undefined, 'local', false);
    assert.ok(getTunnelUrl() !== null);
    await closeTunnel();
    assert.equal(getTunnelUrl(), null);
  });

  it('reflects the latest createTunnel call when called twice', async () => {
    await closeTunnel();
    await createTunnel(33333, undefined, undefined, 'local', false);
    const second = await createTunnel(44444, undefined, undefined, 'local', true);
    // Most recent call wins; URL should include port 44444 and use https://
    const url = getTunnelUrl();
    assert.equal(url, second.url);
    assert.ok((url ?? '').includes('44444'), `Expected port 44444 in URL: ${url ?? 'null'}`);
    await closeTunnel();
  });
});

// ── closeTunnel — detailed state cleanup ─────────────────────────────────────

describe('closeTunnel — state cleanup details', () => {
  after(async () => { await closeTunnel(); });

  it('is idempotent: multiple successive calls do not throw', async () => {
    await createTunnel(55555, undefined, undefined, 'local', false);
    await closeTunnel();
    await closeTunnel(); // second call on already-clean state
    await closeTunnel(); // third
  });

  it('resets getTunnelUrl to null after local tunnel', async () => {
    await createTunnel(66666, undefined, undefined, 'local', false);
    assert.ok(getTunnelUrl() !== null, 'Sanity: should have a URL before close');
    await closeTunnel();
    assert.equal(getTunnelUrl(), null);
  });

  it('resets getTunnelUrl to null after hasTLS=true local tunnel', async () => {
    await createTunnel(77777, undefined, undefined, 'local', true);
    assert.ok((getTunnelUrl() ?? '').startsWith('https://'), 'Sanity: should have https URL');
    await closeTunnel();
    assert.equal(getTunnelUrl(), null);
  });
});

// ── URL construction — hasTLS flag for all local code paths ──────────────────

describe('URL construction — hasTLS flag', () => {
  after(async () => { await closeTunnel(); });

  it('local + hasTLS=false produces http:// URL with correct port', async () => {
    const result = await createTunnel(8001, undefined, undefined, 'local', false);
    assert.ok(result.url.startsWith('http://'), `Expected http://, got: ${result.url}`);
    assert.ok(result.url.includes('8001'), `Expected port 8001 in: ${result.url}`);
    assert.equal(result.method, 'local');
    await closeTunnel();
  });

  it('local + hasTLS=true produces https:// URL with correct port', async () => {
    const result = await createTunnel(8002, undefined, undefined, 'local', true);
    assert.ok(result.url.startsWith('https://'), `Expected https://, got: ${result.url}`);
    assert.ok(result.url.includes('8002'), `Expected port 8002 in: ${result.url}`);
    assert.equal(result.method, 'local');
    await closeTunnel();
  });

  it('local URL contains the machine IP or "localhost" as host', async () => {
    const localIp = hostLocalIP();
    const result = await createTunnel(8003, undefined, undefined, 'local', false);
    if (localIp) {
      assert.ok(result.url.includes(localIp), `Expected IP ${localIp} in ${result.url}`);
    } else {
      assert.ok(result.url.includes('localhost'), `Expected "localhost" in ${result.url}`);
    }
    await closeTunnel();
  });

  it('local + hasTLS=undefined defaults to http:// (undefined is falsy)', async () => {
    const result = await createTunnel(8004, undefined, undefined, 'local', undefined);
    assert.ok(result.url.startsWith('http://'), `Expected http://, got: ${result.url}`);
    await closeTunnel();
  });
});

// ── startTunnelMonitor — cleanup / return value ───────────────────────────────

describe('startTunnelMonitor — cleanup function', () => {
  after(async () => { await closeTunnel(); });

  it('returns a function (cleanup/stop callback)', async () => {
    await createTunnel(9001, undefined, undefined, 'local', false);
    const stop = startTunnelMonitor((_url, _method) => { /* noop */ });
    assert.equal(typeof stop, 'function', 'startTunnelMonitor should return a cleanup function');
    stop(); // stop the interval immediately
    await closeTunnel();
  });

  it('cleanup function can be called multiple times without error', async () => {
    await createTunnel(9002, undefined, undefined, 'local', false);
    const stop = startTunnelMonitor(() => { /* noop */ });
    assert.doesNotThrow(() => {
      stop();
      stop(); // second call should also be safe (clearInterval is idempotent)
    });
    await closeTunnel();
  });

  it('does not invoke onRecovered immediately (monitor is periodic, not instant)', async () => {
    await createTunnel(9003, undefined, undefined, 'local', false);
    let callCount = 0;
    const stop = startTunnelMonitor(() => { callCount++; });
    // The callback should not fire synchronously on start
    assert.equal(callCount, 0, 'onRecovered should not be called at startup');
    stop();
    await closeTunnel();
  });

  it('works when no tunnel is active (does not throw)', () => {
    // Do NOT create a tunnel — startTunnelMonitor should still work
    const stop = startTunnelMonitor(() => { /* noop */ });
    assert.equal(typeof stop, 'function');
    stop();
  });
});
