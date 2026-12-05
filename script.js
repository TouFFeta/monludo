/* ============================================================
   LUDO — MOTEUR DE JEU LOCAL (4 joueurs sur le même appareil)

   ARCHITECTURE (ne jamais inverser cet ordre) :
   ÉTAT LOGIQUE → RÈGLES → VALIDATION → ANIMATION → AFFICHAGE

   Le moteur est la SEULE source de vérité.
   Aucune position n'est décidée par le CSS ou par une animation.
   ============================================================ */


/* ============================================================
    CONSTANTES PARTAGÉES
    ------------------------------------------------------------
    shared/constants.js est chargé AVANT ce fichier (voir index.html).
    Il expose window.LudoConstants. Toutes les constantes pures
    du jeu proviennent de là — source unique de vérité.
    ============================================================ */

const {
     TOKEN_STATE,
     SEAT_TYPE,
     BOT_LEVELS,
     RULES,
     BOARD_SIZE,
     RING,
     STAR_RING_INDEXES,
     HOME_PATHS,
     LAST_COMMON_POSITION,
     FIRST_HOME_POSITION,
     FINISH_POSITION,
     PLAYER_ORDER,
     PLAYERS,
     SAFE_RING_INDEXES,
     DICE_PIP_PATTERNS,
     BOT_CONFIG,
     GAME_MODES
} = window.LudoConstants;

/* ============================================================
   ÉTAT DU JEU PARTAGÉ
   ------------------------------------------------------------
   shared/state.js est chargé APRÈS shared/constants.js
   et AVANT script.js (voir index.html).
   Il expose window.LudoState.
   ============================================================ */

const {
    stateFromPosition,
    setTokenPosition,
    createTokens,
    createInitialState
} = window.LudoState;
const { SKIN_CATALOG, FLAG_CATALOG, sanitizeSkinSelection } = window.LudoSkins;

const EQUIPPED_SKIN_KEY = "ludo_equipped_skin_v1";
let skinOnlineGame = false;
let skinOnlineRoster = [];
let skinStorageWarning = null;

function chargerSkinEquipe() {
    try {
        const saved = localStorage.getItem(EQUIPPED_SKIN_KEY);
        const parsed = saved ? JSON.parse(saved) : null;
        return sanitizeSkinSelection(parsed && parsed.skinId, parsed && parsed.skinFlag);
    } catch (error) {
        skinStorageWarning = error;
        console.error("LUDO — impossible de lire le skin équipé :", error);
        return sanitizeSkinSelection("classic");
    }
}

function jouerSonAudio(method, ...args) {
    if (gameAudio && typeof gameAudio[method] === "function") {
        gameAudio[method](...args);
    }
}

let equippedSkinSelection = chargerSkinEquipe();

/* ============================================================
   RÈGLES PARTAGÉES
   ------------------------------------------------------------
   shared/rules.js est chargé APRÈS constants.js et state.js.
   Les fonctions pures gardent leur signature.
   Les fonctions qui lisent l'état prennent `state` en premier
   paramètre dans rules.js ; ici, de petits wrappers réinjectent
   gameState pour conserver les appels existants inchangés.
   ============================================================ */

const Rules = window.LudoRules;

/* --- Fonctions pures : signatures identiques à avant --- */
const {
    coordinateKey,
    isCommonPosition,
    getRingIndex,
    getLogicalCoordinate,
    isSafeRingIndex,
    getTargetPosition
} = Rules;

/* --- Wrappers de compatibilité (délèguent à rules.js) --- */
function tokensOf(color)                { return Rules.tokensOf(gameState, color); }
function getToken(color, tokenIndex)    { return Rules.getToken(gameState, color, tokenIndex); }
function getRingOccupants(ringIndex)    { return Rules.getRingOccupants(gameState, ringIndex); }
function getBlockAtRingIndex(ringIndex) { return Rules.getBlockAtRingIndex(gameState, ringIndex); }
function tailleDePontSurPosition(c, p)  { return Rules.tailleDePontSurPosition(gameState, c, p); }
function pathIsBlocked(c, from, to)     { return Rules.pathIsBlocked(gameState, c, from, to); }
function isLegalMove(c, idx, dv)        { return Rules.isLegalMove(gameState, c, idx, dv); }
function getLegalMoves(c, dv)           { return Rules.getLegalMoves(gameState, c, dv); }
function verifierVictoire(color)        { return Rules.verifierVictoire(gameState, color); }
function nombreArrives(c)               { return Rules.nombreArrives(gameState, c); }

/* ============================================================
   INTELLIGENCE DES BOTS (module partagé)
   ------------------------------------------------------------
   shared/bot.js contient l'analyse et la décision pures.
   Ci-dessous, de petits wrappers réinjectent `gameState` pour
   que les appelants existants (executeBotTurn, tests) restent
   inchangés.
   ============================================================ */

const Bot = window.LudoBot;

function alliesSurRing(color, ringIndex, saufTokenIndex) {
    return Bot.alliesSurRing(gameState, color, ringIndex, saufTokenIndex);
}
function adversairesDerriere(color, ringIndex, portee) {
    return Bot.adversairesDerriere(gameState, color, ringIndex, portee);
}
function ciblesAuProchainTour(color, position) {
    return Bot.ciblesAuProchainTour(gameState, color, position);
}
function risqueDeCapture(color, position, protegeParBlocage) {
    return Bot.risqueDeCapture(gameState, color, position, protegeParBlocage);
}
function analyserCoupBot(color, move) {
    return Bot.analyserCoupBot(gameState, color, move);
}
function scoreMove(color, move, level) {
    return Bot.scoreMove(gameState, color, move, level);
}
function chooseBotMove(color, diceValue, level) {
    return Bot.chooseBotMove(gameState, color, diceValue, level);
}

/* ============================================================
   LOGIQUE DE TOUR (module partagé)
   ------------------------------------------------------------
   shared/game.js orchestre les transitions de tour via
   shared/turn.js ; lancerDe conserve l'animation côté client.
   ============================================================ */

const {
    raisonsDepuisResult,
    choisirTexteBonus
} = window.LudoTurn;


/* ============================================================
    0. RÈGLES ACTIVÉES
    ============================================================ */

/* RULES est définie dans shared/constants.js (voir bloc d'import en haut). */


/* ============================================================
   1. ÉLÉMENTS DE L'INTERFACE
   ============================================================ */

const homeScreen       = document.getElementById("homeScreen");
const gameScreen       = document.getElementById("gameScreen");
const playNowButton    = document.getElementById("playNowButton");
const resumeGameButton = document.getElementById("resumeGameButton");
const backHomeButton   = document.getElementById("backHomeButton");
const brandHome        = document.getElementById("brandHome");

const navHome          = document.getElementById("navHome");
const navPlay          = document.getElementById("navPlay");
const navRanking       = document.getElementById("navRanking");
const navEvents        = document.getElementById("navEvents");
const navShop          = document.getElementById("navShop");
const navLogin         = document.getElementById("navLogin");
const navProfile       = document.getElementById("navProfile");
const navNotifications = document.getElementById("navNotifications");

const modeButtons      = document.querySelectorAll(".mode-button[data-mode]");
const botLevelButtons  = document.querySelectorAll(".bot-level-button");
const botCountButtons  = document.querySelectorAll(".bot-count-button");
const colorChoiceButtons = document.querySelectorAll(".color-choice[data-player-color]");

const ludoBoard        = document.getElementById("ludoBoard");
const diceButton       = document.getElementById("diceButton");
const diceButtonLabel  = diceButton ? diceButton.querySelector(".dice-button-label") : null;
const diceCube         = document.getElementById("diceCube");
const autoSixButton    = document.getElementById("autoSixButton");
const diceValueText    = document.getElementById("diceValueText");
const diceMessage      = document.getElementById("diceMessage");
const lastResultValue  = document.getElementById("lastResultValue");
const restartButton    = document.getElementById("restartButton");
const newGameButton    = document.getElementById("newGameButton");
const gameModeLabel    = document.getElementById("gameModeLabel");
const toast            = document.getElementById("toast");
const turnBonus        = document.getElementById("turnBonus");
const turnCard         = document.querySelector(".turn-card");

const turnColorIndicator = document.querySelector(".turn-color-indicator");
const playerAvatar       = document.querySelector(".player-avatar");
const playerInfoStrong   = document.querySelector(".player-info strong");
const playerInfoSmall    = document.querySelector(".player-info small");
const playerRows         = document.querySelectorAll(".players-card .player-row");

const historyList      = document.getElementById("historyList");
const historyCount     = document.getElementById("historyCount");

const soundButton      = document.getElementById("soundButton");
const soundButtonLabel = soundButton ? soundButton.querySelector(".sound-button-label") : null;
const settingsButton   = document.getElementById("settingsButton");
const settingsModal    = document.getElementById("settingsModal");
const closeSettingsBtn = document.getElementById("closeSettingsBtn");
const sfxEnabledToggle = document.getElementById("sfxEnabledToggle");
const ambientEnabledToggle = document.getElementById("ambientEnabledToggle");
const helpButton       = document.getElementById("helpButton");
const gameAudio        = window.LudoAudio;

const winnerOverlay     = document.getElementById("winnerOverlay");
const winnerName        = document.getElementById("winnerName");
const winnerColorDot    = document.getElementById("winnerColorDot");
const playAgainButton   = document.getElementById("playAgainButton");
const backToHomeFromWin = document.getElementById("backToHomeFromWin");
const rankingModal      = document.getElementById("rankingModal");
const closeRankingBtn   = document.getElementById("closeRankingBtn");
const rankingPseudoInput = document.getElementById("rankingPseudoInput");
const saveRankingPseudoBtn = document.getElementById("saveRankingPseudoBtn");
const shopModal         = document.getElementById("shopModal");
const closeShopBtn      = document.getElementById("closeShopBtn");
const shopPreviewColors = document.getElementById("shopPreviewColors");
const skinsGrid         = document.getElementById("skinsGrid");
const shopStatus        = document.getElementById("shopStatus");
const shopSkinCount     = document.getElementById("shopSkinCount");


/* ============================================================
   2. DURÉES D'ANIMATION
   ============================================================ */

/* Géométrie, couleurs et règles : voir shared/constants.js.
    Seules les durées d'animation restent ici (client uniquement). */

/* Durées d'animation (ms) */
const DICE_ANIMATION_MS = 850;   /* roulement du dé          */
const MOVE_STEP_MS      = 110;   /* glissement d'une case    */
const BASE_EXIT_MS      = 340;   /* sortie de base           */
const CAPTURE_RETURN_MS = 430;   /* retour du pion capturé   */
const ARRIVAL_MS        = 380;   /* petit saut à l'arrivée   */


/* ============================================================
   3. ÉTAT LOGIQUE + IDENTITÉ DES PIONS
   ============================================================ */

let gameState = null;
let autoSixEnabled = false;
let autoSixTimer = null;
const autoSixNoMoves = new Set();

/* Identifiant de la partie en cours.
   Chaque nouvelle partie l'incrémente : toute animation ou tout
   déplacement lancé par une partie précédente s'interrompt aussitôt. */
let partieId = 0;
let winSoundPartieId = null;
let movementTrailLayer = null;

function partieActive(id) { return id === partieId; }

/* stateFromPosition, createTokens, createInitialState
    → voir shared/state.js */

function turnOrderForState(state) {
    return state && Array.isArray(state.activePlayers) ? state.activePlayers : PLAYER_ORDER;
}

function skinPourJoueur(color) {
    if (skinOnlineGame) {
        const joueur = skinOnlineRoster.find(player => player.color === color);
        return sanitizeSkinSelection(joueur && joueur.skinId, joueur && joueur.skinFlag);
    }

    if (color === selectedPlayerColor) return equippedSkinSelection;
    if (!estBot(color)) return sanitizeSkinSelection("classic");

    const botsActifs = turnOrderForState(gameState).filter(estBot);
    const index = botsActifs.indexOf(color);
    const skinsBots = Object.keys(SKIN_CATALOG).filter(skinId => skinId !== equippedSkinSelection.skinId);
    const skinId = skinsBots[index % skinsBots.length] || "classic";
    return sanitizeSkinSelection(skinId, skinId === "flag" ? "BF" : null);
}

function appliquerSkinElement(element, color) {
    if (!element || !color) return;
    const skin = skinPourJoueur(color);
    element.dataset.color = color;
    element.dataset.skin = skin.skinId;
    if (skin.skinFlag) element.dataset.flag = skin.skinFlag;
    else delete element.dataset.flag;
}

function appliquerSkinsPlateau() {
    if (!ludoBoard) return;
    ludoBoard.querySelectorAll(".home-zone").forEach(element => {
        appliquerSkinElement(element, element.dataset.color);
    });
    ludoBoard.querySelectorAll(".start-cell").forEach(element => {
        appliquerSkinElement(element, element.dataset.startColor);
    });
    ludoBoard.querySelectorAll(".home-path").forEach(element => {
        appliquerSkinElement(element, element.dataset.homeColor);
    });
    ludoBoard.querySelectorAll(".game-token").forEach(element => {
        appliquerSkinElement(element, element.dataset.color);
    });
}

function currentPlayerColor() { return turnOrderForState(gameState)[gameState.currentPlayerIndex]; }

function tousLesPionsEnBase(color) {
    return tokensOf(color).every(token => token.position === -1);
}

function peutLancerAutoSix(color) {
    if (!autoSixEnabled || !gameState || gameState.winner
        || gameState.isRolling || gameState.isAnimatingMove || gameState.diceRolled) return false;
    if (!tousLesPionsEnBase(color) && !autoSixNoMoves.has(color)) return false;
    if (estPartieLocale()) return !estBot(color);
    return color === onlineSession.myColor;
}

function planifierAutoSix(delay) {
    if (!autoSixEnabled) return;
    clearTimeout(autoSixTimer);
    autoSixTimer = setTimeout(function () {
        autoSixTimer = null;
        const color = gameState && !gameState.winner ? currentPlayerColor() : null;
        if (!color || !peutLancerAutoSix(color)) return;
        lancerDe().catch(error => console.error("LUDO — erreur Auto 6 :", error));
    }, typeof delay === "number" ? delay : 120);
}

function definirAutoSix(enabled) {
    autoSixEnabled = Boolean(enabled);
    if (!autoSixEnabled) {
        clearTimeout(autoSixTimer);
        autoSixTimer = null;
        autoSixNoMoves.clear();
    }
    if (autoSixButton) {
        autoSixButton.classList.toggle("active", autoSixEnabled);
        autoSixButton.setAttribute("aria-pressed", String(autoSixEnabled));
    }
    if (autoSixEnabled) planifierAutoSix(0);
}

function stopAutoSix() {
    definirAutoSix(false);
    autoSixNoMoves.clear();
}

function traiterResultatAutoSix(color, value) {
    if (!autoSixEnabled) return;
    if (estPartieLocale() ? estBot(color) : color !== onlineSession.myColor) return;
    if (value === 6) {
        autoSixNoMoves.delete(color);
        definirAutoSix(false);
        return;
    }
    if (gameState.diceRolled && gameState.legalMoves.length > 0) {
        autoSixNoMoves.delete(color);
        definirAutoSix(false);
        return;
    }
    autoSixNoMoves.add(color);
    planifierAutoSix(140);
}

/* tokensOf, getToken : voir shared/rules.js (via wrappers locaux en haut). */

/* setTokenPosition : voir shared/state.js (primitive de mutation). */


/* ============================================================
   4. COORDONNÉES
   ============================================================ */

/* Helpers géométriques : voir shared/rules.js */


/* ============================================================
   5. RÈGLES
   ============================================================ */

/* getRingOccupants, getBlockAtRingIndex, pathIsBlocked,
   getTargetPosition, isLegalMove, getLegalMoves :
   voir shared/rules.js (via wrappers locaux en haut du fichier). */


/* ============================================================
   7. VICTOIRE
   ============================================================ */

/* verifierVictoire, nombreArrives : voir shared/rules.js. */

/* ============================================================
   8. NOTIFICATIONS ET FEEDBACK
   ============================================================ */

let toastTimer;
let winnerOverlayTimer = null;
function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function setGameMessage(message) {
    if (diceMessage) diceMessage.textContent = message;
}

let bonusTimer;
function showBonusBadge(message) {
    if (!turnBonus) return;
    turnBonus.textContent = message;
    turnBonus.hidden = false;
    turnBonus.classList.remove("show");
    void turnBonus.offsetWidth;
    turnBonus.classList.add("show");
    if (turnCard) {
        turnCard.classList.remove("bonus-flash");
        void turnCard.offsetWidth;
        turnCard.classList.add("bonus-flash");
    }
    clearTimeout(bonusTimer);
    bonusTimer = setTimeout(hideBonusBadge, 2400);
}

function hideBonusBadge() {
    if (!turnBonus) return;
    turnBonus.classList.remove("show");
    turnBonus.hidden = true;
    if (turnCard) turnCard.classList.remove("bonus-flash");
}


/* ============================================================
   9. HISTORIQUE
   ============================================================ */

function addHistoryEntry(color, text) {
    gameState.history.push({ color: color, text: text });
    if (gameState.history.length > 60) gameState.history.shift();
    renderHistory();
}

function renderHistory() {
    if (!historyList) return;

    if (gameState.history.length === 0) {
        historyList.innerHTML = '<div class="history-empty">Aucun événement.</div>';
    } else {
        historyList.innerHTML = gameState.history.map(entry =>
            '<div class="history-entry">' +
                '<span class="history-entry-dot ' + entry.color + '"></span>' +
                '<span class="history-entry-text">' + entry.text + '</span>' +
            '</div>'
        ).join("");
    }

    if (historyCount) historyCount.textContent = gameState.history.length;
    historyList.scrollTop = historyList.scrollHeight;
}


/* ============================================================
   10. PANNEAU JOUEUR / TOUR
   ============================================================ */

function updatePlayerPanel() {
    const color  = currentPlayerColor();
    const player = PLAYERS[color];
    const enLigne = !estPartieLocale();
    const cestUnBot = !enLigne && estBot(color);
    const activeOnline = enLigne ? onlineSession.players.find(p => p.color === color) : null;
    const activeName = activeOnline ? activeOnline.name : nomComplet(color);

    if (turnColorIndicator) turnColorIndicator.className = "turn-color-indicator " + color;
    if (playerAvatar) {
        playerAvatar.className = "player-avatar " + color + (cestUnBot ? " bot" : "");
        playerAvatar.textContent = cestUnBot ? "🤖" : player.letter;
    }
    if (playerInfoStrong) playerInfoStrong.textContent = activeName;
    if (playerInfoSmall) {
        if (gameState.winner) {
            playerInfoSmall.textContent = "Partie terminée";
        } else if (enLigne) {
            playerInfoSmall.textContent = (color === onlineSession.myColor)
                ? "À toi de jouer"
                : ("Tour de " + activeName);
        } else {
            playerInfoSmall.textContent = cestUnBot ? "Tour du bot" : "À toi de jouer";
        }
    }

    playerRows.forEach(row => {
        const rowColor = row.dataset.color;
        if (!rowColor || !PLAYERS[rowColor]) return;
        row.hidden = !enLigne && !turnOrderForState(gameState).includes(rowColor);

        row.classList.toggle("active-player", rowColor === color && !gameState.winner);

        const nameElement  = row.querySelector(".player-name");
        const stateElement = row.querySelector(".player-state");
        const dotElement   = row.querySelector(".player-color");
        const onlineP      = enLigne ? onlineSession.players.find(p => p.color === rowColor) : null;

        /* Une seule source de vérité : PLAYERS[rowColor] + les sièges du mode. */
        if (nameElement) {
            if (enLigne) {
                const label = onlineP ? onlineP.name : PLAYERS[rowColor].name;
                const moiTag = rowColor === onlineSession.myColor ? ' <span class="bot-tag">TOI</span>' : '';
                const offTag = (onlineP && !onlineP.connected) ? ' <span class="bot-tag">HORS LIGNE</span>' : '';
                nameElement.innerHTML = escapeHtml(label) + moiTag + offTag;
            } else {
                nameElement.innerHTML = nomComplet(rowColor)
                    + (estBot(rowColor) ? ' <span class="bot-tag">BOT</span>' : '');
            }
        }
        if (dotElement)  dotElement.className = "player-color " + rowColor;
        if (stateElement) {
            const arrived = nombreArrives(rowColor);
            if (gameState.winner === rowColor)  stateElement.textContent = "Gagnant";
            else if (rowColor === color) {
                stateElement.textContent = arrived + "/4 · "
                    + (enLigne && rowColor !== onlineSession.myColor ? "Tour actif" : "Ton tour");
            }
            else                                stateElement.textContent = arrived + "/4";
        }
    });
    const playersCount = document.querySelector(".players-card-heading span");
    if (playersCount) {
        playersCount.textContent = (enLigne ? PLAYER_ORDER.length : turnOrderForState(gameState).length)
            + " maisons";
    }
}

/* NOTE : cette fonction peut réécrire le message du dé.
   Toujours l'appeler AVANT un setGameMessage() personnalisé. */
