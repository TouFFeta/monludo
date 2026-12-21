/* ==========================================================================
   monludo — Procedural 3D Skins Registry (Three.js / Clubhouse Games style)
   --------------------------------------------------------------------------
   100% procedural geometry + CanvasTexture (zero external PNG/JPG on 3D board)
   Vibrant palette, close-up sculpted details, unique per-skin animation profiles,
   and shared mini-pedestal builder for the 3D Armory shop showcase.

   Skins:
     1. classic  — Céramique Classique
     2. frost    — Noël Givré
     3. gold     — Or Impérial
     4. flag     — Drapeau National (dynamic CanvasTexture per country)
     5. neon     — Néon Polaire
     6. voxel    — Voxel / Bloc (100% original cubic explorer)
     7. cosmic   — Nuit Cosmique (double orbiting planetary ring + moon)
     8. jade     — Temple de Jade (tiered hexagonal pagoda totem)
     9. sakura   — Sakura Zen (warm bamboo frame + sculpted blossom pawn)
    10. founder  — Fondateur Impérial (server-verified onyx + 24k gold)
   ========================================================================== */

const SKIN_REGISTRY = new Map();

export function registerSkin3D(id, builder) {
  if (!id || typeof builder !== "object") return;
  SKIN_REGISTRY.set(String(id).trim().toLowerCase(), builder);
}

export function listSkins3D() {
  return Array.from(SKIN_REGISTRY.keys());
}

export function getSkin3D(id) {
  const key = String(id || "classic").trim().toLowerCase();
  return SKIN_REGISTRY.get(key) || SKIN_REGISTRY.get("classic");
}

/* --------------------------------------------------------------------------
   Vibrant Ivoire Studio V2 Palette (shared across board3d.js & shop3d.js)
   -------------------------------------------------------------------------- */
export const PLAYER_VIBRANT_HEX = Object.freeze({
  red: 0xe54534,
  green: 0x2c9e4c,
  blue: 0x2b6fd4,
  yellow: 0xeab01a
});

export const PLAYER_PAWN_HEX = Object.freeze({
  red: 0xeb4635,
  green: 0x2ba44d,
  blue: 0x2972dc,
  yellow: 0xf0b216
});

export const PLAYER_SOFT_HEX = Object.freeze({
  red: 0xf8c6bf,
  green: 0xbde8c8,
  blue: 0xbad6f8,
  yellow: 0xfae4a8
});

export const PLAYER_DEEP_HEX = Object.freeze({
  red: 0xb0281a,
  green: 0x1b6e33,
  blue: 0x1a4b96,
  yellow: 0xb07808
});

/* --------------------------------------------------------------------------
   Unique Per-Skin Animation & SFX Profiles
   -------------------------------------------------------------------------- */
export const ANIM_PROFILES = Object.freeze({
  classic: Object.freeze({
    moveStyle: "hop",
    killStyle: "bounce",
    idleStyle: "calm",
    particleType: "dot",
    sfxProfile: "classic"
  }),
  frost: Object.freeze({
    moveStyle: "glide",
    killStyle: "freeze",
    idleStyle: "shimmer",
    particleType: "snow",
    sfxProfile: "frost"
  }),
  gold: Object.freeze({
    moveStyle: "noble",
    killStyle: "royal_flash",
    idleStyle: "regal",
    particleType: "star",
    sfxProfile: "gold"
  }),
  flag: Object.freeze({
    moveStyle: "march",
    killStyle: "tricolor",
    idleStyle: "proud",
    particleType: "confetti",
    sfxProfile: "flag"
  }),
  neon: Object.freeze({
    moveStyle: "dash",
    killStyle: "electric",
    idleStyle: "pulse",
    particleType: "spark",
    sfxProfile: "neon"
  }),
  voxel: Object.freeze({
    moveStyle: "voxel_hop",
    killStyle: "block_break",
    idleStyle: "bouncy",
    particleType: "cube",
    sfxProfile: "voxel"
  }),
  cosmic: Object.freeze({
    moveStyle: "levitate",
    killStyle: "supernova",
    idleStyle: "orbit",
    particleType: "star",
    sfxProfile: "cosmic"
  }),
  jade: Object.freeze({
    moveStyle: "heavy",
    killStyle: "seismic",
    idleStyle: "grounded",
    particleType: "leaf",
    sfxProfile: "jade"
  }),
  sakura: Object.freeze({
    moveStyle: "drift",
    killStyle: "petal_swirl",
    idleStyle: "sway",
    particleType: "petal",
    sfxProfile: "sakura"
  }),
  founder: Object.freeze({
    moveStyle: "royal",
    killStyle: "imperial",
    idleStyle: "halo",
    particleType: "royal",
    sfxProfile: "founder"
  })
});

export function getSkinAnimProfile(id) {
  const key = String(id || "classic").trim().toLowerCase();
  return ANIM_PROFILES[key] || ANIM_PROFILES.classic;
}

/* --------------------------------------------------------------------------
   Continuous 3D Movement Trail Profiles (reused by board3d.js & shop3d.js)
   -------------------------------------------------------------------------- */
export function getTrailProfile(id, playerHex = 0xe54534, skinFlag = "BF") {
  const key = String(id || "classic").trim().toLowerCase();
  switch (key) {
    case "frost":
      return { shape: "ribbon", colors: [0xcfefff, 0x63b8e8, 0xffffff], width: 0.28, height: 0.032, duration: 0.56, interval: 0.028, sparkShape: "snow", yOffset: 0.045, grow: false };
    case "gold":
      return { shape: "ribbon", colors: [0xf7d96e, 0xe8b93c, 0xfff3b8], width: 0.26, height: 0.036, duration: 0.60, interval: 0.026, sparkShape: "star", yOffset: 0.06, grow: false };
    case "flag": {
      const fCols = getFlagConfettiColors(skinFlag || "BF");
      return { shape: "tricolor", colors: fCols.length >= 2 ? fCols : [playerHex, 0xffffff, 0xe8b93c], width: 0.30, height: 0.034, duration: 0.56, interval: 0.030, sparkShape: "confetti", yOffset: 0.055, grow: false };
    }
    case "neon":
      return { shape: "laser", colors: [0x38e8ff, playerHex, 0xe8fcff], width: 0.16, height: 0.048, duration: 0.46, interval: 0.022, sparkShape: "spark", yOffset: 0.32, grow: false };
    case "voxel":
      return { shape: "square", colors: [playerHex, 0xb8844a, 0x4fa83b, 0xfff8e6], width: 0.22, height: 0.06, duration: 0.52, interval: 0.040, sparkShape: "cube", yOffset: 0.04, grow: false };
    case "cosmic":
      return { shape: "comet", colors: [0x161b4a, 0x63c8ff, 0xf0c954], width: 0.32, height: 0.042, duration: 0.64, interval: 0.024, sparkShape: "star", yOffset: 0.16, grow: true };
    case "jade":
      return { shape: "ribbon", colors: [0x1d8a68, 0xcbb692, 0xe8b93c], width: 0.27, height: 0.036, duration: 0.54, interval: 0.032, sparkShape: "leaf", yOffset: 0.042, grow: false };
    case "sakura":
      return { shape: "ribbon", colors: [0xf4a6be, 0xfddbe6, 0xffffff], width: 0.28, height: 0.026, duration: 0.62, interval: 0.028, sparkShape: "petal", yOffset: 0.055, grow: false };
    case "founder":
      return { shape: "ribbon", colors: [0x141418, 0xf0c954, 0xffe88c], width: 0.30, height: 0.040, duration: 0.64, interval: 0.025, sparkShape: "royal", yOffset: 0.065, grow: false };
    case "classic":
    default:
      return { shape: "dot", colors: [0xfffdf9, playerHex], width: 0.16, height: 0.055, duration: 0.44, interval: 0.036, sparkShape: "dot", yOffset: 0.10, grow: false };
  }
}

/* --------------------------------------------------------------------------
   Procedural Home-Path Tile CanvasTextures (keeps player color unmistakable!)
   -------------------------------------------------------------------------- */
