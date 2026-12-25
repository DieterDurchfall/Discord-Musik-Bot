// Mischpult: ein durchgehender Tonstrom, in dem die Lieder ineinander übergehen.
// Würde pro Lied ein neuer Strom starten, gäbe es bei jedem Wechsel eine Lücke oder ein Knacken.
import { Readable } from 'node:stream';

const FRAME = 4; // Stereo, je 16 Bit
export const BYTES_PER_SECOND = 48_000 * FRAME;
const CHUNK = BYTES_PER_SECOND / 50; // 20 ms, wie ein Discord-Paket
/** Überblendung in Sekunden, einstellbar mit /crossfade. */
export const DEFAULT_FADE = 8;
export const MAX_FADE = 15;
/** Beim Überspringen höchstens so lang, sonst wirkt /skip träge. */
export const SKIP_FADE = 3;
/** Kurze Rampe, wenn nicht übergeblendet wird. Ein harter Schnitt würde knacken. */
export const RAMP = 0.04 * BYTES_PER_SECOND;
// Etwas mehr als die längste Überblendung, damit das Liedende rechtzeitig bekannt ist.
const BUFFER = (MAX_FADE + 2) * BYTES_PER_SECOND;
const READY = BYTES_PER_SECOND / 2;

/** Ein Lied: puffert das PCM aus `source` und kennt seine Lautstärkekurven. */
export class Deck {
  ended = false;
  size = 0;
  played = 0;
  fadeIn = RAMP;
  fadeOut = null; // { position, length }, sobald das Lied ausgeblendet wird
  onChange = () => {};
  #chunks = [];
  #rest = Buffer.alloc(0);

  constructor(source) {
    this.source = source;
    const { stream } = source;
    this.onData = (data) => this.#add(data);
    this.onEnd = () => { this.ended = true; this.onChange(); };
    stream.on('data', this.onData);
    stream.on('end', this.onEnd);
    stream.on('close', this.onEnd);
    stream.on('error', this.onEnd);
  }

  get ready() {
    return this.size >= READY || (this.ended && this.size > 0);
  }

  #add(data) {
    const joined = this.#rest.length ? Buffer.concat([this.#rest, data]) : data;
    const usable = joined.length - (joined.length % FRAME);
    this.#rest = joined.subarray(usable);
    this.#chunks.push(joined.subarray(0, usable));
    this.size += usable;
    if (this.size >= BUFFER) this.source.stream.pause();
    this.onChange();
  }

  /** Beendet das Laden. Was schon gepuffert ist, kann noch ausgeblendet werden. */
  close() {
    this.source.stream.off('data', this.onData);
    this.ended = true;
    this.source.kill();
    this.source.stream.resume(); // Rest verwerfen, sonst schließt der Prozess nicht ab
  }

  /** Addiert die nächsten 20 ms mit der aktuellen Lautstärke auf `mix`. */
  addTo(mix) {
    let written = 0;
    while (written < mix.length * 2 && this.size) {
      const chunk = this.#chunks[0];
      const part = chunk.subarray(0, mix.length * 2 - written);
      for (let i = 0; i < part.length; i += FRAME) {
        const gain = this.#gain();
        mix[(written + i) / 2] += part.readInt16LE(i) * gain;
        mix[(written + i) / 2 + 1] += part.readInt16LE(i + 2) * gain;
        this.played += FRAME;
        if (this.fadeOut) this.fadeOut.position += FRAME;
      }
      if (part.length === chunk.length) this.#chunks.shift();
      else this.#chunks[0] = chunk.subarray(part.length);
      written += part.length;
      this.size -= part.length;
    }
    if (!this.ended && this.size < BUFFER - BYTES_PER_SECOND) this.source.stream.resume();
  }

  #gain() {
    // Sinus und Kosinus: Die Gesamtlautstärke sackt in der Mitte nicht ab.
    let gain = this.played < this.fadeIn ? Math.sin((this.played / this.fadeIn) * (Math.PI / 2)) : 1;
    if (this.fadeOut) gain *= Math.cos(Math.min(1, this.fadeOut.position / this.fadeOut.length) * (Math.PI / 2));
    return gain;
  }
}

/**
 * Liefert PCM ohne Unterbrechung. `fadeLength()` sagt, wie früh vor dem Ende
 * `onEnding` kommt. Der Aufrufer startet dann mit `play` das nächste Lied.
 */
export class Mixer extends Readable {
  #main = null;
  #outgoing = []; // { deck, length, wait }
  #announced = false;
  #finishing = false;
  #started = false;
  #waiting = false;

  constructor({ fadeLength, onEnding }) {
    super({ highWaterMark: CHUNK * 2 });
    this.fadeLength = fadeLength;
    this.onEnding = onEnding;
  }

  /** Startet `deck`. Mit `wait` läuft das alte Lied weiter, bis das neue geladen ist. */
  play(deck, { length = RAMP, wait = false } = {}) {
    this.#release(length, wait);
    this.#main = deck;
    this.#announced = false;
    deck.onChange = () => this.#wake();
    this.#wake();
  }

  /** Blendet kurz aus und beendet den Strom. */
  finish() {
    this.#release(RAMP, false);
    this.#finishing = true;
    this.#wake();
  }

  #release(length, wait) {
    if (this.#main?.size) this.#outgoing.push({ deck: this.#main, length, wait });
    this.#main = null;
  }

  #wake() {
    if (!this.#waiting) return;
    this.#waiting = false;
    this._read();
  }

  _read() {
    const main = this.#main;
    // Vor dem ersten Ton nichts senden, damit der Player so lange „lädt“ meldet.
    if (!this.#started && !this.#finishing && !main?.ready) {
      this.#waiting = true;
      this.#checkEnding();
      return;
    }
    this.#started = true;

    const starting = main?.ready && !main.played;
    for (const out of this.#outgoing) {
      if (out.deck.fadeOut) continue;
      if (starting || !out.wait || out.deck.size <= RAMP) {
        const length = Math.max(FRAME, Math.min(out.length, out.deck.size));
        out.deck.fadeOut = { position: 0, length };
        if (starting) main.fadeIn = Math.max(RAMP, length);
      }
    }

    const mix = new Float64Array(CHUNK / 2);
    for (const { deck } of this.#outgoing) deck.addTo(mix);
    this.#outgoing = this.#outgoing.filter(({ deck }) => deck.size
      && !(deck.fadeOut && deck.fadeOut.position >= deck.fadeOut.length));
    if (main && (main.played || main.ready)) main.addTo(mix);

    if (this.#finishing && !this.#outgoing.length && mix.every((v) => v === 0)) {
      this.push(null);
      return;
    }
    const out = Buffer.allocUnsafe(CHUNK);
    for (let i = 0; i < mix.length; i++) {
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(mix[i]))), i * 2);
    }
    this.#checkEnding();
    this.push(out);
  }

  #checkEnding() {
    const main = this.#main;
    if (!main?.ended || this.#announced || main.size > this.fadeLength()) return;
    this.#announced = true;
    queueMicrotask(() => this.onEnding(main));
  }
}
