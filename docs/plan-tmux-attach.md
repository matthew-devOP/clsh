# Plan de Implementare: Attach la Sesiuni tmux Externe

**Status:** Draft
**Data:** 2026-03-21
**Autor:** Generated
**Componente afectate:** `tmux.ts`, `pty-manager.ts`, `ws-handler.ts`, `types.ts`, `useSessionManager.ts`, `GridView.tsx`, `SessionCard.tsx`

---

## 1. Context si Motivatie

### De ce vrem asta

Utilizatorul tipic lucreaza pe Mac cu iTerm2 sau Terminal.app, de multe ori in sesiuni tmux. Are deja sesiuni deschise: un proiect in `work`, un server de dezvoltare in `dev`, poate un `vim` cu fisiere deschise. Cand se ridica de la laptop si vrea sa continue de pe telefon, MTWSH ar trebui sa-i arate acele sesiuni existente si sa-l lase sa le controleze.

**Astazi nu poate.** MTWSH vede exclusiv sesiunile pe care le-a creat el insusi (prefixul `mtwsh-` pe socket-ul izolat `mtwsh`). Sesiunile tmux ale utilizatorului ruleaza pe socket-ul default tmux si sunt complet invizibile.

### Workflow actual vs workflow dorit

**Workflow actual:**

```
Laptop (iTerm2)                    Telefon (MTWSH)
+---------------------------+      +---------------------------+
| tmux sessions:            |      | Grid View:                |
|   work: 3 windows         |      |   [+ New Session]         |
|   dev: 1 window           |      |   (nimic altceva)         |
|   logs: 2 windows         |      |                           |
+---------------------------+      +---------------------------+
       |                                     |
       | INVIZIBILE                          | Poate crea doar
       | pentru MTWSH                        | sesiuni noi mtwsh-*
```

**Workflow dorit:**

```
Laptop (iTerm2)                    Telefon (MTWSH)
+---------------------------+      +---------------------------+
| tmux sessions:            |      | Grid View:                |
|   work: 3 windows    -----+------+-> [work]     External     |
|   dev: 1 window      -----+------+-> [dev]      External     |
|   logs: 2 windows    -----+------+-> [logs]     External     |
+---------------------------+      |   [mtwsh-1]  MTWSH        |
                                   |   [+ New Session]         |
                                   +---------------------------+
                                          |
                                   Tap pe "work" ->
                                   Attach via control mode ->
                                   Vede terminalul,
                                   poate tasta ->
                                   Back = detach (nu kill!)
```

### Diagrama fluxului complet

```
+------------------+
|  MTWSH Server    |
|  (agent)         |
|                  |    1. tmux list-sessions        +------------------+
|  PTYManager -----+---------------------------------+  socket: default |
|                  |    2. tmux -L mtwsh             |  (user sessions) |
|                  |       list-sessions             +------------------+
|                  +---------------------------+
|                  |                           |     +------------------+
|                  |                           +-----+  socket: mtwsh   |
|                  |                                 |  (MTWSH sessions)|
+--------+---------+                                 +------------------+
         |
         | WebSocket
         |
+--------+---------+
|  MTWSH Web       |
|  (phone)         |
|                  |
|  GridView:       |
|  +-------------+ |
|  | External    | |
|  | Sessions    | |
|  +-------------+ |
|  | MTWSH       | |
|  | Sessions    | |
|  +-------------+ |
+------------------+
```

---

## 2. Cum Functioneaza Acum

### Sesiuni MTWSH (prefixul `mtwsh-`)

MTWSH foloseste un **socket tmux izolat** numit `mtwsh` (constanta `TMUX_SOCKET` din `tmux.ts`). Acest socket e complet separat de socket-ul default al utilizatorului. Motivul: sa nu interfereze cu sesiunile tmux existente ale utilizatorului.

**Creare sesiune** (`pty-manager.ts:create()`):
1. Genereaza UUID: `mtwsh-<uuid>`
2. Spawneaza: `tmux -CC -L mtwsh -f ~/.mtwsh/tmux.conf new-session -s mtwsh-<uuid> -x 80 -y 24 zsh -l`
3. Output-ul vine prin control mode (`%output %<paneId> <octal data>`)
4. Input-ul se trimite via `send-keys -t mtwsh-<uuid> -H <hex>`

**Rediscovery** (`pty-manager.ts:rediscoverAll()`):
1. Citeste din DB tabelul `pty_sessions` (id, tmux_name, shell, name, cwd)
2. Pentru fiecare rand, incearca `reattach()` cu `tmux -CC -L mtwsh attach-session -t <tmux_name>`
3. Captureaza scrollback-ul existent cu `capture-pane`
4. Zombie cleanup: listeaza `tmux -L mtwsh list-sessions` si omoara sesiunile care nu sunt in DB

**Ce NU face:**
- Nu interogheaza socket-ul default tmux (`tmux list-sessions` fara `-L mtwsh`)
- Nu stie despre sesiunile utilizatorului
- Nu are concept de sesiune "externa" vs "proprie"
- `destroy()` face intotdeauna `kill-session` -- nu stie sa faca doar `detach`

### Control Mode Parser (`control-mode-parser.ts`)

Parserul este **agnostic fata de sursa sesiunii**. El proceseaza:
- `%output %<paneId> <octal-encoded data>` -> date terminale
- `%begin`, `%end`, `%error` -> cadre de comanda
- `%exit` -> sesiune terminata

Acest parser **nu necesita modificari** pentru a suporta sesiuni externe. Protocolul tmux control mode e acelasi indiferent daca sesiunea a fost creata de MTWSH sau de utilizator.

