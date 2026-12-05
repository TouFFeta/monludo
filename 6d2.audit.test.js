"use strict";

const assert = require("assert");
const C = require("./shared/constants");
const S = require("./shared/state");
const R = require("./shared/rules");
const Game = require("./shared/game");
const Bot = require("./shared/bot");

const passed = [];
const failed = [];

function test(name, run) {
    try {
        run();
        passed.push(name);
        console.log("  \u2713 " + name);
    } catch (error) {
        failed.push(name + ": " + error.message);
        console.error("  \u2717 " + name + " -> " + error.message);
    }
}

function pendingMove(color, tokenIndex, position, diceValue, lastRollWasSix) {
    const state = S.createInitialState();
    S.setTokenPosition(R.getToken(state, color, tokenIndex), position);
    state.currentPlayerIndex = C.PLAYER_ORDER.indexOf(color);
    state.diceValue = diceValue;
    state.diceRolled = true;
    state.lastRollWasSix = !!lastRollWasSix;
    return state;
}

function move(state, color, tokenIndex, targetPosition) {
    return Game.appliquerAction(state, {
        type: "MOVE",
        playerColor: color,
        tokenIndex: tokenIndex,
        targetPosition: targetPosition
    });
}

function event(result, type) {
    return result.events.some(item => item.type === type);
}

function snapshot(state) {
    return JSON.stringify(state);
}

function positionOnRing(color, ringIndex) {
    return (ringIndex - C.PLAYERS[color].offset + C.RING.length) % C.RING.length;
}

console.log("6D.2 — audit des scénarios (moteur partagé)");

test("représentation des positions et 8 cases protégées", () => {
    assert.strictEqual(R.getRingIndex("red", 18), 18);
    assert.strictEqual(R.getRingIndex("green", 5), 18);
    assert.deepStrictEqual(
        R.getLogicalCoordinate("red", 18),
        R.getLogicalCoordinate("green", 5)
    );
    assert.notStrictEqual(R.getRingIndex("red", 5), R.getRingIndex("green", 5));
    assert.deepStrictEqual(
        [...C.SAFE_RING_INDEXES].sort((a, b) => a - b),
        [0, 8, 13, 21, 26, 34, 39, 47]
    );
});

test("déplacement légal et déplacement illégal laissent l'état cohérent", () => {
    let state = pendingMove("red", 0, 5, 3, false);
    let result = move(state, "red", 0, 8);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(R.getToken(result.state, "red", 0).position, 8);

    state = pendingMove("red", 0, 5, 3, false);
    const before = snapshot(state);
    result = move(state, "red", 0, 9);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "ILLEGAL_MOVE");
    assert.strictEqual(snapshot(state), before);
});

test("capture: adversaire sur la vraie case d'arrivée, puis renvoyé en base", () => {
    const state = pendingMove("red", 0, 15, 3, false);
    S.setTokenPosition(R.getToken(state, "green", 0), 5);

    const targetPosition = 18;
    const targetRing = R.getRingIndex("red", targetPosition);
    assert.strictEqual(R.getRingIndex("red", 15), 15);
    assert.strictEqual(R.getRingIndex("green", 5), targetRing);
    assert.strictEqual(R.isSafeRingIndex(targetRing), false);
    assert.deepStrictEqual(
        R.getRingOccupants(state, targetRing).map(token => token.color),
        ["green"]
    );
    assert.deepStrictEqual(
        [16, 17, 18].map(position => R.getRingIndex("red", position)),
        [16, 17, 18]
    );

    const result = move(state, "red", 0, targetPosition);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(R.getToken(result.state, "red", 0).position, targetPosition);
    assert.strictEqual(R.getRingIndex("red", R.getToken(result.state, "red", 0).position), targetRing);
    assert.strictEqual(R.getToken(result.state, "green", 0).position, -1);
    assert.strictEqual(R.getToken(result.state, "green", 0).state, C.TOKEN_STATE.BASE);
    assert(event(result, "CAPTURE"));
    const bonus = result.events.find(item => item.type === "BONUS");
    assert(bonus && bonus.reasons.capture);
});

test("case protégée: les deux pions partagent la case cible et l'adversaire reste en place", () => {
    const state = pendingMove("red", 0, 5, 3, false);
    S.setTokenPosition(R.getToken(state, "green", 0), 47);
    const safeRing = R.getRingIndex("red", 8);

    assert.strictEqual(R.getRingIndex("red", 5), 5);
    assert.strictEqual(R.getRingIndex("green", 47), safeRing);
    assert.strictEqual(R.isSafeRingIndex(safeRing), true);
    assert.strictEqual(R.getRingIndex("red", 8), R.getRingIndex("green", 47));
    assert.deepStrictEqual(
        R.getRingOccupants(state, safeRing).map(token => token.color),
        ["green"]
    );

    const result = move(state, "red", 0, 8);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(R.getToken(result.state, "red", 0).position, 8);
    assert.strictEqual(R.getRingIndex("red", 8), R.getRingIndex("green", 47));
    assert.strictEqual(R.getToken(result.state, "green", 0).position, 47);
    assert.deepStrictEqual(
        R.getRingOccupants(result.state, safeRing).map(token => token.color).sort(),
        ["green", "red"]
    );
    assert(!event(result, "CAPTURE"));
    assert(event(result, "CAPTURE_BLOCKED"));
});

