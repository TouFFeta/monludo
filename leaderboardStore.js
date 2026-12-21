"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const defaultDb = require("./db");
const { sanitizeSkinSelection } = require("./shared/skins.js");

const DEFAULT_ELO = 1000;
const ELO_K = 32;
const DEFAULT_LEADERBOARD_PATH = path.join(__dirname, "ranked-leaderboard.json");

const MAX_AVATAR_BYTES = 120 * 1024;
const MAX_BANNER_BYTES = 220 * 1024;
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const ALLOWED_BANNERS = new Set(["ivory", "frost", "gold", "forest", "founder"]);
const FORBIDDEN_PROFILE_FIELDS = Object.freeze([
    "elo",
    "wins",
    "losses",
    "matches",
    "streak",
    "bestStreak",
    "best_streak"
]);

const TIER_LEVELS = Object.freeze([
    Object.freeze({ name: "Bronze",  minElo: 0,    maxElo: 949,  slug: "bronze" }),
    Object.freeze({ name: "Argent",  minElo: 950,  maxElo: 1049, slug: "silver" }),
    Object.freeze({ name: "Or",      minElo: 1050, maxElo: 1149, slug: "gold" }),
    Object.freeze({ name: "Platine", minElo: 1150, maxElo: 1249, slug: "platinum" }),
    Object.freeze({ name: "Diamant", minElo: 1250, maxElo: 1399, slug: "diamond" }),
    Object.freeze({ name: "Maître",  minElo: 1400, maxElo: Infinity, slug: "master" })
]);

function getTier(elo) {
    const safeElo = Number.isFinite(elo) ? Math.round(elo) : DEFAULT_ELO;
    for (let i = TIER_LEVELS.length - 1; i >= 0; i--) {
        if (safeElo >= TIER_LEVELS[i].minElo) {
            return TIER_LEVELS[i].name;
        }
    }
    return TIER_LEVELS[0].name;
}

function getTierIndex(elo) {
    const safeElo = Number.isFinite(elo) ? Math.round(elo) : DEFAULT_ELO;
    for (let i = TIER_LEVELS.length - 1; i >= 0; i--) {
        if (safeElo >= TIER_LEVELS[i].minElo) return i;
    }
    return 0;
}

function calculateEloDelta(eloA, eloB, scoreA, k = ELO_K) {
    const a = Number.isFinite(eloA) ? eloA : DEFAULT_ELO;
    const b = Number.isFinite(eloB) ? eloB : DEFAULT_ELO;
    const expectedA = 1 / (1 + Math.pow(10, (b - a) / 400));
    return Math.round(k * (scoreA - expectedA));
}

function derivePlayerId(playerToken) {
    if (typeof playerToken !== "string" || !playerToken.trim()) return null;
    return "p_" + crypto.createHash("sha256").update("monludo-ranked-id-v1:" + playerToken.trim(), "utf8").digest("hex").slice(0, 32);
}

