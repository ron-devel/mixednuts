"""Is a render one 40 ms frame repeated (a broken engine)? python sameframes.py <render.wav>
A likeness near 1 from one frame to the next means yes; real music gives a value near 0."""
import sys, numpy as np, wavio
sr, y = wavio.read(sys.argv[1]); m = y.mean(1); n = 1920
fr = [m[i:i+n] for i in range(0, len(m)-n+1, n)]
rms = [float(np.sqrt((f**2).mean())) for f in fr]
same = np.mean([np.corrcoef(fr[i], fr[i+1])[0,1] for i in range(5, len(fr)-1)])
S = np.abs(np.fft.rfft(m*np.hanning(len(m)))); f = np.fft.rfftfreq(len(m), 1/sr)
top = np.argsort(S)[::-1][:5]
print(sys.argv[1].split('/')[-1], f'{len(m)/sr:.2f} s; frame rms min {min(rms):.3f} max {max(rms):.3f}; share of frames quieter than 0.003: {100*np.mean(np.array(rms) < 0.003):.0f}%; mean likeness of one 40 ms frame to the next {same:.3f}; strongest at', ' '.join(f'{f[k]:.0f} Hz' for k in top))