function updateActionPanel() {
    if (autoSixEnabled) planifierAutoSix(120);
    if (!diceButton || !diceButtonLabel) return;
    const color = currentPlayerColor();

    if (gameState.winner) {
        diceButton.disabled = true;
        diceButtonLabel.textContent = "PARTIE TERMINÉE";
        return;
    }

    if (!estPartieLocale()) {
        const cestMonTour = color === onlineSession.myColor;
        diceButton.disabled = !cestMonTour
            || gameState.isRolling || gameState.isAnimatingMove || gameState.diceRolled;
        if (!cestMonTour) {
            diceButtonLabel.textContent = "TOUR ADVERSE";
            if (!gameState.isRolling && !gameState.isAnimatingMove) {
                const activeOnline = onlineSession.players.find(p => p.color === color);
                setGameMessage("En attente de " + (activeOnline ? activeOnline.name : nomComplet(color)) + "…");
            }
            return;
        }
        diceButtonLabel.textContent = gameState.diceRolled ? "CHOISIR UN PION" : "LANCER LE DÉ";
        if (gameState.diceRolled) {
            const count = gameState.legalMoves.length;
            if (count === 1)    setGameMessage("Choisis le pion mis en évidence.");
            else if (count > 1) setGameMessage("Choisis un pion à déplacer.");
        } else if (!gameState.isRolling && !gameState.isAnimatingMove) {
            setGameMessage("C'est ton tour ! Lance le dé.");
        }
        return;
    }

    const cestUnBot = estBot(color);

    /* Pendant tout le tour d'un bot, l'humain ne peut RIEN déclencher. */
    diceButton.disabled = cestUnBot || gameState.isBotThinking
        || gameState.isRolling || gameState.isAnimatingMove || gameState.diceRolled;

    if (cestUnBot) {
        diceButtonLabel.textContent = "TOUR DU BOT";
    } else {
        diceButtonLabel.textContent = gameState.diceRolled ? "CHOISIR UN PION" : "LANCER LE DÉ";
    }

    if (cestUnBot) {
        /* Le message précis est écrit par executeBotTurn(). */
        return;
    }

    if (gameState.diceRolled) {
        const count = gameState.legalMoves.length;
        if (count === 1)    setGameMessage("Choisis le pion mis en évidence.");
        else if (count > 1) setGameMessage("Choisis un pion à déplacer.");
    } else if (!gameState.isRolling && !gameState.isAnimatingMove) {
        setGameMessage("Au tour du " + PLAYERS[color].name.toLowerCase() + ". Lance le dé.");
    }
}


/* ============================================================
   11. CONSTRUCTION DU PLATEAU
   ============================================================ */

function findRingIndexByCoordinate(row, col) {
    return RING.findIndex(coordinate => coordinate[0] === row && coordinate[1] === col);
}

function findHomePathByCoordinate(row, col) {
    for (const color of PLAYER_ORDER) {
        const index = HOME_PATHS[color].findIndex(c => c[0] === row && c[1] === col);
        if (index !== -1) return { color: color, index: index };
    }
    return null;
}

function isInsideBase(row, col) {
    return PLAYER_ORDER.some(color => {
        const p = PLAYERS[color];
        return row >= p.baseRow && row < p.baseRow + 6
            && col >= p.baseCol && col < p.baseCol + 6;
    });
}

function createBoardCell(row, col) {
    const cell = document.createElement("div");
    cell.className = "board-cell";
    cell.style.gridRow    = String(row + 1);
    cell.style.gridColumn = String(col + 1);
    cell.dataset.row = row;
    cell.dataset.col = col;

    if (isInsideBase(row, col)) {
        cell.classList.add("base-cell");
        return cell;
    }

    /* Centre 3 × 3 : dessiné par un calque dédié (createCenterGoal). */
    if (row >= 6 && row <= 8 && col >= 6 && col <= 8) {
        cell.classList.add("center-cell");
        return cell;
    }

    const ringIndex = findRingIndexByCoordinate(row, col);
    if (ringIndex !== -1) {
        cell.classList.add("track");
        cell.dataset.ringIndex = ringIndex;

        if (isSafeRingIndex(ringIndex)) cell.classList.add("safe");
        if (STAR_RING_INDEXES.indexOf(ringIndex) !== -1) cell.classList.add("star");

        PLAYER_ORDER.forEach(color => {
            if (ringIndex === PLAYERS[color].offset) {
                cell.classList.add("start-cell", "start-" + color);
                cell.dataset.startColor = color;
            }
            const entry = PLAYERS[color].entryCell;
            if (entry[0] === row && entry[1] === col) {
                cell.classList.add("entry-cell", "entry-" + color, "arrow-" + PLAYERS[color].arrow);
                cell.dataset.entryColor = color;
            }
        });
        return cell;
    }

    const home = findHomePathByCoordinate(row, col);
    if (home) {
        cell.classList.add("home-path", "home-path-" + home.color);
        cell.dataset.homeColor = home.color;
        cell.dataset.homeIndex = home.index;
    }
    return cell;
}

function createHomeZone(color) {
    const player = PLAYERS[color];

    const zone = document.createElement("div");
    zone.className = "home-zone " + color;
    zone.dataset.color = color;
    zone.style.gridRow    = (player.baseRow + 1) + " / span 6";
    zone.style.gridColumn = (player.baseCol + 1) + " / span 6";

    const inner = document.createElement("div");
    inner.className = "home-zone-inner";

    for (let i = 0; i < 4; i++) {
        const slot = document.createElement("div");
        slot.className = "home-slot";
        slot.dataset.homeColor  = color;
        slot.dataset.tokenIndex = i;
        inner.appendChild(slot);
    }

    zone.appendChild(inner);
    ludoBoard.appendChild(zone);
}

function createCenterGoal() {
    const goal = document.createElement("div");
    goal.className = "center-goal";
    goal.style.gridRow    = "7 / span 3";
    goal.style.gridColumn = "7 / span 3";

    PLAYER_ORDER.forEach(color => {
        const triangle = document.createElement("div");
        triangle.className = "goal-triangle " + color;
        goal.appendChild(triangle);
    });

    PLAYER_ORDER.forEach(color => {
        const slot = document.createElement("div");
        slot.className = "finish-slot finish-" + color;
        slot.dataset.finishColor = color;
        goal.appendChild(slot);
    });

    ludoBoard.appendChild(goal);
}

function createBoard() {
    if (!ludoBoard) {
        console.error("LUDO : élément #ludoBoard introuvable dans index.html.");
        return;
    }
    ludoBoard.innerHTML = "";

    for (let row = 0; row < BOARD_SIZE; row++) {
        for (let col = 0; col < BOARD_SIZE; col++) {
            ludoBoard.appendChild(createBoardCell(row, col));
        }
    }

    PLAYER_ORDER.forEach(createHomeZone);
    createCenterGoal();
    appliquerSkinsPlateau();
    renderTokens();
}


/* ============================================================
   12. RENDU DES PIONS
   ------------------------------------------------------------
   Structure d'un pion :
     <div class="game-token">   ← position (glissement FLIP)
        <span class="token">    ← visuel (pulsation, impact, saut)
   ============================================================ */

function findBoardCell(row, col) {
    return ludoBoard.querySelector('.board-cell[data-row="' + row + '"][data-col="' + col + '"]');
}

function createTokenElement(token) {
    const element = document.createElement("div");
    element.className = "game-token";
    element.tabIndex = 0;
    element.setAttribute("role", "button");
    element.setAttribute("aria-label",
        "Pion " + (token.tokenIndex + 1) + " du " + PLAYERS[token.color].name.toLowerCase());
    element.dataset.color      = token.color;
    element.dataset.tokenIndex = token.tokenIndex;
    element.dataset.tokenId    = token.id;
    appliquerSkinElement(element, token.color);

    const body = document.createElement("span");
    body.className = "token " + token.color;
    element.appendChild(body);

    element.addEventListener("click", function () {
        handleTokenSelection(token.color, token.tokenIndex);
    });
    element.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            handleTokenSelection(token.color, token.tokenIndex);
        }
    });
    return element;
}

/* Renvoie le conteneur DOM correspondant EXACTEMENT à la position logique. */
function getTokenContainer(token) {
    if (token.position === -1) {
        return ludoBoard.querySelector(
            '.home-slot[data-home-color="' + token.color + '"]' +
            '[data-token-index="' + token.tokenIndex + '"]'
        );
    }
    if (token.position === FINISH_POSITION) {
        return ludoBoard.querySelector('.finish-slot[data-finish-color="' + token.color + '"]');
    }
    const coordinate = getLogicalCoordinate(token.color, token.position);
    if (!coordinate) return null;
    return findBoardCell(coordinate[0], coordinate[1]);
}

function renderTokens() {
    if (!ludoBoard) return;

    ludoBoard.querySelectorAll(".game-token").forEach(el => el.remove());
    ludoBoard.querySelectorAll(".block-marker").forEach(el => el.remove());
    ludoBoard.querySelectorAll(".has-block").forEach(el => el.classList.remove("has-block"));
    ludoBoard.querySelectorAll(".occupied-slot").forEach(el => el.classList.remove("occupied-slot"));

    const groups = new Map();

    gameState.tokens.forEach(token => {
        if (!turnOrderForState(gameState).includes(token.color)) return;
        const container = getTokenContainer(token);
        if (!container) return;

        const element = createTokenElement(token);
        if (token.state === TOKEN_STATE.FINISHED) {
            element.querySelector(".token").classList.add("finished-token");
        }
        if (token.state === TOKEN_STATE.BASE) container.classList.add("occupied-slot");

        if (!groups.has(container)) groups.set(container, []);
        groups.get(container).push(element);
    });

    groups.forEach(function (elements, container) {
        elements.forEach(function (element, index) {
            element.dataset.stackIndex = index;
            element.dataset.stackSize  = elements.length;
            if (elements.length > 1) {
                element.classList.add("stacked-token");
                element.style.setProperty("--stack-index", index);
                element.style.setProperty("--stack-size", elements.length);
            }
            container.appendChild(element);
        });

        if (container.dataset && container.dataset.ringIndex !== undefined) {
            const block = getBlockAtRingIndex(Number(container.dataset.ringIndex));
            if (block) {
                container.classList.add("has-block");
                const marker = document.createElement("span");
                marker.className = "block-marker " + block.color;
                marker.textContent = "×" + block.count;
                container.appendChild(marker);
            }
        }
    });

    updateLegalMoveHighlights();
}


/* ============================================================
   13. MOTEUR D'ANIMATION (technique FLIP)
   ------------------------------------------------------------
   1. on mémorise la position à l'écran de chaque pion
   2. le MOTEUR change la position logique
   3. on redessine
   4. on remet visuellement le pion à son ancienne place
      puis on le laisse glisser jusqu'à la nouvelle.

   L'animation ne modifie JAMAIS l'état logique.
   ============================================================ */

function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

/* Étape 1 : mémoriser où se trouve chaque pion à l'écran. */
function captureTokenRects() {
    const rects = new Map();
    if (!ludoBoard) return rects;
    ludoBoard.querySelectorAll(".game-token").forEach(element => {
        const rect = element.getBoundingClientRect();
        if (rect.width > 0) rects.set(element.dataset.tokenId, rect);
    });
    return rects;
}

function emettreTrajectoirePion(token, previousRect) {
    if (!previousRect || prefersReducedMotion()) return;
    const element = ludoBoard.querySelector('.game-token[data-token-id="' + token.id + '"]');
    if (!element) return;
    const nextRect = element.getBoundingClientRect();
    if (nextRect.width === 0) return;

    if (!movementTrailLayer) {
        movementTrailLayer = document.createElement("div");
        movementTrailLayer.className = "movement-trail-layer";
        movementTrailLayer.setAttribute("aria-hidden", "true");
        document.body.appendChild(movementTrailLayer);
    }

    const dx = nextRect.left - previousRect.left;
    const dy = nextRect.top - previousRect.top;
    const skin = sanitizeSkinSelection(element.dataset.skin, element.dataset.flag);
    const offsets = [-0.16, 0.18, 0.48];
    offsets.forEach((progress, index) => {
        const particle = document.createElement("span");
        particle.className = "skin-trail-particle";
        particle.dataset.skin = skin.skinId;
        particle.dataset.color = token.color;
        if (skin.skinFlag) particle.dataset.flag = skin.skinFlag;
        particle.style.left = (previousRect.left + previousRect.width / 2 + dx * (0.25 + index * 0.25)) + "px";
        particle.style.top = (previousRect.top + previousRect.height / 2 + dy * (0.25 + index * 0.25)) + "px";
        particle.style.setProperty("--trail-dx", (dx * progress) + "px");
        particle.style.setProperty("--trail-dy", (dy * progress - 5) + "px");
        movementTrailLayer.appendChild(particle);
        particle.addEventListener("animationend", () => particle.remove(), { once: true });
        setTimeout(() => particle.remove(), 400);
    });
}

/* Étape 4 : faire glisser les pions qui ont changé de case. */
function playFlip(previousRects, duration) {
    if (!ludoBoard || !previousRects || previousRects.size === 0) return false;
    if (prefersReducedMotion()) return false;

    const moved = [];
    ludoBoard.querySelectorAll(".game-token").forEach(element => {
        const before = previousRects.get(element.dataset.tokenId);
        if (!before) return;
        const after = element.getBoundingClientRect();
        if (after.width === 0) return;

        const dx = before.left - after.left;
        const dy = before.top  - after.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

        moved.push({ element, dx, dy });
    });

    if (moved.length === 0) return false;

    moved.forEach(({ element, dx, dy }) => {
        element.classList.add("is-sliding");
        const animation = element.animate(
            [
                { transform: "translate(" + dx + "px, " + dy + "px)" },
                { transform: "translate(0px, 0px)" }
            ],
            { duration, easing: "cubic-bezier(0.32, 1.12, 0.42, 1)" }
        );
        animation.onfinish = () => element.classList.remove("is-sliding");
    });
    return true;
}

/* Petite animation sur le visuel d'un pion (impact, saut, atterrissage). */
function animateTokenBody(color, tokenIndex, className, duration) {
    if (!ludoBoard || prefersReducedMotion()) return;
    const body = ludoBoard.querySelector(
        '.game-token[data-color="' + color + '"][data-token-index="' + tokenIndex + '"] .token'
    );
    if (!body) return;
    body.classList.remove(className);
    void body.offsetWidth;
    body.classList.add(className);
    setTimeout(function () { body.classList.remove(className); }, duration);
}


/* ============================================================
   14. SURBRILLANCE DES COUPS LÉGAUX
   ============================================================ */

function updateLegalMoveHighlights() {
    if (!ludoBoard) return;
    ludoBoard.querySelectorAll(".game-token").forEach(el => el.classList.remove("legal-move"));
    if (!gameState.diceRolled || gameState.winner) return;

    const color = currentPlayerColor();
    if (!estPartieLocale() && color !== onlineSession.myColor) return;
    gameState.legalMoves.forEach(move => {
        const element = ludoBoard.querySelector(
            '.game-token[data-color="' + color + '"][data-token-index="' + move.tokenIndex + '"]'
        );
        if (element) element.classList.add("legal-move");
    });
}

function handleTokenSelection(color, tokenIndex) {
    if (!gameState || gameState.winner) return;
    if (gameState.isRolling || gameState.isAnimatingMove || gameState.isBotThinking) return;

    if (!estPartieLocale()) {
        if (color !== onlineSession.myColor) {
            showToast("Ce pion ne t'appartient pas.");
            return;
        }
        if (currentPlayerColor() !== onlineSession.myColor) {
            showToast("Ce n'est pas ton tour.");
            return;
        }
        if (!gameState.diceRolled) {
            showToast("Lance d'abord le dé.");
            return;
        }
        const move = gameState.legalMoves.find(m => m.tokenIndex === tokenIndex);
        if (!move) {
            showToast("Ce pion ne peut pas être déplacé avec ce résultat.");
            return;
        }
        animateTokenBody(color, tokenIndex, "picked", 220);
        envoyerMoveEnLigne(tokenIndex, move.to);
        return;
    }

    if (estBot(currentPlayerColor())) {
        showToast("Le bot est en train de jouer.");
        return;
    }
    if (color !== currentPlayerColor()) {
        showToast("Ce n'est pas le tour de ce joueur.");
        return;
    }
    if (!gameState.diceRolled) {
        showToast("Lance d'abord le dé.");
        return;
    }

    const move = gameState.legalMoves.find(m => m.tokenIndex === tokenIndex);
    if (!move) {
        showToast("Ce pion ne peut pas être déplacé avec ce résultat.");
        return;
    }

    animateTokenBody(color, tokenIndex, "picked", 220);
    deplacerPion(color, tokenIndex, move.to);
}


/* ============================================================
   15. DÉPLACEMENT (case par case, avec glissement)
   ============================================================ */

function getMovementPath(fromPosition, toPosition) {
    if (fromPosition === -1) return [0];
    const path = [];
    for (let p = fromPosition + 1; p <= toPosition; p++) path.push(p);
    return path;
}

async function animateTokenMovement(token, fromPosition, toPosition, idPartie) {
    const path = getMovementPath(fromPosition, toPosition);

    if (prefersReducedMotion()) {
        if (fromPosition === -1) {
            jouerSonAudio("playTokenExit");
        } else {
            path.forEach((_, index) => jouerSonAudio("playTokenStep", index * MOVE_STEP_MS));
        }
        setTokenPosition(token, toPosition);
        renderTokens();
        return;
    }

    /* Sortie de base : un seul grand glissement + atterrissage. */
    if (fromPosition === -1) {
        jouerSonAudio("playTokenExit");
        const before = captureTokenRects();
        setTokenPosition(token, 0);
        renderTokens();
        playFlip(before, BASE_EXIT_MS);
        emettreTrajectoirePion(token, before.get(token.id));
        animateTokenBody(token.color, token.tokenIndex, "exiting-base", BASE_EXIT_MS);
        await sleep(BASE_EXIT_MS);
        if (!partieActive(idPartie)) return;
        animateTokenBody(token.color, token.tokenIndex, "landing", 260);
        await sleep(160);
        return;
    }

    /* Déplacement normal : une case à la fois, chacune animée. */
    for (const position of path) {
        if (!partieActive(idPartie)) return;
        jouerSonAudio("playTokenStep");
        const before = captureTokenRects();
        setTokenPosition(token, position);
        renderTokens();
        playFlip(before, MOVE_STEP_MS);
        emettreTrajectoirePion(token, before.get(token.id));
        animateTokenBody(token.color, token.tokenIndex, "hopping", MOVE_STEP_MS);
        await sleep(MOVE_STEP_MS);
    }
}

async function deplacerPion(color, tokenIndex, targetPosition) {
    if (!gameState || gameState.winner) return;
    if (gameState.isRolling || gameState.isAnimatingMove || !gameState.diceRolled) return;

    const token = getToken(color, tokenIndex);
    if (!token) return;

    /* Toute la suite appartient à CETTE partie et à aucune autre. */
    const idPartie = partieId;
    const fromPosition = token.position;
    const diceValue    = gameState.diceValue;
    const previousLegalMoves = gameState.legalMoves.slice();
    const moteurMove = window.LudoGame && window.LudoGame.appliquerAction;

    gameState.isAnimatingMove = true;
    gameState.legalMoves = [];
    hideBonusBadge();
    updateActionPanel();
    updateLegalMoveHighlights();

    let result;
    try {
        if (typeof moteurMove !== "function") {
            throw new Error("MOTEUR_MOVE_INDISPONIBLE");
        }
        result = moteurMove.call(window.LudoGame, gameState, {
            type: "MOVE",
            playerColor: color,
            tokenIndex: tokenIndex,
            targetPosition: targetPosition
        });
    } catch (error) {
        restaurerInterfaceApresErreurMove(
            token, fromPosition, previousLegalMoves, idPartie,
            "Erreur du moteur : le déplacement n'a pas pu être traité.",
            error
        );
        return false;
    }

    if (!resultatMoveValide(result, color, tokenIndex, token.id, fromPosition, targetPosition)) {
        restaurerInterfaceApresErreurMove(
            token, fromPosition, previousLegalMoves, idPartie,
            result && result.ok === false
                ? "Erreur du moteur : le déplacement a été refusé."
                : "Erreur du moteur : le résultat du déplacement est invalide.",
            result
        );
        return false;
    }

    /* --- Animation du déplacement (mute token.position case par case) --- */
    await animateTokenMovement(token, fromPosition, targetPosition, idPartie);
    if (!partieActive(idPartie)) return false;

    /* Les positions intermédiaires servent uniquement à l'animation. */
    setTokenPosition(token, fromPosition);
    synchroniserEtatDepuisMoteur(result.state);

    const events = result.events;
    const moveEvent = events.find(event => event.type === "MOVE_APPLIED");
    const captureEvent = events.find(event => event.type === "CAPTURE");
    const captureBlocked = events.some(event => event.type === "CAPTURE_BLOCKED");
    const arrivalEvent = events.some(event => event.type === "TOKEN_ARRIVED");
    const victoryEvent = events.some(event => event.type === "VICTORY");
    const bonusEvent = events.find(event => event.type === "BONUS");

    gameState.isAnimatingMove = true;

    /* --- Historique du déplacement --- */
    if (moveEvent.fromPosition === -1) {
        addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> sort un pion");
    } else if (moveEvent.targetPosition === FINISH_POSITION) {
        addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> amène un pion à l'arrivée");
    } else {
        addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> avance de " + diceValue);
    }
    renderTokens();

    /* --- 5. Capture : retour visuel des victimes --- */
    if (captureBlocked) {
        addHistoryEntry(color,
            "<strong>" + nomCourt(color) + "</strong> tente une capture sur case protégée");
        showToast("Case protégée : capture impossible.");
        animateTokenBody(color, tokenIndex, "shielded", 500);
        await sleep(420);
        if (!partieActive(idPartie)) return false;
    }

    if (captureEvent) {
        jouerSonAudio("playCapture");
        animateTokenBody(color, tokenIndex, "hit", 300);
        const before = captureTokenRects();
        renderTokens();
        playFlip(before, CAPTURE_RETURN_MS);
        captureEvent.tokens.forEach(victim => {
            animateTokenBody(victim.color, victim.tokenIndex, "captured", CAPTURE_RETURN_MS);
            addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> capture un pion "
                + PLAYERS[victim.color].shortName.toLowerCase());
        });
        showToast(nomComplet(color) + " capture " + captureEvent.tokens.length + " pion(s) !");
        await sleep(CAPTURE_RETURN_MS);
        if (!partieActive(idPartie)) return false;
    }

    /* --- 6. Arrivée du pion --- */
    if (arrivalEvent) {
        jouerSonAudio("playArrive");
        animateTokenBody(color, tokenIndex, "arrived", ARRIVAL_MS);
        await sleep(ARRIVAL_MS);
        if (!partieActive(idPartie)) return false;
    }

    gameState.isAnimatingMove = false;
    renderTokens();

    /* --- Victoire --- */
    if (victoryEvent) {
        terminerPartie(color);
        return true;
    }

    /* --- 7. Bonus de tour, dans l'ordre --- */
    if (bonusEvent) {
        const raisons = raisonsDepuisResult({ reasons: bonusEvent.reasons });

        const texte = choisirTexteBonus(raisons);

        addHistoryEntry(color,
            "<strong>" + nomCourt(color) + "</strong> gagne un tour supplémentaire");

        updatePlayerPanel();
        updateActionPanel();
        setGameMessage(nomComplet(color) + " rejoue.");
        showBonusBadge(texte);
        planifierTourBot();
        return true;
    }

    hideBonusBadge();
    updatePlayerPanel();
    updateActionPanel();
    planifierTourBot();
    return true;
}