### WebSocket Messages (`ws-handler.ts` + `types.ts`)

Mesaje relevante:
- `session_create` -> creaza sesiune noua
- `session_list` -> listeaza sesiuni MTWSH
- `session_close` -> distruge sesiune (kill)
- `session_subscribe` -> primeste output-ul unei sesiuni
- `stdin` -> trimite input
- `resize` -> redimensioneaza

Toate mesajele presupun ca sesiunea este "owned" de MTWSH. Nu exista distinctie intre tipuri de sesiuni.

### Client (`useSessionManager.ts` + `GridView.tsx`)

Interfata `Session` (din `types.ts` web):
```typescript
interface Session {
  id: string;
  name: string;
  cwd: string;
  status: SessionStatus;
  shell: ShellType;
  pid: number;
  preview: string;
  snapshot?: string;
}
```

Nu exista camp `external` sau vreo indicatie ca sesiunea ar putea fi ne-mtwsh. `GridView.tsx` afiseaza toate sesiunile uniform intr-un grid 2-coloane.

---

## 3. Arhitectura Propusa

### 3.1 Detectare sesiuni tmux existente

MTWSH va interoga **doua socket-uri tmux**:

```
Socket default (fara -L)          Socket MTWSH (-L mtwsh)
+---------------------------+     +---------------------------+
| tmux list-sessions        |     | tmux -L mtwsh             |
|   -F "#{session_name}:    |     |   list-sessions           |
|       #{session_windows}: |     |   -F "#{session_name}"    |
|       #{session_attached}"|     +---------------------------+
+---------------------------+               |
            |                               |
            v                               v
   [ work, dev, logs ]            [ mtwsh-abc, mtwsh-def ]
            |                               |
            +----------- MERGE ------------+
                         |
                         v
              +---------------------+
              | Session List:       |
              | work     [External] |
              | dev      [External] |
              | logs     [External] |
              | mtwsh-1  [MTWSH]    |
              | mtwsh-2  [MTWSH]    |
              +---------------------+
```

Functie noua in `tmux.ts`:

```typescript
interface TmuxSessionInfo {
  name: string;
  windows: number;
  attached: number;      // cati clienti sunt attached
  socket: 'default' | 'mtwsh';
}

function listDefaultTmuxSessions(): TmuxSessionInfo[]
function listAllTmuxSessions(): TmuxSessionInfo[]  // merge ambele
```

**Format tmux:** `tmux list-sessions -F '#{session_name}:#{session_windows}:#{session_attached}'`

### 3.2 Attach la sesiuni externe via control mode

Cand utilizatorul selecteaza o sesiune externa, MTWSH face attach in control mode:

```
tmux -CC attach-session -t <session-name>
```

**NOTA:** Fara `-L mtwsh`! Sesiunile externe sunt pe socket-ul default.

Fluxul:

```
+------------------+     attach -CC      +------------------+
|  MTWSH Agent     +-------------------->+  tmux server     |
|                  |                     |  (default socket) |
|  node-pty pty    |<--- %output --------|  sesiunea "work" |
|                  |                     |                  |
|  send-keys -H -->+-------------------->+  pane activ      |
+------------------+                     +------------------+
        |
        | WebSocket (stdout/stdin)
        |
+------------------+
|  Telefon         |
|  xterm.js        |
+------------------+
```

**Diferenta critica:** La sesiunile externe, `send-keys` trebuie trimis FARA `-L mtwsh`:
```
send-keys -t <session>:<window>.<pane> -H <hex>
```

Aceasta inseamna ca `buildSendKeysCommands()` trebuie sa stie pe ce socket sa lucreze, SAU input-ul se trimite direct prin PTY-ul control mode (care e deja conectat la socket-ul corect).

**Abordare aleasa:** Input-ul se trimite prin PTY-ul control mode (`session.pty.write(cmd + '\n')`), deci nu conteaza socket-ul -- tmux primeste comenzile pe conexiunea deja stabilita. **Nu e nevoie de modificari in `control-mode-parser.ts` sau `buildSendKeysCommands()`.**

### 3.3 Detach fara kill

Aceasta este diferenta semantica fundamentala:

| Actiune         | Sesiune MTWSH         | Sesiune Externa       |
|-----------------|-----------------------|-----------------------|
| Close/Back      | `kill-session`        | `detach-client`       |
| Server restart  | reattach din DB       | re-listare            |
| destroyAll()    | lasa tmux viu         | doar detach           |

Implementare: `PTYSession` primeste un camp `external: boolean`. Metoda `destroy()` verifica:

```typescript
destroy(id: string): void {
  const session = this.sessions.get(id);
  if (!session) return;

  if (session.external) {
    // Doar detach -- nu kill sesiunea tmux externa
    session.pty.kill();  // omoara procesul node-pty (clientul control mode)
    // NU apela killTmuxSession() -- sesiunea continua pe laptop
  } else {
    // Comportament existent: kill sesiunea tmux
    session.pty.kill();
    if (session.tmuxName) {
      killTmuxSession(session.tmuxName);
    }
  }
  // cleanup...
}
```

### 3.4 Preview pentru grid view

Pentru sesiunile externe, preview-ul se obtine cu `capture-pane`:

```
tmux capture-pane -t <session-name> -p -e
```

Aceasta captureaza continutul vizibil al pane-ului activ, inclusiv culori ANSI. Se apeleaza:
- La prima listare (cand utilizatorul deschide GridView)
- Periodic (optional, la fiecare scan)

**Nota:** `capture-pane` pe socket-ul default (fara `-L mtwsh`). Trebuie functie noua sau parametrizata.

