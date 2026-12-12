"""Where a clip's sharp sounds (above 2 kHz) fall against the eighth-note grid of a known tempo, in ms:
python grid.py <file-48k.wav> <bpm>
Run it on the input too: the cloud test's own drum stem reads +12 ms, so only the difference counts."""
import sys, numpy as np, wavio
sr, y = wavio.read(sys.argv[1]); bpm = float(sys.argv[2]); eighth = 60/bpm/2; m = y.mean(1)
n, hop = 256, 48
idx = np.arange(0, len(m)-n, hop)
M = np.log1p(100*np.abs(np.fft.rfft(np.stack([m[i:i+n] for i in idx])*np.hanning(n), axis=1)))[:, int(2000*n/sr):]
d = np.diff(M, axis=0); d[d < 0] = 0; f = d.sum(1)
t = (np.arange(len(f))*hop + n/2)/sr
ph = ((t + eighth/2) % eighth) - eighth/2
half = int(round(eighth/2/0.002)); prof = np.zeros(2*half + 1)
np.add.at(prof, np.clip(np.round(ph/0.002).astype(int) + half, 0, 2*half), np.clip(f - f.mean(), 0, None))
sm = np.convolve(prof, np.ones(3)/3, 'same')
print(sys.argv[1].split('/')[-1] + ': sharp onsets peak %+d ms from the eighth-note grid; strength at ' % ((np.argmax(sm) - half)*2)
      + ', '.join('%+d ms %.0f' % (ms, sm[half + ms//2]) for ms in (0, 10, 20, 30, 40, 50)))
