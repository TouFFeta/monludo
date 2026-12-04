"use strict";

const assert = require("assert");
const Game = require("./shared/game");
const State = require("./shared/state");

const passed = [];
const failed = [];

function test(name, run) {
    try {
        run();
        passed.push(name);
        console.log("  ✓ " + name);
    } catch (error) {
        failed.push(name + ": " + error.message);
        console.error("  ✗ " + name + " -> " + error.message);
    }
}

function pendingMove() {
    const state = State.createInitialState();
    State.setTokenPosition(state.tokens[0], 5);
    state.diceValue = 3;
    state.diceRolled = true;
    return state;
}

function assertInvalidActionWithoutMutation(state, action) {
    const before = JSON.stringify(state);
    let result;
    assert.doesNotThrow(() => {
        result = Game.appliquerAction(state, action);
    });
    assert.deepStrictEqual(Object.keys(result).sort(), ["error", "ok", "state"]);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "INVALID_ACTION");
    assert.strictEqual(result.state, state);
    assert.strictEqual(JSON.stringify(state), before);
    assert.deepStrictEqual(
        (result.events || []).filter(event =>
            ["MOVE_APPLIED", "CAPTURE", "VICTORY"].includes(event.type)
        ),
        []
    );
}

function move(state, targetPosition) {
    return {
        type: "MOVE",
        playerColor: "red",
        tokenIndex: 0,
        targetPosition: targetPosition
    };
}

console.log("MOTEUR — contrat d'entrée");

test("un pion null est refusé sans exception, événement ni mutation", () => {
    const state = pendingMove();
    state.tokens[15] = null;
    assertInvalidActionWithoutMutation(state, move(state, 8));
});

test("un tableau de pions clairsemé est refusé sans mutation", () => {
    const state = pendingMove();
    delete state.tokens[15];
    assertInvalidActionWithoutMutation(state, move(state, 8));
});

test("un roster de pions incomplet est refusé sans victoire erronée", () => {
    const state = pendingMove();
    State.setTokenPosition(state.tokens[0], 54);
    state.diceValue = 2;
    state.tokens = [state.tokens[0]];
    assertInvalidActionWithoutMutation(state, move(state, 56));
});

test("des identités de pion dupliquées sont refusées", () => {
    const state = pendingMove();
    state.tokens[1] = Object.assign({}, state.tokens[0]);
    assertInvalidActionWithoutMutation(state, move(state, 8));
});

test("un pion sans identifiant est refusé sans événement incomplet", () => {
    const state = pendingMove();
    delete state.tokens[0].id;
    assertInvalidActionWithoutMutation(state, move(state, 8));
});

test("un pion sans état dérivé est refusé sans événement incomplet", () => {
    const state = pendingMove();
    delete state.tokens[0].state;
    assertInvalidActionWithoutMutation(state, move(state, 8));
});

test("un état sans compteur de six est refusé au lieu de produire NaN", () => {
    const state = State.createInitialState();
    delete state.consecutiveSixes;
    assertInvalidActionWithoutMutation(state, {
        type: "ROLL",
        playerColor: "red",
        diceValue: 6
    });
});

test("un coup canonique reste accepté avec un événement complet", () => {
    const state = pendingMove();
    const result = Game.appliquerAction(state, move(state, 8));

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.state.tokens[0].position, 8);
    assert.strictEqual(
        result.events.find(event => event.type === "MOVE_APPLIED").tokenId,
        "red-0"
    );
    assert.strictEqual(state.tokens[0].position, 5);
});

test("legalMoves et history absents restent tolérés et normalisés", () => {
    const state = pendingMove();
    delete state.legalMoves;
    delete state.history;
    const before = JSON.stringify(state);
    const result = Game.appliquerAction(state, move(state, 8));

    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(result.state.legalMoves, []);
    assert.deepStrictEqual(result.state.history, []);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(state, "legalMoves"), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(state, "history"), false);
    assert.strictEqual(JSON.stringify(state), before);
});

test("legalMoves périmée ne peut pas autoriser un déplacement illégal", () => {
    const state = pendingMove();
    state.legalMoves = [{ tokenIndex: 0, from: 5, to: 9 }];
    const before = JSON.stringify(state);
    const result = Game.appliquerAction(state, move(state, 9));

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.error, "ILLEGAL_MOVE");
    assert.strictEqual(result.state, state);
    assert.strictEqual(JSON.stringify(state), before);
    assert.strictEqual(result.events, undefined);
});

test("un lancer canonique reste accepté", () => {
    const state = State.createInitialState();
    const result = Game.appliquerAction(state, {
        type: "ROLL",
        playerColor: "red",
        diceValue: 6
    });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.state.legalMoves.length, 4);
    assert.strictEqual(state.diceRolled, false);
});

console.log(`\n${passed.length} tests réussis, ${failed.length} échec(s).`);
if (failed.length) process.exitCode = 1;