export function buildHomePathTileTex(THREE, skinId, playerHex, skinFlag = "BF", options = {}) {
  const key = String(skinId || "classic").trim().toLowerCase();
  const isVoxel = key === "voxel";
  const isSoftwareGl = Boolean(options.isSoftwareGl);
  const maxAniso = Math.min(8, Math.max(1, Number(options.maxAnisotropy) || 8));
  const size = isVoxel ? 512 : 512;
  const logical = 128;
  const [c, ctx] = makeCanvas(size);
  const rand = mulberry32(key.split("").reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17) ^ (playerHex & 0xffff));

  if (!isVoxel) {
    ctx.save();
    ctx.scale(size / logical, size / logical);
  }

  // Base always stays vibrant player color for instant board legibility
  ctx.fillStyle = hexToCss(playerHex);
  ctx.fillRect(0, 0, isVoxel ? size : logical, isVoxel ? size : logical);

  if (key === "frost") {
    const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 86);
    g.addColorStop(0, "rgba(255,255,255,0.42)");
    g.addColorStop(0.65, "rgba(207,239,255,0.22)");
    g.addColorStop(1, "rgba(99,184,232,0.10)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, logical, logical);
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, logical - 10, logical - 10);
    ctx.strokeStyle = "#63B8E8";
    ctx.lineWidth = 3;
    ctx.strokeRect(13, 13, logical - 26, logical - 26);
    // Tiny ice crystal glint in corners
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    [[22, 22], [106, 22], [22, 106], [106, 106]].forEach(([x, y]) => {
      drawFivePointStar(ctx, x, y, 7, 2.2, "#FFFFFF");
    });
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  if (key === "gold") {
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 86);
    g.addColorStop(0, "rgba(255,235,160,0.26)");
    g.addColorStop(1, "rgba(18,8,12,0.34)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, logical, logical);
    ctx.strokeStyle = "#F0C954";
    ctx.lineWidth = 11;
    ctx.strokeRect(5.5, 5.5, logical - 11, logical - 11);
    ctx.strokeStyle = "rgba(255,244,186,0.78)";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(16, 16, logical - 32, logical - 32);
    // Corner studs
    ctx.fillStyle = "#FFE68A";
    [[16, 16], [112, 16], [16, 112], [112, 112]].forEach(([x, y]) => {
      ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  if (key === "flag") {
    const fCols = getFlagConfettiColors(skinFlag || "BF").map(hexToCss);
    const band = Math.floor(logical / fCols.length);
    // Crisp discrete country flag stripes along top & bottom trims
    fCols.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(i * band, 0, band + 1, 14);
      ctx.fillRect(i * band, logical - 14, band + 1, 14);
    });
    ctx.strokeStyle = "rgba(255,248,220,0.88)";
    ctx.lineWidth = 3.5;
    ctx.strokeRect(16, 18, logical - 32, logical - 36);
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  if (key === "neon") {
    ctx.strokeStyle = "#0F1622";
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, logical - 14, logical - 14);
    ctx.strokeStyle = "#38E8FF";
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 16, logical - 32, logical - 32);
    // Glowing corner ticks
    ctx.fillStyle = "#E8FCFF";
    [[16, 16], [112, 16], [16, 112], [112, 112]].forEach(([x, y]) => {
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  if (key === "voxel") {
    // Crisp pixel wood/grass border framing the player color core (exact integer 16x16 grid @ 512px)
    const cells = 16;
    const px = size / cells;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        const edge = x === 0 || y === 0 || x === cells - 1 || y === cells - 1;
        const inner = x === 1 || y === 1 || x === cells - 2 || y === cells - 2;
        if (edge) {
          ctx.fillStyle = rand() > 0.45 ? "#4FA83B" : "#5DB946";
          ctx.fillRect(x * px, y * px, px, px);
        } else if (inner) {
          ctx.fillStyle = rand() > 0.5 ? "#B8844A" : "#C9965A";
          ctx.fillRect(x * px, y * px, px, px);
        }
      }
    }
    return finalizeTex(THREE, c, true, maxAniso);
  }

  if (key === "cosmic") {
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 90);
    g.addColorStop(0, "rgba(255,255,255,0.10)");
    g.addColorStop(1, "rgba(18,22,74,0.46)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, logical, logical);
    ctx.strokeStyle = "#F0C954";
    ctx.lineWidth = 5;
    ctx.strokeRect(7, 7, logical - 14, logical - 14);
    // Scattered gold & blue stardust
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,232,140,0.88)" : "rgba(180,218,255,0.82)";
      ctx.beginPath();
      ctx.arc(16 + rand() * 96, 16 + rand() * 96, i % 5 === 0 ? 2.8 : 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  if (key === "jade") {
    // Sandstone border + carved temple gold frame
    ctx.strokeStyle = "#CBB692";
    ctx.lineWidth = 12;
    ctx.strokeRect(6, 6, logical - 12, logical - 12);
    ctx.strokeStyle = "#E8BC52";
    ctx.lineWidth = 3.5;
    ctx.strokeRect(15, 15, logical - 30, logical - 30);
    ctx.strokeStyle = "rgba(255,244,210,0.40)";
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, logical - 48, logical - 48);
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  if (key === "sakura") {
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 88);
    g.addColorStop(0, "rgba(255,242,246,0.28)");
    g.addColorStop(1, "rgba(244,166,190,0.26)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, logical, logical);
    ctx.strokeStyle = "#F7BDD0";
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, logical - 8, logical - 8);
    // Tiny corner blossoms
    ctx.fillStyle = "rgba(255,246,248,0.86)";
    [[22, 22], [106, 106]].forEach(([bx, by]) => {
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.ellipse(bx + Math.cos(a) * 5, by + Math.sin(a) * 5, 3.2, 5, a, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  if (key === "founder") {
    ctx.strokeStyle = "#141418";
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, logical - 14, logical - 14);
    ctx.strokeStyle = "#F0C954";
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, logical - 28, logical - 28);
    ctx.strokeStyle = "rgba(255,238,168,0.75)";
    ctx.lineWidth = 1.8;
    ctx.strokeRect(21, 21, logical - 42, logical - 42);
    ctx.restore();
    return finalizeTex(THREE, c, false, maxAniso);
  }

  // Classic — clean tactile satin ceramic bevel trim
  ctx.strokeStyle = "rgba(255,253,249,0.52)";
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, logical - 16, logical - 16);
  ctx.restore();
  return finalizeTex(THREE, c, false, maxAniso);
}

/* --------------------------------------------------------------------------
   Deterministic lightweight PRNG for crisp procedural textures
   -------------------------------------------------------------------------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToCss(hex) {
  return "#" + (Number(hex) & 0xffffff).toString(16).padStart(6, "0");
}

function mixHex(hexA, hexB, t) {
  const rA = (hexA >> 16) & 0xff, gA = (hexA >> 8) & 0xff, bA = hexA & 0xff;
  const rB = (hexB >> 16) & 0xff, gB = (hexB >> 8) & 0xff, bB = hexB & 0xff;
  const r = Math.round(rA + (rB - rA) * t);
  const g = Math.round(gA + (gB - gA) * t);
  const b = Math.round(bA + (bB - bA) * t);
  return (r << 16) | (g << 8) | b;
}

/* --------------------------------------------------------------------------
   Dynamic Flag Definitions & Procedural CanvasTexture
   -------------------------------------------------------------------------- */
export const FLAG_PALETTES = Object.freeze({
  BF: { stripes: "h", colors: ["#E02D2D", "#159B4F"], star: "#FFD618" },
  CI: { stripes: "v", colors: ["#F77F00", "#FFFFFF", "#00A665"] },
  SN: { stripes: "v", colors: ["#008F44", "#FDEF42", "#E81D26"], star: "#008F44" },
  MA: { solid: "#C8272D", pentagram: "#006D38" },
  FR: { stripes: "v", colors: ["#0043B8", "#FFFFFF", "#F02B3B"] },
  ML: { stripes: "v", colors: ["#14BE3E", "#FCD116", "#D9142B"] },
  CM: { stripes: "v", colors: ["#008465", "#D61428", "#FCD116"], star: "#FCD116" },
  TN: { solid: "#EC0014", disc: "#FFFFFF", crescent: "#EC0014" },
  BE: { stripes: "v", colors: ["#1A1A1A", "#FCE242", "#F02B3B"] },
  CA: { stripes: "v", ratios: [0.25, 0.5, 0.25], colors: ["#E00824", "#FFFFFF", "#E00824"], diamond: "#E00824" },
  CH: { solid: "#E02B1E", cross: "#FFFFFF" },
  OTHER: { stripes: "h", colors: ["#2B6FD4", "#2C9E4C", "#EAB01A"] }
});

function drawFivePointStar(ctx, cx, cy, outerR, innerR, color, strokeOnly = false) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  if (strokeOnly) {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, outerR * 0.17);
    ctx.lineJoin = "round";
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.restore();
}

export function getFlagConfettiColors(flagCode) {
  const key = String(flagCode || "BF").trim().toUpperCase();
  const def = FLAG_PALETTES[key] || FLAG_PALETTES.BF;
  const cols = def.colors || [def.solid || "#E02D2D", def.star || def.cross || def.pentagram || "#FFFFFF"];
  return cols.map(c => parseInt(c.replace("#", ""), 16));
}

export function buildFlagCanvasTexture(THREE, flagCode = "BF", size = 512, withStitchBorder = true, maxAniso = 8) {
  const key = String(flagCode || "BF").trim().toUpperCase();
  const def = FLAG_PALETTES[key] || FLAG_PALETTES.BF;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (def.solid) {
    ctx.fillStyle = def.solid;
    ctx.fillRect(0, 0, size, size);
  } else if (def.stripes === "h") {
    const n = def.colors.length;
    const h = size / n;
    def.colors.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect(0, Math.floor(i * h), size, Math.ceil(h) + 1);
    });
  } else if (def.stripes === "v") {
    const ratios = def.ratios || def.colors.map(() => 1 / def.colors.length);
    let x = 0;
    def.colors.forEach((c, i) => {
      const w = ratios[i] * size;
      ctx.fillStyle = c;
      ctx.fillRect(Math.floor(x), 0, Math.ceil(w) + 1, size);
      x += w;
    });
  }

  if (def.star) drawFivePointStar(ctx, size / 2, size / 2, size * 0.16, size * 0.065, def.star);
  if (def.pentagram) drawFivePointStar(ctx, size / 2, size / 2, size * 0.18, size * 0.072, def.pentagram, true);
  if (def.cross) {
    ctx.fillStyle = def.cross;
    ctx.fillRect(size * 0.42, size * 0.24, size * 0.16, size * 0.52);
    ctx.fillRect(size * 0.24, size * 0.42, size * 0.52, size * 0.16);
  }
  if (def.diamond) {
    ctx.fillStyle = def.diamond;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.30);
    ctx.lineTo(size * 0.64, size * 0.5);
    ctx.lineTo(size * 0.5, size * 0.70);
    ctx.lineTo(size * 0.36, size * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  if (def.disc) {
    ctx.fillStyle = def.disc;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = def.crescent;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = def.disc;
    ctx.beginPath();
    ctx.arc(size * 0.535, size / 2, size * 0.105, 0, Math.PI * 2);
    ctx.fill();
    drawFivePointStar(ctx, size * 0.545, size / 2, size * 0.065, size * 0.028, def.crescent);
  }

  // Crisp satin fabric weave
  ctx.fillStyle = "rgba(255,255,255,0.06)";
  for (let y = 0; y < size; y += 6) ctx.fillRect(0, y, size, 1);
  ctx.fillStyle = "rgba(0,0,0,0.04)";
  for (let x = 0; x < size; x += 6) ctx.fillRect(x, 0, 1, size);

  if (withStitchBorder) {
    // Double-stitched royal gold piping
    ctx.strokeStyle = "#E8B93C";
    ctx.lineWidth = Math.max(4, size * 0.026);
    ctx.strokeRect(size * 0.025, size * 0.025, size * 0.95, size * 0.95);
    ctx.strokeStyle = "#FFF2B2";
    ctx.lineWidth = Math.max(2, size * 0.014);
    ctx.setLineDash([size * 0.045, size * 0.025]);
    ctx.strokeRect(size * 0.06, size * 0.06, size * 0.88, size * 0.88);
    ctx.setLineDash([]);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, Number(maxAniso) || 8));
  tex.needsUpdate = true;
  return tex;
}

