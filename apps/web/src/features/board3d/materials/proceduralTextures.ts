import * as THREE from 'three';

export interface PbrTextureSet {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
}

export interface ProceduralTexturePack {
  readonly creamMarble: PbrTextureSet;
  readonly emeraldMarble: PbrTextureSet;
  readonly ebonyWood: PbrTextureSet;
  readonly mahoganyWood: PbrTextureSet;
  readonly walnutWood: PbrTextureSet;
  readonly slateStone: PbrTextureSet;
  readonly obsidianStone: PbrTextureSet;
  readonly brushedBrassBump: THREE.CanvasTexture;
  readonly brushedBrassRoughness: THREE.CanvasTexture;
  readonly emeraldFelt: PbrTextureSet;
  readonly tableWood: PbrTextureSet;
  readonly veinMask: THREE.CanvasTexture;
  readonly softParticle: THREE.CanvasTexture;
  dispose(): void;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw new Error('Could not create 2D canvas context for procedural texture.');
  }
  return [canvas, ctx];
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

// Tileable 2D value noise (periodic over `period`).
function hash2(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 0xffffffff;
}

function valueNoise2(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, period, seed);
  const b = hash2(ix + 1, iy, period, seed);
  const c = hash2(ix, iy + 1, period, seed);
  const d = hash2(ix + 1, iy + 1, period, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2(u * freq, v * freq, freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeat = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createMarbleSet(
  size: number,
  seed: number,
  baseRgb: readonly [number, number, number],
  secondaryRgb: readonly [number, number, number],
  veinRgb: readonly [number, number, number],
  accentVeinRgb: readonly [number, number, number] | null,
  roughMin: number,
  roughMax: number,
): PbrTextureSet {
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBmp, ctxBmp] = makeCanvas(size);
  const [cRgh, ctxRgh] = makeCanvas(size);
  const imgCol = ctxCol.createImageData(size, size);
  const imgBmp = ctxBmp.createImageData(size, size);
  const imgRgh = ctxRgh.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = fbm2(u, v, 3, 4, seed);
      const fine = fbm2(u, v, 7, 3, seed + 101);
      const s1 = Math.sin((u * 2 + v * 1.0 + warp * 2.8) * Math.PI * 2);
      const vein1 = Math.pow(1 - Math.abs(s1), 7.5);
      const s2 = Math.sin((u * 1 - v * 2 + fine * 2.1) * Math.PI * 2);
      const vein2 = Math.pow(1 - Math.abs(s2), 14.0);
      const cloud = fbm2(u + 0.13, v + 0.37, 4, 3, seed + 57);

      let r = lerp(baseRgb[0], secondaryRgb[0], cloud * 0.65);
      let g = lerp(baseRgb[1], secondaryRgb[1], cloud * 0.65);
      let b = lerp(baseRgb[2], secondaryRgb[2], cloud * 0.65);

      const vt = Math.min(1, vein1 * 0.85);
      r = lerp(r, veinRgb[0], vt);
      g = lerp(g, veinRgb[1], vt);
      b = lerp(b, veinRgb[2], vt);

      if (accentVeinRgb !== null) {
        const at = Math.min(1, vein2 * 0.72);
        r = lerp(r, accentVeinRgb[0], at);
        g = lerp(g, accentVeinRgb[1], at);
        b = lerp(b, accentVeinRgb[2], at);
      }

      const idx = (y * size + x) * 4;
      imgCol.data[idx] = clampByte(r);
      imgCol.data[idx + 1] = clampByte(g);
      imgCol.data[idx + 2] = clampByte(b);
      imgCol.data[idx + 3] = 255;

      const bmp = clampByte(128 + (cloud - 0.5) * 40 - vein1 * 55 - vein2 * 35);
      imgBmp.data[idx] = bmp;
      imgBmp.data[idx + 1] = bmp;
      imgBmp.data[idx + 2] = bmp;
      imgBmp.data[idx + 3] = 255;

      const rVal = clampByte(lerp(roughMin, roughMax, Math.min(1, cloud * 0.5 + vein1 * 0.5)) * 255);
      imgRgh.data[idx] = rVal;
      imgRgh.data[idx + 1] = rVal;
      imgRgh.data[idx + 2] = rVal;
      imgRgh.data[idx + 3] = 255;
    }
  }

  ctxCol.putImageData(imgCol, 0, 0);
  ctxBmp.putImageData(imgBmp, 0, 0);
  ctxRgh.putImageData(imgRgh, 0, 0);

  return {
    map: configureTexture(cCol, true),
    bumpMap: configureTexture(cBmp, false),
    roughnessMap: configureTexture(cRgh, false),
  };
}

