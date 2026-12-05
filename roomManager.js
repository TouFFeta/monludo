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
    INVALID_PLAYER_TOKEN: "INVALID_PLAYER_TOKEN"
};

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
        Object.assign(joueur, sanitizeSkinSelection(selection.skinId, selection.skinFlag));
    }

    function ajouterJoueur(room, clientId, name, selection) {
        const couleur = couleurDisponible(room);
        const skin = sanitizeSkinSelection(selection && selection.skinId, selection && selection.skinFlag);
        const joueur = {
            clientId: clientId,
            socketId: null,       /* renseigné par la couche réseau au moment de la connexion */
            playerToken: crypto.randomBytes(24).toString("hex"),
            color:    couleur,
            name:     name || ("Joueur " + couleur),
            skinId: skin.skinId,
            skinFlag: skin.skinFlag,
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
            .filter(room => room.status === "waiting"
                && room.players.filter(player => player.connected).length < MAX_PLAYERS_PER_ROOM)
            .map(room => {
                const host = room.players.find(player => player.clientId === room.hostClientId);
                return {
                    roomId: room.roomId,
                    hostName: host ? host.name : "Hôte",
                    playerCount: room.players.filter(player => player.connected).length,
                    maxPlayers: MAX_PLAYERS_PER_ROOM
                };
            });
    }

    /* Crée une room et y place directement son créateur. */
    function createRoom(hostClientId, hostName, skinSelection) {
        const roomId = genererIdentifiantRoom(id => rooms.has(id));
        const createdAt = clock();
        const room = {
            roomId:    roomId,
            status:    "waiting",
            players:   [],
            gameState: null,
            createdAt: createdAt,
            lastActivityAt: createdAt,
            hostClientId: null
        };
        rooms.set(roomId, room);
        const joueur = ajouterJoueur(room, hostClientId, hostName, skinSelection);
        room.hostClientId = hostClientId;
        return { ok: true, room: room, player: joueur };
    }

    /* Un second joueur (ou plus) rejoint une room existante. */
    function joinRoom(roomId, clientId, name, playerToken = null, skinSelection = null) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);

        /* Un joueur qui revient (même clientId) ne doit jamais être
           dupliqué : c'est une reconnexion, pas une nouvelle entrée.
           Il doit prouver son identité avec son playerToken secret. */
        const dejaPresent = room.players.find(p => p.clientId === clientId);
        if (dejaPresent) {
            if (!tokensEqual(dejaPresent.playerToken, playerToken)) {
                return fail(ERRORS.INVALID_PLAYER_TOKEN);
            }
            dejaPresent.connected = true;
            appliquerSkin(dejaPresent, skinSelection);
            touchRoom(room);
            return { ok: true, room: room, player: dejaPresent, reconnected: true };
        }

        if (room.status !== "waiting") return fail(ERRORS.ROOM_NOT_JOINABLE);

        const placesPrises = room.players.filter(p => p.connected).length;
        if (placesPrises >= MAX_PLAYERS_PER_ROOM) return fail(ERRORS.ROOM_FULL);

        const joueur = ajouterJoueur(room, clientId, name, skinSelection);
        touchRoom(room);
        return { ok: true, room: room, player: joueur, reconnected: false };
    }

    /* Départ volontaire : le joueur est réellement retiré de la room. */
    function leaveRoom(roomId, clientId) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);

        const index = room.players.findIndex(p => p.clientId === clientId);
        if (index === -1) return fail(ERRORS.PLAYER_NOT_FOUND);

        const wasHost = room.hostClientId === clientId;
        room.players.splice(index, 1);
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
        if (room.status !== "waiting") return fail(ERRORS.GAME_ALREADY_STARTED);
        if (room.players.length < 2) return fail(ERRORS.NOT_ENOUGH_PLAYERS);
        if (room.players.length > MAX_PLAYERS_PER_ROOM) return fail(ERRORS.ROOM_FULL);
        if (room.hostClientId !== clientId) return fail(ERRORS.NOT_ROOM_HOST);
        if (room.gameState) return fail(ERRORS.GAME_ALREADY_STARTED);

        const state = createInitialState(room.players.map(player => player.color));
        room.gameState = state;
        room.status = "playing";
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
        touchRoom(room);
        return { ok: true, room: room, player: joueur };
    }

    /* Reprise de connexion : même clientId, nouveau socketId, vérifié par playerToken. */
    function reconnectPlayer(roomId, clientId, newSocketId, playerToken = null, skinSelection = null) {
        const room = getRoom(roomId);
        if (!room) return fail(ERRORS.ROOM_NOT_FOUND);

        const joueur = room.players.find(p => p.clientId === clientId);
        if (!joueur) return fail(ERRORS.PLAYER_NOT_FOUND);

        if (!tokensEqual(joueur.playerToken, playerToken)) {
            return fail(ERRORS.INVALID_PLAYER_TOKEN);
        }

        joueur.connected = true;
        joueur.socketId  = newSocketId;
        appliquerSkin(joueur, skinSelection);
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
        createRoom, joinRoom, leaveRoom, startGame,
        markDisconnected, reconnectPlayer, attacherSocket,
        getRoom, toutesLesRooms, listWaitingRooms, expireWaitingRooms,
        ERRORS
    };
}

module.exports = {
    creerGestionnaireDeRooms,
    COLOR_ORDER,
    MAX_PLAYERS_PER_ROOM,
    ROOM_WAITING_TTL_MS,
    ERRORS
};
