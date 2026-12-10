// A take: what is played on the keyboard while a slot records, turned into a clip. No browser APIs.

/** A note played this much before the first bar line still counts as on it (in beats). */
const EARLY = 0.25;
const SHORTEST = 1 / 32;
const round = (beats) => Math.round(beats * 1000) / 1000;

export class Take {
  /** `start` is the beat the recording begins on (a bar line). */
  constructor(start) {
    this.start = start;
    this.notes = [];
    this.held = new Map(); // note number → the note still held down
  }

  noteOn(beat, note, vel) {
    if (beat < this.start - EARLY) return; // played during the count-in
    this.noteOff(beat, note);
    const entry = { at: Math.max(0, beat - this.start), len: 0, note, vel };
    this.notes.push(entry);
    this.held.set(note, entry);
  }

  noteOff(beat, note) {
    const entry = this.held.get(note);
    if (!entry) return;
    entry.len = Math.max(SHORTEST, beat - this.start - entry.at);
    this.held.delete(note);
  }

  /**
   * The clip: as many whole bars as it takes to hold the last note played. Notes still held at `beat`
   * end there. Null when nothing was played.
   */
  finish(beat, beatsPerBar) {
    for (const note of [...this.held.keys()]) this.noteOff(beat, note);
    if (this.notes.length === 0) return null;
    const last = Math.max(...this.notes.map((note) => note.at));
    const bars = Math.max(1, Math.ceil((last + 0.01) / beatsPerBar));
    const notes = this.notes
      .map((note) => ({ at: round(note.at), len: round(Math.max(SHORTEST, note.len)), note: note.note, vel: note.vel }))
      .sort((a, b) => a.at - b.at || a.note - b.note);
    return { beats: bars * beatsPerBar, notes };
  }
}
