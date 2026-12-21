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
            name: "Classique Émail V2",
            description: "Porcelaine satinée franche, fin filet ivoire ornemental et traînée de pointillés blancs.",
            rarity: "Défaut",
            rarityClass: "default",
            category: "classique",
            price: 0,
            includes: "Base porcelaine · Pions 3D satinés · Pointillés"
        }),
        frost: Object.freeze({
            name: "Noël Givré V2",
            description: "Bordure en glace cristalline, neige aux angles, flocon gravé et pions effet cristal glacé.",
            rarity: "Hiver",
            rarityClass: "winter",
            category: "saison",
            price: 80,
            pawnSprite: "/assets/skins/frost-pawn.png",
            includes: "Base givrée · Pions cristal · Flocons"
        }),
        gold: Object.freeze({
            name: "Or Impérial V2",
            description: "Cadre or champagne ciselé, velours royal profond et pions couronnés aux étincelles dorées.",
            rarity: "Légendaire",
            rarityClass: "legendary",
            category: "prestige",
            price: 240,
            baseTexture: "/assets/skins/gold-base.jpg",
            pawnSprite: "/assets/skins/gold-pawn.png",
            includes: "Or ciselé · Velours · Étincelles d’or"
        }),
        flag: Object.freeze({
            name: "Drapeau National V2",
            description: "Tissu satiné cousu d’or aux couleurs du pays, pions emblème et traînée ruban tricolore.",
            rarity: "Pays",
            rarityClass: "nation",
            category: "nation",
            price: 0,
            includes: "Tissu satiné · Pions emblème · Ruban"
        }),
        neon: Object.freeze({
            name: "Néon Polaire V2",
            description: "Ardoise mate, circuits cyan gravés, pions cerclés lumineux et tirets électriques.",
            rarity: "Épique",
            rarityClass: "epic",
            category: "univers",
            price: 160,
            pawnSprite: "/assets/skins/neon-pawn.png",
            includes: "Circuits cyan · Halo néon · Tirets"
        }),
        voxel: Object.freeze({
            name: "Voxel / Bloc",
            description: "Prairie pixelisée, planches de bois chaud et pions cubiques 3D originaux avec éclats de pixels.",
            rarity: "Épique",
            rarityClass: "epic",
            category: "univers",
            price: 110,
            baseTexture: "/assets/skins/voxel-base.jpg",
            pawnSprite: "/assets/skins/voxel-pawn.png",
            includes: "Base bois & herbe · Pions bloc 3D · Pixels"
        }),
        cosmic: Object.freeze({
            name: "Nuit Cosmique",
            description: "Indigo céleste constellé d’or, pions planètes à anneau incliné et sillage de comète.",
            rarity: "Légendaire",
            rarityClass: "legendary",
            category: "univers",
            price: 280,
            baseTexture: "/assets/skins/cosmic-base.jpg",
            pawnSprite: "/assets/skins/cosmic-pawn.png",
            includes: "Constellations · Pions planète · Comète"
        }),
        jade: Object.freeze({
            name: "Temple de Jade",
            description: "Pierre moussue sculptée, cadre jade impérial, pions totem lisses et poussières dorées.",
            rarity: "Épique",
            rarityClass: "epic",
            category: "univers",
            price: 130,
            pawnSprite: "/assets/skins/jade-pawn.png",
            includes: "Pierre jade · Pions totem · Feuilles d’or"
        }),
        sakura: Object.freeze({
            name: "Sakura Zen",
            description: "Cadre bambou pâle, cerisiers en fleurs, pions porcelaine nacrée et pluie de pétales.",
            rarity: "Épique",
            rarityClass: "epic",
            category: "univers",
            price: 150,
            baseTexture: "/assets/skins/sakura-base.jpg",
            pawnSprite: "/assets/skins/sakura-pawn.png",
            includes: "Bambou & fleurs · Porcelaine nacrée · Pétales"
        }),
        founder: Object.freeze({
            name: "Fondateur Impérial",
            description: "Édition exclusive des créateurs : or champagne satiné, ébène et halo royal.",
            rarity: "Fondateur",
            rarityClass: "founder",
            category: "exclusif",
            exclusive: "founder",
            price: null,
            pawnSprite: "/assets/skins/founder-pawn.png",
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

    function getSkinCoinPrice(skinId) {
        const normalized = typeof skinId === "string" ? skinId.trim().toLowerCase() : "";
        if (!Object.prototype.hasOwnProperty.call(SKIN_CATALOG, normalized)) return null;
        const def = SKIN_CATALOG[normalized];
        if (!def || def.exclusive === "founder") return null;
        return Number.isFinite(def.price) && def.price > 0 ? def.price : 0;
    }

    function canUnlockSkinWithCoins(skinId) {
        const price = getSkinCoinPrice(skinId);
        return Number.isFinite(price) && price > 0;
    }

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

    return Object.freeze({ SKIN_CATALOG, FLAG_CATALOG, getSkinCoinPrice, canUnlockSkinWithCoins, sanitizeSkinSelection });
});
