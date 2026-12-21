"use strict";

/* ============================================================
   LUDO — SERVEUR (couche réseau)
   ------------------------------------------------------------
   Ce fichier ne connaît AUCUNE règle de Ludo. Il fait seulement
   le lien entre les connexions Socket.io et roomManager.js :

       message reçu du client  →  appel à roomManager  →  diffusion
       du résultat aux joueurs concernés.

   La logique de room elle-même (créer, rejoindre, couleurs,
   reconnexion) vit entièrement dans roomManager.js, testée à
   part, sans aucun réseau. Ce fichier-ci n'ajoute presque rien :
   c'est voulu, c'est ce qui le rend facile à relire et à faire
   évoluer plus tard (validation des coups, dé, victoire...).
   ============================================================ */

const http = require("http");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const { Server } = require("socket.io");
const { creerGestionnaireDeRooms } = require("./roomManager");
const { sanitizeSkinSelection } = require("./shared/skins.js");
const Game = require("./shared/game.js");
const { PLAYER_ORDER, GAME_EMOTES } = require("./shared/constants.js");
const db = require("./db");
const {
    createLeaderboardStore,
    validateProfileInput,
    sanitizePseudo: sanitizeRankedPseudo,
    sanitizeCountry: sanitizeRankedCountry,
    derivePlayerId
} = require("./leaderboardStore");

const PORT = process.env.PORT || 3000;
const leaderboardStore = createLeaderboardStore({
    filePath: path.join(__dirname, "ranked-leaderboard.json"),
    db
});
const rankedQueue = [];
const rankedForfeitTimers = new Map();
const RANKED_FORFEIT_TIMEOUT_MS = 45 * 1000;

function extractPlayerToken(req) {
    const rawHeader = req && req.headers ? req.headers["x-player-token"] : "";
    const token = typeof rawHeader === "string" ? rawHeader.trim() : "";
    return token.length >= 16 && token.length <= 200 ? token : "";
}

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    next();
});
app.get("/health", (_req, res) => res.status(200).json({
    ok: true,
    service: "ludo-server",
    db: db.getDbStatus()
}));

app.get("/api/leaderboard", async (req, res) => {
    try {
        const rawLimit = Number(req.query && req.query.limit);
        const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
        const leaderboard = await leaderboardStore.getPublicLeaderboardAsync(limit);
        res.status(200).json({ ok: true, leaderboard });
    } catch (err) {
        console.error("LUDO — erreur GET /api/leaderboard :", err && err.message ? err.message : "inconnue");
        res.status(500).json({ ok: false, error: "LEADERBOARD_UNAVAILABLE" });
    }
});

app.use("/api/profile", express.json({ limit: "600kb" }));
app.use("/api/profile", (err, _req, res, next) => {
    if (err && (err.type === "entity.parse.failed" || err.type === "entity.too.large")) {
        return res.status(400).json({ ok: false, error: err.type === "entity.too.large" ? "PAYLOAD_TOO_LARGE" : "INVALID_JSON" });
    }
    return next(err);
});

app.get("/api/profile", async (req, res) => {
    const token = extractPlayerToken(req);
    if (!token) {
        return res.status(401).json({ ok: false, error: "PLAYER_TOKEN_REQUIRED" });
    }
    const playerId = derivePlayerId(token);
    if (!playerId) {
        return res.status(401).json({ ok: false, error: "INVALID_PLAYER_TOKEN" });
    }
    try {
        const profile = await leaderboardStore.getPlayerProfileAsync(playerId);
        return res.status(200).json({ ok: true, profile });
    } catch (err) {
        console.error("LUDO — erreur GET /api/profile :", err && err.message ? err.message : "inconnue");
        return res.status(500).json({ ok: false, error: "PROFILE_UNAVAILABLE" });
    }
});

app.put("/api/profile", async (req, res) => {
    const token = extractPlayerToken(req);
    if (!token) {
        return res.status(401).json({ ok: false, error: "PLAYER_TOKEN_REQUIRED" });
    }
    const playerId = derivePlayerId(token);
    if (!playerId) {
        return res.status(401).json({ ok: false, error: "INVALID_PLAYER_TOKEN" });
    }
    const clientIp = req.ip || (req.socket && req.socket.remoteAddress) || "unknown";
    const tokenRateCheck = profilePutLimiter.check(playerId);
    const ipRateCheck = profilePutIpLimiter.check(clientIp);
    if (!tokenRateCheck.ok || !ipRateCheck.ok) {
        const retryAfterMs = Math.max(tokenRateCheck.retryAfterMs || 0, ipRateCheck.retryAfterMs || 0);
        res.setHeader("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
        return res.status(429).json({ ok: false, error: "RATE_LIMITED" });
    }
    const body = req.body || {};
    if (body.country !== undefined && body.country !== null && !isValidCountry(String(body.country))) {
        return res.status(400).json({ ok: false, error: "INVALID_COUNTRY" });
    }
    const verifiedCreator = verifyCreatorProof(body.creatorProof);
    const validation = validateProfileInput(body, { verifiedCreator, strictForbidden: true });
    if (!validation.ok) {
        return res.status(400).json(validation);
    }
    try {
        const profile = await leaderboardStore.savePlayerProfileAsync(playerId, validation.profile);
        return res.status(200).json({ ok: true, profile });
    } catch (err) {
        console.error("LUDO — erreur PUT /api/profile :", err && err.message ? err.message : "inconnue");
        return res.status(500).json({ ok: false, error: "PROFILE_SAVE_FAILED" });
    }
});

// Liste blanche stricte : seuls les fichiers frontend publics sont servis (jamais server.js, db.js, package.json, tests ni JSON locaux).
const PUBLIC_ROOT_FILES = new Map([
    ["/", "index.html"],
    ["/index.html", "index.html"],
    ["/style.css", "style.css"],
    ["/style-fix.css", "style-fix.css"],
    ["/script.js", "script.js"],
    ["/audio.js", "audio.js"],
    ["/board3d.js", "board3d.js"],
    ["/shop3d.js", "shop3d.js"],
    ["/skins3d.js", "skins3d.js"],
    ["/manifest.json", "manifest.json"],
    ["/sw.js", "sw.js"]
]);
for (const [routePath, fileName] of PUBLIC_ROOT_FILES.entries()) {
    app.get(routePath, (_req, res) => res.sendFile(path.join(__dirname, fileName)));
}
app.get("/robots.txt", (_req, res) => {
    res.type("text/plain; charset=utf-8").sendFile(path.join(__dirname, "robots.txt"));
});
app.get("/sitemap.xml", (_req, res) => {
    res.type("application/xml; charset=utf-8").sendFile(path.join(__dirname, "sitemap.xml"));
});
app.get("/google7c00c64de858e8a5.html", (_req, res) => {
    res.type("text/html; charset=utf-8").sendFile(path.join(__dirname, "google7c00c64de858e8a5.html"));
});
app.use("/assets", express.static(path.join(__dirname, "public", "assets"), { dotfiles: "ignore", index: false }));
app.use("/vendor", express.static(path.join(__dirname, "public", "vendor"), { dotfiles: "ignore", index: false }));
app.use("/shared", express.static(path.join(__dirname, "shared"), { dotfiles: "ignore", index: false }));
const httpServer = http.createServer(app);

/* CORS ouvert pour l'instant : le site (GitHub Pages) et le
   serveur (Render) sont sur deux domaines différents. On resserrera
   cette liste quand l'adresse définitive du site sera connue. */
const io = new Server(httpServer, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

const gestionnaireRooms = creerGestionnaireDeRooms();
const roomLocks = new Map();
const chatMessageTimestamps = new WeakMap();
const CHAT_COOLDOWN_MS = 800;
const CHAT_MAX_LENGTH = 180;
const EMOTE_COOLDOWN_MS = 1500;
const ALLOWED_EMOTE_IDS = new Set((Array.isArray(GAME_EMOTES) ? GAME_EMOTES : []).map(e => e.id));
const ONLINE_COUNT_THROTTLE_MS = 5000;
const TURN_DURATION_MS = 30 * 1000;
const MAX_RANKED_TIMEOUTS = 3;
const ROOM_CREATE_COOLDOWN_MS = 2000;
const RANKED_QUEUE_COOLDOWN_MS = 1500;
const CREATOR_VERIFY_LIMIT = 5;
const CREATOR_VERIFY_WINDOW_MS = 60 * 1000;
const creatorVerifyAttempts = new Map();

function createRateLimiter({ windowMs, max }) {
    const buckets = new Map();
    return {
        check(key, now = Date.now()) {
            const safeKey = String(key || "unknown");
            const list = (buckets.get(safeKey) || []).filter(ts => now - ts < windowMs);
            if (list.length >= max) {
                const oldest = list[0];
                const retryAfterMs = Math.max(0, windowMs - (now - oldest));
                buckets.set(safeKey, list);
                return { ok: false, retryAfterMs, remaining: 0 };
            }
            list.push(now);
            buckets.set(safeKey, list);
            if (buckets.size > 1500) {
                for (const [k, v] of buckets.entries()) {
                    const fresh = v.filter(ts => now - ts < windowMs);
                    if (fresh.length === 0) buckets.delete(k);
                    else buckets.set(k, fresh);
                }
            }
            return { ok: true, retryAfterMs: 0, remaining: Math.max(0, max - list.length) };
        },
        reset(key) {
            if (key === undefined) buckets.clear();
            else buckets.delete(String(key));
        }
    };
}

const profilePutLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 10 });
const profilePutIpLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 10 });
const roomCreateLimiter = createRateLimiter({ windowMs: ROOM_CREATE_COOLDOWN_MS, max: 1 });
const rankedQueueLimiter = createRateLimiter({ windowMs: RANKED_QUEUE_COOLDOWN_MS, max: 1 });
const chatRateLimiter = createRateLimiter({ windowMs: CHAT_COOLDOWN_MS, max: 1 });
const emoteRateLimiter = createRateLimiter({ windowMs: EMOTE_COOLDOWN_MS, max: 1 });

function checkChatRateLimit(rateKey, now = Date.now()) {
    return chatRateLimiter.check(rateKey, now);
}

let lastOnlineCountBroadcastAt = 0;
let onlineCountThrottleTimer = null;

function getConnectedPlayersCount() {
    if (io && io.engine && Number.isFinite(io.engine.clientsCount)) {
        return Math.max(0, io.engine.clientsCount);
    }
    if (io && io.sockets && io.sockets.sockets) {
        return io.sockets.sockets.size;
    }
    return 0;
}