/* --------------------------------------------------------------------------
   Procedural Court CanvasTextures (HD 1024×1024, crisp 576×576 voxel, zero 404s)
   -------------------------------------------------------------------------- */
function makeCanvas(size = 512) {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  return [c, c.getContext("2d")];
}

function makeCourtCanvas(size = 1024) {
  const [c, ctx] = makeCanvas(size);
  ctx.save();
  ctx.scale(size / 256, size / 256);
  return [c, ctx];
}

function finalizeTex(THREE, canvas, nearest = false, maxAniso = 8) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, Number(maxAniso) || 8));
  if (nearest) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestMipmapLinearFilter;
    tex.generateMipmaps = true;
  }
  tex.needsUpdate = true;
  return tex;
}

function buildFrostCourtTex(THREE, isSoftwareGl = false) {
  const [c, ctx] = makeCourtCanvas(isSoftwareGl ? 512 : 1024);
  const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 168);
  g.addColorStop(0, "#FFFFFF");
  g.addColorStop(0.55, "#CFEFFF");
  g.addColorStop(1, "#63B8E8");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Carved crisp glacier snowflake
  ctx.save();
  ctx.translate(128, 128);
  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.lineWidth = 4.5;
  ctx.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 3);
    ctx.beginPath();
    ctx.moveTo(0, -12); ctx.lineTo(0, -86);
    ctx.moveTo(0, -52); ctx.lineTo(-18, -68);
    ctx.moveTo(0, -52); ctx.lineTo(18, -68);
    ctx.moveTo(0, -30); ctx.lineTo(-12, -42);
    ctx.moveTo(0, -30); ctx.lineTo(12, -42);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Sharp frost diamond sparkles in corners
  ctx.fillStyle = "#FFFFFF";
  [[32, 32], [224, 32], [32, 224], [224, 224]].forEach(([x, y]) => {
    drawFivePointStar(ctx, x, y, 8, 2.5, "#FFFFFF");
  });
  ctx.restore();
  return finalizeTex(THREE, c);
}

function buildGoldVelvetTex(THREE, playerHex, isSoftwareGl = false) {
  const [c, ctx] = makeCourtCanvas(isSoftwareGl ? 512 : 1024);
  // Deep saturated player-colored velvet (zero muddy/olive tones)
  const rich = mixHex(playerHex, 0xffffff, 0.04);
  const deep = mixHex(playerHex, 0x0b0514, 0.44);
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 178);
  g.addColorStop(0, hexToCss(rich));
  g.addColorStop(1, hexToCss(deep));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Crisp brushed gold damask lattice
  ctx.strokeStyle = "rgba(248, 214, 102, 0.36)";
  ctx.lineWidth = 2;
  const step = 32;
  for (let y = 0; y <= 256; y += step) {
    for (let x = 0; x <= 256; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, y - 16);
      ctx.lineTo(x + 16, y);
      ctx.lineTo(x, y + 16);
      ctx.lineTo(x - 16, y);
      ctx.closePath();
      ctx.stroke();
    }
  }
  // Ornate central diamond filigree
  ctx.save();
  ctx.translate(128, 128);
  ctx.strokeStyle = "rgba(255, 228, 130, 0.85)";
  ctx.lineWidth = 3.5;
  ctx.rotate(Math.PI / 4);
  ctx.strokeRect(-22, -22, 44, 44);
  ctx.fillStyle = "#F7D96E";
  ctx.beginPath();
  ctx.arc(0, 0, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Double gold inner frame
  ctx.strokeStyle = "#F2CA52";
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, 240, 240);
  ctx.strokeStyle = "rgba(255, 242, 180, 0.65)";
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, 220, 220);
  ctx.restore();
  return finalizeTex(THREE, c);
}

function buildNeonCircuitTex(THREE, playerHex, isSoftwareGl = false) {
  const [c, ctx] = makeCourtCanvas(isSoftwareGl ? 512 : 1024);
  ctx.fillStyle = "#0F1622";
  ctx.fillRect(0, 0, 256, 256);

  // Fine cyber grid
  ctx.strokeStyle = "rgba(56, 232, 255, 0.16)";
  ctx.lineWidth = 1.5;
  for (let i = 16; i < 256; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i, 0); ctx.lineTo(i, 256);
    ctx.moveTo(0, i); ctx.lineTo(256, i);
    ctx.stroke();
  }

  // Luminous PCB circuit traces linking center to 4 slots
  ctx.strokeStyle = "#38E8FF";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  [[62, 62], [194, 62], [62, 194], [194, 194]].forEach(([sx, sy]) => {
    ctx.beginPath();
    ctx.moveTo(128, 128);
    ctx.lineTo(128, sy);
    ctx.lineTo(sx, sy);
    ctx.stroke();
  });

  // Glowing dual frame border
  ctx.strokeStyle = "#38E8FF";
  ctx.lineWidth = 5;
  ctx.strokeRect(8, 8, 240, 240);

  // Center core reactor node tinted in player color
  ctx.fillStyle = hexToCss(playerHex);
  ctx.beginPath();
  ctx.arc(128, 128, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#E8FCFF";
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
  return finalizeTex(THREE, c);
}

function buildVoxelCourtTex(THREE) {
  // 100% original ultra-crisp pixel-art apple-green grass + warm oak planks (576×576 exact integer cells)
  const cells = 24;
  const px = 24;
  const size = cells * px;
  const [c, ctx] = makeCanvas(size);
  const rand = mulberry32(4242);

  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const border = x < 2 || y < 2 || x >= cells - 2 || y >= cells - 2;
      if (border) {
        const gShades = ["#4FA83B", "#5DB946", "#449632", "#6AC852"];
        ctx.fillStyle = gShades[Math.floor(rand() * gShades.length)];
        ctx.fillRect(x * px, y * px, px, px);
        if (rand() > 0.88) {
          ctx.fillStyle = rand() > 0.5 ? "#FFE45E" : "#FFF8EA";
          ctx.fillRect(x * px + 6, y * px + 6, 9, 9);
        }
      } else {
        const plankRow = y % 3;
        const seam = plankRow === 0 || ((x + Math.floor(y / 3) * 5) % 8 === 0);
        const wShades = ["#B8844A", "#C48F52", "#AE7A42", "#CC995C"];
        ctx.fillStyle = seam ? "#7F5428" : wShades[Math.floor(rand() * wShades.length)];
        ctx.fillRect(x * px, y * px, px, px);
      }
    }
  }
  return finalizeTex(THREE, c, true);
}

function buildCosmicCourtTex(THREE, isSoftwareGl = false) {
  const [c, ctx] = makeCourtCanvas(isSoftwareGl ? 512 : 1024);
  const rand = mulberry32(9907);
  const g = ctx.createRadialGradient(110, 110, 10, 128, 128, 180);
  g.addColorStop(0, "#2C337E");
  g.addColorStop(0.55, "#161B4A");
  g.addColorStop(1, "#0B0E2C");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Soft nebula cloud tint
  const neb = ctx.createRadialGradient(174, 86, 5, 174, 86, 98);
  neb.addColorStop(0, "rgba(130, 150, 255, 0.36)");
  neb.addColorStop(1, "rgba(130, 150, 255, 0)");
  ctx.fillStyle = neb;
  ctx.fillRect(0, 0, 256, 256);

  // Bright gold constellation lines
  const nodes = [[38, 128], [76, 108], [128, 128], [180, 148], [218, 122], [128, 44], [128, 210]];
  ctx.strokeStyle = "rgba(255, 224, 120, 0.72)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(nodes[0][0], nodes[0][1]);
  nodes.slice(1, 5).forEach(([nx, ny]) => ctx.lineTo(nx, ny));
  ctx.moveTo(nodes[5][0], nodes[5][1]); ctx.lineTo(nodes[2][0], nodes[2][1]);
  ctx.lineTo(nodes[6][0], nodes[6][1]);
  ctx.stroke();

  // Scattered stars
  for (let i = 0; i < 68; i++) {
    const sx = rand() * 256;
    const sy = rand() * 256;
    const sr = rand() > 0.84 ? 2.5 : 1.3;
    ctx.fillStyle = rand() > 0.32 ? "#FFF3BF" : "#B0D2FF";
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  nodes.forEach(([nx, ny]) => {
    drawFivePointStar(ctx, nx, ny, 6.5, 2.5, "#FFE580");
  });

  // Crisp gold astral frame
  ctx.strokeStyle = "#F0C954";
  ctx.lineWidth = 3.5;
  ctx.strokeRect(10, 10, 236, 236);
  ctx.restore();
  return finalizeTex(THREE, c);
}

function buildJadeCourtTex(THREE, isSoftwareGl = false) {
  const [c, ctx] = makeCourtCanvas(isSoftwareGl ? 512 : 1024);
  const rand = mulberry32(3141);
  const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 175);
  g.addColorStop(0, "#24A37A");
  g.addColorStop(0.55, "#1D8A68");
  g.addColorStop(1, "#125E46");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Carved mineral veins
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = rand() > 0.45 ? "rgba(182, 245, 218, 0.14)" : "rgba(8, 36, 26, 0.16)";
    ctx.fillRect(rand() * 256, rand() * 256, 3 + rand() * 5, 2 + rand() * 4);
  }

  // Double gold temple frame inlays
  ctx.strokeStyle = "#E8BC52";
  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, 236, 236);
  ctx.lineWidth = 2;
  ctx.strokeRect(22, 22, 212, 212);

  // Centered geometric lotus medallion
  ctx.save();
  ctx.translate(128, 128);
  ctx.strokeStyle = "rgba(246, 212, 118, 0.72)";
  ctx.lineWidth = 2.8;
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 4);
    ctx.strokeRect(-18, -18, 36, 36);
  }
  ctx.fillStyle = "#F0C954";
  ctx.beginPath();
  ctx.arc(0, 0, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.restore();
  return finalizeTex(THREE, c);
}

