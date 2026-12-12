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
    else if (slot.mode === 'loop') Object.assign(slot.play, { stopAt: slot.play.stopAt === null ? line : null, chop: false, then: null });
    else slot.play = fresh;
  }

  /**
   * Nothing of a slot sounds from beat `at` on: a clip that has not begun by then is called off, one that
   * plays ends there, and so do its notes, however long they were played. (A sequence hands over this way:
   * a long note of the old clip would otherwise end a note of the same pitch in the new one.)
   */
  endAt(i, at) {
    const slot = this.slots[i];
    if (slot.play) slot.play = slot.play.start >= at ? null : { ...slot.play, stopAt: at, chop: true, then: null };
    for (const s of slot.sounding) s.off = Math.min(s.off, Math.max(at, s.on));
  }

  /** A slot's clip starts at beat `at`, whatever it does now: what it plays goes on until then and ends there. */
  startAt(i, at) {
    const slot = this.slots[i];
    if (!slot.clip) return;
    this.endAt(i, at);
    if (slot.play) slot.play.then = at;
    else slot.play = { start: at, cursor: at, stopAt: null };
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
      const { clip } = slot;
      // Twice at most: a clip that ends at a beat and starts again there (see startAt) does both in one go.
      while (clip && slot.play) {
        const play = slot.play;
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
            const off = Math.min(beat + Math.min(note.len, clip.beats), play.chop ? play.stopAt : Infinity);
            slot.sounding.push({ note: note.note, ch: slot.ch, on: beat, off });
          }
        }
        play.cursor = Math.max(play.cursor, upto);
        if (to < stop) break;
        slot.play = play.then == null ? null : { start: play.then, cursor: play.then, stopAt: null };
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
 * A sequence: one control that plays the next clip each time it is pressed. Its steps are the slots that
 * hold a clip and are not left out, in their order; after the last comes the first. The place is kept as a
 * slot, so that recording into a slot or clearing one in the middle of a song does not move it.
 */
export class Sequence {
  constructor(deck) {
    this.deck = deck;
    this.left = new Set(); // slots left out of the sequence
    this.reset();
  }

  /** Back to the first step. */
  reset() {
    this.place = 0; // the next step is the first one at or after this slot
    this.last = null; // the slot it started last
    this.due = -Infinity; // where that one starts
    this.ending = []; // the slots it told to end there
  }

  /** Takes a slot into the sequence, or leaves it out. */
  include(i, yes) {
    if (yes) this.left.delete(i);
    else this.left.add(i);
  }

  /** The slot the next press starts; null when no slot is a step. */
  get next() {
    const steps = this.deck.slots.map((slot, i) => i).filter((i) => this.deck.slots[i].clip && !this.left.has(i));
    return steps.find((i) => i >= this.place) ?? steps[0] ?? null;
  }

  /** Makes a slot the next step. */
  jump(i) {
    this.place = i;
  }

  /**
   * A press at `beat`: the next step starts at `start` (from launch()), and the step before it ends there
   * if it still plays. A press before the step before has begun passes that one over. Returns the slot
   * started, or null.
   */
  step(beat, start) {
    const i = this.next;
    if (i === null) return null;
    if (this.due <= beat) this.ending = []; // the handover before this one is over
    if (this.last !== null && this.last !== i) {
      this.deck.endAt(this.last, start);
      this.ending.push(this.last);
    }
    this.deck.startAt(i, start);
    this.last = i;
    this.due = start;
    this.place = i + 1;
    return i;
  }

  /** The line the last step waits for was moved (by a "This is one" tap): the handover moves with it. */
  move(start) {
    if (this.last === null) return;
    for (const i of this.ending) this.deck.endAt(i, start);
    const play = this.deck.slots[this.last].play;
    if (play?.then != null) Object.assign(play, { stopAt: start, then: start });
    else this.deck.move(this.last, start);
    this.due = start;
  }
}

/**
 * Gives events their send times so that, for each key on each channel, the instrument gets them in the
 * order they were decided, a millisecond apart at least. Two things are already on their way with times a
 * little ahead when the next is decided:
 * - a note-on, when its note-off is decided at once: the note-off waits for it;
 * - a note cut short at a line (a sequence handing over), when the same note of the next clip starts on
 *   that line: the new note-on waits for the old note-off, or that note-off would end the new note.
 */
export class Stamper {
  constructor() {
    this.last = new Map(); // key → the time of the last event stamped for it
  }
  /** `time` is when the event is due; returns the time to send it with (never before `now`). */
  stamp(event, time, now) {
    const key = event.ch * 128 + event.note;
    const at = Math.max(now, time, (this.last.get(key) ?? -Infinity) + 1);
    this.last.set(key, at);
    return at;
  }
}

/** The three bytes of a note-on or note-off. */
export const bytesOf = (event) => [(event.on ? 0x90 : 0x80) | event.ch, event.note, event.on ? Math.max(1, event.vel) : 0];
