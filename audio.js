(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(root);
    } else {
        root.LudoAudio = factory(root);
    }
})(typeof window !== "undefined" ? window : globalThis, function (root) {
    "use strict";

    const STORAGE_KEY = "ludo_audio_preferences_v1";
    const DEFAULT_PREFERENCES = Object.freeze({
        sfxEnabled: true,
        ambientEnabled: false,
        masterEnabled: true
    });

    let preferences = readPreferences();
    let audioContext = null;
    let noiseBuffer = null;
    let ambientTimer = null;
    let ambientGain = null;
    let ambientIndex = 0;
    let ambientStartPending = false;
    let contextWarningShown = false;

    function readPreferences() {
        try {
            const stored = root.localStorage && root.localStorage.getItem(STORAGE_KEY);
            const saved = stored ? JSON.parse(stored) : {};
            return {
                sfxEnabled: typeof saved.sfxEnabled === "boolean"
                    ? saved.sfxEnabled : DEFAULT_PREFERENCES.sfxEnabled,
                ambientEnabled: typeof saved.ambientEnabled === "boolean"
                    ? saved.ambientEnabled : DEFAULT_PREFERENCES.ambientEnabled,
                masterEnabled: typeof saved.masterEnabled === "boolean"
                    ? saved.masterEnabled : DEFAULT_PREFERENCES.masterEnabled
            };
        } catch (error) {
            console.warn("LUDO — préférences audio indisponibles :", error);
            return { ...DEFAULT_PREFERENCES };
        }
    }

    function persistPreferences() {
        try {
            if (root.localStorage) {
                root.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
            }
        } catch (error) {
            console.warn("LUDO — impossible d’enregistrer les préférences audio :", error);
        }
    }

    function reportAudioError(error) {
        if (contextWarningShown) return;
        contextWarningShown = true;
        console.warn("LUDO — l’audio du navigateur n’est pas disponible pour le moment :", error);
    }

    function getAudioContext() {
        if (audioContext) return audioContext;
        const AudioContextConstructor = root.AudioContext || root.webkitAudioContext;
        if (typeof AudioContextConstructor !== "function") return null;

        try {
            audioContext = new AudioContextConstructor();
            return audioContext;
        } catch (error) {
            reportAudioError(error);
            return null;
        }
    }

    function getNoiseBuffer(context) {
        if (noiseBuffer) return noiseBuffer;
        const len = Math.max(1, Math.floor(context.sampleRate * 0.35));
        const buf = context.createBuffer(1, len, context.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        noiseBuffer = buf;
        return noiseBuffer;
    }

    function runWithAudioContext(callback) {
        const context = getAudioContext();
        if (!context) return;
        if (context.state === "running") {
            callback(context);
            return;
        }
        if (context.state === "closed") return;

        context.resume().then(function () {
            if (context.state === "running") callback(context);
        }).catch(reportAudioError);
    }

    function scheduleTone(context, frequency, startTime, duration, volume, type, endFrequency, output) {
        const oscillator = context.createOscillator();
        const envelope = context.createGain();
        oscillator.type = type || "sine";
        oscillator.frequency.setValueAtTime(Math.max(24, frequency), startTime);
        if (endFrequency) {
            oscillator.frequency.exponentialRampToValueAtTime(Math.max(24, endFrequency), startTime + duration);
        }
        envelope.gain.setValueAtTime(0.0001, startTime);
        envelope.gain.exponentialRampToValueAtTime(Math.max(volume, 0.0002), startTime + 0.01);
        envelope.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
        oscillator.connect(envelope);
        envelope.connect(output || context.destination);
        oscillator.start(startTime);
        oscillator.stop(startTime + duration + 0.02);
        oscillator.onended = function () {
            oscillator.disconnect();
            envelope.disconnect();
        };
    }

    function scheduleFilteredNoise(context, startTime, duration, volume, filterType, freq, endFreq, q) {
        if (typeof context.createBuffer !== "function" || typeof context.createBiquadFilter !== "function") return;
        const source = context.createBufferSource();
        source.buffer = getNoiseBuffer(context);
        const filter = context.createBiquadFilter();
        filter.type = filterType || "bandpass";
        filter.frequency.setValueAtTime(Math.max(60, freq || 1200), startTime);
        if (endFreq) {
            filter.frequency.exponentialRampToValueAtTime(Math.max(60, endFreq), startTime + duration);
        }
        filter.Q.setValueAtTime(q || 1.6, startTime);
        const env = context.createGain();
        env.gain.setValueAtTime(0.0001, startTime);
        env.gain.exponentialRampToValueAtTime(Math.max(volume, 0.0002), startTime + 0.01);
        env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
        source.connect(filter);
        filter.connect(env);
        env.connect(context.destination);
        source.start(startTime);
        source.stop(startTime + duration + 0.02);
        source.onended = function () {
            source.disconnect();
            filter.disconnect();
            env.disconnect();
        };
    }

    function normalizeSkin(skinId) {
        return typeof skinId === "string" && skinId.trim()
            ? skinId.trim().toLowerCase()
            : "classic";
    }

    function canPlay(setting) {
        return preferences.masterEnabled && preferences[setting];
    }

    /* ------------------------------------------------------------------
       Base Core SFX
       ------------------------------------------------------------------ */
    function playDiceRoll() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.015;
            [0, 0.075, 0.15, 0.225, 0.3].forEach(function (offset, index) {
                scheduleTone(context, index % 2 ? 760 : 620, start + offset, 0.035, 0.018, "triangle");
            });
        });
    }

    /* ------------------------------------------------------------------
       10 Unique Skin SFX Profiles (Web Audio API — zero external audio)
       ------------------------------------------------------------------ */
    function scheduleSkinStep(context, start, skinId) {
        switch (skinId) {
            case "frost":
                // Crissement cristallin aigu + glissade sur glace
                scheduleFilteredNoise(context, start, 0.11, 0.018, "bandpass", 2800, 4600, 3.2);
                scheduleTone(context, 1520, start, 0.09, 0.012, "sine", 1960);
                break;
            case "gold":
                // Tintement métallique feutré noble
                scheduleTone(context, 660, start, 0.13, 0.020, "triangle", 640);
                scheduleTone(context, 1320, start + 0.008, 0.14, 0.010, "sine", 1290);
                break;
            case "flag":
                // Petit tambour / percussion sèche
                scheduleTone(context, 165, start, 0.075, 0.038, "triangle", 98);
                scheduleFilteredNoise(context, start, 0.045, 0.020, "highpass", 1700, 2200, 1.0);
                break;
            case "neon":
                // Bip/whoosh synthé futuriste
                scheduleTone(context, 280, start, 0.095, 0.018, "sawtooth", 960);
                scheduleTone(context, 880, start + 0.01, 0.065, 0.010, "sine", 1420);
                break;
            case "voxel":
                // Pop/bloc 8-bit boisé
                scheduleTone(context, 290, start, 0.06, 0.016, "square", 430);
                scheduleTone(context, 190, start, 0.045, 0.016, "triangle", 140);
                break;
            case "cosmic":
                // Bourdonnement spatial doux
                scheduleTone(context, 220, start, 0.14, 0.017, "sine", 310);
                scheduleTone(context, 332, start + 0.01, 0.15, 0.010, "sine", 465);
                break;
            case "jade":
                // Pierre qui frotte / tape grave
                scheduleTone(context, 126, start, 0.11, 0.036, "triangle", 82);
                scheduleFilteredNoise(context, start, 0.055, 0.014, "bandpass", 620, 420, 2.2);
                break;
            case "sakura":
                // Note flûte / koto douce
                scheduleTone(context, 587.33, start, 0.13, 0.016, "sine", 578);
                scheduleTone(context, 880, start + 0.015, 0.10, 0.008, "triangle", 865);
                break;
            case "founder":
                // Résonance grave élégante + nuance or
                scheduleTone(context, 146.83, start, 0.15, 0.028, "sine", 110);
                scheduleTone(context, 587.33, start + 0.012, 0.14, 0.011, "sine", 622);
                break;
            case "classic":
            default:
                // Petit toc en bois/céramique net
                scheduleTone(context, 185, start, 0.085, 0.035, "triangle", 125);
                scheduleTone(context, 330, start, 0.045, 0.012, "sine", 245);
                break;
        }
    }

    function scheduleSkinCapture(context, start, skinId) {
        switch (skinId) {
            case "frost":
                // Carillon de glace scintillant
                scheduleFilteredNoise(context, start, 0.16, 0.022, "highpass", 3200, 5600, 2.0);
                [1760, 2217.46, 2637.02].forEach(function (f, i) {
                    scheduleTone(context, f, start + i * 0.045, 0.28, 0.014, "sine");
                });
                break;
            case "gold":
                // Accord / cloche dorée majestueuse
                [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
                    scheduleTone(context, f, start + i * 0.02, 0.42, 0.018, "triangle", f * 0.995);
                });
                break;
            case "flag":
                // Fanfare courte 2 notes + tambour
                scheduleTone(context, 150, start, 0.10, 0.04, "triangle", 90);
                scheduleTone(context, 587.33, start + 0.02, 0.13, 0.020, "triangle");
                scheduleTone(context, 880, start + 0.13, 0.24, 0.022, "triangle");
                break;
            case "neon":
                // Zap électrique percutant
                scheduleTone(context, 1180, start, 0.16, 0.024, "sawtooth", 145);
                scheduleTone(context, 820, start + 0.03, 0.13, 0.018, "square", 190);
                scheduleFilteredNoise(context, start, 0.09, 0.018, "bandpass", 2400, 900, 2.4);
                break;
            case "voxel":
                // Bloc cassé rétro 8-bit
                [460, 340, 240, 150].forEach(function (f, i) {
                    scheduleTone(context, f, start + i * 0.032, 0.055, 0.018, "square", f * 0.8);
                });
                scheduleFilteredNoise(context, start, 0.08, 0.022, "bandpass", 1500, 600, 1.5);
                break;
            case "cosmic":
                // Whoosh cosmique grave/aigu
                scheduleFilteredNoise(context, start, 0.30, 0.024, "bandpass", 180, 1600, 1.8);
                scheduleTone(context, 130, start, 0.28, 0.026, "sine", 540);
                scheduleTone(context, 987.77, start + 0.10, 0.28, 0.012, "sine", 1318.5);
                break;
            case "jade":
                // Gong grave court de temple
                scheduleTone(context, 110, start, 0.50, 0.042, "triangle", 104);
                scheduleTone(context, 165, start, 0.44, 0.022, "sine", 158);
                scheduleTone(context, 276, start, 0.32, 0.014, "sine", 268);
                break;
            case "sakura":
                // Carillon zen en cascade
                [1046.5, 1318.51, 1567.98, 2093].forEach(function (f, i) {
                    scheduleTone(context, f, start + i * 0.05, 0.34, 0.013, "sine");
                });
                break;
            case "founder":
                // Carillon royal grave & brillant
                scheduleTone(context, 146.83, start, 0.42, 0.034, "sine", 138);
                [293.66, 440, 587.33, 880].forEach(function (f, i) {
                    scheduleTone(context, f, start + i * 0.025, 0.42, 0.016, "triangle");
                });
                break;
            case "classic":
            default:
                // Clack sec net
                scheduleTone(context, 205, start, 0.13, 0.045, "triangle", 112);
                scheduleTone(context, 470, start, 0.045, 0.014, "sine", 290);
                break;
        }
    }

    function playTokenStep(delayMs, skinId) {
        if (!canPlay("sfxEnabled")) return;
        const delay = Math.max(0, Math.min(Number(delayMs) || 0, 1200)) / 1000;
        const id = normalizeSkin(skinId);
        runWithAudioContext(function (context) {
            scheduleSkinStep(context, context.currentTime + delay + 0.008, id);
        });
    }

    function playCapture(skinId) {
        if (!canPlay("sfxEnabled")) return;
        const id = normalizeSkin(skinId);
        runWithAudioContext(function (context) {
            scheduleSkinCapture(context, context.currentTime + 0.008, id);
        });
    }

    function playSkinPreview(skinId) {
        if (!canPlay("sfxEnabled")) return;
        const id = normalizeSkin(skinId);
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.008;
            scheduleSkinStep(context, start, id);
            scheduleTone(context, id === "frost" ? 1318 : id === "founder" ? 440 : 659.25, start + 0.055, 0.14, 0.010, "sine");
        });
    }

    function playTokenExit(skinId) {
        if (!canPlay("sfxEnabled")) return;
        const id = normalizeSkin(skinId);
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.01;
            scheduleSkinStep(context, start, id);
            [523.25, 659.25, 783.99].forEach(function (frequency, index) {
                scheduleTone(context, frequency, start + 0.03 + index * 0.065, 0.20, 0.016, "sine");
            });
        });
    }

    function playArrive() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.015;
            [659.25, 783.99, 987.77, 1174.66].forEach(function (frequency, index) {
                scheduleTone(context, frequency, start + index * 0.095, 0.42, 0.022, "sine");
            });
        });
    }

    function playWin() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.015;
            [523.25, 659.25, 783.99, 1046.5, 783.99].forEach(function (frequency, index) {
                scheduleTone(context, frequency, start + index * 0.11, 0.65, 0.024, "sine");
            });
        });
    }

    function playEmote() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.006;
            scheduleTone(context, 540, start, 0.075, 0.014, "sine", 780);
        });
    }

    function playCoinClaim() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.008;
            scheduleTone(context, 987.77, start, 0.085, 0.018, "triangle");
            scheduleTone(context, 1318.51, start + 0.07, 0.16, 0.020, "sine");
        });
    }

    function scheduleAmbientNote(context) {
        const melody = [783.99, 659.25, 587.33, 659.25, 880, 783.99, 659.25, 523.25];
        const frequency = melody[ambientIndex % melody.length];
        const start = context.currentTime + 0.03;
        scheduleTone(context, frequency, start, 1.65, 0.18, "sine", null, ambientGain);
        scheduleTone(context, frequency / 2, start, 1.8, 0.08, "sine", null, ambientGain);
        ambientIndex += 1;
    }

    function startAmbient() {
        if (!canPlay("ambientEnabled") || ambientTimer !== null || ambientStartPending) return;
        ambientStartPending = true;
        runWithAudioContext(function (context) {
            ambientStartPending = false;
            if (!canPlay("ambientEnabled") || ambientTimer !== null) return;
            ambientGain = context.createGain();
            ambientGain.gain.setValueAtTime(0.0001, context.currentTime);
            ambientGain.gain.linearRampToValueAtTime(0.04, context.currentTime + 0.25);
            ambientGain.connect(context.destination);
            scheduleAmbientNote(context);
            ambientTimer = root.setInterval(function () {
                if (!canPlay("ambientEnabled") || context.state !== "running") {
                    stopAmbient();
                    return;
                }
                scheduleAmbientNote(context);
            }, 1900);
        });
    }

    function stopAmbient() {
        if (ambientTimer !== null) {
            root.clearInterval(ambientTimer);
            ambientTimer = null;
        }
        if (ambientGain && audioContext && audioContext.state !== "closed") {
            const gain = ambientGain;
            const now = audioContext.currentTime;
            ambientGain = null;
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), now);
            gain.gain.linearRampToValueAtTime(0.0001, now + 0.12);
            root.setTimeout(function () { gain.disconnect(); }, 180);
        }
        ambientStartPending = false;
    }

    function setSfxEnabled(enabled) {
        preferences.sfxEnabled = Boolean(enabled);
        persistPreferences();
        return preferences.sfxEnabled;
    }

    function setMasterEnabled(enabled) {
        preferences.masterEnabled = Boolean(enabled);
        persistPreferences();
        if (preferences.masterEnabled) startAmbient();
        else stopAmbient();
        return preferences.masterEnabled;
    }

    function toggleAmbient(enabled) {
        preferences.ambientEnabled = typeof enabled === "boolean"
            ? enabled : !preferences.ambientEnabled;
        persistPreferences();
        if (preferences.ambientEnabled && preferences.masterEnabled) startAmbient();
        else stopAmbient();
        return preferences.ambientEnabled;
    }

    function getPreferences() {
        return { ...preferences };
    }

    function unlock() {
        runWithAudioContext(function () {
            if (preferences.masterEnabled && preferences.ambientEnabled) startAmbient();
        });
    }

    if (root.document && root.addEventListener) {
        root.addEventListener("pointerdown", unlock, { once: true, passive: true });
        root.addEventListener("touchstart", unlock, { once: true, passive: true });
        root.addEventListener("keydown", unlock, { once: true });
    }

    return Object.freeze({
        getPreferences,
        setSfxEnabled,
        setMasterEnabled,
        toggleAmbient,
        playDiceRoll,
        playTokenStep,
        playTokenExit,
        playCapture,
        playSkinPreview,
        playArrive,
        playWin,
        playEmote,
        playCoinClaim
    });
});
