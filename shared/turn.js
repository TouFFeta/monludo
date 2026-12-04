/* ============================================================
   LUDO — LOGIQUE DE TOUR (navigateur + Node.js)
   ------------------------------------------------------------
   Ce fichier contient UNIQUEMENT le noyau logique de tour :
   - avancer le joueur courant
   - gérer le compteur de 6
   - détecter la règle des trois 6
   - remettre le dé à zéro lors du déclenchement des trois 6

   Il ne contient :
   - aucun accès au DOM
   - aucun timer
   - aucune animation
   - aucune dépendance à gameState global
   - aucune dépendance au serveur ou aux bots

   Chaque fonction reçoit explicitement `state`.

   Chargement navigateur : voir index.html
     constants.js → state.js → rules.js → bot.js → move.js → turn.js → script.js

   Utilisation Node :
     const Turn = require("./shared/turn.js");
   ============================================================ */

(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        const constants = require("./constants.js");
        module.exports = factory(constants);
    } else {
        root.LudoTurn = factory(root.LudoConstants);
    }
})(typeof self !== "undefined" ? self : this, function (C) {
    "use strict";

    if (!C) {
        throw new Error(
            "shared/turn.js : shared/constants.js doit être chargé AVANT shared/turn.js."
        );
    }

    const { RULES, PLAYER_ORDER } = C;

    /* ============================================================
       FONCTION 1 — avancerJoueur(state)
       ------------------------------------------------------------
       Avance l'index du joueur courant (rotation circulaire) et
       réinitialise les champs logiques du tour.

       N'a AUCUN effet sur le DOM, les timers, les bots, les
       messages, ou l'historique. Ces responsabilités restent
       gérées par le wrapper `passerAuJoueurSuivant` côté client.
       ============================================================ */

    function avancerJoueur(state) {
        const playerOrder = Array.isArray(state.activePlayers) && state.activePlayers.length > 0
            ? state.activePlayers
            : PLAYER_ORDER;
        state.currentPlayerIndex =
            (state.currentPlayerIndex + 1) % playerOrder.length;
        state.diceValue        = null;
        state.diceRolled       = false;
        state.legalMoves       = [];
        state.lastRollWasSix   = false;
        state.consecutiveSixes = 0;
    }


    /* ============================================================
       FONCTION 2 — incrementerCompteurSix(state, value)
       ------------------------------------------------------------
       Incrémente consecutiveSixes si `value === 6`, sinon le remet
       à 0. Aucun autre effet de bord.
       ============================================================ */

    function incrementerCompteurSix(state, value) {
        state.consecutiveSixes = (value === 6) ? state.consecutiveSixes + 1 : 0;
    }


    /* ============================================================
       FONCTION 3 — estTroisSix(state, value)
       ------------------------------------------------------------
       Retourne true si le tour doit passer au joueur suivant selon
       la règle des trois 6 consécutifs. Fonction PURE : ne modifie
       rien.

       Équivalent à la condition historique :
         RULES.TROIS_6_TOUR_PERDU && consecutiveSixes >= 3
       `value === 6` est implicite : consecutiveSixes est remis à 0
       à chaque tirage non-6, donc >= 3 ne peut arriver qu'après un 6.
       ============================================================ */

    function estTroisSix(state, value) {
        if (!RULES.TROIS_6_TOUR_PERDU) return false;
        if (value !== 6) return false;
        return state.consecutiveSixes >= 3;
    }


    /* ============================================================
       FONCTION 4 — declencherTroisSix(state)
       ------------------------------------------------------------
       Remet le dé dans son état « pas encore lancé » quand les
       trois 6 sont atteints.

       Ne touche NI aux pions, NI à currentPlayerIndex,
       NI à consecutiveSixes : le reset du compteur reste la
       responsabilité de `avancerJoueur()` lorsque le tour passe
       effectivement.
       ============================================================ */

    function declencherTroisSix(state) {
        state.diceValue  = null;
        state.diceRolled = false;
    }

    function raisonsDepuisResult(result) {
        const reasons = [];
        if (result.reasons.six) reasons.push("6");
        if (result.reasons.capture) reasons.push("capture");
        if (result.reasons.arrival) reasons.push("arrivée");
        return reasons;
    }

    function choisirTexteBonus(raisons) {
        if (raisons.indexOf("arrivée") !== -1) return "Pion arrivé — encore un tour !";
        if (raisons.indexOf("capture") !== -1) return "Capture — encore un tour !";
        return "Encore un tour !";
    }

    function doitPasserAuJoueurSuivant(result) {
        return !result.victory && raisonsDepuisResult(result).length === 0;
    }


    /* ============================================================
       TESTS INTERNES — LudoTurn.runTurnSelfTests()
       ============================================================ */

    function runTurnSelfTests() {
        const passed = [];
        function assertRule(cond, msg) { if (!cond) throw new Error(msg); }

        function freshState() {
            return {
                currentPlayerIndex: 0,
                diceValue: null,
                diceRolled: false,
                legalMoves: [],
                winner: null,
                consecutiveSixes: 0,
                lastRollWasSix: false,
                history: [],
                tokens: [{ id: "red-0", color: "red", player: "red", tokenIndex: 0, position: -1, state: "BASE" }]
            };
        }

        try {
            /* 1 */
            let st = freshState();
            avancerJoueur(st);
            assertRule(st.currentPlayerIndex === 1, "1: index 0 → 1");
            passed.push("1. avancerJoueur 0 → 1");

            /* 2 */
            st = freshState();
            st.currentPlayerIndex = 3;
            avancerJoueur(st);
            assertRule(st.currentPlayerIndex === 0, "2: index 3 → 0");
            passed.push("2. avancerJoueur 3 → 0 (rotation)");

            /* 3 */
            st = freshState();
            st.diceValue = 4;
            st.diceRolled = true;
            st.legalMoves = [{ tokenIndex: 0 }];
            st.lastRollWasSix = true;
            st.consecutiveSixes = 2;
            avancerJoueur(st);
            assertRule(st.diceValue === null, "3a: diceValue null");
            assertRule(st.diceRolled === false, "3b: diceRolled false");
            assertRule(Array.isArray(st.legalMoves) && st.legalMoves.length === 0, "3c: legalMoves vide");
            assertRule(st.lastRollWasSix === false, "3d: lastRollWasSix false");
            assertRule(st.consecutiveSixes === 0, "3e: consecutiveSixes 0");
            passed.push("3. avancerJoueur : reset complet du tour");

            /* 4 */
            st = freshState(); incrementerCompteurSix(st, 6);
            assertRule(st.consecutiveSixes === 1, "4: 0 + 6 → 1");
            passed.push("4. incrementerCompteurSix 0 + 6 → 1");

            /* 5 */
            st = freshState(); st.consecutiveSixes = 1; incrementerCompteurSix(st, 6);
            assertRule(st.consecutiveSixes === 2, "5: 1 + 6 → 2");
            passed.push("5. incrementerCompteurSix 1 + 6 → 2");

            /* 6 */
            st = freshState(); st.consecutiveSixes = 2; incrementerCompteurSix(st, 6);
            assertRule(st.consecutiveSixes === 3, "6: 2 + 6 → 3");
            passed.push("6. incrementerCompteurSix 2 + 6 → 3");

            /* 7 */
            st = freshState(); st.consecutiveSixes = 3; incrementerCompteurSix(st, 4);
            assertRule(st.consecutiveSixes === 0, "7: 3 + 4 → 0");
            passed.push("7. incrementerCompteurSix reset sur non-6");

            /* 8 */
            st = freshState(); st.consecutiveSixes = 1;
            assertRule(estTroisSix(st, 6) === false, "8: compteur 1 → false");
            passed.push("8. estTroisSix compteur 1 → false");

            /* 9 */
            st = freshState(); st.consecutiveSixes = 2;
            assertRule(estTroisSix(st, 6) === false, "9: compteur 2 → false");
            passed.push("9. estTroisSix compteur 2 → false");

            /* 10 */
            st = freshState(); st.consecutiveSixes = 3;
            assertRule(estTroisSix(st, 6) === true, "10: compteur 3 + 6 → true");
            passed.push("10. estTroisSix compteur 3 + 6 → true");

            /* 11 */
            st = freshState(); st.diceValue = 6; st.diceRolled = true;
            declencherTroisSix(st);
            assertRule(st.diceValue === null, "11a: diceValue null");
            assertRule(st.diceRolled === false, "11b: diceRolled false");
            passed.push("11. declencherTroisSix : dé remis à zéro");

            /* 12 */
            st = freshState();
            const tokensAvant = JSON.stringify(st.tokens);
            declencherTroisSix(st);
            assertRule(JSON.stringify(st.tokens) === tokensAvant, "12: tokens inchangés");
            passed.push("12. declencherTroisSix : tokens inchangés");

            /* 13 */
            st = freshState(); st.currentPlayerIndex = 2;
            declencherTroisSix(st);
            assertRule(st.currentPlayerIndex === 2, "13: currentPlayerIndex inchangé");
            passed.push("13. declencherTroisSix : currentPlayerIndex inchangé");

            /* 14 */
            st = freshState(); st.consecutiveSixes = 3;
            declencherTroisSix(st);
            assertRule(st.consecutiveSixes === 3, "14: consecutiveSixes inchangé");
            passed.push("14. declencherTroisSix : consecutiveSixes inchangé");

            /* 15 */
            const resultAvecToutesLesRaisons = {
                reasons: { six: true, capture: true, arrival: true }
            };
            const reasonsAvant = JSON.stringify(resultAvecToutesLesRaisons);
            const raisons = raisonsDepuisResult(resultAvecToutesLesRaisons);
            assertRule(JSON.stringify(raisons) === JSON.stringify(["6", "capture", "arrivée"]),
                "15: ordre des raisons");
            assertRule(JSON.stringify(resultAvecToutesLesRaisons) === reasonsAvant,
                "15: résultat inchangé");
            passed.push("15. raisonsDepuisResult : ordre et pureté");

            /* 16 */
            assertRule(raisonsDepuisResult({ reasons: { six: false, capture: false, arrival: false } }).length === 0,
                "16: aucune raison");
            passed.push("16. raisonsDepuisResult : aucune raison");

            /* 17 */
            assertRule(choisirTexteBonus(["6", "capture", "arrivée"]) === "Pion arrivé — encore un tour !",
                "17: arrivée prioritaire");
            passed.push("17. choisirTexteBonus : priorité à l'arrivée");

            /* 18 */
            assertRule(choisirTexteBonus(["6", "capture"]) === "Capture — encore un tour !",
                "18: capture prioritaire sur 6");
            passed.push("18. choisirTexteBonus : priorité à la capture");

            /* 19 */
            assertRule(choisirTexteBonus(["6"]) === "Encore un tour !",
                "19: texte du bonus de 6");
            passed.push("19. choisirTexteBonus : texte du bonus de 6");

            /* 20 */
            assertRule(doitPasserAuJoueurSuivant({
                victory: false,
                reasons: { six: false, capture: false, arrival: false }
            }), "20: passer sans bonus");
            passed.push("20. doitPasserAuJoueurSuivant : aucun bonus");

            /* 21 */
            assertRule(!doitPasserAuJoueurSuivant({
                victory: false,
                reasons: { six: true, capture: false, arrival: false }
            }), "21: ne pas passer sur bonus de 6");
            assertRule(!doitPasserAuJoueurSuivant({
                victory: false,
                reasons: { six: false, capture: true, arrival: false }
            }), "21: ne pas passer sur bonus de capture");
            assertRule(!doitPasserAuJoueurSuivant({
                victory: false,
                reasons: { six: false, capture: false, arrival: true }
            }), "21: ne pas passer sur bonus d'arrivée");
            passed.push("21. doitPasserAuJoueurSuivant : bonus conserve la main");

            /* 22 */
            assertRule(!doitPasserAuJoueurSuivant({
                victory: true,
                reasons: { six: false, capture: false, arrival: false }
            }), "22: une victoire ne passe pas le tour");
            passed.push("22. doitPasserAuJoueurSuivant : victoire prioritaire");

            return { ok: true, passed, failed: [] };
        } catch (error) {
            return { ok: false, passed, failed: error.message };
        }
    }


    /* ============================================================
       EXPORTS
       ============================================================ */

    return {
        avancerJoueur,
        incrementerCompteurSix,
        estTroisSix,
        declencherTroisSix,
        raisonsDepuisResult,
        choisirTexteBonus,
        doitPasserAuJoueurSuivant,
        runTurnSelfTests
    };
});