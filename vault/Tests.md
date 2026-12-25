# Tests

Stand: 2026-12-25

- `player.test.js` nutzt echtes ffmpeg und den echten `AudioPlayer`. Discord und yt-dlp sind ersetzt (`fake-ytdlp.js`).
- `node --test` ohne Muster führt **jede** Datei in `test/` aus, auch Hilfsskripte. Deshalb das Muster `test/*.test.js`.

## Noch offen

- Abruf von YouTube, SoundCloud und Bandcamp: in der Cloud-Umgebung war das Netz dafür gesperrt.
- Betrieb mit echtem Token in einem echten Sprachkanal.

Zurück zum [Index](Index.md)
