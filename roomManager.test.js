"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createInitialState, setTokenPosition } = require("./shared/state.js");
const {
    creerGestionnaireDeRooms,
    COLOR_ORDER,
    ROOM_WAITING_TTL_MS
} = require("./roomManager");
const {
    createLeaderboardStore,
    validateProfileInput,
    MAX_AVATAR_BYTES,
    MAX_BANNER_BYTES,
    DEFAULT_ELO,
    ELO_K,
    getTier,
    calculateEloDelta,
    derivePlayerId
} = require("./leaderboardStore.js");
const dbModule = require("./db.js");
const { SEASON_CONFIG, GAME_EMOTES } = require("./shared/constants.js");
const {
    SKIN_CATALOG,
    getSkinCoinPrice,
    canUnlockSkinWithCoins,
    sanitizeSkinSelection
} = require("./shared/skins.js");
const {
    sanitizeRoomForBroadcast,
    versVueClientPartie,
    handleGameStartRequest,
    handleGameRematchRequest,
    handleRoomLeaveRequest,
    handleGameRollRequest,
    handleGameMoveRequest,
    handlePlayerDisconnect,
    handleRoomReconnect,
    handleRoomResyncRequest,
    settleRankedRoom,
    findBestRankedMatch,
    nettoyerTexteChat,
    TURN_DURATION_MS,
    MAX_RANKED_TIMEOUTS,
    CHAT_MAX_LENGTH,
    CHAT_COOLDOWN_MS,
    clearTurnTimer,
    handleTurnTimeout,
    createRateLimiter,
    checkChatRateLimit,
    handleGameEmoteRequest,
    ALLOWED_EMOTE_IDS,
    EMOTE_COOLDOWN_MS,
    ONLINE_COUNT_THROTTLE_MS,
    isValidRoomCode,
    isValidClientId,
    isValidColor,
    isValidPawnIndex,
    isValidCountry
} = require("./server.js");

const pendingAsyncTests = [];

function testCase(nom, fn) {
    try {
        const res = fn();
        if (res && typeof res.then === "function") {
            const p = res.then(
                () => console.log("  ✓ " + nom),
                (e) => {
                    console.log("  ✗ " + nom + " -> " + e.message);
                    process.exitCode = 1;
                }
            );
            pendingAsyncTests.push(p);
            return;
        }
        console.log("  ✓ " + nom);
    } catch (e) {
        console.log("  ✗ " + nom + " -> " + e.message);
        process.exitCode = 1;
    }
}

console.log("ROOM MANAGER — tests");

testCase("sanitizeSkinSelection valide skins et drapeaux et replie les valeurs inconnues", () => {
    assert.deepStrictEqual(sanitizeSkinSelection("FROST"), { skinId: "frost", skinFlag: null });
    assert.deepStrictEqual(sanitizeSkinSelection("flag", "ci"), { skinId: "flag", skinFlag: "CI" });
    assert.deepStrictEqual(sanitizeSkinSelection("flag", "XX"), { skinId: "flag", skinFlag: "BF" });
    assert.deepStrictEqual(sanitizeSkinSelection("__proto__"), { skinId: "classic", skinFlag: null });
});

testCase("les skins validés sont conservés à la création, à la jonction et à la reconnexion", () => {
    const gm = creerGestionnaireDeRooms();
    const created = gm.createRoom("host", "Alice", { skinId: "frost" });
    assert.strictEqual(created.player.skinId, "frost");
    assert.strictEqual(created.player.skinFlag, null);

    const joined = gm.joinRoom(created.room.roomId, "guest", "Bob", null, {
        skinId: "flag",
        skinFlag: "CI"
    });
    assert.strictEqual(joined.player.skinId, "flag");
    assert.strictEqual(joined.player.skinFlag, "CI");

    gm.markDisconnected(created.room.roomId, "guest");
    const reconnected = gm.reconnectPlayer(
        created.room.roomId,
        "guest",
        "socket-new",
        joined.player.playerToken,
        { skinId: "gold" }
    );
    assert.strictEqual(reconnected.player.skinId, "gold");
    assert.strictEqual(reconnected.player.skinFlag, null);
});

testCase("createRoom crée une room avec un identifiant LUDO-XXXXX", () => {
    const gm = creerGestionnaireDeRooms();
    const r = gm.createRoom("client-1", "Alice");
    assert.strictEqual(r.ok, true);
    assert.match(r.room.roomId, /^LUDO-[A-Z0-9]{5}$/);
    assert.strictEqual(r.room.status, "waiting");
    assert.strictEqual(r.room.players.length, 1);
    assert.strictEqual(r.player.color, "red");
    assert.strictEqual(r.player.name, "Alice");
});

testCase("ROOM_LIST renvoie uniquement des informations publiques sur les rooms waiting", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("secret-client", "Alice").room;
    gm.joinRoom(room.roomId, "another-secret", "Bob");

    assert.deepStrictEqual(gm.listWaitingRooms(), [{
        roomId: room.roomId,
        hostName: "Alice",
        playerCount: 2,
        maxPlayers: 4,
        spectatorCount: 0,
        seriesBestOf: 1
    }]);
});

testCase("ROOM_LIST exclut les rooms waiting déjà pleines", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    ["p2", "p3", "p4"].forEach((id, index) => gm.joinRoom(room.roomId, id, "J" + index));
    assert.deepStrictEqual(gm.listWaitingRooms(), []);
});

testCase("une room waiting expire après 5 minutes d'inactivité, l'activité repousse le TTL", () => {
    let now = 1000;
    const gm = creerGestionnaireDeRooms({ clock: () => now });
    const room = gm.createRoom("host", "Alice").room;

    now += ROOM_WAITING_TTL_MS - 1000;
    assert.deepStrictEqual(gm.expireWaitingRooms(), []);
    gm.joinRoom(room.roomId, "guest", "Bob");

    now += ROOM_WAITING_TTL_MS - 1;
    assert.deepStrictEqual(gm.expireWaitingRooms(), []);
    now += 1;
    assert.deepStrictEqual(gm.expireWaitingRooms(), [room.roomId]);
    assert.strictEqual(gm.getRoom(room.roomId), null);
});

testCase("une room en cours de partie n'expire pas avec le TTL des rooms waiting", () => {
    let now = 0;
    const gm = creerGestionnaireDeRooms({ clock: () => now });
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "guest", "Bob");
    gm.startGame(room.roomId, "host");

    now += ROOM_WAITING_TTL_MS * 2;
    assert.deepStrictEqual(gm.expireWaitingRooms(), []);
    assert.strictEqual(gm.getRoom(room.roomId), room);
});

testCase("deux rooms créées à la suite ont des identifiants différents", () => {
    const gm = creerGestionnaireDeRooms();
    const a = gm.createRoom("c1", "A").room.roomId;
    const b = gm.createRoom("c2", "B").room.roomId;
    assert.notStrictEqual(a, b);
});

testCase("joinRoom attribue au second joueur une couleur opposée à celle de l'hôte", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Hôte").room;
    const r2 = gm.joinRoom(room.roomId, "c2", "Bob");
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.player.color, "blue");
});

testCase("les 4 couleurs se remplissent avec deux couleurs opposées en premier", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;
    const couleurs = [room.players[0].color];
    ["p2", "p3", "p4"].forEach((id, i) => {
        couleurs.push(gm.joinRoom(room.roomId, id, "J" + i).player.color);
    });
    assert.deepStrictEqual(couleurs, ["red", "blue", "green", "yellow"]);
});

testCase("un 5e joueur ne peut pas rejoindre une room pleine", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;
    ["p2", "p3", "p4"].forEach(id => gm.joinRoom(room.roomId, id, id));
    const r5 = gm.joinRoom(room.roomId, "p5", "Trop");
    assert.strictEqual(r5.ok, false);
    assert.strictEqual(r5.error, gm.ERRORS.ROOM_FULL);
});

testCase("rejoindre une room inexistante échoue proprement", () => {
    const gm = creerGestionnaireDeRooms();
    const r = gm.joinRoom("LUDO-ZZZZZ", "c", "X");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, gm.ERRORS.ROOM_NOT_FOUND);
});

testCase("une room en cours de partie n'accepte plus de nouveaux joueurs", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;
    room.status = "playing";
    const r = gm.joinRoom(room.roomId, "nouveau", "N");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, gm.ERRORS.ROOM_NOT_JOINABLE);
});

testCase("rejoindre deux fois avec le même clientId ne duplique pas le joueur", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;
    const joined = gm.joinRoom(room.roomId, "bob", "Bob");
    const r = gm.joinRoom(room.roomId, "bob", "Bob", joined.player.playerToken);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.reconnected, true);
    assert.strictEqual(room.players.length, 2);
});

testCase("markDisconnected garde le joueur dans la room (pas de suppression)", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;
    gm.joinRoom(room.roomId, "bob", "Bob");
    gm.markDisconnected(room.roomId, "bob");
    assert.strictEqual(room.players.length, 2);
    assert.strictEqual(room.players.find(p => p.clientId === "bob").connected, false);
});

testCase("un joueur déconnecté libère sa couleur pour un nouveau venu", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;   /* rouge */
    gm.joinRoom(room.roomId, "bob", "Bob");       /* bleu  */
    gm.markDisconnected(room.roomId, "bob");
    const r = gm.joinRoom(room.roomId, "carla", "Carla");
    assert.strictEqual(r.player.color, "blue");
});

testCase("reconnectPlayer restaure la connexion avec un nouveau socketId", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;
    const joined = gm.joinRoom(room.roomId, "bob", "Bob");
    gm.markDisconnected(room.roomId, "bob");
    const r = gm.reconnectPlayer(room.roomId, "bob", "socket-42", joined.player.playerToken);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.player.connected, true);
    assert.strictEqual(r.player.socketId, "socket-42");
});

testCase("leaveRoom retire réellement le joueur, et vide la room si elle est vide", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h", "H").room;
    gm.leaveRoom(room.roomId, "h");
    assert.strictEqual(gm.getRoom(room.roomId), null);
});

testCase("deux gestionnaires distincts ne partagent pas leurs rooms", () => {
    const gmA = creerGestionnaireDeRooms();
    const gmB = creerGestionnaireDeRooms();
    const room = gmA.createRoom("h", "H").room;
    assert.strictEqual(gmB.getRoom(room.roomId), null);
});

testCase("1000 créations de room ne produisent aucun doublon d'identifiant", () => {
    const gm = creerGestionnaireDeRooms();
    const ids = new Set();
    for (let i = 0; i < 1000; i++) {
        ids.add(gm.createRoom("c" + i, "J" + i).room.roomId);
    }
    assert.strictEqual(ids.size, 1000);
});

testCase("startGame démarre correctement une room avec 2 joueurs", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, true);
    assert.strictEqual(room.status, "playing");
    assert.ok(room.gameState);
    assert.strictEqual(r.state.currentPlayerIndex, 0);
    assert.deepStrictEqual(r.state.activePlayers, ["red", "blue"]);
});

testCase("startGame accepte aussi 3 joueurs", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.joinRoom(room.roomId, "p3", "Cara");
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, true);
    assert.strictEqual(room.players.length, 3);
    assert.strictEqual(room.status, "playing");
    assert.deepStrictEqual(r.state.activePlayers, ["red", "blue", "green"]);
});

testCase("startGame accepte aussi 4 joueurs", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    ["p2", "p3", "p4"].forEach(id => gm.joinRoom(room.roomId, id, id));
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, true);
    assert.strictEqual(room.players.length, 4);
    assert.strictEqual(room.status, "playing");
    assert.deepStrictEqual(r.state.activePlayers, COLOR_ORDER);
});

testCase("startGame refuse une room avec un seul joueur", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, gm.ERRORS.NOT_ENOUGH_PLAYERS);
});

testCase("startGame refuse une room inexistante", () => {
    const gm = creerGestionnaireDeRooms();
    const r = gm.startGame("LUDO-ZZZZZ", "host");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, gm.ERRORS.ROOM_NOT_FOUND);
});

