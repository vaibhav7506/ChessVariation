import * as THREE from 'three';

export const PEDESTAL_TOP_Y = 0.112;
export const PEDESTAL_RADIUS = 0.415;

export interface PedestalGeometrySet {
  readonly plinth: THREE.BufferGeometry;
  readonly brassRim: THREE.BufferGeometry;
  readonly feltPad: THREE.BufferGeometry;
  dispose(): void;
}

/**
 * High-segment turned circular pedestal matching all reference renders:
 * dark mahogany/walnut outer plinth, inlaid burnished brass rim ring,
 * and recessed deep emerald velvet felt pad.
 */
export function createPedestalGeometries(): PedestalGeometrySet {
  const segs = 40;

  // Turned mahogany/walnut outer plinth (y = 0 .. 0.116)
  const plinthPts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.39, 0.0),
    new THREE.Vector2(0.415, 0.022),
    new THREE.Vector2(0.412, 0.052),
    new THREE.Vector2(0.388, 0.072),
    new THREE.Vector2(0.382, 0.092),
    new THREE.Vector2(0.365, 0.11),
    new THREE.Vector2(0.34, 0.11),
    new THREE.Vector2(0.33, 0.096),
    new THREE.Vector2(0.0, 0.096),
  ];
  const plinth = new THREE.LatheGeometry(plinthPts, segs);
  plinth.computeVertexNormals();

  // Inlaid burnished brass outer collar ring hugging the velvet pad rim
  const brassRim = new THREE.TorusGeometry(0.348, 0.0155, 16, segs);
  brassRim.rotateX(Math.PI / 2);
  brassRim.translate(0, 0.111, 0);

  // Recessed plush emerald green velvet felt cushion
  const feltPts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.095),
    new THREE.Vector2(0.342, 0.095),
    new THREE.Vector2(0.342, 0.116),
    new THREE.Vector2(0.326, 0.128),
    new THREE.Vector2(0.28, 0.132),
    new THREE.Vector2(0.0, 0.132),
  ];
  const feltPad = new THREE.LatheGeometry(feltPts, segs);
  feltPad.computeVertexNormals();

  return {
    plinth,
    brassRim,
    feltPad,
    dispose() {
      plinth.dispose();
      brassRim.dispose();
      feltPad.dispose();
    },
  };
}