function terminerPartie(color) {
    if (gameState.winner !== color) gameState.winner = color;
    if (winSoundPartieId !== partieId) {
        winSoundPartieId = partieId;
        jouerSonAudio("playWin");
    }
    annulerBot();
    stopAutoSix();
    const resultatClasseEnregistre = enregistrerResultatClasse(color);
    if (diceButton) diceButton.disabled = true;
    if (diceButtonLabel) diceButtonLabel.textContent = "PARTIE TERMINÉE";
    hideBonusBadge();
    setGameMessage(nomComplet(color) + " a gagné !");
    addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> gagne la partie !");
    showToast(resultatClasseEnregistre
        ? nomComplet(color) + " a gagné !"
        : "Résultat non enregistré : vérifie les permissions de stockage du navigateur.");
    updatePlayerPanel();
    updateLegalMoveHighlights();
    showWinnerOverlay(color);
}


/* ============================================================
   16. SYNCHRONISATION DU MOTEUR
   ============================================================ */

function synchroniserEtatDepuisMoteur(nextState) {
    if (!gameState || !nextState || typeof nextState !== "object") return;

    const preserved = {
        isRolling: gameState.isRolling,
        isAnimatingMove: gameState.isAnimatingMove,
        isBotThinking: gameState.isBotThinking,
        history: gameState.history
    };

    Object.keys(nextState).forEach(function (key) {
        if (key === "isRolling" || key === "isAnimatingMove" || key === "isBotThinking") return;
        gameState[key] = nextState[key];
    });

    if (Array.isArray(nextState.history)) {
        gameState.history = nextState.history;
    } else if (Array.isArray(preserved.history) && preserved.history.length > 0) {
        gameState.history = preserved.history;
    }

    gameState.isRolling = preserved.isRolling;
    gameState.isAnimatingMove = preserved.isAnimatingMove;
    gameState.isBotThinking = preserved.isBotThinking;
}

function resultatRollValide(result) {
    if (!result || result.ok !== true || !result.state || typeof result.state !== "object"
        || !Array.isArray(result.events)
        || !result.events.every(event => event && typeof event.type === "string")) {
        return false;
    }

    const state = result.state;
    const turnOrder = turnOrderForState(state);
    return Number.isInteger(state.currentPlayerIndex)
        && turnOrder[state.currentPlayerIndex] !== undefined
        && Array.isArray(state.tokens)
        && (state.diceValue === null
            || (Number.isInteger(state.diceValue) && state.diceValue >= 1 && state.diceValue <= 6))
        && typeof state.diceRolled === "boolean"
        && Number.isInteger(state.consecutiveSixes)
        && state.consecutiveSixes >= 0
        && typeof state.lastRollWasSix === "boolean"
        && Array.isArray(state.legalMoves)
        && (state.winner === null || PLAYER_ORDER.includes(state.winner));
}

function resultatMoveValide(result, color, tokenIndex, tokenId, fromPosition, targetPosition) {
    if (!result || result.ok !== true || !result.state || typeof result.state !== "object"
        || !Array.isArray(result.events)
        || !result.events.every(event => event && typeof event.type === "string")) {
        return false;
    }

    const state = result.state;
    const moveEvents = result.events.filter(event => event.type === "MOVE_APPLIED");
    const victory = result.events.some(event => event.type === "VICTORY");
    const bonusEvents = result.events.filter(event => event.type === "BONUS");
    const turnEvents = result.events.filter(event => event.type === "TURN_CHANGED");
    const moveEvent = moveEvents[0];

    if (moveEvents.length !== 1 || !moveEvent
        || moveEvent.color !== color
        || moveEvent.tokenIndex !== tokenIndex
        || moveEvent.tokenId !== tokenId
        || moveEvent.fromPosition !== fromPosition
        || moveEvent.targetPosition !== targetPosition
        || !Array.isArray(state.tokens)
        || !state.tokens.some(token => token.id === tokenId && token.position === targetPosition)
        || state.diceValue !== null || state.diceRolled !== false
        || !Array.isArray(state.legalMoves) || state.legalMoves.length !== 0
        || !Number.isInteger(state.currentPlayerIndex)
        || turnOrderForState(state)[state.currentPlayerIndex] === undefined
        || (state.winner !== null && state.winner !== color)) {
        return false;
    }

    const captureEvents = result.events.filter(event => event.type === "CAPTURE");
    if (captureEvents.length > 1) return false;
    if (captureEvents.length === 1) {
        const capturedTokens = captureEvents[0].tokens;
        if (captureEvents[0].byColor !== color || !Array.isArray(capturedTokens)
            || !capturedTokens.every(token =>
                token && typeof token.color === "string" && Number.isInteger(token.tokenIndex)
                && state.tokens.some(candidate => candidate.id === token.tokenId
                    && candidate.color === token.color && candidate.tokenIndex === token.tokenIndex
                    && candidate.position === -1))) {
            return false;
        }
    }

    if (victory) {
        return state.winner === color && bonusEvents.length === 0 && turnEvents.length === 0;
    }
    if (state.winner !== null) return false;
    const turnOrder = turnOrderForState(state);
    if (bonusEvents.length === 1) {
        return turnEvents.length === 0
            && bonusEvents[0].color === color
            && bonusEvents[0].reasons
            && typeof bonusEvents[0].reasons.six === "boolean"
            && typeof bonusEvents[0].reasons.capture === "boolean"
            && typeof bonusEvents[0].reasons.arrival === "boolean"
            && state.currentPlayerIndex === turnOrder.indexOf(color);
    }
    return bonusEvents.length === 0
        && turnEvents.length === 1
        && turnEvents[0].from === color
        && turnEvents[0].to === turnOrder[state.currentPlayerIndex]
        && state.currentPlayerIndex === (turnOrder.indexOf(color) + 1) % turnOrder.length;
}

function restaurerInterfaceApresErreurMove(
    token, fromPosition, previousLegalMoves, idPartie, message, error
) {
    if (!partieActive(idPartie) || !gameState) return;

    setTokenPosition(token, fromPosition);
    gameState.isAnimatingMove = false;
    gameState.legalMoves = previousLegalMoves;
    console.error("LUDO — action MOVE impossible :", error);
    renderTokens();
    updatePlayerPanel();
    updateActionPanel();
    updateLegalMoveHighlights();
    setGameMessage(message);
    showToast(message);
}

function restaurerInterfaceApresErreurRoll(message, previousDiceFace, previousResult) {
    if (gameState) gameState.isRolling = false;
    if (diceCube) {
        diceCube.classList.remove("rolling", "settled");
        if (Number.isInteger(previousDiceFace) && previousDiceFace >= 1 && previousDiceFace <= 6) {
            setDiceFace(previousDiceFace);
        }
    }
    if (lastResultValue) lastResultValue.textContent = previousResult;
    if (diceButton) diceButton.removeAttribute("aria-busy");
    updateActionPanel();
    setGameMessage(message);
    showToast(message);
}


/* ============================================================
   17. DÉ
   ------------------------------------------------------------
   UNE seule valeur est tirée, AVANT l'animation.
   L'animation ne fait qu'afficher des faces intermédiaires :
   elle ne décide de rien.
   ============================================================ */

function setDiceFace(value) {
    if (!diceCube) return;
    diceCube.dataset.value = value;
    const activePips = new Set(DICE_PIP_PATTERNS[value] || []);
    diceCube.querySelectorAll(".pip").forEach(function (pip, index) {
        pip.classList.toggle("active", activePips.has(index + 1));
    });
    if (diceValueText) diceValueText.textContent = "Résultat du dé : " + value;
}

/* Intervalles de plus en plus longs : le dé ralentit progressivement. */
function buildDiceTimeline(totalMs) {
    const steps = [];
    let elapsed = 0;
    let interval = 45;
    while (elapsed + interval < totalMs) {
        steps.push(interval);
        elapsed += interval;
        interval = Math.round(interval * 1.22);
    }
    return steps;
}

async function lancerDe(lancePourLeBot) {
    if (!gameState) return;
    if (gameState.isRolling || gameState.isAnimatingMove || gameState.diceRolled || gameState.winner) return;

    if (!estPartieLocale()) {
        if (lancePourLeBot === true) return;
        if (currentPlayerColor() !== onlineSession.myColor) {
            showToast("Ce n'est pas ton tour.");
            return;
        }
        envoyerRollEnLigne();
        return;
    }

    const color    = currentPlayerColor();
    const idPartie = partieId;

    /* Un humain ne lance jamais le dé d'un bot, et inversement. */
    if (estBot(color) && lancePourLeBot !== true) return;
    if (!estBot(color) && lancePourLeBot === true) return;

    const moteurRoll = window.LudoGame && window.LudoGame.appliquerAction;
    const previousDiceFace = diceCube ? Number(diceCube.dataset.value) : null;
    const previousResult = lastResultValue ? lastResultValue.textContent : "—";
    if (typeof moteurRoll !== "function") {
        const message = "Erreur du moteur : le lancer n'a pas pu être traité.";
        console.error("LUDO — moteur ROLL indisponible.");
        restaurerInterfaceApresErreurRoll(message, previousDiceFace, previousResult);
        return;
    }

    /* === 1. TIRAGE UNIQUE — c'est LA valeur du moteur. === */
    const value = Math.floor(Math.random() * 6) + 1;

    gameState.isRolling = true;
    jouerSonAudio("playDiceRoll");
    hideBonusBadge();
    if (diceButton) {
        diceButton.disabled = true;
        diceButton.setAttribute("aria-busy", "true");
    }
    if (diceButtonLabel) diceButtonLabel.textContent = "LE DÉ ROULE...";
    setGameMessage("Le dé roule…");

    /* === 2. ANIMATION purement visuelle. === */
    if (diceCube && !prefersReducedMotion()) {
        diceCube.classList.remove("rolling");
        void diceCube.offsetWidth;
        diceCube.classList.add("rolling");

        const timeline = buildDiceTimeline(DICE_ANIMATION_MS);
        for (const interval of timeline) {
            if (!partieActive(idPartie)) return;
            setDiceFace(Math.floor(Math.random() * 6) + 1);
            await sleep(interval);
        }
    }

    if (!partieActive(idPartie)) return;

    /* === 3. La face affichée est celle du moteur, toujours. === */
    setDiceFace(value);
    if (diceCube) {
        diceCube.classList.remove("rolling");
        diceCube.classList.remove("settled");
        void diceCube.offsetWidth;
        diceCube.classList.add("settled");
    }
    let result;
    try {
        result = moteurRoll.call(window.LudoGame, gameState, {
            type: "ROLL",
            playerColor: color,
            diceValue: value
        });
    } catch (error) {
        const message = "Erreur du moteur : le lancer n'a pas pu être traité.";
        console.error("LUDO — exception pendant l'action ROLL :", error);
        restaurerInterfaceApresErreurRoll(message, previousDiceFace, previousResult);
        return;
    }

    if (!resultatRollValide(result)) {
        const message = result && result.ok === false
            ? "Erreur du moteur : le lancer a été refusé."
            : "Erreur du moteur : le résultat du lancer est invalide.";
        console.error("LUDO — résultat ROLL rejeté ou invalide :", result);
        restaurerInterfaceApresErreurRoll(message, previousDiceFace, previousResult);
        return;
    }

    synchroniserEtatDepuisMoteur(result.state);
    gameState.isRolling = false;
    if (lastResultValue) lastResultValue.textContent = value;
    if (diceButton) diceButton.removeAttribute("aria-busy");
    addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> obtient un " + value);
    renderTokens();
    updatePlayerPanel();

    const events = result.events;
    traiterResultatAutoSix(color, value);

    if (events.some(entry => entry.type === "THIRD_SIX")) {
        addHistoryEntry(color,
            "<strong>" + nomCourt(color) + "</strong> : troisième 6, le tour passe");
        showToast("Trois 6 d'affilée : le tour passe (aucun pion perdu).");
        setGameMessage("Trois 6 d'affilée : ce lancer est perdu, la partie continue normalement.");
        updateActionPanel();
        await sleep(estBot(color) ? 220 : 800);
        if (!partieActive(idPartie)) return;
        planifierTourBot();
        return;
    }

    if (events.some(entry => entry.type === "NO_LEGAL_MOVE")) {
        addHistoryEntry(color, "Aucun déplacement possible");
        setGameMessage("Aucun déplacement possible avec un " + value + ".");
        updateActionPanel();
        await sleep(estBot(color) ? 220 : 800);
        if (!partieActive(idPartie)) return;

        if (events.some(entry => entry.type === "TURN_RETAINED")) {
            setGameMessage(nomComplet(color) + " relance le dé.");
        } else {
            planifierTourBot();
        }
        return;
    }

    updateActionPanel();
    if (estBot(color)) {
        setGameMessage("🤖 " + nomComplet(color) + " réfléchit…");
    } else {
        setGameMessage(value === 6
            ? "Tu as fait 6 : choisis un pion (sortie ou déplacement)."
            : "Tu as fait " + value + " : choisis un pion.");
    }

}


/* ============================================================
   18. OVERLAY VICTOIRE
   ============================================================ */

function showWinnerOverlay(color) {
    if (!winnerOverlay) return;
    clearTimeout(winnerOverlayTimer);
    winnerOverlayTimer = null;
    const idPartie = partieId;
    if (winnerName) winnerName.textContent = nomComplet(color);
    if (winnerColorDot) winnerColorDot.className = "winner-color-dot " + color;
    winnerOverlay.hidden = false;
    winnerOverlay.setAttribute("aria-hidden", "false");
    requestAnimationFrame(function () {
        if (partieActive(idPartie)) winnerOverlay.classList.add("show");
    });
}

function hideWinnerOverlay() {
    if (!winnerOverlay) return;
    clearTimeout(winnerOverlayTimer);
    winnerOverlayTimer = null;
    winnerOverlay.classList.remove("show");
    winnerOverlay.setAttribute("aria-hidden", "true");
    const idPartie = partieId;
    winnerOverlayTimer = setTimeout(function () {
        winnerOverlayTimer = null;
        if (partieActive(idPartie)) winnerOverlay.hidden = true;
    }, 300);
}


/* ============================================================
   19. NOUVELLE PARTIE
   ============================================================ */

function recommencerPartie() {
    /* 1. On invalide immédiatement tout ce qui tournait encore. */
    partieId += 1;
    annulerBot();
    stopAutoSix();
    annulerConfirmationRecommencer();
    effacerPartieSauvegardee();
    clearTimeout(toastTimer);
    clearTimeout(bonusTimer);
    if (toast) toast.classList.remove("show");

    hideWinnerOverlay();
    hideBonusBadge();
    gameState = createInitialState(MATCH_CONFIG.activePlayers);
    if (selectedModeId === "1v1" || selectedModeId === "1v1-ranked") {
        gameState.currentPlayerIndex = gameState.activePlayers.indexOf(selectedPlayerColor);
    }
    demarrerNouveauMatch();

    if (diceCube) {
        diceCube.classList.remove("rolling");
        diceCube.classList.remove("settled");
    }
    setDiceFace(1);

    if (diceButton) {
        diceButton.disabled = false;
        diceButton.removeAttribute("aria-busy");
    }
    if (diceButtonLabel) diceButtonLabel.textContent = "LANCER LE DÉ";
    if (lastResultValue) lastResultValue.textContent = "—";
    if (gameModeLabel)   gameModeLabel.textContent = MATCH_CONFIG.label;

    updatePlayerPanel();
    updateActionPanel();
    if (estBot(currentPlayerColor())) {
        setGameMessage("🤖 " + nomComplet(currentPlayerColor()) + " commence…");
    } else {
        setGameMessage("Au tour du " + PLAYERS[currentPlayerColor()].name.toLowerCase() + ". Lance le dé.");
    }
    renderHistory();
    createBoard();

    /* Si le premier siège est tenu par un bot, il démarre seul. */
    planifierTourBot();
}


/* ============================================================
   20. NAVIGATION
   ============================================================ */

function sauvegarderPartieLocalePourReprise() {
    if (!estPartieLocale() || !gameState || gameState.winner) return false;
    if (gameState.isRolling || gameState.isAnimatingMove) {
        showToast("Attends la fin du lancer ou du déplacement avant de quitter.");
        return false;
    }

    const savedAutoSixEnabled = autoSixEnabled;
    const savedAutoSixNoMoves = Array.from(autoSixNoMoves);
    annulerBot();
    stopAutoSix();
    partieId += 1;

    const state = JSON.parse(JSON.stringify(gameState));
    state.isRolling = false;
    state.isAnimatingMove = false;
    state.isBotThinking = false;
    savedLocalMatch = {
        state: state,
        modeId: MATCH_CONFIG.modeId,
        label: MATCH_CONFIG.label,
        ranked: MATCH_CONFIG.ranked,
        botLevel: MATCH_CONFIG.botLevel,
        seats: Object.assign({}, MATCH_CONFIG.seats),
        activePlayers: MATCH_CONFIG.activePlayers.slice(),
        botCount: selectedBotCount,
        playerColor: selectedPlayerColor,
        autoSixEnabled: savedAutoSixEnabled,
        autoSixNoMoves: savedAutoSixNoMoves
    };
    if (resumeGameButton) resumeGameButton.hidden = false;
    return true;
}

function reprendrePartieLocale() {
    if (!savedLocalMatch) return;
    const saved = savedLocalMatch;

    partieId += 1;
    annulerBot();
    stopAutoSix();
    selectedModeId = saved.modeId;
    selectedPlayerColor = saved.playerColor;
    selectedBotCount = saved.botCount || 1;
    configurerModeAccueil();
    definirNiveauDesBots(saved.botLevel);
    configurerModeAccueil();
    configurerSieges(saved.seats);
    MATCH_CONFIG.label = saved.label;
    MATCH_CONFIG.ranked = saved.ranked;
    MATCH_CONFIG.gameMode = "local";
    gameState = JSON.parse(JSON.stringify(saved.state));
    gameState.isRolling = false;
    gameState.isAnimatingMove = false;
    gameState.isBotThinking = false;
    effacerPartieSauvegardee();

    hideWinnerOverlay();
    hideBonusBadge();
    if (homeScreen) homeScreen.classList.remove("active-screen");
    if (gameScreen) gameScreen.classList.add("active-screen");
    if (restartButton) restartButton.hidden = false;
    if (newGameButton) newGameButton.hidden = false;
    if (gameModeLabel) gameModeLabel.textContent = MATCH_CONFIG.label;
    if (diceCube) diceCube.classList.remove("rolling", "settled");
    setDiceFace(gameState.diceValue || 1);
    if (lastResultValue) lastResultValue.textContent = gameState.diceRolled
        ? String(gameState.diceValue)
        : "—";
    createBoard();
    renderHistory();
    updatePlayerPanel();
    updateActionPanel();
    updateLegalMoveHighlights();
    setActiveNav("navPlay");
    planifierTourBot();
    autoSixNoMoves.clear();
    saved.autoSixNoMoves.forEach(color => autoSixNoMoves.add(color));
    definirAutoSix(saved.autoSixEnabled);
    window.scrollTo({ top: 0, behavior: "instant" });
}

let restartConfirmTimer = null;
let restartConfirmArmed = false;

function annulerConfirmationRecommencer() {
    clearTimeout(restartConfirmTimer);
    restartConfirmTimer = null;
    restartConfirmArmed = false;
    if (restartButton) {
        restartButton.classList.remove("confirming");
        restartButton.setAttribute("aria-label", "Recommencer la partie");
    }
}

function demanderConfirmationRecommencer() {
    if (restartConfirmArmed) {
        annulerConfirmationRecommencer();
        recommencerPartie();
        return;
    }

    restartConfirmArmed = true;
    if (restartButton) {
        restartButton.classList.add("confirming");
        restartButton.setAttribute("aria-label", "Confirmer la nouvelle partie");
    }
    showToast("Clique encore sur ↻ dans 3 secondes pour recommencer.");
    restartConfirmTimer = setTimeout(annulerConfirmationRecommencer, 3000);
}

function setActiveNav(id) {
    document.querySelectorAll(".nav-button").forEach(b => b.classList.remove("active"));
    const element = document.getElementById(id);
    if (element) element.classList.add("active");
}

