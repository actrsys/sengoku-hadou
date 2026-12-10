/**
 * personnel_rules.js
 * 登用・相性・褒美など人事／調略計算を一元管理する。
 */
class PersonnelRules {
    // 同家の国主席は軍団側の commanderId が正本。派生バッジや軍団番号で検索しない。
    static findCommanderLegion(legions, busho) {
        if (!busho || !Array.isArray(legions)) return null;
        return legions.find(legion => Number(legion.clanId) === Number(busho.clan)
            && Number(legion.commanderId) === Number(busho.id)) || null;
    }

    // 死亡時継承とAI新規任命に共通する基礎適性。年齢・経験値による現在能力は参照しない。
    static getCommanderBaseAbility(candidate) {
        const cfg = GameConfig.Main.CommanderQualification;
        return candidate.baseLeadership * cfg.LeadershipWeight
            + candidate.baseIntelligence * cfg.IntelligenceWeight
            + candidate.basePolitics * cfg.PoliticsWeight
            + candidate.baseDiplomacy * cfg.DiplomacyWeight;
    }

    static meetsCommanderMinimumAbility(ability) {
        // 小数境界の浮動小数点誤差だけを除く。点数を整数化しない。
        return ability + 1e-9 >= GameConfig.Main.CommanderQualification.MinimumAbility;
    }

    // 通常のAI新規任命。死亡時継承固有の革新性・一門・功績加点は適用しない。
    static canAIAppointCommander(candidate) {
        return (candidate.achievementTotal || 0) >= GameConfig.Main.CommanderQualification.MinimumAppointmentMerit
            && this.meetsCommanderMinimumAbility(this.getCommanderBaseAbility(candidate));
    }

    // 国主の死亡時継承の適格性。
    static canSucceedCommander(incumbent, candidate, daimyo, isRelative) {
        const cfg = GameConfig.Main.CommanderQualification;
        const ability = this.getCommanderBaseAbility(candidate);
        const required = cfg.BaseRequiredScore + (daimyo?.innovation ?? cfg.NeutralInnovation) * cfg.InnovationWeight;
        const formerBonus = isRelative ? Math.min(cfg.FormerMeritMaxBonus,
            Math.max(0, incumbent.achievementTotal - cfg.FormerMeritStart) / cfg.FormerMeritPerPoint) : 0;
        const sameClan = Number(candidate.clan) === Number(incumbent.clan)
            && window.BushoStatusRules.isActive(candidate) && Number(candidate.belongKunishuId || 0) === 0;
        const successorBonus = sameClan ? Math.min(cfg.SuccessorMeritMaxBonus,
            Math.max(0, candidate.achievementTotal) / cfg.SuccessorMeritPerPoint) : 0;
        // 小数境界の浮動小数点誤差だけを除く。点数を整数化しない。
        return this.meetsCommanderMinimumAbility(ability)
            && ability + formerBonus + successorBonus + 1e-9 >= required;
    }

    // 新規・旧セーブに共通する在籍月数の既定値。0ヶ月は有効な値。
    static getClanTenureMonths(busho) {
        return busho.clanTenureMonths ?? GameConfig.Main.Merit.FullTenureMonths;
    }

    // 実際の年月送りでのみ呼ぶ。未登場者・浪人・諸勢力には大名家の在籍月を加えない。
    static advanceClanTenure(busho) {
        if (Number(busho.clan) > 0 && Number(busho.belongKunishuId || 0) === 0
            && window.BushoStatusRules.isActive(busho)) {
            busho.clanTenureMonths = this.getClanTenureMonths(busho) + 1;
        }
    }

    // 通常獲得する功績の唯一の加算窓口。所属変更による半減・相続・一時補正とは別。
    static addAchievement(busho, baseGain, isRoleMerit = false) {
        if (!(baseGain > 0)) return 0;
        const config = GameConfig.Main.Merit;
        const total = busho.achievementTotal || 0;
        const remainder = busho.achievementRemainder ?? 0;
        const tenureRate = Number(busho.clan) > 0 && Number(busho.belongKunishuId || 0) === 0
            ? config.NewMemberRate + (1 - config.NewMemberRate)
                * Math.min(this.getClanTenureMonths(busho), config.FullTenureMonths) / config.FullTenureMonths
            : 1;
        const rate = config.SuppressionScale / (config.SuppressionScale
            + Math.max(0, total + remainder - config.SuppressionStart));
        const accumulated = remainder + baseGain * tenureRate * (isRoleMerit ? rate * rate : rate);
        // 浮動小数点の境界誤差を除き、1未満も失わず次の獲得に繰り越す。
        const gain = Math.floor(accumulated + 1e-9);
        busho.achievementTotal = total + gain;
        busho.achievementRemainder = Math.max(0, accumulated - gain);
        return gain;
    }