### 3.5 Sincronizare periodica

Sesiunile tmux ale utilizatorului pot aparea si disparea oricand (utilizatorul deschide/inchide sesiuni din iTerm2). MTWSH trebuie sa detecteze schimbarile.

**Strategia:** Poll periodic (la fiecare 5-10 secunde):

```
1. tmux list-sessions (socket default)
2. Compara cu lista cunoscuta
3. Sesiuni noi -> adauga in lista, notifica clientul
4. Sesiuni disparute -> scoate din lista, notifica clientul
```

**Alternativa (mai eficienta):** Foloseste `tmux -CC` control mode notifications:
- `%session-changed` -- sesiune modificata
- `%sessions-changed` -- lista de sesiuni modificata

Dar aceasta necesita un client control mode persistent conectat la socket-ul default, ceea ce adauga complexitate. **Recomandam polling pentru V1.**

---

## 4. Modificari Necesare pe Fiecare Fisier

### 4.1 `packages/agent/src/tmux.ts`

**Functii noi:**

```typescript
/** Informatii despre o sesiune tmux de pe orice socket. */
export interface TmuxSessionInfo {
  name: string;
  windows: number;
  attached: number;
  socket: 'default' | 'mtwsh';
}

/**
 * Listeaza sesiunile tmux de pe socket-ul default al utilizatorului.
 * Returneaza [] daca tmux nu ruleaza sau nu are sesiuni.
 */
export function listDefaultTmuxSessions(): TmuxSessionInfo[] {
  // tmux list-sessions -F '#{session_name}:#{session_windows}:#{session_attached}'
  // FARA -L mtwsh
}

/**
 * Listeaza sesiunile externe (default socket, exclude mtwsh-*).
 * Convenienta: filtreaza sesiunile care nu au prefixul SESSION_PREFIX.
 */
export function listExternalTmuxSessions(): TmuxSessionInfo[] {
  return listDefaultTmuxSessions().filter(s => !s.name.startsWith(SESSION_PREFIX));
}

/**
 * Captureaza continutul pane-ului pentru o sesiune de pe socket-ul default.
 * Similar cu capturePaneContent() dar fara -L mtwsh.
 */
export function captureExternalPaneContent(sessionName: string): string {
  // tmux capture-pane -t <sessionName> -p -S - -e
  // FARA -L mtwsh
}

/**
 * Verifica daca o sesiune exista pe socket-ul default.
 */
export function externalTmuxSessionExists(name: string): boolean {
  // tmux has-session -t <name>
  // FARA -L mtwsh
}
```

**Estimare:** ~50 linii de cod nou.

### 4.2 `packages/agent/src/pty-manager.ts`

**Modificari la interfete:**

```typescript
export interface PTYSession {
  // ... campuri existente ...
  /** True daca sesiunea este importata din tmux-ul utilizatorului (nu creata de MTWSH). */
  external: boolean;
  /** Socket-ul tmux folosit ('default' sau 'mtwsh'). */
  tmuxSocket: 'default' | 'mtwsh';
}
```

**Metoda noua: `attachToExternal()`**

```typescript
/**
 * Ataseaza MTWSH la o sesiune tmux existenta pe socket-ul default.
 * Similar cu reattach(), dar:
 *   - Nu foloseste -L mtwsh
 *   - Nu persista in DB (sesiunea nu e "owned" de MTWSH)
 *   - Nu face kill la destroy, doar detach
 *   - Captureaza scrollback-ul initial cu capture-pane
 */
attachToExternal(
  tmuxSessionName: string,
  cols: number = 80,
  rows: number = 24,
): PTYSession | null {
  if (!externalTmuxSessionExists(tmuxSessionName)) {
    return null;
  }

  const id = randomUUID();
  const capturedContent = captureExternalPaneContent(tmuxSessionName);

  // Attach in control mode PE SOCKET-UL DEFAULT
  const args = ['-CC', 'attach-session', '-t', tmuxSessionName];

  const pty = spawn('tmux', args, {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: homedir(),
    env: buildSafeEnv(),
  });

  const buffer: string[] = [];
  if (capturedContent) {
    buffer.push(capturedContent);
  }

  const session: PTYSession = {
    id,
    shell: 'tmux',  // sau un tip nou 'external'
    pty,
    buffer,
    name: tmuxSessionName,  // numele sesiunii tmux originale
    cwd: homedir(),
    status: 'idle',
    lastActivityAt: Date.now(),
    tmuxName: tmuxSessionName,
    userRenamed: false,
    external: true,
    tmuxSocket: 'default',
    onData: (cb) => { dataListeners.push(cb); },
    onExit: (cb) => { exitListeners.push(cb); },
    onUpdate: (cb) => { /* ... */ },
  };

  // Wire control mode handlers (acelasi parser, alt socket)
  this.wireControlModeHandlers(session, dataListeners, exitListeners);

  // IMPORTANT: exit handler NU face kill-session
  // wireControlModeHandlers trebuie adaptat sau suprascris

  this.sessions.set(id, session);
  return session;
}
```

**Modificare `destroy()`:**

```typescript
destroy(id: string): void {
  const session = this.sessions.get(id);
  if (!session) return;

  session.pty.kill();  // omoara clientul control mode

  if (session.external) {
    // NU facem kill pe sesiunea tmux externa
    // Sesiunea continua sa ruleze pe laptop
  } else if (session.tmuxName) {
    killTmuxSession(session.tmuxName);
    if (this.db) {
      try { this.db.deletePtySession.run(id); } catch { /* ignore */ }
    }
  }

  this.sessions.delete(id);
  this.updateListeners.delete(id);
}
```