function scheduleOnlineCountBroadcast(now = Date.now()) {
    if (!io) return;
    const elapsed = now - lastOnlineCountBroadcastAt;
    if (elapsed >= ONLINE_COUNT_THROTTLE_MS) {
        if (onlineCountThrottleTimer) {
            clearTimeout(onlineCountThrottleTimer);
            onlineCountThrottleTimer = null;
        }
        lastOnlineCountBroadcastAt = now;
        io.emit("ONLINE_COUNT", { count: getConnectedPlayersCount() });
        return;
    }
    if (!onlineCountThrottleTimer) {
        const waitMs = Math.max(50, ONLINE_COUNT_THROTTLE_MS - elapsed);
        onlineCountThrottleTimer = setTimeout(() => {
            onlineCountThrottleTimer = null;
            lastOnlineCountBroadcastAt = Date.now();
            io.emit("ONLINE_COUNT", { count: getConnectedPlayersCount() });
        }, waitMs);
        if (typeof onlineCountThrottleTimer.unref === "function") {
            onlineCountThrottleTimer.unref();
        }
    }
}

function handleGameEmoteRequest({
    gestionnaireRooms: gm = gestionnaireRooms,
    roomId,
    clientId,
    emoteId,
    socket = null,
    rateLimiter = emoteRateLimiter,
    now = Date.now(),
    emitRoom = null
}) {
    if (!roomId || !clientId || typeof emoteId !== "string") {
        return { ok: false, error: "MISSING_FIELDS" };
    }
    if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
        return { ok: false, error: "INVALID_INPUT" };
    }
    const cleanEmoteId = emoteId.trim().toLowerCase();
    if (!ALLOWED_EMOTE_IDS.has(cleanEmoteId)) {
        return { ok: false, error: "INVALID_EMOTE" };
    }
    const room = gm.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };
    if (isSpectatorClient(room, clientId, socket)) {
        return { ok: false, error: "SPECTATOR_NOT_ALLOWED" };
    }
    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "PLAYER_NOT_IN_ROOM" };
    if (!verifySocketSession({ room, clientId, player, socket })) {
        return { ok: false, error: "UNAUTHORIZED" };
    }
    if (!player.connected) return { ok: false, error: "PLAYER_DISCONNECTED" };
    if (room.status !== "playing") return { ok: false, error: "GAME_NOT_STARTED" };

    const rateKey = room.roomId + ":" + clientId;
    const rateCheck = rateLimiter.check(rateKey, now);
    if (!rateCheck.ok) {
        return { ok: false, error: "EMOTE_RATE_LIMITED", retryAfterMs: rateCheck.retryAfterMs };
    }

    const payload = {
        roomId: room.roomId,
        senderColor: player.color,
        senderName: String(player.name || "Joueur").slice(0, 20),
        emoteId: cleanEmoteId,
        timestamp: new Date(now).toISOString()
    };
    if (typeof emitRoom === "function") {
        emitRoom(room.roomId, "GAME_EMOTE", payload);
    }
    return { ok: true, emote: payload };
}

function isValidRoomCode(roomId) {
    return typeof roomId === "string" && /^[A-Za-z0-9_-]{3,40}$/.test(roomId.trim());
}

function isValidClientId(clientId) {
    return typeof clientId === "string" && clientId.trim().length > 0 && clientId.length <= 80;
}

function isValidColor(color) {
    return typeof color === "string" && PLAYER_ORDER.includes(color);
}

function isValidPawnIndex(index) {
    return Number.isInteger(index) && index >= 0 && index <= 3;
}

function isValidCountry(country) {
    if (typeof country !== "string") return false;
    const normalized = country.trim().toUpperCase();
    return normalized === "OTHER" || /^[A-Z]{2}$/.test(normalized);
}

function getCreatorSecretCode() {
    return typeof process.env.CREATOR_SECRET_CODE === "string"
        ? process.env.CREATOR_SECRET_CODE
        : "";
}

function getCreatorSigningKey() {
    const secret = getCreatorSecretCode();
    if (!secret) return null;
    return crypto.createHash("sha256").update("monludo-creator-proof-v1:" + secret).digest();
}

function verifyCreatorCode(submittedCode) {
    const configured = getCreatorSecretCode();
    if (!configured) return { ok: false, error: "CREATOR_NOT_CONFIGURED" };
    if (typeof submittedCode !== "string" || !submittedCode.trim()) {
        return { ok: false, error: "INVALID_CODE" };
    }
    const expectedHash = crypto.createHash("sha256").update(configured, "utf8").digest();
    const providedHash = crypto.createHash("sha256").update(submittedCode.trim(), "utf8").digest();
    if (!crypto.timingSafeEqual(expectedHash, providedHash)) {
        return { ok: false, error: "INVALID_CODE" };
    }
    return { ok: true };
}

function signCreatorProof() {
    const key = getCreatorSigningKey();
    if (!key) return null;
    const payload = "v1." + Date.now();
    const sig = crypto.createHmac("sha256", key).update(payload, "utf8").digest("hex");
    return payload + "." + sig;
}