test("les 8 cases protégées refusent une capture réelle pour les 12 paires ordonnées", () => {
    let scenarios = 0;
    for (const ringIndex of C.SAFE_RING_INDEXES) {
        for (const attacker of C.PLAYER_ORDER) {
            for (const defender of C.PLAYER_ORDER) {
                if (attacker === defender) continue;

                const targetPosition = positionOnRing(attacker, ringIndex);
                const defenderPosition = positionOnRing(defender, ringIndex);
                const fromPosition = targetPosition === 0 ? -1 : targetPosition - 1;
                const diceValue = targetPosition === 0 ? 6 : 1;
                const state = pendingMove(attacker, 0, fromPosition, diceValue, diceValue === 6);
                S.setTokenPosition(R.getToken(state, defender, 0), defenderPosition);

                assert(R.isSafeRingIndex(ringIndex));
                assert.strictEqual(R.getRingIndex(defender, defenderPosition), ringIndex);
                assert.strictEqual(R.getTargetPosition(fromPosition, diceValue), targetPosition);
                const result = move(state, attacker, 0, targetPosition);
                assert.strictEqual(result.ok, true, `${attacker}/${defender} ring ${ringIndex}`);
                assert.strictEqual(R.getRingIndex(attacker, targetPosition), ringIndex);
                assert.strictEqual(R.getToken(result.state, attacker, 0).position, targetPosition);
                assert.strictEqual(R.getToken(result.state, defender, 0).position, defenderPosition);
                assert(!event(result, "CAPTURE"));
                assert(event(result, "CAPTURE_BLOCKED"));
                scenarios++;
            }
        }
    }
    assert.strictEqual(scenarios, 96);
});

function bridgeScenario(attackerBridgeSize, defenderBridgeSize) {
    const fromPosition = 5;
    const targetPosition = 10;
    const diceValue = 5;
    const bridgeRing = R.getRingIndex("green", 7);
    const targetRing = R.getRingIndex("green", targetPosition);
    const state = pendingMove("green", 0, fromPosition, diceValue, false);

    for (let index = 1; index < attackerBridgeSize; index++) {
        S.setTokenPosition(R.getToken(state, "green", index), fromPosition);
    }
    for (let index = 0; index < defenderBridgeSize; index++) {
        S.setTokenPosition(
            R.getToken(state, "red", index),
            positionOnRing("red", bridgeRing)
        );
    }

    assert.strictEqual(R.tailleDePontSurPosition(state, "green", fromPosition), attackerBridgeSize);
    assert.deepStrictEqual(
        R.getBlockAtRingIndex(state, bridgeRing),
        { color: "red", count: defenderBridgeSize }
    );
    assert.strictEqual(R.getRingIndex("green", fromPosition), 18);
    assert.strictEqual(bridgeRing, 20);
    assert.strictEqual(R.getRingIndex("red", positionOnRing("red", bridgeRing)), bridgeRing);
    assert.deepStrictEqual(
        R.getRingOccupants(state, bridgeRing).map(token => token.color),
        Array(defenderBridgeSize).fill("red")
    );
    const traversedRings = [];
    for (let position = fromPosition + 1; position <= targetPosition; position++) {
        traversedRings.push(R.getRingIndex("green", position));
    }
    assert(traversedRings.includes(bridgeRing));
    assert.notStrictEqual(bridgeRing, targetRing);
    return { state, targetPosition, bridgeRing, traversedRings };
}

test("pont bloquant: taille égale interdit le franchissement et conserve l'état", () => {
    const scenario = bridgeScenario(3, 3);
    const before = snapshot(scenario.state);
    const result = move(scenario.state, "green", 0, scenario.targetPosition);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "ILLEGAL_MOVE");
    assert.strictEqual(R.tailleDePontSurPosition(scenario.state, "green", 5), 3);
    assert.deepStrictEqual(
        R.getBlockAtRingIndex(scenario.state, scenario.bridgeRing),
        { color: "red", count: 3 }
    );
    assert.deepStrictEqual(scenario.traversedRings, [19, 20, 21, 22, 23]);
    assert.strictEqual(snapshot(scenario.state), before);
});

test("pont franchissable: taille strictement supérieure, trajet traversé et pion déplacé", () => {
    const scenario = bridgeScenario(3, 2);
    const result = move(scenario.state, "green", 0, scenario.targetPosition);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(R.getToken(result.state, "green", 0).position, scenario.targetPosition);
    assert.strictEqual(R.getRingIndex("green", scenario.targetPosition), 23);
    assert.deepStrictEqual(scenario.traversedRings, [19, 20, 21, 22, 23]);
    assert.strictEqual(R.getToken(result.state, "green", 0).position, 10);
    assert.strictEqual(R.getRingIndex("green", 10), 23);
    assert.deepStrictEqual(
        R.getRingOccupants(result.state, scenario.bridgeRing).map(token => token.color),
        ["red", "red"]
    );
    assert.strictEqual(R.getBlockAtRingIndex(result.state, scenario.bridgeRing).count, 2);
});

