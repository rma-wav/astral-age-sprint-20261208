// astral-age-sprint-20261208 — video generator (run on my own machine).
// Renders a 60 s vertical (1080x1920) 80s New Age space-magic fantasy pilot
// as 8 shots x 7.5 s, every pixel drawn procedurally from code: nebula skies,
// chrome geometry, glowing sigils, crystals, and one original hooded
// traveller who opens the pilot (shot 1) and returns to close it (shot 8).
// Audio is synthesized too: a slow synth-pad chord progression plus a
// pentatonic pluck arpeggio, written as a WAV by this script.
// No network, no borrowed assets, no randomness beyond a fixed seed:
// the same bytes come out on every run.
//
// Usage: node generate.mjs   (needs ffmpeg on PATH; writes video.mp4,
// audio.wav next to this file)
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const W = 540; // render width; ffmpeg upscales to 1080x1920
const H = 960;
const FPS_UNIQUE = 12; // unique frames per second (ffmpeg doubles to 24)
const DURATION = 60; // seconds
const SHOT = 7.5; // seconds per shot
const N_SHOTS = 8;
const TOTAL_FRAMES = DURATION * FPS_UNIQUE;

// ---- deterministic RNG -------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- small drawing helpers on an RGB24 buffer --------------------------
function newFrame() { return Buffer.alloc(W * H * 3); }

function vgrad(buf, top, mid, bot) {
  // vertical gradient: top -> mid at 45% -> bottom
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    let a, b, f;
    if (t < 0.45) { a = top; b = mid; f = t / 0.45; }
    else { a = mid; b = bot; f = (t - 0.45) / 0.55; }
    const r = Math.round(a[0] + (b[0] - a[0]) * f);
    const g = Math.round(a[1] + (b[1] - a[1]) * f);
    const bl = Math.round(a[2] + (b[2] - a[2]) * f);
    const off = y * W * 3;
    for (let x = 0; x < W; x++) {
      buf[off + x * 3] = r; buf[off + x * 3 + 1] = g; buf[off + x * 3 + 2] = bl;
    }
  }
}

// Additive radial glow sprite.
function glow(buf, cx, cy, rad, r, g, b, strength) {
  const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(W - 1, Math.ceil(cx + rad));
  const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(H - 1, Math.ceil(cy + rad));
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) / rad;
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / rad;
      const d2 = dx * dx + dy * dy;
      if (d2 >= 1) continue;
      const fall = (1 - d2) * (1 - d2) * strength;
      const o = (y * W + x) * 3;
      buf[o] = Math.min(255, buf[o] + r * fall);
      buf[o + 1] = Math.min(255, buf[o + 1] + g * fall);
      buf[o + 2] = Math.min(255, buf[o + 2] + b * fall);
    }
  }
}

// Soft filled disc (alpha blend over).
function disc(buf, cx, cy, rad, r, g, b, alpha) {
  const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(W - 1, Math.ceil(cx + rad));
  const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(H - 1, Math.ceil(cy + rad));
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) / rad;
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / rad;
      const d2 = dx * dx + dy * dy;
      if (d2 >= 1) continue;
      const a = alpha * (1 - d2 * 0.6);
      const o = (y * W + x) * 3;
      buf[o] = Math.round(buf[o] * (1 - a) + r * a);
      buf[o + 1] = Math.round(buf[o + 1] * (1 - a) + g * a);
      buf[o + 2] = Math.round(buf[o + 2] * (1 - a) + b * a);
    }
  }
}

// Line segment with soft square falloff.
function line(buf, x0, y0, x1, y1, width, r, g, b, alpha) {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const steps = Math.ceil(len);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    disc(buf, x0 + dx * t, y0 + dy * t, width, r, g, b, alpha);
  }
}

// Filled polygon (scanline fill).
function poly(buf, pts, r, g, b, alpha) {
  let minY = H, maxY = 0;
  for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  minY = Math.max(0, Math.floor(minY)); maxY = Math.min(H - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.floor(xs[k])), xb = Math.min(W - 1, Math.ceil(xs[k + 1]));
      for (let x = xa; x <= xb; x++) {
        const o = (y * W + x) * 3;
        buf[o] = Math.round(buf[o] * (1 - alpha) + r * alpha);
        buf[o + 1] = Math.round(buf[o + 1] * (1 - alpha) + g * alpha);
        buf[o + 2] = Math.round(buf[o + 2] * (1 - alpha) + b * alpha);
      }
    }
  }
}