function showHomeScreen() {
    if (gameScreen) gameScreen.classList.remove("active-screen");
    if (homeScreen) homeScreen.classList.add("active-screen");
    setActiveNav("navHome");
    window.scrollTo({ top: 0, behavior: "instant" });
}

function revenirAccueilDepuisPartie() {
    if (gameScreen && gameScreen.classList.contains("active-screen")
        && gameState && !gameState.winner
        && !sauvegarderPartieLocalePourReprise()) return;
    showHomeScreen();
}

function showGameScreen(modeId) {
    if (homeScreen) homeScreen.classList.remove("active-screen");
    if (gameScreen) gameScreen.classList.add("active-screen");
    setActiveNav("navPlay");
    if (modeId !== "online") {
        selectedModeId = (typeof modeId === "string" && GAME_MODES[modeId])
            ? modeId
            : selectedModeId;
        configurerModeAccueil();
        MATCH_CONFIG.gameMode = "local";
        if (restartButton) restartButton.hidden = false;
        if (newGameButton) newGameButton.hidden = false;
        recommencerPartie();
    } else {
        MATCH_CONFIG.gameMode = "online";
        if (restartButton) restartButton.hidden = true;
        if (newGameButton) newGameButton.hidden = true;
    }
    window.scrollTo({ top: 0, behavior: "instant" });
}

function comingSoon(label) { showToast(label + " — bientôt disponible."); }

function ouvrirClassement() {
    if (!rankingModal) return;
    afficherClassementLocal();
    rankingModal.hidden = false;
    rankingModal.setAttribute("aria-hidden", "false");
}

function fermerClassement() {
    if (!rankingModal) return;
    rankingModal.hidden = true;
    rankingModal.setAttribute("aria-hidden", "true");
}

let shopPreviewColor = "red";
let shopFlagSelection = "BF";

function definirAttributsSkin(element, skinSelection) {
    const skin = sanitizeSkinSelection(skinSelection.skinId, skinSelection.skinFlag);
    element.dataset.skin = skin.skinId;
    if (skin.skinFlag) element.dataset.flag = skin.skinFlag;
}

function creerCarteSkin(skinId, skin) {
    const selection = sanitizeSkinSelection(skinId, skinId === "flag" ? shopFlagSelection : null);
    const card = document.createElement("article");
    card.className = "shop-skin-card";
    card.dataset.skin = selection.skinId;
    card.dataset.previewColor = shopPreviewColor;
    if (selection.skinFlag) card.dataset.flag = selection.skinFlag;
    card.classList.toggle("equipped", equippedSkinSelection.skinId === selection.skinId
        && equippedSkinSelection.skinFlag === selection.skinFlag);

    const top = document.createElement("div");
    top.className = "shop-skin-card-top";

    const preview = document.createElement("div");
    preview.className = "shop-skin-preview";
    const base = document.createElement("div");
    base.className = "shop-preview-base";
    definirAttributsSkin(base, selection);
    for (let index = 0; index < 4; index++) {
        const slot = document.createElement("span");
        slot.className = "shop-preview-slot";
        base.appendChild(slot);
    }

    const pawnTrail = document.createElement("div");
    pawnTrail.className = "shop-preview-pawn-trail";
    const pawn = document.createElement("span");
    pawn.className = "shop-preview-pawn";
    definirAttributsSkin(pawn, selection);
    const trail = document.createElement("span");
    trail.className = "shop-preview-trail";
    definirAttributsSkin(trail, selection);
    pawnTrail.append(pawn, trail);
    preview.append(base, pawnTrail);

    const info = document.createElement("div");
    info.className = "shop-skin-info";
    const titleRow = document.createElement("div");
    titleRow.className = "shop-skin-title-row";
    const title = document.createElement("h3");
    title.className = "shop-skin-name";
    title.textContent = skin.name;
    const rarity = document.createElement("span");
    rarity.className = "shop-rarity-badge rarity-" + skin.rarityClass;
    rarity.textContent = skin.rarity;
    titleRow.append(title, rarity);
    const description = document.createElement("p");
    description.className = "shop-skin-description";
    description.textContent = skin.description;
    info.append(titleRow, description);
    top.append(preview, info);
    card.appendChild(top);

    if (selection.skinId === "flag") {
        const flagPicker = document.createElement("div");
        flagPicker.className = "shop-flag-picker";
        flagPicker.setAttribute("role", "group");
        flagPicker.setAttribute("aria-label", "Choisir un drapeau");
        Object.values(FLAG_CATALOG).forEach(flag => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "shop-flag-chip";
            button.dataset.flagChoice = flag.code;
            button.setAttribute("aria-pressed", String(flag.code === shopFlagSelection));
            button.classList.toggle("active", flag.code === shopFlagSelection);
            button.textContent = flag.emoji + " " + flag.name;
            button.addEventListener("click", () => {
                shopFlagSelection = flag.code;
                renderShop();
                const nextButton = skinsGrid.querySelector('[data-flag-choice="' + flag.code + '"]');
                if (nextButton) nextButton.focus();
            });
            flagPicker.appendChild(button);
        });
        card.appendChild(flagPicker);
    }

    const footer = document.createElement("div");
    footer.className = "shop-skin-footer";
    const includes = document.createElement("span");
    includes.className = "shop-skin-includes";
    includes.textContent = skin.includes;
    const equip = document.createElement("button");
    equip.type = "button";
    equip.className = "shop-equip-button";
    const isEquipped = equippedSkinSelection.skinId === selection.skinId
        && equippedSkinSelection.skinFlag === selection.skinFlag;
    equip.textContent = isEquipped ? "Équipé ✓" : "Équiper";
    equip.disabled = isEquipped;
    equip.setAttribute("aria-pressed", String(isEquipped));
    equip.addEventListener("click", () => {
        try {
            localStorage.setItem(EQUIPPED_SKIN_KEY, JSON.stringify(selection));
        } catch (error) {
            skinStorageWarning = error;
            console.error("LUDO — impossible d’enregistrer le skin équipé :", error);
            if (shopStatus) shopStatus.textContent = "Le choix n’a pas pu être enregistré sur cet appareil.";
            showToast("Skin non enregistré : vérifie les permissions de stockage du navigateur.");
            return;
        }
        equippedSkinSelection = selection;
        skinStorageWarning = null;
        if (shopStatus) shopStatus.textContent = skin.name + " équipé pour tes parties locales.";
        appliquerSkinsPlateau();
        renderTokens();
        renderShop();
    });
    footer.append(includes, equip);
    card.appendChild(footer);
    return card;
}

function renderShop() {
    if (!skinsGrid) return;
    skinsGrid.replaceChildren();
    Object.entries(SKIN_CATALOG).forEach(([skinId, skin]) => {
        skinsGrid.appendChild(creerCarteSkin(skinId, skin));
    });
    skinsGrid.dataset.previewColor = shopPreviewColor;
    if (shopSkinCount) shopSkinCount.textContent = Object.keys(SKIN_CATALOG).length + " skins";
    if (shopPreviewColors) {
        shopPreviewColors.querySelectorAll(".preview-color-btn").forEach(button => {
            const active = button.dataset.previewColor === shopPreviewColor;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });
    }
}

function ouvrirBoutique() {
    if (!shopModal) return;
    shopPreviewColor = selectedPlayerColor;
    shopFlagSelection = equippedSkinSelection.skinId === "flag"
        ? equippedSkinSelection.skinFlag
        : "BF";
    renderShop();
    if (shopStatus) {
        shopStatus.textContent = skinStorageWarning
            ? "Le stockage local est indisponible : tu peux voir les skins, mais pas les enregistrer."
            : "";
    }
    shopModal.hidden = false;
    shopModal.setAttribute("aria-hidden", "false");
    setActiveNav("navShop");
    if (closeShopBtn) closeShopBtn.focus();
}

function fermerBoutique() {
    if (!shopModal) return;
    shopModal.hidden = true;
    shopModal.setAttribute("aria-hidden", "true");
    setActiveNav("navHome");
    if (navShop) navShop.focus();
}


/* ============================================================
   21. ÉVÉNEMENTS
   ============================================================ */

if (playNowButton)    playNowButton.addEventListener("click", function () { showGameScreen(selectedModeId); });
if (resumeGameButton) resumeGameButton.addEventListener("click", reprendrePartieLocale);
if (backHomeButton)   backHomeButton.addEventListener("click", function () {
    if (!estPartieLocale()) quitterPartieEnLigne();
    else revenirAccueilDepuisPartie();
});
if (brandHome)        brandHome.addEventListener("click", function () {
    if (!estPartieLocale()) quitterPartieEnLigne();
    else revenirAccueilDepuisPartie();
});
if (navHome)          navHome.addEventListener("click", function () {
    if (!estPartieLocale()) quitterPartieEnLigne();
    else revenirAccueilDepuisPartie();
});
if (navPlay)          navPlay.addEventListener("click", function () {
    if (!estPartieLocale()) showGameScreen("online");
    else showGameScreen();
});
if (navRanking)       navRanking.addEventListener("click", ouvrirClassement);
if (closeRankingBtn)  closeRankingBtn.addEventListener("click", fermerClassement);
if (rankingModal) rankingModal.addEventListener("click", function (event) {
    if (event.target === rankingModal) fermerClassement();
});
if (saveRankingPseudoBtn) saveRankingPseudoBtn.addEventListener("click", enregistrerPseudoClassement);
document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && rankingModal && !rankingModal.hidden) fermerClassement();
    if (event.key === "Escape" && settingsModal && !settingsModal.hidden) fermerParametresAudio();
});
if (navEvents)        navEvents.addEventListener("click", () => comingSoon("Les événements"));
if (navShop)          navShop.addEventListener("click", ouvrirBoutique);
if (closeShopBtn)     closeShopBtn.addEventListener("click", fermerBoutique);
if (shopModal) shopModal.addEventListener("click", function (event) {
    if (event.target === shopModal) fermerBoutique();
});
if (shopPreviewColors) shopPreviewColors.addEventListener("click", function (event) {
    const button = event.target.closest("[data-preview-color]");
    if (!button) return;
    shopPreviewColor = button.dataset.previewColor;
    renderShop();
});
document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && shopModal && !shopModal.hidden) fermerBoutique();
});
if (navLogin)         navLogin.addEventListener("click", () => comingSoon("La connexion"));
if (navProfile)       navProfile.addEventListener("click", () => comingSoon("Le profil"));
if (navNotifications) navNotifications.addEventListener("click", () => comingSoon("Les notifications"));

modeButtons.forEach(button => button.addEventListener("click", function () {
    selectedModeId = button.dataset.mode;
    configurerModeAccueil();
}));

/* Choix du niveau des bots (accueil). */
botLevelButtons.forEach(button => button.addEventListener("click", function () {
    definirNiveauDesBots(button.dataset.level);
    configurerModeAccueil();
}));
botCountButtons.forEach(button => button.addEventListener("click", function () {
    selectedBotCount = Number(button.dataset.botCount);
    configurerModeAccueil();
}));
colorChoiceButtons.forEach(button => button.addEventListener("click", function () {
    choisirCouleurJoueur(button.dataset.playerColor);
}));

if (diceButton)        diceButton.addEventListener("click", lancerDe);
if (autoSixButton)     autoSixButton.addEventListener("click", function () {
    definirAutoSix(!autoSixEnabled);
});
if (restartButton)     restartButton.addEventListener("click", function () {
    if (estPartieLocale()) demanderConfirmationRecommencer();
});
if (newGameButton)     newGameButton.addEventListener("click", function () { if (estPartieLocale()) recommencerPartie(); });
if (playAgainButton)   playAgainButton.addEventListener("click", function () {
    if (!estPartieLocale()) {
        hideWinnerOverlay();
        quitterPartieEnLigne();
        return;
    }
    recommencerPartie();
});
if (backToHomeFromWin) backToHomeFromWin.addEventListener("click", function () {
    hideWinnerOverlay();
    if (!estPartieLocale()) quitterPartieEnLigne();
    else showHomeScreen();
});

function actualiserCommandesAudio() {
    if (!gameAudio) return;
    const preferences = gameAudio.getPreferences();
    if (soundButton) {
        soundButton.setAttribute("aria-pressed", String(preferences.masterEnabled));
        soundButton.setAttribute("aria-label", preferences.masterEnabled ? "Couper le son" : "Activer le son");
        soundButton.classList.toggle("sound-muted", !preferences.masterEnabled);
    }
    if (soundButtonLabel) {
        soundButtonLabel.textContent = preferences.masterEnabled ? "Son actif" : "Son coupé";
    }
    if (sfxEnabledToggle) sfxEnabledToggle.checked = preferences.sfxEnabled;
    if (ambientEnabledToggle) ambientEnabledToggle.checked = preferences.ambientEnabled;
}

function ouvrirParametresAudio() {
    if (!settingsModal) return;
    actualiserCommandesAudio();
    settingsModal.hidden = false;
    settingsModal.setAttribute("aria-hidden", "false");
    if (closeSettingsBtn) closeSettingsBtn.focus();
}

function fermerParametresAudio() {
    if (!settingsModal) return;
    settingsModal.hidden = true;
    settingsModal.setAttribute("aria-hidden", "true");
    if (settingsButton) settingsButton.focus();
}

actualiserCommandesAudio();
if (soundButton && gameAudio) soundButton.addEventListener("click", function () {
    const enabled = gameAudio.setMasterEnabled(!gameAudio.getPreferences().masterEnabled);
    actualiserCommandesAudio();
    showToast(enabled ? "Son activé." : "Son coupé.");
});
if (settingsButton) settingsButton.addEventListener("click", ouvrirParametresAudio);
if (closeSettingsBtn) closeSettingsBtn.addEventListener("click", fermerParametresAudio);
if (settingsModal) settingsModal.addEventListener("click", function (event) {
    if (event.target === settingsModal) fermerParametresAudio();
});
if (sfxEnabledToggle && gameAudio) sfxEnabledToggle.addEventListener("change", function () {
    gameAudio.setSfxEnabled(sfxEnabledToggle.checked);
    actualiserCommandesAudio();
});
if (ambientEnabledToggle && gameAudio) ambientEnabledToggle.addEventListener("change", function () {
    gameAudio.toggleAmbient(ambientEnabledToggle.checked);
    actualiserCommandesAudio();
});
if (helpButton)     helpButton.addEventListener("click", () => comingSoon("L'aide"));


/* ============================================================
   B. MODULE IA — MODES, SIÈGES ET BOTS
   ------------------------------------------------------------
   Ce module ne contient AUCUNE règle de Ludo.
   Il ne fait que CHOISIR une action parmi les coups que le
   moteur (getLegalMoves / isLegalMove) déclare légaux, puis il
   appelle exactement les mêmes fonctions qu'un humain :
   lancerDe() et deplacerPion().

   Il ne touche jamais directement à gameState.tokens.
   ============================================================ */


/* ------------------------------------------------------------
   B1. SIÈGES ET MODES DE JEU
   ------------------------------------------------------------
   Un "siège" = une couleur, tenue soit par un humain, soit par
   un bot. Changer qui joue quelle couleur = changer cette map.
   ------------------------------------------------------------ */

/* SEAT_TYPE, BOT_LEVELS, GAME_MODES : voir shared/constants.js */

/* Configuration du match en cours. Une seule source de vérité. */
const MATCH_CONFIG = {
    /* "local"  : partie jouée entièrement dans ce navigateur (aujourd'hui, toujours ce cas).
       "online" : partie dont le serveur est la source de vérité (pas encore implémenté :
                  ce champ existe déjà pour que rien n'ait à être réécrit le jour venu). */
    gameMode: "local",

    modeId:   "solo",
    label:    GAME_MODES.solo.label,
    ranked:   GAME_MODES.solo.ranked,
    botLevel: BOT_LEVELS.NORMAL,
    seats:    Object.assign({}, GAME_MODES.solo.seats),
    activePlayers: PLAYER_ORDER.slice(),
    matchId:  null
};

let selectedModeId = "1v1";
let selectedPlayerColor = "red";
let selectedBotCount = 1;
let savedLocalMatch = null;

const OPPOSITE_PLAYER_COLOR = {
    red: "blue",
    green: "yellow",
    blue: "red",
    yellow: "green"
};