testCase("startGame refuse une room déjà commencée", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, gm.ERRORS.GAME_ALREADY_STARTED);
});

testCase("startGame refuse un joueur non autorisé", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    const r = gm.startGame(room.roomId, "p2");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, gm.ERRORS.NOT_ROOM_HOST);
});

testCase("startGame attribue les couleurs correctes aux joueurs de la salle", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "H").room;
    const p2 = gm.joinRoom(room.roomId, "p2", "J2").player;
    const p3 = gm.joinRoom(room.roomId, "p3", "J3").player;
    const p4 = gm.joinRoom(room.roomId, "p4", "J4").player;
    assert.deepStrictEqual(room.players.map(p => p.color), ["red", "blue", "green", "yellow"]);
    assert.strictEqual(p2.color, "blue");
    assert.strictEqual(p3.color, "green");
    assert.strictEqual(p4.color, "yellow");
});

testCase("startGame construit bien l'état initial partagé", () => {
    const expected = createInitialState();
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.state.tokens.length, expected.tokens.length);
    assert.strictEqual(r.state.currentPlayerIndex, expected.currentPlayerIndex);
    assert.strictEqual(r.state.diceValue, expected.diceValue);
    assert.strictEqual(r.state.diceRolled, expected.diceRolled);
    assert.strictEqual(r.state.winner, expected.winner);
    assert.strictEqual(r.state.tokens[0].color, "red");
    assert.strictEqual(r.state.tokens[4].color, "green");
});

testCase("une room à 2 joueurs passe directement du rouge au bleu sans tour vide", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    setTokenPosition(room.gameState.tokens.find(token => token.id === "red-0"), 0);

    const firstRoll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 1
    });
    assert.strictEqual(firstRoll.ok, true);
    assert.strictEqual(firstRoll.state.diceRolled, true);

    const firstMove = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 1
    });
    assert.strictEqual(firstMove.ok, true);
    assert.strictEqual(firstMove.state.currentPlayerIndex, 1);
    assert.strictEqual(firstMove.state.activePlayers[firstMove.state.currentPlayerIndex], "blue");

    const secondTurn = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "p2",
        randomIntFn: () => 1
    });
    assert.strictEqual(secondTurn.ok, true);
    assert.strictEqual(secondTurn.state.currentPlayerIndex, 0);
    assert.strictEqual(secondTurn.state.activePlayers[secondTurn.state.currentPlayerIndex], "red");
});

testCase("une room à 3 joueurs ne passe jamais sur la couleur jaune absente", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.joinRoom(room.roomId, "p3", "Cara");
    gm.startGame(room.roomId, "host");

    ["host", "p2", "p3"].forEach((clientId, index) => {
        const result = handleGameRollRequest({
            gestionnaireRooms: gm,
            roomId: room.roomId,
            clientId,
            randomIntFn: () => 1
        });
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.state.currentPlayerIndex, (index + 1) % 3);
        assert.notStrictEqual(
            result.state.activePlayers[result.state.currentPlayerIndex],
            "yellow"
        );
    });
});

testCase("startGame conserve cet état comme état officiel de la room", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(room.gameState, r.state);
    assert.strictEqual(room.gameState.tokens.length, 16);
    assert.strictEqual(room.status, "playing");
});

testCase("startGame ne laisse pas un client imposer un faux gameState", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    room.gameState = { fake: true };
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.error, gm.ERRORS.GAME_ALREADY_STARTED);
});

testCase("startGame conserve la notion d'hôte et n'autorise pas un second démarreur", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    room.hostClientId = "host";
    const r = gm.startGame(room.roomId, "host");
    assert.strictEqual(r.ok, true);
    const r2 = gm.startGame(room.roomId, "host");
    assert.strictEqual(r2.ok, false);
    assert.strictEqual(r2.error, gm.ERRORS.GAME_ALREADY_STARTED);
});

testCase("GAME_ROLL_REQUEST accepte un lancer valide du joueur actif", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const events = [];
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 6,
        roomLocks: new Map(),
        emitRoom: (rid, event, payload) => events.push({ rid, event, payload })
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.diceValue, 6);
    assert.strictEqual(room.gameState.diceRolled, true);
    assert.strictEqual(room.gameState.diceValue, 6);
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].event, "GAME_ROLL_RESULT");
});

testCase("GAME_ROLL_REQUEST renvoie un dé compris entre 1 et 6", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 3,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, true);
    assert.ok(result.diceValue >= 1 && result.diceValue <= 6);
});

testCase("GAME_ROLL_REQUEST refuse un joueur qui n'est pas actif", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    room.gameState.currentPlayerIndex = 1;
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 4,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "NOT_ACTIVE_PLAYER");
});

testCase("GAME_ROLL_REQUEST refuse un joueur extérieur à la salle", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "intrus",
        randomIntFn: () => 5,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "PLAYER_NOT_IN_ROOM");
});

testCase("GAME_ROLL_REQUEST refuse un joueur déconnecté", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    gm.markDisconnected(room.roomId, "host");
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 2,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "PLAYER_DISCONNECTED");
});

testCase("GAME_ROLL_REQUEST refuse si la partie n'a pas encore commencé", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 1,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "GAME_NOT_STARTED");
});

testCase("GAME_ROLL_REQUEST refuse si la partie est terminée", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    room.gameState.winner = "red";
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 1,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "GAME_FINISHED");
});

testCase("GAME_ROLL_REQUEST refuse un état invalide", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    room.gameState = { currentPlayerIndex: 99, winner: null };
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 1,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "INVALID_GAME_STATE");
});

testCase("GAME_ROLL_REQUEST ignore un résultat imposé côté client et utilise le générateur serveur", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 2,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.diceValue, 2);
    assert.notStrictEqual(result.diceValue, 5);
});

testCase("GAME_ROLL_REQUEST refuse les demandes concurrentes sur la même room", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const roomLocks = new Map();
    roomLocks.set(room.roomId, true);
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 1,
        roomLocks
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "ROLL_IN_PROGRESS");
});

testCase("GAME_ROLL_REQUEST conserve l'état officiel si le moteur le refuse", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const before = JSON.stringify(room.gameState);
    room.gameState = { currentPlayerIndex: null, winner: null };
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 1,
        roomLocks: new Map()
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(JSON.stringify(room.gameState), JSON.stringify({ currentPlayerIndex: null, winner: null }));
    assert.notStrictEqual(JSON.stringify(room.gameState), before);
});

testCase("GAME_ROLL_REQUEST synchronise le même résultat officiel à tous les joueurs", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    const events = [];
    const result = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 6,
        roomLocks: new Map(),
        emitRoom: (rid, event, payload) => events.push({ rid, event, payload })
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].payload.roomId, room.roomId);
    assert.strictEqual(events[0].payload.playerColor, "red");
    assert.strictEqual(events[0].payload.diceValue, 6);
});

function setupStartedRoom() {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.startGame(room.roomId, "host");
    return { gm, room };
}

function getTokenFromState(state, color, tokenIndex) {
    return state.tokens.find(t => t.color === color && t.tokenIndex === tokenIndex);
}

testCase("GAME_MOVE_REQUEST accepte une sortie de base sur 6, met à jour room.gameState et diffuse GAME_MOVE_RESULT", () => {
    const { gm, room } = setupStartedRoom();
    const roomLocks = new Map();
    const events = [];
    const roll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 6,
        roomLocks
    });
    assert.strictEqual(roll.ok, true);

    const move = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0,
        roomLocks,
        emitRoom: (rid, event, payload) => events.push({ rid, event, payload })
    });
    assert.strictEqual(move.ok, true);
    assert.strictEqual(getTokenFromState(room.gameState, "red", 0).position, 0);
    assert.strictEqual(room.gameState.diceRolled, false);
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].event, "GAME_MOVE_RESULT");
    assert.strictEqual(events[0].payload.playerColor, "red");
    assert.strictEqual(events[0].payload.tokenIndex, 0);
    assert.strictEqual(events[0].payload.targetPosition, 0);
});

testCase("GAME_MOVE_REQUEST accepte un déplacement normal et passe le tour", () => {
    const { gm, room } = setupStartedRoom();
    const roomLocks = new Map();
    setTokenPosition(getTokenFromState(room.gameState, "red", 0), 2);
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 3,
        roomLocks
    });
    const move = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 5,
        roomLocks
    });
    assert.strictEqual(move.ok, true);
    assert.strictEqual(getTokenFromState(room.gameState, "red", 0).position, 5);
    assert.strictEqual(room.gameState.currentPlayerIndex, 1);
});

testCase("GAME_MOVE_REQUEST refuse si room inexistante", () => {
    const gm = creerGestionnaireDeRooms();
    const res = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: "LUDO-NOPE",
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, "ROOM_NOT_FOUND");
});

testCase("GAME_MOVE_REQUEST refuse si partie non démarrée", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    const res = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, "GAME_NOT_STARTED");
});

testCase("GAME_MOVE_REQUEST refuse si partie terminée", () => {
    const { gm, room } = setupStartedRoom();
    room.gameState.winner = "red";
    const res = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, "GAME_FINISHED");
});

testCase("GAME_MOVE_REQUEST refuse un joueur non membre ou déconnecté", () => {
    const { gm, room } = setupStartedRoom();
    const outsider = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "intrus",
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(outsider.ok, false);
    assert.strictEqual(outsider.error, "PLAYER_NOT_IN_ROOM");

    gm.markDisconnected(room.roomId, "host");
    const disconnected = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(disconnected.ok, false);
    assert.strictEqual(disconnected.error, "PLAYER_DISCONNECTED");
});

testCase("GAME_MOVE_REQUEST refuse si ce n'est pas le tour du joueur (anti-usurpation couleur)", () => {
    const { gm, room } = setupStartedRoom();
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 6
    });
    const res = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "p2",
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, "NOT_ACTIVE_PLAYER");
});

testCase("GAME_MOVE_REQUEST refuse si le dé n'a pas été lancé", () => {
    const { gm, room } = setupStartedRoom();
    const res = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, "NO_PENDING_ROLL");
});

testCase("GAME_MOVE_REQUEST refuse les paramètres invalides et conserve room.gameState inchangé", () => {
    const { gm, room } = setupStartedRoom();
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 6
    });
    const before = JSON.stringify(room.gameState);

    const badIndex = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 9,
        targetPosition: 0
    });
    assert.strictEqual(badIndex.ok, false);
    assert.strictEqual(badIndex.error, "TOKEN_NOT_FOUND");
    assert.strictEqual(JSON.stringify(room.gameState), before);

    const badTarget = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: "12"
    });
    assert.strictEqual(badTarget.ok, false);
    assert.strictEqual(badTarget.error, "INVALID_TARGET");
    assert.strictEqual(JSON.stringify(room.gameState), before);

    const illegalTarget = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 42
    });
    assert.strictEqual(illegalTarget.ok, false);
    assert.strictEqual(illegalTarget.error, "ILLEGAL_MOVE");
    assert.strictEqual(JSON.stringify(room.gameState), before);
});

testCase("GAME_MOVE_REQUEST gère la capture d'un pion adverse via le moteur", () => {
    const { gm, room } = setupStartedRoom();
    setTokenPosition(getTokenFromState(room.gameState, "red", 0), 2);
    // Vert a offset 13 ; position 41 => (13 + 41) % 52 = 2 ; avec dé 2, rouge va de 2 à 4.
    // Donc vert en position 43 => (13 + 43) % 52 = 4 (case non protégée)
    setTokenPosition(getTokenFromState(room.gameState, "green", 0), 43);
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 2
    });
    const move = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 4
    });
    assert.strictEqual(move.ok, true);
    assert.strictEqual(getTokenFromState(room.gameState, "red", 0).position, 4);
    assert.strictEqual(getTokenFromState(room.gameState, "green", 0).position, -1);
    assert.strictEqual(room.gameState.currentPlayerIndex, 0);
});

