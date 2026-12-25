import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands, formatDuration, handleInteraction, players, queueText } from '../src/commands.js';

const t = (title) => ({ title, url: 'u', duration: 61 });

function interaction(commandName, voiceChannel) {
  return {
    commandName, guildId: 'g', replies: [],
    isChatInputCommand: () => true, inCachedGuild: () => true,
    member: { voice: { channel: voiceChannel } },
    async reply(r) { this.replies.push(r.embeds[0].data.description); },
  };
}

test('alle Befehle sind gültig und eindeutig', () => {
  const names = commands.map((c) => c.data.toJSON().name);
  assert.equal(new Set(names).size, names.length);
});

test('formatDuration', () => {
  assert.equal(formatDuration(61.7), '1:01');
  assert.equal(formatDuration(3661), '1:01:01');
  assert.equal(formatDuration(null), 'live/unbekannt');
});

test('volle Warteschlange passt in ein Embed', () => {
  const text = queueText({ current: t('x'), queue: Array(100).fill(t('*'.repeat(300))), loop: 'queue' });
  assert.ok(text.length <= 4096);
  assert.match(text, /85 weitere/);
});

test('nur wer mithört, darf steuern', async () => {
  let skipped = 0;
  players.set('g', { current: t('Lied'), channelId: '1', skip: () => { skipped++; } });
  const outside = interaction('skip', null);
  await handleInteraction(outside);
  assert.match(outside.replies[0], /Sprachkanal/);
  const elsewhere = interaction('skip', { id: '2' });
  await handleInteraction(elsewhere);
  assert.match(elsewhere.replies[0], /<#1>/);
  assert.equal(skipped, 0);
  await handleInteraction(interaction('skip', { id: '1' }));
  assert.equal(skipped, 1);
  players.clear();
});

test('crossfade stellt den laufenden Player um und merkt sich den Wert', async () => {
  const player = { current: t('Lied'), channelId: '1', fade: 8 };
  players.set('g', player);
  const run = async (seconds, channel) => {
    const i = interaction('crossfade', channel);
    i.options = { getInteger: () => seconds };
    await handleInteraction(i);
    return i.replies[0];
  };
  assert.match(await run(null, null), /8 Sekunden/);
  assert.match(await run(12, null), /Sprachkanal/);
  assert.equal(player.fade, 8);
  assert.match(await run(12, { id: '1' }), /12 Sekunden/);
  assert.equal(player.fade, 12);
  assert.match(await run(null, null), /12 Sekunden/);
  players.clear();
});