function buildSakuraCourtTex(THREE, isSoftwareGl = false) {
  const [c, ctx] = makeCourtCanvas(isSoftwareGl ? 512 : 1024);
  const g = ctx.createRadialGradient(128, 128, 14, 128, 128, 180);
  g.addColorStop(0, "#FFF6F8");
  g.addColorStop(0.58, "#FAD5E1");
  g.addColorStop(1, "#F4A6BE");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Seigaiha washi wave arcs
  ctx.strokeStyle = "rgba(214, 122, 152, 0.28)";
  ctx.lineWidth = 1.6;
  for (let row = 0; row < 10; row++) {
    const oy = row * 28;
    const off = (row % 2) * 24;
    for (let col = -1; col < 7; col++) {
      const ox = col * 48 + off;
      [12, 20].forEach(r => {
        ctx.beginPath();
        ctx.arc(ox, oy, r, Math.PI, 0);
        ctx.stroke();
      });
    }
  }

  // Painted cherry blossoms
  const drawBlossom = (bx, by, br) => {
    ctx.save();
    ctx.translate(bx, by);
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI * 2) / 5);
      ctx.fillStyle = "#F48FB1";
      ctx.beginPath();
      ctx.ellipse(0, -br * 0.56, br * 0.36, br * 0.54, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = "#E8B93C";
    ctx.beginPath();
    ctx.arc(0, 0, br * 0.21, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  drawBlossom(34, 34, 19);
  drawBlossom(222, 36, 17);
  drawBlossom(36, 220, 17);
  drawBlossom(220, 220, 19);
  drawBlossom(64, 22, 11);
  drawBlossom(194, 232, 11);

  ctx.fillStyle = "rgba(244, 134, 170, 0.80)";
  [[118, 42, 0.5], [146, 212, -0.4], [46, 128, 0.9], [206, 124, -0.8]].forEach(([px, py, rot]) => {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, 7.5, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
  ctx.restore();
  return finalizeTex(THREE, c);
}

function buildFounderCourtTex(THREE, isSoftwareGl = false) {
  const [c, ctx] = makeCourtCanvas(isSoftwareGl ? 512 : 1024);
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 175);
  g.addColorStop(0, "#24201A");
  g.addColorStop(0.55, "#141418");
  g.addColorStop(1, "#09090C");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Imperial 24k gold sunburst
  ctx.save();
  ctx.translate(128, 128);
  ctx.strokeStyle = "rgba(240, 201, 84, 0.24)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 16, Math.sin(a) * 16);
    ctx.lineTo(Math.cos(a) * 124, Math.sin(a) * 124);
    ctx.stroke();
  }
  drawFivePointStar(ctx, 0, 0, 22, 9, "#F0C954");
  ctx.restore();

  // Double blazing 24k gold bezel
  ctx.strokeStyle = "#F0C954";
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 236, 236);
  ctx.strokeStyle = "rgba(255, 235, 160, 0.65)";
  ctx.lineWidth = 1.8;
  ctx.strokeRect(20, 20, 216, 216);
  ctx.restore();
  return finalizeTex(THREE, c);
}

/* --------------------------------------------------------------------------
   Shared Geometry Helpers (with crisp close-up bevels & micro-details)
   -------------------------------------------------------------------------- */
function addPlayerBaseRing(ctx, parent, radius = 0.415, y = 0.088) {
  const { THREE, playerHex, trackLocalGeo, trackLocalMat } = ctx;
  const geo = trackLocalGeo(new THREE.TorusGeometry(radius, 0.030, 12, 32));
  geo.rotateX(Math.PI / 2);
  const mat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: playerHex,
    roughness: 0.26,
    metalness: 0.10
  }));
  const ring = new THREE.Mesh(geo, mat);
  ring.position.y = y;
  parent.add(ring);
}

function addPlayerHouseTrim(ctx, group, cx, cz, size = 5.92, y = 0.168) {
  const { THREE, playerHex, trackLocalGeo, trackLocalMat } = ctx;
  const t = 0.12;
  const h = 0.04;
  const mat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: playerHex,
    roughness: 0.28,
    metalness: 0.10
  }));
  const barHGeo = trackLocalGeo(new THREE.BoxGeometry(size, h, t));
  const barVGeo = trackLocalGeo(new THREE.BoxGeometry(t, h, size));
  const half = size / 2 - t / 2;
  const n = new THREE.Mesh(barHGeo, mat); n.position.set(cx, y, cz - half);
  const s = new THREE.Mesh(barHGeo, mat); s.position.set(cx, y, cz + half);
  const w = new THREE.Mesh(barVGeo, mat); w.position.set(cx - half, y, cz);
  const e = new THREE.Mesh(barVGeo, mat); e.position.set(cx + half, y, cz);
  group.add(n, s, w, e);
}

function addMiniCrown(ctx, parent, y = 1.18, colorHex = 0xf0c954, scale = 1.0, points = 5) {
  const { THREE, trackLocalGeo, trackLocalMat } = ctx;
  const crownGroup = new THREE.Group();
  crownGroup.position.y = y;
  crownGroup.scale.setScalar(scale);

  const goldMat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.18,
    metalness: 0.90
  }));
  const bandGeo = trackLocalGeo(new THREE.CylinderGeometry(0.15, 0.128, 0.095, 18));
  const band = new THREE.Mesh(bandGeo, goldMat);
  crownGroup.add(band);

  // Subtle top pearl rim
  const rimGeo = trackLocalGeo(new THREE.TorusGeometry(0.148, 0.014, 8, 18));
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, goldMat);
  rim.position.y = 0.042;
  crownGroup.add(rim);

  const spikeGeo = trackLocalGeo(new THREE.ConeGeometry(0.040, 0.135, 8));
  const tipGeo = trackLocalGeo(new THREE.SphereGeometry(0.018, 8, 6));
  for (let i = 0; i < points; i++) {
    const a = (i * Math.PI * 2) / points;
    const sx = Math.cos(a) * 0.118;
    const sz = Math.sin(a) * 0.118;
    const spike = new THREE.Mesh(spikeGeo, goldMat);
    spike.position.set(sx, 0.088, sz);
    crownGroup.add(spike);
    const tip = new THREE.Mesh(tipGeo, goldMat);
    tip.position.set(sx, 0.155, sz);
    crownGroup.add(tip);
  }
  parent.add(crownGroup);
}

function addStandardSlots(ctx, group, cx, cz, rimColor, wellColor, rimMatOpts = {}, wellMatOpts = {}) {
  const { THREE, homeSlotOffsets, sharedGeos, trackLocalMat } = ctx;
  const rimMat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: rimColor,
    roughness: 0.30,
    metalness: 0.06,
    ...rimMatOpts
  }));
  const wellMat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: wellColor,
    roughness: 0.46,
    metalness: 0.03,
    ...wellMatOpts
  }));
  homeSlotOffsets.forEach(([ox, oz]) => {
    const ring = new THREE.Mesh(sharedGeos.slotRingGeo, rimMat);
    ring.position.set(cx + ox, 0.185, cz + oz);
    ring.receiveShadow = true;
    group.add(ring);

    const well = new THREE.Mesh(sharedGeos.slotWellGeo, wellMat);
    well.position.set(cx + ox, 0.16, cz + oz);
    well.receiveShadow = true;
    group.add(well);
  });
}

function createBaseDisc(ctx, colorHex = 0xfffdf9, roughness = 0.24, metalness = 0.05) {
  const { THREE, sharedGeos, trackLocalMat } = ctx;
  const mat = trackLocalMat(new THREE.MeshStandardMaterial({ color: colorHex, roughness, metalness }));
  const base = new THREE.Mesh(sharedGeos.baseGeo, mat);
  base.position.y = 0.045;
  base.castShadow = !ctx.isSoftwareGl;
  base.receiveShadow = true;
  return base;
}

/* --------------------------------------------------------------------------
   Reusable Pedestal Builder for #shopModal 3D Armory Showcase
   -------------------------------------------------------------------------- */