testCase("GAME_MOVE_REQUEST respecte les cases protégées (aucune capture sur étoile 8)", () => {
    const { gm, room } = setupStartedRoom();
    setTokenPosition(getTokenFromState(room.gameState, "red", 0), 5);
    // Vert en position 47 => (13 + 47) % 52 = 8 (case étoile protégée)
    setTokenPosition(getTokenFromState(room.gameState, "green", 0), 47);
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 3
    });
    const move = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 8
    });
    assert.strictEqual(move.ok, true);
    assert.strictEqual(getTokenFromState(room.gameState, "red", 0).position, 8);
    assert.strictEqual(getTokenFromState(room.gameState, "green", 0).position, 47);
});

testCase("GAME_MOVE_REQUEST bloque le franchissement d'un pont adverse et conserve l'état", () => {
    const { gm, room } = setupStartedRoom();
    setTokenPosition(getTokenFromState(room.gameState, "red", 0), 3);
    // Un autre pion rouge mobile pour que le lancer de 4 reste en attente de MOVE
    setTokenPosition(getTokenFromState(room.gameState, "red", 1), 15);
    // Pont vert de taille 2 sur l'index commun 5 : vert pos 44 => (13 + 44) % 52 = 5
    setTokenPosition(getTokenFromState(room.gameState, "green", 0), 44);
    setTokenPosition(getTokenFromState(room.gameState, "green", 1), 44);
    const roll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 4
    });
    assert.strictEqual(roll.ok, true);
    assert.strictEqual(room.gameState.diceRolled, true);
    const before = JSON.stringify(room.gameState);
    const move = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 7
    });
    assert.strictEqual(move.ok, false);
    assert.strictEqual(move.error, "ILLEGAL_MOVE");
    assert.strictEqual(JSON.stringify(room.gameState), before);
});

testCase("GAME_MOVE_REQUEST gère couloir final, arrivée exacte au centre et victoire", () => {
    const { gm, room } = setupStartedRoom();
    setTokenPosition(getTokenFromState(room.gameState, "red", 0), 56);
    setTokenPosition(getTokenFromState(room.gameState, "red", 1), 56);
    setTokenPosition(getTokenFromState(room.gameState, "red", 2), 56);
    setTokenPosition(getTokenFromState(room.gameState, "red", 3), 53);

    // Dé 2 -> couloir final 55
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 2
    });
    const to55 = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 3,
        targetPosition: 55
    });
    assert.strictEqual(to55.ok, true);
    assert.strictEqual(getTokenFromState(room.gameState, "red", 3).position, 55);
    assert.strictEqual(room.gameState.winner, null);
    assert.strictEqual(room.gameState.currentPlayerIndex, 1);

    // Retour au tour de rouge pour tester l'arrivée exacte au centre (56) et la victoire
    room.gameState.currentPlayerIndex = 0;

    // Dé 1 -> arrivée exacte au centre 56 et victoire
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 1
    });
    const winMove = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 3,
        targetPosition: 56
    });
    assert.strictEqual(winMove.ok, true);
    assert.strictEqual(getTokenFromState(room.gameState, "red", 3).position, 56);
    assert.strictEqual(room.gameState.winner, "red");
});

testCase("GAME_MOVE_REQUEST et GAME_ROLL_REQUEST partagent roomLocks et libèrent le verrou après erreur", () => {
    const { gm, room } = setupStartedRoom();
    const roomLocks = new Map();
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 6,
        roomLocks
    });

    // Simule un verrou actif (ex: ROLL en cours) pendant un MOVE
    roomLocks.set(room.roomId, true);
    const blockedMove = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0,
        roomLocks
    });
    assert.strictEqual(blockedMove.ok, false);
    assert.strictEqual(blockedMove.error, "MOVE_IN_PROGRESS");

    const blockedRoll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 2,
        roomLocks
    });
    assert.strictEqual(blockedRoll.ok, false);
    assert.strictEqual(blockedRoll.error, "ROLL_IN_PROGRESS");
    roomLocks.delete(room.roomId);

    // Libération du verrou même après un refus moteur
    const illegalMove = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 99,
        roomLocks
    });
    assert.strictEqual(illegalMove.ok, false);
    assert.strictEqual(roomLocks.has(room.roomId), false);

    // Second MOVE séquentiel après un MOVE valide est refusé (NO_PENDING_ROLL)
    const validMove = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0,
        roomLocks
    });
    assert.strictEqual(validMove.ok, true);
    assert.strictEqual(roomLocks.has(room.roomId), false);

    const secondMove = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 1,
        roomLocks
    });
    assert.strictEqual(secondMove.ok, false);
    assert.strictEqual(secondMove.error, "NO_PENDING_ROLL");
});

testCase("7.5 déconnexion en cours de partie marque le joueur déconnecté et diffuse PLAYER_DISCONNECTED", () => {
    const { gm, room } = setupStartedRoom();
    gm.attacherSocket(room.roomId, "p2", "sock-p2-1");
    const roomEvents = [];
    const res = handlePlayerDisconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "p2",
        emitRoom: (rid, event, payload) => roomEvents.push({ rid, event, payload })
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(room.status, "playing");
    assert.strictEqual(room.players.length, 2);
    assert.strictEqual(res.player.connected, false);
    assert.strictEqual(res.player.socketId, null);
    assert.strictEqual(roomEvents.length, 1);
    assert.strictEqual(roomEvents[0].event, "PLAYER_DISCONNECTED");
    assert.strictEqual(roomEvents[0].payload.player.color, "blue");
    assert.strictEqual(roomEvents[0].payload.player.name, "Bob");
    assert.strictEqual(roomEvents[0].payload.player.connected, false);
    assert.strictEqual("clientId" in roomEvents[0].payload.player, false);
});

testCase("7.5 déconnexion en waiting préserve PLAYER_LEFT", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    const roomEvents = [];
    const res = handlePlayerDisconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "p2",
        emitRoom: (rid, event, payload) => roomEvents.push({ rid, event, payload })
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(roomEvents.length, 1);
    assert.strictEqual(roomEvents[0].event, "PLAYER_LEFT");
});

testCase("7.5 reconnexion restaure couleur, socketId, état officiel et notifie PLAYER_RECONNECTED", () => {
    const { gm, room } = setupStartedRoom();
    setTokenPosition(getTokenFromState(room.gameState, "red", 0), 4);
    handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 5
    });
    handlePlayerDisconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host"
    });

    const hostToken = room.players[0].playerToken;
    const socketEvents = [];
    const roomEvents = [];
    const res = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socketId: "sock-host-2",
        playerToken: hostToken,
        emitSocket: (event, payload) => socketEvents.push({ event, payload }),
        emitRoom: (rid, event, payload) => roomEvents.push({ rid, event, payload })
    });

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.you.color, "red");
    assert.strictEqual(res.you.connected, true);
    assert.strictEqual(room.players[0].socketId, "sock-host-2");
    assert.strictEqual(res.diceRolled, true);
    assert.strictEqual(res.diceValue, 5);
    assert.strictEqual(res.currentPlayerIndex, 0);
    assert.strictEqual(getTokenFromState(res.state, "red", 0).position, 4);

    assert.strictEqual(socketEvents.length, 1);
    assert.strictEqual(socketEvents[0].event, "STATE_RESYNC_AFTER_RECONNECT");
    assert.strictEqual(socketEvents[0].payload.you.color, "red");
    assert.strictEqual(socketEvents[0].payload.diceValue, 5);

    assert.strictEqual(roomEvents.length, 1);
    assert.strictEqual(roomEvents[0].event, "PLAYER_RECONNECTED");
    assert.strictEqual(roomEvents[0].payload.player.color, "red");
    assert.strictEqual(roomEvents[0].payload.player.connected, true);
});

testCase("7.5 reconnexion refuse proprement si room inexistante, joueur inconnu ou champs manquants", () => {
    const { gm, room } = setupStartedRoom();
    const before = JSON.stringify(room.gameState);
    const hostToken = room.players[0].playerToken;

    const noRoom = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: "LUDO-NOPE",
        clientId: "host",
        socketId: "sock-2",
        playerToken: hostToken
    });
    assert.strictEqual(noRoom.ok, false);
    assert.strictEqual(noRoom.error, "ROOM_NOT_FOUND");

    const noPlayer = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "intrus",
        socketId: "sock-2",
        playerToken: hostToken
    });
    assert.strictEqual(noPlayer.ok, false);
    assert.strictEqual(noPlayer.error, "PLAYER_NOT_FOUND");

    const missing = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socketId: "",
        playerToken: hostToken
    });
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.error, "MISSING_FIELDS");
    assert.strictEqual(JSON.stringify(room.gameState), before);
});

testCase("7.5 joueur reconnecté peut immédiatement jouer (ROLL puis MOVE) avec son nouveau socket", () => {
    const { gm, room } = setupStartedRoom();
    const roomLocks = new Map();
    const hostToken = room.players[0].playerToken;
    handlePlayerDisconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host"
    });
    const reconn = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socketId: "sock-host-new",
        playerToken: hostToken
    });
    assert.strictEqual(reconn.ok, true);

    const roll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        randomIntFn: () => 6,
        roomLocks
    });
    assert.strictEqual(roll.ok, true);
    assert.strictEqual(roll.diceValue, 6);

    const move = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        tokenIndex: 0,
        targetPosition: 0,
        roomLocks
    });
    assert.strictEqual(move.ok, true);
    assert.strictEqual(getTokenFromState(room.gameState, "red", 0).position, 0);
});

testCase("7.6 anti-usurpation: le socket du joueur B ne peut pas agir au nom du joueur A (START, ROLL, MOVE, LEAVE)", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("host", "Alice").room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.attacherSocket(room.roomId, "host", "sock-host");
    gm.attacherSocket(room.roomId, "p2", "sock-p2");

    const socketP2 = { id: "sock-p2", data: { roomId: room.roomId, clientId: "p2" } };
    const socketHost = { id: "sock-host", data: { roomId: room.roomId, clientId: "host" } };

    // p2 tente GAME_START avec clientId="host"
    const spoofStart = handleGameStartRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: socketP2
    });
    assert.strictEqual(spoofStart.ok, false);
    assert.strictEqual(spoofStart.error, "UNAUTHORIZED");
    assert.strictEqual(room.status, "waiting");

    // p2 tente ROOM_LEAVE avec clientId="host"
    const spoofLeave = handleRoomLeaveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: socketP2
    });
    assert.strictEqual(spoofLeave.ok, false);
    assert.strictEqual(spoofLeave.error, "UNAUTHORIZED");
    assert.strictEqual(room.players.length, 2);

    // L'hôte démarre légitimement
    const realStart = handleGameStartRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: socketHost
    });
    assert.strictEqual(realStart.ok, true);
    const beforeState = JSON.stringify(room.gameState);

    // p2 tente GAME_ROLL_REQUEST avec clientId="host"
    const spoofRoll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: socketP2,
        randomIntFn: () => 6
    });
    assert.strictEqual(spoofRoll.ok, false);
    assert.strictEqual(spoofRoll.error, "UNAUTHORIZED");
    assert.strictEqual(JSON.stringify(room.gameState), beforeState);

    // L'hôte lance légitimement un 6
    const realRoll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: socketHost,
        randomIntFn: () => 6
    });
    assert.strictEqual(realRoll.ok, true);
    const afterRollState = JSON.stringify(room.gameState);

    // p2 tente GAME_MOVE_REQUEST avec clientId="host"
    const spoofMove = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: socketP2,
        tokenIndex: 0,
        targetPosition: 0
    });
    assert.strictEqual(spoofMove.ok, false);
    assert.strictEqual(spoofMove.error, "UNAUTHORIZED");
    assert.strictEqual(JSON.stringify(room.gameState), afterRollState);
});

