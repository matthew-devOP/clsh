import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeTmuxOctal,
  encodeInputAsHex,
  buildSendKeysCommands,
  parseControlLine,
  ControlModeLineBuffer,
} from '../control-mode-parser.js';
import type { ControlModeEvent } from '../control-mode-parser.js';

// -------------------------------------------------------------------------
// decodeTmuxOctal
// -------------------------------------------------------------------------

describe('decodeTmuxOctal', () => {
  it('returns plain ASCII string unchanged', () => {
    assert.equal(decodeTmuxOctal('hello world'), 'hello world');
  });

  it('decodes \\033 to ESC (0x1B)', () => {
    assert.equal(decodeTmuxOctal('\\033'), '\x1B');
  });

  it('decodes \\012 to LF (newline)', () => {
    assert.equal(decodeTmuxOctal('\\012'), '\n');
  });

  it('decodes \\015 to CR', () => {
    assert.equal(decodeTmuxOctal('\\015'), '\r');
  });

  it('decodes \\134 to backslash', () => {
    assert.equal(decodeTmuxOctal('\\134'), '\\');
  });

  it('decodes \\000 to null character', () => {
    assert.equal(decodeTmuxOctal('\\000'), '\x00');
  });

  it('decodes multiple octal sequences in a single string', () => {
    // ESC [ 2 J — clear screen sequence stored as octal
    const encoded = '\\033[2J';
    const decoded = decodeTmuxOctal(encoded);
    assert.equal(decoded, '\x1B[2J');
  });

  it('decodes mixed plain text and octal sequences', () => {
    const encoded = 'Hello\\012World\\015';
    assert.equal(decodeTmuxOctal(encoded), 'Hello\nWorld\r');
  });

  it('handles adjacent octal sequences', () => {
    const encoded = '\\033\\015\\012';
    assert.equal(decodeTmuxOctal(encoded), '\x1B\r\n');
  });

  it('leaves partial backslash-number patterns that are not 3 digits alone', () => {
    // \12 only has 2 digits — should not be decoded
    const input = '\\12';
    assert.equal(decodeTmuxOctal(input), '\\12');
  });

  it('handles empty string', () => {
    assert.equal(decodeTmuxOctal(''), '');
  });

  it('decodes \\040 (space, octal 040 = 0x20)', () => {
    assert.equal(decodeTmuxOctal('\\040'), ' ');
  });
});

// -------------------------------------------------------------------------
// encodeInputAsHex
// -------------------------------------------------------------------------

describe('encodeInputAsHex', () => {
  it('encodes a single ASCII character', () => {
    assert.equal(encodeInputAsHex('A'), '41');
  });

  it('encodes multiple characters separated by spaces', () => {
    assert.equal(encodeInputAsHex('AB'), '41 42');
  });

  it('encodes control characters with zero-padded hex', () => {
    assert.equal(encodeInputAsHex('\x01'), '01');
    assert.equal(encodeInputAsHex('\x0d'), '0d');
  });

  it('encodes empty string to empty string', () => {
    assert.equal(encodeInputAsHex(''), '');
  });

  it('encodes "ls\\n" correctly', () => {
    assert.equal(encodeInputAsHex('ls\n'), '6c 73 0a');
  });
});

// -------------------------------------------------------------------------
// buildSendKeysCommands
// -------------------------------------------------------------------------

