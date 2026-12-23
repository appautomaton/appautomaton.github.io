/* SPDX-License-Identifier: AGPL-3.0-only
 *
 * Plays one long MP3 from a server that only hands out whole files. The file is fed to the browser as it
 * arrives, so the music starts at once and every moment that has come in can be reached exactly.
 *
 * Two cases need something else. Firefox can't be fed MP3: from the beginning of a song it streams the file by
 * itself, and before it can start anywhere else it needs the whole of it. And a phone may run out of room while
 * it is being fed. Then the rest is collected, and the finished file takes over where the music has got to.
 */
const Source = [globalThis.MediaSource, globalThis.ManagedMediaSource].find(S => S?.isTypeSupported('audio/mpeg'));
const join = list => { const all = new Uint8Array(list.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of list) { all.set(x, at); at += x.length; } return all; };

/** Where the sound begins in the file, and how much silence the encoder put before it. */
function opening(bytes) {
  let at = 0;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) at = 10 + (bytes[6] << 21 | bytes[7] << 14 | bytes[8] << 7 | bytes[9]);
  if (at + 200 > bytes.length || bytes[at] !== 0xff) return {skip: at, silence: 0};
  const rates = [44100, 48000, 32000], kilobits = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const rate = rates[bytes[at + 2] >> 2 & 3], bitrate = kilobits[bytes[at + 2] >> 4], mono = bytes[at + 3] >> 6 === 3, info = at + 4 + (mono ? 17 : 32);
  const tag = String.fromCharCode(...bytes.subarray(info, info + 4));
  if ((tag !== 'Xing' && tag !== 'Info') || !rate || !bitrate) return {skip: at, silence: 0};
  // The first frame only describes the file. The encoder writes the length of the silence into it.
  const flags = bytes[info + 7], extra = info + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  const samples = bytes[extra + 21] << 4 | bytes[extra + 22] >> 4;
  return {skip: at + Math.floor(144000 * bitrate / rate) + (bytes[at + 2] >> 1 & 1), silence: ((samples || 576) + 529) / rate};
}

export class Song extends EventTarget {
  constructor(url, seconds) {
    super(); Object.assign(this, {url, seconds, position: 0, lag: 0, wanted: false, opened: false, pending: false, failed: false, streams: false, blob: null, whole: false, player: null});
  }

  /** The browser's own player. Making one takes a moment, so it is made when somebody first wants to hear something. */
  get audio() {
    if (this.player) return this.player;
    const audio = this.player = new Audio(); audio.preload = 'auto'; audio.disableRemotePlayback = true;
    for (const name of ['playing', 'pause', 'waiting', 'seeked', 'ended', 'error']) audio.addEventListener(name, () => {
      if (name === 'ended' && !this.pending) { this.wanted = false; this.position = this.seconds; }
      if (name === 'pause' && this.wanted && !this.pending && audio.paused && !audio.ended) { this.position = this.time; this.wanted = false; }     // A key on the keyboard, or the headphones.
      if (name === 'playing' && !this.wanted && !this.pending && !audio.paused) this.wanted = true;     // The same key again.
      if (name === 'error' && audio.src) this.fail();
      this.tell();
    });
    for (const name of ['loadeddata', 'progress', 'canplay']) audio.addEventListener(name, () => this.settle());
    return audio;
  }

  get playing() { return this.wanted && !this.audio.paused && this.audio.readyState > 2; }
  get waiting() { return this.wanted && !this.playing; }
  /** Where we are in the song. The recording runs behind by the silence in front of it. */
  get time() { return this.opened && this.audio.readyState && !this.pending ? Math.max(0, Math.min(this.seconds, this.audio.currentTime - this.lag)) : this.position; }

  tell() { this.dispatchEvent(new Event('change')); }
  fail() { if (!this.pending) this.position = this.time; this.abort?.abort(); this.audio.pause(); this.failed = true; this.wanted = this.opened = this.pending = this.streams = false; this.tell(); }
  jump(to) { this.audio.currentTime = to + this.lag; }
  has(to) { const b = this.audio.buffered; for (let i = 0; i < b.length; i++) if (b.start(i) <= to + this.lag + .05 && to + this.lag + .4 < b.end(i)) return true; return false; }

