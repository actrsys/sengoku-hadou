/**
 * user_settings.js
 * ユーザー個人の表示・通知・保存設定の正本。
 *
 * GameConfig はゲームルール/バランス値だけを持ち、ユーザー設定はここへ分離する。
 * localStorage のキーやデフォルト値を利用側へ散らさない。
 */
class UserSettingsManager {
    static DEFAULTS = Object.freeze({
        aiWarNotify: true,
        historicalEvent: true,
        autoSave: true,
        bgmVolume: 1.0,
        seVolume: 1.0,
        displayMode: 'auto',
        difficulty: 'beginner',
        messageSpeed: 1.25
    });

    static STORAGE_KEYS = Object.freeze({
        aiWarNotify: 'aiWarNotify',
        historicalEvent: 'historicalEvent',
        autoSave: 'autoSave',
        bgmVolume: 'userBgmVolume',
        seVolume: 'userSeVolume',
        displayMode: 'userDisplayMode',
        difficulty: 'userDifficulty',
        messageSpeed: 'userMessageSpeed'
    });

    static DIFFICULTIES = Object.freeze(['beginner', 'intermediate', 'advanced']);

    // 会話・災害地図の基準秒数。合戦結果は既存の1.5倍の比率を維持する。
    static MESSAGE_DELAY = Object.freeze({ min: 1, max: 3, step: 0.25 });

    static normalizeMessageSpeed(value) {
        const { min, max, step } = this.MESSAGE_DELAY;
        if (typeof value !== 'number' && typeof value !== 'string') return this.DEFAULTS.messageSpeed;
        if (typeof value === 'string' && value.trim() === '') return this.DEFAULTS.messageSpeed;
        const seconds = Number(value);
        return Number.isFinite(seconds) && seconds >= min && seconds <= max && (seconds - min) % step === 0
            ? seconds : this.DEFAULTS.messageSpeed;
    }

    static restoreMessageSpeed(value) {
        // r1019の三択保存値を読み取り時だけ移行。次の操作で数値を同じキーへ保存する。
        const legacy = { fast: 1, normal: 1.25, slow: 1.5 };
        return this.normalizeMessageSpeed(Object.prototype.hasOwnProperty.call(legacy, value) ? legacy[value] : value);
    }

    static normalizeDifficulty(value) {
        return this.DIFFICULTIES.includes(value) ? value : this.DEFAULTS.difficulty;
    }

    constructor(storage = null) {
        this.storage = storage || this._resolveStorage();
        this.reload();
    }

    _resolveStorage() {
        try {
            return window.localStorage || null;
        } catch (_) {
            return null;
        }
    }

    _read(key) {
        if (!this.storage) return null;
        try {
            return this.storage.getItem(key);
        } catch (_) {
            return null;
        }
    }

    _write(key, value) {
        if (!this.storage) return;
        try {
            this.storage.setItem(key, String(value));
        } catch (_) {
            // 保存不能な環境でもゲーム本体は継続する。
        }
    }

    _readBoolean(name) {
        const raw = this._read(UserSettingsManager.STORAGE_KEYS[name]);
        if (raw === null) return UserSettingsManager.DEFAULTS[name];
        return raw !== 'false';
    }

    _readVolume(name) {
        const raw = this._read(UserSettingsManager.STORAGE_KEYS[name]);
        if (raw === null || raw === '') return UserSettingsManager.DEFAULTS[name];
        const value = Number(raw);
        if (!Number.isFinite(value)) return UserSettingsManager.DEFAULTS[name];
        return Math.max(0, Math.min(1, value));
    }


    _readDisplayMode() {
        const raw = this._read(UserSettingsManager.STORAGE_KEYS.displayMode);
        return ['auto', 'normal', 'light'].includes(raw)
            ? raw
            : UserSettingsManager.DEFAULTS.displayMode;
    }

    reload() {
        this.aiWarNotify = this._readBoolean('aiWarNotify');
        this.historicalEvent = this._readBoolean('historicalEvent');
        this.autoSave = this._readBoolean('autoSave');
        this.bgmVolume = this._readVolume('bgmVolume');
        this.seVolume = this._readVolume('seVolume');
        this.displayMode = this._readDisplayMode();
        this.difficulty = UserSettingsManager.normalizeDifficulty(this._read(UserSettingsManager.STORAGE_KEYS.difficulty));
        this.messageSpeed = UserSettingsManager.restoreMessageSpeed(this._read(UserSettingsManager.STORAGE_KEYS.messageSpeed));
        return this;
    }

    setMessageSpeed(value) {
        this.messageSpeed = UserSettingsManager.normalizeMessageSpeed(value);
        this._write(UserSettingsManager.STORAGE_KEYS.messageSpeed, this.messageSpeed);
        return this.messageSpeed;
    }

    setAiWarNotify(value) {
        this.aiWarNotify = !!value;
        this._write(UserSettingsManager.STORAGE_KEYS.aiWarNotify, this.aiWarNotify);
        return this.aiWarNotify;
    }

    setHistoricalEvent(value) {
        this.historicalEvent = !!value;
        this._write(UserSettingsManager.STORAGE_KEYS.historicalEvent, this.historicalEvent);
        if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
            window.dispatchEvent(new window.CustomEvent('user-setting-changed', {
                detail: { key: 'historicalEvent', value: this.historicalEvent }
            }));
        }
        return this.historicalEvent;
    }

    setAutoSave(value) {
        this.autoSave = !!value;
        this._write(UserSettingsManager.STORAGE_KEYS.autoSave, this.autoSave);
        return this.autoSave;
    }

    setDifficulty(value) {
        this.difficulty = UserSettingsManager.normalizeDifficulty(value);
        this._write(UserSettingsManager.STORAGE_KEYS.difficulty, this.difficulty);
        return this.difficulty;
    }

    setDisplayMode(value) {
        const normalized = ['auto', 'normal', 'light'].includes(value)
            ? value
            : UserSettingsManager.DEFAULTS.displayMode;
        this.displayMode = normalized;
        this._write(UserSettingsManager.STORAGE_KEYS.displayMode, this.displayMode);
        return this.displayMode;
    }

    setBgmVolume(value) {
        const normalized = Math.max(0, Math.min(1, Number(value)));
        this.bgmVolume = Number.isFinite(normalized) ? normalized : UserSettingsManager.DEFAULTS.bgmVolume;
        this._write(UserSettingsManager.STORAGE_KEYS.bgmVolume, this.bgmVolume);
        return this.bgmVolume;
    }

    setSeVolume(value) {
        const normalized = Math.max(0, Math.min(1, Number(value)));
        this.seVolume = Number.isFinite(normalized) ? normalized : UserSettingsManager.DEFAULTS.seVolume;
        this._write(UserSettingsManager.STORAGE_KEYS.seVolume, this.seVolume);
        return this.seVolume;
    }
}

// 自動送りの有効条件と速度選択は別責務。将来、通常プレイの自動送りを追加する際は
// isEnabled の条件だけを拡張し、確認・選択画面などの各Viewの資格判定は維持する。
window.MessageAutoAdvanceRules = Object.freeze({
    isEnabled(game) {
        return !!(game && game.isWatchMode);
    },
    getDelay(game, baseMs, eligible = true) {
        if (!eligible || !this.isEnabled(game)) return 0;
        const seconds = window.UserSettings.messageSpeed;
        return Math.round(baseMs * seconds);
    }
});

window.UserSettingsManager = UserSettingsManager;
window.UserSettings = new UserSettingsManager();
