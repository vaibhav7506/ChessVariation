import type { Color, PieceRole } from '@hidden-queen/engine';
import * as THREE from 'three';
import type { MaterialLibrary } from '../materials/materialLibrary.js';
import { createPedestalGeometries, PEDESTAL_TOP_Y, type PedestalGeometrySet } from './piecePedestal.js';

export interface PieceGeometryCache {
  readonly pedestal: PedestalGeometrySet;
  readonly pawnBody: THREE.BufferGeometry;
  readonly pawnLowerCollar: THREE.BufferGeometry;
  readonly pawnUpperCollar: THREE.BufferGeometry;

  readonly rookBody: THREE.BufferGeometry;
  readonly rookLowerCollar: THREE.BufferGeometry;
  readonly rookUpperCollar: THREE.BufferGeometry;
  readonly rookMerlon: THREE.BufferGeometry;
  readonly rookCap: THREE.BufferGeometry;

  readonly knightBase: THREE.BufferGeometry;
  readonly knightCollar: THREE.BufferGeometry;
  readonly knightHead: THREE.BufferGeometry;
  readonly knightMane: THREE.BufferGeometry;
  readonly knightEar: THREE.BufferGeometry;
  readonly knightSnout: THREE.BufferGeometry;
  readonly knightBridleNose: THREE.BufferGeometry;
  readonly knightBridleCheek: THREE.BufferGeometry;
  readonly knightBitRing: THREE.BufferGeometry;
  readonly knightRosette: THREE.BufferGeometry;

  readonly bishopBody: THREE.BufferGeometry;
  readonly bishopLowerCollar: THREE.BufferGeometry;
  readonly bishopUpperCollar: THREE.BufferGeometry;
  readonly bishopMitre: THREE.BufferGeometry;
  readonly bishopCleft: THREE.BufferGeometry;
  readonly bishopOrb: THREE.BufferGeometry;

  readonly queenBody: THREE.BufferGeometry;
  readonly queenLowerCollar: THREE.BufferGeometry;
  readonly queenUpperCollar: THREE.BufferGeometry;
  readonly queenCrownSpike: THREE.BufferGeometry;
  readonly queenPearl: THREE.BufferGeometry;
  readonly queenTopOrb: THREE.BufferGeometry;

  readonly kingBody: THREE.BufferGeometry;
  readonly kingLowerCollar: THREE.BufferGeometry;
  readonly kingUpperCollar: THREE.BufferGeometry;
  readonly kingCrownLobe: THREE.BufferGeometry;
  readonly kingTopOrb: THREE.BufferGeometry;
  readonly kingCross: THREE.BufferGeometry;

  dispose(): void;
}

const SEGS = 36;

function makeCollar(radius: number, tube: number, y: number): THREE.TorusGeometry {
  const geo = new THREE.TorusGeometry(radius, tube, 14, SEGS);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, y, 0);
  return geo;
}

function makeLathe(pts: readonly [number, number][], segs = SEGS): THREE.LatheGeometry {
  const vecs = pts.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, segs);
  geo.computeVertexNormals();
  return geo;
}