export function buildMiniPedestal(ctx, skinId) {
  const { THREE, playerHex, softHex, skinFlag, trackLocalGeo, trackLocalMat, trackLocalTex } = ctx;
  const group = new THREE.Group();
  const id = String(skinId || "classic").toLowerCase();

  let frameColor = playerHex;
  let frameRough = 0.32;
  let frameMetal = 0.06;
  let topMatOpts = { color: 0xfbf7f0, roughness: 0.40, metalness: 0.02 };

  if (id === "frost") {
    frameColor = 0x63b8e8; frameRough = 0.20; frameMetal = 0.12;
    topMatOpts = { map: trackLocalTex(buildFrostCourtTex(THREE)), roughness: 0.22, metalness: 0.10 };
  } else if (id === "gold") {
    frameColor = 0xe8b93c; frameRough = 0.20; frameMetal = 0.88;
    topMatOpts = { map: trackLocalTex(buildGoldVelvetTex(THREE, playerHex)), roughness: 0.78, metalness: 0.10 };
  } else if (id === "flag") {
    frameColor = 0xe8b93c; frameRough = 0.24; frameMetal = 0.78;
    topMatOpts = { map: trackLocalTex(buildFlagCanvasTexture(THREE, skinFlag || "BF", 512, true)), roughness: 0.56, metalness: 0.04 };
  } else if (id === "neon") {
    frameColor = 0x0f1622; frameRough = 0.46; frameMetal = 0.32;
    const cTex = trackLocalTex(buildNeonCircuitTex(THREE, playerHex));
    topMatOpts = { map: cTex, emissiveMap: cTex, emissive: new THREE.Color(0x38e8ff), emissiveIntensity: 0.45, roughness: 0.40, metalness: 0.25 };
  } else if (id === "voxel") {
    frameColor = 0xb8844a; frameRough = 0.72; frameMetal = 0.0;
    topMatOpts = { map: trackLocalTex(buildVoxelCourtTex(THREE)), roughness: 0.84, metalness: 0.0 };
  } else if (id === "cosmic") {
    frameColor = 0x161b4a; frameRough = 0.34; frameMetal = 0.40;
    const sTex = trackLocalTex(buildCosmicCourtTex(THREE));
    topMatOpts = { map: sTex, emissiveMap: sTex, emissive: new THREE.Color(0x8aa6ff), emissiveIntensity: 0.24, roughness: 0.32, metalness: 0.18 };
  } else if (id === "jade") {
    frameColor = 0xcbb692; frameRough = 0.58; frameMetal = 0.06;
    topMatOpts = { map: trackLocalTex(buildJadeCourtTex(THREE)), roughness: 0.36, metalness: 0.12 };
  } else if (id === "sakura") {
    frameColor = 0xc9a66b; frameRough = 0.44; frameMetal = 0.04;
    topMatOpts = { map: trackLocalTex(buildSakuraCourtTex(THREE)), roughness: 0.40, metalness: 0.02 };
  } else if (id === "founder") {
    frameColor = 0x141418; frameRough = 0.22; frameMetal = 0.62;
    topMatOpts = { map: trackLocalTex(buildFounderCourtTex(THREE)), roughness: 0.26, metalness: 0.38 };
  } else {
    topMatOpts = { color: mixHex(softHex, 0xfffdf9, 0.55), roughness: 0.34, metalness: 0.02 };
  }

  // Stepped ceramic/stone turntable plinth
  const baseGeo = trackLocalGeo(new THREE.CylinderGeometry(1.18, 1.32, 0.24, 36));
  const baseMat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: frameColor,
    roughness: frameRough,
    metalness: frameMetal
  }));
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.position.y = -0.14;
  base.receiveShadow = true;
  group.add(base);

  // Textured inner medallion deck
  const deckGeo = trackLocalGeo(new THREE.CylinderGeometry(1.02, 1.04, 0.06, 36));
  const deckMat = trackLocalMat(new THREE.MeshStandardMaterial(topMatOpts));
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.position.y = 0.0;
  deck.receiveShadow = true;
  group.add(deck);

  // Crisp player-color identity trim ring
  const trimGeo = trackLocalGeo(new THREE.TorusGeometry(1.08, 0.042, 12, 40));
  trimGeo.rotateX(Math.PI / 2);
  const trimMat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: id === "neon" ? 0x38e8ff : (id === "founder" ? 0xf0c954 : playerHex),
    roughness: 0.24,
    metalness: (id === "founder" || id === "gold") ? 0.86 : 0.14,
    emissive: id === "neon" ? 0x38e8ff : 0x000000,
    emissiveIntensity: id === "neon" ? 0.65 : 0
  }));
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.position.y = 0.015;
  group.add(trim);

  // Secondary bottom shadow collar
  const skirtGeo = trackLocalGeo(new THREE.CylinderGeometry(1.36, 1.40, 0.07, 36));
  const skirtMat = trackLocalMat(new THREE.MeshStandardMaterial({
    color: 0xc8ba9f,
    roughness: 0.56,
    metalness: 0.04
  }));
  const skirt = new THREE.Mesh(skirtGeo, skirtMat);
  skirt.position.y = -0.285;
  skirt.receiveShadow = true;
  group.add(skirt);

  return group;
}

/* --------------------------------------------------------------------------
   Register All 10 Vibrant, Close-Up Crafted Procedural 3D Skins
   -------------------------------------------------------------------------- */

// 1. CLASSIC — Céramique Classique
registerSkin3D("classic", {
  animProfile: ANIM_PROFILES.classic,
  homePathStyle: (pHex) => ({ color: pHex, roughness: 0.28, metalness: 0.04, emissive: 0x000000, emissiveIntensity: 0 }),
  particles: (pHex) => ({ shape: "dot", colors: [0xfffdf9, pHex], stepCount: 3, captureCount: 8, scale: 0.068 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, softHex, cx, cz, trackLocalMat } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: playerHex, roughness: 0.28, metalness: 0.04,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xfcf9f2, roughness: 0.48, metalness: 0.02
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(ctx, group, cx, cz, 0xfffdf9, softHex);
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0xfffdf9, 0.24, 0.04));
    addPlayerBaseRing(ctx, group, 0.405, 0.088);

    const body = new THREE.Mesh(sharedGeos.pawnBodyGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: pawnHex, roughness: 0.24, metalness: 0.06
    })));
    body.castShadow = !ctx.isSoftwareGl; body.receiveShadow = true;
    group.add(body);

    const collar = new THREE.Mesh(sharedGeos.collarGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xedc65c, roughness: 0.22, metalness: 0.72
    })));
    collar.position.y = 0.72;
    group.add(collar);

    const crownBead = new THREE.Mesh(sharedGeos.crownDotGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xfffdf9, roughness: 0.22, metalness: 0.06
    })));
    crownBead.position.y = 1.22;
    group.add(crownBead);

    // Subtle front directional dot for crisp readability of movement facing
    const facePip = new THREE.Mesh(trackLocalGeo(new THREE.SphereGeometry(0.036, 10, 8)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xfffdf9, roughness: 0.22, metalness: 0.08
    })));
    facePip.position.set(0, 0.96, 0.225);
    group.add(facePip);

    return { group, orbitGroup: null };
  }
});

// 2. FROST — Noël Givré
registerSkin3D("frost", {
  animProfile: ANIM_PROFILES.frost,
  homePathStyle: (pHex) => ({ color: mixHex(pHex, 0xcfefff, 0.22), roughness: 0.18, metalness: 0.12, emissive: 0x63b8e8, emissiveIntensity: 0.06 }),
  particles: (pHex) => ({ shape: "snow", colors: [0xffffff, 0xcfefff, 0x63b8e8, pHex], stepCount: 5, captureCount: 11, scale: 0.09 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, softHex, cx, cz, trackLocalGeo, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0x63b8e8, roughness: 0.20, metalness: 0.12,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    addPlayerHouseTrim(ctx, group, cx, cz, 5.88, 0.169);

    const frostTex = trackLocalTex(buildFrostCourtTex(THREE, ctx.isSoftwareGl));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: frostTex, roughness: 0.20, metalness: 0.10
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    // Sculpted pure white snow cushions + corner glacier spires
    const snowMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.0 }));
    const puffGeo = trackLocalGeo(new THREE.SphereGeometry(0.32, 12, 8));
    [[-2.55, -2.55], [2.55, -2.55], [-2.55, 2.55], [2.55, 2.55], [0, -2.68], [0, 2.68], [-2.68, 0], [2.68, 0]].forEach(([ox, oz], i) => {
      const puff = new THREE.Mesh(puffGeo, snowMat);
      puff.scale.set(i < 4 ? 1.38 : 1.85, 0.45, i < 4 ? 1.38 : 0.74);
      if (i >= 6) puff.rotation.y = Math.PI / 2;
      puff.position.set(cx + ox, 0.175, cz + oz);
      group.add(puff);
    });

    const spireGeo = trackLocalGeo(new THREE.ConeGeometry(0.14, 0.38, 6));
    const iceMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xcfefff, roughness: 0.12, metalness: 0.22, transparent: true, opacity: 0.88
    }));
    [[-2.62, -2.62], [2.62, -2.62], [-2.62, 2.62], [2.62, 2.62]].forEach(([ox, oz]) => {
      const sp = new THREE.Mesh(spireGeo, iceMat);
      sp.position.set(cx + ox, 0.32, cz + oz);
      sp.castShadow = !ctx.isSoftwareGl;
      group.add(sp);
    });

    addStandardSlots(ctx, group, cx, cz, 0xffffff, mixHex(softHex, 0xcfefff, 0.45), { roughness: 0.22 }, { roughness: 0.26 });
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0xffffff, 0.18, 0.08));
    addPlayerBaseRing(ctx, group, 0.405, 0.088);

    const crystalMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: mixHex(pawnHex, 0xcfefff, 0.26),
      roughness: 0.12,
      metalness: 0.22,
      transparent: true,
      opacity: 0.90
    }));
    const lower = new THREE.Mesh(trackLocalGeo(new THREE.CylinderGeometry(0.18, 0.315, 0.62, 6)), crystalMat);
    lower.position.y = 0.38;
    lower.castShadow = !ctx.isSoftwareGl; lower.receiveShadow = true;
    group.add(lower);

    const upper = new THREE.Mesh(trackLocalGeo(new THREE.OctahedronGeometry(0.255, 0)), crystalMat);
    upper.position.y = 0.94;
    upper.scale.set(1, 1.22, 1);
    upper.castShadow = !ctx.isSoftwareGl; upper.receiveShadow = true;
    group.add(upper);

    // Pure white frost collar + faceted icicle finial
    const frostCollar = new THREE.Mesh(sharedGeos.collarGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.48, metalness: 0.06
    })));
    frostCollar.position.y = 0.68;
    group.add(frostCollar);

    const spire = new THREE.Mesh(trackLocalGeo(new THREE.ConeGeometry(0.065, 0.18, 6)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe6f8ff, roughness: 0.10, metalness: 0.26
    })));
    spire.position.y = 1.26;
    group.add(spire);

    // Front crystal badge for clear facing direction
    const gem = new THREE.Mesh(trackLocalGeo(new THREE.OctahedronGeometry(0.055, 0)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xffffff, emissive: 0x63b8e8, emissiveIntensity: 0.45, roughness: 0.12
    })));
    gem.position.set(0, 0.92, 0.22);
    group.add(gem);

    return { group, orbitGroup: null };
  }
});

