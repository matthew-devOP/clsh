# clsh Remote Branch Analysis

> **Generated:** 2026-03-20T03:28:11Z
> **Model:** Claude Opus 4.6 (1M context)
> **Scope:** Detailed diff analysis of all 3 remote branches vs `main`

---

## Table of Contents

1. [Branch Overview](#1-branch-overview)
2. [Branch 1: security/critical-auth-fixes](#2-branch-1-securitycritical-auth-fixes)
3. [Branch 2: feature/qr-scanner-pwa-banner](#3-branch-2-featureqr-scanner-pwa-banner)
4. [Branch 3: security/hardening](#4-branch-3-securityhardening)
5. [Branch Relationship & Merge Strategy](#5-branch-relationship--merge-strategy)
6. [What Was Fixed (Security Codes Decoded)](#6-what-was-fixed-security-codes-decoded)

---

## 1. Branch Overview

| Branch | Commit | Parent | Files Changed | Insertions | Deletions |
|--------|--------|--------|---------------|------------|-----------|
| `security/critical-auth-fixes` | `4aa5d29` | main | 4 | +112 | -17 |
| `feature/qr-scanner-pwa-banner` | `fc1e476` | critical-auth-fixes | 10 | +438 | -29 |
| `security/hardening` | `8c4c861` | qr-scanner-pwa-banner | 19 | +620 | -171 |

**All 3 branches were squash-merged into main as PR #21** ("feat: security hardening, splash screen, mobile auth, and connectivity fixes").

---

## 2. Branch 1: `security/critical-auth-fixes`

**Commit:** `4aa5d29` — "fix: critical auth fixes (C2, C3, C4, H1)"
**Focus:** Critical authentication and authorization vulnerabilities

### Changes (4 files, +112 / -17):

#### 2.1 CORS Lockdown (C2 — Critical)
**File:** `packages/agent/src/server.ts`
- **Before:** CORS was wildcard `Access-Control-Allow-Origin: *` — any website could make API requests
- **After:** Dynamic CORS with `allowedOrigins` set — only localhost, LAN IP, and tunnel URL permitted
- Added `Vary: Origin` header for correct caching behavior
- Created `updateAllowedOrigins()` function to update origins when tunnel URL changes

#### 2.2 WebSocket Origin Verification (C3 — Critical)
**File:** `packages/agent/src/server.ts`
- **Before:** `WebSocketServer` accepted connections from any origin
- **After:** Added `verifyClient` callback that validates origin against `allowedOrigins`
- Non-browser clients (no Origin header) are still allowed for CLI compatibility

#### 2.3 Bootstrap Token One-Time Use (C4 — Critical)
**File:** `packages/agent/src/server.ts`
- **Before:** Bootstrap tokens could be reused multiple times within TTL window
- **After:** Token is immediately consumed (`deleteBootstrapToken`) after first successful exchange
- This prevents token replay attacks

#### 2.4 Token Regeneration on Enter (H1 — High)
**File:** `packages/agent/src/index.ts`
- **Before:** Single bootstrap token generated at startup, no way to refresh
- **After:** Pressing Enter generates a fresh bootstrap token + QR code
- Variable renamed from `bootstrapToken` (const) to `currentBootstrapToken` (let)
- Old token is invalidated, new one inserted into DB
- CORS origins updated to match current tunnel URL

#### 2.5 Pre-commit Hook
**File:** `scripts/pre-commit` (new)
- Git pre-commit hook that **rejects `.env` files** from being committed
- Prevents accidental credential leaks (NGROK_AUTHTOKEN, JWT_SECRET, etc.)

---

## 3. Branch 2: `feature/qr-scanner-pwa-banner`

**Commit:** `fc1e476` — "feat: QR scanner for mobile auth + PWA install banner"
**Focus:** Mobile UX improvements for first-time setup
**Parent:** Builds on top of `security/critical-auth-fixes`

### Changes (10 files, +438 / -29):

#### 3.1 QR Scanner Component (NEW)
**File:** `packages/web/src/components/QRScanner.tsx` (154 lines, new)
- Camera-based QR code scanner using `jsQR` library
- Uses rear camera (`facingMode: 'environment'`) preference
- Canvas-based frame capture and QR detection
- Real-time scanning with `requestAnimationFrame` loop
- Overlay UI with scan region indicator
- Extracts token from QR URL hash fragment
- Props: `onToken(token)` callback, `onClose()` for dismissal

#### 3.2 PWA Install Banner (NEW)
**File:** `packages/web/src/components/PWAInstallBanner.tsx` (108 lines, new)
- Detects if running in standalone PWA mode — hides if already installed
- Detects mobile vs desktop
- **iOS:** Shows "Tap Share icon → Add to Home Screen" instructions
- **Android:** Uses native `beforeinstallprompt` event for one-tap install
- Dismissible — stores `clsh_pwa_banner_dismissed` in localStorage
- Only shows on mobile devices (not tablet/desktop)

#### 3.3 AuthScreen Updates
**File:** `packages/web/src/components/AuthScreen.tsx` (+44 lines)
- Added "Scan QR Code" button on mobile devices
- Opens QRScanner overlay instead of requiring manual token paste
- Desktop still shows token paste field
- QR scanner result auto-triggers bootstrap auth flow

#### 3.4 App.tsx Integration
**File:** `packages/web/src/App.tsx` (+2 lines)
- Imported and rendered `PWAInstallBanner` in grid view

#### 3.5 Web Package Dependencies
**File:** `packages/web/package.json`
- Added `jsqr` dependency for QR code detection

---

## 4. Branch 3: `security/hardening`

**Commit:** `8c4c861` — "fix: security hardening (Step 4.1b)"
**Focus:** Defense-in-depth security hardening
**Parent:** Builds on top of `feature/qr-scanner-pwa-banner`

### Changes (19 files, +620 / -171):

#### 4.1 Security Headers (NEW)
**File:** `packages/agent/src/server.ts`
- Added middleware for security headers:
  - `X-Frame-Options: DENY` — prevents clickjacking
  - `X-Content-Type-Options: nosniff` — prevents MIME sniffing
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Content-Security-Policy` — restricts resource loading:
    - `default-src 'self'`
    - `connect-src 'self' wss: ws:`
    - `style-src 'self' 'unsafe-inline'`
    - `img-src 'self' data: blob:`
    - `media-src 'self' blob:`

#### 4.2 Rate Limiting (H2)
**File:** `packages/agent/src/server.ts`
- Added `express-rate-limit` dependency
- Bootstrap auth: **10 requests per 15 minutes** per IP
- Password auth: **5 requests per 15 minutes** per IP (added later in main)
- Standard rate limit headers enabled, legacy headers disabled
- Custom error message for rate-exceeded responses

#### 4.3 WebSocket Payload Limit (H3)
**File:** `packages/agent/src/server.ts`
- Added `maxPayload: 64 * 1024` (64 KB) to WebSocket server
- Prevents memory exhaustion from oversized messages

#### 4.4 Request Body Limit
**File:** `packages/agent/src/server.ts`
- Changed `express.json()` to `express.json({ limit: '16kb' })`
- Prevents large JSON payloads from consuming memory

#### 4.5 Session Limit (H4)
**File:** `packages/agent/src/pty-manager.ts`
- Added `MAX_SESSIONS = 8` constant
- `createSession()` now throws if limit is reached
- Prevents resource exhaustion from unlimited PTY processes

#### 4.6 Auth via First WebSocket Message (H5)
**File:** `packages/agent/src/ws-handler.ts` (major rewrite, +59 / -24)
- **Before:** JWT was sent as URL query parameter (`?token=xxx`) — leaked in server logs, browser history, referrer headers
- **After:** JWT is sent as the first WebSocket message `{type:'auth', token:'xxx'}`
- 5-second timeout (`AUTH_TIMEOUT_MS`) for auth message — auto-closes unauthenticated connections
- Server responds with `{type:'auth_ok'}` or `{type:'auth_error'}` + close code 4001
- Removed URL parsing import (`URL` from `node:url`)

#### 4.7 Token in Hash Fragment (not query string)
**File:** `packages/agent/src/tunnel.ts`
- Changed QR code URL from `/?token=xxx` to `/#token=xxx`
- Hash fragments are never sent to servers in HTTP requests
- Prevents token leakage in server access logs

#### 4.8 Terminal Resize Validation (H7)
**File:** `packages/agent/src/pty-manager.ts`
- Added dimension clamping: cols 1-500, rows 1-200
- Uses `Math.max`, `Math.min`, `Math.floor` for safe integer values
- Prevents malicious resize messages from crashing the PTY

#### 4.9 SSE Handler Removal
**File:** `packages/agent/src/sse-handler.ts` (DELETED, -90 lines)
- Removed entire SSE (Server-Sent Events) handler
- Was used for magic-link auth polling — no longer needed
- Reduces attack surface

#### 4.10 Client-Side Auth Updates
**File:** `packages/web/src/hooks/useAuth.ts` (+18 lines)
- Updated to extract token from URL hash (`window.location.hash`) instead of query params
- Cleans hash from URL after extraction (prevents token persistence in browser history)

#### 4.11 WebSocket Client Updates
**File:** `packages/web/src/lib/ws-client.ts` (+47 lines)
- Sends token as first WebSocket message instead of URL parameter
- Added `auth_ok` / `auth_error` handling
- Close code 4001 triggers JWT cleanup and auth screen
- Enhanced reconnection logic for auth failures

#### 4.12 Protocol Types
**File:** `packages/agent/src/types.ts` (+3 lines)
- Added `auth`, `auth_ok`, `auth_error` message types to protocol definitions

---

## 5. Branch Relationship & Merge Strategy

```
main (pre-PR#21)
  │
  │  ┌──────────────────────────────────────────────────────┐
  │  │  security/critical-auth-fixes (4aa5d29)              │
  │  │  ✅ CORS lockdown (C2)                               │
  │  │  ✅ WS origin verification (C3)                      │
  │  │  ✅ One-time token consumption (C4)                   │
  │  │  ✅ Token regeneration (H1)                           │
  │  │  ✅ Pre-commit .env protection                        │
  │  └──────────────────┬───────────────────────────────────┘
  │                     │
  │  ┌──────────────────▼───────────────────────────────────┐
  │  │  feature/qr-scanner-pwa-banner (fc1e476)             │
  │  │  ✅ Camera QR scanner for mobile auth                 │
  │  │  ✅ PWA install banner (iOS + Android)                │
  │  │  ✅ AuthScreen QR integration                         │
  │  └──────────────────┬───────────────────────────────────┘
  │                     │
  │  ┌──────────────────▼───────────────────────────────────┐
  │  │  security/hardening (8c4c861)                         │
  │  │  ✅ Security headers (XFO, CSP, etc.)                 │
  │  │  ✅ Rate limiting (H2)                                │
  │  │  ✅ WS payload limit 64KB (H3)                        │
  │  │  ✅ Session limit 8 (H4)                              │
  │  │  ✅ Auth via WS message not URL (H5)                  │
  │  │  ✅ Token in hash fragment                             │
  │  │  ✅ Resize validation (H7)                            │
  │  │  ✅ SSE handler removed                               │
  │  │  ✅ Request body limit 16KB                           │
  │  └──────────────────┬───────────────────────────────────┘
  │                     │
  └─── PR #21 ──────────┘──────────> main (post-merge)
       (squash merge)
```

**Strategy:** Stacked PRs — each branch builds incrementally on the previous. All squash-merged together as one PR. The branches remain on remote as historical references.

---

## 6. What Was Fixed (Security Codes Decoded)

The commit messages reference security finding codes. Based on diff analysis:

| Code | Severity | Finding | Fix Applied |
|------|----------|---------|-------------|
| **C2** | CRITICAL | CORS wildcard `*` allowed any website to call auth APIs | Dynamic CORS with origin allowlist |
| **C3** | CRITICAL | WebSocket accepted connections from any origin | `verifyClient` origin check |
| **C4** | CRITICAL | Bootstrap token reusable within TTL (replay attack) | Immediate consumption after first use |
| **H1** | HIGH | No way to invalidate exposed bootstrap token | Enter key regenerates token + QR |
| **H2** | HIGH | No rate limiting on auth endpoints (brute force) | express-rate-limit: 10 req/15min |
| **H3** | HIGH | No WebSocket message size limit (memory DoS) | 64KB maxPayload |
| **H4** | HIGH | Unlimited PTY sessions (resource exhaustion) | MAX_SESSIONS = 8 |
| **H5** | HIGH | JWT in URL query string (log/referrer leakage) | Auth via first WS message |
| **H7** | HIGH | Unclamped resize values could crash PTY | Dimension clamping 1-500 / 1-200 |

### What's Still Open (not covered by these branches)

These findings exist in current `main` and were NOT addressed by the 3 branches:

| Finding | Severity | Status |
|---------|----------|--------|
| F-04: Biometric auth bypass | CRITICAL | Still open |
| F-05: 30-day JWT expiry | HIGH | Still open |
| F-06: No JWT revocation | HIGH | Still open |
| F-10: SSH no host key check | HIGH | Still open |
| F-11: HTTP local mode | HIGH | Still open |
| F-03: Password min 6 chars | MEDIUM | Still open |
| F-09: WS origin bypass (no header) | MEDIUM | By design |

---

*Generated by clsh Documentation Agent — Opus 4.6*
