# clsh Codebase Map

> **Generated:** 2026-03-20 | **Total:** ~10,841 LOC across 3 packages
> **Purpose:** Complete mapping of all source files by category and functionality

---

## Architecture Overview

```
clsh/                          Monorepo root (npm workspaces + Turborepo)
├── packages/
│   ├── agent/                 @clsh/agent — Backend server (3,107 LOC)
│   ├── web/                   @clsh/web — React PWA frontend (5,264 LOC)
│   └── cli/                   clsh-dev — CLI entry point (129 LOC)
├── docs/                      Documentation & analysis
├── scripts/                   Build scripts & git hooks
└── assets/                    Images & GIFs for README
```

---

## Package 1: `@clsh/agent` (Backend — 3,107 LOC)

### Core Server
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `server.ts` | 558 | HTTP/API | Express app, CORS, security headers, rate limiting, all REST auth endpoints, WebSocket server setup |
| `ws-handler.ts` | 395 | WebSocket | WS connection handler, JWT auth handshake (first-message pattern), message routing (stdin/resize/session CRUD), subscription model |
| `index.ts` | 202 | Entry | Orchestrates startup: permissions, config, DB, PTY, server, tunnel, QR, shutdown handlers |

### Terminal Management
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `pty-manager.ts` | 595 | PTY | PTYManager class: session lifecycle, tmux wrapping, control mode handlers, idle detection, buffer management, rediscovery |
| `control-mode-parser.ts` | 136 | tmux | tmux control mode protocol: octal decode, hex encode for send-keys, line buffering, %output/%begin/%end/%exit event parsing |
| `tmux.ts` | 118 | tmux | tmux operations: config generation, session listing, existence check, kill, pane capture, socket management |

### Authentication & Security
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `auth.ts` | 98 | Auth | Bootstrap token generation/verification (SHA-256), JWT creation (HS256, 7d) and verification with revocation check |
| `password.ts` | 49 | Auth | scrypt password hashing (N=16384, r=8, p=1) with constant-time comparison |
| `audit.ts` | 75 | Security | Audit log table, event logging (auth success/fail, logout, revoke), 30-day cleanup |
| `tls.ts` | 55 | Security | Self-signed TLS certificate generation via openssl for local Wi-Fi HTTPS |

### Infrastructure
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `tunnel.ts` | 348 | Network | 3-tier tunnel: ngrok SDK → SSH (localhost.run) → local Wi-Fi. Health monitoring, auto-recovery, QR printing |
| `config.ts` | 204 | Config | Config loading (env > .env > ~/.clsh/config.json > defaults), JWT secret persistence, shell detection |
| `db.ts` | 211 | Database | SQLite init (WAL mode), 8 tables schema, 24 prepared statements for all CRUD operations |
| `power.ts` | 30 | System | macOS tcpkeepalive check for lid-close networking |
| `types.ts` | 33 | Types | Shared TypeScript types: ShellType, ClientMessage, ServerMessage protocol |

### Tests (3,810 LOC)
| File | LOC | Covers | Tests |
|------|-----|--------|-------|
| `auth.test.ts` | ~100 | auth.ts | Token generation, JWT create/verify/revoke, 7d expiry |
| `password.test.ts` | ~45 | password.ts | scrypt hashing, verification, min length 8 |
| `audit.test.ts` | ~55 | audit.ts | Table creation, event logging, null handling |
| `db.test.ts` | ~250 | db.ts | All 8 tables CRUD, constraints, revocation |
| `control-mode-parser.test.ts` | ~200 | control-mode-parser.ts | Octal decode, hex encode, line buffer, events |
| `config.test.ts` | ~300 | config.ts | Env overrides, shell detection, JWT secret, ports |
| `tls.test.ts` | ~150 | tls.ts | Cert generation, reuse, openssl fallback |
| `tmux.test.ts` | ~150 | tmux.ts | Config content, availability, session listing |
| `pty-manager.test.ts` | ~350 | pty-manager.ts | Session lifecycle, limits, resize, env stripping |
| `server.test.ts` | ~500 | server.ts | All HTTP endpoints, headers, CORS, rate limits |
| `ws-handler.test.ts` | ~300 | ws-handler.ts | Auth flow, revocation, post-auth messages |
| `tunnel.test.ts` | ~150 | tunnel.ts | Local IP, URL construction, TLS flag |

---

## Package 2: `@clsh/web` (Frontend PWA — 5,264 LOC)

### App Shell
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `App.tsx` | 213 | Root | View routing (splash/auth/lock/grid/terminal), auth gating, lock overlay management |
| `main.tsx` | 18 | Entry | React entry point, service worker registration |
| `index.css` | 153 | Styles | Tailwind imports, custom properties, animations |