export function createPieceGeometryCache(): PieceGeometryCache {
  const pedestal = createPedestalGeometries();
  const y0 = PEDESTAL_TOP_Y;

  // ---------- PAWN (total ~1.04) ----------
  const pawnBody = makeLathe([
    [0.0, y0],
    [0.275, y0],
    [0.285, y0 + 0.04],
    [0.268, y0 + 0.08],
    [0.285, y0 + 0.14],
    [0.26, y0 + 0.215],
    [0.19, y0 + 0.265],
    [0.15, y0 + 0.36],
    [0.118, y0 + 0.5],
    [0.108, y0 + 0.58],
    [0.158, y0 + 0.615],
    [0.15, y0 + 0.648],
    [0.112, y0 + 0.675],
    [0.148, y0 + 0.72],
    [0.172, y0 + 0.79],
    [0.155, y0 + 0.875],
    [0.09, y0 + 0.928],
    [0.0, y0 + 0.945],
  ]);
  const pawnLowerCollar = makeCollar(0.192, 0.024, y0 + 0.265);
  const pawnUpperCollar = makeCollar(0.132, 0.022, y0 + 0.592);

  // ---------- ROOK (total ~1.22) ----------
  const rookBody = makeLathe([
    [0.0, y0],
    [0.285, y0],
    [0.295, y0 + 0.04],
    [0.275, y0 + 0.085],
    [0.295, y0 + 0.15],
    [0.268, y0 + 0.23],
    [0.2, y0 + 0.28],
    [0.165, y0 + 0.4],
    [0.142, y0 + 0.62],
    [0.152, y0 + 0.76],
    [0.205, y0 + 0.82],
    [0.232, y0 + 0.86],
    [0.235, y0 + 0.99],
    [0.175, y0 + 0.99],
    [0.175, y0 + 0.91],
    [0.0, y0 + 0.91],
  ]);
  const rookLowerCollar = makeCollar(0.204, 0.024, y0 + 0.282);
  const rookUpperCollar = makeCollar(0.214, 0.026, y0 + 0.818);
  const rookMerlon = new THREE.BoxGeometry(0.145, 0.135, 0.095);
  const rookCap = new THREE.CylinderGeometry(0.176, 0.176, 0.04, 24);
  rookCap.translate(0, y0 + 0.92, 0);

  // ---------- KNIGHT (total ~1.34) ----------
  const knightBase = makeLathe([
    [0.0, y0],
    [0.285, y0],
    [0.295, y0 + 0.04],
    [0.275, y0 + 0.085],
    [0.298, y0 + 0.155],
    [0.275, y0 + 0.245],
    [0.21, y0 + 0.30],
    [0.185, y0 + 0.35],
    [0.0, y0 + 0.35],
  ]);
  const knightCollar = makeCollar(0.212, 0.026, y0 + 0.298);

  // Sculpted 3D contoured horse head & arched neck profile (facing -Z in local space).
  const kShape = new THREE.Shape();
  kShape.moveTo(-0.17, 0.0);
  kShape.quadraticCurveTo(-0.20, 0.22, -0.11, 0.44);
  kShape.quadraticCurveTo(-0.08, 0.56, -0.25, 0.54);
  kShape.quadraticCurveTo(-0.34, 0.50, -0.35, 0.43);
  kShape.quadraticCurveTo(-0.33, 0.37, -0.24, 0.39);
  // Under jaw curving up to neck chest
  kShape.quadraticCurveTo(-0.17, 0.38, -0.14, 0.32);
  // Muzzle curve up to forehead
  kShape.lineTo(-0.22, 0.56);
  kShape.quadraticCurveTo(-0.18, 0.66, -0.07, 0.74);
  // Crown / ear root
  kShape.quadraticCurveTo(0.02, 0.80, 0.09, 0.78);
  // Graceful arched back of neck
  kShape.quadraticCurveTo(0.22, 0.70, 0.23, 0.46);
  kShape.quadraticCurveTo(0.24, 0.20, 0.19, 0.0);
  kShape.closePath();

  const knightHead = new THREE.ExtrudeGeometry(kShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.075,
    bevelSize: 0.052,
    bevelSegments: 5,
    curveSegments: 16,
  });
  knightHead.center();
  // Rotate so the horse faces -Z (toward opponent when flipped = false)
  knightHead.rotateY(Math.PI / 2);
  knightHead.translate(0, y0 + 0.66, 0.02);
  knightHead.computeVertexNormals();

  // Secondary sculpted snout ridge for richer 3D profile
  const knightSnout = new THREE.CylinderGeometry(0.068, 0.088, 0.28, 16);
  knightSnout.rotateX(Math.PI / 2 + 0.42);
  knightSnout.translate(0, y0 + 0.83, -0.21);

  // Flowing sculpted mane ridge segments along the back curve
  const mShape = new THREE.Shape();
  mShape.moveTo(0.05, 0.02);
  mShape.quadraticCurveTo(0.20, 0.22, 0.19, 0.46);
  mShape.quadraticCurveTo(0.18, 0.66, 0.04, 0.76);
  mShape.quadraticCurveTo(0.10, 0.64, 0.10, 0.44);
  mShape.quadraticCurveTo(0.10, 0.22, -0.02, 0.02);
  mShape.closePath();
  const knightMane = new THREE.ExtrudeGeometry(mShape, {
    depth: 0.072,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.018,
    bevelSegments: 3,
    curveSegments: 12,
  });
  knightMane.center();
  knightMane.rotateY(Math.PI / 2);
  knightMane.translate(0, y0 + 0.67, 0.19);
  knightMane.computeVertexNormals();

  const knightEar = new THREE.ConeGeometry(0.044, 0.155, 8);
  knightEar.scale(0.65, 1.0, 1.0);
  knightEar.rotateX(-0.12);

  // Brass bridle straps, cheek rosette, and bit ring matching pieces/knight.png
  const knightBridleNose = new THREE.TorusGeometry(0.095, 0.012, 10, 24);
  knightBridleNose.rotateX(0.45);
  knightBridleNose.translate(0, y0 + 0.81, -0.255);

  const knightBridleCheek = new THREE.TorusGeometry(0.165, 0.01, 8, 20, Math.PI * 0.92);
  knightBridleCheek.rotateY(Math.PI / 2);
  knightBridleCheek.rotateX(-0.48);
  knightBridleCheek.translate(0, y0 + 0.86, -0.10);

  const knightBitRing = new THREE.TorusGeometry(0.036, 0.0085, 8, 16);
  knightBitRing.rotateY(Math.PI / 2);

  const knightRosette = new THREE.SphereGeometry(0.022, 12, 10);

  // ---------- BISHOP (total ~1.44) ----------
  const bishopBody = makeLathe([
    [0.0, y0],
    [0.285, y0],
    [0.295, y0 + 0.04],
    [0.275, y0 + 0.085],
    [0.295, y0 + 0.15],
    [0.265, y0 + 0.23],
    [0.198, y0 + 0.285],
    [0.155, y0 + 0.42],
    [0.122, y0 + 0.6],
    [0.114, y0 + 0.72],
    [0.172, y0 + 0.76],
    [0.162, y0 + 0.798],
    [0.126, y0 + 0.822],
    [0.0, y0 + 0.822],
  ]);
  const bishopLowerCollar = makeCollar(0.20, 0.024, y0 + 0.284);
  const bishopUpperCollar = makeCollar(0.145, 0.024, y0 + 0.742);

  const bishopMitre = makeLathe([
    [0.0, y0 + 0.82],
    [0.128, y0 + 0.82],
    [0.172, y0 + 0.89],
    [0.192, y0 + 0.99],
    [0.162, y0 + 1.11],
    [0.1, y0 + 1.2],
    [0.036, y0 + 1.245],
    [0.0, y0 + 1.25],
  ]);
  // Dark carved diagonal cleft accent nestled on the upper mitre face
  const bishopCleft = new THREE.BoxGeometry(0.052, 0.24, 0.27);
  bishopCleft.rotateX(-0.62);
  bishopCleft.translate(0.092, y0 + 1.07, -0.055);
  const bishopOrb = new THREE.SphereGeometry(0.058, 18, 14);
  bishopOrb.translate(0, y0 + 1.29, 0);

  // ---------- QUEEN (total ~1.62) ----------
  const queenBody = makeLathe([
    [0.0, y0],
    [0.295, y0],
    [0.305, y0 + 0.042],
    [0.282, y0 + 0.088],
    [0.305, y0 + 0.16],
    [0.272, y0 + 0.245],
    [0.205, y0 + 0.30],
    [0.162, y0 + 0.45],
    [0.126, y0 + 0.67],
    [0.118, y0 + 0.82],
    [0.184, y0 + 0.86],
    [0.175, y0 + 0.90],
    [0.138, y0 + 0.935],
    [0.158, y0 + 1.01],
    [0.228, y0 + 1.21],
    [0.248, y0 + 1.27],
    [0.186, y0 + 1.27],
    [0.146, y0 + 1.32],
    [0.085, y0 + 1.385],
    [0.0, y0 + 1.405],
  ]);
  const queenLowerCollar = makeCollar(0.208, 0.025, y0 + 0.30);
  const queenUpperCollar = makeCollar(0.156, 0.025, y0 + 0.848);
  const queenCrownSpike = new THREE.ConeGeometry(0.068, 0.18, 10);
  const queenPearl = new THREE.SphereGeometry(0.044, 14, 12);
  const queenTopOrb = new THREE.SphereGeometry(0.072, 18, 16);
  queenTopOrb.translate(0, y0 + 1.455, 0);

  // ---------- KING (total ~1.84) ----------
  const kingBody = makeLathe([
    [0.0, y0],
    [0.305, y0],
    [0.315, y0 + 0.045],
    [0.292, y0 + 0.092],
    [0.315, y0 + 0.168],
    [0.28, y0 + 0.258],
    [0.212, y0 + 0.315],
    [0.168, y0 + 0.48],
    [0.13, y0 + 0.72],
    [0.124, y0 + 0.88],
    [0.194, y0 + 0.925],
    [0.185, y0 + 0.968],
    [0.145, y0 + 1.0],
    [0.19, y0 + 1.08],
    [0.242, y0 + 1.24],
    [0.215, y0 + 1.345],
    [0.13, y0 + 1.39],
    [0.04, y0 + 1.375],
    [0.0, y0 + 1.38],
  ]);
  const kingLowerCollar = makeCollar(0.216, 0.026, y0 + 0.314);
  const kingUpperCollar = makeCollar(0.164, 0.026, y0 + 0.912);
  const kingCrownLobe = new THREE.SphereGeometry(0.088, 12, 10);
  kingCrownLobe.scale(0.82, 1.32, 0.75);
  const kingTopOrb = new THREE.SphereGeometry(0.068, 16, 14);
  kingTopOrb.translate(0, y0 + 1.43, 0);

  // Beveled 3D brass cross pattée finial matching pieces/king.png
  const crossShape = new THREE.Shape();
  crossShape.moveTo(-0.028, 0.0);
  crossShape.lineTo(-0.056, 0.095);
  crossShape.lineTo(0.056, 0.095);
  crossShape.lineTo(0.028, 0.0);
  crossShape.lineTo(0.115, 0.036);
  crossShape.lineTo(0.115, -0.036);
  crossShape.lineTo(0.028, -0.012);
  crossShape.lineTo(0.056, -0.095);
  crossShape.lineTo(-0.056, -0.095);
  crossShape.lineTo(-0.028, -0.012);
  crossShape.lineTo(-0.115, -0.036);
  crossShape.lineTo(-0.115, 0.036);
  crossShape.closePath();
  // Rotate cross upright centered cleanly above the top orb
  const crossUpright = new THREE.Shape();
  crossUpright.moveTo(-0.055, -0.105);
  crossUpright.lineTo(0.055, -0.105);
  crossUpright.lineTo(0.026, -0.018);
  crossUpright.lineTo(0.115, -0.048);
  crossUpright.lineTo(0.115, 0.048);
  crossUpright.lineTo(0.026, 0.018);
  crossUpright.lineTo(0.055, 0.115);
  crossUpright.lineTo(-0.055, 0.115);
  crossUpright.lineTo(-0.026, 0.018);
  crossUpright.lineTo(-0.115, 0.048);
  crossUpright.lineTo(-0.115, -0.048);
  crossUpright.lineTo(-0.026, -0.018);
  crossUpright.closePath();

  const kingCross = new THREE.ExtrudeGeometry(crossUpright, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  kingCross.center();
  kingCross.translate(0, y0 + 1.595, 0);
  kingCross.computeVertexNormals();

  const allGeos: THREE.BufferGeometry[] = [
    pawnBody,
    pawnLowerCollar,
    pawnUpperCollar,
    rookBody,
    rookLowerCollar,
    rookUpperCollar,
    rookMerlon,
    rookCap,
    knightBase,
    knightCollar,
    knightHead,
    knightMane,
    knightEar,
    knightSnout,
    knightBridleNose,
    knightBridleCheek,
    knightBitRing,
    knightRosette,
    bishopBody,
    bishopLowerCollar,
    bishopUpperCollar,
    bishopMitre,
    bishopCleft,
    bishopOrb,
    queenBody,
    queenLowerCollar,
    queenUpperCollar,
    queenCrownSpike,
    queenPearl,
    queenTopOrb,
    kingBody,
    kingLowerCollar,
    kingUpperCollar,
    kingCrownLobe,
    kingTopOrb,
    kingCross,
  ];

  return {
    pedestal,
    pawnBody,
    pawnLowerCollar,
    pawnUpperCollar,
    rookBody,
    rookLowerCollar,
    rookUpperCollar,
    rookMerlon,
    rookCap,
    knightBase,
    knightCollar,
    knightHead,
    knightMane,
    knightEar,
    knightSnout,
    knightBridleNose,
    knightBridleCheek,
    knightBitRing,
    knightRosette,
    bishopBody,
    bishopLowerCollar,
    bishopUpperCollar,
    bishopMitre,
    bishopCleft,
    bishopOrb,
    queenBody,
    queenLowerCollar,
    queenUpperCollar,
    queenCrownSpike,
    queenPearl,
    queenTopOrb,
    kingBody,
    kingLowerCollar,
    kingUpperCollar,
    kingCrownLobe,
    kingTopOrb,
    kingCross,
    dispose() {
      pedestal.dispose();
      for (const g of allGeos) {
        g.dispose();
      }
    },
  };
}

