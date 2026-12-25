// Lädt die passende yt-dlp-Datei nach bin/ (enthält alles Nötige, kein Python erforderlich).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { YTDLP_PATH } from '../src/ytdlp.js';

const BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const ASSETS = {
  'win32-x64': 'yt-dlp.exe',
  'win32-arm64': 'yt-dlp_arm64.exe',
  'darwin-x64': 'yt-dlp_macos',
  'darwin-arm64': 'yt-dlp_macos',
  'linux-x64': 'yt-dlp_linux',
  'linux-arm64': 'yt-dlp_linux_aarch64',
};

async function download(name) {
  const res = await fetch(`${BASE}/${name}`);
  if (!res.ok) throw new Error(`Download von ${name} fehlgeschlagen: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

if (existsSync(YTDLP_PATH) && !process.argv.includes('--force')) process.exit(0);

const asset = ASSETS[`${process.platform}-${process.arch}`];
if (!asset) {
  console.error(`Kein yt-dlp für ${process.platform}-${process.arch}. Bitte selbst installieren und YTDLP_PATH setzen.`);
  process.exit(1);
}

console.log(`Lade ${asset} ...`);
const [file, sums] = await Promise.all([download(asset), download('SHA2-256SUMS')]);
const expected = sums.toString().split('\n').map((l) => l.trim().split(/\s+/)).find(([, name]) => name === asset)?.[0];
if (createHash('sha256').update(file).digest('hex') !== expected) {
  throw new Error('Prüfsumme von yt-dlp stimmt nicht, Datei wird nicht verwendet.');
}
await mkdir(path.dirname(YTDLP_PATH), { recursive: true });
await writeFile(`${YTDLP_PATH}.tmp`, file, { mode: 0o755 });
await rename(`${YTDLP_PATH}.tmp`, YTDLP_PATH);
console.log(`yt-dlp gespeichert: ${YTDLP_PATH}`);
