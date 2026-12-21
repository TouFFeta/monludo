"use strict";

const crypto = require("crypto");
const { createInitialState } = require("./shared/state.js");
const { sanitizeSkinSelection } = require("./shared/skins.js");

/* ============================================================
   LUDO — GESTIONNAIRE DE ROOMS (logique pure, sans réseau)
   ------------------------------------------------------------
   Ce fichier ne connaît ni Socket.io, ni HTTP, ni WebSocket.
   Il ne fait qu'une chose : tenir à jour la liste des rooms et
   des joueurs qu'elles contiennent, avec des règles simples.

   Le but de cette séparation :
   - on peut tester cette logique avec Node tout seul, sans
     serveur, sans réseau, sans navigateur ;
   - demain, si on change de bibliothèque réseau (Socket.io,
     ws, autre chose), ce fichier ne bouge pas.

   Une room :
   {
       roomId:    "LUDO-A7K29",
       status:    "waiting" | "playing" | "finished",
       players:   [ { clientId, socketId, color, name, connected } ],
       gameState: null,          // rempli à l'étape suivante
       createdAt: 1737400000000
   }
   ============================================================ */

/* Les deux premières couleurs sont opposées, comme dans le mode local 1v1. */
const COLOR_ORDER = ["red", "blue", "green", "yellow"];

const MAX_PLAYERS_PER_ROOM = 4;
const ROOM_WAITING_TTL_MS = 5 * 60 * 1000;

/* Identifiants de room lisibles à voix haute : on retire les
   caractères ambigus (0/O, 1/I) pour éviter les erreurs de
   recopie quand quelqu'un partage le lien de sa partie. */
const ROOM_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_ID_LENGTH   = 5;

const ERRORS = {
    ROOM_NOT_FOUND:    "ROOM_NOT_FOUND",
    ROOM_FULL:         "ROOM_FULL",
    ROOM_NOT_JOINABLE: "ROOM_NOT_JOINABLE",
    PLAYER_NOT_FOUND:  "PLAYER_NOT_FOUND",
    NOT_ENOUGH_PLAYERS: "NOT_ENOUGH_PLAYERS",
    NOT_ROOM_HOST:     "NOT_ROOM_HOST",
    GAME_ALREADY_STARTED: "GAME_ALREADY_STARTED",
    GAME_NOT_FINISHED:    "GAME_NOT_FINISHED",
    PLAYER_DISCONNECTED:  "PLAYER_DISCONNECTED",
    INVALID_PLAYER_TOKEN: "INVALID_PLAYER_TOKEN",
    SPECTATOR_NOT_ALLOWED: "SPECTATOR_NOT_ALLOWED",
    INVALID_SERIES_CONFIG: "INVALID_SERIES_CONFIG"
};

function createSeriesState(enabled = false) {
    const isEnabled = Boolean(enabled);
    return {
        enabled: isEnabled,
        bestOf: isEnabled ? 3 : 1,
        targetWins: isEnabled ? 2 : 1,
        round: 1,
        wins: {},
        winnerColor: null,
        lastRecordedRound: 0
    };
}