    // 登用は自領内の浪人だけ。候補一覧と確定処理で同じ人物条件を用いる。
    static canEmployRonin(game, target) {
        if (!game || !target || !window.BushoStatusRules.isRonin(target)
            || Number(target.clan) !== 0 || Number(target.belongKunishuId || 0) > 0) return false;
        const castle = game.getCastle(target.castleId);
        return !!castle && Number(castle.ownerClan) === Number(game.playerClanId);
    }

    // 追放は通常家臣のみ。候補一覧・コマンド可否・実行確定で同じ条件を使う。
    static canBanish(game, target) {
        return !!game && !!target
            && Number(target.clan) === Number(game.playerClanId)
            && window.BushoStatusRules.isActive(target)
            && !target.isDaimyo && !target.isCastellan;
    }

    // 所属予定の未登場者を、在籍中の一門として数えない。
    // 人物関係の意味はFamilyLinker、現在の活動資格はBushoStatusRulesが正本。
    static hasActiveKinsmanInClan(game, person, clanId) {
        if (!game || !person || !Array.isArray(person.familyIds) || person.familyIds.length === 0) return false;
        const familyIds = new Set(person.familyIds);
        return game.getClanBushos(clanId).some(b =>
            b.id !== person.id && window.BushoStatusRules.isActive(b)
            && Array.isArray(b.familyIds) && b.familyIds.some(id => familyIds.has(id))
        );
    }

    // 宿敵の関係自体は人物データに残すが、登用先に「在籍している宿敵」だけが
    // 登用・引抜・浪人仕官の判断を妨げる。将来所属だけの未登場者は数えない。
    static hasActiveNemesisInClan(game, person, clanId) {
        if (!game || !person || !Array.isArray(person.nemesisIds) || person.nemesisIds.length === 0) return false;
        return person.nemesisIds.some(id => {
            const other = game.getBusho(id);
            return !!other && Number(other.clan) === Number(clanId)
                && window.BushoStatusRules.isActive(other) && Number(other.belongKunishuId || 0) <= 0;
        });
    }

    static getEmployProb(recruiter, target, recruiterClanPower, targetClanPower, game) {
        // ★追加：諸勢力に所属している武将（頭領など）は引き抜けないようにガードします！
        if ((target.belongKunishuId || 0) > 0) return 0;
        
        if (target.clan !== 0 && target.ambition > 70 && recruiterClanPower < targetClanPower * 0.7) return 0; 
        const affDiff = this.calcAffinityDiff(recruiter.affinity, target.affinity);
        let affBonus = (affDiff < 10) ? 30 : (affDiff < 25) ? 15 : (affDiff > 40) ? -10 : 0; 
        const resistance = target.clan === 0 ? target.ambition : target.loyalty * window.MainParams.Strategy.EmploymentDiff; 
        const base = recruiter.charm + affBonus;
        if (base <= 0) return 0;
        const threshold = resistance / base - 0.5;
        if (threshold >= 1.0) return 0;
        // 基礎確率が100%に達しても、後続の一門・宿敵・スキル補正を省略しない。
        let prob = threshold <= 0.0 ? 1.0 : 1.0 - threshold;
        
        // ★追加：一門の武将が自勢力にいる場合は成功率+0.2
        if (game) {
            const hasFamily = this.hasActiveKinsmanInClan(game, target, recruiter.clan);
            if (hasFamily) {
                prob += 0.2;
                prob = Math.max(0, Math.min(1.0, prob));
            }
        }

        // ★追加：宿敵が登用主の大名家にいる場合は、成功率を半分にします！
        if (this.hasActiveNemesisInClan(game, target, recruiter.clan)) {
            prob *= 0.5;
        }
        
        // ★追加：スキルマネージャーから登用の成功率ボーナスを受け取ります
        if (typeof SkillManager !== 'undefined') {
            prob += SkillManager.calcEmployProbBonus(recruiter, game);
        }
        
        // 確率が0より小さくなったり1.0（100%）を超えないように制限して返します
        return Math.max(0, Math.min(1.0, prob));
    }