**Modificare `wireControlModeHandlers()` pentru sesiuni externe:**

Exit handler-ul existent face `killTmuxSession()` la `onExit`. Pentru sesiuni externe, nu trebuie sa faca asta. Conditia devine:

```typescript
if (session.tmuxName && !this.shuttingDown && !session.external) {
  killTmuxSession(session.tmuxName);
  // ...
}
```

**Metoda noua: `listExternalSessions()`**

```typescript
/**
 * Listeaza sesiunile tmux externe disponibile pentru attach.
 * Exclude sesiunile la care MTWSH e deja atasat.
 */
listExternalSessions(): TmuxSessionInfo[] {
  const alreadyAttached = new Set(
    Array.from(this.sessions.values())
      .filter(s => s.external)
      .map(s => s.tmuxName)
  );

  return listExternalTmuxSessions()
    .filter(s => !alreadyAttached.has(s.name));
}
```

**Estimare:** ~150 linii de cod nou/modificat.

### 4.3 `packages/agent/src/ws-handler.ts`

**Mesaje noi:**

```typescript
// Client -> Server
| { type: 'external_session_list' }
| { type: 'external_session_attach'; tmuxName: string }
| { type: 'external_session_detach'; sessionId: string }

// Server -> Client
| { type: 'external_session_list'; sessions: TmuxSessionInfo[] }
```

**Handler-e noi:**

```typescript
case 'external_session_list':
  handleExternalSessionList(ws, ptyManager);
  break;

case 'external_session_attach':
  handleExternalSessionAttach(ws, message.tmuxName, ptyManager, subscriptions);
  break;

case 'external_session_detach':
  handleExternalSessionDetach(ws, message.sessionId, ptyManager, subscriptions);
  break;
```

**`handleExternalSessionList`:**
```typescript
function handleExternalSessionList(ws: WebSocket, ptyManager: PTYManager): void {
  const sessions = ptyManager.listExternalSessions();
  send(ws, { type: 'external_session_list', sessions });
}
```

**`handleExternalSessionAttach`:**
```typescript
function handleExternalSessionAttach(
  ws: WebSocket,
  tmuxName: string,
  ptyManager: PTYManager,
  subscriptions: SubscriptionMap,
): void {
  const session = ptyManager.attachToExternal(tmuxName);
  if (!session) {
    sendError(ws, `Cannot attach to tmux session: ${tmuxName}`);
    return;
  }

  // Subscribe + wire output (identic cu handleSessionCreate)
  const clientSubs = subscriptions.get(ws);
  if (clientSubs) clientSubs.add(session.id);

  send(ws, {
    type: 'session',
    sessionId: session.id,
    shell: session.shell,
    pid: session.pty.pid,
    name: session.name,
    cwd: session.cwd,
    status: session.status,
    external: true,  // NOU
  });

  // Replay buffer, wire onData, onUpdate, onExit (la fel ca la create)
}
```

**`handleExternalSessionDetach`:**
```typescript
function handleExternalSessionDetach(
  ws: WebSocket,
  sessionId: string,
  ptyManager: PTYManager,
  subscriptions: SubscriptionMap,
): void {
  // Foloseste destroy() care stie ca la sesiuni externe face detach, nu kill
  ptyManager.destroy(sessionId);
  const subs = subscriptions.get(ws);
  if (subs) subs.delete(sessionId);
  send(ws, { type: 'exit', sessionId, exitCode: 0 });
}
```

**Modificare `handleSessionList`:**

Campul `external` trebuie inclus in raspunsul `session_list`:

```typescript
function handleSessionList(ws: WebSocket, ptyManager: PTYManager): void {
  const sessions = ptyManager.list().map((s) => ({
    id: s.id,
    shell: s.shell,
    pid: s.pty.pid,
    name: s.name,
    cwd: s.cwd,
    status: s.status,
    external: s.external ?? false,  // NOU
  }));
  send(ws, { type: 'session_list', sessions });
}
```

**Modificare `handleSessionClose`:**

Daca sesiunea este externa, apeleaza `destroy()` care stie sa faca detach. Nu e nevoie de logica speciala aici -- `destroy()` se ocupa.

**Estimare:** ~50 linii de cod nou.

### 4.4 `packages/agent/src/types.ts`

**Adaugari la `ClientMessage`:**

```typescript
| { type: 'external_session_list' }
| { type: 'external_session_attach'; tmuxName: string }
| { type: 'external_session_detach'; sessionId: string }
```

**Adaugari la `ServerMessage`:**

```typescript
| {
    type: 'external_session_list';
    sessions: Array<{
      name: string;
      windows: number;
      attached: number;
      socket: 'default' | 'mtwsh';
    }>;
  }
```

**Modificare `session` si `session_list`:**

Adauga `external?: boolean` la mesajele de sesiune:

```typescript
| {
    type: 'session';
    sessionId: string;
    shell: string;
    pid: number;
    name: string;
    cwd: string;
    status: 'run' | 'idle';
    external?: boolean;  // NOU
  }
```

**Estimare:** ~10 linii.

### 4.5 `packages/web/src/lib/types.ts` (Web)

**Modificare interfata `Session`:**

```typescript
export interface Session {
  id: string;
  name: string;
  cwd: string;
  status: SessionStatus;
  shell: ShellType;
  pid: number;
  preview: string;
  snapshot?: string;
  external?: boolean;  // NOU: true daca e sesiune tmux importata
}
```

**Tip nou pentru sesiunile tmux neatasate:**

