import type { Color } from '@hidden-queen/engine';
import * as THREE from 'three';
import { squareToWorldXZ } from '../geometry/boardBuilder.js';
import { buildPieceGroup, type PieceGeometryCache } from '../geometry/pieceGeometries.js';
import type { MaterialLibrary } from '../materials/materialLibrary.js';
import type { ProceduralTexturePack } from '../materials/proceduralTextures.js';
import {
  createRibbonMaterial,
  createShockwaveRingMaterial,
  createSpotlightConeMaterial,
  createVeinIgnitionMaterial,
} from './shaders.js';

export interface ActiveRevealHandle {
  readonly isDone: () => boolean;
  readonly update: (nowMs: number) => void;
  readonly dispose: () => void;
}

const REVEAL_TOTAL_MS = 820;
const CAPTURE_BURST_MS = 450;
const REDUCED_MOTION_MS = 240;

function setUniform(mat: THREE.ShaderMaterial, key: string, value: number): void {
  const u = mat.uniforms[key];
  if (u !== undefined) {
    u.value = value;
  }
}
function easeOutCubic(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - k, 3);
}

function easeInOutQuad(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
}

function easeOutBack(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
}

function buildHelixTube(phaseOffset: number, radiusBase: number, height: number): THREE.TubeGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = 42;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = phaseOffset + t * Math.PI * 4.2;
    const rad = radiusBase * (1.0 - 0.14 * Math.sin(t * Math.PI));
    pts.push(new THREE.Vector3(Math.cos(angle) * rad, 0.08 + t * height, Math.sin(angle) * rad));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 52, 0.022, 6, false);
}

/**
 * Spawns the 5-stage volumetric golden reveal choreography (820ms) matching
 * the reference renders (`secret-queen-ignition-and-morph.png`,
 * `secret-queen-reveal-veins.png`, `secret-queen-reveal-sovereign.png`).
 *
 * Also supports capture-while-hidden burst (~450ms) and reduced-motion crossfade (240ms).
 */