function verifyCreatorProof(proof) {
    const key = getCreatorSigningKey();
    if (!key || typeof proof !== "string") return false;
    const parts = proof.split(".");
    if (parts.length !== 3 || parts[0] !== "v1" || !/^\d+$/.test(parts[1]) || !/^[a-f0-9]{64}$/i.test(parts[2])) {
        return false;
    }
    const payload = parts[0] + "." + parts[1];
    const expectedHex = crypto.createHmac("sha256", key).update(payload, "utf8").digest("hex");
    const a = Buffer.from(expectedHex, "utf8");
    const b = Buffer.from(parts[2].toLowerCase(), "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function checkCreatorRateLimit(rateKey, now = Date.now()) {
    const key = String(rateKey || "unknown");
    const list = (creatorVerifyAttempts.get(key) || []).filter(ts => now - ts < CREATOR_VERIFY_WINDOW_MS);
    if (list.length >= CREATOR_VERIFY_LIMIT) {
        creatorVerifyAttempts.set(key, list);
        return false;
    }
    list.push(now);
    creatorVerifyAttempts.set(key, list);
    return true;
}

function handleCreatorVerify({
    code,
    rateKey = "default",
    gestionnaireRooms: gm = null,
    roomId = null,
    clientId = null,
    socket = null,
    emitRoom = null,
    now = Date.now()
}) {
    if (!checkCreatorRateLimit(rateKey, now)) {
        return { ok: false, error: "RATE_LIMITED" };
    }
    const check = verifyCreatorCode(code);
    if (!check.ok) return check;
    const creatorProof = signCreatorProof();
    if (!creatorProof) return { ok: false, error: "CREATOR_NOT_CONFIGURED" };

    if (gm && roomId && clientId) {
        const room = gm.getRoom(roomId);
        const player = room ? getPlayerInRoom(room, clientId) : null;
        if (room && player && verifySocketSession({ room, clientId, player, socket })) {
            gm.setPlayerCreator(roomId, clientId, true);
            if (typeof emitRoom === "function") {
                emitRoom(roomId, "CREATOR_STATUS_UPDATED", sanitizeRoomForBroadcast(room));
            }
        }
    }

    return { ok: true, isCreator: true, creatorProof };
}

function defaultRandomInt(min, max) {
    return crypto.randomInt(min, max);
}

function getActivePlayerOrder(state) {
    return Array.isArray(state.activePlayers) ? state.activePlayers : PLAYER_ORDER;
}

function sanitizeRoomForBroadcast(room) {
    const spectatorCount = Array.isArray(room.spectators)
        ? room.spectators.filter(s => s && s.connected).length
        : 0;
    const seriesSnapshot = (room.series && room.series.enabled)
        ? {
            enabled: true,
            bestOf: room.series.bestOf || 3,
            targetWins: room.series.targetWins || 2,
            round: room.series.round || 1,
            wins: Object.assign({}, room.series.wins || {}),
            winnerColor: room.series.winnerColor || null
        }
        : null;
    const view = {
        roomId: room.roomId,
        status: room.status,
        isRanked: Boolean(room.isRanked),
        rankedMatchId: room.isRanked ? room.rankedMatchId : null,
        spectatorCount,
        series: seriesSnapshot,
        turnDeadlineAt: room.status === "playing" && room.turnDeadlineAt ? room.turnDeadlineAt : null,
        turnDurationMs: room.status === "playing" ? (room.turnDurationMs || TURN_DURATION_MS) : null,
        players: room.players.map(p => {
            const verifiedCreator = Boolean(p.isCreator);
            const skin = sanitizeSkinSelection(p.skinId, p.skinFlag, { isCreator: verifiedCreator });
            const publicPlayer = {
                color: p.color,
                name: p.name,
                connected: p.connected,
                isHost: p.clientId === room.hostClientId,
                isCreator: verifiedCreator,
                skinId: skin.skinId,
                skinFlag: skin.skinFlag
            };
            if (room.isRanked) {
                publicPlayer.country = p.country || "BF";
                publicPlayer.elo = Number.isFinite(p.elo) ? p.elo : 1000;
                publicPlayer.tier = p.tier || leaderboardStore.getTier(publicPlayer.elo);
            }
            return publicPlayer;
        }),
        createdAt: room.createdAt
    };
    return view;
}

function versVueClient(room) {
    return sanitizeRoomForBroadcast(room);
}

function sanitizeSelfPlayer(player, { includeToken = false } = {}) {
    if (!player) return null;
    const view = {
        clientId: player.clientId,
        color: player.color,
        name: player.name,
        role: "player",
        connected: player.connected,
        isCreator: Boolean(player.isCreator)
    };
    if (includeToken && player.playerToken) {
        view.playerToken = player.playerToken;
    }
    return view;
}

function sanitizeSelfSpectator(spectator, { includeToken = false } = {}) {
    if (!spectator) return null;
    const view = {
        clientId: spectator.clientId,
        name: spectator.name || "Spectateur",
        role: "spectator",
        connected: Boolean(spectator.connected)
    };
    if (includeToken && spectator.playerToken) {
        view.playerToken = spectator.playerToken;
    }
    return view;
}

function isSpectatorClient(room, clientId, socket = null) {
    if (socket && socket.data && socket.data.role === "spectator") return true;
    if (!room || !clientId || !Array.isArray(room.spectators)) return false;
    return room.spectators.some(s => s.clientId === clientId);
}

function verifySocketSession({ room, clientId, player, socket }) {
    if (!socket) return true;
    if (typeof socket.id !== "string" || !socket.id) return false;
    if (!socket.data || socket.data.roomId !== room.roomId || socket.data.clientId !== clientId) {
        return false;
    }
    if (socket.data.role === "spectator") return false;
    if (!player || player.socketId !== socket.id) return false;
    return true;
}

function getPlayerInRoom(room, clientId) {
    if (!room || !clientId) return null;
    return room.players.find(p => p.clientId === clientId) || null;
}

function nettoyerTexteChat(value) {
    if (typeof value !== "string") return "";
    return value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/<[^>]*>/g, "")
        .replace(/[<>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, CHAT_MAX_LENGTH);
}

function clearTurnTimer(room) {
    if (!room) return;
    if (room.turnTimer) {
        clearTimeout(room.turnTimer);
        room.turnTimer = null;
    }
    room.turnDeadlineAt = null;
}

function scheduleTurnTimer({
    room,
    gestionnaireRooms: gm = gestionnaireRooms,
    emitRoom = null,
    store = leaderboardStore,
    roomLocks: locks = roomLocks,
    randomIntFn = defaultRandomInt,
    turnDurationMs = TURN_DURATION_MS,
    nowFn = Date.now,
    scheduleTimer = true
}) {
    if (!room) return null;
    clearTurnTimer(room);
    if (room.status !== "playing" || !room.gameState || room.gameState.winner) {
        return null;
    }
    const duration = Number.isFinite(turnDurationMs) && turnDurationMs > 0 ? turnDurationMs : TURN_DURATION_MS;
    const deadlineAt = nowFn() + duration;
    room.turnDurationMs = duration;
    room.turnDeadlineAt = deadlineAt;

    if (scheduleTimer) {
        const targetRoomId = room.roomId;
        const timer = setTimeout(() => {
            handleTurnTimeout({
                gestionnaireRooms: gm,
                roomId: targetRoomId,
                emitRoom: typeof emitRoom === "function" ? emitRoom : (rId, ev, data) => io.to(rId).emit(ev, data),
                store,
                roomLocks: locks,
                randomIntFn,
                turnDurationMs: duration,
                nowFn,
                scheduleTimer: true
            });
        }, duration);
        if (typeof timer.unref === "function") timer.unref();
        room.turnTimer = timer;
    }
    return deadlineAt;
}

function handleTurnTimeout({
    gestionnaireRooms: gm = gestionnaireRooms,
    roomId,
    emitRoom = null,
    store = leaderboardStore,
    roomLocks: locks = roomLocks,
    randomIntFn = defaultRandomInt,
    turnDurationMs = TURN_DURATION_MS,
    nowFn = Date.now,
    scheduleTimer = false
}) {
    const room = gm.getRoom(roomId);
    if (!room || room.status !== "playing" || !room.gameState || room.gameState.winner) {
        if (room) clearTurnTimer(room);
        return { ok: false, skipped: true };
    }
    clearTurnTimer(room);

    const activePlayers = getActivePlayerOrder(room.gameState);
    const activeColor = activePlayers[room.gameState.currentPlayerIndex];
    const activePlayer = room.players.find(p => p.color === activeColor);
    if (!activeColor || !activePlayer) {
        return { ok: false, error: "INVALID_GAME_STATE" };
    }

    if (!room.turnTimeouts || typeof room.turnTimeouts !== "object") {
        room.turnTimeouts = {};
    }
    const nextTimeoutCount = (room.turnTimeouts[activeColor] || 0) + 1;
    room.turnTimeouts[activeColor] = nextTimeoutCount;

    if (room.isRanked && !room.rankedSettled && nextTimeoutCount >= MAX_RANKED_TIMEOUTS) {
        const opponent = room.players.find(p => p.color !== activeColor);
        if (opponent) {
            if (typeof emitRoom === "function") {
                emitRoom(room.roomId, "TURN_TIMEOUT_ACTION", {
                    roomId: room.roomId,
                    color: activeColor,
                    action: "forfeit",
                    timeouts: nextTimeoutCount,
                    maxTimeouts: MAX_RANKED_TIMEOUTS
                });
            }
            const settled = settleRankedRoom({
                room,
                winnerColor: opponent.color,
                reason: "forfeit_timeout",
                store,
                emitRoom
            });
            return {
                ok: true,
                action: "forfeit",
                color: activeColor,
                winnerColor: opponent.color,
                timeouts: nextTimeoutCount,
                settled
            };
        }
    }

    if (!room.gameState.diceRolled) {
        const rollResult = handleGameRollRequest({
            gestionnaireRooms: gm,
            roomId: room.roomId,
            clientId: activePlayer.clientId,
            randomIntFn,
            emitRoom,
            roomLocks: locks,
            isAuto: true,
            turnDurationMs,
            nowFn,
            scheduleTimer
        });
        if (rollResult.ok && typeof emitRoom === "function") {
            emitRoom(room.roomId, "TURN_TIMEOUT_ACTION", {
                roomId: room.roomId,
                color: activeColor,
                action: "auto_roll",
                diceValue: rollResult.diceValue,
                timeouts: nextTimeoutCount,
                maxTimeouts: room.isRanked ? MAX_RANKED_TIMEOUTS : null
            });
        }
        return {
            ok: rollResult.ok,
            action: "auto_roll",
            color: activeColor,
            timeouts: nextTimeoutCount,
            result: rollResult
        };
    }

    const legalMoves = Array.isArray(room.gameState.legalMoves) ? room.gameState.legalMoves : [];
    const chosenMove = legalMoves[0] || null;
    const chosenTarget = chosenMove
        ? (Number.isInteger(chosenMove.to) ? chosenMove.to : chosenMove.targetPosition)
        : null;
    if (chosenMove && isValidPawnIndex(chosenMove.tokenIndex) && Number.isInteger(chosenTarget)) {
        const moveResult = handleGameMoveRequest({
            gestionnaireRooms: gm,
            roomId: room.roomId,
            clientId: activePlayer.clientId,
            tokenIndex: chosenMove.tokenIndex,
            targetPosition: chosenTarget,
            emitRoom,
            roomLocks: locks,
            isAuto: true,
            turnDurationMs,
            nowFn,
            scheduleTimer
        });
        if (moveResult.ok && typeof emitRoom === "function") {
            emitRoom(room.roomId, "TURN_TIMEOUT_ACTION", {
                roomId: room.roomId,
                color: activeColor,
                action: "auto_move",
                tokenIndex: chosenMove.tokenIndex,
                timeouts: nextTimeoutCount,
                maxTimeouts: room.isRanked ? MAX_RANKED_TIMEOUTS : null
            });
        }
        return {
            ok: moveResult.ok,
            action: "auto_move",
            color: activeColor,
            timeouts: nextTimeoutCount,
            result: moveResult
        };
    }

    // Fallback défensif si aucun coup légal n'est présent : avance le tour proprement
    const nextState = Object.assign({}, room.gameState, {
        diceRolled: false,
        diceValue: null,
        lastRollWasSix: false,
        legalMoves: [],
        currentPlayerIndex: (room.gameState.currentPlayerIndex + 1) % activePlayers.length
    });
    room.gameState = nextState;
    const seq = nextRoomSeq(room);
    const skipAction = {
        type: "skip",
        color: activeColor,
        diceValue: null,
        pawnIndex: null,
        from: null,
        to: null,
        steps: 0,
        capturedColor: null,
        capturedPawnIndex: null,
        reason: "auto_pass",
        timestamp: nowFn()
    };
    room.lastAction = skipAction;
    const deadlineAt = scheduleTurnTimer({
        room,
        gestionnaireRooms: gm,
        emitRoom,
        store,
        roomLocks: locks,
        randomIntFn,
        turnDurationMs,
        nowFn,
        scheduleTimer
    });
    if (typeof emitRoom === "function") {
        emitRoom(room.roomId, "TURN_TIMEOUT_ACTION", {
            roomId: room.roomId,
            seq,
            lastAction: skipAction,
            color: activeColor,
            action: "auto_pass",
            timeouts: nextTimeoutCount,
            turnDeadlineAt: deadlineAt,
            turnDurationMs: room.turnDurationMs
        });
        emitRoom(room.roomId, "STATE_RESYNC_AFTER_RECONNECT", {
            roomId: room.roomId,
            seq,
            lastAction: skipAction,
            status: room.status,
            room: sanitizeRoomForBroadcast(room),
            state: room.gameState,
            turnDeadlineAt: deadlineAt,
            turnDurationMs: room.turnDurationMs,
            currentPlayerIndex: room.gameState.currentPlayerIndex,
            diceRolled: false,
            diceValue: null
        });
    }
    return { ok: true, action: "auto_pass", color: activeColor, timeouts: nextTimeoutCount, seq, lastAction: skipAction };
}

function expirerRoomsAttente() {
    const expiredRoomIds = gestionnaireRooms.expireWaitingRooms();
    expiredRoomIds.forEach(roomId => {
        io.to(roomId).emit("ROOM_EXPIRED", { roomId: roomId });
        io.in(roomId).socketsLeave(roomId);
        roomLocks.delete(roomId);
    });
    return expiredRoomIds;
}

function clearRankedForfeitTimer(roomId, clientId) {
    const key = roomId + ":" + clientId;
    const timer = rankedForfeitTimers.get(key);
    if (timer) {
        clearTimeout(timer);
        rankedForfeitTimers.delete(key);
    }
}

function clearAllRankedForfeitTimersForRoom(roomId) {
    const prefix = roomId + ":";
    for (const [key, timer] of rankedForfeitTimers.entries()) {
        if (key.startsWith(prefix)) {
            clearTimeout(timer);
            rankedForfeitTimers.delete(key);
        }
    }
}

function settleRankedRoom({ room, winnerColor, reason = "victory", store = leaderboardStore, emitToPlayer = null, emitRoom = null }) {
    if (!room || !room.isRanked || room.rankedSettled) {
        return { ok: false, skipped: true };
    }
    const winner = room.players.find(p => p.color === winnerColor);
    const loser = room.players.find(p => p.color !== winnerColor);
    if (!winner || !loser || !winner.rankedPlayerId || !loser.rankedPlayerId) {
        return { ok: false, error: "INVALID_RANKED_PLAYERS" };
    }

    // Verrou atomique immédiat contre tout double calcul Elo
    room.rankedSettled = true;
    room.status = "finished";
    if (room.gameState && !room.gameState.winner) {
        room.gameState.winner = winnerColor;
    }
    clearTurnTimer(room);
    clearAllRankedForfeitTimersForRoom(room.roomId);

    function emitRankedOutcome(outcome) {
        if (!outcome || outcome.skipped || outcome.ok === false) return null;
        winner.elo = outcome.winner.newElo;
        winner.tier = outcome.winner.tier;
        loser.elo = outcome.loser.newElo;
        loser.tier = outcome.loser.tier;

        const winnerPayload = {
            roomId: room.roomId,
            rankedMatchId: room.rankedMatchId,
            winnerColor: winner.color,
            reason,
            outcome: "win",
            oldElo: outcome.winner.oldElo,
            newElo: outcome.winner.newElo,
            delta: outcome.winner.delta,
            tier: outcome.winner.tier,
            promoted: outcome.winner.promoted,
            opponentElo: outcome.loser.newElo,
            opponentTier: outcome.loser.tier
        };
        const loserPayload = {
            roomId: room.roomId,
            rankedMatchId: room.rankedMatchId,
            winnerColor: winner.color,
            reason,
            outcome: "loss",
            oldElo: outcome.loser.oldElo,
            newElo: outcome.loser.newElo,
            delta: outcome.loser.delta,
            tier: outcome.loser.tier,
            promoted: false,
            opponentElo: outcome.winner.newElo,
            opponentTier: outcome.winner.tier
        };

        const sendPlayer = typeof emitToPlayer === "function"
            ? emitToPlayer
            : (socketId, ev, data) => { if (socketId) io.to(socketId).emit(ev, data); };

        if (winner.socketId) sendPlayer(winner.socketId, "RANKED_RESULT", winnerPayload);
        if (loser.socketId) sendPlayer(loser.socketId, "RANKED_RESULT", loserPayload);

        if (typeof emitRoom === "function" && reason !== "victory") {
            emitRoom(room.roomId, "GAME_FINISHED_FORFEIT", {
                roomId: room.roomId,
                winnerColor: winner.color,
                reason
            });
        }
        return { ok: true, winner: winnerPayload, loser: loserPayload };
    }

    const matchParams = {
        matchId: room.rankedMatchId,
        winnerId: winner.rankedPlayerId,
        loserId: loser.rankedPlayerId,
        winnerMeta: {
            pseudo: winner.name,
            country: winner.country,
            isCreator: Boolean(winner.isCreator)
        },
        loserMeta: {
            pseudo: loser.name,
            country: loser.country,
            isCreator: Boolean(loser.isCreator)
        }
    };

    if (typeof store.isPostgresEnabled === "function" && store.isPostgresEnabled() && typeof store.recordMatchResultAsync === "function") {
        store.recordMatchResultAsync(matchParams)
            .then((outcome) => emitRankedOutcome(outcome))
            .catch((err) => {
                console.error("LUDO — erreur règlement classé PostgreSQL :", err && err.message ? err.message : "inconnue");
            });
        return { ok: true, pending: true };
    }

    const outcome = store.recordMatchResult(matchParams);
    return emitRankedOutcome(outcome) || { ok: false, skipped: true };
}

function getAllowedEloGap(waitedMs) {
    if (waitedMs >= 20000) return Infinity;
    return 120 + Math.floor(waitedMs / 4000) * 80;
}

function findBestRankedMatch(queue, now = Date.now()) {
    if (!Array.isArray(queue) || queue.length < 2) return null;
    let bestPair = null;
    let bestDiff = Infinity;
    for (let i = 0; i < queue.length; i++) {
        for (let j = i + 1; j < queue.length; j++) {
            const a = queue[i];
            const b = queue[j];
            if (!a || !b) continue;
            if (a.playerId === b.playerId || a.socketId === b.socketId) continue;
            const diff = Math.abs(a.elo - b.elo);
            const maxWait = Math.max(now - a.joinedAt, now - b.joinedAt);
            const allowed = getAllowedEloGap(maxWait);
            if (diff <= allowed && diff < bestDiff) {
                bestDiff = diff;
                bestPair = [i, j];
            }
        }
    }
    return bestPair;
}

function removeFromRankedQueueBySocket(socketId) {
    let removed = false;
    for (let i = rankedQueue.length - 1; i >= 0; i--) {
        if (rankedQueue[i].socketId === socketId) {
            rankedQueue.splice(i, 1);
            removed = true;
        }
    }
    return removed;
}

function emitRankedQueueStatuses(now = Date.now()) {
    rankedQueue.forEach(entry => {
        if (entry.socket) {
            entry.socket.emit("RANKED_QUEUE_STATUS", {
                inQueue: true,
                queueSize: rankedQueue.length,
                waitingMs: Math.max(0, now - entry.joinedAt)
            });
        }
    });
}

function tryProcessRankedQueue(now = Date.now()) {
    let pair = findBestRankedMatch(rankedQueue, now);
    while (pair) {
        const [idxA, idxB] = pair;
        const entryB = rankedQueue.splice(idxB, 1)[0];
        const entryA = rankedQueue.splice(idxA, 1)[0];
        if (!entryA || !entryB || !entryA.socket || !entryB.socket) continue;

        const created = gestionnaireRooms.createRankedRoom(entryA, entryB);
        const { room, state, playerRed, playerBlue } = created;

        entryA.socket.join(room.roomId);
        entryA.socket.data.roomId = room.roomId;
        entryA.socket.data.clientId = playerRed.clientId;
        entryB.socket.join(room.roomId);
        entryB.socket.data.roomId = room.roomId;
        entryB.socket.data.clientId = playerBlue.clientId;

        room.turnTimeouts = {};
        const turnDeadlineAt = scheduleTurnTimer({
            room,
            gestionnaireRooms,
            emitRoom: (rId, ev, data) => io.to(rId).emit(ev, data),
            scheduleTimer: true
        });
        const vue = sanitizeRoomForBroadcast(room);
        const initialSeq = Number.isInteger(room.actionSeq) ? room.actionSeq : 0;
        entryA.socket.emit("RANKED_MATCH_FOUND", {
            roomId: room.roomId,
            rankedMatchId: room.rankedMatchId,
            seq: initialSeq,
            lastAction: room.lastAction || null,
            turnDeadlineAt,
            turnDurationMs: room.turnDurationMs,
            you: sanitizeSelfPlayer(playerRed, { includeToken: true }),
            opponent: {
                pseudo: playerBlue.name,
                country: playerBlue.country,
                elo: playerBlue.elo,
                tier: playerBlue.tier,
                isCreator: Boolean(playerBlue.isCreator)
            },
            room: vue,
            state
        });
        entryB.socket.emit("RANKED_MATCH_FOUND", {
            roomId: room.roomId,
            rankedMatchId: room.rankedMatchId,
            seq: initialSeq,
            lastAction: room.lastAction || null,
            turnDeadlineAt,
            turnDurationMs: room.turnDurationMs,
            you: sanitizeSelfPlayer(playerBlue, { includeToken: true }),
            opponent: {
                pseudo: playerRed.name,
                country: playerRed.country,
                elo: playerRed.elo,
                tier: playerRed.tier,
                isCreator: Boolean(playerRed.isCreator)
            },
            room: vue,
            state
        });
        io.to(room.roomId).emit("GAME_STARTED", versVueClientPartie(room));
        pair = findBestRankedMatch(rankedQueue, now);
    }
    emitRankedQueueStatuses(now);
}

function nextRoomSeq(room) {
    if (!room) return 1;
    room.actionSeq = Number.isInteger(room.actionSeq) ? room.actionSeq + 1 : 1;
    return room.actionSeq;
}

const roomExpiryInterval = setInterval(expirerRoomsAttente, 15 * 1000);
if (typeof roomExpiryInterval.unref === "function") roomExpiryInterval.unref();
const rankedQueueInterval = setInterval(() => {
    if (rankedQueue.length >= 2) tryProcessRankedQueue(Date.now());
    else if (rankedQueue.length === 1) emitRankedQueueStatuses(Date.now());
}, 1500);
if (typeof rankedQueueInterval.unref === "function") rankedQueueInterval.unref();

function handleGameRollRequest({
    gestionnaireRooms,
    roomId,
    clientId,
    socket = null,
    randomIntFn = defaultRandomInt,
    emitRoom = null,
    roomLocks = new Map(),
    isAuto = false,
    turnDurationMs = TURN_DURATION_MS,
    nowFn = Date.now,
    scheduleTimer = true
}) {
    const room = gestionnaireRooms.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };
    if (isSpectatorClient(room, clientId, socket)) {
        return { ok: false, error: "SPECTATOR_NOT_ALLOWED" };
    }

    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "PLAYER_NOT_IN_ROOM" };
    if (!isAuto && !verifySocketSession({ room, clientId, player, socket })) {
        return { ok: false, error: "UNAUTHORIZED" };
    }
    if (room.status !== "playing") return { ok: false, error: "GAME_NOT_STARTED" };
    if (!room.gameState || typeof room.gameState !== "object") return { ok: false, error: "INVALID_GAME_STATE" };
    if (room.gameState.winner) return { ok: false, error: "GAME_FINISHED" };
    const activePlayers = getActivePlayerOrder(room.gameState);
    if (!Number.isInteger(room.gameState.currentPlayerIndex)
        || activePlayers[room.gameState.currentPlayerIndex] === undefined) {
        return { ok: false, error: "INVALID_GAME_STATE" };
    }
    if (roomLocks.has(roomId)) return { ok: false, error: "ROLL_IN_PROGRESS" };
    if (!isAuto && !player.connected) return { ok: false, error: "PLAYER_DISCONNECTED" };

    const activeColor = activePlayers[room.gameState.currentPlayerIndex];
    if (player.color !== activeColor) {
        return { ok: false, error: "NOT_ACTIVE_PLAYER" };
    }

    roomLocks.set(roomId, true);
    try {
        const diceValue = typeof randomIntFn === "function" ? randomIntFn(1, 7) : defaultRandomInt(1, 7);
        const action = { type: "ROLL", playerColor: activeColor, diceValue: diceValue };
        const result = Game.appliquerAction(room.gameState, action);
        if (!result.ok) {
            return { ok: false, error: result.error || "ROLL_REJECTED", state: room.gameState };
        }

        room.gameState = result.state;
        const seq = nextRoomSeq(room);
        const isThirdSix = Array.isArray(result.events) && result.events.some(e => e.type === "THIRD_SIX");
        const isNoMove = Array.isArray(result.events) && result.events.some(e => e.type === "NO_LEGAL_MOVE");
        const lastAction = {
            type: (isThirdSix || isNoMove) ? "skip" : "roll",
            color: activeColor,
            diceValue,
            pawnIndex: null,
            from: null,
            to: null,
            steps: 0,
            capturedColor: null,
            capturedPawnIndex: null,
            reason: isThirdSix ? "third_six" : (isNoMove ? "no_legal_move" : null),
            timestamp: nowFn()
        };
        room.lastAction = lastAction;

        if (!isAuto) {
            if (!room.turnTimeouts || typeof room.turnTimeouts !== "object") room.turnTimeouts = {};
            room.turnTimeouts[activeColor] = 0;
        }
        const turnDeadlineAt = result.state && result.state.winner
            ? (clearTurnTimer(room), null)
            : scheduleTurnTimer({
                room,
                gestionnaireRooms,
                emitRoom,
                roomLocks,
                randomIntFn,
                turnDurationMs,
                nowFn,
                scheduleTimer
            });

        const payload = {
            roomId: room.roomId,
            seq,
            lastAction,
            state: result.state,
            events: result.events,
            diceValue: diceValue,
            playerColor: activeColor,
            turnDeadlineAt,
            turnDurationMs: room.turnDurationMs || TURN_DURATION_MS,
            isAuto: Boolean(isAuto)
        };

        if (typeof emitRoom === "function") {
            emitRoom(room.roomId, "GAME_ROLL_RESULT", payload);
        }

        return {
            ok: true,
            roomId: room.roomId,
            seq,
            lastAction,
            state: result.state,
            events: result.events,
            diceValue: diceValue,
            playerColor: activeColor,
            turnDeadlineAt,
            turnDurationMs: room.turnDurationMs || TURN_DURATION_MS
        };
    } catch (error) {
        return { ok: false, error: "INVALID_GAME_STATE", details: error.message };
    } finally {
        roomLocks.delete(roomId);
    }
}