// ---- the hooded traveller (one original character, drawn from code) -----
// Silhouette: hooded cloak, staff with a glowing orb. cx = feet centre,
// s = height in px, bob = vertical sway, rim = rim-light colour.
function traveller(buf, cx, feetY, s, bob, rim, staffGlow) {
  const y0 = feetY - s + bob; // top of hood
  // cloak body
  poly(buf, [
    [cx - s * 0.16, feetY], [cx - s * 0.13, y0 + s * 0.42],
    [cx - s * 0.07, y0 + s * 0.30], [cx + s * 0.07, y0 + s * 0.30],
    [cx + s * 0.13, y0 + s * 0.42], [cx + s * 0.16, feetY],
  ], 8, 6, 18, 1);
  // hood
  disc(buf, cx, y0 + s * 0.10, s * 0.085, 10, 8, 22, 1);
  poly(buf, [
    [cx - s * 0.085, y0 + s * 0.16], [cx, y0 - s * 0.01], [cx + s * 0.085, y0 + s * 0.16],
    [cx + s * 0.05, y0 + s * 0.20], [cx - s * 0.05, y0 + s * 0.20],
  ], 10, 8, 22, 1);
  // face shadow with two faint glowing eyes
  disc(buf, cx - s * 0.028, y0 + s * 0.10, s * 0.008, 190, 220, 255, 0.9);
  disc(buf, cx + s * 0.028, y0 + s * 0.10, s * 0.008, 190, 220, 255, 0.9);
  // rim light on the cloak edge
  line(buf, cx - s * 0.15, feetY, cx - s * 0.125, y0 + s * 0.42, 2.5, rim[0], rim[1], rim[2], 0.85);
  line(buf, cx + s * 0.15, feetY, cx + s * 0.125, y0 + s * 0.42, 2.5, rim[0], rim[1], rim[2], 0.85);
  // staff with glowing orb
  const sx = cx + s * 0.20;
  line(buf, sx, feetY, sx, y0 + s * 0.05, 3, 60, 55, 80, 1);
  glow(buf, sx, y0 + s * 0.02, s * 0.07, staffGlow[0], staffGlow[1], staffGlow[2], 0.9);
  disc(buf, sx, y0 + s * 0.02, s * 0.028, 255, 250, 230, 1);
  // ground shadow glow under the traveller
  glow(buf, cx, feetY + 4, s * 0.22, rim[0], rim[1], rim[2], 0.35);
}

// ---- glowing sigil ring (rotating rune circle) --------------------------
function sigil(buf, cx, cy, rad, rot, col, alpha) {
  const [r, g, b] = col;
  // outer + inner circles as dotted rings
  for (let ring = 0; ring < 2; ring++) {
    const rr = rad * (ring === 0 ? 1 : 0.72);
    const n = 48;
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * Math.PI * 2;
      disc(buf, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 2.2, r, g, b, alpha);
    }
  }
  // rune ticks: short radial spokes, alternating lengths
  for (let i = 0; i < 16; i++) {
    const a = rot * 1.7 + (i / 16) * Math.PI * 2;
    const l0 = rad * 0.78, l1 = rad * (i % 2 === 0 ? 0.98 : 0.88);
    line(buf, cx + Math.cos(a) * l0, cy + Math.sin(a) * l0,
      cx + Math.cos(a) * l1, cy + Math.sin(a) * l1, 2, r, g, b, alpha * 0.9);
  }
  // inner triangle + star lines
  for (let k = 0; k < 3; k++) {
    const a1 = rot + (k / 3) * Math.PI * 2, a2 = rot + ((k + 1) / 3) * Math.PI * 2;
    line(buf, cx + Math.cos(a1) * rad * 0.62, cy + Math.sin(a1) * rad * 0.62,
      cx + Math.cos(a2) * rad * 0.62, cy + Math.sin(a2) * rad * 0.62, 2, r, g, b, alpha * 0.8);
  }
  glow(buf, cx, cy, rad * 0.5, r, g, b, 0.35);
}

