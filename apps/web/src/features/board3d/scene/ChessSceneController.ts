import {
  algebraicToSquare,
  DEFAULT_BOARD_DIMS,
  fileOf,
  rankOf,
  squareCountOf,
  type BoardDims,
  type Color,
  type Piece,
  type PieceId,
  type RevealEvent,
  type Square,
} from '@hidden-queen/engine';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { buildBoard3D, squareToWorldXZ, type Board3DAssembly } from '../geometry/boardBuilder.js';
import {
  buildPieceGroup,
  createPieceGeometryCache,
  type PieceGeometryCache,
} from '../geometry/pieceGeometries.js';
import { createMaterialLibrary, type MaterialLibrary } from '../materials/materialLibrary.js';
import {
  createProceduralTexturePack,
  type ProceduralTexturePack,
} from '../materials/proceduralTextures.js';
import type { Board3DSceneState, Board3DThemeId } from '../types.js';
import { startRevealVfx, type ActiveRevealHandle } from '../vfx/revealController.js';
import { shouldEnableBloom } from '../webglSupport.js';

interface LivePieceEntry {
  readonly id: PieceId;
  role: Piece['role'];
  readonly color: Color;
  revealedQueen: boolean;
  square: Square;
  group: THREE.Group;
  slide: {
    readonly fromX: number;
    readonly fromZ: number;
    readonly toX: number;
    readonly toZ: number;
    readonly startMs: number;
    readonly durationMs: number;
  } | null;
}

export interface ChessSceneCallbacks {
  readonly onSquareClick: (sq: Square) => void;
  readonly onDragMove: (from: Square, to: Square) => void;
  readonly onContextLost?: () => void;
}

const SLIDE_DURATION_MS = 165;
const ORBIT_DURATION_MS = 450;

export interface PendingDragDrop {
  readonly pieceId: PieceId;
  readonly from: Square;
  readonly to: Square;
  readonly atMs: number;
}

/**
 * Pure helper deciding whether a piece moving `from -> to` in `syncState`
 * matches a just-completed drag-and-drop and should be placed directly
 * without snapping back or playing the slide animation.
 */
export function matchesPendingDragDrop(
  pending: PendingDragDrop | null,
  pieceId: PieceId,
  from: Square,
  to: Square,
): boolean {
  return (
    pending !== null &&
    pending.pieceId === pieceId &&
    pending.from === from &&
    pending.to === to
  );
}

/**
 * Pure Three.js real-time 3D chess board controller.
 * - Uses `RoomEnvironment` + `PMREMGenerator` (zero external HDRI/image fetches).
 * - Uses selective `UnrealBloomPass` (threshold >= 1.05) when GPU supports it.
 * - Runs on demand: pauses `requestAnimationFrame` completely when idle.
 * - Disposes every geometry, material, texture, render target, and WebGL context.
 */
export class ChessSceneController {
  private readonly container: HTMLElement;
  private readonly callbacks: ChessSceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly bloomEnabled: boolean;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private readonly tex: ProceduralTexturePack;
  private mats: MaterialLibrary;
  private readonly pieceGeos: PieceGeometryCache;
  private boardAssembly: Board3DAssembly;
  private currentDims: BoardDims = DEFAULT_BOARD_DIMS;
  private readonly pieceLayer = new THREE.Group();
  private readonly piecesById = new Map<PieceId, LivePieceEntry>();

  private currentTheme: Board3DThemeId;
  private currentState: Board3DSceneState | null = null;
  private lastRevealKey: string | null = null;
  private lastReplayTrigger = 0;
  private activeReveal: ActiveRevealHandle | null = null;

  // Camera orbit animation state (high playable 3D angle so pieces never obscure squares behind them)
  private camAzimuth = 0;
  private camTargetAzimuth = 0;
  private camPitch = THREE.MathUtils.degToRad(58);
  private camTargetPitch = THREE.MathUtils.degToRad(58);
  private camRadius = 20.0;
  private camTargetRadius = 20.0;
  private camAnimStartMs = 0;
  private camFromAzimuth = 0;
  private camFromPitch = THREE.MathUtils.degToRad(58);
  private camFromRadius = 20.0;
  private camAnimating = false;

