# Plan: Tastatură V2 — Apple Style cu Terminal Extensions

> **Status:** Planificat — neimplementat încă
> **Prioritate:** HIGH — îmbunătățire majoră UX
> **Motivație:** Tastatura V1 (IOSKeyboard) are taste prea mici, ușor de ratat. V2 folosește layout-ul nativ iOS pe care utilizatorii îl cunosc deja, cu extensii terminal deasupra.

---

## 1. Problema cu V1

- Tastele sunt mici și compacte (6 rânduri, 38px height)
- Layout-ul nu e familiar — nu e tastatura iOS pe care o folosești zilnic
- Modificatorii terminal (Ctrl, Opt, Cmd) ocupă spațiu pe rânduri mixte cu litere
- Caracterele speciale terminal (`~`, `|`, `\`, etc.) sunt ascunse sau greu de accesat
- Ratezi frecvent taste — experiența nu e la nivel de "poți lucra ore pe telefon"

## 2. Soluția: V2 Apple Style

Inspirat din [iSH app](https://github.com/ish-app/ish) — folosim tastatura nativă iOS (care e perfectă pentru typing) și adăugăm **două rânduri de extensii terminal** deasupra.

### Layout V2 (de sus în jos):

```
┌─────────────────────────────────────────────────┐
│ Row 0: Terminal Special Characters              │  ← NOU
│ ~ ` ? | \ - + _ = { } [ ] < > 📋phone 📋app   │
│ (scroll horizontal)                             │
├─────────────────────────────────────────────────┤
│ Row 1: Terminal Modifiers + Actions             │  ← NOU
│ Tab │ Ctrl │ Opt │ Cmd │ Esc │ ↑↓ │ / │ Paste  │
├─────────────────────────────────────────────────┤
│                                                 │
│   Tastatura nativă iOS                          │  ← iOS built-in
│   q w e r t y u i o p                           │
│    a s d f g h j k l                            │
│   ⇧ z x c v b n m ⌫                            │
│   123  🌐  Spațiu  ↵                            │
│                                                 │
└─────────────────────────────────────────────────┘
```

### Avantaje:
- **Tastele de litere sunt cele native iOS** — auto-correct, swipe typing, haptic feedback
- **Modificatorii terminal** sunt pe un rând separat deasupra — nu se amestecă
- **Caractere speciale** pe rând scrollabil — acces instant la `|`, `~`, `\`, etc.
- **Două clipboard-uri**: phone clipboard (paste din iOS) + app clipboard (paste din cheatsheet/copieri interne)

## 3. Detalii Row 0: Terminal Special Characters

Rând scrollabil orizontal cu caractere frecvent folosite în terminal:

```
│ ~ │ ` │ ? │ | │ \ │ - │ + │ _ │ = │ { │ } │ [ │ ] │ < │ > │ 📋P │ 📋A │
```

| Tasta | Escape Sequence | Descriere |
|-------|----------------|-----------|
| `~` | `~` | Home directory, bitwise NOT |
| `` ` `` | `` ` `` | Backtick — subshell, template literals |
| `?` | `?` | Glob wildcard, help flag |
| `\|` | `\|` | Pipe — cel mai folosit în terminal |
| `\` | `\` | Escape character, path separator |
| `-` | `-` | Flag prefix, cd previous |
| `+` | `+` | Arithmetic, chmod |
| `_` | `_` | Snake case, last argument |
| `=` | `=` | Assignment, comparison |
| `{` `}` | `{` `}` | Brace expansion, blocks |
| `[` `]` | `[` `]` | Test brackets, arrays |
| `<` `>` | `<` `>` | Redirection |
| 📋P | *phone paste* | `navigator.clipboard.readText()` — paste din clipboard-ul iOS |
| 📋A | *app paste* | Paste din clipboard-ul intern MTWSH (ultima comandă copiată din cheatsheet) |

**Design:** Taste 36x30px, gap 4px, background `#2c2c2e`, text `#e0e0e0`, scroll cu momentum.

## 4. Detalii Row 1: Terminal Modifiers

Rând fix cu taste modificator + acțiuni:

```
│ Tab │ Ctrl │ Opt │ Cmd │ Esc │ ↑ │ ↓ │ / │
```

| Tasta | Comportament | Escape |
|-------|-------------|--------|
| **Tab** | Auto-complete | `\t` |
| **Ctrl** | Sticky modifier — se activează, se dezactivează la următoarea tastă | modifier |
| **Opt** | Sticky modifier | modifier |
| **Cmd** | Sticky modifier | modifier |
| **Esc** | Escape direct | `\x1b` |
| **↑** | Arrow up (history) | `\x1b[A` |
| **↓** | Arrow down | `\x1b[B` |
| **/** | Slash — frecvent în paths | `/` |

**Design:** Taste cu height 34px, Ctrl/Opt/Cmd highlight portocaliu când active (sticky).

## 5. Tastatura Nativă iOS

Folosim un `<input>` ascuns care activează tastatura iOS nativă:

```typescript
// Hidden input that captures native iOS keyboard
<input
  ref={hiddenInputRef}
  type="text"
  autoCapitalize="none"
  autoCorrect="off"
  autoComplete="off"
  spellCheck={false}
  style={{
    position: 'absolute',
    opacity: 0,
    height: 0,
    width: 0,
    // Must NOT be display:none — iOS won't show keyboard
  }}
  onInput={(e) => {
    const value = e.currentTarget.value;
    // Send to terminal
    sendToTerminal(value);
    e.currentTarget.value = '';
  }}
  onKeyDown={(e) => {
    // Handle special keys: Enter, Backspace, arrows
    if (e.key === 'Enter') sendToTerminal('\r');
    if (e.key === 'Backspace') sendToTerminal('\x7f');
  }}
/>
```

**Focus management:**
- La deschiderea terminal view, focus pe hidden input → tastatura iOS apare
- Tap pe terminal → re-focus hidden input
- Tap pe Row 0/Row 1 → NU pierde focus (modifiers sunt overlay)

## 6. App Clipboard (Internal)

Sistem simplu de clipboard intern:

```typescript
// In a shared context or store
let appClipboard: string = '';

export function setAppClipboard(text: string): void {
  appClipboard = text;
}

export function getAppClipboard(): string {
  return appClipboard;
}
```

**Flux:**
1. User copiază comandă din CheatsheetPanel → `setAppClipboard("git commit -m")`
2. User revine la terminal, apasă 📋A → `getAppClipboard()` → trimite la terminal
3. 📋P (phone paste) → `navigator.clipboard.readText()` → trimite la terminal

## 7. Fișiere de Modificat / Creat

### Fișiere noi:
| Fișier | Descriere |
|--------|-----------|
| `components/AppleKeyboard.tsx` | Componenta principală V2 — Row 0 + Row 1 + hidden input |
| `lib/app-clipboard.ts` | App clipboard management (get/set) |

### Fișiere de modificat:
| Fișier | Ce se schimbă |
|--------|--------------|
| `components/TerminalView.tsx` | Render AppleKeyboard când `keyboardVersion === 'v2'` |
| `components/SettingsPanel.tsx` | Selector keyboard version: V1 (Classic) / V2 (Apple Style) |
| `hooks/useSkin.ts` | Adaugă `keyboardVersion` state persistat în localStorage |
| `lib/types.ts` | Adaugă `KeyboardVersion = 'v1' \| 'v2'` |
| `components/CheatsheetPanel.tsx` | La copy, setează și app clipboard |
| `components/ClaudeCheatsheetPanel.tsx` | La copy, setează și app clipboard |
| `App.tsx` | Pasează keyboardVersion la TerminalView |

## 8. Comportament Modificatori (Sticky)

Identic cu V1 dar pe rând separat:

1. **Tap Ctrl** → highlight portocaliu, `ctrlActive = true`
2. **Tap tastă pe iOS keyboard** (ex: `c`) → trimite `\x03` (Ctrl+C), `ctrlActive = false`
3. **Tap Ctrl din nou** fără altă tastă → `ctrlActive = false` (toggle off)

Caps Lock e gestionat de iOS nativ.

## 9. Selector în Settings

```
Keyboard Layout
┌────────────────┐  ┌────────────────┐
│  V1 Classic    │  │  V2 Apple ✓    │
│  [preview]     │  │  [preview]     │
│  Compact 6-row │  │  iOS native +  │
│  All-in-one    │  │  terminal bar  │
└────────────────┘  └────────────────┘
```

Persistat în localStorage key `mtwsh_keyboard_version`.

## 10. Edge Cases

- **iPad cu keyboard hardware**: Row 0 + Row 1 pot rămâne vizibile chiar cu keyboard fizic
- **Landscape mode**: Row 0 + Row 1 se adaptează la width
- **iOS autocorrect**: Dezactivat — `autoCorrect="off"` + `autoCapitalize="none"`
- **Haptic feedback**: Folosim `navigator.vibrate(10)` la tap pe Row 0/Row 1 (dacă disponibil)
- **Key repeat**: Pe Row 0/Row 1, hold = repeat (400ms delay, 60ms interval — ca V1)
- **Swipe pe Row 0**: Scroll orizontal cu momentum, nu key press

## 11. Estimare Efort

| Componenta | LOC | Timp |
|-----------|-----|------|
| `AppleKeyboard.tsx` | ~250 | Core keyboard |
| `app-clipboard.ts` | ~15 | Clipboard util |
| Settings integration | ~40 | Selector + persistence |
| TerminalView changes | ~20 | Conditional render |
| Cheatsheet clipboard | ~10 | setAppClipboard calls |
| **Total** | **~335 LOC** | |

## 12. Prioritate Taste Row 0 (bazată pe frecvență terminal)

Ordinea tastelor reflectă cât de des le folosești:

1. `|` — pipe (cel mai frecvent)
2. `/` — paths
3. `-` — flags
4. `~` — home
5. `.` — hidden files
6. `_` — snake case
7. `=` — assignment
8. `>` `<` — redirection
9. `\` — escape
10. `` ` `` — subshell
11. `{` `}` — brace expansion
12. `[` `]` — brackets
13. `?` — glob
14. `+` — arithmetic
15. 📋P 📋A — clipboard (la final pentru acces rapid din dreapta)

---

*Document creat: 2026-03-21 — branch `app-hardening`*
*Implementare: viitoare (după stabilizarea funcționalităților curente)*