// ---- crystal cluster ----------------------------------------------------
function crystal(buf, x, baseY, h, wdt, col, glowCol) {
  const [r, g, b] = col;
  poly(buf, [[x - wdt / 2, baseY], [x - wdt * 0.18, baseY - h], [x + wdt * 0.12, baseY - h * 0.92], [x + wdt / 2, baseY]], r, g, b, 0.95);
  // bright facet edge
  line(buf, x - wdt * 0.18, baseY - h, x + wdt * 0.12, baseY - h * 0.92, 2, 255, 255, 255, 0.7);
  line(buf, x - wdt * 0.18, baseY - h, x - wdt / 2, baseY, 2, 255, 255, 255, 0.35);
  glow(buf, x, baseY - h * 0.55, h * 0.5, glowCol[0], glowCol[1], glowCol[2], 0.25);
}

// ---- shot definitions ---------------------------------------------------
// Each shot: gradient colours, nebula blobs [x,y,radius,r,g,b,strength],
// star count, and a draw(t, frame, buf) that adds the moving layer.
// t = 0..1 within the shot.
const SHOTS = [
  { // 1 — OPENING: traveller on a chrome ridge under a violet nebula
    grad: [[16, 6, 42], [64, 20, 96], [10, 4, 26]],
    blobs: [[150, 220, 260, 150, 60, 220, 0.55], [430, 130, 200, 90, 140, 255, 0.5], [270, 620, 300, 220, 80, 190, 0.35]],
    stars: 170, ridge: true,
    draw(t, f, buf) {
      // chrome planet with ring, upper right
      disc(buf, 400, 150, 62, 210, 215, 235, 1);
      disc(buf, 382, 132, 46, 160, 165, 200, 1);
      line(buf, 322, 196, 478, 104, 5, 200, 220, 255, 0.8);
      line(buf, 330, 206, 470, 116, 2, 200, 220, 255, 0.5);
      // glowing sigil ring above the traveller
      sigil(buf, 270, 330, 86 + Math.sin(t * 6) * 4, t * 0.9, [190, 140, 255], 0.9);
      traveller(buf, 270, 800, 250, Math.sin(t * Math.PI * 2) * 3, [190, 140, 255], [200, 160, 255]);
    },
  },
  { // 2 — chrome pyramid floating over a star sea
    grad: [[8, 10, 44], [30, 60, 130], [4, 6, 24]],
    blobs: [[110, 180, 240, 60, 120, 255, 0.5], [440, 300, 220, 255, 70, 160, 0.45], [270, 760, 320, 40, 90, 200, 0.3]],
    stars: 220, ridge: false,
    draw(t, f, buf) {
      const bob = Math.sin(t * Math.PI * 2) * 10;
      const cx = 270, cy = 430 + bob;
      // pyramid: two faces + bright edge
      poly(buf, [[cx, cy - 190], [cx - 150, cy + 90], [cx, cy + 60]], 120, 130, 165, 1);
      poly(buf, [[cx, cy - 190], [cx, cy + 60], [cx + 150, cy + 90]], 190, 200, 225, 1);
      line(buf, cx, cy - 190, cx, cy + 60, 3, 255, 255, 255, 0.9);
      line(buf, cx, cy - 190, cx - 150, cy + 90, 2, 220, 230, 255, 0.7);
      line(buf, cx, cy - 190, cx + 150, cy + 90, 2, 220, 230, 255, 0.7);
      glow(buf, cx, cy - 190, 60, 160, 200, 255, 0.7);
      disc(buf, cx, cy - 190, 10, 255, 255, 255, 1);
      // orbiting sigil dots
      for (let i = 0; i < 10; i++) {
        const a = t * 2.2 + (i / 10) * Math.PI * 2;
        disc(buf, cx + Math.cos(a) * 195, cy + 40 + Math.sin(a) * 42, 3.5, 140, 220, 255, 0.9);
      }
      // star sea horizon glow
      glow(buf, 270, 880, 320, 60, 120, 255, 0.5);
    },
  },
  { // 3 — giant sigil + crystal cluster, teal and gold
    grad: [[6, 26, 30], [20, 90, 90], [4, 14, 20]],
    blobs: [[270, 300, 280, 60, 220, 200, 0.5], [90, 700, 260, 255, 190, 80, 0.3], [470, 650, 240, 40, 160, 160, 0.35]],
    stars: 150, ridge: true,
    draw(t, f, buf) {
      sigil(buf, 270, 380, 190 + Math.sin(t * 5) * 6, -t * 0.7, [120, 255, 220], 0.95);
      sigil(buf, 270, 380, 120, t * 1.1, [255, 210, 120], 0.85);
      disc(buf, 270, 380, 26, 255, 240, 200, 1);
      glow(buf, 270, 380, 120, 140, 255, 220, 0.5);
      crystal(buf, 120, 900, 190, 74, [30, 140, 130], [80, 255, 220]);
      crystal(buf, 210, 910, 130, 58, [40, 170, 150], [80, 255, 220]);
      crystal(buf, 420, 900, 210, 80, [150, 120, 40], [255, 210, 120]);
      crystal(buf, 480, 915, 120, 52, [170, 140, 50], [255, 210, 120]);
    },
  },
  { // 4 — traveller walks through the chrome star gate
    grad: [[24, 8, 48], [90, 30, 110], [8, 4, 24]],
    blobs: [[270, 260, 300, 180, 90, 255, 0.5], [80, 140, 200, 90, 140, 255, 0.4], [470, 700, 260, 255, 120, 180, 0.3]],
    stars: 190, ridge: true,
    draw(t, f, buf) {
      // chrome arch (two pillars + top beam) with light inside
      const cx = 270;
      poly(buf, [[cx - 150, 860], [cx - 128, 860], [cx - 128, 300], [cx - 150, 300]], 170, 175, 200, 1);
      poly(buf, [[cx + 128, 860], [cx + 150, 860], [cx + 150, 300], [cx + 128, 300]], 170, 175, 200, 1);
      poly(buf, [[cx - 165, 300], [cx + 165, 300], [cx + 150, 262], [cx - 150, 262]], 200, 205, 230, 1);
      glow(buf, cx, 560, 220, 200, 160, 255, 0.55);
      // light beam down the gate
      poly(buf, [[cx - 90, 300], [cx + 90, 300], [cx + 150, 860], [cx - 150, 860]], 220, 190, 255, 0.28);
      // traveller walks toward the viewer, growing slightly
      const s = 190 + t * 55;
      traveller(buf, cx, 830, s, Math.sin(t * Math.PI * 4) * 3, [220, 180, 255], [200, 160, 255]);
      sigil(buf, cx, 250, 46, t * 1.4, [200, 170, 255], 0.9);
    },
  },
  { // 5 — crystal field under aurora ribbons
    grad: [[10, 8, 40], [120, 40, 130], [8, 4, 26]],
    blobs: [[140, 200, 260, 255, 90, 190, 0.45], [420, 160, 220, 120, 90, 255, 0.45], [270, 800, 300, 200, 60, 160, 0.3]],
    stars: 200, ridge: true,
    draw(t, f, buf) {
      // aurora ribbons: sine bands across the sky
      for (let band = 0; band < 3; band++) {
        const yBase = 150 + band * 90;
        const col = band === 0 ? [120, 255, 190] : band === 1 ? [190, 140, 255] : [255, 140, 200];
        for (let x = 0; x < W; x += 6) {
          const y = yBase + Math.sin(x * 0.012 + t * 3 + band * 2) * 34 + Math.sin(x * 0.03 - t * 2) * 12;
          glow(buf, x, y, 26, col[0], col[1], col[2], 0.28);
        }
      }
      crystal(buf, 80, 910, 230, 84, [40, 120, 160], [120, 220, 255]);
      crystal(buf, 180, 920, 160, 62, [120, 60, 170], [200, 140, 255]);
      crystal(buf, 300, 905, 260, 92, [30, 140, 150], [120, 255, 220]);
      crystal(buf, 420, 915, 170, 64, [150, 60, 130], [255, 140, 200]);
      crystal(buf, 500, 920, 130, 54, [60, 90, 180], [140, 180, 255]);
    },
  },
  { // 6 — chrome orb with orbiting sigils, traveller reaching
    grad: [[6, 12, 40], [40, 40, 120], [4, 6, 22]],
    blobs: [[270, 330, 300, 120, 140, 255, 0.5], [90, 760, 260, 255, 100, 140, 0.3], [460, 120, 200, 80, 200, 255, 0.4]],
    stars: 210, ridge: true,
    draw(t, f, buf) {
      // big chrome orb
      disc(buf, 270, 400, 150, 215, 220, 240, 1);
      disc(buf, 225, 350, 105, 165, 170, 205, 1);
      disc(buf, 300, 440, 70, 235, 240, 250, 0.85);
      glow(buf, 270, 400, 190, 150, 190, 255, 0.4);
      // orbiting sigil rings (ellipses)
      for (let i = 0; i < 14; i++) {
        const a = t * 1.8 + (i / 14) * Math.PI * 2;
        disc(buf, 270 + Math.cos(a) * 205, 400 + Math.sin(a) * 62, 4, 180, 220, 255, 0.9);
      }
      for (let i = 0; i < 10; i++) {
        const a = -t * 1.3 + (i / 10) * Math.PI * 2;
        disc(buf, 270 + Math.cos(a) * 165, 400 + Math.sin(a) * 105, 3, 255, 210, 140, 0.9);
      }
      // traveller reaching up at the orb, small
      traveller(buf, 270, 880, 165, Math.sin(t * Math.PI * 2) * 2, [180, 200, 255], [190, 200, 255]);
      sigil(buf, 270, 400, 60, t * 2, [255, 220, 150], 0.8);
    },
  },
  { // 7 — nebula vortex, stars spiralling in gold and teal
    grad: [[20, 6, 36], [100, 60, 30], [8, 6, 20]],
    blobs: [[270, 480, 340, 255, 170, 80, 0.5], [120, 200, 240, 90, 200, 220, 0.45], [430, 750, 260, 200, 80, 200, 0.4]],
    stars: 260, ridge: false,
    draw(t, f, buf) {
      // spiral arms: dots along logarithmic spirals
      for (let arm = 0; arm < 3; arm++) {
        for (let i = 0; i < 60; i++) {
          const u = i / 60;
          const a = arm * (Math.PI * 2 / 3) + u * 5.2 + t * 0.9;
          const rr = 20 + u * 300;
          const x = 270 + Math.cos(a) * rr;
          const y = 480 + Math.sin(a) * rr * 0.9;
          const col = arm === 0 ? [255, 200, 110] : arm === 1 ? [120, 230, 255] : [230, 150, 255];
          disc(buf, x, y, 2.5 + u * 2, col[0], col[1], col[2], 0.85);
        }
      }
      glow(buf, 270, 480, 130, 255, 210, 140, 0.7);
      disc(buf, 270, 480, 34, 255, 245, 220, 1);
      // chrome crescent moon
      disc(buf, 430, 170, 44, 220, 225, 240, 1);
      disc(buf, 446, 158, 38, 24, 12, 44, 1);
    },
  },
  { // 8 — CLOSING: traveller remembered, dawn nebula, twin moons
    grad: [[22, 8, 46], [150, 70, 110], [12, 6, 28]],
    blobs: [[270, 240, 300, 255, 140, 160, 0.5], [100, 140, 200, 120, 160, 255, 0.45], [450, 200, 220, 255, 200, 120, 0.4]],
    stars: 180, ridge: true,
    draw(t, f, buf) {
      // twin moons
      disc(buf, 150, 170, 40, 235, 235, 245, 1);
      disc(buf, 138, 158, 28, 180, 185, 210, 1);
      disc(buf, 410, 130, 28, 255, 220, 170, 1);
      // same sigil ring as the opening, now golden
      sigil(buf, 270, 330, 86 + Math.sin(t * 6) * 4, t * 0.9, [255, 205, 130], 0.9);
      // same traveller, same ridge, dawn light
      traveller(buf, 270, 800, 250, Math.sin(t * Math.PI * 2) * 3, [255, 200, 140], [255, 210, 160]);
      glow(buf, 270, 800, 200, 255, 190, 130, 0.3);
    },
  },
];