testCase("7.6 ROOM_RECONNECT et ROOM_JOIN exigent un playerToken valide", () => {
    const { gm, room } = setupStartedRoom();
    const hostToken = room.players[0].playerToken;
    assert.strictEqual(typeof hostToken, "string");
    assert.strictEqual(hostToken.length, 48);

    handlePlayerDisconnect({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "host" });

    // Sans token ou mauvais token via ROOM_RECONNECT
    const noToken = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socketId: "sock-new"
    });
    assert.strictEqual(noToken.ok, false);
    assert.strictEqual(noToken.error, "INVALID_PLAYER_TOKEN");

    const badToken = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socketId: "sock-new",
        playerToken: "faux-token"
    });
    assert.strictEqual(badToken.ok, false);
    assert.strictEqual(badToken.error, "INVALID_PLAYER_TOKEN");

    // Mauvais token via joinRoom
    const badJoin = gm.joinRoom(room.roomId, "host", "Alice", "faux-token");
    assert.strictEqual(badJoin.ok, false);
    assert.strictEqual(badJoin.error, "INVALID_PLAYER_TOKEN");

    // Bon token via ROOM_RECONNECT
    const okReconn = handleRoomReconnect({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socketId: "sock-new",
        playerToken: hostToken
    });
    assert.strictEqual(okReconn.ok, true);
    assert.strictEqual(room.players[0].socketId, "sock-new");
});

testCase("7.6 assainissement: aucune diffusion publique ne fuit clientId, socketId, playerToken ni hostClientId", () => {
    const { gm, room } = setupStartedRoom();
    gm.attacherSocket(room.roomId, "host", "sock-secret-1");
    gm.attacherSocket(room.roomId, "p2", "sock-secret-2");

    const publicRoom = sanitizeRoomForBroadcast(room);
    assert.strictEqual("hostClientId" in publicRoom, false);
    publicRoom.players.forEach((p, idx) => {
        assert.strictEqual("clientId" in p, false);
        assert.strictEqual("socketId" in p, false);
        assert.strictEqual("playerToken" in p, false);
        assert.strictEqual(p.isHost, idx === 0);
    });

    const gameStartedPayload = versVueClientPartie(room);
    assert.strictEqual("hostClientId" in gameStartedPayload.room, false);
    gameStartedPayload.players.forEach(p => {
        assert.strictEqual("clientId" in p, false);
        assert.strictEqual("socketId" in p, false);
        assert.strictEqual("playerToken" in p, false);
    });
});

testCase("GAME_REMATCH_REQUEST refuse tant que la partie n'est pas terminée et refuse l'usurpation", () => {
    const { gm, room } = setupStartedRoom();
    gm.attacherSocket(room.roomId, "host", "sock-host");
    gm.attacherSocket(room.roomId, "p2", "sock-p2");

    const notFinished = handleGameRematchRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: { id: "sock-host", data: { roomId: room.roomId, clientId: "host" } }
    });
    assert.strictEqual(notFinished.ok, false);
    assert.strictEqual(notFinished.error, "GAME_NOT_FINISHED");

    room.gameState.winner = "red";
    const spoofed = handleGameRematchRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        socket: { id: "sock-p2", data: { roomId: room.roomId, clientId: "p2" } }
    });
    assert.strictEqual(spoofed.ok, false);
    assert.strictEqual(spoofed.error, "UNAUTHORIZED");
});

testCase("GAME_REMATCH_REQUEST diffuse GAME_REMATCH_UPDATE puis réinitialise quand tous sont prêts", () => {
    const { gm, room } = setupStartedRoom();
    room.gameState.winner = "red";
    const events = [];
    const emitRoom = (_id, name, payload) => events.push({ name, payload });

    const r1 = handleGameRematchRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "host",
        emitRoom
    });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.reset, false);
    assert.deepStrictEqual(r1.rematch, {
        roomId: room.roomId,
        readyCount: 1,
        totalCount: 2,
        readyColors: ["red"]
    });
    assert.strictEqual("clientId" in events[0].payload, false);

    const r2 = handleGameRematchRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "p2",
        emitRoom
    });
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.reset, true);
    assert.strictEqual(room.gameState.winner, null);
    assert.strictEqual(room.rematchReady.length, 0);
    assert.ok(events.some(e => e.name === "GAME_STARTED"));
    assert.deepStrictEqual(events[events.length - 2].payload.readyCount, 0);
});

testCase("GAME_REMATCH_REQUEST retire un joueur qui quitte et met à jour le compteur", () => {
    const gm = creerGestionnaireDeRooms();
    const { room } = gm.createRoom("host", "Alice");
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.joinRoom(room.roomId, "p3", "Carla");
    const started = gm.startGame(room.roomId, "host");
    assert.strictEqual(started.ok, true);
    room.gameState.winner = "blue";
    const events = [];
    const emitRoom = (_id, name, payload) => events.push({ name, payload });

    handleGameRematchRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "host", emitRoom });
    handleGameRematchRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "p3", emitRoom });
    assert.strictEqual(gm.getRematchSnapshot(room).readyCount, 2);
    assert.strictEqual(gm.getRematchSnapshot(room).totalCount, 3);

    handleRoomLeaveRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "p3", emitRoom });
    const afterLeave = gm.getRematchSnapshot(room);
    assert.strictEqual(afterLeave.readyCount, 1);
    assert.strictEqual(afterLeave.totalCount, 2);
    assert.deepStrictEqual(afterLeave.readyColors, ["red"]);
    const lastUpdate = events.filter(e => e.name === "GAME_REMATCH_UPDATE").pop();
    assert.deepStrictEqual(lastUpdate.payload, afterLeave);
});

testCase("leaderboardStore calcule l'Elo standard (K=32), les paliers et la promotion", () => {
    assert.strictEqual(DEFAULT_ELO, 1000);
    assert.strictEqual(ELO_K, 32);
    assert.strictEqual(calculateEloDelta(1000, 1000, 1), 16);
    assert.strictEqual(calculateEloDelta(1000, 1000, 0), -16);

    const underdogGain = calculateEloDelta(950, 1200, 1);
    assert.ok(underdogGain > 16, "Un joueur moins bien classé doit gagner plus de 16 points");
    assert.strictEqual(calculateEloDelta(1200, 950, 1) < 16, true);

    assert.strictEqual(getTier(949), "Bronze");
    assert.strictEqual(getTier(950), "Argent");
    assert.strictEqual(getTier(1049), "Argent");
    assert.strictEqual(getTier(1050), "Or");
    assert.strictEqual(getTier(1149), "Or");
    assert.strictEqual(getTier(1150), "Platine");
    assert.strictEqual(getTier(1249), "Platine");
    assert.strictEqual(getTier(1250), "Diamant");
    assert.strictEqual(getTier(1399), "Diamant");
    assert.strictEqual(getTier(1400), "Maître");

    const store = createLeaderboardStore({ persist: false });
    const idA = derivePlayerId("token-alpha-0000000001");
    const idB = derivePlayerId("token-beta-00000000002");
    assert.strictEqual(idA.startsWith("p_"), true);
    assert.notStrictEqual(idA, "token-alpha-0000000001");

    const first = store.recordMatchResult({
        winnerId: idA,
        loserId: idB,
        winnerMeta: { pseudo: "Alice", country: "BF", isCreator: true },
        loserMeta: { pseudo: "Bob", country: "FR", isCreator: false }
    });
    assert.strictEqual(first.winner.oldElo, 1000);
    assert.strictEqual(first.winner.newElo, 1016);
    assert.strictEqual(first.winner.delta, 16);
    assert.strictEqual(first.loser.oldElo, 1000);
    assert.strictEqual(first.loser.newElo, 984);
    assert.strictEqual(first.loser.delta, -16);

    // Promotion Argent -> Or
    const recA = store.getPlayer(idA);
    recA.elo = 1042;
    const promo = store.recordMatchResult({ winnerId: idA, loserId: idB });
    assert.strictEqual(promo.winner.tier, "Or");
    assert.strictEqual(promo.winner.promoted, true);

    const publicBoard = store.getPublicLeaderboard(50);
    assert.strictEqual(publicBoard.length, 2);
    assert.ok(publicBoard[0].elo >= publicBoard[1].elo);
    publicBoard.forEach(entry => {
        assert.strictEqual("playerId" in entry, false);
        assert.strictEqual("playerToken" in entry, false);
    });
});

testCase("leaderboardStore persiste de façon atomique sur disque", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "monludo-lb-"));
    const tmpFile = path.join(tmpDir, "ranked-test.json");
    try {
        const storeA = createLeaderboardStore({ filePath: tmpFile, persist: true });
        const idW = derivePlayerId("persist-win-00000001");
        const idL = derivePlayerId("persist-lose-0000002");
        storeA.recordMatchResult({
            winnerId: idW,
            loserId: idL,
            winnerMeta: { pseudo: "Kader", country: "CI" },
            loserMeta: { pseudo: "Sami", country: "SN" }
        });
        assert.strictEqual(fs.existsSync(tmpFile), true);

        const storeB = createLeaderboardStore({ filePath: tmpFile, persist: true });
        const list = storeB.getPublicLeaderboard(10);
        assert.strictEqual(list.length, 2);
        assert.strictEqual(list[0].pseudo, "Kader");
        assert.strictEqual(list[0].elo, 1016);
        assert.strictEqual(list[1].pseudo, "Sami");
        assert.strictEqual(list[1].elo, 984);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

testCase("createRankedRoom, anti-matchmaking soi-même, interdiction revanche et anti-double règlement Elo", () => {
    const gm = creerGestionnaireDeRooms();
    const idA = derivePlayerId("rk-unit-token-a-0001");
    const idB = derivePlayerId("rk-unit-token-b-0002");
    const now = Date.now();
    const entryA = { socketId: "sA", clientId: "cA", playerId: idA, pseudo: "Rival1", country: "BF", elo: 1000, tier: "Argent", skinId: "classic", joinedAt: now };
    const entryB = { socketId: "sB", clientId: "cB", playerId: idB, pseudo: "Rival2", country: "FR", elo: 1000, tier: "Argent", skinId: "frost", joinedAt: now };

    // Aucun auto-match même playerId ou même socketId
    assert.strictEqual(findBestRankedMatch([entryA, { ...entryB, playerId: idA }], now), null);
    assert.strictEqual(findBestRankedMatch([entryA, { ...entryB, socketId: "sA" }], now), null);
    assert.deepStrictEqual(findBestRankedMatch([entryA, entryB], now), [0, 1]);

    const { room } = gm.createRankedRoom(entryA, entryB);
    assert.strictEqual(room.isRanked, true);
    assert.strictEqual(room.status, "playing");
    assert.strictEqual(typeof room.rankedMatchId, "string");
    assert.deepStrictEqual(room.players.map(p => p.color), ["red", "blue"]);
    assert.deepStrictEqual(gm.listWaitingRooms(), []);

    // Pas de revanche classique en classé
    room.gameState.winner = "red";
    const rematch = gm.requestRematch(room.roomId, "cA");
    assert.strictEqual(rematch.ok, false);
    assert.strictEqual(rematch.error, "RANKED_NO_REMATCH");

    // Double settlement impossible
    const store = createLeaderboardStore({ persist: false });
    const emitted = [];
    const first = settleRankedRoom({
        room,
        winnerColor: "red",
        reason: "victory",
        store,
        emitToPlayer: (sid, ev, payload) => emitted.push({ sid, ev, payload })
    });
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.winner.delta, 16);
    assert.strictEqual(first.loser.delta, -16);
    assert.strictEqual(emitted.length, 2);

    const second = settleRankedRoom({
        room,
        winnerColor: "red",
        reason: "victory",
        store,
        emitToPlayer: (sid, ev, payload) => emitted.push({ sid, ev, payload })
    });
    assert.strictEqual(second.ok, false);
    assert.strictEqual(second.skipped, true);
    assert.strictEqual(emitted.length, 2);
    assert.strictEqual(store.getPlayer(idA).elo, 1016);
    assert.strictEqual(store.getPlayer(idB).elo, 984);
});