function sanitizePseudo(value) {
    const cleaned = String(value || "")
        .replace(/[\u0000-\u001F\u007F<>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 20);
    return cleaned || "Joueur";
}

function sanitizeBio(value) {
    if (typeof value !== "string") return "";
    return value
        .replace(/[\u0000-\u001F\u007F<>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
}

function sanitizeCountry(value) {
    const code = typeof value === "string" ? value.trim().toUpperCase() : "BF";
    if (/^[A-Z]{2}$/.test(code) || code === "OTHER") return code;
    return "BF";
}

function sanitizeBannerId(value, isCreator = false) {
    const raw = typeof value === "string" ? value.trim().toLowerCase() : "ivory";
    if (!ALLOWED_BANNERS.has(raw)) return "ivory";
    if (raw === "founder" && !isCreator) return "ivory";
    return raw;
}

function validateImageDataUrl(value, maxBytes, fieldName) {
    if (value === undefined || value === null || value === "") {
        return { ok: true, value: "" };
    }
    if (typeof value !== "string") {
        return { ok: false, error: "INVALID_" + fieldName.toUpperCase() };
    }
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: "" };
    if (!SAFE_IMAGE_DATA_URL_RE.test(trimmed)) {
        return { ok: false, error: "INVALID_" + fieldName.toUpperCase() + "_FORMAT" };
    }
    if (Buffer.byteLength(trimmed, "utf8") > maxBytes) {
        return { ok: false, error: fieldName.toUpperCase() + "_TOO_LARGE" };
    }
    return { ok: true, value: trimmed };
}

/**
 * Validation stricte des champs modifiables via PUT /api/profile.
 * Interdit formellement l'injection d'Elo/statistiques ou d'isCreator sans preuve vérifiée.
 */
function validateProfileInput(body, options = {}) {
    const verifiedCreator = Boolean(options.verifiedCreator);
    const strictForbidden = options.strictForbidden !== false;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return { ok: false, error: "INVALID_BODY" };
    }

    if (strictForbidden) {
        for (const key of FORBIDDEN_PROFILE_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(body, key)) {
                return { ok: false, error: "FORBIDDEN_FIELD", field: key };
            }
        }
        if (body.isCreator === true && !verifiedCreator) {
            return { ok: false, error: "CREATOR_PROOF_REQUIRED" };
        }
    }

    const avatarCheck = validateImageDataUrl(body.avatarUrl, MAX_AVATAR_BYTES, "avatar_url");
    if (!avatarCheck.ok) return avatarCheck;

    const bannerCheck = validateImageDataUrl(body.bannerUrl, MAX_BANNER_BYTES, "banner_url");
    if (!bannerCheck.ok) return bannerCheck;

    const skin = sanitizeSkinSelection(body.skinId, body.skinFlag, { isCreator: verifiedCreator });
    const rawCountry = typeof body.country === "string" ? body.country.trim().toUpperCase() : "BF";
    if (rawCountry && !/^[A-Z]{2}$/.test(rawCountry) && rawCountry !== "OTHER") {
        return { ok: false, error: "INVALID_COUNTRY" };
    }

    return {
        ok: true,
        profile: {
            pseudo: sanitizePseudo(body.pseudo),
            bio: sanitizeBio(body.bio),
            country: rawCountry || "BF",
            skinId: skin.skinId,
            bannerId: sanitizeBannerId(body.bannerId, verifiedCreator),
            avatarUrl: avatarCheck.value,
            bannerUrl: bannerCheck.value,
            isCreator: verifiedCreator
        }
    };
}

function normalizeRecord(raw) {
    if (!raw || typeof raw !== "object") {
        return {
            pseudo: "Joueur",
            bio: "",
            country: "BF",
            skinId: "classic",
            bannerId: "ivory",
            avatarUrl: "",
            bannerUrl: "",
            elo: DEFAULT_ELO,
            wins: 0,
            losses: 0,
            matches: 0,
            streak: 0,
            bestStreak: 0,
            isCreator: false,
            updatedAt: new Date().toISOString()
        };
    }
    const wins = Number.isInteger(raw.wins) && raw.wins >= 0 ? raw.wins : 0;
    const losses = Number.isInteger(raw.losses) && raw.losses >= 0 ? raw.losses : 0;
    const matches = Number.isInteger(raw.matches) && raw.matches >= 0 ? raw.matches : wins + losses;
    const elo = Number.isFinite(raw.elo) ? Math.max(100, Math.round(raw.elo)) : DEFAULT_ELO;
    const streak = Number.isInteger(raw.streak) ? raw.streak : 0;
    const bestStreak = Number.isInteger(raw.bestStreak) && raw.bestStreak >= 0 ? raw.bestStreak : Math.max(0, streak);
    const isCreator = Boolean(raw.isCreator);
    const skin = sanitizeSkinSelection(raw.skinId, null, { isCreator });
    const avatarOk = validateImageDataUrl(raw.avatarUrl, MAX_AVATAR_BYTES, "avatar_url");
    const bannerOk = validateImageDataUrl(raw.bannerUrl, MAX_BANNER_BYTES, "banner_url");
    return {
        pseudo: sanitizePseudo(raw.pseudo),
        bio: sanitizeBio(raw.bio),
        country: sanitizeCountry(raw.country),
        skinId: skin.skinId,
        bannerId: sanitizeBannerId(raw.bannerId, isCreator),
        avatarUrl: avatarOk.ok ? avatarOk.value : "",
        bannerUrl: bannerOk.ok ? bannerOk.value : "",
        elo,
        wins,
        losses,
        matches,
        streak,
        bestStreak,
        isCreator,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString()
    };
}

