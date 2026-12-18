# Sala Projekcyjna 35mm — Video Karaoke

Aplikacja na komputer z Windowsem (wersję na macOS też da się zbudować). Komputer podłączony do telewizora pokazuje ekran TV, a goście grają na telefonach w zwykłej przeglądarce. Nie trzeba instalować żadnej aplikacji na telefonach, zakładać kont ani mieć internetu: wystarczy jedna sieć Wi-Fi.

## Jak zdobyć instalator

Instalator buduje GitHub, nie trzeba niczego instalować na swoim komputerze.

**Sposób 1, wydanie (polecany):** w repozytorium otwórz zakładkę **Releases** → **Draft a new release** → w polu **Choose a tag** wpisz np. `v1.0.0` i wybierz **Create new tag** → **Publish release**. Po ok. 5 minutach plik `.exe` sam pojawi się w tym wydaniu, w sekcji **Assets**.

**Sposób 2, ręcznie:** zakładka **Actions** → **Build Sala 35mm (.exe & .dmg)** → **Run workflow**. Gotowy plik jest na dole strony uruchomienia, w sekcji **Artifacts** (spakowane w ZIP).

Plik do pobrania: **`Sala35mm-Setup-1.1.0.exe`** (Windows 10 / 11).

Wersja na macOS (`.dmg`) buduje się tylko po zaznaczeniu opcji **„Zbuduj też wersję na macOS”** przy ręcznym uruchomieniu (sposób 2).

## Pierwsze uruchomienie (jednorazowo)

Aplikacja nie ma płatnego certyfikatu Microsoftu, więc system przy pierwszym uruchomieniu ostrzeże, że nie zna wydawcy. To normalne.

1. Jeśli pojawi się „System Windows ochronił komputer”, kliknij **Więcej informacji** → **Uruchom mimo to**.
2. Instalator poprosi o zgodę administratora. Jest potrzebna, żeby od razu otworzyć zaporę Windows dla aplikacji. Dzięki temu telefony gości połączą się bez dodatkowych pytań.

Na macOS (jeśli kiedyś będzie potrzebny): po pierwszym otwarciu wejdź w **Ustawienia systemowe** → **Prywatność i ochrona** → **Otwórz mimo to**.

## Jak wygląda wieczór

1. Uruchom aplikację na komputerze podłączonym do telewizora. Ekran TV otworzy się sam.
2. Kliknij **QR Wi-Fi** na górze ekranu. Za pierwszym razem wpisz nazwę sieci Wi-Fi i hasło, potem **Zapisz Wi-Fi**. Aplikacja to zapamięta.
3. Goście skanują aparatem telefonu:
   - **kod 1**: telefon sam łączy się z Wi-Fi (stuknij „Połącz”),
   - **kod 2**: otwiera się bilet gościa i gra się zaczyna.
4. Prowadzący skanuje kod **Reżyserka** i wpisuje PIN (domyślnie `3535`).

Zmiany w Reżyserce widać na TV i telefonach od razu (poniżej 0,1 s).

## Gdy telefony nie mogą się połączyć

- **Komputer i telefony muszą być w tej samej sieci Wi-Fi.** Nie używaj „sieci dla gości” w routerze ani Wi-Fi w hotelu czy kawiarni: takie sieci często blokują połączenia między urządzeniami.
- Jeśli komputer ma kilka kart sieciowych (np. Wi-Fi i kabel), w oknie **QR Wi-Fi** wybierz adres sieci, w której są goście.
- Telefon z włączonym VPN-em może nie widzieć komputera. Na czas gry wyłącz VPN.

## Dla programisty

```bash
npm install
npm start          # pełna aplikacja Electron
npm run server     # sam serwer, bez okna (http://localhost:8080/tv)
npm run build:css  # po zmianie klas Tailwinda w public/*.html
npm run build:win-local  # instalator .exe na Linuksie/macOS, bez Wine (wynik w dist/)
```

Więcej szczegółów technicznych jest w `HANDOFF_CLAUDE.md`.

## Ściągawka dla prowadzącego (30 sekund na start imprezy)

1. **QR na TV:** kliknij **QR Wi-Fi**, żeby goście połączyli się z siecią i weszli na swój bilet (wpisują tylko imię).
2. **Poczekalnia na telefonie gościa:**
   - na górze wielki złoty przycisk **„Chcę wystąpić następny!”**,
   - niżej **Wypychanie** z wynikami na żywo i przycisk **Tarcza**, gdy ktoś chce chwilę odpocząć,
   - w górnych zakładkach **Pułapka** (słowa do wplecenia) i **Cytat** (najlepsze teksty na Antrakt) — przy każdej funkcji jest ikonka **`(i)`**, która w 1 zdaniu tłumaczy zasady.
3. **Przebieg rundy:** najpierw wylosuj lub wybierz scenę ręcznie (goście zobaczą jej klimat i liczbę osób, a gra poczeka na Twój znak), ustaw skład i role (kto kogo gra), a gdy aktorzy są gotowi, kliknij **▶ Start sceny**.
4. **Oceny:** po stop-klatce karta ocen (1–5 Złotych Szpul) sama otwiera się na telefonach gości z dokładnie wpisanym składem rundy.

| 1. Poczekalnia (Scena) | 2. Głosowanie po scenie | 3. Pułapka & Cytat |
| :---: | :---: | :---: |
| ![Poczekalnia gościa](public/guide/guest-foyer.png) | ![Głosowanie gościa](public/guide/guest-voting.png) | ![Cytat i Pułapka](public/guide/guest-extras.png) |

*(Tę samą ściągawkę masz pod ręką w Reżyserce w zakładce **03 Kronika & QR**, a przyciskiem **Pokaż na TV** możesz wyświetlić podgląd telefonu gości od razu na dużym ekranie.)*

## Nowości w 1.1.0 i 1.2.0

- **Ekran TV:** dużo większy, centralny **Temat sceny** i kontrastowy blok **Słów-kluczy** (na kurtynie i w trakcie projekcji), **plansza „Kto kogo gra”** przed startem sceny oraz dwa tryby widoku w ustawieniach (**Tryb pełny** ukrywający przyciski sterujące na TV oraz **Tryb standalone** do gry bez telefonów).
- **Telefon gościa:** brak scrollowania w poczekalni (zakładki **Scena / Pułapka / Cytat**), wielki kafelek **„Chcę wystąpić następny!”** na górze, rozwijana lista **Wypychania** z podglądem głosów na żywo, kontekstem wybranej sceny i wyraźnym potwierdzeniem głosu oraz ikonki **`(i)`** zamiast długich opisów.
- **Panel hosta i flow:** zatrzymanie po losowaniu sceny/czasu (czeka na ręczny **▶ Start sceny**), ręczny wybór konkretnego klipu, interaktywny kreator obsady i ról (z wypychania TOP N, kolejki chętnych i listy wszystkich gości), ujednolicone ocenianie oraz 30-sekundowa ściągawka z podglądem ekranu gości.
- **Pilot TV i dźwięki:** pełne sterowanie TV z telefonu prowadzącego oraz prawdziwe dźwięki werbla, fanfar z oklaskami i gongu (VSCO-2 CE, CC0).
