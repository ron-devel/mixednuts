"""The lowest strong note in each bar of a 48 kHz clip: python notes.py <file.wav> <bpm>
For each bar, takes the spectrum from 30 to 400 Hz, and for every candidate note from 30 to 130 Hz adds up the
strength at the note and its 2nd, 3rd and 4th harmonic; the note whose series is strongest wins (a low C then
counts its harmonic on G as its own)."""
import sys, numpy as np, wavio
sr, y = wavio.read(sys.argv[1]); bpm = float(sys.argv[2]); m = y.mean(1)
names = 'C C# D D# E F F# G G# A A# B'.split(); bar = 4*60/bpm; out = []
for b in range(int(round(len(m)/sr/bar))):
    seg = m[int(b*bar*sr):int((b+1)*bar*sr)]
    Z = np.abs(np.fft.rfft(seg*np.hanning(len(seg)), 1 << 19))**2; ff = np.fft.rfftfreq(1 << 19, 1/sr)
    def power(f):                      # within a third of a semitone of f
        k = (ff > f*2**(-1/36)) & (ff < f*2**(1/36)); return Z[k].sum()
    score = {}
    for midi in range(23, 49):         # B0 (31 Hz) to C3 (131 Hz)
        f = 440*2**((midi-69)/12)
        parts = [power(f*h) for h in (1, 2, 3, 4)]
        score[midi] = sum(np.sqrt(p) for p in parts)
    cl = np.zeros(12)
    for midi, v in score.items(): cl[midi % 12] = max(cl[midi % 12], v)
    top = np.argsort(cl)[::-1][:3]
    out.append(f'{names[top[0]]}({100*cl[top[0]]/cl.sum():.0f}%) then {names[top[1]]}')
print(' | '.join(out))
