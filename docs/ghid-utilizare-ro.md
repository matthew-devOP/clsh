# clsh -- Ghid complet de utilizare

**Mac-ul tau, in buzunar.**

Acces real la terminalul Mac-ului de pe telefon. Nu este SSH, nu este o simulare -- un PTY real pe masina ta, transmis in timp real prin WebSocket.

---

## Cuprins

1. [Ce este clsh?](#1-ce-este-clsh)
2. [Cerinte preliminare](#2-cerinte-preliminare)
3. [Instalare si prima pornire](#3-instalare-si-prima-pornire)
4. [Conectare de pe telefon -- Retea locala (Wi-Fi)](#4-conectare-de-pe-telefon--retea-locala-wi-fi)
5. [Conectare de pe telefon -- 5G / date mobile](#5-conectare-de-pe-telefon--5g--date-mobile)
6. [Instalare ca PWA pe iPhone (Add to Home Screen)](#6-instalare-ca-pwa-pe-iphone-add-to-home-screen)
7. [Utilizare zilnica](#7-utilizare-zilnica)
8. [Persistenta sesiuni cu tmux](#8-persistenta-sesiuni-cu-tmux)
9. [Mod Lid-Close (laptop inchis)](#9-mod-lid-close-laptop-inchis)
10. [Securitate -- Ce trebuie sa stii](#10-securitate--ce-trebuie-sa-stii)
11. [Configuratie avansata](#11-configuratie-avansata)
12. [Troubleshooting](#12-troubleshooting)
13. [Comenzi rapide](#13-comenzi-rapide)

---

## 1. Ce este clsh?

clsh iti ofera acces real la terminalul Mac-ului tau direct de pe telefon. Pornesti o singura comanda pe Mac, scanezi un cod QR cu telefonul, si ai un terminal functional in buzunar.

**Ce inseamna "real"?** clsh nu simuleaza un terminal si nu este SSH. Aplicatia creeaza un PTY (pseudo-terminal) real pe masina ta folosind `node-pty`, exact ca Terminal.app sau iTerm2. Totul este transmis byte cu byte prin WebSocket catre browserul telefonului, unde `xterm.js` il randeaza cu culori, scroll, si interactivitate completa.

**Cazuri de utilizare:**

- **Claude Code de pe telefon** -- pornesti Claude Code pe Mac, il controlezi de pe telefon, si urmaresti in timp real cum scrie cod
- **Management sesiuni** -- pana la 8 sesiuni terminale simultane, fiecare cu preview live
- **Acces remote** -- cu ngrok configurezi un URL permanent si ai acces la Mac de oriunde, chiar si pe 5G
- **Laptop inchis** -- configurezi `tcpkeepalive`, inchizi capacul, si continui sa lucrezi de pe telefon

**Cum functioneaza:**

```
  Telefon / Tableta / Browser
        |
        | HTTPS (WebSocket)
        v
  +----------------+
  |  Tunnel         |  ngrok / SSH (localhost.run) / Wi-Fi local
  +-------+--------+
          v
  +------------------------+
  |  clsh agent             |  <- ruleaza pe Mac-ul tau
  |  |-- PTY 0: zsh         |
  |  |-- PTY 1: claude      |
  |  |-- PTY 2: ...         |
  |  +-- pana la 8 sesiuni  |
  +------------------------+
```

---

## 2. Cerinte preliminare

### Node.js 20+

clsh necesita Node.js versiunea 20 sau mai noua. Cel mai simplu mod de a instala pe macOS:

```bash
# Cu Homebrew (recomandat)
brew install node

# Verifica versiunea
node --version
# Trebuie sa afiseze v20.x.x sau mai nou
```

Daca nu ai Homebrew, instaleaza-l de la [brew.sh](https://brew.sh) sau descarca Node.js direct de la [nodejs.org](https://nodejs.org).

### tmux (optional, dar recomandat)

tmux permite sesiunilor terminale sa supravietuiasca restart-urilor serverului. Fara tmux, cand opresti clsh, sesiunile se pierd. Cu tmux, le regasesti exact cum le-ai lasat.

```bash
brew install tmux
```

clsh detecteaza automat tmux la pornire -- nu e nevoie de configurare suplimentara.

### Sistem de operare

- **macOS** -- suport complet, inclusiv `caffeinate` si `tcpkeepalive`
- **Linux** -- functional, fara functiile specifice macOS

### Telefon

- **iPhone cu Safari** -- recomandat; suport PWA complet, Face ID pe lock screen
- **Android cu Chrome** -- functional
- Orice browser modern cu WebSocket

---

## 3. Instalare si prima pornire

### Comanda de pornire

```bash
npx clsh-dev
```

Aceasta comanda descarca si porneste clsh. Nu e nevoie sa clonezi repo-ul. La prima rulare dureaza cateva secunde descarcarea dependentelor; la urmatoarele porneste instant.

### Ce se intampla pas cu pas la pornire

Cand rulezi `npx clsh-dev`, aplicatia parcurge urmatorii pasi (in aceasta ordine exacta):

#### Pas 0a: Fix permisiuni node-pty

npm/npx poate sterge permisiunile de executare de pe binarele `node-pty` la instalare. clsh detecteaza si repara automat acest lucru (seteaza `chmod +x` pe `spawn-helper`).

#### Pas 0b: Verificare tcpkeepalive

clsh verifica daca macOS este configurat sa mentina conexiunile de retea active cand capacul laptopului este inchis. Daca nu este configurat, afiseaza un avertisment cu instructiuni (vezi [sectiunea Lid-Close](#9-mod-lid-close-laptop-inchis)).

#### Pas 0c: Caffeinate (prevenire sleep)

Pe macOS, clsh porneste `caffeinate -dis -w <PID>` ca sa previna adormirea sistemului cat timp serverul ruleaza. Flag-urile:
- `-d` -- previne display sleep
- `-i` -- previne idle sleep
- `-s` -- previne system sleep (inclusiv lid-close pe AC power)
- `-w` -- se opreste automat cand procesul clsh se termina

#### Pas 1: Incarcare configuratie

Configuratia se incarca din multiple surse, in ordinea prioritatii:
1. Variabile de mediu (cel mai prioritar)
2. Fisier `.env` (din radacina repo-ului sau directorul curent)
3. `~/.clsh/config.json`
4. Valori implicite (port 4030, shell auto-detectat)

Se detecteaza automat shell-ul implicit (zsh > bash). Poti suprascrie cu `CLSH_SHELL=bash`.

#### Pas 2: Initializare baza de date SQLite

clsh creeaza o baza de date SQLite la `~/.clsh/clsh.db` care stocheaza:
- Hash-uri de token-uri bootstrap (niciodata token-ul in clar)
- Hash parola server-side (scrypt)
- Credentiale biometrice (pentru restaurare lock state PWA)
- Token-uri JWT revocate

#### Pas 3: Generare token bootstrap

Se genereaza un token criptografic securizat (256-bit, base64url). Hash-ul acestuia (SHA-256) este stocat in baza de date. Token-ul in clar apare in consola si in codul QR. Are o valabilitate de 5 minute si poate fi folosit o singura data.

#### Pas 4: Verificare tmux

Daca tmux este instalat si `CLSH_NO_TMUX` nu este setat la `1`, clsh activeaza persistenta sesiunilor. Afiseaza unul din mesajele:
- `Session persistence active (tmux control mode)` -- tmux gasit, persistenta activa
- `Sessions are ephemeral (tmux not found)` -- tmux nu e instalat
- `Session persistence disabled (CLSH_NO_TMUX=1)` -- dezactivat manual

Daca exista sesiuni tmux de la o rulare anterioara, le recupereaza automat.

#### Pas 5: Creare server HTTP(S) + WebSocket

clsh genereaza un certificat TLS self-signed (stocat in `~/.clsh/`) si porneste un server HTTPS pe portul 4030. Daca portul este ocupat, incearca automat porturile 4031-4039.

Se creeaza si un WebSocketServer pe acelasi server HTTP, cu:
- Payload maxim: 64 KB
- Verificare origin pentru protectie CORS
- Ping nativ la 30 de secunde (detectare conexiuni moarte)

#### Pas 6: Creare tunnel

clsh incearca sa creeze un tunnel in aceasta ordine:

1. **ngrok** -- daca `NGROK_AUTHTOKEN` este configurat (cel mai fiabil)
2. **SSH** -- prin `localhost.run`, zero configurare, zero cont
3. **local** -- IP-ul local, functioneaza doar pe aceeasi retea Wi-Fi

#### Pas 7: Afisare QR code

Se afiseaza un banner ASCII cu logo-ul clsh, un cod QR, URL-ul public, token-ul de acces, si modul de conectare (ngrok/ssh/local).

URL-ul din codul QR are formatul: `https://URL_PUBLIC/#token=TOKEN_BOOTSTRAP`

Token-ul este transmis in fragment-ul URL (dupa `#`), ceea ce inseamna ca nu este trimis niciodata catre servere externe -- ramane doar in browser.

---

## 4. Conectare de pe telefon -- Retea locala (Wi-Fi)

Acesta este modul cel mai simplu, fara configurare suplimentara.

### Pas cu pas

**1. Asigura-te ca Mac-ul si telefonul sunt pe aceeasi retea Wi-Fi.**

Ambele dispozitive trebuie sa fie conectate la acelasi router. Reteaua de la serviciu cu izolare de clienti (client isolation) nu va functiona.

**2. Porneste clsh pe Mac:**

```bash
npx clsh-dev
```

**3. Scaneza codul QR cu camera iPhone-ului.**

Deschide aplicatia Camera pe iPhone, indreapta-o spre codul QR din terminal. Apare o notificare cu URL-ul -- atinge-o pentru a deschide Safari.

**4. Ce se intampla la scanare:**

- Safari deschide URL-ul care contine token-ul bootstrap in fragment (`#token=...`)
- Aplicatia web trimite token-ul la `/api/auth/bootstrap` prin POST
- Serverul verifica hash-ul token-ului in baza de date, verifica daca nu a expirat (5 min) si ca nu a fost deja folosit
- Serverul returneaza un JWT (JSON Web Token) semnat cu HS256, valabil 7 zile
- JWT-ul este stocat in `localStorage` al browserului
- Token-ul bootstrap este sters din baza de date (utilizare unica)

**5. Setup parola:**

La prima conectare, apare ecranul "Secure your session":
- Introdu o parola de minim 8 caractere
- Confirma parola
- Parola este hash-uita cu scrypt si stocata server-side
- Optional: activeaza Face ID (WebAuthn) -- recomandat pentru deblocare rapida
- Apasa "Continue"

**6. Gata -- ai terminal pe telefon.**

Apare grid-ul de sesiuni. Atinge `+` pentru a crea o sesiune noua, sau atinge o sesiune existenta pentru a intra in terminal.

### Avertisment TLS Self-Signed

In modul local (fara ngrok/SSH), clsh foloseste un certificat TLS auto-generat. Safari va afisa un avertisment "Not Secure" sau "This Connection Is Not Private".

**Cum accepti:**
1. Safari afiseaza "This Connection Is Not Private"
2. Apasa "Show Details" (sau "Afiseaza detalii")
3. Apasa "visit this website" (sau "viziteaza acest site web")
4. Confirma in dialogul de securitate

Aceasta trebuie facuta o singura data. Certificatul este stocat in `~/.clsh/` si reutilizat la fiecare pornire.

### Limitari mod local

- Telefonul **trebuie** sa fie pe aceeasi retea Wi-Fi cu Mac-ul
- Nu functioneaza pe date mobile (5G/4G)
- Nu functioneaza prin VPN daca VPN-ul nu permite trafic local
- URL-ul contine IP-ul local (ex: `https://192.168.1.100:4030`) care se poate schimba

---

## 5. Conectare de pe telefon -- 5G / date mobile

Cand telefonul foloseste date mobile (Orange, Vodafone, Digi, etc.), nu poate accesa direct IP-ul local al Mac-ului. Ai nevoie de un tunnel care expune serverul clsh pe internet.

### Optiunea 1: ngrok (recomandat pentru URL permanent)

ngrok creeaza un tunnel HTTPS securizat de la un URL public catre serverul clsh local. Cu un domeniu static gratuit, URL-ul ramane acelasi la fiecare restart -- ideal pentru PWA.

#### Configurare pas cu pas

**1. Creeaza un cont gratuit pe ngrok:**

Mergi la [ngrok.com](https://ngrok.com) si inregistreaza-te. Contul gratuit include tot ce ai nevoie: 1 domeniu static si bandwidth nelimitat pentru uz personal.

**2. Obtine authtoken-ul:**

Dupa inregistrare, mergi la [dashboard.ngrok.com/get-started/your-authtoken](https://dashboard.ngrok.com/get-started/your-authtoken) si copiaza token-ul tau.

**3. Obtine un domeniu static gratuit:**

Mergi la [dashboard.ngrok.com/domains](https://dashboard.ngrok.com/domains) si apasa "New Domain". Primesti un domeniu de forma `numele-tau.ngrok-free.dev`. Acest domeniu este al tau permanent.

**4. Ruleaza wizard-ul de configurare:**

```bash
npx clsh-dev setup
```

Wizard-ul te intreaba:
- `Do you want to set up ngrok? (y/N)` -- raspunde `y`
- `Paste your ngrok authtoken:` -- lipeste token-ul de la pasul 2
- `Paste your static domain:` -- lipeste domeniul de la pasul 3 (ex: `numele-tau.ngrok-free.dev`)

Setarile sunt salvate in `~/.clsh/config.json`. Trebuie sa faci asta o singura data.

**5. Porneste clsh:**

```bash
npx clsh-dev
```

In consola vei vedea:
```
  URL:   https://numele-tau.ngrok-free.dev
  Mode:  remote (ngrok)
```

Scanezi codul QR si te conectezi. URL-ul ramane acelasi la fiecare restart al serverului.

#### Testare pe 5G

1. Dezactiveaza Wi-Fi pe telefon (Settings > Wi-Fi > Off)
2. Asigura-te ca ai semnal de date mobile
3. Deschide URL-ul ngrok in Safari
4. Trebuie sa te conectezi fara probleme

### Optiunea 2: SSH tunnel (localhost.run) -- zero configurare

Daca nu configurezi ngrok, clsh foloseste automat un tunnel SSH gratuit prin [localhost.run](https://localhost.run).

**Avantaje:**
- Zero configurare -- functioneaza imediat
- Zero cont -- nu trebuie sa te inregistrezi nicaieri
- SSH este preinstalat pe macOS

**Dezavantaje:**
- URL-ul se schimba la fiecare restart al serverului
- Nu este ideal pentru PWA (bookmark-ul devine invalid la restart)
- Ocazional poate fi mai lent decat ngrok
- Timeout-ul de conectare este de 12 secunde

**Cum functioneaza:**

clsh porneste automat un proces SSH:
```
ssh -R 80:localhost:PORT nokey@localhost.run
```

localhost.run atribuie un URL HTTPS temporar (de forma `https://xxxx.lhr.life`) si ruteaza traficul prin tunelul SSH catre serverul local.

### Comparatie rapida

| Caracteristica | ngrok | SSH tunnel | Wi-Fi local |
|---|---|---|---|
| Acces remote | Da | Da | Nu |
| URL permanent | Da (cu domeniu static) | Nu | Nu |
| Ideal pentru PWA | Da | Nu | Nu |
| Configurare necesara | 5 minute | Zero | Zero |
| Cont necesar | Da (gratuit) | Nu | Nu |
| HTTPS | Automat | Automat | Self-signed |

---

## 6. Instalare ca PWA pe iPhone (Add to Home Screen)

### De ce este important

Cand instalezi clsh ca PWA (Progressive Web App):
- Ruleaza **fullscreen** -- fara bara URL, fara butoane browser
- Arata ca o **aplicatie nativa**
- Are **lock screen** automat cand comuti intre aplicatii
- Se deschide direct cu un **tap** de pe Home Screen

### Prerequisit: URL permanent

**Inainte de Add to Home Screen, configureaza ngrok cu un domeniu static** (vezi [sectiunea 5](#5-conectare-de-pe-telefon--5g--date-mobile)). Daca instalezi PWA cu un URL temporar (SSH tunnel), bookmark-ul devine invalid la urmatorul restart al serverului.

### Pas cu pas

1. Deschide URL-ul clsh in **Safari** (nu Chrome, nu Firefox -- doar Safari suporta PWA pe iOS)
2. Autentifica-te (scaneza QR sau introdu parola)
3. Apasa butonul **Share** (sageata in sus din bara de jos a Safari)
4. Deruleaza in jos si apasa **"Add to Home Screen"**
5. Optional: schimba numele (implicit: "clsh")
6. Apasa **"Add"**

### Ce se intampla la deschidere

Cand deschizi clsh de pe Home Screen:

1. **Splash screen** -- logo-ul clsh apare scurt
2. **Verificare autentificare** -- JWT-ul stocat in localStorage este verificat
   - Daca JWT-ul este valid (< 7 zile): trece direct la pasul 3
   - Daca JWT-ul a expirat sau serverul a fost restartat cu un nou JWT_SECRET: apare ecranul de login cu parola
3. **Lock screen** -- daca parola este configurata, apare lock screen-ul
   - Face ID (daca este configurat): deblocheaza instant
   - Parola: introdu parola setata anterior
4. **Grid de sesiuni** -- vezi sesiunile active cu preview live

---

## 7. Utilizare zilnica

### Grid View (vizualizare sesiuni)

Ecranul principal arata un grid cu 2 coloane care afiseaza toate sesiunile active. Fiecare card arata un preview live miniaturizat al terminalului.

- **Buton `+`** -- creeaza o sesiune noua (maxim 8 sesiuni simultane)
- **Tap pe card** -- deschide sesiunea in modul terminal fullscreen
- **Redenumire** -- apasa lung pe numele sesiunii pentru a-l schimba
- **Inchidere** -- butonul X pe card inchide sesiunea terminal

### Terminal View

Dupa ce atingi o sesiune din grid, intri in modul terminal fullscreen. Ecranul este impartit in:
- **Zona terminal** (sus) -- randata cu xterm.js, culori complete, scroll
- **Keyboard-ul virtual** (jos) -- inlocuieste tastatura iOS

### Keyboard-ul virtual

clsh vine cu un keyboard custom construit special pentru utilizare terminal. Tastatura iOS nativa este suprimata.

#### Doua layout-uri

1. **iOS Terminal** -- 6 randuri, taste mari, optimizat pentru telefon
2. **MacBook Silver** -- 5 randuri, compact, simuleaza tastatura MacBook

#### Modificatori sticky

Tastele Shift, Ctrl, Opt (Alt) si Cmd functioneaza ca "sticky modifiers":
- **Un tap** -- modificatorul ramane activ pentru urmatoarea tasta apasata, apoi se dezactiveaza
- Exemplu: apasa `Ctrl`, apoi apasa `C` = trimite `Ctrl+C` (oprire proces)
- Exemplu: apasa `Shift`, apoi apasa `a` = trimite `A` (litera mare)

#### Key repeat

Tine apasat orice tasta pentru auto-repeat:
- Delay initial: 400ms
- Interval: 60ms (aproximativ 16 caractere pe secunda)

#### Context strip

O bara orizontala deasupra tastaturii cu acces rapid la:
- **ESC** -- esential pentru vim, less, man
- **F1-F5** -- taste functionale
- **git commit** -- shortcut pentru comanda completa
- **git diff** -- shortcut
- **plan** -- shortcut
- **Ctrl+C** -- oprire proces rapid

### Schimbare skin keyboard

clsh include 6 teme de keyboard:

| Skin | Descriere |
|---|---|
| **iOS Terminal** | Default -- taste mari, stil iOS, optimizat pentru telefon |
| **MacBook Silver** | Aluminiu MacBook clasic -- layout compact cu 5 randuri |
| **Gamer RGB** | Iluminare rainbow animata pe fiecare tasta |
| **Custom Painted** | Fiecare tasta o culoare diferita -- spectru cald |
| **Amber Retro** | Estetica terminal phosphor -- portocaliu pe negru |
| **Ice White** | Curat si minimal -- text inchis pe taste albe |

Pentru a schimba skin-ul: din Grid View, acceseaza Settings (iconita rotita) si alege din Skin Studio.

### Gestionare sesiuni

- **Creare:** butonul `+` din grid (maxim 8 sesiuni simultane)
- **Redenumire:** tap lung pe numele sesiunii
- **Inchidere:** butonul X de pe card-ul sesiunii din grid
- **Navigare:** tap pe card pentru a intra, swipe sau butonul back pentru a reveni la grid

### Settings

Accesibil din Grid View:
- **Skin Studio** -- schimba tema tastaturii
- **Share URL** -- partajeaza URL-ul de acces
- **Logout** -- revoca JWT-ul server-side si te deconecteaza

---

## 8. Persistenta sesiuni cu tmux

### Ce se intampla fara tmux

Fara tmux, sesiunile terminale sunt efemere. Cand opresti serverul clsh (Ctrl+C), toate sesiunile se pierd ireversibil.

### Ce se intampla cu tmux

Cu tmux instalat, sesiunile supravieuiesc restart-urilor:
1. Opresti clsh (Ctrl+C)
2. Pornesti din nou clsh (`npx clsh-dev`)
3. Sesiunile existente apar automat in grid cu tot continutul si istoricul

### Cum functioneaza (tehnic)

clsh foloseste tmux in **control mode** (`-CC`), nu in modul normal de atasare. In control mode:

- tmux trimite output-ul terminal ca notificari structurate (`%output`) in loc de redesenari de ecran
- xterm.js primeste stream-ul original de bytes, deci scrollback-ul functioneaza perfect
- Input-ul utilizatorului este forwardat prin `send-keys -H` (codificat hex)
- La restart, `capture-pane` recupereaza scrollback-ul existent, iar control mode reia streaming-ul live

### Instalare tmux

```bash
# macOS
brew install tmux

# Ubuntu/Debian
sudo apt install tmux
```

Nu e nevoie de configurare. clsh detecteaza automat tmux si activeaza persistenta.

### Dezactivare tmux

Daca vrei sesiuni efemere chiar daca tmux este instalat:

```bash
CLSH_NO_TMUX=1 npx clsh-dev
```

---

## 9. Mod Lid-Close (laptop inchis)

### Problema

Pe macOS, cand inchizi capacul laptopului, sistemul opreste Wi-Fi dupa aproximativ 30 de secunde, chiar daca CPU-ul inca ruleaza (pe alimentare AC). Aceasta opreste tunnel-ul si telefonul pierde conexiunea.

### Solutia

Ruleaza o singura data:

```bash
sudo pmset -c tcpkeepalive 1
```

Aceasta comanda spune macOS-ului sa mentina conexiunile de retea active in timpul display sleep, cand laptopul este conectat la curent.

### Ce face

- Mentine Wi-Fi si conexiunile TCP active cand capacul este inchis si Mac-ul este la incarcare
- Telefonul ramane conectat la clsh fara intrerupere
- Setarea persista dupa reboot

### Ce NU face

- **Nu are efect pe baterie.** Cand laptopul nu este conectat la curent si capacul este inchis, macOS forteaza sleep complet indiferent de aceasta setare. Nu exista solutie software pentru asta.
- Nu afecteaza consumul de energie in mod semnificativ cand este pe curent

### Cum se anuleaza

```bash
sudo pmset -c tcpkeepalive 0
```

### Auto-recovery

Chiar fara `tcpkeepalive`, clsh se recupereaza automat:
- Cand deschizi capacul, tunnel-ul se recreaza automat
- Telefonul se reconecteaza in cateva secunde
- clsh foloseste un detector "time drift" -- daca intervalul de verificare (5 secunde) are o pauza de peste 15 secunde, detecteaza ca sistemul a dormit si asteapta 3 secunde ca reteaua sa revina, apoi verifica sanatatea tunnel-ului si il recreaza daca e necesar.

---

## 10. Securitate -- Ce trebuie sa stii

clsh ofera acces remote la terminalul masinii tale, deci securitatea este critica. Iata straturile de protectie:

### Autentificare

**Token bootstrap (prima conectare):**
- Token de 256-bit generat criptografic (`crypto.randomBytes(32)`)
- Valabil 5 minute
- Utilizare unica -- sters din baza de date imediat dupa folosire
- Transmis in fragment-ul URL (`#token=...`), care nu este trimis catre servere
- Doar hash-ul SHA-256 este stocat in baza de date

**Parola server-side:**
- Minim 8 caractere
- Hash-uita cu scrypt (N=16384, cheie de 64 bytes, salt aleator)
- Comparare constant-time cu `crypto.timingSafeEqual` (previne timing attacks)

**JWT (sesiune activa):**
- Semnat cu HS256
- Valabil 7 zile
- Contine un JTI (JWT ID) unic pentru fiecare token
- Secret-ul JWT este generat la prima rulare si stocat in `~/.clsh/jwt_secret` (permisiuni 600)
- Persista intre restart-uri, deci telefonul ramane autentificat

### Face ID (WebAuthn)

- Folosit **doar pe lock screen local** -- nu pentru autentificare la server
- Credentialele WebAuthn sunt stocate server-side doar pentru restaurare stare PWA
- Telefonul verifica local identitatea biometrica

### Lock screen

- Se activeaza automat cand comuti intre aplicatii (visibility change)
- Necesita parola sau Face ID pentru deblocare
- Previne accesul neautorizat daca cineva iti ia telefonul

### Logout

- Settings > Logout revoca JWT-ul server-side (JTI adaugat in tabela de revocari)
- Toate dispozitivele cu acel token pierd accesul imediat
- Exista si optiunea "Revoke All" care invalideaza TOATE sesiunile active

### Rate limiting

| Endpoint | Limita |
|---|---|
| `/api/auth/bootstrap` | 10 cereri / 15 minute |
| `/api/auth/password` | 5 cereri / 15 minute |
| Alte endpoint-uri auth | 10 cereri / 15 minute |

Previne atacuri brute-force pe parola si pe token-ul bootstrap.

### Transport (TLS)

- **ngrok:** HTTPS automat, certificat valid
- **SSH tunnel:** HTTPS automat prin localhost.run
- **Wi-Fi local:** HTTPS cu certificat self-signed (generat automat, stocat in `~/.clsh/`)

### Headere de securitate

- `X-Frame-Options: DENY` -- previne clickjacking
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Strict-Transport-Security` (doar pe HTTPS)
- `Content-Security-Policy` -- restrictioneaza sursele de continut

### WebSocket

- Verificare origin la upgrade (doar originile permise)
- Payload maxim: 64 KB
- Validare dimensiuni la resize
- Autentificare prin primul mesaj (nu in query string)
- Ping nativ la 30 secunde pentru detectare conexiuni moarte

### Ce date trec prin retea

- Doar I/O de terminal (caractere tastate si output-ul terminalului)
- Nu se transfera fisiere
- Comenzile executate NU sunt logate (privacy)

---

## 11. Configuratie avansata

### Variabile de mediu

Poti configura clsh prin variabile de mediu:

| Variabila | Descriere | Implicit |
|---|---|---|
| `NGROK_AUTHTOKEN` | Token-ul ngrok pentru tunnel permanent | -- |
| `NGROK_STATIC_DOMAIN` | Domeniu static ngrok (ex: `nume.ngrok-free.dev`) | -- |
| `CLSH_PORT` sau `PORT` | Portul serverului | `4030` |
| `CLSH_SHELL` | Shell-ul implicit (`zsh` sau `bash`) | Auto-detectat (zsh > bash) |
| `CLSH_NO_TMUX` | Setat la `1` pentru a dezactiva tmux | `0` |
| `CLSH_NO_OPEN` | Setat la `1` pentru a nu deschide browser-ul automat | `0` |
| `JWT_SECRET` | Secret-ul pentru semnare JWT | Auto-generat si stocat in `~/.clsh/jwt_secret` |
| `TUNNEL` | Forteaza metoda de tunnel: `ssh` sau `local` | Auto-detectare |
| `WEB_PORT` | Port pentru tunnel (in dev: portul Vite) | Egal cu `PORT` |

### Fisier .env

Creeaza un fisier `.env` in directorul curent sau in radacina repo-ului:

```bash
# .env
NGROK_AUTHTOKEN=token_tau_aici
NGROK_STATIC_DOMAIN=numele-tau.ngrok-free.dev
CLSH_PORT=4030
CLSH_SHELL=zsh
```

Variabilele din `.env` sunt incarcate doar daca nu sunt deja setate in mediu (variabilele de mediu au prioritate).

### Fisier config: ~/.clsh/config.json

Creat automat de `npx clsh-dev setup`, sau manual:

```json
{
  "ngrokAuthtoken": "token_tau_aici",
  "ngrokStaticDomain": "numele-tau.ngrok-free.dev",
  "port": 4030
}
```

### Prioritatea configuratiei

Cand aceeasi setare este definita in mai multe locuri, se aplica in ordinea:

1. **Variabile de mediu** (cel mai prioritar)
2. **Fisier `.env`**
3. **`~/.clsh/config.json`**
4. **Valori implicite** (port 4030, SSH tunnel, etc.)

### Fortare tunnel

```bash
# Forteaza SSH tunnel (sare peste ngrok chiar daca e configurat)
TUNNEL=ssh npx clsh-dev

# Forteaza mod local (fara tunnel -- doar Wi-Fi)
TUNNEL=local npx clsh-dev
```

### Schimbare shell implicit

```bash
# Foloseste bash in loc de zsh
CLSH_SHELL=bash npx clsh-dev
```

Shell-urile suportate: `zsh`, `bash`. Daca nu este setat, clsh detecteaza automat (prefera zsh).

### Directorul ~/.clsh/

clsh stocheaza toate datele persistente in `~/.clsh/`:

| Fisier | Descriere |
|---|---|
| `config.json` | Configuratie ngrok (creat de `setup`) |
| `jwt_secret` | Secret-ul JWT (permisiuni 600) |
| `clsh.db` | Baza de date SQLite |
| `cert.pem`, `key.pem` | Certificat TLS self-signed |
| `known_hosts` | SSH known hosts (pentru localhost.run) |

---

## 12. Troubleshooting

### QR code-ul nu se scaneaza

- Mareste terminalul (font mai mare) sau apropie telefonul
- Asigura-te ca terminalul are contrast bun (tema deschisa pe fundal deschis poate cauza probleme)
- Apasa **Enter** in terminalul unde ruleaza clsh pentru a regenera un nou QR code cu un token proaspat

### "Token expired" sau "Invalid or expired bootstrap token"

Token-ul bootstrap expira dupa 5 minute si poate fi folosit o singura data.

**Solutie:** Apasa **Enter** in terminalul clsh de pe Mac pentru a genera un nou QR code, apoi scaneaza din nou.

### Nu ma pot conecta pe 5G / date mobile

- Verifica ca ai configurat ngrok (vezi [sectiunea 5](#5-conectare-de-pe-telefon--5g--date-mobile))
- Verifica ca serverul afiseaza `Mode: remote (ngrok)` sau `Mode: remote (ssh)` la pornire
- Daca folosesti SSH tunnel, URL-ul se schimba la fiecare restart -- scaneaza QR-ul din nou
- Daca ngrok afiseaza eroare, verifica authtoken-ul: ruleaza `npx clsh-dev setup` din nou

### PWA arata pagina veche / nu se incarca

- Deschide Safari, sterge cache-ul (Settings > Safari > Clear History and Website Data)
- Sterge PWA de pe Home Screen si adaug-o din nou
- Daca ai schimbat URL-ul (de la SSH la ngrok), trebuie sa reinstalezi PWA cu noul URL

### Terminal garbled (caractere ciudate)

- Redimensioneaza fereastra (roteste telefonul si roteste inapoi)
- Inchide sesiunea si creeaza una noua
- Verifica ca shell-ul setat (`CLSH_SHELL`) este corect instalat

### Reconectare dupa sleep/wake

clsh se recupereaza automat:
- Deschide capacul laptopului
- Asteapta 5-10 secunde ca tunnel-ul sa se recreeze
- Telefonul se reconecteaza automat
- Daca nu se reconecteaza, inchide si redeschide aplicatia pe telefon

### Cum regenerezi QR code

Apasa **Enter** in terminalul unde ruleaza clsh pe Mac. Se genereaza un nou token bootstrap si se afiseaza un nou QR code. Token-ul anterior este invalidat automat (utilizare unica).

### Cum resetezi totul

Daca ceva merge fundamental gresit, sterge directorul de configurare:

```bash
rm -rf ~/.clsh/
```

La urmatoarea pornire, clsh creeaza totul de la zero: baza de date, certificat TLS, JWT secret, etc. Vei trebui sa:
- Reconfigurezi ngrok (`npx clsh-dev setup`)
- Re-scanezi QR code-ul pe telefon
- Re-setezi parola

---

## 13. Comenzi rapide

| Comanda | Ce face |
|---|---|
| `npx clsh-dev` | Porneste serverul clsh |
| `npx clsh-dev setup` | Wizard interactiv pentru configurare ngrok |
| `npx clsh-dev --help` | Afiseaza ajutorul |
| `npx clsh-dev --version` | Afiseaza versiunea |
| `sudo pmset -c tcpkeepalive 1` | Activeaza lid-close mode (ruleaza o data) |
| `sudo pmset -c tcpkeepalive 0` | Dezactiveaza lid-close mode |
| `TUNNEL=ssh npx clsh-dev` | Forteaza SSH tunnel |
| `TUNNEL=local npx clsh-dev` | Forteaza mod local (doar Wi-Fi) |
| `CLSH_NO_TMUX=1 npx clsh-dev` | Dezactiveaza persistenta sesiuni (tmux) |
| `CLSH_SHELL=bash npx clsh-dev` | Foloseste bash in loc de zsh |
| **Enter** (in terminalul clsh) | Regenereaza QR code cu token nou |
| **Ctrl+C** (in terminalul clsh) | Opreste serverul clsh |
| `rm -rf ~/.clsh/` | Reseteaza toata configuratia |

### Shortcut-uri keyboard pe telefon

| Actiune | Cum |
|---|---|
| Ctrl+C (oprire proces) | Tap `Ctrl`, apoi tap `C` |
| ESC | Tap `ESC` din context strip |
| Tab (autocompletare) | Tap `Tab` |
| Sageata sus (comanda anterioara) | Tap sageata sus |
| Ctrl+L (clear screen) | Tap `Ctrl`, apoi tap `L` |
| Ctrl+Z (suspend proces) | Tap `Ctrl`, apoi tap `Z` |
| Ctrl+D (EOF / exit) | Tap `Ctrl`, apoi tap `D` |
| Ctrl+R (reverse search) | Tap `Ctrl`, apoi tap `R` |

---

## Resurse suplimentare

- **GitHub:** [github.com/my-claude-utils/clsh](https://github.com/my-claude-utils/clsh)
- **Ghid ngrok detaliat:** [docs/ngrok-setup.md](ngrok-setup.md)
- **Website:** [clsh.dev](https://clsh.dev)
- **Raportare probleme:** [GitHub Issues](https://github.com/my-claude-utils/clsh/issues)
- **Vulnerabilitati de securitate:** security@clsh.dev

---

*Acest ghid acopera clsh v0.1.0. Ultima actualizare: martie 2026.*