function createWoodSet(
  size: number,
  seed: number,
  baseRgb: readonly [number, number, number],
  darkRgb: readonly [number, number, number],
  lightRgb: readonly [number, number, number],
  ringFreq: number,
  roughMin: number,
  roughMax: number,
): PbrTextureSet {
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBmp, ctxBmp] = makeCanvas(size);
  const [cRgh, ctxRgh] = makeCanvas(size);
  const imgCol = ctxCol.createImageData(size, size);
  const imgBmp = ctxBmp.createImageData(size, size);
  const imgRgh = ctxRgh.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w = fbm2(u, v, 3, 4, seed);
      const streak = valueNoise2(u * 48, v * 6, 48, seed + 19);
      const ring = Math.sin((v * ringFreq + w * 2.15) * Math.PI * 2) * 0.5 + 0.5;
      const grain = Math.pow(ring, 1.8) * 0.72 + streak * 0.28;

      let r = lerp(darkRgb[0], baseRgb[0], grain);
      let g = lerp(darkRgb[1], baseRgb[1], grain);
      let b = lerp(darkRgb[2], baseRgb[2], grain);
      if (grain > 0.72) {
        const hi = (grain - 0.72) / 0.28;
        r = lerp(r, lightRgb[0], hi * 0.65);
        g = lerp(g, lightRgb[1], hi * 0.65);
        b = lerp(b, lightRgb[2], hi * 0.65);
      }

      const idx = (y * size + x) * 4;
      imgCol.data[idx] = clampByte(r);
      imgCol.data[idx + 1] = clampByte(g);
      imgCol.data[idx + 2] = clampByte(b);
      imgCol.data[idx + 3] = 255;

      const bmp = clampByte(110 + grain * 80 + streak * 32);
      imgBmp.data[idx] = bmp;
      imgBmp.data[idx + 1] = bmp;
      imgBmp.data[idx + 2] = bmp;
      imgBmp.data[idx + 3] = 255;

      const rVal = clampByte(lerp(roughMin, roughMax, 1 - grain * 0.65) * 255);
      imgRgh.data[idx] = rVal;
      imgRgh.data[idx + 1] = rVal;
      imgRgh.data[idx + 2] = rVal;
      imgRgh.data[idx + 3] = 255;
    }
  }

  ctxCol.putImageData(imgCol, 0, 0);
  ctxBmp.putImageData(imgBmp, 0, 0);
  ctxRgh.putImageData(imgRgh, 0, 0);

  return {
    map: configureTexture(cCol, true),
    bumpMap: configureTexture(cBmp, false),
    roughnessMap: configureTexture(cRgh, false),
  };
}

