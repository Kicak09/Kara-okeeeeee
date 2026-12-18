# Sala Projekcyjna 35mm — Electron + Embedded Wi-Fi Server

Gotowa baza projektu desktopowego (**Windows `.exe`** + **macOS `.dmg`**) z wbudowanym lokalnym serwerem Wi-Fi w Node.js. Po uruchomieniu aplikacji ekran TV otwiera się w czystym oknie Electrona, a goście (`/g`) i prowadzący (`/host`) łączą się z telefonów w zwykłej przeglądarce po zeskanowaniu kodu QR.

## Struktura projektu
```text
.
├── main.js                       # Proces główny Electrona (serwer + okno TV, jedna instancja, ekran nie gaśnie)
├── server.js                     # Wbudowany serwer Wi-Fi (HTTP + API + SSE /api/events + QR SVG offline)
├── package.json                  # Zależności i konfiguracja electron-builder (.exe / .dmg)
├── tailwind.config.js, src/      # Źródło CSS Tailwinda -> public/tailwind.css (npm run build:css)
├── build/
│   ├── icon.svg / icon.png       # Ikona aplikacji (z PNG electron-builder robi .ico i .icns)
│   ├── installer.nsh             # Windows: reguła zapory dla aplikacji (instalacja / odinstalowanie)
│   └── afterPack.js              # macOS: podpis ad-hoc, bez niego Mac M1+ zgłasza "aplikacja uszkodzona"
├── .github/workflows/build.yml   # GitHub Actions: .exe i .dmg; przy tagu v* także GitHub Release
└── public/
    ├── tv.html                   # Ekran TV 35mm (13 filtrów, kurtyna, 8BitDo, IndexedDB, 3 kody QR)
    ├── host.html                 # Reżyserka w Kieszeni (PIN 3535, 3 zakładki, ustawienia Wi-Fi)
    ├── guest.html                # Bilet Gościa 35mm (oceny, wypchnięcie, tarcza, cytaty, słowa)
    ├── tailwind.css              # Skompilowany Tailwind (zamiast CDN)
    └── fonts/                    # Fonty woff2 (latin + latin-ext), licencja OFL
```

## Uruchomienie lokalne (dev)
```bash
npm install
npm start          # uruchamia pełną aplikację Electron z wbudowanym serwerem
npm run server     # sam serwer bez Electrona
npm run build:css  # po dodaniu nowych klas Tailwinda w public/*.html
```

## Budowanie instalatorów
Zobacz `README.md` (tag `v*` albo Actions → Run workflow).

## Zrobione
1. **100% offline:** Tailwind kompilowany lokalnie (`public/tailwind.css`), fonty lokalnie w `public/fonts/`. Żadna strona nie pobiera niczego z internetu.
2. **Ikony aplikacji:** `build/icon.png` (1024 px), z której electron-builder generuje `.ico` i `.icns`; `public/apple-touch-icon.png` dla telefonów.
3. **Wykrywanie portu:** `server.js` szuka wolnego portu od `8080` do `8090`; adresy w kodach QR biorą się z `/api/state` i `/api/events`.
4. **SSE:** `/api/events` wysyła stan do TV, Reżyserki i gości natychmiast po każdej zmianie. Polling co 2 s włącza się tylko awaryjnie, gdy połączenie SSE zniknie.
5. **Kod QR do Wi-Fi:** nazwę sieci i hasło ustawia się w Reżyserce (zakładka 3) albo w oknie QR na TV. Hasło dostaje tylko TV i Reżyserka (z PIN-em).

## Znane ograniczenia
- Brak płatnych certyfikatów: Windows SmartScreen i macOS Gatekeeper ostrzegają przy pierwszym uruchomieniu (instrukcja w `README.md`). Gdy pojawi się certyfikat, wystarczy ustawić sekrety `CSC_LINK` / `CSC_KEY_PASSWORD` w GitHub Actions.
- Skala przezroczystości Tailwinda jest rozszerzona o 48/72/88/92/94 w `tailwind.config.js`, bo strony używają klas typu `bg-[#0A090C]/92`.

## 1.1.0
- Fazy z serwera (`phase`) TV stosuje w `vkApplyPhase` (tv.html); z TV wracają przez `vkSetPhaseFromTv`.
- Pilot TV: host → `/api/host/tv_cmd` → `tvCmdQueue` (seq, ostatnie 30) → TV `vkRunTvCommand`. TV wysyła stan co 1 s na `/api/host/tv_status` (tylko w pamięci, broadcast tylko do hosta).
- Dźwięki: `public/sounds/*.mp3`, generator `scripts/sounds/render_sounds.py` (próbki VSCO-2 CE).
- Pełny ekran w Electronie przez `preload.js` (`window.salaApp`) — dodane także do `package.json` `build.files`.

## 1.2.0
- **TV (`public/tv.html`)**: tryby widoku `viewMode` (`full` vs `standalone` przez `/api/host/view_mode` + `LS_VIEW_MODE`), duży centralny blok tematu i kontrastowy blok słów-kluczy (`#stage-prompts-showcase` i `#hud-prompt-reminder`), plansza obsady przed startem (`#cast-intro-overlay`, faza `cast_intro`), metadane klipów `category` i `roles`, ręczny wybór klipu (`select_clip`), zatrzymanie po losowaniu (`vkStartShowFromHost` czeka na ręczny Start), katalog klipów synchronizowany do `/api/host/clips_catalog`, podgląd sceny do `/api/host/scene_preview`.
- **Gość (`public/guest.html`)**: kompaktowy bezscrollowy widok poczekalni z zakładkami (`Scena` / `Pułapka` / `Cytat`), hero kafelek „Chcę wystąpić następny”, rozwijana lista wypychania (klik w imię → „Wypchnij”) z rankingiem na żywo TOP N i toastem potwierdzenia, pasek kontekstu sceny przed wypychaniem, modale pomocy `(i)`.
- **Wypychanie i skład (`server.js`, `public/host.html`)**: respektowanie tarczy w rankingu i odrzucanie głosów na osoby z tarczą, stabilny TOP N zależny od obsady sceny (`pushSlots`, `pushWinners`), `/api/host/push_apply`, kreator obsady i ról (`activeCast`) z synchronizacją do aktywnej rundy oceniania, ściągawka hosta z podglądem ekranów gościa (`public/guide/guest-*.png`).
