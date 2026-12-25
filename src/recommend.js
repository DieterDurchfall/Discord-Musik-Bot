// Vorschläge aus dem Verlauf: YouTube stellt zu jedem Video einen "Mix" ähnlicher Titel zusammen.
import { relatedTracks, resolveTracks } from './ytdlp.js';

const MAX_SECONDS = 10 * 60; // längere Videos sind meist Zusammenschnitte
const SEEDS = 5;

export const videoId = (url) => url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/)([\w-]{11})/)?.[1] ?? null;

/** Gleiches Lied in anderem Upload erkennen. */
export const titleKey = (title) => title.toLowerCase()
  .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
  .replace(/official|music|video|audio|lyrics|remastered/g, '')
  .replace(/[^\p{L}\p{N}]/gu, '') || title;

export function pickNew(candidates, known, count) {
  const ids = new Set(known.map((t) => videoId(t.url) ?? t.url));
  const titles = new Set(known.map((t) => titleKey(t.title)));
  const picked = [];
  for (const track of candidates) {
    if (picked.length >= count) break;
    const id = videoId(track.url) ?? track.url;
    const key = titleKey(track.title);
    if (ids.has(id) || titles.has(key) || !track.duration || track.duration > MAX_SECONDS) continue;
    ids.add(id);
    titles.add(key);
    picked.push(track);
  }
  return picked;
}

/**
 * Bis zu `count` Vorschläge zu `history` (ältestes zuerst). Ausgangspunkt ist eines der zuletzt selbst
 * gewünschten Lieder, damit sich die Automatik nicht immer weiter entfernt.
 * `exclude` sind Lieder, die zusätzlich nicht vorkommen sollen.
 */
export async function recommend(history, count = 5, exclude = [], load = { relatedTracks, resolveTracks }) {
  if (!history.length) return [];
  const wished = history.filter((t) => !t.auto);
  const seeds = (wished.length ? wished : history).slice(-SEEDS);
  const seed = seeds[Math.floor(Math.random() * seeds.length)];
  // SoundCloud und Bandcamp haben keinen Mix, dann über den Titel zu YouTube.
  const id = videoId(seed.url) ?? videoId((await load.resolveTracks(seed.title)).tracks[0].url);
  if (!id) return [];
  return pickNew(await load.relatedTracks(id), [...history, ...exclude], count);
}
