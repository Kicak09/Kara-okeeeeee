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

## Nowości w 1.1.0

- **Tryby z telefonu hosta zmieniają ekran TV**: Poczekalnia, Projekcja (sama losuje scenę i odpala odliczanie), Głosowanie (tablica głosów na TV) i Antrakt. Zmiany zrobione na komputerze wracają też na telefon.
- **Pilot TV w Reżyserce**: z telefonu sterujesz wszystkim, co jest na ekranie: losowanie sceny i czasu, start, pauza, restart, koniec sceny, wyciszenie, oryginał, kolejna runda, filtry, kadr, ziarno, pełny ekran, slajdy, QR, temat, słowa-klucze, werbel, fanfary, gong, muzyka w poczekalni, pokazanie wyniku i dowolny komunikat na ekranie. Pilot pokazuje, czy TV jest online i co jest teraz na ekranie.
- **Prawdziwe dźwięki** werbla, fanfar z oklaskami i gongu, nagrane z instrumentów (biblioteka próbek VSCO-2 CE, domena publiczna CC0).
