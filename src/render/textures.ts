import * as THREE from 'three';

/** Small procedural textures, drawn once at start-up instead of downloaded. */

export function canvas(w: number, h = w): readonly [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

export const once = <T>(f: () => T): (() => T) => {
  let v: T | undefined;
  return () => (v ??= f());
};

const hash = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Value noise that repeats every `period` cells. */
export function noise(x: number, y: number, period = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = (n: number) => (period ? ((n % period) + period) % period : n);
  const a = hash(w(xi), w(yi));
  const b = hash(w(xi + 1), w(yi));
  const c = hash(w(xi), w(yi + 1));
  const d = hash(w(xi + 1), w(yi + 1));
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, y: number, octaves = 4, period = 0): number {
  let s = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    s += noise(x, y, period) * amp;
    x *= 2;
    y *= 2;
    period *= 2;
    amp *= 0.5;
  }
  return s / (1 - amp * 2);
}

/** Turn a height function into a tiling normal map. */
export function normalMap(size: number, repeat: [number, number], strength: number, height: (u: number, v: number) => number): THREE.Texture {
  const [c, g] = canvas(size);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size);
  const img = g.createImageData(size, size);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      img.data[o] = ((dx / l) * 0.5 + 0.5) * 255;
      img.data[o + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      img.data[o + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  return t;
}

const TAU = Math.PI * 2;
export const strandNormals = once(() => {
  const wave = Array.from({ length: 26 }, (_, i) => [3 + ((i * 17) % 61), (i * 2.399) % TAU, 1 + (i % 3), 0.5 + ((i * 7) % 5) / 5] as const);
  return normalMap(256, [3, 1], 1.5, (u, v) => wave.reduce((a, [f, p, w, k]) => a + Math.sin(u * TAU * f + p + Math.sin(v * TAU * w + p) * 0.5) * k, 0) * 0.16);
});
/** Slack folds over a fine knit. */
export const weaveNormals = once(() =>
  normalMap(256, [3, 3], 3.2, (u, v) => {
    const a = Math.sin(TAU * (u * 2 + v) + Math.sin(TAU * v * 2) * 1.4) * Math.sin(TAU * (v * 3 - u) + Math.sin(TAU * u * 2));
    return a * 0.55 + Math.sin(TAU * u * 64) * Math.sin(TAU * v * 64) * 0.035;
  }),
);
export const waterNormals = once(() => normalMap(256, [60, 30], 5, (u, v) => fbm(u * 8, v * 8, 4, 8)));
export const leafNormals = once(() => normalMap(128, [6, 6], 4, (u, v) => fbm(u * 16, v * 16, 2, 16)));

export type Ground = 'acrylic' | 'clay' | 'grass' | 'carpet';

/** Fine grit, blades or weave, tiled closely over the whole floor. */
const grit: Record<Ground, () => THREE.Texture> = {
  acrylic: once(() => normalMap(256, [26, 38], 1.1, (u, v) => fbm(u * 64, v * 64, 2, 64))),
  clay: once(() => normalMap(256, [13, 19], 1.7, (u, v) => fbm(u * 48, v * 48, 3, 48) + fbm(u * 8, v * 8, 2, 8) * 0.8)),
  grass: once(() => normalMap(256, [26, 38], 2.6, (u, v) => noise(u * 96, v * 32, 32) + noise(u * 64, v * 64, 64) * 0.6)),
  carpet: once(() => normalMap(128, [52, 76], 0.5, (u, v) => noise(u * 64, v * 64, 64))),
};
export const groundNormals = (g: Ground) => grit[g]();

/**
 * One painted floor for the whole enclosure, so wear can cross from court to
 * run-off the way it really does. 26 x 38 m.
 */
export function groundTexture(kind: Ground, court: string, surround: string, half: [number, number]): THREE.Texture {
  const W = 832;
  const H = 1216;
  const [c, g] = canvas(W, H);
  const img = g.createImageData(W, H);
  const a = new THREE.Color(court).convertLinearToSRGB();
  const b = new THREE.Color(surround).convertLinearToSRGB();
  const worn = new THREE.Color({ acrylic: '#dfe6ff', clay: '#f0b48c', grass: '#cbb478', carpet: '#8fa0ff' }[kind]).convertLinearToSRGB();
  for (let py = 0; py < H; py++) {
    const z = (py / H - 0.5) * 38;
    for (let px = 0; px < W; px++) {
      const x = (px / W - 0.5) * 26;
      const inside = Math.abs(x) < half[0] && Math.abs(z) < half[1];
      const base = kind === 'clay' || inside ? a : b;
      const patch = fbm(x * 0.35 + 40, z * 0.35 + 40, 3) - 0.5;
      const fine = noise(px * 0.9, py * 0.9) - 0.5;
      let k = 1 + patch * 0.16 + fine * 0.07;
      // Scuffed most just behind the baseline, a little along the service line.
      const base1 = Math.exp(-(((Math.abs(z) - half[1] - 0.45) / 0.75) ** 2)) * Math.exp(-((x / 3.4) ** 2));
      let wear = base1 * (0.35 + 0.9 * fbm(x * 1.7, z * 3.1, 3));
      if (kind === 'clay') {
        if (!inside) k *= 0.93;
        // Arcs left by the drag mat, and long slide marks.
        k += Math.sin((Math.hypot(x, z * 0.55) + fbm(x * 0.5, z * 0.5, 2) * 1.2) * 9) * 0.014;
        wear = wear * 0.55 + Math.max(0, fbm(x * 0.6 + 9, z * 5 + 3, 3) - 0.62) * 0.9;
      } else if (kind === 'grass') {
        k += (Math.floor((z + 19) / 1.98) % 2 ? 0.055 : -0.055) + (noise(px * 0.5, py * 1.7) - 0.5) * 0.12;
        wear *= 1.15;
      } else wear *= kind === 'acrylic' ? 0.22 : 0.05;
      const m = Math.min(0.85, wear);
      const o = (py * W + px) * 4;
      img.data[o] = (base.r + (worn.r - base.r) * m) * k * 255;
      img.data[o + 1] = (base.g + (worn.g - base.g) * m) * k * 255;
      img.data[o + 2] = (base.b + (worn.b - base.b) * m) * k * 255;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  if (kind === 'clay') {
    // Ball marks.
    for (let i = 0; i < 130; i++) {
      const x = W / 2 + (hash(i, 1) - 0.5) * W * 0.62;
      const y = (hash(i, 2) < 0.5 ? 0.2 : 0.8) * H + (hash(i, 3) - 0.5) * H * 0.2;
      g.fillStyle = `rgba(110,40,18,${0.1 + hash(i, 4) * 0.22})`;
      g.beginPath();
      g.ellipse(x, y, 2, 3.4, hash(i, 5) - 0.5, 0, 7);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** Yellow felt with the seam, for the ball. */
export const feltTexture = once(() => {
  const [c, g] = canvas(256, 128);
  g.fillStyle = '#dcf53c';
  g.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 5000; i++) {
    g.fillStyle = hash(i, 9) > 0.5 ? 'rgba(255,255,200,.18)' : 'rgba(90,120,0,.14)';
    g.fillRect(hash(i, 1) * 256, hash(i, 2) * 128, 1.5, 1.5);
  }
  g.strokeStyle = '#fbfff0';
  g.lineWidth = 6;
  g.beginPath();
  for (let i = 0; i <= 128; i++) g.lineTo(i * 2, 64 + Math.sin((i / 128) * TAU * 2) * 34);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
});
