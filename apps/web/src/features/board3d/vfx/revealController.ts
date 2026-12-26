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

/** Shared reveal timing constants (single source of truth for 3D, 2D & tests). */
export const REVEAL_IGNITION_END_MS = 180;
export const REVEAL_PHASE_A_END_MS = 550;
export const REVEAL_GOLD_HOLD_MS = 1000;
export const REVEAL_PHASE_B_END_MS = REVEAL_PHASE_A_END_MS + REVEAL_GOLD_HOLD_MS; // 1550ms
export const REVEAL_SETTLE_MS = 350;
export const REVEAL_TOTAL_MS = REVEAL_PHASE_B_END_MS + REVEAL_SETTLE_MS; // 1900ms

export const CAPTURE_BURST_MS = 350;
export const REDUCED_HOLD_MS = 1000;
export const REDUCED_CROSSFADE_MS = 250;
export const REDUCED_TOTAL_MS = REDUCED_HOLD_MS + REDUCED_CROSSFADE_MS; // 1250ms

export type RevealPhaseName =
  | 'ignition'
  | 'morph'
  | 'gold-hold'
  | 'team-settle'
  | 'done';

export interface RevealTimelineState {
  readonly phase: RevealPhaseName;
  /** 1.0 throughout the full 1000ms Sovereign Gold Hold, cooling to 0 during Phase C. */
  readonly goldAmount: number;
  /** 0.0 during Phase A & B; eases 0 -> 1 over Phase C (350ms or 250ms reduced-motion). */
  readonly teamBlend: number;
  readonly done: boolean;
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

function setUniform(mat: THREE.ShaderMaterial, key: string, value: number): void {
  const u = mat.uniforms[key];
  if (u !== undefined) {
    u.value = value;
  }
}

export interface RevealTeamTarget {
  readonly colorHex: number;
  readonly metalness: number;
  readonly roughness: number;
}

export function getRevealTeamTarget(color: Color): RevealTeamTarget {
  if (color === 'w') {
    return { colorHex: 0xe6dac4, metalness: 0.02, roughness: 0.30 };
  }
  return { colorHex: 0x3b3f46, metalness: 0.05, roughness: 0.32 };
}

/**
 * Pure timeline evaluator used by both the 3D/2D renderers and unit tests.
 * Guarantees the revealed Queen holds pure radiant gold for a full 1000ms
 * before transitioning smoothly to its owning team color (`white` or `black`).
 */
export function computeRevealTimelineState(
  elapsedMs: number,
  reducedMotion: boolean,
): RevealTimelineState {
  const elapsed = Math.max(0, elapsedMs);
  if (reducedMotion) {
    if (elapsed >= REDUCED_TOTAL_MS) {
      return { phase: 'done', goldAmount: 0, teamBlend: 1, done: true };
    }
    if (elapsed < REDUCED_HOLD_MS) {
      return { phase: 'gold-hold', goldAmount: 1, teamBlend: 0, done: false };
    }
    const t = easeInOutQuad((elapsed - REDUCED_HOLD_MS) / REDUCED_CROSSFADE_MS);
    return { phase: 'team-settle', goldAmount: 1 - t, teamBlend: t, done: false };
  }

  if (elapsed >= REVEAL_TOTAL_MS) {
    return { phase: 'done', goldAmount: 0, teamBlend: 1, done: true };
  }
  if (elapsed < REVEAL_IGNITION_END_MS) {
    return { phase: 'ignition', goldAmount: elapsed / REVEAL_IGNITION_END_MS, teamBlend: 0, done: false };
  }
  if (elapsed < REVEAL_PHASE_A_END_MS) {
    return { phase: 'morph', goldAmount: 1, teamBlend: 0, done: false };
  }
  if (elapsed < REVEAL_PHASE_B_END_MS) {
    return { phase: 'gold-hold', goldAmount: 1, teamBlend: 0, done: false };
  }
  const t = easeInOutQuad((elapsed - REVEAL_PHASE_B_END_MS) / REVEAL_SETTLE_MS);
  return { phase: 'team-settle', goldAmount: 1 - t, teamBlend: t, done: false };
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
 * Spawns the 3-phase Secret Queen reveal choreography (`1900ms` total):
 * - Phase A (`0 → 550ms`): Ignition (veins + beam) & volumetric morph/levitation.
 * - Phase B (`550 → 1550ms`): Full **1000ms** radiant 24k molten gold hold with
 *   ambient golden embers, subtle base shockwaves, and soft HDR bloom.
 * - Phase C (`1550 → 1900ms`): 350ms ease-in-out transition from molten gold
 *   into the owning side's Royal Ivory Marble & Brass (`'w'`) or Royal Grained
 *   Ebony & Brass (`'b'`).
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

  const goldBaseColor = new THREE.Color(0xf4c759);
  const goldEmissiveColor = new THREE.Color(0xffa618);
  const teamTarget = getRevealTeamTarget(color);
  const teamTargetColor = new THREE.Color(teamTarget.colorHex);
  const teamTargetMetalness = teamTarget.metalness;
  const teamTargetRoughness = teamTarget.roughness;
  const blackEmissiveZero = new THREE.Color(0x000000);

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

  // ---------- 1. Reduced-motion mode (1000ms static gold hold → 250ms crossfade) ----------
  if (reducedMotion) {
    const ringGeo = new THREE.RingGeometry(0.36, 0.48, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xd4a142,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.025;
    root.add(ringMesh);
    localGeos.push(ringGeo);
    localMats.push(ringMat);

    const staticGoldMat = new THREE.MeshStandardMaterial({
      color: goldBaseColor.clone(),
      metalness: 0.94,
      roughness: 0.22,
      emissive: goldEmissiveColor.clone(),
      emissiveIntensity: 0.45,
    });
    localMats.push(staticGoldMat);

    const goldQueenActor = isCapture ? null : buildPieceGroup('q', color, geos, mats, true);
    if (goldQueenActor !== null) {
      goldQueenActor.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.userData['part'] === 'body') {
          const typed = obj as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
          typed.material = staticGoldMat;
        }
      });
      root.add(goldQueenActor);
    }
    if (targetQueenGroup !== null && !isCapture) {
      targetQueenGroup.visible = false;
    }

