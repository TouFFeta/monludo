"use strict";

(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        const constants = require("./constants.js");
        const state = require("./state.js");
        const rules = require("./rules.js");
        const move = require("./move.js");
        const turn = require("./turn.js");
        module.exports = factory(constants, state, rules, move, turn);
    } else {
        root.LudoGame = factory(
            root.LudoConstants,
            root.LudoState,
            root.LudoRules,
            root.LudoMove,
            root.LudoTurn
        );
    }
})(typeof self !== "undefined" ? self : this, function (C, S, R, M, T) {
    "use strict";

    if (!C) throw new Error("shared/game.js : constants.js doit être chargé avant.");
    if (!S) throw new Error("shared/game.js : state.js doit être chargé avant.");
    if (!R) throw new Error("shared/game.js : rules.js doit être chargé avant.");
    if (!M) throw new Error("shared/game.js : move.js doit être chargé avant.");
    if (!T) throw new Error("shared/game.js : turn.js doit être chargé avant.");

    const { PLAYER_ORDER, RULES, FINISH_POSITION } = C;
    const {
        getLegalMoves,
        getToken,
        getTargetPosition,
        isLegalMove
    } = R;
    const { appliquerCoup } = M;
    const {
        avancerJoueur,
        incrementerCompteurSix,
        estTroisSix,
        declencherTroisSix,
        doitPasserAuJoueurSuivant
    } = T;

    function cloneState(state) {
        return Object.assign({}, state, {
            tokens: state.tokens.map(token => Object.assign({}, token)),
            legalMoves: Array.isArray(state.legalMoves)
                ? state.legalMoves.map(move => Object.assign({}, move))
                : [],
            history: Array.isArray(state.history)
                ? state.history.map(entry => Object.assign({}, entry))
                : []
        });
    }

    function failed(state, error) {
        return { ok: false, state: state, error: error };
    }

    function turnChangedEvent(fromIndex, toIndex, playerOrder = PLAYER_ORDER) {
        return {
            type: "TURN_CHANGED",
            from: playerOrder[fromIndex],
            to: playerOrder[toIndex]
        };
    }

    function activePlayerOrder(state) {
        if (state.activePlayers === undefined) return PLAYER_ORDER;
        if (!Array.isArray(state.activePlayers) || state.activePlayers.length === 0) return null;
        const seen = new Set();
        for (const color of state.activePlayers) {
            if (!PLAYER_ORDER.includes(color) || seen.has(color)) return null;
            seen.add(color);
        }
        return state.activePlayers;
    }

    function tokenIsValid(token) {
        if (!token || typeof token !== "object" || Array.isArray(token)
            || !PLAYER_ORDER.includes(token.color)
            || !Number.isInteger(token.tokenIndex)
            || token.tokenIndex < 0 || token.tokenIndex > 3
            || token.id !== token.color + "-" + token.tokenIndex
            || token.player !== token.color
            || !Number.isInteger(token.position)
            || token.position < -1 || token.position > FINISH_POSITION
            || token.state !== S.stateFromPosition(token.position)) {
            return false;
        }
        return true;
    }

    function tokensAreValid(tokens) {
        if (tokens.length !== PLAYER_ORDER.length * 4) return false;

        const tokenKeys = new Set();
        for (let index = 0; index < tokens.length; index++) {
            const token = tokens[index];
            if (!tokenIsValid(token)) return false;

            const key = token.color + "-" + token.tokenIndex;
            if (tokenKeys.has(key)) return false;
            tokenKeys.add(key);
        }
        return true;
    }

    function stateIsValid(state) {
        if (!state || typeof state !== "object" || Array.isArray(state)
            || !Array.isArray(state.tokens)
            || !tokensAreValid(state.tokens)
            || (state.legalMoves !== undefined && !Array.isArray(state.legalMoves))
            || (state.history !== undefined && !Array.isArray(state.history))
            || !Number.isInteger(state.consecutiveSixes)
            || state.consecutiveSixes < 0) return false;
        const playerOrder = activePlayerOrder(state);
        return !!playerOrder
            && Number.isInteger(state.currentPlayerIndex)
            && playerOrder[state.currentPlayerIndex] !== undefined;
    }

    function appliquerAction(state, action) {
        if (!stateIsValid(state) || !action || typeof action !== "object") {
            return failed(state, "INVALID_ACTION");
        }

        if (action.type !== "ROLL" && action.type !== "MOVE") {
            return failed(state, "INVALID_ACTION");
        }
        if (state.winner) return failed(state, "GAME_FINISHED");
        if (!PLAYER_ORDER.includes(action.playerColor)) {
            return failed(state, "INVALID_PLAYER");
        }

        const playerOrder = activePlayerOrder(state);
        const activeIndex = state.currentPlayerIndex;
        const activeColor = playerOrder[activeIndex];
        if (action.playerColor !== activeColor) {
            return failed(state, "NOT_ACTIVE_PLAYER");
        }

        if (action.type === "ROLL") {
            if (state.diceRolled) return failed(state, "DICE_ALREADY_ROLLED");
            if (!Number.isInteger(action.diceValue)
                || action.diceValue < 1 || action.diceValue > 6) {
                return failed(state, "INVALID_DICE_VALUE");
            }

            const nextState = cloneState(state);
            const events = [{
                type: "DICE_ROLLED",
                color: activeColor,
                value: action.diceValue
            }];

            incrementerCompteurSix(nextState, action.diceValue);
            if (estTroisSix(nextState, action.diceValue)) {
                declencherTroisSix(nextState);
                avancerJoueur(nextState);
                events.push({ type: "THIRD_SIX" });
                events.push(turnChangedEvent(activeIndex, nextState.currentPlayerIndex, playerOrder));
                return { ok: true, state: nextState, events: events };
            }

            const legalMoves = getLegalMoves(nextState, activeColor, action.diceValue);
            if (legalMoves.length === 0) {
                nextState.diceValue = null;
                nextState.diceRolled = false;
                nextState.lastRollWasSix = false;
                nextState.legalMoves = [];
                events.push({ type: "NO_LEGAL_MOVE", color: activeColor });

                if (RULES.GARDER_LA_MAIN_SI_6_SANS_COUP && action.diceValue === 6) {
                    events.push({ type: "TURN_RETAINED", color: activeColor });
                } else {
                    avancerJoueur(nextState);
                    events.push(turnChangedEvent(activeIndex, nextState.currentPlayerIndex, playerOrder));
                }
                return { ok: true, state: nextState, events: events };
            }

            nextState.diceValue = action.diceValue;
            nextState.diceRolled = true;
            nextState.lastRollWasSix = action.diceValue === 6;
            nextState.legalMoves = legalMoves.map(move => Object.assign({}, move));
            events.push({
                type: "LEGAL_MOVES",
                color: activeColor,
                moves: legalMoves.map(move => Object.assign({}, move))
            });
            return { ok: true, state: nextState, events: events };
        }

        if (!state.diceRolled) return failed(state, "NO_PENDING_ROLL");
        if (!Number.isInteger(state.diceValue)
            || state.diceValue < 1 || state.diceValue > 6) {
            return failed(state, "INVALID_DICE_VALUE");
        }
        if (!Number.isInteger(action.tokenIndex)
            || action.tokenIndex < 0 || action.tokenIndex > 3) {
            return failed(state, "TOKEN_NOT_FOUND");
        }
        if (!Number.isInteger(action.targetPosition)) {
            return failed(state, "INVALID_TARGET");
        }

        const sourceToken = getToken(state, activeColor, action.tokenIndex);
        if (!sourceToken) return failed(state, "TOKEN_NOT_FOUND");
        if (!isLegalMove(state, activeColor, action.tokenIndex, state.diceValue)
            || action.targetPosition !== getTargetPosition(sourceToken.position, state.diceValue)) {
            return failed(state, "ILLEGAL_MOVE");
        }

        const nextState = cloneState(state);
        const result = appliquerCoup(
            nextState,
            activeColor,
            action.tokenIndex,
            action.targetPosition,
            nextState.diceValue,
            nextState.lastRollWasSix
        );
        if (!result.ok) return failed(state, result.error || "ILLEGAL_MOVE");

        nextState.diceValue = null;
        nextState.diceRolled = false;
        nextState.legalMoves = [];
        nextState.isAnimatingMove = false;

        const events = [{
            type: "MOVE_APPLIED",
            color: activeColor,
            tokenIndex: action.tokenIndex,
            tokenId: result.tokenId,
            fromPosition: result.fromPosition,
            targetPosition: result.targetPosition
        }];

        if (result.captures.length > 0) {
            events.push({
                type: "CAPTURE",
                byColor: activeColor,
                tokens: result.captures.map(token => ({
                    tokenId: token.id,
                    color: token.color,
                    tokenIndex: token.tokenIndex
                }))
            });
        }
        if (result.captureBlocked) {
            events.push({
                type: "CAPTURE_BLOCKED",
                byColor: activeColor,
                targetPosition: result.targetPosition
            });
        }
        if (result.arrived) {
            events.push({
                type: "TOKEN_ARRIVED",
                color: activeColor,
                tokenId: result.tokenId,
                tokenIndex: action.tokenIndex
            });
        }

        if (result.victory) {
            nextState.winner = activeColor;
            events.push({ type: "VICTORY", color: activeColor });
            return { ok: true, state: nextState, events: events };
        }

        if (!doitPasserAuJoueurSuivant(result)) {
            nextState.lastRollWasSix = false;
            events.push({
                type: "BONUS",
                color: activeColor,
                reasons: Object.assign({}, result.reasons)
            });
        } else {
            avancerJoueur(nextState);
            events.push(turnChangedEvent(activeIndex, nextState.currentPlayerIndex, playerOrder));
        }

        return { ok: true, state: nextState, events: events };
    }

    function runGameSelfTests() {
        const passed = [];
        const failedTests = [];

        function assert(condition, message) {
            if (!condition) throw new Error(message);
        }
        function test(name, callback) {
            try {
                callback();
                passed.push(name);
            } catch (error) {
                failedTests.push(name + ": " + error.message);
            }
        }
        function freshState() {
            return S.createInitialState();
        }
        function pendingMove(color, tokenIndex, from, diceValue) {
            const state = freshState();
            const token = getToken(state, color, tokenIndex);
            S.setTokenPosition(token, from);
            state.currentPlayerIndex = PLAYER_ORDER.indexOf(color);
            state.diceValue = diceValue;
            state.diceRolled = true;
            state.lastRollWasSix = diceValue === 6;
            state.legalMoves = [];
            return state;
        }
        function roll(state, color, diceValue) {
            return appliquerAction(state, {
                type: "ROLL",
                playerColor: color,
                diceValue: diceValue
            });
        }
        function move(state, color, tokenIndex, targetPosition) {
            return appliquerAction(state, {
                type: "MOVE",
                playerColor: color,
                tokenIndex: tokenIndex,
                targetPosition: targetPosition
            });
        }
        function event(result, type) {
            return result.events.some(item => item.type === type);
        }
        function stateSnapshot(state) {
            return JSON.stringify(state);
        }

        test("action inconnue refusée", () => {
            const state = freshState();
            assert(appliquerAction(state, { type: "WAIT" }).error === "INVALID_ACTION", "code");
        });
        test("état initial accepte un lancer valide", () => {
            assert(roll(freshState(), "red", 1).ok, "lancer refusé");
        });
        test("partie terminée refuse une action", () => {
            const state = freshState();
            state.winner = "red";
            assert(roll(state, "red", 1).error === "GAME_FINISHED", "code");
        });
        test("mauvais joueur refusé", () => {
            assert(roll(freshState(), "green", 2).error === "NOT_ACTIVE_PLAYER", "code");
        });
        test("couleur invalide refusée", () => {
            assert(roll(freshState(), "purple", 2).error === "INVALID_PLAYER", "code");
        });
        test("lancer 1 sans coup passe au joueur suivant", () => {
            const result = roll(freshState(), "red", 1);
            assert(result.ok && result.state.currentPlayerIndex === 1, "tour non passé");
        });
        test("lancer 5 sans coup passe au joueur suivant", () => {
            const result = roll(freshState(), "red", 5);
            assert(result.ok && result.state.currentPlayerIndex === 1, "tour non passé");
        });
        test("lancer 6 depuis la base génère les coups légaux", () => {
            const result = roll(freshState(), "red", 6);
            assert(result.ok && result.state.legalMoves.length === 4, "quatre coups attendus");
        });
        test("lancer 0 refusé", () => {
            assert(roll(freshState(), "red", 0).error === "INVALID_DICE_VALUE", "code");
        });
        test("lancer 7 refusé", () => {
            assert(roll(freshState(), "red", 7).error === "INVALID_DICE_VALUE", "code");
        });
        test("lancer non entier refusé", () => {
            assert(roll(freshState(), "red", 2.5).error === "INVALID_DICE_VALUE", "code");
        });
        test("valeur de dé absente refusée", () => {
            assert(roll(freshState(), "red", undefined).error === "INVALID_DICE_VALUE", "code");
        });
        test("premier six incrémente le compteur", () => {
            const result = roll(freshState(), "red", 6);
            assert(result.state.consecutiveSixes === 1, "compteur");
        });
        test("deuxième six incrémente le compteur", () => {
            const state = freshState();
            state.consecutiveSixes = 1;
            const result = roll(state, "red", 6);
            assert(result.state.consecutiveSixes === 2, "compteur");
        });
        test("troisième six émet l'événement dédié", () => {
            const state = freshState();
            state.consecutiveSixes = 2;
            const result = roll(state, "red", 6);
            assert(result.ok && event(result, "THIRD_SIX"), "événement absent");
        });
        test("troisième six ne déplace aucun pion", () => {
            const state = freshState();
            state.consecutiveSixes = 2;
            const before = state.tokens.map(token => token.position);
            const result = roll(state, "red", 6);
            assert(JSON.stringify(result.state.tokens.map(token => token.position)) === JSON.stringify(before), "pion déplacé");
        });
        test("troisième six ne perd aucun pion", () => {
            const state = freshState();
            state.consecutiveSixes = 2;
            const result = roll(state, "red", 6);
            assert(result.state.tokens.every(token => token.position === -1), "pion perdu");
        });
        test("troisième six remet le compteur à zéro", () => {
            const state = freshState();
            state.consecutiveSixes = 2;
            assert(roll(state, "red", 6).state.consecutiveSixes === 0, "compteur non remis à zéro");
        });
        test("troisième six change de joueur", () => {
            const state = freshState();
            state.consecutiveSixes = 2;
            const result = roll(state, "red", 6);
            assert(result.state.currentPlayerIndex === 1 && event(result, "TURN_CHANGED"), "tour non passé");
        });
        test("lancer avec coups disponibles garde le joueur actif", () => {
            const result = roll(freshState(), "red", 6);
            assert(result.state.currentPlayerIndex === 0 && result.state.diceRolled, "état du lancer");
        });
        test("lancer sans coup non-six passe le tour", () => {
            const result = roll(freshState(), "red", 3);
            assert(event(result, "NO_LEGAL_MOVE") && result.state.currentPlayerIndex === 1, "transition");
        });
        test("legalMoves est recalculé depuis rules.js", () => {
            const state = freshState();
            state.legalMoves = [{ tokenIndex: 99, from: 99, to: 99 }];
            const result = roll(state, "red", 6);
            assert(result.state.legalMoves.length === 4 && result.state.legalMoves.every(move => move.to === 0), "liste falsifiée conservée");
        });
        test("ROLL fonctionne sans legalMoves", () => {
            const state = freshState();
            delete state.legalMoves;
            const result = roll(state, "red", 6);
            assert(result.ok && result.state.legalMoves.length === 4, "coups légaux non recalculés");
            assert(!Object.prototype.hasOwnProperty.call(state, "legalMoves"), "source modifiée");
        });
        test("MOVE légal fonctionne sans legalMoves", () => {
            const state = pendingMove("red", 0, 5, 3);
            delete state.legalMoves;
            const result = move(state, "red", 0, 8);
            assert(result.ok && getToken(result.state, "red", 0).position === 8, "coup refusé ou non appliqué");
            assert(!Object.prototype.hasOwnProperty.call(state, "legalMoves"), "source modifiée");
        });
        test("ROLL fonctionne sans history", () => {
            const state = freshState();
            delete state.history;
            const result = roll(state, "red", 6);
            assert(result.ok && result.state.legalMoves.length === 4, "lancer refusé");
            assert(!Object.prototype.hasOwnProperty.call(state, "history"), "source modifiée");
        });
        test("ROLL fonctionne sans legalMoves ni history", () => {
            const state = freshState();
            delete state.legalMoves;
            delete state.history;
            const snapshot = stateSnapshot(state);
            const result = roll(state, "red", 6);
            assert(result.ok && result.state.legalMoves.length === 4, "lancer refusé");
            assert(stateSnapshot(state) === snapshot, "état source modifié");
            assert(result.state.history.length === 0, "historique candidat non normalisé");
        });
        test("MOVE fonctionne sans legalMoves ni history", () => {
            const state = pendingMove("red", 0, 5, 3);
            delete state.legalMoves;
            delete state.history;
            const snapshot = stateSnapshot(state);
            const result = move(state, "red", 0, 8);
            assert(result.ok && getToken(result.state, "red", 0).position === 8, "coup refusé ou non appliqué");
            assert(stateSnapshot(state) === snapshot, "état source modifié");
            assert(result.state.history.length === 0, "historique candidat non normalisé");
        });
        test("legalMoves falsifié ne peut pas autoriser un coup illégal", () => {
            const state = pendingMove("red", 0, 5, 3);
            state.legalMoves = [{ tokenIndex: 0, targetPosition: 999 }];
            const snapshot = stateSnapshot(state);
            const result = move(state, "red", 0, 9);
            assert(!result.ok && result.error === "ILLEGAL_MOVE", "coup illégal autorisé");
            assert(stateSnapshot(state) === snapshot, "état source modifié");
        });
        test("legalMoves périmé ne peut pas autoriser un coup illégal", () => {
            const state = pendingMove("red", 0, 5, 3);
            state.legalMoves = [{ tokenIndex: 0, from: 5, to: 9 }];
            const snapshot = stateSnapshot(state);
            const result = move(state, "red", 0, 9);
            assert(!result.ok && result.error === "ILLEGAL_MOVE", "cache périmé autorisant le coup");
            assert(stateSnapshot(state) === snapshot, "état source modifié");
        });
        test("six sans coup légal conserve la main selon la règle actuelle", () => {
            const state = freshState();
            S.setTokenPosition(getToken(state, "green", 0), 39);
            S.setTokenPosition(getToken(state, "green", 1), 39);
            const result = roll(state, "red", 6);
            assert(result.ok && result.state.currentPlayerIndex === 0, "joueur changé");
            assert(result.state.diceValue === null && !result.state.diceRolled, "dé non consommé");
            assert(result.state.consecutiveSixes === 1, "compteur de six modifié");
            assert(event(result, "TURN_RETAINED"), "événement main conservée absent");
        });
        test("lancer déjà en attente refusé", () => {
            const state = roll(freshState(), "red", 6).state;
            assert(roll(state, "red", 2).error === "DICE_ALREADY_ROLLED", "code");
        });
        test("déplacement normal", () => {
            const result = move(pendingMove("red", 0, 5, 3), "red", 0, 8);
            assert(result.ok && getToken(result.state, "red", 0).position === 8, "position");
        });
        test("sortie de base sur 6", () => {
            const result = move(pendingMove("red", 0, -1, 6), "red", 0, 0);
            assert(result.ok && getToken(result.state, "red", 0).position === 0, "sortie");
        });
        test("destination illégale refusée", () => {
            assert(move(pendingMove("red", 0, 5, 3), "red", 0, 9).error === "ILLEGAL_MOVE", "code");
        });
        test("dépassement de l'arrivée refusé", () => {
            assert(move(pendingMove("red", 0, 55, 2), "red", 0, 57).error === "ILLEGAL_MOVE", "code");
        });
        test("destination incohérente avec le dé refusée", () => {
            assert(move(pendingMove("red", 0, 5, 3), "red", 0, 7).error === "ILLEGAL_MOVE", "code");
        });
        test("déplacement sans lancer en attente refusé", () => {
            assert(move(freshState(), "red", 0, 0).error === "NO_PENDING_ROLL", "code");
        });
        test("dé n'est pas accepté s'il est invalide dans l'état", () => {
            const state = pendingMove("red", 0, 5, 3);
            state.diceValue = 9;
            assert(move(state, "red", 0, 14).error === "INVALID_DICE_VALUE", "code");
        });
        test("index de pion invalide refusé", () => {
            assert(move(pendingMove("red", 0, 5, 3), "red", 9, 8).error === "TOKEN_NOT_FOUND", "code");
        });
        test("MOVE valide même si legalMoves est vide ou périmé", () => {
            const state = pendingMove("red", 0, 5, 3);
            state.legalMoves = [{ tokenIndex: 1, from: -1, to: 0 }];
            const result = move(state, "red", 0, 8);
            assert(result.ok && getToken(result.state, "red", 0).position === 8, "moteur dépend du cache");
        });
        test("capture normale et événement", () => {
            const state = pendingMove("red", 0, 15, 3);
            S.setTokenPosition(getToken(state, "green", 0), 5);
            const result = move(state, "red", 0, 18);
            assert(result.ok && getToken(result.state, "green", 0).position === -1, "capture non appliquée");
            assert(event(result, "CAPTURE"), "événement capture absent");
        });
        test("case protégée empêche la capture", () => {
            const state = pendingMove("red", 0, 5, 3);
            S.setTokenPosition(getToken(state, "green", 0), 47);
            const result = move(state, "red", 0, 8);
            assert(result.ok && getToken(result.state, "green", 0).position === 47, "victime déplacée");
        });
        test("capture bloquée émet un événement dédié", () => {
            const state = pendingMove("red", 0, 5, 3);
            S.setTokenPosition(getToken(state, "green", 0), 47);
            const result = move(state, "red", 0, 8);
            assert(event(result, "CAPTURE_BLOCKED"), "événement absent");
        });
        test("blocage adverse interdit", () => {
            const state = pendingMove("green", 0, 43, 1);
            S.setTokenPosition(getToken(state, "red", 0), 5);
            S.setTokenPosition(getToken(state, "red", 1), 5);
            assert(move(state, "green", 0, 44).error === "ILLEGAL_MOVE", "bloc franchi");
        });
        test("pont plus grand traverse un pont adverse", () => {
            const state = pendingMove("green", 0, 5, 6);
            for (let index = 1; index < 4; index++) S.setTokenPosition(getToken(state, "green", index), 5);
            for (let index = 0; index < 3; index++) S.setTokenPosition(getToken(state, "red", index), 20);
            assert(move(state, "green", 0, 11).ok, "traversée refusée");
        });
        test("pont de taille égale ne traverse pas", () => {
            const state = pendingMove("green", 0, 5, 6);
            for (let index = 1; index < 3; index++) S.setTokenPosition(getToken(state, "green", index), 5);
            for (let index = 0; index < 3; index++) S.setTokenPosition(getToken(state, "red", index), 20);
            assert(move(state, "green", 0, 11).error === "ILLEGAL_MOVE", "pont égal franchi");
        });
        test("pont inférieur ne traverse pas", () => {
            const state = pendingMove("green", 0, 5, 6);
            S.setTokenPosition(getToken(state, "green", 1), 5);
            for (let index = 0; index < 3; index++) S.setTokenPosition(getToken(state, "red", index), 20);
            assert(move(state, "green", 0, 11).error === "ILLEGAL_MOVE", "pont inférieur franchi");
        });
        test("plusieurs ponts adverses sont validés séparément", () => {
            const state = pendingMove("green", 0, 5, 6);
            for (let index = 1; index < 4; index++) S.setTokenPosition(getToken(state, "green", index), 5);
            S.setTokenPosition(getToken(state, "red", 0), 7);
            S.setTokenPosition(getToken(state, "red", 1), 7);
            S.setTokenPosition(getToken(state, "yellow", 0), 36);
            S.setTokenPosition(getToken(state, "yellow", 1), 36);
            assert(move(state, "green", 0, 11).ok, "les deux ponts n'ont pas été traversés");
        });
        test("arrivée exacte émet TOKEN_ARRIVED", () => {
            const result = move(pendingMove("red", 0, 54, 2), "red", 0, 56);
            assert(result.ok && event(result, "TOKEN_ARRIVED"), "arrivée non signalée");
        });
        test("arrivée donne le bonus configuré", () => {
            const result = move(pendingMove("red", 0, 54, 2), "red", 0, 56);
            assert(event(result, "BONUS") && result.state.currentPlayerIndex === 0, "bonus absent");
        });
        test("quatre pions arrivés fixent le gagnant", () => {
            const state = pendingMove("red", 3, 54, 2);
            for (let index = 0; index < 3; index++) S.setTokenPosition(getToken(state, "red", index), 56);
            const result = move(state, "red", 3, 56);
            assert(result.ok && result.state.winner === "red" && event(result, "VICTORY"), "victoire absente");
        });
        test("victoire ne change pas le joueur", () => {
            const state = pendingMove("red", 3, 54, 2);
            for (let index = 0; index < 3; index++) S.setTokenPosition(getToken(state, "red", index), 56);
            const result = move(state, "red", 3, 56);
            assert(result.state.currentPlayerIndex === 0 && !event(result, "TURN_CHANGED"), "tour changé");
        });
        test("victoire est prioritaire sur un bonus de six", () => {
            const state = pendingMove("red", 3, 50, 6);
            for (let index = 0; index < 3; index++) S.setTokenPosition(getToken(state, "red", index), 56);
            const result = move(state, "red", 3, 56);
            assert(result.state.winner === "red" && !event(result, "BONUS"), "bonus après victoire");
        });
        test("refus ne modifie pas l'état source", () => {
            const state = pendingMove("red", 0, 5, 3);
            const before = stateSnapshot(state);
            const result = move(state, "red", 0, 10);
            assert(!result.ok && stateSnapshot(state) === before, "état source muté");
        });
        test("succès copie tokens et leurs objets", () => {
            const state = pendingMove("red", 0, 5, 3);
            const sourceToken = getToken(state, "red", 0);
            const result = move(state, "red", 0, 8);
            assert(result.state !== state && result.state.tokens !== state.tokens, "tableau partagé");
            assert(getToken(result.state, "red", 0) !== sourceToken && sourceToken.position === 5, "objet token partagé");
        });
        test("identité de couleur du pion préservée", () => {
            const result = move(pendingMove("red", 0, 5, 3), "red", 0, 8);
            const token = getToken(result.state, "red", 0);
            assert(token.id === "red-0" && token.color === "red" && token.player === "red", "identité modifiée");
        });
        test("parties indépendantes n'altèrent pas leur état source", () => {
            const first = freshState();
            const second = freshState();
            const result = roll(first, "red", 6);
            assert(result.ok && second.diceValue === null && second.currentPlayerIndex === 0, "états couplés");
        });
        test("transitions déterministes sans tirage interne", () => {
            const first = roll(freshState(), "red", 6);
            const second = roll(freshState(), "red", 6);
            assert(stateSnapshot(first.state) === stateSnapshot(second.state), "résultat non déterministe");
        });
        test("fonctionne avec état explicite sans dépendance DOM", () => {
            const result = roll(freshState(), "red", 1);
            assert(result.ok && Array.isArray(result.events), "transition exigeant un environnement navigateur");
        });

        return {
            ok: failedTests.length === 0,
            passed: passed,
            failed: failedTests
        };
    }

    return {
        appliquerAction: appliquerAction,
        runGameSelfTests: runGameSelfTests
    };
});
