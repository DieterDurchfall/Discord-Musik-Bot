import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';

const execFileAsync = promisify(execFile);

export const YTDLP_PATH = process.env.YTDLP_PATH
  || path.join(import.meta.dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

export const MAX_PLAYLIST = 100;
const ALLOWED_HOSTS = ['youtube.com', 'youtu.be', 'soundcloud.com', 'bandcamp.com'];
// Groß genug, um ein Lied sofort ganz zu laden. Sonst bremst die Wiedergabe den
// Download aus und die Gegenseite trennt bei langen Liedern oder Pausen.
const DOWNLOAD_BUFFER = 64 * 1024 * 1024;

/** Fehler, dessen Text direkt im Chat angezeigt werden darf. */
export class UserError extends Error {}

function baseArgs() {
  const args = [
    '--ignore-config', '--no-warnings', '--no-playlist',
    // Kein "generic"-Extractor: Der würde beliebige Adressen abrufen, auch im Heimnetz.
    '--use-extractors', 'default,-generic',
    // YouTube braucht eine JavaScript-Laufzeit, wir nehmen das laufende Node.
    '--js-runtimes', `node:${process.execPath}`,
    '--ffmpeg-location', ffmpegPath,
  ];
  if (process.env.YTDLP_COOKIES) args.push('--cookies', process.env.YTDLP_COOKIES);
  return args;
}

/** Macht aus der Eingabe ein yt-dlp-Ziel: erlaubter Link oder YouTube-Suche. */
export function toTarget(input) {
  const query = input.trim();
  if (!query) throw new UserError('Bitte gib einen Titel oder Link an.');
  if (!/^https?:\/\//i.test(query)) return `ytsearch1:${query}`;

  let host;
  try {
    host = new URL(query).hostname.toLowerCase();
  } catch {
    throw new UserError('Das ist kein gültiger Link.');
  }
  if (!ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
    throw new UserError('Diese Seite wird nicht unterstützt. Möglich sind YouTube, SoundCloud und Bandcamp, oder such einfach nach dem Titel.');
  }
  return query;
}

/** Wandelt die JSON-Ausgabe von yt-dlp in Tracks um. */
export function parseTracks(info) {
  const entries = info.entries ?? [info];
  return entries
    .filter((e) => e && !['[Private video]', '[Deleted video]'].includes(e.title))
    .map((e) => ({ title: e.title ?? e.webpage_url ?? e.url, url: e.webpage_url ?? e.url, duration: e.duration ?? null }))
    .filter((t) => t.url);
}

export function explainError(stderr) {
  if (/not a bot/i.test(stderr)) return 'YouTube blockiert den Bot gerade (siehe README, Abschnitt „Probleme“).';
  if (/private video|video unavailable|not available/i.test(stderr)) return 'Das Lied ist nicht verfügbar.';
  if (/confirm your age|age.restricted/i.test(stderr)) return 'Das Video hat eine Altersbeschränkung.';
  if (/no suitable extractor/i.test(stderr)) return 'Mit diesem Link kann ich nichts anfangen. Kurzlinks bitte im Browser öffnen und den vollen Link nehmen.';
  return 'Das Lied konnte nicht geladen werden.';
}

export async function resolveTracks(input) {
  const target = toTarget(input);
  let stdout;
  try {
    ({ stdout } = await execFileAsync(
      YTDLP_PATH,
      [...baseArgs(), '--flat-playlist', '--playlist-end', String(MAX_PLAYLIST), '-J', '--', target],
      { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
    ));
  } catch (error) {
    console.error('yt-dlp:', error.stderr || error.message);
    throw new UserError(explainError(error.stderr ?? ''));
  }
  const info = JSON.parse(stdout);
  const tracks = info ? parseTracks(info) : [];
  if (!tracks.length) throw new UserError('Dazu habe ich nichts gefunden.');
  return { tracks, playlist: tracks.length > 1 ? info.title ?? 'Playlist' : null };
}

/**
 * Startet yt-dlp -> ffmpeg und liefert Ogg/Opus.
 * `done` löst mit einer Fehlermeldung auf, oder mit null, wenn alles gut ging.
 */
export function openStream(url) {
  const ytdlp = spawn(YTDLP_PATH, [...baseArgs(), '--quiet', '-f', 'bestaudio/best', '-o', '-', '--', url], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ffmpeg = spawn(ffmpegPath, [
    '-loglevel', 'error', '-i', 'pipe:0', '-vn',
    '-c:a', 'libopus', '-b:a', '96k', '-ar', '48000', '-ac', '2', '-f', 'ogg', 'pipe:1',
  ], { stdio: ['pipe', 'pipe', 'pipe'] });

  let killed = false;
  let stderr = '';
  for (const proc of [ytdlp, ffmpeg]) {
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  }
  const buffer = new PassThrough({ highWaterMark: DOWNLOAD_BUFFER });
  // Beim Überspringen reißen die Pipes ab, das ist kein Fehler.
  for (const s of [ytdlp.stdout, buffer, ffmpeg.stdin, ffmpeg.stdout]) s.on('error', () => {});
  ytdlp.stdout.pipe(buffer).pipe(ffmpeg.stdin);

  const exit = (proc) => once(proc, 'close').then(([code]) => code, (error) => {
    stderr += error.message;
    buffer.end(); // Programm ließ sich nicht starten: ffmpeg nicht ewig warten lassen
    return -1;
  });
  const done = Promise.all([exit(ytdlp), exit(ffmpeg)]).then((codes) => {
    if (killed || codes.every((c) => c === 0)) return null;
    console.error('Wiedergabefehler:', stderr);
    return explainError(stderr);
  });

  return {
    stream: ffmpeg.stdout,
    done,
    kill() {
      killed = true;
      ytdlp.stdout.destroy();
      buffer.destroy();
      ytdlp.kill();
      ffmpeg.kill('SIGKILL');
    },
  };
}
