import {
  AudioPlayerStatus, StreamType, VoiceConnectionStatus,
  createAudioPlayer, createAudioResource, entersState,
} from '@discordjs/voice';
import { BYTES_PER_SECOND, DEFAULT_FADE, Deck, Mixer, RAMP, SKIP_FADE } from './dj.js';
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
  #mixer = null; // ein Strom für alle Lieder, bis nichts mehr ansteht
  #deck = null; // das aktuelle Lied darin
  #advancing = false;
  #preload = null; // schon geladenes nächstes Lied
  #dj = false;
  #filling = false;
  #generation = 0; // zählt bei /stop hoch, ältere Vorschläge verfallen
  #failures = 0;
  #idleTimer = null;

  constructor({ connection, announce, onDestroy = () => {}, open = openStream, audioPlayer = createAudioPlayer(), dj = false, fade = DEFAULT_FADE, suggest = null }) {
    this.fade = fade; // Sekunden, wirkt nur im DJ-Modus
    this.#dj = dj;
    this.suggest = suggest;
    this.connection = connection;
    this.announce = announce;
    this.onDestroy = onDestroy;
    this.open = open;
    this.audio = audioPlayer;

    this.audio.on(AudioPlayerStatus.Idle, () => {
      // Normal nur, wenn nichts mehr ansteht. Nach einem Fehler geht es hier mit dem nächsten Lied weiter.
      if (!this.current) return;
      this.#mixer = null;
      this.#advance(true);
    });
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
    return Math.floor((this.#deck?.played ?? 0) / BYTES_PER_SECOND);
  }

  get dj() {
    return this.#dj;
  }

  set dj(on) {
    this.#dj = on;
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
    this.audio.unpause(); // sonst bliebe auch das nächste Lied pausiert
    this.#advance(true);
  }

  stop() {
    this.queue = [];
    this.loop = 'off';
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
    this.#deck?.close();
    this.#dropPreload();
    this.audio.stop(true);
    if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) this.connection.destroy();
    this.onDestroy();
  }

  #next(skipped = false) {
    clearTimeout(this.#idleTimer);
    this.current = this.queue.shift() ?? null;
    if (!this.current) {
      this.#mixer?.finish();
      this.#mixer = this.#deck = null;
      this.#dropPreload();
      this.#startIdleTimer();
      return;
    }
    this.#deck = this.#takePreload(this.current.url) ?? new Deck(this.open(this.current.url));
    const seconds = skipped ? Math.min(SKIP_FADE, this.fade) : this.fade;
    const transition = { length: this.#dj ? seconds * BYTES_PER_SECOND : RAMP, wait: this.#dj };
    if (this.#mixer) {
      this.#mixer.play(this.#deck, transition);
    } else {
      this.#mixer = new Mixer({
        fadeLength: () => (this.#dj && this.#upcoming() ? this.fade * BYTES_PER_SECOND : 0),
        onEnding: (deck) => { if (deck === this.#deck) this.#advance(false); },
      });
      this.#mixer.play(this.#deck);
      const resource = createAudioResource(this.#mixer, { inputType: StreamType.Raw });
      resource.encoder.setBitrate(96_000);
      this.audio.play(resource);
    }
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
    if (url) this.#preload = { url, deck: new Deck(this.open(url)) };
  }

  #takePreload(url) {
    if (this.#preload?.url !== url) {
      this.#dropPreload();
      return null;
    }
    const { deck } = this.#preload;
    this.#preload = null;
    return deck;
  }

  #dropPreload() {
    this.#preload?.deck.close();
    this.#preload = null;
  }

  /** Wechselt zum nächsten Lied. Das alte klingt im Mixer noch aus. */
  async #advance(skipped) {
    if (this.destroyed || !this.current || this.#advancing) return;
    this.#advancing = true;
    const track = this.current;
    const deck = this.#deck;
    if (skipped) deck.close();
    const error = await deck.source.done;
    this.#advancing = false;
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
    this.#next(skipped);
  }

  #startIdleTimer() {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => this.destroy(), IDLE_TIMEOUT);
  }
}
