// The grid kept by a model that hears beats and first beats of bars by itself (Beat This! Live, see
// design/riffs.md). No browser APIs here: what the model says goes in, corrections to the grid come out.
//
// - Peaks:   the model's two numbers for every 20 ms of sound → "a beat now", "and it is the first of a bar".
// - Tracker: those beats → tempo, where the beats fall, and which of them is the one. A tap on
//            "This is one" overrules the model on the one, and holds until the band has stopped for a while.

/** The model says something every this many milliseconds. */
export const FRAME_MS = 20;

/** A beat or a first beat counts when the model's number is at least this. */
const THRESHOLD = 1;
/** No two beats nearer than this many frames, and no two first beats nearer than twice that. */
const COOLDOWN = 5;

/**
 * The model's own way of picking beats live ("shifted causal local max" in its code, for the plain small
 * model): a beat is called when the number one frame back was at least THRESHOLD and no smaller than its
 * two neighbours; it is the first of a bar when any of the three downbeat numbers is at least THRESHOLD.
 * The beat's moment is the newest frame, as the model's makers time it.
 */
export class Peaks {
  constructor() {
    this.beats = [];
    this.downs = [];
    this.frame = -1;
    this.lastBeat = -Infinity;
    this.lastDown = -Infinity;
  }

  /** The numbers for the next frame. Returns null, or { frame, down } when a beat is called. */
  push(beat, down) {
    this.frame++;
    this.beats.push(beat);
    this.downs.push(down);
    if (this.beats.length > 3) {
      this.beats.shift();
      this.downs.shift();
    }
    if (this.beats.length < 3) return null;
    const [before, middle, after] = this.beats;
    if (middle < THRESHOLD || middle < before || middle < after || this.frame - this.lastBeat < COOLDOWN) return null;
    this.lastBeat = this.frame;
    const isDown = Math.max(...this.downs) >= THRESHOLD && this.frame - this.lastDown >= 2 * COOLDOWN;
    if (isDown) this.lastDown = this.frame;
    return { frame: this.frame, down: isDown };
  }
}

/** Tempo and place come from the last beats heard: this many at most, and at least FEWEST. */
const FIT = 9;
const FEWEST = 5;
/** Beats remembered (for the votes on the one). */
const KEEP = 48;
/** The last first-beats the model named vote on which beat is the one: this many, no older than this many bars. */
const VOTES = 3;
const VOTE_BARS = 6;
/** Once it follows, each beat heard moves the grid by no more than this part of a beat. */
const SLEW = 0.1;
/** Without a beat for this long the band has stopped: what was heard is forgotten, and so is a tap on the one. */
export const FORGET_MS = 8000;
/** The beat counts as held while the last beat is no older than this many beats. */
const HELD_BEATS = 2.5;
/** A beat can be between this long and this long (300 to 30 beats a minute). */
const SHORTEST_MS = 200;
const LONGEST_MS = 2000;

export class Tracker {
  constructor(grid) {
    this.grid = grid;
    this.moves = 0; // how often it has renamed the one (for checks)
    this.reset();
  }

  /** Starts afresh: nothing heard, and no tap on the one to go by. */
  reset() {
    this.pinned = false; // a tap has said where the one is
    this.forget();
  }

  /** Forgets what was heard, not a tap on the one. Call it when something else has moved the grid (a beat tap, a typed tempo). */
  forget() {
    this.beats = []; // { t, down, g }: g is the number of the grid's beat it fell on, once there is a tempo
    this.period = 0; // the length of a beat as the last beats have it, or 0 while there are too few
    this.agreed = false; // the model's last first-beats agree on a beat, and that beat is the grid's one
    this.settled = false; // it has agreed with the grid's one at some time since it started afresh
    this.following = false; // it has moved the grid since it started afresh
  }

  /** True while it has a tempo from the beats and the last of them is recent. */
  held(now) {
    return this.period > 0 && now - this.beats.at(-1).t <= HELD_BEATS * this.period;
  }
  /** True when the one on the grid is one to go by: the model has settled on it, or a tap said so. */
  get oneKnown() {
    return this.pinned || this.agreed;
  }

  /** Call now and then: after a long silence it starts afresh. */
  idle(now) {
    if (this.beats.length && now - this.beats.at(-1).t > FORGET_MS) this.reset();
  }

