"use strict";

/**
 * Module de connexion PostgreSQL (Neon / Supabase / Render) via DATABASE_URL.
 * - Si DATABASE_URL est absent ou injoignable : fallback automatique propre vers JSON local.
 * - Aucun secret en dur : lit uniquement process.env.DATABASE_URL.
 */

const SCHEMA_STATEMENTS = Object.freeze([
    `CREATE TABLE IF NOT EXISTS players (
        player_id TEXT PRIMARY KEY,
        pseudo TEXT NOT NULL,
        bio TEXT DEFAULT '',
        country TEXT DEFAULT '',
        skin_id TEXT DEFAULT 'classic',
        banner_id TEXT DEFAULT 'ivory',
        avatar_url TEXT DEFAULT '',
        banner_url TEXT DEFAULT '',
        elo INTEGER NOT NULL DEFAULT 1000,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        matches INTEGER NOT NULL DEFAULT 0,
        streak INTEGER NOT NULL DEFAULT 0,
        best_streak INTEGER NOT NULL DEFAULT 0,
        is_creator BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS ranked_matches (
        match_id TEXT PRIMARY KEY,
        winner_player_id TEXT,
        loser_player_id TEXT,
        winner_delta INTEGER NOT NULL,
        loser_delta INTEGER NOT NULL,
        winner_elo_after INTEGER NOT NULL,
        loser_elo_after INTEGER NOT NULL,
        played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_players_elo ON players (elo DESC)`
]);

let pool = null;
let postgresActive = false;
let initPromise = null;
let shutdownHooksRegistered = false;

function isLocalHostname(connectionString) {
    try {
        const parsed = new URL(connectionString);
        const host = (parsed.hostname || "").toLowerCase();
        return host === "localhost" || host === "127.0.0.1" || host === "::1";
    } catch (_) {
        return false;
    }
}

function buildPoolConfig(connectionString) {
    if (typeof connectionString !== "string" || !connectionString.trim()) {
        return null;
    }
    const cleanUrl = connectionString.trim();
    const isLocal = isLocalHostname(cleanUrl);
    return {
        connectionString: cleanUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
        max: 5,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000
    };
}

function registerShutdownHooks() {
    if (shutdownHooksRegistered) return;
    shutdownHooksRegistered = true;
    const handleSignal = () => {
        closeDatabase().catch(() => {});
    };
    process.once("SIGTERM", handleSignal);
    process.once("SIGINT", handleSignal);
}

async function applySchema(pgPool) {
    const client = await pgPool.connect();
    try {
        for (const sql of SCHEMA_STATEMENTS) {
            await client.query(sql);
        }
    } finally {
        client.release();
    }
}

/**
 * Initialise PostgreSQL si DATABASE_URL est défini.
 * Ne lève jamais d'erreur bloquante : log clair + fallback JSON local.
 */
async function initDatabase(options = {}) {
    if (initPromise && !options.force) return initPromise;

    initPromise = (async () => {
        const rawUrl = options.connectionString !== undefined
            ? options.connectionString
            : process.env.DATABASE_URL;
        const poolConfig = buildPoolConfig(rawUrl);

        if (!poolConfig) {
            postgresActive = false;
            pool = null;
            return { enabled: false, mode: "local-json", reason: "DATABASE_URL_NOT_SET" };
        }

        let createdPool = null;
        try {
            const { Pool } = options.pgModule || require("pg");
            createdPool = new Pool(poolConfig);
            createdPool.on("error", (err) => {
                console.error("LUDO — erreur pool PostgreSQL :", err && err.message ? err.message : "inconnue");
            });
            await applySchema(createdPool);
            pool = createdPool;
            postgresActive = true;
            registerShutdownHooks();
            console.log("LUDO — PostgreSQL connecté (schéma players & ranked_matches prêt).");
            return { enabled: true, mode: "postgres" };
        } catch (err) {
            postgresActive = false;
            pool = null;
            if (createdPool && typeof createdPool.end === "function") {
                try { await createdPool.end(); } catch (_) {}
            }
            console.warn(
                "LUDO — PostgreSQL indisponible, bascule vers JSON local :",
                err && err.message ? err.message : "erreur de connexion"
            );
            return { enabled: false, mode: "local-json", reason: "CONNECTION_FAILED" };
        }
    })();

    return initPromise;
}

function isPostgresEnabled() {
    return Boolean(postgresActive && pool);
}

function getPool() {
    return postgresActive ? pool : null;
}

function getDbStatus() {
    return isPostgresEnabled() ? "postgres" : "local-json";
}

async function query(text, params) {
    if (!isPostgresEnabled()) {
        throw new Error("POSTGRES_NOT_ENABLED");
    }
    return pool.query(text, params);
}

async function withTransaction(fn) {
    if (!isPostgresEnabled()) {
        throw new Error("POSTGRES_NOT_ENABLED");
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
    } catch (err) {
        try { await client.query("ROLLBACK"); } catch (_) {}
        throw err;
    } finally {
        client.release();
    }
}

async function closeDatabase() {
    const activePool = pool;
    pool = null;
    postgresActive = false;
    initPromise = null;
    if (activePool && typeof activePool.end === "function") {
        await activePool.end();
    }
}

module.exports = {
    SCHEMA_STATEMENTS,
    buildPoolConfig,
    isLocalHostname,
    initDatabase,
    isPostgresEnabled,
    getPool,
    getDbStatus,
    query,
    withTransaction,
    closeDatabase
};