function tokensEqual(expected, provided) {
    if (typeof expected !== "string" || typeof provided !== "string") return false;
    const bufA = Buffer.from(expected, "utf8");
    const bufB = Buffer.from(provided, "utf8");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function genererIdentifiantRoom(dejaUtilise) {
    let id;
    do {
        let suffixe = "";
        for (let i = 0; i < ROOM_ID_LENGTH; i++) {
            suffixe += ROOM_ID_ALPHABET[Math.floor(Math.random() * ROOM_ID_ALPHABET.length)];
        }
        id = "LUDO-" + suffixe;
    } while (dejaUtilise(id));
    return id;
}

/* Première couleur du cycle qu'aucun joueur connecté n'occupe encore. */
function couleurDisponible(room) {
    const prises = new Set(room.players.filter(p => p.connected).map(p => p.color));
    return COLOR_ORDER.find(c => !prises.has(c)) || null;
}

/* Fabrique un gestionnaire de rooms indépendant.
   Une instance = un espace mémoire isolé : pratique pour les
   tests (chaque test a son propre store) et pour le serveur
   réel (un seul store partagé par tous les joueurs connectés). */
function creerGestionnaireDeRooms(options) {
    const clock = options && typeof options.clock === "function" ? options.clock : Date.now;
    const rooms = new Map();

    function ok(room)          { return { ok: true, room: room }; }
    function fail(error)       { return { ok: false, error: error }; }

    function getRoom(roomId) {
        return rooms.get(roomId) || null;
    }

    function appliquerSkin(joueur, selection) {
        if (!selection || typeof selection !== "object"
            || (!Object.prototype.hasOwnProperty.call(selection, "skinId")
                && !Object.prototype.hasOwnProperty.call(selection, "skinFlag"))) {
            return;
        }
        Object.assign(joueur, sanitizeSkinSelection(selection.skinId, selection.skinFlag, { isCreator: Boolean(joueur.isCreator) }));
    }

    function ajouterJoueur(room, clientId, name, selection, isCreator = false) {
        const couleur = couleurDisponible(room);
        const verifiedCreator = Boolean(isCreator);
        const skin = sanitizeSkinSelection(selection && selection.skinId, selection && selection.skinFlag, { isCreator: verifiedCreator });
        const joueur = {
            clientId: clientId,
            socketId: null,       /* renseigné par la couche réseau au moment de la connexion */
            playerToken: crypto.randomBytes(24).toString("hex"),
            color:    couleur,
            name:     name || ("Joueur " + couleur),
            skinId: skin.skinId,
            skinFlag: skin.skinFlag,
            isCreator: verifiedCreator,
            connected: true
        };
        room.players.push(joueur);
        return joueur;
    }

    function touchRoom(room) {
        room.lastActivityAt = clock();
    }

    function expireWaitingRooms(now) {
        const currentTime = Number.isFinite(now) ? now : clock();
        const expiredRoomIds = [];
        rooms.forEach((room, roomId) => {
            if (room.status === "waiting"
                && currentTime - room.lastActivityAt >= ROOM_WAITING_TTL_MS) {
                rooms.delete(roomId);
                expiredRoomIds.push(roomId);
            }
        });
        return expiredRoomIds;
    }

    function listWaitingRooms() {
        return Array.from(rooms.values())
            .filter(room => !room.isRanked
                && room.status === "waiting"
                && room.players.filter(player => player.connected).length < MAX_PLAYERS_PER_ROOM)
            .map(room => {
                const host = room.players.find(player => player.clientId === room.hostClientId);
                return {
                    roomId: room.roomId,
                    hostName: host ? host.name : "Hôte",
                    playerCount: room.players.filter(player => player.connected).length,
                    maxPlayers: MAX_PLAYERS_PER_ROOM,
                    spectatorCount: Array.isArray(room.spectators) ? room.spectators.filter(s => s.connected).length : 0,
                    seriesBestOf: room.series && room.series.enabled ? 3 : 1
                };
            });
    }

    function getSpectatorCount(room) {
        if (!room || !Array.isArray(room.spectators)) return 0;
        return room.spectators.filter(s => s.connected).length;
    }

    function isSpectator(room, clientId) {
        if (!room || !clientId || !Array.isArray(room.spectators)) return false;
        return room.spectators.some(s => s.clientId === clientId);
    }

    function getSeriesSnapshot(room) {
        if (!room || !room.series || !room.series.enabled) return null;
        return {
            enabled: true,
            bestOf: room.series.bestOf || 3,
            targetWins: room.series.targetWins || 2,
            round: room.series.round || 1,
            wins: Object.assign({}, room.series.wins || {}),
            winnerColor: room.series.winnerColor || null
        };
    }

    /* Crée une room et y place directement son créateur. */
    function createRoom(hostClientId, hostName, skinSelection, isCreator = false, options = null) {
        const roomId = genererIdentifiantRoom(id => rooms.has(id));
        const createdAt = clock();
        const seriesEnabled = Boolean(options && (options.seriesEnabled === true || options.seriesBestOf === 3));
        const room = {
            roomId:    roomId,
            status:    "waiting",
            players:   [],
            spectators: [],
            series:    createSeriesState(seriesEnabled),
            gameState: null,
            createdAt: createdAt,
            lastActivityAt: createdAt,
            hostClientId: null,
            rematchReady: [],
            actionSeq: 0,
            lastAction: null
        };
        rooms.set(roomId, room);
        const joueur = ajouterJoueur(room, hostClientId, hostName, skinSelection, isCreator);
        room.hostClientId = hostClientId;
        return { ok: true, room: room, player: joueur };
    }

    function createRankedRoom(entryA, entryB) {
        const roomId = genererIdentifiantRoom(id => rooms.has(id));
        const createdAt = clock();
        const rankedMatchId = "rk-" + (typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : crypto.randomBytes(12).toString("hex"));
        const room = {
            roomId: roomId,
            status: "playing",
            isRanked: true,
            rankedMatchId: rankedMatchId,
            rankedSettled: false,
            players: [],
            spectators: [],
            series: createSeriesState(false),
            gameState: null,
            createdAt: createdAt,
            lastActivityAt: createdAt,
            hostClientId: entryA.clientId,
            rematchReady: [],
            actionSeq: 0,
            lastAction: null
        };
        rooms.set(roomId, room);

        const buildRankedPlayer = (entry, forcedColor) => {
            const verifiedCreator = Boolean(entry.isCreator);
            const skin = sanitizeSkinSelection(entry.skinId, entry.skinFlag, { isCreator: verifiedCreator });
            return {
                clientId: entry.clientId,
                socketId: entry.socketId || null,
                playerToken: crypto.randomBytes(24).toString("hex"),
                rankedPlayerId: entry.playerId || null,
                country: entry.country || "BF",
                elo: Number.isFinite(entry.elo) ? Math.round(entry.elo) : 1000,
                tier: entry.tier || "Argent",
                color: forcedColor,
                name: entry.pseudo || ("Joueur " + forcedColor),
                skinId: skin.skinId,
                skinFlag: skin.skinFlag,
                isCreator: verifiedCreator,
                connected: true,
                disconnectedAt: null
            };
        };

        const playerRed = buildRankedPlayer(entryA, "red");
        const playerBlue = buildRankedPlayer(entryB, "blue");
        room.players.push(playerRed, playerBlue);
        room.gameState = createInitialState(["red", "blue"]);
        return { ok: true, room: room, state: room.gameState, playerRed, playerBlue };
    }

    function joinAsSpectator(roomId, clientId, name, playerToken = null) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        if (!Array.isArray(room.spectators)) room.spectators = [];

        const existingSpectator = room.spectators.find(s => s.clientId === clientId);
        if (existingSpectator) {
            if (!tokensEqual(existingSpectator.playerToken, playerToken)) {
                return fail(ERRORS.INVALID_PLAYER_TOKEN);
            }
            existingSpectator.connected = true;
            if (name) existingSpectator.name = String(name).slice(0, 20);
            touchRoom(room);
            return { ok: true, room, spectator: existingSpectator, role: "spectator", reconnected: true };
        }

        const spectator = {
            clientId: clientId,
            socketId: null,
            playerToken: crypto.randomBytes(24).toString("hex"),
            name: (typeof name === "string" && name.trim()) ? name.trim().slice(0, 20) : "Spectateur",
            role: "spectator",
            connected: true,
            joinedAt: clock()
        };
        room.spectators.push(spectator);
        touchRoom(room);
        return { ok: true, room, spectator, role: "spectator", reconnected: false };
    }

    function leaveSpectator(roomId, clientId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        if (!Array.isArray(room.spectators)) return fail(ERRORS.PLAYER_NOT_FOUND);
        const index = room.spectators.findIndex(s => s.clientId === clientId);
        if (index === -1) return fail(ERRORS.PLAYER_NOT_FOUND);
        room.spectators.splice(index, 1);
        touchRoom(room);
        return ok(room);
    }

    function markSpectatorDisconnected(roomId, clientId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        if (!Array.isArray(room.spectators)) return fail(ERRORS.PLAYER_NOT_FOUND);
        const spectator = room.spectators.find(s => s.clientId === clientId);
        if (!spectator) return fail(ERRORS.PLAYER_NOT_FOUND);
        spectator.connected = false;
        spectator.socketId = null;
        touchRoom(room);
        return { ok: true, room, spectator };
    }

    function attacherSpectatorSocket(roomId, clientId, socketId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        if (!Array.isArray(room.spectators)) return fail(ERRORS.PLAYER_NOT_FOUND);
        const spectator = room.spectators.find(s => s.clientId === clientId);
        if (!spectator) return fail(ERRORS.PLAYER_NOT_FOUND);
        spectator.socketId = socketId;
        touchRoom(room);
        return ok(room);
    }

    function setSeriesConfig(roomId, clientId, enabled) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        if (isSpectator(room, clientId)) return fail(ERRORS.SPECTATOR_NOT_ALLOWED);
        if (room.isRanked) return fail(ERRORS.INVALID_SERIES_CONFIG);
        if (room.status !== "waiting") return fail(ERRORS.GAME_ALREADY_STARTED);
        if (room.hostClientId !== clientId) return fail(ERRORS.NOT_ROOM_HOST);
        room.series = createSeriesState(Boolean(enabled));
        touchRoom(room);
        return { ok: true, room, series: getSeriesSnapshot(room) };
    }

    function recordSeriesWin(room, winnerColor) {
        if (!room || !room.series || !room.series.enabled || !winnerColor) return null;
        if (room.series.lastRecordedRound === room.series.round) {
            return getSeriesSnapshot(room);
        }
        if (!room.series.wins || typeof room.series.wins !== "object") room.series.wins = {};
        const nextWins = (Number(room.series.wins[winnerColor]) || 0) + 1;
        room.series.wins[winnerColor] = nextWins;
        room.series.lastRecordedRound = room.series.round;
        if (nextWins >= (room.series.targetWins || 2)) {
            room.series.winnerColor = winnerColor;
        }
        return getSeriesSnapshot(room);
    }

    /* Un second joueur (ou plus) rejoint une room existante. */
    function joinRoom(roomId, clientId, name, playerToken = null, skinSelection = null, isCreator = false, options = null) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);

        /* Demande explicite du mode spectateur (?room=CODE&watch=1). */
        if (options && options.watch === true) {
            const existingPlayer = room.players.find(p => p.clientId === clientId);
            if (existingPlayer) {
                if (!tokensEqual(existingPlayer.playerToken, playerToken)) {
                    return fail(ERRORS.INVALID_PLAYER_TOKEN);
                }
                existingPlayer.connected = true;
                touchRoom(room);
                return { ok: true, room: room, player: existingPlayer, role: "player", reconnected: true };
            }
            return joinAsSpectator(roomId, clientId, name, playerToken);
        }

        /* Un joueur qui revient (même clientId) ne doit jamais être
           dupliqué : c'est une reconnexion, pas une nouvelle entrée.
           Il doit prouver son identité avec son playerToken secret. */
        const dejaPresent = room.players.find(p => p.clientId === clientId);
        if (dejaPresent) {
            if (!tokensEqual(dejaPresent.playerToken, playerToken)) {
                return fail(ERRORS.INVALID_PLAYER_TOKEN);
            }
            dejaPresent.connected = true;
            if (isCreator) dejaPresent.isCreator = true;
            appliquerSkin(dejaPresent, skinSelection);
            touchRoom(room);
            return { ok: true, room: room, player: dejaPresent, role: "player", reconnected: true };
        }

        if (isSpectator(room, clientId)) {
            return joinAsSpectator(roomId, clientId, name, playerToken);
        }

        const allowSpectator = Boolean(options && options.allowSpectator === true);
        if (room.status !== "waiting") {
            if (allowSpectator) return joinAsSpectator(roomId, clientId, name, playerToken);
            return fail(ERRORS.ROOM_NOT_JOINABLE);
        }

        const placesPrises = room.players.filter(p => p.connected).length;
        if (placesPrises >= MAX_PLAYERS_PER_ROOM) {
            if (allowSpectator) return joinAsSpectator(roomId, clientId, name, playerToken);
            return fail(ERRORS.ROOM_FULL);
        }

        const joueur = ajouterJoueur(room, clientId, name, skinSelection, isCreator);
        touchRoom(room);
        return { ok: true, room: room, player: joueur, role: "player", reconnected: false };
    }

    /* Départ volontaire : le joueur est réellement retiré de la room. */
    function leaveRoom(roomId, clientId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);

        const index = room.players.findIndex(p => p.clientId === clientId);
        if (index === -1) return fail(ERRORS.PLAYER_NOT_FOUND);

        const wasHost = room.hostClientId === clientId;
        room.players.splice(index, 1);
        if (Array.isArray(room.rematchReady)) {
            room.rematchReady = room.rematchReady.filter(id => id !== clientId);
        }
        touchRoom(room);

        if (room.players.length > 0) {
            const connectedPlayers = room.players.filter(p => p.connected);
            if (wasHost) {
                room.hostClientId = connectedPlayers.length > 0 ? connectedPlayers[0].clientId : null;
            }
        } else {
            rooms.delete(roomId);
            return ok(room);
        }

        if (room.status === "waiting" && room.players.length === 0) rooms.delete(roomId);

        return ok(room);
    }

    function startGame(roomId, clientId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        if (isSpectator(room, clientId)) return fail(ERRORS.SPECTATOR_NOT_ALLOWED);
        if (room.status !== "waiting") return fail(ERRORS.GAME_ALREADY_STARTED);
        if (room.players.filter(p => p.connected).length < 2) return fail(ERRORS.NOT_ENOUGH_PLAYERS);
        if (room.players.length > MAX_PLAYERS_PER_ROOM) return fail(ERRORS.ROOM_FULL);
        if (room.hostClientId !== clientId) return fail(ERRORS.NOT_ROOM_HOST);
        if (room.gameState) return fail(ERRORS.GAME_ALREADY_STARTED);

        if (room.series && room.series.enabled) {
            room.series = createSeriesState(true);
        }
        const state = createInitialState(room.players.map(player => player.color));
        room.gameState = state;
        room.status = "playing";
        room.actionSeq = 0;
        room.lastAction = null;
        return { ok: true, room: room, state: state, player: room.players.find(p => p.clientId === clientId) };
    }

    /* Coupure réseau : on ne supprime PAS le joueur. On le marque
       seulement absent, pour qu'il puisse reprendre sa place plus
       tard avec reconnectPlayer(). C'est ici que vivra la vraie
       logique de reconnexion, écrite à l'étape suivante. */
    function markDisconnected(roomId, clientId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);

        const joueur = room.players.find(p => p.clientId === clientId);
        if (!joueur) return fail(ERRORS.PLAYER_NOT_FOUND);

        joueur.connected = false;
        joueur.socketId  = null;
        joueur.disconnectedAt = clock();
        if (Array.isArray(room.rematchReady)) {
            room.rematchReady = room.rematchReady.filter(id => id !== clientId);
        }
        touchRoom(room);
        return { ok: true, room: room, player: joueur };
    }

    function getRematchSnapshot(room) {
        if (!room) return null;
        const presentPlayers = room.players.filter(p => p.connected);
        const presentIds = new Set(presentPlayers.map(p => p.clientId));
        const readyIds = Array.isArray(room.rematchReady)
            ? room.rematchReady.filter(id => presentIds.has(id))
            : [];
        const readyColors = presentPlayers
            .filter(p => readyIds.includes(p.clientId))
            .map(p => p.color);
        return {
            roomId: room.roomId,
            readyCount: readyColors.length,
            totalCount: presentPlayers.length,
            readyColors: readyColors
        };
    }

    function requestRematch(roomId, clientId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        if (isSpectator(room, clientId)) return fail(ERRORS.SPECTATOR_NOT_ALLOWED);
        const joueur = room.players.find(p => p.clientId === clientId);
        if (!joueur) return fail(ERRORS.PLAYER_NOT_FOUND);
        if (!joueur.connected) return fail(ERRORS.PLAYER_DISCONNECTED);
        if (room.isRanked) return fail("RANKED_NO_REMATCH");
        if (room.status !== "playing" || !room.gameState || !room.gameState.winner) {
            return fail(ERRORS.GAME_NOT_FINISHED);
        }

        if (!Array.isArray(room.rematchReady)) room.rematchReady = [];
        if (!room.rematchReady.includes(clientId)) {
            room.rematchReady.push(clientId);
        }

        const presentPlayers = room.players.filter(p => p.connected);
        const presentIds = new Set(presentPlayers.map(p => p.clientId));
        room.rematchReady = room.rematchReady.filter(id => presentIds.has(id));
        touchRoom(room);

        if (presentPlayers.length >= 2 && room.rematchReady.length >= presentPlayers.length) {
            let newSeriesStarted = false;
            if (room.series && room.series.enabled) {
                if (room.series.winnerColor) {
                    room.series = createSeriesState(true);
                    newSeriesStarted = true;
                } else {
                    room.series.round = (room.series.round || 1) + 1;
                    room.series.lastRecordedRound = 0;
                }
            }
            const state = createInitialState(presentPlayers.map(p => p.color));
            room.gameState = state;
            room.status = "playing";
            room.rematchReady = [];
            room.actionSeq = 0;
            room.lastAction = null;
            return {
                ok: true,
                reset: true,
                newSeriesStarted,
                room: room,
                state: state,
                series: getSeriesSnapshot(room),
                rematch: {
                    roomId: room.roomId,
                    readyCount: 0,
                    totalCount: presentPlayers.length,
                    readyColors: []
                }
            };
        }

        return {
            ok: true,
            reset: false,
            room: room,
            series: getSeriesSnapshot(room),
            rematch: getRematchSnapshot(room)
        };
    }

    /* Reprise de connexion : même clientId, nouveau socketId, vérifié par playerToken. */
    function reconnectPlayer(roomId, clientId, newSocketId, playerToken = null, skinSelection = null, isCreator = false) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);

        const joueur = room.players.find(p => p.clientId === clientId);
        if (joueur) {
            if (!tokensEqual(joueur.playerToken, playerToken)) {
                return fail(ERRORS.INVALID_PLAYER_TOKEN);
            }
            joueur.connected = true;
            joueur.socketId  = newSocketId;
            joueur.disconnectedAt = null;
            if (isCreator) joueur.isCreator = true;
            appliquerSkin(joueur, skinSelection);
            touchRoom(room);
            return { ok: true, room: room, player: joueur, role: "player" };
        }

        if (Array.isArray(room.spectators)) {
            const spectator = room.spectators.find(s => s.clientId === clientId);
            if (spectator) {
                if (!tokensEqual(spectator.playerToken, playerToken)) {
                    return fail(ERRORS.INVALID_PLAYER_TOKEN);
                }
                spectator.connected = true;
                spectator.socketId = newSocketId;
                touchRoom(room);
                return { ok: true, room: room, spectator: spectator, role: "spectator" };
            }
        }

        return fail(ERRORS.PLAYER_NOT_FOUND);
    }

    function setPlayerCreator(roomId, clientId, value) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        const joueur = room.players.find(p => p.clientId === clientId);
        if (!joueur) return fail(ERRORS.PLAYER_NOT_FOUND);
        joueur.isCreator = Boolean(value);
        touchRoom(room);
        return { ok: true, room: room, player: joueur };
    }

    function attacherSocket(roomId, clientId, socketId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);
        const joueur = room.players.find(p => p.clientId === clientId);
        if (!joueur) return fail(ERRORS.PLAYER_NOT_FOUND);
        joueur.socketId = socketId;
        touchRoom(room);
        return ok(room);
    }

    function toutesLesRooms() {
        return Array.from(rooms.values());
    }

    return {
        createRoom, createRankedRoom, joinRoom, leaveRoom, startGame,
        joinAsSpectator, leaveSpectator, markSpectatorDisconnected, attacherSpectatorSocket,
        getSpectatorCount, isSpectator,
        setSeriesConfig, recordSeriesWin, getSeriesSnapshot,
        markDisconnected, reconnectPlayer, attacherSocket, setPlayerCreator,
        getRematchSnapshot, requestRematch,
        getRoom, toutesLesRooms, listWaitingRooms, expireWaitingRooms,
        ERRORS
    };
}

module.exports = {
    creerGestionnaireDeRooms,
    COLOR_ORDER,
    MAX_PLAYERS_PER_ROOM,
    ROOM_WAITING_TTL_MS,
    ERRORS,
    createSeriesState
};