  /** The model heard a beat at time t (milliseconds); `down` when it called it the first of a bar. */
  beat(t, down) {
    const { grid } = this;
    const last = this.beats.at(-1);
    if (last && t <= last.t) return;
    if (last && t - last.t > FORGET_MS) this.reset();
    this.beats.push({ t, down, g: null });
    if (this.beats.length > KEEP) this.beats.shift();
    const fit = this.fitted();
    this.period = fit ? fit.period : 0;
    if (!fit) return;
    // The grid goes where the beats are: the grid's beat nearest the newest one is put on it, at their tempo.
    // The count of beats and bars stays.
    const beat = grid.running ? Math.round(grid.beatAt(fit.newest)) : 0;
    let at = fit.newest;
    if (this.following && grid.running) {
      // Once it follows, the grid moves no more than a part of a beat at a time: a clip that plays does not leap.
      const reach = SLEW * fit.period;
      at = grid.timeAt(beat) + Math.max(-reach, Math.min(reach, fit.newest - grid.timeAt(beat)));
    }
    this.following = true;
    grid.follow(beat, at, 60000 / fit.period);
    // Every beat heard is on some beat of the grid: that number is what the votes on the one go by.
    for (const beat of this.beats) beat.g ??= Math.round(grid.beatAt(beat.t));
    this.vote();
  }

  /**
   * A straight line through the last beats: { period, newest } (the length of a beat, and when the newest
   * beat falls on that line), or null with too few beats. The beats are numbered by their distance in usual
   * beats: a beat that was missed leaves a gap in the numbers, and one heard twice is counted once.
   */
  fitted() {
    const recent = this.beats.slice(-FIT);
    if (recent.length < FEWEST) return null;
    const gaps = recent.slice(1).map((beat, i) => beat.t - recent[i].t);
    const usual = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    const points = [{ n: 0, t: recent[0].t }];
    let n = 0;
    gaps.forEach((gap, i) => {
      const steps = Math.round(gap / usual);
      n += steps;
      if (steps > 0) points.push({ n, t: recent[i + 1].t });
    });
    const count = points.length;
    const meanN = points.reduce((sum, point) => sum + point.n, 0) / count;
    const meanT = points.reduce((sum, point) => sum + point.t, 0) / count;
    let over = 0;
    let under = 0;
    for (const point of points) {
      over += (point.n - meanN) * (point.t - meanT);
      under += (point.n - meanN) ** 2;
    }
    const period = over / under;
    if (!(period >= SHORTEST_MS && period <= LONGEST_MS)) return null;
    return { period, newest: meanT + period * (n - meanN) };
  }

  /**
   * Which beat is the one: the last first-beats the model named vote. When most of them name the same beat
   * of the bar and it is not the grid's one, the grid is counted from there, unless a tap has said otherwise.
   * (Counting anew makes a clip that plays leap, so once settled it takes all the votes.)
   */
  vote() {
    const { grid } = this;
    const per = grid.beatsPerBar;
    const newest = this.beats.at(-1).g;
    const named = this.beats.filter((beat) => beat.down && newest - beat.g <= VOTE_BARS * per).slice(-VOTES);
    // Each named beat's place in the grid's bar, 0 for the one.
    const places = named.map((beat) => ((beat.g % per) + per) % per);
    let winner = -1;
    let most = 0;
    for (const place of places) {
      const count = places.filter((p) => p === place).length;
      if (count * 2 > VOTES) [winner, most] = [place, count];
    }
    this.agreed = winner === 0;
    if (this.agreed) this.settled = true;
    if (winner <= 0 || this.pinned) return;
    // Once it has settled on a one, another beat takes its place only when all the votes name it.
    if (this.settled && most < VOTES) return;
    // The grid is counted anew, so that the beat they name is the one: by the smaller step, back or on.
    this.renumber(winner * 2 <= per ? -winner : per - winner);
    this.agreed = true;
    this.settled = true;
    this.moves++;
  }

  /** Every beat of the grid gets a number `by` higher; where the beats fall stays. */
  renumber(by) {
    const { grid } = this;
    const now = this.beats.at(-1).t;
    grid.place(Math.round(grid.beatAt(now)) + by, grid.timeAt(Math.round(grid.beatAt(now))));
    for (const beat of this.beats) if (beat.g !== null) beat.g += by;
  }

  /**
   * "This is one". While the beat is held, the beat nearest the tap becomes the first of the bar and nothing
   * else moves; otherwise the tap is the bar line, as without listening, and what was heard so far is put
   * aside. Either way the tap stands against what the model says about the one, until the band has stopped
   * for a while.
   */
  one(t) {
    const { grid } = this;
    if (this.held(t)) {
      const beat = Math.round(grid.beatAt(t));
      const per = grid.beatsPerBar;
      const place = ((beat % per) + per) % per;
      if (place !== 0) this.renumber(place * 2 <= per ? -place : per - place);
    } else {
      grid.one(t);
      this.forget();
    }
    this.pinned = true;
  }
}
