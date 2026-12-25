# Tests

Stand: 2026-12-25

- `player.test.js` nutzt echtes ffmpeg und den echten `AudioPlayer`. Discord und yt-dlp sind ersetzt (`fake-ytdlp.js`).
- `node --test` ohne Muster führt **jede** Datei in `test/` aus, auch Hilfsskripte. Deshalb das Muster `test/*.test.js`.

## Live geprüft

- YouTube: Suche nach Titel und Auflösen eines Links liefern Titel, Link und Dauer.

## Noch offen

- Laden der Audiodaten von YouTube: kommt von wechselnden Servern unter `*.googlevideo.com`, in der Cloud-Umgebung gesperrt. Einzelne Hosts freizugeben reicht nicht, nötig wäre der Platzhalter in den Umgebungseinstellungen.
- SoundCloud: braucht zusätzlich `a-v2.sndcdn.com`, sonst meldet yt-dlp „Unable to extract client id“.
- Bandcamp: nicht live getestet.
- Betrieb mit echtem Token in einem echten Sprachkanal.

Zurück zum [Index](Index.md)