function handleGameMoveRequest({
    gestionnaireRooms,
    roomId,
    clientId,
    socket = null,
    tokenIndex,
    targetPosition,
    emitRoom = null,
    roomLocks = new Map(),
    isAuto = false,
    turnDurationMs = TURN_DURATION_MS,
    nowFn = Date.now,
    scheduleTimer = true
}) {
    const room = gestionnaireRooms.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };
    if (isSpectatorClient(room, clientId, socket)) {
        return { ok: false, error: "SPECTATOR_NOT_ALLOWED" };
    }

    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "PLAYER_NOT_IN_ROOM" };
    if (!isAuto && !verifySocketSession({ room, clientId, player, socket })) {
        return { ok: false, error: "UNAUTHORIZED" };
    }
    if (room.status !== "playing") return { ok: false, error: "GAME_NOT_STARTED" };
    if (!room.gameState || typeof room.gameState !== "object") return { ok: false, error: "INVALID_GAME_STATE" };
    if (room.gameState.winner) return { ok: false, error: "GAME_FINISHED" };
    const activePlayers = getActivePlayerOrder(room.gameState);
    if (!Number.isInteger(room.gameState.currentPlayerIndex)
        || activePlayers[room.gameState.currentPlayerIndex] === undefined) {
        return { ok: false, error: "INVALID_GAME_STATE" };
    }
    if (roomLocks.has(roomId)) return { ok: false, error: "MOVE_IN_PROGRESS" };
    if (!isAuto && !player.connected) return { ok: false, error: "PLAYER_DISCONNECTED" };

    const activeColor = activePlayers[room.gameState.currentPlayerIndex];
    if (player.color !== activeColor) {
        return { ok: false, error: "NOT_ACTIVE_PLAYER" };
    }
    if (!Number.isInteger(room.gameState.diceValue)
        || room.gameState.diceValue < 1 || room.gameState.diceValue > 6
        || room.gameState.diceRolled !== true) {
        return { ok: false, error: "NO_PENDING_ROLL" };
    }
    if (!isValidPawnIndex(tokenIndex)) {
        return { ok: false, error: "TOKEN_NOT_FOUND" };
    }
    if (!Number.isInteger(targetPosition)) {
        return { ok: false, error: "INVALID_TARGET" };
    }

    roomLocks.set(roomId, true);
    try {
        const preMoveDice = room.gameState.diceValue;
        const preMoveToken = Array.isArray(room.gameState.tokens)
            ? room.gameState.tokens.find(t => t && t.color === player.color && t.tokenIndex === tokenIndex)
            : null;
        const preMoveFrom = preMoveToken ? preMoveToken.position : null;
        const action = {
            type: "MOVE",
            playerColor: player.color,
            tokenIndex: tokenIndex,
            targetPosition: targetPosition
        };
        const result = Game.appliquerAction(room.gameState, action);
        if (!result.ok) {
            return { ok: false, error: result.error || "MOVE_REJECTED", state: room.gameState };
        }

        room.gameState = result.state;
        const seq = nextRoomSeq(room);
        const eventsArr = Array.isArray(result.events) ? result.events : [];
        const moveApplied = eventsArr.find(e => e.type === "MOVE_APPLIED");
        const captureEv = eventsArr.find(e => e.type === "CAPTURE");
        const firstVictim = captureEv && Array.isArray(captureEv.tokens) && captureEv.tokens.length > 0
            ? captureEv.tokens[0]
            : null;
        const fromPos = moveApplied && Number.isInteger(moveApplied.fromPosition) ? moveApplied.fromPosition : preMoveFrom;
        const toPos = moveApplied && Number.isInteger(moveApplied.targetPosition) ? moveApplied.targetPosition : targetPosition;
        const stepsCount = fromPos === -1
            ? 1
            : (Number.isInteger(fromPos) && Number.isInteger(toPos) && toPos >= fromPos
                ? (toPos - fromPos)
                : (Number.isInteger(preMoveDice) ? preMoveDice : 0));
        const lastAction = {
            type: firstVictim ? "capture" : "move",
            color: player.color,
            diceValue: Number.isInteger(preMoveDice) ? preMoveDice : null,
            pawnIndex: tokenIndex,
            from: fromPos,
            to: toPos,
            steps: stepsCount,
            capturedColor: firstVictim ? firstVictim.color : null,
            capturedPawnIndex: firstVictim && Number.isInteger(firstVictim.tokenIndex) ? firstVictim.tokenIndex : null,
            capturedTokens: captureEv && Array.isArray(captureEv.tokens) ? captureEv.tokens : [],
            timestamp: nowFn()
        };
        room.lastAction = lastAction;

        if (!isAuto) {
            if (!room.turnTimeouts || typeof room.turnTimeouts !== "object") room.turnTimeouts = {};
            room.turnTimeouts[player.color] = 0;
        }
        const turnDeadlineAt = result.state && result.state.winner
            ? (clearTurnTimer(room), null)
            : scheduleTurnTimer({
                room,
                gestionnaireRooms,
                emitRoom,
                roomLocks,
                turnDurationMs,
                nowFn,
                scheduleTimer
            });

        let seriesSnapshot = null;
        if (result.state && result.state.winner && room.series && room.series.enabled && typeof gestionnaireRooms.recordSeriesWin === "function") {
            seriesSnapshot = gestionnaireRooms.recordSeriesWin(room, result.state.winner);
        } else if (room.series && room.series.enabled && typeof gestionnaireRooms.getSeriesSnapshot === "function") {
            seriesSnapshot = gestionnaireRooms.getSeriesSnapshot(room);
        }

        const payload = {
            roomId: room.roomId,
            seq,
            lastAction,
            state: result.state,
            events: result.events,
            playerColor: player.color,
            tokenIndex: tokenIndex,
            targetPosition: targetPosition,
            turnDeadlineAt,
            turnDurationMs: room.turnDurationMs || TURN_DURATION_MS,
            series: seriesSnapshot,
            isAuto: Boolean(isAuto)
        };

        if (typeof emitRoom === "function") {
            emitRoom(room.roomId, "GAME_MOVE_RESULT", payload);
            if (seriesSnapshot && seriesSnapshot.winnerColor) {
                emitRoom(room.roomId, "SERIES_FINISHED", {
                    roomId: room.roomId,
                    winnerColor: seriesSnapshot.winnerColor,
                    series: seriesSnapshot
                });
            }
        }

        if (room.isRanked && result.state && result.state.winner) {
            settleRankedRoom({
                room,
                winnerColor: result.state.winner,
                reason: "victory",
                emitRoom
            });
        }

        return {
            ok: true,
            roomId: room.roomId,
            seq,
            lastAction,
            state: result.state,
            events: result.events,
            playerColor: player.color,
            tokenIndex: tokenIndex,
            targetPosition: targetPosition,
            turnDeadlineAt,
            turnDurationMs: room.turnDurationMs || TURN_DURATION_MS,
            series: seriesSnapshot
        };
    } catch (error) {
        return { ok: false, error: "INVALID_GAME_STATE", details: error.message };
    } finally {
        roomLocks.delete(roomId);
    }
}

