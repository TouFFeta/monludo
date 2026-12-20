(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.LudoSkins = factory();
    }
})(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    const SKIN_CATALOG = Object.freeze({
        classic: Object.freeze({
            name: "Classique Émail",
            description: "Couleurs franches, bord émaillé et traînée discrète.",
            rarity: "Défaut",
            rarityClass: "default",
            includes: "Base émaillée · Pions brillants · Reflet léger"
        }),
        frost: Object.freeze({
            name: "Noël Givré",
            description: "Givre cristallin aux coins, fine bordure de neige et pions de cristal.",
            rarity: "Hiver",
            rarityClass: "winter",
            includes: "Base givrée · Pions cristal · Poudreuse"
        }),
        gold: Object.freeze({
            name: "Or Impérial",
            description: "Or brossé gravé, médaillons précieux et étincelles dorées.",
            rarity: "Légendaire",
            rarityClass: "legendary",
            includes: "Or gravé · Médaillons · Étincelles"
        }),
        flag: Object.freeze({
            name: "Drapeau National",
            description: "Les couleurs et l’emblème du pays habillent votre base et vos pions.",
            rarity: "Pays",
            rarityClass: "nation",
            includes: "Base drapeau · Pions emblème · Ruban"
        }),
        neon: Object.freeze({
            name: "Néon Polaire",
            description: "Ardoise sombre, circuits lumineux et pions à anneau néon.",
            rarity: "Épique",
            rarityClass: "epic",
            includes: "Circuits néon · Anneau · Laser"
        }),
        founder: Object.freeze({
            name: "Fondateur Impérial",
            description: "Édition exclusive des créateurs : or champagne satiné, ébène et halo royal.",
            rarity: "Fondateur",
            rarityClass: "founder",
            exclusive: "founder",
            includes: "Or champagne · Ébène · Halo royal"
        })
    });

    const FLAG_CATALOG = Object.freeze({
        BF: Object.freeze({ code: "BF", name: "Burkina Faso", emoji: "🇧🇫" }),
        CI: Object.freeze({ code: "CI", name: "Côte d’Ivoire", emoji: "🇨🇮" }),
        SN: Object.freeze({ code: "SN", name: "Sénégal", emoji: "🇸🇳" }),
        MA: Object.freeze({ code: "MA", name: "Maroc", emoji: "🇲🇦" }),
        FR: Object.freeze({ code: "FR", name: "France", emoji: "🇫🇷" })
    });

    function sanitizeSkinSelection(skinId, skinFlag, options) {
        const normalizedSkinId = typeof skinId === "string" ? skinId.trim().toLowerCase() : "";
        let selectedSkinId = Object.prototype.hasOwnProperty.call(SKIN_CATALOG, normalizedSkinId)
            ? normalizedSkinId
            : "classic";
        const skinDef = SKIN_CATALOG[selectedSkinId];
        if (options && options.isCreator === false && skinDef && skinDef.exclusive === "founder") {
            selectedSkinId = "classic";
        }
        const normalizedFlag = typeof skinFlag === "string" ? skinFlag.trim().toUpperCase() : "";
        const selectedFlag = selectedSkinId === "flag"
            ? (Object.prototype.hasOwnProperty.call(FLAG_CATALOG, normalizedFlag) ? normalizedFlag : "BF")
            : null;

        return { skinId: selectedSkinId, skinFlag: selectedFlag };
    }

    return Object.freeze({ SKIN_CATALOG, FLAG_CATALOG, sanitizeSkinSelection });
});
