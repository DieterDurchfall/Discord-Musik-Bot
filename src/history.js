// Der Verlauf steht in einem eigenen Textkanal und übersteht so jeden Neustart.
import { ChannelType, EmbedBuilder, MessageFlags } from 'discord.js';

/** Nur so viele Nachrichten zählen, damit alte Vorlieben nicht alles bestimmen. */
export const HISTORY_LIMIT = 20;
const AUTO_MARK = 'automatisch vorgeschlagen';

export const channelName = () => process.env.HISTORY_CHANNEL || 'musik-verlauf';

export const findChannel = (guild) => guild.channels.cache.find(
  (c) => c.type === ChannelType.GuildText && c.name === channelName(),
) ?? null;

export async function record(guild, track) {
  const embed = new EmbedBuilder().setTitle(track.title.slice(0, 256)).setURL(track.url);
  if (track.auto) embed.setFooter({ text: AUTO_MARK });
  await findChannel(guild)?.send({ embeds: [embed], flags: MessageFlags.SuppressNotifications });
}

/** Die Lieder aus den letzten Nachrichten, ältestes zuerst. `null` ohne Verlaufskanal. */
export async function readHistory(guild) {
  const channel = findChannel(guild);
  if (!channel) return null;
  const messages = await channel.messages.fetch({ limit: HISTORY_LIMIT, cache: false });
  return [...messages.values()]
    // Nur eigene Einträge: Fremde Nachrichten sollen keine Links einschleusen.
    .filter((m) => m.author.id === guild.client.user.id && m.embeds[0]?.url && m.embeds[0]?.title)
    .map(({ embeds: [e] }) => ({ title: e.title, url: e.url, auto: e.footer?.text === AUTO_MARK }))
    .reverse();
}
