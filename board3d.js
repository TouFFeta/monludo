/* ==========================================================================
   monludo — True 3D Ludo Board Engine (Three.js / WebGL)
   --------------------------------------------------------------------------
   Visual direction: Clubhouse Games modern matte/satin toy tabletop
   Palette: Ivoire Studio V2 (#F7F4EE, #E8E0D1, #E55342, #3FA65B, #3B74C4, #EAB12D)

   Strict decoupling:
   - Reads read-only game state snapshots from script.js / shared/constants.js
   - Never mutates gameState or enforces rules
   - Calls onSelectToken(color, tokenIndex) via THREE.Raycaster on pointerdown
   - Supports adaptive cameras:
       * '3d'  : ~51° angled perspective (Solo / Online / 1v1 Ranked)
       * 'top' : flat low-FOV near-orthographic top-down (Table Mode / Vue dessus)
   - Exposes window.LudoBoard3D
   - Clean fallback when WebGL is unavailable (HTML #ludoBoard stays visible)
   ========================================================================== */

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  getSkin3D,
  getSkinAnimProfile,
  getTrailProfile,
  buildHomePathTileTex,
  PLAYER_VIBRANT_HEX,
  PLAYER_PAWN_HEX,
  PLAYER_SOFT_HEX,
  PLAYER_DEEP_HEX
} from "./skins3d.js?v=4";

/* --------------------------------------------------------------------------
   Constants & Color Palette (Vibrant Ivoire Studio V2)
   -------------------------------------------------------------------------- */
const COLORS = {
  bg: 0xf7f4ee,
  ivoryFrame: 0xefe7d8,
  ivoryEdge: 0xc8ba9f,
  ivorySurface: 0xcec3af,   // crisp visible carved groove between tiles
  ivoryTile: 0xfcf9f3,
  ivoryTileAlt: 0xf4eee2,
  ivoryStarBg: 0xf5ecda,    // warm ivory pad under the 8 protected stars
  ivoryRim: 0xfffdf9,
  goldStar: 0xe6b432,
  goldAccent: 0xe8b93c,
  coral: 0xea503f,
  shadow: 0x261a0e,
  red: PLAYER_VIBRANT_HEX.red,
  redSoft: PLAYER_SOFT_HEX.red,
  redDeep: PLAYER_DEEP_HEX.red,
  green: PLAYER_VIBRANT_HEX.green,
  greenSoft: PLAYER_SOFT_HEX.green,
  greenDeep: PLAYER_DEEP_HEX.green,
  blue: PLAYER_VIBRANT_HEX.blue,
  blueSoft: PLAYER_SOFT_HEX.blue,
  blueDeep: PLAYER_DEEP_HEX.blue,
  yellow: PLAYER_VIBRANT_HEX.yellow,
  yellowSoft: PLAYER_SOFT_HEX.yellow,
  yellowDeep: PLAYER_DEEP_HEX.yellow
};

const PLAYER_HEX = PLAYER_VIBRANT_HEX;
const PAWN_HEX = PLAYER_PAWN_HEX;

const BOARD_SPAN = 15;
const CELL = 1;
const TILE_TOP_Y = 0.0625; // exact top of tileGeo (y=0.02, height=0.085)
const HALF_SPAN = (BOARD_SPAN - 1) / 2; // 7

const HOME_SLOT_OFFSETS = [
  [-1.08, -1.08],
  [1.08, -1.08],
  [-1.08, 1.08],
  [1.08, 1.08]
];

const STACK_LAYOUTS = {
  1: { scale: 1.0, offsets: [[0, 0]] },
  2: { scale: 0.78, offsets: [[-0.24, 0], [0.24, 0]] },
  3: { scale: 0.68, offsets: [[0, -0.22], [-0.23, 0.19], [0.23, 0.19]] },
  4: { scale: 0.6, offsets: [[-0.22, -0.21], [0.22, -0.21], [-0.22, 0.21], [0.22, 0.21]] }
};

/* Pre-allocated scratch math helpers (zero GC inside animation loop) */
const _vec2 = new THREE.Vector2();
const _targetCamPos = new THREE.Vector3();
const _camLookAt = new THREE.Vector3(0, 0.12, 0);

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function detectSoftwareWebGL() {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return { supported: false, isSoftware: true };
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    const isSoftware = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return { supported: true, isSoftware };
  } catch (_) {
    return { supported: false, isSoftware: true };
  }
}

function getConstants() {
  return window.LudoConstants || null;
}

function gridToWorldXZ(row, col) {
  return {
    x: (col - HALF_SPAN) * CELL,
    z: (row - HALF_SPAN) * CELL
  };
}