// 3. GOLD — Or Impérial
registerSkin3D("gold", {
  animProfile: ANIM_PROFILES.gold,
  homePathStyle: (pHex) => ({ color: pHex, roughness: 0.24, metalness: 0.24, emissive: 0xe8b93c, emissiveIntensity: 0.06 }),
  particles: (pHex) => ({ shape: "star", colors: [0xfff0a6, 0xe8b93c, pHex], stepCount: 5, captureCount: 12, scale: 0.085 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, cx, cz, trackLocalGeo, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8b93c, roughness: 0.20, metalness: 0.88,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    // Corner brass cabochon studs
    const studGeo = trackLocalGeo(new THREE.SphereGeometry(0.16, 12, 8));
    const studMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xffe07d, roughness: 0.16, metalness: 0.92 }));
    [[-2.58, -2.58], [2.58, -2.58], [-2.58, 2.58], [2.58, 2.58]].forEach(([ox, oz]) => {
      const s = new THREE.Mesh(studGeo, studMat);
      s.scale.set(1, 0.52, 1);
      s.position.set(cx + ox, 0.18, cz + oz);
      group.add(s);
    });

    addPlayerHouseTrim(ctx, group, cx, cz, 5.88, 0.169);

    const velvetTex = trackLocalTex(buildGoldVelvetTex(THREE, playerHex));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: velvetTex, roughness: 0.80, metalness: 0.10
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(
      ctx, group, cx, cz,
      0xf4d162, mixHex(playerHex, 0x0b0514, 0.48),
      { roughness: 0.18, metalness: 0.90 },
      { roughness: 0.84, metalness: 0.06 }
    );
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0x1a1510, 0.24, 0.50));
    addPlayerBaseRing(ctx, group, 0.415, 0.088);

    const body = new THREE.Mesh(sharedGeos.pawnBodyGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8b93c, roughness: 0.20, metalness: 0.88
    })));
    body.castShadow = !ctx.isSoftwareGl; body.receiveShadow = true;
    group.add(body);

    const enamelCollar = new THREE.Mesh(sharedGeos.collarGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: pawnHex, roughness: 0.20, metalness: 0.18
    })));
    enamelCollar.position.y = 0.72;
    group.add(enamelCollar);

    // Front player-colored royal gem clasp for facing clarity
    const gem = new THREE.Mesh(trackLocalGeo(new THREE.OctahedronGeometry(0.06, 0)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: pawnHex, roughness: 0.14, metalness: 0.20
    })));
    gem.position.set(0, 0.94, 0.23);
    group.add(gem);

    addMiniCrown(ctx, group, 1.18, 0xf8d868, 1.04, 5);
    return { group, orbitGroup: null };
  }
});

// 4. FLAG — Drapeau National
registerSkin3D("flag", {
  animProfile: ANIM_PROFILES.flag,
  homePathStyle: (pHex) => ({ color: pHex, roughness: 0.30, metalness: 0.04, emissive: 0x000000, emissiveIntensity: 0 }),
  particles: (pHex, skinFlag) => ({
    shape: "confetti",
    colors: getFlagConfettiColors(skinFlag || "BF").concat([pHex]),
    stepCount: 5, captureCount: 12, scale: 0.088
  }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, softHex, cx, cz, skinFlag, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: playerHex, roughness: 0.30, metalness: 0.06,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    const flagTex = trackLocalTex(buildFlagCanvasTexture(THREE, skinFlag || "BF", ctx.isSoftwareGl ? 512 : 1024, true, ctx.maxAnisotropy || 8));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: flagTex, roughness: 0.56, metalness: 0.04
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(ctx, group, cx, cz, 0xe8b93c, mixHex(softHex, 0xfffdf9, 0.28), { metalness: 0.78, roughness: 0.22 }, { roughness: 0.52 });
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, skinFlag, trackLocalGeo, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0xfffdf9, 0.24, 0.04));
    addPlayerBaseRing(ctx, group, 0.41, 0.088);

    const body = new THREE.Mesh(sharedGeos.pawnBodyGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: pawnHex, roughness: 0.24, metalness: 0.06
    })));
    body.castShadow = !ctx.isSoftwareGl; body.receiveShadow = true;
    group.add(body);

    const goldRing = new THREE.Mesh(sharedGeos.collarGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8b93c, roughness: 0.22, metalness: 0.80
    })));
    goldRing.position.y = 0.72;
    group.add(goldRing);

    // Gold-framed national crest medallion at crown
    const bezelGeo = trackLocalGeo(new THREE.CylinderGeometry(0.185, 0.185, 0.055, 24));
    const bezel = new THREE.Mesh(bezelGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8b93c, roughness: 0.20, metalness: 0.86
    })));
    bezel.position.y = 1.235;
    group.add(bezel);

    const emblemTex = trackLocalTex(buildFlagCanvasTexture(THREE, skinFlag || "BF", 512, false, ctx.maxAnisotropy || 8));
    const discGeo = trackLocalGeo(new THREE.CylinderGeometry(0.155, 0.155, 0.068, 22));
    const disc = new THREE.Mesh(discGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: emblemTex, roughness: 0.30, metalness: 0.05
    })));
    disc.position.y = 1.242;
    group.add(disc);

    // Forward chevron sash emblem
    const emblem = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.14, 0.08, 0.04)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8b93c, roughness: 0.20, metalness: 0.84
    })));
    emblem.position.set(0, 0.94, 0.23);
    group.add(emblem);

    return { group, orbitGroup: null };
  }
});

// 5. NEON — Néon Polaire
registerSkin3D("neon", {
  animProfile: ANIM_PROFILES.neon,
  homePathStyle: (pHex) => ({ color: mixHex(pHex, 0x0f1622, 0.14), roughness: 0.26, metalness: 0.18, emissive: pHex, emissiveIntensity: 0.22 }),
  particles: (pHex) => ({ shape: "spark", colors: [0x38e8ff, 0xe8fcff, pHex], stepCount: 6, captureCount: 14, scale: 0.08 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, cx, cz, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0x0f1622, roughness: 0.50, metalness: 0.28,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0.10
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    addPlayerHouseTrim(ctx, group, cx, cz, 5.90, 0.170);

    const circuitTex = trackLocalTex(buildNeonCircuitTex(THREE, playerHex));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: circuitTex,
      emissiveMap: circuitTex,
      emissive: new THREE.Color(0x38e8ff),
      emissiveIntensity: 0.44,
      roughness: 0.44,
      metalness: 0.24
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(
      ctx, group, cx, cz,
      0x38e8ff, 0x090e18,
      { emissive: 0x38e8ff, emissiveIntensity: 0.55, roughness: 0.24 },
      { roughness: 0.56, metalness: 0.22 }
    );
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0x0f1622, 0.42, 0.30));
    addPlayerBaseRing(ctx, group, 0.41, 0.088);

    const body = new THREE.Mesh(sharedGeos.pawnBodyGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0x0f1622, roughness: 0.32, metalness: 0.42
    })));
    body.castShadow = !ctx.isSoftwareGl; body.receiveShadow = true;
    group.add(body);

    const lowerNeonGeo = trackLocalGeo(new THREE.TorusGeometry(0.228, 0.026, 10, 28));
    lowerNeonGeo.rotateX(Math.PI / 2);
    const lowerNeon = new THREE.Mesh(lowerNeonGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: pawnHex, emissive: pawnHex, emissiveIntensity: 0.95, roughness: 0.16
    })));
    lowerNeon.position.y = 0.36;
    group.add(lowerNeon);

    const upperNeon = new THREE.Mesh(sharedGeos.collarGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0x38e8ff, emissive: 0x38e8ff, emissiveIntensity: 1.0, roughness: 0.16
    })));
    upperNeon.position.y = 0.72;
    group.add(upperNeon);

    // Glowing front cyber visor bar (unmistakable facing direction!)
    const visor = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.28, 0.065, 0.07)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8fcff, emissive: 0x38e8ff, emissiveIntensity: 1.15, roughness: 0.12
    })));
    visor.position.set(0, 0.96, 0.215);
    group.add(visor);

    const crownGlow = new THREE.Mesh(sharedGeos.crownDotGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8fcff, emissive: pawnHex, emissiveIntensity: 1.0, roughness: 0.14
    })));
    crownGlow.position.y = 1.22;
    group.add(crownGlow);

    return { group, orbitGroup: null };
  }
});

