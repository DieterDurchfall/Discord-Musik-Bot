import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { BYTES_PER_SECOND, Deck, MAX_FADE, Mixer, RAMP } from '../src/dj.js';

/** Sinuston als PCM. Ein Sprung oder eine Lücke fällt darin sofort auf. */
function tone(seconds, hz = 220, level = 10000) {
  const pcm = Buffer.alloc(seconds * BYTES_PER_SECOND);
  for (let i = 0; i < pcm.length; i += 4) {
    const v = Math.round(Math.sin((i / 4 / 48000) * 2 * Math.PI * hz) * level);
    pcm.writeInt16LE(v, i);
    pcm.writeInt16LE(v, i + 2);
  }
  return pcm;
}

function source(pcm, { delay = 0 } = {}) {
  const stream = new PassThrough({ highWaterMark: 1 << 26 });
  // Ungerade Stücke, wie sie aus einer Pipe kommen können.
  setTimeout(() => { for (let i = 0; i < pcm.length; i += 10_001) stream.write(pcm.subarray(i, i + 10_001)); stream.end(); }, delay);
  return { stream, done: Promise.resolve(null), kill() {} };
}

/** Spielt die Lieder nacheinander und liefert die Samples des linken Kanals. */
async function mix(sources, { fade = 0, wait = false, length = RAMP } = {}) {
  const decks = sources.map((s) => new Deck(s));
  const mixer = new Mixer({
    fadeLength: () => (decks.length ? fade : 0),
    onEnding: () => { const deck = decks.shift(); if (deck) mixer.play(deck, { length, wait }); else mixer.finish(); },
  });
  mixer.play(decks.shift());
  const out = [];
  for await (const chunk of mixer) {
    out.push(chunk);
    await new Promise((r) => setImmediate(r));
  }
  const pcm = Buffer.concat(out);
  return Array.from({ length: pcm.length / 4 }, (_, i) => pcm.readInt16LE(i * 4));
}

const biggestJump = (s) => s.reduce((max, v, i) => (i ? Math.max(max, Math.abs(v - s[i - 1])) : 0), 0);
/** Leiseste 20 ms zwischen `from` und `to` Sekunden. */
function quietest(s, from, to) {
  let min = Infinity;
  for (let i = from * 48000; i + 960 <= to * 48000; i += 960) min = Math.min(min, Math.max(...s.slice(i, i + 960).map(Math.abs)));
  return min;
}

test('Überblendung ohne Lücke und ohne Sprung', async () => {
  const s = await mix([source(tone(4)), source(tone(4, 330))], { fade: 2 * BYTES_PER_SECOND, length: 2 * BYTES_PER_SECOND, wait: true });
  assert.ok(Math.abs(s.length / 48000 - 6) < 0.1, `Länge ${s.length / 48000}`);
  assert.ok(quietest(s, 0.1, 5.8) > 5000, 'Lücke im Übergang');
  assert.ok(biggestJump(s) < 900, `Sprung ${biggestJump(s)}`); // reine Töne: höchstens ~720
});

test('lädt das neue Lied noch, läuft das alte weiter', async () => {
  const s = await mix([source(tone(4)), source(tone(3, 330), { delay: 60 })], { fade: 3 * BYTES_PER_SECOND, length: 3 * BYTES_PER_SECOND, wait: true });
  assert.ok(quietest(s, 0.1, 3.5) > 5000);
  assert.ok(biggestJump(s) < 900);
});

test('ohne DJ-Modus laufen die Lieder ungekürzt nacheinander', async () => {
  const s = await mix([source(tone(1.25)), source(tone(1))]);
  assert.ok(s.length >= 2.25 * 48000);
  assert.ok(Math.max(...s) >= 9990);
});

test('ein leeres Lied beendet den Strom, statt zu hängen', async () => {
  assert.ok((await mix([source(Buffer.alloc(0))])).length < 48000);
});

test('auch die längste Überblendung hat keine Lücke', async () => {
  const fade = MAX_FADE * BYTES_PER_SECOND;
  const s = await mix([source(tone(20)), source(tone(20, 330))], { fade, length: fade, wait: true });
  assert.ok(Math.abs(s.length / 48000 - 25) < 0.1, `Länge ${s.length / 48000}`);
  assert.ok(quietest(s, 0.1, 24.5) > 5000);
  assert.ok(biggestJump(s) < 900);
});
