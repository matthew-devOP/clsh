import { useState, useMemo, useCallback } from 'react';
import { CLAUDE_CHEATSHEET } from '../lib/claude-cheatsheet';
import type { CheatsheetSection, CheatsheetCommand } from '../lib/cheatsheet';
import { setAppClipboard } from '../lib/app-clipboard';

const PINNED_KEY = 'mtwsh_pinned_claude_commands';

function getPinnedCommands(): Set<string> {
  try {
    const stored = localStorage.getItem(PINNED_KEY);
    return stored ? new Set(JSON.parse(stored) as string[]) : new Set();
  } catch {
    return new Set();
  }
}

function savePinnedCommands(pinned: Set<string>): void {
  try {
    localStorage.setItem(PINNED_KEY, JSON.stringify([...pinned]));
  } catch { /* ignore */ }
}

function commandKey(sectionId: string, keys: string): string {
  return `${sectionId}::${keys}`;
}

interface ClaudeCheatsheetPanelProps {
  onClose: () => void;
}

export function ClaudeCheatsheetPanel({ onClose }: ClaudeCheatsheetPanelProps) {
  const [search, setSearch] = useState('');
  const [lang, setLang] = useState<'en' | 'ro'>('en');
  const [pinned, setPinned] = useState<Set<string>>(getPinnedCommands);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<string | null>(null);

  const togglePin = useCallback((key: string) => {
    setPinned(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      savePinnedCommands(next);
      return next;
    });
  }, []);

  const copyToClipboard = useCallback((text: string, key: string) => {
    setAppClipboard(text);
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    });
  }, []);

  const filteredSections = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return CLAUDE_CHEATSHEET;
    return CLAUDE_CHEATSHEET
      .map(section => ({
        ...section,
        commands: section.commands.filter(cmd =>
          cmd.keys.toLowerCase().includes(q) ||
          cmd.descEn.toLowerCase().includes(q) ||
          cmd.descRo.toLowerCase().includes(q) ||
          cmd.useCase.toLowerCase().includes(q)
        ),
      }))
      .filter(section => section.commands.length > 0);
  }, [search]);

  const pinnedCommands = useMemo(() => {
    const result: Array<{ section: CheatsheetSection; cmd: CheatsheetCommand; key: string }> = [];
    for (const section of CLAUDE_CHEATSHEET) {
      for (const cmd of section.commands) {
        const key = commandKey(section.id, cmd.keys);
        if (pinned.has(key)) {
          result.push({ section, cmd, key });
        }
      }
    }
    return result;
  }, [pinned]);

  const renderCommand = (cmd: CheatsheetCommand, sectionId: string) => {
    const key = commandKey(sectionId, cmd.keys);
    const isPinned = pinned.has(key);
    const isCopied = copiedKey === key;
    const desc = lang === 'en' ? cmd.descEn : cmd.descRo;

    return (
      <div
        key={key}
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8,
          padding: '8px 10px',
          background: isPinned ? 'rgba(139,92,246,0.06)' : '#0d0d0d',
          border: `1px solid ${isPinned ? 'rgba(139,92,246,0.2)' : '#1a1a1a'}`,
          borderRadius: 6,
          marginBottom: 4,
        }}
      >
        <button
          onClick={() => togglePin(key)}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            fontSize: 12,
            color: isPinned ? '#8b5cf6' : '#333',
            padding: 0,
            marginTop: 2,
            flexShrink: 0,
          }}
          title={isPinned ? 'Unpin' : 'Pin'}
        >
          {isPinned ? '★' : '☆'}
        </button>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
            <code
              style={{
                fontSize: 11,
                color: '#8b5cf6',
                background: '#1a0a2e',
                padding: '2px 6px',
                borderRadius: 3,
                whiteSpace: 'nowrap',
              }}
            >
              {cmd.keys}
            </code>
          </div>
          <div style={{ fontSize: 10, color: '#999', lineHeight: 1.4 }}>{desc}</div>
          {cmd.useCase && (
            <div style={{ fontSize: 9, color: '#555', marginTop: 3, fontStyle: 'italic' }}>
              {cmd.useCase}
            </div>
          )}
        </div>

        <button
          onClick={() => copyToClipboard(cmd.keys, key)}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            fontSize: 10,
            color: isCopied ? '#28c840' : '#444',
            padding: '2px 4px',
            flexShrink: 0,
            marginTop: 2,
          }}
          title="Copy to clipboard"
        >
          {isCopied ? '✓' : '⎘'}
        </button>
      </div>
    );
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: '#060606',
        zIndex: 120,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: "'JetBrains Mono', monospace",
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid #1a1a1a',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: '#8b5cf6', letterSpacing: '0.1em' }}>
            CLAUDE CODE
          </span>
          <button
            onClick={() => setLang(l => l === 'en' ? 'ro' : 'en')}
            style={{
              background: '#161616',
              border: '1px solid #222',
              borderRadius: 4,
              color: '#888',
              fontSize: 9,
              padding: '2px 8px',
              cursor: 'pointer',
            }}
          >
            {lang === 'en' ? 'EN → RO' : 'RO → EN'}
          </button>
        </div>
        <button
          onClick={onClose}
          style={{ background: 'none', border: 'none', color: '#555', fontSize: 16, cursor: 'pointer' }}
        >
          ✕
        </button>
      </div>

      {/* Search */}
      <div style={{ padding: '8px 16px', borderBottom: '1px solid #1a1a1a', flexShrink: 0 }}>
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search Claude Code commands..."
          style={{
            width: '100%',
            background: '#111',
            border: '1px solid #222',
            borderRadius: 6,
            padding: '8px 12px',
            color: '#ccc',
            fontSize: 12,
            outline: 'none',
            fontFamily: 'inherit',
          }}
        />
      </div>

      {/* Section tabs */}
      <div
        style={{
          display: 'flex',
          gap: 4,
          padding: '8px 16px',
          overflowX: 'auto',
          borderBottom: '1px solid #1a1a1a',
          flexShrink: 0,
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <button
          onClick={() => setActiveSection(null)}
          style={{
            background: activeSection === null ? 'rgba(139,92,246,0.15)' : '#111',
            border: `1px solid ${activeSection === null ? '#8b5cf6' : '#222'}`,
            borderRadius: 4,
            color: activeSection === null ? '#8b5cf6' : '#666',
            fontSize: 9,
            padding: '4px 8px',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          All
        </button>
        {pinnedCommands.length > 0 && (
          <button
            onClick={() => setActiveSection('__pinned__')}
            style={{
              background: activeSection === '__pinned__' ? 'rgba(139,92,246,0.15)' : '#111',
              border: `1px solid ${activeSection === '__pinned__' ? '#8b5cf6' : '#222'}`,
              borderRadius: 4,
              color: activeSection === '__pinned__' ? '#8b5cf6' : '#666',
              fontSize: 9,
              padding: '4px 8px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            ★ Pinned ({pinnedCommands.length})
          </button>
        )}
        {CLAUDE_CHEATSHEET.map(section => (
          <button
            key={section.id}
            onClick={() => setActiveSection(section.id)}
            style={{
              background: activeSection === section.id ? 'rgba(139,92,246,0.15)' : '#111',
              border: `1px solid ${activeSection === section.id ? '#8b5cf6' : '#222'}`,
              borderRadius: 4,
              color: activeSection === section.id ? '#8b5cf6' : '#666',
              fontSize: 9,
              padding: '4px 8px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {section.icon} {lang === 'en' ? section.titleEn : section.titleRo}
          </button>
        ))}
      </div>

      {/* Commands list */}
      <div style={{ flex: 1, overflow: 'auto', padding: '8px 16px', WebkitOverflowScrolling: 'touch' }}>
        {activeSection === '__pinned__' && pinnedCommands.length > 0 && (
          <div>
            <div style={{ fontSize: 11, color: '#8b5cf6', fontWeight: 700, marginBottom: 8 }}>
              ★ Pinned Commands
            </div>
            {pinnedCommands.map(({ cmd, section }) => renderCommand(cmd, section.id))}
          </div>
        )}

        {activeSection !== '__pinned__' && filteredSections
          .filter(s => !activeSection || s.id === activeSection)
          .map(section => (
            <div key={section.id} style={{ marginBottom: 16 }}>
              <div style={{
                fontSize: 11,
                color: '#8b5cf6',
                fontWeight: 700,
                marginBottom: 8,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}>
                <span>{section.icon}</span>
                <span>{lang === 'en' ? section.titleEn : section.titleRo}</span>
                <span style={{ color: '#333', fontWeight: 400 }}>({section.commands.length})</span>
              </div>
              {section.commands.map(cmd => renderCommand(cmd, section.id))}
            </div>
          ))}

        {filteredSections.length === 0 && search && (
          <div style={{ textAlign: 'center', color: '#555', fontSize: 12, marginTop: 40 }}>
            No commands matching "{search}"
          </div>
        )}
      </div>
    </div>
  );
}