function addMesh(
  parent: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  tag?: 'body' | 'brass' | 'pearl',
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  if (tag !== undefined) {
    m.userData['part'] = tag;
  }
  parent.add(m);
  return m;
}

/**
 * Builds a complete sculpted Royal Sovereign piece resting at local `Y = 0`.
 * White pieces face -Z (toward rank 8); Black pieces rotate 180° to face +Z.
 */
export function buildPieceGroup(
  role: PieceRole,
  color: Color,
  geos: PieceGeometryCache,
  mats: MaterialLibrary,
  isRevealedSecretQueen = false,
): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = color === 'w' ? mats.whitePiece : mats.blackPiece;
  const finialMat = isRevealedSecretQueen && role === 'q' ? mats.pearl : mats.brass;

  // Shared mahogany pedestal + inlaid brass rim + emerald velvet felt pad
  addMesh(group, geos.pedestal.plinth, mats.pedestalWood);
  addMesh(group, geos.pedestal.brassRim, mats.brass);
  addMesh(group, geos.pedestal.feltPad, mats.emeraldFelt);

  const sculpture = new THREE.Group();
  sculpture.name = 'sculpture';
  const y0 = PEDESTAL_TOP_Y;

  switch (role) {
    case 'p': {
      addMesh(sculpture, geos.pawnBody, bodyMat, 'body');
      addMesh(sculpture, geos.pawnLowerCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.pawnUpperCollar, mats.brass, 'brass');
      break;
    }
    case 'r': {
      addMesh(sculpture, geos.rookBody, bodyMat, 'body');
      addMesh(sculpture, geos.rookLowerCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.rookUpperCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.rookCap, mats.grout);
      // 6 sculpted crenellated merlons around the parapet rim
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const merlon = addMesh(sculpture, geos.rookMerlon, bodyMat, 'body');
        merlon.position.set(Math.sin(ang) * 0.19, y0 + 1.045, Math.cos(ang) * 0.19);
        merlon.rotation.y = ang;
      }
      break;
    }
    case 'n': {
      addMesh(sculpture, geos.knightBase, bodyMat, 'body');
      addMesh(sculpture, geos.knightCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.knightHead, bodyMat, 'body');
      addMesh(sculpture, geos.knightSnout, bodyMat, 'body');
      addMesh(sculpture, geos.knightMane, bodyMat, 'body');
      for (const side of [-1, 1] as const) {
        const ear = addMesh(sculpture, geos.knightEar, bodyMat, 'body');
        ear.position.set(side * 0.068, y0 + 1.09, 0.01);
        ear.rotation.z = side * -0.18;

        const bit = addMesh(sculpture, geos.knightBitRing, mats.brass, 'brass');
        bit.position.set(side * 0.102, y0 + 0.77, -0.265);

        const ros = addMesh(sculpture, geos.knightRosette, mats.brass, 'brass');
        ros.position.set(side * 0.118, y0 + 0.96, -0.055);
      }
      addMesh(sculpture, geos.knightBridleNose, mats.brass, 'brass');
      addMesh(sculpture, geos.knightBridleCheek, mats.brass, 'brass');
      break;
    }
    case 'b': {
      addMesh(sculpture, geos.bishopBody, bodyMat, 'body');
      addMesh(sculpture, geos.bishopLowerCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.bishopUpperCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.bishopMitre, bodyMat, 'body');
      addMesh(sculpture, geos.bishopCleft, mats.grout);
      addMesh(sculpture, geos.bishopOrb, mats.brass, 'brass');
      break;
    }
    case 'q': {
      addMesh(sculpture, geos.queenBody, bodyMat, 'body');
      addMesh(sculpture, geos.queenLowerCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.queenUpperCollar, mats.brass, 'brass');
      // 8-point royal coronet with brass or white pearl finials
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const spike = addMesh(sculpture, geos.queenCrownSpike, bodyMat, 'body');
        spike.position.set(Math.sin(ang) * 0.215, y0 + 1.32, Math.cos(ang) * 0.215);
        spike.rotation.set(Math.cos(ang) * 0.28, 0, -Math.sin(ang) * 0.28);

        const pearl = addMesh(sculpture, geos.queenPearl, finialMat, 'pearl');
        pearl.position.set(Math.sin(ang) * 0.242, y0 + 1.405, Math.cos(ang) * 0.242);
      }
      addMesh(sculpture, geos.queenTopOrb, finialMat, 'pearl');
      break;
    }
    case 'k': {
      addMesh(sculpture, geos.kingBody, bodyMat, 'body');
      addMesh(sculpture, geos.kingLowerCollar, mats.brass, 'brass');
      addMesh(sculpture, geos.kingUpperCollar, mats.brass, 'brass');
      // 8 gadrooned crown lobes around the imperial dome
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const lobe = addMesh(sculpture, geos.kingCrownLobe, bodyMat, 'body');
        lobe.position.set(Math.sin(ang) * 0.165, y0 + 1.245, Math.cos(ang) * 0.165);
        lobe.rotation.y = ang;
      }
      addMesh(sculpture, geos.kingTopOrb, mats.brass, 'brass');
      addMesh(sculpture, geos.kingCross, mats.brass, 'brass');
      break;
    }
  }

  // Face Black pieces toward rank 1 (+Z).
  if (color === 'b') {
    sculpture.rotation.y = Math.PI;
  }
  group.add(sculpture);
  return group;
}