describe('buildSendKeysCommands', () => {
  it('returns a single command for short input', () => {
    const cmds = buildSendKeysCommands('my-pane', 'a');
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0], 'send-keys -t my-pane -H 61');
  });

  it('command starts with "send-keys -t <tmuxName> -H"', () => {
    const cmds = buildSendKeysCommands('pane-42', 'hello');
    assert.ok(cmds[0].startsWith('send-keys -t pane-42 -H '));
  });

  it('returns empty array for empty input', () => {
    const cmds = buildSendKeysCommands('pane', '');
    assert.equal(cmds.length, 0);
  });

  it('returns one command for exactly 512-byte input', () => {
    const input = 'a'.repeat(512);
    const cmds = buildSendKeysCommands('pane', input);
    assert.equal(cmds.length, 1);
  });

  it('chunks input larger than 512 bytes into multiple commands', () => {
    // 513 characters => 2 commands (512 + 1)
    const input = 'b'.repeat(513);
    const cmds = buildSendKeysCommands('pane', input);
    assert.equal(cmds.length, 2);
  });

  it('chunks 1024-byte input into exactly 2 commands', () => {
    const input = 'c'.repeat(1024);
    const cmds = buildSendKeysCommands('pane', input);
    assert.equal(cmds.length, 2);
  });

  it('chunks 1025-byte input into 3 commands', () => {
    const input = 'd'.repeat(1025);
    const cmds = buildSendKeysCommands('pane', input);
    assert.equal(cmds.length, 3);
  });

  it('encodes special characters correctly in hex', () => {
    // ESC character (0x1B)
    const cmds = buildSendKeysCommands('pane', '\x1B');
    assert.equal(cmds[0], 'send-keys -t pane -H 1b');
  });

  it('uses the provided tmuxName verbatim', () => {
    const cmds = buildSendKeysCommands('session:window.pane', 'x');
    assert.ok(cmds[0].startsWith('send-keys -t session:window.pane -H '));
  });
});

// -------------------------------------------------------------------------
// parseControlLine
// -------------------------------------------------------------------------

describe('parseControlLine', () => {
  it('returns null for non-% lines', () => {
    assert.equal(parseControlLine('hello'), null);
    assert.equal(parseControlLine(''), null);
    assert.equal(parseControlLine('   '), null);
  });

  it('parses %output line with paneId and decoded data', () => {
    const event = parseControlLine('%output %0 hello\\012world');
    assert.ok(event);
    assert.equal(event!.type, 'output');
    if (event!.type === 'output') {
      assert.equal(event.paneId, '%0');
      assert.equal(event.data, 'hello\nworld');
    }
  });

  it('parses %output with octal-encoded ESC sequence', () => {
    const event = parseControlLine('%output %1 \\033[31mred\\033[0m');
    assert.ok(event);
    assert.equal(event!.type, 'output');
    if (event!.type === 'output') {
      assert.equal(event.paneId, '%1');
      assert.equal(event.data, '\x1B[31mred\x1B[0m');
    }
  });

  it('returns null for malformed %output line (no space after paneId)', () => {
    // "%output %1" — no data after paneId → spaceIdx == -1
    const event = parseControlLine('%output %1');
    assert.equal(event, null);
  });

  it('parses %begin line', () => {
    const event = parseControlLine('%begin 1700000000 42 0');
    assert.ok(event);
    assert.equal(event!.type, 'begin');
    if (event!.type === 'begin') {
      assert.equal(event.timestamp, 1700000000);
      assert.equal(event.cmdNumber, 42);
    }
  });

  it('parses %end line', () => {
    const event = parseControlLine('%end 1700000001 42 0');
    assert.ok(event);
    assert.equal(event!.type, 'end');
    if (event!.type === 'end') {
      assert.equal(event.timestamp, 1700000001);
      assert.equal(event.cmdNumber, 42);
    }
  });

  it('parses %error line', () => {
    const event = parseControlLine('%error 1700000002 43 0');
    assert.ok(event);
    assert.equal(event!.type, 'error');
    if (event!.type === 'error') {
      assert.equal(event.timestamp, 1700000002);
      assert.equal(event.cmdNumber, 43);
    }
  });

  it('parses %exit line', () => {
    const event = parseControlLine('%exit');
    assert.ok(event);
    assert.equal(event!.type, 'exit');
  });

  it('returns null for unknown % notifications', () => {
    assert.equal(parseControlLine('%session-changed $1 main'), null);
    assert.equal(parseControlLine('%window-add @0'), null);
    assert.equal(parseControlLine('%pane-mode-changed %0'), null);
  });
});