function configurerModeAccueil() {
    appliquerMode(selectedModeId);

    if (selectedModeId === "1v1" || selectedModeId === "1v1-ranked") {
        const botCount = selectedModeId === "1v1-ranked" ? 1 : selectedBotCount;
        const activeColors = [selectedPlayerColor];
        if (botCount === 1) {
            activeColors.push(OPPOSITE_PLAYER_COLOR[selectedPlayerColor]);
        } else {
            const playerIndex = PLAYER_ORDER.indexOf(selectedPlayerColor);
            for (let offset = 1; activeColors.length < botCount + 1; offset++) {
                activeColors.push(PLAYER_ORDER[(playerIndex + offset) % PLAYER_ORDER.length]);
            }
        }
        const seats = {};
        PLAYER_ORDER.forEach(color => { seats[color] = SEAT_TYPE.INACTIVE; });
        activeColors.forEach(color => {
            seats[color] = color === selectedPlayerColor ? SEAT_TYPE.HUMAN : SEAT_TYPE.BOT;
        });
        configurerSieges(seats);
        MATCH_CONFIG.label = selectedModeId === "1v1-ranked"
            ? "1v1 Classé — 1 joueur + 1 bot"
            : "1v1 — 1 joueur + " + botCount + (botCount === 1 ? " bot" : " bots");
    }

    const botCountSetting = document.getElementById("botCountSetting");
    if (botCountSetting) botCountSetting.hidden = selectedModeId !== "1v1";
    botCountButtons.forEach(button => {
        const active = Number(button.dataset.botCount) === selectedBotCount;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
    modeButtons.forEach(button => {
        const active = button.dataset.mode === selectedModeId;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
    colorChoiceButtons.forEach(button => {
        const active = button.dataset.playerColor === selectedPlayerColor;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
    botLevelButtons.forEach(button => {
        const active = button.dataset.level === MATCH_CONFIG.botLevel;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
}

function choisirCouleurJoueur(color) {
    if (!PLAYER_ORDER.includes(color)) return;
    selectedPlayerColor = color;
    configurerModeAccueil();
}

function effacerPartieSauvegardee() {
    savedLocalMatch = null;
    if (resumeGameButton) resumeGameButton.hidden = true;
}

/* Vrai partout aujourd'hui : personne n'a encore codé le mode "online".
   Le jour où il existera, ce sera le seul endroit à vérifier pour savoir
   si le moteur local doit garder la main ou attendre le serveur. */
function estPartieLocale() {
    return MATCH_CONFIG.gameMode === "local";
}

/* Registre des joueurs de la partie en cours.
   Une entrée par couleur : { color, type, name, level, remoteId }.
   Demain, remplacer un bot par un joueur en ligne se résumera à
   passer son type à SEAT_TYPE.ONLINE et à renseigner remoteId. */
const MATCH_PLAYERS = {};

/* Raccourci vers les seuls joueurs pilotés par l'IA. */
const BOT_PLAYERS = {};

function creerJoueur(color, type, level) {
    return {
        color:    color,
        type:     type,
        name:     type === SEAT_TYPE.BOT
            ? ("Bot " + PLAYERS[color].shortName)
            : (type === SEAT_TYPE.INACTIVE ? "Inactif" : PLAYERS[color].name),
        level:    (type === SEAT_TYPE.BOT) ? level : null,
        remoteId: null,
        fixedLevel: false
    };
}

function getPlayer(color) {
    if (!MATCH_PLAYERS[color]) MATCH_PLAYERS[color] = creerJoueur(color, SEAT_TYPE.HUMAN, null);
    return MATCH_PLAYERS[color];
}

function appliquerMode(modeId) {
    const mode = GAME_MODES[modeId];
    if (!mode) return;
    MATCH_CONFIG.modeId = mode.id;
    MATCH_CONFIG.label  = mode.label;
    MATCH_CONFIG.ranked = mode.ranked;
    MATCH_CONFIG.seats  = Object.assign({}, mode.seats);
    MATCH_CONFIG.activePlayers = PLAYER_ORDER.filter(color =>
        MATCH_CONFIG.seats[color] !== SEAT_TYPE.INACTIVE
    );
    synchroniserBots();
}

/* Point d'extension : changer les couleurs tenues par les humains.
   Exemple : configurerSieges({ red:"human", green:"bot", blue:"bot", yellow:"human" }) */
function configurerSieges(seats) {
    PLAYER_ORDER.forEach(color => {
        if (seats && Object.prototype.hasOwnProperty.call(seats, color)) {
            MATCH_CONFIG.seats[color] = seats[color];
        }
    });
    MATCH_CONFIG.activePlayers = PLAYER_ORDER.filter(color =>
        MATCH_CONFIG.seats[color] !== SEAT_TYPE.INACTIVE
    );
    synchroniserBots();
}

function definirNiveauDesBots(level) {
    if (level !== BOT_LEVELS.EASY && level !== BOT_LEVELS.NORMAL && level !== BOT_LEVELS.HARD) return;
    MATCH_CONFIG.botLevel = level;
    synchroniserBots();
}

/* Permet d'avoir des niveaux différents dans la même partie. */
function definirNiveauDuBot(color, level) {
    if (!estBot(color)) return;
    if (level !== BOT_LEVELS.EASY && level !== BOT_LEVELS.NORMAL && level !== BOT_LEVELS.HARD) return;
    const joueur = getPlayer(color);
    joueur.level      = level;
    joueur.fixedLevel = true;
    BOT_PLAYERS[color] = joueur;
}

function synchroniserBots() {
    PLAYER_ORDER.forEach(color => {
        const type    = (MATCH_CONFIG.seats && MATCH_CONFIG.seats[color]) || SEAT_TYPE.HUMAN;
        const ancien  = MATCH_PLAYERS[color];
        const niveau  = (ancien && ancien.fixedLevel) ? ancien.level : MATCH_CONFIG.botLevel;

        const joueur = creerJoueur(color, type, niveau);
        joueur.fixedLevel = !!(ancien && ancien.fixedLevel && type === SEAT_TYPE.BOT);
        MATCH_PLAYERS[color] = joueur;

        if (type === SEAT_TYPE.BOT) BOT_PLAYERS[color] = joueur;
        else delete BOT_PLAYERS[color];
    });
}

function typeDeSiege(color) {
    return getPlayer(color).type;
}

function estBot(color) {
    return typeDeSiege(color) === SEAT_TYPE.BOT;
}

/* Un joueur « local » est pilote depuis cet appareil (humain ou bot). */
function estLocal(color) {
    return typeDeSiege(color) !== SEAT_TYPE.ONLINE && typeDeSiege(color) !== SEAT_TYPE.INACTIVE;
}

function niveauDuBot(color) {
    return getPlayer(color).level || MATCH_CONFIG.botLevel;
}

/* Noms affichés : « Bot Vert » au lieu de « Joueur vert ». */
function nomComplet(color) {
    return getPlayer(color).name;
}

function nomCourt(color) {
    return estBot(color) ? ("Bot " + PLAYERS[color].shortName) : PLAYERS[color].shortName;
}

/* Nombre de joueurs humains, utile pour les libellés de l'interface. */
function nombreHumains() {
    return PLAYER_ORDER.filter(c => typeDeSiege(c) === SEAT_TYPE.HUMAN).length;
}

configurerModeAccueil();


/* ------------------------------------------------------------
   B2. MODE CLASSÉ (structure locale uniquement)
   ------------------------------------------------------------
   Aucun faux serveur, aucun faux matchmaking : juste les points
   d'accroche qu'un vrai backend viendra remplir plus tard.
   ------------------------------------------------------------ */

const RANKED = {
    dernierMatch: null,
    /* À remplacer plus tard par un vrai appel réseau. */
    onMatchEnd: null
};

function demarrerNouveauMatch() {
    synchroniserBots();
    MATCH_CONFIG.matchId = "local-" + Date.now();
    RANKED.dernierMatch = {
        matchId: MATCH_CONFIG.matchId,
        mode: MATCH_CONFIG.modeId,
        ranked: MATCH_CONFIG.ranked,
        botLevel: MATCH_CONFIG.botLevel,
        seats: Object.assign({}, MATCH_CONFIG.seats),
        activePlayers: MATCH_CONFIG.activePlayers.slice(),
        botCount: MATCH_CONFIG.activePlayers.filter(color => estBot(color)).length,
        winner: null
    };
}

function enregistrerResultatClasse(winnerColor) {
    if (!RANKED.dernierMatch) return true;
    RANKED.dernierMatch.winner = winnerColor;
    RANKED.dernierMatch.winnerIsBot = estBot(winnerColor);
    let saved = true;
    if (MATCH_CONFIG.ranked && MATCH_CONFIG.gameMode === "local"
        && MATCH_CONFIG.modeId === "1v1-ranked" && !RANKED.dernierMatch.recorded) {
        const stats = lireClassementLocal();
        const victoire = winnerColor === selectedPlayerColor;
        const botRating = 1000;
        const expected = 1 / (1 + Math.pow(10, (botRating - stats.points) / 400));
        stats.points = Math.max(0, stats.points + Math.round(32 * ((victoire ? 1 : 0) - expected)));
        stats.wins += victoire ? 1 : 0;
        stats.losses += victoire ? 0 : 1;
        stats.streak = victoire ? Math.max(0, stats.streak) + 1 : Math.min(0, stats.streak) - 1;
        stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
        RANKED.dernierMatch.recorded = true;
        saved = sauvegarderClassementLocal(stats);
        if (saved) classementLocal = stats;
    }
    if (MATCH_CONFIG.ranked) {
        console.log("LUDO — résultat de partie classée (local) :", RANKED.dernierMatch);
    }
    if (typeof RANKED.onMatchEnd === "function") {
        try { RANKED.onMatchEnd(Object.assign({}, RANKED.dernierMatch)); }
        catch (error) { console.error("LUDO — onMatchEnd :", error); }
    }
    return saved;
}

const RANKING_STORAGE_KEY = "monludo.ranking.v1";
let classementLocal = {
    pseudo: "Joueur",
    points: 1000,
    wins: 0,
    losses: 0,
    streak: 0,
    bestStreak: 0
};

function lireClassementLocal() {
    try {
        const stored = window.localStorage.getItem(RANKING_STORAGE_KEY);
        if (!stored) return Object.assign({}, classementLocal);
        const parsed = JSON.parse(stored);
        return {
            pseudo: typeof parsed.pseudo === "string" && parsed.pseudo.trim()
                ? parsed.pseudo.trim().slice(0, 20)
                : "Joueur",
            points: Number.isFinite(parsed.points) ? Math.max(0, Math.round(parsed.points)) : 1000,
            wins: Number.isInteger(parsed.wins) && parsed.wins >= 0 ? parsed.wins : 0,
            losses: Number.isInteger(parsed.losses) && parsed.losses >= 0 ? parsed.losses : 0,
            streak: Number.isInteger(parsed.streak) ? parsed.streak : 0,
            bestStreak: Number.isInteger(parsed.bestStreak) ? Math.max(0, parsed.bestStreak) : 0
        };
    } catch (error) {
        console.error("LUDO — lecture du classement local :", error);
        return Object.assign({}, classementLocal);
    }
}

function sauvegarderClassementLocal(stats) {
    try {
        window.localStorage.setItem(RANKING_STORAGE_KEY, JSON.stringify(stats));
        return true;
    } catch (error) {
        console.error("LUDO — sauvegarde du classement local :", error);
        return false;
    }
}

function afficherClassementLocal() {
    classementLocal = lireClassementLocal();
    if (rankingPseudoInput) rankingPseudoInput.value = classementLocal.pseudo;
    const pseudoElement = document.getElementById("rankingPseudo");
    const pointsElement = document.getElementById("rankingPoints");
    const winsElement = document.getElementById("rankingWins");
    const recordElement = document.getElementById("rankingRecord");
    const streakElement = document.getElementById("rankingStreak");
    if (pseudoElement) pseudoElement.textContent = classementLocal.pseudo;
    if (pointsElement) pointsElement.textContent = String(classementLocal.points);
    if (winsElement) winsElement.textContent = String(classementLocal.wins);
    if (recordElement) {
        recordElement.textContent = classementLocal.wins + " victoire(s) · "
            + classementLocal.losses + " défaite(s)";
    }
    if (streakElement) {
        const count = Math.abs(classementLocal.streak);
        streakElement.textContent = count === 0
            ? "Série : aucune · record de victoires : " + classementLocal.bestStreak
            : "Série : " + count + (classementLocal.streak > 0 ? " victoire(s)" : " défaite(s)")
                + " · record de victoires : " + classementLocal.bestStreak;
    }
}

function enregistrerPseudoClassement() {
    const stats = lireClassementLocal();
    stats.pseudo = (rankingPseudoInput ? rankingPseudoInput.value.trim() : "").slice(0, 20) || "Joueur";
    if (!sauvegarderClassementLocal(stats)) {
        showToast("Impossible d’enregistrer le pseudo sur cet appareil.");
        return;
    }
    classementLocal = stats;
    afficherClassementLocal();
    showToast("Pseudo du classement enregistré.");
}


/* ------------------------------------------------------------
   B3. PONDÉRATIONS PAR NIVEAU
   ------------------------------------------------------------
   tolerance     : écart de score accepté pour varier un peu
   mistakeChance : probabilité d'une erreur « humaine »
   seuilCritique : au-dessus, le bot ne se trompe jamais
   ------------------------------------------------------------ */

/* BOT_CONFIG : voir shared/constants.js */

/* Délai avant/pendant la réflexion, légèrement variable. */
const BOT_DELAI_AVANT_LANCER = [120, 240];
const BOT_DELAI_REPLANIFICATION = 120;

function delaiAleatoire(min, max) {
    return Math.round(min + Math.random() * (max - min));
}


/* ------------------------------------------------------------
   B4. LECTURE DE LA POSITION (aucune écriture)
   ------------------------------------------------------------ */

/* alliesSurRing, adversairesDerriere, ciblesAuProchainTour,
   risqueDeCapture : voir shared/bot.js (via wrappers en haut). */


/* ------------------------------------------------------------
   B5. ANALYSE D'UN COUP
   ------------------------------------------------------------ */

/* analyserCoupBot : voir shared/bot.js. */


/* ------------------------------------------------------------
   B6. NOTATION D'UN COUP
   ------------------------------------------------------------ */

/* scoreMove : voir shared/bot.js. */


/* ------------------------------------------------------------
   B7. CHOIX DU COUP
   ------------------------------------------------------------
   Le moteur fournit la liste des coups légaux.
   Le bot ne fait que choisir dans cette liste.
   ------------------------------------------------------------ */

/* chooseBotMove : voir shared/bot.js. */


/* ------------------------------------------------------------
   B8. ORCHESTRATION DU TOUR DU BOT
   ------------------------------------------------------------
   Un seul bot agit à la fois. Toute partie relancée invalide
   les réflexions en cours (botSequence).
   ------------------------------------------------------------ */

let botTimer    = null;
let botEnCours  = false;
let botSequence = 0;

function annulerBot() {
    botSequence += 1;
    if (botTimer) clearTimeout(botTimer);
    botTimer   = null;
    botEnCours = false;
    if (gameState) gameState.isBotThinking = false;
    if (turnCard) turnCard.classList.remove("bot-turn");
}

function planifierTourBot(delai) {
    if (!estPartieLocale()) return;
    if (botTimer) clearTimeout(botTimer);
    botTimer = setTimeout(verifierTourBot,
        typeof delai === "number" ? delai : BOT_DELAI_REPLANIFICATION);
}

function verifierTourBot() {
    botTimer = null;
    if (botEnCours) return;                       /* le bot en cours se replanifiera lui-même */
    if (!gameState || gameState.winner) return;

    if (gameState.isRolling || gameState.isAnimatingMove || gameState.isBotThinking) {
        planifierTourBot(220);
        return;
    }

    const color = currentPlayerColor();
    if (!estBot(color)) {
        /* Filet de sécurité : si le tour revient à un humain, on garantit
           que ses commandes sont bien réactivées, quoi qu'il se soit passé. */
        updateActionPanel();
        return;
    }

    executeBotTurn(color);
}

function cestToujoursSonTour(color, seq) {
    return seq === botSequence
        && gameState
        && !gameState.winner
        && currentPlayerColor() === color;
}

function messageBot(color, texte, sousTitre) {
    setGameMessage("🤖 " + nomComplet(color) + " " + texte);
    if (playerInfoSmall) playerInfoSmall.textContent = sousTitre || "Tour du bot";
    if (turnCard) turnCard.classList.add("bot-turn");
}

async function executeBotTurn(color) {
    const seq   = botSequence;
    const level = niveauDuBot(color);
    const config = BOT_CONFIG[level] || BOT_CONFIG.normal;

    botEnCours = true;
    gameState.isBotThinking = true;
    let replanifier = true;

    try {
        /* --- 1. Le bot prend le dé --- */
        if (!gameState.diceRolled) {
            updateActionPanel();
            messageBot(color, "s'apprête à lancer le dé…", "Prépare son lancer");
            await sleep(delaiAleatoire(BOT_DELAI_AVANT_LANCER[0], BOT_DELAI_AVANT_LANCER[1]));
            if (!cestToujoursSonTour(color, seq)) return;

            /* Exactement la même fonction qu'un humain. */
            await lancerDe(true);
            if (seq !== botSequence) return;
        }

        /* Le moteur a pu passer le tour (3 six, aucun coup possible…). */
        if (!cestToujoursSonTour(color, seq)) return;
        if (!gameState.diceRolled || gameState.legalMoves.length === 0) return;

        /* --- 2. Réflexion --- */
        messageBot(color, "réfléchit…", "Le bot réfléchit…");
        await sleep(delaiAleatoire(config.reflexionMin, config.reflexionMax));
        if (!cestToujoursSonTour(color, seq)) return;
        if (!gameState.diceRolled || gameState.legalMoves.length === 0) return;

        /* --- 3. Décision --- */
        const move = chooseBotMove(color, gameState.diceValue, level);
        if (!move) return;

        /* Ceinture et bretelles : on revalide avec le moteur. */
        if (!isLegalMove(color, move.tokenIndex, gameState.diceValue)) return;

        /* --- 4. Animation de sélection, puis déplacement --- */
        messageBot(color, "joue…", "Le bot joue…");
        animateTokenBody(color, move.tokenIndex, "picked", 220);
        await sleep(220);
        if (!cestToujoursSonTour(color, seq)) return;

        const moveApplied = await deplacerPion(color, move.tokenIndex, move.to);
        if (!moveApplied) replanifier = false;
    } catch (error) {
        console.error("LUDO — erreur pendant le tour du bot :", error);
    } finally {
        if (seq === botSequence) {
            botEnCours = false;
            if (gameState) gameState.isBotThinking = false;

            /* On ne retire le voyant que si le tour ne revient pas à un bot. */
            if (turnCard && (!gameState || gameState.winner || !estBot(currentPlayerColor()))) {
                turnCard.classList.remove("bot-turn");
            }

            /* CAPITAL : le verrou vient d'être relâché, il faut redonner
               la main à l'interface, sinon le bouton du dé reste grisé
               pour le joueur humain qui suit. */
            if (gameState && !gameState.winner) {
                updatePlayerPanel();
                updateActionPanel();
            }

            if (replanifier && gameState && !gameState.winner) planifierTourBot();
        }
    }
}


/* ------------------------------------------------------------
   B9. TESTS DU BOT (console, F12)
   ------------------------------------------------------------ */

function runBotTests() {
    const sauvegardeEtat  = gameState;
    const sauvegardeSieges = Object.assign({}, MATCH_CONFIG.seats);
    const sauvegardeJoueursActifs = MATCH_CONFIG.activePlayers.slice();
    const resultats = [];

    try {
        configurerSieges({ red: SEAT_TYPE.HUMAN, green: SEAT_TYPE.BOT, blue: SEAT_TYPE.HUMAN, yellow: SEAT_TYPE.BOT });

        /* TEST 13/14 — répartition des sièges */
        assertRule(estBot("green") && estBot("yellow"), "vert et jaune doivent être des bots");
        assertRule(!estBot("red") && !estBot("blue"), "rouge et bleu doivent rester humains");
        assertRule(nomComplet("green") === "Bot Vert", "le nom affiché du bot est incorrect");
        resultats.push("Mode 1v1 : 2 humains + 2 bots, noms corrects");

        /* TEST 2/3 — un 6 permet la sortie de base */
        gameState = createInitialState();
        let coup = chooseBotMove("green", 6, BOT_LEVELS.HARD);
        assertRule(coup !== null && coup.from === -1, "avec un 6 et 4 pions en base, le bot doit sortir");
        resultats.push("TEST 2/3 — le bot sort un pion avec un 6");

        /* TEST 1 — aucun coup possible sans 6 depuis la base */
        gameState = createInitialState();
        assertRule(chooseBotMove("green", 4, BOT_LEVELS.HARD) === null,
            "aucun coup ne doit exister avec un 4 depuis la base");
        resultats.push("TEST 1 — le bot ne joue pas quand aucun coup n'est légal");

        /* TEST 5 — capture sur case normale privilégiée */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 3);     /* capture possible en avançant de 2 */
        setTokenPosition(getToken("green", 1), 20);
        const cibleRing = getRingIndex("green", 5);
        assertRule(!isSafeRingIndex(cibleRing), "la case témoin doit être normale");
        const rougeSurCible = (cibleRing - PLAYERS.red.offset + RING.length) % RING.length;
        setTokenPosition(getToken("red", 0), rougeSurCible);
        coup = chooseBotMove("green", 2, BOT_LEVELS.HARD);
        assertRule(coup.tokenIndex === 0, "le bot doit choisir la capture");
        assertRule(analyserCoupBot("green", coup).captures.length === 1, "la capture doit être détectée");
        resultats.push("TEST 5 — le bot privilégie une capture sur case normale");

        /* TEST 6 — aucune valeur de capture sur case protégée */
        gameState = createInitialState();
        const etoile = STAR_RING_INDEXES[0];
        const vertAvantEtoile = (etoile - PLAYERS.green.offset + RING.length) % RING.length - 2;
        setTokenPosition(getToken("green", 0), vertAvantEtoile);
        const rougeSurEtoile = (etoile - PLAYERS.red.offset + RING.length) % RING.length;
        setTokenPosition(getToken("red", 0), rougeSurEtoile);
        const analyseEtoile = analyserCoupBot("green", { tokenIndex: 0, from: vertAvantEtoile, to: vertAvantEtoile + 2 });
        assertRule(analyseEtoile.captures.length === 0, "le bot ne doit voir aucune capture sur une étoile");
        assertRule(analyseEtoile.captureBloqueeParProtection === true, "la protection doit être détectée");
        resultats.push("TEST 6 — le bot ne compte jamais une capture sur case protégée");

        /* TEST 7 — un blocage adverse rend le coup illégal, donc invisible pour le bot */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 5);
        setTokenPosition(getToken("red", 1), 5);
        setTokenPosition(getToken("green", 0), 43);    /* vert 44 = ring 5 = le blocage */
        assertRule(getBlockAtRingIndex(getRingIndex("red", 5)) !== null, "le blocage rouge doit exister");
        const coupsVert = getLegalMoves("green", 1);
        assertRule(coupsVert.every(m => m.tokenIndex !== 0), "le coup vers le blocage doit être illégal");
        const choix = chooseBotMove("green", 1, BOT_LEVELS.HARD);
        assertRule(choix === null || choix.tokenIndex !== 0, "le bot ne doit jamais traverser un blocage");
        resultats.push("TEST 7 — le bot ne franchit jamais un blocage adverse");

        /* TEST 8 — création de blocage valorisée */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 14);    /* un allié attend déjà sur la case 14 */
        setTokenPosition(getToken("green", 1), 12);
        const scoreBloc = scoreMove("green", { tokenIndex: 1, from: 12, to: 14 }, BOT_LEVELS.HARD);
        setTokenPosition(getToken("green", 0), 30);
        const scoreSansBloc = scoreMove("green", { tokenIndex: 1, from: 12, to: 14 }, BOT_LEVELS.HARD);
        assertRule(scoreBloc > scoreSansBloc, "créer un blocage doit rapporter des points");
        resultats.push("TEST 8 — le bot valorise la création d'un blocage");

        /* TEST 9 — l'arrivée passe avant tout le reste */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 54);    /* arrive avec un 2 */
        setTokenPosition(getToken("green", 1), 20);
        coup = chooseBotMove("green", 2, BOT_LEVELS.HARD);
        assertRule(coup.tokenIndex === 0 && coup.to === FINISH_POSITION,
            "le bot doit amener le pion à l'arrivée");
        resultats.push("TEST 9 — le bot amène un pion à l'arrivée quand c'est possible");

        /* TEST 10 — pas de dépassement de l'arrivée */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 54);
        const coupsTrop = getLegalMoves("green", 4);
        assertRule(coupsTrop.every(m => m.tokenIndex !== 0), "aucun dépassement de l'arrivée");
        resultats.push("TEST 10 — le bot respecte le nombre exact à l'arrivée");

        /* Sécurité : le bot préfère une case sûre à une case menacée */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 30);
        const ringMenace = getRingIndex("green", 9);   /* case normale, non protégée */
        assertRule(!isSafeRingIndex(ringMenace), "la case témoin doit être normale");
        const rougeDerriere = (ringMenace - 3 - PLAYERS.red.offset + RING.length) % RING.length;
        setTokenPosition(getToken("red", 0), rougeDerriere);
        const risque = risqueDeCapture("green", 9, false);
        assertRule(risqueDeCapture("green", 8, false) === 0, "une étoile ne présente jamais de risque");
        assertRule(risque > 0, "le bot doit détecter une menace de capture");
        resultats.push("Le bot évalue le risque de se faire capturer");

        /* Le meilleur coup reste largement favorisé */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 54);
        setTokenPosition(getToken("green", 1), 10);
        let arrivees = 0;
        for (let i = 0; i < 200; i++) {
            const c = chooseBotMove("green", 2, BOT_LEVELS.NORMAL);
            if (c.to === FINISH_POSITION) arrivees += 1;
        }
        assertRule(arrivees >= 190, "un coup nettement meilleur doit être choisi presque toujours");
        resultats.push("Aléatoire contrôlé : le meilleur coup est fortement favorisé (" + arrivees + "/200)");

        /* Performance */
        gameState = createInitialState();
        PLAYER_ORDER.forEach((c, i) => {
            for (let k = 0; k < 4; k++) setTokenPosition(getToken(c, k), (i * 7 + k * 5) % 45);
        });
        const debut = (typeof performance !== "undefined" ? performance.now() : Date.now());
        for (let i = 0; i < 300; i++) chooseBotMove("green", (i % 6) + 1, BOT_LEVELS.HARD);
        const duree = (typeof performance !== "undefined" ? performance.now() : Date.now()) - debut;
        assertRule(duree < 800, "le calcul du bot doit rester rapide (" + Math.round(duree) + " ms)");
        resultats.push("Performance : 300 décisions en " + Math.round(duree) + " ms");

        /* TEST 11 — plus aucun bot n'agit après la victoire */
        gameState = createInitialState();
        gameState.currentPlayerIndex = 1;          /* vert = bot */
        gameState.winner = "red";
        verifierTourBot();
        assertRule(botEnCours === false, "aucun bot ne doit démarrer après la victoire");
        assertRule(botTimer === null, "aucun timer de bot ne doit rester après la victoire");
        resultats.push("TEST 11 — les bots s'arrêtent dès qu'il y a un gagnant");

        /* TEST 12 — plusieurs bots cohabitent */
        assertRule(Object.keys(BOT_PLAYERS).length === 2, "le mode 1v1 doit contenir exactement 2 bots");
        configurerSieges(GAME_MODES.solo.seats);
        assertRule(Object.keys(BOT_PLAYERS).length === 3, "le mode solo doit contenir 3 bots");
        assertRule(nombreHumains() === 1, "le mode solo doit contenir 1 humain");
        resultats.push("TEST 12 — solo : 1 humain + 3 bots, 1v1 : 2 humains + 2 bots");

        /* Verrou de réflexion : il doit toujours pouvoir être relâché */
        gameState = createInitialState();
        gameState.isBotThinking = true;
        annulerBot();
        assertRule(gameState.isBotThinking === false,
            "le verrou de réflexion doit être relâché à l'annulation");
        resultats.push("Le verrou isBotThinking ne peut jamais rester bloqué");

        /* TEST 13 — une nouvelle partie remet tout à zéro */
        const idAvant = partieId;
        annulerBot();
        assertRule(botTimer === null && botEnCours === false, "annulerBot doit tout couper");
        gameState = createInitialState();
        assertRule(gameState.tokens.every(t => t.position === -1), "tous les pions reviennent en base");
        assertRule(gameState.history.length === 0, "l'historique est vidé");
        assertRule(gameState.winner === null && gameState.diceRolled === false
                && gameState.isBotThinking === false && gameState.isAnimatingMove === false,
            "tous les verrous doivent être relâchés");
        assertRule(partieId === idAvant, "l'identifiant de partie ne change qu'au vrai redémarrage");
        resultats.push("TEST 13 — nouvelle partie : positions, verrous et bots réinitialisés");

        /* Types de joueur prêts pour le multijoueur */
        assertRule(getPlayer("red").type === SEAT_TYPE.HUMAN, "rouge doit être de type human");
        assertRule(getPlayer("green").type === SEAT_TYPE.BOT, "vert doit être de type bot");
        assertRule(SEAT_TYPE.ONLINE === "online", "le type online doit rester réservé");
        assertRule(estLocal("red") && estLocal("green"), "tous les joueurs sont locaux en V1");
        resultats.push("Structure player.type prête pour le multijoueur (human / bot / online)");

        console.log("%c✓ BOT LUDO — tous les tests passent", "color:#43A047;font-weight:bold");
        resultats.forEach(r => console.log("   ✓ " + r));
    } catch (error) {
        console.error("%c✗ BOT LUDO — " + error.message, "color:#E53935;font-weight:bold");
    } finally {
        gameState = sauvegardeEtat;
        MATCH_CONFIG.seats = sauvegardeSieges;
        MATCH_CONFIG.activePlayers = sauvegardeJoueursActifs;
        synchroniserBots();
    }
}


/* ============================================================
   22. AUTO-TESTS DU MOTEUR
   ------------------------------------------------------------
   S'exécutent au chargement, résultats visibles dans la console (F12).
   ============================================================ */

function assertRule(condition, message) {
    if (!condition) throw new Error("Test échoué : " + message);
}

function runEngineTests() {
    const saved = gameState;
    const results = [];
    function appliquerMoveMoteur(state, color, tokenIndex, diceValue, targetPosition) {
        state.currentPlayerIndex = PLAYER_ORDER.indexOf(color);
        state.diceValue = diceValue;
        state.diceRolled = true;
        state.lastRollWasSix = diceValue === 6;
        return window.LudoGame.appliquerAction(state, {
            type: "MOVE",
            playerColor: color,
            tokenIndex: tokenIndex,
            targetPosition: targetPosition
        });
    }
    function appliquerRollMoteur(state, color, diceValue) {
        state.currentPlayerIndex = PLAYER_ORDER.indexOf(color);
        return window.LudoGame.appliquerAction(state, {
            type: "ROLL",
            playerColor: color,
            diceValue: diceValue
        });
    }
    try {
        /* --- Géométrie --- */
        assertRule(RING.length === 52, "le parcours commun doit contenir 52 cases");
        const uniqueRing = new Set(RING.map(c => coordinateKey(c[0], c[1])));
        assertRule(uniqueRing.size === 52, "aucune case du parcours ne doit être dupliquée");
        results.push("Parcours commun : 52 cases uniques");

        for (let i = 0; i < RING.length; i++) {
            const a = RING[i];
            const b = RING[(i + 1) % RING.length];
            assertRule(Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1,
                "parcours discontinu entre les index " + i + " et " + ((i + 1) % RING.length));
        }
        results.push("Parcours continu : aucune téléportation");

        PLAYER_ORDER.forEach(color => {
            const entry = RING[(PLAYERS[color].offset + LAST_COMMON_POSITION) % RING.length];
            const first = HOME_PATHS[color][0];
            assertRule(Math.abs(entry[0] - first[0]) <= 1 && Math.abs(entry[1] - first[1]) <= 1,
                "couloir d'arrivée " + color + " non relié au parcours");
        });
        results.push("4 couloirs d'arrivée reliés au parcours");

        assertRule(PLAYERS.red.offset === 0 && PLAYERS.green.offset === 13
                && PLAYERS.blue.offset === 26 && PLAYERS.yellow.offset === 39,
            "les 4 départs doivent être espacés de 13 cases");
        results.push("4 cases de départ espacées de 13");

        /* --- Cases protégées --- */
        const nbSures = RULES.CASES_DEPART_SONT_SURES ? 8 : 4;
        assertRule(SAFE_RING_INDEXES.size === nbSures,
            "il doit y avoir " + nbSures + " cases sûres");
        PLAYER_ORDER.forEach(color => {
            assertRule(isSafeRingIndex(PLAYERS[color].offset) === RULES.CASES_DEPART_SONT_SURES,
                "protection de la case de départ " + color + " incohérente");
        });
        results.push(nbSures + " cases sûres (4 étoiles"
            + (RULES.CASES_DEPART_SONT_SURES ? " + 4 départs colorés)" : ")"));

        /* --- Règles de base --- */
        gameState = createInitialState();
        assertRule(gameState.tokens.length === 16, "il doit y avoir 16 pions");
        assertRule(gameState.tokens.every(t => t.state === TOKEN_STATE.BASE), "tous les pions démarrent en base");
        results.push("16 pions en base au départ");

        assertRule(!isLegalMove("red", 0, 5), "un pion en base ne sort pas avec 5");
        assertRule(isLegalMove("red", 0, 6), "un pion en base sort avec 6");
        results.push("Sortie de base uniquement avec 6");

        PLAYER_ORDER.forEach(color => {
            const coordinate = getLogicalCoordinate(color, 0);
            const expected   = RING[PLAYERS[color].offset];
            assertRule(coordinate[0] === expected[0] && coordinate[1] === expected[1],
                "mauvaise case de départ pour " + color);
        });
        results.push("Chaque couleur sort sur sa propre case de départ");

        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 54);
        assertRule(isLegalMove("red", 0, 2), "arrivée avec le nombre exact");
        assertRule(!isLegalMove("red", 0, 3), "pas de dépassement de l'arrivée");
        setTokenPosition(getToken("red", 0), FINISH_POSITION);
        assertRule(!isLegalMove("red", 0, 6), "un pion arrivé ne bouge plus");
        results.push("Arrivée au nombre exact, aucun dépassement");

        /* --- Blocage --- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 5);
        setTokenPosition(getToken("red", 1), 5);
        const block = getBlockAtRingIndex(getRingIndex("red", 5));
        assertRule(block && block.color === "red" && block.count === 2, "2 pions rouges forment un blocage");

        setTokenPosition(getToken("green", 0), 43);
        assertRule(!isLegalMove("green", 0, 1), "un adversaire ne peut pas atterrir sur un blocage");
        setTokenPosition(getToken("green", 0), 42);
        assertRule(!isLegalMove("green", 0, 3), "un adversaire ne peut pas traverser un blocage");
        results.push("Blocage : ni traversée ni atterrissage");

        setTokenPosition(getToken("red", 1), 9);
        assertRule(getBlockAtRingIndex(getRingIndex("red", 5)) === null, "le blocage doit disparaître");
        results.push("Le blocage disparaît quand la condition tombe");

        /* --- Capture sur case NORMALE --- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 4);
        setTokenPosition(getToken("green", 0), 44);   /* green 44 → ring 5 (non protégée) */
        assertRule(getRingIndex("green", 44) === getRingIndex("red", 5), "les deux pions visent la même case");
        assertRule(!isSafeRingIndex(getRingIndex("red", 5)), "la case témoin doit être normale");
        const capture = appliquerMoveMoteur(gameState, "red", 0, 1, 5);
        assertRule(capture.ok, "déplacement de capture refusé");
        assertRule(capture.events.some(event => event.type === "CAPTURE"
                && event.tokens.some(token => token.tokenId === "green-0")),
            "la bonne victime doit être annoncée");
        assertRule(capture.state.tokens.find(t => t.id === "red-0").position === 5,
            "l'attaquant doit atteindre la case cible");
        assertRule(capture.state.tokens.find(t => t.id === "green-0").position === -1,
            "le pion capturé retourne en base");
        assertRule(capture.state.tokens.find(t => t.id === "green-0").state === TOKEN_STATE.BASE,
            "l'état du pion capturé est BASE");
        assertRule(capture.events.some(event => event.type === "BONUS" && event.reasons.capture),
            "la capture doit produire son bonus");
        results.push("Capture sur case normale : transition moteur, bonne cible, retour en base et bonus");

        /* --- Capture IMPOSSIBLE sur case étoilée --- */
        gameState = createInitialState();
        const starRing = STAR_RING_INDEXES[0];                        /* ring 8 */
        setTokenPosition(getToken("red", 0), 8);                      /* red 8 → ring 8 */
        const greenOnStar = (starRing - PLAYERS.green.offset + RING.length) % RING.length;
        setTokenPosition(getToken("green", 0), greenOnStar - 1);
        const surEtoile = appliquerMoveMoteur(gameState, "green", 0, 1, greenOnStar);
        assertRule(surEtoile.ok, "déplacement sur l'étoile refusé");
        assertRule(surEtoile.events.some(event => event.type === "CAPTURE_BLOCKED"),
            "la protection doit être signalée");
        assertRule(!surEtoile.events.some(event => event.type === "CAPTURE"),
            "aucune capture sur une case étoilée");
        assertRule(surEtoile.state.tokens.find(t => t.id === "green-0").position === greenOnStar,
            "l'attaquant doit atteindre l'étoile");
        assertRule(surEtoile.state.tokens.find(t => t.id === "red-0").position === 8,
            "le pion protégé ne bouge pas");
        results.push("Case étoilée : capture impossible, le pion reste en place");

        /* --- Capture IMPOSSIBLE sur une case de DÉPART colorée --- */
        if (RULES.CASES_DEPART_SONT_SURES) {
            gameState = createInitialState();
            const blueStart = PLAYERS.blue.offset;                    /* ring 26 = [8,13] */
            setTokenPosition(getToken("blue", 0), 0);                 /* bleu sur SON départ */
            const greenOnBlueStart = (blueStart - PLAYERS.green.offset + RING.length) % RING.length;
            setTokenPosition(getToken("green", 0), greenOnBlueStart - 1);
            const surDepart = appliquerMoveMoteur(gameState, "green", 0, 1, greenOnBlueStart);
            assertRule(surDepart.ok, "déplacement sur le départ protégé refusé");
            assertRule(surDepart.events.some(event => event.type === "CAPTURE_BLOCKED"),
                "la case de départ bleue doit être protégée");
            assertRule(!surDepart.events.some(event => event.type === "CAPTURE"),
                "aucune capture sur une case de départ");
            assertRule(surDepart.state.tokens.find(t => t.id === "green-0").position === greenOnBlueStart,
                "l'attaquant doit atteindre le départ bleu");
            assertRule(surDepart.state.tokens.find(t => t.id === "blue-0").position === 0,
                "le pion bleu reste sur sa case de départ");
            results.push("Case de départ colorée : capture impossible (bug de la capture corrigé)");
        }

        /* --- Identité des pions --- */
        gameState = createInitialState();
        gameState.tokens.forEach(t => {
            assertRule(t.id === t.color + "-" + t.tokenIndex, "identifiant de pion incohérent");
            assertRule(t.player === t.color, "player et color doivent être identiques");
        });
        results.push("Identité des 16 pions cohérente");

        /* ============================================================
           ÉTAPE 4 — TESTS DE SÉCURISATION DES RÈGLES
           Les transitions de coup et de tour passent par le moteur
           partagé ; les vérifications ciblées des helpers de règles
           restent des tests directs.
           ============================================================ */

        /* ---------- 1. TROIS 6 CONSÉCUTIFS ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 12);
        const joueurDepart3Six = gameState.currentPlayerIndex;
        const positionsDepart3Six = gameState.tokens.map(t => ({
            id: t.id, pos: t.position, state: t.state
        }));
        gameState.consecutiveSixes = 2;

        const troisSix = appliquerRollMoteur(gameState, "red", 6);
        assertRule(troisSix.ok, "le lancer du troisième 6 doit être accepté");
        assertRule(troisSix.events.some(event => event.type === "THIRD_SIX"),
            "l'événement THIRD_SIX doit être émis");
        assertRule(troisSix.events.some(event => event.type === "TURN_CHANGED"
                && event.from === "red" && event.to === "green"),
            "le passage de rouge à vert doit être signalé");
        assertRule(troisSix.state.currentPlayerIndex !== joueurDepart3Six,
            "3 six → le tour passe");
        assertRule(troisSix.state.diceValue === null && troisSix.state.diceRolled === false,
            "le dé doit être remis à zéro");
        assertRule(troisSix.state.consecutiveSixes === 0, "consecutiveSixes remis à 0");
        troisSix.state.tokens.forEach(t => {
            const avant = positionsDepart3Six.find(p => p.id === t.id);
            assertRule(t.position === avant.pos, "pion " + t.id + " : position inchangée après 3 six");
            assertRule(t.state === avant.state, "pion " + t.id + " : état inchangé après 3 six");
        });
        assertRule(troisSix.state.winner === null, "aucune défaite après trois 6");
        results.push("Trois 6 : action ROLL, événement et transition de tour, aucun pion perdu");

        /* ---------- 2 + 3 + 4. CASES PROTÉGÉES : toutes paires × 8 cases ---------- */
        const PAIRES_COULEURS = [];
        PLAYER_ORDER.forEach(a => PLAYER_ORDER.forEach(b => {
            if (a !== b) PAIRES_COULEURS.push([a, b]);
        }));
        SAFE_RING_INDEXES.forEach(ringIndex => {
            PAIRES_COULEURS.forEach(function (paire) {
                const attaquant = paire[0];
                const defenseur = paire[1];
                const contexte = "ring " + ringIndex + " (" + attaquant + "/" + defenseur + ")";
                function verifierPrecondition(condition, message) {
                    assertRule(condition, contexte + " : précondition — " + message);
                }
                gameState = createInitialState();
                const posDefenseur = (ringIndex - PLAYERS[defenseur].offset + RING.length) % RING.length;
                const posAttaquant = (ringIndex - PLAYERS[attaquant].offset + RING.length) % RING.length;
                const posDepart = posAttaquant === 0 ? -1 : posAttaquant - 1;
                const de = posAttaquant === 0 ? 6 : 1;
                setTokenPosition(getToken(defenseur, 0), posDefenseur);
                setTokenPosition(getToken(attaquant, 0), posDepart);

                const defenseurSurCase = getToken(defenseur, 0);
                const attaquantAvantCoup = getToken(attaquant, 0);
                const occupantsAvantCoup = getRingOccupants(ringIndex);
                verifierPrecondition(attaquant !== defenseur,
                    "les couleurs de l'attaquant et du défenseur doivent différer");
                verifierPrecondition(
                    getRingIndex(defenseur, defenseurSurCase.position) === ringIndex,
                    "le défenseur doit être sur l'index commun protégé attendu"
                );
                verifierPrecondition(
                    getRingIndex(attaquant, posAttaquant) === ringIndex,
                    "la destination de l'attaquant doit être le même index commun protégé"
                );
                verifierPrecondition(
                    isSafeRingIndex(ringIndex),
                    "l'index commun attendu doit être protégé"
                );
                verifierPrecondition(
                    occupantsAvantCoup.some(token =>
                        token.id === defenseurSurCase.id && token.color === defenseur
                    ),
                    "le défenseur doit être présent dans les occupants transmis au moteur"
                );
                verifierPrecondition(
                    attaquantAvantCoup.position === posDepart
                        && ((posAttaquant === 0 && posDepart === -1 && de === 6)
                            || (posAttaquant > 0 && de === 1
                                && posAttaquant === posDepart + de)),
                    "la destination doit être une sortie légale de base ou un déplacement d'un pas"
                );
                verifierPrecondition(
                    getTargetPosition(posDepart, de) === posAttaquant
                        && isLegalMove(attaquant, 0, de),
                    "le coup préparé doit être légal selon les règles partagées"
                );

                const capture = appliquerMoveMoteur(
                    gameState, attaquant, 0, de, posAttaquant
                );
                assertRule(capture.ok,
                    contexte + " : l'attaquant doit pouvoir atteindre la destination");
                assertRule(capture.events.some(event => event.type === "CAPTURE_BLOCKED"),
                    contexte + " : l'arrivée doit émettre CAPTURE_BLOCKED");
                assertRule(!capture.events.some(event => event.type === "CAPTURE"),
                    contexte + " : aucun événement CAPTURE n'est attendu");
                assertRule(capture.state.tokens.find(t => t.id === attaquant + "-0").position === posAttaquant,
                    contexte + " : l'attaquant doit atteindre sa destination");
                assertRule(capture.state.tokens.find(t => t.id === defenseur + "-0").position === posDefenseur,
                    contexte + " : le défenseur doit rester intact sur la case protégée");
            });
        });
        results.push("8 cases protégées × 12 paires ordonnées = 96 cas : aucune capture");

        /* ---------- 5. CAPTURE NORMALE ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 18);  /* ring 18 */
        setTokenPosition(getToken("green", 0), 4);
        assertRule(getRingIndex("green", 5) === 18, "case témoin = ring 18");
        assertRule(!isSafeRingIndex(18), "ring 18 non protégée");
        const capNormale = appliquerMoveMoteur(gameState, "green", 0, 1, 5);
        assertRule(capNormale.ok, "déplacement de capture refusé");
        assertRule(capNormale.events.some(event => event.type === "CAPTURE"
                && event.tokens.some(token => token.tokenId === "red-0")),
            "rouge doit être la victime capturée");
        assertRule(capNormale.state.tokens.find(t => t.id === "red-0").position === -1,
            "rouge renvoyé en base");
        assertRule(capNormale.state.tokens.find(t => t.id === "red-0").state === TOKEN_STATE.BASE,
            "état BASE");
        assertRule(capNormale.state.tokens.find(t => t.id === "green-0").position === 5,
            "attaquant doit atteindre la case de capture");
        assertRule(capNormale.events.some(event => event.type === "BONUS" && event.reasons.capture),
            "la capture doit donner un bonus");
        results.push("Capture normale : transition moteur, cible en base et attaquant déplacé");

        /* ---------- 6. AUTO-CAPTURE INTERDITE ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 5);
        setTokenPosition(getToken("red", 1), 5);
        setTokenPosition(getToken("red", 2), 4);
        const ringAuto = getRingIndex("red", 5);
        assertRule(getRingOccupants(ringAuto).length === 2, "2 rouges sur la case");
        const capAuto = appliquerMoveMoteur(gameState, "red", 2, 1, 5);
        assertRule(capAuto.ok, "le déplacement sur le bloc allié doit être accepté");
        assertRule(!capAuto.events.some(event =>
            event.type === "CAPTURE" || event.type === "CAPTURE_BLOCKED"),
            "aucun événement de capture entre alliés");
        assertRule(capAuto.state.tokens.find(t => t.id === "red-0").position === 5,
            "pion 0 intact");
        assertRule(capAuto.state.tokens.find(t => t.id === "red-1").position === 5,
            "pion 1 intact");
        assertRule(capAuto.state.tokens.find(t => t.id === "red-2").position === 5,
            "le pion actif doit rejoindre ses alliés sans capture");
        results.push("Auto-capture interdite : transition moteur, les trois pions rouges restent présents");

        /* ---------- 7. BLOCS DE TAILLE 2, 3, 4 ---------- */
        [2, 3, 4].forEach(function (taille) {
            gameState = createInitialState();
            for (let i = 0; i < taille; i++) setTokenPosition(getToken("red", i), 18);
            setTokenPosition(getToken("green", 0), 4);  /* green 4 → ring 17 */
            assertRule(!isLegalMove("green", 0, 1),
                "pion seul ne peut PAS atterrir sur un bloc de " + taille);
            assertRule(getRingOccupants(18).length === taille, "bloc de " + taille + " confirmé");

            setTokenPosition(getToken("green", 0), 3);
            assertRule(!isLegalMove("green", 0, 5),
                "pion seul ne peut PAS traverser un bloc de " + taille);
        });
        results.push("Blocs 2, 3, 4 : atterrissage et traversée refusés pour un pion seul");

        /* ---------- 8. RÈGLE PROJET : PONT PLUS GRAND ---------- */
        /* Case A : pont 3 > bloc 2 → passe */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 5);
        setTokenPosition(getToken("green", 2), 5);
        setTokenPosition(getToken("red", 0), 19);
        setTokenPosition(getToken("red", 1), 19);
        assertRule(pathIsBlocked("green", 5, 8) === false,
            "CASE A : pont 3 > bloc 2 → traverse autorisé");

        /* Case B : pont 3 == bloc 3 → bloqué */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 5);
        setTokenPosition(getToken("green", 2), 5);
        setTokenPosition(getToken("red", 0), 19);
        setTokenPosition(getToken("red", 1), 19);
        setTokenPosition(getToken("red", 2), 19);
        assertRule(pathIsBlocked("green", 5, 8) === true,
            "CASE B : pont 3 == bloc 3 → bloqué");

        /* Case C : pont 2 < bloc 3 → bloqué */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 5);
        setTokenPosition(getToken("red", 0), 19);
        setTokenPosition(getToken("red", 1), 19);
        setTokenPosition(getToken("red", 2), 19);
        assertRule(pathIsBlocked("green", 5, 8) === true,
            "CASE C : pont 2 < bloc 3 → bloqué");

        /* Case D : pont 4 > bloc 3 → passe */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 5);
        setTokenPosition(getToken("green", 2), 5);
        setTokenPosition(getToken("green", 3), 5);
        setTokenPosition(getToken("red", 0), 19);
        setTokenPosition(getToken("red", 1), 19);
        setTokenPosition(getToken("red", 2), 19);
        assertRule(pathIsBlocked("green", 5, 8) === false,
            "CASE D : pont 4 > bloc 3 → traverse autorisé");
        results.push("Règle pont : A(3>2✅) B(3=3❌) C(2<3❌) D(4>3✅)");

        /* ---------- 9. PONT + ARRIVÉE : ne jamais atterrir sur un pont adverse ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 5);
        setTokenPosition(getToken("green", 2), 5);
        setTokenPosition(getToken("green", 3), 5);
        setTokenPosition(getToken("red", 0), 19);
        setTokenPosition(getToken("red", 1), 19);
        assertRule(isLegalMove("green", 0, 1) === false,
            "atterrir sur un pont adverse interdit même avec pont plus grand");
        assertRule(isLegalMove("green", 0, 3) === true,
            "dépasser le pont adverse autorisé");
        results.push("PONT + ARRIVÉE : traverser OK, atterrir TOUJOURS interdit");

        /* ---------- 10. PLUSIEURS BLOCS SUR LE MÊME TRAJET (documentation) ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 5);
        setTokenPosition(getToken("green", 2), 5);
        setTokenPosition(getToken("green", 3), 5);
        setTokenPosition(getToken("red", 0), 19);   /* ring 19 = green 6 */
        setTokenPosition(getToken("red", 1), 19);
        setTokenPosition(getToken("red", 2), 20);   /* ring 20 = green 7 */
        setTokenPosition(getToken("red", 3), 20);
        assertRule(pathIsBlocked("green", 5, 10) === false,
            "COMPORTEMENT ACTUEL : pont de 4 franchit DEUX blocs de 2 sur le même trajet");
        results.push("Plusieurs blocs : tous franchis si pont strictement plus grand (documenté)");

        /* ---------- 11. SORTIE DE BASE ---------- */
        [1, 2, 3, 4, 5].forEach(function (dice) {
            gameState = createInitialState();
            assertRule(!isLegalMove("red", 0, dice),
                "sortie base refusée avec " + dice);
        });
        gameState = createInitialState();
        assertRule(isLegalMove("red", 0, 6), "sortie base autorisée avec 6");
        assertRule(tokensOf("red").every(t => t.position === -1), "4 pions rouge en base");
        [0, 1, 2, 3].forEach(function (idx) {
            assertRule(isLegalMove("red", idx, 6), "pion " + idx + " peut sortir avec un 6");
        });
        results.push("Sortie de base : uniquement sur 6, pour chacun des 4 pions");

        /* ---------- 12. DÉPASSEMENT / ARRIVÉE EXACTE ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 55);
        assertRule(isLegalMove("red", 0, 1), "55 + 1 = 56 : OK");
        assertRule(!isLegalMove("red", 0, 2), "55 + 2 = 57 : refusé");
        setTokenPosition(getToken("red", 0), 50);
        assertRule(isLegalMove("red", 0, 6), "50 + 6 = 56 : OK");
        assertRule(!isLegalMove("red", 0, 7), "50 + 7 = 57 : refusé");
        setTokenPosition(getToken("red", 0), FINISH_POSITION);
        assertRule(!isLegalMove("red", 0, 1), "pion arrivé : immobile");
        results.push("Dépassement arrivée : interdit ; arrivée exacte : OK");

        /* ---------- 13. VICTOIRE ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), FINISH_POSITION);
        setTokenPosition(getToken("red", 1), FINISH_POSITION);
        setTokenPosition(getToken("red", 2), FINISH_POSITION);
        assertRule(!verifierVictoire("red"), "3 pions ≠ victoire");
        assertRule(nombreArrives("red") === 3, "compteur = 3");
        setTokenPosition(getToken("red", 3), FINISH_POSITION);
        assertRule(verifierVictoire("red"), "4 pions = victoire");
        assertRule(nombreArrives("red") === 4, "compteur = 4");
        assertRule(!verifierVictoire("green"), "vert pas gagnant");
        assertRule(!verifierVictoire("blue"), "bleu pas gagnant");
        assertRule(!verifierVictoire("yellow"), "jaune pas gagnant");
        results.push("Victoire : 3 = false, 4 = true, autres couleurs intactes");

        /* ---------- 14. IDENTITÉ APRÈS MOUVEMENTS / CAPTURES ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("red", 0), 17);
        setTokenPosition(getToken("green", 0), 3);
        const identityCapture = appliquerMoveMoteur(gameState, "green", 0, 1, 4);
        assertRule(identityCapture.ok
                && identityCapture.events.some(event => event.type === "CAPTURE"
                    && event.tokens.some(token => token.tokenId === "red-0")),
            "le déplacement de test doit capturer le pion rouge attendu");
        gameState = identityCapture.state;
        setTokenPosition(getToken("blue", 0), 30);
        setTokenPosition(getToken("yellow", 0), 40);
        const couleursOriginales = {};
        gameState.tokens.forEach(function (t) {
            if (!couleursOriginales[t.id]) couleursOriginales[t.id] = t.color;
            assertRule(t.id === t.color + "-" + t.tokenIndex, "id stable " + t.id);
            assertRule(t.color === t.player, "color == player " + t.id);
            assertRule(couleursOriginales[t.id] === t.color, "couleur immuable " + t.id);
        });
        assertRule(tokensOf("red").length === 4, "4 rouges");
        assertRule(tokensOf("green").length === 4, "4 verts");
        assertRule(tokensOf("blue").length === 4, "4 bleus");
        assertRule(tokensOf("yellow").length === 4, "4 jaunes");
        results.push("Identité : 16 pions, couleurs immuables après déplacements/captures");

        /* ---------- 15. REDÉMARRAGE : état initial propre ---------- */
        const etatFrais = createInitialState();
        assertRule(etatFrais.tokens.length === 16, "16 pions");
        assertRule(etatFrais.tokens.every(t => t.position === -1 && t.state === TOKEN_STATE.BASE),
            "tous en base");
        assertRule(etatFrais.currentPlayerIndex === 0, "joueur 0");
        assertRule(etatFrais.diceValue === null, "diceValue null");
        assertRule(etatFrais.diceRolled === false, "diceRolled false");
        assertRule(etatFrais.consecutiveSixes === 0, "consecutiveSixes 0");
        assertRule(etatFrais.winner === null, "winner null");
        assertRule(etatFrais.history.length === 0, "historique vide");
        assertRule(etatFrais.legalMoves.length === 0, "legalMoves vide");
        assertRule(etatFrais.isRolling === false, "isRolling false");
        assertRule(etatFrais.isAnimatingMove === false, "isAnimatingMove false");
        assertRule(etatFrais.isBotThinking === false, "isBotThinking false");
        assertRule(etatFrais.lastRollWasSix === false, "lastRollWasSix false");
        results.push("Redémarrage : état initial propre (pions, verrous, historique, dé)");

        /* ---------- 17. INTERPRÉTATION DU PONT (documentée) ---------- */
        gameState = createInitialState();
        setTokenPosition(getToken("green", 0), 5);
        setTokenPosition(getToken("green", 1), 5);
        setTokenPosition(getToken("green", 2), 5);
        setTokenPosition(getToken("green", 3), 5);
        setTokenPosition(getToken("red", 0), 19);
        setTokenPosition(getToken("red", 1), 19);
        setTokenPosition(getToken("red", 2), 19);
        assertRule(tailleDePontSurPosition("green", 5) === 4,
            "pont mesuré AVANT déplacement = 4");
        assertRule(pathIsBlocked("green", 5, 8) === false,
            "un pont de 4 franchit un bloc de 3 (mesure AVANT départ)");
        results.push("Interprétation du pont : mesuré AVANT déplacement (comportement documenté)");

        console.log("%c✓ MOTEUR LUDO — tous les tests passent", "color:#43A047;font-weight:bold");
        results.forEach(r => console.log("   ✓ " + r));
    } catch (error) {
        console.error("%c✗ MOTEUR LUDO — " + error.message, "color:#E53935;font-weight:bold");
    } finally {
        gameState = saved;
    }
}


