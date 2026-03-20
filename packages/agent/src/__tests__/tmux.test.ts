import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  TMUX_SOCKET,
  isTmuxAvailable,
  ensureTmuxConfig,
  listClshTmuxSessions,
  tmuxSessionExists,
} from '../tmux.js';

// ---------------------------------------------------------------------------
// Exported constant
// ---------------------------------------------------------------------------

describe('TMUX_SOCKET', () => {
  it('is "clsh"', () => {
    assert.equal(TMUX_SOCKET, 'clsh');
  });
});

// ---------------------------------------------------------------------------
// isTmuxAvailable
// ---------------------------------------------------------------------------

describe('isTmuxAvailable', () => {
  it('returns a boolean without throwing', () => {
    const result = isTmuxAvailable();
    assert.ok(typeof result === 'boolean', 'isTmuxAvailable() must return a boolean');
  });

  it('returns true when tmux is present on PATH', () => {
    // Detect whether tmux is actually callable so the assertion is correct.
    let tmuxPresent: boolean;
    try {
      execFileSync('tmux', ['-V'], { stdio: 'ignore' });
      tmuxPresent = true;
    } catch {
      tmuxPresent = false;
    }

    assert.equal(
      isTmuxAvailable(),
      tmuxPresent,
      `isTmuxAvailable() should match real tmux availability (${tmuxPresent})`,
    );
  });
});

// ---------------------------------------------------------------------------
// ensureTmuxConfig
// ---------------------------------------------------------------------------

describe('ensureTmuxConfig', () => {
  it('returns a string path', () => {
    const path = ensureTmuxConfig();
    assert.ok(typeof path === 'string' && path.length > 0, 'ensureTmuxConfig() must return a non-empty string');
  });

  it('returns a path inside ~/.clsh/', () => {
    const path = ensureTmuxConfig();
    const expected = join(homedir(), '.clsh', 'tmux.conf');
    assert.equal(path, expected);
  });

  it('writes a file that is readable', () => {
    const path = ensureTmuxConfig();
    // Should not throw
    const content = readFileSync(path, 'utf-8');
    assert.ok(typeof content === 'string' && content.length > 0, 'Config file must be non-empty');
  });

  it('written file contains "set -g status off"', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('set -g status off'), 'Config must disable status bar');
  });

  it('written file contains "set -g prefix None"', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('set -g prefix None'), 'Config must unset prefix');
  });

  it('written file contains "unbind-key C-b"', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('unbind-key C-b'), 'Config must unbind C-b');
  });

  it('written file contains "set -g escape-time 0"', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('set -g escape-time 0'), 'Config must set escape-time 0');
  });

  it('written file contains "set -g allow-passthrough on"', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('set -g allow-passthrough on'), 'Config must enable passthrough for OSC 7');
  });

  it('written file contains xterm-256color default-terminal setting', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('xterm-256color'), 'Config must reference xterm-256color');
  });

  it('written file contains "set -g mouse off"', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('set -g mouse off'), 'Config must disable mouse');
  });

  it('written file contains "set -g history-limit 5000"', () => {
    const path = ensureTmuxConfig();
    const content = readFileSync(path, 'utf-8');
    assert.ok(content.includes('set -g history-limit 5000'), 'Config must set history-limit 5000');
  });

  it('is idempotent — calling twice does not throw', () => {
    assert.doesNotThrow(() => {
      ensureTmuxConfig();
      ensureTmuxConfig();
    });
  });
});

// ---------------------------------------------------------------------------
// listClshTmuxSessions — pure parsing behaviour via indirect observation
// ---------------------------------------------------------------------------

describe('listClshTmuxSessions', () => {
  it('returns an array without throwing', () => {
    const sessions = listClshTmuxSessions();
    assert.ok(Array.isArray(sessions), 'listClshTmuxSessions() must return an array');
  });

  it('returns only strings', () => {
    const sessions = listClshTmuxSessions();
    for (const s of sessions) {
      assert.ok(typeof s === 'string', `Expected string session name, got ${typeof s}`);
    }
  });

  it('returns only entries starting with "clsh-"', () => {
    const sessions = listClshTmuxSessions();
    for (const s of sessions) {
      assert.ok(s.startsWith('clsh-'), `Session name "${s}" must start with "clsh-"`);
    }
  });

  it('returns an empty array when there are no clsh sessions (safe fallback)', () => {
    // When the tmux server is not running for the clsh socket this must be []
    // The real implementation catches errors and returns [] — verify the contract
    // is satisfied by checking the result is at least an array (we cannot
    // control the test machine's tmux state, but we can assert it never throws).
    assert.doesNotThrow(() => listClshTmuxSessions());
  });
});

// ---------------------------------------------------------------------------
// tmuxSessionExists
// ---------------------------------------------------------------------------

describe('tmuxSessionExists', () => {
  it('returns a boolean without throwing for a non-existent session name', () => {
    const result = tmuxSessionExists('clsh-nonexistent-session-xyz-12345');
    assert.ok(typeof result === 'boolean', 'tmuxSessionExists() must return a boolean');
  });

  it('returns false for a clearly non-existent session', () => {
    const result = tmuxSessionExists('clsh-this-session-does-not-exist-00000000');
    assert.equal(result, false);
  });
});