// ---- per-shot static background (gradient + nebula + stars + ridge) -----
function buildBackground(shot, idx) {
  const rng = mulberry32(1000 + idx * 77);
  const buf = newFrame();
  vgrad(buf, shot.grad[0], shot.grad[1], shot.grad[2]);
  for (const [x, y, rad, r, g, b, s] of shot.blobs) glow(buf, x, y, rad, r, g, b, s);
  // stars
  const stars = [];
  for (let i = 0; i < shot.stars; i++) {
    const x = rng() * W, y = rng() * (shot.ridge ? H * 0.82 : H);
    const rad = 0.8 + rng() * 2.2;
    const bright = 0.5 + rng() * 0.5;
    const warm = rng() < 0.3;
    stars.push({ x, y, rad, bright, warm, phase: rng() * Math.PI * 2, speed: 0.5 + rng() * 2 });
    const c = warm ? [255, 220, 170] : [200, 220, 255];
    disc(buf, x, y, rad, c[0], c[1], c[2], bright);
    if (rad > 2.4) glow(buf, x, y, rad * 4, c[0], c[1], c[2], 0.35);
  }
  // chrome ridge along the bottom (shots that have one)
  if (shot.ridge) {
    const ridgeY = H * 0.86;
    for (let x = 0; x < W; x++) {
      const yTop = ridgeY + Math.sin(x * 0.02 + idx) * 14 + Math.sin(x * 0.043 + idx * 2) * 7;
      for (let y = Math.floor(yTop); y < H; y++) {
        const o = (y * W + x) * 3;
        const shade = 26 + Math.max(0, (y - yTop)) * 0.06;
        buf[o] = Math.min(255, shade + 14); buf[o + 1] = Math.min(255, shade + 12); buf[o + 2] = Math.min(255, shade + 30);
      }
      // bright rim on the ridge top
      const o = (Math.floor(yTop) * W + x) * 3;
      buf[o] = 190; buf[o + 1] = 180; buf[o + 2] = 220;
    }
  }
  return { buf, stars };
}