test("pont inférieur bloqué et pont 4>3 franchissable", () => {
    let scenario = bridgeScenario(2, 3);
    let result = move(scenario.state, "green", 0, scenario.targetPosition);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "ILLEGAL_MOVE");
    assert.strictEqual(R.getBlockAtRingIndex(scenario.state, scenario.bridgeRing).count, 3);
    assert.strictEqual(R.tailleDePontSurPosition(scenario.state, "green", 5), 2);
    assert.strictEqual(R.getToken(scenario.state, "green", 0).position, 5);

    scenario = bridgeScenario(4, 3);
    result = move(scenario.state, "green", 0, scenario.targetPosition);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(R.getToken(result.state, "green", 0).position, scenario.targetPosition);
    assert.strictEqual(R.getBlockAtRingIndex(result.state, scenario.bridgeRing).count, 3);
    assert.strictEqual(R.getRingIndex("green", R.getToken(result.state, "green", 0).position), 23);
});

test("arrivée exacte permise, dépassement refusé sans mutation", () => {
    let state = pendingMove("red", 0, 54, 2, false);
    let result = move(state, "red", 0, 56);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(R.getToken(result.state, "red", 0).position, C.FINISH_POSITION);
    assert(event(result, "TOKEN_ARRIVED"));

    state = pendingMove("red", 0, 54, 3, false);
    const before = snapshot(state);
    result = move(state, "red", 0, 57);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "ILLEGAL_MOVE");
    assert.strictEqual(snapshot(state), before);
});

test("bonus de six et de capture", () => {
    let state = pendingMove("red", 0, -1, 6, true);
    let result = move(state, "red", 0, 0);
    let bonus = result.events.find(item => item.type === "BONUS");
    assert.strictEqual(result.ok, true);
    assert(bonus && bonus.reasons.six);

    state = pendingMove("red", 0, 15, 3, false);
    S.setTokenPosition(R.getToken(state, "green", 0), 5);
    result = move(state, "red", 0, 18);
    bonus = result.events.find(item => item.type === "BONUS");
    assert.strictEqual(result.ok, true);
    assert(bonus && bonus.reasons.capture);
    assert.strictEqual(R.getToken(result.state, "green", 0).position, -1);
});

test("victoire prioritaire sur le bonus du six", () => {
    const state = pendingMove("red", 3, 50, 6, true);
    for (let index = 0; index < 3; index++) {
        S.setTokenPosition(R.getToken(state, "red", index), C.FINISH_POSITION);
    }
    const result = move(state, "red", 3, C.FINISH_POSITION);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.state.winner, "red");
    assert(event(result, "VICTORY"));
    assert(!event(result, "BONUS"));
});

test("le coup sélectionné par le bot est légal et appliqué au pion attendu", () => {
    const state = pendingMove("green", 0, 5, 1, false);
    const choice = Bot.chooseBotMove(state, "green", 1, C.BOT_LEVELS.HARD);
    assert(choice);
    assert(R.isLegalMove(state, "green", choice.tokenIndex, 1));
    const result = move(state, "green", choice.tokenIndex, choice.to);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(R.getToken(result.state, "green", choice.tokenIndex).position, choice.to);
});

test("les trois difficultés peuvent choisir des coups différents", () => {
    const state = S.createInitialState();
    [[0, 20], [1, 11], [2, 30]].forEach(([index, position]) => {
        S.setTokenPosition(R.getToken(state, "red", index), position);
    });
    [
        ["green", 0, 5], ["green", 1, 20],
        ["blue", 0, 27], ["blue", 3, 7], ["yellow", 1, 15]
    ].forEach(([color, index, position]) => {
        S.setTokenPosition(R.getToken(state, color, index), position);
    });

    const originalRandom = Math.random;
    try {
        Math.random = () => 0.01;
        const choices = [
            Bot.chooseBotMove(state, "red", 5, C.BOT_LEVELS.EASY),
            Bot.chooseBotMove(state, "red", 5, C.BOT_LEVELS.NORMAL),
            Bot.chooseBotMove(state, "red", 5, C.BOT_LEVELS.HARD)
        ];
        assert.deepStrictEqual(choices.map(choice => choice.tokenIndex), [2, 0, 1]);
        choices.forEach(choice => {
            assert(R.isLegalMove(state, "red", choice.tokenIndex, 5));
        });
    } finally {
        Math.random = originalRandom;
    }
});

console.log(`\n${passed.length} scénarios réussis, ${failed.length} échec(s).`);
if (failed.length) process.exitCode = 1;