    static calcAffinityDiff(a, b) {
        const aa = Number(a || 0);
        const bb = Number(b || 0);
        const diff = Math.abs(aa - bb);
        return Math.min(diff, 100 - diff);
    }

    /**
     * 人物同士の関係を、相性差を軸に義理・野望で補正して返す。
     * 専用の補助パラメータは持たず、既存の人物性格値だけを使う。
     */
    static calcRelationshipProfile(a, b) {
        const clamp100 = value => Math.max(0, Math.min(100, Number(value) || 0));
        const affinityDiff = this.calcAffinityDiff(a.affinity, b.affinity);
        const dutyA = clamp100(a.duty);
        const dutyB = clamp100(b.duty);
        const ambitionA = clamp100(a.ambition);
        const ambitionB = clamp100(b.ambition);
        const dutyMean = (dutyA + dutyB) / 2;
        const ambitionMean = (ambitionA + ambitionB) / 2;
        const dutyGap = Math.abs(dutyA - dutyB);
        const ambitionGap = Math.abs(ambitionA - ambitionB);

        // 相性差が主軸。義理が高い者同士は多少の不一致を仕事上は飲み込み、
        // 野望が強い者同士は競争心が摩擦になりやすい。価値観の差も小さく加味する。
        let compatibilityScore = 100
            - affinityDiff * 1.35
            - dutyGap * 0.10
            - ambitionGap * 0.08
            + (dutyMean - 50) * 0.16
            - (ambitionMean - 50) * 0.12;
        compatibilityScore = Math.max(0, Math.min(100, compatibilityScore));

        // 「仲が良い」と「実際に話す」は分ける。義理は職務上の接触を増やし、
        // 野望は不要な接触を避ける方向へ働く。
        let contactScore = 72
            - affinityDiff * 1.05
            + dutyA * 0.18
            - ambitionA * 0.12
            + dutyB * 0.06
            - ambitionB * 0.04;
        contactScore = Math.max(0, Math.min(100, contactScore));

        return {
            affinityDiff,
            dutyMean,
            ambitionMean,
            dutyGap,
            ambitionGap,
            compatibilityScore: Math.round(compatibilityScore),
            contactScore: Math.round(contactScore)
        };
    }

