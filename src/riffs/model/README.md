# The beat model Riffs can listen with

- `beat-this-live.onnx` is **Beat This! Live** (the small model, from the published checkpoint
  `beat_this_live.ckpt`), made by the Institute of Computational Perception, JKU Linz:
  <https://github.com/CPJKU/beat_this_live>. Code and weights are under the MIT licence; its text is in
  `LICENSE` here. Its makers note that some of the recordings it was trained on are copyrighted or under
  limited Creative Commons licences.
- The weights are theirs, unchanged. What is ours is the form: the model rewritten to take one frame
  (20 ms of sound) at a time with its memory passed in and handed back, and exported as ONNX on
  10 December 2026 with `scripts/beat-this-live/step.py` and `export.py` (torch 2.15, opset 17).
  SHA-256 of the file: `b220c086308a99c0bea8e8ca2ab9049fe2d91ca1e906fddddf1e8c7115271494`.
- `beat-this-live.json` is what the page needs to run it: the shapes of its memory and the numbers
  for the frame's position.

The page loads these only when "with a model that finds the beat and the one" is chosen under
"Listen to the band". See `design/riffs.md`.
