# clsh Architecture Analysis

> **Agent:** Harvey (Lead Architect Analyst)
> **Model:** Claude Opus 4.6 (1M context)
> **Timestamp:** 2026-03-20T03:28:11Z
> **Repository:** `clsh` at `/Users/anonymous-dd/work/claude-controll-phone/clsh/`

---

## Table of Contents

1. [Repository Overview](#1-repository-overview)
2. [Monorepo Structure](#2-monorepo-structure)
3. [Architecture Deep Dive](#3-architecture-deep-dive)
   - 3.1 [Agent Package](#31-agent-package)
   - 3.2 [Web Package](#32-web-package)
   - 3.3 [CLI Package](#33-cli-package)
4. [API Request Flow](#4-api-request-flow)
   - 4.1 [WebSocket Connection Lifecycle](#41-websocket-connection-lifecycle)
   - 4.2 [Authentication Flow](#42-authentication-flow)
   - 4.3 [Terminal Data Flow](#43-terminal-data-flow)
   - 4.4 [Session Management](#44-session-management)
   - 4.5 [Tunnel Negotiation](#45-tunnel-negotiation)
5. [Key Files Analysis](#5-key-files-analysis)
6. [Git History Analysis](#6-git-history-analysis)
7. [Branch Analysis](#7-branch-analysis)

---

## 1. Repository Overview

**clsh** ("cloud shell" or "cli shell") is a tool that provides real terminal access to a Mac from a phone or any browser. The tagline is "Your Mac, in your pocket." It is not SSH or a terminal emulation -- it spawns actual PTY (pseudo-terminal) processes on the host machine and streams their I/O over WebSocket to a React-based PWA running in a mobile browser.

### Purpose

Allow a developer to:
- Run terminal sessions on their Mac from their phone
- Interact with Claude Code (Anthropic's CLI) from a mobile device
- Maintain persistent sessions across sleep/wake cycles via tmux
- Connect remotely via ngrok, SSH tunnels (localhost.run), or local Wi-Fi

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js >= 20, ESM modules |
| Language | TypeScript 5.7, strict mode |
| Server | Express 4, `ws` WebSocket library |
| PTY | `node-pty` (native C++ addon) |
| Session persistence | tmux control mode (-CC) |
| Database | better-sqlite3 (WAL mode) |
| Auth | JWT (jose library, HS256), scrypt password hashing |
| Tunnel | ngrok SDK, SSH (localhost.run), local Wi-Fi fallback |
| Frontend | React 18, Vite 6, Tailwind CSS 4 |
| Terminal renderer | xterm.js 5.5 with WebGL addon |
| QR scanning | jsQR |
| Build orchestration | Turborepo |
| Package manager | npm 10.8 with workspaces |

### Key URLs

- Homepage: https://clsh.dev
- GitHub: https://github.com/my-claude-utils/clsh
- npm package: `clsh-dev` (the CLI entry point)

---

## 2. Monorepo Structure

The repository uses npm workspaces with Turborepo for build orchestration. Three packages live under `packages/`:

```
clsh/
  package.json          # Root workspace config (private, not published)
  turbo.json            # Turborepo task configuration
  tsconfig.json         # Base TypeScript config (ES2022, NodeNext)
  eslint.config.js      # Shared ESLint config
  scripts/
    fix-node-pty.js     # Postinstall script for node-pty permissions
  packages/
    agent/              # @clsh/agent (v0.0.8) -- backend server
    web/                # @clsh/web (v0.0.5) -- React PWA frontend
    cli/                # clsh-dev (v0.1.9) -- npx entry point
```

### Package Dependency Graph

```
clsh-dev (CLI)
  depends on -> @clsh/agent
  depends on -> @clsh/web
```

The CLI is the published npm package (`clsh-dev`). It imports `@clsh/agent` to start the server, which serves the built `@clsh/web` dist as static files. In development, Vite runs separately and proxies `/api` and `/ws` to the agent.

### Package Roles

| Package | npm Name | Role |
|---------|----------|------|
| `packages/agent` | `@clsh/agent` | PTY manager, WebSocket server, auth, tunnel, database |
| `packages/web` | `@clsh/web` | React PWA with xterm.js, virtual keyboards, skin system |
| `packages/cli` | `clsh-dev` | npx entry point, setup wizard, orchestrates agent startup |

---

## 3. Architecture Deep Dive

### 3.1 Agent Package

The agent is the heart of clsh. It runs as a local Node.js server on the developer's Mac.

#### Startup Sequence (`index.ts`)

1. **Fix node-pty permissions** -- npm/npx can strip execute bits from the `spawn-helper` binary
2. **Check network persistence** -- Warns if `tcpkeepalive` is not configured for lid-close mode
3. **Prevent sleep** -- Spawns `caffeinate -dis -w <pid>` to keep the Mac awake
4. **Load config** -- Reads `.env`, `~/.clsh/config.json`, and environment variables
5. **Initialize SQLite database** -- Creates tables at `~/.clsh/clsh.db` with WAL mode
6. **Generate bootstrap token** -- 256-bit random, base64url encoded, stored as SHA-256 hash
7. **Check tmux availability** -- If present, creates invisible tmux config at `~/.clsh/tmux.conf`
8. **Create HTTP + WebSocket server** -- Express app with CORS, rate limiting, security headers
9. **Initialize PTY manager** -- Recovers any tmux sessions surviving from a previous run
10. **Start HTTP server** -- Auto-finds free port starting from 4030
11. **Create tunnel** -- Priority: ngrok > SSH (localhost.run) > local Wi-Fi IP
12. **Print QR code** -- ASCII art banner + QR code containing auth URL with bootstrap token
13. **Start tunnel monitor** -- Background health checks with auto-recovery after sleep/wake
14. **Listen for Enter key** -- Regenerates bootstrap token and QR code on demand
15. **Register shutdown handlers** -- SIGINT/SIGTERM for graceful cleanup

#### PTY Manager (`pty-manager.ts`)

The `PTYManager` class manages up to 8 concurrent terminal sessions. Each session can run in two modes:

**Raw PTY mode** (when tmux is unavailable):
- Spawns shells directly via `node-pty`
- No session persistence across server restarts
- Direct `pty.write()` for stdin, `pty.onData()` for stdout

**tmux Control Mode** (default when tmux is installed):
- Wraps bash/zsh/claude in `tmux -CC -L clsh new-session -s clsh-<uuid>`
- Uses a dedicated tmux socket (`clsh`) to avoid conflicts with the user's tmux
- tmux config: no status bar, no prefix key, passthrough for OSC 7, zero escape time
- Input is sent via `send-keys -H` (hex-encoded) to the tmux control client
- Output is parsed from `%output` notifications in the control mode protocol
- Sessions survive server restarts -- on next startup, `reattach()` reconnects

Key behaviors:
- **Buffer**: Last 10,000 output chunks per session for reconnection replay
- **Idle detection**: 2-second polling, 2.5-second threshold for idle status
- **CWD tracking**: Parses OSC 7 escape sequences to extract current directory
- **Name auto-update**: Session name follows `basename(cwd)` unless user-renamed
- **Sensitive env stripping**: NGROK_AUTHTOKEN, JWT_SECRET, etc. are excluded from PTY env
- **Graceful shutdown**: `destroyAll()` kills node-pty clients but leaves tmux sessions alive

#### Control Mode Parser (`control-mode-parser.ts`)

Handles the tmux control mode protocol:
- `%output %<paneId> <octal-encoded data>` -- terminal output, decoded from octal escapes
- `%begin`, `%end`, `%error` -- command response boundaries
- `%exit` -- session terminated
- Input encoding: characters are hex-encoded for `send-keys -H` commands, chunked at 512 bytes

#### WebSocket Handler (`ws-handler.ts`)

Implements a JSON-based protocol over WebSocket:

**Authentication handshake** (H5 security pattern):
- Token is sent as the first WS message (`{type:'auth', token:'...'}`) -- NOT in the query string
- 5-second timeout for auth message, then connection is closed with code 4001
- JWT verified with jose library (HS256, issuer: `clsh-agent`)

**Message routing after auth**:
- `session_create` -- spawn new PTY, subscribe client, replay buffer
- `session_subscribe` -- attach to existing session (reconnection)
- `session_close` -- kill PTY and tmux session
- `session_rename` -- update session name
- `session_list` -- enumerate active sessions
- `stdin` -- forward data to PTY
- `resize` -- update terminal dimensions (clamped to 1-500 cols, 1-200 rows)
- `ping/pong` -- application-level heartbeat (complements WS-level ping from server)

**Subscription model**: Each WebSocket client maintains a set of subscribed session IDs. Output is only forwarded to clients subscribed to that session.

#### Server (`server.ts`)

Express application with:
- **Security headers**: X-Frame-Options DENY, X-Content-Type-Options nosniff, CSP
- **Dynamic CORS**: Only allows origins from known hosts (localhost, LAN IP, tunnel URL)
- **Rate limiting**: 10 req/15min for bootstrap auth, 5 req/15min for password auth
- **Static file serving**: Serves `@clsh/web/dist/` with SPA fallback
- **WebSocket server**: 64KB max payload, origin verification, 30-second ping interval

**Auth endpoints**:
- `POST /api/auth/bootstrap` -- Exchange one-time token for 30-day JWT
- `POST /api/auth/password` -- Authenticate with server-side password
- `POST /api/auth/biometric` -- Authenticate via WebAuthn credential ID match
- `POST /api/auth/password/setup` -- Set/update password (requires JWT)
- `POST /api/auth/lock/biometric` -- Store biometric credential server-side (requires JWT)
- `POST /api/auth/lock/client-hash` -- Sync client password hash to server (requires JWT)
- `GET /api/auth/password/status` -- Check if password/biometric are configured
- `GET /api/auth/lock/state` -- Restore full lock state for PWA (requires JWT)
- `GET /api/health` -- Health check

#### Authentication (`auth.ts`)

Three auth methods:
1. **Bootstrap token** -- 256-bit random, one-time use, 5-minute TTL, hash stored in SQLite
2. **Password** -- scrypt-hashed (N=16384, r=8, p=1, 64-byte key, 16-byte salt), constant-time comparison
3. **Biometric** -- WebAuthn credential ID match against server-stored value

JWTs are HS256-signed, 30-day expiry, with random JTI. The secret is persisted at `~/.clsh/jwt_secret` so tokens survive server restarts.

#### Tunnel (`tunnel.ts`)

Three tunnel strategies, tried in priority order:

1. **ngrok** -- Uses `@ngrok/ngrok` SDK. Supports static domains. Most reliable.
2. **SSH** -- `ssh -R 80:localhost:<port> nokey@localhost.run`. Zero-install on macOS. 12-second timeout.
3. **Local** -- Falls back to local network IP (`192.168.x.x`). Phone must be on same Wi-Fi.

**Tunnel monitoring**: A 5-second interval timer detects:
- **Sleep/wake**: "Time drift" detection -- if the timer fires 15+ seconds late, the system was asleep
- **SSH death**: Process exit after tunnel was established
- **Health check**: Fetches own `/api/health` through the tunnel URL
- **Auto-recovery**: Closes dead tunnel and recreates with saved config

#### Database (`db.ts`)

SQLite via better-sqlite3 with WAL mode. Tables:

| Table | Purpose |
|-------|---------|
| `bootstrap_tokens` | One-time auth tokens (id, hash, created_at) |
| `sessions` | Authenticated session records (jwt_id, email) |
| `allowed_emails` | Email allowlist (unused currently) |
| `pty_sessions` | tmux session persistence (id, tmux_name, shell, name, cwd) |
| `user_password` | Server-side password hash (singleton row) |
| `lock_biometric` | WebAuthn credential ID + user ID (singleton row) |
| `lock_client_hash` | Client-side SHA-256 password hash for PWA restoration |

#### Config (`config.ts`)

Configuration priority: env vars > `.env` file > `~/.clsh/config.json` > defaults

Key settings:
- `PORT` (default 4030)
- `WEB_PORT` (for dev mode Vite proxy)
- `NGROK_AUTHTOKEN`, `NGROK_STATIC_DOMAIN`
- `TUNNEL` (force ngrok/ssh/local)
- `CLSH_SHELL` (bash or zsh, auto-detected)
- `CLSH_NO_TMUX` (disable tmux wrapping)

Default shell detection: tries zsh first, then bash.

### 3.2 Web Package

The web package is a React 18 PWA built with Vite 6 and Tailwind CSS 4. It renders in a mobile browser or as an installed PWA.

#### Application Architecture (`App.tsx`)

The app has five main views managed by a `View` state:

1. **SplashScreen** -- Animated CLSH logo reveal (1.8s minimum display)
2. **AuthScreen** -- QR scanner (mobile) or token paste (desktop); password/biometric for returning users
3. **LockSetup** -- First-time password + optional Face ID setup
4. **GridView** -- Session grid (iOS app switcher style), 2-column card layout
5. **TerminalView** -- Full-screen xterm.js terminal with virtual keyboard

Overlay layers: SplashScreen (z-50) > LockScreen (z-40) > Main content

#### Hooks Architecture

| Hook | Responsibility |
|------|---------------|
| `useAuth` | JWT storage in localStorage, bootstrap/password/biometric auth methods, URL token extraction |
| `useSessionManager` | WebSocket lifecycle, session CRUD, output buffering (500 chunks), headless xterm for snapshots |
| `useTerminal` | xterm.js instance lifecycle, WebGL renderer, FitAddon, momentum touch scrolling, iOS keyboard suppression |
| `useLockScreen` | Lock state management, visibility-change auto-lock, biometric availability check |
| `useSkin` | Keyboard skin persistence (localStorage), per-key color overrides |
| `useNativeKeyboard` | Toggle between virtual keyboard and native OS keyboard |
| `useKeyboardState` | Modifier toggles, key flash animation, touch/mouse handlers, key repeat (400ms delay, 60ms interval) |
| `useMediaQuery` / `useIsMobile` | Responsive breakpoint detection (768px) |
| `useMode` | Demo vs live mode detection via WebSocket probe |
| `useDemo` | Demo mode playback engine for scripted terminal animations |

#### WebSocket Client (`ws-client.ts`)

`TerminalWSClient` handles:
- **Connection**: Token sent as first message (not in URL)
- **Reconnection**: Exponential backoff (1s base, 30s max), no hard cap
- **Heartbeat**: Application-level ping every 25 seconds
- **Lifecycle awareness**: `visibilitychange` triggers immediate reconnect; `online` event does the same
- **Unauthorized handling**: WS close code 4001 or auth_error triggers token cleanup

#### Virtual Keyboards

Two keyboard implementations:

**MacBookKeyboard** -- Full 5-row MacBook Pro layout with number row, QWERTY, modifiers, and stacked arrow cluster. Key height 32px, 3.5px gap.

**IOSKeyboard** -- iOS-optimized 6-row layout: numbers (30px), letters (38px, 16px font), shift row, modifiers + space + arrows, special terminal keys (tab, brackets, pipes, etc.). Bigger letter keys for thumb typing.

Both use `useKeyboardState` for shared modifier state (sticky shift/ctrl/opt/cmd, toggle caps lock), flash feedback (150ms), and key repeat (400ms delay, 60ms interval).

#### Context Strip (`ContextStrip.tsx`)

A scrollable shortcut bar between the terminal and keyboard with:
- esc, F1, F2, F3, F5 (function keys)
- `commit` (sends `git commit\r`)
- `diff` (sends `git diff\r`)
- `plan` (sends `/plan `)
- `====` (sends Ctrl+C)

#### Session Cards (`SessionCard.tsx`)

Grid cards show:
- macOS-style traffic lights (red/yellow/green dots)
- Session name and "RUN" badge
- Terminal snapshot preview (8px font, color-accurate HTML from `captureColoredScreen`)
- Close button with confirmation overlay

#### Screen Capture (`captureTerminalScreen.ts`)

Reads xterm.js buffer cell-by-cell via the `allowProposedApi` interface, resolves foreground colors (default, RGB, 256-palette), and generates HTML with `<span style="color:...">` elements. Used for both session card previews and back-navigation snapshots.

#### Skin System

Six keyboard skins with CSS custom properties:
1. **MacBook Silver** -- Dark aluminum look
2. **iOS Terminal** -- Default, bigger keys, white labels
3. **Gamer RGB** -- Rainbow per-key colors with animation
4. **Custom Painted** -- Unique warm color per key
5. **Amber Retro** -- Phosphor terminal aesthetic
6. **Ice White** -- Light theme keyboard

Per-key color overrides stored in localStorage. `SkinStudio` component allows switching skins.

#### PWA Support

- Service worker (`sw.js`): Network-first with cache fallback for app shell
- Manifest (`manifest.json`): Standalone display mode
- `PWAInstallBanner`: Detects mobile, shows "Add to Home Screen" instructions (iOS) or native install prompt (Android)
- Lock screen: Auto-locks on `visibilitychange` to `hidden`, unlock via Face ID or password

#### Lock Screen Architecture

Two-layer security:
1. **Server-side auth** (AuthScreen): Bootstrap token, password, or biometric to get a JWT
2. **Client-side lock** (LockScreen): Password hash stored in localStorage + optional WebAuthn

On PWA re-open: Server-side password auth also restores the client-side lock state from `/api/auth/lock/state`, so the user does not need to go through LockSetup again.

### 3.3 CLI Package

The CLI package (`clsh-dev`) is minimal -- it is the npm-published entry point.

#### Entry Point (`index.ts`)

```
#!/usr/bin/env node
```

Three commands:
- `npx clsh-dev` -- Sets `CLSH_CLI=1`, imports and calls `main()` from `@clsh/agent`
- `npx clsh-dev setup` -- Interactive ngrok configuration wizard
- `npx clsh-dev --help` / `--version`

#### Setup Wizard (`setup.ts`)

Interactive readline prompts to configure ngrok:
1. Ask if user wants ngrok
2. Collect authtoken
3. Optionally collect static domain
4. Saves to `~/.clsh/config.json` (mode 0o600)

---

## 4. API Request Flow

### 4.1 WebSocket Connection Lifecycle

```
[Phone Browser]                    [Agent Server]
     |                                   |
     |-- HTTP Upgrade /ws ------------->|
     |<-- 101 Switching Protocols ------|  (verifyClient checks origin)
     |                                   |
     |-- {type:'auth', token:'JWT'} --->|  (5s timeout starts)
     |                                   |  verifyJWT()
     |<-- {type:'auth_ok'} ------------|  (sets isAlive=true, starts ping)
     |                                   |
     |-- {type:'session_list'} -------->|
     |<-- {type:'session_list', ...} ---|
     |                                   |
     |== Steady state: stdin/stdout ====|
     |                                   |
     |-- {type:'ping'} every 25s ------>|
     |<-- {type:'pong'} ---------------|
     |                                   |
     |   Server pings every 30s ------->|  (WS-level ping/pong)
     |                                   |
     |-- connection lost (sleep/wake) --|
     |                                   |
     |   visibilitychange fires -------->|  forceReconnect()
     |-- new WS connection ------------>|  (reconnectAttempts = 0)
     |-- {type:'auth', token:'JWT'} --->|
     |<-- {type:'auth_ok'} ------------|
     |-- {type:'session_list'} -------->|  (re-subscribes to all sessions)
```

### 4.2 Authentication Flow

#### First-Time (QR Code / Bootstrap Token)

```
[Mac Terminal]              [Agent]              [Phone Browser]
     |                        |                        |
     | npx clsh-dev           |                        |
     |-- generateBootstrapToken()                      |
     |-- hashToken() -> store in DB                    |
     |-- createTunnel() -> https://xxx.ngrok.io        |
     |-- printAccessInfo() -> QR code with             |
     |   https://xxx.ngrok.io/#token=<bootstrap>       |
     |                        |                        |
     |                        |   [user scans QR]      |
     |                        |                        |
     |                        |<-- GET / + #token=xxx --|
     |                        |-- serve index.html ---->|
     |                        |                        |
     |                        |   useAuth() extracts   |
     |                        |   token from URL hash  |
     |                        |                        |
     |                        |<-- POST /api/auth/bootstrap
     |                        |    {token: xxx}        |
     |                        |                        |
     |   verifyBootstrapToken()                        |
     |   (check hash, check TTL < 5min)                |
     |   deleteBootstrapToken()  (one-time use)        |
     |   createSessionJWT() -> 30-day JWT              |
     |                        |                        |
     |                        |-- {token: JWT} ------->|
     |                        |                        |
     |                        |   localStorage.setItem('clsh_jwt', JWT)
     |                        |   -> LockSetup screen  |
```

#### Returning User (Password + Biometric)

```
[Phone Browser]              [Agent]
     |                        |
     |-- GET /api/auth/password/status -->|
     |<-- {configured: true,             |
     |     biometricConfigured: true,    |
     |     credentialId: '...'}          |
     |                        |           |
     |   [Face ID prompt]     |           |
     |   WebAuthn navigator.credentials.get()
     |                        |           |
     |-- POST /api/auth/biometric ------>|
     |   {credentialId: '...'}           |
     |                        |           |
     |   (match against stored credential)
     |   createSessionJWT()              |
     |                        |           |
     |<-- {token: JWT} -----------------|
     |                        |           |
     |-- GET /api/auth/lock/state ------>|
     |<-- {clientPwdHash, credentialId,  |
     |     userId, ...}                  |
     |   restoreLockState() -> skip LockSetup
```

### 4.3 Terminal Data Flow

#### Keystroke to Output (Complete Path)

```
[Phone]                  [Agent WS Handler]           [PTYManager]           [tmux/shell]
  |                           |                           |                      |
  | user taps 'l' on          |                           |                      |
  | MacBookKeyboard            |                           |                      |
  |                           |                           |                      |
  | keyToEscapeSequence('l',  |                           |                      |
  |   shift=false, ctrl=false)|                           |                      |
  | -> 'l'                    |                           |                      |
  |                           |                           |                      |
  | handleKey('l')            |                           |                      |
  | scrollToBottom()          |                           |                      |
  | wsClient.send({           |                           |                      |
  |   type:'stdin',           |                           |                      |
  |   sessionId:'uuid',       |                           |                      |
  |   data:'l'                |                           |                      |
  | })                        |                           |                      |
  |-------------------------->|                           |                      |
  |                           | handleStdin()             |                      |
  |                           | ptyManager.write(id,'l')  |                      |
  |                           |-------------------------->|                      |
  |                           |                           |                      |
  |                           |   [tmux mode]:            |                      |
  |                           |   buildSendKeysCommands() |                      |
  |                           |   -> "send-keys -t clsh-uuid -H 6c\n"           |
  |                           |   pty.write(cmd)          |                      |
  |                           |                           |--------------------->|
  |                           |                           |                      |
  |                           |                           |  shell processes 'l' |
  |                           |                           |  terminal echoes 'l' |
  |                           |                           |                      |
  |                           |                           |<--- %output %0 \154 -|
  |                           |                           |                      |
  |                           |   ControlModeLineBuffer   |                      |
  |                           |   decodeTmuxOctal('\154') |                      |
  |                           |   -> 'l'                  |                      |
  |                           |                           |                      |
  |                           |   processSessionOutput()  |                      |
  |                           |   - update lastActivityAt |                      |
  |                           |   - status = 'run'        |                      |
  |                           |   - parseOSC7() for cwd   |                      |
  |                           |   - push to buffer        |                      |
  |                           |   - notify data listeners |                      |
  |                           |                           |                      |
  |<-- {type:'stdout',        |                           |                      |
  |     sessionId:'uuid',     |                           |                      |
  |     data:'l'}             |                           |                      |
  |                           |                           |                      |
  | messageBus.publish()      |                           |                      |
  | TerminalView subscribes   |                           |                      |
  | terminal.write('l')       |                           |                      |
  | -> xterm.js renders       |                           |                      |
```

#### Resize Flow

```
[Phone]                      [Agent]                    [tmux]
  |                            |                          |
  | ResizeObserver fires       |                          |
  | fitAddon.fit()             |                          |
  | terminal.onResize ->       |                          |
  | wsClient.send({            |                          |
  |   type:'resize',           |                          |
  |   sessionId, cols, rows    |                          |
  | })                         |                          |
  |--------------------------->|                          |
  |                            | handleResize()           |
  |                            | clamp: 1-500 cols,       |
  |                            |        1-200 rows        |
  |                            |                          |
  |   [tmux mode]:             |                          |
  |   pty.write("refresh-client -C cols,rows\n")          |
  |                            |------------------------->|
  |                            |                          |
  |   [raw mode]:              |                          |
  |   pty.resize(cols, rows)   |                          |
```

### 4.4 Session Management

#### Create Session

1. Client sends `{type:'session_create'}` (optional: `shell`, `name`)
2. PTYManager checks session limit (max 8)
3. Generates UUID, determines if tmux wrapping applies
4. Spawns PTY: `tmux -CC -L clsh -f ~/.clsh/tmux.conf new-session -s clsh-<uuid> -x <cols> -y <rows> zsh -l`
5. Wires control mode or raw handlers
6. Persists to `pty_sessions` table in SQLite
7. Sends `session` message back with id, shell, pid, name, cwd, status
8. Replays buffer to client
9. Wires live data/update/exit listeners

#### Reconnect (Server Restart)

1. On startup, `ptyManager.rediscoverAll()` reads `pty_sessions` table
2. For each row, checks if tmux session still exists (`tmux has-session -t`)
3. If alive: `capturePaneContent()` captures scrollback, then `tmux -CC attach-session -t`
4. Bootstrap buffer with captured content
5. Clean up zombie sessions (tmux sessions not in DB)

#### Close Session

1. Client sends `{type:'session_close', sessionId}`
2. PTYManager: `pty.kill()`, `killTmuxSession()`, delete from DB
3. Server sends `{type:'exit', sessionId, exitCode:0}`
4. Client removes from sessions array, cleans up headless terminal

### 4.5 Tunnel Negotiation

```
createTunnel(port, ngrokAuthtoken?, ngrokStaticDomain?, forcedMethod?)
  |
  |-- [ngrok available?]
  |     YES -> ngrok.forward({addr: port, authtoken, domain?})
  |            -> TunnelResult { url: 'https://xxx.ngrok-free.app', method: 'ngrok' }
  |     FAIL -> continue
  |
  |-- [forced 'local'?]
  |     YES -> TunnelResult { url: 'http://192.168.x.x:port', method: 'local' }
  |
  |-- [SSH tunnel]
  |     ssh -R 80:localhost:port nokey@localhost.run
  |     Parse URL from stdout/stderr (12s timeout)
  |     -> TunnelResult { url: 'https://xxx.localhost.run', method: 'ssh' }
  |     FAIL -> continue
  |
  |-- [Local fallback]
        -> TunnelResult { url: 'http://192.168.x.x:port', method: 'local' }
```

**Tunnel monitoring** runs every 5 seconds:
- Detects sleep/wake via time-drift (gap > 15s)
- Detects SSH process death via `tunnelDead` flag
- On issue: waits 2-3s for network, checks health, recreates if needed
- Calls `onRecovered` callback to update CORS origins and reprint QR

---

## 5. Key Files Analysis

### Agent Package (`packages/agent/src/`)

| File | Lines | Role |
|------|-------|------|
| `index.ts` | 197 | Entry point. Orchestrates startup: permissions, config, DB, PTY, server, tunnel, QR, shutdown |
| `server.ts` | 507 | Express app creation, CORS, rate limiting, all auth REST endpoints, static serving, WebSocket server |
| `ws-handler.ts` | 394 | WebSocket message routing, JWT auth handshake, session CRUD, stdin/resize forwarding, subscription model |
| `pty-manager.ts` | 597 | Core PTYManager class. Session lifecycle, tmux wrapping, control mode handlers, idle detection, rediscovery |
| `tmux.ts` | 119 | tmux operations: config generation, session listing, existence check, kill, pane capture |
| `control-mode-parser.ts` | 137 | tmux control mode protocol parser. Octal decoding, hex encoding, line buffering, event extraction |
| `auth.ts` | 90 | Bootstrap token generation/verification, JWT creation (30d) and verification (HS256, jose) |
| `password.ts` | 50 | scrypt password hashing and constant-time verification |
| `tunnel.ts` | 342 | Tunnel creation (ngrok/SSH/local), health monitoring, auto-recovery, QR printing |
| `config.ts` | 207 | Config loading (.env, config.json, env vars), JWT secret persistence, shell detection |
| `db.ts` | 190 | SQLite schema (7 tables), prepared statements, WAL mode initialization |
| `types.ts` | 34 | Shared TypeScript types: ShellType, ClientMessage, ServerMessage |
| `power.ts` | 31 | macOS pmset check for tcpkeepalive (lid-close networking) |

### Web Package (`packages/web/src/`)

| File | Lines | Role |
|------|-------|------|
| `App.tsx` | 213 | Root component. View routing, auth gating, splash/lock overlays, session navigation |
| `main.tsx` | 19 | React entry point, service worker registration |
| **Components** | | |
| `AuthScreen.tsx` | 398 | Login UI: QR scanner (mobile), token paste (desktop), password/biometric for returning users |
| `TerminalView.tsx` | 185 | Full-screen terminal: xterm.js + TitleBar + ContextStrip + virtual keyboard |
| `TerminalPane.tsx` | 114 | Reusable terminal pane (used in multi-pane demo mode) |
| `GridView.tsx` | 166 | Session grid with cards, connection status banner, PWA install banner |
| `SessionCard.tsx` | 225 | Individual session card: traffic lights, name, status badge, snapshot preview, delete |
| `MacBookKeyboard.tsx` | 229 | 5-row MacBook keyboard layout with all keys, arrow cluster |
| `IOSKeyboard.tsx` | 282 | 6-row iOS-optimized keyboard with bigger letter keys |
| `ContextStrip.tsx` | 78 | Shortcut bar: esc, F-keys, git commands, Ctrl+C |
| `TitleBar.tsx` | 203 | Terminal title bar: traffic lights, session name (editable), grid/settings buttons |
| `SplashScreen.tsx` | 122 | Animated logo reveal with glow effect |
| `LockScreen.tsx` | 168 | In-app lock: Face ID button + password field |
| `LockSetup.tsx` | 268 | First-time setup: password creation + optional Face ID registration |
| `QRScanner.tsx` | 162 | Camera-based QR code scanner using jsQR, rear camera preference |
| `SkinStudio.tsx` | ~200 | Skin selection and per-key color customization |
| `PWAInstallBanner.tsx` | 161 | iOS/Android install prompt |
| `SettingsPanel.tsx` | 246 | Bottom sheet: session stats, keyboard skins, share access, version |
| **Hooks** | | |
| `useAuth.ts` | 259 | Auth state, JWT persistence, URL token extraction, three auth methods |
| `useSessionManager.ts` | 265 | WS lifecycle, session CRUD, output buffering, headless xterm snapshots |
| `useTerminal.ts` | 275 | xterm.js lifecycle, WebGL, font loading, ResizeObserver, momentum scrolling |
| `useLockScreen.ts` | 81 | Lock state, visibility auto-lock, biometric check |
| `useKeyboardState.ts` | 192 | Modifier toggles, flash feedback, touch/mouse handlers, key repeat |
| `useSkin.ts` | 97 | Skin persistence, per-key color management |
| `useNativeKeyboard.ts` | 27 | Toggle for native vs virtual keyboard |
| `useMode.ts` | 52 | Demo/live mode detection via WS probe |
| `useDemo.ts` | 64 | Demo playback engine lifecycle |
| **Lib** | | |
| `ws-client.ts` | 294 | WebSocket client with reconnection, heartbeat, lifecycle awareness |
| `protocol.ts` | 30 | Shared message types (mirrors agent types.ts) |
| `types.ts` | 107 | UI types: Session, View, SkinId, component props |
| `keyboard.ts` | 103 | Key ID to escape sequence mapping |
| `lock-screen.ts` | 207 | WebAuthn registration/authentication, password hashing, lock state management |
| `message-bus.ts` | 25 | Pub/sub for routing WS messages to multiple subscribers |
| `theme.ts` | 29 | xterm.js color theme (dark, orange cursor accent) |
| `skins.ts` | 186 | Skin definitions (6 skins), per-key color presets |
| `captureTerminalScreen.ts` | 116 | Cell-by-cell xterm buffer reading, color-accurate HTML generation |

### CLI Package (`packages/cli/src/`)

| File | Lines | Role |
|------|-------|------|
| `index.ts` | 31 | Entry point: routes to setup wizard or agent main() |
| `setup.ts` | 98 | Interactive ngrok configuration wizard |

---

## 6. Git History Analysis

The repository spans from **2026-03-14** (initial commit) to **2026-03-19** (latest), representing approximately 6 days of development with 31 commits on main.

### Major Milestones

**Phase 1: Foundation (Mar 14)** -- Commits `8f50ce7` to `e95d690`
- Initial commit with full working prototype (v0.0.1)
- Landing page, PWA icon fixes, offline support
- Lint fixes for CI
- Removed landing page from repo

**Phase 2: Auth and Connectivity (Mar 14)** -- Commits `43de4b4` to `37ac61d`
- Fixed idle disconnect, added server keepalive
- Removed magic-link auth, added token TTL, fixed PWA persistence
- Session persistence via tmux control mode (-CC)
- PWA reconnection after sleep, tunnel auto-recovery

**Phase 3: Publishing and Branding (Mar 15)** -- Commits `52777bb` to `ef08461`
- Lid-Close Mode documentation
- README videos and GIFs
- npx one-command quickstart (`npx clsh`)
- Renamed to `clsh-dev` (npm name conflict)
- GitHub link in startup banner
- Version bumps
- Node-pty spawn-helper permission fix
- posix_spawnp crash handling during reattach
- tmux session preservation across server restarts

**Phase 4: Security and UX (Mar 16)** -- Commits `ab82d89` to `458166b`
- Major security PR (#21): splash screen, mobile auth, connectivity fixes
- Server-side password + biometric auth for PWA (#23)
- Tags: v0.1.8

**Phase 5: Polishing (Mar 17-19)** -- Commits `62fc2bf` to `b86e0b3`
- Native keyboard on iPad and desktop
- Version bumps (tag: v0.1.9)
- Bash shell support (latest commit)

### Evolution Pattern

The project evolved from a working prototype to a polished, security-hardened tool in under a week. Key patterns:
1. Security was iteratively improved (removed magic links, added token TTL, rate limiting, scrypt passwords, biometric)
2. tmux integration was added post-initial-commit for session persistence
3. Multiple npm naming iterations (`clsh` -> `clsh-dev`)
4. Progressive enhancement: PWA support, offline, sleep/wake handling, tunnel recovery

---

## 7. Branch Analysis

Three feature branches diverge from the main branch at commit `ab82d89` (the merge commit for PR #21). All three were created on 2026-03-16 and were subsequently squash-merged into main via PR #21.

### `security/critical-auth-fixes` (commit `4aa5d29`)

**Purpose:** Critical authentication security fixes identified as C2, C3, C4, H1.

Based on the naming convention and the security context:
- **C2**: Likely relates to token handling (e.g., ensuring one-time use, hash-only storage)
- **C3**: Likely relates to auth bypass prevention
- **C4**: Likely relates to session security
- **H1**: Likely a high-priority hardening fix (e.g., rate limiting)

This branch represents the first security pass, fixing the most critical auth vulnerabilities.

### `feature/qr-scanner-pwa-banner` (commit `fc1e476`)

**Purpose:** Two user-facing features:
1. **QR Scanner** -- Camera-based QR code scanning for mobile authentication (replacing manual token paste)
2. **PWA Install Banner** -- Inline banner prompting users to install clsh as a home screen app

This branch builds on the security fixes (its parent is `4aa5d29`) and adds the mobile UX improvements.

### `security/hardening` (commit `8c4c861`)

**Purpose:** Security hardening step 4.1b. This is the final security pass that adds:
- WebSocket origin verification
- 64KB max WebSocket payload
- Security headers (X-Frame-Options, CSP, etc.)
- Express trust proxy configuration for rate limiting behind tunnels
- Additional input validation and sanitization

This branch builds on `fc1e476` (has both the auth fixes and QR scanner).

### Branch Relationship

```
main (ab82d89) --- merged PR #21 ---> main (continues)
  |
  +-- security/critical-auth-fixes (4aa5d29)
        |
        +-- feature/qr-scanner-pwa-banner (fc1e476)
              |
              +-- security/hardening (8c4c861)
```

All three branches were stacked (each building on the previous) and then squash-merged together into main as a single PR (#21): "feat: security hardening, splash screen, mobile auth, and connectivity fixes".

---

## Appendix: Data Flow Summary

```
                    +-----------+
                    |   Phone   |
                    |  (React   |
                    |   PWA)    |
                    +-----+-----+
                          |
                  WebSocket (wss://)
                          |
               +----------+----------+
               |     ngrok / SSH     |
               |   or Local Wi-Fi    |
               +----------+----------+
                          |
                    +-----+-----+
                    |  Express  |
                    |  Server   |
                    |  + WSS    |
                    +-----+-----+
                          |
                    +-----+-----+
                    | PTYManager|
                    +-----+-----+
                          |
                  +-------+-------+
                  |  tmux -CC     |
                  |  (control     |
                  |   mode)       |
                  +-------+-------+
                          |
                    +-----+-----+
                    |  zsh/bash |
                    |  /claude  |
                    +-----------+
```

---

*Analysis complete. All source files in `packages/agent/src/`, `packages/web/src/`, and `packages/cli/src/` have been read and analyzed.*