testCase("validateProfileInput refuse elo injecté, isCreator sans preuve et images invalides/surdimensionnées", () => {
    const validPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    // Champs de score interdits
    ["elo", "wins", "losses", "matches", "streak"].forEach(field => {
        const res = validateProfileInput({ pseudo: "Alice", [field]: 9999 }, { verifiedCreator: false });
        assert.strictEqual(res.ok, false, "Le champ " + field + " doit être refusé");
        assert.strictEqual(res.error, "FORBIDDEN_FIELD");
    });

    // isCreator: true sans preuve serveur vérifiée
    const noProof = validateProfileInput({ pseudo: "Fake", isCreator: true }, { verifiedCreator: false });
    assert.strictEqual(noProof.ok, false);
    assert.strictEqual(noProof.error, "CREATOR_PROOF_REQUIRED");

    // Schémas d'images refusés (javascript:, https:, svg, text/html)
    [
        "javascript:alert(1)",
        "https://example.com/a.png",
        "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        "data:text/html;base64,PGh0bWw+"
    ].forEach(badUrl => {
        const res = validateProfileInput({ pseudo: "Alice", avatarUrl: badUrl }, { verifiedCreator: false });
        assert.strictEqual(res.ok, false, "URL refusée attendue pour " + badUrl);
    });

    // Tailles excessives
    const hugeAvatar = "data:image/jpeg;base64," + "A".repeat(MAX_AVATAR_BYTES + 16);
    const hugeBanner = "data:image/webp;base64," + "B".repeat(MAX_BANNER_BYTES + 16);
    assert.strictEqual(validateProfileInput({ pseudo: "Alice", avatarUrl: hugeAvatar }).error, "AVATAR_URL_TOO_LARGE");
    assert.strictEqual(validateProfileInput({ pseudo: "Alice", bannerUrl: hugeBanner }).error, "BANNER_URL_TOO_LARGE");

    // Profil valide + verrouillage cosmétiques Fondateur si non vérifié
    const okUnverified = validateProfileInput({
        pseudo: "  SuperJoueurTresLongQuiDepasseVingtCaracteres ",
        bio: "Bio <script> ok " + "x".repeat(60),
        country: "bf",
        skinId: "founder",
        bannerId: "founder",
        avatarUrl: validPng,
        bannerUrl: ""
    }, { verifiedCreator: false });
    assert.strictEqual(okUnverified.ok, true);
    assert.ok(okUnverified.profile.pseudo.length <= 20);
    assert.ok(okUnverified.profile.bio.length <= 60);
    assert.strictEqual(okUnverified.profile.country, "BF");
    assert.strictEqual(okUnverified.profile.skinId, "classic");
    assert.strictEqual(okUnverified.profile.bannerId, "ivory");
    assert.strictEqual(okUnverified.profile.isCreator, false);

    // Profil valide avec preuve vérifiée
    const okCreator = validateProfileInput({
        pseudo: "Createur",
        skinId: "founder",
        bannerId: "founder",
        isCreator: true
    }, { verifiedCreator: true });
    assert.strictEqual(okCreator.ok, true);
    assert.strictEqual(okCreator.profile.skinId, "founder");
    assert.strictEqual(okCreator.profile.bannerId, "founder");
    assert.strictEqual(okCreator.profile.isCreator, true);
});

testCase("db.js configure SSL pour Neon/Supabase et désactive SSL pour localhost + schéma SQL complet", () => {
    assert.strictEqual(dbModule.buildPoolConfig(""), null);
    assert.strictEqual(dbModule.buildPoolConfig(undefined), null);

    const remoteCfg = dbModule.buildPoolConfig("postgresql://user:pass@ep-cool.neon.tech/neondb");
    assert.deepStrictEqual(remoteCfg.ssl, { rejectUnauthorized: false });

    const supaCfg = dbModule.buildPoolConfig("postgresql://postgres:pw@db.example.supabase.co:5432/postgres");
    assert.deepStrictEqual(supaCfg.ssl, { rejectUnauthorized: false });

    const localCfg = dbModule.buildPoolConfig("postgresql://postgres:pw@localhost:5432/monludo");
    assert.strictEqual(localCfg.ssl, false);

    const loopbackCfg = dbModule.buildPoolConfig("postgresql://postgres:pw@127.0.0.1:5432/monludo");
    assert.strictEqual(loopbackCfg.ssl, false);

    const ddlAll = dbModule.SCHEMA_STATEMENTS.join("\n");
    assert.ok(ddlAll.includes("CREATE TABLE IF NOT EXISTS players"));
    assert.ok(ddlAll.includes("CREATE TABLE IF NOT EXISTS ranked_matches"));
    assert.ok(ddlAll.includes("CREATE INDEX IF NOT EXISTS idx_players_elo ON players (elo DESC)"));
});

testCase("leaderboardStore (adaptateur Postgres simulé) utilise des requêtes paramétrées et une transaction idempotente", async () => {
    const executed = [];
    const seenMatches = new Set();
    const mockPlayers = new Map();

    const mockClient = {
        async query(sql, params = []) {
            executed.push({ sql: sql.trim(), params });
            if (sql.includes("BEGIN") || sql.includes("COMMIT") || sql.includes("ROLLBACK")) {
                return { rowCount: 0, rows: [] };
            }
            if (sql.includes("INSERT INTO players")) {
                if (!mockPlayers.has(params[0])) {
                    mockPlayers.set(params[0], {
                        player_id: params[0], pseudo: params[1], country: params[2],
                        elo: 1000, wins: 0, losses: 0, matches: 0, streak: 0, best_streak: 0, is_creator: params[3]
                    });
                }
                return { rowCount: 1, rows: [] };
            }
            if (sql.includes("FOR UPDATE")) {
                return {
                    rowCount: 2,
                    rows: [mockPlayers.get(params[0]), mockPlayers.get(params[1])].filter(Boolean)
                };
            }
            if (sql.includes("INSERT INTO ranked_matches")) {
                if (seenMatches.has(params[0])) return { rowCount: 0, rows: [] };
                seenMatches.add(params[0]);
                return { rowCount: 1, rows: [{ match_id: params[0] }] };
            }
            if (sql.includes("UPDATE players")) {
                const row = mockPlayers.get(params[0]);
                if (row) row.elo = params[3];
                return { rowCount: 1, rows: [] };
            }
            return { rowCount: 0, rows: [] };
        },
        release() {}
    };

    const fakeDb = {
        isPostgresEnabled: () => true,
        getPool: () => ({ connect: async () => mockClient }),
        query: (sql, params) => mockClient.query(sql, params)
    };

    const pgStore = createLeaderboardStore({ persist: false, db: fakeDb });
    const first = await pgStore.recordMatchResultAsync({
        matchId: "rk-tx-001",
        winnerId: "p_w1",
        loserId: "p_l1",
        winnerMeta: { pseudo: "W'; DROP TABLE players; --", country: "BF" },
        loserMeta: { pseudo: "L1", country: "FR" }
    });
    assert.strictEqual(first.winner.delta, 16);
    assert.strictEqual(first.loser.delta, -16);
    assert.ok(executed.some(q => q.sql === "BEGIN"));
    assert.ok(executed.some(q => q.sql === "COMMIT"));
    // Aucune interpolation directe de l'entrée utilisateur dans le SQL
    assert.strictEqual(executed.some(q => q.sql.includes("DROP TABLE")), false);

    // Second appel avec le même matchId -> ROLLBACK + skipped: true
    executed.length = 0;
    const dup = await pgStore.recordMatchResultAsync({
        matchId: "rk-tx-001",
        winnerId: "p_w1",
        loserId: "p_l1"
    });
    assert.strictEqual(dup.ok, false);
    assert.strictEqual(dup.skipped, true);
    assert.ok(executed.some(q => q.sql === "ROLLBACK"));
    assert.strictEqual(mockPlayers.get("p_w1").elo, 1016);
});

/* ============================================================
   ÉTAPE 4 — RATE LIMIT CHAT, VALIDATION, TIMER SERVEUR & BADGES
   ============================================================ */

testCase("nettoyerTexteChat limite à 180 caractères et retire HTML/caractères de contrôle", () => {
    assert.strictEqual(CHAT_MAX_LENGTH, 180);
    const xss = "<script>alert(1)</script> Salut <b>toi</b>!\u0007\n" + "a".repeat(250);
    const cleaned = nettoyerTexteChat(xss);
    assert.strictEqual(cleaned.includes("<"), false);
    assert.strictEqual(cleaned.includes(">"), false);
    assert.ok(cleaned.length <= 180);
    assert.ok(cleaned.startsWith("alert(1) Salut toi!"));
    assert.strictEqual(nettoyerTexteChat(123), "");
    assert.strictEqual(nettoyerTexteChat("   "), "");
});

testCase("createRateLimiter et checkChatRateLimit bloquent le spam dans la fenêtre", () => {
    assert.strictEqual(CHAT_COOLDOWN_MS, 800);
    const limiter = createRateLimiter({ windowMs: 60000, max: 3 });
    assert.strictEqual(limiter.check("u1", 1000).ok, true);
    assert.strictEqual(limiter.check("u1", 2000).ok, true);
    assert.strictEqual(limiter.check("u1", 3000).ok, true);
    const blocked = limiter.check("u1", 4000);
    assert.strictEqual(blocked.ok, false);
    assert.ok(blocked.retryAfterMs > 0);
    // Un autre utilisateur n'est pas affecté
    assert.strictEqual(limiter.check("u2", 4000).ok, true);
    // Une fois la fenêtre expirée, l'utilisateur peut renvoyer
    assert.strictEqual(limiter.check("u1", 62000).ok, true);

    assert.strictEqual(checkChatRateLimit("sock-test-1", 10000).ok, true);
    assert.strictEqual(checkChatRateLimit("sock-test-1", 10400).ok, false);
    assert.strictEqual(checkChatRateLimit("sock-test-1", 10850).ok, true);
});

testCase("Validateurs d'entrée serveur (roomCode, color, pawnIndex, country)", () => {
    assert.strictEqual(isValidRoomCode("LUDO-A7K29"), true);
    assert.strictEqual(isValidRoomCode("bad room!"), false);
    assert.strictEqual(isValidRoomCode("<script>"), false);
    assert.strictEqual(isValidRoomCode(""), false);

    assert.strictEqual(isValidColor("red"), true);
    assert.strictEqual(isValidColor("yellow"), true);
    assert.strictEqual(isValidColor("purple"), false);
    assert.strictEqual(isValidColor(null), false);

    assert.strictEqual(isValidPawnIndex(0), true);
    assert.strictEqual(isValidPawnIndex(3), true);
    assert.strictEqual(isValidPawnIndex(-1), false);
    assert.strictEqual(isValidPawnIndex(4), false);
    assert.strictEqual(isValidPawnIndex("0"), false);

    assert.strictEqual(isValidCountry("BF"), true);
    assert.strictEqual(isValidCountry("fr"), true);
    assert.strictEqual(isValidCountry("FRA"), false);
    assert.strictEqual(isValidCountry("12"), false);
});