// Render one unique frame: background with a slow zoom + twinkle + shot layer.
function renderFrame(shotIdx, tInShot, frameIdx, bgs) {
  const shot = SHOTS[shotIdx];
  const { buf: bg, stars } = bgs[shotIdx];
  const out = newFrame();
  // slow zoom 1.00 -> 1.07 across the shot, centred slightly above middle
  const zoom = 1 + tInShot * 0.07;
  const cx = W / 2, cy = H * 0.46;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(H - 1, Math.max(0, Math.round(cy + (y - cy) / zoom)));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(W - 1, Math.max(0, Math.round(cx + (x - cx) / zoom)));
      const si = (sy * W + sx) * 3, di = (y * W + x) * 3;
      out[di] = bg[si]; out[di + 1] = bg[si + 1]; out[di + 2] = bg[si + 2];
    }
  }
  // twinkling stars (a few bright ones pulse)
  const tw = Math.sin(frameIdx * 0.35) * 0.5 + 0.5;
  for (let i = 0; i < stars.length; i += 7) {
    const s = stars[i];
    const a = 0.35 + 0.65 * Math.abs(Math.sin(s.phase + frameIdx * 0.12 * s.speed));
    const c = s.warm ? [255, 220, 170] : [200, 220, 255];
    disc(out, s.x, s.y, s.rad, c[0], c[1], c[2], a * s.bright);
  }
  void tw;
  shot.draw(tInShot, frameIdx, out);
  return out;
}

