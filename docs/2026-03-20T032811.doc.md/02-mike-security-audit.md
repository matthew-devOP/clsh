# clsh Security Audit Report

**Auditor:** Mike (Security Auditor Agent)
**Date:** 2026-03-20
**Repository:** `/Users/anonymous-dd/work/claude-controll-phone/clsh/`
**Commit (HEAD):** `b86e0b3` (main branch)
**Scope:** Full codebase audit -- authentication, transport, terminal, PWA, dependencies, git history

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Authentication & Authorization](#1-authentication--authorization)
3. [Transport Security](#2-transport-security)
4. [Terminal Security](#3-terminal-security)
5. [PWA Security](#4-pwa-security)
6. [Dependencies Audit](#5-dependencies-audit)
7. [Branch Security Analysis](#6-branch-security-analysis)
8. [OWASP Top 10 Assessment](#7-owasp-top-10-assessment)
9. [Prioritized Recommendations](#8-prioritized-recommendations)
10. [Findings Summary Table](#9-findings-summary-table)

---

## Executive Summary

clsh is a remote terminal application that exposes a local PTY (pseudo-terminal) over WebSocket, accessible from a phone PWA via an ngrok/SSH tunnel. This is an inherently high-risk architecture: any authentication bypass grants full shell access to the host machine.

**Overall assessment: MODERATE RISK with notable strengths.** The codebase demonstrates security-conscious design with multiple layers of defense. Several critical issues from earlier versions have been addressed (magic link removal, query-string token exposure). However, residual findings remain, particularly around biometric authentication bypass, JWT lifetime, and local-mode transport.

**Findings by severity:**
- CRITICAL: 1
- HIGH: 4
- MEDIUM: 5
- LOW: 4
- INFO: 4

---

## 1. Authentication & Authorization

### 1.1 Bootstrap Token Flow

**File:** `packages/agent/src/auth.ts` (lines 9-41), `packages/agent/src/index.ts` (lines 78-81)

The bootstrap token system is well-designed:
- 256-bit cryptographically random token (`randomBytes(32)`)
- Only the SHA-256 hash is stored in SQLite -- raw token never persisted
- 5-minute TTL enforced server-side
- One-time use: token is deleted from DB after successful exchange
- Token passed via URL hash fragment (`#token=`), not query string -- avoids server logs and referrer leakage

**[INFO] F-01: Bootstrap tokens accumulate in database.** When Enter is pressed to regenerate a QR code, old (expired) bootstrap tokens remain in the database. They are effectively dead (TTL-expired), but a cleanup job or expiry-based deletion would be cleaner. No security impact since TTL is enforced at verification time.

**[MEDIUM] F-02: Bootstrap token is printed in plaintext to terminal.** In `tunnel.ts` line 199, the raw bootstrap token is printed to stdout. If terminal output is logged (e.g., `script` command, tmux logging, CI logs), the token is exposed. The 5-minute TTL mitigates this, but it is still a window of vulnerability.

### 1.2 Password Authentication

**File:** `packages/agent/src/password.ts`

Strong implementation:
- scrypt with N=16384, r=8, p=1, 64-byte key, 16-byte random salt
- Constant-time comparison via `crypto.timingSafeEqual`
- Minimum password length: 6 characters

**[MEDIUM] F-03: Minimum password length of 6 is weak.** For an application that grants full shell access, 6 characters is below industry recommendations. NIST SP 800-63B recommends a minimum of 8 characters. The absence of complexity requirements (no checks for common passwords, dictionary words, or entropy) compounds this.

### 1.3 Biometric Authentication (WebAuthn)

**[CRITICAL] F-04: Biometric authentication bypass -- server trusts client-provided credentialId without cryptographic verification.**

**File:** `packages/agent/src/server.ts` (lines 345-369)

The `/api/auth/biometric` endpoint accepts a `credentialId` string from the client and compares it against the stored credential ID. There is **no server-side WebAuthn assertion verification**. The server never validates the WebAuthn signature, authenticator data, or challenge.

This means: if an attacker knows or guesses the `credentialId` (which is exposed via the unauthenticated `GET /api/auth/password/status` endpoint at line 266-275), they can authenticate without biometric verification by simply POSTing `{ "credentialId": "<known-id>" }`.

The `credentialId` is returned by `GET /api/auth/password/status` (line 272: `credentialId: biometricRow?.credential_id ?? null`), which is **unauthenticated**. This is a complete biometric auth bypass.

**Attack path:**
1. `GET /api/auth/password/status` -- obtain `credentialId`
2. `POST /api/auth/biometric` with `{ "credentialId": "<value-from-step-1>" }` -- receive JWT
3. Full shell access

### 1.4 JWT Configuration

**File:** `packages/agent/src/auth.ts` (lines 52-67)

**[HIGH] F-05: JWT expiry of 30 days is excessive for a shell access tool.**

The JWT has a 30-day expiry (`setExpirationTime('30d')`). The comment in the code notes this was extended from 8 hours specifically to support persistent PWA sessions. However, 30 days means a stolen JWT (e.g., from a compromised phone, XSS, or localStorage extraction) provides month-long shell access.

There is no token rotation mechanism -- the same JWT is used for the entire 30-day period. There is no server-side session revocation (the JWT is validated purely by signature and expiry; no database lookup for revoked tokens).

**[HIGH] F-06: No JWT revocation mechanism.**

If a device is lost or compromised, there is no way to invalidate existing JWTs. The only recourse is to change the JWT secret (by deleting `~/.clsh/jwt_secret` and restarting), which invalidates ALL sessions.

### 1.5 JWT Secret Management

**File:** `packages/agent/src/config.ts` (lines 120-134)

Good practice: JWT secret is auto-generated (256-bit random), persisted at `~/.clsh/jwt_secret` with mode `0o600` (owner-readable only), and survives restarts. Can be overridden with `JWT_SECRET` env var.

**[LOW] F-07: JWT secret generation silently ignores write errors.** If `writeFileSync` fails (line 132), the secret is still used in memory but not persisted. On next restart, a new secret is generated, invalidating all existing JWTs silently. Users may not understand why their sessions stopped working.

### 1.6 Magic Link Removal

Commit `ded3c59` ("Security: remove magic-link auth, add token TTL, fix PWA persistence") explicitly states magic links were "an open auth bypass." The commit message says:

> Remove magic-link endpoints (POST /api/auth/magic-link, GET /api/auth/verify) and all frontend magic-link code -- these were an open auth bypass

This was a correct security decision. Magic link auth required an email service (Resend API) and the verification endpoint likely allowed token replay or lacked proper validation. The `.env.example` still references `RESEND_API_KEY` (line 8), though it is no longer used for authentication. The `resendApiKey` field persists in the config (`config.ts` line 24) but is never consumed.

**[LOW] F-08: Dead code -- `RESEND_API_KEY` config and `resendApiKey` field remain after magic link removal.** Not a vulnerability, but dead code increases attack surface and confusion.

---

## 2. Transport Security

### 2.1 WebSocket Security

**File:** `packages/agent/src/server.ts` (lines 178-189), `packages/agent/src/ws-handler.ts`

Good practices:
- Origin validation via `verifyClient` callback
- Max payload of 64KB prevents memory exhaustion
- 30-second ping/pong dead connection detection
- Auth via first WS message (not URL query string) -- prevents token in server logs
- 5-second auth timeout on new connections

**[MEDIUM] F-09: WebSocket origin check allows connections with no Origin header.**

`server.ts` line 184: `if (!origin) return true;` -- connections without an Origin header are accepted. While this is intentional (to support CLI clients), it also means any non-browser client or a crafted request can bypass origin validation entirely. Combined with a valid JWT, this is not itself a vulnerability, but it weakens the defense-in-depth posture.

### 2.2 Tunnel Security

**File:** `packages/agent/src/tunnel.ts`

**[HIGH] F-10: SSH tunnel uses `StrictHostKeyChecking=no` and `/dev/null` for known hosts.**

`tunnel.ts` lines 56-58:
```
'-o', 'StrictHostKeyChecking=no',
'-o', 'UserKnownHostsFile=/dev/null',
```

This disables SSH host key verification for the localhost.run tunnel, making it vulnerable to MITM attacks. An attacker who can intercept DNS or network traffic could redirect the SSH connection to a malicious server and intercept all terminal traffic.

### 2.3 Local Wi-Fi Mode (No TLS)

**[HIGH] F-11: Local Wi-Fi fallback uses plain HTTP without TLS.**

`tunnel.ts` lines 155-157: When no tunnel is available, the server falls back to `http://<local-ip>:4030`. This means:
- All traffic (including JWT, terminal I/O, passwords) is transmitted in plaintext
- Any device on the same Wi-Fi network can sniff the traffic
- The startup banner does warn about this (`tunnel.ts` line 201-204), but the warning is easy to miss

The `server.ts` CORS configuration correctly adds these as `http://` origins (line 67), confirming TLS is not enforced.

### 2.4 CORS Configuration

**File:** `packages/agent/src/server.ts` (lines 130-143)

CORS is properly restricted to known origins with dynamic origin matching. No wildcard (`*`). The `Vary: Origin` header is set. CORS allows `Content-Type` and `Authorization` headers.

### 2.5 Security Headers

**File:** `packages/agent/src/server.ts` (lines 121-127)

Good set of security headers:
- `X-Frame-Options: DENY` -- prevents clickjacking
- `X-Content-Type-Options: nosniff` -- prevents MIME sniffing
- `Referrer-Policy: strict-origin-when-cross-origin`
- Content-Security-Policy is present

**[MEDIUM] F-12: CSP allows `ws:` in addition to `wss:`.**

Line 125: `connect-src 'self' wss: ws:` -- the CSP explicitly allows unencrypted WebSocket connections (`ws:`). This aligns with the local Wi-Fi fallback but weakens the security posture. Additionally, `style-src 'unsafe-inline'` is present, which weakens XSS protections.

**[LOW] F-13: Missing `Strict-Transport-Security` header.** When served over HTTPS (via ngrok), the response should include HSTS to prevent protocol downgrade attacks. This header is absent.

---

## 3. Terminal Security

### 3.1 PTY Isolation

**File:** `packages/agent/src/pty-manager.ts`

Good practices:
- Sensitive environment variables are stripped from PTY child processes (lines 24-29): `NGROK_AUTHTOKEN`, `RESEND_API_KEY`, `JWT_SECRET`, `CLAUDECODE`
- Maximum 8 concurrent sessions (line 15)
- Session IDs are UUIDs (cryptographically random)
- tmux sessions use a dedicated socket (`clsh`) to avoid conflicts with user's tmux

**[INFO] F-14: PTY processes run as the same user as the server.** There is no privilege separation or sandboxing. This is expected for a personal tool but means any shell command has full access to the user's account. This is by design, not a bug.

### 3.2 Command Injection Risks

**[MEDIUM] F-15: Session rename value and tmux session name used in tmux commands without sanitization.**

In `control-mode-parser.ts` line 101:
```typescript
commands.push(`send-keys -t ${tmuxName} -H ${hex}`);
```

The `tmuxName` is constructed as `clsh-${uuid}` (safe, UUID format). However, the session rename (`pty-manager.ts` line 496-506) writes the `name` directly to the database without sanitization. While this `name` is not directly used in shell commands, it flows to clients and could be an XSS vector if rendered unsafely.

The `handleStdin` function passes client data directly to `pty.write()` -- this is by design (terminal input), but it means any authenticated user has full shell command execution capability.

### 3.3 Session Hijacking Prevention

Good: All WebSocket connections require JWT authentication. There is no shared session state between different authenticated users (single-user design). Session IDs are UUIDs.

**[INFO] F-16: No multi-user isolation.** All authenticated clients share the same session pool. If two devices are authenticated (e.g., phone and tablet), both can read/write all terminal sessions. This is by design for a single-user tool.

### 3.4 Resize Bounds Validation

**File:** `packages/agent/src/pty-manager.ts` (lines 518-519)

Good: Terminal dimensions are clamped to safe ranges (cols: 1-500, rows: 1-200) using `Math.max`, `Math.min`, and `Math.floor`.

### 3.5 Input Handling

The `stdin` message type passes data directly to the PTY. There is no sanitization, which is correct for a terminal emulator -- sanitizing input would break shell functionality. The trust boundary is the authentication layer.

---

## 4. PWA Security

### 4.1 Service Worker

**File:** `packages/web/public/sw.js`

The service worker implements a network-first strategy with cache fallback:
- API routes and WebSocket are explicitly excluded from caching (line 28)
- Cache versioning via `CACHE = 'clsh-v1'`
- Old caches are cleaned on activation

**[INFO] F-17: Service worker cache versioning is static.** The cache name `clsh-v1` is hardcoded. If the app is updated, old cached resources may persist unless the service worker itself is updated. This could cause stale content but is not a security vulnerability.

### 4.2 Offline Token Storage

**File:** `packages/web/src/hooks/useAuth.ts` (lines 20-21)

JWT is stored in `localStorage` under key `clsh_jwt`. This is the standard approach for SPAs but has known risks:
- Accessible to any JavaScript running on the same origin (XSS = full compromise)
- Persists indefinitely until explicitly cleared or JWT expires (30 days)
- In iOS PWA standalone mode, localStorage is isolated per web app, which is a positive

### 4.3 Cache Poisoning Risks

The service worker caches responses for navigation and static assets. Since the server is local (or behind a tunnel), cache poisoning would require a MITM position. The CSP `default-src 'self'` mitigates remote injection.

### 4.4 Lock Screen Security

**File:** `packages/web/src/lib/lock-screen.ts`

The lock screen is a **client-side-only** security layer. The password hash (SHA-256 via `crypto.subtle`) is stored in localStorage. The lock engages on `visibilitychange` events.

**[LOW] F-18: Lock screen is a UX feature, not a security boundary.** An attacker with access to the device can:
1. Clear localStorage to disable the lock
2. Read the JWT directly from localStorage
3. Open browser dev tools to bypass the lock screen component

The server-side password auth (`/api/auth/password`) provides the actual security boundary. The lock screen provides casual-use protection only.

---

## 5. Dependencies Audit

### 5.1 Agent Dependencies (`packages/agent/package.json`)

| Dependency | Version | Assessment |
|---|---|---|
| `@ngrok/ngrok` | ^1.4.0 | Official SDK, well-maintained |
| `better-sqlite3` | ^11.0.0 | Native addon, well-maintained, uses prepared statements (SQL injection safe) |
| `express` | ^4.21.0 | Industry standard, actively maintained |
| `express-rate-limit` | ^8.3.1 | Standard rate limiting library |
| `jose` | ^5.9.0 | Modern JWT library, well-audited, preferred over `jsonwebtoken` |
| `node-pty` | ^1.0.0 | Native PTY binding, maintained by Microsoft/VS Code team |
| `qrcode-terminal` | ^0.12.0 | Simple utility, no network activity |
| `ws` | ^8.18.0 | Standard WebSocket library |

**Assessment:** Dependency choices are sound. No known vulnerable patterns. The use of `jose` over `jsonwebtoken` is a good security choice (jose has a better security track record). All prepared statements in `db.ts` use parameterized queries, preventing SQL injection.

### 5.2 Notable Positive Patterns

- No use of `eval()` or `Function()` constructor anywhere in the codebase
- JSON parsing uses `JSON.parse()` with try/catch
- No `child_process.exec()` with string interpolation (uses `execFileSync` with arrays)
- Request body size limited to 16KB (`express.json({ limit: '16kb' })`)
- Node.js >= 20.0.0 required (modern, actively supported)

### 5.3 Missing Dependencies

- No CSRF protection library (not needed for JWT-based API auth)
- No Helmet.js (headers are set manually, which is fine)
- **No test framework** -- `"test": "echo \"No tests yet\""` -- this is a concern for security regression testing

---

## 6. Branch Security Analysis

### 6.1 `security/critical-auth-fixes` Branch

This branch contains commit `4aa5d29` ("fix: critical auth fixes (C2, C3, C4, H1)"). Based on the naming convention:
- **C2, C3, C4**: Critical-severity fixes
- **H1**: High-severity fix

This branch was merged to main via PR #21. The fixes addressed issues that were present in the initial release.

### 6.2 `security/hardening` Branch

This branch adds commit `8c4c861` ("fix: security hardening (Step 4.1b)") on top of the critical fixes. It also includes `fc1e476` ("feat: QR scanner for mobile auth + PWA install banner").

The hardening commit was merged to main via PR #21 ("feat: security hardening, splash screen, mobile auth, and connectivity fixes").

### 6.3 Key Security Evolution

Based on git history analysis:

1. **Initial release** (`8f50ce7`): Had magic-link auth (open bypass), token in URL query string
2. **`ded3c59`**: Removed magic links, added token TTL, moved to hash fragment
3. **`4aa5d29`**: Critical auth fixes (C2-C4, H1) -- likely addressed token validation, origin checks
4. **`8c4c861`**: Security hardening -- additional defense layers
5. **`ab82d89`**: Merged hardening to main (PR #21) -- security headers, rate limiting, password auth
6. **`458166b`**: Server-side password + biometric auth for PWA (PR #23)

The security posture has improved significantly from the initial release. The team has been responsive to security findings.

---

## 7. OWASP Top 10 Assessment

### A01:2021 -- Broken Access Control

**Rating: MEDIUM RISK**

- Authentication is required for all terminal operations
- The biometric auth bypass (F-04) is a critical access control failure
- No multi-tenancy concerns (single-user design)
- Session management via JWT is properly implemented (except revocation)

### A02:2021 -- Cryptographic Failures

**Rating: LOW RISK**

- Strong password hashing (scrypt with proper parameters)
- JWT uses HS256 with 256-bit random key
- Bootstrap tokens use SHA-256 hashing
- Constant-time comparison for password verification
- **Weakness:** Local Wi-Fi mode uses no encryption

### A03:2021 -- Injection

**Rating: LOW RISK**

- SQL injection: Prevented via prepared statements throughout
- Command injection: `execFileSync` with array arguments (no shell interpolation)
- XSS: CSP is present, though `style-src 'unsafe-inline'` weakens it
- Terminal input is passed directly to PTY (by design, not a vulnerability)

### A04:2021 -- Insecure Design

**Rating: LOW RISK**

- Defense-in-depth approach: origin validation, rate limiting, auth timeouts
- Bootstrap token flow is well-designed (one-time use, short TTL, hash storage)
- **Weakness:** Biometric auth trusts client without server-side verification

### A05:2021 -- Security Misconfiguration

**Rating: MEDIUM RISK**

- SSH host key checking disabled for tunnel
- `trust proxy` is set to 1 (appropriate for single-proxy setup)
- No HSTS header
- CSP allows `ws:` and `unsafe-inline`

### A06:2021 -- Vulnerable and Outdated Components

**Rating: LOW RISK**

- Dependencies are modern and well-maintained
- No known CVEs in the dependency set at time of audit
- Node.js >= 20 is required

### A07:2021 -- Identification and Authentication Failures

**Rating: HIGH RISK (due to F-04)**

- Biometric auth bypass is a critical identification failure
- Password minimum length is below recommendations
- No account lockout after failed attempts (rate limiting only)
- 30-day JWT with no revocation

### A08:2021 -- Software and Data Integrity Failures

**Rating: LOW RISK**

- JWT signatures verified with proper algorithm pinning (`algorithms: ['HS256']`)
- No deserialization of untrusted data beyond JSON
- Service worker uses cache versioning

### A09:2021 -- Security Logging and Monitoring Failures

**Rating: MEDIUM RISK**

- Failed auth attempts are logged to console only
- No structured logging
- No alerting mechanism for brute-force attempts
- No audit trail for terminal commands executed
- Rate limiter provides some protection but no visibility

### A10:2021 -- Server-Side Request Forgery (SSRF)

**Rating: NOT APPLICABLE**

- The application does not make user-controlled outbound requests
- The tunnel health check hits its own endpoint (safe)

---

## 8. Prioritized Recommendations

### CRITICAL Priority

1. **Fix biometric authentication bypass (F-04).** Either:
   - Implement full server-side WebAuthn assertion verification (recommended), OR
   - Remove the `credentialId` from the unauthenticated `/api/auth/password/status` endpoint AND require the client to prove possession via a challenge-response protocol
   - **Files:** `packages/agent/src/server.ts` (lines 266-275, 345-369)

### HIGH Priority

2. **Reduce JWT expiry and implement rotation.** Change from 30 days to 7 days with a refresh token mechanism. Add server-side session tracking with revocation capability.
   - **Files:** `packages/agent/src/auth.ts` (line 62), `packages/agent/src/server.ts`

3. **Enable SSH host key checking for localhost.run tunnel.** Use a known hosts file or at minimum pin the expected host key.
   - **File:** `packages/agent/src/tunnel.ts` (lines 53-58)

4. **Add TLS for local Wi-Fi mode.** Generate a self-signed certificate and serve over HTTPS even in local mode, or prominently warn and require explicit opt-in for HTTP.
   - **File:** `packages/agent/src/server.ts`

### MEDIUM Priority

5. **Increase minimum password length to 8+ characters** and add a common-password check.
   - **File:** `packages/agent/src/password.ts` (line 4)

6. **Remove `credentialId` from unauthenticated status endpoint** (`GET /api/auth/password/status`). Only return booleans for `configured` and `biometricConfigured`.
   - **File:** `packages/agent/src/server.ts` (lines 266-275)

7. **Add HSTS header** when served behind HTTPS tunnel.
   - **File:** `packages/agent/src/server.ts` (line 121-127)

8. **Tighten CSP:** Remove `ws:` from `connect-src` when using ngrok (HTTPS-only), remove `'unsafe-inline'` from `style-src` if possible.
   - **File:** `packages/agent/src/server.ts` (line 125)

9. **Add structured security logging** for authentication events (success, failure, source IP).

### LOW Priority

10. **Clean up dead RESEND_API_KEY references** from config and .env.example.
11. **Add a bootstrap token cleanup job** to periodically purge expired tokens from SQLite.
12. **Add security-focused tests** -- currently there are no tests at all (`"test": "echo \"No tests yet\""`).
13. **Document the security implications of local Wi-Fi mode** more prominently in the startup output.

---

## 9. Findings Summary Table

| ID | Severity | Finding | File(s) | Status |
|---|---|---|---|---|
| F-01 | INFO | Bootstrap tokens accumulate in DB | `auth.ts`, `index.ts` | Open |
| F-02 | MEDIUM | Bootstrap token printed in plaintext to terminal | `tunnel.ts:199` | Open |
| F-03 | MEDIUM | Minimum password length of 6 is weak | `password.ts:4` | Open |
| F-04 | CRITICAL | Biometric auth bypass via unauthenticated credentialId | `server.ts:266-275,345-369` | Open |
| F-05 | HIGH | JWT 30-day expiry excessive for shell access | `auth.ts:62` | Open |
| F-06 | HIGH | No JWT revocation mechanism | `auth.ts` | Open |
| F-07 | LOW | JWT secret write errors silently ignored | `config.ts:132` | Open |
| F-08 | LOW | Dead RESEND_API_KEY code after magic link removal | `config.ts:24`, `.env.example:8` | Open |
| F-09 | MEDIUM | WS origin check bypassed with no Origin header | `server.ts:184` | Open |
| F-10 | HIGH | SSH tunnel disables host key verification | `tunnel.ts:56-58` | Open |
| F-11 | HIGH | Local Wi-Fi fallback uses plain HTTP | `tunnel.ts:155-157` | Open |
| F-12 | MEDIUM | CSP allows ws: and unsafe-inline | `server.ts:125` | Open |
| F-13 | LOW | Missing HSTS header | `server.ts` | Open |
| F-14 | INFO | No privilege separation for PTY processes | `pty-manager.ts` | By Design |
| F-15 | MEDIUM | Session rename not sanitized for output contexts | `pty-manager.ts`, `ws-handler.ts` | Open |
| F-16 | INFO | No multi-user session isolation | `ws-handler.ts` | By Design |
| F-17 | INFO | Static service worker cache version | `sw.js:2` | Open |
| F-18 | LOW | Lock screen is UX-only, not security boundary | `lock-screen.ts` | By Design |

---

## Appendix: Files Reviewed

### Agent (Server)
- `packages/agent/src/auth.ts` -- JWT and bootstrap token logic
- `packages/agent/src/server.ts` -- Express app, CORS, security headers, auth routes
- `packages/agent/src/ws-handler.ts` -- WebSocket authentication and message routing
- `packages/agent/src/config.ts` -- Configuration loading, JWT secret management
- `packages/agent/src/password.ts` -- scrypt password hashing
- `packages/agent/src/db.ts` -- SQLite schema and prepared statements
- `packages/agent/src/pty-manager.ts` -- PTY session management
- `packages/agent/src/tunnel.ts` -- ngrok/SSH tunnel creation
- `packages/agent/src/tmux.ts` -- tmux session management
- `packages/agent/src/control-mode-parser.ts` -- tmux protocol parsing
- `packages/agent/src/power.ts` -- macOS sleep prevention
- `packages/agent/src/types.ts` -- Type definitions
- `packages/agent/src/index.ts` -- Entry point

### Web (Client)
- `packages/web/src/hooks/useAuth.ts` -- Client-side auth state
- `packages/web/src/hooks/useLockScreen.ts` -- Lock screen hook
- `packages/web/src/hooks/useSessionManager.ts` -- Session management
- `packages/web/src/lib/ws-client.ts` -- WebSocket client
- `packages/web/src/lib/lock-screen.ts` -- WebAuthn and password lock
- `packages/web/src/lib/protocol.ts` -- Message types
- `packages/web/src/lib/message-bus.ts` -- Message routing
- `packages/web/public/sw.js` -- Service worker
- `packages/web/public/manifest.json` -- PWA manifest
- `packages/web/vite.config.ts` -- Vite dev server config

### Configuration & Meta
- `.env.example` -- Environment variable template
- `.gitignore` -- Git ignore rules
- `package.json` -- Root package config
- `packages/agent/package.json` -- Agent dependencies
- `SECURITY.md` -- Security policy
- `packages/cli/src/index.ts` -- CLI entry point

### Git History
- All 28 commits on main analyzed
- `security/critical-auth-fixes` branch analyzed
- `security/hardening` branch analyzed
- Security-relevant commit messages reviewed in detail

---

*Report generated by Mike (Security Auditor Agent) -- Claude Opus 4.6 (1M context)*
*Audit completed: 2026-03-20T03:28:11Z*