function rowToRecord(row) {
    return {
        pseudo: sanitizePseudo(row.pseudo),
        bio: sanitizeBio(row.bio),
        country: sanitizeCountry(row.country),
        skinId: row.skin_id || "classic",
        bannerId: row.banner_id || "ivory",
        avatarUrl: row.avatar_url || "",
        bannerUrl: row.banner_url || "",
        elo: Number.isFinite(Number(row.elo)) ? Math.max(100, Math.round(Number(row.elo))) : DEFAULT_ELO,
        wins: Number(row.wins) || 0,
        losses: Number(row.losses) || 0,
        matches: Number(row.matches) || 0,
        streak: Number(row.streak) || 0,
        bestStreak: Number(row.best_streak) || 0,
        isCreator: Boolean(row.is_creator),
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString()
    };
}

function toPublicEntry(record, rank) {
    return {
        rank,
        pseudo: record.pseudo,
        country: record.country,
        elo: record.elo,
        tier: getTier(record.elo),
        wins: record.wins,
        losses: record.losses,
        streak: record.streak,
        isCreator: Boolean(record.isCreator)
    };
}

function toProfileResponse(record, rank = null) {
    return {
        rank,
        pseudo: record.pseudo,
        bio: record.bio || "",
        country: record.country || "BF",
        skinId: record.skinId || "classic",
        bannerId: record.bannerId || "ivory",
        avatarUrl: record.avatarUrl || "",
        bannerUrl: record.bannerUrl || "",
        elo: record.elo,
        tier: getTier(record.elo),
        wins: record.wins,
        losses: record.losses,
        matches: record.matches,
        streak: record.streak,
        bestStreak: record.bestStreak,
        isCreator: Boolean(record.isCreator),
        updatedAt: record.updatedAt
    };
}

/**
 * Store hybride découplé :
 * - Utilise PostgreSQL (players + ranked_matches) via requêtes paramétrées si db.isPostgresEnabled().
 * - Bascule automatiquement et de façon transparente vers ranked-leaderboard.json sinon.
 */
