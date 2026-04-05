# clsh iOS Setup & Configuration Guide

> **Agent:** Donna (Documentation Specialist)
> **Generated:** 2026-03-20T03:28:11Z
> **Source:** Full analysis of `packages/web/src/`, `packages/cli/src/`, `packages/agent/src/`, `docs/`, and `README.md`

---

## Table of Contents

1. [iOS PWA Installation Guide](#1-ios-pwa-installation-guide)
   - [Prerequisites](#11-prerequisites)
   - [Server Setup](#12-server-setup)
   - [QR Code Authentication](#13-qr-code-authentication)
   - [Safari Add to Home Screen](#14-safari-add-to-home-screen)
   - [PWA Fullscreen Mode](#15-pwa-fullscreen-mode)
   - [Troubleshooting iOS Installation](#16-troubleshooting-ios-installation)
2. [Settings Page Documentation](#2-settings-page-documentation)
   - [Settings Panel Overview](#21-settings-panel-overview)
   - [Keyboard Skins (All 6 Themes)](#22-keyboard-skins-all-6-themes)
   - [Terminal Configuration Options](#23-terminal-configuration-options)
   - [Session Management Settings](#24-session-management-settings)
   - [Tunnel Configuration](#25-tunnel-configuration)
3. [Keyboard & Input System](#3-keyboard--input-system)
   - [Two Keyboard Layouts](#31-two-keyboard-layouts)
   - [iOS Terminal Keyboard](#32-ios-terminal-keyboard)
   - [MacBook Keyboard](#33-macbook-keyboard)
   - [Sticky Modifiers](#34-sticky-modifiers)
   - [Key Repeat Behavior](#35-key-repeat-behavior)
   - [Context Strip](#36-context-strip)
   - [iPad / Desktop Native Keyboard](#37-ipad--desktop-native-keyboard)
4. [Session Management](#4-session-management)
   - [Creating Sessions](#41-creating-sessions)
   - [Grid View](#42-grid-view)
   - [Switching Between Sessions](#43-switching-between-sessions)
   - [Session Persistence with tmux](#44-session-persistence-with-tmux)
   - [Maximum Sessions](#45-maximum-sessions)
5. [Connectivity & Tunneling](#5-connectivity--tunneling)
   - [3-Tier Tunnel System](#51-3-tier-tunnel-system)
   - [ngrok Setup for Permanent URLs](#52-ngrok-setup-for-permanent-urls)
   - [Auto-Recovery and Reconnection](#53-auto-recovery-and-reconnection)
   - [Lid-Close Mode](#54-lid-close-mode)
6. [Authentication & Security](#6-authentication--security)
   - [Bootstrap Token Flow](#61-bootstrap-token-flow)
   - [Lock Screen Setup](#62-lock-screen-setup)
   - [Face ID / Touch ID Integration](#63-face-id--touch-id-integration)
   - [Password Authentication](#64-password-authentication)
   - [JWT Persistence](#65-jwt-persistence)
7. [Troubleshooting](#7-troubleshooting)
   - [Common Connection Issues](#71-common-connection-issues)
   - [PWA Not Updating](#72-pwa-not-updating)
   - [Authentication Problems](#73-authentication-problems)
   - [WebSocket Disconnection Handling](#74-websocket-disconnection-handling)
   - [Terminal Display Issues](#75-terminal-display-issues)

---

## 1. iOS PWA Installation Guide

### 1.1 Prerequisites

**On your Mac (server machine):**

- **Node.js 20 or later** -- download from [nodejs.org](https://nodejs.org) or install via Homebrew:
  ```bash
  brew install node
  ```
- **macOS or Linux** -- clsh spawns real PTY sessions using `node-pty`, which requires a Unix-like OS.
- **tmux (optional, recommended)** -- enables session persistence across server restarts:
  ```bash
  brew install tmux          # macOS
  sudo apt install tmux      # Ubuntu/Debian
  ```

**On your iPhone:**

- **iOS Safari** -- required for the "Add to Home Screen" flow. Chrome and other browsers on iOS cannot install PWAs.
- **Same network or internet access** -- depending on tunnel method (see Section 5).

### 1.2 Server Setup

1. Open Terminal on your Mac.
2. Run the single startup command:
   ```bash
   npx clsh-dev
   ```
3. The agent performs the following on startup:
   - Fixes `node-pty` spawn-helper permissions (npm/npx may strip execute bits).
   - Checks macOS network persistence settings for lid-close mode.
   - Starts `caffeinate` to prevent sleep while the agent runs.
   - Loads configuration from environment variables, `.env` file, or `~/.clsh/config.json` (in that priority order).
   - Initializes an SQLite database at `~/.clsh/clsh.db` for auth state.
   - Generates a one-time bootstrap token (expires in 5 minutes).
   - Detects tmux and enables session persistence if available.
   - Starts the HTTP + WebSocket server on port 4030 (or next available port).
   - Creates a tunnel: ngrok (if configured) then SSH (localhost.run) then local Wi-Fi.
   - Prints a QR code containing the authenticated URL to the terminal.

4. You should see output like:
   ```
       CLSH
       clsh.dev

   [QR CODE]

     Scan to connect (token embedded in QR)

     URL:   https://xxxx.lhr.life
     Token: abc123def  (one-time, expires in 5 min)
     Mode:  remote (ssh)

     Press Enter to generate a new QR code
   ```

**Tip:** Press Enter in the terminal at any time to regenerate a new QR code with a fresh one-time token.

### 1.3 QR Code Authentication

**From your iPhone:**

1. Open the Camera app (or any QR scanner).
2. Point it at the QR code displayed in your Mac's terminal.
3. Tap the notification banner that appears -- it will open Safari.
4. The URL contains a hash fragment `#token=<bootstrap-token>` which is never sent to any server in the URL path. The web client reads it from `window.location.hash`, exchanges it for a JWT via `POST /api/auth/bootstrap`, and stores the JWT in `localStorage`.

**From a desktop browser (no camera):**

1. Copy the one-time token shown in the terminal output.
2. Open the URL in a browser.
3. Paste the token into the "One-Time Token" field on the auth screen.
4. Click "Connect."

**First-time setup flow:**

After authentication, clsh prompts you to set up a lock screen:

1. **Set a password** (minimum 6 characters) -- this protects your terminal when you switch apps or lock your phone.
2. **Enable Face ID** (optional, recommended) -- uses WebAuthn with your device's platform authenticator for quick unlock.
3. Tap **Continue** to enter the session grid.

### 1.4 Safari Add to Home Screen

For the best experience, install clsh as a Progressive Web App:

1. In Safari, with the clsh page loaded, tap the **Share** button (the square with an upward arrow).
2. Scroll down and tap **"Add to Home Screen"**.
3. Optionally edit the name (defaults to "clsh").
4. Tap **Add**.

clsh also displays an in-app banner on the grid view reminding you to install as a PWA. On iOS, this banner shows: "Tap [share icon] then 'Add to Home Screen'." You can dismiss this banner (remembered via `localStorage` key `clsh_pwa_banner_dismissed`).

**Important:** Use a **permanent ngrok URL** (see Section 5.2) before adding to Home Screen. Otherwise, the SSH tunnel URL changes on every restart and the PWA bookmark becomes stale.

### 1.5 PWA Fullscreen Mode

Once installed to your Home Screen:

- clsh runs in **standalone display mode** -- no Safari URL bar, no browser tabs. It looks and feels like a native app.
- The app respects **safe-area insets** (notch, Dynamic Island).
- The system keyboard is suppressed; clsh provides its own custom keyboard optimized for terminal use.
- The lock screen activates automatically when you switch away from the app (`visibilitychange` event sets `isLocked = true`).

**How it detects PWA mode:** The code checks `window.matchMedia('(display-mode: standalone)')`. When this matches, the PWA install banner is hidden.

### 1.6 Troubleshooting iOS Installation

| Issue | Solution |
|-------|----------|
| QR code not scanning | Ensure your camera is focused. Try increasing terminal font size. Press Enter on your Mac to regenerate the QR code. |
| "Token expired" error | Bootstrap tokens expire after 5 minutes. Press Enter in the terminal to generate a fresh one. |
| Safari won't open the URL | Ensure the URL starts with `https://`. Local Wi-Fi mode uses `http://` which does not work for PWA installation. |
| "Add to Home Screen" not appearing | Only Safari supports PWA installation on iOS. Chrome, Firefox, and other iOS browsers do not offer this option. |
| PWA opens to a broken page | The URL likely changed (SSH tunnel rotates on restart). Set up a permanent ngrok URL first. |
| PWA shows stale content | See Section 7.2 for PWA cache clearing instructions. |

---

## 2. Settings Page Documentation

### 2.1 Settings Panel Overview

The Settings panel slides up from the bottom of the screen as a modal sheet. Access it by tapping the gear icon in the grid view header or from the terminal view title bar.

**Layout:**

- **Handle bar** at top -- visual indicator that the panel can be dismissed by tapping the overlay.
- **Header** -- "SETTINGS" label in orange with a close (X) button.
- **Stats row** -- three cards showing:
  - **Sessions** -- current number of active sessions.
  - **Connected** -- green dot indicator for WebSocket connection status.
  - **Version** -- displays `v0.1`.
- **Quick commands** -- three action buttons:

| Command | Icon | Description | Action |
|---------|------|-------------|--------|
| **Keyboard Skins** | Palette | Customize your keyboard look | Opens Skin Studio (full-screen theme picker) |
| **Share Access** | Link | Copy URL for another device | Shows a dialog with the current URL and a "Copy URL" button |
| **Screenshot Tip** | Camera | How to capture your terminal | Alert: "Use Power + Volume Up to screenshot your terminal -- it looks awesome in dark mode!" |

- **Footer** -- "clsh v0.1.0 -- your mac, in your pocket"

### 2.2 Keyboard Skins (All 6 Themes)

The **Skin Studio** is a full-screen view accessible from Settings > Keyboard Skins or via the grid icon flow. It features a live preview of the currently selected keyboard and a 2-column grid of all available themes.

Skins are stored in `localStorage` under the key `clsh_skin` and applied via a `data-skin` attribute on the root `<html>` element, which controls CSS custom properties.

**Default skin:** `ios-terminal`

#### Skin 1: iOS Terminal
- **Subtitle:** phone / big keys
- **Vibe:** Default on phones. Designed for thumb typing on a phone screen.
- **Colors:** Dark gray keys (`#2c2c2e`) on slightly darker background (`#1b1b1d`). White key labels (`#ffffff`). Rounded corners (8px radius). 3D shadow effect.
- **Layout:** 6-row layout with oversized letter keys (38px height) for easier touch targeting.

#### Skin 2: MacBook Silver
- **Subtitle:** default / aluminum
- **Vibe:** Traditional Apple laptop keyboard aesthetic. More compact.
- **Colors:** Very dark keys (`#1c1c1e`) on near-black background (`#141416`). Subdued gray labels (`#8a8a8e`). Tighter border radius (4px).
- **Layout:** 5-row layout matching a physical MacBook keyboard, including function row, two shift keys, and fn key.

#### Skin 3: Gamer RGB
- **Subtitle:** rainbow / animated
- **Animated:** Yes -- CSS `rgb-cycle` animation runs at a 4-second loop.
- **Colors:** Deep purple-black background (`#0a0010`). Each key gets a unique color from a 47-hue rainbow palette cycling through red, orange, yellow, green, cyan, blue, violet, and magenta. White labels on dark keys.
- **Per-key colors:** Automatically assigned from `GAMER_RGB_HUES` array, mapped sequentially across all keyboard keys.

#### Skin 4: Custom Painted
- **Subtitle:** each key / unique
- **Vibe:** Artisan keyboard -- every key is a different warm-spectrum color. No two keys are the same.
- **Colors:** Dark amber background (`#0f0a00`). Keys range through deep reds, burnt oranges, forest greens, navy blues, deep purples. Gold labels (`#ccaa44`).
- **Per-key colors:** Defined in `DEFAULT_CUSTOM_COLORS` with unique hex values for 46 individual keys across all rows (number row through ZXCV row).

#### Skin 5: Amber Retro
- **Subtitle:** phosphor / terminal
- **Vibe:** Classic amber phosphor CRT terminal aesthetic. Think 1980s VT220.
- **Colors:** Near-black background (`#0a0600`). Very dark amber keys (`#1a1000`). Amber labels (`#c87700`). Amber borders (`#3d2800`).

#### Skin 6: Ice White
- **Subtitle:** clean / minimal
- **Vibe:** Light theme. Clean Apple aesthetic with dark text on white keys.
- **Colors:** Light gray background (`#e8eaed`). White/off-white keys (`#f5f6f8`). Dark text labels (`#2a2a2a`). Subtle gray borders (`#d0d2d5`).

#### Skin Selection Behavior

- Tap a skin card in the grid to select it instantly.
- The selected skin shows an orange border and a checkmark badge.
- The live preview updates immediately above the grid.
- Selection is persisted to `localStorage` (`clsh_skin`).
- Per-key color overrides for Gamer RGB and Custom Painted are auto-generated when those skins are selected.

### 2.3 Terminal Configuration Options

**Environment variables** (set in `.env`, shell environment, or `~/.clsh/config.json`):

| Variable | Default | Description |
|----------|---------|-------------|
| `CLSH_PORT` / `PORT` | `4030` | Agent HTTP/WebSocket server port |
| `CLSH_SHELL` | Auto-detected (zsh > bash) | Default shell for new sessions. Valid: `zsh`, `bash` |
| `CLSH_NO_TMUX` | `0` | Set to `1` to disable tmux session persistence |
| `CLSH_NO_OPEN` | `0` | Set to `1` to skip auto-opening browser on startup |
| `JWT_SECRET` | Auto-generated, persisted at `~/.clsh/jwt_secret` | Override JWT signing secret |
| `DB_PATH` | `~/.clsh/clsh.db` | SQLite database path for auth state |
| `WEB_PORT` | Same as `PORT` | Tunnel target port (used in dev mode when Vite runs separately) |

**Terminal rendering:**

- Uses `xterm.js` with WebGL renderer for high-performance terminal output.
- Default terminal size: 80 columns x 24 rows (headless terminals for preview snapshots).
- Terminal auto-resizes on viewport changes and sends `resize` messages to the PTY via WebSocket.
- Theme uses the clsh color palette defined in `lib/theme.ts`.

### 2.4 Session Management Settings

Sessions are managed through the grid view and terminal title bar, not through a dedicated settings page. Key behaviors:

- **Create** -- tap the "+" card in the grid or the new session action.
- **Rename** -- tap the session name in the terminal title bar to enter edit mode. Type a new name and press Enter (or Escape to cancel). Renames are synced to the server via `session_rename` WebSocket message.
- **Close** -- tap the close button on a session card in the grid. Sends `session_close` to the server, which kills the PTY process.
- **Session data** persisted per-session: `id`, `name`, `cwd`, `status` (run/idle), `shell` type, `pid`, preview snapshot.

### 2.5 Tunnel Configuration

**Setup wizard:**

```bash
npx clsh-dev setup
```

This interactive wizard prompts for:
1. Whether to set up ngrok (y/N).
2. Your ngrok authtoken (from [dashboard.ngrok.com/get-started/your-authtoken](https://dashboard.ngrok.com/get-started/your-authtoken)).
3. Your static domain (from [dashboard.ngrok.com/domains](https://dashboard.ngrok.com/domains)).

Settings are saved to `~/.clsh/config.json`:

```json
{
  "ngrokAuthtoken": "your-authtoken-here",
  "ngrokStaticDomain": "your-name.ngrok-free.dev"
}
```

**Configuration priority** (highest wins):

1. Environment variables (`NGROK_AUTHTOKEN`, `NGROK_STATIC_DOMAIN`)
2. `.env` file (repo root or current directory)
3. `~/.clsh/config.json`
4. Defaults (SSH tunnel via localhost.run, port 4030)

**Force a specific tunnel method:**

```bash
TUNNEL=ssh npx clsh-dev       # Force SSH tunnel (skip ngrok)
TUNNEL=local npx clsh-dev     # Force local Wi-Fi only (no internet tunnel)
```

---

## 3. Keyboard & Input System

### 3.1 Two Keyboard Layouts

clsh provides two custom on-screen keyboards optimized for different use cases. The keyboard layout is tied to the selected skin:

- **iOS Terminal skin** activates the `IOSKeyboard` component -- a 6-row layout with larger keys, designed for phone-sized screens.
- **All other skins** (MacBook Silver, Gamer RGB, Custom Painted, Amber Retro, Ice White) activate the `MacBookKeyboard` component -- a 5-row compact layout mimicking a MacBook keyboard.

Both keyboards share the same underlying `useKeyboardState` hook for modifier management, key repeat, and escape sequence generation.

### 3.2 iOS Terminal Keyboard

**6-row layout (top to bottom):**

| Row | Height | Keys | Notes |
|-----|--------|------|-------|
| Row 1 | 30px | `` ` 1 2 3 4 5 6 7 8 9 0 - = `` | Number/symbol row. Shift labels shown top-left (e.g., `~`, `!`, `@`). |
| Row 2 | 38px | `q w e r t y u i o p` | 10 letter keys. Large touch targets. Shows lowercase by default, uppercase when shifted. |
| Row 3 | 38px | `a s d f g h j k l` | 9 letter keys, centered with spacers on each side. |
| Row 4 | 38px | `Shift z x c v b n m Backspace` | Shift (1.5x width), 7 letters, Backspace (1.5x width). |
| Row 5 | 30px | `opt Cmd [space] Left [Up/Down] Right Return` | Modifiers + space bar (5.5x width) + arrow cluster + Return. Up/Down arrows are stacked vertically in a half-height arrangement. |
| Row 6 | 30px | `tab caps ctrl [ ] ; ' , . / \ \|` | 12 special terminal-specific keys in a dedicated row. |

**Design notes:**
- Letter keys use 16px font for readability.
- Number and special rows use 10px font.
- Key gap: 5px between all keys.
- Rounded corners: 8px radius.
- 3D box-shadow creates a physical key press effect.

### 3.3 MacBook Keyboard

**5-row layout (top to bottom):**

| Row | Height | Keys |
|-----|--------|------|
| Row 1 | 32px | `` ` 1 2 3 4 5 6 7 8 9 0 - = Backspace `` (Backspace 2x width) |
| Row 2 | 32px | `Tab Q W E R T Y U I O P [ ] \` (Tab 1.5x width) |
| Row 3 | 32px | `Caps A S D F G H J K L ; ' Return` (Caps 1.6x, Return 2.3x) |
| Row 4 | 32px | `Shift Z X C V B N M , . / Shift` (Left Shift 2.2x, Right Shift 2.6x) |
| Row 5 | 32px | `fn ctrl opt Cmd [space] Cmd opt Left [Up/Down] Right` |

**Design notes:**
- All keys 32px height (uniform).
- Key gap: 3.5px (tighter than iOS layout).
- Font size: 9px for all labels.
- Labels show uppercase letters (MacBook style).
- Shift labels appear in the top-left corner of applicable keys.

### 3.4 Sticky Modifiers

All modifier keys behave as **sticky toggles** rather than hold-to-activate:

1. **Tap once** to activate the modifier -- it highlights in orange.
2. **Type any non-modifier key** -- the modifier applies to that keypress, then automatically deactivates.
3. **Tap again** to manually deactivate without typing.

Supported sticky modifiers:
- **Shift** (`shift-left`, `shift-right`) -- toggles `shiftActive` state. Letters output uppercase; number keys output symbols.
- **Caps Lock** (`caps`) -- toggles `capsLock` state. Unlike Shift, Caps Lock persists until tapped again (not auto-reset after a keypress).
- **Control** (`ctrl`) -- toggles `ctrlActive`. When active, letter keys produce control characters (e.g., Ctrl+C = `\x03`).
- **Option/Alt** (`opt-left`, `opt-right`) -- toggles `optActive`.
- **Command** (`cmd-left`, `cmd-right`) -- toggles `cmdActive`.

**Reset behavior:** After pressing a non-modifier key, Shift, Ctrl, Opt, and Cmd all reset to inactive. Caps Lock does not reset.

### 3.5 Key Repeat Behavior

Holding any non-modifier key triggers auto-repeat:

- **Initial delay:** 400ms after touch/mouse down before repeat starts.
- **Repeat interval:** 60ms between repeated keystrokes (approximately 16.7 keys/second).
- **Repeat uses base sequence:** The repeated character is the unmodified version of the key. Modifiers apply only on the initial press.
- **Cancel:** Repeat stops immediately on touch end / mouse up.

Key repeat works for all non-modifier keys including letters, numbers, symbols, arrow keys, backspace, and tab.

### 3.6 Context Strip

The Context Strip is a horizontally scrollable toolbar that sits between the terminal and the keyboard (48px height). It provides quick-access buttons for common terminal operations:

| Button | Width | Output | Description |
|--------|-------|--------|-------------|
| **esc** | 1.5x (54px) | `\x1b` (Escape) | Exit insert mode (vim), cancel prompts. Red accent styling. |
| **F1** | 1x (36px) | `\x1bOP` | Function key F1 |
| **F2** | 1x (36px) | `\x1bOQ` | Function key F2 |
| **F3** | 1x (36px) | `\x1bOR` | Function key F3 |
| **F5** | 1x (36px) | `\x1b[15~` | Function key F5 |
| **commit** | 1.5x (54px) | `git commit\r` | Types `git commit` and presses Enter |
| **diff** | 1.5x (54px) | `git diff\r` | Types `git diff` and presses Enter |
| **plan** | 1.5x (54px) | `/plan ` | Types `/plan ` (for Claude Code's plan command) |
| **====** | 1.5x (54px) | `\x03` (Ctrl+C) | Sends interrupt signal. Label is `====` for visual distinctiveness. |

**Styling:** Dark background (`#0d0d0d`), gray buttons (`#161616`), 9px JetBrains Mono font. The `esc` button has a red accent (`rgba(255, 95, 87, 0.2)` background, `#ff5f57` text).

### 3.7 iPad / Desktop Native Keyboard

On devices with screen width 768px or greater (tablets, laptops), the Skin Studio shows a **Native Keyboard** toggle:

- **When enabled:** The custom on-screen keyboard and context strip are hidden. Instead, xterm.js accepts input from the device's physical or system keyboard directly. Keystrokes are captured via `terminal.onData()` and sent to the WebSocket.
- **When disabled:** The on-screen keyboard renders below the terminal as usual.

This setting is persisted in `localStorage` under the key `clsh_native_keyboard`.

The toggle appears as a card with a description ("Use your device's physical keyboard") and an iOS-style toggle switch. It only appears on tablet/desktop-width screens -- on phones, the custom keyboard is always shown.

---

## 4. Session Management

### 4.1 Creating Sessions

Tap the **"+" card** (NewSessionCard) in the grid view to create a new session. This sends a `session_create` WebSocket message to the server, which:

1. Spawns a new PTY process using `node-pty`.
2. If tmux is enabled, wraps the session in tmux control mode (`-CC`).
3. Assigns a UUID as the session ID.
4. Names the session after the current working directory basename.
5. Returns a `session` message with the session metadata.

The client automatically navigates to the new session's terminal view when it arrives.

### 4.2 Grid View

The grid view is the home screen of the clsh app. Layout from top to bottom:

1. **Header (44px):** "CLSH" logo in orange, session count badge ("3 sessions"), settings gear button.
2. **Section label (24px):** "ACTIVE WORKSPACES" in uppercase.
3. **Connection status banner:** Shown when disconnected:
   - Orange pulsing dot + "Reconnecting to server..." (during reconnection).
   - Red dot + "Disconnected. Re-scan QR code or check if server is running." (when fully disconnected).
4. **Card grid:** 2-column grid of session cards plus a "+" new session card.
5. **PWA install banner:** (mobile only) Shows instructions for adding to Home Screen. Dismissible.
6. **Workspace bar (32px):** Compact bottom bar showing session indicators for quick switching.

**Session cards** display:
- Session name (e.g., "clsh" or "api-refactor").
- Live terminal preview -- captured by a headless xterm.js instance that processes raw ANSI output and renders a colored screen snapshot (debounced at 300ms).
- Active session highlighted with an orange border.
- Close button to terminate the session.

### 4.3 Switching Between Sessions

There are two ways to switch sessions:

1. **Grid view:** Tap any session card to open it in the terminal view.
2. **Workspace bar:** The bottom bar in the grid shows compact session indicators. Tap one to jump directly to that session.

When leaving a terminal view (tapping the back arrow), the current terminal screen is captured as a snapshot and stored on the session object for display in the grid card.

### 4.4 Session Persistence with tmux

When tmux is installed, clsh automatically wraps each session in **tmux control mode** (`-CC`). This provides:

- **Persistence:** Sessions survive server restarts. Stop clsh, restart it, and all sessions are still running with full scrollback.
- **Recovery:** On startup, `ptyManager.rediscoverAll()` finds existing clsh tmux sessions and reattaches to them.
- **Scrollback:** Control mode sends raw terminal output as structured `%output` notifications instead of screen redraws, so xterm.js gets the original byte stream and scrollback works perfectly.
- **Input forwarding:** User input is sent via `send-keys -H` (hex-encoded) to preserve special characters.
- **Pane capture:** On reconnection, `capture-pane` recovers the visible screen content from the existing tmux session.

**tmux session naming:** Each clsh session gets a tmux session named `clsh-<uuid>`, using a dedicated tmux socket (separate from your personal tmux sessions).

**Shell types that support tmux wrapping:** `bash`, `zsh`, `claude`. The `tmux` shell type is not wrapped (it would be tmux-in-tmux).

**To disable tmux persistence:**
```bash
CLSH_NO_TMUX=1 npx clsh-dev
```

**When tmux is not installed:** Sessions work normally but are ephemeral -- they are lost when the server stops.

### 4.5 Maximum Sessions

The hard limit is **8 concurrent sessions** (defined as `MAX_SESSIONS = 8` in `pty-manager.ts`). This applies to active PTY processes managed by the agent.

**Session idle detection:**
- Sessions are checked every 2 seconds (`IDLE_CHECK_INTERVAL`).
- A session is marked as "idle" after 2.5 seconds of no output activity (`IDLE_THRESHOLD`).
- Status changes are broadcast to connected clients via `session_update` messages.

---

## 5. Connectivity & Tunneling

### 5.1 3-Tier Tunnel System

clsh uses a cascading fallback system to expose your local server to your phone:

```
Priority 1: ngrok     (most reliable, requires free account)
    |
    v  (if ngrok fails or not configured)
Priority 2: SSH       (localhost.run, zero signup, pre-installed SSH)
    |
    v  (if SSH fails)
Priority 3: Local     (same Wi-Fi only, no internet required)
```

**Tier 1 -- ngrok:**
- Uses the `@ngrok/ngrok` Node.js SDK (not the CLI binary).
- Requires `NGROK_AUTHTOKEN` to be set.
- If `NGROK_STATIC_DOMAIN` is set, the same URL is reused every time.
- Free accounts get one static domain -- ideal for PWA bookmarks.
- Provides HTTPS automatically.

**Tier 2 -- SSH tunnel (localhost.run):**
- Spawns `ssh -R 80:localhost:<port> nokey@localhost.run`.
- No signup, no tokens, no binary download. SSH is pre-installed on macOS.
- Provides an HTTPS URL like `https://xxxx.lhr.life`.
- URL changes on every restart (not suitable for PWA bookmarks).
- 12-second timeout for tunnel establishment.

**Tier 3 -- Local Wi-Fi:**
- Uses the machine's local network IP (e.g., `http://192.168.1.100:4030`).
- Phone must be on the same Wi-Fi network.
- No HTTPS (HTTP only) -- PWA installation and some browser APIs may not work.
- No internet access to the terminal.

### 5.2 ngrok Setup for Permanent URLs

For the best PWA experience, set up a permanent ngrok URL:

**Quick setup (5 minutes):**

1. Create a free account at [ngrok.com](https://ngrok.com).
2. Run the setup wizard:
   ```bash
   npx clsh-dev setup
   ```
3. When prompted, paste your authtoken from [dashboard.ngrok.com/get-started/your-authtoken](https://dashboard.ngrok.com/get-started/your-authtoken).
4. Get a free static domain from [dashboard.ngrok.com/domains](https://dashboard.ngrok.com/domains) and paste it when prompted.
5. Start clsh:
   ```bash
   npx clsh-dev
   ```

**Manual setup alternatives:**

Config file (`~/.clsh/config.json`):
```json
{
  "ngrokAuthtoken": "your-authtoken-here",
  "ngrokStaticDomain": "your-name.ngrok-free.dev"
}
```

Environment variables:
```bash
NGROK_AUTHTOKEN=your-token NGROK_STATIC_DOMAIN=your-name.ngrok-free.dev npx clsh-dev
```

`.env` file (repo root):
```
NGROK_AUTHTOKEN=your-token
NGROK_STATIC_DOMAIN=your-name.ngrok-free.dev
```

**ngrok interstitial warning page:** Free ngrok URLs show a browser warning page on first visit per session. This only affects browser navigation -- the WebSocket connection used by clsh is not affected.

### 5.3 Auto-Recovery and Reconnection

clsh has multiple layers of automatic recovery:

**Server-side tunnel monitor:**
- A background timer runs every 5 seconds.
- **Wake detection:** Uses "time drift" -- if the interval fires after a gap of 15+ seconds, the system was sleeping. After a 3-second network stabilization delay, it checks tunnel health by hitting `/api/health` through the public URL.
- **SSH death detection:** If the SSH process exits after establishing a tunnel, `tunnelDead` is set. On next check, the tunnel is recreated.
- **Recovery flow:** Close dead tunnel, recreate using saved configuration, update CORS origins, reprint QR code with access info.

**Client-side WebSocket reconnection:**
- Exponential backoff: starts at 1 second, doubles each attempt, caps at 30 seconds.
- **No hard cap** on reconnection attempts -- keeps trying indefinitely.
- **Visibility-aware:** When the browser tab/PWA becomes visible again (`visibilitychange`), forces an immediate reconnection attempt (resets backoff to 0).
- **Network-aware:** Listens for `window.online` events and forces immediate reconnection.
- **Heartbeat:** Sends application-level `ping` messages every 25 seconds to detect dead connections.
- On reconnection, requests `session_list` and re-subscribes to all existing sessions.

**JWT handling on reconnect:**
- JWT is stored in `localStorage` (key: `clsh_jwt`), not `sessionStorage`, so it persists across PWA close/reopen.
- The JWT secret is persisted at `~/.clsh/jwt_secret` and reused across server restarts, so existing JWTs remain valid.
- If the server rejects the JWT (WebSocket close code 4001), the client clears the stored token and shows the auth screen.

### 5.4 Lid-Close Mode

By default, macOS powers down Wi-Fi approximately 30 seconds after closing the lid, even if the CPU continues running. This kills the tunnel and disconnects your phone.

**To keep clsh reachable with the lid closed (while plugged in):**

```bash
sudo pmset -c tcpkeepalive 1
```

This tells macOS to keep network connections alive during display sleep on AC power. It persists across reboots.

**What it does:** Keeps Wi-Fi and TCP connections alive when the lid is closed and the Mac is charging.

**What it does not do:** Has no effect on battery. When unplugged with the lid closed, macOS forces full sleep regardless.

**To undo:**
```bash
sudo pmset -c tcpkeepalive 0
```

**Even without this setting:** clsh auto-recovers when you open the lid. The tunnel recreates itself and your phone reconnects automatically via the visibility/online event handlers.

clsh also runs `caffeinate -dis -w <pid>` on startup to prevent the system from sleeping while the agent process is running.

On startup, clsh checks this setting via `checkNetworkPersistence()` and prints a reminder if it is not configured.

---

## 6. Authentication & Security

### 6.1 Bootstrap Token Flow

1. Server generates a random one-time token on startup.
2. Token hash is stored in the SQLite database.
3. The QR code URL embeds the token in a hash fragment: `https://your-url/#token=<token>`.
4. Hash fragments are never sent to servers in HTTP requests -- only the browser sees it.
5. The web client reads `window.location.hash`, extracts the token, and POSTs it to `/api/auth/bootstrap`.
6. The server validates the token hash, marks it as used, and returns a JWT.
7. The client stores the JWT in `localStorage` and cleans the token from the URL.

**Token properties:**
- Single-use (consumed on first successful auth).
- 5-minute TTL.
- Press Enter in the terminal to generate a new token at any time.

### 6.2 Lock Screen Setup

After initial authentication, clsh requires a lock screen setup:

1. **Password setup** -- minimum 6 characters. The password is hashed client-side using SHA-256 and stored in `localStorage` (`clsh_lock_pwd_hash`). It is also sent to the server (`POST /api/auth/password/setup`) for persistence across PWA reinstalls.
2. **Face ID setup** (optional) -- uses WebAuthn `navigator.credentials.create()` with platform authenticator. The credential ID is stored in `localStorage` and synced to the server (`POST /api/auth/lock/biometric`).
3. **Enable lock** -- sets `clsh_lock_enabled = true` in `localStorage`.

The lock screen activates automatically when the document visibility changes to `hidden` (switching apps, locking phone).

### 6.3 Face ID / Touch ID Integration

clsh uses the **WebAuthn API** for biometric authentication:

- **Registration:** Creates a platform credential (`authenticatorAttachment: 'platform'`) with user verification required. Supports ES256 and RS256 algorithms. 60-second timeout.
- **Authentication:** Uses `navigator.credentials.get()` with the stored credential ID as an allowed credential. Transport type: `internal`.
- **Availability check:** `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()` determines if Face ID/Touch ID is supported.

Biometric credentials are stored both locally (`localStorage`) and server-side for restoration when the PWA is reinstalled or opened from a new context.

### 6.4 Password Authentication

For returning users (password already configured on the server):

1. The auth screen checks `GET /api/auth/password/status` to determine if a password is configured.
2. If configured, shows a password-only or password+Face ID login screen (matching the lock screen UI).
3. On mobile, the custom iOS keyboard renders below the password field for input.
4. Password is sent to `POST /api/auth/password` for server-side verification.
5. Server uses `scrypt` with constant-time comparison (`crypto.timingSafeEqual`).
6. After successful auth, the client restores lock state from the server (`GET /api/auth/lock/state`) to skip the lock setup flow.

### 6.5 JWT Persistence

- JWTs are stored in `localStorage` (key: `clsh_jwt`), not `sessionStorage`, because `sessionStorage` does not persist when the PWA is closed and reopened.
- The JWT secret is persisted at `~/.clsh/jwt_secret` (file mode `0600`, owner-readable only) and reused across server restarts.
- JWT is signed with HS256 using the `jose` library.
- Bootstrap tokens produce 30-day JWTs (scan QR once, stay connected for a month).

---

## 7. Troubleshooting

### 7.1 Common Connection Issues

| Symptom | Likely Cause | Solution |
|---------|-------------|----------|
| QR code URL opens but shows "Connecting..." forever | Server not running or tunnel is down | Verify the server is running on your Mac. Check the terminal output for errors. |
| "Disconnected. Re-scan QR code or check if server is running." | WebSocket connection lost, reconnection exhausted backoff | Press Enter on the Mac to generate a new QR code. Check if the server process is still alive. |
| Orange "Reconnecting to server..." banner | WebSocket temporarily lost, auto-reconnecting | Wait -- clsh will reconnect automatically. If it persists, check your network. |
| Local Wi-Fi mode but phone can't connect | Phone on different network, or firewall blocking port 4030 | Ensure phone and Mac are on the same Wi-Fi. Check `CLSH_PORT` if custom. |
| ngrok shows "ERR_NGROK_..." | Invalid authtoken or ngrok account issue | Re-run `npx clsh-dev setup` and verify your authtoken. |
| SSH tunnel times out | localhost.run may be experiencing issues, or SSH is blocked | Try `TUNNEL=local npx clsh-dev` for LAN-only access, or set up ngrok. |

### 7.2 PWA Not Updating

When clsh code is updated but the PWA shows stale content:

1. **Clear Safari website data:**
   - Settings > Safari > Advanced > Website Data > search "clsh" or your ngrok domain > Swipe to delete.
2. **Remove and re-add the PWA:**
   - Long-press the clsh icon on Home Screen > Remove App > Delete.
   - Re-add from Safari using the Share > Add to Home Screen flow.
3. **Force refresh in Safari** (before adding to Home Screen):
   - Open the URL in Safari, pull down to refresh, or navigate to the URL directly.

**Why this happens:** PWAs cache aggressively via service workers and browser caching. clsh's built assets have hashed filenames (Vite build), so updates should load new files, but the HTML entry point or service worker may be cached.

### 7.3 Authentication Problems

| Symptom | Solution |
|---------|----------|
| "Token expired or already used" | Press Enter in the Mac terminal to generate a fresh bootstrap token. Tokens are single-use and expire in 5 minutes. |
| Password not working after server restart | The server's JWT secret persists across restarts (`~/.clsh/jwt_secret`). However, if `JWT_SECRET` is overridden via env var and changes, all existing JWTs become invalid. |
| Face ID not offered on auth screen | The server checks if biometric is configured (`/api/auth/password/status`). If the server database was cleared, biometric credentials must be re-registered through the lock setup flow. |
| "Network error" on auth | The server may not be reachable. Verify the URL is correct and the server is running. |
| Lock screen appears every time you switch apps | This is by design -- the lock screen activates on `visibilitychange` to `hidden`. Use Face ID for quick unlock. |
| PWA asks for password again after reinstall | The server stores your password hash and biometric credentials. After entering your password, lock state is restored from the server automatically. |

### 7.4 WebSocket Disconnection Handling

clsh handles disconnections gracefully at multiple levels:

**Client behavior on disconnect:**
1. Status changes to `disconnected` or `reconnecting`.
2. Grid view shows a status banner (orange for reconnecting, red for disconnected).
3. Session list is cleared to avoid showing stale data.
4. Reconnection starts with exponential backoff (1s, 2s, 4s, 8s, ... up to 30s).
5. When reconnected, the client requests the full session list and re-subscribes to all sessions.

**Server behavior:**
- The tunnel monitor recreates tunnels after sleep/wake.
- Bootstrap tokens can be regenerated by pressing Enter.
- PTY processes continue running (especially with tmux) even if the WebSocket disconnects.

**WebSocket close code 4001:**
- Means the server rejected the JWT (expired or server restarted with a new secret).
- The client stops reconnecting, clears the stored JWT, and shows the auth screen.
- The user must re-authenticate via QR code or password.

**Heartbeat:**
- Client sends `ping` every 25 seconds.
- If a `ping` send fails (dead connection), `onclose` fires and triggers reconnection.
- On visibility change (tab becoming visible), sends an immediate ping to verify connection health.

### 7.5 Terminal Display Issues

| Symptom | Solution |
|---------|----------|
| Terminal shows garbled characters | This can happen if the terminal size gets out of sync. Switch to another session and back, which triggers a resize sync. |
| Colors look wrong | clsh uses a custom theme. Some tools that detect terminal capabilities may not work perfectly over WebSocket. |
| Session preview in grid is blank | Previews are generated by headless xterm.js instances with a 300ms debounce. New sessions may take a moment to show a preview. |
| Keyboard appears but keys do nothing | Check that the WebSocket is connected (green dot in Settings). Disconnected state prevents input from reaching the server. |
| Scrollback missing after reconnect | With tmux enabled, `capture-pane` recovers visible screen content. Without tmux, sessions are ephemeral and scrollback is lost on disconnect. The client retains up to 500 raw output chunks per session for history replay. |

---

*This document was generated by Donna (Documentation Specialist) through comprehensive analysis of the clsh source code across `packages/web/src/`, `packages/cli/src/`, `packages/agent/src/`, `docs/`, and `README.md`.*
