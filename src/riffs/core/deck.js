// The deck: the slots, their clips, and what each plays when. No browser APIs: places are beats on the grid.
//
// A clip is { beats, notes: [{ at, len, note, vel }] }: its length and its notes, all in beats from its start.
// advance() hands out the note-ons and note-offs that fall in a stretch of beats; the page gives them times
// and sends them. Whatever is done to a slot, every note-on it handed out gets its note-off.

export class Deck {
  constructor(count = 8) {
    this.slots = Array.from({ length: count }, () => ({ clip: null, mode: 'once', ch: 0, play: null, sounding: [] }));
    this.pending = []; // note-offs to send at once
  }

  /** Changes a slot's clip, mode ('once' or 'loop') or channel (0 to 15). Anything it was playing ends. */
  set(i, changes) {
    const slot = this.slots[i];
    if ('clip' in changes || 'ch' in changes) this.cut(i);
    Object.assign(slot, changes);
  }

  /** 'empty', 'ready', 'waiting' (for its line), 'playing' or 'stopping' (a loop that ends at the next line). */
  state(i, beat) {
    const { clip, play } = this.slots[i];
    if (!clip) return 'empty';
    if (!play) return 'ready';
    if (play.start > beat) return 'waiting';
    return play.stopAt === null ? 'playing' : 'stopping';
  }

  /** How far through its clip a playing slot is at `beat`, 0 to 1; null when it isn't playing. */
  progress(i, beat) {
    const { clip, play } = this.slots[i];
    if (!clip || !play || play.start > beat) return null;
    return (((beat - play.start) % clip.beats) + clip.beats) % clip.beats / clip.beats;
  }

  /**
   * A press on a slot at `beat`. `start` and `line` come from launch(): where a clip would start now,
   * and the next line.
   * - Not playing: it starts at `start`.
   * - Waiting for its line: it is called off.
   * - A loop that plays: it ends at `line`; pressed again before that, it carries on.
   * - A clip played once that plays: it starts again at `start`.
   */
  trigger(i, beat, start, line) {
    const slot = this.slots[i];
    if (!slot.clip) return;
    const fresh = { start, cursor: start, stopAt: null };
    if (!slot.play) slot.play = fresh;
    else if (slot.play.start > beat) slot.play = null;
    else if (slot.mode === 'loop') slot.play.stopAt = slot.play.stopAt === null ? line : null;
    else slot.play = fresh;
  }

  /** Moves a clip that still waits for its line to another start (the bar line itself was moved). */
  move(i, start) {
    const slot = this.slots[i];
    if (slot.play && slot.play.cursor === slot.play.start) slot.play = { start, cursor: start, stopAt: null };
  }

  /**
   * The events from where the last call left off up to `to` (a little ahead of `now`), in order:
   * { on, note, vel, ch, slot, beat }. A note-on more than `late` beats behind `now` is left out
   * (the grid leapt forward past it); note-offs always come.
   */
  advance(now, to, late = Infinity) {
    const events = this.pending.splice(0);
    this.slots.forEach((slot, i) => {
      const { clip, play } = slot;
      if (clip && play) {
        const end = slot.mode === 'once' ? play.start + clip.beats : Infinity;
        const stop = Math.min(end, play.stopAt ?? Infinity);
        const upto = Math.min(to, stop);
        const first = Math.max(0, Math.floor((play.cursor - play.start) / clip.beats));
        for (let turn = first; play.start + turn * clip.beats < upto; turn++) {
          for (const note of clip.notes) {
            if (note.at >= clip.beats) continue;
            const beat = play.start + turn * clip.beats + note.at;
            if (beat < play.cursor || beat >= upto || beat < now - late) continue;
            // The same note still held by this slot ends where the new one begins.
            const held = slot.sounding.findIndex((s) => s.note === note.note && s.off > beat);
            if (held >= 0) {
              events.push({ on: false, note: note.note, vel: 0, ch: slot.ch, slot: i, beat });
              slot.sounding.splice(held, 1);
            }
            events.push({ on: true, note: note.note, vel: note.vel, ch: slot.ch, slot: i, beat });
            slot.sounding.push({ note: note.note, ch: slot.ch, on: beat, off: beat + Math.min(note.len, clip.beats) });
          }
        }
        play.cursor = Math.max(play.cursor, upto);
        if (to >= stop) slot.play = null;
      }
      slot.sounding = slot.sounding.filter((s) => {
        if (s.off >= to) return true;
        events.push({ on: false, note: s.note, vel: 0, ch: s.ch, slot: i, beat: s.off });
        return false;
      });
    });
    // In order of time; where a note ends and begins on the same beat, the end comes first.
    return events
      .map((event, order) => ({ event, order }))
      .sort((a, b) => (a.event.beat ?? -Infinity) - (b.event.beat ?? -Infinity) || a.event.on - b.event.on || a.order - b.order)
      .map(({ event }) => event);
  }

  /** Ends what a slot plays, now: its note-offs go out with the next advance(). */
  cut(i) {
    const slot = this.slots[i];
    slot.play = null;
    for (const s of slot.sounding) this.pending.push({ on: false, note: s.note, vel: 0, ch: s.ch, slot: i, beat: null });
    slot.sounding = [];
  }

  /** Ends everything, now. Returns the note-offs to send at once. */
  panic() {
    this.slots.forEach((_, i) => this.cut(i));
    return this.pending.splice(0);
  }

  /** True while any slot plays, waits or still holds a note. */
  get busy() {
    return this.slots.some((slot) => slot.play || slot.sounding.length > 0);
  }
}

/**
 * Gives events their send times so that a note-off never reaches the instrument before its note-on:
 * a note-on may already be on its way with a time a little ahead when its note-off is decided.
 */
export class Stamper {
  constructor() {
    this.lastOn = new Map();
  }
  /** `time` is when the event is due; returns the time to send it with (never before `now`). */
  stamp(event, time, now) {
    const key = event.ch * 128 + event.note;
    let at = Math.max(now, time);
    if (event.on) this.lastOn.set(key, at);
    else at = Math.max(at, (this.lastOn.get(key) ?? -Infinity) + 1);
    return at;
  }
}

/** The three bytes of a note-on or note-off. */
export const bytesOf = (event) => [(event.on ? 0x90 : 0x80) | event.ch, event.note, event.on ? Math.max(1, event.vel) : 0];