  // Pointer interaction (raycast hover, click, drag on Y=0 plane)
  private readonly raycaster = new THREE.Raycaster();
  private readonly boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly pointerNdc = new THREE.Vector2();
  private dragPiece: {
    readonly id: PieceId;
    readonly fromSq: Square;
    readonly startX: number;
    readonly startY: number;
    moved: boolean;
  } | null = null;
  private pendingDragDrop: PendingDragDrop | null = null;

  private rafId: number | null = null;
  private resizeObserver: ResizeObserver;
  private onRenderCallback: (() => void) | null = null;
  private disposed = false;

  public constructor(
    container: HTMLElement,
    initialTheme: Board3DThemeId,
    callbacks: ChessSceneCallbacks,
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.currentTheme = initialTheme;

    const width = Math.max(240, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.className = 'board3d-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.getBackdropColor(initialTheme));
    this.scene.fog = new THREE.FogExp2(this.getBackdropColor(initialTheme), 0.022);

    this.camera = new THREE.PerspectiveCamera(30, width / height, 0.5, 70);
    this.applyCameraPose();

    // Procedural RoomEnvironment reflections (zero external HDRI)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this.envRT = this.pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.55;
    roomEnv.dispose();

    // Studio three-point lighting balanced to avoid specular blowout on marble & brass
    const hemi = new THREE.HemisphereLight(0xeae0d0, 0x1b1e24, 0.36);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffeed6, 1.38);
    key.position.set(6.5, 11.5, 7.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 28;
    const d = 6.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.025;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xb2cae8, 0.44);
    fill.position.set(-7.5, 6.0, -4.0);
    this.scene.add(fill);

    // Subtle warm back-rim light so Black Ebony pieces keep crisp silhouettes
    const rim = new THREE.DirectionalLight(0xffd7a0, 0.68);
    rim.position.set(-3.0, 5.5, -8.5);
    this.scene.add(rim);

    // Materials & cached geometries
    this.tex = createProceduralTexturePack();
    this.mats = createMaterialLibrary(initialTheme, this.tex);
    this.pieceGeos = createPieceGeometryCache();
    this.boardAssembly = buildBoard3D(this.mats);
    this.scene.add(this.boardAssembly.root);
    this.scene.add(this.pieceLayer);

    // Selective bloom (enabled ONLY during an active reveal VFX) + OutputPass
    // so ACESFilmicToneMapping and sRGB conversion always apply accurately.
    const gl = this.renderer.getContext();
    this.bloomEnabled = shouldEnableBloom(gl);
    if (this.bloomEnabled) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.composer.setSize(width, height);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.14, // subtle reveal-only strength
        0.24, // tight radius
        1.75, // high threshold so tiles, ivory, and brass corners never bloom
      );
      this.bloomPass.enabled = false;
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    // Bind pointer listeners
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);

    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(container);
    this.renderFrame();
  }

  private getBackdropColor(theme: Board3DThemeId): number {
    if (theme === 'obsidian-brass') return 0x0f1217;
    if (theme === 'walnut-ivory') return 0x1e1612;
    return 0x171310;
  }

  private handleContextLost = (event: Event) => {
    event.preventDefault();
    this.stopLoop();
    this.callbacks.onContextLost?.();
  };

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(240, this.container.clientWidth);
    const height = Math.max(240, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer !== null) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass !== null) {
      this.bloomPass.setSize(width, height);
    }
    this.renderFrame();
  }

  private applyCameraPose(): void {
    const r = this.camRadius;
    const y = Math.sin(this.camPitch) * r;
    const horiz = Math.cos(this.camPitch) * r;
    const x = Math.sin(this.camAzimuth) * horiz;
    const z = Math.cos(this.camAzimuth) * horiz;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0, 0);
  }

  private kickCameraTransition(
    nextAzimuth: number,
    nextPitch: number,
    nextRadius: number,
    instant: boolean,
  ): void {
    if (instant) {
      this.camAzimuth = nextAzimuth;
      this.camTargetAzimuth = nextAzimuth;
      this.camPitch = nextPitch;
      this.camTargetPitch = nextPitch;
      this.camRadius = nextRadius;
      this.camTargetRadius = nextRadius;
      this.camAnimating = false;
      this.applyCameraPose();
      return;
    }
    if (
      Math.abs(nextAzimuth - this.camTargetAzimuth) < 0.001 &&
      Math.abs(nextPitch - this.camTargetPitch) < 0.001 &&
      Math.abs(nextRadius - this.camTargetRadius) < 0.001
    ) {
      return;
    }
    this.camFromAzimuth = this.camAzimuth;
    this.camFromPitch = this.camPitch;
    this.camFromRadius = this.camRadius;
    this.camTargetAzimuth = nextAzimuth;
    this.camTargetPitch = nextPitch;
    this.camTargetRadius = nextRadius;
    this.camAnimStartMs = performance.now();
    this.camAnimating = true;
    this.ensureLoop();
  }

  private switchTheme(themeId: Board3DThemeId): void {
    if (themeId === this.currentTheme) return;
    this.currentTheme = themeId;
    const prevMats = this.mats;
    this.mats = createMaterialLibrary(themeId, this.tex);
    this.boardAssembly.applyMaterials(this.mats);
    const bg = new THREE.Color(this.getBackdropColor(themeId));
    this.scene.background = bg;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(bg);
    }

    // Rebuild pieces against new theme materials
    for (const entry of this.piecesById.values()) {
      const pos = entry.group.position.clone();
      this.pieceLayer.remove(entry.group);
      entry.group = buildPieceGroup(
        entry.role,
        entry.color,
        this.pieceGeos,
        this.mats,
        entry.revealedQueen,
      );
      entry.group.position.copy(pos);
      this.pieceLayer.add(entry.group);
    }
    prevMats.dispose();
  }

  private triggerReveal(ev: RevealEvent, reducedMotion: boolean, isCapture: boolean): void {
    if (this.activeReveal !== null) {
      this.activeReveal.dispose();
      this.activeReveal = null;
    }
    const targetEntry = this.piecesById.get(ev.pieceId) ?? null;
    this.activeReveal = startRevealVfx({
      scene: this.scene,
      square: ev.square,
      color: ev.color,
      isCapture,
      reducedMotion,
      geos: this.pieceGeos,
      mats: this.mats,
      tex: this.tex,
      targetQueenGroup: isCapture ? null : (targetEntry?.group ?? null),
      onComplete: () => {
        this.ensureLoop();
      },
    });
    this.ensureLoop();
  }

  public syncState(state: Board3DSceneState): void {
    if (this.disposed) return;

    this.switchTheme(state.themeId);

    const nextDims = state.dims ?? DEFAULT_BOARD_DIMS;
    if (nextDims.width !== this.currentDims.width || nextDims.height !== this.currentDims.height) {
      this.scene.remove(this.boardAssembly.root);
      this.boardAssembly.dispose();
      this.currentDims = nextDims;
      this.boardAssembly = buildBoard3D(this.mats, nextDims);
      this.scene.add(this.boardAssembly.root);
      for (const entry of this.piecesById.values()) {
        this.pieceLayer.remove(entry.group);
      }
      this.piecesById.clear();
    }

    const maxDim = Math.max(nextDims.width, nextDims.height);
    const scale =
      maxDim === 8 ? 1 : maxDim > 8 ? (maxDim / 8) * 1.07 : (maxDim + 2.6) / 10.6;
    const targetAz = state.flipped ? Math.PI : 0;
    const targetPitch =
      state.cameraMode === 'top-down'
        ? THREE.MathUtils.degToRad(84)
        : THREE.MathUtils.degToRad(58);
    const targetRadius = (state.cameraMode === 'top-down' ? 19.6 : 20.0) * scale;
    this.kickCameraTransition(targetAz, targetPitch, targetRadius, state.reducedMotion);

    const nowMs = performance.now();
    const seenIds = new Set<PieceId>();
    const sqCount = squareCountOf(nextDims);

    for (let sq = 0; sq < sqCount; sq++) {
      const p = state.board[sq];
      if (p === null || p === undefined) continue;
      seenIds.add(p.id);
      const isRevQueen =
        p.role === 'q' && state.highlights.revealedQueenIds.has(p.id);
      const existing = this.piecesById.get(p.id);
      const targetPos = squareToWorldXZ(sq, nextDims);

      if (existing === undefined) {
        const group = buildPieceGroup(p.role, p.color, this.pieceGeos, this.mats, isRevQueen);
        group.position.set(targetPos.x, 0, targetPos.z);
        this.pieceLayer.add(group);
        this.piecesById.set(p.id, {
          id: p.id,
          role: p.role,
          color: p.color,
          revealedQueen: isRevQueen,
          square: sq,
          group,
          slide: null,
        });
      } else {
        const roleChanged = existing.role !== p.role || existing.revealedQueen !== isRevQueen;
        if (roleChanged) {
          const prevPos = existing.group.position.clone();
          this.pieceLayer.remove(existing.group);
          existing.role = p.role;
          existing.revealedQueen = isRevQueen;
          existing.group = buildPieceGroup(p.role, p.color, this.pieceGeos, this.mats, isRevQueen);
          existing.group.position.copy(prevPos);
          this.pieceLayer.add(existing.group);
        }
        if (existing.square !== sq) {
          const skipSlide = matchesPendingDragDrop(
            this.pendingDragDrop,
            p.id,
            existing.square,
            sq,
          );
          const fromPos = squareToWorldXZ(existing.square, nextDims);
          existing.square = sq;
          if (skipSlide) {
            this.pendingDragDrop = null;
            existing.slide = null;
            existing.group.position.set(targetPos.x, 0, targetPos.z);
            existing.group.rotation.x = 0;
          } else if (!state.reducedMotion) {
            existing.slide = {
              fromX: fromPos.x,
              fromZ: fromPos.z,
              toX: targetPos.x,
              toZ: targetPos.z,
              startMs: nowMs,
              durationMs: SLIDE_DURATION_MS,
            };
          } else {
            existing.slide = null;
            existing.group.position.set(targetPos.x, 0, targetPos.z);
          }
        }
      }
    }

    // If a dragged move was rejected, illegal, or queued as a premove, snap
    // the piece cleanly back to its real board square.
    if (this.pendingDragDrop !== null) {
      const pending = this.pendingDragDrop;
      this.pendingDragDrop = null;
      const pendingEntry = this.piecesById.get(pending.pieceId);
      if (pendingEntry !== undefined) {
        const home = squareToWorldXZ(pendingEntry.square, nextDims);
        pendingEntry.slide = null;
        pendingEntry.group.position.set(home.x, 0, home.z);
        pendingEntry.group.rotation.x = 0;
      }
    }

    // Remove captured/absent pieces
    for (const [id, entry] of this.piecesById.entries()) {
      if (!seenIds.has(id)) {
        this.pieceLayer.remove(entry.group);
        this.piecesById.delete(id);
      }
    }

    // Fire reveal VFX once per new reveal event (never on silent state re-renders)
    const rev = state.latestRevealEvent;
    if (rev !== null) {
      const key = `${rev.ply}:${rev.pieceId}:${rev.reason}:${rev.square}`;
      if (this.currentState !== null && key !== this.lastRevealKey) {
        this.lastRevealKey = key;
        this.triggerReveal(rev, state.reducedMotion, rev.reason === 'captured');
      } else if (this.lastRevealKey === null) {
        this.lastRevealKey = key;
      }
    }

    // Manual "Replay reveal" showcase trigger (e.g. review screen)
    if (state.replayTrigger !== this.lastReplayTrigger) {
      this.lastReplayTrigger = state.replayTrigger;
      if (rev !== null) {
        this.triggerReveal(rev, state.reducedMotion, rev.reason === 'captured');
      } else {
        // Fallback: replay a reveal demonstration on the first queen/pawn on board
        const fallback = Array.from(this.piecesById.values()).find((e) => e.role === 'q')
          ?? Array.from(this.piecesById.values())[0];
        if (fallback !== undefined) {
          this.triggerReveal(
            {
              ply: 0,
              color: fallback.color,
              pieceId: fallback.id,
              square: fallback.square,
              reason: 'queen-move',
            },
            state.reducedMotion,
            false,
          );
        }
      }
    }

    this.currentState = state;
    this.boardAssembly.updateHighlights(state.highlights, nowMs / 1000);
    this.ensureLoop();
  }

  private getSquareFromPointer(event: PointerEvent): { square: Square | null; planePoint: THREE.Vector3 | null } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { square: null, planePoint: null };
    }
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.boardPlane, hit)) {
      return { square: null, planePoint: null };
    }
    const { width, height } = this.currentDims;
    const file = Math.floor(hit.x + width / 2);
    const rank = Math.floor(height / 2 - hit.z);
    if (file < 0 || file >= width || rank < 0 || rank >= height) {
      return { square: null, planePoint: hit };
    }
    return { square: rank * width + file, planePoint: hit };
  }

  private handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.disposed || this.currentState === null) return;
    const { square } = this.getSquareFromPointer(event);
    if (square === null) return;
    const piece = this.currentState.board[square];
    if (piece !== null && piece !== undefined) {
      this.dragPiece = {
        id: piece.id,
        fromSq: square,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
      };
    } else {
      this.callbacks.onSquareClick(square);
    }
  };

  private handlePointerMove = (event: PointerEvent) => {
    if (this.dragPiece === null || this.disposed) return;
    const dist = Math.hypot(event.clientX - this.dragPiece.startX, event.clientY - this.dragPiece.startY);
    if (dist >= 6) {
      this.dragPiece.moved = true;
    }
    if (this.dragPiece.moved) {
      const entry = this.piecesById.get(this.dragPiece.id);
      const { planePoint } = this.getSquareFromPointer(event);
      if (entry !== undefined && planePoint !== null) {
        entry.slide = null;
        const limX = this.currentDims.width / 2 + 0.1;
        const limZ = this.currentDims.height / 2 + 0.1;
        entry.group.position.set(
          THREE.MathUtils.clamp(planePoint.x, -limX, limX),
          0.34,
          THREE.MathUtils.clamp(planePoint.z, -limZ, limZ),
        );
        entry.group.rotation.x = 0.08;
        this.ensureLoop();
      }
    }
  };

  private handlePointerUp = (event: PointerEvent) => {
    if (this.dragPiece === null || this.disposed) return;
    const active = this.dragPiece;
    this.dragPiece = null;
    const entry = this.piecesById.get(active.id);
    const { square } = this.getSquareFromPointer(event);
    if (active.moved && square !== null && square !== active.fromSq) {
      // Place the piece directly on the drop square (no snap-back + re-slide).
      // syncState() or tick() restores `home` if the move is illegal/rejected.
      if (entry !== undefined) {
        const dropPos = squareToWorldXZ(square, this.currentDims);
        entry.slide = null;
        entry.group.position.set(dropPos.x, 0, dropPos.z);
        entry.group.rotation.x = 0;
      }
      this.pendingDragDrop = {
        pieceId: active.id,
        from: active.fromSq,
        to: square,
        atMs: performance.now(),
      };
      this.callbacks.onDragMove(active.fromSq, square);
    } else {
      if (entry !== undefined) {
        const home = squareToWorldXZ(entry.square, this.currentDims);
        entry.group.position.set(home.x, 0, home.z);
        entry.group.rotation.x = 0;
      }
      this.callbacks.onSquareClick(active.fromSq);
    }
    this.ensureLoop();
  };

  private ensureLoop(): void {
    if (this.disposed || this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private tick = (nowMs: number): void => {
    this.rafId = null;
    if (this.disposed) return;
    let needsNext = false;

    // 1. Damped camera orbit / perspective transition
    if (this.camAnimating) {
      const t = Math.min(1, (nowMs - this.camAnimStartMs) / ORBIT_DURATION_MS);
      const e = 1 - Math.pow(1 - t, 3);
      this.camAzimuth = THREE.MathUtils.lerp(this.camFromAzimuth, this.camTargetAzimuth, e);
      this.camPitch = THREE.MathUtils.lerp(this.camFromPitch, this.camTargetPitch, e);
      this.camRadius = THREE.MathUtils.lerp(this.camFromRadius, this.camTargetRadius, e);
      this.applyCameraPose();
      if (t < 1) needsNext = true;
      else this.camAnimating = false;
    }

    // 2. Parabolic piece glide & smooth selected-piece lift (+0.32 units)
    const selSq = this.currentState?.highlights.selectedSquare ?? null;
    if (this.pendingDragDrop !== null) {
      if (nowMs - this.pendingDragDrop.atMs > 80) {
        const dropped = this.pendingDragDrop;
        this.pendingDragDrop = null;
        const droppedEntry = this.piecesById.get(dropped.pieceId);
        if (droppedEntry !== undefined) {
          const home = squareToWorldXZ(droppedEntry.square, this.currentDims);
          droppedEntry.slide = null;
          droppedEntry.group.position.set(home.x, 0, home.z);
          droppedEntry.group.rotation.x = 0;
        }
      } else {
        needsNext = true;
      }
    }
    for (const entry of this.piecesById.values()) {
      if (this.dragPiece !== null && this.dragPiece.id === entry.id && this.dragPiece.moved) {
        needsNext = true;
        continue;
      }
      if (this.pendingDragDrop !== null && this.pendingDragDrop.pieceId === entry.id) {
        continue;
      }
      if (entry.slide !== null) {
        const t = Math.min(1, (nowMs - entry.slide.startMs) / entry.slide.durationMs);
        const e = 1 - Math.pow(1 - t, 3);
        const x = THREE.MathUtils.lerp(entry.slide.fromX, entry.slide.toX, e);
        const z = THREE.MathUtils.lerp(entry.slide.fromZ, entry.slide.toZ, e);
        const arc = Math.sin(t * Math.PI) * 0.42;
        entry.group.position.set(x, arc, z);
        if (t < 1) needsNext = true;
        else entry.slide = null;
      } else {
        const targetY = selSq === entry.square && !(this.currentState?.reducedMotion ?? false) ? 0.32 : 0;
        if (Math.abs(entry.group.position.y - targetY) > 0.004) {
          entry.group.position.y = THREE.MathUtils.lerp(entry.group.position.y, targetY, 0.25);
          needsNext = true;
        } else {
          entry.group.position.y = targetY;
        }
        const targetTilt = selSq === entry.square && !(this.currentState?.reducedMotion ?? false) ? 0.05 : 0;
        entry.group.rotation.x = THREE.MathUtils.lerp(entry.group.rotation.x, targetTilt, 0.22);
      }
    }

    // 3. Check-square crimson ring pulse (stops automatically when not in check)
    if (this.currentState !== null) {
      this.boardAssembly.updateHighlights(this.currentState.highlights, nowMs / 1000);
      if (this.currentState.highlights.checkSquare !== null && !this.currentState.reducedMotion) {
        needsNext = true;
      }
    }

    // 4. Active 5-stage volumetric golden reveal VFX
    if (this.activeReveal !== null) {
      this.activeReveal.update(performance.now());
      if (this.activeReveal.isDone()) {
        this.activeReveal.dispose();
        this.activeReveal = null;
      } else {
        needsNext = true;
      }
    }

    this.renderFrame();
    if (needsNext) {
      this.ensureLoop();
    }
  };

  public setOnRender(callback: (() => void) | null): void {
    this.onRenderCallback = callback;
    if (callback !== null) {
      callback();
    }
  }

  public getViewportSize(): { readonly width: number; readonly height: number } {
    return {
      width: Math.max(240, this.container.clientWidth),
      height: Math.max(240, this.container.clientHeight),
    };
  }

  /** Projects a 3D square center into canvas pixel coordinates for crisp SVG overlays. */
  public projectSquareToPx(
    square: Square,
    yOffset = 0.08,
  ): { readonly x: number; readonly y: number } | null {
    if (this.disposed || square < 0 || square >= squareCountOf(this.currentDims)) {
      return null;
    }
    const { x, z } = squareToWorldXZ(square, this.currentDims);
    const v = new THREE.Vector3(x, yOffset, z);
    v.project(this.camera);
    if (v.z < -1 || v.z > 1) {
      return null;
    }
    const { width, height } = this.getViewportSize();
    return {
      x: (v.x * 0.5 + 0.5) * width,
      y: (-v.y * 0.5 + 0.5) * height,
    };
  }

  private renderFrame(): void {
    if (this.composer !== null && this.bloomEnabled) {
      if (this.bloomPass !== null) {
        this.bloomPass.enabled = this.activeReveal !== null;
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.onRenderCallback?.();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.handlePointerDown);
    el.removeEventListener('webglcontextlost', this.handleContextLost);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);

    if (this.activeReveal !== null) {
      this.activeReveal.dispose();
      this.activeReveal = null;
    }
    this.boardAssembly.dispose();
    this.pieceGeos.dispose();
    this.mats.dispose();
    this.tex.dispose();
    this.envRT.dispose();
    this.pmrem.dispose();
    if (this.composer !== null) {
      this.composer.dispose();
    }
    this.renderer.dispose();
    if (el.parentElement === this.container) {
      this.container.removeChild(el);
    }
  }
}

export { algebraicToSquare, fileOf, rankOf };
