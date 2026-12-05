"use strict";

const assert = require("assert");
const { io: createClient } = require("socket.io-client");
const { httpServer, io } = require("./server.js");

function emitAck(socket, event, payload) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Timeout ack pour " + event)), 5000);
        socket.emit(event, payload, (res) => {
            clearTimeout(timer);
            resolve(res);
        });
    });
}

function waitForEvent(socket, event, predicate = () => true) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off(event, handler);
            reject(new Error("Timeout événement " + event));
        }, 5000);
        function handler(payload) {
            if (predicate(payload)) {
                clearTimeout(timer);
                socket.off(event, handler);
                resolve(payload);
            }
        }
        socket.on(event, handler);
    });
}

function connectClient(url) {
    return new Promise((resolve, reject) => {
        const socket = createClient(url, {
            transports: ["websocket"],
            forceNew: true,
            reconnection: false
        });
        const timer = setTimeout(() => reject(new Error("Timeout connexion client")), 5000);
        socket.once("connect", () => {
            clearTimeout(timer);
            resolve(socket);
        });
        socket.once("connect_error", (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

async function runE2E() {
    console.log("E2E SOCKET.IO — tests");
    let passed = 0;
    const sockets = [];

    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = httpServer.address().port;
    const url = "http://127.0.0.1:" + port;

    function check(name, fn) {
        return fn().then(() => {
            passed += 1;
            console.log("  ✓ " + name);
        });
    }

    try {
        const clientA = await connectClient(url);
        const clientB = await connectClient(url);
        const clientC = await connectClient(url);
        const clientD = await connectClient(url);
        sockets.push(clientA, clientB, clientC, clientD);

        let roomId = null;
        let tokenA = null;
        let officialState = null;

        await check("ROOM_CREATE et ROOM_JOIN renvoient playerToken privé sans fuite dans PLAYER_JOINED", async () => {
            const createRes = await emitAck(clientA, "ROOM_CREATE", {
                clientId: "client-a",
                name: "Alice",
                skinId: "frost"
            });
            assert.strictEqual(createRes.ok, true);
            assert.strictEqual(typeof createRes.you.playerToken, "string");
            assert.strictEqual(createRes.you.playerToken.length, 48);
            assert.strictEqual(createRes.you.color, "red");
            assert.strictEqual(createRes.room.players[0].skinId, "frost");
            assert.strictEqual(createRes.room.players[0].skinFlag, null);
            roomId = createRes.room.roomId;
            tokenA = createRes.you.playerToken;

            const listRes = await emitAck(clientD, "ROOM_LIST", {});
            assert.strictEqual(listRes.ok, true);
            assert.deepStrictEqual(listRes.rooms, [{
                roomId: roomId,
                hostName: "Alice",
                playerCount: 1,
                maxPlayers: 4
            }]);
            assert.strictEqual("clientId" in listRes.rooms[0], false);
            assert.strictEqual("playerToken" in listRes.rooms[0], false);
            assert.strictEqual("socketId" in listRes.rooms[0], false);

            const joinedPromise = waitForEvent(clientA, "PLAYER_JOINED", p => p.players.length === 2);
            const joinB = await emitAck(clientB, "ROOM_JOIN", {
                roomId,
                clientId: "client-b",
                name: "Bob",
                skinId: "flag",
                skinFlag: "ci"
            });
            assert.strictEqual(joinB.ok, true);
            assert.strictEqual(typeof joinB.you.playerToken, "string");
            assert.strictEqual(joinB.you.color, "blue");

            const joinedPayload = await joinedPromise;
            assert.strictEqual("hostClientId" in joinedPayload, false);
            assert.strictEqual(joinedPayload.players.find(p => p.color === "blue").skinId, "flag");
            assert.strictEqual(joinedPayload.players.find(p => p.color === "blue").skinFlag, "CI");
            joinedPayload.players.forEach(p => {
                assert.strictEqual("playerToken" in p, false);
                assert.strictEqual("socketId" in p, false);
                assert.strictEqual("clientId" in p, false);
            });

            const joinC = await emitAck(clientC, "ROOM_JOIN", { roomId, clientId: "client-c", name: "Carla" });
            const joinD = await emitAck(clientD, "ROOM_JOIN", { roomId, clientId: "client-d", name: "Dan" });
            assert.strictEqual(joinC.ok, true);
            assert.strictEqual(joinD.ok, true);
        });

        await check("GAME_CHAT_MESSAGE est refusé avant le démarrage de la partie", async () => {
            const waitingChat = await emitAck(clientA, "GAME_CHAT_MESSAGE", {
                roomId,
                clientId: "client-a",
                text: "pas encore en jeu"
            });
            assert.strictEqual(waitingChat.ok, false);
            assert.strictEqual(waitingChat.error, "GAME_NOT_STARTED");
        });

        await check("GAME_START refuse un non-hôte et accepte l'hôte avec diffusion GAME_STARTED", async () => {
            const badStart = await emitAck(clientB, "GAME_START", { roomId, clientId: "client-b" });
            assert.strictEqual(badStart.ok, false);
            assert.strictEqual(badStart.error, "NOT_ROOM_HOST");

            const pA = waitForEvent(clientA, "GAME_STARTED");
            const pB = waitForEvent(clientB, "GAME_STARTED");
            const startRes = await emitAck(clientA, "GAME_START", { roomId, clientId: "client-a" });
            assert.strictEqual(startRes.ok, true);

            const [startedA, startedB] = await Promise.all([pA, pB]);
            assert.strictEqual(startedA.state.currentPlayerIndex, 0);
            assert.strictEqual(startedB.state.tokens.length, 16);
            startedA.players.forEach(p => {
                assert.strictEqual("clientId" in p, false);
                assert.strictEqual("socketId" in p, false);
                assert.strictEqual("playerToken" in p, false);
            });
            officialState = startedA.state;
        });

        await check("anti-usurpation réseau: client B ne peut pas lancer le dé avec le clientId de A", async () => {
            const spoofRoll = await emitAck(clientB, "GAME_ROLL_REQUEST", { roomId, clientId: "client-a" });
            assert.strictEqual(spoofRoll.ok, false);
            assert.strictEqual(spoofRoll.error, "UNAUTHORIZED");
        });

        await check("GAME_CHAT_MESSAGE nettoie le texte, diffuse aux membres et refuse l'usurpation", async () => {
            const chatWaitA = waitForEvent(clientA, "GAME_CHAT_MESSAGE");
            const chatWaitB = waitForEvent(clientB, "GAME_CHAT_MESSAGE");
            const sent = await emitAck(clientA, "GAME_CHAT_MESSAGE", {
                roomId,
                clientId: "client-a",
                text: "Bonjour <script>alert('x')</script>"
            });
            assert.strictEqual(sent.ok, true);
            const [messageA, messageB] = await Promise.all([chatWaitA, chatWaitB]);
            assert.deepStrictEqual(messageA, messageB);
            assert.strictEqual(messageA.senderName, "Alice");
            assert.strictEqual(messageA.senderColor, "red");
            assert.strictEqual(messageA.text, "Bonjour alert('x')");
            assert.ok(Number.isFinite(Date.parse(messageA.timestamp)));
            assert.strictEqual("playerToken" in messageA, false);
            assert.strictEqual("socketId" in messageA, false);

            const longMessageWaitA = waitForEvent(clientA, "GAME_CHAT_MESSAGE", p => p.senderName === "Bob");
            const longMessageWaitB = waitForEvent(clientB, "GAME_CHAT_MESSAGE", p => p.senderName === "Bob");
            const longMessage = await emitAck(clientB, "GAME_CHAT_MESSAGE", {
                roomId,
                clientId: "client-b",
                text: "x".repeat(240)
            });
            assert.strictEqual(longMessage.ok, true);
            const [longA, longB] = await Promise.all([longMessageWaitA, longMessageWaitB]);
            assert.deepStrictEqual(longA, longB);
            assert.strictEqual(longA.text.length, 200);

            const rateLimited = await emitAck(clientB, "GAME_CHAT_MESSAGE", {
                roomId,
                clientId: "client-b",
                text: "trop rapide"
            });
            assert.strictEqual(rateLimited.ok, false);
            assert.strictEqual(rateLimited.error, "CHAT_RATE_LIMITED");

            const spoofedChat = await emitAck(clientC, "GAME_CHAT_MESSAGE", {
                roomId,
                clientId: "client-a",
                text: "message usurpé"
            });
            assert.strictEqual(spoofedChat.ok, false);
            assert.strictEqual(spoofedChat.error, "UNAUTHORIZED");
        });

        await check("boucle réelle GAME_ROLL_REQUEST -> GAME_ROLL_RESULT puis GAME_MOVE_REQUEST -> GAME_MOVE_RESULT", async () => {
            const clientsByColor = {
                red: { socket: clientA, clientId: "client-a", color: "red" },
                blue: { socket: clientB, clientId: "client-b", color: "blue" },
                green: { socket: clientC, clientId: "client-c", color: "green" },
                yellow: { socket: clientD, clientId: "client-d", color: "yellow" }
            };
            const clientsByIndex = officialState.activePlayers.map(color => clientsByColor[color]);

            let moved = false;
            for (let attempt = 0; attempt < 100 && !moved; attempt++) {
                const actor = clientsByIndex[officialState.currentPlayerIndex];
                const rollWaitA = waitForEvent(clientA, "GAME_ROLL_RESULT");
                const rollWaitB = waitForEvent(clientB, "GAME_ROLL_RESULT");
                const rollRes = await emitAck(actor.socket, "GAME_ROLL_REQUEST", { roomId, clientId: actor.clientId });
                assert.strictEqual(rollRes.ok, true);
                const [rollA, rollB] = await Promise.all([rollWaitA, rollWaitB]);
                assert.strictEqual(rollA.diceValue, rollB.diceValue);
                officialState = rollA.state;

                if (officialState.diceRolled) {
                    const moveWaitA = waitForEvent(clientA, "GAME_MOVE_RESULT");
                    const moveWaitB = waitForEvent(clientB, "GAME_MOVE_RESULT");
                    const moveRes = await emitAck(actor.socket, "GAME_MOVE_REQUEST", {
                        roomId,
                        clientId: actor.clientId,
                        tokenIndex: 0,
                        targetPosition: 0
                    });
                    assert.strictEqual(moveRes.ok, true);
                    const [moveA, moveB] = await Promise.all([moveWaitA, moveWaitB]);
                    officialState = moveA.state;
                    assert.strictEqual(moveB.state.tokens.find(t => t.color === actor.color && t.tokenIndex === 0).position, 0);
                    moved = true;
                }
            }
            assert.strictEqual(moved, true, "Aucun 6 obtenu en 100 lancers");
        });

        await check("disconnect en partie -> PLAYER_DISCONNECTED, ROOM_RECONNECT protégé par token, resync et reprise de jeu", async () => {
            const discWait = waitForEvent(clientB, "PLAYER_DISCONNECTED", p => p.player && p.player.color === "red");
            clientA.disconnect();
            const discPayload = await discWait;
            assert.strictEqual(discPayload.player.connected, false);

            const clientA2 = await connectClient(url);
            sockets.push(clientA2);

            const badReconn = await emitAck(clientA2, "ROOM_RECONNECT", {
                roomId,
                clientId: "client-a",
                playerToken: "mauvais-token"
            });
            assert.strictEqual(badReconn.ok, false);
            assert.strictEqual(badReconn.error, "INVALID_PLAYER_TOKEN");

            const resyncWait = waitForEvent(clientA2, "STATE_RESYNC_AFTER_RECONNECT");
            const peerWait = waitForEvent(clientB, "PLAYER_RECONNECTED", p => p.player && p.player.color === "red");
            const okReconn = await emitAck(clientA2, "ROOM_RECONNECT", {
                roomId,
                clientId: "client-a",
                playerToken: tokenA,
                skinId: "gold"
            });
            assert.strictEqual(okReconn.ok, true);
            assert.strictEqual(okReconn.you.color, "red");

            const [resyncPayload, peerPayload] = await Promise.all([resyncWait, peerWait]);
            assert.strictEqual(resyncPayload.you.color, "red");
            assert.deepStrictEqual(
                resyncPayload.room.players.find(p => p.color === "red").skinId,
                "gold"
            );
            assert.strictEqual(resyncPayload.room.players.find(p => p.color === "red").skinFlag, null);
            assert.strictEqual(peerPayload.player.connected, true);
            officialState = resyncPayload.state;

            // Si le tour est sur un autre joueur, on avance ou on complète son coup jusqu'à ce que client-a soit actif
            const otherClients = {
                blue: { socket: clientB, clientId: "client-b" },
                green: { socket: clientC, clientId: "client-c" },
                yellow: { socket: clientD, clientId: "client-d" }
            };
            const redTurnIndex = officialState.activePlayers.indexOf("red");
            for (let step = 0; step < 60 && officialState.currentPlayerIndex !== redTurnIndex; step++) {
                const activeColor = officialState.activePlayers[officialState.currentPlayerIndex];
                const actor = otherClients[activeColor];
                if (officialState.diceRolled) {
                    const legal = officialState.legalMoves[0];
                    const mv = await emitAck(actor.socket, "GAME_MOVE_REQUEST", {
                        roomId,
                        clientId: actor.clientId,
                        tokenIndex: legal.tokenIndex,
                        targetPosition: legal.to
                    });
                    assert.strictEqual(mv.ok, true);
                    officialState = mv.state;
                } else {
                    const rl = await emitAck(actor.socket, "GAME_ROLL_REQUEST", { roomId, clientId: actor.clientId });
                    assert.strictEqual(rl.ok, true);
                    officialState = rl.state;
                }
            }

            if (officialState.activePlayers[officialState.currentPlayerIndex] === "red" && !officialState.diceRolled) {
                const rollAfterReconn = await emitAck(clientA2, "GAME_ROLL_REQUEST", { roomId, clientId: "client-a" });
                assert.strictEqual(rollAfterReconn.ok, true);
                assert.ok(rollAfterReconn.diceValue >= 1 && rollAfterReconn.diceValue <= 6);
            } else if (officialState.activePlayers[officialState.currentPlayerIndex] === "red" && officialState.diceRolled) {
                const legal = officialState.legalMoves[0];
                const moveAfterReconn = await emitAck(clientA2, "GAME_MOVE_REQUEST", {
                    roomId,
                    clientId: "client-a",
                    tokenIndex: legal.tokenIndex,
                    targetPosition: legal.to
                });
                assert.strictEqual(moveAfterReconn.ok, true);
            }
        });

        console.log("\n✓ " + passed + " tests E2E réussis, 0 échec(s).");
    } finally {
        sockets.forEach(s => {
            try { s.disconnect(); } catch (_) {}
        });
        await new Promise((resolve) => io.close(() => resolve()));
        if (httpServer.listening) {
            await new Promise((resolve) => httpServer.close(() => resolve()));
        }
    }
}

runE2E().catch((err) => {
    console.error("✗ ÉCHEC E2E:", err);
    process.exitCode = 1;
});
