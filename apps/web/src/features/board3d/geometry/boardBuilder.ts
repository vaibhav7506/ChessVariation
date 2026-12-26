import {
  DEFAULT_BOARD_DIMS,
  fileOfDims,
  rankOfDims,
  squareCountOf,
  VAR_FILES,
  VAR_RANKS,
  type BoardDims,
} from '@hidden-queen/engine';
import * as THREE from 'three';
import type { MaterialLibrary } from '../materials/materialLibrary.js';
import { createCoordinateRailTexture } from '../materials/proceduralTextures.js';
import type { Board3DHighlightState } from '../types.js';

export const TILE_SIZE = 1.0;
export const BOARD_HALF = 4 * TILE_SIZE;

/** Converts square index to world XZ center on any `width x height` 3D board. */
export function squareToWorldXZ(
  square: number,
  dims: BoardDims = DEFAULT_BOARD_DIMS,
): { x: number; z: number } {
  const file = fileOfDims(square, dims);
  const rank = rankOfDims(square, dims);
  return {
    x: -(dims.width - 1) / 2 + file,
    z: (dims.height - 1) / 2 - rank,
  };
}

export interface Board3DAssembly {
  readonly dims: BoardDims;
  readonly root: THREE.Group;
  readonly tileMeshes: THREE.Mesh[];
  readonly updateHighlights: (highlights: Board3DHighlightState, timeSec: number) => void;
  readonly applyMaterials: (mats: MaterialLibrary) => void;
  dispose(): void;
}

