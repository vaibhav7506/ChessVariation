import { fileOf, rankOf } from '@hidden-queen/engine';
import * as THREE from 'three';
import type { MaterialLibrary } from '../materials/materialLibrary.js';
import { createCoordinateRailTexture } from '../materials/proceduralTextures.js';
import type { Board3DHighlightState } from '../types.js';

export const TILE_SIZE = 1.0;
export const BOARD_HALF = 4 * TILE_SIZE;

/** Converts square index (0=a1..63=h8) to world XZ center on the 3D board. */
export function squareToWorldXZ(square: number): { x: number; z: number } {
  const file = fileOf(square);
  const rank = rankOf(square);
  return {
    x: -3.5 + file,
    z: 3.5 - rank,
  };
}

export interface Board3DAssembly {
  readonly root: THREE.Group;
  readonly tileMeshes: THREE.Mesh[];
  readonly updateHighlights: (highlights: Board3DHighlightState, timeSec: number) => void;
  readonly applyMaterials: (mats: MaterialLibrary) => void;
  dispose(): void;
}

export function buildBoard3D(mats: MaterialLibrary): Board3DAssembly {
  const root = new THREE.Group();
  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];
  const texToDispose: THREE.Texture[] = [];

  // Subtle dark table surface beneath the board
  const tableGeo = new THREE.PlaneGeometry(34, 34);
  tableGeo.rotateX(-Math.PI / 2);
  geosToDispose.push(tableGeo);
  const tableMesh = new THREE.Mesh(tableGeo, mats.table);
  tableMesh.position.y = -0.52;
  tableMesh.receiveShadow = true;
  root.add(tableMesh);

  // Recessed grout bed sitting just below raised tiles
  const groutGeo = new THREE.BoxGeometry(8.18, 0.42, 8.18);
  geosToDispose.push(groutGeo);
  const groutMesh = new THREE.Mesh(groutGeo, mats.grout);
  groutMesh.position.y = -0.26;
  groutMesh.receiveShadow = true;
  root.add(groutMesh);

  // Individual raised beveled tiles (64 squares with subtle 0.028 grout seams)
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
  for (let sq = 0; sq < 64; sq++) {
    const file = fileOf(sq);
    const rank = rankOf(sq);
    const isLight = (file + rank) % 2 === 1;
    const mesh = new THREE.Mesh(tileGeo, isLight ? mats.lightTile : mats.darkTile);
    const { x, z } = squareToWorldXZ(sq);
    mesh.position.set(x, -0.012, z);
    mesh.receiveShadow = true;
    mesh.userData['square'] = sq;
    mesh.userData['isLight'] = isLight;
    root.add(mesh);
    tileMeshes.push(mesh);
  }

  // Deep beveled outer mahogany/walnut frame (4 rails + stepped skirt)
  const frameOuter = 9.42;
  const railW = (frameOuter - 8.1) / 2; // 0.66
  const railGeoX = new THREE.BoxGeometry(frameOuter, 0.44, railW);
  const railGeoZ = new THREE.BoxGeometry(railW, 0.44, 8.1);
  const skirtGeo = new THREE.BoxGeometry(frameOuter + 0.36, 0.16, frameOuter + 0.36);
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
  mkFrame(railGeoX, 0, -0.19, 4.05 + railW / 2);
  mkFrame(railGeoX, 0, -0.19, -(4.05 + railW / 2));
  mkFrame(railGeoZ, 4.05 + railW / 2, -0.19, 0);
  mkFrame(railGeoZ, -(4.05 + railW / 2), -0.19, 0);
  mkFrame(skirtGeo, 0, -0.44, 0);

  // Inner brass inlay strip separating tiles from frame
  const trimH = 0.032;
  const trimXGeo = new THREE.BoxGeometry(8.22, trimH, 0.045);
  const trimZGeo = new THREE.BoxGeometry(0.045, trimH, 8.16);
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
  mkBrass(trimXGeo, 0, 0.02, 4.085);
  mkBrass(trimXGeo, 0, 0.02, -4.085);
  mkBrass(trimZGeo, 4.085, 0.02, 0);
  mkBrass(trimZGeo, -4.085, 0.02, 0);

  // Burnished brass corner brackets
  const cornerGeo = new THREE.BoxGeometry(0.56, 0.46, 0.56);
  geosToDispose.push(cornerGeo);
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const m = mkBrass(cornerGeo, sx * 4.5, -0.18, sz * 4.5);
      m.castShadow = true;
    }
  }

  // Engraved rank/file coordinate rails (`a–h`, `1–8`)
  const filesTex = createCoordinateRailTexture(
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    mats.coordBg,
    mats.coordInk,
  );
  const ranksTex = createCoordinateRailTexture(
    ['8', '7', '6', '5', '4', '3', '2', '1'],
    mats.coordBg,
    mats.coordInk,
  );
  texToDispose.push(filesTex, ranksTex);

  const railLabelGeo = new THREE.PlaneGeometry(8.0, 0.46);
  geosToDispose.push(railLabelGeo);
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

  const southRail = new THREE.Mesh(railLabelGeo, filesRailMat);
  southRail.rotation.x = -Math.PI / 2;
  southRail.position.set(0, 0.036, 4.38);
  root.add(southRail);

  const northRail = new THREE.Mesh(railLabelGeo, filesRailMat);
  northRail.rotation.x = -Math.PI / 2;
  northRail.position.set(0, 0.036, -4.38);
  root.add(northRail);

  const westRail = new THREE.Mesh(railLabelGeo, ranksRailMat);
  westRail.rotation.x = -Math.PI / 2;
  westRail.rotation.z = -Math.PI / 2;
  westRail.position.set(-4.38, 0.036, 0);
  root.add(westRail);

  const eastRail = new THREE.Mesh(railLabelGeo, ranksRailMat);
  eastRail.rotation.x = -Math.PI / 2;
  eastRail.rotation.z = -Math.PI / 2;
  eastRail.position.set(4.38, 0.036, 0);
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
  const frameBorderGeo = new THREE.RingGeometry(0.41, 0.475, 4);
  frameBorderGeo.rotateX(-Math.PI / 2);
  frameBorderGeo.rotateY(Math.PI / 4);
  geosToDispose.push(hlPlaneGeo, ringGeo, dotGeo, checkRingGeo, frameBorderGeo);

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
  const pooledDots: THREE.Mesh[] = Array.from({ length: 32 }, () => new THREE.Mesh(dotGeo, matLegalDot));
  const pooledRings: THREE.Mesh[] = Array.from({ length: 16 }, () => new THREE.Mesh(ringGeo, matLegalRing));
  const pooledPickable: THREE.Mesh[] = Array.from({ length: 8 }, () => new THREE.Mesh(hlPlaneGeo, matSelectable));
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
    if (sq === null || sq < 0 || sq > 63) {
      mesh.visible = false;
      return;
    }
    const { x, z } = squareToWorldXZ(sq);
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
    const nextFiles = createCoordinateRailTexture(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
      nextMats.coordBg,
      nextMats.coordInk,
    );
    // Keep unused variable referenced cleanly (brassColor used inside brass mat)
    const nextRanks = createCoordinateRailTexture(
      ['8', '7', '6', '5', '4', '3', '2', '1'],
      nextMats.coordBg,
      nextMats.coordInk,
    );
    filesRailMat.map?.dispose();
    ranksRailMat.map?.dispose();
    filesRailMat.map = nextFiles;
    ranksRailMat.map = nextRanks;
    filesRailMat.needsUpdate = true;
    ranksRailMat.needsUpdate = true;
    texToDispose.push(nextFiles, nextRanks);
  }

  return {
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
