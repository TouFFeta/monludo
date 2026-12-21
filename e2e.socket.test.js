"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { io: createClient } = require("socket.io-client");
const { RING, PLAYERS, TOKEN_STATE } = require("./shared/constants.js");
const { httpServer, io, rankedQueue, leaderboardStore } = require("./server.js");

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
                maxPlayers: 4,
                spectatorCount: 0,
                seriesBestOf: 1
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
            assert.strictEqual(longA.text.length, 180);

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

        await check("CREATOR_VERIFY, CREATOR_CHECK_PROOF, anti-spoofing isCreator brut et reconnexion Fondateur", async () => {
            const originalSecret = process.env.CREATOR_SECRET_CODE;
            try {
                // 1. Non configuré → CREATOR_NOT_CONFIGURED
                delete process.env.CREATOR_SECRET_CODE;
                const unconfClient = await connectClient(url);
                sockets.push(unconfClient);
                const unconfRes = await emitAck(unconfClient, "CREATOR_VERIFY", { code: "nimporte" });
                assert.strictEqual(unconfRes.ok, false);
                assert.strictEqual(unconfRes.error, "CREATOR_NOT_CONFIGURED");

                // 2. Configuré côté env (jamais en dur dans le code app)
                const testSecret = "test-secret-" + Date.now();
                process.env.CREATOR_SECRET_CODE = testSecret;

                // Mauvais code refusé
                const wrongRes = await emitAck(unconfClient, "CREATOR_VERIFY", { code: "mauvais-code" });
                assert.strictEqual(wrongRes.ok, false);
                assert.strictEqual(wrongRes.error, "INVALID_CODE");

                // Bon code accepté → retourne creatorProof signé HMAC
                const okVerify = await emitAck(unconfClient, "CREATOR_VERIFY", { code: testSecret });
                assert.strictEqual(okVerify.ok, true);
                assert.strictEqual(typeof okVerify.creatorProof, "string");
                assert.ok(okVerify.creatorProof.startsWith("v1."));

                // CREATOR_CHECK_PROOF vérifie cryptographiquement le proof
                const checkGood = await emitAck(unconfClient, "CREATOR_CHECK_PROOF", { creatorProof: okVerify.creatorProof });
                assert.deepStrictEqual(checkGood, { ok: true, isCreator: true });
                const checkBad = await emitAck(unconfClient, "CREATOR_CHECK_PROOF", { creatorProof: okVerify.creatorProof + "00" });
                assert.deepStrictEqual(checkBad, { ok: true, isCreator: false });

                // Rate limit (5 tentatives max / 60s : on est déjà à 3 sur cette IP)
                await emitAck(unconfClient, "CREATOR_VERIFY", { code: "x" });
                await emitAck(unconfClient, "CREATOR_VERIFY", { code: "y" });
                const rateLimited = await emitAck(unconfClient, "CREATOR_VERIFY", { code: testSecret });
                assert.strictEqual(rateLimited.ok, false);
                assert.strictEqual(rateLimited.error, "RATE_LIMITED");

                // 3. Client malveillant envoyant isCreator: true brut sans proof → ignoré & skin founder rétrogradé
                const spoofer = await connectClient(url);
                sockets.push(spoofer);
                const spoofCreate = await emitAck(spoofer, "ROOM_CREATE", {
                    clientId: "spoofer-1",
                    name: "FauxFondateur",
                    isCreator: true,
                    skinId: "founder"
                });
                assert.strictEqual(spoofCreate.ok, true);
                assert.strictEqual(spoofCreate.you.isCreator, false);
                assert.strictEqual(spoofCreate.room.players[0].isCreator, false);
                assert.strictEqual(spoofCreate.room.players[0].skinId, "classic");

                // 4. Un vrai créateur avec creatorProof reçoit isCreator: true et garde le skin founder même après ROOM_RECONNECT
                const founder = await connectClient(url);
                sockets.push(founder);
                const founderCreate = await emitAck(founder, "ROOM_CREATE", {
                    clientId: "founder-1",
                    name: "Createur",
                    skinId: "founder",
                    creatorProof: okVerify.creatorProof
                });
                assert.strictEqual(founderCreate.ok, true);
                assert.strictEqual(founderCreate.you.isCreator, true);
                assert.strictEqual(founderCreate.room.players[0].isCreator, true);
                assert.strictEqual(founderCreate.room.players[0].skinId, "founder");

                const fRoomId = founderCreate.room.roomId;
                const fToken = founderCreate.you.playerToken;
                const spoofJoin = await emitAck(spoofer, "ROOM_JOIN", {
                    roomId: fRoomId,
                    clientId: "spoofer-2",
                    name: "Intrus",
                    isCreator: true,
                    skinId: "founder"
                });
                assert.strictEqual(spoofJoin.ok, true);
                assert.strictEqual(spoofJoin.you.isCreator, false);
                assert.strictEqual(spoofJoin.room.players.find(p => p.name === "Intrus").skinId, "classic");

                founder.disconnect();
                const founder2 = await connectClient(url);
                sockets.push(founder2);
                const reconn = await emitAck(founder2, "ROOM_RECONNECT", {
                    roomId: fRoomId,
                    clientId: "founder-1",
                    playerToken: fToken,
                    skinId: "founder",
                    creatorProof: okVerify.creatorProof
                });
                assert.strictEqual(reconn.ok, true);
                const meAfter = reconn.room.players.find(p => p.color === founderCreate.you.color);
                assert.strictEqual(meAfter.isCreator, true);
                assert.strictEqual(meAfter.skinId, "founder");
            } finally {
                if (originalSecret === undefined) delete process.env.CREATOR_SECRET_CODE;
                else process.env.CREATOR_SECRET_CODE = originalSecret;
            }
        });

        await check("Matchmaking Classé 1v1: anti auto-match, annulation, match réel, forfait +16/-16 et GET /api/leaderboard sans fuite", async () => {
            const lbPath = leaderboardStore.filePath;
            const hadLbFile = fs.existsSync(lbPath);
            const originalLbBytes = hadLbFile ? fs.readFileSync(lbPath) : null;
            const suffix = Date.now().toString(36);
            const tokenSame = "e2e-same-token-" + suffix + "-abcdef012345";
            const tokenR1 = "e2e-r1-token-" + suffix + "-abcdef01234567";
            const tokenR2 = "e2e-r2-token-" + suffix + "-abcdef01234567";
            const rk1 = await connectClient(url);
            const rk2 = await connectClient(url);
            const rkDup = await connectClient(url);
            sockets.push(rk1, rk2, rkDup);

            try {
                // 1. Anti auto-match : même playerToken ne doit jamais matcher avec lui-même
                let accidentalMatch = false;
                const onAccidental = () => { accidentalMatch = true; };
                rk1.on("RANKED_MATCH_FOUND", onAccidental);
                rkDup.on("RANKED_MATCH_FOUND", onAccidental);

                const jSame1 = await emitAck(rk1, "RANKED_QUEUE_JOIN", {
                    clientId: "rk-same-1",
                    playerToken: tokenSame,
                    pseudo: "SoloUser",
                    country: "BF"
                });
                assert.strictEqual(jSame1.ok, true);
                assert.strictEqual(jSame1.inQueue, true);
                assert.strictEqual(jSame1.queueSize, 1);

                const jSame2 = await emitAck(rkDup, "RANKED_QUEUE_JOIN", {
                    clientId: "rk-same-2",
                    playerToken: tokenSame,
                    pseudo: "SoloUser",
                    country: "BF"
                });
                assert.strictEqual(jSame2.ok, true);
                assert.strictEqual(jSame2.queueSize, 1);
                await new Promise(r => setTimeout(r, 80));
                assert.strictEqual(accidentalMatch, false);
                rk1.off("RANKED_MATCH_FOUND", onAccidental);
                rkDup.off("RANKED_MATCH_FOUND", onAccidental);

                // 2. Annulation propre via RANKED_QUEUE_LEAVE
                const left = await emitAck(rkDup, "RANKED_QUEUE_LEAVE", {});
                assert.strictEqual(left.ok, true);
                assert.strictEqual(left.inQueue, false);
                assert.strictEqual(left.queueSize, 0);

                // 2b. Anti-flood : une relance immédiate sur le même socket est rate-limitée
                const spamQueue = await emitAck(rk1, "RANKED_QUEUE_JOIN", {
                    clientId: "rk-same-spam",
                    playerToken: tokenSame,
                    pseudo: "SoloUser",
                    country: "BF"
                });
                assert.strictEqual(spamQueue.ok, false);
                assert.strictEqual(spamQueue.error, "RATE_LIMITED");

                // 3. Deux vrais joueurs distincts -> RANKED_MATCH_FOUND
                const rk1b = await connectClient(url);
                sockets.push(rk1b);
                const matchWait1 = waitForEvent(rk1b, "RANKED_MATCH_FOUND");
                const matchWait2 = waitForEvent(rk2, "RANKED_MATCH_FOUND");
                const q1 = await emitAck(rk1b, "RANKED_QUEUE_JOIN", {
                    clientId: "rk-e2e-1",
                    playerToken: tokenR1,
                    pseudo: "E2EAlpha",
                    country: "BF"
                });
                assert.strictEqual(q1.ok, true);
                const q2 = await emitAck(rk2, "RANKED_QUEUE_JOIN", {
                    clientId: "rk-e2e-2",
                    playerToken: tokenR2,
                    pseudo: "E2EBeta",
                    country: "FR"
                });
                assert.strictEqual(q2.ok, true);

                const [m1, m2] = await Promise.all([matchWait1, matchWait2]);
                assert.strictEqual(m1.roomId, m2.roomId);
                assert.strictEqual(m1.room.isRanked, true);
                assert.deepStrictEqual([m1.you.color, m2.you.color].sort(), ["blue", "red"]);
                assert.strictEqual("playerToken" in m1.opponent, false);
                assert.strictEqual("playerId" in m1.opponent, false);
                assert.strictEqual("socketId" in m1.opponent, false);
                assert.strictEqual(m1.opponent.elo, 1000);
                assert.strictEqual(m1.opponent.tier, "Argent");

                // 4. Abandon volontaire -> RANKED_RESULT autoritaire (+16 / -16)
                const resWait1 = waitForEvent(rk1b, "RANKED_RESULT");
                const resWait2 = waitForEvent(rk2, "RANKED_RESULT");
                const leaveRes = await emitAck(rk2, "ROOM_LEAVE", {
                    roomId: m2.roomId,
                    clientId: m2.you.clientId
                });
                assert.strictEqual(leaveRes.ok, true);

                const [res1, res2] = await Promise.all([resWait1, resWait2]);
                assert.strictEqual(res1.outcome, "win");
                assert.strictEqual(res1.delta, 16);
                assert.strictEqual(res1.newElo, 1016);
                assert.strictEqual(res2.outcome, "loss");
                assert.strictEqual(res2.delta, -16);
                assert.strictEqual(res2.newElo, 984);

                // 5. GET /api/leaderboard trié par Elo décroissant sans fuite privée
                const resp = await fetch(url + "/api/leaderboard?limit=50");
                assert.strictEqual(resp.status, 200);
                const data = await resp.json();
                assert.strictEqual(data.ok, true);
                assert.ok(Array.isArray(data.leaderboard));
                assert.ok(data.leaderboard.length >= 2);
                for (let i = 1; i < data.leaderboard.length; i++) {
                    assert.ok(data.leaderboard[i - 1].elo >= data.leaderboard[i].elo);
                }
                const alphaRow = data.leaderboard.find(r => r.pseudo === "E2EAlpha");
                const betaRow = data.leaderboard.find(r => r.pseudo === "E2EBeta");
                assert.ok(alphaRow && betaRow);
                assert.strictEqual(alphaRow.elo, 1016);
                assert.strictEqual(betaRow.elo, 984);
                data.leaderboard.forEach(row => {
                    assert.strictEqual("playerToken" in row, false);
                    assert.strictEqual("playerId" in row, false);
                    assert.strictEqual("clientId" in row, false);
                    assert.strictEqual("socketId" in row, false);
                });
            } finally {
                rankedQueue.length = 0;
                if (hadLbFile && originalLbBytes) {
                    fs.writeFileSync(lbPath, originalLbBytes);
                } else if (fs.existsSync(lbPath)) {
                    fs.unlinkSync(lbPath);
                }
            }
        });

        await check("API /health et GET/PUT /api/profile sécurisés (fallback JSON local)", async () => {
            const lbPath = leaderboardStore.filePath;
            const hadLbFile = fs.existsSync(lbPath);
            const originalLbBytes = hadLbFile ? fs.readFileSync(lbPath) : null;
            const token = "e2e-profile-token-" + Date.now().toString(36) + "-abcdef0123";
            const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
            try {
                // /health renvoie le statut DB sans exposer d'URL + en-têtes HTTP de sécurité
                const healthRes = await fetch(url + "/health");
                assert.strictEqual(healthRes.status, 200);
                assert.strictEqual(healthRes.headers.get("x-content-type-options"), "nosniff");
                assert.strictEqual(healthRes.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
                assert.strictEqual(healthRes.headers.get("x-frame-options"), "SAMEORIGIN");
                const healthJson = await healthRes.json();
                assert.strictEqual(healthJson.ok, true);
                assert.strictEqual(healthJson.db, "local-json");
                assert.strictEqual("databaseUrl" in healthJson, false);

                // GET /api/profile sans token -> 401
                const unauth = await fetch(url + "/api/profile");
                assert.strictEqual(unauth.status, 401);

                // PUT /api/profile refuse elo injecté, isCreator brut et image invalide
                const badElo = await fetch(url + "/api/profile", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json", "x-player-token": token },
                    body: JSON.stringify({ pseudo: "Hacker", elo: 9999 })
                });
                assert.strictEqual(badElo.status, 400);

                const badCreator = await fetch(url + "/api/profile", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json", "x-player-token": token },
                    body: JSON.stringify({ pseudo: "Fake", isCreator: true })
                });
                assert.strictEqual(badCreator.status, 400);

                const badImg = await fetch(url + "/api/profile", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json", "x-player-token": token },
                    body: JSON.stringify({ pseudo: "Alice", avatarUrl: "javascript:alert(1)" })
                });
                assert.strictEqual(badImg.status, 400);

                // PUT /api/profile valide -> 200 puis GET /api/profile relit les données
                const putOk = await fetch(url + "/api/profile", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json", "x-player-token": token },
                    body: JSON.stringify({
                        pseudo: "Aminata",
                        bio: "Toujours prête !",
                        country: "BF",
                        skinId: "frost",
                        bannerId: "gold",
                        avatarUrl: tinyPng,
                        bannerUrl: ""
                    })
                });
                assert.strictEqual(putOk.status, 200);
                const saved = await putOk.json();
                assert.strictEqual(saved.ok, true);
                assert.strictEqual(saved.profile.pseudo, "Aminata");
                assert.strictEqual(saved.profile.elo, 1000);
                assert.strictEqual(saved.profile.isCreator, false);
                assert.strictEqual("playerId" in saved.profile, false);
                assert.strictEqual("player_id" in saved.profile, false);
                assert.strictEqual("playerToken" in saved.profile, false);

                const getOk = await fetch(url + "/api/profile", {
                    headers: { "x-player-token": token }
                });
                assert.strictEqual(getOk.status, 200);
                const loaded = await getOk.json();
                assert.strictEqual(loaded.ok, true);
                assert.strictEqual(loaded.profile.pseudo, "Aminata");
                assert.strictEqual(loaded.profile.bio, "Toujours prête !");
                assert.strictEqual(loaded.profile.bannerId, "gold");
                assert.strictEqual(loaded.profile.skinId, "frost");
                assert.strictEqual(loaded.profile.avatarUrl, tinyPng);
            } finally {
                if (hadLbFile && originalLbBytes) {
                    fs.writeFileSync(lbPath, originalLbBytes);
                } else if (fs.existsSync(lbPath)) {
                    fs.unlinkSync(lbPath);
                }
            }
        });

        await check("ONLINE_COUNT live et GAME_EMOTE en partie (liste blanche + anti-spam)", async () => {
            // Vérifie que ONLINE_COUNT est émis dès la connexion avec un entier >= 1
            const onlineClient = createClient(url, {
                transports: ["websocket"],
                forceNew: true,
                reconnection: false
            });
            sockets.push(onlineClient);
            const countPayload = await waitForEvent(onlineClient, "ONLINE_COUNT", p => p && Number.isInteger(p.count) && p.count >= 1);
            assert.ok(countPayload.count >= 1);

            const guestClient = await connectClient(url);
            sockets.push(guestClient);

            const created = await emitAck(onlineClient, "ROOM_CREATE", {
                clientId: "emote-host",
                name: "EmoteHost"
            });
            assert.strictEqual(created.ok, true);
            const roomId = created.room.roomId;

            const joined = await emitAck(guestClient, "ROOM_JOIN", {
                roomId,
                clientId: "emote-guest",
                name: "EmoteGuest"
            });
            assert.strictEqual(joined.ok, true);

            const started = await emitAck(onlineClient, "GAME_START", {
                roomId,
                clientId: "emote-host"
            });
            assert.strictEqual(started.ok, true);

            // Emote invalide / XSS refusée
            const badEmote = await emitAck(onlineClient, "GAME_EMOTE", {
                roomId,
                clientId: "emote-host",
                emoteId: "<img src=x onerror=alert(1)>"
            });
            assert.strictEqual(badEmote.ok, false);
            assert.strictEqual(badEmote.error, "INVALID_EMOTE");

            // Emote valide diffusée aux membres
            const waitHostEmote = waitForEvent(guestClient, "GAME_EMOTE", p => p && p.emoteId === "fire");
            const okEmote = await emitAck(onlineClient, "GAME_EMOTE", {
                roomId,
                clientId: "emote-host",
                emoteId: "fire"
            });
            assert.strictEqual(okEmote.ok, true);
            const broadcastEmote = await waitHostEmote;
            assert.strictEqual(broadcastEmote.senderColor, "red");
            assert.strictEqual(broadcastEmote.emoteId, "fire");

            // Anti-spam immédiat (cooldown 1.5s)
            const spamEmote = await emitAck(onlineClient, "GAME_EMOTE", {
                roomId,
                clientId: "emote-host",
                emoteId: "crown"
            });
            assert.strictEqual(spamEmote.ok, false);
            assert.strictEqual(spamEmote.error, "EMOTE_RATE_LIMITED");
        });

        await check("Audit : liste blanche statique bloque les fichiers serveur/tests/JSON (404) et sert le front (200)", async () => {
            const blockedPaths = [
                "/server.js",
                "/db.js",
                "/leaderboardStore.js",
                "/roomManager.js",
                "/package.json",
                "/roomManager.test.js",
                "/ranked-leaderboard.json",
                "/online-test.html"
            ];
            for (const p of blockedPaths) {
                const res = await fetch(url + p);
                assert.strictEqual(res.status, 404, "Attendu 404 pour " + p + ", reçu " + res.status);
            }
            const allowedPaths = [
                "/",
                "/script.js",
                "/style.css",
                "/style-fix.css",
                "/shared/constants.js",
                "/manifest.json",
                "/sw.js"
            ];
            for (const p of allowedPaths) {
                const res = await fetch(url + p);
                assert.strictEqual(res.status, 200, "Attendu 200 pour " + p + ", reçu " + res.status);
            }
        });

        await check("Audit : PUT /api/profile accepte OTHER et bloque la rotation de token par IP (429)", async () => {
            const { profilePutLimiter, profilePutIpLimiter } = require("./server");
            profilePutLimiter.reset();
            profilePutIpLimiter.reset();
            const lbPath = path.join(__dirname, "ranked-leaderboard.json");
            const prevLb = fs.existsSync(lbPath) ? fs.readFileSync(lbPath, "utf8") : null;
            try {
                // 1. Country "OTHER" doit être accepté (200)
                const otherRes = await fetch(url + "/api/profile", {
                    method: "PUT",
                    headers: {
                        "Content-Type": "application/json",
                        "x-player-token": "token-other-country-0001"
                    },
                    body: JSON.stringify({ pseudo: "Globe", country: "OTHER" })
                });
                assert.strictEqual(otherRes.status, 200);
                const otherJson = await otherRes.json();
                assert.strictEqual(otherJson.ok, true);
                assert.strictEqual(otherJson.profile.country, "OTHER");

                // 2. Rotation de tokens depuis la même IP : 9 de plus passent, la 11e renvoie 429
                for (let i = 2; i <= 10; i++) {
                    const r = await fetch(url + "/api/profile", {
                        method: "PUT",
                        headers: {
                            "Content-Type": "application/json",
                            "x-player-token": "token-rotate-ip-0000000" + String(i).padStart(2, "0")
                        },
                        body: JSON.stringify({ pseudo: "Rot" + i, country: "BF" })
                    });
                    assert.strictEqual(r.status, 200);
                }
                const blockedRes = await fetch(url + "/api/profile", {
                    method: "PUT",
                    headers: {
                        "Content-Type": "application/json",
                        "x-player-token": "token-rotate-ip-000000099"
                    },
                    body: JSON.stringify({ pseudo: "Blocked", country: "BF" })
                });
                assert.strictEqual(blockedRes.status, 429);
                const blockedJson = await blockedRes.json();
                assert.strictEqual(blockedJson.error, "RATE_LIMITED");
            } finally {
                profilePutLimiter.reset();
                profilePutIpLimiter.reset();
                if (prevLb !== null) {
                    fs.writeFileSync(lbPath, prevLb, "utf8");
                } else if (fs.existsSync(lbPath)) {
                    fs.unlinkSync(lbPath);
                }
            }
        });

        await check("Audit : ROOM_JOIN et ROOM_RECONNECT rejettent roomId/clientId invalides", async () => {
            const client = await connectClient(url);
            sockets.push(client);

            const badJoin = await emitAck(client, "ROOM_JOIN", {
                roomId: "LUDO-12345",
                clientId: 999
            });
            assert.strictEqual(badJoin.ok, false);

            const badReconnect = await emitAck(client, "ROOM_RECONNECT", {
                roomId: "bad room!",
                clientId: "ok-client",
                playerToken: "tok"
            });
            assert.strictEqual(badReconnect.ok, false);
            assert.strictEqual(badReconnect.error, "INVALID_INPUT");
        });

        await check("Étape 6 E2E : Mode Spectateur (temps réel, compteur, rejet strict) & Best-of-3", async () => {
            const host = await connectClient(url);
            const p2 = await connectClient(url);
            const spec = await connectClient(url);
            sockets.push(host, p2, spec);

            const created = await emitAck(host, "ROOM_CREATE", { clientId: "s6-host", name: "Hote6" });
            assert.strictEqual(created.ok, true);
            const roomId = created.room.roomId;

            const joined = await emitAck(p2, "ROOM_JOIN", { roomId, clientId: "s6-p2", name: "P2" });
            assert.strictEqual(joined.ok, true);

            // Active Best-of-3 côté hôte
            const seriesOn = await emitAck(host, "ROOM_SET_SERIES", { roomId, clientId: "s6-host", enabled: true });
            assert.strictEqual(seriesOn.ok, true);
            assert.strictEqual(seriesOn.series.bestOf, 3);

            // Spectateur rejoint avec watch: true et déclenche SPECTATOR_COUNT_UPDATE
            const specCountP = waitForEvent(host, "SPECTATOR_COUNT_UPDATE");
            const specJoin = await emitAck(spec, "ROOM_JOIN", {
                roomId,
                clientId: "s6-spec",
                name: "Watcher",
                watch: true
            });
            assert.strictEqual(specJoin.ok, true);
            assert.strictEqual(specJoin.role, "spectator");
            assert.strictEqual(specJoin.spectatorCount, 1);
            assert.strictEqual("spectators" in specJoin.room, false);
            const countEvt = await specCountP;
            assert.strictEqual(countEvt.spectatorCount, 1);

            // Spectateur ne peut pas modifier Best-of-3 ni démarrer la partie
            const specSeries = await emitAck(spec, "ROOM_SET_SERIES", { roomId, clientId: "s6-spec", enabled: false });
            assert.strictEqual(specSeries.ok, false);
            assert.strictEqual(specSeries.error, "SPECTATOR_NOT_ALLOWED");
            const specStart = await emitAck(spec, "GAME_START", { roomId, clientId: "s6-spec" });
            assert.strictEqual(specStart.ok, false);
            assert.strictEqual(specStart.error, "SPECTATOR_NOT_ALLOWED");

            // Démarrage + spectateur reçoit GAME_STARTED, GAME_ROLL_RESULT, GAME_EMOTE
            const specGameStartP = waitForEvent(spec, "GAME_STARTED");
            const started = await emitAck(host, "GAME_START", { roomId, clientId: "s6-host" });
            assert.strictEqual(started.ok, true);
            const specGameStart = await specGameStartP;
            assert.strictEqual(specGameStart.series.round, 1);

            const specRollP = waitForEvent(spec, "GAME_ROLL_RESULT");
            const rolled = await emitAck(host, "GAME_ROLL_REQUEST", { roomId, clientId: "s6-host" });
            assert.strictEqual(rolled.ok, true);
            const specRoll = await specRollP;
            assert.strictEqual(specRoll.diceValue, rolled.diceValue);

            const specEmoteP = waitForEvent(spec, "GAME_EMOTE");
            const emoteAck = await emitAck(host, "GAME_EMOTE", { roomId, clientId: "s6-host", emoteId: "thumbsup" });
            assert.strictEqual(emoteAck.ok, true);
            const specEmote = await specEmoteP;
            assert.strictEqual(specEmote.emoteId, "thumbsup");

            // Rejet strict des actions joueur depuis le spectateur
            assert.strictEqual((await emitAck(spec, "GAME_ROLL_REQUEST", { roomId, clientId: "s6-spec" })).error, "SPECTATOR_NOT_ALLOWED");
            assert.strictEqual((await emitAck(spec, "GAME_MOVE_REQUEST", { roomId, clientId: "s6-spec", tokenIndex: 0, targetPosition: 0 })).error, "SPECTATOR_NOT_ALLOWED");
            assert.strictEqual((await emitAck(spec, "GAME_REMATCH_REQUEST", { roomId, clientId: "s6-spec" })).error, "SPECTATOR_NOT_ALLOWED");
            assert.strictEqual((await emitAck(spec, "GAME_EMOTE", { roomId, clientId: "s6-spec", emoteId: "wave" })).error, "SPECTATOR_NOT_ALLOWED");
            assert.strictEqual((await emitAck(spec, "GAME_CHAT_MESSAGE", { roomId, clientId: "s6-spec", text: "hi" })).error, "SPECTATOR_NOT_ALLOWED");

            // Départ spectateur -> compteur revient à 0
            const countDropP = waitForEvent(host, "SPECTATOR_COUNT_UPDATE");
            const left = await emitAck(spec, "ROOM_LEAVE", { roomId, clientId: "s6-spec" });
            assert.strictEqual(left.ok, true);
            assert.strictEqual((await countDropP).spectatorCount, 0);
        });

        await check("Étape 7 E2E : 1v1 Classé — Client A (Rouge) sort un pion sur 6, Client B (Bleu) reçoit l'état exact + coordonnées hors base + ROOM_RESYNC", async () => {
            const lbPath = path.join(__dirname, "ranked-leaderboard.json");
            const hadLb = fs.existsSync(lbPath);
            const prevLb = hadLb ? fs.readFileSync(lbPath, "utf8") : null;
            const c1 = await connectClient(url);
            const c2 = await connectClient(url);
            sockets.push(c1, c2);

            try {
                const tok1 = "e2e-ranked-sync-token-aaa-11111";
                const tok2 = "e2e-ranked-sync-token-bbb-22222";
                const matchWait1 = waitForEvent(c1, "RANKED_MATCH_FOUND");
                const matchWait2 = waitForEvent(c2, "RANKED_MATCH_FOUND");
                const q1 = await emitAck(c1, "RANKED_QUEUE_JOIN", {
                    clientId: "rk-sync-1",
                    playerToken: tok1,
                    pseudo: "SyncAlpha",
                    country: "BF"
                });
                assert.strictEqual(q1.ok, true);
                const q2 = await emitAck(c2, "RANKED_QUEUE_JOIN", {
                    clientId: "rk-sync-2",
                    playerToken: tok2,
                    pseudo: "SyncBeta",
                    country: "FR"
                });
                assert.strictEqual(q2.ok, true);

                const [m1, m2] = await Promise.all([matchWait1, matchWait2]);
                assert.strictEqual(m1.roomId, m2.roomId);
                assert.strictEqual(m1.seq, 0);
                const rankedRoomId = m1.roomId;

                const redInfo = m1.you.color === "red"
                    ? { socket: c1, clientId: m1.you.clientId, playerToken: m1.you.playerToken, color: "red" }
                    : { socket: c2, clientId: m2.you.clientId, playerToken: m2.you.playerToken, color: "red" };
                const blueInfo = m1.you.color === "blue"
                    ? { socket: c1, clientId: m1.you.clientId, playerToken: m1.you.playerToken, color: "blue" }
                    : { socket: c2, clientId: m2.you.clientId, playerToken: m2.you.playerToken, color: "blue" };

                let liveState = m1.state;
                let lastSeq = 0;
                let redRolledSix = false;

                for (let attempt = 0; attempt < 250 && !redRolledSix; attempt++) {
                    const activeColor = liveState.activePlayers[liveState.currentPlayerIndex];
                    const actor = activeColor === "red" ? redInfo : blueInfo;
                    const waitBlueRoll = waitForEvent(blueInfo.socket, "GAME_ROLL_RESULT");
                    const rollAck = await emitAck(actor.socket, "GAME_ROLL_REQUEST", {
                        roomId: rankedRoomId,
                        clientId: actor.clientId
                    });
                    assert.strictEqual(rollAck.ok, true);
                    const rollOnBlue = await waitBlueRoll;
                    assert.ok(rollOnBlue.seq > lastSeq);
                    lastSeq = rollOnBlue.seq;
                    liveState = rollOnBlue.state;
                    assert.strictEqual(rollOnBlue.lastAction.type, liveState.diceRolled ? "roll" : "skip");
                    assert.strictEqual(rollOnBlue.lastAction.color, activeColor);

                    if (activeColor === "red" && rollOnBlue.diceValue === 6 && liveState.diceRolled) {
                        redRolledSix = true;
                        break;
                    }
                    // Si Bleu obtient un coup légal avant Rouge, il joue son pion 0 pour débloquer le tour
                    if (liveState.diceRolled && liveState.legalMoves && liveState.legalMoves.length > 0) {
                        const chosen = liveState.legalMoves[0];
                        const waitMove = waitForEvent(blueInfo.socket, "GAME_MOVE_RESULT");
                        const mAck = await emitAck(actor.socket, "GAME_MOVE_REQUEST", {
                            roomId: rankedRoomId,
                            clientId: actor.clientId,
                            tokenIndex: chosen.tokenIndex,
                            targetPosition: chosen.to
                        });
                        assert.strictEqual(mAck.ok, true);
                        const moveEvt = await waitMove;
                        assert.ok(moveEvt.seq > lastSeq);
                        lastSeq = moveEvt.seq;
                        liveState = moveEvt.state;
                    }
                }
                assert.strictEqual(redRolledSix, true, "Rouge doit finir par obtenir un 6 en 1v1 classé");

                // Rouge déplace son pion 0 hors de la base (from: -1 -> to: 0)
                const blueWaitMove = waitForEvent(blueInfo.socket, "GAME_MOVE_RESULT");
                const redMoveAck = await emitAck(redInfo.socket, "GAME_MOVE_REQUEST", {
                    roomId: rankedRoomId,
                    clientId: redInfo.clientId,
                    tokenIndex: 0,
                    targetPosition: 0
                });
                assert.strictEqual(redMoveAck.ok, true);

                const moveOnBlue = await blueWaitMove;
                assert.ok(moveOnBlue.seq > lastSeq);
                assert.strictEqual(moveOnBlue.lastAction.type, "move");
                assert.strictEqual(moveOnBlue.lastAction.color, "red");
                assert.strictEqual(moveOnBlue.lastAction.pawnIndex, 0);
                assert.strictEqual(moveOnBlue.lastAction.from, -1);
                assert.strictEqual(moveOnBlue.lastAction.to, 0);
                assert.strictEqual(moveOnBlue.lastAction.steps, 1);

                // Vérifie que l'état reçu par Bleu place red-0 à position 0 (sur piste, hors base)
                const redPawnOnBlue = moveOnBlue.state.tokens.find(t => t.id === "red-0");
                assert.ok(redPawnOnBlue);
                assert.strictEqual(redPawnOnBlue.position, 0);
                assert.strictEqual(redPawnOnBlue.state, TOKEN_STATE.TRACK);

                // Vérifie le mapping géométrique exact côté client (case [6, 1] hors base [1..4, 1..4])
                const gridCell = RING[(PLAYERS.red.offset + redPawnOnBlue.position) % RING.length];
                assert.deepStrictEqual(gridCell, [6, 1]);
                assert.ok(gridCell[0] >= 5 || gridCell[1] >= 5, "Le pion rouge doit être mappé hors de sa base");

                // Vérifie que ROOM_RESYNC sur Bleu renvoie exactement le même seq et la même position
                const resyncBlue = await emitAck(blueInfo.socket, "ROOM_RESYNC", {
                    roomId: rankedRoomId,
                    clientId: blueInfo.clientId,
                    playerToken: blueInfo.playerToken
                });
                assert.strictEqual(resyncBlue.ok, true);
                assert.strictEqual(resyncBlue.seq, moveOnBlue.seq);
                assert.strictEqual(resyncBlue.state.tokens.find(t => t.id === "red-0").position, 0);

                // Nettoyage propre de la partie classée
                await emitAck(blueInfo.socket, "ROOM_LEAVE", {
                    roomId: rankedRoomId,
                    clientId: blueInfo.clientId
                });
            } finally {
                if (hadLb && prevLb !== null) {
                    fs.writeFileSync(lbPath, prevLb, "utf8");
                } else if (fs.existsSync(lbPath)) {
                    fs.unlinkSync(lbPath);
                }
            }
        });

        console.log("\n✓ " + passed + " tests E2E réussis, 0 échec(s).");
    } finally {
        rankedQueue.length = 0;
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