### Views & Screens
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `AuthScreen.tsx` | 346 | Auth UI | Login: QR scanner (mobile), token paste (desktop), password for returning users |
| `GridView.tsx` | 165 | Session UI | Home screen: session card grid, connection status banner, PWA install prompt |
| `TerminalView.tsx` | 184 | Terminal UI | Full-screen xterm.js with TitleBar + ContextStrip + virtual keyboard |
| `SplashScreen.tsx` | 121 | Splash | Animated CLSH logo reveal with glow effect (1.8s minimum) |

### Lock & Security UI
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `LockSetup.tsx` | 267 | Lock | First-time setup: password creation (min 8) + optional Face ID registration |
| `LockScreen.tsx` | 167 | Lock | In-app lock: Face ID button + password field, auto-locks on visibility change |

### Keyboard System
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `IOSKeyboard.tsx` | 281 | Keyboard | 6-row iOS-optimized layout: oversized letter keys, terminal special keys row |
| `MacBookKeyboard.tsx` | 228 | Keyboard | 5-row MacBook Pro layout: number row, QWERTY, modifiers, arrow cluster |
| `ContextStrip.tsx` | 77 | Keyboard | Scrollable shortcut bar: ESC, F-keys, git commit/diff, Ctrl+C |
| `SkinStudio.tsx` | 401 | Keyboard | Full-screen skin picker: 6 themes, live preview, per-key color customization |

### Session & Terminal Components
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `SessionCard.tsx` | 224 | Session | Grid card: traffic lights, name, RUN badge, terminal snapshot preview, close button |
| `NewSessionCard.tsx` | 48 | Session | "+" card to create new terminal session |
| `TitleBar.tsx` | 202 | Terminal | Terminal header: traffic lights, editable session name, grid/settings buttons |
| `TerminalPane.tsx` | 113 | Terminal | Reusable terminal pane (used in multi-pane demo mode) |
| `WorkspaceBar.tsx` | 66 | Navigation | Bottom bar with compact session indicators for quick switching |

### UI Chrome
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `SettingsPanel.tsx` | 266 | Settings | Bottom sheet: stats, keyboard skins, share access, logout button, version |
| `PWAInstallBanner.tsx` | 160 | PWA | iOS/Android install prompt with "Add to Home Screen" instructions |
| `QRScanner.tsx` | 161 | Auth | Camera-based QR scanner using jsQR, rear camera preference |
| `ConnectionOverlay.tsx` | 30 | Status | Reconnecting/disconnected overlay |
| `TrafficLights.tsx` | 13 | UI | macOS-style red/yellow/green dots |
| `NotchIndicator.tsx` | 20 | UI | Dynamic Island/notch indicator |
| `MacBookFrame.tsx` | 40 | UI | MacBook bezel frame for demo mode |
| `MenuBar.tsx` | 65 | UI | macOS-style menu bar for demo |
| `ModeIndicator.tsx` | 38 | UI | Demo/live mode badge |
| `TabBar.tsx` | 72 | UI | Tab navigation component |

### Hooks (State Management)
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `useTerminal.ts` | 274 | Terminal | xterm.js lifecycle, WebGL renderer, FitAddon, momentum scrolling, iOS keyboard suppression |
| `useSessionManager.ts` | 264 | Sessions | WebSocket lifecycle, session CRUD, output buffering (500 chunks), headless xterm snapshots |
| `useAuth.ts` | 214 | Auth | JWT storage in localStorage, bootstrap/password auth methods, URL token extraction, logout with server revocation |
| `useKeyboardState.ts` | 191 | Keyboard | Modifier toggles (sticky shift/ctrl/opt/cmd), flash animation, key repeat (400ms/60ms) |
| `useSkin.ts` | 96 | Keyboard | Skin persistence (localStorage), per-key color management |
| `useLockScreen.ts` | 80 | Lock | Lock state, visibility-change auto-lock, biometric availability check |
| `useDemo.ts` | 63 | Demo | Demo playback engine lifecycle |
| `useMode.ts` | 51 | Mode | Demo vs live mode detection via WebSocket probe |
| `useMediaQuery.ts` | 40 | Responsive | Breakpoint detection (768px), useIsMobile hook |
| `useNativeKeyboard.ts` | 26 | Keyboard | Toggle between virtual keyboard and native OS keyboard |

### Library (Utilities)
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `ws-client.ts` | 293 | WebSocket | TerminalWSClient: connection, reconnection (exp backoff), heartbeat, lifecycle awareness |
| `lock-screen.ts` | 206 | Auth | WebAuthn registration/authentication, password hashing (SHA-256), lock state management |
| `skins.ts` | 185 | Keyboard | 6 skin definitions, per-key color presets (Gamer RGB, Custom Painted) |
| `ansi-to-html.ts` | 179 | Terminal | ANSI escape code parser, HTML span generation with colors |
| `captureTerminalScreen.ts` | 115 | Terminal | Cell-by-cell xterm buffer reading, color-accurate HTML generation for previews |
| `types.ts` | 106 | Types | UI types: Session, View, SkinId, component props, keyboard types |
| `keyboard.ts` | 102 | Keyboard | Key ID → escape sequence mapping (arrows, ctrl combos, function keys) |
| `protocol.ts` | 29 | Protocol | Client/Server message types (mirrors agent types.ts) |
| `theme.ts` | 28 | Terminal | xterm.js color theme (dark background, orange cursor accent) |
| `message-bus.ts` | 24 | Pub/Sub | Simple pub/sub for routing WS messages to multiple subscribers |

