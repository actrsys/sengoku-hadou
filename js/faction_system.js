/**
 * faction_system.js
 * 派閥・承認欲求・下野システム
 * 修正: 城主最適化(optimizeCastellans)をgame.jsからお引っ越し
 */

class FactionSystem {
    constructor(game) {
        this.game = game;
    }

    /**
     * 承認欲求の更新 (行動時など)
     * @param {Busho} busho 
     * @param {number} baseAmount 基本変動量 (プラスは不満蓄積、マイナスは恩義/解消)
     */
    updateRecognition(busho, baseAmount) {
        if (!busho || window.BushoStatusRules.isRonin(busho) || window.LifeStatusRules.isDead(busho) || busho.isDaimyo) return;
        
        // パラメータ取得
        const F = window.WarParams.Faction;
        const baseFactor = F.AffinityFactorBase;
        const divisor = F.AffinityDivisor;
        
        // 大名との相性による補正
        const daimyo = this.game.getClanDaimyo(busho.clan);
        let factor = 1.0;
        
        if (daimyo) {
            const diff = PersonnelRules.calcAffinityDiff(busho.affinity, daimyo.affinity);
            
            if (baseAmount > 0) {
                // 不満が溜まる場合（プラス変動）
                factor = baseFactor + (diff / divisor); 
            } 
            else {
                // 恩義を感じる場合（マイナス変動）
                factor = baseFactor + ((50 - diff) / divisor);
            }
        }

        let change = Math.floor(baseAmount * factor);

        // ★追加：忠誠度が95以上なら、不満（プラスの承認欲求）の溜まり方を半分にします！
        if (busho.loyalty >= 95 && change > 0) {
            change = Math.floor(change / 2);
        }

        // 設定値から最大値と最小値を取得します（なければ-100と100を予備として使用）
        const minRec = F.MinRecognition;
        const maxRec = F.MaxRecognition;

        busho.recognitionNeed = Math.max(minRec, Math.min(maxRec, busho.recognitionNeed + change));
    }

    /**
     * 月初の派閥所属恩恵。大名と同じ派閥の家臣へ忠誠上昇・承認欲求減衰を適用する。
     */
    applyStartMonthSameFactionEffects() {
        const F = window.WarParams.Faction;
        const minRec = F.MinRecognition;
        const decayRec = F.SameFactionRecognitionDecay;
        const boostLoy = F.SameFactionLoyaltyBoost;

        this.game.clans.forEach(clan => {
            if (clan.id === 0 || clan.isDestroyed) return;
            const daimyo = this.game.getBusho(clan.leaderId);
            if (!daimyo || daimyo.factionId <= 0) return;

            this.game.getClanCastles(clan.id).forEach(castle => {
                this.game.getCastleBushos(castle.id).forEach(busho => {
                    if (!window.BushoStatusRules.isActive(busho) || Number(busho.clan) !== Number(clan.id) || busho.factionId !== daimyo.factionId) return;
                    busho.loyalty = Math.min(100, busho.loyalty + boostLoy);
                    busho.recognitionNeed = Math.max(minRec, (busho.recognitionNeed || 0) - decayRec);
                });
            });
        });
    }

    /**
     * 承認欲求から月末の忠誠変動量を求める。
     * 正負を対称に扱い、閾値未満では忠誠を動かさない。
     */
    static calcRecognitionLoyaltyChange(recognitionNeed, threshold) {
        const need = Number(recognitionNeed) || 0;
        const step = Math.max(1, Number(threshold) || 1);
        const levels = Math.floor(Math.abs(need) / step);
        if (levels <= 0) return 0;
        return need > 0 ? -levels : levels;
    }