// 6. VOXEL — Voxel / Bloc (100% original cubic explorer, zero copyrighted elements)
registerSkin3D("voxel", {
  animProfile: ANIM_PROFILES.voxel,
  homePathStyle: (pHex) => ({ color: pHex, roughness: 0.50, metalness: 0.02, emissive: 0x000000, emissiveIntensity: 0 }),
  particles: (pHex) => ({ shape: "cube", colors: [pHex, 0xb8844a, 0x4fa83b, 0xfff8e6], stepCount: 5, captureCount: 12, scale: 0.082 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, softHex, cx, cz, trackLocalGeo, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xb8844a, roughness: 0.72, metalness: 0.0,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    addPlayerHouseTrim(ctx, group, cx, cz, 5.90, 0.170);

    const voxelTex = trackLocalTex(buildVoxelCourtTex(THREE));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: voxelTex, roughness: 0.84, metalness: 0.0
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    // 4 chunky player-colored voxel corner posts
    const postGeo = trackLocalGeo(new THREE.BoxGeometry(0.46, 0.24, 0.46));
    const postMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: playerHex, roughness: 0.58, metalness: 0.0 }));
    [[-2.58, -2.58], [2.58, -2.58], [-2.58, 2.58], [2.58, 2.58]].forEach(([ox, oz]) => {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(cx + ox, 0.19, cz + oz);
      post.castShadow = !ctx.isSoftwareGl;
      group.add(post);
    });

    const stoneRimGeo = trackLocalGeo(new THREE.BoxGeometry(1.30, 0.07, 1.30));
    const stoneWellGeo = trackLocalGeo(new THREE.BoxGeometry(0.98, 0.09, 0.98));
    const stoneRimMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xa6adb2, roughness: 0.84 }));
    const stoneWellMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: mixHex(softHex, 0xbec4c8, 0.40), roughness: 0.86 }));
    ctx.homeSlotOffsets.forEach(([ox, oz]) => {
      const r = new THREE.Mesh(stoneRimGeo, stoneRimMat); r.position.set(cx + ox, 0.185, cz + oz); r.receiveShadow = true;
      const w = new THREE.Mesh(stoneWellGeo, stoneWellMat); w.position.set(cx + ox, 0.16, cz + oz); w.receiveShadow = true;
      group.add(r, w);
    });
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, pawnHex, deepHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();

    const plinth = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.66, 0.09, 0.66)), trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xfff8ec, roughness: 0.62 })));
    plinth.position.y = 0.045;
    plinth.castShadow = !ctx.isSoftwareGl; plinth.receiveShadow = true;
    group.add(plinth);
    addPlayerBaseRing(ctx, group, 0.40, 0.088);

    const tunicMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: pawnHex, roughness: 0.56, metalness: 0.0 }));
    const beltMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.80 }));
    const skinMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xf4dec4, roughness: 0.70 }));
    const darkMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0x241f1c, roughness: 0.48 }));
    const buckleMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xe8b93c, roughness: 0.24, metalness: 0.72 }));

    // Boots
    const bootGeo = trackLocalGeo(new THREE.BoxGeometry(0.16, 0.10, 0.22));
    const bootL = new THREE.Mesh(bootGeo, beltMat); bootL.position.set(-0.11, 0.12, 0.02);
    const bootR = new THREE.Mesh(bootGeo, beltMat); bootR.position.set(0.11, 0.12, 0.02);
    group.add(bootL, bootR);

    // Torso
    const torso = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.44, 0.46, 0.36)), tunicMat);
    torso.position.y = 0.38;
    torso.castShadow = !ctx.isSoftwareGl; torso.receiveShadow = true;
    group.add(torso);

    // Explorer backpack (shows nicely from behind & 360° Armory drag!)
    const pack = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.32, 0.34, 0.15)), beltMat);
    pack.position.set(0, 0.40, -0.24);
    pack.castShadow = !ctx.isSoftwareGl;
    group.add(pack);
    const packFlap = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.34, 0.10, 0.17)), buckleMat);
    packFlap.position.set(0, 0.54, -0.24);
    group.add(packFlap);

    const belt = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.47, 0.085, 0.39)), beltMat);
    belt.position.y = 0.27;
    group.add(belt);
    const buckle = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.11, 0.11, 0.05)), buckleMat);
    buckle.position.set(0, 0.27, 0.195);
    group.add(buckle);

    // Blocky side arms
    const armGeo = trackLocalGeo(new THREE.BoxGeometry(0.12, 0.34, 0.16));
    const armL = new THREE.Mesh(armGeo, tunicMat); armL.position.set(-0.28, 0.38, 0);
    const armR = new THREE.Mesh(armGeo, tunicMat); armR.position.set(0.28, 0.38, 0);
    group.add(armL, armR);

    // Head + friendly original eyes + smile
    const head = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.42, 0.42, 0.42)), skinMat);
    head.position.y = 0.82;
    head.castShadow = !ctx.isSoftwareGl; head.receiveShadow = true;
    group.add(head);

    const eyeGeo = trackLocalGeo(new THREE.BoxGeometry(0.06, 0.075, 0.03));
    const eyeL = new THREE.Mesh(eyeGeo, darkMat); eyeL.position.set(-0.09, 0.83, 0.215);
    const eyeR = new THREE.Mesh(eyeGeo, darkMat); eyeR.position.set(0.09, 0.83, 0.215);
    const smile = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.14, 0.035, 0.03)), trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xb05a46, roughness: 0.6 })));
    smile.position.set(0, 0.72, 0.215);
    group.add(eyeL, eyeR, smile);

    // Explorer cap + visor + crest in deep player color
    const cap = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.46, 0.15, 0.46)), tunicMat);
    cap.position.y = 1.06;
    cap.castShadow = !ctx.isSoftwareGl;
    group.add(cap);
    const visor = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.44, 0.055, 0.16)), trackLocalMat(new THREE.MeshStandardMaterial({ color: deepHex, roughness: 0.52 })));
    visor.position.set(0, 1.01, 0.26);
    group.add(visor);
    const crest = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.14, 0.12, 0.30)), trackLocalMat(new THREE.MeshStandardMaterial({ color: deepHex, roughness: 0.52 })));
    crest.position.y = 1.17;
    group.add(crest);

    return { group, orbitGroup: null };
  }
});

// 7. COSMIC — Nuit Cosmique
registerSkin3D("cosmic", {
  animProfile: ANIM_PROFILES.cosmic,
  homePathStyle: (pHex) => ({ color: mixHex(pHex, 0x161b4a, 0.16), roughness: 0.26, metalness: 0.22, emissive: 0x3b4ba8, emissiveIntensity: 0.12 }),
  particles: (pHex) => ({ shape: "star", colors: [0xffe580, 0xa8d0ff, pHex], stepCount: 5, captureCount: 14, scale: 0.084 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, cx, cz, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0x161b4a, roughness: 0.34, metalness: 0.38,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0.06
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    addPlayerHouseTrim(ctx, group, cx, cz, 5.90, 0.170);

    const cosmicTex = trackLocalTex(buildCosmicCourtTex(THREE, ctx.isSoftwareGl));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: cosmicTex, roughness: 0.34, metalness: 0.18,
      emissiveMap: cosmicTex, emissive: new THREE.Color(0x8aa6ff), emissiveIntensity: 0.24
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(
      ctx, group, cx, cz,
      0xf0c954, 0x0e1238,
      { roughness: 0.20, metalness: 0.84 },
      { roughness: 0.42, metalness: 0.20 }
    );
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0x161b4a, 0.26, 0.40));
    addPlayerBaseRing(ctx, group, 0.415, 0.088);

    const ped = new THREE.Mesh(trackLocalGeo(new THREE.CylinderGeometry(0.11, 0.265, 0.62, 24)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: mixHex(pawnHex, 0x161b4a, 0.34), roughness: 0.20, metalness: 0.44
    })));
    ped.position.y = 0.36;
    ped.castShadow = !ctx.isSoftwareGl; ped.receiveShadow = true;
    group.add(ped);

    const planet = new THREE.Mesh(trackLocalGeo(new THREE.SphereGeometry(0.255, 24, 18)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: pawnHex, roughness: 0.18, metalness: 0.34,
      emissive: mixHex(pawnHex, 0x262c72, 0.50), emissiveIntensity: 0.18
    })));
    planet.position.y = 0.88;
    planet.castShadow = !ctx.isSoftwareGl; planet.receiveShadow = true;
    group.add(planet);

    // Double tilted golden planetary rings + glowing orbiting moon
    const orbitGroup = new THREE.Group();
    orbitGroup.position.y = 0.88;
    orbitGroup.rotation.set(0.32, 0, -0.36);

    const ringOuterGeo = trackLocalGeo(new THREE.TorusGeometry(0.39, 0.026, 10, 36));
    ringOuterGeo.rotateX(Math.PI / 2);
    const ringMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xf8dc7c, roughness: 0.20, metalness: 0.86
    }));
    orbitGroup.add(new THREE.Mesh(ringOuterGeo, ringMat));

    const ringInnerGeo = trackLocalGeo(new THREE.TorusGeometry(0.33, 0.014, 8, 32));
    ringInnerGeo.rotateX(Math.PI / 2);
    const ringInner = new THREE.Mesh(ringInnerGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xa8d0ff, emissive: 0x6ea6ff, emissiveIntensity: 0.42, roughness: 0.22
    })));
    orbitGroup.add(ringInner);

    const moon = new THREE.Mesh(trackLocalGeo(new THREE.SphereGeometry(0.052, 12, 10)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xfff5c8, emissive: 0xffe580, emissiveIntensity: 0.65, roughness: 0.16
    })));
    moon.position.set(0.39, 0, 0);
    orbitGroup.add(moon);
    group.add(orbitGroup);

    const starTop = new THREE.Mesh(sharedGeos.crownDotGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xffe580, roughness: 0.18, metalness: 0.84
    })));
    starTop.position.y = 1.22;
    starTop.scale.setScalar(0.88);
    group.add(starTop);
    return { group, orbitGroup };
  }
});

// 8. JADE — Temple de Jade
registerSkin3D("jade", {
  animProfile: ANIM_PROFILES.jade,
  homePathStyle: (pHex) => ({ color: mixHex(pHex, 0x1d8a68, 0.14), roughness: 0.30, metalness: 0.10, emissive: 0x000000, emissiveIntensity: 0 }),
  particles: (pHex) => ({ shape: "leaf", colors: [0xf0c954, 0x1d8a68, 0x68d4a6, pHex], stepCount: 5, captureCount: 11, scale: 0.088 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, softHex, cx, cz, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    // Warm sandstone outer temple base
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xcbb692, roughness: 0.60, metalness: 0.04,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    addPlayerHouseTrim(ctx, group, cx, cz, 5.90, 0.170);

    const jadeTex = trackLocalTex(buildJadeCourtTex(THREE, ctx.isSoftwareGl));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: jadeTex, roughness: 0.34, metalness: 0.12
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(
      ctx, group, cx, cz,
      0xe8bc52, mixHex(softHex, 0x1d8a68, 0.42),
      { roughness: 0.24, metalness: 0.78 },
      { roughness: 0.42, metalness: 0.08 }
    );
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0xcbb692, 0.56, 0.04));
    addPlayerBaseRing(ctx, group, 0.41, 0.088);

    const totemMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: mixHex(pawnHex, 0x1d8a68, 0.28), roughness: 0.24, metalness: 0.14
    }));
    const goldMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8b93c, roughness: 0.22, metalness: 0.84
    }));

    // Tiered hexagonal carved pagoda totem
    const tier1 = new THREE.Mesh(trackLocalGeo(new THREE.CylinderGeometry(0.24, 0.315, 0.42, 6)), totemMat);
    tier1.position.y = 0.27;
    tier1.castShadow = !ctx.isSoftwareGl; tier1.receiveShadow = true;
    group.add(tier1);

    const eave1 = new THREE.Mesh(trackLocalGeo(new THREE.CylinderGeometry(0.20, 0.32, 0.075, 6)), goldMat);
    eave1.position.y = 0.50;
    group.add(eave1);

    const tier2 = new THREE.Mesh(trackLocalGeo(new THREE.CylinderGeometry(0.18, 0.23, 0.36, 6)), totemMat);
    tier2.position.y = 0.72;
    tier2.castShadow = !ctx.isSoftwareGl; tier2.receiveShadow = true;
    group.add(tier2);

    const eave2 = new THREE.Mesh(trackLocalGeo(new THREE.CylinderGeometry(0.13, 0.26, 0.075, 6)), goldMat);
    eave2.position.y = 0.93;
    group.add(eave2);

    const cap = new THREE.Mesh(trackLocalGeo(new THREE.CylinderGeometry(0.06, 0.175, 0.24, 6)), totemMat);
    cap.position.y = 1.09;
    cap.castShadow = !ctx.isSoftwareGl;
    group.add(cap);

    const gem = new THREE.Mesh(sharedGeos.crownDotGeo, goldMat);
    gem.position.y = 1.24;
    gem.scale.setScalar(0.88);
    group.add(gem);

    // Front gold glyph marker for crisp facing direction
    const glyph = new THREE.Mesh(trackLocalGeo(new THREE.BoxGeometry(0.10, 0.16, 0.04)), goldMat);
    glyph.position.set(0, 0.72, 0.20);
    group.add(glyph);

    return { group, orbitGroup: null };
  }
});