function createStarShape(outerR, innerR, points = 5) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / points - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function createContactShadowTexture() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(26, 18, 10, 0.68)");
  grad.addColorStop(0.52, "rgba(26, 18, 10, 0.28)");
  grad.addColorStop(1, "rgba(26, 18, 10, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBoardShadowTexture() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  const r = 48;
  ctx.save();
  ctx.shadowColor = "rgba(34, 24, 14, 0.28)";
  ctx.shadowBlur = 64;
  ctx.fillStyle = "rgba(34, 24, 14, 0.26)";
  ctx.beginPath();
  ctx.roundRect(76, 84, size - 152, size - 152, r);
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBadgeTexture(label, bgHex, fgHex = "#FFFFFF") {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "#" + bgHex.toString(16).padStart(6, "0");
  ctx.strokeStyle = "#FFFDF9";
  ctx.lineWidth = 26;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 102, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = fgHex;
  ctx.font = "800 108px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, size / 2, size / 2 + 5);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createDiceFaceTexture(value) {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  // Subtle satin ivory gradient for clear face separation
  const bg = ctx.createLinearGradient(0, 0, size, size);
  bg.addColorStop(0, "#FFFDF9");
  bg.addColorStop(0.55, "#F7F2E6");
  bg.addColorStop(1, "#EAE1CE");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Crisp bevelled border so top face reads distinctly from front face
  ctx.strokeStyle = "#D8CCB4";
  ctx.lineWidth = 24;
  ctx.strokeRect(12, 12, size - 24, size - 24);
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 6;
  ctx.strokeRect(28, 28, size - 56, size - 56);

  const pips = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
    6: [[0.27, 0.24], [0.73, 0.24], [0.27, 0.5], [0.73, 0.5], [0.27, 0.76], [0.73, 0.76]]
  };

  const pipColor = value === 6 ? "#D93A2B" : "#211A14";
  const r = value === 1 ? 58 : 43;
  (pips[value] || pips[1]).forEach(([px, py]) => {
    const cx = px * size;
    const cy = py * size;
    // Soft recessed pip dimple
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath();
    ctx.arc(cx + 3, cy + 4, r + 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pipColor;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.beginPath();
    ctx.arc(cx - r * 0.26, cy - r * 0.26, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* Turned Ludo pawn profile (Clubhouse Games smooth modern ceramic silhouette) */
function createPawnLatheGeometry() {
  const pts = [
    new THREE.Vector2(0.0, 0.06),
    new THREE.Vector2(0.32, 0.06),
    new THREE.Vector2(0.315, 0.14),
    new THREE.Vector2(0.245, 0.26),
    new THREE.Vector2(0.185, 0.44),
    new THREE.Vector2(0.15, 0.62),
    new THREE.Vector2(0.19, 0.70),
    new THREE.Vector2(0.165, 0.76),
    new THREE.Vector2(0.235, 0.87),
    new THREE.Vector2(0.24, 0.99),
    new THREE.Vector2(0.195, 1.11),
    new THREE.Vector2(0.115, 1.19),
    new THREE.Vector2(0.0, 1.22)
  ];
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.computeVertexNormals();
  return geo;
}

/* Exact target Euler rotation for standard BoxGeometry dice material order:
   +X=2, -X=5, +Y=1, -Y=6, +Z=3, -Z=4 */
function getDiceTargetRotation(value) {
  switch (Number(value)) {
    case 1: return new THREE.Euler(0, 0, 0);
    case 2: return new THREE.Euler(0, 0, Math.PI / 2);
    case 3: return new THREE.Euler(-Math.PI / 2, 0, 0);
    case 4: return new THREE.Euler(Math.PI / 2, 0, 0);
    case 5: return new THREE.Euler(0, 0, -Math.PI / 2);
    case 6: return new THREE.Euler(Math.PI, 0, 0);
    default: return new THREE.Euler(0, 0, 0);
  }
}

/* --------------------------------------------------------------------------
   Main Controller Factory
   -------------------------------------------------------------------------- */
function createBoard3DEngine() {
  let container = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let resizeObserver = null;
  let pmremGenerator = null;
  let envRT = null;

  let isReady = false;
  let isSoftwareGl = false;
  let viewMode = "3d"; // '3d' | 'top'
  let activeSkinMap = {};
  let onSelectToken = null;
  let currentActiveColor = null;
  let lastState = null;

  let frameId = 0;
  let lastFrameTime = 0;
  let clockElapsed = 0;
  let disposed = false;
  let loopManuallyPaused = false;
  let shakeIntensity = 0;
  let hoveredPawnKey = null;
  let lastPointerMoveAt = 0;
  let keyLight = null;

  /* Camera damped state */
  const camCurrentPos = new THREE.Vector3(0, 18.5, 15.2);
  let camCurrentFov = 34;
  let camTargetFov = 34;
  let cameraInitialized = false;

  /* Scene registries */
  const pawnMap = new Map();       // tokenId -> pawn entry
  const hitboxes = [];             // invisible cylinders for Raycaster
  const houseGroups = {};          // color -> Group (swappable per skin)
  const houseFrameMaterials = {};  // color -> MeshStandardMaterial
  const houseBaseEmissive = {};    // color -> base emissiveIntensity of skin
  const houseLocalRes = {};        // color -> { geos, mats, texs }
  const pawnLocalRes = {};         // color -> { geos, mats, texs }
  const homePathTileMats = {};     // color -> home path MeshStandardMaterial
  const activeSkinSig = {};        // color -> "skinId:flag"
  const stackBadges = new Map();   // containerKey -> sprite mesh
  const badgeTexCache = new Map(); // "color:count" -> CanvasTexture
  const homePathTexCache = new Map(); // "skinId:color:flag:sw" -> CanvasTexture
  const RING_POOL_SIZE = 16;
  const ringPool = [];             // pooled expanding landing/capture rings (zero GC)
  let arrivalRingGroup = null;
  let arrivalRingMat = null;
  let arrivalRingOuterMat = null;
  let arrivalTimer = 0;
  let arrivalDuration = 1.2;
  const activeTweens = new Map();  // tokenId -> tween descriptor
  const disposableGeos = [];
  const disposableMats = [];
  const disposableTexs = [];

  /* Ghost Target 3D move preview (hover desktop) */
  let ghostGroup = null;
  let ghostRingMat = null;
  let ghostFillMat = null;
  let ghostPawnMat = null;
  let ghostMode = "normal"; // "normal" | "capture" | "finish"
  let ghostPawnKey = null;

  /* Shared reusable geometries for 10 procedural skins */
  const sharedGeos = {
    houseFrameGeo: null,
    houseCourtGeo: null,
    slotRingGeo: null,
    slotWellGeo: null,
    pawnBodyGeo: null,
    baseGeo: null,
    collarGeo: null,
    crownDotGeo: null
  };

  /* Lightweight pooled 3D particle system, neon dash beams & continuous trails (zero runtime GC) */
  const PARTICLE_POOL_SIZE = 48;
  const particlePool = [];
  let particleGeos = null;
  const DASH_BEAM_POOL_SIZE = 8;
  const dashBeamPool = [];
  let dashBeamGeo = null;
  const TRAIL_POOL_SIZE = 72;
  const trailPool = [];
  let trailGeos = null;
  const homePathTileTexs = {};

  function isMobileViewport() {
    return typeof window !== "undefined" && window.innerWidth <= 768;
  }

  function getTargetPixelRatio() {
    if (isSoftwareGl) return 1;
    const dpr = typeof window !== "undefined" ? (window.devicePixelRatio || 1) : 1;
    return Math.min(dpr, isMobileViewport() ? 1.5 : 2);
  }

  function requestShadowUpdate() {
    if (renderer && renderer.shadowMap && !isSoftwareGl) {
      renderer.shadowMap.needsUpdate = true;
    }
  }

  function shouldPauseLoop() {
    if (disposed || !isReady || loopManuallyPaused) return true;
    if (typeof document !== "undefined" && document.hidden) return true;
    if (container && typeof container.closest === "function") {
      const gameScreen = container.closest("#gameScreen");
      if (gameScreen && !gameScreen.classList.contains("active-screen")) return true;
    }
    return false;
  }

  function ensureLoopRunning() {
    if (disposed || !isReady || !renderer || !scene || !camera) return;
    if (shouldPauseLoop()) return;
    if (!frameId) {
      lastFrameTime = 0;
      tick();
    }
  }

  function pauseLoop() {
    loopManuallyPaused = true;
    if (frameId) {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      frameId = 0;
    }
    lastFrameTime = 0;
  }

  function resumeLoop() {
    loopManuallyPaused = false;
    ensureLoopRunning();
  }

  function onVisibilityChange() {
    if (typeof document !== "undefined" && document.hidden) {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
        frameId = 0;
      }
      lastFrameTime = 0;
    } else {
      ensureLoopRunning();
    }
  }

  /* Shared geometries & textures */
  let shadowDiscTex = null;
  let ringGeo = null;
  let ringMatCoral = null;
  let ringMatWhite = null;
  let effectRingGeo = null;
  let badgePlaneGeo = null;
  let boardGroup = null;
  let diceGroup = null;
  let diceCube = null;
  let diceAnim = null;
  let diceVisibleTimer = 0;
  let diceTargetValue = 1;
  let maxAniso = 1;

  const raycaster = new THREE.Raycaster();

  function getMaxAniso() {
    if (!renderer || !renderer.capabilities || typeof renderer.capabilities.getMaxAnisotropy !== "function") {
      return 1;
    }
    return Math.min(8, Math.max(1, renderer.capabilities.getMaxAnisotropy()));
  }

  function applyTextureQuality(tex) {
    if (!tex || !tex.isTexture) return tex;
    tex.anisotropy = getMaxAniso();
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function applyAnisotropyToObject(root) {
    if (!root || typeof root.traverse !== "function") return;
    const aniso = getMaxAniso();
    root.traverse(obj => {
      const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m) continue;
        if (m.map && m.map.isTexture) {
          m.map.anisotropy = aniso;
          m.map.colorSpace = THREE.SRGBColorSpace;
          m.map.needsUpdate = true;
        }
        if (m.emissiveMap && m.emissiveMap.isTexture) {
          m.emissiveMap.anisotropy = aniso;
          m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
          m.emissiveMap.needsUpdate = true;
        }
      }
    });
  }

  function trackGeo(g) { disposableGeos.push(g); return g; }
  function trackMat(m) { disposableMats.push(m); return m; }
  function trackTex(t) { applyTextureQuality(t); disposableTexs.push(t); return t; }

  function prefersReducedMotion() {
    return typeof window !== "undefined"
      && window.matchMedia
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* ------------------------------------------------------------------------
     1. Build Studio Lighting & Environment
     ------------------------------------------------------------------------ */
  function setupLighting() {
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    if ("environmentIntensity" in scene) {
      scene.environmentIntensity = 0.38;
    }
    pmremGenerator.dispose();
    pmremGenerator = null;

    // Vibrant warm studio balance so shadows stay crisp and colors pop
    const hemi = new THREE.HemisphereLight(0xfffcf5, 0xd8cbb2, 0.54);
    hemi.position.set(0, 28, 0);
    scene.add(hemi);

    // Warm key studio directional light (front-left) casting rich soft shadows
    const key = new THREE.DirectionalLight(0xfff8ec, 1.22);
    key.position.set(-8.5, 18, 10);
    key.castShadow = !isSoftwareGl;
    const shadowSize = isMobileViewport() ? 512 : 1024;
    key.shadow.mapSize.set(shadowSize, shadowSize);
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 42;
    const d = 10.6;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.028;
    key.shadow.radius = isMobileViewport() ? 2.0 : 2.8;
    keyLight = key;
    scene.add(key);

    // Crisp rim light behind board to trace silhouettes cleanly
    const rim = new THREE.DirectionalLight(0xfffdf8, 0.34);
    rim.position.set(8.5, 10, -12.5);
    scene.add(rim);

    // Minimal fill to prevent muddy crevices without bleaching colors
    const fill = new THREE.DirectionalLight(0xeee5d4, 0.16);
    fill.position.set(11, 6, 7);
    scene.add(fill);
  }

  /* ------------------------------------------------------------------------
     2. Build Extruded 15×15 Clubhouse Games Ivory Board
     ------------------------------------------------------------------------ */
  function buildBoard() {
    const C = getConstants();
    if (!C) return;

    boardGroup = new THREE.Group();
    scene.add(boardGroup);

    // Contact shadow grounding plane below the ivory plinth
    const boardShadowTex = trackTex(createBoardShadowTexture());
    const boardShadowGeo = trackGeo(new THREE.PlaneGeometry(19.6, 19.6));
    const boardShadowMat = trackMat(new THREE.MeshBasicMaterial({
      map: boardShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72
    }));
    const boardShadowMesh = new THREE.Mesh(boardShadowGeo, boardShadowMat);
    boardShadowMesh.rotation.x = -Math.PI / 2;
    boardShadowMesh.position.set(0, -1.04, 0.24);
    boardGroup.add(boardShadowMesh);

    // Subtle stepped ceramic underside skirt (#C4B79F)
    const skirtGeo = trackGeo(new RoundedBoxGeometry(16.26, 0.36, 16.26, 4, 0.44));
    const skirtMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryEdge,
      roughness: 0.64,
      metalness: 0.02
    }));
    const skirt = new THREE.Mesh(skirtGeo, skirtMat);
    skirt.position.set(0, -0.84, 0);
    skirt.receiveShadow = true;
    boardGroup.add(skirt);

    // Main extruded ivory board plinth (#E3DAC8)
    const plinthGeo = trackGeo(new RoundedBoxGeometry(16.06, 0.78, 16.06, 4, 0.42));
    const plinthMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryFrame,
      roughness: 0.52,
      metalness: 0.02
    }));
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, -0.40, 0);
    plinth.receiveShadow = true;
    plinth.castShadow = false; // contact shadow plane grounds the plinth without self-shadow acne
    boardGroup.add(plinth);

    // Recessed inner groove bed (#CEC3AF) for crisp visible tactile cell separation
    const bedGeo = trackGeo(new RoundedBoxGeometry(15.18, 0.09, 15.18, 2, 0.14));
    const bedMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivorySurface,
      roughness: 0.72,
      metalness: 0.01
    }));
    const bed = new THREE.Mesh(bedGeo, bedMat);
    bed.position.set(0, -0.025, 0);
    bed.receiveShadow = true;
    boardGroup.add(bed);

    // Shared tactile bevelled tile geometry (top stays exact at TILE_TOP_Y = 0.0625)
    const tileGeo = trackGeo(new RoundedBoxGeometry(0.91, 0.115, 0.91, 3, 0.11));
    const ivoryTileMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryTile,
      roughness: 0.44,
      metalness: 0.02
    }));
    const ivoryTileAltMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryTileAlt,
      roughness: 0.48,
      metalness: 0.02
    }));
    const starPadTileMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryStarBg,
      roughness: 0.40,
      metalness: 0.03
    }));

    const colorTileMats = {};
    const softTileMats = {};
    C.PLAYER_ORDER.forEach(color => {
      colorTileMats[color] = trackMat(new THREE.MeshStandardMaterial({
        color: PLAYER_HEX[color],
        roughness: 0.34,
        metalness: 0.05
      }));
      softTileMats[color] = trackMat(new THREE.MeshStandardMaterial({
        color: PLAYER_SOFT_HEX[color],
        roughness: 0.46,
        metalness: 0.02
      }));
    });

    // Safe star geometry (thicker glossy satin gold 5-point star)
    const starShape = createStarShape(0.34, 0.15, 5);
    const starGeo = trackGeo(new THREE.ExtrudeGeometry(starShape, {
      depth: 0.056,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.015,
      bevelSegments: 2
    }));
    starGeo.rotateX(-Math.PI / 2);
    const starMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.goldStar,
      roughness: 0.22,
      metalness: 0.72
    }));

    // Crisp entry & start arrow geometry
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.24);
    arrowShape.lineTo(-0.20, -0.15);
    arrowShape.lineTo(0.20, -0.15);
    arrowShape.closePath();
    const arrowGeo = trackGeo(new THREE.ExtrudeGeometry(arrowShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.010,
      bevelSize: 0.010,
      bevelSegments: 2
    }));
    arrowGeo.rotateX(-Math.PI / 2);
    const arrowMatWhite = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryRim,
      roughness: 0.28,
      metalness: 0.06
    }));

    // Mini protective star & corner bezel for safe start tiles (all 8 safe squares clearly legible)
    const miniStarShape = createStarShape(0.125, 0.056, 5);
    const miniStarGeo = trackGeo(new THREE.ExtrudeGeometry(miniStarShape, {
      depth: 0.024,
      bevelEnabled: true,
      bevelThickness: 0.007,
      bevelSize: 0.006,
      bevelSegments: 2
    }));
    miniStarGeo.rotateX(-Math.PI / 2);

    const safeRimGeo = trackGeo(new THREE.RingGeometry(0.37, 0.425, 4));
    safeRimGeo.rotateZ(Math.PI / 4);
    safeRimGeo.rotateX(-Math.PI / 2);
    const safeRimMat = trackMat(new THREE.MeshBasicMaterial({
      color: COLORS.ivoryRim,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide
    }));

    // Map start offsets to player color
    const startOffsetColor = {};
    C.PLAYER_ORDER.forEach(color => {
      startOffsetColor[C.PLAYERS[color].offset] = color;
    });
    const starSet = new Set(C.STAR_RING_INDEXES);
    const safeSet = new Set(C.SAFE_RING_INDEXES || C.STAR_RING_INDEXES);

    // 1. Common Track (52 bevelled tactile tiles)
    C.RING.forEach(([row, col], ringIndex) => {
      const { x, z } = gridToWorldXZ(row, col);
      const startColor = startOffsetColor[ringIndex];
      const isStar = starSet.has(ringIndex);
      const mat = startColor
        ? colorTileMats[startColor]
        : isStar
          ? starPadTileMat
          : (ringIndex % 2 === 0 ? ivoryTileMat : ivoryTileAltMat);

      const tile = new THREE.Mesh(tileGeo, mat);
      tile.position.set(x, 0.005, z);
      tile.castShadow = !isSoftwareGl;
      tile.receiveShadow = true;
      boardGroup.add(tile);

      if (isStar) {
        const star = new THREE.Mesh(starGeo, starMat);
        star.position.set(x, TILE_TOP_Y - 0.002, z);
        star.castShadow = !isSoftwareGl;
        star.receiveShadow = true;
        boardGroup.add(star);
      }

      if (startColor) {
        const arrow = new THREE.Mesh(arrowGeo, arrowMatWhite);
        const rot = startColor === "red" ? -Math.PI / 2
          : startColor === "green" ? Math.PI
          : startColor === "blue" ? Math.PI / 2
          : 0;
        arrow.rotation.y = rot;
        arrow.position.set(x, TILE_TOP_Y + 0.006, z);
        boardGroup.add(arrow);

        // Show crisp safe indicator on protected start tiles (completes all 8 safe squares)
        if (safeSet.has(ringIndex)) {
          const rim = new THREE.Mesh(safeRimGeo, safeRimMat);
          rim.position.set(x, TILE_TOP_Y + 0.003, z);
          boardGroup.add(rim);

          const miniStar = new THREE.Mesh(miniStarGeo, starMat);
          miniStar.position.set(x + 0.25, TILE_TOP_Y + 0.004, z - 0.25);
          boardGroup.add(miniStar);
        }
      }
    });

    // 2. Entry arrow tiles into home paths ([7,0], [0,7], [7,14], [14,7])
    C.PLAYER_ORDER.forEach(color => {
      const [er, ec] = C.PLAYERS[color].entryCell;
      const { x, z } = gridToWorldXZ(er, ec);
      const entryTile = new THREE.Mesh(tileGeo, softTileMats[color]);
      entryTile.position.set(x, 0.005, z);
      entryTile.receiveShadow = true;
      boardGroup.add(entryTile);

      const arrow = new THREE.Mesh(arrowGeo, colorTileMats[color]);
      const dir = C.PLAYERS[color].arrow;
      arrow.rotation.y = dir === "right" ? -Math.PI / 2
        : dir === "left" ? Math.PI / 2
        : dir === "up" ? 0
        : Math.PI;
      arrow.position.set(x, TILE_TOP_Y + 0.006, z);
      boardGroup.add(arrow);
    });

    // 3. Home Paths (5 bevelled tiles per player — skin-matched CanvasTexture keeping player color clear)
    C.PLAYER_ORDER.forEach(color => {
      const hpMat = trackMat(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.34,
        metalness: 0.04,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0
      }));
      homePathTileMats[color] = hpMat;
      homePathTileTexs[color] = null;
      C.HOME_PATHS[color].forEach(([row, col]) => {
        const { x, z } = gridToWorldXZ(row, col);
        const tile = new THREE.Mesh(tileGeo, hpMat);
        tile.position.set(x, 0.005, z);
        tile.castShadow = !isSoftwareGl;
        tile.receiveShadow = true;
        boardGroup.add(tile);
      });
    });

    // 4. Shared house geometries + dynamic per-player house groups (rebuilt per skin)
    sharedGeos.houseFrameGeo = trackGeo(new RoundedBoxGeometry(5.84, 0.22, 5.84, 3, 0.42));
    sharedGeos.houseCourtGeo = trackGeo(new RoundedBoxGeometry(4.28, 0.14, 4.28, 3, 0.30));
    sharedGeos.slotRingGeo = trackGeo(new THREE.CylinderGeometry(0.68, 0.72, 0.07, 28));
    sharedGeos.slotWellGeo = trackGeo(new THREE.CylinderGeometry(0.56, 0.56, 0.09, 28));

    C.PLAYER_ORDER.forEach(color => {
      const hg = new THREE.Group();
      hg.name = `house-${color}`;
      boardGroup.add(hg);
      houseGroups[color] = hg;
      houseLocalRes[color] = { geos: [], mats: [], texs: [] };
      pawnLocalRes[color] = { geos: [], mats: [], texs: [] };
      activeSkinSig[color] = "";
    });

    // 5. Center Goal (4 beveled triangular wedges + gold rosette medallion)
    const wedgeBaseMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryRim,
      roughness: 0.42,
      metalness: 0.02
    }));
    const goalBedGeo = trackGeo(new RoundedBoxGeometry(2.92, 0.08, 2.92, 2, 0.10));
    const goalBed = new THREE.Mesh(goalBedGeo, wedgeBaseMat);
    goalBed.position.set(0, 0.02, 0);
    goalBed.receiveShadow = true;
    boardGroup.add(goalBed);

    const buildWedge = (p1, p2, color) => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(p1[0], p1[1]);
      shape.lineTo(p2[0], p2[1]);
      shape.closePath();
      const geo = trackGeo(new THREE.ExtrudeGeometry(shape, {
        depth: 0.06,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.012,
        bevelSegments: 2
      }));
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, colorTileMats[color]);
      mesh.position.set(0, 0.05, 0);
      mesh.receiveShadow = true;
      boardGroup.add(mesh);
    };

    const g = 1.40;
    // Shape uses (x, y) rotated -90° around X -> (x, 0, -y)
    buildWedge([-g, g], [-g, -g], "red");       // left (-X)
    buildWedge([-g, g], [g, g], "green");       // top (-Z)
    buildWedge([g, g], [g, -g], "blue");        // right (+X)
    buildWedge([g, -g], [-g, -g], "yellow");    // bottom (+Z)

    const rosetteGeo = trackGeo(new THREE.CylinderGeometry(0.30, 0.35, 0.09, 28));
    const rosetteMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.goldAccent,
      roughness: 0.25,
      metalness: 0.65
    }));
    const rosette = new THREE.Mesh(rosetteGeo, rosetteMat);
    rosette.position.set(0, 0.11, 0);
    rosette.castShadow = !isSoftwareGl;
    rosette.receiveShadow = true;
    boardGroup.add(rosette);

    const innerDotMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.ivoryRim,
      roughness: 0.38,
      metalness: 0.03
    }));
    const innerDotGeo = trackGeo(new THREE.CylinderGeometry(0.17, 0.17, 0.105, 24));
    const innerDot = new THREE.Mesh(innerDotGeo, innerDotMat);
    innerDot.position.set(0, 0.115, 0);
    boardGroup.add(innerDot);

    // 6. Optional floating 3D die (synced when rollDie(value) is called)
    setup3DDie();
  }

  function setup3DDie() {
    diceGroup = new THREE.Group();
    diceGroup.position.set(0, 2.2, 0);
    diceGroup.scale.set(0, 0, 0);
    diceGroup.visible = false;
    scene.add(diceGroup);

    const dieGeo = trackGeo(new THREE.BoxGeometry(1.18, 1.18, 1.18));
    // Face order: +X=2, -X=5, +Y=1, -Y=6, +Z=3, -Z=4
    const faceValues = [2, 5, 1, 6, 3, 4];
    const mats = faceValues.map(val => {
      const tex = trackTex(createDiceFaceTexture(val));
      tex.anisotropy = getMaxAniso();
      return trackMat(new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.30,
        metalness: 0.03
      }));
    });
    diceCube = new THREE.Mesh(dieGeo, mats);
    diceCube.castShadow = !isSoftwareGl;
    diceCube.receiveShadow = true;
    diceGroup.add(diceCube);
  }

  /* ------------------------------------------------------------------------
     3. Composite 3D Pawns (LatheGeometry + Ivory Base + Collar + Shadow + Ring + Hitbox)
     ------------------------------------------------------------------------ */
  function buildPawns() {
    const C = getConstants();
    if (!C) return;

    shadowDiscTex = trackTex(createContactShadowTexture());
    sharedGeos.pawnBodyGeo = trackGeo(createPawnLatheGeometry());
    sharedGeos.baseGeo = trackGeo(new THREE.CylinderGeometry(0.37, 0.40, 0.09, 28));
    sharedGeos.collarGeo = trackGeo(new THREE.TorusGeometry(0.185, 0.028, 12, 24));
    sharedGeos.collarGeo.rotateX(Math.PI / 2);
    sharedGeos.crownDotGeo = trackGeo(new THREE.SphereGeometry(0.065, 14, 10));

    const shadowGeo = trackGeo(new THREE.PlaneGeometry(0.98, 0.98));
    shadowGeo.rotateX(-Math.PI / 2);
    const hitboxGeo = trackGeo(new THREE.CylinderGeometry(0.49, 0.51, 1.44, 12));

    ringGeo = trackGeo(new THREE.RingGeometry(0.36, 0.50, 32));
    ringGeo.rotateX(-Math.PI / 2);
    ringMatCoral = trackMat(new THREE.MeshBasicMaterial({
      color: COLORS.coral,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.94,
      depthWrite: false
    }));
    const outerRingGeo = trackGeo(new THREE.RingGeometry(0.49, 0.55, 32));
    outerRingGeo.rotateX(-Math.PI / 2);
    ringMatWhite = trackMat(new THREE.MeshBasicMaterial({
      color: 0xfffdf9,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.96,
      depthWrite: false
    }));

    effectRingGeo = trackGeo(new THREE.RingGeometry(0.28, 0.42, 28));
    effectRingGeo.rotateX(-Math.PI / 2);
    badgePlaneGeo = trackGeo(new THREE.PlaneGeometry(0.56, 0.56));

    const hitboxMat = trackMat(new THREE.MeshBasicMaterial({
      visible: false
    }));

    C.PLAYER_ORDER.forEach(color => {
      for (let i = 0; i < 4; i++) {
        const tokenId = `${color}-${i}`;
        const root = new THREE.Group();
        root.position.set(0, TILE_TOP_Y, 0);

        // Contact shadow flat on board surface
        const shadowMat = trackMat(new THREE.MeshBasicMaterial({
          map: shadowDiscTex,
          transparent: true,
          depthWrite: false,
          opacity: 0.56
        }));
        const shadow = new THREE.Mesh(shadowGeo, shadowMat);
        shadow.position.set(0, 0.012, 0.02);
        root.add(shadow);

        // Legal-move ground pulse ring (coral + crisp ivory halo)
        const haloGroup = new THREE.Group();
        haloGroup.position.set(0, 0.028, 0);
        haloGroup.visible = false;
        const innerRing = new THREE.Mesh(ringGeo, ringMatCoral);
        const outerRing = new THREE.Mesh(outerRingGeo, ringMatWhite);
        outerRing.position.y = -0.002;
        haloGroup.add(innerRing, outerRing);
        root.add(haloGroup);

        // Visual pawn body group (scales/squashes/bobs independently from ground shadow & hitbox)
        const bodyGroup = new THREE.Group();
        root.add(bodyGroup);

        // Invisible generous raycast hitbox cylinder (shared across all 10 skin silhouettes)
        const hitbox = new THREE.Mesh(hitboxGeo, hitboxMat);
        hitbox.position.y = 0.70;
        hitbox.userData = {
          pawnKey: tokenId,
          color,
          tokenIndex: i
        };
        root.add(hitbox);
        hitboxes.push(hitbox);

        scene.add(root);

        pawnMap.set(tokenId, {
          id: tokenId,
          color,
          tokenIndex: i,
          root,
          bodyGroup,
          bodyVisual: null,
          orbitGroup: null,
          shadow,
          shadowMat,
          haloGroup,
          hitbox,
          baseY: TILE_TOP_Y,
          targetPos: new THREE.Vector3(),
          targetScale: 1,
          isLegal: false,
          bobPhase: i * 0.9,
          hoverLift: 0,
          landingSquash: 0,
          yaw: 0,
          targetYaw: 0,
          shiverTimer: 0,
          containerKey: ""
        });
      }
    });

    initParticlePool();
    applyAllSkins(true);
  }

  /* ------------------------------------------------------------------------
     3B. Lightweight Pooled 3D Particle System (Step Trails & Capture Bursts)
     ------------------------------------------------------------------------ */
  function initParticlePool() {
    const dotGeo = trackGeo(new THREE.SphereGeometry(1, 6, 5));
    const cubeGeo = trackGeo(new THREE.BoxGeometry(1.5, 1.5, 1.5));
    const starGeo = trackGeo(new THREE.OctahedronGeometry(1.15, 0));
    const petalGeo = trackGeo(new THREE.CylinderGeometry(1.1, 1.1, 0.28, 7));
    petalGeo.scale(1.0, 1.0, 1.55);
    const confettiGeo = trackGeo(new THREE.BoxGeometry(1.6, 0.24, 0.95));
    const snowGeo = trackGeo(new THREE.CylinderGeometry(1.15, 1.15, 0.24, 6));
    const leafGeo = trackGeo(new THREE.OctahedronGeometry(1.1, 0));
    leafGeo.scale(1.0, 0.28, 1.45);

    particleGeos = {
      dot: dotGeo,
      cube: cubeGeo,
      star: starGeo,
      royal: starGeo,
      spark: starGeo,
      petal: petalGeo,
      leaf: leafGeo,
      confetti: confettiGeo,
      snow: snowGeo
    };

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const mat = trackMat(new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false
      }));
      const mesh = new THREE.Mesh(dotGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 20;
      scene.add(mesh);
      particlePool.push({
        mesh,
        mat,
        active: false,
        elapsed: 0,
        duration: 0.45,
        vx: 0, vy: 0, vz: 0,
        gravity: 3.4,
        rotSpeedX: 0, rotSpeedY: 0,
        baseScale: 0.08
      });
    }

    // Reusable neon dash beam strips (zero runtime allocation)
    dashBeamGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.06, 1.0));
    for (let i = 0; i < DASH_BEAM_POOL_SIZE; i++) {
      const mat = trackMat(new THREE.MeshBasicMaterial({
        color: 0x38e8ff,
        transparent: true,
        opacity: 0,
        depthWrite: false
      }));
      const mesh = new THREE.Mesh(dashBeamGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 18;
      scene.add(mesh);
      dashBeamPool.push({ mesh, mat, active: false, elapsed: 0, duration: 0.28 });
    }

    // Reusable continuous 3D trail segment pool (supports ribbon, square, dot, laser, comet, tricolor)
    trailGeos = {
      ribbon: trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      square: trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      dot: trackGeo(new THREE.SphereGeometry(0.6, 8, 6)),
      laser: trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      comet: trackGeo(new THREE.SphereGeometry(0.65, 8, 6))
    };
    for (let i = 0; i < TRAIL_POOL_SIZE; i++) {
      const mat = trackMat(new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false
      }));
      const mesh = new THREE.Mesh(trailGeos.ribbon, mat);
      mesh.visible = false;
      mesh.renderOrder = 15;
      scene.add(mesh);
      trailPool.push({
        mesh, mat, active: false, elapsed: 0, duration: 0.52,
        sx: 1, sy: 1, sz: 1, shrink: false, baseOpacity: 0.85
      });
    }

    // Reusable expanding ring pool (zero runtime allocation/dispose in tick)
    if (effectRingGeo) {
      for (let i = 0; i < RING_POOL_SIZE; i++) {
        const mat = trackMat(new THREE.MeshBasicMaterial({
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0,
          depthWrite: false
        }));
        const mesh = new THREE.Mesh(effectRingGeo, mat);
        mesh.visible = false;
        mesh.renderOrder = 19;
        scene.add(mesh);
        ringPool.push({ mesh, mat, active: false, elapsed: 0, duration: 0.42, maxScale: 1.9 });
      }
    }

    // Subtle arrival highlight halo for the last moved pawn & cell (~1.2s)
    if (!arrivalRingGroup && ringGeo) {
      arrivalRingGroup = new THREE.Group();
      arrivalRingGroup.visible = false;
      arrivalRingGroup.renderOrder = 17;
      arrivalRingMat = trackMat(new THREE.MeshBasicMaterial({
        color: COLORS.goldAccent,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
        depthWrite: false
      }));
      arrivalRingOuterMat = trackMat(new THREE.MeshBasicMaterial({
        color: COLORS.ivoryRim,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
        depthWrite: false
      }));
      const innerA = new THREE.Mesh(ringGeo, arrivalRingMat);
      const outerGeoA = trackGeo(new THREE.RingGeometry(0.45, 0.54, 32));
      outerGeoA.rotateX(-Math.PI / 2);
      const outerA = new THREE.Mesh(outerGeoA, arrivalRingOuterMat);
      outerA.position.y = -0.002;
      arrivalRingGroup.add(innerA, outerA);
      scene.add(arrivalRingGroup);
    }
  }

  function spawnTrailMark(color, x, y, z, yaw, stepFrac = 0) {
    if (prefersReducedMotion() || !trailGeos || !trailPool.length) return;
    const info = normalizeSkinEntry(activeSkinMap[color]);
    const pHex = PLAYER_HEX[color] || COLORS.ivoryRim;
    const prof = getTrailProfile(info.skinId, pHex, info.skinFlag);

    const spawnOne = (ox, oy, oz, cHex, w, h, l, op = 0.85, shrink = false, geoKey = null) => {
      const slot = trailPool.find(t => !t.active);
      if (!slot) return;
      const gKey = geoKey || (prof.shape === "tricolor" ? "ribbon" : prof.shape);
      slot.active = true;
      slot.elapsed = 0;
      slot.duration = prof.duration;
      slot.sx = w;
      slot.sy = h;
      slot.sz = l;
      slot.shrink = shrink;
      slot.baseOpacity = op;
      slot.mesh.geometry = trailGeos[gKey] || trailGeos.ribbon;
      slot.mat.color.setHex(cHex);
      slot.mat.opacity = op;
      slot.mesh.position.set(x + ox, y + oy, z + oz);
      slot.mesh.rotation.set(0, yaw, 0);
      slot.mesh.scale.set(w, h, l);
      slot.mesh.visible = true;
    };

    const cols = prof.colors;
    const sideX = Math.cos(yaw);
    const sideZ = -Math.sin(yaw);

    if (prof.shape === "tricolor") {
      // Exact country flag 3-band ribbon laid behind the pawn
      const bandW = prof.width / 3;
      [-bandW, 0, bandW].forEach((offset, idx) => {
        spawnOne(sideX * offset, prof.yOffset, sideZ * offset, cols[idx % cols.length], bandW * 1.05, prof.height, 0.34, 0.88, false, "ribbon");
      });
    } else if (prof.shape === "square") {
      spawnOne((Math.random() - 0.5) * 0.14, prof.yOffset, (Math.random() - 0.5) * 0.14,
        cols[Math.floor(Math.random() * cols.length)], prof.width, prof.height, prof.width, 0.92, true, "square");
    } else if (prof.shape === "dot") {
      const col = cols[Math.round(stepFrac * 3) % cols.length];
      spawnOne(0, prof.yOffset, 0, col, prof.width, prof.width, prof.width, 0.88, true, "dot");
    } else if (prof.shape === "laser") {
      spawnOne(0, prof.yOffset, 0, cols[0], prof.width * 0.75, prof.height, 0.42, 0.94, false, "laser");
      spawnOne(0, prof.yOffset + 0.015, 0, cols[1], prof.width * 0.45, prof.height * 0.7, 0.36, 0.90, false, "laser");
    } else if (prof.shape === "comet") {
      const tScale = 0.65 + (1 - stepFrac) * 0.55;
      spawnOne(0, prof.yOffset, 0, cols[Math.floor(stepFrac * 2.9) % cols.length],
        prof.width * 0.6 * tScale, prof.width * 0.6 * tScale, prof.width * 0.6 * tScale, 0.86, true, "comet");
    } else {
      // Smooth flat ribbon (frost / gold / jade / sakura / founder)
      const cIdx = Math.floor(stepFrac * cols.length * 2) % cols.length;
      spawnOne(0, prof.yOffset, 0, cols[cIdx], prof.width, prof.height, 0.34, 0.86, false, "ribbon");
      if (info.skinId === "founder") {
        // Inner 24k gold core stripe on onyx ribbon
        spawnOne(0, prof.yOffset + 0.008, 0, 0xf0c954, prof.width * 0.36, prof.height, 0.32, 0.94, false, "ribbon");
      }
    }
  }

  function spawnDashBeam(x1, y1, z1, x2, y2, z2, colorHex) {
    if (prefersReducedMotion() || !dashBeamPool.length) return;
    const slot = dashBeamPool.find(b => !b.active);
    if (!slot) return;
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.max(0.2, Math.hypot(dx, dz));
    slot.active = true;
    slot.elapsed = 0;
    slot.duration = 0.46;
    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = 0.92;
    slot.mesh.position.set((x1 + x2) * 0.5, Math.max(y1, y2) + 0.34, (z1 + z2) * 0.5);
    slot.mesh.rotation.set(0, Math.atan2(dx, dz), 0);
    slot.mesh.scale.set(1, 1, len);
    slot.mesh.visible = true;
  }

  function spawnParticle(shape, colorHex, x, y, z, vx, vy, vz, scale, duration, gravity = 3.2) {
    if (!particleGeos) return;
    const slot = particlePool.find(p => !p.active);
    if (!slot) return;
    slot.active = true;
    slot.elapsed = 0;
    slot.duration = duration;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.gravity = gravity;
    slot.rotSpeedX = (Math.random() - 0.5) * 9;
    slot.rotSpeedY = (Math.random() - 0.5) * 9;
    slot.baseScale = scale;
    slot.mesh.geometry = particleGeos[shape] || particleGeos.dot;
    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = 0.96;
    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
    slot.mesh.scale.setScalar(scale);
    slot.mesh.visible = true;
  }

  function emitSkinParticles(color, x, y, z, mode = "step") {
    if (prefersReducedMotion() || !particleGeos) return;
    const info = normalizeSkinEntry(activeSkinMap[color]);
    const skin = getSkin3D(info.skinId);
    const spec = typeof skin.particles === "function"
      ? skin.particles(PLAYER_HEX[color] || COLORS.ivoryRim, info.skinFlag)
      : { shape: "dot", colors: [PLAYER_HEX[color] || 0xffffff], stepCount: 4, captureCount: 10, scale: 0.075 };

    const count = mode === "capture" ? (spec.captureCount || 10) : (spec.stepCount || 4);
    const colors = Array.isArray(spec.colors) && spec.colors.length ? spec.colors : [PLAYER_HEX[color] || 0xffffff];
    const gentle = spec.shape === "petal" || spec.shape === "snow" || spec.shape === "leaf";

    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.65;
      const speed = mode === "capture"
        ? (1.2 + Math.random() * 1.45)
        : (0.45 + Math.random() * 0.55);
      const vy = mode === "capture"
        ? (1.7 + Math.random() * 1.6)
        : (gentle ? 0.55 + Math.random() * 0.45 : 0.85 + Math.random() * 0.65);
      const dur = mode === "capture"
        ? (0.48 + Math.random() * 0.22)
        : (0.36 + Math.random() * 0.14);
      const cHex = colors[i % colors.length];
      spawnParticle(
        spec.shape,
        cHex,
        x + (Math.random() - 0.5) * 0.24,
        y + (mode === "capture" ? 0.48 : 0.28),
        z + (Math.random() - 0.5) * 0.24,
        Math.cos(angle) * speed,
        vy,
        Math.sin(angle) * speed,
        (spec.scale || 0.075) * (mode === "capture" ? 1.15 : 0.92),
        dur,
        gentle ? 1.6 : 4.2
      );
    }
  }

  /* ------------------------------------------------------------------------
     3C. Per-Player Procedural Skin Rebuilding (Zero Memory Leaks)
     ------------------------------------------------------------------------ */
  function disposeLocalBucket(bucket) {
    if (!bucket) return;
    bucket.geos.forEach(g => g.dispose());
    bucket.mats.forEach(m => m.dispose());
    bucket.texs.forEach(t => t.dispose());
    bucket.geos.length = 0;
    bucket.mats.length = 0;
    bucket.texs.length = 0;
  }

  function normalizeSkinEntry(raw) {
    if (typeof raw === "string") {
      return { skinId: raw.trim().toLowerCase() || "classic", skinFlag: null };
    }
    if (raw && typeof raw === "object") {
      return {
        skinId: typeof raw.skinId === "string" ? raw.skinId.trim().toLowerCase() : "classic",
        skinFlag: typeof raw.skinFlag === "string" ? raw.skinFlag.trim().toUpperCase() : null
      };
    }
    return { skinId: "classic", skinFlag: null };
  }

  function rebuildPlayerSkin(color, rawSkin, force = false) {
    const C = getConstants();
    if (!C || !houseGroups[color]) return;
    const { skinId, skinFlag } = normalizeSkinEntry(rawSkin);
    const sig = `${skinId}:${skinFlag || ""}`;
    if (!force && activeSkinSig[color] === sig) return;
    activeSkinSig[color] = sig;

    const skin = getSkin3D(skinId);
    const p = C.PLAYERS[color];
    const cx = (p.baseCol + 2.5 - HALF_SPAN) * CELL;
    const cz = (p.baseRow + 2.5 - HALF_SPAN) * CELL;

    // 1. Rebuild House
    const hg = houseGroups[color];
    while (hg.children.length > 0) hg.remove(hg.children[0]);
    disposeLocalBucket(houseLocalRes[color]);
    const hBucket = houseLocalRes[color];

    const hCtx = {
      THREE,
      color,
      skinId,
      skinFlag,
      playerHex: PLAYER_HEX[color],
      pawnHex: PAWN_HEX[color] || PLAYER_HEX[color],
      softHex: PLAYER_SOFT_HEX[color],
      deepHex: PLAYER_DEEP_HEX[color],
      cx,
      cz,
      homeSlotOffsets: HOME_SLOT_OFFSETS,
      sharedGeos,
      isSoftwareGl,
      maxAnisotropy: maxAniso,
      trackLocalGeo: (g) => { hBucket.geos.push(g); return g; },
      trackLocalMat: (m) => { hBucket.mats.push(m); return m; },
      trackLocalTex: (t) => { applyTextureQuality(t); hBucket.texs.push(t); return t; }
    };
    const builtHouse = skin.buildHouse(hCtx);
    applyAnisotropyToObject(builtHouse.group);
    hg.add(builtHouse.group);
    houseFrameMaterials[color] = builtHouse.frameMat || null;
    houseBaseEmissive[color] = builtHouse.frameMat ? (builtHouse.frameMat.emissiveIntensity || 0) : 0;

    // 2. Restyle Home Path Tiles with cached procedural skin-matched CanvasTexture
    const hpMat = homePathTileMats[color];
    if (hpMat) {
      const texKey = `${skinId}:${color}:${skinFlag || "BF"}:${isSoftwareGl ? 1 : 0}`;
      let nextTex = homePathTexCache.get(texKey);
      if (!nextTex) {
        nextTex = buildHomePathTileTex(THREE, skinId, PLAYER_HEX[color], skinFlag || "BF", {
          isSoftwareGl,
          maxAnisotropy: maxAniso
        });
        applyTextureQuality(nextTex);
        homePathTexCache.set(texKey, nextTex);
      }
      homePathTileTexs[color] = nextTex;
      hpMat.map = nextTex;
      hpMat.color.setHex(0xffffff);
      const style = typeof skin.homePathStyle === "function"
        ? skin.homePathStyle(PLAYER_HEX[color], PLAYER_DEEP_HEX[color], PLAYER_SOFT_HEX[color])
        : { roughness: 0.34, metalness: 0.04, emissive: 0x000000, emissiveIntensity: 0 };
      hpMat.roughness = style.roughness;
      hpMat.metalness = style.metalness;
      hpMat.emissive.setHex(style.emissive || 0x000000);
      hpMat.emissiveIntensity = style.emissiveIntensity || 0;
      hpMat.needsUpdate = true;
    }

    // 3. Rebuild 4 Pawn Visuals (preserves root, shadow, haloGroup, hitbox & tweens)
    disposeLocalBucket(pawnLocalRes[color]);
    const pBucket = pawnLocalRes[color];
    const pCtx = {
      THREE,
      color,
      skinId,
      skinFlag,
      playerHex: PLAYER_HEX[color],
      pawnHex: PAWN_HEX[color] || PLAYER_HEX[color],
      softHex: PLAYER_SOFT_HEX[color],
      deepHex: PLAYER_DEEP_HEX[color],
      sharedGeos,
      isSoftwareGl,
      maxAnisotropy: maxAniso,
      trackLocalGeo: (g) => { pBucket.geos.push(g); return g; },
      trackLocalMat: (m) => { pBucket.mats.push(m); return m; },
      trackLocalTex: (t) => { applyTextureQuality(t); pBucket.texs.push(t); return t; }
    };

    for (let i = 0; i < 4; i++) {
      const entry = pawnMap.get(`${color}-${i}`);
      if (!entry) continue;
      if (entry.bodyVisual) {
        entry.bodyGroup.remove(entry.bodyVisual);
      }
      const builtPawn = skin.buildPawn(pCtx);
      entry.bodyVisual = builtPawn.group;
      entry.orbitGroup = builtPawn.orbitGroup || null;
      entry.bodyGroup.add(builtPawn.group);
    }
  }

  function applyAllSkins(force = false) {
    const C = getConstants();
    if (!C || !scene) return;
    C.PLAYER_ORDER.forEach(color => {
      rebuildPlayerSkin(color, activeSkinMap[color], force);
    });
    requestShadowUpdate();
  }
          // (fields already populated above)

  /* ------------------------------------------------------------------------
     4. Exact Coordinate Resolution for Any Token State
     ------------------------------------------------------------------------ */
  function getSlotWorldPos(token) {
    const C = getConstants();
    if (!C || !token) return { x: 0, y: TILE_TOP_Y, z: 0, key: "origin" };

    if (token.state === C.TOKEN_STATE.BASE || token.position === -1) {
      const p = C.PLAYERS[token.color];
      const cx = (p.baseCol + 2.5 - HALF_SPAN) * CELL;
      const cz = (p.baseRow + 2.5 - HALF_SPAN) * CELL;
      const [ox, oz] = HOME_SLOT_OFFSETS[token.tokenIndex] || [0, 0];
      return { x: cx + ox, y: 0.205, z: cz + oz, key: `base:${token.color}:${token.tokenIndex}` };
    }

    if (token.state === C.TOKEN_STATE.FINISHED || token.position === C.FINISH_POSITION) {
      // Positioned comfortably outside the 0.35r center rosette even when 2-4 pawns finish
      const fOffsets = {
        red: [-0.98, 0],
        green: [0, -0.98],
        blue: [0.98, 0],
        yellow: [0, 0.98]
      };
      const [ox, oz] = fOffsets[token.color] || [0, 0];
      return { x: ox, y: 0.125, z: oz, key: `finish:${token.color}` };
    }

    if (token.state === C.TOKEN_STATE.HOME_PATH || token.position > C.LAST_COMMON_POSITION) {
      const idx = token.position - C.FIRST_HOME_POSITION;
      const cell = C.HOME_PATHS[token.color]?.[idx];
      if (cell) {
        const { x, z } = gridToWorldXZ(cell[0], cell[1]);
        return { x, y: TILE_TOP_Y, z, key: `home:${token.color}:${idx}` };
      }
    }

    const offset = C.PLAYERS[token.color].offset;
    const ringIndex = (offset + token.position) % C.RING.length;
    const cell = C.RING[ringIndex];
    const { x, z } = gridToWorldXZ(cell[0], cell[1]);
    return { x, y: TILE_TOP_Y, z, key: `ring:${ringIndex}` };
  }

  function getWorldPosForPosition(color, position, tokenIndex) {
    const C = getConstants();
    if (!C) return { x: 0, y: TILE_TOP_Y, z: 0 };
    const fakeState = position <= -1 ? C.TOKEN_STATE.BASE
      : position >= C.FINISH_POSITION ? C.TOKEN_STATE.FINISHED
      : position > C.LAST_COMMON_POSITION ? C.TOKEN_STATE.HOME_PATH
      : C.TOKEN_STATE.TRACK;
    return getSlotWorldPos({ color, tokenIndex, position, state: fakeState });
  }

  /* ------------------------------------------------------------------------
     5. Stack Badges (×2 / ×3 / ×4) & Expanding Ring VFX
     ------------------------------------------------------------------------ */
  function getBadgeTexture(color, count) {
    const key = `${color}:${count}`;
    if (badgeTexCache.has(key)) return badgeTexCache.get(key);
    const tex = trackTex(createBadgeTexture(`×${count}`, PLAYER_DEEP_HEX[color] || 0x1e1914));
    badgeTexCache.set(key, tex);
    return tex;
  }

  function clearUnusedBadges(activeKeys) {
    stackBadges.forEach((mesh, key) => {
      if (!activeKeys.has(key)) {
        mesh.visible = false;
      }
    });
  }

  function spawnRingEffect(x, y, z, colorHex, maxScale = 1.9, duration = 0.42) {
    if (prefersReducedMotion() || !ringPool.length) return;
    const slot = ringPool.find(r => !r.active);
    if (!slot) return;
    slot.active = true;
    slot.elapsed = 0;
    slot.duration = duration;
    slot.maxScale = maxScale;
    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = 0.88;
    slot.mesh.position.set(x, y + 0.03, z);
    slot.mesh.scale.set(0.45, 1, 0.45);
    slot.mesh.visible = true;
    ensureLoopRunning();
  }

  /* ------------------------------------------------------------------------
     6. Sync Complete Board State (called by script.js on renderTokens/highlights)
     ------------------------------------------------------------------------ */
  function syncState(state, options = {}) {
    if (!isReady || !state || !Array.isArray(state.tokens)) return;
    lastState = state;
    if (options.snap === true) activeTweens.clear();
    requestShadowUpdate();
    ensureLoopRunning();

    const C = getConstants();
    if (!C) return;

    // Group tokens by cell for clean non-overlapping stacking
    const groups = new Map();
    const tokenById = new Map();

    state.tokens.forEach(token => {
      if (!token || !token.id) return;
      tokenById.set(token.id, token);
      const slot = getSlotWorldPos(token);
      if (!groups.has(slot.key)) {
        groups.set(slot.key, { x: slot.x, y: slot.y, z: slot.z, tokens: [], colorCounts: {} });
      }
      const g = groups.get(slot.key);
      g.tokens.push(token);
      g.colorCounts[token.color] = (g.colorCounts[token.color] || 0) + 1;
    });

    const activeBadgeKeys = new Set();

    groups.forEach((group, key) => {
      const count = group.tokens.length;
      const layout = STACK_LAYOUTS[Math.min(4, Math.max(1, count))];

      group.tokens.forEach((token, idx) => {
        const entry = pawnMap.get(token.id);
        if (!entry) return;

        const [ox, oz] = layout.offsets[idx] || [0, 0];
        entry.baseY = group.y;
        entry.targetPos.set(group.x + ox, group.y, group.z + oz);
        entry.targetScale = layout.scale;
        entry.containerKey = key;

        // Always guarantee pawn root is visible and flush on board
        entry.root.visible = true;
        entry.bodyGroup.visible = true;
        entry.shadow.visible = true;

        // Immediately snap non-animating pawns so board stays exact
        if (!activeTweens.has(token.id)) {
          entry.root.position.copy(entry.targetPos);
        }

        // Keep hitbox generously clickable even when stacked
        const hitScale = count > 1 ? Math.max(0.68, layout.scale * 1.05) : 1.0;
        entry.hitbox.scale.set(hitScale, Math.max(0.85, layout.scale), hitScale);
      });

      // Discreet 3D floating badge for 2+ same-color tokens (bridges/stacks)
      if (count >= 2 && !key.startsWith("base:")) {
        const dominant = Object.entries(group.colorCounts).sort((a, b) => b[1] - a[1])[0];
        if (dominant && dominant[1] >= 2) {
          activeBadgeKeys.add(key);
          let badge = stackBadges.get(key);
          const tex = getBadgeTexture(dominant[0], dominant[1]);
          if (!badge) {
            const mat = trackMat(new THREE.MeshBasicMaterial({
              map: tex,
              transparent: true,
              depthTest: false
            }));
            badge = new THREE.Mesh(badgePlaneGeo, mat);
            badge.renderOrder = 25;
            scene.add(badge);
            stackBadges.set(key, badge);
          } else {
            badge.material.map = tex;
            badge.material.needsUpdate = true;
          }
          badge.visible = true;
          badge.position.set(group.x + 0.34, group.y + 1.06, group.z - 0.14);
        }
      }
    });

    clearUnusedBadges(activeBadgeKeys);

    // Sync active house subtle glow
    const activeColor = options.activeColor !== undefined
      ? options.activeColor
      : (C.PLAYER_ORDER[state.currentPlayerIndex] || null);
    currentActiveColor = activeColor;
    C.PLAYER_ORDER.forEach(c => {
      const m = houseFrameMaterials[c];
      if (!m) return;
      const baseGlow = houseBaseEmissive[c] || 0;
      m.emissiveIntensity = (c === activeColor && !state.winner) ? baseGlow + 0.14 : baseGlow;
    });

    if (options.legalMoveKeys) {
      updateLegalMoves(options.legalMoveKeys, activeColor);
    } else if (state.diceRolled && !state.winner && Array.isArray(state.legalMoves)) {
      const canAct = options.canInteract !== false;
      const keys = canAct ? state.legalMoves.map(m => `${activeColor}-${m.tokenIndex}`) : [];
      updateLegalMoves(keys, activeColor);
    } else {
      updateLegalMoves([], activeColor);
    }
  }

  function buildGhostTarget() {
    if (!scene || ghostGroup) return;
    ghostGroup = new THREE.Group();
    ghostGroup.visible = false;
    ghostGroup.renderOrder = 18;

    const ringGeo = trackGeo(new THREE.RingGeometry(0.30, 0.45, 36));
    ringGeo.rotateX(-Math.PI / 2);
    ghostRingMat = trackMat(new THREE.MeshBasicMaterial({
      color: COLORS.coral,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthWrite: false
    }));
    const ringMesh = new THREE.Mesh(ringGeo, ghostRingMat);
    ringMesh.position.y = 0.045;
    ghostGroup.add(ringMesh);

    const fillGeo = trackGeo(new THREE.CircleGeometry(0.30, 32));
    fillGeo.rotateX(-Math.PI / 2);
    ghostFillMat = trackMat(new THREE.MeshBasicMaterial({
      color: COLORS.coral,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.22,
      depthWrite: false
    }));
    const fillMesh = new THREE.Mesh(fillGeo, ghostFillMat);
    fillMesh.position.y = 0.038;
    ghostGroup.add(fillMesh);

    ghostPawnMat = trackMat(new THREE.MeshStandardMaterial({
      color: COLORS.coral,
      roughness: 0.35,
      metalness: 0.08,
      transparent: true,
      opacity: 0.36,
      depthWrite: false
    }));
    const bodyGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.23, 0.50, 20));
    const bodyMesh = new THREE.Mesh(bodyGeo, ghostPawnMat);
    bodyMesh.position.y = 0.26;
    ghostGroup.add(bodyMesh);

    const headGeo = trackGeo(new THREE.SphereGeometry(0.155, 18, 14));
    const headMesh = new THREE.Mesh(headGeo, ghostPawnMat);
    headMesh.position.y = 0.62;
    ghostGroup.add(headMesh);

    scene.add(ghostGroup);
  }

  function clearGhostTarget() {
    ghostPawnKey = null;
    ghostMode = "normal";
    if (ghostGroup) ghostGroup.visible = false;
  }

  function updateGhostTargetForPawn(entry) {
    if (!ghostGroup || !entry || !entry.isLegal || !lastState || !lastState.diceRolled || lastState.winner) {
      clearGhostTarget();
      return;
    }
    const C = getConstants();
    const R = window.LudoRules;
    if (!C || !R || !Array.isArray(lastState.tokens)) {
      clearGhostTarget();
      return;
    }
    const diceVal = Number(lastState.diceValue);
    if (!Number.isInteger(diceVal) || !R.isLegalMove(lastState, entry.color, entry.tokenIndex, diceVal)) {
      clearGhostTarget();
      return;
    }
    const token = lastState.tokens.find(t => t && t.color === entry.color && t.tokenIndex === entry.tokenIndex);
    if (!token) {
      clearGhostTarget();
      return;
    }
    const targetPos = R.getTargetPosition(token.position, diceVal);
    if (targetPos === null || targetPos === undefined) {
      clearGhostTarget();
      return;
    }

    const analysis = typeof R.analyserCaseArrivee === "function"
      ? R.analyserCaseArrivee(lastState, entry.color, targetPos)
      : null;

    let mode = "normal";
    if (targetPos === C.FINISH_POSITION) {
      mode = "finish";
    } else if (analysis && !analysis.estProtegee && Array.isArray(analysis.adversaires) && analysis.adversaires.length > 0) {
      mode = "capture";
    }

    const dest = getWorldPosForPosition(entry.color, targetPos, entry.tokenIndex);
    ghostGroup.position.set(dest.x, TILE_TOP_Y, dest.z);
    ghostGroup.scale.set(1, 1, 1);
    ghostMode = mode;
    ghostPawnKey = entry.id;

    if (mode === "capture") {
      ghostRingMat.color.setHex(0xea2b1e);
      ghostFillMat.color.setHex(0xea2b1e);
      ghostPawnMat.color.setHex(0xea2b1e);
      ghostRingMat.opacity = 0.92;
      ghostFillMat.opacity = 0.28;
      ghostPawnMat.opacity = 0.42;
    } else if (mode === "finish") {
      ghostRingMat.color.setHex(0xf4be2e);
      ghostFillMat.color.setHex(0xffda5c);
      ghostPawnMat.color.setHex(0xf4be2e);
      ghostRingMat.opacity = 0.94;
      ghostFillMat.opacity = 0.30;
      ghostPawnMat.opacity = 0.44;
    } else {
      const pHex = PLAYER_HEX[entry.color] || COLORS.coral;
      ghostRingMat.color.setHex(COLORS.coral);
      ghostFillMat.color.setHex(COLORS.coral);
      ghostPawnMat.color.setHex(pHex);
      ghostRingMat.opacity = 0.78;
      ghostFillMat.opacity = 0.18;
      ghostPawnMat.opacity = 0.32;
    }

    ghostGroup.visible = true;
  }

  function updateLegalMoves(pawnKeys = [], activeColor = null) {
    const set = new Set(pawnKeys);
    pawnMap.forEach(entry => {
      const legal = set.has(entry.id);
      entry.isLegal = legal;
      entry.haloGroup.visible = legal;
      if (!legal) {
        entry.bodyGroup.rotation.z = 0;
      }
    });
    if (ghostPawnKey && !set.has(ghostPawnKey)) {
      clearGhostTarget();
    }
    if (activeColor) currentActiveColor = activeColor;
  }

  /* ------------------------------------------------------------------------
     7. Smooth Facing-Aware Per-Skin Move, Capture & Die Roll Animations
     ------------------------------------------------------------------------ */
  function getPlayerSkinProfile(color) {
    const info = normalizeSkinEntry(activeSkinMap[color]);
    return {
      ...info,
      profile: getSkinAnimProfile(info.skinId)
    };
  }

  function animateStep(color, tokenIndex, fromPosition, toPosition, durationMs = 200) {
    if (!isReady) return;
    const tokenId = `${color}-${tokenIndex}`;
    const entry = pawnMap.get(tokenId);
    if (!entry) return;

    const start = getWorldPosForPosition(color, fromPosition, tokenIndex);
    const end = getWorldPosForPosition(color, toPosition, tokenIndex);
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    if (Math.hypot(dx, dz) > 0.01) {
      entry.targetYaw = Math.atan2(dx, dz);
    }

    // Mettre à jour targetPos immédiatement pour que la fin du tween ne ramène jamais le pion en arrière
    entry.baseY = end.y;
    entry.targetPos.set(end.x, end.y, end.z);
    entry.root.visible = true;
    entry.bodyGroup.visible = true;
    entry.shadow.visible = true;
    requestShadowUpdate();
    ensureLoopRunning();

    if (prefersReducedMotion()) {
      entry.yaw = entry.targetYaw;
      entry.bodyGroup.rotation.y = entry.yaw;
      entry.root.position.copy(entry.targetPos);
      return;
    }

    const isExit = fromPosition === -1;
    const { profile } = getPlayerSkinProfile(color);
    const moveStyle = profile.moveStyle || "hop";

    let arcHeight = isExit ? 1.85 : 0.92;
    let duration = Math.max(0.10, durationMs / 1000);
    if (moveStyle === "glide") arcHeight = isExit ? 1.15 : 0.14;
    else if (moveStyle === "noble" || moveStyle === "royal") arcHeight = isExit ? 2.15 : 1.32;
    else if (moveStyle === "dash") {
      arcHeight = isExit ? 0.95 : 0.22;
      duration = Math.max(0.08, duration * 0.78);
      spawnDashBeam(start.x, start.y, start.z, end.x, end.y, end.z, 0x38e8ff);
      spawnDashBeam(start.x, start.y + 0.06, start.z, end.x, end.y + 0.06, end.z, PLAYER_HEX[color] || 0x38e8ff);
    } else if (moveStyle === "voxel_hop") arcHeight = isExit ? 1.95 : 1.05;
    else if (moveStyle === "levitate") arcHeight = isExit ? 1.90 : 1.02;
    else if (moveStyle === "heavy") arcHeight = isExit ? 1.35 : 0.46;
    else if (moveStyle === "drift") arcHeight = isExit ? 1.65 : 0.74;
    else if (moveStyle === "march") arcHeight = isExit ? 1.75 : 0.68;

    emitSkinParticles(color, start.x, start.y, start.z, "step");

    activeTweens.set(tokenId, {
      type: isExit ? "exit" : "step",
      moveStyle,
      color,
      startX: start.x,
      startY: start.y,
      startZ: start.z,
      endX: end.x,
      endY: end.y,
      endZ: end.z,
      arcHeight,
      trailAccum: 0.05,
      elapsed: 0,
      duration
    });
  }

  function animateLanding(color, tokenIndex) {
    if (!isReady || prefersReducedMotion()) return;
    const tokenId = `${color}-${tokenIndex}`;
    const entry = pawnMap.get(tokenId);
    if (!entry) return;
    const { profile } = getPlayerSkinProfile(color);
    entry.landingSquash = profile.moveStyle === "heavy" ? 1.45 : (profile.moveStyle === "glide" ? 0.35 : 1.0);
    const ringHex = profile.moveStyle === "dash" ? 0x38e8ff
      : (profile.moveStyle === "noble" || profile.moveStyle === "royal") ? 0xf0c954
      : (PLAYER_HEX[color] || COLORS.ivoryRim);
    spawnRingEffect(entry.targetPos.x, entry.baseY, entry.targetPos.z, ringHex, profile.moveStyle === "heavy" ? 1.9 : 1.55, 0.34);
    requestShadowUpdate();
    ensureLoopRunning();
  }

  function highlightLastArrival(color, tokenIndex, durationMs = 1200) {
    if (!isReady || !arrivalRingGroup || !arrivalRingMat) return;
    const tokenId = `${color}-${tokenIndex}`;
    const entry = pawnMap.get(tokenId);
    if (!entry) return;
    const pHex = PLAYER_HEX[color] || COLORS.goldAccent;
    arrivalRingMat.color.setHex(pHex);
    arrivalRingGroup.position.set(entry.targetPos.x, (entry.baseY || TILE_TOP_Y) + 0.032, entry.targetPos.z);
    arrivalRingGroup.scale.set(1, 1, 1);
    arrivalRingGroup.visible = true;
    arrivalDuration = Math.max(0.4, (Number(durationMs) || 1200) / 1000);
    arrivalTimer = arrivalDuration;
    ensureLoopRunning();
  }

  function animateCapture(victimColor, victimTokenIndex, fromPosition, durationMs = 460, capturerColor = null) {
    if (!isReady || prefersReducedMotion()) return;
    const tokenId = `${victimColor}-${victimTokenIndex}`;
    const entry = pawnMap.get(tokenId);
    if (!entry) return;

    const start = getWorldPosForPosition(victimColor, fromPosition, victimTokenIndex);
    const end = getWorldPosForPosition(victimColor, -1, victimTokenIndex);
    const attacker = capturerColor || currentActiveColor || victimColor;
    const { skinFlag, profile } = getPlayerSkinProfile(attacker);
    const killStyle = profile.killStyle || "bounce";

    if (killStyle === "freeze") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0x63b8e8, 2.45, 0.52);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, 0xffffff, 1.75, 0.36);
      entry.shiverTimer = 0.45;
      shakeIntensity = 0.16;
    } else if (killStyle === "royal_flash") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0xf0c954, 2.65, 0.50);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, 0xfff3b0, 1.85, 0.32);
      shakeIntensity = 0.24;
    } else if (killStyle === "electric") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0x38e8ff, 2.60, 0.42);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, PLAYER_HEX[attacker] || 0x38e8ff, 1.95, 0.30);
      shakeIntensity = 0.28;
    } else if (killStyle === "supernova") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0x8b6fff, 2.75, 0.56);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, 0xf0c954, 2.05, 0.42);
      shakeIntensity = 0.24;
    } else if (killStyle === "seismic") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0x1d8a68, 2.85, 0.54);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, 0xe8b93c, 1.95, 0.38);
      shakeIntensity = 0.32;
    } else if (killStyle === "petal_swirl") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0xf4a6be, 2.55, 0.56);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, 0xffffff, 1.85, 0.42);
      shakeIntensity = 0.14;
    } else if (killStyle === "imperial") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0x141418, 2.75, 0.52);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, 0xf0c954, 2.25, 0.46);
      shakeIntensity = 0.28;
    } else if (killStyle === "tricolor") {
      const fCols = getSkin3D("flag").particles(PLAYER_HEX[attacker] || 0xe54534, skinFlag).colors;
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, fCols[0] || COLORS.coral, 2.45, 0.46);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, fCols[1] || 0xffffff, 1.85, 0.36);
      shakeIntensity = 0.22;
    } else if (killStyle === "block_break") {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, 0x4fa83b, 2.40, 0.44);
      spawnRingEffect(start.x, TILE_TOP_Y + 0.02, start.z, 0xb8844a, 1.75, 0.34);
      shakeIntensity = 0.26;
    } else {
      spawnRingEffect(start.x, TILE_TOP_Y, start.z, COLORS.coral, 2.35, 0.48);
      shakeIntensity = 0.22;
    }

    emitSkinParticles(attacker, start.x, TILE_TOP_Y, start.z, "capture");

    const dx = end.x - start.x;
    const dz = end.z - start.z;
    if (Math.hypot(dx, dz) > 0.01) entry.targetYaw = Math.atan2(dx, dz);

    entry.baseY = end.y;
    entry.targetPos.set(end.x, end.y, end.z);
    requestShadowUpdate();
    ensureLoopRunning();

    activeTweens.set(tokenId, {
      type: "capture",
      killStyle,
      startX: start.x,
      startY: start.y,
      startZ: start.z,
      endX: end.x,
      endY: end.y,
      endZ: end.z,
      arcHeight: killStyle === "seismic" ? 3.25 : 2.85,
      elapsed: 0,
      duration: Math.max(0.28, durationMs / 1000)
    });
  }

  function rollDie(value) {
    if (!isReady || !diceGroup || !diceCube) return;
    const safeVal = Math.min(6, Math.max(1, Math.round(Number(value) || 1)));
    diceTargetValue = safeVal;
    const gameScreen = document.getElementById("gameScreen");
    if (gameScreen && gameScreen.dataset.tableMode === "true" && viewMode === "top") {
      // Table Mode uses the 4 fixed corner 3D CSS dice docks; keep center goal unobstructed
      return;
    }
    const target = getDiceTargetRotation(safeVal);
    requestShadowUpdate();
    ensureLoopRunning();
    if (prefersReducedMotion()) {
      diceGroup.visible = true;
      diceGroup.scale.set(1, 1, 1);
      diceCube.rotation.copy(target);
      diceAnim = null;
      diceVisibleTimer = 1.9;
      return;
    }
    const tau = Math.PI * 2;
    const normX = ((diceCube.rotation.x % tau) + tau) % tau;
    const normY = ((diceCube.rotation.y % tau) + tau) % tau;
    const normZ = ((diceCube.rotation.z % tau) + tau) % tau;
    diceGroup.visible = true;
    diceGroup.scale.set(1, 1, 1);
    diceVisibleTimer = 2.1;
    diceAnim = {
      elapsed: 0,
      duration: 0.50,
      targetValue: safeVal,
      startRotX: normX,
      startRotY: normY,
      startRotZ: normZ,
      endRotX: target.x + tau,
      endRotY: target.y + tau,
      endRotZ: target.z
    };
  }

  /* ------------------------------------------------------------------------
     8. Adaptive Camera Framing (Solo/Online 3D vs Table Mode Top-Down)
     ------------------------------------------------------------------------ */
  function setViewMode(mode) {
    const next = mode === "top" ? "top" : "3d";
    if (viewMode === next && cameraInitialized) return;
    viewMode = next;
    updateCameraTarget(false);
  }

  function updateCameraTarget(instant = false) {
    if (!container || !camera) return;
    const rect = container.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const aspect = w / h;

    camera.aspect = aspect;
    camera.updateProjectionMatrix();

    // Exact 8-corner frustum fit for the 16.26-unit board + tallest pawn crowns (1.44y)
    // Guarantees maximum screen presence on desktop (~+12% tighter vs legacy) with zero clipped edges
    const halfSpan = 8.13;
    const minY = -0.25;
    const maxY = 1.44;
    const targetNdc = viewMode === "top" ? 0.95 : (aspect >= 0.9 ? 0.95 : 0.94);

    if (viewMode === "top") {
      camTargetFov = 19;
      const vRad = THREE.MathUtils.degToRad(camTargetFov * 0.5);
      const hTan = Math.tan(vRad) * aspect;
      const distV = (halfSpan / targetNdc) / Math.tan(vRad);
      const distH = (halfSpan / targetNdc) / hTan;
      const dist = Math.max(distV, distH);
      _targetCamPos.set(0, dist, 0.01);
    } else {
      camTargetFov = aspect < 0.78 ? 36 : 33;
      const tiltRad = THREE.MathUtils.degToRad(52); // ~52° from horizontal (Clubhouse sweet spot)
      const sinT = Math.sin(tiltRad);
      const cosT = Math.cos(tiltRad);
      const probeCam = new THREE.PerspectiveCamera(camTargetFov, aspect, 0.5, 160);
      const probeVec = new THREE.Vector3();

      let lo = 18;
      let hi = 64;
      for (let iter = 0; iter < 12; iter++) {
        const mid = (lo + hi) * 0.5;
        probeCam.position.set(0, mid * sinT, mid * cosT);
        probeCam.lookAt(_camLookAt);
        probeCam.updateMatrixWorld(true);
        let fits = true;
        for (let sx = -1; sx <= 1 && fits; sx += 2) {
          for (let sz = -1; sz <= 1 && fits; sz += 2) {
            for (let yi = 0; yi < 2 && fits; yi++) {
              probeVec.set(sx * halfSpan, yi === 0 ? minY : maxY, sz * halfSpan).project(probeCam);
              if (Math.abs(probeVec.x) > targetNdc || Math.abs(probeVec.y) > targetNdc) {
                fits = false;
              }
            }
          }
        }
        if (fits) hi = mid;
        else lo = mid;
      }
      const dist = hi;
      _targetCamPos.set(0, dist * sinT, dist * cosT);
    }

    if (instant || !cameraInitialized || prefersReducedMotion()) {
      camCurrentPos.copy(_targetCamPos);
      camCurrentFov = camTargetFov;
      camera.fov = camCurrentFov;
      camera.position.copy(camCurrentPos);
      camera.lookAt(_camLookAt);
      camera.updateProjectionMatrix();
      cameraInitialized = true;
    }
  }

  let orientationResizeTimer = 0;

  function handleResize() {
    if (!container || !renderer || !camera || disposed) return;
    const rect = container.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    renderer.setPixelRatio(getTargetPixelRatio());
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    updateCameraTarget(false);
    requestShadowUpdate();
  }

  function handleOrientationChange() {
    window.requestAnimationFrame(handleResize);
    window.clearTimeout(orientationResizeTimer);
    orientationResizeTimer = window.setTimeout(handleResize, 160);
  }

  /* ------------------------------------------------------------------------
     9. Pointer / Touch Raycasting (Zero Missed Clicks!)
     ------------------------------------------------------------------------ */
  function updatePointerNDC(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    _vec2.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    _vec2.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  function pickPawn(event) {
    if (!renderer || !camera) return null;
    if (!updatePointerNDC(event)) return null;
    raycaster.setFromCamera(_vec2, camera);
    const hits = raycaster.intersectObjects(hitboxes, false);
    if (!hits.length) return null;

    // Prefer a legal-move pawn when multiple hitboxes overlap along the ray
    for (const hit of hits) {
      const entry = pawnMap.get(hit.object.userData.pawnKey);
      if (entry && entry.isLegal) return entry;
    }
    return pawnMap.get(hits[0].object.userData.pawnKey) || null;
  }

  function onPointerDown(event) {
    if (disposed || !isReady) return;
    const picked = pickPawn(event);
    if (!picked) return;
    if (picked.isLegal) clearGhostTarget();
    if (typeof onSelectToken === "function") {
      onSelectToken(picked.color, picked.tokenIndex);
    }
  }

  function onPointerMove(event) {
    if (disposed || !isReady || event.pointerType === "touch") return;
    const now = performance.now();
    if (now - lastPointerMoveAt < 33) return;
    lastPointerMoveAt = now;

    const picked = pickPawn(event);
    if (picked && picked.isLegal) {
      hoveredPawnKey = picked.id;
      renderer.domElement.style.cursor = "pointer";
      updateGhostTargetForPawn(picked);
    } else {
      hoveredPawnKey = null;
      renderer.domElement.style.cursor = "default";
      clearGhostTarget();
    }
  }

  function onPointerLeave() {
    hoveredPawnKey = null;
    clearGhostTarget();
    if (renderer && renderer.domElement) {
      renderer.domElement.style.cursor = "default";
    }
  }

  /* ------------------------------------------------------------------------
     10. Software-WebGL-Safe Animation Loop
     ------------------------------------------------------------------------ */
  function afterDraw(cb) {
    try {
      const gl = renderer.getContext();
      if (gl && typeof gl.fenceSync === "function") {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (st === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
        return;
      }
    } catch (_) {
      /* fallback below */
    }
    frameId = window.setTimeout(cb, 90);
  }

  function tick() {
    if (disposed || !renderer || !scene || !camera) return;
    if (shouldPauseLoop()) {
      frameId = 0;
      lastFrameTime = 0;
      return;
    }

    const now = performance.now();
    const dt = lastFrameTime ? Math.min(0.05, (now - lastFrameTime) / 1000) : 0.016;
    lastFrameTime = now;
    clockElapsed += dt;

    // 1. Damped camera transition (3D ↔ Table Top-Down)
    const camLambda = prefersReducedMotion() ? 60 : 7.5;
    camCurrentPos.x = THREE.MathUtils.damp(camCurrentPos.x, _targetCamPos.x, camLambda, dt);
    camCurrentPos.y = THREE.MathUtils.damp(camCurrentPos.y, _targetCamPos.y, camLambda, dt);
    camCurrentPos.z = THREE.MathUtils.damp(camCurrentPos.z, _targetCamPos.z, camLambda, dt);
    camCurrentFov = THREE.MathUtils.damp(camCurrentFov, camTargetFov, camLambda, dt);

    if (Math.abs(camera.fov - camCurrentFov) > 0.01) {
      camera.fov = camCurrentFov;
      camera.updateProjectionMatrix();
    }

    let sx = 0;
    let sy = 0;
    if (shakeIntensity > 0.002) {
      sx = (Math.random() - 0.5) * shakeIntensity;
      sy = (Math.random() - 0.5) * shakeIntensity;
      shakeIntensity = THREE.MathUtils.damp(shakeIntensity, 0, 14, dt);
    } else {
      shakeIntensity = 0;
    }

    camera.position.set(camCurrentPos.x + sx, camCurrentPos.y + sy, camCurrentPos.z);
    camera.lookAt(_camLookAt);

    // 2. Facing-aware per-skin step/exit/capture tweens
    activeTweens.forEach((tw, tokenId) => {
      const entry = pawnMap.get(tokenId);
      if (!entry) {
        activeTweens.delete(tokenId);
        return;
      }
      tw.elapsed += dt;
      const t = Math.min(1, tw.elapsed / tw.duration);
      const style = tw.moveStyle || "hop";

      let ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      let arc = Math.sin(t * Math.PI) * tw.arcHeight;
      let swayX = 0;
      let swayZ = 0;

      if (tw.type !== "capture") {
        if (style === "voxel_hop") {
          ease = Math.round(ease * 4) / 4 * 0.22 + ease * 0.78;
          arc = Math.pow(Math.sin(t * Math.PI), 0.72) * tw.arcHeight;
        } else if (style === "glide") {
          ease = 1 - Math.pow(1 - t, 3);
          arc = Math.sin(t * Math.PI) * tw.arcHeight;
        } else if (style === "dash") {
          ease = 1 - Math.pow(1 - t, 4);
        } else if (style === "drift") {
          const wave = Math.sin(t * Math.PI * 2) * 0.16;
          const dx = tw.endX - tw.startX;
          const dz = tw.endZ - tw.startZ;
          const len = Math.max(0.001, Math.hypot(dx, dz));
          swayX = (-dz / len) * wave;
          swayZ = (dx / len) * wave;
        } else if (style === "levitate" && entry.orbitGroup) {
          entry.orbitGroup.rotation.y += dt * 6.5;
        } else if (style === "heavy") {
          ease = t * t * (3 - 2 * t);
        }
      }

      const x = THREE.MathUtils.lerp(tw.startX, tw.endX, ease) + swayX;
      const z = THREE.MathUtils.lerp(tw.startZ, tw.endZ, ease) + swayZ;
      const groundY = THREE.MathUtils.lerp(tw.startY, tw.endY, ease);

      entry.root.position.set(x, groundY, z);
      entry.bodyGroup.position.y = arc;
      entry.shadow.scale.setScalar(Math.max(0.55, 1 - arc * 0.20));
      entry.shadowMat.opacity = Math.max(0.20, 0.56 - arc * 0.16);

      // Continuous per-skin 3D movement trail behind advancing pawn
      if (tw.type !== "capture" && !prefersReducedMotion()) {
        tw.trailAccum = (tw.trailAccum || 0) + dt;
        const info = normalizeSkinEntry(activeSkinMap[tw.color]);
        const tProf = getTrailProfile(info.skinId, PLAYER_HEX[tw.color], info.skinFlag);
        if (tw.trailAccum >= (tProf.interval || 0.03)) {
          tw.trailAccum = 0;
          const trailY = groundY + (tProf.shape === "dot" || tProf.shape === "comet" ? arc * 0.65 : 0);
          spawnTrailMark(tw.color, x, trailY, z, entry.targetYaw, t);
        }
      }

      // Smoothly turn pawn toward its direction of movement
      entry.yaw = lerpAngle(entry.yaw, entry.targetYaw, Math.min(1, dt * (style === "voxel_hop" ? 26 : 16)));
      entry.bodyGroup.rotation.y = entry.yaw;

      if (tw.type === "capture") {
        entry.bodyGroup.rotation.z = Math.sin(t * Math.PI * 2) * (tw.killStyle === "freeze" ? 0.18 : 0.44);
        if (tw.killStyle === "freeze") {
          entry.bodyGroup.position.x = Math.sin(t * Math.PI * 16) * 0.09;
        }
      } else if (style === "march") {
        entry.bodyGroup.rotation.z = Math.sin(t * Math.PI * 2) * 0.14;
      } else if (style === "drift") {
        entry.bodyGroup.rotation.z = Math.sin(t * Math.PI * 2) * 0.18;
      } else if (style === "noble" || style === "royal") {
        entry.bodyGroup.rotation.z = 0;
        entry.bodyGroup.rotation.x = Math.sin(t * Math.PI) * 0.10;
      } else {
        entry.bodyGroup.rotation.z = (tw.startX - tw.endX) * Math.sin(t * Math.PI) * 0.10;
      }

      if (t >= 1) {
        activeTweens.delete(tokenId);
        entry.root.position.copy(entry.targetPos);
        entry.bodyGroup.position.set(0, 0, 0);
        entry.bodyGroup.rotation.set(0, entry.targetYaw, 0);
        entry.yaw = entry.targetYaw;
        entry.shadow.scale.setScalar(entry.targetScale);
        entry.shadowMat.opacity = 0.56;
        requestShadowUpdate();
      } else {
        requestShadowUpdate();
      }
    });

    // 3. Pawns idle bob (legal moves), facing settle, hover lift, squash & stretch, halo pulse
    const pulseWave = (Math.sin(clockElapsed * 5.2) + 1) * 0.5;
    pawnMap.forEach(entry => {
      const targetHover = (entry.isLegal && hoveredPawnKey === entry.id) ? 0.14 : 0;
      entry.hoverLift = THREE.MathUtils.damp(entry.hoverLift, targetHover, 14, dt);

      if (entry.landingSquash > 0.01) {
        entry.landingSquash = THREE.MathUtils.damp(entry.landingSquash, 0, 12, dt);
      } else {
        entry.landingSquash = 0;
      }

      const sq = entry.landingSquash * Math.sin(clockElapsed * 30) * 0.14;
      const baseScale = entry.targetScale;
      entry.bodyGroup.scale.set(
        baseScale * (1 + sq * 0.8),
        baseScale * (1 - sq),
        baseScale * (1 + sq * 0.8)
      );

      if (!activeTweens.has(entry.id)) {
        entry.yaw = lerpAngle(entry.yaw, entry.targetYaw, Math.min(1, dt * 8));
        entry.bodyGroup.rotation.y = entry.yaw;
        if (entry.shiverTimer > 0) {
          entry.shiverTimer = Math.max(0, entry.shiverTimer - dt);
          entry.bodyGroup.position.x = Math.sin(clockElapsed * 64) * 0.055 * (entry.shiverTimer / 0.45);
        } else {
          entry.bodyGroup.position.x = 0;
        }
        const legalBob = (entry.isLegal && !prefersReducedMotion())
          ? Math.abs(Math.sin(clockElapsed * 3.8 + entry.bobPhase)) * 0.12
          : 0;
        entry.bodyGroup.position.y = legalBob + entry.hoverLift;
        entry.shadow.scale.setScalar(baseScale * Math.max(0.75, 1 - (legalBob + entry.hoverLift) * 0.5));
      }

      if (entry.haloGroup.visible) {
        const hs = baseScale * (0.98 + pulseWave * 0.16);
        entry.haloGroup.scale.set(hs, 1, hs);
      }

      if (entry.orbitGroup && !prefersReducedMotion() && !activeTweens.has(entry.id)) {
        entry.orbitGroup.rotation.y += dt * 1.15;
      }
    });

    // 4. Billboard stack badges facing camera cleanly
    stackBadges.forEach(badge => {
      if (badge.visible) badge.quaternion.copy(camera.quaternion);
    });

    // 5. Pooled expanding landing/capture rings (zero allocation/dispose)
    for (let i = 0; i < ringPool.length; i++) {
      const fx = ringPool[i];
      if (!fx.active) continue;
      fx.elapsed += dt;
      const t = fx.elapsed / fx.duration;
      if (t >= 1) {
        fx.active = false;
        fx.mesh.visible = false;
      } else {
        const easeOut = 1 - Math.pow(1 - t, 3);
        const s = THREE.MathUtils.lerp(0.45, fx.maxScale, easeOut);
        fx.mesh.scale.set(s, 1, s);
        fx.mat.opacity = 0.88 * (1 - t);
      }
    }

    // 5A-bis. Subtle arrival highlight ring (~1.2s)
    if (arrivalRingGroup && arrivalRingGroup.visible) {
      arrivalTimer -= dt;
      if (arrivalTimer <= 0) {
        arrivalRingGroup.visible = false;
        arrivalTimer = 0;
      } else {
        const prog = 1 - (arrivalTimer / arrivalDuration);
        const pulse = 0.96 + Math.sin(clockElapsed * 7.5) * 0.10;
        const fade = Math.min(1, arrivalTimer / 0.35);
        arrivalRingGroup.scale.set(pulse, 1, pulse);
        if (arrivalRingMat) arrivalRingMat.opacity = 0.88 * fade * (0.78 + 0.22 * (1 - prog));
        if (arrivalRingOuterMat) arrivalRingOuterMat.opacity = 0.72 * fade;
      }
    }

    // 5B. Pooled 3D step/capture particles
    for (let i = 0; i < particlePool.length; i++) {
      const pt = particlePool[i];
      if (!pt.active) continue;
      pt.elapsed += dt;
      const t = pt.elapsed / pt.duration;
      if (t >= 1) {
        pt.active = false;
        pt.mesh.visible = false;
        continue;
      }
      pt.vy -= pt.gravity * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y = Math.max(TILE_TOP_Y + 0.02, pt.mesh.position.y + pt.vy * dt);
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.rotation.x += pt.rotSpeedX * dt;
      pt.mesh.rotation.y += pt.rotSpeedY * dt;
      const fade = 1 - t;
      pt.mat.opacity = Math.max(0, fade * 0.96);
      pt.mesh.scale.setScalar(Math.max(0.001, pt.baseScale * (0.45 + fade * 0.72)));
    }

    // 5C. Pooled neon dash beams
    for (let i = 0; i < dashBeamPool.length; i++) {
      const bm = dashBeamPool[i];
      if (!bm.active) continue;
      bm.elapsed += dt;
      const t = bm.elapsed / bm.duration;
      if (t >= 1) {
        bm.active = false;
        bm.mesh.visible = false;
        continue;
      }
      bm.mat.opacity = Math.max(0, (1 - t) * 0.92);
    }

    // 5C-bis. Ghost Target ring pulse
    if (ghostGroup && ghostGroup.visible) {
      if (prefersReducedMotion()) {
        ghostGroup.scale.set(1, 1, 1);
      } else if (ghostMode === "capture") {
        const w = (Math.sin(clockElapsed * 8.5) + 1) * 0.5;
        const s = 0.94 + w * 0.18;
        ghostGroup.scale.set(s, 1, s);
        ghostRingMat.opacity = 0.65 + w * 0.35;
        ghostFillMat.opacity = 0.18 + w * 0.18;
      } else if (ghostMode === "finish") {
        const w = (Math.sin(clockElapsed * 5.2) + 1) * 0.5;
        const s = 0.96 + w * 0.12;
        ghostGroup.scale.set(s, 1, s);
        ghostRingMat.opacity = 0.72 + w * 0.26;
        ghostFillMat.opacity = 0.20 + w * 0.16;
      } else {
        const w = (Math.sin(clockElapsed * 3.2) + 1) * 0.5;
        const s = 0.97 + w * 0.06;
        ghostGroup.scale.set(s, 1, s);
        ghostRingMat.opacity = 0.66 + w * 0.20;
      }
    }

    // 5D. Pooled continuous 3D trail marks
    for (let i = 0; i < trailPool.length; i++) {
      const tr = trailPool[i];
      if (!tr.active) continue;
      tr.elapsed += dt;
      const t = tr.elapsed / tr.duration;
      if (t >= 1) {
        tr.active = false;
        tr.mesh.visible = false;
        continue;
      }
      const fade = 1 - t;
      tr.mat.opacity = Math.max(0, tr.baseOpacity * fade);
      if (tr.shrink) {
        const s = Math.max(0.05, fade);
        tr.mesh.scale.set(tr.sx * s, tr.sy * s, tr.sz * s);
      } else {
        tr.mesh.scale.set(tr.sx * (0.45 + 0.55 * fade), tr.sy, tr.sz);
      }
    }

    // 6. Optional 3D dice animation
    if (diceGroup && diceGroup.visible) {
      requestShadowUpdate();
      if (diceAnim) {
        diceAnim.elapsed += dt;
        const t = Math.min(1, diceAnim.elapsed / diceAnim.duration);
        const ease = 1 - Math.pow(1 - t, 3);
        diceCube.rotation.set(
          THREE.MathUtils.lerp(diceAnim.startRotX, diceAnim.endRotX, ease),
          THREE.MathUtils.lerp(diceAnim.startRotY, diceAnim.endRotY, ease),
          THREE.MathUtils.lerp(diceAnim.startRotZ, diceAnim.endRotZ, ease)
        );
        diceGroup.position.y = 2.0 + Math.sin(t * Math.PI) * 1.45;
        if (t >= 1) {
          diceCube.rotation.copy(getDiceTargetRotation(diceAnim.targetValue || diceTargetValue));
          diceAnim = null;
          diceGroup.position.y = 2.0;
        }
      } else {
        diceVisibleTimer -= dt;
        if (diceVisibleTimer <= 0.35) {
          const s = Math.max(0, diceVisibleTimer / 0.35);
          diceGroup.scale.setScalar(s);
        }
        if (diceVisibleTimer <= 0) {
          diceGroup.visible = false;
          requestShadowUpdate();
        }
      }
    }

    renderer.render(scene, camera);

    if (isSoftwareGl) afterDraw(tick);
    else frameId = window.requestAnimationFrame(tick);
  }

  function onContextLost(event) {
    event.preventDefault();
    isReady = false;
    window.cancelAnimationFrame(frameId);
    window.clearTimeout(frameId);
    document.body.classList.remove("has-board-3d");
    if (container) {
      const frame = container.closest(".board-frame");
      if (frame) frame.classList.remove("has-board-3d");
    }
    console.warn("monludo: contexte WebGL perdu — bascule temporaire vers le plateau HTML.");
  }

  function onContextRestored() {
    if (disposed || !renderer || !container) return;
    isReady = true;
    document.body.classList.add("has-board-3d");
    const frame = container.closest(".board-frame");
    if (frame) frame.classList.add("has-board-3d");
    handleResize();
    if (lastState) syncState(lastState, { snap: true });
    lastFrameTime = 0;
    tick();
  }

  /* ------------------------------------------------------------------------
     11. Public Lifecycle API
     ------------------------------------------------------------------------ */
  function init(options = {}) {
    if (isReady && !disposed) return true;
    const mountEl = options.container || document.getElementById("ludoBoard3D");
    if (!mountEl) return false;

    const webgl = detectSoftwareWebGL();
    if (!webgl.supported) {
      console.info("monludo: WebGL indisponible — repli propre sur le plateau HTML.");
      return false;
    }

    isSoftwareGl = webgl.isSoftware;
    container = mountEl;
    onSelectToken = typeof options.onSelectToken === "function" ? options.onSelectToken : null;
    if (options.viewMode === "top" || options.viewMode === "3d") viewMode = options.viewMode;
    disposed = false;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: "high-performance"
      });
    } catch (err) {
      console.warn("monludo: échec init WebGLRenderer — repli HTML.", err);
      return false;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.setPixelRatio(getTargetPixelRatio());
    maxAniso = getMaxAniso();
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.setClearColor(COLORS.bg, 0);
    renderer.domElement.className = "ludo-3d-canvas";
    renderer.domElement.style.touchAction = "manipulation";
    renderer.domElement.setAttribute("aria-label", "Plateau de jeu monludo en 3D");

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(33, 1, 0.5, 160);

    setupLighting();
    buildBoard();
    buildPawns();
    buildGhostTarget();

    handleResize();
    updateCameraTarget(true);

    if (!isSoftwareGl && typeof renderer.compile === "function") {
      try { renderer.compile(scene, camera); } catch (_) { /* non-fatal */ }
    }

    // Event bindings
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);
    renderer.domElement.addEventListener("webglcontextlost", onContextLost, false);
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored, false);

    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => handleResize());
      resizeObserver.observe(container);
    } else {
      window.addEventListener("resize", handleResize);
    }
    window.addEventListener("orientationchange", handleOrientationChange);
    document.addEventListener("visibilitychange", onVisibilityChange, false);

    isReady = true;
    document.body.classList.add("has-board-3d");
    const frame = container.closest(".board-frame");
    if (frame) frame.classList.add("has-board-3d");

    if (lastState) syncState(lastState);

    ensureLoopRunning();
    return true;
  }

  function setSkins(skinsByColor) {
    activeSkinMap = skinsByColor && typeof skinsByColor === "object" ? { ...skinsByColor } : {};
    if (isReady && scene) {
      applyAllSkins(false);
    }
    return activeSkinMap;
  }

  function dispose() {
    disposed = true;
    isReady = false;
    window.cancelAnimationFrame(frameId);
    window.clearTimeout(frameId);
    frameId = 0;

    window.clearTimeout(orientationResizeTimer);
    orientationResizeTimer = 0;
    window.removeEventListener("orientationchange", handleOrientationChange);
    document.removeEventListener("visibilitychange", onVisibilityChange, false);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    } else {
      window.removeEventListener("resize", handleResize);
    }

    if (renderer && renderer.domElement) {
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost, false);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored, false);
    }

    ringPool.forEach(fx => {
      if (scene) scene.remove(fx.mesh);
      fx.active = false;
    });
    ringPool.length = 0;
    if (arrivalRingGroup && scene) {
      scene.remove(arrivalRingGroup);
    }
    arrivalRingGroup = null;
    arrivalRingMat = null;
    arrivalRingOuterMat = null;
    arrivalTimer = 0;

    particlePool.forEach(pt => {
      if (scene) scene.remove(pt.mesh);
      pt.active = false;
    });
    particlePool.length = 0;
    particleGeos = null;

    dashBeamPool.forEach(bm => {
      if (scene) scene.remove(bm.mesh);
      bm.active = false;
    });
    dashBeamPool.length = 0;
    dashBeamGeo = null;

    trailPool.forEach(tr => {
      if (scene) scene.remove(tr.mesh);
      tr.active = false;
    });
    trailPool.length = 0;
    trailGeos = null;

    homePathTexCache.forEach(tex => {
      if (tex && typeof tex.dispose === "function") tex.dispose();
    });
    homePathTexCache.clear();
    Object.keys(homePathTileTexs).forEach(c => {
      homePathTileTexs[c] = null;
      if (homePathTileMats[c]) {
        homePathTileMats[c].map = null;
      }
    });

    Object.keys(houseLocalRes).forEach(c => disposeLocalBucket(houseLocalRes[c]));
    Object.keys(pawnLocalRes).forEach(c => disposeLocalBucket(pawnLocalRes[c]));
    Object.keys(activeSkinSig).forEach(c => { activeSkinSig[c] = ""; });

    disposableGeos.forEach(g => g.dispose());
    disposableMats.forEach(m => m.dispose());
    disposableTexs.forEach(t => t.dispose());
    disposableGeos.length = 0;
    disposableMats.length = 0;
    disposableTexs.length = 0;
    badgeTexCache.clear();
    stackBadges.clear();
    pawnMap.clear();
    hitboxes.length = 0;
    activeTweens.clear();
    ghostGroup = null;
    ghostRingMat = null;
    ghostFillMat = null;
    ghostPawnMat = null;
    ghostPawnKey = null;

    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
    if (pmremGenerator) {
      pmremGenerator.dispose();
      pmremGenerator = null;
    }
    if (renderer) {
      renderer.dispose();
      try {
        if (typeof renderer.forceContextLoss === "function") renderer.forceContextLoss();
      } catch (_) {}
      if (renderer.domElement && renderer.domElement.parentElement) {
        renderer.domElement.parentElement.removeChild(renderer.domElement);
      }
      renderer = null;
    }
    document.body.classList.remove("has-board-3d");
    if (container) {
      const frame = container.closest(".board-frame");
      if (frame) frame.classList.remove("has-board-3d");
    }
    scene = null;
    camera = null;
    container = null;
  }

  function reset(state) {
    activeTweens.clear();
    ringPool.forEach(fx => {
      fx.active = false;
      fx.mesh.visible = false;
    });
    if (arrivalRingGroup) {
      arrivalRingGroup.visible = false;
      arrivalTimer = 0;
    }
    particlePool.forEach(pt => {
      pt.active = false;
      pt.mesh.visible = false;
    });
    dashBeamPool.forEach(bm => {
      bm.active = false;
      bm.mesh.visible = false;
    });
    trailPool.forEach(tr => {
      tr.active = false;
      tr.mesh.visible = false;
    });
    diceAnim = null;
    diceVisibleTimer = 0;
    if (diceGroup) {
      diceGroup.visible = false;
      diceGroup.scale.set(0, 0, 0);
    }
    shakeIntensity = 0;
    hoveredPawnKey = null;
    clearGhostTarget();
    pawnMap.forEach(entry => {
      entry.root.visible = true;
      entry.bodyGroup.visible = true;
      entry.bodyGroup.position.set(0, 0, 0);
      entry.bodyGroup.rotation.set(0, 0, 0);
      entry.yaw = 0;
      entry.targetYaw = 0;
      entry.shiverTimer = 0;
      entry.shadow.visible = true;
      entry.shadow.scale.setScalar(1);
      entry.shadowMat.opacity = 0.56;
      entry.hoverLift = 0;
      entry.landingSquash = 0;
      entry.isLegal = false;
      entry.haloGroup.visible = false;
    });
    if (state) syncState(state, { snap: true });
    else if (lastState) syncState(lastState, { snap: true });
    requestShadowUpdate();
    ensureLoopRunning();
  }

  function getPawnWorldPosition(tokenId) {
    const entry = pawnMap.get(tokenId);
    if (!entry) return null;
    return {
      x: entry.root.position.x,
      y: entry.root.position.y,
      z: entry.root.position.z,
      targetX: entry.targetPos.x,
      targetY: entry.targetPos.y,
      targetZ: entry.targetPos.z,
      containerKey: entry.containerKey
    };
  }

  return {
    init,
    dispose,
    reset,
    isReady: () => isReady,
    isSupported: () => detectSoftwareWebGL().supported,
    setViewMode,
    getViewMode: () => viewMode,
    syncState,
    updateLegalMoves,
    animateStep,
    animateLanding,
    highlightLastArrival,
    animateCapture,
    rollDie,
    getDisplayedDieValue: () => diceTargetValue,
    getPawnWorldPosition,
    getWorldPosForPosition,
    clearGhostTarget,
    setSkins,
    pause: pauseLoop,
    resume: resumeLoop,
    resize: handleResize
  };
}

const instance = createBoard3DEngine();
window.LudoBoard3D = instance;

if (typeof window.onLudoBoard3DReady === "function") {
  window.onLudoBoard3DReady(instance);
}