function handlePlayerDisconnect({
    gestionnaireRooms,
    roomId,
    clientId,
    emitRoom = null
}) {
    if (!roomId || !clientId) {
        return { ok: false, error: "MISSING_FIELDS" };
    }

    const resultat = gestionnaireRooms.markDisconnected(roomId, clientId);
    if (!resultat.ok) return resultat;

    const vue = versVueClient(resultat.room);
    if (typeof emitRoom === "function") {
        if (resultat.room.status === "playing") {
            emitRoom(resultat.room.roomId, "PLAYER_DISCONNECTED", {
                roomId: resultat.room.roomId,
                player: {
                    color: resultat.player.color,
                    name: resultat.player.name,
                    connected: false
                },
                room: vue
            });
            if (resultat.room.gameState && resultat.room.gameState.winner) {
                emitRoom(
                    resultat.room.roomId,
                    "GAME_REMATCH_UPDATE",
                    gestionnaireRooms.getRematchSnapshot(resultat.room)
                );
            }
            if (resultat.room.isRanked && !resultat.room.rankedSettled) {
                const discClientId = resultat.player.clientId;
                const discRoomId = resultat.room.roomId;
                clearRankedForfeitTimer(discRoomId, discClientId);
                const timer = setTimeout(() => {
                    rankedForfeitTimers.delete(discRoomId + ":" + discClientId);
                    const liveRoom = gestionnaireRooms.getRoom(discRoomId);
                    if (!liveRoom || !liveRoom.isRanked || liveRoom.rankedSettled) return;
                    const stillOut = liveRoom.players.find(p => p.clientId === discClientId);
                    const remaining = liveRoom.players.find(p => p.clientId !== discClientId);
                    if (stillOut && !stillOut.connected && remaining) {
                        settleRankedRoom({
                            room: liveRoom,
                            winnerColor: remaining.color,
                            reason: "forfeit_disconnect",
                            emitRoom: (rId, ev, data) => io.to(rId).emit(ev, data)
                        });
                    }
                }, RANKED_FORFEIT_TIMEOUT_MS);
                if (typeof timer.unref === "function") timer.unref();
                rankedForfeitTimers.set(discRoomId + ":" + discClientId, timer);
            }
        } else {
            emitRoom(resultat.room.roomId, "PLAYER_LEFT", vue);
        }
    }

    return { ok: true, room: resultat.room, player: resultat.player };
}