    /**
     * 月末処理: 忠誠度変動と承認欲求の自然減衰
     */
    processEndMonth() {
        const F = window.WarParams.Faction;
        const threshold = F.LoyaltyChangeThreshold;
        const decay = F.NaturalDecay;

        this.game.bushos.forEach(b => {
            if (!window.BushoStatusRules.isActive(b) && !window.BushoStatusRules.isRonin(b)) return;
            if (b.clan === 0) return;

            // 1. 承認欲求による忠誠度変化
            if (!b.isDaimyo) {
                // 設定された閾値ごとに、マイナス側は忠誠+1、プラス側は忠誠-1。閾値未満は0で、正負を対称に扱う。
                const loyaltyChange = FactionSystem.calcRecognitionLoyaltyChange(b.recognitionNeed, threshold);
                if (loyaltyChange !== 0) {
                    b.loyalty = Math.max(0, Math.min(100, b.loyalty + loyaltyChange));
                }

                // 2. 承認欲求の自然減衰 (0に近づく)
                if (b.recognitionNeed > 0) {
                    b.recognitionNeed = Math.max(0, b.recognitionNeed - decay);
                } else if (b.recognitionNeed < 0) {
                    // ★変更：恩義（マイナスの承認欲求）が消えるペースを半分（5ずつ）にして長持ちさせます！
                    const minusDecay = Math.max(1, Math.floor(decay / 2));
                    b.recognitionNeed = Math.min(0, b.recognitionNeed + minusDecay);
                }
            }
        });
    }

