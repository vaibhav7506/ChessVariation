import * as THREE from 'three';
import type { Board3DThemeId } from '../types.js';
import type { ProceduralTexturePack } from './proceduralTextures.js';

export interface MaterialLibrary {
  readonly lightTile: THREE.MeshPhysicalMaterial;
  readonly darkTile: THREE.MeshPhysicalMaterial;
  readonly frameWood: THREE.MeshStandardMaterial;
  readonly grout: THREE.MeshStandardMaterial;
  readonly table: THREE.MeshStandardMaterial;
  readonly whitePiece: THREE.MeshPhysicalMaterial;
  readonly blackPiece: THREE.MeshPhysicalMaterial;
  readonly brass: THREE.MeshStandardMaterial;
  readonly pedestalWood: THREE.MeshStandardMaterial;
  readonly emeraldFelt: THREE.MeshStandardMaterial;
  readonly pearl: THREE.MeshPhysicalMaterial;
  readonly revealedGold: THREE.MeshStandardMaterial;
  readonly coordBg: string;
  readonly coordInk: string;
  dispose(): void;
}

export function createMaterialLibrary(
  themeId: Board3DThemeId,
  tex: ProceduralTexturePack,
): MaterialLibrary {
  let lightSet = tex.creamMarble;
  let darkSet = tex.emeraldMarble;
  let frameSet = tex.mahoganyWood;
  let groutColor = 0x16221c;
  let brassColor = 0xd6b15c;
  let coordBg = '#3b1c12';
  let coordInk = '#d9ba6a';
  let tableColor = 0x563826;

  if (themeId === 'walnut-ivory') {
    lightSet = tex.creamMarble;
    darkSet = tex.walnutWood;
    frameSet = tex.mahoganyWood;
    groutColor = 0x261a12;
    coordBg = '#3d1f14';
    coordInk = '#e3c882';
    tableColor = 0x593c2a;
  } else if (themeId === 'obsidian-brass') {
    lightSet = tex.slateStone;
    darkSet = tex.obsidianStone;
    frameSet = tex.ebonyWood;
    groutColor = 0x14171c;
    brassColor = 0xcfaa58;
    coordBg = '#14171c';
    coordInk = '#cfa955';
    tableColor = 0x22262e;
  }

  const lightTile = new THREE.MeshPhysicalMaterial({
    map: lightSet.map,
    bumpMap: lightSet.bumpMap,
    bumpScale: 0.008,
    roughnessMap: lightSet.roughnessMap,
    roughness: themeId === 'obsidian-brass' ? 0.58 : 0.44,
    metalness: 0.02,
    clearcoat: themeId === 'obsidian-brass' ? 0.14 : 0.32,
    clearcoatRoughness: 0.24,
  });

  const darkTile = new THREE.MeshPhysicalMaterial({
    map: darkSet.map,
    bumpMap: darkSet.bumpMap,
    bumpScale: 0.01,
    roughnessMap: darkSet.roughnessMap,
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.34,
    clearcoatRoughness: 0.22,
  });

  const frameWood = new THREE.MeshStandardMaterial({
    map: frameSet.map,
    bumpMap: frameSet.bumpMap,
    bumpScale: 0.016,
    roughnessMap: frameSet.roughnessMap,
    roughness: 0.55,
    metalness: 0.04,
  });

  const grout = new THREE.MeshStandardMaterial({
    color: groutColor,
    roughness: 0.85,
    metalness: 0.05,
  });

  const table = new THREE.MeshStandardMaterial({
    color: tableColor,
    map: tex.tableWood.map,
    bumpMap: tex.tableWood.bumpMap,
    bumpScale: 0.02,
    roughnessMap: tex.tableWood.roughnessMap,
    roughness: 0.68,
    metalness: 0.02,
  });

  // White — Royal Ivory Veined Marble matching pieces/*.png (rich warm veins, never blown out)
  const whitePiece = new THREE.MeshPhysicalMaterial({
    color: 0xe6dac4,
    map: tex.creamMarble.map,
    bumpMap: tex.creamMarble.bumpMap,
    bumpScale: 0.016,
    roughnessMap: tex.creamMarble.roughnessMap,
    roughness: 0.30,
    metalness: 0.02,
    clearcoat: 0.34,
    clearcoatRoughness: 0.22,
  });

  // Black — Satin Charcoal Ebony Wood matching pieces/*.png
  const blackPiece = new THREE.MeshPhysicalMaterial({
    color: 0x3b3f46,
    map: tex.ebonyWood.map,
    bumpMap: tex.ebonyWood.bumpMap,
    bumpScale: 0.012,
    roughnessMap: tex.ebonyWood.roughnessMap,
    roughness: 0.32,
    metalness: 0.05,
    clearcoat: 0.32,
    clearcoatRoughness: 0.24,
  });

  // Burnished Brass collars, rings, finials, bridle, cross, corner brackets
  const brass = new THREE.MeshStandardMaterial({
    color: themeId === 'obsidian-brass' ? 0xd2a94e : 0xcfa242,
    bumpMap: tex.brushedBrassBump,
    bumpScale: 0.008,
    roughnessMap: tex.brushedBrassRoughness,
    metalness: 0.92,
    roughness: 0.22,
  });

  // Pedestal base mahogany/walnut plinth
  const pedestalWood = new THREE.MeshStandardMaterial({
    map: tex.mahoganyWood.map,
    bumpMap: tex.mahoganyWood.bumpMap,
    bumpScale: 0.014,
    roughnessMap: tex.mahoganyWood.roughnessMap,
    roughness: 0.42,
    metalness: 0.05,
  });

  // Recessed deep emerald velvet felt pad (matches ALL reference renders!)
  const emeraldFelt = new THREE.MeshStandardMaterial({
    map: tex.emeraldFelt.map,
    bumpMap: tex.emeraldFelt.bumpMap,
    bumpScale: 0.02,
    roughnessMap: tex.emeraldFelt.roughnessMap,
    roughness: 0.92,
    metalness: 0.0,
  });

  // Gleaming pearl finials on the Sovereign revealed queen
  const pearl = new THREE.MeshPhysicalMaterial({
    color: 0xfffaf0,
    roughness: 0.14,
    metalness: 0.05,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    emissive: 0x3a2e18,
    emissiveIntensity: 0.18,
  });

  // Molten gold material used during Stage 3–4 reveal and cool-down
  const revealedGold = new THREE.MeshStandardMaterial({
    color: 0xf4c860,
    bumpMap: tex.brushedBrassBump,
    bumpScale: 0.008,
    roughnessMap: tex.brushedBrassRoughness,
    metalness: 0.94,
    roughness: 0.2,
    emissive: 0xffa820,
    emissiveIntensity: 0.0,
  });

  const all: THREE.Material[] = [
    lightTile,
    darkTile,
    frameWood,
    grout,
    table,
    whitePiece,
    blackPiece,
    brass,
    pedestalWood,
    emeraldFelt,
    pearl,
    revealedGold,
  ];

  return {
    lightTile,
    darkTile,
    frameWood,
    grout,
    table,
    whitePiece,
    blackPiece,
    brass,
    pedestalWood,
    emeraldFelt,
    pearl,
    revealedGold,
    coordBg,
    coordInk,
    dispose() {
      for (const m of all) {
        m.dispose();
      }
    },
  };
}
