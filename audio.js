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
        oscillator.frequency.setValueAtTime(frequency, startTime);
        if (endFrequency) {
            oscillator.frequency.exponentialRampToValueAtTime(endFrequency, startTime + duration);
        }
        envelope.gain.setValueAtTime(0.0001, startTime);
        envelope.gain.exponentialRampToValueAtTime(Math.max(volume, 0.0002), startTime + 0.012);
        envelope.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
        oscillator.connect(envelope);
        envelope.connect(output || context.destination);
        oscillator.start(startTime);
        oscillator.stop(startTime + duration + 0.015);
        oscillator.onended = function () {
            oscillator.disconnect();
            envelope.disconnect();
        };
    }

    function canPlay(setting) {
        return preferences.masterEnabled && preferences[setting];
    }

    function playDiceRoll() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.015;
            [0, 0.075, 0.15, 0.225, 0.3].forEach(function (offset, index) {
                scheduleTone(context, index % 2 ? 760 : 620, start + offset, 0.035, 0.018, "triangle");
            });
        });
    }

    function playTokenStep(delayMs) {
        if (!canPlay("sfxEnabled")) return;
        const delay = Math.max(0, Math.min(Number(delayMs) || 0, 1200)) / 1000;
        runWithAudioContext(function (context) {
            const start = context.currentTime + delay + 0.008;
            scheduleTone(context, 185, start, 0.085, 0.035, "triangle", 125);
            scheduleTone(context, 330, start, 0.045, 0.012, "sine", 245);
        });
    }

    function playTokenExit() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.01;
            [523.25, 659.25, 783.99].forEach(function (frequency, index) {
                scheduleTone(context, frequency, start + index * 0.075, 0.22, 0.018, "sine");
            });
        });
    }

    function playCapture() {
        if (!canPlay("sfxEnabled")) return;
        runWithAudioContext(function (context) {
            const start = context.currentTime + 0.008;
            scheduleTone(context, 205, start, 0.13, 0.045, "triangle", 112);
            scheduleTone(context, 470, start, 0.045, 0.012, "sine", 290);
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
        playArrive,
        playWin
    });
});