// 9. SAKURA — Sakura Zen
registerSkin3D("sakura", {
  animProfile: ANIM_PROFILES.sakura,
  homePathStyle: (pHex) => ({ color: mixHex(pHex, 0xf4a6be, 0.18), roughness: 0.26, metalness: 0.05, emissive: 0x000000, emissiveIntensity: 0 }),
  particles: (pHex) => ({ shape: "petal", colors: [0xf4a6be, 0xfddbe6, 0xffffff, pHex], stepCount: 6, captureCount: 14, scale: 0.098 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, softHex, cx, cz, trackLocalGeo, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe6cdb0, roughness: 0.44, metalness: 0.02,
      emissive: new THREE.Color(playerHex), emissiveIntensity: 0
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    // Warm bamboo stalks + corner lashing caps
    const bambooMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xc9a66b, roughness: 0.40, metalness: 0.04 }));
    const nodeMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xa48046, roughness: 0.48 }));
    const stalkGeo = trackLocalGeo(new THREE.CylinderGeometry(0.145, 0.145, 5.76, 12));
    const nodeGeo = trackLocalGeo(new THREE.TorusGeometry(0.15, 0.026, 8, 14));
    nodeGeo.rotateX(Math.PI / 2);

    const makeStalk = (x, z, rotY) => {
      const sg = new THREE.Group();
      sg.position.set(x, 0.21, z);
      sg.rotation.y = rotY;
      sg.rotation.z = Math.PI / 2;
      const s = new THREE.Mesh(stalkGeo, bambooMat);
      s.castShadow = !ctx.isSoftwareGl;
      sg.add(s);
      [-1.55, 0, 1.55].forEach(ny => {
        const nd = new THREE.Mesh(nodeGeo, nodeMat);
        nd.position.y = ny;
        sg.add(nd);
      });
      group.add(sg);
    };
    makeStalk(cx, cz - 2.68, 0);
    makeStalk(cx, cz + 2.68, 0);
    makeStalk(cx - 2.68, cz, Math.PI / 2);
    makeStalk(cx + 2.68, cz, Math.PI / 2);

    const lashGeo = trackLocalGeo(new THREE.SphereGeometry(0.18, 10, 8));
    [[-2.68, -2.68], [2.68, -2.68], [-2.68, 2.68], [2.68, 2.68]].forEach(([ox, oz]) => {
      const cap = new THREE.Mesh(lashGeo, nodeMat);
      cap.position.set(cx + ox, 0.22, cz + oz);
      group.add(cap);
    });

    addPlayerHouseTrim(ctx, group, cx, cz, 5.20, 0.169);

    const sakuraTex = trackLocalTex(buildSakuraCourtTex(THREE, ctx.isSoftwareGl));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: sakuraTex, roughness: 0.40, metalness: 0.02
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(
      ctx, group, cx, cz,
      0xf4a6be, mixHex(softHex, 0xfbe2ea, 0.50),
      { roughness: 0.30, metalness: 0.22 },
      { roughness: 0.48 }
    );
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0xfff8f7, 0.22, 0.04));
    addPlayerBaseRing(ctx, group, 0.41, 0.088);

    const body = new THREE.Mesh(sharedGeos.pawnBodyGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: mixHex(0xf4a6be, pawnHex, 0.42), roughness: 0.20, metalness: 0.08
    })));
    body.castShadow = !ctx.isSoftwareGl; body.receiveShadow = true;
    group.add(body);

    const roseGold = new THREE.Mesh(sharedGeos.collarGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8a8a2, roughness: 0.20, metalness: 0.78
    })));
    roseGold.position.y = 0.72;
    group.add(roseGold);

    // Sculpted 5-petal blossom finial
    const petalGeo = trackLocalGeo(new THREE.SphereGeometry(0.06, 8, 6));
    const petalMat = trackLocalMat(new THREE.MeshStandardMaterial({ color: 0xf4a6be, roughness: 0.32 }));
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      const p = new THREE.Mesh(petalGeo, petalMat);
      p.scale.set(1.0, 0.44, 1.38);
      p.position.set(Math.cos(a) * 0.082, 1.24, Math.sin(a) * 0.082);
      p.rotation.y = -a;
      group.add(p);
    }
    const stamen = new THREE.Mesh(trackLocalGeo(new THREE.SphereGeometry(0.038, 8, 6)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xe8b93c, roughness: 0.24, metalness: 0.65
    })));
    stamen.position.y = 1.26;
    group.add(stamen);

    // Front delicate blossom pin
    const pin = new THREE.Mesh(trackLocalGeo(new THREE.SphereGeometry(0.042, 8, 6)), petalMat);
    pin.position.set(0, 0.94, 0.228);
    group.add(pin);

    return { group, orbitGroup: null };
  }
});

// 10. FOUNDER — Fondateur Impérial (exclusive server-verified isCreator === true)
registerSkin3D("founder", {
  animProfile: ANIM_PROFILES.founder,
  homePathStyle: (pHex) => ({ color: pHex, roughness: 0.22, metalness: 0.26, emissive: 0xf0c954, emissiveIntensity: 0.08 }),
  particles: (pHex) => ({ shape: "royal", colors: [0xfff0a6, 0xf0c954, 0x141418, pHex], stepCount: 6, captureCount: 14, scale: 0.088 }),
  buildHouse(ctx) {
    const { THREE, sharedGeos, playerHex, cx, cz, trackLocalMat, trackLocalTex } = ctx;
    const group = new THREE.Group();
    const frameMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0x141418, roughness: 0.22, metalness: 0.58,
      emissive: new THREE.Color(0xf0c954), emissiveIntensity: 0.08
    }));
    const frame = new THREE.Mesh(sharedGeos.houseFrameGeo, frameMat);
    frame.position.set(cx, 0.06, cz);
    frame.castShadow = !ctx.isSoftwareGl; frame.receiveShadow = true;
    group.add(frame);

    addPlayerHouseTrim(ctx, group, cx, cz, 5.90, 0.170);

    const founderTex = trackLocalTex(buildFounderCourtTex(THREE, ctx.isSoftwareGl));
    const court = new THREE.Mesh(sharedGeos.houseCourtGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      map: founderTex, roughness: 0.26, metalness: 0.36
    })));
    court.position.set(cx, 0.125, cz);
    court.receiveShadow = true;
    group.add(court);

    addStandardSlots(
      ctx, group, cx, cz,
      0xf0c954, 0x0e0e12,
      { roughness: 0.18, metalness: 0.92 },
      { roughness: 0.30, metalness: 0.42 }
    );
    return { group, frameMat };
  },
  buildPawn(ctx) {
    const { THREE, sharedGeos, pawnHex, trackLocalGeo, trackLocalMat } = ctx;
    const group = new THREE.Group();
    group.add(createBaseDisc(ctx, 0x141418, 0.18, 0.68));
    addPlayerBaseRing(ctx, group, 0.415, 0.088);

    const body = new THREE.Mesh(sharedGeos.pawnBodyGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0x141418, roughness: 0.18, metalness: 0.64
    })));
    body.castShadow = !ctx.isSoftwareGl; body.receiveShadow = true;
    group.add(body);

    const goldCollar = new THREE.Mesh(sharedGeos.collarGeo, trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xf0c954, roughness: 0.16, metalness: 0.92
    })));
    goldCollar.position.y = 0.72;
    group.add(goldCollar);

    // Front imperial emblem diamond
    const emblem = new THREE.Mesh(trackLocalGeo(new THREE.OctahedronGeometry(0.062, 0)), trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xf0c954, emissive: 0xd4af37, emissiveIntensity: 0.45, roughness: 0.14, metalness: 0.92
    })));
    emblem.position.set(0, 0.94, 0.232);
    group.add(emblem);

    // Dual-angle imperial rotating halo
    const orbitGroup = new THREE.Group();
    orbitGroup.position.y = 0.96;
    const haloGeo1 = trackLocalGeo(new THREE.TorusGeometry(0.34, 0.018, 8, 32));
    haloGeo1.rotateX(Math.PI / 2);
    const haloMat = trackLocalMat(new THREE.MeshStandardMaterial({
      color: 0xffe07d, roughness: 0.16, metalness: 0.92,
      emissive: 0xf0c954, emissiveIntensity: 0.34
    }));
    const h1 = new THREE.Mesh(haloGeo1, haloMat);
    h1.rotation.z = 0.18;
    const h2 = new THREE.Mesh(haloGeo1, haloMat);
    h2.rotation.x = 0.48;
    h2.scale.setScalar(0.88);
    orbitGroup.add(h1, h2);
    group.add(orbitGroup);

    // Grand 6-point 24k imperial crown
    addMiniCrown(ctx, group, 1.18, 0xf8d868, 1.12, 6);
    return { group, orbitGroup };
  }
});