    return {
      isDone: () => done,
      update(nowMs: number) {
        if (done) return;
        if (startMs === null) startMs = nowMs;
        const timeline = computeRevealTimelineState(nowMs - startMs, true);
        if (timeline.done) {
          finishAndCleanup();
          return;
        }
        if (goldQueenActor !== null) {
          const blend = timeline.teamBlend;
          staticGoldMat.color.lerpColors(goldBaseColor, teamTargetColor, blend);
          staticGoldMat.metalness = THREE.MathUtils.lerp(0.94, teamTargetMetalness, blend);
          staticGoldMat.roughness = THREE.MathUtils.lerp(0.22, teamTargetRoughness, blend);
          staticGoldMat.emissive.lerpColors(goldEmissiveColor, blackEmissiveZero, blend);
          staticGoldMat.emissiveIntensity = 0.45 * (1 - blend);
          ringMat.opacity = 0.92 * (1 - blend);
        } else {
          ringMat.opacity = 0.92 * timeline.goldAmount;
        }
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

  // Dual concentric shockwave rings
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

  // ---------- 3. Capture-while-hidden golden fracture burst (~350ms) ----------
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
        for (let i = 0; i < emberCount; i++) {
          const i3 = i * 3;
          emberPositions[i3] = (emberPositions[i3] ?? 0) + (emberVelocities[i3] ?? 0) * dt;
          emberPositions[i3 + 1] = (emberPositions[i3 + 1] ?? 0) + (emberVelocities[i3 + 1] ?? 0) * dt;
          emberPositions[i3 + 2] = (emberPositions[i3 + 2] ?? 0) + (emberVelocities[i3 + 2] ?? 0) * dt;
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

  // ---------- 4. Full 3-phase reveal with 1000ms Sovereign Gold Hold (1900ms) ----------
  if (targetQueenGroup !== null) {
    targetQueenGroup.visible = false;
  }

  const pawnBaseHex = color === 'w' ? 0xf2e8d4 : 0x262930;
  const veinMat = createVeinIgnitionMaterial(tex.veinMask, pawnBaseHex);
  localMats.push(veinMat);
  const pawnActor = buildPieceGroup('p', color, geos, mats, false);
  pawnActor.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData['part'] === 'body') {
      const typed = obj as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      typed.material = veinMat;
    }
  });
  root.add(pawnActor);

