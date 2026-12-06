/**
 * game_math.js
 * ゲーム全体で使う純粋な数値ユーティリティ。
 * UI・ゲーム状態・DOMには依存しない。
 */
class GameMath {
    static seededRandom(seed) { let x = Math.sin(seed++) * 10000; return x - Math.floor(x); }

    // 兵士が合流する場面で使う共通の加重平均（整数切捨て）。
    // 受入人数の上限、士気・訓練度の下限、未設定値の扱いは各専門Systemが決める。
    static weightedAverageFloor(existingValue, existingCount, incomingValue, incomingCount) {
        return Math.floor((existingValue * existingCount + incomingValue * incomingCount) / (existingCount + incomingCount));
    }

    // 数値が最大の要素を一度の走査で選ぶ。同点では元の順序を優先する。
    static maxBy(items, score) {
        if (items.length === 0) return undefined;
        let best = items[0];
        let bestScore = score(best);
        for (let i = 1; i < items.length; i++) {
            const value = score(items[i]);
            if (value > bestScore) {
                best = items[i];
                bestScore = value;
            }
        }
        return best;
    }

    // 攻撃候補・外交計画の戦略的な戦力見積もりで使う共通の智謀誤差幅。
    // 乱数消費と適用対象は呼出元が管理し、迎撃・武将評価の別式と混同しない。
    static calcStrategicEstimateErrorRange(intelligence) {
        return Math.min(0.3, Math.max(0, (100 - intelligence) / 100 * 0.3));
    }

    // AIの内政状態・武将評価・調略対象の見積もりに共通する50〜95の誤差曲線。
    // 最大誤差の違い（20% / 30%）と乱数の適用は各判断の仕様として呼出元に残す。
    static calcOfficerEstimateErrorRange(intelligence, maximumError) {
        if (intelligence <= 50) return maximumError;
        if (intelligence >= 95) return 0;
        return maximumError * (95 - intelligence) / 45;
    }

    // 上級の誤差幅を正本とし、他家AIだけ難易度の追加誤差を一度適用する。
    // null は大名家とID体系が異なる独立諸勢力。0（中立）や不明な所属は補正しない。
    // 設定・所属・乱数は呼出元が渡す。自家と上級は元の値をそのまま返す。
    static applyAIEstimateDifficulty(baseError, actorClanId, playerClanId, difficulty, modifiers) {
        if (actorClanId !== null && (!(Number(actorClanId) > 0) || Number(actorClanId) === Number(playerClanId))) return baseError;
        const extra = modifiers?.[difficulty]?.estimateExtraError;
        return extra > 0 ? Math.min(1, baseError + extra) : baseError;
    }

    // 年内に一度以上発生する確率を、独立した12か月の月率へ換算する。
    static annualChanceToMonthly(annualChance) {
        return 1 - Math.pow(1 - annualChance, 1 / 12);
    }

    // 見積もりの対称誤差倍率。抽選の有無・回数・順序は各判断側で決める。
    static calcEstimateErrorRate(randomValue, errorRange) {
        return 1.0 + (randomValue - 0.5) * 2 * errorRange;
    }

    static applyVariance(val, fluctuation) {
        if (!fluctuation || fluctuation === 0) return Math.floor(val);
        const min = 1.0 - fluctuation; const max = 1.0 + fluctuation;
        const rate = min + Math.random() * (max - min);
        return Math.floor(val * rate);
    }
}

window.GameMath = GameMath;