// -------------------------------------------------------------------------
// ControlModeLineBuffer
// -------------------------------------------------------------------------

describe('ControlModeLineBuffer', () => {
  function collectEvents(feeds: string[]): ControlModeEvent[] {
    const events: ControlModeEvent[] = [];
    const buf = new ControlModeLineBuffer((e) => events.push(e));
    for (const chunk of feeds) {
      buf.feed(chunk);
    }
    return events;
  }

  it('emits an output event from a single complete line', () => {
    const events = collectEvents(['%output %0 hello\n']);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'output');
  });

  it('buffers partial lines until newline arrives', () => {
    const events: ControlModeEvent[] = [];
    const buf = new ControlModeLineBuffer((e) => events.push(e));

    buf.feed('%output %0 hel');
    assert.equal(events.length, 0, 'No event until newline');

    buf.feed('lo\n');
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'output');
    if (events[0].type === 'output') {
      assert.equal(events[0].data, 'hello');
    }
  });

  it('handles multiple complete lines in one chunk', () => {
    const events = collectEvents([
      '%begin 1700000000 1 0\n%end 1700000000 1 0\n',
    ]);
    assert.equal(events.length, 2);
    assert.equal(events[0].type, 'begin');
    assert.equal(events[1].type, 'end');
  });

  it('skips empty lines', () => {
    const events = collectEvents(['\n\n%exit\n\n']);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'exit');
  });

  it('strips trailing \\r from lines (CRLF tolerance)', () => {
    const events = collectEvents(['%exit\r\n']);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'exit');
  });

  it('does not emit event for non-% lines', () => {
    const events = collectEvents(['some random line\n']);
    assert.equal(events.length, 0);
  });

  it('handles a sequence of begin/output/end events', () => {
    const lines = [
      '%begin 1700000000 1 0\n',
      '%output %0 \\033[32mok\\033[0m\n',
      '%end 1700000000 1 0\n',
    ];
    const events = collectEvents(lines);
    assert.equal(events.length, 3);
    assert.equal(events[0].type, 'begin');
    assert.equal(events[1].type, 'output');
    assert.equal(events[2].type, 'end');

    if (events[1].type === 'output') {
      assert.equal(events[1].data, '\x1B[32mok\x1B[0m');
    }
  });

  it('handles %error event correctly', () => {
    const events = collectEvents(['%error 1700000000 99 0\n']);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'error');
    if (events[0].type === 'error') {
      assert.equal(events[0].cmdNumber, 99);
    }
  });

  it('preserves data across many small chunks', () => {
    // Feed one character at a time
    const line = '%output %0 hi\n';
    const events = collectEvents(line.split(''));
    assert.equal(events.length, 1);
    if (events[0].type === 'output') {
      assert.equal(events[0].data, 'hi');
    }
  });

  it('handles multiple pane ids in output events', () => {
    const lines = [
      '%output %0 pane-zero\n',
      '%output %1 pane-one\n',
    ];
    const events = collectEvents(lines);
    assert.equal(events.length, 2);
    if (events[0].type === 'output') assert.equal(events[0].paneId, '%0');
    if (events[1].type === 'output') assert.equal(events[1].paneId, '%1');
  });

  it('retains leftover partial line in the buffer after processing complete lines', () => {
    const events: ControlModeEvent[] = [];
    const buf = new ControlModeLineBuffer((e) => events.push(e));

    // Two complete lines plus a partial third
    buf.feed('%begin 1700000000 1 0\n%end 1700000000 1 0\n%exi');
    assert.equal(events.length, 2, 'Only two complete lines should be emitted');

    buf.feed('t\n');
    assert.equal(events.length, 3);
    assert.equal(events[2].type, 'exit');
  });
});
