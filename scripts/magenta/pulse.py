"""Tempo and beat placement of a clip from its onsets: python pulse.py <file-at-48k.wav> <bpm>"""
import sys, numpy as np, wavio
sr, y = wavio.read(sys.argv[1]); bpm = float(sys.argv[2]); m = y.mean(1)
def flux(s, hop=96, n=1024, lo=0, hi=24000):
    idx = np.arange(0, len(s)-n, hop); w = np.hanning(n)
    M = np.log1p(100*np.abs(np.fft.rfft(np.stack([s[i:i+n] for i in idx])*w, axis=1)))[:, int(lo*n/sr):int(hi*n/sr)+1]
    d = np.diff(M, axis=0); d[d < 0] = 0; return d.sum(1)
for name, lo, hi in (('all', 0, 24000), ('below 250 Hz', 0, 250), ('above 2 kHz', 2000, 24000)):
    f = flux(m, lo=lo, hi=hi); f = f - f.mean()
    ac = np.correlate(f, f, 'full')[len(f)-1:]; ac /= ac[0]
    lags = np.arange(len(ac))*0.002
    k = (lags > 0.25) & (lags < 1.3); best = lags[k][np.argmax(ac[k])]
    beat = 60/bpm; t = (np.arange(len(f))*96 + 512)/sr; pos = np.clip(f, 0, None)
    hist = np.zeros(8)   # where in the beat the onset strength falls, in eighths of a beat
    np.add.at(hist, (np.round((t/beat % 1)*8).astype(int)) % 8, pos)
    print(f'{name:13s} strongest repeat every {best:.3f} s (a beat at {bpm:.0f} bpm is {beat:.3f} s; likeness at one beat {ac[int(round(beat/0.002))]:.2f}, at half a beat {ac[int(round(beat/2/0.002))]:.2f}, at a bar {ac[int(round(beat*4/0.002))]:.2f}); onset strength by eighth of the beat: ' + ' '.join('%2.0f%%' % v for v in 100*hist/hist.sum()))
S = np.abs(np.fft.rfft(m*np.hanning(len(m))))**2; ff = np.fft.rfftfreq(len(m), 1/sr)
print('energy: ' + ', '.join('%s %.1f%%' % (n, 100*S[(ff>=a)&(ff<b)].sum()/S.sum()) for n, a, b in (('<60', 0, 60), ('60-250', 60, 250), ('250-1k', 250, 1000), ('1-4k', 1000, 4000), ('4-10k', 4000, 10000), ('>10k', 10000, 24001))))
