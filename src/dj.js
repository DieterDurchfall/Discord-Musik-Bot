// DJ-Übergänge: Das Ende eines Liedes wird in den Anfang des nächsten geblendet.
import { spawn } from 'node:child_process';
import { Transform } from 'node:stream';
import ffmpegPath from 'ffmpeg-static';

const FRAME = 4; // Stereo, je 16 Bit
export const BYTES_PER_SECOND = 48_000 * FRAME;
export const FADE_SECONDS = 8;

/** Blendet `tail` (aus) über den Anfang von `head` (ein). Verändert `head`. */
function crossfade(tail, head, offset) {
  const length = Math.min(head.length, tail.length - offset);
  for (let i = 0; i < length; i += 2) {
    // Gleiche Leistung: Die Lautstärke sackt in der Mitte nicht ab.
    const angle = ((offset + i) / tail.length) * (Math.PI / 2);
    const mixed = tail.readInt16LE(offset + i) * Math.cos(angle) + head.readInt16LE(i) * Math.sin(angle);
    head.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(mixed))), i);
  }
}

/**
 * Verarbeitet das PCM eines Liedes. Hält die letzten `holdback()` Bytes zurück,
 * weil erst am Ende feststeht, wo das Ende ist.
 * `carry` ist das Ende des vorigen Liedes. Liefert `onTail` wahr, übernimmt
 * der Aufrufer das eigene Ende, sonst wird es normal ausgespielt.
 */
export class TrackMixer extends Transform {
  #held = [];
  #size = 0;
  #rest = Buffer.alloc(0);
  #mixed = 0;

  constructor({ carry = null, holdback, onTail }) {
    super();
    this.carry = carry;
    this.holdback = holdback;
    this.onTail = onTail;
  }

  _transform(chunk, _encoding, callback) {
    const data = Buffer.concat([this.#rest, chunk]);
    const usable = data.length - (data.length % FRAME);
    this.#rest = data.subarray(usable);
    const frames = data.subarray(0, usable);
    if (this.carry && this.#mixed < this.carry.length) {
      crossfade(this.carry, frames, this.#mixed);
      this.#mixed += frames.length;
    }
    this.#held.push(frames);
    this.#size += frames.length;
    this.#release(this.holdback());
    callback();
  }

  _flush(callback) {
    // Lied kürzer als die Überblendung: den Rest des vorigen noch ausblenden.
    if (this.carry && this.#mixed < this.carry.length) {
      const silence = Buffer.alloc(this.carry.length - this.#mixed);
      crossfade(this.carry, silence, this.#mixed);
      this.#held.push(silence);
      this.#size += silence.length;
    }
    const tail = this.takeTail();
    if (tail && !this.onTail(tail)) this.push(tail);
    callback();
  }

  /** Gibt das zurückgehaltene Ende heraus (auch beim Überspringen). */
  takeTail() {
    if (!this.#size) return null;
    const tail = Buffer.concat(this.#held);
    this.#held = [];
    this.#size = 0;
    return tail;
  }

  #release(keep) {
    while (this.#size > keep) {
      const first = this.#held[0];
      const excess = this.#size - keep;
      const part = first.length <= excess ? first : first.subarray(0, excess - (excess % FRAME));
      if (!part.length) return;
      if (part === first) this.#held.shift();
      else this.#held[0] = first.subarray(part.length);
      this.#size -= part.length;
      this.push(part);
    }
  }
}

/** Kodiert das PCM des Mixers nach Ogg/Opus für Discord. */
export function encode(pcm, mixer) {
  const ffmpeg = spawn(ffmpegPath, [
    '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0',
    '-c:a', 'libopus', '-b:a', '96k', '-f', 'ogg', 'pipe:1',
  ], { stdio: ['pipe', 'pipe', 'inherit'] });
  ffmpeg.on('error', (error) => console.error('Kodierer:', error.message));
  for (const s of [pcm, mixer, ffmpeg.stdin, ffmpeg.stdout]) s.on('error', () => {});
  pcm.pipe(mixer).pipe(ffmpeg.stdin);
  return {
    stream: ffmpeg.stdout,
    kill() {
      pcm.unpipe(mixer);
      mixer.destroy();
      ffmpeg.kill('SIGKILL');
    },
  };
}
