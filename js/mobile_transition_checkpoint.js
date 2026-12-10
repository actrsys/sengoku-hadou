/** Shared persistence for the short mobile list-to-detail crash diagnostic. */
const MobileTransitionCheckpoint = {
    key: 'sengoku_mobile_transition_checkpoint_v1',

    read() {
        try { return localStorage.getItem(this.key); } catch (_) { return null; }
    },

    // 回収時だけJSONを解釈する。正規記録に必須の処理名がない値も破損値として扱う。
    // 旧版の省略可能な項目は要求せず、解放は同じ保存値に限る既存窓口に委ねる。
    readSnapshot() {
        const raw = this.read();
        if (!raw) return null;
        try {
            const data = JSON.parse(raw);
            if (data && typeof data.phase === 'string' && data.phase.trim()) return { raw, data };
        } catch (_) {}
        this.clear(raw);
        return null;
    },

    write(data) {
        try {
            const raw = JSON.stringify(data);
            localStorage.setItem(this.key, raw);
            return raw;
        } catch (_) { return null; }
    },

    // Both recovery paths use the same retention period. Session diagnostics are
    // not removed here; only an expired persistent snapshot may be cleared.
    expireIfStale(data, persistentRaw = null) {
        if (!(data.time && Date.now() - data.time > 2 * 60 * 60 * 1000)) return false;
        if (persistentRaw) this.clear(persistentRaw);
        return true;
    },

    clear(raw) {
        // A previously displayed or completed checkpoint must not remove a newer record.
        if (!raw) return;
        try {
            if (this.read() === raw) localStorage.removeItem(this.key);
        } catch (_) {}
    }
};
