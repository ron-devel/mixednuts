# Checks for Magenta RealTime 3 renders

Small Python scripts used in the cloud test of December 2026 (see `design/companion.md`). They are run by hand
and are not part of the site. They measure; they do not hear. Needs: `pip install numpy soxr`.

All but `cut.py`, `look.py` and `mix.py` expect 48 kHz files (the model's output is 48 kHz; `cut.py` writes a
48 kHz copy of each input for this).

| Script | Use |
|---|---|
| `cut.py <stem.wav> <out.wav> [seconds]` | Makes a test input: the first 19.2 s (8 bars at 100 bpm), loudest sample at 0.7. |
| `sameframes.py <render.wav>` | Is the render one 40 ms frame repeated (a broken engine)? Also the share of silent frames. |
| `look.py <input.wav> <render.wav> <bpm>` | Level, where the energy lies, how late the render's onsets are against the input's, likeness to the input. Its last block (low notes by bar) is the older note reader: use `notes.py`. |
| `pulse.py <file-48k.wav> <bpm>` | The clip's own tempo, and where in the beat its onsets fall. |
| `grid.py <file-48k.wav> <bpm>` | Where the sharp sounds fall against the eighth-note grid, in ms. |
| `notes.py <file-48k.wav> <bpm>` | The lowest strong note of each bar. Read all eight bars of the demo's own bass stem right; the two earlier versions did not. |
| `spikes.py <render-48k.wav> <bpm> [level]` | The loud moments and how short they are (clicks). |
| `mix.py <input.wav> <render.wav> <mix.wav> <ms>` | Input and render at equal loudness, the render moved `<ms>` earlier. |

Limits found while using them:

- At 100 bpm a beat is exactly 15 of the model's 40 ms frames, so anything that repeats with the beat also
  repeats with the frames. To tell a fault at frame edges from musical timing, use an input at another tempo.
- `look.py` and `grid.py` find timing from sharp onsets. A click right after each drum hit would by itself make
  a render look tightly locked.
- `notes.py` reads the kick drum's pitch as a note where drums and bass share a file.