    /**
     * 他者評価で聞き手が対象をどれだけ悲観的に評するかを返す。
     * 相性差は1につき1を基礎に、革新差と聞き手の野望で悪化する。
     * 一方、主君への忠誠・義理・主君との相性が高いほど私情を抑える。
     */
    static calcOtherAssessmentBias(interviewer, target, daimyo = null, observedTargetLoyalty = null) {
        const cfg = window.MainParams.Interview.OtherAssessmentBias;
        const clamp100 = value => Math.max(0, Math.min(100, Number(value) || 0));
        const affinityDiff = this.calcAffinityDiff(interviewer && interviewer.affinity, target && target.affinity);
        const innovationDiff = Math.abs(clamp100(interviewer && interviewer.innovation) - clamp100(target && target.innovation));
        const ambition = clamp100(interviewer && interviewer.ambition);
        const loyalty = clamp100(interviewer && interviewer.loyalty);
        const duty = clamp100(interviewer && interviewer.duty);
        const lordAffinityDiff = daimyo ? this.calcAffinityDiff(interviewer && interviewer.affinity, daimyo.affinity) : 25;
        const lordInnovationDiff = daimyo
            ? Math.abs(clamp100(interviewer && interviewer.innovation) - clamp100(daimyo.innovation))
            : 25;
        const lordAffinityScore = Math.max(0, 100 - lordAffinityDiff * 2);

        // 相手を悪く言う偏り。相性・思想差・野望で強まり、主君への忠誠・義理・主君との相性で抑える。
        const rawBias = affinityDiff * cfg.AffinityWeight
            + innovationDiff * cfg.InnovationWeight
            + Math.max(0, ambition - 50) * cfg.AmbitionWeight;
        const restraint = Math.max(0, Math.min(1,
            (loyalty * cfg.LoyaltyRestraintWeight
                + duty * cfg.DutyRestraintWeight
                + lordAffinityScore * cfg.LordAffinityRestraintWeight) / 100
        ));
        const loyaltyPenalty = Math.max(0, Math.min(
            Number(cfg.MaxLoyaltyPenalty),
            Math.round(rawBias * (1 - restraint * cfg.RestraintStrength))
        ));

        // 逆方向の「庇護」は固定忠誠値ではなく階段状の点数で扱う。
        // 自分も不満、義理が低い、主君と相性/思想が遠い、対象とは近く、対象も不満そう――が重なるほど強くなる。
        // observedTargetLoyalty は聞き手が見抜けた/見せられた忠誠だけを渡し、神視点の実忠誠を漏らさない。
        const bandSeverity = value => {
            if (typeof LoyaltyInsightRules !== 'undefined') {
                return LoyaltyInsightRules.getBandSeverity(LoyaltyInsightRules.getBand(value));
            }
            const v = clamp100(value);
            if (v >= 85) return 0;
            if (v >= 75) return 1;
            if (v >= 60) return 2;
            if (v >= 40) return 3;
            if (v >= 25) return 4;
            return 5;
        };
        const tier = (value, limits) => limits.reduce((points, limit) => points + (value >= limit ? 1 : 0), 0);
        const inverseTier = (value, limits) => limits.reduce((points, limit) => points + (value <= limit ? 1 : 0), 0);

        const ownUnrest = bandSeverity(loyalty);
        const targetSeenLoyalty = observedTargetLoyalty === null || observedTargetLoyalty === undefined
            ? 100
            : clamp100(observedTargetLoyalty);
        const targetUnrest = bandSeverity(targetSeenLoyalty);
        const lowDuty = inverseTier(duty, [70, 50, 30]);
        const lordMismatch = tier(lordAffinityDiff, [15, 30, 45]) + tier(lordInnovationDiff, [20, 40, 60]);
        const targetCloseness = inverseTier(affinityDiff, [24, 12, 6]) + inverseTier(innovationDiff, [24, 12]);
        const protectionScore = Math.min(3, ownUnrest)
            + lowDuty
            + lordMismatch
            + targetCloseness
            + Math.min(2, targetUnrest);
        const protectionEligible = ownUnrest >= 1
            && lowDuty >= 1
            && lordMismatch >= 2
            && targetCloseness >= 2
            && targetUnrest >= 1;
        let protectionShift = 0;
        if (protectionEligible) {
            if (protectionScore >= Number(cfg.ProtectionStep2Min)) protectionShift = 2;
            else if (protectionScore >= Number(cfg.ProtectionStep1Min)) protectionShift = 1;
        }

        return {
            affinityDiff,
            innovationDiff,
            ambition,
            loyalty,
            duty,
            lordAffinityDiff,
            lordInnovationDiff,
            lordAffinityScore,
            rawBias,
            restraint,
            loyaltyPenalty,
            protectionScore,
            protectionShift
        };
    }

    static calcRelationshipDistance(a, b) {
        return 100 - this.calcRelationshipProfile(a, b).compatibilityScore;
    }

    static calcRewardEffect(daimyo, target) {
        const S = window.MainParams.Strategy;
        const dist = this.calcRelationshipDistance(daimyo, target);
        let penalty = dist * S.RewardDistancePenalty;
        let baseIncrease = S.RewardBaseEffect;
        let actualIncrease = baseIncrease - penalty;
        if (actualIncrease < 0) actualIncrease = 0;
        return Math.floor(actualIncrease);
    }

    static applyRewardEffect(busho, daimyo, game) { // ★修正：お金の引数を消しました
        // 1. 忠誠度のアップ（1〜3）
        const loyaltyUp = Math.floor(Math.random() * 3) + 1;
        busho.loyalty = Math.min(100, busho.loyalty + loyaltyUp);

        // 2. 承認欲求のダウン
        // まず、大名との相性などから「効果のベース（effect）」を計算します
        const effect = this.calcRewardEffect(daimyo, busho);
        // そのベースを使って、実際にどれくらい下げるか（-effect * 2 - 5）を計算して適用します
        if (game && game.factionSystem && typeof game.factionSystem.updateRecognition === 'function') {
            game.factionSystem.updateRecognition(busho, -effect * 2 - 5);
        }

        // 画面にお知らせ（ログなど）を出すために、上がった忠誠度の数字を返してあげます
        return loyaltyUp;
    }

