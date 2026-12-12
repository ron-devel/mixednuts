"""Looks at a rendered accompaniment against its input: length, level, where its energy lies, how it sits in time, and the bass note per bar."""
import sys, numpy as np, soxr, wavio
inp, out, bpm = sys.argv[1], sys.argv[2], float(sys.argv[3])
sri, x = wavio.read(inp); sro, y = wavio.read(out)
x = soxr.resample(x, sri, 48000, 'HQ') if sri != 48000 else x
sr = 48000
print(f'input {len(x)/sr:.2f} s, output {len(y)/sr:.2f} s at {sro} Hz, {y.shape[1]} channels; output peak {np.abs(y).max():.2f}, rms {np.sqrt((y**2).mean()):.3f}')
xm, ym = x.mean(1), y.mean(1)
print('output rms per second:', ' '.join(f'{np.sqrt((ym[i:i+sr]**2).mean()):.2f}' for i in range(0, len(ym), sr)))
S = np.abs(np.fft.rfft(ym * np.hanning(len(ym))))**2; f = np.fft.rfftfreq(len(ym), 1/sr)
tot = S.sum()
print('output energy: below 60 Hz %.0f%%, 60-250 Hz %.0f%%, 250-2000 Hz %.0f%%, above 2000 Hz %.0f%%' % tuple(100*S[(f>=a)&(f<b)].sum()/tot for a,b in [(0,60),(60,250),(250,2000),(2000,24000)]))

def flux(s, hop=96, n=1024, above=0):          # onset strength every 2 ms, optionally only above a frequency
    idx = np.arange(0, len(s)-n, hop)
    w = np.hanning(n)
    M = np.log1p(100*np.abs(np.fft.rfft(np.stack([s[i:i+n] for i in idx])*w, axis=1)))
    M = M[:, int(above*n/48000):]
    d = np.diff(M, axis=0); d[d<0] = 0
    return d.sum(1)
fx, fy = flux(xm), flux(ym)
n = min(len(fx), len(fy)); fx, fy = fx[:n]-fx[:n].mean(), fy[:n]-fy[:n].mean()
lags = np.arange(-150, 151)           # ±300 ms
c = [np.dot(fx[max(0,-l):n-max(0,l)], fy[max(0,l):n-max(0,-l)]) for l in lags]
c = np.array(c)/np.sqrt((fx**2).sum()*(fy**2).sum())
best = lags[np.argmax(c)]
print(f'onsets of the output against the input: best match with the output {best*2:+d} ms later (correlation {c.max():.2f}; at 0 ms {c[150]:.2f}, at +40 ms {c[170]:.2f}, at -40 ms {c[130]:.2f})')

# The same with a short window and only above 2 kHz for the output (sharp sounds such as drum hits), ±300 ms.
hx, hy = flux(xm, 48, 256), flux(ym, 48, 256, 2000)
m = min(len(hx), len(hy)); hx, hy = hx[:m]-hx[:m].mean(), hy[:m]-hy[:m].mean()
hl = np.arange(-300, 301)
hc = np.array([np.dot(hx[max(0,-l):m-max(0,l)], hy[max(0,l):m-max(0,-l)]) for l in hl])/np.sqrt((hx**2).sum()*(hy**2).sum())
print(f'sharp sounds of the output (above 2 kHz) against the input: best match with the output {hl[np.argmax(hc)]:+d} ms later (correlation {hc.max():.2f}; at 0 ms {hc[300]:.2f})')
# Is the output just the input again? Likeness of the two waveforms at the best shift within ±100 ms.
k = min(len(xm), len(ym)); a, b = xm[:k]-xm[:k].mean(), ym[:k]-ym[:k].mean()
F = np.fft.irfft(np.fft.rfft(a, 2*k)*np.conj(np.fft.rfft(b, 2*k)))
w = np.concatenate([F[-4800:], F[:4801]])/np.sqrt((a**2).sum()*(b**2).sum())
print('waveform likeness of output and input (1 = the same sound): %.3f' % np.abs(w).max())

# How much of the output's onset strength falls near the input's grid of sixteenths (the tempo is known).
six = 60/bpm/4
t = (np.arange(len(fy))*96 + 512)/sr
ph = ((t/six + 0.5) % 1) - 0.5        # distance to the nearest sixteenth, in sixteenths
pos = np.clip(fy + fy.mean()*0, 0, None)
print('output onset strength within 30 ms of a sixteenth of the input: %.0f%% (%.0f%% would be chance)' % (100*pos[np.abs(ph)*six<0.03].sum()/pos.sum(), 100*0.06/six))

# The strongest low note in each bar.
names = 'C C# D D# E F F# G G# A A# B'.split()
bar = 4*60/bpm
row = []
for b in range(int(round(len(ym)/sr/bar))):
    seg = ym[int(b*bar*sr):int((b+1)*bar*sr)]
    Z = np.abs(np.fft.rfft(seg*np.hanning(len(seg)), 1<<18)); ff = np.fft.rfftfreq(1<<18, 1/sr)
    chroma = np.zeros(12)
    band = (ff>=30)&(ff<=200)
    midi = 69+12*np.log2(ff[band]/440)
    np.add.at(chroma, np.round(midi).astype(int)%12, Z[band]**2)
    top = np.argsort(chroma)[::-1][:3]
    row.append(f'bar {b+1}: ' + ' '.join(f'{names[k]} {100*chroma[k]/chroma.sum():.0f}%' for k in top))
print('low notes (30-200 Hz) by bar:\n  ' + '\n  '.join(row))