function createFeltSet(size: number, seed: number): PbrTextureSet {
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBmp, ctxBmp] = makeCanvas(size);
  const [cRgh, ctxRgh] = makeCanvas(size);
  const imgCol = ctxCol.createImageData(size, size);
  const imgBmp = ctxBmp.createImageData(size, size);
  const imgRgh = ctxRgh.createImageData(size, size);
  const rand = seededRand(seed);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cloud = fbm2(u, v, 5, 3, seed + 7);
      const fiber = rand();
      const mix = cloud * 0.65 + fiber * 0.35;
      // Rich deep emerald velvet felt matching the reference renders.
      const idx = (y * size + x) * 4;
      imgCol.data[idx] = clampByte(lerp(12, 29, mix));
      imgCol.data[idx + 1] = clampByte(lerp(54, 96, mix));
      imgCol.data[idx + 2] = clampByte(lerp(40, 72, mix));
      imgCol.data[idx + 3] = 255;

      const bmp = clampByte(lerp(75, 210, fiber * 0.7 + cloud * 0.3));
      imgBmp.data[idx] = bmp;
      imgBmp.data[idx + 1] = bmp;
      imgBmp.data[idx + 2] = bmp;
      imgBmp.data[idx + 3] = 255;

      const rVal = clampByte(lerp(0.86, 0.98, fiber) * 255);
      imgRgh.data[idx] = rVal;
      imgRgh.data[idx + 1] = rVal;
      imgRgh.data[idx + 2] = rVal;
      imgRgh.data[idx + 3] = 255;
    }
  }

  ctxCol.putImageData(imgCol, 0, 0);
  ctxBmp.putImageData(imgBmp, 0, 0);
  ctxRgh.putImageData(imgRgh, 0, 0);

  return {
    map: configureTexture(cCol, true),
    bumpMap: configureTexture(cBmp, false),
    roughnessMap: configureTexture(cRgh, false),
  };
}

function createBrushedBrassMaps(size: number, seed: number): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const [cBmp, ctxBmp] = makeCanvas(size);
  const [cRgh, ctxRgh] = makeCanvas(size);
  const imgBmp = ctxBmp.createImageData(size, size);
  const imgRgh = ctxRgh.createImageData(size, size);
  const rand = seededRand(seed);

  for (let y = 0; y < size; y++) {
    const rowTone = 0.35 + rand() * 0.65;
    for (let x = 0; x < size; x++) {
      const n = rowTone * 0.75 + rand() * 0.25;
      const idx = (y * size + x) * 4;
      const bmp = clampByte(lerp(110, 175, n));
      imgBmp.data[idx] = bmp;
      imgBmp.data[idx + 1] = bmp;
      imgBmp.data[idx + 2] = bmp;
      imgBmp.data[idx + 3] = 255;

      const rVal = clampByte(lerp(0.16, 0.30, 1 - n) * 255);
      imgRgh.data[idx] = rVal;
      imgRgh.data[idx + 1] = rVal;
      imgRgh.data[idx + 2] = rVal;
      imgRgh.data[idx + 3] = 255;
    }
  }

  ctxBmp.putImageData(imgBmp, 0, 0);
  ctxRgh.putImageData(imgRgh, 0, 0);
  return {
    bump: configureTexture(cBmp, false),
    roughness: configureTexture(cRgh, false),
  };
}

/**
 * Tileable Voronoi/Worley edge-distance crack texture driving the incandescent
 * molten-gold veins that crawl up the pawn during Stage 2–4 reveal.
 */
function createVeinMaskTexture(size: number, seed: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const cells = 7;
  const rand = seededRand(seed);
  const pts: [number, number][] = [];
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      pts.push([cx + 0.15 + rand() * 0.7, cy + 0.15 + rand() * 0.7]);
    }
  }

  for (let y = 0; y < size; y++) {
    const v = (y / size) * cells;
    const cy = Math.floor(v);
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells;
      const cx = Math.floor(u);
      const warp = (fbm2(x / size, y / size, 6, 3, seed + 41) - 0.5) * 0.42;
      let d1 = 99;
      let d2 = 99;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const nx = ((cx + ox) % cells + cells) % cells;
          const ny = ((cy + oy) % cells + cells) % cells;
          const pt = pts[ny * cells + nx];
          if (pt === undefined) continue;
          const px = pt[0] - nx + cx + ox;
          const py = pt[1] - ny + cy + oy;
          const dx = u + warp - px;
          const dy = v + warp * 0.8 - py;
          const dist = Math.hypot(dx, dy);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }
      const edge = d2 - d1;
      const primary = Math.max(0, 1 - edge / 0.11);
      const glow = Math.pow(primary, 1.9);
      const idx = (y * size + x) * 4;
      const b = clampByte(glow * 255);
      img.data[idx] = b;
      img.data[idx + 1] = b;
      img.data[idx + 2] = b;
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureTexture(canvas, false);
}

