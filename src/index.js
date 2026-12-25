import { existsSync } from 'node:fs';
import { Client, Events, GatewayIntentBits, OAuth2Scopes, PermissionFlagsBits } from 'discord.js';

// Vor den übrigen Modulen laden, damit sie die Werte aus .env sehen.
if (existsSync('.env')) process.loadEnvFile('.env');
const { commands, handleInteraction, players } = await import('./commands.js');

const ALONE_TIMEOUT = 60_000;

if (!process.env.DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN fehlt. Kopiere .env.example nach .env und trage den Token ein.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });

client.once(Events.ClientReady, async () => {
  console.log(`Angemeldet als ${client.user.tag}`);
  console.log('Einladungslink:', client.generateInvite({
    scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
    permissions: [
      PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.Connect, PermissionFlagsBits.Speak,
    ],
  }));
  try {
    await client.application.commands.set(commands.map((c) => c.data));
  } catch (error) {
    console.error('Befehle konnten nicht registriert werden:', error);
  }
});

client.on(Events.InteractionCreate, handleInteraction);
client.on(Events.Error, (error) => console.error('Discord:', error));

// Verlässt den Kanal, wenn eine Minute lang niemand mehr zuhört.
const aloneTimers = new Map();
client.on(Events.VoiceStateUpdate, ({ guild }) => {
  clearTimeout(aloneTimers.get(guild.id));
  aloneTimers.delete(guild.id);
  const isAlone = () => {
    const player = players.get(guild.id);
    const channel = player && guild.channels.cache.get(player.channelId);
    return Boolean(channel) && !channel.members.some((m) => !m.user.bot);
  };
  if (!isAlone()) return;
  aloneTimers.set(guild.id, setTimeout(() => {
    aloneTimers.delete(guild.id);
    if (isAlone()) players.get(guild.id).destroy();
  }, ALONE_TIMEOUT));
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    for (const player of [...players.values()]) player.destroy();
    await client.destroy();
    process.exit(0);
  });
}

try {
  await client.login(process.env.DISCORD_TOKEN);
} catch (error) {
  console.error('Anmeldung fehlgeschlagen. Stimmt der Token in .env?', error.message);
  process.exit(1);
}