export function buildBoard3D(
  mats: MaterialLibrary,
  dims: BoardDims = DEFAULT_BOARD_DIMS,
): Board3DAssembly {
  const { width, height } = dims;
  const maxDim = Math.max(width, height);
  const sqCount = squareCountOf(dims);
  const fileLabels = VAR_FILES.slice(0, width);
  const rankLabels = VAR_RANKS.slice(0, height).reverse();

  const root = new THREE.Group();
  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];
  const texToDispose: THREE.Texture[] = [];

  // Subtle dark table surface beneath the board
  const tableSize = Math.max(34, maxDim * 4.5);
  const tableGeo = new THREE.PlaneGeometry(tableSize, tableSize);
  tableGeo.rotateX(-Math.PI / 2);
  geosToDispose.push(tableGeo);
  const tableMesh = new THREE.Mesh(tableGeo, mats.table);
  tableMesh.position.y = -0.52;
  tableMesh.receiveShadow = true;
  root.add(tableMesh);

  // Recessed grout bed sitting just below raised tiles
  const groutGeo = new THREE.BoxGeometry(width + 0.18, 0.42, height + 0.18);
  geosToDispose.push(groutGeo);
  const groutMesh = new THREE.Mesh(groutGeo, mats.grout);
  groutMesh.position.y = -0.26;
  groutMesh.receiveShadow = true;
  root.add(groutMesh);

  // Individual raised beveled tiles (width x height with crisp 0.028 grout seams)
  const tileShape = new THREE.Shape();
  const s = 0.474;
  const r = 0.022;
  tileShape.moveTo(-s + r, -s);
  tileShape.lineTo(s - r, -s);
  tileShape.quadraticCurveTo(s, -s, s, -s + r);
  tileShape.lineTo(s, s - r);
  tileShape.quadraticCurveTo(s, s, s - r, s);
  tileShape.lineTo(-s + r, s);
  tileShape.quadraticCurveTo(-s, s, -s, s - r);
  tileShape.lineTo(-s, -s + r);
  tileShape.quadraticCurveTo(-s, -s, -s + r, -s);

  const tileGeo = new THREE.ExtrudeGeometry(tileShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  tileGeo.rotateX(Math.PI / 2);
  tileGeo.computeVertexNormals();
  geosToDispose.push(tileGeo);

  const tileMeshes: THREE.Mesh[] = [];
  for (let sq = 0; sq < sqCount; sq++) {
    const file = fileOfDims(sq, dims);
    const rank = rankOfDims(sq, dims);
    const isLight = (file + rank) % 2 === 1;
    const mesh = new THREE.Mesh(tileGeo, isLight ? mats.lightTile : mats.darkTile);
    const { x, z } = squareToWorldXZ(sq, dims);
    mesh.position.set(x, -0.012, z);
    mesh.receiveShadow = true;
    mesh.userData['square'] = sq;
    mesh.userData['isLight'] = isLight;
    root.add(mesh);
    tileMeshes.push(mesh);
  }

  // Deep beveled outer mahogany/walnut frame (4 rails + stepped skirt)
  const railW = 0.66;
  const frameOuterX = width + 0.1 + railW * 2;
  const frameOuterZ = height + 0.1 + railW * 2;
  const railGeoX = new THREE.BoxGeometry(frameOuterX, 0.44, railW);
  const railGeoZ = new THREE.BoxGeometry(railW, 0.44, height + 0.1);
  const skirtGeo = new THREE.BoxGeometry(frameOuterX + 0.36, 0.16, frameOuterZ + 0.36);
  geosToDispose.push(railGeoX, railGeoZ, skirtGeo);

  const frameMeshes: THREE.Mesh[] = [];
  const mkFrame = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mats.frameWood);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
    frameMeshes.push(m);
    return m;
  };
  const offsetX = width / 2 + 0.05 + railW / 2;
  const offsetZ = height / 2 + 0.05 + railW / 2;
  mkFrame(railGeoX, 0, -0.19, offsetZ);
  mkFrame(railGeoX, 0, -0.19, -offsetZ);
  mkFrame(railGeoZ, offsetX, -0.19, 0);
  mkFrame(railGeoZ, -offsetX, -0.19, 0);
  mkFrame(skirtGeo, 0, -0.44, 0);

  // Inner brass inlay strip separating tiles from frame
  const trimH = 0.032;
  const trimXGeo = new THREE.BoxGeometry(width + 0.22, trimH, 0.045);
  const trimZGeo = new THREE.BoxGeometry(0.045, trimH, height + 0.16);
  geosToDispose.push(trimXGeo, trimZGeo);
  const brassMeshes: THREE.Mesh[] = [];
  const mkBrass = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mats.brass);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = true;
    root.add(m);
    brassMeshes.push(m);
    return m;
  };
  mkBrass(trimXGeo, 0, 0.02, height / 2 + 0.085);
  mkBrass(trimXGeo, 0, 0.02, -(height / 2 + 0.085));
  mkBrass(trimZGeo, width / 2 + 0.085, 0.02, 0);
  mkBrass(trimZGeo, -(width / 2 + 0.085), 0.02, 0);

  // Burnished brass corner brackets
  const cornerGeo = new THREE.BoxGeometry(0.56, 0.46, 0.56);
  geosToDispose.push(cornerGeo);
  const cX = width / 2 + 0.5;
  const cZ = height / 2 + 0.5;
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const m = mkBrass(cornerGeo, sx * cX, -0.18, sz * cZ);
      m.castShadow = true;
    }
  }

  // Engraved rank/file coordinate rails (`a–l`, `1–12`)
  const filesTex = createCoordinateRailTexture([...fileLabels], mats.coordBg, mats.coordInk);
  const ranksTex = createCoordinateRailTexture([...rankLabels], mats.coordBg, mats.coordInk);
  texToDispose.push(filesTex, ranksTex);

  const fileRailGeo = new THREE.PlaneGeometry(width, 0.46);
  const rankRailGeo = new THREE.PlaneGeometry(height, 0.46);
  geosToDispose.push(fileRailGeo, rankRailGeo);
  const filesRailMat = new THREE.MeshStandardMaterial({
    map: filesTex,
    roughness: 0.48,
    metalness: 0.15,
  });
  const ranksRailMat = new THREE.MeshStandardMaterial({
    map: ranksTex,
    roughness: 0.48,
    metalness: 0.15,
  });
  matsToDispose.push(filesRailMat, ranksRailMat);

  const southRail = new THREE.Mesh(fileRailGeo, filesRailMat);
  southRail.rotation.x = -Math.PI / 2;
  southRail.position.set(0, 0.036, height / 2 + 0.38);
  root.add(southRail);

  const northRail = new THREE.Mesh(fileRailGeo, filesRailMat);
  northRail.rotation.x = -Math.PI / 2;
  northRail.position.set(0, 0.036, -(height / 2 + 0.38));
  root.add(northRail);

  const westRail = new THREE.Mesh(rankRailGeo, ranksRailMat);
  westRail.rotation.x = -Math.PI / 2;
  westRail.rotation.z = -Math.PI / 2;
  westRail.position.set(-(width / 2 + 0.38), 0.036, 0);
  root.add(westRail);

  const eastRail = new THREE.Mesh(rankRailGeo, ranksRailMat);
  eastRail.rotation.x = -Math.PI / 2;
  eastRail.rotation.z = -Math.PI / 2;
  eastRail.position.set(width / 2 + 0.38, 0.036, 0);
  root.add(eastRail);

  // ---------- Square Highlight Overlays ----------
  const hlPlaneGeo = new THREE.PlaneGeometry(0.95, 0.95);
  hlPlaneGeo.rotateX(-Math.PI / 2);
  const ringGeo = new THREE.RingGeometry(0.37, 0.46, 36);
  ringGeo.rotateX(-Math.PI / 2);
  const dotGeo = new THREE.CircleGeometry(0.145, 28);
  dotGeo.rotateX(-Math.PI / 2);
  const checkRingGeo = new THREE.RingGeometry(0.35, 0.47, 36);
  checkRingGeo.rotateX(-Math.PI / 2);
  geosToDispose.push(hlPlaneGeo, ringGeo, dotGeo, checkRingGeo);

  const matLastMove = new THREE.MeshBasicMaterial({
    color: 0xe6b655,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const matSelected = new THREE.MeshBasicMaterial({
    color: 0xf4c85c,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const matPremove = new THREE.MeshBasicMaterial({
    color: 0x4c78a8,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const matLegalDot = new THREE.MeshBasicMaterial({
    color: 0xe5be61,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const matLegalRing = new THREE.MeshBasicMaterial({
    color: 0xe5be61,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const matCheck = new THREE.MeshBasicMaterial({
    color: 0xd93838,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const matPeek = new THREE.MeshBasicMaterial({
    color: 0xd8a842,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const matSelectable = new THREE.MeshBasicMaterial({
    color: 0x99b8d4,
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });
  matsToDispose.push(
    matLastMove,
    matSelected,
    matPremove,
    matLegalDot,
    matLegalRing,
    matCheck,
    matPeek,
    matSelectable,
  );

  const overlayGroup = new THREE.Group();
  overlayGroup.position.y = 0.012;
  root.add(overlayGroup);

  const poolSize = Math.max(40, sqCount);
  const pooledLastMove: THREE.Mesh[] = [
    new THREE.Mesh(hlPlaneGeo, matLastMove),
    new THREE.Mesh(hlPlaneGeo, matLastMove),
  ];
  const pooledPremove: THREE.Mesh[] = [
    new THREE.Mesh(hlPlaneGeo, matPremove),
    new THREE.Mesh(hlPlaneGeo, matPremove),
  ];
  const pooledSelected = new THREE.Mesh(hlPlaneGeo, matSelected);
  const pooledCheck = new THREE.Mesh(checkRingGeo, matCheck);
  const pooledPeek = new THREE.Mesh(ringGeo, matPeek);
  const pooledDots: THREE.Mesh[] = Array.from({ length: poolSize }, () => new THREE.Mesh(dotGeo, matLegalDot));
  const pooledRings: THREE.Mesh[] = Array.from({ length: Math.max(24, Math.ceil(sqCount / 2)) }, () => new THREE.Mesh(ringGeo, matLegalRing));
  const pooledPickable: THREE.Mesh[] = Array.from({ length: Math.max(12, width) }, () => new THREE.Mesh(hlPlaneGeo, matSelectable));
  const pooledPostSecrets: THREE.Mesh[] = [
    new THREE.Mesh(ringGeo, matPeek),
    new THREE.Mesh(ringGeo, matPeek),
  ];

  for (const m of [
    ...pooledLastMove,
    ...pooledPremove,
    pooledSelected,
    pooledCheck,
    pooledPeek,
    ...pooledDots,
    ...pooledRings,
    ...pooledPickable,
    ...pooledPostSecrets,
  ]) {
    m.visible = false;
    overlayGroup.add(m);
  }

  const placeOn = (mesh: THREE.Mesh, sq: number | null, y = 0) => {
    if (sq === null || sq < 0 || sq >= sqCount) {
      mesh.visible = false;
      return;
    }
    const { x, z } = squareToWorldXZ(sq, dims);
    mesh.position.set(x, y, z);
    mesh.visible = true;
  };

  function updateHighlights(hl: Board3DHighlightState, timeSec: number): void {
    const lm0 = pooledLastMove[0];
    const lm1 = pooledLastMove[1];
    const pm0 = pooledPremove[0];
    const pm1 = pooledPremove[1];
    if (lm0 !== undefined) placeOn(lm0, hl.lastMoveFrom, 0.001);
    if (lm1 !== undefined) placeOn(lm1, hl.lastMoveTo, 0.001);
    if (pm0 !== undefined) placeOn(pm0, hl.premoveFrom, 0.002);
    if (pm1 !== undefined) placeOn(pm1, hl.premoveTo, 0.002);
    placeOn(pooledSelected, hl.selectedSquare, 0.003);
    placeOn(pooledPeek, hl.peekSquare, 0.006);

    if (hl.checkSquare !== null) {
      placeOn(pooledCheck, hl.checkSquare, 0.008);
      matCheck.opacity = 0.62 + 0.3 * Math.sin(timeSec * 5.2);
    } else {
      pooledCheck.visible = false;
    }

    let dotIdx = 0;
    let ringIdx = 0;
    for (const [sq, isCap] of hl.legalTargets.entries()) {
      if (isCap) {
        const rm = pooledRings[ringIdx++];
        if (rm !== undefined) placeOn(rm, sq, 0.007);
      } else {
        const dm = pooledDots[dotIdx++];
        if (dm !== undefined) placeOn(dm, sq, 0.007);
      }
    }
    for (let i = dotIdx; i < pooledDots.length; i++) {
      const m = pooledDots[i];
      if (m !== undefined) m.visible = false;
    }
    for (let i = ringIdx; i < pooledRings.length; i++) {
      const m = pooledRings[i];
      if (m !== undefined) m.visible = false;
    }

    let pickIdx = 0;
    for (const sq of hl.selectablePawnSquares) {
      const pm = pooledPickable[pickIdx++];
      if (pm !== undefined) placeOn(pm, sq, 0.004);
    }
    for (let i = pickIdx; i < pooledPickable.length; i++) {
      const m = pooledPickable[i];
      if (m !== undefined) m.visible = false;
    }

    let secIdx = 0;
    for (const sq of hl.postGameSecretSquares) {
      const sm = pooledPostSecrets[secIdx++];
      if (sm !== undefined) placeOn(sm, sq, 0.009);
    }
    for (let i = secIdx; i < pooledPostSecrets.length; i++) {
      const m = pooledPostSecrets[i];
      if (m !== undefined) m.visible = false;
    }
  }

  function applyMaterials(nextMats: MaterialLibrary): void {
    tableMesh.material = nextMats.table;
    groutMesh.material = nextMats.grout;
    for (const t of tileMeshes) {
      t.material = t.userData['isLight'] === true ? nextMats.lightTile : nextMats.darkTile;
    }
    for (const f of frameMeshes) {
      f.material = nextMats.frameWood;
    }
    for (const b of brassMeshes) {
      b.material = nextMats.brass;
    }
    const nextFiles = createCoordinateRailTexture([...fileLabels], nextMats.coordBg, nextMats.coordInk);
    const nextRanks = createCoordinateRailTexture([...rankLabels], nextMats.coordBg, nextMats.coordInk);
    filesRailMat.map?.dispose();
    ranksRailMat.map?.dispose();
    filesRailMat.map = nextFiles;
    ranksRailMat.map = nextRanks;
    filesRailMat.needsUpdate = true;
    ranksRailMat.needsUpdate = true;
    texToDispose.push(nextFiles, nextRanks);
  }

  return {
    dims,
    root,
    tileMeshes,
    updateHighlights,
    applyMaterials,
    dispose() {
      for (const g of geosToDispose) g.dispose();
      for (const m of matsToDispose) m.dispose();
      for (const t of texToDispose) t.dispose();
    },
  };
}