```typescript
export interface ExternalTmuxSession {
  name: string;
  windows: number;
  attached: number;
}
```

**Estimare:** ~10 linii.

### 4.6 `packages/web/src/hooks/useSessionManager.ts`

**State nou:**

```typescript
const [externalSessions, setExternalSessions] = useState<ExternalTmuxSession[]>([]);
```

**Mesaje noi in `handleMessage`:**

```typescript
case 'external_session_list': {
  setExternalSessions(msg.sessions);
  break;
}
```

**Functii noi:**

```typescript
const fetchExternalSessions = useCallback((): void => {
  wsClient?.send({ type: 'external_session_list' });
}, [wsClient]);

const attachExternalSession = useCallback((tmuxName: string): void => {
  wsClient?.send({ type: 'external_session_attach', tmuxName });
}, [wsClient]);

const detachExternalSession = useCallback((sessionId: string): void => {
  wsClient?.send({ type: 'external_session_detach', sessionId });
}, [wsClient]);
```

**Modificare la reconectare:**

Cand status devine `'connected'`, pe langa `session_list`, trimite si `external_session_list`:

```typescript
if (s === 'connected') {
  client.send({ type: 'session_list' });
  client.send({ type: 'external_session_list' });
}
```

**Polling periodic:**

```typescript
useEffect(() => {
  if (status !== 'connected') return;
  const interval = setInterval(() => {
    wsClientRef.current?.send({ type: 'external_session_list' });
  }, 10_000);  // la fiecare 10 secunde
  return () => clearInterval(interval);
}, [status]);
```

**Modificare `closeSession`:**

```typescript
const closeSession = useCallback((sessionId: string): void => {
  const session = sessions.find(s => s.id === sessionId);
  if (session?.external) {
    wsClient?.send({ type: 'external_session_detach', sessionId });
  } else {
    wsClient?.send({ type: 'session_close', sessionId });
  }
}, [wsClient, sessions]);
```

**Return actualizat:**

```typescript
return {
  // ... existente ...
  externalSessions,
  fetchExternalSessions,
  attachExternalSession,
  detachExternalSession,
};
```

**Estimare:** ~60 linii.

### 4.7 `packages/web/src/components/GridView.tsx`

**Doua sectiuni in grid:**

```tsx
{/* MTWSH Sessions */}
<div>
  <span className="section-label">MTWSH Sessions</span>
  <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
    {sessions.filter(s => !s.external).map(session => (
      <SessionCard key={session.id} session={session} ... />
    ))}
    <NewSessionCard onCreateSession={onCreateSession} />
  </div>
</div>

{/* External tmux Sessions */}
{externalSessions.length > 0 && (
  <div>
    <span className="section-label">External tmux Sessions</span>
    <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
      {/* Sesiuni externe deja atasate */}
      {sessions.filter(s => s.external).map(session => (
        <SessionCard key={session.id} session={session} ... />
      ))}
      {/* Sesiuni externe disponibile (neatasate) */}
      {externalSessions.map(ext => (
        <ExternalSessionCard
          key={ext.name}
          session={ext}
          onAttach={() => attachExternalSession(ext.name)}
        />
      ))}
    </div>
  </div>
)}
```

**Props noi:**

```typescript
export interface GridViewProps {
  // ... existente ...
  externalSessions: ExternalTmuxSession[];
  onAttachExternal: (tmuxName: string) => void;
}
```

**Estimare:** ~30 linii modificate/adaugate.

### 4.8 `packages/web/src/components/SessionCard.tsx`

**Badge vizual pentru sesiuni externe:**

```tsx
{session.external && (
  <span style={{
    fontSize: 9,
    background: 'rgba(59, 130, 246, 0.15)',
    color: '#60a5fa',
    border: '1px solid rgba(59, 130, 246, 0.3)',
    borderRadius: 4,
    padding: '1px 5px',
    fontWeight: 600,
    letterSpacing: '0.05em',
  }}>
    EXTERNAL
  </span>
)}
```

**Border diferit:**

```tsx
style={{
  border: session.external
    ? '1px solid rgba(59, 130, 246, 0.3)'   // albastru pentru externe
    : '1px solid #2a2a2a',                   // default pentru MTWSH
}}
```

**Butonul close:**

Pentru sesiunile externe, butonul arata "Detach" in loc de "Close", si confirmare cu text diferit.

**Estimare:** ~30 linii.

### 4.9 Component nou: `ExternalSessionCard.tsx`

Card simplificat pentru sesiunile externe **neatasate** (disponibile in lista tmux, dar inca nu controlate de MTWSH):

```tsx
interface ExternalSessionCardProps {
  session: ExternalTmuxSession;
  onAttach: () => void;
}

export function ExternalSessionCard({ session, onAttach }: ExternalSessionCardProps) {
  return (
    <button onClick={onAttach} style={{ /* card styling */ }}>
      <div className="session-name">{session.name}</div>
      <div className="session-info">
        {session.windows} window{session.windows !== 1 ? 's' : ''}
        {session.attached > 0 && ` (${session.attached} attached)`}
      </div>
      <span className="badge">TAP TO ATTACH</span>
    </button>
  );
}
```

**Estimare:** ~40 linii.

---

## 5. Fluxul Detaliat

### 5.1 La pornirea serverului MTWSH

```
1. PTYManager constructor
2. rediscoverAll()          -- recupereaza sesiunile MTWSH din DB
3. (NOU) Nu face nimic cu sesiunile externe la pornire
   -- vor fi listate la cererea clientului
```

### 5.2 Clientul se conecteaza

