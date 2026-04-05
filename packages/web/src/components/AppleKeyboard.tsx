/**
 * AppleKeyboard — V2 iOS-style terminal keyboard.
 *
 * Layout (top to bottom):
 *   Row 0 (30px, scrollable): special chars  | / - ~ . _ = > < \ ` { } [ ] ? +  📋P  📋A
 *   Row 1 (34px, fixed):      Tab  Ctrl  Opt  Cmd  Esc  ↑  ↓  /
 *   Hidden input:             invisible <input> that triggers the native iOS keyboard
 *
 * Modifier keys (Ctrl, Opt, Cmd) are sticky — highlight orange on tap, auto-deactivate
 * after the next character is sent (either from Row 0 or the native keyboard).
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import { getAppClipboard } from '../lib/app-clipboard';

// ── Constants ─────────────────────────────────────────────────────────────────

const FLASH_DURATION = 150;
const REPEAT_DELAY = 400;
const REPEAT_INTERVAL = 60;

// ── Row 0 key definitions ─────────────────────────────────────────────────────

interface Row0Key {
  id: string;
  label: string;
  /** The string sent on press. If absent, label is sent directly. */
  data?: string;
  /** If true this is a paste key (async). */
  paste?: 'phone' | 'app';
  /** Background override */
  bgColor?: string;
}

const ROW0_KEYS: Row0Key[] = [
  { id: '|',  label: '|' },
  { id: '/',  label: '/' },
  { id: '-',  label: '-' },
  { id: '~',  label: '~' },
  { id: '.',  label: '.' },
  { id: '_',  label: '_' },
  { id: '=',  label: '=' },
  { id: '>',  label: '>' },
  { id: '<',  label: '<' },
  { id: '\\', label: '\\' },
  { id: '`',  label: '`' },
  { id: '{',  label: '{' },
  { id: '}',  label: '}' },
  { id: '[',  label: '[' },
  { id: ']',  label: ']' },
  { id: '?',  label: '?' },
  { id: '+',  label: '+' },
  { id: 'paste-phone', label: '📋P', paste: 'phone', bgColor: '#1a2a1a' },
  { id: 'paste-app',   label: '📋A', paste: 'app',   bgColor: '#1a2a1a' },
];

// ── Row 1 key definitions ─────────────────────────────────────────────────────

interface Row1Key {
  id: string;
  label: string;
  data?: string;       // direct escape sequence to send
  modifier?: 'ctrl' | 'opt' | 'cmd';
}

const ROW1_KEYS: Row1Key[] = [
  { id: 'tab',  label: 'Tab', data: '\t' },
  { id: 'ctrl', label: 'Ctrl', modifier: 'ctrl' },
  { id: 'opt',  label: 'Opt',  modifier: 'opt'  },
  { id: 'cmd',  label: 'Cmd',  modifier: 'cmd'  },
  { id: 'esc',  label: 'Esc', data: '\x1b' },
  { id: 'up',   label: '↑',   data: '\x1b[A' },
  { id: 'down', label: '↓',   data: '\x1b[B' },
  { id: 'slash', label: '/',  data: '/' },
];

// ── Component ─────────────────────────────────────────────────────────────────

export interface AppleKeyboardProps {
  onKey: (data: string) => void;
}