function createSoftParticleTexture(size: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size);
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 248, 210, 1)');
  grad.addColorStop(0.28, 'rgba(255, 200, 78, 0.85)');
  grad.addColorStop(0.65, 'rgba(220, 140, 24, 0.25)');
  grad.addColorStop(1, 'rgba(180, 90, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createProceduralTexturePack(): ProceduralTexturePack {
  const creamMarble = createMarbleSet(
    256,
    17,
    [242, 233, 214],
    [224, 210, 184],
    [186, 160, 122],
    [206, 182, 138],
    0.18,
    0.34,
  );
  const emeraldMarble = createMarbleSet(
    256,
    43,
    [19, 76, 56],
    [12, 52, 39],
    [54, 118, 92],
    [184, 158, 108],
    0.16,
    0.32,
  );
  const ebonyWood = createWoodSet(
    256,
    73,
    [34, 36, 42],
    [18, 20, 24],
    [58, 56, 54],
    8,
    0.24,
    0.42,
  );
  const mahoganyWood = createWoodSet(
    256,
    109,
    [94, 44, 28],
    [54, 22, 13],
    [126, 66, 42],
    7,
    0.26,
    0.46,
  );
  const walnutWood = createWoodSet(
    256,
    149,
    [118, 82, 52],
    [76, 50, 30],
    [146, 106, 70],
    6,
    0.28,
    0.48,
  );
  const slateStone = createMarbleSet(
    256,
    181,
    [82, 92, 106],
    [60, 68, 80],
    [116, 126, 140],
    null,
    0.32,
    0.52,
  );
  const obsidianStone = createMarbleSet(
    256,
    223,
    [28, 32, 38],
    [18, 21, 26],
    [62, 68, 78],
    [140, 116, 72],
    0.18,
    0.36,
  );
  const { bump: brushedBrassBump, roughness: brushedBrassRoughness } =
    createBrushedBrassMaps(128, 269);
  const emeraldFelt = createFeltSet(128, 311);
  const tableWood = createWoodSet(
    256,
    353,
    [70, 42, 26],
    [40, 22, 13],
    [94, 58, 36],
    5,
    0.34,
    0.56,
  );
  tableWood.map.repeat.set(3, 3);
  tableWood.bumpMap.repeat.set(3, 3);
  tableWood.roughnessMap.repeat.set(3, 3);

  const veinMask = createVeinMaskTexture(256, 409);
  const softParticle = createSoftParticleTexture(64);

  const allSets: PbrTextureSet[] = [
    creamMarble,
    emeraldMarble,
    ebonyWood,
    mahoganyWood,
    walnutWood,
    slateStone,
    obsidianStone,
    emeraldFelt,
    tableWood,
  ];
  const extras: THREE.CanvasTexture[] = [
    brushedBrassBump,
    brushedBrassRoughness,
    veinMask,
    softParticle,
  ];

  return {
    creamMarble,
    emeraldMarble,
    ebonyWood,
    mahoganyWood,
    walnutWood,
    slateStone,
    obsidianStone,
    brushedBrassBump,
    brushedBrassRoughness,
    emeraldFelt,
    tableWood,
    veinMask,
    softParticle,
    dispose() {
      for (const s of allSets) {
        s.map.dispose();
        s.bumpMap.dispose();
        s.roughnessMap.dispose();
      }
      for (const t of extras) {
        t.dispose();
      }
    },
  };
}

/**
 * Generates an engraved brass-on-wood rail label texture (`a–h` or `1–8`).
 */
export function createCoordinateRailTexture(
  labels: readonly string[],
  backgroundCss: string,
  inkCss: string,
): THREE.CanvasTexture {
  const w = 1024;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw new Error('Could not create coordinate rail canvas.');
  }
  ctx.fillStyle = backgroundCss;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = inkCss;
  ctx.font = '600 40px Georgia, Cambria, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = w / labels.length;
  for (let i = 0; i < labels.length; i++) {
    const ch = labels[i] ?? '';
    ctx.fillText(ch, step * (i + 0.5), h * 0.52);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