    /**
     * 月初処理: 下野判定と派閥形成
     */
    async processStartMonth() {
        // 出奔会話待機中にロードされた場合、旧ゲームの下野・派閥再編を継続しない。
        const turnManager = this.game && this.game.turnManager;
        const generation = turnManager && typeof turnManager.captureTurnFlowGeneration === 'function'
            ? turnManager.captureTurnFlowGeneration() : null;
        const expectedYear = this.game.year;
        const expectedMonth = this.game.month;
        const isCurrentFlow = () => this.game.year === expectedYear
            && this.game.month === expectedMonth
            && (generation === null || !turnManager
                || typeof turnManager.isTurnFlowGenerationCurrent !== 'function'
                || turnManager.isTurnFlowGenerationCurrent(generation));
        const F = window.WarParams.Faction;
        const roninThreshold = F.RoninLoyaltyThreshold;
        const roninChanceBase = F.RoninChanceBase;
        
        const roninMultiplier = F.RoninChanceMultiplier;

        // 1. 下野判定
        const roninCandidates = this.game.bushos.filter(b => 
            window.BushoStatusRules.isActive(b) && 
            b.clan !== 0 && 
            !b.isDaimyo && 
            !b.isCastellan && 
            b.loyalty <= roninThreshold
        );

        // ★修正：forEach をやめて、順番待ちができる for...of に変えます！
        for (const b of roninCandidates) {
            if (!isCurrentFlow()) return;
            // ★基本の計算結果に、先ほど一番上で作った倍率（roninMultiplier）を掛け算します
            let chance = (roninChanceBase - (b.loyalty * 0.01)) * roninMultiplier;
            
            // ★ここから書き足し：大名と一門なら下野しにくくする魔法！
            // まずは自分の仕えている大名（殿様）を探します
            const daimyo = this.game.getClanDaimyo(b.clan);
            if (daimyo) {
                // 自分と大名の家族ID(familyIds)に共通のものがあるか調べます
                const isFamily = b.familyIds.some(id => daimyo.familyIds.includes(id));
                if (isFamily) {
                    chance = chance * 0.7; // 一門なら、下野する確率を70％に減らします！
                }
            }
            // ★書き足しここまで！

            if (Math.random() < chance) {
                await this.executeRonin(b);
                if (!isCurrentFlow()) return;
            }
        }

        if (!isCurrentFlow()) return;
        // 2. 派閥形成・更新
        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic('month_start:faction:rebuild_start');
        }
        this.updateFactions();
        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic('month_start:faction:rebuild_done');
        }
    }

    async executeRonin(busho) { // ★ async を追加します！
        const clan = this.game.getClan(busho.clan);
        const clanName = clan ? clan.name : "当家";
        
        // 月初の下野候補を全員確定してから processStartMonth() が全国派閥を再編する。
        // 各武将の脱退ごとに個別再編すると途中名簿で同じ選出を繰り返す。
        this.game.affiliationSystem.becomeRonin(busho, 'desertion', { deferFactionUpdate: true });

        if (clan && clan.id === this.game.playerClanId) {
            const message = `${busho.name}は${clanName}に愛想を尽かし、下野しました。`;
            this.game.ui.log(`【出奔】${message}`, { clanIds: [clan.id], category: 'personnel', inferCurrentTurn: false });
            // 月初カットインではなく、他の通常通知と同じ共通ダイアログをそのまま使います。
            await this.game.ui.showDialogAsync(message);
        }
    }

    /**
     * 派閥の更新ロジック (改修版)
     */
    updateFactions(targetClanId = null) {
        const F = window.WarParams.Faction;
        const achieveLeader = F.AchievementLeader;
        
        const battleBonus = F.BattleHistoryOverlapBonus;
        const stayBonusTrigger = F.SolidarityStayTrigger; 
        const stayBonusBase = F.SolidarityStayBase;
        const stayBonusDiv = F.SolidarityStayDiv;
        const joinThreshold = F.JoinThreshold;

        // ★高速化：死亡などで1勢力だけ変化した時は、その勢力だけ再編できます。
        const targetId = (targetClanId === null || targetClanId === undefined) ? null : Number(targetClanId);
        const clans = targetId === null
            ? this.game.clans
            : this.game.clans.filter(c => Number(c.id) === targetId);

        // 全国再編は全武将を一度だけ走査し、個別再編は既存の所属索引で対象家に限定する。
        // 活動状態は索引に固定せず、再編時の現役資格と元の武将順序を維持する。
        const membersByClan = new Map();
        const sourceMembers = targetId === null ? this.game.bushos : this.game.getClanBushos(targetId);
        for (const b of sourceMembers) {
            if (!window.BushoStatusRules.isActive(b) || Number(b.clan) === 0) continue;
            const cid = Number(b.clan);
            if (!membersByClan.has(cid)) membersByClan.set(cid, []);
            membersByClan.get(cid).push(b);
        }
        
        clans.forEach(clan => {
            if (Number(clan.id) === 0) return;

            const members = membersByClan.get(Number(clan.id)) || [];
            
            // ★高速化：前派閥主を武将ごとにmembers.findするのをやめます。
            const previousLeaderByFaction = new Map();
            members.forEach(m => {
                if (m.factionId > 0 && m.isFactionLeader && !previousLeaderByFaction.has(m.factionId)) previousLeaderByFaction.set(m.factionId, m.id);
            });
            members.forEach(b => {
                b.previousLeaderId = b.factionId > 0 ? (previousLeaderByFaction.get(b.factionId) || 0) : 0;
            });

            // 既存の派閥IDとリーダーフラグをクリア (再編)
            members.forEach(b => {
                b.factionId = 0;
                b.isFactionLeader = false;
                // ★ここに追加：派閥が解散したら、方針と思想も「無所属」に戻します！
                b.factionSeikaku = "無所属";
                b.factionHoshin = "無所属";
                b.factionName = "";
                b.factionYomi = "";
            });

            // リーダー候補選出
            // 条件: 功績500以上 かつ 方針がhermit(隠遁者)ではない かつ 隠居ではない
            // 同じ武将の派閥功績補正は候補判定と多数の得点比較で不変なので、この再編1回だけ再利用します。
            const factionAchievementBonusCache = new WeakMap();
            const getFactionAchievementBonus = (b) => {
                if (typeof SkillManager === 'undefined') return 0;
                if (!factionAchievementBonusCache.has(b)) {
                    factionAchievementBonusCache.set(b, SkillManager.calcFactionAchievementBonus(b, this.game));
                }
                return Number(factionAchievementBonusCache.get(b)) || 0;
            };
            const candidates = members.filter(b => {
                let ach = b.achievementTotal || 0;
                ach += getFactionAchievementBonus(b);
                return !b.isDaimyo && 
                       !b.isRetired && 
                       ach >= achieveLeader && 
                       b.personality !== 'hermit';
            });

            // 資格を満たす武将が2名以上いない場合は派閥なし
            if (candidates.length < 2) return;

            // 最大派閥数の動的決定
            let maxFactions = 2;
            if (members.length >= 10) maxFactions = 3;
            if (members.length >= 15) maxFactions = 4;
            if (members.length >= 20) maxFactions = 5;

            // ★高速化：同じ候補リスト・履歴を得点計算のたびに作り直さないための小さなキャッシュです。
            const leaderGroupMetaCache = new WeakMap();
            const battleSetCache = new WeakMap();
            const familySetCache = new WeakMap();
            const voterBestStatCache = new WeakMap();
            const pairInvariantCache = new WeakMap();
            const getLeaderGroupMeta = (availableLeaders) => {
                let meta = leaderGroupMetaCache.get(availableLeaders);
                if (meta) return meta;
                const maxByStat = { leadership: 0, strength: 0, politics: 0, diplomacy: 0, intelligence: 0 };
                const idSet = new Set();
                availableLeaders.forEach(l => {
                    idSet.add(l.id);
                    for (const key of Object.keys(maxByStat)) {
                        const v = Number(l[key]) || 0;
                        if (v > maxByStat[key]) maxByStat[key] = v;
                    }
                });
                meta = { maxByStat, idSet };
                leaderGroupMetaCache.set(availableLeaders, meta);
                return meta;
            };
            const getBattleSet = (b) => {
                let set = battleSetCache.get(b);
                if (!set) { set = new Set(b.battleHistory || []); battleSetCache.set(b, set); }
                return set;
            };
            const getFamilySet = (b) => {
                let set = familySetCache.get(b);
                if (!set) { set = new Set(b.familyIds || []); familySetCache.set(b, set); }
                return set;
            };

            // 点数計算ルールを「共通の道具（calcScore）」としてまとめました
            const calcScore = (voter, leader, availableLeaders) => {
                let bestStatKey = voterBestStatCache.get(voter);
                if (!bestStatKey) {
                    const stats = [
                        { key: 'leadership', val: Number(voter.leadership) || 0 },
                        { key: 'strength', val: Number(voter.strength) || 0 },
                        { key: 'politics', val: Number(voter.politics) || 0 },
                        { key: 'diplomacy', val: Number(voter.diplomacy) || 0 },
                        { key: 'intelligence', val: Number(voter.intelligence) || 0 }
                    ];
                    bestStatKey = stats.reduce((max, stat) => stat.val > max.val ? stat : max, stats[0]).key;
                    voterBestStatCache.set(voter, bestStatKey);
                }

                const leaderGroupMeta = getLeaderGroupMeta(availableLeaders);
                const maxLeaderStatVal = leaderGroupMeta.maxByStat[bestStatKey];

                // 相性・思想差・戦歴/在城重複・一門などは同じ voter×leader なら
                // モック選挙と正式加入判定をまたいでも不変。高価な履歴二重走査を1組1回へ抑えます。
                let voterPairs = pairInvariantCache.get(voter);
                if (!voterPairs) {
                    voterPairs = new WeakMap();
                    pairInvariantCache.set(voter, voterPairs);
                }
                let pair = voterPairs.get(leader);
                if (!pair) {
                    const affDiff = PersonnelRules.calcAffinityDiff(voter.affinity, leader.affinity);
                    const innoDiff = Math.abs(voter.innovation - leader.innovation);

                    let solidarityBonus = 0;
                    const leaderBattleSet = getBattleSet(leader);
                    let battleOverlap = 0;
                    (voter.battleHistory || []).forEach(h => { if (leaderBattleSet.has(h)) battleOverlap++; });
                    solidarityBonus += battleOverlap * battleBonus;

                    let totalOverlapMonths = 0;
                    voter.stayHistory.forEach(bHist => {
                        leader.stayHistory.forEach(lHist => {
                            if (bHist.castleId === lHist.castleId) {
                                const start = Math.max(bHist.start, lHist.start);
                                const end = Math.min(bHist.end, lHist.end);
                                if (end > start) totalOverlapMonths += (end - start);
                            }
                        });
                    });
                    if (totalOverlapMonths >= stayBonusTrigger) {
                        solidarityBonus += Math.floor((totalOverlapMonths - stayBonusBase) / stayBonusDiv);
                    }
                    const correction = Math.max(0, 1.0 - (affDiff / 50.0));
                    const finalBonus = solidarityBonus * correction;
                    const charmBonus = Math.floor((50 - (Number(leader.charm) || 0)) * 0.1);
                    let leaderAchievement = Number(leader.achievementTotal) || 0;
                    leaderAchievement += getFactionAchievementBonus(leader);
                    const merit = Math.max(0, leaderAchievement - 500);
                    const achievementBonus = Math.floor(Math.cbrt(merit) * 1.85);
                    const personalityBonus = voter.personality && leader.personality && voter.personality === leader.personality ? 5 : 0;
                    const leaderFamilySet = getFamilySet(leader);
                    const isFamily = voter.familyIds && leader.familyIds && voter.familyIds.some(fId => leaderFamilySet.has(fId));
                    const familyPenalty = isFamily ? 0 : 5;
                    pair = { affDiff, innoDiff, finalBonus, charmBonus, achievementBonus, personalityBonus, familyPenalty };
                    voterPairs.set(leader, pair);
                }

                const { affDiff, innoDiff, finalBonus, charmBonus, achievementBonus, personalityBonus, familyPenalty } = pair;
                let abilityBonus = 0;
                const leaderStatVal = Number(leader[bestStatKey]) || 0;
                const myStatVal = Number(voter[bestStatKey]) || 0;

                if (leaderStatVal > myStatVal && leaderStatVal === maxLeaderStatVal) {
                    abilityBonus = Math.min(10, Math.floor(leaderStatVal * 0.15));
                }
                
                // ★追加：前回の派閥リーダーに関するボーナスとペナルティ
                let stayFactionBonus = 0;
                let factionChangePenalty = 0;

                // 自分の前のリーダーが今回も候補（availableLeaders）にいるか確認します
                const isPrevLeaderAvailable = leaderGroupMeta.idSet.has(voter.previousLeaderId);

                if (voter.previousLeaderId > 0) {
                    if (voter.previousLeaderId === leader.id) {
                        // 同じリーダーなら留まりやすいようにボーナス（点数を下げます）
                        stayFactionBonus = 5; 
                    } else if (isPrevLeaderAvailable) {
                        // 前のリーダーが健在なのに、違う派閥に移ろうとする場合はペナルティ（点数を上げます）
                        factionChangePenalty = 5;
                    }
                }

                //基準となる持ち点を「35」点に設定しました。
                return ((affDiff * 0.5) + (innoDiff * 0.25) + 35) - finalBonus - abilityBonus + charmBonus - achievementBonus - personalityBonus - stayFactionBonus + factionChangePenalty + familyPenalty;
            };

            // 派閥に入れる処理の共通ルール
            const evaluateJoin = (evaluatingBushos, availableLeaders) => {
                evaluatingBushos.forEach(b => {
                    let bestLeader = null;
                    let minScore = 999;

                    availableLeaders.forEach(leader => {
                        const score = calcScore(b, leader, availableLeaders);
                        if (score < joinThreshold && score < minScore) {
                            minScore = score;
                            bestLeader = leader;
                        }
                    });

                    if (bestLeader) {
                        b.factionId = bestLeader.factionId;
                    }
                });
            };

            // ==============================================
            // 事前アンケート（モック選挙）で人気を測る！
            // ==============================================
            const supportCounts = new Map();
            candidates.forEach(c => supportCounts.set(c, 0));

            const voters = members.filter(b => !b.isDaimyo);
            
            voters.forEach(voter => {
                let bestCandidate = null;
                let minScore = 999;

                candidates.forEach(candidate => {
                    if (voter === candidate) return; 
                    const score = calcScore(voter, candidate, candidates);
                    if (score < joinThreshold && score < minScore) {
                        minScore = score;
                        bestCandidate = candidate;
                    }
                });

                if (bestCandidate) {
                    supportCounts.set(bestCandidate, supportCounts.get(bestCandidate) + 1);
                }
            });

            // 「支持者が1人でもいる（派閥ができそう）」な候補者をピックアップします！
            let potentialLeaders = candidates.filter(c => supportCounts.get(c) > 0);

            // 「派閥ができそうな人」が最大枠をオーバーしてしまった場合だけ、人気投票で削ります！
            if (potentialLeaders.length > maxFactions) {
                potentialLeaders.sort((a, b) => {
                    const supportDiff = supportCounts.get(b) - supportCounts.get(a);
                    if (supportDiff !== 0) {
                        return supportDiff; // 支持者が多い順
                    }
                    return b.achievementTotal - a.achievementTotal; // 同点なら功績が高い順
                });
                
                // 下位の人を切り捨てて、最大枠に収めます
                potentialLeaders = potentialLeaders.slice(0, maxFactions);
            }

            // 削った結果、残ったリーダーが「1人以下」なら、ライバルがいないので派閥争いにならない（終了）
            if (potentialLeaders.length < 2) {
                return;
            }

            // 残った人たちが、晴れて「仮の派閥リーダー」になります
            const factionLeaders = potentialLeaders;
            
            // リーダー自身にIDとリーダーフラグ付与
            factionLeaders.forEach((leader, index) => {
                leader.factionId = (clan.id * 100) + index + 1;
                leader.isFactionLeader = true;
            });

            // 【1段階目】部下たちが、選ばれたトップリーダーたちの中で「誰についていくか」を正式決定する
            const nonLeaders = members.filter(b => !b.isDaimyo && b.factionId === 0);
            evaluateJoin(nonLeaders, factionLeaders);

            // 【チェック】（念のため）誰も入ってこなかった悲しいリーダーをあぶり出す
            const validLeaders = [];
            const invalidLeaders = [];

            factionLeaders.forEach(leader => {
                const hasFollower = members.some(b => b.factionId === leader.factionId && b !== leader);
                if (!hasFollower) {
                    // 誰もいないのでリーダー失格！
                    leader.isFactionLeader = false;
                    leader.factionId = 0; // 無所属に戻す
                    invalidLeaders.push(leader);
                } else {
                    // メンバーがいるので正式なリーダー！
                    validLeaders.push(leader);
                }
            });

            // ★追加：本番の組み分けが終わった後、生き残ったリーダーが「1人以下」なら、派閥争いにならないので全員解散！
            if (validLeaders.length < 2) {
                members.forEach(b => {
                    b.factionId = 0;
                    b.isFactionLeader = false;
                });
                return; // ここで終了！
            }

            // 【2段階目】万が一リーダーになれなかった元リーダーがいれば、生き残った人気リーダーの派閥に入る
            if (invalidLeaders.length > 0) {
                evaluateJoin(invalidLeaders, validLeaders);
            }

            // ★追加：大名もいずれかの派閥に属するようにします！（一番スコアが良い＝一番数値が低い派閥を選びます）
            const daimyo = members.find(b => b.isDaimyo);
            if (daimyo && validLeaders.length > 0) {
                let bestLeader = null;
                let minScore = 999; // 最初はありえないくらい高い点数にしておきます
                
                validLeaders.forEach(leader => {
                    const score = calcScore(daimyo, leader, validLeaders);
                    // 点数が低い（＝相性が良い）派閥を見つけたら、記憶を上書きします
                    if (score < minScore) {
                        minScore = score;
                        bestLeader = leader;
                    }
                });
                
                // 一番マシな派閥のリーダーが見つかったら、その派閥に入ります！
                if (bestLeader) {
                    daimyo.factionId = bestLeader.factionId;
                }
            }

            // ★ここから追加：正式な派閥が決まったら、リーダーの方針と思想を計算してメンバー全員に教えます！
            validLeaders.forEach(leader => {
                // 1. リーダーの能力から「方針」を計算します
                const mil = (leader.leadership + leader.strength) / 2;
                const pol = (leader.politics + leader.diplomacy) / 2;
                let seikaku = "中道";
                if (mil > pol * 1.2) seikaku = "武闘派";
                else if (pol > mil * 1.2) seikaku = "穏健派";

                // 2. リーダーの革新性から「思想」を計算します
                const inn = leader.innovation || 0;
                let hoshin = "保守的";
                if (inn >= 66) hoshin = "革新的";
                else if (inn >= 36) hoshin = "中道";
                else hoshin = "保守的";

                // 3. 派閥名の生成
                const hasSameFamilyLeader = validLeaders.some(l => l.familyName && l.familyName === leader.familyName && l.id !== leader.id);
                const isSameFamilyAsDaimyo = daimyo && daimyo.familyName && leader.familyName === daimyo.familyName;
                
                let fName = "";
                let fYomi = "";
                if (!leader.givenName) {
                    fName = leader.familyName + "派";
                    fYomi = (leader.familyYomi || leader.yomi || "") + "は";
                } else if (hasSameFamilyLeader || isSameFamilyAsDaimyo) {
                    fName = leader.givenName + "派";
                    fYomi = (leader.givenYomi || leader.yomi || "") + "は";
                } else {
                    fName = leader.familyName + "派";
                    fYomi = (leader.familyYomi || leader.yomi || "") + "は";
                }

                // 4. このリーダーと同じ派閥IDを持つメンバー全員（自分も含む）に、方針と思想、派閥名を配ります
                for (const b of members) {
                    if (b.factionId !== leader.factionId) continue;
                    b.factionSeikaku = seikaku;
                    b.factionHoshin = hoshin;
                    b.factionName = fName;
                    b.factionYomi = fYomi;
                }
            });
            
        });

        // 派閥一覧が現在開いている場合だけ、共通Selectorの現在画面をその場で更新します。
        // 旧専用modalをopenし直す経路は持たず、スクロール位置もUI側で維持します。
        if (this.game && this.game.ui && this.game.ui.info && typeof this.game.ui.info.refreshOpenFactionList === 'function') {
            this.game.ui.info.refreshOpenFactionList(targetId);
        }
    }

    /**
     * 移動時の履歴処理
     * 3ヶ月以上滞在していた場合のみ履歴に残す
     */
    handleMove(busho, fromCastleId, toCastleId) {
        const currentTurn = this.game.year * 12 + this.game.month;
        const duration = currentTurn - busho.arrivalTurn;

        // 戦後の捕虜解放では移動元0（実在しない城）が渡る。
        // 架空の城0を履歴に残すと他の捕虜との同城滞在として派閥評価に混入する。
        if (Number(fromCastleId) > 0 && duration >= 3) {
            busho.stayHistory.push({
                castleId: fromCastleId,
                start: busho.arrivalTurn,
                end: currentTurn
            });
            if (busho.stayHistory.length > 10) busho.stayHistory.shift();
        }

        busho.arrivalTurn = currentTurn;
    }

    /**
     * 参戦履歴の記録
     */
    recordBattle(busho, castleId) {
        const F = window.WarParams.Faction;
        const achieveBase = F.BattleAchievementBase;
        const achieveLdr = F.BattleAchievementLdrFactor;

        const key = `${this.game.year}_${this.game.month}_${castleId}`;
        if (!busho.battleHistory.includes(key)) {
            busho.battleHistory.push(key);
            if (busho.battleHistory.length > 20) busho.battleHistory.shift();
            
            // 合戦功績
            const achievementGain = Math.floor(busho.leadership * achieveLdr) + achieveBase;
            PersonnelRules.addAchievement(busho, achievementGain);
        }
    }

    /**
     * 3ヶ月ごとの城主最適化処理（大名による自動任命）
     */
    optimizeCastellans() { 
        // 拠点を持つ勢力だけ、未登場者を除く在籍有無と最初の大名を収集する。
        const clanIds = new Set();
        for (const castle of this.game.castles) {
            if (castle.ownerClan !== 0) clanIds.add(castle.ownerClan);
        }
        const daimyoByClan = new Map();
        for (const b of this.game.bushos) {
            if (!clanIds.has(b.clan) || window.LifeStatusRules.isUnborn(b)) continue;
            if (!daimyoByClan.has(b.clan) || (daimyoByClan.get(b.clan) === null && b.isDaimyo)) {
                daimyoByClan.set(b.clan, b.isDaimyo ? b : null);
            }
        }
        clanIds.forEach(clanId => {
            if (!daimyoByClan.has(clanId)) return;
            const daimyo = daimyoByClan.get(clanId);
            const daimyoInt = daimyo ? daimyo.intelligence : 50;

            if (Math.random() * 100 < daimyoInt) { 
                const clanCastles = this.game.getClanCastles(clanId); 
                clanCastles.forEach(castle => { 
                    const currentCastellan = this.game.getBusho(castle.castellanId);
                    if (currentCastellan && currentCastellan.isDaimyo) return;

                    const castleBushos = this.game.getCastleBushos(castle.id).filter(b => window.BushoStatusRules.isActiveClanMember(b, castle.ownerClan));
                    if (castleBushos.length <= 1) return; 
                    
                    this.game.electCastellan(castle, castleBushos);
                }); 
            } 
        }); 
    }
}