function createLeaderboardStore(options = {}) {
    const filePath = options.filePath || DEFAULT_LEADERBOARD_PATH;
    const kFactor = Number.isFinite(options.kFactor) ? options.kFactor : ELO_K;
    const persist = options.persist !== false;
    const db = options.db || (options.persist === false ? null : defaultDb);

    const players = new Map();
    const settledMatchIds = new Set();

    function usePostgres() {
        return Boolean(db && typeof db.isPostgresEnabled === "function" && db.isPostgresEnabled());
    }

    function load() {
        if (!persist) return;
        try {
            if (!fs.existsSync(filePath)) return;
            const rawText = fs.readFileSync(filePath, "utf8");
            if (!rawText.trim()) return;
            const parsed = JSON.parse(rawText);
            const entries = parsed && typeof parsed === "object" && parsed.players && typeof parsed.players === "object"
                ? parsed.players
                : {};
            Object.entries(entries).forEach(([playerId, record]) => {
                if (typeof playerId === "string" && playerId.length > 0) {
                    players.set(playerId, normalizeRecord(record));
                }
            });
            if (Array.isArray(parsed && parsed.settledMatchIds)) {
                parsed.settledMatchIds.slice(-500).forEach(id => {
                    if (typeof id === "string" && id) settledMatchIds.add(id);
                });
            }
        } catch (err) {
            console.error("LUDO — impossible de charger ranked-leaderboard.json :", err.message);
        }
    }

    function saveAtomic() {
        if (!persist) return;
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const tmpPath = filePath + ".tmp." + process.pid + "." + Date.now() + "." + crypto.randomBytes(3).toString("hex");
        const serialized = JSON.stringify({
            version: 2,
            updatedAt: new Date().toISOString(),
            players: Object.fromEntries(players.entries()),
            settledMatchIds: Array.from(settledMatchIds).slice(-500)
        }, null, 2);
        fs.writeFileSync(tmpPath, serialized, "utf8");
        fs.renameSync(tmpPath, filePath);
    }

    function ensurePlayer(playerId, meta = {}) {
        let record = players.get(playerId);
        if (!record) {
            record = normalizeRecord({
                pseudo: meta.pseudo,
                country: meta.country,
                elo: DEFAULT_ELO,
                isCreator: Boolean(meta.isCreator)
            });
            players.set(playerId, record);
        } else {
            if (typeof meta.pseudo === "string" && meta.pseudo.trim()) {
                record.pseudo = sanitizePseudo(meta.pseudo);
            }
            if (typeof meta.country === "string" && meta.country.trim()) {
                record.country = sanitizeCountry(meta.country);
            }
            if (typeof meta.isCreator === "boolean") {
                record.isCreator = meta.isCreator;
            }
        }
        return record;
    }

    function getSortedEntries() {
        return Array.from(players.entries()).sort((a, b) => {
            const recA = a[1];
            const recB = b[1];
            if (recB.elo !== recA.elo) return recB.elo - recA.elo;
            if (recB.wins !== recA.wins) return recB.wins - recA.wins;
            if (recA.matches !== recB.matches) return recA.matches - recB.matches;
            return recA.pseudo.localeCompare(recB.pseudo, "fr");
        });
    }

    function getPlayerPublicSummary(playerToken, meta = {}) {
        const playerId = derivePlayerId(playerToken);
        const existing = playerId ? players.get(playerId) : null;
        if (!existing) {
            return {
                rank: null,
                pseudo: sanitizePseudo(meta.pseudo),
                country: sanitizeCountry(meta.country),
                elo: DEFAULT_ELO,
                tier: getTier(DEFAULT_ELO),
                wins: 0,
                losses: 0,
                matches: 0,
                streak: 0,
                bestStreak: 0,
                isCreator: Boolean(meta.isCreator)
            };
        }
        const sorted = getSortedEntries();
        const idx = sorted.findIndex(([id]) => id === playerId);
        return {
            rank: idx >= 0 ? idx + 1 : null,
            pseudo: existing.pseudo,
            country: existing.country,
            elo: existing.elo,
            tier: getTier(existing.elo),
            wins: existing.wins,
            losses: existing.losses,
            matches: existing.matches,
            streak: existing.streak,
            bestStreak: existing.bestStreak,
            isCreator: Boolean(existing.isCreator)
        };
    }

    function getPublicLeaderboard(limit = 50) {
        const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 50)));
        return getSortedEntries()
            .slice(0, safeLimit)
            .map(([, record], index) => toPublicEntry(record, index + 1));
    }

    function recordMatchResult({ matchId = null, winnerId, loserId, winnerMeta = {}, loserMeta = {} }) {
        if (!winnerId || !loserId || winnerId === loserId) {
            throw new Error("INVALID_RANKED_MATCH_PLAYERS");
        }
        if (matchId && settledMatchIds.has(matchId)) {
            return { ok: false, skipped: true };
        }
        const winner = ensurePlayer(winnerId, winnerMeta);
        const loser = ensurePlayer(loserId, loserMeta);

        const oldWinnerElo = winner.elo;
        const oldLoserElo = loser.elo;
        const oldWinnerTierIdx = getTierIndex(oldWinnerElo);

        const winnerDelta = calculateEloDelta(oldWinnerElo, oldLoserElo, 1, kFactor);
        const loserDelta = calculateEloDelta(oldLoserElo, oldWinnerElo, 0, kFactor);

        const newWinnerElo = Math.max(100, oldWinnerElo + winnerDelta);
        const newLoserElo = Math.max(100, oldLoserElo + loserDelta);
        const nowIso = new Date().toISOString();

        winner.elo = newWinnerElo;
        winner.wins += 1;
        winner.matches += 1;
        winner.streak = Math.max(0, winner.streak) + 1;
        winner.bestStreak = Math.max(winner.bestStreak, winner.streak);
        winner.updatedAt = nowIso;

        loser.elo = newLoserElo;
        loser.losses += 1;
        loser.matches += 1;
        loser.streak = Math.min(0, loser.streak) - 1;
        loser.updatedAt = nowIso;

        if (matchId) settledMatchIds.add(matchId);
        saveAtomic();

        return {
            winner: {
                oldElo: oldWinnerElo,
                newElo: newWinnerElo,
                delta: newWinnerElo - oldWinnerElo,
                tier: getTier(newWinnerElo),
                promoted: getTierIndex(newWinnerElo) > oldWinnerTierIdx
            },
            loser: {
                oldElo: oldLoserElo,
                newElo: newLoserElo,
                delta: newLoserElo - oldLoserElo,
                tier: getTier(newLoserElo),
                promoted: false
            }
        };
    }

    async function getPublicLeaderboardAsync(limit = 50) {
        const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 50)));
        if (!usePostgres()) {
            return getPublicLeaderboard(safeLimit);
        }
        const res = await db.query(
            `SELECT pseudo, country, elo, wins, losses, streak, is_creator
             FROM players
             ORDER BY elo DESC, wins DESC, matches ASC, pseudo ASC
             LIMIT $1`,
            [safeLimit]
        );
        return res.rows.map((row, idx) => toPublicEntry(rowToRecord(row), idx + 1));
    }

    async function getPlayerPublicSummaryAsync(playerToken, meta = {}) {
        if (!usePostgres()) {
            return getPlayerPublicSummary(playerToken, meta);
        }
        const playerId = derivePlayerId(playerToken);
        if (!playerId) {
            return getPlayerPublicSummary("", meta);
        }
        const res = await db.query(
            `SELECT player_id, pseudo, country, elo, wins, losses, matches, streak, best_streak, is_creator
             FROM players
             WHERE player_id = $1`,
            [playerId]
        );
        if (res.rowCount === 0) {
            return getPlayerPublicSummary("", meta);
        }
        const rec = rowToRecord(res.rows[0]);
        const rankRes = await db.query(
            `SELECT COUNT(*)::int + 1 AS rank
             FROM players
             WHERE elo > $1 OR (elo = $1 AND wins > $2)`,
            [rec.elo, rec.wins]
        );
        const rank = rankRes.rows[0] ? Number(rankRes.rows[0].rank) : null;
        return {
            rank,
            pseudo: rec.pseudo,
            country: rec.country,
            elo: rec.elo,
            tier: getTier(rec.elo),
            wins: rec.wins,
            losses: rec.losses,
            matches: rec.matches,
            streak: rec.streak,
            bestStreak: rec.bestStreak,
            isCreator: rec.isCreator
        };
    }

    async function getPlayerProfileAsync(playerId) {
        if (!playerId) return null;
        if (!usePostgres()) {
            const existing = players.get(playerId);
            if (!existing) return null;
            const sorted = getSortedEntries();
            const idx = sorted.findIndex(([id]) => id === playerId);
            return toProfileResponse(existing, idx >= 0 ? idx + 1 : null);
        }
        const res = await db.query(
            `SELECT pseudo, bio, country, skin_id, banner_id, avatar_url, banner_url,
                    elo, wins, losses, matches, streak, best_streak, is_creator, updated_at
             FROM players
             WHERE player_id = $1`,
            [playerId]
        );
        if (res.rowCount === 0) return null;
        const rec = rowToRecord(res.rows[0]);
        const rankRes = await db.query(
            `SELECT COUNT(*)::int + 1 AS rank
             FROM players
             WHERE elo > $1 OR (elo = $1 AND wins > $2)`,
            [rec.elo, rec.wins]
        );
        return toProfileResponse(rec, rankRes.rows[0] ? Number(rankRes.rows[0].rank) : null);
    }

    async function savePlayerProfileAsync(playerId, validatedProfile) {
        if (!playerId || !validatedProfile) {
            throw new Error("INVALID_PROFILE_SAVE");
        }
        const nowIso = new Date().toISOString();
        if (!usePostgres()) {
            const existing = players.get(playerId) || normalizeRecord({
                pseudo: validatedProfile.pseudo,
                country: validatedProfile.country,
                elo: DEFAULT_ELO
            });
            existing.pseudo = validatedProfile.pseudo;
            existing.bio = validatedProfile.bio;
            existing.country = validatedProfile.country;
            existing.skinId = validatedProfile.skinId;
            existing.bannerId = validatedProfile.bannerId;
            existing.avatarUrl = validatedProfile.avatarUrl;
            existing.bannerUrl = validatedProfile.bannerUrl;
            if (validatedProfile.isCreator === true) {
                existing.isCreator = true;
            }
            existing.updatedAt = nowIso;
            players.set(playerId, existing);
            saveAtomic();
            const sorted = getSortedEntries();
            const idx = sorted.findIndex(([id]) => id === playerId);
            return toProfileResponse(existing, idx >= 0 ? idx + 1 : null);
        }

        const res = await db.query(
            `INSERT INTO players (
                player_id, pseudo, bio, country, skin_id, banner_id, avatar_url, banner_url, is_creator, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
             ON CONFLICT (player_id) DO UPDATE SET
                pseudo = EXCLUDED.pseudo,
                bio = EXCLUDED.bio,
                country = EXCLUDED.country,
                skin_id = EXCLUDED.skin_id,
                banner_id = EXCLUDED.banner_id,
                avatar_url = EXCLUDED.avatar_url,
                banner_url = EXCLUDED.banner_url,
                is_creator = CASE WHEN EXCLUDED.is_creator THEN TRUE ELSE players.is_creator END,
                updated_at = NOW()
             RETURNING pseudo, bio, country, skin_id, banner_id, avatar_url, banner_url,
                       elo, wins, losses, matches, streak, best_streak, is_creator, updated_at`,
            [
                playerId,
                validatedProfile.pseudo,
                validatedProfile.bio,
                validatedProfile.country,
                validatedProfile.skinId,
                validatedProfile.bannerId,
                validatedProfile.avatarUrl,
                validatedProfile.bannerUrl,
                Boolean(validatedProfile.isCreator)
            ]
        );
        const savedRec = rowToRecord(res.rows[0]);
        const rankRes = await db.query(
            `SELECT COUNT(*)::int + 1 AS rank
             FROM players
             WHERE elo > $1 OR (elo = $1 AND wins > $2)`,
            [savedRec.elo, savedRec.wins]
        );
        return toProfileResponse(savedRec, rankRes.rows[0] ? Number(rankRes.rows[0].rank) : null);
    }

    async function recordMatchResultAsync({ matchId, winnerId, loserId, winnerMeta = {}, loserMeta = {} }) {
        if (!winnerId || !loserId || winnerId === loserId) {
            throw new Error("INVALID_RANKED_MATCH_PLAYERS");
        }
        if (!usePostgres()) {
            return recordMatchResult({ matchId, winnerId, loserId, winnerMeta, loserMeta });
        }

        const effectiveMatchId = matchId || ("rk-" + Date.now() + "-" + crypto.randomBytes(6).toString("hex"));
        const pgPool = db.getPool();
        const client = await pgPool.connect();
        try {
            await client.query("BEGIN");

            // Crée les deux joueurs si absents sans écraser leurs scores existants
            await client.query(
                `INSERT INTO players (player_id, pseudo, country, is_creator)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (player_id) DO NOTHING`,
                [winnerId, sanitizePseudo(winnerMeta.pseudo), sanitizeCountry(winnerMeta.country), Boolean(winnerMeta.isCreator)]
            );
            await client.query(
                `INSERT INTO players (player_id, pseudo, country, is_creator)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (player_id) DO NOTHING`,
                [loserId, sanitizePseudo(loserMeta.pseudo), sanitizeCountry(loserMeta.country), Boolean(loserMeta.isCreator)]
            );

            // Verrou déterministe par ordre alphabétique pour éviter tout deadlock
            const locked = await client.query(
                `SELECT player_id, pseudo, country, elo, wins, losses, matches, streak, best_streak, is_creator
                 FROM players
                 WHERE player_id IN ($1, $2)
                 ORDER BY player_id ASC
                 FOR UPDATE`,
                [winnerId, loserId]
            );
            const rowW = locked.rows.find(r => r.player_id === winnerId);
            const rowL = locked.rows.find(r => r.player_id === loserId);
            if (!rowW || !rowL) {
                throw new Error("PLAYER_ROWS_MISSING");
            }

            const oldWinnerElo = Number(rowW.elo) || DEFAULT_ELO;
            const oldLoserElo = Number(rowL.elo) || DEFAULT_ELO;
            const oldWinnerTierIdx = getTierIndex(oldWinnerElo);

            const winnerDeltaRaw = calculateEloDelta(oldWinnerElo, oldLoserElo, 1, kFactor);
            const loserDeltaRaw = calculateEloDelta(oldLoserElo, oldWinnerElo, 0, kFactor);
            const newWinnerElo = Math.max(100, oldWinnerElo + winnerDeltaRaw);
            const newLoserElo = Math.max(100, oldLoserElo + loserDeltaRaw);
            const winnerDelta = newWinnerElo - oldWinnerElo;
            const loserDelta = newLoserElo - oldLoserElo;

            // Insertion idempotente : empêche tout double calcul Elo même sous forte concurrence
            const matchInsert = await client.query(
                `INSERT INTO ranked_matches (
                    match_id, winner_player_id, loser_player_id,
                    winner_delta, loser_delta, winner_elo_after, loser_elo_after
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (match_id) DO NOTHING
                 RETURNING match_id`,
                [effectiveMatchId, winnerId, loserId, winnerDelta, loserDelta, newWinnerElo, newLoserElo]
            );
            if (matchInsert.rowCount === 0) {
                await client.query("ROLLBACK");
                return { ok: false, skipped: true };
            }

            const newWinnerStreak = Math.max(0, Number(rowW.streak) || 0) + 1;
            const newWinnerBestStreak = Math.max(Number(rowW.best_streak) || 0, newWinnerStreak);
            const newLoserStreak = Math.min(0, Number(rowL.streak) || 0) - 1;

            await client.query(
                `UPDATE players
                 SET pseudo = $2,
                     country = $3,
                     elo = $4,
                     wins = $5,
                     matches = $6,
                     streak = $7,
                     best_streak = $8,
                     is_creator = CASE WHEN $9 THEN TRUE ELSE is_creator END,
                     updated_at = NOW()
                 WHERE player_id = $1`,
                [
                    winnerId,
                    sanitizePseudo(winnerMeta.pseudo || rowW.pseudo),
                    sanitizeCountry(winnerMeta.country || rowW.country),
                    newWinnerElo,
                    (Number(rowW.wins) || 0) + 1,
                    (Number(rowW.matches) || 0) + 1,
                    newWinnerStreak,
                    newWinnerBestStreak,
                    Boolean(winnerMeta.isCreator)
                ]
            );
            await client.query(
                `UPDATE players
                 SET pseudo = $2,
                     country = $3,
                     elo = $4,
                     losses = $5,
                     matches = $6,
                     streak = $7,
                     is_creator = CASE WHEN $8 THEN TRUE ELSE is_creator END,
                     updated_at = NOW()
                 WHERE player_id = $1`,
                [
                    loserId,
                    sanitizePseudo(loserMeta.pseudo || rowL.pseudo),
                    sanitizeCountry(loserMeta.country || rowL.country),
                    newLoserElo,
                    (Number(rowL.losses) || 0) + 1,
                    (Number(rowL.matches) || 0) + 1,
                    newLoserStreak,
                    Boolean(loserMeta.isCreator)
                ]
            );

            await client.query("COMMIT");

            return {
                winner: {
                    oldElo: oldWinnerElo,
                    newElo: newWinnerElo,
                    delta: winnerDelta,
                    tier: getTier(newWinnerElo),
                    promoted: getTierIndex(newWinnerElo) > oldWinnerTierIdx
                },
                loser: {
                    oldElo: oldLoserElo,
                    newElo: newLoserElo,
                    delta: loserDelta,
                    tier: getTier(newLoserElo),
                    promoted: false
                }
            };
        } catch (err) {
            try { await client.query("ROLLBACK"); } catch (_) {}
            throw err;
        } finally {
            client.release();
        }
    }

    load();

    return {
        filePath,
        getTier,
        getTierIndex,
        calculateEloDelta,
        derivePlayerId,
        isPostgresEnabled: usePostgres,
        getPlayer: (playerId) => (playerId ? players.get(playerId) || null : null),
        ensurePlayer,
        getPlayerPublicSummary,
        getPlayerPublicSummaryAsync,
        getPublicLeaderboard,
        getPublicLeaderboardAsync,
        getPlayerProfileAsync,
        savePlayerProfileAsync,
        recordMatchResult,
        recordMatchResultAsync,
        saveAtomic
    };
}

module.exports = {
    createLeaderboardStore,
    validateProfileInput,
    DEFAULT_ELO,
    ELO_K,
    MAX_AVATAR_BYTES,
    MAX_BANNER_BYTES,
    TIER_LEVELS,
    getTier,
    getTierIndex,
    calculateEloDelta,
    derivePlayerId,
    sanitizePseudo,
    sanitizeBio,
    sanitizeCountry,
    sanitizeBannerId
};