/* ============================================================
   23. INITIALISATION
   ============================================================ */

recommencerPartie();
runEngineTests();
runBotTests();

console.log("LUDO — règles actives :");
console.log("  • sortie de base uniquement avec un 6");
console.log("  • un 6 donne un lancer supplémentaire");
console.log("  • une capture donne un lancer supplémentaire");
console.log("  • un pion amené à l'arrivée donne un lancer supplémentaire");
console.log("  • 8 cases sûres : 4 étoiles + 4 cases de départ colorées");
console.log("  • 2 pions de même couleur = blocage infranchissable");
console.log("  • trois 6 d'affilée : le tour passe, AUCUN pion perdu, AUCUN coup annulé");
console.log("  • arrivée au nombre exact, victoire avec 4 pions arrivés");


/* ============================================================
   24. MULTIJOUEUR EN LIGNE (Phase 7.7)
   ============================================================ */

const ONLINE_CLIENT_ID_KEY = "ludo_online_client_id";
const ONLINE_SESSION_KEY   = "ludo_online_session";

const onlineLobbyModal      = document.getElementById("onlineLobbyModal");
const openOnlineLobbyBtn    = document.getElementById("openOnlineLobbyBtn");
const closeOnlineLobbyBtn   = document.getElementById("closeOnlineLobbyBtn");
const onlineLobbySetupView  = document.getElementById("onlineLobbySetupView");
const onlineLobbyWaitView   = document.getElementById("onlineLobbyWaitView");
const onlinePlayerNameInput = document.getElementById("onlinePlayerName");
const createRoomBtn         = document.getElementById("createRoomBtn");
const joinRoomCodeInput     = document.getElementById("joinRoomCodeInput");
const joinRoomBtn           = document.getElementById("joinRoomBtn");
const onlineRoomCodeDisplay = document.getElementById("onlineRoomCodeDisplay");
const copyRoomCodeBtn       = document.getElementById("copyRoomCodeBtn");
const onlinePlayersCount    = document.getElementById("onlinePlayersCount");
const onlinePlayersList     = document.getElementById("onlinePlayersList");
const startOnlineGameBtn    = document.getElementById("startOnlineGameBtn");
const leaveOnlineRoomBtn    = document.getElementById("leaveOnlineRoomBtn");
const onlineLobbyStatus     = document.getElementById("onlineLobbyStatus");
const roomSearchInput       = document.getElementById("roomSearchInput");
const refreshRoomsBtn       = document.getElementById("refreshRoomsBtn");
const roomListStatus        = document.getElementById("roomListStatus");
const availableRoomsList    = document.getElementById("availableRoomsList");
const startWarmupGameBtn    = document.getElementById("startWarmupGameBtn");
const waitingRoomPill       = document.getElementById("waitingRoomPill");
const onlineChatToggle      = document.getElementById("onlineChatToggle");
const chatUnreadBadge       = document.getElementById("chatUnreadBadge");
const onlineChatPanel       = document.getElementById("onlineChatPanel");
const closeOnlineChatBtn    = document.getElementById("closeOnlineChatBtn");
const onlineChatMessages    = document.getElementById("onlineChatMessages");
const onlineChatForm        = document.getElementById("onlineChatForm");
const onlineChatInput       = document.getElementById("onlineChatInput");