// ---- audio: synth pad + pluck arpeggio (44.1 kHz stereo 16-bit WAV) ------
const SR = 44100;
function midi(m) { return 440 * Math.pow(2, (m - 69) / 12); }
// Chords (MIDI): Am9, Fmaj7, Cmaj7, Gadd9 — 15 s each, dreamy New Age pad.
const CHORDS = [
  [57, 60, 64, 67, 71], // Am9
  [53, 57, 60, 64, 69], // Fmaj7
  [48, 55, 59, 60, 64], // Cmaj7 (low C, G, B, C, E)
  [55, 59, 62, 66, 71], // Gadd9
];
const PENTA = [69, 72, 74, 76, 79, 81, 84]; // A minor pentatonic, plucks

function synthAudio() {
  const n = SR * DURATION;
  const left = new Float32Array(n), right = new Float32Array(n);
  // Pad: each chord crossfades over 15 s; 3 detuned triangle-ish voices/note.
  for (let c = 0; c < CHORDS.length; c++) {
    const start = c * 15 * SR, end = Math.min(n, (c + 1) * 15 * SR);
    for (const m of CHORDS[c]) {
      const f = midi(m);
      for (let v = -1; v <= 1; v++) {
        const fv = f * (1 + v * 0.0012);
        const phase0 = (v + 1) * 1.7 + m * 0.3;
        for (let i = start; i < end; i++) {
          const tt = (i - start) / SR;
          // slow attack (2 s) + release (2 s) envelope
          const env = Math.min(1, tt / 2) * Math.min(1, (end - i) / SR / 2);
          const ph = phase0 + 2 * Math.PI * fv * (i / SR);
          const s = Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.18 * Math.sin(3 * ph);
          const val = s * env * 0.028;
          left[i] += val; right[i] += val * 0.92;
        }
      }
    }
    // soft sub root
    const sub = midi(CHORDS[c][0] - 12);
    for (let i = start; i < end; i++) {
      const tt = (i - start) / SR;
      const env = Math.min(1, tt / 2.5) * Math.min(1, (end - i) / SR / 2.5);
      const val = Math.sin(2 * Math.PI * sub * (i / SR)) * env * 0.05;
      left[i] += val; right[i] += val;
    }
  }
  // Pluck arpeggio: one note every 0.45 s, exponential decay, alternating pan.
  const rng = mulberry32(4242);
  let noteIdx = 0;
  for (let t0 = 0.6; t0 < DURATION - 1; t0 += 0.45) {
    const m = PENTA[Math.floor(rng() * PENTA.length)];
    const f = midi(m);
    const start = Math.floor(t0 * SR), len = Math.floor(1.6 * SR);
    const pan = (noteIdx % 2 === 0) ? 0.75 : 0.25;
    noteIdx++;
    for (let i = 0; i < len && start + i < n; i++) {
      const tt = i / SR;
      const env = Math.exp(-tt * 3.2);
      const ph = 2 * Math.PI * f * tt;
      const s = (Math.sin(ph) + 0.5 * Math.sin(2 * ph)) * env * 0.11;
      left[start + i] += s * pan;
      right[start + i] += s * (1 - pan);
    }
  }
  // Gentle master fade in/out + soft clip.
  const wav = Buffer.alloc(44 + n * 4);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write("WAVE", 8);
  wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22); wav.writeUInt32LE(SR, 24); wav.writeUInt32LE(SR * 4, 28);
  wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const fade = Math.min(1, (i / SR) / 1.5) * Math.min(1, (n - i) / SR / 2);
    const clamp = (v) => Math.max(-1, Math.min(1, v * fade));
    wav.writeInt16LE(Math.round(clamp(left[i]) * 32767), 44 + i * 4);
    wav.writeInt16LE(Math.round(clamp(right[i]) * 32767), 44 + i * 4 + 2);
  }
  return wav;
}

