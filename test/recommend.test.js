import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHistory } from '../src/history.js';
import { recommend, videoId } from '../src/recommend.js';

const t = (id, title, extra = {}) => ({ title, url: `https://www.youtube.com/watch?v=${id.padEnd(11, 'x')}`, duration: 200, ...extra });

test('videoId liest YouTube-Links', () => {
  assert.equal(videoId('https://youtu.be/dQw4w9WgXcQ?t=1'), 'dQw4w9WgXcQ');
  assert.equal(videoId('https://soundcloud.com/a/b'), null);
});

test('Vorschläge ohne Bekanntes, Doppeltes, Überlanges und Livestreams', async () => {
  const history = [t('a', 'Band - Eins (Official Video)')];
  const load = {
    relatedTracks: async () => [
      t('a', 'Band - Eins (Official Video)'), t('b', 'Band - Eins [Lyrics]'), t('c', 'Zwei'), t('d', 'Zwei (Audio)'),
      t('e', 'Stundenmix', { duration: 3600 }), t('f', 'Live', { duration: null }), t('g', 'Drei'), t('h', 'Schon in der Liste'),
    ],
  };
  const result = await recommend(history, 5, [t('h', 'Schon in der Liste')], load);
  assert.deepEqual(result.map((r) => r.title), ['Zwei', 'Drei']);
});

test('ohne Verlauf keine Vorschläge', async () => {
  assert.deepEqual(await recommend([]), []);
});

test('Verlauf: nur die letzten 20 Nachrichten und nur eigene', async () => {
  let asked;
  const message = (author, title) => ({ author: { id: author }, embeds: [{ title, url: 'u' }] });
  const channel = {
    type: 0, name: 'musik-verlauf',
    messages: { fetch: async (o) => { asked = o.limit; return new Map([[2, message('bot', 'neu')], [1, message('fremd', 'x')], [0, message('bot', 'alt')]]); } },
  };
  const guild = { client: { user: { id: 'bot' } }, channels: { cache: [channel] } };
  assert.deepEqual((await readHistory(guild)).map((h) => h.title), ['alt', 'neu']);
  assert.equal(asked, 20);
  assert.equal(await readHistory({ channels: { cache: [] } }), null);
});
