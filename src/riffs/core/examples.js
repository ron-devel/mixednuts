// Clips to try the page with before anything is recorded. Notes: C3 is 60, as Ableton counts.

const run = (beats, rows) => ({
  beats,
  notes: rows.flatMap(([at, len, vel, ...notes]) => notes.map((note) => ({ at, len, note, vel }))).sort((a, b) => a.at - b.at || a.note - b.note),
});

export const EXAMPLES = [
  {
    name: 'Riff in E',
    mode: 'loop',
    clip: run(8, [
      [0, 0.45, 110, 64], [0.75, 0.2, 90, 64], [1.5, 0.45, 100, 67], [2, 0.45, 105, 69], [3, 0.2, 90, 67], [3.5, 0.45, 100, 64],
      [4, 0.45, 110, 64], [4.75, 0.2, 90, 64], [5.5, 0.45, 100, 67], [6, 0.45, 105, 71], [6.5, 0.45, 100, 69], [7, 0.9, 100, 67],
    ]),
  },
  {
    name: 'Chords: Em C G D',
    mode: 'once',
    clip: run(16, [
      [0, 3.8, 85, 52, 59, 64, 67], [4, 3.8, 85, 48, 55, 64, 67], [8, 3.8, 85, 55, 59, 62, 67], [12, 3.8, 85, 50, 57, 62, 66],
    ]),
  },
  {
    name: 'Melody',
    mode: 'once',
    clip: run(8, [
      [0, 0.9, 100, 76], [1, 0.45, 95, 74], [1.5, 0.45, 95, 71], [2, 1.9, 100, 72], [4, 0.9, 100, 71], [5, 0.45, 95, 69], [5.5, 0.45, 95, 67], [6, 1.9, 100, 64],
    ]),
  },
];
