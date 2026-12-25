import {
  AudioPlayerStatus, StreamType, VoiceConnectionStatus,
  createAudioPlayer, createAudioResource, entersState,
} from '@discordjs/voice';
import { openStream } from './ytdlp.js';

const IDLE_TIMEOUT = 5 * 60_000;

/** Warteschlange und Wiedergabe für einen Server. */
export class GuildPlayer {
  queue = [];
  current = null;
  loop = 'off'; // off | song | queue
  destroyed = false;
  #source = null;
  #resource = null;
  #skipping = false;
  #idleTimer = null;

  constructor({ connection, announce, onDestroy = () => {}, open = openStream, audioPlayer = createAudioPlayer() }) {
    this.connection = connection;
    this.announce = announce;
    this.onDestroy = onDestroy;
    this.open = open;
    this.audio = audioPlayer;

    this.audio.on(AudioPlayerStatus.Idle, () => this.#onTrackEnd());
    // Nach einem Fehler geht der Player von selbst auf Idle, dort geht es weiter.
    this.audio.on('error', (error) => console.error('Player:', error.message));

    connection.on('error', (error) => console.error('Sprachverbindung:', error.message));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        // Beim Verschieben in einen anderen Kanal verbindet Discord sofort neu.
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        this.destroy(); // rausgeworfen
      }
    });
    connection.on(VoiceConnectionStatus.Destroyed, () => this.destroy());
    connection.subscribe(this.audio);
    this.#startIdleTimer();
  }

  get channelId() {
    return this.connection.joinConfig.channelId;
  }

  get paused() {
    return this.audio.state.status === AudioPlayerStatus.Paused;
  }

  /** Abgespielte Sekunden des aktuellen Liedes. */
  get position() {
    return Math.floor((this.#resource?.playbackDuration ?? 0) / 1000);
  }

  enqueue(tracks) {
    this.queue.push(...tracks);
    if (!this.current) this.#next();
  }

  skip() {
    this.#skipping = true;
    this.audio.stop(true);
  }

  stop() {
    this.queue = [];
    this.loop = 'off';
    if (this.current) this.skip();
  }

  pause() {
    return this.audio.pause();
  }

  resume() {
    return this.audio.unpause();
  }

  shuffle() {
    for (let i = this.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.queue[i], this.queue[j]] = [this.queue[j], this.queue[i]];
    }
  }

  /** Entfernt ein Lied, Position beginnt bei 1. */
  remove(position) {
    return this.queue.splice(position - 1, 1)[0];
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.#idleTimer);
    this.queue = [];
    this.current = null;
    this.#source?.kill();
    this.audio.stop(true);
    if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) this.connection.destroy();
    this.onDestroy();
  }

  #next() {
    clearTimeout(this.#idleTimer);
    this.current = this.queue.shift() ?? null;
    if (!this.current) {
      this.#source = this.#resource = null;
      this.#startIdleTimer();
      return;
    }
    this.#skipping = false;
    this.#source = this.open(this.current.url);
    this.#resource = createAudioResource(this.#source.stream, { inputType: StreamType.OggOpus });
    this.audio.play(this.#resource);
    this.announce({ type: 'playing', track: this.current });
  }

  async #onTrackEnd() {
    if (this.destroyed || !this.current) return;
    const track = this.current;
    const source = this.#source;
    const skipped = this.#skipping;
    if (skipped) source.kill();

    const error = await source.done;
    if (this.destroyed) return;

    if (error) {
      // Defekte Lieder nicht wiederholen, sonst entsteht eine Endlosschleife.
      this.announce({ type: 'error', track, message: error });
    } else if (this.loop === 'song' && !skipped) {
      this.queue.unshift(track);
    } else if (this.loop === 'queue') {
      this.queue.push(track);
    }
    this.#next();
  }

  #startIdleTimer() {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => this.destroy(), IDLE_TIMEOUT);
  }
}
