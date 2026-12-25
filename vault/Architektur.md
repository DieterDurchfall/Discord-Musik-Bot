# Architektur

Stand: 2026-12-25

`/play` → `commands.js` (Rechte, Antworten) → `ytdlp.js` (Suche, Stream) → `player.js` (Warteschlange) → Sprachkanal

- **Ein `GuildPlayer` pro Server**, nur im Speicher. Nach einem Neustart ist die Warteschlange leer.
- **ffmpeg liefert fertiges Ogg/Opus.** Dadurch braucht der Bot keine native Opus-Bibliothek. Der Preis: kein `/volume`. Jeder regelt die Lautstärke in Discord selbst.
- **@discordjs/voice ab 0.19** bringt `@snazzah/davey` für Discords Ende-zu-Ende-Verschlüsselung (DAVE) mit und verlangt Node 22.12.
- **Keine privilegierten Intents**, nur `Guilds` und `GuildVoiceStates`.
- **Defekte Lieder werden nie wiederholt**, sonst entstünde mit `/loop` eine Endlosschleife.

Zurück zum [Index](Index.md)