let roomsDisponibles = [];

function escapeHtml(text) {
    return String(text || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function obtenirClientIdOnglet() {
    try {
        let id = sessionStorage.getItem(ONLINE_CLIENT_ID_KEY);
        if (!id) {
            id = "cli-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
            sessionStorage.setItem(ONLINE_CLIENT_ID_KEY, id);
        }
        return id;
    } catch (_) {
        return "cli-" + Math.random().toString(36).slice(2, 10);
    }
}

const onlineSession = {
    active: false,
    roomId: null,
    clientId: obtenirClientIdOnglet(),
    playerToken: null,
    myColor: null,
    isHost: false,
    socket: null,
    status: "idle",
    players: [],
    warmup: false,
    waitingPlayerArrived: false,
    unreadMessages: 0
};

function sauvegarderSessionEnLigne(playerName) {
    if (!onlineSession.roomId || !onlineSession.playerToken) return;
    try {
        sessionStorage.setItem(ONLINE_SESSION_KEY, JSON.stringify({
            roomId: onlineSession.roomId,
            clientId: onlineSession.clientId,
            playerToken: onlineSession.playerToken,
            playerName: playerName || "",
            skinId: equippedSkinSelection.skinId,
            skinFlag: equippedSkinSelection.skinFlag
        }));
    } catch (_) {}
}

function actualiserRosterSkins(players) {
    skinOnlineRoster = Array.isArray(players) ? players : [];
    if (skinOnlineGame) appliquerSkinsPlateau();
}

function effacerSessionEnLigne() {
    try { sessionStorage.removeItem(ONLINE_SESSION_KEY); } catch (_) {}
}

function lireSessionEnLigne() {
    try {
        const raw = sessionStorage.getItem(ONLINE_SESSION_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}

function setLobbyStatus(message, isError) {
    if (!onlineLobbyStatus) return;
    onlineLobbyStatus.textContent = message || "";
    onlineLobbyStatus.classList.toggle("error", Boolean(isError));
}

function actualiserWaitingRoomPill() {
    if (!waitingRoomPill) return;
    const waiting = onlineSession.warmup && Boolean(onlineSession.roomId);
    waitingRoomPill.hidden = !waiting;
    if (!waiting) return;
    const playerCount = onlineSession.players.length;
    const arrived = onlineSession.waitingPlayerArrived && playerCount > 1;
    waitingRoomPill.textContent = "Salle " + onlineSession.roomId + " (" + playerCount + "/4) · "
        + (arrived ? "Joueur arrivé — ouvrir" : "En attente — ouvrir");
    waitingRoomPill.setAttribute("aria-label", waitingRoomPill.textContent);
}

function actualiserChatToggle() {
    const enabled = onlineSession.active;
    if (onlineChatToggle) onlineChatToggle.hidden = !enabled;
    if (!enabled && onlineChatPanel) onlineChatPanel.hidden = true;
    if (onlineChatToggle) {
        onlineChatToggle.setAttribute("aria-expanded", String(Boolean(onlineChatPanel && !onlineChatPanel.hidden)));
    }
    if (chatUnreadBadge) {
        chatUnreadBadge.hidden = !enabled || onlineSession.unreadMessages === 0;
        chatUnreadBadge.textContent = onlineSession.unreadMessages > 9
            ? "9+"
            : String(onlineSession.unreadMessages);
    }
}

function fermerChatEnLigne() {
    if (onlineChatPanel) onlineChatPanel.hidden = true;
    actualiserChatToggle();
}

function basculerChatEnLigne() {
    if (!onlineSession.active || !onlineChatPanel) return;
    onlineChatPanel.hidden = !onlineChatPanel.hidden;
    if (!onlineChatPanel.hidden) {
        onlineSession.unreadMessages = 0;
        if (onlineChatMessages) onlineChatMessages.scrollTop = onlineChatMessages.scrollHeight;
        if (onlineChatInput) onlineChatInput.focus();
    }
    actualiserChatToggle();
}

function ajouterMessageChat(message) {
    if (!onlineChatMessages) return;
    const emptyMessage = onlineChatMessages.querySelector(".online-chat-empty");
    if (emptyMessage) emptyMessage.remove();

    const item = document.createElement("li");
    item.className = "online-chat-message";
    if (message.senderColor === onlineSession.myColor) item.classList.add("own-message");

    const meta = document.createElement("div");
    meta.className = "online-chat-message-meta";
    const sender = document.createElement("strong");
    sender.textContent = message.senderName || "Joueur";
    const time = document.createElement("time");
    const messageDate = new Date(message.timestamp);
    time.textContent = Number.isNaN(messageDate.getTime())
        ? ""
        : messageDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    meta.append(sender, time);

    const text = document.createElement("p");
    text.className = "online-chat-message-text";
    text.textContent = message.text;
    item.append(meta, text);
    onlineChatMessages.appendChild(item);
    while (onlineChatMessages.children.length > 100) {
        onlineChatMessages.firstElementChild.remove();
    }
    onlineChatMessages.scrollTop = onlineChatMessages.scrollHeight;

    if (onlineChatPanel && onlineChatPanel.hidden) {
        onlineSession.unreadMessages += 1;
        actualiserChatToggle();
    }
}

function afficherRoomsDisponibles() {
    if (!availableRoomsList) return;
    const query = roomSearchInput ? roomSearchInput.value.trim().toLocaleLowerCase() : "";
    const filteredRooms = roomsDisponibles.filter(room =>
        room.roomId.toLocaleLowerCase().includes(query)
        || room.hostName.toLocaleLowerCase().includes(query)
    );
    availableRoomsList.replaceChildren();

    filteredRooms.forEach(room => {
        const item = document.createElement("li");
        item.className = "available-room-item";
        const info = document.createElement("div");
        info.className = "available-room-info";
        const code = document.createElement("strong");
        code.className = "available-room-code";
        code.textContent = room.roomId;
        const host = document.createElement("span");
        host.className = "available-room-host";
        host.textContent = room.hostName + " · " + room.playerCount + "/" + room.maxPlayers;
        info.append(code, host);

        const joinButton = document.createElement("button");
        joinButton.type = "button";
        joinButton.className = "ghost-button";
        joinButton.textContent = "Rejoindre";
        joinButton.addEventListener("click", () => rejoindreSalle(room.roomId));
        item.append(info, joinButton);
        availableRoomsList.appendChild(item);
    });

    if (roomListStatus) {
        if (filteredRooms.length) {
            roomListStatus.textContent = filteredRooms.length + " salle(s) disponible(s).";
        } else if (query && roomsDisponibles.length) {
            roomListStatus.textContent = "Aucune salle ne correspond à la recherche.";
        } else {
            roomListStatus.textContent = "Aucune salle ouverte pour le moment.";
        }
    }
}

function rafraichirRoomsDisponibles() {
    const socket = assurerSocketEnLigne();
    if (!socket) return;
    if (roomListStatus) roomListStatus.textContent = "Recherche des salles…";
    socket.emit("ROOM_LIST", {}, (result) => {
        if (!result || !result.ok || !Array.isArray(result.rooms)) {
            if (roomListStatus) roomListStatus.textContent = "Impossible de charger les salles.";
            return;
        }
        roomsDisponibles = result.rooms.filter(room =>
            room && typeof room.roomId === "string" && typeof room.hostName === "string"
                && Number.isInteger(room.playerCount) && Number.isInteger(room.maxPlayers)
        );
        afficherRoomsDisponibles();
    });
}

function ouvrirLobbyEnLigne() {
    if (!onlineLobbyModal) return;
    onlineLobbyModal.hidden = false;
    onlineLobbyModal.setAttribute("aria-hidden", "false");
    if (typeof window.io !== "function") {
        setLobbyStatus("Serveur multijoueur indisponible (ouvre le jeu via http://localhost:3001 pour jouer en ligne).", true);
    } else {
        setLobbyStatus("");
    }
    renderOnlineLobby();
    if (!onlineSession.roomId) rafraichirRoomsDisponibles();
}

function fermerLobbyEnLigne() {
    if (!onlineLobbyModal) return;
    if (onlineSession.warmup && waitingRoomPill) waitingRoomPill.focus();
    else if (openOnlineLobbyBtn) openOnlineLobbyBtn.focus();
    onlineLobbyModal.hidden = true;
    onlineLobbyModal.setAttribute("aria-hidden", "true");
}

function renderOnlineLobby() {
    const inRoom = Boolean(onlineSession.roomId);
    if (onlineLobbySetupView) onlineLobbySetupView.hidden = inRoom;
    if (onlineLobbyWaitView) onlineLobbyWaitView.hidden = !inRoom;
    if (!inRoom) return;

    if (onlineRoomCodeDisplay) onlineRoomCodeDisplay.textContent = onlineSession.roomId;
    if (onlinePlayersCount) onlinePlayersCount.textContent = onlineSession.players.length + "/4";

    if (onlinePlayersList) {
        onlinePlayersList.innerHTML = onlineSession.players.map(p => {
            const dotClass = "player-color " + p.color;
            const hostBadge = p.isHost ? '<span class="online-badge host">Hôte</span>' : "";
            const connBadge = p.connected
                ? '<span class="online-badge">En ligne</span>'
                : '<span class="online-badge offline">Déconnecté</span>';
            const moi = p.color === onlineSession.myColor ? " (toi)" : "";
            return '<li class="online-player-item">'
                + '<span class="online-player-left"><span class="' + dotClass + '"></span><strong>' + escapeHtml(p.name) + moi + '</strong></span>'
                + '<span>' + hostBadge + ' ' + connBadge + '</span>'
                + '</li>';
        }).join("");
    }

    const me = onlineSession.players.find(p => p.color === onlineSession.myColor);
    onlineSession.isHost = Boolean(me && me.isHost);

    if (startOnlineGameBtn) {
        startOnlineGameBtn.hidden = !onlineSession.isHost;
        startOnlineGameBtn.disabled = !onlineSession.isHost || onlineSession.players.length < 2;
    }
    if (startWarmupGameBtn) {
        startWarmupGameBtn.hidden = !onlineSession.isHost;
        startWarmupGameBtn.disabled = !onlineSession.isHost
            || onlineSession.status === "playing"
            || onlineSession.players.length > 1;
    }
    actualiserWaitingRoomPill();
}

function assurerSocketEnLigne() {
    if (typeof window.io !== "function") {
        setLobbyStatus("Serveur multijoueur indisponible (http://localhost:3001 requis).", true);
        return null;
    }
    if (onlineSession.socket && onlineSession.socket.connected) return onlineSession.socket;
    if (onlineSession.socket) {
        onlineSession.socket.connect();
        return onlineSession.socket;
    }

    const socket = window.io();
    onlineSession.socket = socket;

    socket.on("ROOM_CREATED", (room) => {
        if (!room || room.roomId !== onlineSession.roomId) return;
        onlineSession.players = room.players || [];
        actualiserRosterSkins(onlineSession.players);
        renderOnlineLobby();
    });

    socket.on("PLAYER_JOINED", (room) => {
        if (!room || room.roomId !== onlineSession.roomId) return;
        const previousCount = onlineSession.players.length;
        onlineSession.players = room.players || [];
        actualiserRosterSkins(onlineSession.players);
        renderOnlineLobby();
        if (onlineSession.warmup && onlineSession.isHost && onlineSession.players.length > previousCount) {
            onlineSession.waitingPlayerArrived = true;
            actualiserWaitingRoomPill();
            const joinedPlayer = onlineSession.players[onlineSession.players.length - 1];
            showToast((joinedPlayer ? joinedPlayer.name : "Un joueur") + " a rejoint la salle. Ouvre-la pour démarrer.");
        }
        if (onlineSession.active) updatePlayerPanel();
    });

    socket.on("PLAYER_LEFT", (room) => {
        if (!room || room.roomId !== onlineSession.roomId) return;
        onlineSession.players = room.players || [];
        actualiserRosterSkins(onlineSession.players);
        onlineSession.waitingPlayerArrived = onlineSession.players.length > 1;
        renderOnlineLobby();
        if (onlineSession.active) updatePlayerPanel();
    });

    socket.on("RECONNECTED", (room) => {
        if (!room || room.roomId !== onlineSession.roomId) return;
        onlineSession.players = room.players || [];
        actualiserRosterSkins(onlineSession.players);
        onlineSession.waitingPlayerArrived = onlineSession.players.length > 1;
        renderOnlineLobby();
        if (onlineSession.active) updatePlayerPanel();
    });

    socket.on("PLAYER_DISCONNECTED", (payload) => {
        if (!payload || payload.roomId !== onlineSession.roomId) return;
        if (payload.room) {
            onlineSession.players = payload.room.players || [];
            actualiserRosterSkins(onlineSession.players);
        }
        if (payload.player) {
            showToast(payload.player.name + " s'est déconnecté.");
            addHistoryEntry(payload.player.color, "<strong>" + escapeHtml(payload.player.name) + "</strong> déconnecté");
        }
        if (onlineSession.active) updatePlayerPanel();
    });

    socket.on("PLAYER_RECONNECTED", (payload) => {
        if (!payload || payload.roomId !== onlineSession.roomId) return;
        if (payload.room) {
            onlineSession.players = payload.room.players || [];
            actualiserRosterSkins(onlineSession.players);
        }
        if (payload.player) {
            showToast(payload.player.name + " s'est reconnecté.");
            addHistoryEntry(payload.player.color, "<strong>" + escapeHtml(payload.player.name) + "</strong> reconnecté");
        }
        if (onlineSession.active) updatePlayerPanel();
    });

    socket.on("ROOM_EXPIRED", (payload) => {
        if (!payload || payload.roomId !== onlineSession.roomId) return;
        const wasWarmup = onlineSession.warmup;
        effacerSessionEnLigne();
        onlineSession.roomId = null;
        onlineSession.playerToken = null;
        onlineSession.myColor = null;
        onlineSession.isHost = false;
        onlineSession.warmup = false;
        onlineSession.waitingPlayerArrived = false;
        onlineSession.status = "idle";
        onlineSession.players = [];
        actualiserRosterSkins([]);
        skinOnlineGame = false;
        actualiserWaitingRoomPill();
        renderOnlineLobby();
        if (wasWarmup) showToast("La salle a expiré après 5 minutes d'inactivité.");
        else setLobbyStatus("Cette salle a expiré après 5 minutes d'inactivité.", true);
    });

    socket.on("GAME_STARTED", (payload) => {
        if (!payload || !payload.room || payload.room.roomId !== onlineSession.roomId) return;
        demarrerInterfaceEnLigne(payload.room, payload.state);
    });

    socket.on("STATE_RESYNC_AFTER_RECONNECT", (payload) => {
        if (!payload || payload.roomId !== onlineSession.roomId) return;
        if (payload.you) onlineSession.myColor = payload.you.color;
        if (payload.room) {
            onlineSession.players = payload.room.players || [];
            actualiserRosterSkins(onlineSession.players);
        }
        if (payload.status === "playing" && payload.state) {
            demarrerInterfaceEnLigne(payload.room, payload.state);
            showToast("Partie resynchronisée.");
        } else if (payload.room) {
            onlineSession.players = payload.room.players || [];
            ouvrirLobbyEnLigne();
        }
    });

    socket.on("GAME_ROLL_RESULT", (payload) => {
        if (!payload || payload.roomId !== onlineSession.roomId || !onlineSession.active) return;
        appliquerResultatRollServeur(payload);
    });

    socket.on("GAME_MOVE_RESULT", (payload) => {
        if (!payload || payload.roomId !== onlineSession.roomId || !onlineSession.active) return;
        appliquerResultatMoveServeur(payload);
    });

    socket.on("GAME_CHAT_MESSAGE", (payload) => {
        if (!payload || payload.roomId !== onlineSession.roomId || !onlineSession.active) return;
        ajouterMessageChat(payload);
    });

    return socket;
}

function demarrerInterfaceEnLigne(room, serverState) {
    partieId += 1;
    annulerBot();
    stopAutoSix();
    hideWinnerOverlay();
    hideBonusBadge();

    onlineSession.active = true;
    onlineSession.status = "playing";
    onlineSession.warmup = false;
    onlineSession.waitingPlayerArrived = false;
    onlineSession.players = (room && room.players) ? room.players : onlineSession.players;
    skinOnlineRoster = onlineSession.players;
    skinOnlineGame = true;
    onlineSession.unreadMessages = 0;
    if (onlineChatMessages && !onlineChatMessages.children.length) {
        const empty = document.createElement("li");
        empty.className = "online-chat-empty";
        empty.textContent = "Aucun message pour le moment.";
        onlineChatMessages.appendChild(empty);
    }
    actualiserWaitingRoomPill();
    fermerChatEnLigne();
    actualiserChatToggle();

    gameState = createInitialState();
    synchroniserEtatDepuisMoteur(serverState);
    gameState.isRolling = false;
    gameState.isAnimatingMove = false;
    gameState.isBotThinking = false;

    fermerLobbyEnLigne();
    showGameScreen("online");

    if (gameModeLabel) gameModeLabel.textContent = "Multijoueur · Salle " + onlineSession.roomId;
    if (diceCube) {
        diceCube.classList.remove("rolling", "settled");
    }
    setDiceFace(gameState.diceValue || 1);
    if (lastResultValue) lastResultValue.textContent = gameState.diceValue ? String(gameState.diceValue) : "—";

    createBoard();
    renderTokens();
    renderHistory();
    updatePlayerPanel();
    updateActionPanel();
    updateLegalMoveHighlights();

    if (gameState.winner) terminerPartie(gameState.winner);
}

function envoyerRollEnLigne() {
    if (!onlineSession.socket || !onlineSession.roomId) return;
    gameState.isRolling = true;
    if (diceButton) {
        diceButton.disabled = true;
        diceButton.setAttribute("aria-busy", "true");
    }
    if (diceButtonLabel) diceButtonLabel.textContent = "LANCER...";
    setGameMessage("Envoi du lancer au serveur…");

    onlineSession.socket.emit("GAME_ROLL_REQUEST", {
        roomId: onlineSession.roomId,
        clientId: onlineSession.clientId
    }, (res) => {
        if (!res || !res.ok) {
            gameState.isRolling = false;
            if (diceButton) diceButton.removeAttribute("aria-busy");
            updateActionPanel();
            showToast("Lancer refusé : " + (res && res.error ? res.error : "erreur réseau"));
        }
    });
}

async function appliquerResultatRollServeur(payload) {
    const idPartie = partieId;
    const value = payload.diceValue;
    const color = payload.playerColor;

    gameState.isRolling = true;
    jouerSonAudio("playDiceRoll");
    if (diceCube && !prefersReducedMotion()) {
        diceCube.classList.remove("rolling");
        void diceCube.offsetWidth;
        diceCube.classList.add("rolling");
        const timeline = buildDiceTimeline(360);
        for (const interval of timeline) {
            if (!partieActive(idPartie)) return;
            setDiceFace(Math.floor(Math.random() * 6) + 1);
            await sleep(interval);
        }
    }
    if (!partieActive(idPartie)) return;

    setDiceFace(value);
    if (diceCube) {
        diceCube.classList.remove("rolling", "settled");
        void diceCube.offsetWidth;
        diceCube.classList.add("settled");
    }

    synchroniserEtatDepuisMoteur(payload.state);
    gameState.isRolling = false;
    if (lastResultValue) lastResultValue.textContent = value;
    if (diceButton) diceButton.removeAttribute("aria-busy");

    addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> obtient un " + value);
    renderTokens();
    updatePlayerPanel();
    updateActionPanel();
    updateLegalMoveHighlights();

    const events = Array.isArray(payload.events) ? payload.events : [];
    traiterResultatAutoSix(color, value);
    if (events.some(e => e.type === "THIRD_SIX")) {
        showToast("Trois 6 d'affilée : le tour passe.");
    } else if (events.some(e => e.type === "NO_LEGAL_MOVE")) {
        setGameMessage("Aucun déplacement possible avec un " + value + ".");
    }
}

function envoyerMoveEnLigne(tokenIndex, targetPosition) {
    if (!onlineSession.socket || !onlineSession.roomId) return;
    gameState.isAnimatingMove = true;
    updateActionPanel();

    onlineSession.socket.emit("GAME_MOVE_REQUEST", {
        roomId: onlineSession.roomId,
        clientId: onlineSession.clientId,
        tokenIndex: tokenIndex,
        targetPosition: targetPosition
    }, (res) => {
        if (!res || !res.ok) {
            gameState.isAnimatingMove = false;
            updateActionPanel();
            updateLegalMoveHighlights();
            showToast("Déplacement refusé : " + (res && res.error ? res.error : "erreur réseau"));
        }
    });
}

function rejoindreSalle(roomId) {
    const socket = assurerSocketEnLigne();
    if (!socket) return;
    const normalizedRoomId = String(roomId || "").trim().toUpperCase();
    const name = (onlinePlayerNameInput && onlinePlayerNameInput.value.trim()) || "Joueur";
    if (!normalizedRoomId) {
        setLobbyStatus("Entre un code de salle.", true);
        return;
    }

    setLobbyStatus("Connexion à la salle…");
    socket.emit("ROOM_JOIN", {
        roomId: normalizedRoomId,
        clientId: onlineSession.clientId,
        name: name,
        skinId: equippedSkinSelection.skinId,
        skinFlag: equippedSkinSelection.skinFlag
    }, (res) => {
        if (!res || !res.ok) {
            setLobbyStatus("Impossible de rejoindre : " + (res && res.error ? res.error : "erreur"), true);
            return;
        }
        onlineSession.roomId = res.room.roomId;
        if (res.you && res.you.playerToken) onlineSession.playerToken = res.you.playerToken;
        onlineSession.myColor = res.you.color;
        onlineSession.players = res.room.players || [];
        actualiserRosterSkins(onlineSession.players);
        onlineSession.status = res.room.status || "waiting";
        onlineSession.warmup = false;
        onlineSession.waitingPlayerArrived = false;
        sauvegarderSessionEnLigne(name);
        viderChatEnLigne();
        setLobbyStatus("Salle rejointe !");
        renderOnlineLobby();
    });
}

function demarrerPartieContreBotsEnAttendant() {
    if (!onlineSession.roomId || !onlineSession.isHost || !onlineSession.socket
        || !onlineSession.socket.connected) {
        setLobbyStatus("Seul l'hôte connecté peut lancer une partie d'attente.", true);
        return;
    }
    onlineSession.warmup = true;
    onlineSession.status = "waiting";
    onlineSession.active = false;
    skinOnlineGame = false;
    selectedModeId = "1v1";
    configurerModeAccueil();
    MATCH_CONFIG.gameMode = "local";
    fermerLobbyEnLigne();
    actualiserWaitingRoomPill();
    showGameScreen("1v1");
}

function viderChatEnLigne() {
    if (!onlineChatMessages) return;
    onlineChatMessages.replaceChildren();
    const empty = document.createElement("li");
    empty.className = "online-chat-empty";
    empty.textContent = "Aucun message pour le moment.";
    onlineChatMessages.appendChild(empty);
    onlineSession.unreadMessages = 0;
    actualiserChatToggle();
}

async function appliquerResultatMoveServeur(payload) {
    const idPartie = partieId;
    const color = payload.playerColor;
    const tokenIndex = payload.tokenIndex;
    const targetPosition = payload.targetPosition;
    const token = getToken(color, tokenIndex);
    const fromPosition = token ? token.position : null;

    gameState.isAnimatingMove = true;
    hideBonusBadge();
    updateLegalMoveHighlights();

    if (token && typeof fromPosition === "number" && fromPosition !== targetPosition) {
        await animateTokenMovement(token, fromPosition, targetPosition, idPartie);
        if (!partieActive(idPartie)) return;
    }

    synchroniserEtatDepuisMoteur(payload.state);
    gameState.isAnimatingMove = false;
    renderTokens();

    const events = Array.isArray(payload.events) ? payload.events : [];
    const captureEvent = events.find(e => e.type === "CAPTURE");
    const victoryEvent = events.find(e => e.type === "VICTORY");
    const bonusEvent   = events.find(e => e.type === "EXTRA_TURN");

    addHistoryEntry(color, "<strong>" + nomCourt(color) + "</strong> déplace un pion");
    if (captureEvent && Array.isArray(captureEvent.tokens)) {
        showToast(nomComplet(color) + " capture " + captureEvent.tokens.length + " pion(s) !");
    }

    if (victoryEvent || gameState.winner) {
        terminerPartie(gameState.winner || color);
        return;
    }

    if (bonusEvent) {
        showBonusBadge("Encore un tour !");
    }
    updatePlayerPanel();
    updateActionPanel();
    updateLegalMoveHighlights();
}

function quitterPartieEnLigne() {
    stopAutoSix();
    if (onlineSession.socket && onlineSession.roomId) {
        onlineSession.socket.emit("ROOM_LEAVE", {
            roomId: onlineSession.roomId,
            clientId: onlineSession.clientId
        }, () => {});
    }
    effacerSessionEnLigne();
    onlineSession.active = false;
    onlineSession.roomId = null;
    onlineSession.playerToken = null;
    onlineSession.myColor = null;
    onlineSession.isHost = false;
    onlineSession.status = "idle";
    onlineSession.players = [];
    onlineSession.warmup = false;
    onlineSession.waitingPlayerArrived = false;
    onlineSession.unreadMessages = 0;
    skinOnlineGame = false;
    actualiserRosterSkins([]);
    MATCH_CONFIG.gameMode = "local";
    actualiserWaitingRoomPill();
    fermerChatEnLigne();
    actualiserChatToggle();
    if (restartButton) restartButton.hidden = false;
    if (newGameButton) newGameButton.hidden = false;
    showHomeScreen();
}

if (openOnlineLobbyBtn) openOnlineLobbyBtn.addEventListener("click", ouvrirLobbyEnLigne);
if (closeOnlineLobbyBtn) closeOnlineLobbyBtn.addEventListener("click", fermerLobbyEnLigne);
if (refreshRoomsBtn) refreshRoomsBtn.addEventListener("click", rafraichirRoomsDisponibles);
if (roomSearchInput) roomSearchInput.addEventListener("input", afficherRoomsDisponibles);
if (startWarmupGameBtn) startWarmupGameBtn.addEventListener("click", demarrerPartieContreBotsEnAttendant);
if (waitingRoomPill) waitingRoomPill.addEventListener("click", ouvrirLobbyEnLigne);
if (onlineChatToggle) onlineChatToggle.addEventListener("click", basculerChatEnLigne);
if (closeOnlineChatBtn) closeOnlineChatBtn.addEventListener("click", fermerChatEnLigne);
document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && onlineChatPanel && !onlineChatPanel.hidden) fermerChatEnLigne();
});
if (onlineChatForm) onlineChatForm.addEventListener("submit", function (event) {
    event.preventDefault();
    const text = onlineChatInput ? onlineChatInput.value.trim() : "";
    if (!text || !onlineSession.active || !onlineSession.socket || !onlineSession.roomId) return;

    const submitButton = onlineChatForm.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    onlineSession.socket.emit("GAME_CHAT_MESSAGE", {
        roomId: onlineSession.roomId,
        clientId: onlineSession.clientId,
        text: text
    }, (result) => {
        if (submitButton) submitButton.disabled = false;
        if (!result || !result.ok) {
            showToast("Message non envoyé : " + (result && result.error ? result.error : "erreur réseau"));
            return;
        }
        if (onlineChatInput) onlineChatInput.value = "";
    });
});

if (createRoomBtn) {
    createRoomBtn.addEventListener("click", function () {
        const socket = assurerSocketEnLigne();
        if (!socket) return;
        const name = (onlinePlayerNameInput && onlinePlayerNameInput.value.trim()) || "Joueur";
        setLobbyStatus("Création de la salle…");
        socket.emit("ROOM_CREATE", {
            clientId: onlineSession.clientId,
            name: name,
            skinId: equippedSkinSelection.skinId,
            skinFlag: equippedSkinSelection.skinFlag
        }, (res) => {
            if (!res || !res.ok) {
                setLobbyStatus("Erreur : " + (res && res.error ? res.error : "création impossible"), true);
                return;
            }
            onlineSession.roomId = res.room.roomId;
            onlineSession.playerToken = res.you.playerToken;
            onlineSession.myColor = res.you.color;
            onlineSession.players = res.room.players || [];
            actualiserRosterSkins(onlineSession.players);
            onlineSession.status = "waiting";
            onlineSession.warmup = false;
            onlineSession.waitingPlayerArrived = false;
            sauvegarderSessionEnLigne(name);
            viderChatEnLigne();
            setLobbyStatus("Salle créée ! Partage le code à tes adversaires.");
            renderOnlineLobby();
        });
    });
}

if (joinRoomBtn) {
    joinRoomBtn.addEventListener("click", function () {
        const roomId = joinRoomCodeInput ? joinRoomCodeInput.value.trim().toUpperCase() : "";
        rejoindreSalle(roomId);
    });
}

if (copyRoomCodeBtn) {
    copyRoomCodeBtn.addEventListener("click", function () {
        if (!onlineSession.roomId) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(onlineSession.roomId)
                .then(() => showToast("Code copié : " + onlineSession.roomId))
                .catch(() => showToast("Code : " + onlineSession.roomId));
        } else {
            showToast("Code : " + onlineSession.roomId);
        }
    });
}

