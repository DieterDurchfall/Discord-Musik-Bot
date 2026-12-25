import { VoiceConnectionStatus, entersState, joinVoiceChannel } from '@discordjs/voice';
import {
  EmbedBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown,
} from 'discord.js';
import { GuildPlayer } from './player.js';
import { UserError, resolveTracks } from './ytdlp.js';

/** Ein Player pro Server (guildId -> GuildPlayer). */
export const players = new Map();

const COLOR = 0x5865f2;
const LOOP_LABELS = { off: 'aus', song: 'aktuelles Lied', queue: 'ganze Warteschlange' };

export function formatDuration(seconds) {
  if (seconds == null) return 'live/unbekannt';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function trackName(track) {
  const title = track.title.length > 80 ? `${track.title.slice(0, 79)}…` : track.title;
  return `**${escapeMarkdown(title)}** (${formatDuration(track.duration)})`;
}

const embed = (text) => ({ embeds: [new EmbedBuilder().setColor(COLOR).setDescription(text)] });

export function queueText(player) {
  const lines = [`▶️ ${trackName(player.current)}`];
  player.queue.slice(0, 15).forEach((t, i) => lines.push(`${i + 1}. ${trackName(t)}`));
  if (player.queue.length > 15) lines.push(`… und ${player.queue.length - 15} weitere`);
  if (player.loop !== 'off') lines.push(`🔁 Wiederholung: ${LOOP_LABELS[player.loop]}`);
  return lines.join('\n');
}

function announcer(textChannel) {
  return ({ type, track, message }) => {
    const text = type === 'playing'
      ? `🎶 Jetzt läuft ${trackName(track)}${track.requestedBy ? `, gewünscht von <@${track.requestedBy}>` : ''}`
      : `⚠️ ${trackName(track)}: ${message}`;
    textChannel?.send(embed(text)).catch((error) => console.error('Nachricht nicht gesendet:', error.message));
  };
}

/** Sprachkanal des Nutzers. Wirft, wenn der Bot schon woanders spielt. */
function requireVoice(interaction) {
  const channel = interaction.member.voice.channel;
  if (!channel) throw new UserError('Geh zuerst in einen Sprachkanal.');
  const player = players.get(interaction.guildId);
  if (player && player.channelId !== channel.id) {
    throw new UserError(`Ich spiele gerade in <#${player.channelId}>. Komm dazu!`);
  }
  return channel;
}

function requirePlaying(interaction) {
  const player = players.get(interaction.guildId);
  if (!player?.current) throw new UserError('Gerade läuft nichts.');
  return player;
}

/** Für alles, was die Wiedergabe steuert: nur wer mithört, darf das. */
function requireControl(interaction) {
  const player = requirePlaying(interaction);
  requireVoice(interaction);
  return player;
}

async function getPlayer(interaction, channel) {
  const { guildId } = interaction;
  let player = players.get(guildId);
  if (!player) {
    const connection = joinVoiceChannel({
      channelId: channel.id, guildId, adapterCreator: channel.guild.voiceAdapterCreator, selfDeaf: true,
    });
    player = new GuildPlayer({
      connection, announce: announcer(interaction.channel), onDestroy: () => players.delete(guildId),
    });
    players.set(guildId, player);
  }
  try {
    await entersState(player.connection, VoiceConnectionStatus.Ready, 20_000);
  } catch (error) {
    console.error('Verbindung fehlgeschlagen:', error.message);
    player.destroy();
    throw new UserError('Ich konnte dem Sprachkanal nicht beitreten.');
  }
  return player;
}

const command = (name, description) => new SlashCommandBuilder()
  .setName(name).setDescription(description).setContexts(InteractionContextType.Guild);

export const commands = [
  {
    data: command('play', 'Spielt ein Lied oder eine Playlist')
      .addStringOption((o) => o.setName('lied').setDescription('Titel oder Link (YouTube, SoundCloud, Bandcamp)')
        .setRequired(true).setMaxLength(500)),
    async run(interaction) {
      const channel = requireVoice(interaction);
      const missing = channel.permissionsFor(interaction.guild.members.me)
        ?.missing([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]);
      if (!missing || missing.length) throw new UserError('Mir fehlen Rechte in deinem Sprachkanal (Ansehen, Verbinden, Sprechen).');

      await interaction.deferReply();
      const { tracks, playlist } = await resolveTracks(interaction.options.getString('lied'));
      // Während der Suche kann sich etwas geändert haben.
      const player = await getPlayer(interaction, requireVoice(interaction));
      for (const track of tracks) track.requestedBy = interaction.user.id;
      player.enqueue(tracks);
      return embed(playlist
        ? `➕ ${tracks.length} Lieder aus **${escapeMarkdown(playlist)}** hinzugefügt`
        : `➕ ${trackName(tracks[0])} hinzugefügt`);
    },
  },
  {
    data: command('skip', 'Überspringt das aktuelle Lied'),
    run(interaction) {
      const player = requireControl(interaction);
      const { current } = player;
      player.skip();
      return embed(`⏭️ ${trackName(current)} übersprungen`);
    },
  },
  {
    data: command('pause', 'Pausiert die Musik'),
    run(interaction) {
      if (!requireControl(interaction).pause()) throw new UserError('Die Musik ist schon pausiert oder lädt noch.');
      return embed('⏸️ Pausiert. Weiter mit `/resume`.');
    },
  },
  {
    data: command('resume', 'Setzt die Musik fort'),
    run(interaction) {
      if (!requireControl(interaction).resume()) throw new UserError('Die Musik ist nicht pausiert.');
      return embed('▶️ Weiter geht’s');
    },
  },
  {
    data: command('queue', 'Zeigt die Warteschlange'),
    run: (interaction) => embed(queueText(requirePlaying(interaction))),
  },
  {
    data: command('nowplaying', 'Zeigt das aktuelle Lied'),
    run(interaction) {
      const player = requirePlaying(interaction);
      return embed(`${player.paused ? '⏸️' : '🎶'} ${trackName(player.current)}\n`
        + `Position: ${formatDuration(player.position)}\n${player.current.url}`);
    },
  },
  {
    data: command('shuffle', 'Mischt die Warteschlange'),
    run(interaction) {
      requireControl(interaction).shuffle();
      return embed('🔀 Warteschlange gemischt');
    },
  },
  {
    data: command('loop', 'Wiederholt das Lied oder die Warteschlange')
      .addStringOption((o) => o.setName('modus').setDescription('Was soll wiederholt werden?').setRequired(true)
        .addChoices(...Object.entries(LOOP_LABELS).map(([value, name]) => ({ name, value })))),
    run(interaction) {
      const player = requireControl(interaction);
      player.loop = interaction.options.getString('modus');
      return embed(`🔁 Wiederholung: ${LOOP_LABELS[player.loop]}`);
    },
  },
  {
    data: command('remove', 'Entfernt ein Lied aus der Warteschlange')
      .addIntegerOption((o) => o.setName('position').setDescription('Nummer aus /queue').setRequired(true).setMinValue(1)),
    run(interaction) {
      const track = requireControl(interaction).remove(interaction.options.getInteger('position'));
      if (!track) throw new UserError('Diese Position gibt es nicht.');
      return embed(`🗑️ ${trackName(track)} entfernt`);
    },
  },
  {
    data: command('stop', 'Stoppt die Musik und leert die Warteschlange'),
    run(interaction) {
      requireControl(interaction).stop();
      return embed('⏹️ Gestoppt');
    },
  },
  {
    data: command('leave', 'Der Bot verlässt den Sprachkanal'),
    run(interaction) {
      const player = players.get(interaction.guildId);
      if (!player) throw new UserError('Ich bin in keinem Sprachkanal.');
      requireVoice(interaction);
      player.destroy();
      return embed('👋 Bis bald!');
    },
  },
];

const byName = new Map(commands.map((c) => [c.data.name, c]));

export async function handleInteraction(interaction) {
  if (!interaction.isChatInputCommand() || !interaction.inCachedGuild()) return;
  let reply;
  try {
    reply = await byName.get(interaction.commandName)?.run(interaction);
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    const message = error instanceof UserError ? error.message : 'Da ist etwas schiefgelaufen.';
    reply = { ...embed(`❌ ${message}`), flags: MessageFlags.Ephemeral };
  }
  if (!reply) return;
  try {
    if (interaction.deferred) {
      const { flags, ...rest } = reply; // nachträglich nicht mehr änderbar
      await interaction.editReply(rest);
    } else {
      await interaction.reply(reply);
    }
  } catch (error) {
    console.error('Antwort fehlgeschlagen:', error.message);
  }
}
