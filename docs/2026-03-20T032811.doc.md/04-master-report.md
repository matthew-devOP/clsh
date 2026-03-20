# clsh Master Report — Consolidated Analysis

> **Generated:** 2026-03-20T03:28:11Z
> **Sources:** Architecture Analysis (Harvey), Security Audit (Mike), iOS Setup Guide (Donna)
> **Model:** Claude Opus 4.6 (1M context)
> **Repository:** `clsh` — matthew-devOP/clsh (github.com)

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [What is clsh](#2-what-is-clsh)
3. [Complete Data Flow Diagram](#3-complete-data-flow-diagram)
4. [Architecture Overview](#4-architecture-overview)
5. [Security Posture Summary](#5-security-posture-summary)
6. [Feature Completeness Assessment](#6-feature-completeness-assessment)
7. [iOS Deployment Readiness](#7-ios-deployment-readiness)
8. [Branch & Git Analysis](#8-branch--git-analysis)
9. [Critical Findings](#9-critical-findings)
10. [Prioritized Recommendations](#10-prioritized-recommendations)

---

## 1. Executive Summary

**clsh** is a fully functional, open-source tool that gives real terminal access to a Mac from any phone via a Progressive Web App. Built in ~6 days (March 14-19, 2026) across 31 commits, it demonstrates a mature architecture with a 3-package monorepo (agent, web, cli), multiple auth layers, tmux session persistence, and a 3-tier tunneling system.

**Current State:** Production-ready for personal use with one CRITICAL security finding (biometric auth bypass) that must be fixed before any shared or public deployment.

### Key Metrics

| Metric | Value |
|--------|-------|
| Total source files | ~45 TypeScript/TSX files |
| Agent (backend) | 13 files, ~2,400 LOC |
| Web (frontend) | ~25 files, ~4,500 LOC |
| CLI | 2 files, ~130 LOC |
| Dependencies (agent) | 8 production deps |
| Security findings | 1 CRITICAL, 4 HIGH, 5 MEDIUM, 4 LOW, 4 INFO |
| Branches | 3 feature/security + main |
| Auth methods | 3 (bootstrap token, password, biometric) |
| Keyboard skins | 6 |
| Max sessions | 8 concurrent |

---

## 2. What is clsh

**"Your Mac, in your pocket."**

clsh spawns real pseudo-terminal (PTY) processes on a Mac and streams their I/O over WebSocket to a React PWA on your phone. It is NOT SSH and NOT a terminal simulation — it's a real `node-pty` terminal streamed to `xterm.js`.

**Use cases:**
- Run Claude Code from your phone and watch it work in real time
- Manage multiple terminal sessions with live grid preview
- Control your Mac from anywhere via ngrok tunnel
- Full terminal with custom keyboard optimized for mobile use

---

## 3. Complete Data Flow Diagram

### End-to-End: Phone Tap → Shell Output → Phone Screen

```
┌─────────────────────────────────────────────────────────────────────┐
│                         PHONE (React PWA)                          │
│                                                                     │
│  ┌──────────┐    ┌───────────┐    ┌──────────┐    ┌──────────────┐ │
│  │ Virtual   │───>│ keyboard  │───>│ ws-client│───>│   xterm.js   │ │
│  │ Keyboard  │    │ .ts       │    │ .ts      │<───│   (WebGL)    │ │
│  │ (iOS/Mac) │    │           │    │          │    │              │ │
│  └──────────┘    │ keyToEsc  │    │ send()   │    │ terminal     │ │
│                  │ Sequence()│    │          │    │ .write()     │ │
│  User taps 'l'   │ → 'l'    │    │ WebSocket│    │ renders 'l'  │ │
│                  └───────────┘    └────┬─────┘    └──────────────┘ │
└───────────────────────────────────────┬┘▲──────────────────────────┘
                                        │ │
                        ┌───────────────┘ │
                        │   HTTPS/WSS     │
                        ▼                 │
┌───────────────────────────────────────────────────────────────────┐
│                    TUNNEL LAYER                                    │
│   Priority: ngrok (static URL) → SSH (localhost.run) → Wi-Fi     │
│   Health check every 5s, auto-recovery on sleep/wake             │
└───────────────────────┬─────────────────▲────────────────────────┘
                        │                 │
                        ▼                 │
┌───────────────────────────────────────────────────────────────────┐
│                    AGENT SERVER (Mac)                              │
│                                                                    │
│  ┌──────────┐    ┌───────────┐    ┌──────────┐    ┌────────────┐ │
│  │ Express  │    │ ws-handler│    │ PTY      │    │ tmux -CC   │ │
│  │ Server   │    │ .ts       │    │ Manager  │    │ (control   │ │
│  │          │    │           │    │          │    │  mode)     │ │
│  │ Auth API │    │ route msg │    │ write()  │    │            │ │
│  │ CORS     │    │ to PTY    │    │ → hex    │    │ send-keys  │ │
│  │ Rate Lim │    │           │    │ encode   │    │ -H 6c      │ │
│  └──────────┘    └───────────┘    └────┬─────┘    └─────┬──────┘ │
│                                        │                 │        │
│                                        │    ┌────────────▼──────┐ │
│                                        │    │   zsh / bash      │ │
│                                        │    │   / claude        │ │
│                                        │    │                   │ │
│                                        │    │   processes 'l'   │ │
│                                        │    │   echoes 'l'      │ │
│                                        │    └────────┬──────────┘ │
│                                        │             │            │
│                                   ┌────▼─────────────▼──────────┐ │
│                                   │  %output %0 \154            │ │
│                                   │  ControlModeLineBuffer      │ │
│                                   │  decodeTmuxOctal → 'l'      │ │
│                                   │  → notify data listeners    │ │
│                                   │  → send {type:'stdout'}     │ │
│                                   └─────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────┘
```

### Authentication Flow

```
First Time:                          Returning User:
┌──────────┐                         ┌──────────┐
│ Scan QR  │                         │ Open PWA │
│ code     │                         │          │
└────┬─────┘                         └────┬─────┘
     │                                    │
     ▼                                    ▼
┌──────────────┐                    ┌──────────────┐
│ Extract token│                    │ Check        │
│ from URL     │                    │ /password/   │
│ hash fragment│                    │ status       │
└────┬─────────┘                    └────┬─────────┘
     │                                    │
     ▼                                    ▼
┌──────────────┐                    ┌──────────────┐
│ POST /auth/  │                    │ Face ID or   │
│ bootstrap    │                    │ Password     │
│ (one-time)   │                    │ auth         │
└────┬─────────┘                    └────┬─────────┘
     │                                    │
     ▼                                    ▼
┌──────────────┐                    ┌──────────────┐
│ Receive JWT  │                    │ Receive JWT  │
│ (30 days)    │                    │ + restore    │
│              │                    │ lock state   │
└────┬─────────┘                    └──────────────┘
     │
     ▼
┌──────────────┐
│ Lock Setup:  │
│ Password +   │
│ Face ID      │
└──────────────┘
```

---

## 4. Architecture Overview

### Monorepo Structure

```
clsh/
├── packages/
│   ├── agent/     @clsh/agent (v0.0.8) — Backend: PTY, WebSocket, auth, tunnel, DB
│   ├── web/       @clsh/web (v0.0.5)   — Frontend: React PWA, xterm.js, keyboards
│   └── cli/       clsh-dev (v0.1.9)    — CLI entry: npx clsh-dev, setup wizard
├── turbo.json     Build orchestration
├── package.json   npm workspaces root
└── docs/          Documentation
```

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js >= 20, ESM |
| Language | TypeScript 5.7 strict |
| Server | Express 4 + ws |
| Terminal | node-pty + tmux control mode |
| Database | better-sqlite3 (WAL) |
| Auth | JWT (jose/HS256) + scrypt + WebAuthn |
| Tunnel | ngrok SDK / SSH / Wi-Fi |
| Frontend | React 18 + Vite 6 + Tailwind 4 |
| Terminal UI | xterm.js 5.5 + WebGL |

### Key Architectural Decisions

1. **tmux control mode (-CC)** for session persistence — sessions survive server restarts
2. **Token in WebSocket first-message** (not URL) — prevents token leakage in logs
3. **3-tier tunnel fallback** — maximum connectivity without hard requirements
4. **Custom virtual keyboards** — terminal-optimized, not standard mobile keyboard
5. **Single-user design** — no multi-tenancy, simplified auth model

---

## 5. Security Posture Summary

### Risk Matrix

| Category | Risk Level | Key Issue |
|----------|-----------|-----------|
| Authentication | **HIGH** | Biometric bypass (F-04 CRITICAL) |
| Transport | **MEDIUM** | SSH no host-key check, local HTTP |
| Terminal | **LOW** | PTY runs as user (by design) |
| PWA | **LOW** | Lock screen is UX-only |
| Dependencies | **LOW** | Modern, well-maintained |
| Logging | **MEDIUM** | No structured security logging |

### Findings Summary

| Severity | Count | Top Finding |
|----------|-------|------------|
| CRITICAL | 1 | F-04: Biometric auth bypass via unauthenticated credentialId |
| HIGH | 4 | F-05: 30-day JWT, F-06: No revocation, F-10: SSH no host verify, F-11: HTTP local |
| MEDIUM | 5 | Password min 6, bootstrap in plaintext, WS origin bypass, CSP gaps, unsanitized rename |
| LOW | 4 | JWT secret write errors, dead code, missing HSTS, lock UX-only |
| INFO | 4 | Token accumulation, no privilege separation, no multi-user, static cache version |

### Security Strengths

- scrypt password hashing with timing-safe comparison
- Prepared SQL statements throughout (no injection)
- Token hash-only storage with TTL
- Origin-restricted CORS (no wildcards)
- Rate limiting on auth endpoints
- Sensitive env vars stripped from PTY
- JWT auth via first WS message
- No eval(), no shell interpolation

---

## 6. Feature Completeness Assessment

| Feature | Status | Notes |
|---------|--------|-------|
| Real PTY terminal | Complete | node-pty with tmux wrapping |
| Multiple sessions | Complete | Up to 8 concurrent, grid view |
| Session persistence | Complete | tmux control mode, survives restarts |
| WebSocket streaming | Complete | Reconnection, heartbeat, backoff |
| QR code auth | Complete | One-time bootstrap token |
| Password auth | Complete | scrypt server-side |
| Biometric auth | Partial | WebAuthn registration works, verification is broken (F-04) |
| Custom keyboard (iOS) | Complete | 6-row layout, sticky modifiers, key repeat |
| Custom keyboard (Mac) | Complete | 5-row MacBook layout |
| Keyboard skins | Complete | 6 themes including animated RGB |
| Context strip | Complete | ESC, F-keys, git shortcuts, Ctrl+C |
| PWA support | Complete | Standalone mode, service worker, install banner |
| Lock screen | Complete | Auto-lock on visibility change, Face ID unlock |
| ngrok tunnel | Complete | Static domains, SDK integration |
| SSH tunnel | Complete | localhost.run, zero-config |
| Wi-Fi fallback | Complete | Local network, no TLS |
| Tunnel auto-recovery | Complete | Sleep/wake detection, health checks |
| Lid-close mode | Complete | caffeinate + tcpkeepalive docs |
| Native keyboard toggle | Complete | iPad/desktop support |
| Session previews | Complete | Headless xterm snapshots |
| Tests | Missing | No test framework or tests |
| Multi-user | N/A | Single-user design |

---

## 7. iOS Deployment Readiness

### Checklist

| Step | Status | Action Required |
|------|--------|----------------|
| Node.js 20+ on Mac | Required | `brew install node` |
| tmux on Mac | Recommended | `brew install tmux` |
| ngrok account (free) | Recommended | For permanent URL |
| Run `npx clsh-dev setup` | One-time | Configure ngrok |
| Run `npx clsh-dev` | Each session | Starts server |
| Scan QR on iPhone | One-time | Opens Safari with auth |
| Set lock password | One-time | First-time setup |
| Enable Face ID | Optional | WebAuthn registration |
| Add to Home Screen | One-time | Safari Share → Add to Home Screen |
| tcpkeepalive | Optional | `sudo pmset -c tcpkeepalive 1` for lid-close |

### Known iOS Limitations

1. Only Safari supports PWA Add to Home Screen
2. SSH tunnel URLs change on restart — use ngrok for stable PWA bookmark
3. Local Wi-Fi mode (HTTP) doesn't support full PWA features
4. Lock screen is UX protection only, not a security boundary
5. Service worker cache may need manual clearing on updates

---

## 8. Branch & Git Analysis

### Development Timeline (6 days)

```
Mar 14 ──────── Mar 15 ──────── Mar 16 ──────── Mar 17-19
 Foundation      Publishing       Security         Polish
 v0.0.1          npx clsh-dev     Auth hardening   iPad keyboard
 PWA basics      Rename to        Splash screen    Bash support
 Auth basics     clsh-dev         Password auth    v0.1.9
 tmux CC         tmux preserve    Biometric auth
                 node-pty fix     Rate limiting
```

### Branch Relationship (Stacked PRs)

```
main ──────────────────────── PR #21 merge ────── main continues
  │
  └── security/critical-auth-fixes (4aa5d29)
        │   Fixes: C2, C3, C4, H1
        │
        └── feature/qr-scanner-pwa-banner (fc1e476)
              │   QR camera scanner + PWA install banner
              │
              └── security/hardening (8c4c861)
                    WS origin check, 64KB payload limit,
                    security headers, input validation
```

All 3 branches were stacked and squash-merged together as PR #21.

---

## 9. Critical Findings

### MUST FIX: Biometric Authentication Bypass (F-04)

**Severity:** CRITICAL
**Files:** `packages/agent/src/server.ts` lines 266-275, 345-369

**The Problem:**
1. `GET /api/auth/password/status` (unauthenticated) returns `credentialId`
2. `POST /api/auth/biometric` accepts `credentialId` without cryptographic verification
3. Attacker obtains credentialId → POSTs it → receives JWT → full shell access

**The Fix:** Either:
- Implement full server-side WebAuthn assertion verification (recommended)
- OR remove credentialId from the unauthenticated status endpoint AND add challenge-response

### HIGH Priority Items

| Finding | Impact | Fix |
|---------|--------|-----|
| F-05: 30-day JWT | Stolen token = month of access | Reduce to 7 days + refresh tokens |
| F-06: No revocation | Can't invalidate lost device | Add server-side session tracking |
| F-10: SSH no host key check | MITM on tunnel | Enable StrictHostKeyChecking |
| F-11: HTTP local mode | Traffic sniffing on Wi-Fi | Self-signed cert or explicit opt-in |

---

## 10. Prioritized Recommendations

### Immediate (Before Any Shared Use)

1. **Fix biometric bypass** — implement WebAuthn server-side verification
2. **Remove credentialId from status endpoint** — only return booleans
3. **Add tests** — at minimum for auth flow and WebSocket handler

### Short-Term (Next Release)

4. **Reduce JWT to 7 days** with refresh token mechanism
5. **Add JWT revocation** via server-side session table
6. **Enable SSH host key checking** for localhost.run
7. **Increase password minimum** to 8 characters
8. **Add HSTS header** when behind HTTPS tunnel

### Medium-Term (Hardening)

9. **Add structured security logging** for auth events
10. **Tighten CSP** — remove `ws:` when using HTTPS tunnel
11. **Add self-signed TLS** for local Wi-Fi mode
12. **Clean up dead RESEND_API_KEY** references
13. **Add bootstrap token cleanup** job

---

## Appendix: Document Index

| Document | Lines | Scope |
|----------|-------|-------|
| `01-harvey-architecture-analysis.md` | 830 | Full architecture, API flows, file analysis, git history, branches |
| `02-mike-security-audit.md` | 543 | Security audit, 18 findings, OWASP assessment, recommendations |
| `03-donna-ios-setup-guide.md` | 765 | iOS setup, settings, keyboards, sessions, tunneling, troubleshooting |
| `04-master-report.md` | this file | Consolidated report, data flow diagrams, risk matrix, readiness checklist |

**Total documentation: ~2,700+ lines of exhaustive analysis.**

---

*Generated by clsh Documentation Agent — Opus 4.6*
*Consolidated from analyses by Harvey (Architecture), Mike (Security), Donna (iOS/PWA)*
