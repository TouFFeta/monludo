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
const crypto = require("crypto");
const express = require("express");
const { Server } = require("socket.io");
const { creerGestionnaireDeRooms } = require("./roomManager");
const { sanitizeSkinSelection } = require("./shared/skins.js");
const Game = require("./shared/game.js");
const { PLAYER_ORDER } = require("./shared/constants.js");

const PORT = process.env.PORT || 3001;

const app = express();
app.get("/health", (req, res) => res.status(200).json({ ok: true, service: "ludo-server" }));
app.use(express.static(__dirname));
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

function defaultRandomInt(min, max) {
    return crypto.randomInt(min, max);
}

function getActivePlayerOrder(state) {
    return Array.isArray(state.activePlayers) ? state.activePlayers : PLAYER_ORDER;
}

function sanitizeRoomForBroadcast(room) {
    return {
        roomId: room.roomId,
        status: room.status,
        players: room.players.map(p => {
            const skin = sanitizeSkinSelection(p.skinId, p.skinFlag);
            return {
                color: p.color,
                name: p.name,
                connected: p.connected,
                isHost: p.clientId === room.hostClientId,
                skinId: skin.skinId,
                skinFlag: skin.skinFlag
            };
        }),
        createdAt: room.createdAt
    };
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
        connected: player.connected
    };
    if (includeToken && player.playerToken) {
        view.playerToken = player.playerToken;
    }
    return view;
}

