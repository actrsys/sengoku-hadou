/**
 * constants.js
 * ゲーム内で共有する状態値・種別値を一元管理する。
 *
 * ルール:
 * - 保存データやCSVとの互換性を保つため、値そのもの（日本語/英字）は変更しない。
 * - 単一状態との比較は GameConstants、複数状態をまとめた「意味」の判定は各 Rules を使う。
 * - 同じ状態集合（例: 同盟/支配/従属、dead/unborn）を各所で配列・条件式として複製しない。
 */
window.GameConstants = Object.freeze({
    BushoStatus: Object.freeze({
        ACTIVE: 'active',
        RONIN: 'ronin',
        DEAD: 'dead',
        UNBORN: 'unborn'
    }),
    DiplomacyStatus: Object.freeze({
        NORMAL: '普通',
        FRIENDLY: '友好',
        HOSTILE: '敵対',
        ALLIANCE: '同盟',
        DOMINANT: '支配',
        SUBORDINATE: '従属',
        TRUCE: '和睦'
    })
});

/**
 * 武将・姫に共通する生死/登場状態の意味判定。
 * personOrStatus には人物オブジェクトまたは status 文字列のどちらでも渡せる。
 */
window.LifeStatusRules = Object.freeze({
    _statusOf(personOrStatus) {
        return (personOrStatus && typeof personOrStatus === 'object') ? personOrStatus.status : personOrStatus;
    },

    isDead(personOrStatus) {
        return this._statusOf(personOrStatus) === window.GameConstants.BushoStatus.DEAD;
    },

    isUnborn(personOrStatus) {
        return this._statusOf(personOrStatus) === window.GameConstants.BushoStatus.UNBORN;
    },

    // 年次同期前やシナリオ開始直後も、生年を出生判定の正本として参照する。
    // isNotBorn は派生フラグであり、未設定のままでも出生前を許可しない。
    isBornByYear(person, currentYear) {
        return !!person && Number.isFinite(Number(person.birthYear))
            && Number.isFinite(Number(currentYear))
            && Number(person.birthYear) <= Number(currentYear);
    },

    // 元服・継承・史実イベントでの早期登場に共通する出生資格。
    // 別家への予定所属や継承順位は各専門Systemが個別に判断する。
    canAppearEarly(person, currentYear) {
        return this.isUnborn(person) && this.isBornByYear(person, currentYear);
    },

    isPresent(personOrStatus) {
        const status = this._statusOf(personOrStatus);
        return status !== window.GameConstants.BushoStatus.DEAD && status !== window.GameConstants.BushoStatus.UNBORN;
    },

    isUnavailable(personOrStatus) {
        return !this.isPresent(personOrStatus);
    }
});

/**
 * 武将固有の活動状態の意味判定。
 */
window.BushoStatusRules = Object.freeze({
    isActive(bushoOrStatus) {
        const status = (bushoOrStatus && typeof bushoOrStatus === 'object') ? bushoOrStatus.status : bushoOrStatus;
        return status === window.GameConstants.BushoStatus.ACTIVE;
    },

    // 在城名簿等から受け取った武将について、所属の厳密一致と現役資格だけを判定する。
    // 所在・行動済み・諸勢力・役職などの固有条件は呼出元が管理する。
    isActiveClanMember(busho, clanId) {
        return busho.clan === clanId && this.isActive(busho);
    },

    isRonin(bushoOrStatus) {
        const status = (bushoOrStatus && typeof bushoOrStatus === 'object') ? bushoOrStatus.status : bushoOrStatus;
        return status === window.GameConstants.BushoStatus.RONIN;
    },

    isPresent(bushoOrStatus) {
        return window.LifeStatusRules.isPresent(bushoOrStatus);
    }
});

/**
 * 外交状態に関する「意味のある集合」は文字列配列を各所へ複製せず、ここから判定する。
 */
window.DiplomacyRules = Object.freeze({
    isAllianceOrVassal(status) {
        const S = window.GameConstants.DiplomacyStatus;
        return status === S.ALLIANCE || status === S.DOMINANT || status === S.SUBORDINATE;
    },

    canPassTerritory(status) {
        return this.isAllianceOrVassal(status);
    },

    isFriendly(status) {
        const S = window.GameConstants.DiplomacyStatus;
        return status === S.FRIENDLY || this.isAllianceOrVassal(status);
    },

    isPeaceful(status) {
        return this.isFriendly(status) || status === window.GameConstants.DiplomacyStatus.TRUCE;
    },

    isProtectedFromImmediateAttack(status) {
        return this.isAllianceOrVassal(status) || status === window.GameConstants.DiplomacyStatus.TRUCE;
    },

    // 現存する主家の検索と、その主家から見た第三者の外交状態。
    // 旧主家の滅亡履歴や主家自身への独立攻撃は主家の不可侵制約に含めない。
    getLivingSuzerainId(clans, clanId) {
        const id = Number(clanId);
        const own = clans.find(c => c && Number(c.id) === id)?.diplomacyValue;
        const S = window.GameConstants.DiplomacyStatus;
        // getRelationの遅延初期化を起こさず、既存の片側記録の反転規則も維持する。
        const boss = clans.find(c => c && Number(c.id) > 0 && Number(c.id) !== id && !c.isDestroyed
            && (own?.[c.id] ? own[c.id].status === S.SUBORDINATE : c.diplomacyValue?.[id]?.status === S.DOMINANT));
        return boss ? Number(boss.id) : 0;
    },

    getSuzerainRelationStatus(bossId, targetId, relationFor) {
        return bossId > 0 && Number(bossId) !== Number(targetId)
            ? relationFor(bossId, targetId)?.status : null;
    },

    isVassalRelation(status) {
        const S = window.GameConstants.DiplomacyStatus;
        return status === S.DOMINANT || status === S.SUBORDINATE;
    },

    // 自発臣従の威信差を満たす従属関係の継続月数。対象外はnull。
    getVassalageProgress(relation, subordinatePrestige, dominantPrestige) {
        const cfg = window.GameConfig.Main.Diplomacy.Vassalage;
        if (!relation || relation.status !== window.GameConstants.DiplomacyStatus.SUBORDINATE
            || !Number.isFinite(subordinatePrestige) || !Number.isFinite(dominantPrestige)
            || dominantPrestige < subordinatePrestige * cfg.PrestigeRatio) return null;
        return Number(relation.subordinateMonths || 0);
    },

    isHostile(status) {
        return status === window.GameConstants.DiplomacyStatus.HOSTILE;
    },

    // 大名家間・諸勢力の通常外交状態を求める。特殊関係の維持・解除はManagerが担当する。
    getBasicStatusForSentiment(sentiment) {
        const S = window.GameConstants.DiplomacyStatus;
        const cfg = window.GameConfig.Main.Diplomacy.BasicSentiment;
        if (sentiment >= cfg.FriendlyMin) return S.FRIENDLY;
        if (sentiment <= cfg.HostileMax) return S.HOSTILE;
        return S.NORMAL;
    },

    isBasicSentimentStatus(status) {
        const S = window.GameConstants.DiplomacyStatus;
        return status === S.NORMAL || status === S.FRIENDLY || status === S.HOSTILE;
    }
});