function handleGameStartRequest({
    gestionnaireRooms,
    roomId,
    clientId,
    socket = null,
    roomLocks = new Map(),
    emitRoom = null
}) {
    if (!roomId || !clientId) return { ok: false, error: "MISSING_FIELDS" };
    const room = gestionnaireRooms.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };
    if (isSpectatorClient(room, clientId, socket)) {
        return { ok: false, error: "SPECTATOR_NOT_ALLOWED" };
    }

    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "NOT_ROOM_HOST" };
    if (!verifySocketSession({ room, clientId, player, socket })) {
        return { ok: false, error: "UNAUTHORIZED" };
    }
    if (roomLocks.has(roomId)) return { ok: false, error: "START_IN_PROGRESS" };

    roomLocks.set(roomId, true);
    try {
        const resultat = gestionnaireRooms.startGame(roomId, clientId);
        if (!resultat.ok) return resultat;

        resultat.room.turnTimeouts = {};
        scheduleTurnTimer({
            room: resultat.room,
            gestionnaireRooms,
            emitRoom,
            roomLocks,
            scheduleTimer: true
        });

        const vue = sanitizeRoomForBroadcast(resultat.room);
        const payloadPartie = versVueClientPartie(resultat.room);
        if (typeof emitRoom === "function") {
            emitRoom(resultat.room.roomId, "GAME_STARTED", payloadPartie);
        }

        return {
            ok: true,
            room: vue,
            state: resultat.state,
            turnDeadlineAt: resultat.room.turnDeadlineAt,
            turnDurationMs: resultat.room.turnDurationMs,
            you: sanitizeSelfPlayer(resultat.player)
        };
    } finally {
        roomLocks.delete(roomId);
    }
}

function handleRoomLeaveRequest({
    gestionnaireRooms,
    roomId,
    clientId,
    socket = null,
    emitRoom = null
}) {
    if (!roomId || !clientId) return { ok: false, error: "MISSING_FIELDS" };
    const room = gestionnaireRooms.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };

    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "PLAYER_NOT_FOUND" };
    if (!verifySocketSession({ room, clientId, player, socket })) {
        return { ok: false, error: "UNAUTHORIZED" };
    }

    if (room.isRanked && !room.rankedSettled) {
        const remaining = room.players.find(p => p.clientId !== clientId);
        if (remaining) {
            settleRankedRoom({
                room,
                winnerColor: remaining.color,
                reason: "forfeit_leave",
                emitRoom
            });
        }
    }

    const resultat = gestionnaireRooms.leaveRoom(roomId, clientId);
    if (!resultat.ok) return resultat;

    if (resultat.room.players.length < 2 || resultat.room.status !== "playing") {
        clearTurnTimer(resultat.room);
    }

    if (typeof emitRoom === "function") {
        emitRoom(roomId, "PLAYER_LEFT", sanitizeRoomForBroadcast(resultat.room));
        if (resultat.room.players.length > 0 && resultat.room.gameState && resultat.room.gameState.winner) {
            emitRoom(roomId, "GAME_REMATCH_UPDATE", gestionnaireRooms.getRematchSnapshot(resultat.room));
        }
    }
    return { ok: true };
}

function handleGameRematchRequest({
    gestionnaireRooms,
    roomId,
    clientId,
    socket = null,
    roomLocks = new Map(),
    emitRoom = null
}) {
    if (!roomId || !clientId) return { ok: false, error: "MISSING_FIELDS" };
    const room = gestionnaireRooms.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };
    if (isSpectatorClient(room, clientId, socket)) {
        return { ok: false, error: "SPECTATOR_NOT_ALLOWED" };
    }

    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "PLAYER_NOT_IN_ROOM" };
    if (!verifySocketSession({ room, clientId, player, socket })) {
        return { ok: false, error: "UNAUTHORIZED" };
    }
    if (roomLocks.has(roomId)) return { ok: false, error: "REMATCH_IN_PROGRESS" };

    roomLocks.set(roomId, true);
    try {
        const resultat = gestionnaireRooms.requestRematch(roomId, clientId);
        if (!resultat.ok) return resultat;

        if (resultat.reset) {
            resultat.room.turnTimeouts = {};
            scheduleTurnTimer({
                room: resultat.room,
                gestionnaireRooms,
                emitRoom,
                roomLocks,
                scheduleTimer: true
            });
        }

        if (typeof emitRoom === "function") {
            emitRoom(room.roomId, "GAME_REMATCH_UPDATE", resultat.rematch);
            if (resultat.reset) {
                emitRoom(room.roomId, "GAME_STARTED", versVueClientPartie(resultat.room));
            }
        }

        return {
            ok: true,
            reset: resultat.reset,
            rematch: resultat.rematch,
            state: resultat.reset ? resultat.state : undefined
        };
    } finally {
        roomLocks.delete(roomId);
    }
}

function handleRoomReconnect({
    gestionnaireRooms,
    roomId,
    clientId,
    socketId,
    playerToken,
    skinSelection,
    creatorProof = null,
    emitSocket = null,
    emitRoom = null
}) {
    if (!roomId || !clientId || !socketId) {
        return { ok: false, error: "MISSING_FIELDS" };
    }

    const verifiedCreator = verifyCreatorProof(creatorProof);
    const skin = skinSelection
        ? sanitizeSkinSelection(skinSelection.skinId, skinSelection.skinFlag, { isCreator: verifiedCreator })
        : null;
    const resultat = gestionnaireRooms.reconnectPlayer(roomId, clientId, socketId, playerToken, skin, verifiedCreator);
    if (!resultat.ok) return { ok: false, error: resultat.error };

    const { room, player, spectator, role } = resultat;
    const isSpec = role === "spectator" && Boolean(spectator);
    if (!isSpec && room.isRanked) {
        clearRankedForfeitTimer(room.roomId, clientId);
    }
    const vue = sanitizeRoomForBroadcast(room);
    const resyncPayload = {
        roomId: room.roomId,
        seq: Number.isInteger(room.actionSeq) ? room.actionSeq : 0,
        lastAction: room.lastAction || null,
        status: room.status,
        role: isSpec ? "spectator" : "player",
        room: vue,
        you: isSpec ? sanitizeSelfSpectator(spectator) : sanitizeSelfPlayer(player),
        state: room.gameState,
        series: vue.series,
        spectatorCount: vue.spectatorCount,
        turnDeadlineAt: room.status === "playing" ? (room.turnDeadlineAt || null) : null,
        turnDurationMs: room.status === "playing" ? (room.turnDurationMs || TURN_DURATION_MS) : null,
        currentPlayerIndex: room.gameState ? room.gameState.currentPlayerIndex : null,
        diceRolled: room.gameState ? Boolean(room.gameState.diceRolled) : false,
        diceValue: room.gameState ? room.gameState.diceValue : null
    };

    if (typeof emitSocket === "function") {
        emitSocket("STATE_RESYNC_AFTER_RECONNECT", resyncPayload);
    }

    if (typeof emitRoom === "function") {
        if (isSpec) {
            emitRoom(room.roomId, "SPECTATOR_COUNT_UPDATE", {
                roomId: room.roomId,
                spectatorCount: vue.spectatorCount,
                room: vue
            });
        } else {
            emitRoom(room.roomId, "PLAYER_RECONNECTED", {
                roomId: room.roomId,
                player: {
                    color: player.color,
                    name: player.name,
                    connected: true
                },
                room: vue
            });
        }
    }

    return { ok: true, ...resyncPayload };
}

function handleRoomResyncRequest({
    gestionnaireRooms: gm = gestionnaireRooms,
    roomId,
    clientId,
    socket = null,
    playerToken = null
}) {
    if (!roomId || !clientId) return { ok: false, error: "MISSING_FIELDS" };
    const room = gm.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };

    const player = getPlayerInRoom(room, clientId);
    let spectator = null;
    if (!player && Array.isArray(room.spectators)) {
        spectator = room.spectators.find(s => s.clientId === clientId) || null;
    }
    if (!player && !spectator) {
        return { ok: false, error: "PLAYER_NOT_IN_ROOM" };
    }

    const member = player || spectator;
    const sessionOk = socket
        ? verifySocketSession({ room, clientId, player: member, socket })
        : false;
    const tokenOk = Boolean(playerToken && member.playerToken && member.playerToken === playerToken);
    if (!sessionOk && !tokenOk) {
        return { ok: false, error: "UNAUTHORIZED" };
    }

    const isSpec = !player && Boolean(spectator);
    const vue = sanitizeRoomForBroadcast(room);
    return {
        ok: true,
        roomId: room.roomId,
        seq: Number.isInteger(room.actionSeq) ? room.actionSeq : 0,
        lastAction: room.lastAction || null,
        status: room.status,
        role: isSpec ? "spectator" : "player",
        room: vue,
        you: isSpec ? sanitizeSelfSpectator(spectator) : sanitizeSelfPlayer(player),
        state: room.gameState,
        series: vue.series,
        spectatorCount: vue.spectatorCount,
        turnDeadlineAt: room.status === "playing" ? (room.turnDeadlineAt || null) : null,
        turnDurationMs: room.status === "playing" ? (room.turnDurationMs || TURN_DURATION_MS) : null,
        currentPlayerIndex: room.gameState ? room.gameState.currentPlayerIndex : null,
        diceRolled: room.gameState ? Boolean(room.gameState.diceRolled) : false,
        diceValue: room.gameState ? room.gameState.diceValue : null
    };
}

