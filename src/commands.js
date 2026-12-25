import { VoiceConnectionStatus, entersState, joinVoiceChannel } from '@discordjs/voice';
import {
  EmbedBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown,
} from 'discord.js';
import { DEFAULT_FADE, MAX_FADE } from './dj.js';
import { channelName, readHistory, record } from './history.js';
import { GuildPlayer } from './player.js';
import { recommend } from './recommend.js';
import { UserError, resolveTracks } from './ytdlp.js';

/** Ein Player pro Server (guildId -> GuildPlayer). */
export const players = new Map();
/** Server mit eingeschaltetem DJ-Modus, bleibt bis zum Neustart des Bots. */
const djGuilds = new Set();
/** Eingestellte Überblendung in Sekunden, ebenfalls bis zum Neustart. */
const fades = new Map();
/** Zuletzt angezeigte Vorschläge je Server, für /recommend nummer. */
const suggestions = new Map();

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

function announcer(textChannel, guild) {
  return ({ type, track, message }) => {
    if (type === 'playing') record(guild, track).catch((error) => console.error('Verlauf nicht gespeichert:', error.message));
    const text = type === 'playing'
      ? `🎶 Jetzt läuft ${trackName(track)}${track.requestedBy ? `, gewünscht von <@${track.requestedBy}>` : ''}${track.auto ? ', automatisch vorgeschlagen' : ''}`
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
      connection, announce: announcer(interaction.channel, interaction.guild), onDestroy: () => players.delete(guildId),
      dj: djGuilds.has(guildId),
      fade: fades.get(guildId),
      suggest: async (current) => {
        // Das laufende Lied steht vielleicht noch nicht im Verlaufskanal.
        const history = await readHistory(interaction.guild) ?? [];
        if (!history.some((t) => t.url === current.url)) history.push(current);
        const [track] = await recommend(history, 1);
        return track && { ...track, auto: true };
      },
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
      player.dj = player.dj; // Vorgeladenes Lied an den neuen Modus anpassen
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
    data: command('dj', 'Blendet die Lieder wie ein DJ ineinander')
      .addStringOption((o) => o.setName('modus').setDescription('An oder aus?').setRequired(true)
        .addChoices({ name: 'an', value: 'an' }, { name: 'aus', value: 'aus' })),
    run(interaction) {
      requireVoice(interaction);
      const on = interaction.options.getString('modus') === 'an';
      if (on) djGuilds.add(interaction.guildId);
      else djGuilds.delete(interaction.guildId);
      const player = players.get(interaction.guildId);
      if (player) player.dj = on;
      return embed(on ? '🎧 DJ-Modus an: Die Lieder werden ineinander geblendet.' : 'DJ-Modus aus.');
    },
  },
  {
    data: command('crossfade', 'Stellt ein, wie lange die Lieder im DJ-Modus ineinander übergehen')
      .addIntegerOption((o) => o.setName('sekunden').setDescription('Ohne Angabe wird der aktuelle Wert angezeigt')
        .setMinValue(1).setMaxValue(MAX_FADE)),
    run(interaction) {
      const { guildId } = interaction;
      const seconds = interaction.options.getInteger('sekunden');
      if (seconds) {
        requireVoice(interaction);
        fades.set(guildId, seconds);
        const player = players.get(guildId);
        if (player) player.fade = seconds;
      }
      const hint = djGuilds.has(guildId) ? '' : '\nWirkt nur im DJ-Modus, einschalten mit `/dj an`.';
      return embed(`🎚️ Überblendung: ${fades.get(guildId) ?? DEFAULT_FADE} Sekunden${hint}`);
    },
  },
  {
    data: command('recommend', 'Schlägt Lieder passend zum Verlauf vor')
      .addIntegerOption((o) => o.setName('nummer').setDescription('Diesen Vorschlag abspielen').setMinValue(1).setMaxValue(5)),
    async run(interaction) {
      const { guildId } = interaction;
      const number = interaction.options.getInteger('nummer');
      if (number) {
        const channel = requireVoice(interaction);
        const choice = suggestions.get(guildId)?.[number - 1];
        if (!choice) throw new UserError('Lass dir zuerst mit `/recommend` Vorschläge anzeigen.');
        await interaction.deferReply();
        const player = await getPlayer(interaction, channel);
        player.enqueue([{ ...choice, requestedBy: interaction.user.id }]);
        return embed(`➕ ${trackName(choice)} hinzugefügt`);
      }
      await interaction.deferReply();
      let history;
      let tracks;
      try {
        history = await readHistory(interaction.guild);
        const player = players.get(guildId);
        const planned = player ? [player.current, ...player.queue].filter(Boolean) : [];
        tracks = history && await recommend(history, 5, planned);
      } catch (error) {
        console.error('Vorschläge:', error.message);
        throw new UserError('Ich konnte gerade keine Vorschläge laden.');
      }
      if (!history) throw new UserError(`Lege zuerst einen Textkanal namens \`${channelName()}\` an, dort speichere ich den Verlauf.`);
      if (!tracks.length) throw new UserError('Noch keine Vorschläge. Spiel zuerst ein paar Lieder.');
      suggestions.set(guildId, tracks);
      return embed([...tracks.map((t, i) => `${i + 1}. ${trackName(t)}`), 'Abspielen mit `/recommend nummer`'].join('\n'));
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