export function startRevealVfx(params: {
  readonly scene: THREE.Scene;
  readonly square: number;
  readonly color: Color;
  readonly isCapture: boolean;
  readonly reducedMotion: boolean;
  readonly geos: PieceGeometryCache;
  readonly mats: MaterialLibrary;
  readonly tex: ProceduralTexturePack;
  readonly targetQueenGroup: THREE.Group | null;
  readonly onComplete?: () => void;
}): ActiveRevealHandle {
  const { scene, square, color, isCapture, reducedMotion, geos, mats, tex, targetQueenGroup } = params;
  const { x, z } = squareToWorldXZ(square);
  let startMs: number | null = null;
  const root = new THREE.Group();
  root.position.set(x, 0.0, z);
  scene.add(root);

  const localGeos: THREE.BufferGeometry[] = [];
  const localMats: THREE.Material[] = [];
  let done = false;
  let disposed = false;

  const finishAndCleanup = () => {
    if (done) return;
    done = true;
    if (targetQueenGroup !== null) {
      targetQueenGroup.visible = true;
      targetQueenGroup.position.y = 0;
      targetQueenGroup.rotation.y = 0;
      targetQueenGroup.scale.set(1, 1, 1);
    }
    params.onComplete?.();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    scene.remove(root);
    for (const g of localGeos) g.dispose();
    for (const m of localMats) m.dispose();
    if (targetQueenGroup !== null) {
      targetQueenGroup.visible = true;
    }
  };

  // ---------- 1. Reduced-motion mode (240ms crossfade + static gold ring) ----------
  if (reducedMotion) {
    const ringGeo = new THREE.RingGeometry(0.36, 0.48, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xd4a142,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.025;
    root.add(ringMesh);
    localGeos.push(ringGeo);
    localMats.push(ringMat);

    const pawnPhantom = isCapture
      ? null
      : buildPieceGroup('p', color, geos, mats, false);
    if (pawnPhantom !== null) {
      root.add(pawnPhantom);
    }
    if (targetQueenGroup !== null) {
      targetQueenGroup.visible = true;
      targetQueenGroup.scale.set(0.01, 0.01, 0.01);
    }

    return {
      isDone: () => done,
      update(nowMs: number) {
        if (done) return;
        if (startMs === null) startMs = nowMs;
        const p = (nowMs - startMs) / REDUCED_MOTION_MS;
        if (p >= 1) {
          finishAndCleanup();
          return;
        }
        if (pawnPhantom !== null) {
          const s = Math.max(0.01, 1 - p);
          pawnPhantom.scale.set(s, s, s);
        }
        if (targetQueenGroup !== null) {
          const s = Math.max(0.01, easeOutCubic(p));
          targetQueenGroup.scale.set(s, s, s);
        }
        ringMat.opacity = 0.9 * (1 - p * 0.25);
      },
      dispose,
    };
  }

  // ---------- 2. Embers (shared by full reveal & capture burst) ----------
  const emberCount = isCapture ? 46 : 72;
  const emberPositions = new Float32Array(emberCount * 3);
  const emberVelocities = new Float32Array(emberCount * 3);
  for (let i = 0; i < emberCount; i++) {
    const a = (i / emberCount) * Math.PI * 2 + Math.random() * 0.6;
    const rad = 0.14 + Math.random() * 0.34;
    emberPositions[i * 3] = Math.cos(a) * rad;
    emberPositions[i * 3 + 1] = 0.12 + Math.random() * 0.5;
    emberPositions[i * 3 + 2] = Math.sin(a) * rad;
    emberVelocities[i * 3] = Math.cos(a) * (0.45 + Math.random() * 0.9);
    emberVelocities[i * 3 + 1] = 1.2 + Math.random() * 2.1;
    emberVelocities[i * 3 + 2] = Math.sin(a) * (0.45 + Math.random() * 0.9);
  }
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
  const emberMat = new THREE.PointsMaterial({
    map: tex.softParticle,
    color: 0xffd260,
    size: 0.16,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const embers = new THREE.Points(emberGeo, emberMat);
  root.add(embers);
  localGeos.push(emberGeo);
  localMats.push(emberMat);

  // Shockwave rings (dual concentric rings)
  const waveGeo = new THREE.PlaneGeometry(1.0, 1.0);
  waveGeo.rotateX(-Math.PI / 2);
  const wave1Mat = createShockwaveRingMaterial();
  const wave2Mat = createShockwaveRingMaterial();
  const wave1 = new THREE.Mesh(waveGeo, wave1Mat);
  const wave2 = new THREE.Mesh(waveGeo, wave2Mat);
  wave1.position.y = 0.03;
  wave2.position.y = 0.034;
  root.add(wave1, wave2);
  localGeos.push(waveGeo);
  localMats.push(wave1Mat, wave2Mat);

  let prevMs: number | null = null;

  // ---------- 3. Capture-while-hidden golden fracture burst (~450ms) ----------
  if (isCapture) {
    return {
      isDone: () => done,
      update(nowMs: number) {
        if (done) return;
        if (startMs === null) startMs = nowMs;
        if (prevMs === null) prevMs = nowMs;
        const dt = Math.min(0.05, Math.max(0, (nowMs - prevMs) / 1000));
        prevMs = nowMs;
        const t = (nowMs - startMs) / CAPTURE_BURST_MS;
        if (t >= 1) {
          finishAndCleanup();
          return;
        }
        const posArr = emberPositions;
        for (let i = 0; i < emberCount; i++) {
          const i3 = i * 3;
          posArr[i3] = (posArr[i3] ?? 0) + (emberVelocities[i3] ?? 0) * dt;
          posArr[i3 + 1] = (posArr[i3 + 1] ?? 0) + (emberVelocities[i3 + 1] ?? 0) * dt;
          posArr[i3 + 2] = (posArr[i3 + 2] ?? 0) + (emberVelocities[i3 + 2] ?? 0) * dt;
        }
        const attr = emberGeo.getAttribute('position');
        if (attr instanceof THREE.BufferAttribute) attr.needsUpdate = true;
        emberMat.opacity = (1 - t) * 0.95;

        const wScale = 0.9 + easeOutCubic(t) * 2.1;
        wave1.scale.set(wScale, 1, wScale);
        setUniform(wave1Mat, 'uOpacity', (1 - t) * 0.9);
        wave2.visible = false;
      },
      dispose,
    };
  }

  // ---------- 4. Full 5-stage volumetric golden reveal (820ms) ----------
  if (targetQueenGroup !== null) {
    targetQueenGroup.visible = false;
  }

  // Pawn actor with glowing crack-vein shader
  const pawnBaseHex = color === 'w' ? 0xf2e8d4 : 0x262930;
  const veinMat = createVeinIgnitionMaterial(tex.veinMask, pawnBaseHex);
  localMats.push(veinMat);
  const pawnActor = buildPieceGroup('p', color, geos, mats, false);
  pawnActor.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData['part'] === 'body') {
      obj.material = veinMat;
    }
  });
  root.add(pawnActor);

  // Queen actor transitioning from molten gold -> Sovereign white-pearl crown -> player Ivory/Ebony
  const goldQueenMat = new THREE.MeshStandardMaterial({
    color: 0xf4c759,
    bumpMap: tex.brushedBrassBump,
    bumpScale: 0.008,
    roughnessMap: tex.brushedBrassRoughness,
    metalness: 0.94,
    roughness: 0.2,
    emissive: 0xffa618,
    emissiveIntensity: 1.5,
  });
  localMats.push(goldQueenMat);
  const queenActor = buildPieceGroup('q', color, geos, mats, true);
  const queenBodyMeshes: THREE.Mesh[] = [];
  queenActor.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData['part'] === 'body') {
      const typedMesh = obj as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      typedMesh.material = goldQueenMat;
      queenBodyMeshes.push(typedMesh);
    }
  });
  queenActor.visible = false;
  root.add(queenActor);

  // Overhead volumetric spotlight cone
  const coneGeo = new THREE.CylinderGeometry(0.18, 0.78, 3.6, 28, 1, true);
  coneGeo.translate(0, 1.8, 0);
  const coneMat = createSpotlightConeMaterial();
  const coneMesh = new THREE.Mesh(coneGeo, coneMat);
  root.add(coneMesh);
  localGeos.push(coneGeo);
  localMats.push(coneMat);

  // 3 swirling helical molten golden ribbons
  const ribbonMats = [createRibbonMaterial(), createRibbonMaterial(), createRibbonMaterial()];
  const ribbons: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const rGeo = buildHelixTube((i * Math.PI * 2) / 3, 0.44 + i * 0.04, 1.58);
    const rMat = ribbonMats[i];
    if (rMat === undefined) continue;
    const rMesh = new THREE.Mesh(rGeo, rMat);
    root.add(rMesh);
    ribbons.push(rMesh);
    localGeos.push(rGeo);
    localMats.push(rMat);
  }

  return {
    isDone: () => done,
    update(nowMs: number) {
      if (done) return;
      if (startMs === null) startMs = nowMs;
      if (prevMs === null) prevMs = nowMs;
      const elapsed = nowMs - startMs;
      const dt = Math.min(0.05, Math.max(0, (nowMs - prevMs) / 1000));
      prevMs = nowMs;

      if (elapsed >= REVEAL_TOTAL_MS) {
        finishAndCleanup();
        return;
      }

      // Embers rise & swirl around the rising queen
      for (let i = 0; i < emberCount; i++) {
        const i3 = i * 3;
        const ex = emberPositions[i3] ?? 0;
        const ez = emberPositions[i3 + 2] ?? 0;
        const swirl = elapsed > 180 && elapsed < 640 ? 2.4 : 0.7;
        const cosA = Math.cos(swirl * dt);
        const sinA = Math.sin(swirl * dt);
        const nx = ex * cosA - ez * sinA;
        const nz = ex * sinA + ez * cosA;
        emberPositions[i3] = nx + (emberVelocities[i3] ?? 0) * dt * 0.28;
        emberPositions[i3 + 1] = (emberPositions[i3 + 1] ?? 0) + (emberVelocities[i3 + 1] ?? 0) * dt * 0.65;
        emberPositions[i3 + 2] = nz + (emberVelocities[i3 + 2] ?? 0) * dt * 0.28;
      }
      const attr = emberGeo.getAttribute('position');
      if (attr instanceof THREE.BufferAttribute) attr.needsUpdate = true;
      emberMat.opacity = elapsed < 620 ? 0.95 : (1 - (elapsed - 620) / 200) * 0.95;

      // Stage 2: Golden Ignition (0..180ms)
      if (elapsed <= 180) {
        const t = elapsed / 180;
        setUniform(veinMat, 'uProgress', easeOutCubic(t));
        setUniform(veinMat, 'uIntensity', 1.6 + t * 1.4);
        setUniform(coneMat, 'uOpacity', t * 0.28);
        const ws = 0.85 + easeOutCubic(t) * 0.85;
        wave1.scale.set(ws, 1, ws);
        setUniform(wave1Mat, 'uOpacity', Math.sin(t * Math.PI) * 0.75);
        setUniform(wave2Mat, 'uOpacity', 0);
      }
      // Stage 3: Volumetric Morph & Levitation (180..420ms)
      else if (elapsed <= 420) {
        const t = (elapsed - 180) / 240;
        const lift = easeInOutQuad(t) * 0.58;
        const spin = Math.pow(t, 1.8) * Math.PI * 3.0;
        pawnActor.position.y = lift;
        pawnActor.rotation.y = spin;
        setUniform(veinMat, 'uProgress', 1.0);
        setUniform(veinMat, 'uGoldFill', easeInOutQuad(t));
        setUniform(veinMat, 'uIntensity', 2.6 + Math.sin(t * Math.PI) * 1.2);
        setUniform(veinMat, 'uOpacity', 1.0 - Math.max(0, (t - 0.65) / 0.35));

        setUniform(coneMat, 'uOpacity', 0.28 + t * 0.16);

        ribbons.forEach((r, idx) => {
          r.rotation.y = spin * 0.85 + idx * 0.4;
          r.position.y = lift * 0.45;
          const rm = ribbonMats[idx];
          if (rm !== undefined) {
            setUniform(rm, 'uTail', Math.max(0, t * 0.85 - 0.42));
            setUniform(rm, 'uHead', Math.min(1, t * 1.35));
            setUniform(rm, 'uOpacity', Math.sin(Math.min(1, t * 1.1) * Math.PI * 0.5) * 0.92);
          }
        });
      }
      // Stage 4: Crown Formation (420..620ms)
      else if (elapsed <= 620) {
        const t = (elapsed - 420) / 200;
        pawnActor.visible = false;
        queenActor.visible = true;
        const sc = 0.85 + easeOutBack(t) * (1.08 - 0.85);
        queenActor.scale.set(sc, sc, sc);
        queenActor.position.y = 0.58 * (1 - t * 0.25);
        queenActor.rotation.y = Math.PI * 3.0 + t * Math.PI * 1.0;
        goldQueenMat.emissiveIntensity = 1.75 * (1 - t * 0.35);
        setUniform(coneMat, 'uOpacity', 0.44 * (1 - t * 0.35));

        ribbons.forEach((r, idx) => {
          r.rotation.y = Math.PI * 2.5 + t * Math.PI * 1.8 + idx * 0.4;
          r.position.y = 0.26 * (1 - t * 0.5);
          const rm = ribbonMats[idx];
          if (rm !== undefined) {
            setUniform(rm, 'uTail', 0.45 + t * 0.55);
            setUniform(rm, 'uHead', 1.0);
            setUniform(rm, 'uOpacity', (1 - t) * 0.9);
          }
        });
      }
      // Stage 5: Sovereign Revealed touchdown + dual shockwaves (620..820ms)
      else {
        const t = (elapsed - 620) / 200;
        pawnActor.visible = false;
        queenActor.visible = true;
        const settle = easeOutCubic(t);
        const sc = 1.08 - settle * 0.08;
        queenActor.scale.set(sc, sc, sc);
        queenActor.position.y = 0.435 * (1 - settle);
        queenActor.rotation.y = Math.PI * 4.0 * (1 - settle);

        // Cool molten gold smoothly back to player's Royal Ivory/Ebony material
        goldQueenMat.emissiveIntensity = Math.max(0, 1.1 * (1 - t));
        if (t > 0.55) {
          const targetBodyMat = color === 'w' ? mats.whitePiece : mats.blackPiece;
          for (const m of queenBodyMeshes) {
            m.material = targetBodyMat;
          }
        }

        setUniform(coneMat, 'uOpacity', 0.28 * (1 - t));
        ribbons.forEach((r) => {
          r.visible = false;
        });

        // Two concentric golden shockwave rings dissipating across neighboring tiles
        const ws1 = 1.0 + easeOutCubic(t) * 2.6;
        wave1.scale.set(ws1, 1, ws1);
        setUniform(wave1Mat, 'uOpacity', (1 - t) * 0.88);

        const t2 = Math.max(0, (t - 0.16) / 0.84);
        const ws2 = 0.9 + easeOutCubic(t2) * 3.1;
        wave2.scale.set(ws2, 1, ws2);
        setUniform(wave2Mat, 'uOpacity', t2 > 0 ? (1 - t2) * 0.72 : 0);
      }
    },
    dispose,
  };
}
