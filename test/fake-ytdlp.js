#!/usr/bin/env node
// Ersatz für yt-dlp in den Tests: liefert einen Ton oder einen Fehler.
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const url = process.argv.at(-1);
if (url.includes('kaputt')) {
  console.error('ERROR: Video unavailable');
  process.exit(1);
}
const seconds = url.includes('lang') ? 600 : 1;
spawnSync(ffmpegPath, ['-loglevel', 'error', '-f', 'lavfi', '-i', `sine=duration=${seconds}`, '-f', 'wav', 'pipe:1'], { stdio: ['ignore', 'inherit', 'inherit'] });
