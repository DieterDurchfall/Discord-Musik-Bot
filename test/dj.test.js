import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TrackMixer } from '../src/dj.js';

const pcm = (value, frames) => {
  const buffer = Buffer.alloc(frames * 4);
  for (let i = 0; i < buffer.length; i += 2) buffer.writeInt16LE(value, i);
  return buffer;
};

async function run(input, { carry, keep = 0, takes = false }) {
  let tail = null;
  const mixer = new TrackMixer({ carry, holdback: () => keep, onTail: (t) => { tail = t; return takes; } });
  const out = [];
  mixer.on('data', (d) => out.push(d));
  const end = new Promise((resolve) => mixer.on('end', resolve));
  // In ungeraden Stücken, wie sie aus einer Pipe kommen können.
  for (let i = 0; i < input.length; i += 7) mixer.write(input.subarray(i, i + 7));
  mixer.end();
  await end;
  return { out: Buffer.concat(out), tail };
}

test('ohne DJ-Modus bleibt der Ton unverändert', async () => {
  const input = pcm(1000, 50);
  const { out } = await run(Buffer.from(input), {});
  assert.deepEqual(out, input);
});

test('das Ende wird zurückgehalten und an das nächste Lied übergeben', async () => {
  const { out, tail } = await run(pcm(1000, 50), { keep: 40, takes: true });
  assert.equal(out.length, 160);
  assert.equal(tail.length, 40);
});

test('ohne nächstes Lied wird das Ende normal ausgespielt', async () => {
  const { out } = await run(pcm(1000, 50), { keep: 40 });
  assert.equal(out.length, 200);
});

test('Überblendung geht vom alten zum neuen Lied', async () => {
  const { out } = await run(pcm(-8000, 200), { carry: pcm(8000, 100) });
  assert.equal(out.readInt16LE(0), 8000);
  assert.ok(Math.abs(out.readInt16LE(200)) < 200); // Mitte: beide gleich laut
  assert.equal(out.readInt16LE(400), -8000);
  assert.equal(out.length, 800);
});

test('sehr kurzes Lied blendet das alte trotzdem ganz aus', async () => {
  const { out } = await run(pcm(0, 10), { carry: pcm(8000, 100) });
  assert.equal(out.length, 400);
  assert.ok(out.readInt16LE(396) < 200);
});