```
1. WebSocket connect + auth
2. Client trimite: { type: 'session_list' }
3. Server raspunde cu sesiunile MTWSH existente
4. Client trimite: { type: 'external_session_list' }
5. Server executa: tmux list-sessions -F '#{session_name}:#{session_windows}:#{session_attached}'
6. Server raspunde: { type: 'external_session_list', sessions: [
     { name: 'work', windows: 3, attached: 1, socket: 'default' },
     { name: 'dev', windows: 1, attached: 0, socket: 'default' },
   ]}
7. Client afiseaza GridView cu doua sectiuni
```

### 5.3 Utilizatorul ataseaza o sesiune externa

```
1. User tap pe cardul "work" -> confirmare "Attach to work?"
2. Client trimite: { type: 'external_session_attach', tmuxName: 'work' }
3. Server:
   a. Verifica: externalTmuxSessionExists('work') -> true
   b. Captureaza: captureExternalPaneContent('work') -> scrollback text
   c. Spawneaza: tmux -CC attach-session -t work
   d. Creeaza PTYSession cu external=true
   e. Raspunde: { type: 'session', sessionId: '<uuid>', name: 'work',
                   shell: 'tmux', external: true, ... }
   f. Trimite buffer (scrollback capturat): { type: 'stdout', data: <captured> }
4. Client:
   a. Adauga sesiune in lista cu external=true
   b. Deschide TerminalView
   c. Afiseaza scrollback-ul capturat
5. Server: output-ul sesiunii "work" curge prin control mode -> %output -> stdout WS
6. User tasteaza pe telefon -> stdin WS -> send-keys -H -> sesiunea "work"
```

### 5.4 Utilizatorul face detach

```
1. User apasa Back in TerminalView
2. Client trimite: { type: 'external_session_detach', sessionId: '<uuid>' }
3. Server:
   a. session.pty.kill()  -- omoara clientul control mode
   b. NU apeleaza killTmuxSession() -- sesiunea continua pe laptop
   c. Scoate din sessions map
   d. Raspunde: { type: 'exit', sessionId: '<uuid>', exitCode: 0 }
4. Pe laptop: sesiunea "work" continua neschimbata in iTerm2
5. Client: scoate sesiunea din lista atasata, o muta inapoi la "Available External"
```

### 5.5 Diagrama secventiala completa

```
  Telefon              Server MTWSH           tmux (default)        iTerm2
    |                     |                       |                   |
    |--- ext_list ------->|                       |                   |
    |                     |--- list-sessions ---->|                   |
    |                     |<-- work,dev,logs -----|                   |
    |<-- ext_list --------|                       |                   |
    |                     |                       |                   |
    | [user taps "work"]  |                       |                   |
    |--- ext_attach ----->|                       |                   |
    |                     |--- capture-pane ----->|                   |
    |                     |<-- scrollback --------|                   |
    |                     |--- -CC attach work -->|                   |
    |                     |<-- %output ---------- |                   |
    |<-- session ---------| (external=true)       |                   |
    |<-- stdout ----------|                       |                   |
    |                     |                       |                   |
    | [user types "ls"]   |                       |                   |
    |--- stdin ---------->|                       |                   |
    |                     |--- send-keys -H ----->| --- pane input -->|
    |                     |<-- %output (ls out) --|                   |
    |<-- stdout ----------|                       |     [vede output  |
    |                     |                       |      si in iTerm2]|
    |                     |                       |                   |
    | [user presses back] |                       |                   |
    |--- ext_detach ----->|                       |                   |
    |                     |--- [pty.kill()] ------| (control client   |
    |                     |   (detach, NOT kill)  |  disconnected)    |
    |<-- exit ------------|                       |                   |
    |                     |                       |    [work continua |
    |                     |                       |     neafectata]   |
```

---

## 6. Edge Cases si Riscuri

### 6.1 Sesiunea externa e deja attached din alt client

**Problema:** tmux permite multiple attach-uri. Daca iTerm2 e deja atasat la "work" si MTWSH se ataseaza si el, ambii vor vedea output-ul.

**Solutie:** Aceasta e o FUNCTIONALITATE, nu un bug. tmux e proiectat pentru asta. Informatia `attached: N` din `list-sessions` se afiseaza in card ca "(1 attached)" pentru informarea utilizatorului.

**Risc real:** Daca iTerm2 foloseste **tmux integration mode** (iTerm2 -CC mode), al doilea attach in -CC poate cauza conflicte. Trebuie documentat ca limitare.

### 6.2 Sesiunea externa e killata din iTerm2 in timp ce MTWSH e atasat

**Problema:** Utilizatorul inchide sesiunea "work" din iTerm2. MTWSH primeste `%exit` prin control mode.

**Solutie:** Handler-ul `onExit` din `wireControlModeHandlers` deja gestioneaza `%exit`. Sesiunea va fi scoasa din lista MTWSH. Clientul primeste `{ type: 'exit' }`. Este suficient.

**Actiune necesara:** Asigura ca exit handler-ul pentru sesiuni externe NU incearca sa faca `killTmuxSession()` (sesiunea e deja moarta).

### 6.3 Conflicte de resize

**Problema:** Telefonul are ecran mic (ex: 40 cols x 20 rows). Daca MTWSH face `refresh-client -C 40,20`, aceasta afecteaza si iTerm2 daca ambii sunt atache la aceeasi sesiune -- tmux foloseste dimensiunea **celui mai mic client**.

**Solutie posibila:**
- Foloseste `tmux -CC attach-session -t work -r` (read-only, nu afecteaza size)
- SAU documeteaza ca limitare si lasa utilizatorul sa aleaga
- SAU `set -g window-size largest` in tmux.conf al utilizatorului (pastreaza size-ul celui mai mare client)

