# Discord-Musik-Bot

Spielt Musik von YouTube, SoundCloud und Bandcamp in eurem Sprachkanal, mit gemeinsamer Warteschlange.

## Einrichten

Du brauchst nur [Node.js](https://nodejs.org) ab Version 22.12. ffmpeg und yt-dlp werden automatisch geladen.

1. **Bot anlegen:** Im [Discord Developer Portal](https://discord.com/developers/applications) auf „New Application“ klicken, dann unter „Bot“ mit „Reset Token“ einen Token erzeugen und kopieren. Der Token ist wie ein Passwort: niemandem schicken, nicht committen.
2. **Token eintragen:** `.env.example` nach `.env` kopieren und den Token hinter `DISCORD_TOKEN=` einfügen.
3. **Installieren und starten:**

   ```bash
   npm install
   ```

   ```bash
   npm start
   ```

4. **Einladen:** Beim Start erscheint ein Einladungslink. Im Browser öffnen und deinen Server auswählen.
5. In einen Sprachkanal gehen und `/play` eingeben. Fehlen die Befehle, Discord neu laden (Strg+R).

Der Bot läuft nur, solange das Programm läuft.

## Befehle

| Befehl | Wirkung |
| --- | --- |
| `/play lied` | Spielt einen Titel, Link oder eine Playlist (bis 100 Lieder) |
| `/pause`, `/resume` | Pausieren und fortsetzen |
| `/skip` | Nächstes Lied |
| `/queue`, `/nowplaying` | Warteschlange und aktuelles Lied anzeigen |
| `/shuffle` | Warteschlange mischen |
| `/loop modus` | Lied oder Warteschlange wiederholen |
| `/dj modus` | DJ-Übergänge an- oder ausschalten |
| `/crossfade [sekunden]` | Länge der Überblendung im DJ-Modus, 1 bis 15 Sekunden (Standard 8, bei `/skip` höchstens 3) |
| `/recommend [nummer]` | 5 Vorschläge passend zum Verlauf, mit Nummer abspielen. Im DJ-Modus legt der Bot bei leerer Warteschlange selbst nach |
| `/remove position` | Lied aus der Warteschlange entfernen |
| `/stop` | Stoppen und Warteschlange leeren |
| `/leave` | Bot verlässt den Kanal |

Steuern kann nur, wer im selben Sprachkanal ist. Der Bot geht nach 1 Minute allein im Kanal oder nach 5 Minuten ohne Musik.

Lautstärke: Rechtsklick auf den Bot im Sprachkanal, jeder stellt sie für sich selbst ein.

## Verlauf

Lege einen Textkanal `musik-verlauf` an (anderer Name: `HISTORY_CHANNEL` in `.env`). Der Bot braucht dort „Kanal ansehen“, „Nachrichten senden“, „Links einbetten“ und „Nachrichtenverlauf anzeigen“. Er trägt jedes gespielte Lied ein. Für Vorschläge zählen nur die letzten 20 Nachrichten.

## Probleme

- **Lieder laden plötzlich nicht mehr:** YouTube ändert oft etwas. Dann yt-dlp aktualisieren und den Bot neu starten:

  ```bash
  npm run update-ytdlp
  ```

- **„YouTube blockiert den Bot“:** Kommt vor allem auf gemieteten Servern vor, zu Hause selten. Abhilfe: [Cookies exportieren](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies), als `cookies.txt` ablegen und `YTDLP_COOKIES` in `.env` setzen. Nimm dafür ein Zweitkonto, YouTube kann es sperren.
- **Spotify-Links** gehen nicht, weil Spotify kopiergeschützt ist. Einfach nach dem Titel suchen.

Das Abspielen über yt-dlp widerspricht den Nutzungsbedingungen von YouTube. Der Bot ist für den privaten Gebrauch gedacht, nicht als öffentlicher Bot.

## Entwicklung

`npm test` startet die Tests. Hintergründe zu technischen Entscheidungen stehen in [`vault/`](vault/Index.md).
