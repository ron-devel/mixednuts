// The bar, drawn: where in the bar the band is, shown as a place and never as a blink.
// A ring (once round is one bar, the one at the top) or a track (left to right is one bar, the one at both ends).
//
// Nothing here flashes. At 300 beats a minute a light that blinked on every beat would blink five times a
// second, more than the three a second that is safe for people with photosensitive epilepsy. So:
// - the place is a dot that moves, and a thin band behind it that grows;
// - when the bar starts again that band fades out (FADE_MS) instead of vanishing;
// - the one is a socket the dot lands in, which grows a little while the dot comes near: size, not brightness;
// - with "reduce motion" set on the device, the dot steps from beat to beat and nothing fades or grows.

/** The band of the bar just ended fades out over this long. */
const FADE_MS = 350;
/** How strong the band behind the dot is (the dot itself and the socket are solid). */
const BAND = 0.4;

export class BarView {
  constructor(ring, track) {
    this.ring = ring;
    this.track = track;
    this.colours = null;
    this.still = false;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    this.still = Boolean(motion?.matches);
    motion?.addEventListener?.('change', () => (this.still = motion.matches));
    scheme?.addEventListener?.('change', () => (this.colours = null));
  }

  /**
   * Draws the bar. `pos` is the place in the bar in beats (0 up to `beats`), `beatMs` the length of a beat.
   * `doubt` says the one shown may not be the band's: the socket is drawn open and grey.
   */
  draw({ look, running, beats, pos, beatMs, doubt }) {
    const canvas = look === 'track' ? this.track : this.ring;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }
    if (!this.colours) {
      const style = getComputedStyle(canvas);
      const read = (name) => style.getPropertyValue(name).trim();
      this.colours = { stage: read('--stage'), faint: read('--faint'), bg: read('--bg'), text: read('--text') };
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const at = this.still ? Math.floor(pos + 1e-9) : pos;
    // What is left of the bar before: fades from the moment the bar starts.
    const fading = running && !this.still ? Math.max(0, 1 - (pos * beatMs) / FADE_MS) : 0;
    // The socket grows through the last beat before the one and settles through the half beat after it.
    const u = Math.max(0, at - (beats - 1));
    const coming = running && !this.still ? u * u : 0;
    const going = running && !this.still ? Math.max(0, 1 - at / 0.5) ** 2 : 0;
    const info = { running, beats, at, fading, coming, going, doubt };
    if (look === 'track') this.drawTrack(ctx, width, height, info);
    else this.drawRing(ctx, width, height, info);
  }

  drawRing(ctx, width, height, { running, beats, at, fading, coming, going, doubt }) {
    const { stage, faint, bg } = this.colours;
    const colour = doubt ? faint : stage;
    const cx = width / 2;
    const cy = height / 2;
    const band = Math.max(8, width * 0.07);
    const socket = band * 1.15; // the socket's size at rest
    const r = Math.min(width, height) / 2 - socket * 1.45 - 2;
    const top = -Math.PI / 2;
    const angle = (beat) => top + (beat / beats) * 2 * Math.PI;
    const arc = (from, to, style, alpha) => {
      if (to <= from) return;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = style;
      ctx.lineWidth = band;
      ctx.beginPath();
      ctx.arc(cx, cy, r, from, to);
      ctx.stroke();
    };
    arc(0, 2 * Math.PI, faint, 0.22);
    if (running) {
      arc(angle(at), angle(beats), colour, BAND * fading);
      arc(top, angle(at), colour, BAND);
    }
    // A notch at every beat after the first.
    ctx.globalAlpha = 1;
    ctx.strokeStyle = bg;
    ctx.lineWidth = 2.5;
    for (let beat = 1; beat < beats; beat++) {
      const a = angle(beat);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - band / 2 - 1), cy + Math.sin(a) * (r - band / 2 - 1));
      ctx.lineTo(cx + Math.cos(a) * (r + band / 2 + 1), cy + Math.sin(a) * (r + band / 2 + 1));
      ctx.stroke();
    }
    // The one: a socket at the top.
    this.socket(ctx, cx, cy - r, socket * (1 + 0.4 * Math.max(coming, going)), colour, doubt);
    if (running) this.dot(ctx, cx + Math.cos(angle(at)) * r, cy + Math.sin(angle(at)) * r, band * 0.62, colour);
  }

  drawTrack(ctx, width, height, { running, beats, at, fading, coming, going, doubt }) {
    const { stage, faint, bg } = this.colours;
    const colour = doubt ? faint : stage;
    const band = Math.max(8, height * 0.3);
    const socket = band * 1.15;
    const pad = socket * 1.45 + 2;
    const left = pad;
    const right = width - pad;
    const y = height / 2;
    const x = (beat) => left + (beat / beats) * (right - left);
    const bar = (from, to, style, alpha) => {
      if (to <= from) return;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = style;
      ctx.fillRect(from, y - band / 2, to - from, band);
    };
    bar(left, right, faint, 0.22);
    if (running) {
      bar(x(at), right, colour, BAND * fading);
      bar(left, x(at), colour, BAND);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = bg;
    for (let beat = 1; beat < beats; beat++) ctx.fillRect(x(beat) - 1.25, y - band / 2 - 1, 2.5, band + 2);
    // The one is at both ends: this bar's on the left, the next bar's on the right.
    this.socket(ctx, left, y, socket * (1 + 0.4 * going), colour, doubt);
    this.socket(ctx, right, y, socket * (1 + 0.4 * coming), colour, doubt);
    if (running) this.dot(ctx, x(at), y, band * 0.62, colour);
  }

  socket(ctx, x, y, radius, colour, doubt) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.colours.bg;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = colour;
    ctx.lineWidth = Math.max(2.5, radius * 0.28);
    ctx.setLineDash(doubt ? [radius * 0.5, radius * 0.45] : []);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  dot(ctx, x, y, radius, colour) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
  }
}