function versVueClientPartie(room) {
    const vue = sanitizeRoomForBroadcast(room);
    return {
        room: vue,
        seq: Number.isInteger(room.actionSeq) ? room.actionSeq : 0,
        lastAction: room.lastAction || null,
        state: room.gameState,
        players: vue.players,
        series: vue.series,
        spectatorCount: vue.spectatorCount,
        turnDeadlineAt: room.turnDeadlineAt || null,
        turnDurationMs: room.turnDurationMs || TURN_DURATION_MS
    };
}

io.on("connection", (socket) => {
    socket.emit("ONLINE_COUNT", { count: getConnectedPlayersCount() });
    scheduleOnlineCountBroadcast();

    socket.on("CREATOR_VERIFY", (payload, callback) => {
        const rateKey = (socket.handshake && socket.handshake.address) || socket.id;
        const { roomId, clientId } = socket.data || {};
        const resultat = handleCreatorVerify({
            code: payload && payload.code,
            rateKey,
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });
        if (callback) callback(resultat);
    });

    socket.on("CREATOR_CHECK_PROOF", (payload, callback) => {
        const isCreator = verifyCreatorProof(payload && payload.creatorProof);
        if (callback) callback({ ok: true, isCreator });
    });

    socket.on("RANKED_PROFILE_GET", async (payload, callback) => {
        const rawToken = payload && typeof payload.playerToken === "string" ? payload.playerToken.trim() : "";
        const verifiedCreator = verifyCreatorProof(payload && payload.creatorProof);
        try {
            const summary = await leaderboardStore.getPlayerPublicSummaryAsync(rawToken, {
                pseudo: payload && payload.pseudo,
                country: payload && payload.country,
                isCreator: verifiedCreator
            });
            if (callback) callback({ ok: true, profile: summary });
        } catch (err) {
            console.error("LUDO — erreur RANKED_PROFILE_GET :", err && err.message ? err.message : "inconnue");
            if (callback) callback({ ok: false, error: "PROFILE_UNAVAILABLE" });
        }
    });

    socket.on("RANKED_QUEUE_JOIN", async (payload, callback) => {
        const now = Date.now();
        const rawToken = (payload && typeof payload.playerToken === "string" && payload.playerToken.trim().length >= 16)
            ? payload.playerToken.trim()
            : crypto.randomBytes(24).toString("hex");
        const playerId = derivePlayerId(rawToken);
        const queueKey = (socket.id || "") + ":" + (playerId || "");
        if (!rankedQueueLimiter.check(socket.id, now).ok || !rankedQueueLimiter.check(queueKey, now).ok) {
            if (callback) callback({ ok: false, error: "RATE_LIMITED" });
            return;
        }
        const verifiedCreator = verifyCreatorProof(payload && payload.creatorProof);
        const pseudo = sanitizeRankedPseudo(payload && payload.pseudo);
        const country = sanitizeRankedCountry(payload && payload.country);
        const skin = sanitizeSkinSelection(payload && payload.skinId, payload && payload.skinFlag, { isCreator: verifiedCreator });
        let summary;
        try {
            summary = await leaderboardStore.getPlayerPublicSummaryAsync(rawToken, {
                pseudo,
                country,
                isCreator: verifiedCreator
            });
        } catch (_) {
            summary = leaderboardStore.getPlayerPublicSummary(rawToken, {
                pseudo,
                country,
                isCreator: verifiedCreator
            });
        }
        const clientId = (payload && typeof payload.clientId === "string" && payload.clientId.trim())
            ? payload.clientId.trim()
            : ("rk-" + crypto.randomBytes(6).toString("hex"));

        // Empêche les doublons et tout auto-match (même socket ou même playerId)
        for (let i = rankedQueue.length - 1; i >= 0; i--) {
            if (rankedQueue[i].socketId === socket.id || rankedQueue[i].playerId === playerId) {
                rankedQueue.splice(i, 1);
            }
        }

        rankedQueue.push({
            socketId: socket.id,
            socket,
            clientId,
            playerId,
            pseudo,
            country,
            skinId: skin.skinId,
            skinFlag: skin.skinFlag,
            isCreator: verifiedCreator,
            elo: summary.elo,
            tier: summary.tier,
            joinedAt: now
        });

        const status = {
            inQueue: true,
            queueSize: rankedQueue.length,
            waitingMs: 0
        };
        socket.emit("RANKED_QUEUE_STATUS", status);
        if (callback) {
            callback({
                ok: true,
                ...status,
                playerToken: rawToken,
                profile: summary
            });
        }
        tryProcessRankedQueue(now);
    });

    socket.on("RANKED_QUEUE_LEAVE", (_payload, callback) => {
        const removed = removeFromRankedQueueBySocket(socket.id);
        socket.emit("RANKED_QUEUE_STATUS", { inQueue: false, queueSize: rankedQueue.length, waitingMs: 0 });
        if (removed) emitRankedQueueStatuses(Date.now());
        if (callback) callback({ ok: true, inQueue: false, queueSize: rankedQueue.length });
    });

    socket.on("ROOM_CREATE", (payload, callback) => {
        expirerRoomsAttente();
        const clientId = payload && payload.clientId;
        const name = payload && payload.name;
        if (!clientId || typeof clientId !== "string" || clientId.length > 80) {
            return callback({ ok: false, error: "CLIENT_ID_REQUIRED" });
        }
        if (!roomCreateLimiter.check(socket.id).ok) {
            return callback({ ok: false, error: "RATE_LIMITED" });
        }

        // Ignore tout isCreator brut envoyé par le client : seul creatorProof signé fait foi
        const verifiedCreator = verifyCreatorProof(payload && payload.creatorProof);
        const skin = sanitizeSkinSelection(payload && payload.skinId, payload && payload.skinFlag, { isCreator: verifiedCreator });
        const seriesEnabled = Boolean(payload && (payload.seriesEnabled === true || payload.seriesBestOf === 3));
        const resultat = gestionnaireRooms.createRoom(clientId, name, skin, verifiedCreator, { seriesEnabled });
        gestionnaireRooms.attacherSocket(resultat.room.roomId, clientId, socket.id);

        socket.join(resultat.room.roomId);
        socket.data.roomId   = resultat.room.roomId;
        socket.data.clientId = clientId;
        socket.data.role     = "player";

        const vue = sanitizeRoomForBroadcast(resultat.room);
        callback({ ok: true, room: vue, you: sanitizeSelfPlayer(resultat.player, { includeToken: true }) });
        io.to(resultat.room.roomId).emit("ROOM_CREATED", vue);
    });

    socket.on("ROOM_SET_SERIES", (payload, callback) => {
        const { roomId, clientId, enabled } = payload || {};
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }
        const room = gestionnaireRooms.getRoom(roomId);
        if (!room) {
            if (callback) callback({ ok: false, error: "ROOM_NOT_FOUND" });
            return;
        }
        if (isSpectatorClient(room, clientId, socket)) {
            if (callback) callback({ ok: false, error: "SPECTATOR_NOT_ALLOWED" });
            return;
        }
        const player = getPlayerInRoom(room, clientId);
        if (!player || !verifySocketSession({ room, clientId, player, socket })) {
            if (callback) callback({ ok: false, error: "UNAUTHORIZED" });
            return;
        }
        const resultat = gestionnaireRooms.setSeriesConfig(roomId, clientId, Boolean(enabled));
        if (!resultat.ok) {
            if (callback) callback(resultat);
            return;
        }
        const vue = sanitizeRoomForBroadcast(resultat.room);
        io.to(roomId).emit("ROOM_UPDATED", vue);
        if (callback) callback({ ok: true, room: vue, series: vue.series });
    });

    socket.on("ROOM_LIST", (_payload, callback) => {
        expirerRoomsAttente();
        if (callback) callback({ ok: true, rooms: gestionnaireRooms.listWaitingRooms() });
    });

    socket.on("ROOM_JOIN", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId, name, playerToken, watch, allowSpectator } = payload || {};
        if (!roomId || !clientId) return callback({ ok: false, error: "MISSING_FIELDS" });
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) return callback({ ok: false, error: "INVALID_ROOM_CODE" });

        const normalizedRoomId = roomId.trim().toUpperCase();
        const verifiedCreator = verifyCreatorProof(payload && payload.creatorProof);
        const skin = sanitizeSkinSelection(payload && payload.skinId, payload && payload.skinFlag, { isCreator: verifiedCreator });
        const resultat = gestionnaireRooms.joinRoom(
            normalizedRoomId,
            clientId,
            name,
            playerToken,
            skin,
            verifiedCreator,
            {
                watch: Boolean(watch),
                allowSpectator: allowSpectator !== false
            }
        );
        if (!resultat.ok) return callback(resultat);

        if (resultat.role === "spectator") {
            gestionnaireRooms.attacherSpectatorSocket(normalizedRoomId, clientId, socket.id);
            socket.join(normalizedRoomId);
            socket.data.roomId   = normalizedRoomId;
            socket.data.clientId = clientId;
            socket.data.role     = "spectator";

            const vue = sanitizeRoomForBroadcast(resultat.room);
            const ackPayload = {
                ok: true,
                role: "spectator",
                room: vue,
                you: sanitizeSelfSpectator(resultat.spectator, { includeToken: !resultat.reconnected }),
                reconnected: Boolean(resultat.reconnected),
                spectatorCount: vue.spectatorCount,
                state: resultat.room.gameState || null,
                turnDeadlineAt: resultat.room.status === "playing" ? (resultat.room.turnDeadlineAt || null) : null,
                turnDurationMs: resultat.room.status === "playing" ? (resultat.room.turnDurationMs || TURN_DURATION_MS) : null
            };
            callback(ackPayload);
            io.to(normalizedRoomId).emit("SPECTATOR_COUNT_UPDATE", {
                roomId: normalizedRoomId,
                spectatorCount: vue.spectatorCount,
                room: vue
            });
            return;
        }

        gestionnaireRooms.attacherSocket(normalizedRoomId, clientId, socket.id);
        socket.join(normalizedRoomId);
        socket.data.roomId   = normalizedRoomId;
        socket.data.clientId = clientId;
        socket.data.role     = "player";

        const vue = sanitizeRoomForBroadcast(resultat.room);
        const ackPayload = {
            ok: true,
            role: "player",
            room: vue,
            you: sanitizeSelfPlayer(resultat.player, { includeToken: !resultat.reconnected }),
            reconnected: resultat.reconnected
        };
        if (resultat.reconnected && resultat.room.status === "playing") {
            ackPayload.state = resultat.room.gameState;
        }
        callback(ackPayload);

        if (resultat.reconnected) {
            io.to(normalizedRoomId).emit("RECONNECTED", vue);
        } else {
            io.to(normalizedRoomId).emit("PLAYER_JOINED", vue);
        }
    });

    socket.on("ROOM_RECONNECT", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId, playerToken } = payload || {};
        if (!roomId || !clientId || !playerToken) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
            return;
        }
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId) || typeof playerToken !== "string" || playerToken.length > 200) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }

        const verifiedCreator = verifyCreatorProof(payload && payload.creatorProof);
        const resultat = handleRoomReconnect({
            gestionnaireRooms,
            roomId,
            clientId,
            socketId: socket.id,
            playerToken,
            skinSelection: sanitizeSkinSelection(payload && payload.skinId, payload && payload.skinFlag, { isCreator: verifiedCreator }),
            creatorProof: payload && payload.creatorProof,
            emitSocket: (eventName, eventPayload) => socket.emit(eventName, eventPayload),
            emitRoom: (targetRoomId, eventName, eventPayload) => socket.to(targetRoomId).emit(eventName, eventPayload)
        });

        if (!resultat.ok) {
            if (callback) callback(resultat);
            return;
        }

        socket.join(roomId);
        socket.data.roomId   = roomId;
        socket.data.clientId = clientId;
        socket.data.role     = resultat.role || "player";

        if (callback) callback(resultat);
    });

    socket.on("ROOM_RESYNC", (payload, callback) => {
        const { roomId, clientId, playerToken } = payload || {};
        if (!roomId || !clientId) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
            return;
        }
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }
        const resultat = handleRoomResyncRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            playerToken
        });
        if (resultat.ok) {
            socket.join(roomId);
            socket.data.roomId = roomId;
            socket.data.clientId = clientId;
            socket.data.role = resultat.role || "player";
        }
        if (callback) callback(resultat);
    });

    socket.on("ROOM_LEAVE", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId } = payload || {};
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }
        const liveRoom = gestionnaireRooms.getRoom(roomId);
        if (liveRoom && isSpectatorClient(liveRoom, clientId, socket)) {
            const specLeave = gestionnaireRooms.leaveSpectator(roomId, clientId);
            if (!specLeave.ok) {
                if (callback) callback(specLeave);
                return;
            }
            socket.leave(roomId);
            socket.data.roomId = null;
            socket.data.clientId = null;
            socket.data.role = null;
            const vue = sanitizeRoomForBroadcast(specLeave.room);
            io.to(roomId).emit("SPECTATOR_COUNT_UPDATE", {
                roomId,
                spectatorCount: vue.spectatorCount,
                room: vue
            });
            if (callback) callback({ ok: true, role: "spectator" });
            return;
        }
        const resultat = handleRoomLeaveRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });
        if (resultat.ok) {
            socket.leave(roomId);
            socket.data.roomId = null;
            socket.data.clientId = null;
            socket.data.role = null;
        }
        if (callback) callback(resultat);
    });

    socket.on("GAME_START", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId } = payload || {};
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }
        const resultat = handleGameStartRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            roomLocks,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });
        if (callback) callback(resultat);
    });

    socket.on("GAME_CHAT_MESSAGE", (payload, callback) => {
        const { roomId, clientId } = payload || {};
        if (!roomId || !clientId) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
            return;
        }
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }

        const room = gestionnaireRooms.getRoom(roomId);
        if (!room) {
            if (callback) callback({ ok: false, error: "ROOM_NOT_FOUND" });
            return;
        }
        if (isSpectatorClient(room, clientId, socket)) {
            if (callback) callback({ ok: false, error: "SPECTATOR_NOT_ALLOWED" });
            return;
        }
        const player = getPlayerInRoom(room, clientId);
        if (!player) {
            if (callback) callback({ ok: false, error: "PLAYER_NOT_IN_ROOM" });
            return;
        }
        if (!verifySocketSession({ room, clientId, player, socket })) {
            if (callback) callback({ ok: false, error: "UNAUTHORIZED" });
            return;
        }
        if (!player.connected) {
            if (callback) callback({ ok: false, error: "PLAYER_DISCONNECTED" });
            return;
        }
        if (room.status !== "playing") {
            if (callback) callback({ ok: false, error: "GAME_NOT_STARTED" });
            return;
        }

        const text = nettoyerTexteChat(payload.text);
        if (!text) {
            if (callback) callback({ ok: false, error: "EMPTY_MESSAGE" });
            return;
        }

        const now = Date.now();
        const previousMessageAt = chatMessageTimestamps.get(socket);
        if (previousMessageAt !== undefined && now - previousMessageAt < CHAT_COOLDOWN_MS) {
            if (callback) callback({ ok: false, error: "CHAT_RATE_LIMITED" });
            return;
        }
        chatMessageTimestamps.set(socket, now);

        const message = {
            roomId: room.roomId,
            senderName: String(player.name || "Joueur").slice(0, 20),
            senderColor: player.color,
            senderIsCreator: Boolean(player.isCreator),
            text: text,
            timestamp: new Date(now).toISOString()
        };
        io.to(room.roomId).emit("GAME_CHAT_MESSAGE", message);
        if (callback) callback({ ok: true });
    });

    socket.on("GAME_ROLL_REQUEST", (payload, callback) => {
        const { roomId, clientId } = payload || {};
        if (!roomId || !clientId) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
            return;
        }
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }

        const resultat = handleGameRollRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            randomIntFn: defaultRandomInt,
            roomLocks,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });

        if (callback) callback(resultat.ok ? {
            ok: true,
            roomId: resultat.roomId,
            seq: resultat.seq,
            lastAction: resultat.lastAction,
            state: resultat.state,
            events: resultat.events,
            diceValue: resultat.diceValue,
            playerColor: resultat.playerColor,
            turnDeadlineAt: resultat.turnDeadlineAt,
            turnDurationMs: resultat.turnDurationMs
        } : { ok: false, error: resultat.error });
    });

    socket.on("GAME_MOVE_REQUEST", (payload, callback) => {
        const { roomId, clientId, tokenIndex, targetPosition } = payload || {};
        if (!roomId || !clientId || !Number.isInteger(tokenIndex) || !Number.isInteger(targetPosition)) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
            return;
        }
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId) || !isValidPawnIndex(tokenIndex)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }

        const resultat = handleGameMoveRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            tokenIndex,
            targetPosition,
            roomLocks,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });

        if (callback) callback(resultat.ok ? {
            ok: true,
            roomId: resultat.roomId,
            seq: resultat.seq,
            lastAction: resultat.lastAction,
            state: resultat.state,
            events: resultat.events,
            playerColor: resultat.playerColor,
            tokenIndex: resultat.tokenIndex,
            targetPosition: resultat.targetPosition,
            turnDeadlineAt: resultat.turnDeadlineAt,
            turnDurationMs: resultat.turnDurationMs
        } : { ok: false, error: resultat.error });
    });

    socket.on("GAME_REMATCH_REQUEST", (payload, callback) => {
        const { roomId, clientId } = payload || {};
        if (!roomId || !clientId) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
            return;
        }
        if (!isValidRoomCode(roomId) || !isValidClientId(clientId)) {
            if (callback) callback({ ok: false, error: "INVALID_INPUT" });
            return;
        }

        const resultat = handleGameRematchRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            roomLocks,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });

        if (callback) callback(resultat.ok ? {
            ok: true,
            reset: resultat.reset,
            rematch: resultat.rematch
        } : { ok: false, error: resultat.error });
    });

    socket.on("GAME_EMOTE", (payload, callback) => {
        const { roomId, clientId, emoteId } = payload || {};
        const resultat = handleGameEmoteRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            emoteId,
            socket,
            rateLimiter: emoteRateLimiter,
            now: Date.now(),
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });
        if (callback) callback(resultat.ok ? { ok: true } : { ok: false, error: resultat.error });
    });

    socket.on("disconnect", () => {
        scheduleOnlineCountBroadcast();
        if (removeFromRankedQueueBySocket(socket.id)) {
            emitRankedQueueStatuses(Date.now());
        }
        const { roomId, clientId, role } = socket.data || {};
        if (!roomId || !clientId) return;

        expirerRoomsAttente();
        const liveRoom = gestionnaireRooms.getRoom(roomId);
        if (liveRoom && (role === "spectator" || gestionnaireRooms.isSpectator(liveRoom, clientId))) {
            const disc = gestionnaireRooms.markSpectatorDisconnected(roomId, clientId);
            if (disc.ok) {
                const vue = sanitizeRoomForBroadcast(disc.room);
                io.to(roomId).emit("SPECTATOR_COUNT_UPDATE", {
                    roomId,
                    spectatorCount: vue.spectatorCount,
                    room: vue
                });
            }
            return;
        }
        handlePlayerDisconnect({
            gestionnaireRooms,
            roomId,
            clientId,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });
    });
});