if (startOnlineGameBtn) {
    startOnlineGameBtn.addEventListener("click", function () {
        if (!onlineSession.socket || !onlineSession.roomId) return;
        onlineSession.socket.emit("GAME_START", {
            roomId: onlineSession.roomId,
            clientId: onlineSession.clientId
        }, (res) => {
            if (!res || !res.ok) {
                setLobbyStatus("Démarrage refusé : " + (res && res.error ? res.error : "erreur"), true);
            }
        });
    });
}

if (leaveOnlineRoomBtn) {
    leaveOnlineRoomBtn.addEventListener("click", function () {
        quitterPartieEnLigne();
        setLobbyStatus("");
        renderOnlineLobby();
    });
}

(function tenterReconnexionAuto() {
    const saved = lireSessionEnLigne();
    if (!saved || !saved.roomId || !saved.playerToken || typeof window.io !== "function") return;
    const socket = assurerSocketEnLigne();
    if (!socket) return;

    onlineSession.roomId = saved.roomId;
    onlineSession.clientId = saved.clientId || onlineSession.clientId;
    onlineSession.playerToken = saved.playerToken;
    const savedSkin = sanitizeSkinSelection(saved.skinId, saved.skinFlag);

    socket.emit("ROOM_RECONNECT", {
        roomId: saved.roomId,
        clientId: onlineSession.clientId,
        playerToken: saved.playerToken,
        skinId: savedSkin.skinId,
        skinFlag: savedSkin.skinFlag
    }, (res) => {
        if (!res || !res.ok) {
            effacerSessionEnLigne();
            onlineSession.roomId = null;
            onlineSession.playerToken = null;
        }
    });
})();
