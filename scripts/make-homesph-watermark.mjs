// The Homes.ph watermark for Ad Branding (features/dashboard/ad-branding/page.tsx): the logo as one
// white shape — the blue letters and the door solid, the orange roof inside the "H" solid, and a
// clean see-through gap wherever the roof meets the blue, so the house still reads once the logo is
// one colour. (The original has only a hair-thin pale border there, which the page's automatic
// rule turns into a broken seam.) Every pixel is labelled blue or orange by its hue; the blue (the
// letters, the H's legs, the door) is kept whole, and a roof pixel with blue within 2×GAP of it on
// the same row is trimmed. Drawn at 2x so the page's downscale smooths the edges.
//
//   node scripts/make-homesph-watermark.mjs public/logos/ad-branding/homes-ph.png \
//     public/logos/ad-branding/watermark/homes-ph.png [preview.png]
import sharp from "sharp";

const SCALE = 2;
const GAP = 0.011; // half the gap, as a share of the logo's height
const ORANGE = 40;
const BLUE = 232;

const hd = (a, b) => { const d = Math.abs(a - b); return d > 180 ? 360 - d : d };
function hueSat(r, g, b) {
  const mx = Math.max(r, g, b), c = mx - Math.min(r, g, b);
  let h = 0;
  if (c) h = mx === r ? ((g - b) / c + 6) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return { h: h * 60, s: mx ? c / mx : 0 };
}

const [, , input, output, preview] = process.argv;
const meta = await sharp(input).metadata();
const { data, info } = await sharp(input).resize({ width: meta.width * SCALE, kernel: "lanczos3" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;

// 0 = nothing, 1 = blue, 2 = orange, 3 = white / grey (cut).
const label = new Uint8Array(W * H);
for (let p = 0; p < W * H; p++) {
  const i = p * 4;
  if (data[i + 3] < 128) continue;
  const { h, s } = hueSat(data[i], data[i + 1], data[i + 2]);
  const lum = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
  label[p] = s < 0.15 && lum > 0.72 ? 3 : hd(h, ORANGE) < hd(h, BLUE) ? 2 : 1;
}

const r = Math.max(1, Math.round(H * GAP));
// Straighten the legs: next to the roof the legs' inner edge pixels are tinted by the orange (and
// the original's pale border), so they read as roof and the edge came out 2 px short there.
// Around the roof only, a pixel with leg (blue) straight above AND below it in the same column is
// leg too, as solid as the leg above it — that refills the dent and nothing else (the space above
// the roof and the gaps beside it have no blue above them).
{
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let p = 0; p < W * H; p++) if (label[p] === 2) { const x = p % W, y = (p / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const pad = 4 * r;
  for (let x = Math.max(0, x0 - pad); x <= Math.min(W - 1, x1 + pad); x++) {
    let above = -1;
    for (let y = Math.max(0, y0 - pad); y <= Math.min(H - 1, y1 + pad); y++) {
      if (label[y * W + x] === 1) {
        if (above >= 0 && y - above > 1) for (let f = above + 1; f < y; f++) { label[f * W + x] = 1; data[(f * W + x) * 4 + 3] = data[(above * W + x) * 4 + 3]; }
        above = y;
      }
    }
  }
}

// The gap is taken ONLY from the roof: the H's legs stay whole, straight pillars. Sideways only —
// the roof meets the legs at vertical edges, so trimming each roof pixel that has the blue within
// 2r on its own row leaves a straight vertical gap of 2r between the roof's ends and the legs.
const gap = 2 * r;
const at = (x, y) => (x < 0 || x >= W ? 0 : label[y * W + x]);
const out = new Uint8Array(W * H);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const p = y * W + x;
    const me = label[p];
    if (me === 1) { out[p] = 1; continue; }
    if (me !== 2) continue;
    let cut = false;
    for (let k = 1; k <= gap && !cut; k++) if (at(x + k, y) === 1 || at(x - k, y) === 1) cut = true;
    if (!cut) out[p] = 1;
  }
}

for (let p = 0, i = 0; p < W * H; p++, i += 4) {
  data[i] = data[i + 1] = data[i + 2] = 255;
  if (!out[p]) data[i + 3] = 0;
}

await sharp(data, { raw: info }).png().toFile(output);
if (preview) {
  await sharp({ create: { width: W + 80, height: H + 80, channels: 4, background: "#3b5b7a" } })
    .composite([{ input: output, left: 40, top: 40 }]).png().toFile(preview);
}