function verifySocketSession({ room, clientId, player, socket }) {
    if (!socket) return true;
    if (typeof socket.id !== "string" || !socket.id) return false;
    if (!socket.data || socket.data.roomId !== room.roomId || socket.data.clientId !== clientId) {
        return false;
    }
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
        .slice(0, 200);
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

const roomExpiryInterval = setInterval(expirerRoomsAttente, 15 * 1000);
if (typeof roomExpiryInterval.unref === "function") roomExpiryInterval.unref();

function handleGameRollRequest({
    gestionnaireRooms,
    roomId,
    clientId,
    socket = null,
    randomIntFn = defaultRandomInt,
    emitRoom = null,
    roomLocks = new Map()
}) {
    const room = gestionnaireRooms.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };

    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "PLAYER_NOT_IN_ROOM" };
    if (!verifySocketSession({ room, clientId, player, socket })) {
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
    if (!player.connected) return { ok: false, error: "PLAYER_DISCONNECTED" };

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
        const payload = {
            roomId: room.roomId,
            state: result.state,
            events: result.events,
            diceValue: diceValue,
            playerColor: activeColor
        };

        if (typeof emitRoom === "function") {
            emitRoom(room.roomId, "GAME_ROLL_RESULT", payload);
        }

        return { ok: true, roomId: room.roomId, state: result.state, events: result.events, diceValue: diceValue, playerColor: activeColor };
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
    roomLocks = new Map()
}) {
    const room = gestionnaireRooms.getRoom(roomId);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };

    const player = getPlayerInRoom(room, clientId);
    if (!player) return { ok: false, error: "PLAYER_NOT_IN_ROOM" };
    if (!verifySocketSession({ room, clientId, player, socket })) {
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
    if (!player.connected) return { ok: false, error: "PLAYER_DISCONNECTED" };

    const activeColor = activePlayers[room.gameState.currentPlayerIndex];
    if (player.color !== activeColor) {
        return { ok: false, error: "NOT_ACTIVE_PLAYER" };
    }
    if (!Number.isInteger(room.gameState.diceValue)
        || room.gameState.diceValue < 1 || room.gameState.diceValue > 6
        || room.gameState.diceRolled !== true) {
        return { ok: false, error: "NO_PENDING_ROLL" };
    }
    if (!Number.isInteger(tokenIndex) || tokenIndex < 0 || tokenIndex > 3) {
        return { ok: false, error: "TOKEN_NOT_FOUND" };
    }
    if (!Number.isInteger(targetPosition)) {
        return { ok: false, error: "INVALID_TARGET" };
    }

    roomLocks.set(roomId, true);
    try {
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
        const payload = {
            roomId: room.roomId,
            state: result.state,
            events: result.events,
            playerColor: player.color,
            tokenIndex: tokenIndex,
            targetPosition: targetPosition
        };

        if (typeof emitRoom === "function") {
            emitRoom(room.roomId, "GAME_MOVE_RESULT", payload);
        }

        return {
            ok: true,
            roomId: room.roomId,
            state: result.state,
            events: result.events,
            playerColor: player.color,
            tokenIndex: tokenIndex,
            targetPosition: targetPosition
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

        const vue = sanitizeRoomForBroadcast(resultat.room);
        const payloadPartie = versVueClientPartie(resultat.room);
        if (typeof emitRoom === "function") {
            emitRoom(resultat.room.roomId, "GAME_STARTED", payloadPartie);
        }

        return {
            ok: true,
            room: vue,
            state: resultat.state,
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

    const resultat = gestionnaireRooms.leaveRoom(roomId, clientId);
    if (!resultat.ok) return resultat;

    if (typeof emitRoom === "function") {
        emitRoom(roomId, "PLAYER_LEFT", sanitizeRoomForBroadcast(resultat.room));
    }
    return { ok: true };
}

function handleRoomReconnect({
    gestionnaireRooms,
    roomId,
    clientId,
    socketId,
    playerToken,
    skinSelection,
    emitSocket = null,
    emitRoom = null
}) {
    if (!roomId || !clientId || !socketId) {
        return { ok: false, error: "MISSING_FIELDS" };
    }

    const skin = skinSelection
        ? sanitizeSkinSelection(skinSelection.skinId, skinSelection.skinFlag)
        : null;
    const resultat = gestionnaireRooms.reconnectPlayer(roomId, clientId, socketId, playerToken, skin);
    if (!resultat.ok) return { ok: false, error: resultat.error };

    const { room, player } = resultat;
    const vue = sanitizeRoomForBroadcast(room);
    const resyncPayload = {
        roomId: room.roomId,
        status: room.status,
        room: vue,
        you: sanitizeSelfPlayer(player),
        state: room.gameState,
        currentPlayerIndex: room.gameState ? room.gameState.currentPlayerIndex : null,
        diceRolled: room.gameState ? Boolean(room.gameState.diceRolled) : false,
        diceValue: room.gameState ? room.gameState.diceValue : null
    };

    if (typeof emitSocket === "function") {
        emitSocket("STATE_RESYNC_AFTER_RECONNECT", resyncPayload);
    }

    if (typeof emitRoom === "function") {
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

    return { ok: true, ...resyncPayload };
}

function versVueClientPartie(room) {
    const vue = sanitizeRoomForBroadcast(room);
    return {
        room: vue,
        state: room.gameState,
        players: vue.players
    };
}

io.on("connection", (socket) => {

    socket.on("ROOM_CREATE", (payload, callback) => {
        expirerRoomsAttente();
        const clientId = payload && payload.clientId;
        const name = payload && payload.name;
        if (!clientId) return callback({ ok: false, error: "CLIENT_ID_REQUIRED" });

        const skin = sanitizeSkinSelection(payload && payload.skinId, payload && payload.skinFlag);
        const resultat = gestionnaireRooms.createRoom(clientId, name, skin);
        gestionnaireRooms.attacherSocket(resultat.room.roomId, clientId, socket.id);

        socket.join(resultat.room.roomId);
        socket.data.roomId   = resultat.room.roomId;
        socket.data.clientId = clientId;

        const vue = sanitizeRoomForBroadcast(resultat.room);
        callback({ ok: true, room: vue, you: sanitizeSelfPlayer(resultat.player, { includeToken: true }) });
        io.to(resultat.room.roomId).emit("ROOM_CREATED", vue);
    });

    socket.on("ROOM_LIST", (_payload, callback) => {
        expirerRoomsAttente();
        if (callback) callback({ ok: true, rooms: gestionnaireRooms.listWaitingRooms() });
    });

    socket.on("ROOM_JOIN", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId, name, playerToken } = payload || {};
        if (!roomId || !clientId) return callback({ ok: false, error: "MISSING_FIELDS" });

        const skin = sanitizeSkinSelection(payload && payload.skinId, payload && payload.skinFlag);
        const resultat = gestionnaireRooms.joinRoom(roomId, clientId, name, playerToken, skin);
        if (!resultat.ok) return callback(resultat);

        gestionnaireRooms.attacherSocket(roomId, clientId, socket.id);
        socket.join(roomId);
        socket.data.roomId   = roomId;
        socket.data.clientId = clientId;

        const vue = sanitizeRoomForBroadcast(resultat.room);
        const ackPayload = {
            ok: true,
            room: vue,
            you: sanitizeSelfPlayer(resultat.player, { includeToken: !resultat.reconnected }),
            reconnected: resultat.reconnected
        };
        if (resultat.reconnected && resultat.room.status === "playing") {
            ackPayload.state = resultat.room.gameState;
        }
        callback(ackPayload);

        if (resultat.reconnected) {
            io.to(roomId).emit("RECONNECTED", vue);
        } else {
            io.to(roomId).emit("PLAYER_JOINED", vue);
        }
    });

    socket.on("ROOM_RECONNECT", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId, playerToken } = payload || {};
        if (!roomId || !clientId || !playerToken) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
            return;
        }

        const resultat = handleRoomReconnect({
            gestionnaireRooms,
            roomId,
            clientId,
            socketId: socket.id,
            playerToken,
            skinSelection: sanitizeSkinSelection(payload && payload.skinId, payload && payload.skinFlag),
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

        if (callback) callback(resultat);
    });

    socket.on("ROOM_LEAVE", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId } = payload || {};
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
        }
        if (callback) callback(resultat);
    });

    socket.on("GAME_START", (payload, callback) => {
        expirerRoomsAttente();
        const { roomId, clientId } = payload || {};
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

        const room = gestionnaireRooms.getRoom(roomId);
        if (!room) {
            if (callback) callback({ ok: false, error: "ROOM_NOT_FOUND" });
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

        const resultat = handleGameRollRequest({
            gestionnaireRooms,
            roomId,
            clientId,
            socket,
            randomIntFn: defaultRandomInt,
            roomLocks,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });

        if (callback) callback(resultat.ok ? { ok: true, roomId: resultat.roomId, state: resultat.state, events: resultat.events, diceValue: resultat.diceValue, playerColor: resultat.playerColor } : { ok: false, error: resultat.error });
    });

    socket.on("GAME_MOVE_REQUEST", (payload, callback) => {
        const { roomId, clientId, tokenIndex, targetPosition } = payload || {};
        if (!roomId || !clientId || !Number.isInteger(tokenIndex) || !Number.isInteger(targetPosition)) {
            if (callback) callback({ ok: false, error: "MISSING_FIELDS" });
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
            state: resultat.state,
            events: resultat.events,
            playerColor: resultat.playerColor,
            tokenIndex: resultat.tokenIndex,
            targetPosition: resultat.targetPosition
        } : { ok: false, error: resultat.error });
    });

    socket.on("disconnect", () => {
        const { roomId, clientId } = socket.data || {};
        if (!roomId || !clientId) return;

        expirerRoomsAttente();
        handlePlayerDisconnect({
            gestionnaireRooms,
            roomId,
            clientId,
            emitRoom: (targetRoomId, eventName, eventPayload) => io.to(targetRoomId).emit(eventName, eventPayload)
        });
    });
});

if (require.main === module) {
    httpServer.listen(PORT, () => {
        console.log("LUDO — serveur de rooms démarré sur le port " + PORT);
    });
}

module.exports = {
    httpServer,
    io,
    defaultRandomInt,
    sanitizeRoomForBroadcast,
    handleGameStartRequest,
    handleRoomLeaveRequest,
    handleGameRollRequest,
    handleGameMoveRequest,
    handlePlayerDisconnect,
    handleRoomReconnect,
    nettoyerTexteChat,
    expirerRoomsAttente,
    versVueClient,
    versVueClientPartie
};
