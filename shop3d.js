/* ==========================================================================
   monludo — 3D Armory Showcase Viewer for #shopModal (Three.js / WebGL)
   --------------------------------------------------------------------------
   - Reuses procedural builders from skins3d.js (zero external PNG/JPG)
   - Matching vibrant Clubhouse Games studio lighting
   - 360° mouse/touch drag with inertia + gentle auto-rotation
   - Weapon-switch transition with micro-particles & signature Web Audio SFX
   - "Tester" button plays mini-hop + skin particle burst + capture ring + SFX
   - Clean dispose() on modal close (ZERO memory leaks)
   ========================================================================== */

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  getSkin3D,
  getSkinAnimProfile,
  getTrailProfile,
  buildMiniPedestal,
  PLAYER_VIBRANT_HEX,
  PLAYER_PAWN_HEX,
  PLAYER_SOFT_HEX,
  PLAYER_DEEP_HEX
} from "./skins3d.js?v=4";

function detectWebGL() {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return { supported: false, isSoftware: true };
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return {
      supported: true,
      isSoftware: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu)
    };
  } catch (_) {
    return { supported: false, isSoftware: true };
  }
}

function prefersReducedMotion() {
  return typeof window !== "undefined"
    && window.matchMedia
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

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
  const geo = new THREE.LatheGeometry(pts, 32);
  geo.computeVertexNormals();
  return geo;
}