**Recomandare pentru V1:** Attach cu flag-ul `-r` (read-only) nu permite input. Mai bine:
- Documenteaza riscul de resize
- Adauga optiune "Aggressive resize" in setari care seteaza `set -g aggressive-resize on` doar daca utilizatorul o activeaza
- Default: attach normal, resize la dimensiunea telefonului

### 6.4 Sesiuni cu multiple windows/panes

**Problema:** Sesiunea "work" are 3 windows cu mai multe pane-uri fiecare. Ce afiseaza MTWSH?

**Solutie V1:** MTWSH afiseaza **pane-ul activ din window-ul activ**. Aceasta e cea ce tmux trimite prin `%output` in control mode -- output-ul pane-ului curent.

**Viitor (V2):** Navigare intre windows (`select-window -t work:1`, `select-window -t work:2`) si panes (`select-pane -t work:1.0`).

### 6.5 Permisiuni socket

**Problema:** Socket-ul tmux default e la `/tmp/tmux-<UID>/default` (sau la o cale configurata de utilizator). MTWSH trebuie sa ruleze ca acelasi utilizator ca si tmux.

**Solutie:** MTWSH ruleaza deja ca utilizatorul curent (nu e un daemon system-wide). Deci are aceleasi permisiuni. Daca utilizatorul a configurat un socket custom via `TMUX_TMPDIR`, tmux il respecta automat.

**Risc:** Daca MTWSH ruleaza intr-un sandbox sau cu alt utilizator, socket-ul nu va fi accesibil. Mesaj de eroare clar in acest caz.

### 6.6 iTerm2 tmux integration mode

**Problema:** iTerm2 poate rula in tmux integration mode (`-CC`), unde iTerm2 insusi e un client control mode. Daca MTWSH se ataseaza tot in `-CC`, pot exista conflicte:
- Doua clienti control mode pe aceeasi sesiune
- Mesaje de notificare duplicate
- Comportament imprevizibil

**Solutie:** tmux suporta multiple clienti control mode. Fiecare primeste propriile `%output` notifications. Ar trebui sa functioneze, dar necesita testare extensiva.

**Actiune:** Adauga test manual in planul de QA.

### 6.7 Sesiuni tmux nested

**Problema:** Daca utilizatorul are tmux in tmux (nested sessions), `list-sessions` pe socket-ul default va arata doar sesiunile de pe nivelul exterior.

**Solutie:** Aceasta e comportamentul corect. MTWSH se ataseaza la sesiunile de pe socket-ul default, nu la sub-sesiuni. Nu e nevoie de actiune speciala.

### 6.8 Race condition la listare si attach

**Problema:** Intre momentul cand MTWSH listeaza sesiunile externe si momentul cand utilizatorul tap-ueaza pe una, sesiunea ar putea fi inchisa.

**Solutie:** `attachToExternal()` verifica existenta sesiunii cu `has-session` inainte de attach. Daca sesiunea nu mai exista, returneaza `null` si clientul primeste eroare. UI-ul afiseaza toast "Session no longer exists" si re-fetch-uieste lista.

---

## 7. Limitari Cunoscute

### 7.1 Sesiuni iTerm2 fara tmux

**Nu se poate.** Daca utilizatorul are tab-uri in iTerm2 care NU sunt sesiuni tmux (ci sesiuni iTerm2 native), MTWSH nu le poate atasa. Nu exista un protocol de attach pentru sesiuni iTerm2 raw.

**Workaround:** Utilizatorul trebuie sa-si organizeze munca in sesiuni tmux (`tmux new -s work`) in loc de tab-uri iTerm2 native.

### 7.2 Resize afecteaza si laptop-ul

Cand MTWSH se ataseaza si face resize la dimensiunea telefonului, tmux redimensioneaza sesiunea la cel mai mic client. Aceasta inseamna ca si pe iTerm2, sesiunea va aparea mai mica (cu spatii goale / dots in jurul terminalului activ).

**Mitigare:** `aggressive-resize` in tmux.conf redimensioneaza per-window, nu per-session. Daca window-ul activ pe telefon e diferit de cel pe iTerm2, nu se afecteaza reciproc.

### 7.3 Single pane view

MTWSH afiseaza doar pane-ul activ. Daca utilizatorul are un layout complex cu split-uri (2 panes side by side + 1 pane jos), MTWSH arata doar pane-ul focused. Nu recreeaza layout-ul vizual.

### 7.4 Fara persistenta attach

Daca MTWSH server-ul se restarteaza, sesiunile externe atasate se pierd (ele nu sunt in DB). La reconectare, utilizatorul trebuie sa re-ataseze manual.

**Posibila imbunatatire V2:** Persista sesiunile externe atasate in DB (cu flag `external=true`) si re-ataseaza la restart. Dar asta introduce complexitate: sesiunea ar putea fi disparuta intre timp.

### 7.5 Latenta preview

Preview-ul sesiunilor externe (capture-pane) e static -- e o captura din momentul listarii. Nu se actualizeaza in timp real pana cand utilizatorul nu face attach. Pe grid, cardul sesiunii externe arata ultimul snapshot cunoscut, nu output-ul live.

---

## 8. UX Flow Propus

### 8.1 Grid View cu doua sectiuni

