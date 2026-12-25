import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UserError, explainError, parseTracks, toTarget } from '../src/ytdlp.js';

test('Text wird zur YouTube-Suche, auch wenn er wie eine Option aussieht', () => {
  assert.equal(toTarget('  never gonna give you up '), 'ytsearch1:never gonna give you up');
  assert.equal(toTarget('--exec rm'), 'ytsearch1:--exec rm');
});

test('nur erlaubte Seiten werden abgerufen', () => {
  for (const url of ['https://youtu.be/x', 'https://music.youtube.com/watch?v=x', 'https://band.bandcamp.com/track/y']) {
    assert.equal(toTarget(url), url);
  }
  for (const url of ['http://localhost/', 'http://192.168.0.1/', 'https://youtube.com.evil.test/', 'https://evilyoutube.com/', 'https://', ' ']) {
    assert.throws(() => toTarget(url), UserError, url);
  }
});

test('parseTracks: Einzelvideo und Playlist ohne gelöschte Einträge', () => {
  assert.deepEqual(parseTracks({ title: 'A', webpage_url: 'u', duration: 3 }), [{ title: 'A', url: 'u', duration: 3 }]);
  const list = parseTracks({ entries: [{ title: 'A', url: 'a' }, { title: '[Private video]', url: 'b' }, null] });
  assert.deepEqual(list, [{ title: 'A', url: 'a', duration: null }]);
});

test('explainError erkennt die Bot-Sperre von YouTube', () => {
  assert.match(explainError("Sign in to confirm you're not a bot"), /blockiert/);
});