### Demo System
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `demo-scripts.ts` | 238 | Demo | Scripted terminal animation sequences for landing page |
| `claude-demo.ts` | 236 | Demo | Claude Code interaction demo playback |
| `demo-engine.ts` | 140 | Demo | Demo playback engine: typing, delays, cursor simulation |
| `index.ts` | 8 | Demo | Demo module exports |

### PWA Infrastructure
| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `sw.js` | 49 | PWA | Service worker: network-first with cache fallback, API/WS exclusion |
| `manifest.json` | — | PWA | Standalone display mode, app icons, theme colors |
| `vite.config.ts` | — | Build | Vite dev server config, proxy to agent |

---

## Package 3: `clsh-dev` (CLI — 129 LOC)

| File | LOC | Category | Description |
|------|-----|----------|-------------|
| `index.ts` | 31 | Entry | `#!/usr/bin/env node` — routes to setup wizard or agent `main()` |
| `setup.ts` | 98 | Setup | Interactive readline wizard: ngrok authtoken + static domain → `~/.clsh/config.json` |

---

## Root Configuration

| File | Category | Description |
|------|----------|-------------|
| `package.json` | Workspace | npm workspaces root, scripts (dev/build/lint/test), devDependencies |
| `turbo.json` | Build | Turborepo task configuration (build, lint, typecheck, test) |
| `tsconfig.json` | TypeScript | Base config: ES2022, NodeNext, strict mode |
| `eslint.config.js` | Lint | Shared ESLint config for all packages |
| `.prettierrc` | Format | Prettier config: single quotes, trailing commas |
| `.gitignore` | Git | Ignore node_modules, dist, .env, .clsh/ |
| `scripts/pre-commit` | Git | Pre-commit hook: blocks .env files (allows .env.example) |
| `scripts/fix-node-pty.js` | Postinstall | Fixes node-pty spawn-helper execute permissions |

---

## Data Flow Map

```
PHONE (PWA)                    AGENT (Mac)                    SYSTEM
─────────────                  ───────────                    ──────

useAuth ─────────────────────→ /api/auth/bootstrap ──────────→ SQLite (bootstrap_tokens)
  │                            /api/auth/password  ──────────→ SQLite (user_password)
  │ JWT                        /api/auth/logout    ──────────→ SQLite (revoked_tokens)
  │                            /api/auth/lock/*    ──────────→ SQLite (lock_*)
  ▼
useSessionManager              ws-handler.ts
  │ WebSocket ───────────────→   auth (first msg)
  │ {type:'stdin'}  ─────────→   handleStdin ────────────────→ pty-manager.ts
  │ {type:'resize'} ─────────→   handleResize ───────────────→   │
  │ {type:'session_create'} ──→   handleSessionCreate ───────→   ▼
  │                                                           node-pty → tmux -CC → zsh/bash
  │ ◄── {type:'stdout'} ─────── onData callback ◄────────────  │
  │ ◄── {type:'session'} ────── session metadata              │
  ▼
useTerminal                    tunnel.ts
  │ xterm.js ◄── write()       ngrok/SSH/Wi-Fi
  │                            auto-recovery on sleep/wake
  ▼
IOSKeyboard / MacBookKeyboard  config.ts
  │ keyToEscapeSequence()      .env > ~/.clsh/config.json
  │ useKeyboardState
  ▼                            audit.ts
useSkin / SkinStudio           auth events → SQLite (audit_log)
  6 skins, per-key colors
```

---

## Coverage Summary (2026-03-20)

| Module | Coverage | Tests |
|--------|----------|-------|
| auth.ts | 100% | 5 |
| control-mode-parser.ts | 100% | ~30 |
| db.ts | 100% | ~25 |
| password.ts | 100% | 6 |
| audit.ts | 97% | 3 |
| tmux.ts | 80% | ~10 |
| config.ts | 78% | ~16 |
| server.ts | 75% | 30 |
| pty-manager.ts | 65% | ~60 |
| tls.ts | 51% | ~11 |
| tunnel.ts | 51% | ~8 |
| ws-handler.ts | *(14 tests, c8 instrumentation issue)* | 14 |
| **Total agent** | **58.9%** | **384** |
| **Web package** | **0%** | **0** |

---

*Last updated: 2026-03-20 — branch `app-hardening`*