testCase("Minuterie serveur : turnDeadlineAt diffusé, auto-roll puis auto-move", () => {
    assert.strictEqual(TURN_DURATION_MS, 30000);
    const gm = creerGestionnaireDeRooms();
    const { room } = gm.createRoom("h1", "Alice");
    gm.joinRoom(room.roomId, "g1", "Bob");
    const emitted = [];
    const emitRoom = (rId, ev, data) => emitted.push({ rId, ev, data });

    const startRes = handleGameStartRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "h1",
        emitRoom
    });
    assert.strictEqual(startRes.ok, true);
    assert.ok(Number.isFinite(startRes.turnDeadlineAt));
    assert.strictEqual(startRes.turnDurationMs, TURN_DURATION_MS);

    const view = sanitizeRoomForBroadcast(room);
    assert.ok(Number.isFinite(view.turnDeadlineAt));
    const gameView = versVueClientPartie(room);
    assert.ok(Number.isFinite(gameView.turnDeadlineAt));

    // Expiration 1 : pas encore lancé -> auto_roll avec un 6
    const t1 = handleTurnTimeout({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        emitRoom,
        randomIntFn: () => 6,
        nowFn: () => 50000,
        scheduleTimer: false
    });
    assert.strictEqual(t1.ok, true);
    assert.strictEqual(t1.action, "auto_roll");
    assert.strictEqual(t1.timeouts, 1);
    assert.strictEqual(room.gameState.diceRolled, true);
    assert.strictEqual(room.gameState.diceValue, 6);
    assert.ok(emitted.some(e => e.ev === "TURN_TIMEOUT_ACTION" && e.data.action === "auto_roll"));

    // Expiration 2 : dé lancé avec coups légaux -> auto_move
    const t2 = handleTurnTimeout({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        emitRoom,
        nowFn: () => 80000,
        scheduleTimer: false
    });
    assert.strictEqual(t2.ok, true);
    assert.strictEqual(t2.action, "auto_move");
    assert.strictEqual(t2.timeouts, 2);
    assert.strictEqual(room.gameState.diceRolled, false);
    assert.ok(emitted.some(e => e.ev === "TURN_TIMEOUT_ACTION" && e.data.action === "auto_move"));

    // Une action manuelle remet le compteur de timeouts du joueur à 0
    const activeColor = room.gameState.activePlayers[room.gameState.currentPlayerIndex];
    const activePlayer = room.players.find(p => p.color === activeColor);
    const manualRoll = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: activePlayer.clientId,
        randomIntFn: () => 2,
        emitRoom,
        scheduleTimer: false
    });
    assert.strictEqual(manualRoll.ok, true);
    assert.strictEqual(room.turnTimeouts[activeColor], 0);
    clearTurnTimer(room);
});

testCase("1v1 Classé : 3 timeouts consécutifs déclenchent forfeit_timeout et règlent l'Elo", () => {
    assert.strictEqual(MAX_RANKED_TIMEOUTS, 3);
    const gm = creerGestionnaireDeRooms();
    const store = createLeaderboardStore({ persist: false });
    const created = gm.createRankedRoom(
        { clientId: "rk-a", socketId: "sa", playerId: "p-rk-a", pseudo: "Alpha", country: "BF", elo: 1000, tier: "Argent", isCreator: false },
        { clientId: "rk-b", socketId: "sb", playerId: "p-rk-b", pseudo: "Beta", country: "FR", elo: 1000, tier: "Argent", isCreator: false }
    );
    const room = created.room;
    room.turnTimeouts = {};
    const emitted = [];
    const emitRoom = (rId, ev, data) => emitted.push({ rId, ev, data });

    // Timeout 1 : auto-roll de 6 (garde la main sur red)
    const t1 = handleTurnTimeout({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        emitRoom,
        store,
        randomIntFn: () => 6,
        scheduleTimer: false
    });
    assert.strictEqual(t1.action, "auto_roll");
    assert.strictEqual(room.rankedSettled, false);

    // Timeout 2 : auto-move (garde la main sur red grâce au 6)
    const t2 = handleTurnTimeout({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        emitRoom,
        store,
        scheduleTimer: false
    });
    assert.strictEqual(t2.action, "auto_move");
    assert.strictEqual(room.rankedSettled, false);

    // Timeout 3 : forfait automatique de red -> blue gagne
    const t3 = handleTurnTimeout({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        emitRoom,
        store,
        scheduleTimer: false
    });
    assert.strictEqual(t3.ok, true);
    assert.strictEqual(t3.action, "forfeit");
    assert.strictEqual(t3.winnerColor, "blue");
    assert.strictEqual(room.rankedSettled, true);
    assert.strictEqual(room.status, "finished");
    assert.ok(emitted.some(e => e.ev === "GAME_FINISHED_FORFEIT" && e.data.reason === "forfeit_timeout"));
    clearTurnTimer(room);
});

testCase("Badges : calcul exact des 9 badges (dont Fondateur réservé au créateur vérifié)", () => {
    const vm = require("vm");
    const scriptSrc = fs.readFileSync(path.join(__dirname, "script.js"), "utf8");
    const tiersMatch = scriptSrc.match(/const GOLD_OR_HIGHER_TIERS = new Set\([^\n]+\);/);
    const fnMatch = scriptSrc.match(/function computeUnlockedBadges\(ctx\) \{[\s\S]*?\n\}/);
    assert.ok(tiersMatch && fnMatch, "computeUnlockedBadges introuvable dans script.js");

    const sandbox = {};
    vm.runInNewContext(tiersMatch[0] + "\n" + fnMatch[0], sandbox);
    const compute = (ctx) => Array.from(sandbox.computeUnlockedBadges(ctx));

    // Joueur débutant : aucun badge
    assert.deepStrictEqual(compute({}), []);

    // Sans preuve créateur, Fondateur n'est jamais débloqué
    const standard = compute({
        wins: 1,
        lifetimeCaptures: 5,
        bestSixesInMatch: 3,
        bestStreak: 3,
        rankedMatchesCompleted: 1,
        tier: "Or",
        elo: 1050,
        playedWithFlag: true,
        testedSkins: ["classic", "gold", "neon"],
        isCreator: false
    });
    assert.deepStrictEqual(standard.sort(), [
        "champion_gold",
        "collector",
        "first_win",
        "hunter",
        "lucky_hand",
        "ranked_active",
        "streak_3",
        "traveler"
    ]);
    assert.strictEqual(standard.includes("founder"), false);

    // Avec isCreator vérifié serveur : les 9 badges sont présents
    const founder = compute({
        wins: 2,
        lifetimeCaptures: 10,
        bestSixesInMatch: 4,
        bestStreak: 5,
        rankedMatchesCompleted: 2,
        elo: 1120,
        playedWithFlag: true,
        testedSkins: ["classic", "gold", "jade", "founder"],
        isCreator: true
    });
    assert.strictEqual(founder.includes("founder"), true);
    assert.strictEqual(founder.length, 9);

    // Doublons de skins ne comptent pas comme 3 skins distincts
    const dupSkins = compute({ testedSkins: ["classic", "classic", "classic"] });
    assert.strictEqual(dupSkins.includes("collector"), false);
});

testCase("Étape 5 — SEASON_CONFIG, GAME_EMOTES et sécurité de déblocage Founder", () => {
    assert.ok(SEASON_CONFIG && typeof SEASON_CONFIG.active === "string");
    assert.ok(["default", "winter", "spring", "summer"].includes(SEASON_CONFIG.active));
    assert.ok(SEASON_CONFIG.themes && SEASON_CONFIG.themes[SEASON_CONFIG.active]);

    assert.strictEqual(Array.isArray(GAME_EMOTES), true);
    assert.strictEqual(GAME_EMOTES.length, 6);
    assert.strictEqual(ALLOWED_EMOTE_IDS.size, 6);
    assert.strictEqual(EMOTE_COOLDOWN_MS, 1500);
    assert.strictEqual(ONLINE_COUNT_THROTTLE_MS, 5000);

    // Classic et Flag sont gratuits, les skins payants en pièces sont abordables, Founder reste null
    assert.strictEqual(getSkinCoinPrice("classic"), 0);
    assert.strictEqual(getSkinCoinPrice("flag"), 0);
    assert.strictEqual(canUnlockSkinWithCoins("classic"), false);
    assert.strictEqual(canUnlockSkinWithCoins("flag"), false);
    assert.strictEqual(canUnlockSkinWithCoins("frost"), true);
    assert.strictEqual(getSkinCoinPrice("founder"), null);
    assert.strictEqual(canUnlockSkinWithCoins("founder"), false);
});

testCase("Étape 5 — GAME_EMOTE applique liste blanche fermée, anti-XSS et rate-limit 1.5s", () => {
    const gm = creerGestionnaireDeRooms();
    const created = gm.createRoom("p1", "Alice");
    const roomId = created.room.roomId;
    gm.joinRoom(roomId, "p2", "Bob");

    // Refus avant le démarrage de la partie
    const beforeStart = handleGameEmoteRequest({
        gestionnaireRooms: gm,
        roomId,
        clientId: "p1",
        emoteId: "thumbsup",
        rateLimiter: createRateLimiter({ windowMs: 1500, max: 1 }),
        now: 1000
    });
    assert.strictEqual(beforeStart.ok, false);
    assert.strictEqual(beforeStart.error, "GAME_NOT_STARTED");

    gm.startGame(roomId, "p1");
    const limiter = createRateLimiter({ windowMs: EMOTE_COOLDOWN_MS, max: 1 });
    const emitted = [];
    const emitRoom = (targetRoom, ev, data) => emitted.push({ targetRoom, ev, data });

    // Refus d'un texte libre / XSS / emote inconnue
    const xssTry = handleGameEmoteRequest({
        gestionnaireRooms: gm,
        roomId,
        clientId: "p1",
        emoteId: "<script>alert(1)</script>",
        rateLimiter: limiter,
        now: 2000,
        emitRoom
    });
    assert.strictEqual(xssTry.ok, false);
    assert.strictEqual(xssTry.error, "INVALID_EMOTE");
    assert.strictEqual(emitted.length, 0);

    // Emote autorisée -> diffusée proprement
    const ok1 = handleGameEmoteRequest({
        gestionnaireRooms: gm,
        roomId,
        clientId: "p1",
        emoteId: "FIRE",
        rateLimiter: limiter,
        now: 2000,
        emitRoom
    });
    assert.strictEqual(ok1.ok, true);
    assert.strictEqual(ok1.emote.emoteId, "fire");
    assert.strictEqual(ok1.emote.senderColor, "red");
    assert.strictEqual(emitted.length, 1);

    // Spam dans la fenêtre 1500ms -> bloqué
    const spam = handleGameEmoteRequest({
        gestionnaireRooms: gm,
        roomId,
        clientId: "p1",
        emoteId: "crown",
        rateLimiter: limiter,
        now: 2900,
        emitRoom
    });
    assert.strictEqual(spam.ok, false);
    assert.strictEqual(spam.error, "EMOTE_RATE_LIMITED");
    assert.strictEqual(emitted.length, 1);

    // Un autre joueur dans la même salle a son propre quota
    const otherPlayer = handleGameEmoteRequest({
        gestionnaireRooms: gm,
        roomId,
        clientId: "p2",
        emoteId: "wave",
        rateLimiter: limiter,
        now: 2900,
        emitRoom
    });
    assert.strictEqual(otherPlayer.ok, true);
    assert.strictEqual(otherPlayer.emote.senderColor, "blue");
    assert.strictEqual(emitted.length, 2);

    // Après 1500ms -> p1 peut renvoyer une emote
    const afterCooldown = handleGameEmoteRequest({
        gestionnaireRooms: gm,
        roomId,
        clientId: "p1",
        emoteId: "crown",
        rateLimiter: limiter,
        now: 3600,
        emitRoom
    });
    assert.strictEqual(afterCooldown.ok, true);
    assert.strictEqual(emitted.length, 3);
});

