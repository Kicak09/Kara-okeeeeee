# Sala Projekcyjna 35mm — Electron + Embedded Wi-Fi Server

Gotowa baza projektu desktopowego (**Windows `.exe`** + **macOS `.dmg`**) z wbudowanym lokalnym serwerem Wi-Fi w Node.js. Po uruchomieniu aplikacji ekran TV otwiera się w czystym oknie Electrona, a goście (`/g`) i prowadzący (`/host`) łączą się z telefonów w zwykłej przeglądarce po zeskanowaniu kodu QR.

## Struktura projektu
```text
.
├── main.js                       # Proces główny Electrona (startuje serwer + okno TV)
├── server.js                     # Wbudowany serwer Wi-Fi (HTTP + API + QR SVG offline)
├── package.json                  # Zależności i konfiguracja electron-builder (.exe / .dmg)
├── .github/workflows/build.yml   # Automatyczne budowanie .exe i .dmg w GitHub Actions
└── public/
    ├── tv.html                   # Ekran TV 35mm (13 filtrów, kurtyna, 8BitDo, IndexedDB, QR)
    ├── host.html                 # Reżyserka w Kieszeni (PIN 3535, 3 zakładki, przełączniki ON/OFF)
    └── guest.html                # Bilet Gościa 35mm (oceny, wypchnięcie, tarcza, cytaty, słowa)
```

## Uruchomienie lokalne (dev)
```bash
npm install
npm start          # uruchamia pełną aplikację Electron z wbudowanym serwerem
# albo sam serwer bez Electrona:
npm run server
```

## Budowanie instalatorów przez GitHub Actions (bez posiadania Windowsa i Maca)
1. Utwórz nowe repozytorium na GitHubie i wrzuć zawartość tego folderu.
2. Wejdź w zakładkę **Actions** → **Build Sala 35mm (.exe & .dmg)** → kliknij **Run workflow**.
3. Po ~3–5 minutach pobierz gotowe artefakty: `Sala35mm-Setup-1.0.0.exe` (Windows) oraz `Sala35mm-1.0.0-arm64.dmg` / `x64.dmg` (macOS).

## Co warto jeszcze dopiąć w Claude (opcjonalna lista zadań)
1. **100% tryb offline bez CDN:** `public/tv.html` ładuje Tailwinda z `cdn.tailwindcss.com` oraz fonty z Google Fonts (`Cormorant Garamond`, `IBM Plex Mono`, `Plus Jakarta Sans`). Warto skompilować CSS Tailwinda lokalnie do `public/styles.css` i dorzucić pliki `.woff2` lokalnie, żeby aplikacja wyglądała idealnie nawet bez dostępu do internetu.
2. **Ikony aplikacji:** dodać `build/icon.ico` (Windows) i `build/icon.icns` (macOS) w estetyce 35mm (złota szpula na matowej czerni `#0A090C`) i podpiąć je w `package.json`.
3. **Wykrywanie zmiany sieci / portów:** `server.js` automatycznie szuka wolnego portu od `8080` w górę i zapisuje `dane_wieczoru.json` w `app.getPath('userData')`. Warto dodać w `tv.html` czytanie aktualnego numeru portu (już działa przez `s.guestUrl` z `/api/state`).
4. ~~**WebSocket / SSE**~~ — zrobione: `/api/events` (SSE) wysyła stan do TV, Reżyserki i gości natychmiast po każdej zmianie; polling co 2 s włącza się tylko awaryjnie, gdy połączenie SSE zniknie.
5. ~~**Kod QR do Wi-Fi**~~ — zrobione: nazwę sieci i hasło ustawia się w Reżyserce (zakładka 3) albo w oknie QR na TV; TV pokazuje kod `WIFI:` łączący telefon z siecią jednym skanem. Hasło widzi tylko TV i Reżyserka (z PIN-em).