function createContactShadowTex() {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(26, 18, 10, 0.56)");
  g.addColorStop(0.55, "rgba(26, 18, 10, 0.20)");
  g.addColorStop(1, "rgba(26, 18, 10, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShop3DViewer() {
  let container = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let resizeObserver = null;
  let pmremGenerator = null;
  let envRT = null;

  let isMounted = false;
  let isSoftwareGl = false;
  let frameId = 0;
  let lastFrameTime = 0;
  let clockElapsed = 0;
  let sfxTimerId = 0;

  let currentSkinId = "classic";
  let currentColor = "red";
  let currentFlag = "BF";

  let turntable = null;
  let pawnAnchor = null;
  let pawnVisual = null;
  let pedestalVisual = null;
  let orbitGroup = null;
  let shadowMesh = null;

  // Rotation & drag inertia
  let yaw = 0.42;
  let dragVelocity = 0;
  let isDragging = false;
  let lastPointerX = 0;
  let activePointerId = null;

  // Weapon-switch & test animation state
  let switchPhase = "idle"; // "idle" | "out" | "in"
  let switchElapsed = 0;
  let pendingSwap = null;
  let hopAnim = null;

  // Shared & local tracked resources (for 0-leak disposal)
  const sharedDisposables = { geos: [], mats: [], texs: [] };
  const localBucket = { geos: [], mats: [], texs: [] };
  const sharedGeos = {
    pawnBodyGeo: null,
    baseGeo: null,
    collarGeo: null,
    crownDotGeo: null
  };

  // Pooled particles + expanding ring effects + mini trail preview
  const PARTICLE_POOL_SIZE = 32;
  const particlePool = [];
  let particleGeos = null;
  const TRAIL_POOL_SIZE = 24;
  const trailPool = [];
  let trailGeos = null;
  const ringEffects = [];
  let effectRingGeo = null;

  // Cached 96×96 real 3D snapshots keyed by "skinId:color:flag"
  const thumbnailCache = new Map();
  let isGeneratingThumbnails = false;

  function trackSharedGeo(g) { sharedDisposables.geos.push(g); return g; }
  function trackSharedMat(m) { sharedDisposables.mats.push(m); return m; }
  function trackSharedTex(t) { sharedDisposables.texs.push(t); return t; }

  function disposeLocalBucket() {
    localBucket.geos.forEach(g => g.dispose());
    localBucket.mats.forEach(m => m.dispose());
    localBucket.texs.forEach(t => t.dispose());
    localBucket.geos.length = 0;
    localBucket.mats.length = 0;
    localBucket.texs.length = 0;
  }

  function makeContext() {
    const pHex = PLAYER_VIBRANT_HEX[currentColor] || PLAYER_VIBRANT_HEX.red;
    return {
      THREE,
      color: currentColor,
      skinId: currentSkinId,
      skinFlag: currentFlag,
      playerHex: pHex,
      pawnHex: PLAYER_PAWN_HEX[currentColor] || pHex,
      softHex: PLAYER_SOFT_HEX[currentColor] || PLAYER_SOFT_HEX.red,
      deepHex: PLAYER_DEEP_HEX[currentColor] || PLAYER_DEEP_HEX.red,
      sharedGeos,
      isSoftwareGl,
      trackLocalGeo: (g) => { localBucket.geos.push(g); return g; },
      trackLocalMat: (m) => { localBucket.mats.push(m); return m; },
      trackLocalTex: (t) => { localBucket.texs.push(t); return t; }
    };
  }

  function setupLighting() {
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    if ("environmentIntensity" in scene) scene.environmentIntensity = 0.44;
    pmremGenerator.dispose();
    pmremGenerator = null;

    const hemi = new THREE.HemisphereLight(0xfffdf8, 0xd8cbb2, 0.56);
    hemi.position.set(0, 12, 0);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff8ec, 1.28);
    key.position.set(-4.5, 8, 6.2);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xfffdf8, 0.46);
    rim.position.set(5.2, 5.2, -5.8);
    scene.add(rim);

    const fill = new THREE.DirectionalLight(0xeee5d4, 0.22);
    fill.position.set(5.5, 2.2, 4.5);
    scene.add(fill);
  }

  function initPools() {
    const dotGeo = trackSharedGeo(new THREE.SphereGeometry(1, 6, 5));
    const cubeGeo = trackSharedGeo(new THREE.BoxGeometry(1.5, 1.5, 1.5));
    const starGeo = trackSharedGeo(new THREE.OctahedronGeometry(1.15, 0));
    const petalGeo = trackSharedGeo(new THREE.CylinderGeometry(1.1, 1.1, 0.28, 7));
    petalGeo.scale(1.0, 1.0, 1.55);
    const confettiGeo = trackSharedGeo(new THREE.BoxGeometry(1.6, 0.24, 0.95));
    const snowGeo = trackSharedGeo(new THREE.CylinderGeometry(1.15, 1.15, 0.24, 6));
    const leafGeo = trackSharedGeo(new THREE.OctahedronGeometry(1.1, 0));
    leafGeo.scale(1.0, 0.28, 1.45);

    particleGeos = {
      dot: dotGeo, cube: cubeGeo, star: starGeo, royal: starGeo,
      spark: starGeo, petal: petalGeo, leaf: leafGeo, confetti: confettiGeo, snow: snowGeo
    };

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const mat = trackSharedMat(new THREE.MeshBasicMaterial({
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
        mesh, mat, active: false, elapsed: 0, duration: 0.5,
        vx: 0, vy: 0, vz: 0, gravity: 3.4, rotX: 0, rotY: 0, baseScale: 0.1
      });
    }

    effectRingGeo = trackSharedGeo(new THREE.RingGeometry(0.42, 0.62, 32));
    effectRingGeo.rotateX(-Math.PI / 2);

    // Lightweight trail pool for "Tester" mini-preview
    const tRibbonGeo = trackSharedGeo(new THREE.BoxGeometry(1, 0.045, 1));
    const tSquareGeo = trackSharedGeo(new THREE.BoxGeometry(1, 0.065, 1));
    const tDotGeo = trackSharedGeo(new THREE.SphereGeometry(0.5, 7, 5));
    const tLaserGeo = trackSharedGeo(new THREE.BoxGeometry(1, 0.05, 1));
    const tCometGeo = trackSharedGeo(new THREE.BoxGeometry(1, 0.04, 1));
    trailGeos = {
      ribbon: tRibbonGeo,
      square: tSquareGeo,
      dot: tDotGeo,
      laser: tLaserGeo,
      comet: tCometGeo
    };
    for (let i = 0; i < TRAIL_POOL_SIZE; i++) {
      const mat = trackSharedMat(new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false
      }));
      const mesh = new THREE.Mesh(tRibbonGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 14;
      scene.add(mesh);
      trailPool.push({
        mesh, mat, active: false, elapsed: 0, duration: 0.45,
        baseOpacity: 0.78, baseScaleX: 0.14, baseScaleY: 1, baseScaleZ: 0.24, shrink: true
      });
    }
  }

  function clearTrailPool() {
    for (let i = 0; i < trailPool.length; i++) {
      trailPool[i].active = false;
      trailPool[i].mesh.visible = false;
    }
  }

  function spawnShopTrailMark(x, y, z, angleY, profile, stepIdx) {
    if (!trailGeos || prefersReducedMotion() || !profile) return;
    const colors = Array.isArray(profile.colors) && profile.colors.length ? profile.colors : [0xffffff];
    const shape = profile.shape || "ribbon";
    const width = (profile.width || 0.22) * 0.92;
    const dur = Math.min(0.58, Math.max(0.36, profile.duration || 0.44));

    if (shape === "tricolor" && colors.length >= 2) {
      const bandColors = colors.length >= 3 ? colors.slice(0, 3) : [colors[0], colors[1], colors[0]];
      const bandW = width * 0.36;
      const cosA = Math.cos(angleY);
      const sinA = Math.sin(angleY);
      for (let b = 0; b < bandColors.length; b++) {
        const slot = trailPool.find(p => !p.active);
        if (!slot) break;
        const offset = (b - (bandColors.length - 1) / 2) * bandW;
        slot.active = true;
        slot.elapsed = 0;
        slot.duration = dur;
        slot.baseOpacity = 0.88;
        slot.baseScaleX = bandW * 1.06;
        slot.baseScaleY = 1;
        slot.baseScaleZ = 0.28;
        slot.shrink = false;
        slot.mesh.geometry = trailGeos.ribbon;
        slot.mat.color.setHex(bandColors[b]);
        slot.mat.opacity = 0.88;
        slot.mesh.position.set(x + cosA * offset, y, z - sinA * offset);
        slot.mesh.rotation.set(0, angleY, 0);
        slot.mesh.scale.set(slot.baseScaleX, 1, slot.baseScaleZ);
        slot.mesh.visible = true;
      }
      return;
    }

    const slot = trailPool.find(p => !p.active);
    if (!slot) return;
    slot.active = true;
    slot.elapsed = 0;
    slot.duration = dur;
    slot.baseOpacity = shape === "laser" ? 0.92 : (shape === "comet" ? 0.86 : 0.78);
    slot.shrink = shape === "square" || shape === "dot" || shape === "comet";
    slot.mesh.geometry = trailGeos[shape] || trailGeos.ribbon;
    slot.mat.color.setHex(colors[stepIdx % colors.length]);
    slot.mat.opacity = slot.baseOpacity;
    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(0, angleY, 0);
    if (shape === "square") {
      slot.baseScaleX = width * 0.92;
      slot.baseScaleY = 1;
      slot.baseScaleZ = width * 0.92;
    } else if (shape === "dot") {
      const d = width * 0.72;
      slot.baseScaleX = d;
      slot.baseScaleY = d * 0.65;
      slot.baseScaleZ = d;
    } else {
      slot.baseScaleX = shape === "laser" ? width * 0.56 : width;
      slot.baseScaleY = 1;
      slot.baseScaleZ = shape === "laser" ? 0.34 : 0.28;
    }
    slot.mesh.scale.set(slot.baseScaleX, slot.baseScaleY, slot.baseScaleZ);
    slot.mesh.visible = true;
  }

  function emitParticles(skinId, countOverride = 0) {
    if (prefersReducedMotion() || !particleGeos) return;
    const skin = getSkin3D(skinId);
    const pHex = PLAYER_VIBRANT_HEX[currentColor] || PLAYER_VIBRANT_HEX.red;
    const spec = typeof skin.particles === "function"
      ? skin.particles(pHex, currentFlag)
      : { shape: "dot", colors: [0xffffff, pHex], captureCount: 12, scale: 0.09 };

    const count = countOverride || Math.min(18, (spec.captureCount || 12) + 2);
    const colors = Array.isArray(spec.colors) && spec.colors.length ? spec.colors : [pHex, 0xffffff];
    const gentle = spec.shape === "petal" || spec.shape === "snow" || spec.shape === "leaf";

    for (let i = 0; i < count; i++) {
      const slot = particlePool.find(p => !p.active);
      if (!slot) break;
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = 1.15 + Math.random() * 1.45;
      slot.active = true;
      slot.elapsed = 0;
      slot.duration = 0.52 + Math.random() * 0.24;
      slot.vx = Math.cos(a) * spd;
      slot.vy = gentle ? (1.35 + Math.random() * 0.9) : (2.1 + Math.random() * 1.4);
      slot.vz = Math.sin(a) * spd;
      slot.gravity = gentle ? 2.1 : 4.8;
      slot.rotX = (Math.random() - 0.5) * 9;
      slot.rotY = (Math.random() - 0.5) * 9;
      slot.baseScale = (spec.scale || 0.085) * 1.38;
      slot.mesh.geometry = particleGeos[spec.shape] || particleGeos.dot;
      slot.mat.color.setHex(colors[i % colors.length]);
      slot.mat.opacity = 0.96;
      slot.mesh.position.set((Math.random() - 0.5) * 0.35, 0.72 + Math.random() * 0.45, (Math.random() - 0.5) * 0.35);
      slot.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
      slot.mesh.scale.setScalar(slot.baseScale);
      slot.mesh.visible = true;
    }
  }

  function spawnRing(colorHex, maxScale = 2.8, duration = 0.50) {
    if (prefersReducedMotion() || !effectRingGeo || !scene) return;
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(effectRingGeo, mat);
    mesh.position.set(0, 0.05, 0);
    mesh.scale.set(0.5, 1, 0.5);
    scene.add(mesh);
    ringEffects.push({ mesh, mat, elapsed: 0, duration, maxScale });
  }

  function rebuildShowcase() {
    if (!turntable || !pawnAnchor) return;
    if (pedestalVisual) {
      turntable.remove(pedestalVisual);
      pedestalVisual = null;
    }
    if (pawnVisual) {
      pawnAnchor.remove(pawnVisual);
      pawnVisual = null;
      orbitGroup = null;
    }
    disposeLocalBucket();

    const ctx = makeContext();
    pedestalVisual = buildMiniPedestal(ctx, currentSkinId);
    turntable.add(pedestalVisual);

    const skin = getSkin3D(currentSkinId);
    const built = skin.buildPawn(ctx);
    pawnVisual = built.group;
    orbitGroup = built.orbitGroup || null;
    pawnVisual.scale.setScalar(1.66);
    pawnAnchor.add(pawnVisual);
  }

  let orientationResizeTimer = 0;

  function handleResize() {
    if (!container || !renderer || !camera || !isMounted) return;
    const rect = container.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function handleOrientationChange() {
    window.requestAnimationFrame(handleResize);
    window.clearTimeout(orientationResizeTimer);
    orientationResizeTimer = window.setTimeout(handleResize, 160);
  }

  function onPointerDown(e) {
    if (!isMounted || !renderer) return;
    isDragging = true;
    activePointerId = e.pointerId;
    lastPointerX = e.clientX;
    dragVelocity = 0;
    try { renderer.domElement.setPointerCapture(e.pointerId); } catch (_) {}
  }

  function onPointerMove(e) {
    if (!isDragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
    const dx = e.clientX - lastPointerX;
    lastPointerX = e.clientX;
    const delta = dx * 0.014;
    yaw += delta;
    dragVelocity = delta * 38;
  }

  function onPointerUp(e) {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
  }

  function playSfx(method, ...args) {
    if (window.LudoAudio && typeof window.LudoAudio[method] === "function") {
      try { window.LudoAudio[method](...args); } catch (_) {}
    }
  }

  function tick() {
    if (!isMounted || !renderer || !scene || !camera) return;
    const now = performance.now();
    const dt = lastFrameTime ? Math.min(0.05, (now - lastFrameTime) / 1000) : 0.016;
    lastFrameTime = now;
    clockElapsed += dt;

    // 1. Turntable drag inertia + gentle auto-rotation
    if (!isDragging) {
      if (Math.abs(dragVelocity) > 0.01) {
        yaw += dragVelocity * dt;
        dragVelocity = THREE.MathUtils.damp(dragVelocity, 0, 5.5, dt);
      } else if (!prefersReducedMotion()) {
        yaw += dt * 0.58;
      }
    }
    if (turntable) turntable.rotation.y = yaw;

    // 2. Orbit rings / halo rotation
    if (orbitGroup && !prefersReducedMotion()) {
      const mult = hopAnim && getSkinAnimProfile(currentSkinId).moveStyle === "levitate" ? 5.5 : 1.0;
      orbitGroup.rotation.y += dt * 1.25 * mult;
    }

    // 3. Weapon-switch drop-out / drop-in transition
    if (switchPhase === "out") {
      switchElapsed += dt;
      const t = Math.min(1, switchElapsed / 0.11);
      const s = Math.max(0.01, 1 - t);
      pawnAnchor.scale.setScalar(s);
      pawnAnchor.position.y = -0.25 * t;
      if (t >= 1) {
        if (pendingSwap) {
          currentSkinId = pendingSwap.skinId;
          if (pendingSwap.color) currentColor = pendingSwap.color;
          if (pendingSwap.flag) currentFlag = pendingSwap.flag;
          pendingSwap = null;
        }
        rebuildShowcase();
        emitParticles(currentSkinId, 12);
        switchPhase = "in";
        switchElapsed = 0;
      }
    } else if (switchPhase === "in") {
      switchElapsed += dt;
      const t = Math.min(1, switchElapsed / 0.24);
      // Crisp overshoot bounce
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const ease = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
      pawnAnchor.scale.setScalar(Math.max(0.01, ease));
      pawnAnchor.position.y = (1 - Math.min(1, t * 1.2)) * 0.68;
      pawnAnchor.rotation.y = (1 - t) * 1.4;
      if (t >= 1) {
        switchPhase = "idle";
        pawnAnchor.scale.setScalar(1);
        pawnAnchor.position.y = 0;
        pawnAnchor.rotation.y = 0;
      }
    }

    // 4. Mini-hop test animation
    if (hopAnim && switchPhase === "idle") {
      hopAnim.elapsed += dt;
      const t = Math.min(1, hopAnim.elapsed / hopAnim.duration);
      const style = hopAnim.moveStyle;
      let y = Math.sin(t * Math.PI) * 1.15;
      let rotZ = 0;
      let sq = 0;
      if (style === "glide") {
        y = Math.sin(t * Math.PI) * 0.28;
        pawnAnchor.position.x = Math.sin(t * Math.PI * 2) * 0.26;
      } else if (style === "voxel_hop") {
        y = Math.pow(Math.sin(t * Math.PI), 0.72) * 1.25;
        rotZ = Math.round(Math.sin(t * Math.PI * 2)) * 0.14;
      } else if (style === "drift") {
        y = Math.sin(t * Math.PI) * 0.92;
        pawnAnchor.position.x = Math.sin(t * Math.PI * 2) * 0.22;
        rotZ = Math.sin(t * Math.PI * 2) * 0.18;
      } else if (style === "noble" || style === "royal") {
        y = Math.sin(t * Math.PI) * 1.45;
      } else if (style === "heavy") {
        y = Math.sin(t * Math.PI) * 0.78;
        if (t > 0.85) sq = (1 - (t - 0.85) / 0.15) * 0.18;
      } else if (style === "dash") {
        y = Math.sin(t * Math.PI) * 0.45;
        pawnAnchor.rotation.y = t * Math.PI * 2;
      } else {
        pawnAnchor.rotation.y = Math.sin(t * Math.PI) * 0.4;
      }
      pawnAnchor.position.y = Math.max(0, y);
      pawnAnchor.rotation.z = rotZ;
      pawnAnchor.scale.set(1 + sq, 1 - sq, 1 + sq);
      if (shadowMesh) shadowMesh.scale.setScalar(Math.max(0.55, 1 - y * 0.26));

      // Emit mini continuous trail sweep behind the hopping pawn
      if (hopAnim.trailProfile) {
        hopAnim.trailAccum += dt;
        const stepInterval = 0.036;
        if (hopAnim.trailAccum >= stepInterval) {
          hopAnim.trailAccum = 0;
          const arcAngle = -Math.PI * 0.85 + t * Math.PI * 1.45;
          const radius = 0.96;
          const tx = Math.cos(arcAngle) * radius;
          const tz = Math.sin(arcAngle) * radius;
          const tangentY = -arcAngle;
          const ty = Math.max(0.08, 0.14 + y * 0.34);
          spawnShopTrailMark(tx, ty, tz, tangentY, hopAnim.trailProfile, hopAnim.trailStep++);
        }
      }

      if (t >= 1) {
        hopAnim = null;
        pawnAnchor.position.set(0, 0, 0);
        pawnAnchor.rotation.set(0, 0, 0);
        pawnAnchor.scale.setScalar(1);
        if (shadowMesh) shadowMesh.scale.setScalar(1);
      }
    }

    // 5. Particles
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
      pt.mesh.position.y = Math.max(0.06, pt.mesh.position.y + pt.vy * dt);
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.rotation.x += pt.rotX * dt;
      pt.mesh.rotation.y += pt.rotY * dt;
      const fade = 1 - t;
      pt.mat.opacity = Math.max(0, fade * 0.96);
      pt.mesh.scale.setScalar(Math.max(0.001, pt.baseScale * (0.45 + fade * 0.7)));
    }

    // 5B. Mini trail pool fade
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
        const sc = Math.max(0.08, fade);
        tr.mesh.scale.set(tr.baseScaleX * sc, tr.baseScaleY, tr.baseScaleZ * sc);
      } else {
        tr.mesh.scale.set(tr.baseScaleX * (0.65 + fade * 0.35), tr.baseScaleY, tr.baseScaleZ);
      }
    }

    // 6. Expanding rings
    for (let i = ringEffects.length - 1; i >= 0; i--) {
      const fx = ringEffects[i];
      fx.elapsed += dt;
      const t = fx.elapsed / fx.duration;
      if (t >= 1) {
        scene.remove(fx.mesh);
        fx.mat.dispose();
        ringEffects.splice(i, 1);
      } else {
        const easeOut = 1 - Math.pow(1 - t, 3);
        const s = THREE.MathUtils.lerp(0.55, fx.maxScale, easeOut);
        fx.mesh.scale.set(s, 1, s);
        fx.mat.opacity = 0.9 * (1 - t);
      }
    }

    if (!isGeneratingThumbnails) {
      renderer.render(scene, camera);
    }

    if (isSoftwareGl) {
      frameId = window.setTimeout(tick, 90);
    } else {
      frameId = window.requestAnimationFrame(tick);
    }
  }

  function onContextLost(event) {
    event.preventDefault();
    isMounted = false;
    window.cancelAnimationFrame(frameId);
    window.clearTimeout(frameId);
    const fallback = document.getElementById("shop3DFallback");
    if (fallback) fallback.hidden = false;
  }

  function onContextRestored() {
    if (!renderer || !container) return;
    isMounted = true;
    const fallback = document.getElementById("shop3DFallback");
    if (fallback) fallback.hidden = true;
    handleResize();
    rebuildShowcase();
    lastFrameTime = 0;
    tick();
  }

  function mount(targetEl, options = {}) {
    if (!targetEl) return false;
    if (isMounted && container === targetEl) {
      if (options.skinId || options.color || options.flag) {
        selectSkin(options.skinId || currentSkinId, {
          color: options.color,
          flag: options.flag,
          instant: true,
          silent: true
        });
      }
      handleResize();
      return true;
    }
    dispose();

    const gl = detectWebGL();
    if (!gl.supported) return false;

    isSoftwareGl = gl.isSoftware;
    container = targetEl;
    if (options.skinId) currentSkinId = String(options.skinId).toLowerCase();
    if (options.color) currentColor = String(options.color).toLowerCase();
    if (options.flag) currentFlag = String(options.flag).toUpperCase();

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: "high-performance"
      });
    } catch (_) {
      container = null;
      return false;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = "shop-3d-canvas";
    renderer.domElement.style.touchAction = "pan-y";
    renderer.domElement.setAttribute("aria-label", "Aperçu 3D interactif du pion — glisser pour pivoter");
    renderer.domElement.addEventListener("webglcontextlost", onContextLost, false);
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored, false);

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(32, 1.4, 0.2, 40);
    // Pulled back ~14% so crowns (gold/founder), flag crest, cosmic ring and jade pagoda breathe cleanly
    camera.position.set(0, 2.72, 6.08);
    camera.lookAt(0, 0.90, 0);

    setupLighting();

    // Shared pawn geometries matching board3d.js
    sharedGeos.pawnBodyGeo = trackSharedGeo(createPawnLatheGeometry());
    sharedGeos.baseGeo = trackSharedGeo(new THREE.CylinderGeometry(0.37, 0.40, 0.09, 28));
    sharedGeos.collarGeo = trackSharedGeo(new THREE.TorusGeometry(0.185, 0.028, 12, 24));
    sharedGeos.collarGeo.rotateX(Math.PI / 2);
    sharedGeos.crownDotGeo = trackSharedGeo(new THREE.SphereGeometry(0.065, 14, 10));

    turntable = new THREE.Group();
    turntable.rotation.y = yaw;
    scene.add(turntable);

    const shadowTex = trackSharedTex(createContactShadowTex());
    const shadowGeo = trackSharedGeo(new THREE.PlaneGeometry(1.75, 1.75));
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = trackSharedMat(new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65
    }));
    shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = 0.036;
    turntable.add(shadowMesh);

    pawnAnchor = new THREE.Group();
    pawnAnchor.position.y = 0;
    turntable.add(pawnAnchor);

    initPools();
    rebuildShowcase();

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointercancel", onPointerUp);

    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => handleResize());
      resizeObserver.observe(container);
    } else {
      window.addEventListener("resize", handleResize);
    }
    window.addEventListener("orientationchange", handleOrientationChange);

    isMounted = true;
    handleResize();
    lastFrameTime = 0;
    tick();
    return true;
  }

  function selectSkin(skinId, opts = {}) {
    const nextSkin = String(skinId || currentSkinId).toLowerCase();
    const nextColor = opts.color ? String(opts.color).toLowerCase() : currentColor;
    const nextFlag = opts.flag ? String(opts.flag).toUpperCase() : currentFlag;
    const changed = nextSkin !== currentSkinId || nextColor !== currentColor || nextFlag !== currentFlag;
    if (!isMounted) {
      currentSkinId = nextSkin;
      currentColor = nextColor;
      currentFlag = nextFlag;
      return;
    }
    if (opts.instant || prefersReducedMotion() || !changed) {
      currentSkinId = nextSkin;
      currentColor = nextColor;
      currentFlag = nextFlag;
      rebuildShowcase();
      if (!opts.silent) {
        emitParticles(currentSkinId, 10);
        playSfx("playSkinPreview", currentSkinId);
      }
      return;
    }
    pendingSwap = { skinId: nextSkin, color: nextColor, flag: nextFlag };
    switchPhase = "out";
    switchElapsed = 0;
    hopAnim = null;
    if (!opts.silent) playSfx("playSkinPreview", nextSkin);
  }

  function setColor(color) {
    const next = String(color || "red").toLowerCase();
    if (next === currentColor) return;
    currentColor = next;
    if (isMounted) {
      rebuildShowcase();
      emitParticles(currentSkinId, 8);
    }
  }

  function setFlag(flagCode) {
    const next = String(flagCode || "BF").toUpperCase();
    if (next === currentFlag) return;
    currentFlag = next;
    if (isMounted && currentSkinId === "flag") {
      rebuildShowcase();
      emitParticles("flag", 10);
    }
  }

  function testAnim() {
    if (!isMounted) return;
    const profile = getSkinAnimProfile(currentSkinId);
    const pHex = PLAYER_VIBRANT_HEX[currentColor] || PLAYER_VIBRANT_HEX.red;
    const ringHex = profile.killStyle === "electric" ? 0x38e8ff
      : profile.killStyle === "freeze" ? 0x63b8e8
      : profile.killStyle === "petal_swirl" ? 0xf4a6be
      : profile.killStyle === "seismic" ? 0x1d8a68
      : profile.killStyle === "supernova" ? 0x8b6fff
      : (profile.killStyle === "royal_flash" || profile.killStyle === "imperial") ? 0xf0c954
      : pHex;

    playSfx("playTokenStep", 0, currentSkinId);
    window.clearTimeout(sfxTimerId);
    sfxTimerId = window.setTimeout(() => {
      playSfx("playCapture", currentSkinId);
    }, 220);

    if (prefersReducedMotion()) return;

    const trailProfile = getTrailProfile(currentSkinId, pHex, currentFlag);
    hopAnim = {
      elapsed: 0,
      duration: 0.50,
      moveStyle: profile.moveStyle || "hop",
      trailProfile,
      trailAccum: 0.04,
      trailStep: 0
    };
    clearTrailPool();
    emitParticles(currentSkinId, 16);
    spawnRing(ringHex, 2.9, 0.52);
    if (profile.killStyle === "imperial" || profile.killStyle === "supernova" || profile.killStyle === "freeze") {
      spawnRing(0xffffff, 2.1, 0.38);
    }
  }

  function clearThumbnailCache() {
    thumbnailCache.clear();
  }

  function generateThumbnails(skinIds, color, flag) {
    const out = {};
    const list = Array.isArray(skinIds) ? skinIds : [];
    const safeColor = String(color || currentColor || "red").toLowerCase();
    const safeFlag = String(flag || currentFlag || "BF").toUpperCase();

    const missing = [];
    for (let i = 0; i < list.length; i++) {
      const id = String(list[i]).toLowerCase();
      const key = id + ":" + safeColor + ":" + safeFlag;
      if (thumbnailCache.has(key)) {
        out[id] = thumbnailCache.get(key);
      } else {
        missing.push({ id, key });
      }
    }

    if (!missing.length || !isMounted || !renderer || !scene || !camera || !turntable || !pawnAnchor) {
      return out;
    }

    const size = 96;
    const snapCanvas = document.createElement("canvas");
    snapCanvas.width = size;
    snapCanvas.height = size;
    const ctx2d = snapCanvas.getContext("2d");
    if (!ctx2d) return out;

    isGeneratingThumbnails = true;

    const prevSkin = currentSkinId;
    const prevColor = currentColor;
    const prevFlag = currentFlag;
    const prevYaw = turntable.rotation.y;
    const prevPawnPos = pawnAnchor.position.clone();
    const prevPawnRot = pawnAnchor.rotation.clone();
    const prevPawnScale = pawnAnchor.scale.clone();
    const prevShadowVis = shadowMesh ? shadowMesh.visible : false;
    const prevCamPos = camera.position.clone();
    const prevCamQuat = camera.quaternion.clone();
    const prevCamAspect = camera.aspect;
    const prevPixelRatio = renderer.getPixelRatio();
    const prevSize = new THREE.Vector2();
    renderer.getSize(prevSize);

    const hiddenParticles = [];
    for (let i = 0; i < particlePool.length; i++) {
      if (particlePool[i].mesh.visible) {
        hiddenParticles.push(particlePool[i].mesh);
        particlePool[i].mesh.visible = false;
      }
    }
    const hiddenTrails = [];
    for (let i = 0; i < trailPool.length; i++) {
      if (trailPool[i].mesh.visible) {
        hiddenTrails.push(trailPool[i].mesh);
        trailPool[i].mesh.visible = false;
      }
    }
    const hiddenRings = [];
    for (let i = 0; i < ringEffects.length; i++) {
      if (ringEffects[i].mesh.visible) {
        hiddenRings.push(ringEffects[i].mesh);
        ringEffects[i].mesh.visible = false;
      }
    }

    try {
      if (shadowMesh) shadowMesh.visible = false;
      turntable.rotation.y = 0.48;
      pawnAnchor.position.set(0, 0, 0);
      pawnAnchor.rotation.set(0, 0, 0);
      pawnAnchor.scale.setScalar(1);

      renderer.setPixelRatio(1);
      renderer.setSize(size, size, false);
      camera.aspect = 1;
      camera.position.set(0, 2.68, 5.95);
      camera.lookAt(0, 0.94, 0);
      camera.updateProjectionMatrix();

      for (let i = 0; i < missing.length; i++) {
        const entry = missing[i];
        currentSkinId = entry.id;
        currentColor = safeColor;
        currentFlag = safeFlag;
        rebuildShowcase();
        renderer.render(scene, camera);

        ctx2d.clearRect(0, 0, size, size);
        ctx2d.drawImage(renderer.domElement, 0, 0, size, size);
        const dataUrl = snapCanvas.toDataURL("image/png");
        thumbnailCache.set(entry.key, dataUrl);
        out[entry.id] = dataUrl;
      }
    } catch (_) {
      // Fallback safely to CSS swatches if snapshot fails
    } finally {
      currentSkinId = prevSkin;
      currentColor = prevColor;
      currentFlag = prevFlag;
      rebuildShowcase();

      turntable.rotation.y = prevYaw;
      pawnAnchor.position.copy(prevPawnPos);
      pawnAnchor.rotation.copy(prevPawnRot);
      pawnAnchor.scale.copy(prevPawnScale);
      if (shadowMesh) shadowMesh.visible = prevShadowVis;

      for (let i = 0; i < hiddenParticles.length; i++) hiddenParticles[i].visible = true;
      for (let i = 0; i < hiddenTrails.length; i++) hiddenTrails[i].visible = true;
      for (let i = 0; i < hiddenRings.length; i++) hiddenRings[i].visible = true;

      renderer.setPixelRatio(prevPixelRatio);
      renderer.setSize(Math.max(120, Math.round(prevSize.x)), Math.max(120, Math.round(prevSize.y)), false);
      camera.aspect = prevCamAspect;
      camera.position.copy(prevCamPos);
      camera.quaternion.copy(prevCamQuat);
      camera.updateProjectionMatrix();

      isGeneratingThumbnails = false;
      renderer.render(scene, camera);
    }

    return out;
  }

  function dispose() {
    isMounted = false;
    window.cancelAnimationFrame(frameId);
    window.clearTimeout(frameId);
    window.clearTimeout(sfxTimerId);
    sfxTimerId = 0;

    window.clearTimeout(orientationResizeTimer);
    orientationResizeTimer = 0;
    window.removeEventListener("orientationchange", handleOrientationChange);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    } else {
      window.removeEventListener("resize", handleResize);
    }

    if (renderer && renderer.domElement) {
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerUp);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost, false);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored, false);
    }

    ringEffects.forEach(fx => {
      if (scene) scene.remove(fx.mesh);
      fx.mat.dispose();
    });
    ringEffects.length = 0;

    particlePool.forEach(pt => {
      if (scene) scene.remove(pt.mesh);
      pt.active = false;
    });
    particlePool.length = 0;
    particleGeos = null;

    trailPool.forEach(tr => {
      if (scene) scene.remove(tr.mesh);
      tr.active = false;
    });
    trailPool.length = 0;
    trailGeos = null;

    disposeLocalBucket();

    sharedDisposables.geos.forEach(g => g.dispose());
    sharedDisposables.mats.forEach(m => m.dispose());
    sharedDisposables.texs.forEach(t => t.dispose());
    sharedDisposables.geos.length = 0;
    sharedDisposables.mats.length = 0;
    sharedDisposables.texs.length = 0;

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
    turntable = null;
    pawnAnchor = null;
    pawnVisual = null;
    pedestalVisual = null;
    orbitGroup = null;
    shadowMesh = null;
    scene = null;
    camera = null;
    container = null;
    switchPhase = "idle";
    pendingSwap = null;
    hopAnim = null;
    isDragging = false;
    activePointerId = null;
  }

  return {
    mount,
    selectSkin,
    setColor,
    setFlag,
    testAnim,
    generateThumbnails,
    clearThumbnailCache,
    dispose,
    isMounted: () => isMounted,
    isSupported: () => detectWebGL().supported
  };
}

const viewer = createShop3DViewer();
window.LudoShop3D = viewer;