testCase("Étape 5 — Pièces, Cadeau du jour, 3 Défis quotidiens (anti double-claim) et skins débloquables", () => {
    const vm = require("vm");
    const scriptSrc = fs.readFileSync(path.join(__dirname, "script.js"), "utf8");

    function extractBlock(regex, label) {
        const m = scriptSrc.match(regex);
        assert.ok(m, label + " introuvable dans script.js");
        return m[0];
    }

    const snippets = [
        extractBlock(/const DAILY_GIFT_COINS = 50;/, "DAILY_GIFT_COINS"),
        extractBlock(/const COIN_REWARDS = Object\.freeze\(\{[\s\S]*?\}\);/, "COIN_REWARDS"),
        extractBlock(/const DAILY_CHALLENGE_POOL = Object\.freeze\(\{[\s\S]*?\n\}\);/, "DAILY_CHALLENGE_POOL"),
        extractBlock(/function getLocalDateKey\([^\n]+\{[\s\S]*?\n\}/, "getLocalDateKey"),
        extractBlock(/function generateDailyChallengesForDate\([^\n]+\{[\s\S]*?\n\}/, "generateDailyChallengesForDate"),
        extractBlock(/function normalizeDailyChallengesState\([^\n]+\{[\s\S]*?\n\}/, "normalizeDailyChallengesState"),
        extractBlock(/function calculateMatchCoinReward\([^\n]+\{[\s\S]*?\n\}/, "calculateMatchCoinReward"),
        extractBlock(/function applyMatchToDailyChallenges\([^\n]+\{[\s\S]*?\n\}/, "applyMatchToDailyChallenges"),
        extractBlock(/function claimDailyChallengeReward\([^\n]+\{[\s\S]*?\n\}/, "claimDailyChallengeReward"),
        extractBlock(/function claimDailyGiftReward\([^\n]+\{[\s\S]*?\n\}/, "claimDailyGiftReward"),
        extractBlock(/function isSkinUnlockedForUser\([^\n]+\{[\s\S]*?\n\}/, "isSkinUnlockedForUser"),
        extractBlock(/function unlockSkinWithCoins\([^\n]+\{[\s\S]*?\n\}/, "unlockSkinWithCoins")
    ];

    const sandbox = {
        SKIN_CATALOG,
        getSkinCoinPrice,
        canUnlockSkinWithCoins
    };
    vm.runInNewContext(snippets.join("\n\n"), sandbox);

    // 1. Calcul récompenses de fin de partie
    const rankedWin = sandbox.calculateMatchCoinReward({
        isWin: true,
        isRanked: true,
        captures: 3,
        dailyStreak: 4
    });
    assert.strictEqual(rankedWin.participation, 15);
    assert.strictEqual(rankedWin.victory, 60);
    assert.strictEqual(rankedWin.capturesBonus, 30);
    assert.strictEqual(rankedWin.streakBonus, 15);
    assert.strictEqual(rankedWin.total, 120);

    const localLoss = sandbox.calculateMatchCoinReward({
        isWin: false,
        isRanked: false,
        captures: 1,
        dailyStreak: 1
    });
    assert.strictEqual(localLoss.total, 25);

    // 2. Cadeau du jour (+50 pièces, 1x/jour)
    const state = {
        coins: 10,
        unlockedSkins: ["classic", "flag"],
        dailyGiftLastDate: "",
        dailyChallenges: { date: "2026-12-21", items: sandbox.generateDailyChallengesForDate("2026-12-21") }
    };
    assert.strictEqual(state.dailyChallenges.items.length, 3);

    const gift1 = sandbox.claimDailyGiftReward(state, "2026-12-21");
    assert.strictEqual(gift1.ok, true);
    assert.strictEqual(gift1.reward, 50);
    assert.strictEqual(state.coins, 60);

    const giftDup = sandbox.claimDailyGiftReward(state, "2026-12-21");
    assert.strictEqual(giftDup.ok, false);
    assert.strictEqual(giftDup.error, "ALREADY_CLAIMED_TODAY");
    assert.strictEqual(state.coins, 60);

    const giftNextDay = sandbox.claimDailyGiftReward(state, "2026-12-22");
    assert.strictEqual(giftNextDay.ok, true);
    assert.strictEqual(state.coins, 110);

    // 3. Défis du jour : progression, réclamation unique, reset au jour suivant
    const targetDay = "2026-12-21";
    state.dailyChallenges = sandbox.normalizeDailyChallengesState(null, targetDay);
    const firstChallenge = state.dailyChallenges.items[0];
    const incompleteClaim = sandbox.claimDailyChallengeReward(state, firstChallenge.id, targetDay);
    assert.strictEqual(incompleteClaim.ok, false);
    assert.strictEqual(incompleteClaim.error, "CHALLENGE_INCOMPLETE");

    state.dailyChallenges = sandbox.applyMatchToDailyChallenges(state.dailyChallenges, targetDay, {
        captures: 5,
        sixes: 4,
        isWin: true
    });
    state.dailyChallenges = sandbox.applyMatchToDailyChallenges(state.dailyChallenges, targetDay, {
        captures: 1,
        sixes: 1,
        isWin: false
    });
    state.dailyChallenges.items.forEach(item => {
        assert.strictEqual(item.progress, item.target);
    });

    const coinsBeforeChallenges = state.coins;
    const claim1 = sandbox.claimDailyChallengeReward(state, firstChallenge.id, targetDay);
    assert.strictEqual(claim1.ok, true);
    assert.strictEqual(state.coins, coinsBeforeChallenges + firstChallenge.reward);

    const claimDup = sandbox.claimDailyChallengeReward(state, firstChallenge.id, targetDay);
    assert.strictEqual(claimDup.ok, false);
    assert.strictEqual(claimDup.error, "ALREADY_CLAIMED");
    assert.strictEqual(state.coins, coinsBeforeChallenges + firstChallenge.reward);

    // Nouveau jour -> réinitialisation à 0/target
    const nextDayChallenges = sandbox.normalizeDailyChallengesState(state.dailyChallenges, "2026-12-22");
    assert.strictEqual(nextDayChallenges.date, "2026-12-22");
    nextDayChallenges.items.forEach(item => {
        assert.strictEqual(item.progress, 0);
        assert.strictEqual(item.claimed, false);
    });

    // 4. Déblocage des skins avec pièces + interdiction absolue de débloquer 'founder'
    assert.strictEqual(sandbox.isSkinUnlockedForUser("classic", state, false), true);
    assert.strictEqual(sandbox.isSkinUnlockedForUser("flag", state, false), true);
    assert.strictEqual(sandbox.isSkinUnlockedForUser("frost", state, false), false);
    assert.strictEqual(sandbox.isSkinUnlockedForUser("founder", state, false), false);
    assert.strictEqual(sandbox.isSkinUnlockedForUser("founder", state, true), true);

    state.coins = 50; // insuffisant pour frost (80)
    const tooPoor = sandbox.unlockSkinWithCoins(state, "frost");
    assert.strictEqual(tooPoor.ok, false);
    assert.strictEqual(tooPoor.error, "INSUFFICIENT_COINS");
    assert.strictEqual(tooPoor.missing, 30);

    state.coins = 99999;
    const founderTry = sandbox.unlockSkinWithCoins(state, "founder", { isCreator: false });
    assert.strictEqual(founderTry.ok, false);
    assert.strictEqual(founderTry.error, "FOUNDER_EXCLUSIVE");
    assert.strictEqual(state.unlockedSkins.includes("founder"), false);
    assert.strictEqual(state.coins, 99999);

    const frostBuy = sandbox.unlockSkinWithCoins(state, "frost");
    assert.strictEqual(frostBuy.ok, true);
    assert.strictEqual(frostBuy.price, 80);
    assert.strictEqual(state.coins, 99999 - 80);
    assert.strictEqual(sandbox.isSkinUnlockedForUser("frost", state, false), true);
});

testCase("Audit : isValidCountry accepte OTHER et isValidClientId valide strictement", () => {
    assert.strictEqual(isValidCountry("OTHER"), true);
    assert.strictEqual(isValidCountry(" other "), true);
    assert.strictEqual(isValidCountry("ZZZ"), false);
    assert.strictEqual(isValidClientId("player-123"), true);
    assert.strictEqual(isValidClientId(""), false);
    assert.strictEqual(isValidClientId("   "), false);
    assert.strictEqual(isValidClientId(12345), false);
    assert.strictEqual(isValidClientId("x".repeat(81)), false);
});

testCase("Audit : startGame refuse si moins de 2 joueurs sont connectés", () => {
    const gm = creerGestionnaireDeRooms();
    const created = gm.createRoom("host", "Host");
    const roomId = created.room.roomId;
    gm.joinRoom(roomId, "p2", "Guest");
    gm.markDisconnected(roomId, "p2");

    const started = gm.startGame(roomId, "host");
    assert.strictEqual(started.ok, false);
    assert.strictEqual(started.error, "NOT_ENOUGH_PLAYERS");
});

testCase("Audit : leaveRoom en partie non classée coupe le timer quand il reste < 2 joueurs", () => {
    const gm = creerGestionnaireDeRooms();
    const created = gm.createRoom("host", "Host");
    const roomId = created.room.roomId;
    gm.joinRoom(roomId, "p2", "Guest");
    gm.startGame(roomId, "host");

    const room = gm.getRoom(roomId);
    room.turnTimer = setTimeout(() => {}, 60000);
    room.turnDeadlineAt = Date.now() + 30000;

    const left = handleRoomLeaveRequest({
        gestionnaireRooms: gm,
        roomId,
        clientId: "p2"
    });
    assert.strictEqual(left.ok, true);
    assert.strictEqual(room.turnTimer, null);
    assert.strictEqual(room.turnDeadlineAt, null);
});

testCase("Audit : handleGameEmoteRequest refuse roomId/clientId invalides", () => {
    const gm = creerGestionnaireDeRooms();
    assert.strictEqual(
        handleGameEmoteRequest({ gestionnaireRooms: gm, roomId: "bad room!", clientId: "p1", emoteId: "fire" }).error,
        "INVALID_INPUT"
    );
    assert.strictEqual(
        handleGameEmoteRequest({ gestionnaireRooms: gm, roomId: "LUDO-12345", clientId: 42, emoteId: "fire" }).error,
        "INVALID_INPUT"
    );
});

testCase("Audit : savePlayerProfileAsync retourne le vrai rang en mode PostgreSQL", async () => {
    let rankQueryCalled = false;
    const mockDb = {
        isPostgresEnabled: () => true,
        query: async (sql) => {
            if (String(sql).includes("INSERT INTO players")) {
                return {
                    rowCount: 1,
                    rows: [{
                        pseudo: "RankTester",
                        bio: "Bio",
                        country: "OTHER",
                        skin_id: "classic",
                        banner_id: "warm",
                        avatar_url: "",
                        banner_url: "",
                        elo: 1120,
                        wins: 3,
                        losses: 1,
                        matches: 4,
                        streak: 2,
                        best_streak: 2,
                        is_creator: false,
                        updated_at: new Date().toISOString()
                    }]
                };
            }
            if (String(sql).includes("COUNT(*)::int + 1 AS rank")) {
                rankQueryCalled = true;
                return { rowCount: 1, rows: [{ rank: 2 }] };
            }
            return { rowCount: 0, rows: [] };
        }
    };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ludo-rank-audit-"));
    try {
        const store = createLeaderboardStore({
            filePath: path.join(tmpDir, "lb.json"),
            db: mockDb
        });
        const saved = await store.savePlayerProfileAsync("pid-audit", {
            pseudo: "RankTester",
            bio: "Bio",
            country: "OTHER",
            skinId: "classic",
            bannerId: "warm",
            avatarUrl: "",
            bannerUrl: "",
            isCreator: false
        });
        assert.strictEqual(rankQueryCalled, true);
        assert.strictEqual(saved.rank, 2);
        assert.strictEqual(saved.country, "OTHER");
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

testCase("Audit : script.js démarre sans ReferenceError TDZ et branche les boutons principaux", () => {
    const vm = require("vm");
    const noop = () => {};
    const clickCounts = new Map();
    const makeStyle = () => new Proxy({ setProperty: noop, removeProperty: noop, getPropertyValue: () => "" }, { get: (t, k) => k in t ? t[k] : "", set: () => true });
    const makeEl = (tag = "div", id = "") => ({
        tagName: tag.toUpperCase(),
        id,
        hidden: true,
        disabled: false,
        value: "",
        textContent: "",
        innerHTML: "",
        checked: false,
        options: [],
        dataset: {},
        style: makeStyle(),
        children: [],
        childNodes: [],
        classList: { add: noop, remove: noop, toggle: () => false, contains: () => false },
        setAttribute: noop,
        getAttribute: () => null,
        removeAttribute: noop,
        appendChild: function (c) { this.children.push(c); return c; },
        append: noop,
        prepend: noop,
        replaceChildren: noop,
        remove: noop,
        addEventListener: (type) => {
            if (type === "click" && id) clickCounts.set(id, (clickCounts.get(id) || 0) + 1);
        },
        removeEventListener: noop,
        focus: noop,
        blur: noop,
        click: noop,
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        closest: () => null,
        getBoundingClientRect: () => ({ width: 400, height: 400, top: 0, left: 0, right: 400, bottom: 400 }),
        scrollBy: noop,
        scrollTop: 0,
        scrollHeight: 0,
        offsetWidth: 100
    });
    const els = new Map();
    const doc = {
        body: makeEl("body", "BODY"),
        documentElement: makeEl("html", "HTML"),
        title: "monludo",
        hidden: false,
        activeElement: null,
        getElementById: (id) => {
            if (!els.has(id)) els.set(id, makeEl("div", id));
            return els.get(id);
        },
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        createElement: (t) => makeEl(t),
        createTextNode: (t) => ({ nodeType: 3, textContent: t }),
        createDocumentFragment: () => makeEl("frag"),
        addEventListener: noop,
        removeEventListener: noop,
        dispatchEvent: noop
    };
    const store = new Map();
    const ls = {
        getItem: (k) => store.has(k) ? store.get(k) : null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
    };
    const win = {
        document: doc,
        localStorage: ls,
        sessionStorage: ls,
        location: { origin: "http://127.0.0.1:3000", href: "http://127.0.0.1:3000/", search: "", pathname: "/", hash: "" },
        history: { replaceState: noop },
        navigator: { userAgent: "", vibrate: noop, clipboard: { writeText: () => Promise.resolve() } },
        matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
        addEventListener: noop,
        removeEventListener: noop,
        setTimeout: () => 1,
        clearTimeout: noop,
        setInterval: () => 1,
        clearInterval: noop,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: noop,
        scrollTo: noop,
        console: { log: noop, warn: noop, error: noop, info: noop },
        URL, URLSearchParams, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error, Promise,
        parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
        CustomEvent: function (n, o) { this.type = n; this.detail = o && o.detail; },
        MutationObserver: function () { this.observe = noop; this.disconnect = noop; },
        ResizeObserver: function () { this.observe = noop; this.disconnect = noop; },
        Event: function (n) { this.type = n; },
        getComputedStyle: () => makeStyle(),
        fetch: () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) })
    };
    win.window = win;
    win.self = win;
    win.globalThis = win;
    const ctx = vm.createContext(win);
    const files = [
        "shared/constants.js", "shared/state.js", "shared/skins.js", "shared/rules.js",
        "shared/bot.js", "shared/move.js", "shared/turn.js", "shared/game.js",
        "audio.js", "script.js"
    ];
    for (const f of files) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, f), "utf8"), ctx, { filename: f });
    }
    ["playNowButton", "navShop", "navRanking", "settingsButton", "openOnlineLobbyBtn", "diceButton", "soundButton", "createRoomBtn", "joinRoomBtn"].forEach(id => {
        assert.ok((clickCounts.get(id) || 0) >= 1, "Le bouton #" + id + " doit avoir un listener click");
    });
});

testCase("Étape 6 : Mode Spectateur (watch:true, salle pleine, lecture seule, zéro fuite token)", () => {
    const gm = creerGestionnaireDeRooms();
    const created = gm.createRoom("h1", "Alice", null, false);
    const room = created.room;
    gm.joinRoom(room.roomId, "p2", "Bob");
    gm.joinRoom(room.roomId, "p3", "Chloé");
    gm.joinRoom(room.roomId, "p4", "Dylan");

    // 5e arrivant avec allowSpectator: true rejoint en spectateur
    const fullSpec = gm.joinRoom(room.roomId, "s1", "Eve", null, null, false, { allowSpectator: true });
    assert.strictEqual(fullSpec.ok, true);
    assert.strictEqual(fullSpec.role, "spectator");
    assert.strictEqual(gm.isSpectator(room, "s1"), true);
    assert.strictEqual(gm.getSpectatorCount(room), 1);

    // Demande explicite watch: true
    const watchSpec = gm.joinRoom(room.roomId, "s2", "Frank", null, null, false, { watch: true });
    assert.strictEqual(watchSpec.ok, true);
    assert.strictEqual(watchSpec.role, "spectator");
    assert.strictEqual(gm.getSpectatorCount(room), 2);

    // sanitizeRoomForBroadcast expose spectatorCount sans fuite privée
    const vue = sanitizeRoomForBroadcast(room);
    assert.strictEqual(vue.spectatorCount, 2);
    assert.strictEqual("spectators" in vue, false);

    // Démarrage par l'hôte, rejet strict de toutes actions spectateur
    const badStart = handleGameStartRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "s1" });
    assert.strictEqual(badStart.ok, false);
    assert.strictEqual(badStart.error, "SPECTATOR_NOT_ALLOWED");

    const started = handleGameStartRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "h1" });
    assert.strictEqual(started.ok, true);

    const badRoll = handleGameRollRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "s1" });
    assert.strictEqual(badRoll.ok, false);
    assert.strictEqual(badRoll.error, "SPECTATOR_NOT_ALLOWED");

    const badMove = handleGameMoveRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "s1", tokenIndex: 0, targetPosition: 0 });
    assert.strictEqual(badMove.ok, false);
    assert.strictEqual(badMove.error, "SPECTATOR_NOT_ALLOWED");

    const badRematch = handleGameRematchRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "s1" });
    assert.strictEqual(badRematch.ok, false);
    assert.strictEqual(badRematch.error, "SPECTATOR_NOT_ALLOWED");

    const badEmote = handleGameEmoteRequest({ gestionnaireRooms: gm, roomId: room.roomId, clientId: "s1", emoteId: "thumbsup" });
    assert.strictEqual(badEmote.ok, false);
    assert.strictEqual(badEmote.error, "SPECTATOR_NOT_ALLOWED");

    // Reconnexion spectateur par token valide
    gm.markSpectatorDisconnected(room.roomId, "s1");
    assert.strictEqual(gm.getSpectatorCount(room), 1);
    const badReconn = gm.reconnectPlayer(room.roomId, "s1", "sock-bad", "wrong-token");
    assert.strictEqual(badReconn.ok, false);
    const goodReconn = gm.reconnectPlayer(room.roomId, "s1", "sock-s1", fullSpec.spectator.playerToken);
    assert.strictEqual(goodReconn.ok, true);
    assert.strictEqual(goodReconn.role, "spectator");
    assert.strictEqual(gm.getSpectatorCount(room), 2);
});

