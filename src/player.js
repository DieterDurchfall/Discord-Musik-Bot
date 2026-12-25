import {
  AudioPlayerStatus, StreamType, VoiceConnectionStatus,
  createAudioPlayer, createAudioResource, entersState,
} from '@discordjs/voice';
import { BYTES_PER_SECOND, FADE_SECONDS, TrackMixer, encode } from './dj.js';
import { openStream } from './ytdlp.js';

const IDLE_TIMEOUT = 5 * 60_000;
// Nach so vielen Fehlern hintereinander wird nichts mehr automatisch nachgelegt.
const MAX_FAILURES = 3;

/** Warteschlange und Wiedergabe für einen Server. */
export class GuildPlayer {
  queue = [];
  current = null;
  loop = 'off'; // off | song | queue
  destroyed = false;
  #source = null;
  #mixer = null;
  #encoder = null;
  #carry = null; // Ende des vorigen Liedes für die Überblendung
  #preload = null; // schon geladenes nächstes Lied
  #dj = false;
  #filling = false;
  #generation = 0; // zählt bei /stop hoch, ältere Vorschläge verfallen
  #failures = 0;
  #resource = null;
  #skipping = false;
  #idleTimer = null;

  constructor({ connection, announce, onDestroy = () => {}, open = openStream, audioPlayer = createAudioPlayer(), dj = false, suggest = null }) {
    this.#dj = dj;
    this.suggest = suggest;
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

  get dj() {
    return this.#dj;
  }

  set dj(on) {
    this.#dj = on;
    if (!on) this.#carry = null;
    this.#failures = 0;
    this.#prepare();
    this.#autofill();
  }

  enqueue(tracks) {
    this.#failures = 0;
    // Selbst gewünschte Lieder kommen vor den automatisch vorgeschlagenen.
    if (tracks.some((t) => !t.auto)) this.queue = this.queue.filter((t) => !t.auto);
    this.queue.push(...tracks);
    if (!this.current) this.#next();
    else this.#prepare();
  }

  skip() {
    this.#skipping = true;
    // Auch beim Überspringen weich überblenden.
    if (this.#dj && this.queue.length) this.#carry = this.#mixer?.takeTail() ?? null;
    this.audio.stop(true);
  }

  stop() {
    this.queue = [];
    this.loop = 'off';
    this.#carry = null;
    this.#generation++;
    this.#dropPreload();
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
    this.#prepare();
  }

  /** Entfernt ein Lied, Position beginnt bei 1. */
  remove(position) {
    const [track] = this.queue.splice(position - 1, 1);
    this.#prepare();
    this.#autofill();
    return track;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.#idleTimer);
    this.queue = [];
    this.current = null;
    this.#source?.kill();
    this.#encoder?.kill();
    this.#dropPreload();
    this.#carry = null;
    this.audio.stop(true);
    if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) this.connection.destroy();
    this.onDestroy();
  }

  #next() {
    clearTimeout(this.#idleTimer);
    this.current = this.queue.shift() ?? null;
    if (!this.current) {
      this.#source = this.#resource = this.#mixer = this.#encoder = this.#carry = null;
      this.#dropPreload();
      this.#startIdleTimer();
      return;
    }
    this.#skipping = false;
    this.#source = this.#takePreload(this.current.url) ?? this.open(this.current.url);
    this.#mixer = new TrackMixer({
      carry: this.#carry,
      holdback: () => (this.#dj ? FADE_SECONDS * BYTES_PER_SECOND : 0),
      onTail: (tail) => {
        if (!this.#dj || !this.#upcoming()) return false;
        this.#carry = tail;
        return true;
      },
    });
    this.#carry = null;
    this.#encoder = encode(this.#source.stream, this.#mixer);
    this.#resource = createAudioResource(this.#encoder.stream, { inputType: StreamType.OggOpus });
    this.audio.play(this.#resource);
    this.announce({ type: 'playing', track: this.current });
    this.#prepare();
    this.#autofill();
  }

  /** Legt im DJ-Modus einen Vorschlag nach, sobald die Warteschlange leer ist. */
  async #autofill() {
    const needed = () => !this.destroyed && this.#dj && this.loop === 'off' && !this.queue.length;
    if (!this.suggest || this.#filling || this.#failures >= MAX_FAILURES || !this.current || !needed()) return;
    this.#filling = true;
    const generation = this.#generation;
    try {
      const track = await this.suggest(this.current);
      if (!track || generation !== this.#generation || !needed()) return;
      this.queue.push(track);
      if (!this.current) this.#next();
      else this.#prepare();
    } catch (error) {
      console.error('Vorschlag fehlgeschlagen:', error.message);
    } finally {
      this.#filling = false;
    }
  }

  /** Das Lied, das nach dem aktuellen kommt. */
  #upcoming() {
    if (this.loop === 'song') return this.current;
    return this.queue[0] ?? (this.loop === 'queue' ? this.current : null);
  }

  /** Lädt im DJ-Modus das nächste Lied vor, damit beim Wechsel keine Pause entsteht. */
  #prepare() {
    const url = this.#dj && this.current ? this.#upcoming()?.url : null;
    if (this.#preload?.url === url) return;
    this.#dropPreload();
    if (url) this.#preload = { url, source: this.open(url) };
  }

  #takePreload(url) {
    if (this.#preload?.url !== url) {
      this.#dropPreload();
      return null;
    }
    const { source } = this.#preload;
    this.#preload = null;
    return source;
  }

  #dropPreload() {
    this.#preload?.source.kill();
    this.#preload = null;
  }

  async #onTrackEnd() {
    if (this.destroyed || !this.current) return;
    const track = this.current;
    const source = this.#source;
    const skipped = this.#skipping;
    if (skipped) {
      source.kill();
      this.#encoder.kill();
    }

    const error = await source.done;
    if (this.destroyed) return;

    this.#failures = error ? this.#failures + 1 : 0;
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