// ---- main: render frames -> ffmpeg (streamed) -> video.mp4 -------------
async function main() {
  const bgs = SHOTS.map((s, i) => buildBackground(s, i));
  const wavPath = join(HERE, "audio.wav");
  writeFileSync(wavPath, synthAudio());
  console.log("audio.wav written");

  const ff = spawn("ffmpeg", [
    "-v", "error",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-r", String(FPS_UNIQUE),
    "-i", "pipe:0",
    "-i", wavPath,
    "-vf", "scale=1080:1920:flags=lanczos,unsharp=5:5:0.6:5:5:0.0",
    "-r", "24",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
    "-threads", "1",
    "-c:a", "aac", "-b:a", "128k",
    "-metadata", "creation_time=2026-12-08T00:00:00.000000Z",
    "-movflags", "+faststart",
    "-t", String(DURATION),
    "-y", join(HERE, "video.mp4"),
  ], { stdio: ["pipe", "inherit", "inherit"] });

  const done = new Promise((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const shotIdx = Math.min(N_SHOTS - 1, Math.floor(f / (FPS_UNIQUE * SHOT)));
    const tInShot = (f - shotIdx * FPS_UNIQUE * SHOT) / (FPS_UNIQUE * SHOT);
    const frame = renderFrame(shotIdx, tInShot, f, bgs);
    if (!ff.stdin.write(frame)) await new Promise((r) => ff.stdin.once("drain", r));
    if (f % 120 === 0) console.log(`frame ${f}/${TOTAL_FRAMES} (shot ${shotIdx + 1})`);
  }
  ff.stdin.end();
  await done;
  console.log("video.mp4 written");
}

await main();