  // Queen body material smoothly lerps from 24k Molten Gold -> White Ivory or Black Ebony
  const goldQueenMat = new THREE.MeshStandardMaterial({
    color: goldBaseColor.clone(),
    bumpMap: tex.brushedBrassBump,
    bumpScale: 0.008,
    roughnessMap: tex.brushedBrassRoughness,
    metalness: 0.94,
    roughness: 0.22,
    emissive: goldEmissiveColor.clone(),
    emissiveIntensity: 0.78,
  });
  localMats.push(goldQueenMat);
  const queenActor = buildPieceGroup('q', color, geos, mats, true);
  queenActor.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData['part'] === 'body') {
      const typed = obj as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      typed.material = goldQueenMat;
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

      const timeline = computeRevealTimelineState(elapsed, false);
      if (timeline.done) {
        finishAndCleanup();
        return;
      }

      // Update ember particles (fast swirl during morph, gentle ambient drift during 1s gold hold)
      for (let i = 0; i < emberCount; i++) {
        const i3 = i * 3;
        const ex = emberPositions[i3] ?? 0;
        const ey = emberPositions[i3 + 1] ?? 0;
        const ez = emberPositions[i3 + 2] ?? 0;
        const swirl = timeline.phase === 'morph' ? 2.4 : timeline.phase === 'gold-hold' ? 0.65 : 0.4;
        const cosA = Math.cos(swirl * dt);
        const sinA = Math.sin(swirl * dt);
        const nx = ex * cosA - ez * sinA;
        const nz = ex * sinA + ez * cosA;
        emberPositions[i3] = nx + (emberVelocities[i3] ?? 0) * dt * (timeline.phase === 'gold-hold' ? 0.05 : 0.22);
        let nextY = ey + (emberVelocities[i3 + 1] ?? 0) * dt * (timeline.phase === 'gold-hold' ? 0.28 : 0.55);
        if (timeline.phase === 'gold-hold' && nextY > 1.95) {
          nextY = 0.14;
        }
        emberPositions[i3 + 1] = nextY;
        emberPositions[i3 + 2] = nz + (emberVelocities[i3 + 2] ?? 0) * dt * (timeline.phase === 'gold-hold' ? 0.05 : 0.22);
      }
      const attr = emberGeo.getAttribute('position');
      if (attr instanceof THREE.BufferAttribute) attr.needsUpdate = true;
      emberMat.opacity = timeline.phase === 'team-settle' ? (1 - timeline.teamBlend) * 0.9 : 0.92;

      // Phase A1 — Ignition (0..180ms)
      if (timeline.phase === 'ignition') {
        const t = elapsed / REVEAL_IGNITION_END_MS;
        setUniform(veinMat, 'uProgress', easeOutCubic(t));
        setUniform(veinMat, 'uIntensity', 1.6 + t * 1.4);
        setUniform(coneMat, 'uOpacity', t * 0.28);
        const ws = 0.85 + easeOutCubic(t) * 0.85;
        wave1.scale.set(ws, 1, ws);
        setUniform(wave1Mat, 'uOpacity', Math.sin(t * Math.PI) * 0.78);
        setUniform(wave2Mat, 'uOpacity', 0);
        return;
      }

      // Phase A2 — Levitate, spin, helical ribbons, morph to Molten Gold Queen (180..550ms)
      if (timeline.phase === 'morph') {
        const t = (elapsed - REVEAL_IGNITION_END_MS) / (REVEAL_PHASE_A_END_MS - REVEAL_IGNITION_END_MS);
        if (t < 0.62) {
          const mt = t / 0.62;
          const lift = easeInOutQuad(mt) * 0.58;
          const spin = Math.pow(mt, 1.7) * Math.PI * 2.8;
          pawnActor.visible = true;
          queenActor.visible = false;
          pawnActor.position.y = lift;
          pawnActor.rotation.y = spin;
          setUniform(veinMat, 'uProgress', 1.0);
          setUniform(veinMat, 'uGoldFill', easeInOutQuad(mt));
          setUniform(veinMat, 'uIntensity', 2.4 + Math.sin(mt * Math.PI) * 1.1);
          setUniform(veinMat, 'uOpacity', 1.0 - Math.max(0, (mt - 0.65) / 0.35));
          setUniform(coneMat, 'uOpacity', 0.28 + mt * 0.16);
          ribbons.forEach((r, idx) => {
            r.visible = true;
            r.rotation.y = spin * 0.85 + idx * 0.4;
            r.position.y = lift * 0.45;
            const rm = ribbonMats[idx];
            if (rm !== undefined) {
              setUniform(rm, 'uTail', Math.max(0, mt * 0.8 - 0.4));
              setUniform(rm, 'uHead', Math.min(1, mt * 1.35));
              setUniform(rm, 'uOpacity', Math.sin(Math.min(1, mt * 1.1) * Math.PI * 0.5) * 0.92);
            }
          });
        } else {
          const qt = (t - 0.62) / 0.38;
          pawnActor.visible = false;
          queenActor.visible = true;
          const sc = 0.85 + easeOutBack(qt) * (1.06 - 0.85);
          queenActor.scale.set(sc, sc, sc);
          queenActor.position.y = 0.58 * (1 - easeOutCubic(qt));
          queenActor.rotation.y = Math.PI * 2.8 + qt * Math.PI * 1.2;
          goldQueenMat.color.copy(goldBaseColor);
          goldQueenMat.emissive.copy(goldEmissiveColor);
          goldQueenMat.emissiveIntensity = 0.78;
          setUniform(coneMat, 'uOpacity', 0.44 * (1 - qt * 0.32));
          ribbons.forEach((r, idx) => {
            r.visible = true;
            r.rotation.y = Math.PI * 2.4 + qt * Math.PI * 1.6 + idx * 0.4;
            r.position.y = 0.24 * (1 - qt);
            const rm = ribbonMats[idx];
            if (rm !== undefined) {
              setUniform(rm, 'uTail', 0.42 + qt * 0.58);
              setUniform(rm, 'uHead', 1.0);
              setUniform(rm, 'uOpacity', (1 - qt) * 0.85);
            }
          });
        }
        return;
      }

      // Phase B — Sovereign Gold Hold (550..1550ms, FULL 1000ms radiant 24k gold)
      if (timeline.phase === 'gold-hold') {
        const ht = (elapsed - REVEAL_PHASE_A_END_MS) / REVEAL_GOLD_HOLD_MS;
        pawnActor.visible = false;
        queenActor.visible = true;
        queenActor.position.y = 0;
        queenActor.rotation.y = 0;
        const settleScale = ht < 0.12 ? 1.06 - easeOutCubic(ht / 0.12) * 0.06 : 1.0;
        queenActor.scale.set(settleScale, settleScale, settleScale);

        goldQueenMat.color.copy(goldBaseColor);
        goldQueenMat.metalness = 0.94;
        goldQueenMat.roughness = 0.2;
        goldQueenMat.emissive.copy(goldEmissiveColor);
        // Gentle golden shimmer pulse across the full 1s hold
        goldQueenMat.emissiveIntensity = 0.62 + Math.sin(ht * Math.PI * 3) * 0.12;
        setUniform(coneMat, 'uOpacity', 0.26);
        ribbons.forEach((r) => {
          r.visible = false;
        });

        // Subtle repeating dual shockwave rings during the 1s hold
        const w1p = (ht * 1.4) % 1;
        const ws1 = 1.0 + easeOutCubic(w1p) * 2.2;
        wave1.scale.set(ws1, 1, ws1);
        setUniform(wave1Mat, 'uOpacity', (1 - w1p) * 0.72);

        const w2p = ((ht * 1.4) + 0.5) % 1;
        const ws2 = 0.95 + easeOutCubic(w2p) * 2.5;
        wave2.scale.set(ws2, 1, ws2);
        setUniform(wave2Mat, 'uOpacity', (1 - w2p) * 0.55);
        return;
      }

      // Phase C — Smooth 350ms ease-in-out team-color settle (1550..1900ms)
      const blend = timeline.teamBlend;
      pawnActor.visible = false;
      queenActor.visible = true;
      queenActor.position.y = 0;
      queenActor.rotation.y = 0;
      queenActor.scale.set(1, 1, 1);

      goldQueenMat.color.lerpColors(goldBaseColor, teamTargetColor, blend);
      goldQueenMat.metalness = THREE.MathUtils.lerp(0.94, teamTargetMetalness, blend);
      goldQueenMat.roughness = THREE.MathUtils.lerp(0.22, teamTargetRoughness, blend);
      goldQueenMat.emissive.lerpColors(goldEmissiveColor, blackEmissiveZero, blend);
      goldQueenMat.emissiveIntensity = 0.62 * (1 - blend);

      setUniform(coneMat, 'uOpacity', 0.26 * (1 - blend));
      setUniform(wave1Mat, 'uOpacity', 0.4 * (1 - blend));
      setUniform(wave2Mat, 'uOpacity', 0.3 * (1 - blend));
      ribbons.forEach((r) => {
        r.visible = false;
      });
    },
    dispose,
  };
}