    /** 月初の武将個人メンテナンス。面談印・宿敵タイマー・諸勢力武将経験値を更新する。 */
    static processMonthlyBushoMaintenance(busho, game) {
        if (!window.BushoStatusRules.isActive(busho) && !window.BushoStatusRules.isRonin(busho)) return;
        busho.isInterviewed = false;
        // 浪人は城ごとの月次給金・役職処理の対象外なので、ここで前月の行動済みを解除する。
        // 通常家臣は従来どおり applyMonthlyRoleProgress() が解除する。
        if (window.BushoStatusRules.isRonin(busho)) busho.isActionDone = false;

        if (busho.nemesisList && busho.nemesisList.length > 0) {
            busho.nemesisList = busho.nemesisList.filter(nemesis => {
                nemesis.count -= 1;
                return nemesis.count > 0;
            });
            busho.nemesisIds = busho.nemesisList.map(n => n.id);
        }

        if (window.BushoStatusRules.isActive(busho) && (busho.belongKunishuId || 0) > 0) {
            const kunishu = game.kunishuSystem ? game.kunishuSystem.getKunishu(busho.belongKunishuId) : null;
            if (!kunishu) return;
            const isLeader = (busho.id === kunishu.leaderId);
            const addExp = max => Math.floor(Math.random() * max);
            if (isLeader) {
                busho.expLeadership = (busho.expLeadership || 0) + addExp(3) + 1;
                busho.expStrength = (busho.expStrength || 0) + addExp(3) + 1;
                busho.expPolitics = (busho.expPolitics || 0) + addExp(3) + 1;
                busho.expDiplomacy = (busho.expDiplomacy || 0) + addExp(3) + 1;
                busho.expIntelligence = (busho.expIntelligence || 0) + addExp(3) + 1;
            } else {
                busho.expLeadership = (busho.expLeadership || 0) + addExp(3);
                busho.expStrength = (busho.expStrength || 0) + addExp(3);
                busho.expPolitics = (busho.expPolitics || 0) + addExp(3);
                busho.expDiplomacy = (busho.expDiplomacy || 0) + addExp(3);
                busho.expIntelligence = (busho.expIntelligence || 0) + addExp(3);
            }
        }
    }

    /** 月初の役職功績・経験値と、給金不足時の忠誠低下を適用する。 */
    static applyMonthlyRoleProgress(busho, isGoldShort) {
        busho.isActionDone = false;
        const roleMerit = (busho.isCastellan ? 5 : busho.isGunshi ? 3 : 0)
            + (busho.isDaimyo || busho.isCommander ? 2 : 0);
        this.addAchievement(busho, roleMerit, true);

        if (busho.isCastellan) {
            busho.expStrength = (busho.expStrength || 0) + 1;
            busho.expPolitics = (busho.expPolitics || 0) + GameConfig.Main.PoliticsExperience.CastellanMonthly;
        }
        if (busho.isDaimyo || busho.isCommander) {
            busho.expLeadership = (busho.expLeadership || 0) + 2;
            busho.expDiplomacy = (busho.expDiplomacy || 0) + 3;
            busho.expIntelligence = (busho.expIntelligence || 0) + 2;
        }
        if (busho.isGunshi) {
            busho.expLeadership = (busho.expLeadership || 0) + 2;
            busho.expIntelligence = (busho.expIntelligence || 0) + 5;
            busho.expPolitics = (busho.expPolitics || 0) + GameConfig.Main.PoliticsExperience.GunshiMonthly;
            busho.expDiplomacy = (busho.expDiplomacy || 0) + 3;
        }
        if (!busho.isDaimyo && isGoldShort) {
            busho.loyalty = Math.max(0, busho.loyalty - 1);
        }
    }

    static calcEmploymentSuccess(recruiter, target, recruiterClanPower, targetClanPower, game) {
        const prob = this.getEmployProb(recruiter, target, recruiterClanPower, targetClanPower, game);
        return Math.random() < prob;
    }

    /**
     * 通常浪人登用に成功した後の共通確定処理（プレイヤーとAI共用）。
     * 所属と旧派閥の破棄はAffiliationSystem、再選出はFactionSystemに委譲する。
     * 同じ命令の功績・承認欲求を確定するまで、途中の派閥再編だけを保留する。
     * 行動済み・履歴・UI・成否判定はそれぞれの命令実行元が管理する。
     */
    static applyEmploymentSuccess(game, recruiter, target, receivingClanId, receivingCastleId) {
        game.affiliationSystem.joinClan(target, receivingClanId, receivingCastleId, null, false, {
            deferFactionUpdate: true, deferUI: true
        });
        const maxStat = Math.max(target.strength, target.intelligence, target.leadership, target.charm, target.diplomacy);
        this.addAchievement(recruiter, Math.floor(maxStat * 0.3));
        game.factionSystem.updateRecognition(recruiter, 20);
        game.factionSystem.updateFactions(receivingClanId);
    }
}

window.PersonnelRules = PersonnelRules;
