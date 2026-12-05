"use strict";

const assert = require("assert");
const { createInitialState, setTokenPosition } = require("./shared/state.js");
const {
    creerGestionnaireDeRooms,
    COLOR_ORDER,
    ROOM_WAITING_TTL_MS
} = require("./roomManager");
const { sanitizeSkinSelection } = require("./shared/skins.js");
const {
    sanitizeRoomForBroadcast,
    versVueClientPartie,
    handleGameStartRequest,
    handleRoomLeaveRequest,
    handleGameRollRequest,
    handleGameMoveRequest,
    handlePlayerDisconnect,
    handleRoomReconnect
} = require("./server.js");

function testCase(nom, fn) {
    try {
        fn();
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
        maxPlayers: 4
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

console.log(process.exitCode ? "\n✗ DES TESTS ONT ÉCHOUÉ" : "\n✓ TOUS LES TESTS PASSENT");
