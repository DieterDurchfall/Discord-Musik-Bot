# yt-dlp und Streaming

Stand: 2026-12-25, yt-dlp 2026.12.12

- **Offizielle Programmdatei statt Python-Paket:** enthält `yt-dlp-ejs`, kein Python nötig. Das Skript prüft die SHA-256-Summe.
- **JavaScript-Laufzeit:** YouTube braucht eine. Wir übergeben das laufende Node mit `--js-runtimes node:<Pfad>`.
- **`--use-extractors default,-generic`:** Der generische Extractor würde beliebige Adressen abrufen, auch im Heimnetz. Zusätzlich gibt es eine Liste erlaubter Seiten.
- **Folge davon:** Kurzlinks von `on.soundcloud.com` gehen nicht („No suitable extractor found“).
- **`--` vor dem Suchbegriff**, damit Eingaben nie als Option gelten.
- **64-MB-Puffer zwischen yt-dlp und ffmpeg:** Ohne ihn bremst die Wiedergabe den Download, und die Verbindung kann bei langen Liedern oder Pausen abreißen (vorbeugend, nicht gemessen).
- **`npm install <paket>` führt das eigene `postinstall` nicht aus**, `npm install` und `npm ci` schon.

Zurück zum [Index](Index.md)