if (require.main === module) {
    // Initialise PostgreSQL sans jamais bloquer le démarrage HTTP
    db.initDatabase().catch(() => {});
    httpServer.listen(PORT, "0.0.0.0", () => {
        console.log("LUDO — serveur de rooms démarré sur le port " + PORT);
    });
}

module.exports = {
    httpServer,
    io,
    db,
    defaultRandomInt,
    sanitizeRoomForBroadcast,
    handleGameStartRequest,
    handleGameRematchRequest,
    handleCreatorVerify,
    verifyCreatorCode,
    signCreatorProof,
    verifyCreatorProof,
    leaderboardStore,
    rankedQueue,
    findBestRankedMatch,
    settleRankedRoom,
    handleRoomLeaveRequest,
    handleGameRollRequest,
    handleGameMoveRequest,
    handlePlayerDisconnect,
    handleRoomReconnect,
    handleRoomResyncRequest,
    nettoyerTexteChat,
    expirerRoomsAttente,
    versVueClient,
    versVueClientPartie,
    TURN_DURATION_MS,
    MAX_RANKED_TIMEOUTS,
    CHAT_MAX_LENGTH,
    CHAT_COOLDOWN_MS,
    scheduleTurnTimer,
    clearTurnTimer,
    handleTurnTimeout,
    createRateLimiter,
    checkChatRateLimit,
    handleGameEmoteRequest,
    emoteRateLimiter,
    ALLOWED_EMOTE_IDS,
    EMOTE_COOLDOWN_MS,
    ONLINE_COUNT_THROTTLE_MS,
    isValidRoomCode,
    isValidClientId,
    isValidColor,
    isValidPawnIndex,
    isValidCountry,
    profilePutLimiter,
    profilePutIpLimiter
};