```
+----------------------------------+
|  MTWSH              3 sessions   |
|                           [gear] |
+----------------------------------+
|  MTWSH SESSIONS                  |
|  +----------+  +----------+     |
|  | zsh       |  | claude   |     |
|  | ~/work    |  | ~/       |     |
|  | [preview] |  | [preview]|     |
|  +----------+  +----------+     |
|  +----------+                    |
|  | [+ New]  |                    |
|  +----------+                    |
|                                  |
|  EXTERNAL TMUX                   |
|  +----------+  +----------+     |
|  | work      |  | dev      |     |
|  | 3 windows |  | 1 window |     |
|  | EXTERNAL  |  | EXTERNAL |     |
|  | [preview] |  | 1 attach |     |
|  +----------+  +----------+     |
|  +----------+                    |
|  | logs      |                   |
|  | 2 windows |                   |
|  | EXTERNAL  |                   |
|  +----------+                    |
+----------------------------------+
|  [workspace bar]                 |
+----------------------------------+
```

### 8.2 Attach flow

```
1. User tap pe "work" (sesiune externa neatasata)
   -> Dialog: "Attach to external tmux session?"
      Session: work (3 windows, 1 client attached)
      [Cancel]  [Attach]

2. Attach in progress -> spinner pe card
   -> Card se transforma din "External available" in "External attached"
   -> Se deschide TerminalView automat

3. In TerminalView:
   -> Header arata: "work" [EXTERNAL] [Back]
   -> Terminal cu output-ul sesiunii
   -> Keyboard functioneaza normal
```

### 8.3 Detach flow

```
1. User apasa Back in TerminalView (sesiune externa)
   -> NU arata "Close session?" ci "Detach from session?"
   -> Dialog: "Detach from work?"
      The tmux session will continue running on your Mac.
      [Cancel]  [Detach]

2. Detach -> se revine la GridView
   -> Sesiunea "work" apare din nou in sectiunea "External tmux"
   -> Nu mai e atasata (nici un preview live)
```

### 8.4 Close pe sesiune externa atasata (din GridView)

```
1. User long-press pe cardul "work" (atasat)
   -> Menu: [Detach] [Force Kill] [Cancel]
   -> Detach: doar detach, sesiunea continua
   -> Force Kill: kill-session (cu avertisment suplimentar)
```

---

## 9. Estimare Efort

| Fisier                        | Linii noi/modificate | Complexitate |
|-------------------------------|---------------------|--------------|
| `tmux.ts`                     | ~50 LOC             | Scazuta      |
| `pty-manager.ts`              | ~150 LOC            | Medie-Ridicata|
| `ws-handler.ts`               | ~50 LOC             | Scazuta      |
| `types.ts` (agent)            | ~10 LOC             | Scazuta      |
| `types.ts` (web)              | ~10 LOC             | Scazuta      |
| `protocol.ts` (web)           | ~10 LOC             | Scazuta      |
| `useSessionManager.ts`        | ~60 LOC             | Medie        |
| `GridView.tsx`                | ~30 LOC             | Scazuta      |
| `SessionCard.tsx`             | ~30 LOC             | Scazuta      |
| `ExternalSessionCard.tsx` NOU | ~40 LOC             | Scazuta      |
| Teste unitare                 | ~200 LOC            | Medie        |
| **TOTAL**                     | **~640 LOC**        |              |

**Timp estimat:**
- Implementare backend (tmux.ts, pty-manager.ts, ws-handler.ts, types): 1-2 zile
- Implementare frontend (hooks, components): 1 zi
- Teste + integrare + QA: 1 zi
- **Total: 3-4 zile**

---

## 10. Dependente si Prerequisites

### Cerinte sistem

1. **tmux instalat** -- `brew install tmux` (deja prerequisite MTWSH)
2. **Sesiuni tmux existente** -- utilizatorul trebuie sa lucreze in tmux, nu in sesiuni iTerm2/Terminal.app raw
3. **Aceleasi permisiuni** -- MTWSH ruleaza ca acelasi user care detine sesiunile tmux (acces la `/tmp/tmux-<UID>/default`)
4. **tmux >= 3.2** -- control mode (`-CC`) si formattele `list-sessions` sunt stabile din tmux 3.2+

### Cerinte software MTWSH

1. **DB nu e necesara** pentru sesiunile externe (nu se persista)
2. **Control mode parser** nu necesita modificari
3. **node-pty** suporta deja spawn fara `-L` flag

### Ordinea implementarii recomandata

```
1. tmux.ts          -- functii noi de listare (testabil independent)
2. types.ts         -- tipuri noi (agent + web)
3. pty-manager.ts   -- attachToExternal() + destroy() modificat
4. ws-handler.ts    -- mesaje noi + handlers
5. protocol.ts web  -- tipuri mesaje noi pe client
6. useSessionManager.ts -- state + functii noi
7. GridView.tsx     -- doua sectiuni
8. SessionCard.tsx  -- badge External
9. ExternalSessionCard.tsx -- component nou
10. Teste
```

### Testare manuala necesara

- [ ] Porneste tmux pe Mac cu 2-3 sesiuni
- [ ] Porneste MTWSH, verifica ca sesiunile apar in GridView
- [ ] Ataseaza la o sesiune, verifica ca output-ul apare
- [ ] Tasteaza in sesiune de pe telefon, verifica ca apare si in iTerm2
- [ ] Detach din MTWSH, verifica ca sesiunea continua pe laptop
- [ ] Kill sesiune din iTerm2 in timp ce MTWSH e atasat
- [ ] Creaza sesiune noua din iTerm2, verifica ca apare in MTWSH (dupa poll)
- [ ] Testeaza resize: ataseaza de pe telefon, verifica impactul pe iTerm2
- [ ] iTerm2 in tmux integration mode + MTWSH attach simultan
