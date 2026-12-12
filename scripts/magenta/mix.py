"""Mixes an input clip with the accompaniment rendered for it. The accompaniment is moved EARLY ms earlier first
(the file tool writes it a little behind its input):
python mix.py <input.wav> <accompaniment.wav> <mix.wav> <EARLY ms> [accompaniment-only-copy.wav]"""
import sys, shutil, numpy as np, soxr, wavio
sri, x = wavio.read(sys.argv[1]); sro, y = wavio.read(sys.argv[2])
assert sro == 48000
if sri != 48000: x = soxr.resample(x, sri, 48000, 'HQ')
early = int(round(float(sys.argv[4]) * 48)); y = y[early:]
n = max(len(x), len(y))
pad = lambda a: np.concatenate([a, np.zeros((n - len(a), a.shape[1]))])
# Bring both to the same loudness before adding, so neither buries the other.
rms = lambda a: float(np.sqrt((a ** 2).mean()))
x, y = pad(x), pad(y)
m = x / rms(x) + y / rms(y)
m = m / np.abs(m).max() * 0.89
wavio.write(sys.argv[3], 48000, m)
print('mix: accompaniment moved %d samples earlier; %.2f s, peak %.2f; input rms %.3f, accompaniment rms %.3f (set equal in the mix)' % (early, n / 48000, np.abs(m).max(), rms(x), rms(y)))
if len(sys.argv) > 5: shutil.copyfile(sys.argv[2], sys.argv[5])
