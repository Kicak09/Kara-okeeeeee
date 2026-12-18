# Sala Projekcyjna 35mm — Video Karaoke

Aplikacja na komputer (Windows i macOS). Komputer podłączony do telewizora pokazuje ekran TV, a goście grają na telefonach w zwykłej przeglądarce. Nie trzeba instalować żadnej aplikacji na telefonach, zakładać kont ani mieć internetu: wystarczy jedna sieć Wi-Fi.

## Jak zdobyć instalator

Instalatory buduje GitHub, nie trzeba mieć ani Windowsa, ani Maca.

**Sposób 1, wersja z numerem (polecany):** utwórz tag zaczynający się od `v`, np. `v1.0.0`. Po ok. 10 minutach instalatory pojawią się w zakładce **Releases** repozytorium.

**Sposób 2, ręcznie:** zakładka **Actions** → **Build Sala 35mm (.exe & .dmg)** → **Run workflow**. Gotowe pliki są na dole strony uruchomienia, w sekcji **Artifacts** (spakowane w ZIP).

Przycisk **Run workflow** pojawia się dopiero, gdy ten kod jest na głównej gałęzi repozytorium.

| Plik | Dla kogo |
|---|---|
| `Sala35mm-Setup-1.0.0.exe` | Windows 10 / 11 |
| `Sala35mm-1.0.0-arm64.dmg` | Mac z procesorem Apple (M1, M2, M3, M4…) |
| `Sala35mm-1.0.0-x64.dmg` | Starszy Mac z procesorem Intel |

## Pierwsze uruchomienie (jednorazowo)

Aplikacja nie ma płatnego certyfikatu Microsoftu ani Apple, więc system przy pierwszym uruchomieniu ostrzeże, że nie zna wydawcy. To normalne.

**Windows:**
1. Jeśli pojawi się „System Windows ochronił komputer”, kliknij **Więcej informacji** → **Uruchom mimo to**.
2. Instalator poprosi o zgodę administratora. Jest potrzebna, żeby od razu otworzyć zaporę Windows dla aplikacji. Dzięki temu telefony gości połączą się bez dodatkowych pytań.

**macOS:**
1. Otwórz plik `.dmg` i przeciągnij aplikację do folderu **Aplikacje**.
2. Przy pierwszym otwarciu macOS powie, że nie może sprawdzić aplikacji. Kliknij **Gotowe**, wejdź w **Ustawienia systemowe** → **Prywatność i ochrona**, przewiń w dół i kliknij **Otwórz mimo to**.
3. Jeśli Mac zapyta o dostęp do sieci lokalnej albo o połączenia przychodzące, kliknij **Zezwól**.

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
```

Więcej szczegółów technicznych jest w `HANDOFF_CLAUDE.md`.
