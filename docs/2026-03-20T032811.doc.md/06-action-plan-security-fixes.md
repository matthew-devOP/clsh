# clsh — Plan de Acțiune: Securitate, Lacune & Implementări Necesare

> **Generated:** 2026-03-20
> **Auditor:** Claude Opus 4.6 — verificare directă în cod sursă
> **Context:** Aplicație de acces remote la shell Mac de pe telefon — securitatea este CRITICĂ

---

## Table of Contents

1. [Vulnerabilități Confirmate (verificate în cod)](#1-vulnerabilități-confirmate)
2. [Backdoor Analysis](#2-backdoor-analysis)
3. [Privacy Concerns](#3-privacy-concerns)
4. [Implementări Necesare — Prioritizate](#4-implementări-necesare)
5. [Lacune Funcționale](#5-lacune-funcționale)
6. [Roadmap Propus](#6-roadmap-propus)

---

## 1. Vulnerabilități Confirmate

Am citit fiecare linie de cod relevantă. Iată ce am confirmat:

### CRITICAL-01: Biometric Auth Bypass — ACCES COMPLET LA SHELL FĂRĂ FACE ID

**Confirmat în:** `server.ts:266-275` + `server.ts:345-369`
**Severity:** CRITICAL — oricine cu acces la URL-ul tău poate obține shell complet

**Problemă:**

```
GET /api/auth/password/status  ← FĂRĂ autentificare, returnează credentialId
POST /api/auth/biometric       ← Acceptă credentialId ca string, emite JWT
```

Verificat în cod — linia 272:
```typescript
credentialId: biometricRow?.credential_id ?? null,  // LEAKED!
```

Linia 354:
```typescript
if (!row || row.credential_id !== credentialId) {  // Simple string compare!
```

**Nu există verificare criptografică WebAuthn pe server.** Serverul nu verifică:
- Signature-ul authenticatorului
- Challenge-response
- Authenticator data
- Client data JSON

**Atac complet în 2 request-uri:**
```bash
# 1. Obține credentialId (endpoint neautentificat)
curl https://your-clsh.ngrok.io/api/auth/password/status
# Răspuns: {"configured":true,"biometricConfigured":true,"credentialId":"abc123","userId":"xyz"}

# 2. Obține JWT cu acces complet la shell
curl -X POST https://your-clsh.ngrok.io/api/auth/biometric \
  -H 'Content-Type: application/json' \
  -d '{"credentialId":"abc123"}'
# Răspuns: {"token":"eyJhbG..."}  ← JWT valid 30 zile cu acces la terminal
```

**Impact:** Oricine cunoaște URL-ul ngrok poate obține acces la shell-ul Mac-ului tău. Nu e nevoie de Face ID, nu e nevoie de parolă.

---

### HIGH-01: JWT 30 zile fără revocare

**Confirmat în:** `auth.ts:62` — `setExpirationTime('30d')`
**Confirmat:** Nu există tabel de revoked tokens. Nu există endpoint de logout. Nu există refresh token.

**Problemă:** Un JWT furat (XSS, telefon pierdut, localStorage dump) = 30 zile acces shell. Nu poți invalida token-ul fără a restarta serverul cu un nou secret (care invalidează TOATE sesiunile).

**Notă:** Comentariul din cod spune "8-hour expiry" (linia 51) dar codul setează `30d` (linia 62) — discrepanță documentație/cod.

---

### HIGH-02: SSH Tunnel fără Host Key Verification

**Confirmat în:** `tunnel.ts:56-57`
```typescript
'-o', 'StrictHostKeyChecking=no',
'-o', 'UserKnownHostsFile=/dev/null',
```

**Impact:** Un MITM pe DNS sau rețea poate intercepta tot traficul terminal — comenzi, output, JWT-uri, parole.

---

### HIGH-03: Local Wi-Fi = HTTP plaintext

**Confirmat în:** `tunnel.ts` — fallback la `http://192.168.x.x:port`

**Impact:** Oricine pe aceeași rețea Wi-Fi poate sniff-ui tot traficul terminal cu Wireshark. Include JWT, parole, comenzi shell.

---

### MEDIUM-01: Parola minimă 6 caractere

**Confirmat în:** `password.ts:4` — `MIN_PASSWORD_LENGTH = 6`

**Context:** Această parolă protejează acces la shell complet. 6 caractere e prea puțin. NIST recomandă minim 8.

---

### MEDIUM-02: WebSocket acceptă conexiuni fără Origin header

**Confirmat în:** `server.ts:184` — `if (!origin) return true;`

Intentionat pentru CLI-uri, dar reduce defense-in-depth.

---

### MEDIUM-03: CSP permite `ws:` și `unsafe-inline`

**Confirmat în:** `server.ts:125`
```
connect-src 'self' wss: ws:; style-src 'self' 'unsafe-inline'
```

`ws:` permite WebSocket necriptat. `unsafe-inline` slăbește protecția XSS.

---

## 2. Backdoor Analysis

Am verificat codul complet pentru potential backdoors:

| Check | Rezultat | Detalii |
|-------|----------|---------|
| Hardcoded secrets | **CLEAN** | Niciun secret hardcodat. JWT secret generat random, stocat la `~/.clsh/jwt_secret` cu mode 0600 |
| Hidden endpoints | **CLEAN** | Toate route-urile sunt vizibile în `server.ts`. Nu există rute ascunse |
| eval() / Function() | **CLEAN** | Zero utilizări în tot codebase-ul |
| child_process.exec() cu interpolation | **CLEAN** | Folosește `execFileSync` cu array, nu string |
| Phone-home / telemetrie | **CLEAN** | Nicio cerere outbound în afară de tunnel (ngrok/SSH) |
| Dependențe suspecte | **CLEAN** | Toate 8 deps sunt known, maintained, open-source |
| .env leakage | **CLEAN** | Pre-commit hook blochează `.env` files. Env vars sensibile stripped din PTY |
| Data exfiltration | **CLEAN** | Nicio scriere pe disk a comenzilor executate. Niciun log trimis extern |
| ngrok telemetrie | **ATENȚIE** | ngrok SDK trimite telemetrie la ngrok.com — traficul trece prin servere ngrok |

### Concluzie Backdoors: **CURAT — dar atenție la ngrok**

Codul sursă nu conține backdoors. Singura preocupare e că traficul prin ngrok trece prin serverele lor (trusted third-party). Pentru maximum privacy, folosiți SSH tunnel (localhost.run) sau Wi-Fi local (cu TLS adăugat).

---

## 3. Privacy Concerns

### Ce date părăsesc Mac-ul tău?

| Dată | Unde merge | Risc |
|------|-----------|------|
| Tot output-ul terminal | Prin ngrok/SSH → telefon | Trafic criptat HTTPS, dar ngrok vede metadata |
| Toate keystroke-urile | Telefon → ngrok/SSH → Mac | Same |
| JWT tokens | localStorage pe telefon | Telefon pierdut = acces 30 zile |
| Password hash (SHA-256) | localStorage + SQLite pe Mac | Nu în plaintext, dar SHA-256 e rapid |
| credentialId WebAuthn | Expus public via API | **BUG** — vezi CRITICAL-01 |
| IP-ul telefonului | ngrok logs | ngrok știe de unde te conectezi |
| Comezile executate | Nicăieri (nu se loghează) | **BINE** — dar înseamnă și zero audit trail |

### Ce NU părăsește Mac-ul tău?

- Fișiere de pe disk (nu se transferă fișiere, doar terminal I/O)
- Credențiale din `.env` (stripped din PTY env)
- Istoria comenzilor (nu e logată separat)
- Screenshot-uri ale terminalului (generate client-side)

---

## 4. Implementări Necesare — Prioritizate

### SPRINT 1: Fix-uri CRITICE (trebuie făcute ÎNAINTE de orice deploy)

#### FIX-01: Biometric Auth Bypass [CRITICAL]
**Fișiere de modificat:** `server.ts`, `lock-screen.ts`

**Opțiunea A (Recomandată): Server-side WebAuthn verification**
- Serverul generează challenge random, îl trimite la client
- Client-ul face `navigator.credentials.get()` cu challenge-ul serverului
- Client-ul trimite înapoi: `authenticatorData`, `clientDataJSON`, `signature`
- Serverul verifică signature-ul cu public key-ul stocat la registration
- Necesită stocare public key la registration (nu doar credentialId)

**Opțiunea B (Rapidă): Scoate credentialId din endpoint-ul public**
- `GET /api/auth/password/status` returnează DOAR `{configured: bool, biometricConfigured: bool}`
- `POST /api/auth/biometric` necesită un challenge-response flow chiar și simplificat
- Minimum: adaugă un nonce server-side pe care client-ul trebuie să-l semneze

**Opțiunea C (Minimală): Elimină biometric auth server-side**
- Biometric rămâne doar client-side (lock screen)
- Server-side auth doar prin password
- Cel mai simplu, cel mai sigur, pierde convenience

#### FIX-02: Scoate credentialId din `/api/auth/password/status` [CRITICAL]
**Fișier:** `server.ts:269-273`

Chiar dacă fix-ui biometric auth, credentialId NU trebuie expus neautentificat. Schimbă:
```typescript
// ÎNAINTE (vulnerabil):
credentialId: biometricRow?.credential_id ?? null,
userId: biometricRow?.user_id ?? null,

// DUPĂ (sigur):
// Doar booleans, fără date sensibile
biometricConfigured: !!biometricRow,
```

#### FIX-03: JWT Expiry 30d → 7d + Refresh Token [HIGH]
**Fișiere:** `auth.ts`, `server.ts`, `ws-client.ts`

- Schimbă `setExpirationTime('30d')` → `setExpirationTime('7d')`
- Adaugă endpoint `POST /api/auth/refresh` care emite JWT nou dacă cel vechi e valid
- Client-ul refresh-ează automat înainte de expirare
- Fixează și comentariul "8-hour expiry" care nu corespunde cu '30d'

#### FIX-04: JWT Revocation [HIGH]
**Fișiere:** `auth.ts`, `db.ts`, `server.ts`

- Adaugă tabel `revoked_tokens` (jti, revoked_at)
- La `verifyJWT()`, verifică JTI contra tabelului
- Adaugă endpoint `POST /api/auth/logout` care revocă JTI-ul curent
- Adaugă endpoint `POST /api/auth/revoke-all` care invalidează toate sesiunile

---

### SPRINT 2: Transport Security

#### FIX-05: SSH Host Key Verification [HIGH]
**Fișier:** `tunnel.ts:56-57`

- Prima conectare: salvează host key în `~/.clsh/known_hosts`
- Conectări ulterioare: verifică contra key-ului salvat
- Alternativ: pin-uiește fingerprint-ul known al localhost.run

#### FIX-06: TLS pentru Local Wi-Fi [HIGH]
**Fișier:** `server.ts`, nou fișier `tls.ts`

- Generează certificat self-signed la prima rulare: `~/.clsh/cert.pem`, `~/.clsh/key.pem`
- Servește HTTPS chiar și în local mode
- iPhone va arăta warning "untrusted certificate" — documentează cum se acceptă
- Alternativ: generează cu `mkcert` dacă e instalat

#### FIX-07: CSP Hardening [MEDIUM]
**Fișier:** `server.ts:125`

- Când tunnel = ngrok/SSH: `connect-src 'self' wss:` (fără `ws:`)
- Când tunnel = local cu TLS: same
- Doar dacă local fără TLS: permite `ws:`
- Migrează de la `unsafe-inline` la hash-based styles sau nonce

---

### SPRINT 3: Auth Hardening

#### FIX-08: Password Minimum 8 caractere [MEDIUM]
**Fișier:** `password.ts:4`
```typescript
export const MIN_PASSWORD_LENGTH = 8;
```
Plus: adaugă verificare common passwords (top 1000 list).

#### FIX-09: Rate Limit pe `/api/auth/password/status` [MEDIUM]
**Fișier:** `server.ts:266`

Endpoint-ul e neautentificat și returnează informații despre configurare. Rate limit it.

#### FIX-10: HSTS Header [MEDIUM]
**Fișier:** `server.ts:121-127`

Când servit prin HTTPS (ngrok/SSH):
```typescript
res.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
```

#### FIX-11: Audit Logging [MEDIUM]
**Fișiere:** `server.ts`, nou fișier `audit.ts`

- Log auth success/failure cu timestamp, IP, method
- Log session create/close
- Stocare în SQLite tabel `audit_log`
- Endpoint autentificat `GET /api/audit/recent` pentru review
- NU logua comenzile executate (privacy)

---

### SPRINT 4: Cleanup & Quality

#### FIX-12: Cod mort RESEND_API_KEY [LOW]
**Fișiere:** `.env.example:8`, `config.ts:24`

Elimină referințele la magic link și Resend API care nu mai sunt folosite.

#### FIX-13: Bootstrap Token Cleanup [LOW]
**Fișier:** `db.ts` sau `index.ts`

La startup, șterge bootstrap tokens expirate (> 5 minute) din SQLite.

#### FIX-14: JWT Secret Error Handling [LOW]
**Fișier:** `config.ts:132`

```typescript
// ÎNAINTE: catch {} (silently ignore)
// DUPĂ: log warning
} catch (err) {
  console.warn('Warning: could not persist JWT secret. Tokens will not survive restart.');
}
```

#### FIX-15: Tests [HIGH — dar nu urgent]
- Auth flow tests (bootstrap, password, biometric)
- WebSocket handler tests
- Rate limiter tests
- Token expiry/revocation tests
- Minimum: un test care confirmă că biometric bypass-ul e fixat

---

## 5. Lacune Funcționale

### Ce lipsește pentru producție:

| Funcționalitate | Status | Prioritate | Notă |
|----------------|--------|-----------|------|
| Tests | Zero | HIGH | Niciun test framework, niciun test |
| Logout | Lipsește | HIGH | Nu există buton sau endpoint de logout |
| Session revocation | Lipsește | HIGH | Nu poți invalida un JWT furat |
| Audit trail | Lipsește | MEDIUM | Zero logging de auth events |
| Self-signed TLS local | Lipsește | MEDIUM | Wi-Fi mode = plaintext |
| Password change | Partial | LOW | Endpoint există dar UI lipsește |
| Common password check | Lipsește | LOW | Acceptă "123456" ca parolă |
| Device management | Lipsește | LOW | Nu poți vedea/revoca dispozitive conectate |
| Auto-update check | Lipsește | LOW | Nu verifică versiuni noi |

---

## 6. Roadmap Propus

```
IMEDIAT (înainte de orice utilizare cu ngrok public):
├── FIX-01: Fix biometric auth bypass
├── FIX-02: Scoate credentialId din status endpoint
└── FIX-03: Reduce JWT la 7 zile

SĂPTĂMÂNA 1:
├── FIX-04: JWT revocation + logout
├── FIX-05: SSH host key verification
├── FIX-08: Password minimum 8 chars
└── FIX-15: Basic auth tests

SĂPTĂMÂNA 2:
├── FIX-06: TLS local mode
├── FIX-07: CSP hardening dinamic
├── FIX-10: HSTS header
├── FIX-11: Audit logging
└── FIX-09: Rate limit status endpoint

SĂPTĂMÂNA 3:
├── FIX-12: Cleanup cod mort
├── FIX-13: Bootstrap token cleanup
├── FIX-14: JWT secret error handling
└── Mai multe tests
```

---

## Verdictul Final

**Codul este curat, bine structurat, și fără backdoors.** Deciziile arhitecturale sunt solide (tmux control mode, token-in-WS-message, hash-only storage, scrypt passwords).

**DAR — biometric auth bypass-ul (CRITICAL-01) este o vulnerabilitate reală care permite acces complet la shell-ul Mac-ului tău în 2 cereri HTTP.** Trebuie fixat înainte de a expune aplicația prin ngrok sau orice alt tunel public.

**Dacă folosești doar Wi-Fi local (fără ngrok):** riscul e mai mic (atacatorul trebuie să fie pe aceeași rețea), dar tot trebuie fixat.

**Recomandare:** Începem cu FIX-01 + FIX-02 + FIX-03 acum?

---

*Generated by Claude Opus 4.6 — direct source code verification*