export function AppleKeyboard({ onKey }: AppleKeyboardProps) {
  // Modifier state (Row 1 sticky keys)
  const [ctrlActive, setCtrlActive]   = useState(false);
  const [optActive,  setOptActive]    = useState(false);
  const [cmdActive,  setCmdActive]    = useState(false);

  // Flash state for visual feedback
  const [flashingKeys, setFlashingKeys] = useState(new Set<string>());
  const flashTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // Key repeat refs
  const repeatDelayRef    = useRef<ReturnType<typeof setTimeout>  | null>(null);
  const repeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Hidden input ref (triggers iOS native keyboard)
  const inputRef = useRef<HTMLInputElement | null>(null);

  // ── Helpers ─────────────────────────────────────────────────────────────────

  /** Flash a key for visual feedback. */
  const flashKey = useCallback((keyId: string) => {
    const existing = flashTimersRef.current.get(keyId);
    if (existing) clearTimeout(existing);
    setFlashingKeys((prev) => new Set(prev).add(keyId));
    const timer = setTimeout(() => {
      setFlashingKeys((prev) => {
        const next = new Set(prev);
        next.delete(keyId);
        return next;
      });
      flashTimersRef.current.delete(keyId);
    }, FLASH_DURATION);
    flashTimersRef.current.set(keyId, timer);
  }, []);

  const stopRepeat = useCallback(() => {
    if (repeatDelayRef.current)    { clearTimeout(repeatDelayRef.current);   repeatDelayRef.current    = null; }
    if (repeatIntervalRef.current) { clearInterval(repeatIntervalRef.current); repeatIntervalRef.current = null; }
  }, []);

  // Cleanup on unmount
  useEffect(() => () => {
    stopRepeat();
    flashTimersRef.current.forEach(clearTimeout);
  }, [stopRepeat]);

  /** Send a data string, applying any active modifiers, then deactivate them. */
  const sendWithModifiers = useCallback(
    (data: string) => {
      let out = data;

      if (ctrlActive && data.length === 1) {
        const code = data.toLowerCase().charCodeAt(0) - 96;
        if (code >= 1 && code <= 26) {
          out = String.fromCharCode(code);
        }
        setCtrlActive(false);
      } else if (optActive) {
        out = '\x1b' + data;
        setOptActive(false);
      } else {
        // cmdActive has no standard terminal mapping — send raw and clear
        if (cmdActive) setCmdActive(false);
      }

      onKey(out);
    },
    [onKey, ctrlActive, optActive, cmdActive],
  );

  /** Start key repeat for a direct-data key (Row 0 or Row 1 non-modifier). */
  const startRepeat = useCallback(
    (data: string) => {
      stopRepeat();
      repeatDelayRef.current = setTimeout(() => {
        repeatIntervalRef.current = setInterval(() => {
          onKey(data);
        }, REPEAT_INTERVAL);
      }, REPEAT_DELAY);
    },
    [onKey, stopRepeat],
  );

  // Auto-focus the hidden input on mount so the iOS keyboard is ready
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // ── Row 0 handlers ───────────────────────────────────────────────────────────

  const handleRow0Press = useCallback(
    (key: Row0Key) => {
      if (key.paste === 'phone') {
        flashKey(key.id);
        navigator.clipboard.readText().then((text) => {
          if (text) onKey(text);
        }).catch(() => { /* permission denied or not available */ });
        return;
      }
      if (key.paste === 'app') {
        flashKey(key.id);
        const text = getAppClipboard();
        if (text) onKey(text);
        return;
      }
      flashKey(key.id);
      const data = key.data ?? key.label;
      sendWithModifiers(data);
      startRepeat(data);
    },
    [flashKey, sendWithModifiers, startRepeat, onKey],
  );

  const handleRow0Release = useCallback(() => {
    stopRepeat();
  }, [stopRepeat]);

  // ── Row 1 handlers ───────────────────────────────────────────────────────────

  const handleRow1Press = useCallback(
    (key: Row1Key) => {
      flashKey(key.id);

      if (key.modifier === 'ctrl') { setCtrlActive((v) => !v); return; }
      if (key.modifier === 'opt')  { setOptActive((v)  => !v); return; }
      if (key.modifier === 'cmd')  { setCmdActive((v)  => !v); return; }

      if (key.data) {
        onKey(key.data);
        startRepeat(key.data);
      }
    },
    [flashKey, onKey, startRepeat],
  );

  const handleRow1Release = useCallback(() => {
    stopRepeat();
  }, [stopRepeat]);

  // ── Hidden input handlers ─────────────────────────────────────────────────────

  /** Called when the native keyboard produces visible characters. */
  const handleInput = useCallback(
    (e: React.FormEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      const char = el.value;
      el.value = '';

      if (!char) return;

      if (ctrlActive && char.length === 1) {
        const code = char.toLowerCase().charCodeAt(0) - 96;
        if (code >= 1 && code <= 26) {
          onKey(String.fromCharCode(code));
        }
        setCtrlActive(false);
      } else if (optActive) {
        onKey('\x1b' + char);
        setOptActive(false);
      } else {
        if (cmdActive) setCmdActive(false);
        onKey(char);
      }
    },
    [onKey, ctrlActive, optActive, cmdActive],
  );

  /** Called for special keys that don't produce input events (Enter, Backspace, etc.). */
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      // Let input event handle printable characters; only intercept special keys
      if (e.key === 'Enter') {
        e.preventDefault();
        onKey('\r');
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        onKey('\x7f');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onKey('\x1b');
      } else if (e.key === 'Tab') {
        e.preventDefault();
        onKey('\t');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        onKey('\x1b[A');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onKey('\x1b[B');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onKey('\x1b[D');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onKey('\x1b[C');
      }
    },
    [onKey],
  );

  // Prevent key presses on Row 0 / Row 1 from blurring the hidden input
  const preventBlur = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
  }, []);

  // ── Render helpers ───────────────────────────────────────────────────────────

  const renderRow0Key = (key: Row0Key) => {
    const isFlashing = flashingKeys.has(key.id);
    const bg = isFlashing
      ? '#f97316'
      : (key.bgColor ?? '#2c2c2e');

    return (
      <div
        key={key.id}
        onTouchStart={(e) => { e.preventDefault(); handleRow0Press(key); }}
        onTouchEnd={(e)   => { e.preventDefault(); handleRow0Release(); }}
        onTouchCancel={(e) => { e.preventDefault(); handleRow0Release(); }}
        onMouseDown={(e)  => { e.preventDefault(); handleRow0Press(key); }}
        onMouseUp={(e)    => { e.preventDefault(); handleRow0Release(); }}
        onMouseLeave={(e) => { e.preventDefault(); handleRow0Release(); }}
        style={{
          flexShrink: 0,
          width: 36,
          height: 30,
          background: bg,
          borderRadius: 5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 13,
          color: isFlashing ? '#060606' : '#e0e0e0',
          fontFamily: '"JetBrains Mono", monospace',
          cursor: 'pointer',
          touchAction: 'manipulation',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          transition: 'background 0.15s ease',
        } as React.CSSProperties}
      >
        {key.label}
      </div>
    );
  };

  const renderRow1Key = (key: Row1Key) => {
    const isFlashing = flashingKeys.has(key.id);
    const isActive =
      (key.modifier === 'ctrl' && ctrlActive) ||
      (key.modifier === 'opt'  && optActive)  ||
      (key.modifier === 'cmd'  && cmdActive);

    const bg = isFlashing
      ? '#f97316'
      : isActive
        ? '#d97706'   // orange-ish when sticky modifier is on
        : '#2c2c2e';

    return (
      <div
        key={key.id}
        onTouchStart={(e) => { e.preventDefault(); handleRow1Press(key); }}
        onTouchEnd={(e)   => { e.preventDefault(); handleRow1Release(); }}
        onTouchCancel={(e) => { e.preventDefault(); handleRow1Release(); }}
        onMouseDown={(e)  => { e.preventDefault(); handleRow1Press(key); }}
        onMouseUp={(e)    => { e.preventDefault(); handleRow1Release(); }}
        onMouseLeave={(e) => { e.preventDefault(); handleRow1Release(); }}
        style={{
          flex: 1,
          height: 34,
          background: bg,
          borderRadius: 6,
          border: `1px solid ${isActive || isFlashing ? '#f97316' : '#3a3a3c'}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 11,
          color: isFlashing ? '#060606' : isActive ? '#fff' : '#e0e0e0',
          fontFamily: '"JetBrains Mono", monospace',
          cursor: 'pointer',
          touchAction: 'manipulation',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          transition: 'background 0.15s ease',
          fontWeight: isActive ? 700 : 400,
        } as React.CSSProperties}
      >
        {key.label}
      </div>
    );
  };

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div
      data-kbd=""
      onMouseDown={preventBlur}
      onTouchStart={preventBlur}
      style={{
        background: '#1b1b1d',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        flexShrink: 0,
        width: '100%',
        boxSizing: 'border-box',
        paddingBottom: 'env(safe-area-inset-bottom)',
      } as React.CSSProperties}
    >
      {/* Row 0: Terminal special characters (scrollable) */}
      <div
        style={{
          display: 'flex',
          gap: 4,
          padding: '4px 8px',
          overflowX: 'auto',
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'none',
        } as React.CSSProperties}
      >
        {ROW0_KEYS.map(renderRow0Key)}
      </div>

      {/* Row 1: Modifier + action keys (fixed) */}
      <div
        style={{
          display: 'flex',
          gap: 4,
          padding: '4px 8px',
        }}
      >
        {ROW1_KEYS.map(renderRow1Key)}
      </div>

      {/* Hidden input — keeps focus to trigger native iOS keyboard */}
      <input
        ref={inputRef}
        type="text"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        style={{
          position: 'absolute',
          opacity: 0,
          width: 1,
          height: 1,
          top: 0,
          left: 0,
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}
