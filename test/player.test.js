// Spielt durch echtes ffmpeg und den echten AudioPlayer, nur Discord und yt-dlp sind ersetzt.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { NoSubscriberBehavior, createAudioPlayer } from '@discordjs/voice';

process.env.YTDLP_PATH = path.join(import.meta.dirname, 'fake-ytdlp.js');
const { GuildPlayer } = await import('../src/player.js');

const track = (name) => ({ title: name, url: `https://youtu.be/${name}`, duration: 1 });
let player;
afterEach(() => player.destroy());

function setup() {
  const events = [];
  const connection = Object.assign(new EventEmitter(), {
    state: { status: 'ready' },
    joinConfig: { channelId: '1' },
    subscribe() {},
    destroy() { this.state.status = 'destroyed'; },
  });
  player = new GuildPlayer({
    connection,
    announce: (e) => events.push(`${e.type}:${e.track.title}`),
    audioPlayer: createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } }),
  });
  return events;
}

async function until(condition) {
  const end = Date.now() + 15_000;
  while (!condition()) {
    assert.ok(Date.now() < end, `Zeit abgelaufen bei: ${condition}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const playing = () => player.audio.state.status === 'playing';

test('spielt nacheinander und überspringt defekte Lieder trotz Wiederholung', async () => {
  const events = setup();
  player.loop = 'song';
  player.enqueue([track('kaputt'), track('a'), track('b')]);
  await until(() => events.length >= 4);
  assert.deepEqual(events.slice(0, 4), ['playing:kaputt', 'error:kaputt', 'playing:a', 'playing:a']);
  player.loop = 'off';
  await until(() => !player.current);
  assert.equal(events.at(-1), 'playing:b');
  assert.ok(!events.includes('error:a'));
});

test('skip funktioniert auch bei Pause und Wiederholung, ohne Fehlermeldung', async () => {
  const events = setup();
  player.loop = 'song';
  player.enqueue([track('lang1'), track('lang2')]);
  await until(playing);
  assert.ok(player.pause());
  assert.ok(player.paused);
  player.skip();
  await until(() => player.current?.title === 'lang2' && playing());
  assert.deepEqual(events, ['playing:lang1', 'playing:lang2']);
});

test('stop leert alles, danach kann wieder gespielt werden', async () => {
  setup();
  player.enqueue([track('lang1'), track('lang2')]);
  await until(playing);
  player.stop();
  await until(() => !player.current);
  assert.equal(player.queue.length, 0);
  player.enqueue([track('lang3')]);
  await until(playing);
  assert.equal(player.current.title, 'lang3');
});

test('remove und loop queue', async () => {
  setup();
  player.enqueue([track('lang1'), track('b'), track('lang3')]);
  assert.equal(player.remove(1).title, 'b');
  assert.equal(player.remove(9), undefined);
  player.loop = 'queue';
  await until(playing);
  player.skip();
  await until(() => player.current?.title === 'lang3');
  assert.deepEqual(player.queue.map((t) => t.title), ['lang1']);
});