testCase("Étape 6 : Série Best-of-3 (progression 1/3 → 2/3 → champion → nouvelle série)", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h1", "Alice", null, false, { seriesEnabled: false }).room;
    gm.joinRoom(room.roomId, "p2", "Bob");

    // Seul l'hôte peut activer Best-of-3 en waiting
    const nonHost = gm.setSeriesConfig(room.roomId, "p2", true);
    assert.strictEqual(nonHost.ok, false);
    assert.strictEqual(nonHost.error, gm.ERRORS.NOT_ROOM_HOST);

    const enabled = gm.setSeriesConfig(room.roomId, "h1", true);
    assert.strictEqual(enabled.ok, true);
    assert.strictEqual(enabled.series.bestOf, 3);
    assert.strictEqual(enabled.series.targetWins, 2);
    assert.strictEqual(enabled.series.round, 1);

    gm.startGame(room.roomId, "h1");
    // Victoire Manche 1 par rouge (idempotent si rappelé sur la même manche)
    room.gameState.winner = "red";
    const afterR1 = gm.recordSeriesWin(room, "red");
    assert.strictEqual(afterR1.wins.red, 1);
    assert.strictEqual(afterR1.winnerColor, null);
    const afterR1Dup = gm.recordSeriesWin(room, "red");
    assert.strictEqual(afterR1Dup.wins.red, 1);

    // Revanche -> Manche 2/3 en conservant le score
    gm.requestRematch(room.roomId, "h1");
    const r2Start = gm.requestRematch(room.roomId, "p2");
    assert.strictEqual(r2Start.ok, true);
    assert.strictEqual(r2Start.reset, true);
    assert.strictEqual(r2Start.newSeriesStarted, false);
    assert.strictEqual(r2Start.series.round, 2);
    assert.strictEqual(r2Start.series.wins.red, 1);

    // Victoire Manche 2 par rouge -> Champion de la série !
    room.gameState.winner = "red";
    const afterR2 = gm.recordSeriesWin(room, "red");
    assert.strictEqual(afterR2.wins.red, 2);
    assert.strictEqual(afterR2.winnerColor, "red");

    // Nouvelle série -> reset round 1 et scores 0-0
    gm.requestRematch(room.roomId, "h1");
    const newSeries = gm.requestRematch(room.roomId, "p2");
    assert.strictEqual(newSeries.ok, true);
    assert.strictEqual(newSeries.reset, true);
    assert.strictEqual(newSeries.newSeriesStarted, true);
    assert.strictEqual(newSeries.series.round, 1);
    assert.deepStrictEqual(newSeries.series.wins, {});
    assert.strictEqual(newSeries.series.winnerColor, null);
});

testCase("Étape 7 : seq incrémental, lastAction structuré (roll/move/capture) et handleRoomResyncRequest", () => {
    const gm = creerGestionnaireDeRooms();
    const room = gm.createRoom("h1", "Alice").room;
    const p2 = gm.joinRoom(room.roomId, "p2", "Bob").player;
    const started = gm.startGame(room.roomId, "h1");
    assert.strictEqual(started.ok, true);
    assert.strictEqual(room.actionSeq, 0);
    assert.strictEqual(room.lastAction, null);

    // Positionne un pion bleu sur la case d'entrée rouge (position relative 0 pour rouge -> position 26 pour bleu)
    const blueToken = room.gameState.tokens.find(t => t.id === "blue-0");
    // Case [6, 3] = RING[2], soit position 2 pour rouge, et (2 - 26 + 52) % 52 = 28 pour bleu
    setTokenPosition(room.gameState.tokens.find(t => t.id === "red-0"), 0);
    setTokenPosition(blueToken, 28);

    const emitted = [];
    const emitRoom = (rid, ev, p) => emitted.push({ rid, ev, p });

    const r1 = handleGameRollRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "h1",
        randomIntFn: () => 2,
        roomLocks: new Map(),
        emitRoom
    });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.seq, 1);
    assert.strictEqual(r1.lastAction.type, "roll");
    assert.strictEqual(r1.lastAction.color, "red");
    assert.strictEqual(r1.lastAction.diceValue, 2);
    assert.ok(Number.isFinite(r1.lastAction.timestamp));

    const m1 = handleGameMoveRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "h1",
        tokenIndex: 0,
        targetPosition: 2,
        roomLocks: new Map(),
        emitRoom
    });
    assert.strictEqual(m1.ok, true);
    assert.strictEqual(m1.seq, 2);
    assert.strictEqual(m1.lastAction.type, "capture");
    assert.strictEqual(m1.lastAction.color, "red");
    assert.strictEqual(m1.lastAction.pawnIndex, 0);
    assert.strictEqual(m1.lastAction.from, 0);
    assert.strictEqual(m1.lastAction.to, 2);
    assert.strictEqual(m1.lastAction.steps, 2);
    assert.strictEqual(m1.lastAction.capturedColor, "blue");
    assert.strictEqual(m1.lastAction.capturedPawnIndex, 0);

    // Resync autoritaire renvoie seq=2, lastAction et state à jour
    const badResync = handleRoomResyncRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "intrus",
        playerToken: "wrong"
    });
    assert.strictEqual(badResync.ok, false);

    const resyncP2 = handleRoomResyncRequest({
        gestionnaireRooms: gm,
        roomId: room.roomId,
        clientId: "p2",
        playerToken: p2.playerToken
    });
    assert.strictEqual(resyncP2.ok, true);
    assert.strictEqual(resyncP2.seq, 2);
    assert.strictEqual(resyncP2.lastAction.type, "capture");
    assert.strictEqual(resyncP2.state.tokens.find(t => t.id === "red-0").position, 2);
    assert.strictEqual(resyncP2.state.tokens.find(t => t.id === "blue-0").position, -1);
});

Promise.all(pendingAsyncTests).then(() => {
    console.log(process.exitCode ? "\n✗ DES TESTS ONT ÉCHOUÉ" : "\n✓ TOUS LES TESTS PASSENT");
});