  open() {
    if (this.opened) return; this.opened = true; this.failed = false; if (this.blob) return this.swap();
    if (!Source && this.position < .5) { this.streams = true; this.audio.src = this.url; return; }
    this.abort = new AbortController(); const source = Source && new Source(); let ready;
    if (source) { ready = new Promise(done => { source.addEventListener('sourceopen', () => done(true), {once: true}); setTimeout(done, 3000, false); }); this.audio.src = URL.createObjectURL(source); this.jump(this.position); }
    this.load(source, ready).catch(error => { if (error.name !== 'AbortError') this.fail(); });
  }

  async load(source, ready) {
    const answer = await fetch(this.url, {signal: this.abort.signal}); if (!answer.ok || !answer.body) throw new Error('The recording did not load.');
    const reader = answer.body.getReader(), parts = []; let buffer = null, held = [], size = 0, begun = false;
    if (source && await ready) try { buffer = source.addSourceBuffer('audio/mpeg'); source.duration = this.seconds; } catch { buffer = null; }
    for (;;) {
      const {done, value} = await reader.read(); if (value) { parts.push(value); held.push(value); size += value.length; }
      if (buffer && size && (done || size > 65536)) try {
        let bytes = join(held); held = []; size = 0; if (!begun) { const {skip, silence} = opening(bytes); this.lag = silence; bytes = bytes.subarray(skip); begun = true; }
        await new Promise((fed, bad) => { buffer.addEventListener('updateend', fed, {once: true}); buffer.addEventListener('error', bad, {once: true}); buffer.appendBuffer(bytes); }); this.settle();
      } catch { buffer = null; }
      if (done) break;
    }
    this.blob = new Blob(parts, {type: 'audio/mpeg'});
    if (buffer?.buffered.length) { if (source.readyState === 'open') source.endOfStream(); this.settle(); } else this.swap();
  }

  /** Play from the finished file from here on. */
  swap() {
    this.position = this.time; this.release(); this.whole = this.pending = true; this.streams = false; this.lag = 0;
    this.audio.src = URL.createObjectURL(this.blob); this.jump(this.position); if (this.wanted) this.start();
  }

  /** We are where we wanted to be as soon as that part of the recording is here. */
  settle() {
    const {audio, position} = this; if (!this.pending || !audio.readyState || !this.has(position) && !this.has(this.seconds - 1)) return;
    const off = audio.currentTime - this.lag - position; this.pending = false; if (off < -.05 || off > 1) this.jump(position); if (this.wanted) this.start(); this.tell();
  }

  start() { this.audio.play().catch(error => { if (error.name === 'NotAllowedError') { this.wanted = false; this.tell(); } }); }

  /** Get ready to be at `to`. Whatever can't reach it gives way to the whole file. */
  aim(to) {
    this.position = Math.max(0, Math.min(this.seconds - .1, to)); const missing = this.opened && !this.has(this.position);
    if (missing && this.streams) this.close(); else if (missing && this.blob && !this.whole) { this.pending = true; this.swap(); }
    if (this.wanted) this.open(); this.pending = this.opened; if (this.opened && !this.streams && this.audio.src) this.jump(this.position); this.settle();
  }

  // Asking for sound inside the click is what unlocks it, even when the recording is still on its way.
  play(from = this.time) { this.wanted = true; this.aim(from); if (this.pending) this.start(); this.tell(); }
  seek(to) { this.aim(to); this.tell(); }
  pause() { if (!this.pending) this.position = this.time; this.wanted = false; this.player?.pause(); this.tell(); }
  release() { if (this.audio.src.startsWith('blob:')) URL.revokeObjectURL(this.audio.src); }
  close() { this.abort?.abort(); this.audio.pause(); this.release(); this.opened = this.pending = this.streams = this.whole = false; if (this.audio.src) { this.audio.removeAttribute('src'); this.audio.load(); } }
}
