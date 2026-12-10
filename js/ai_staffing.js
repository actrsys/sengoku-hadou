/**
 * ai_staffing.js - 武将移動・配置システム
 * 大名家全体の戦略、拠点の重要度、武将の能力タイプに基づいた移動先の決定
 */

class AIStaffing {    
    // プレイヤー委任城の「武将移動 不可」は、通常の配置換えにも国主居城移転にも共通で適用する。
    // 新規開始月は委任・観戦を含む全AIの自主的な配置移動を見送る。
    canMoveFromCastle(castle) {
        return !this.game.turnManager?.isInitialNewGameTurn?.()
            && !!castle && (Number(castle.ownerClan) !== Number(this.game.playerClanId)
            || !castle.isDelegated || castle.allowMove === true);
    }

    // 大名や国主のお引越し先を考えます（お金や兵士の分配、お供の随伴機能付き！）
    relocateDaimyo(castle, castellan) {
        if (!this.canMoveFromCastle(castle)) return false;
        const clanId = castle.ownerClan;
        const leader = castellan; // castellanは大名または国主です
        
        // このお城に大名も国主もいないなら、お引越しの判定はしません
        if (!leader || (!leader.isDaimyo && !leader.isCommander) || leader.castleId !== castle.id) return false;

        // ★追加：今いるお城が大雪なら、お引越しできません！
        const srcProv = this.game.getProvince(castle.provinceId);
        if (srcProv && srcProv.statusEffects && srcProv.statusEffects.includes('heavySnow')) {
            return false;
        }

        // ★追加：リーダーの本来の所属軍団IDを取得します
        let targetLegionId = 0;
        if (leader.isCommander) {
            const myLegion = this.game.legions.find(l => Number(l.commanderId) === Number(leader.id));
            if (myLegion) {
                targetLegionId = myLegion.legionNo;
            }
        }

        // 同盟・従属領を通った自領城への到達判定は地図サービスを正本とする。
        // AI人事は同じ軍団の候補だけを利用するが、途中は別軍団の自領城も通過できる。
        const reachableMyCastles = this._getReachableOwnCastles(castle, clanId)
            .filter(c => Number(c.legionId) === Number(targetLegionId));

        if (reachableMyCastles.length <= 1) return false;

        // 防御500以上の拠点が存在する人口帯を優先する。候補順は到達順のまま。
        // 2万帯が成立した時点で、1万帯を含む残りの存在確認は不要。
        let minPopulation = 0;
        for (const target of reachableMyCastles) {
            const population = target.population;
            if (population >= (minPopulation === 0 ? 10000 : 20000) && target.defense >= 500) {
                if (population >= 20000) {
                    minPopulation = 20000;
                    break;
                }
                minPopulation = 10000;
            }
        }

        let bestCastle = castle; // まずは「今いるお城」を一番良いお城（基準）としておきます
        let bestScore = 0; // 今のお城の点数は基準なので「0点」です

        // ★追加：今の城が絞り込みで除外された場合は、確実に引っ越すように基準点をうんと低くします
        if (!reachableMyCastles.includes(castle) || (minPopulation && !(castle.population >= minPopulation))) {
            bestScore = -999999;
        }

        // ★追加：攻撃作戦の出撃元（前線拠点）の出席番号と、性格によるボーナス点数を調べます
        let stagingBaseId = null;
        let operationBonus = 0;
        
        const clanOps = this.game.aiOperationManager.operations[clanId];
        // ★修正：作戦を探す時も、本来の軍団IDを使います！
        const myOp = clanOps ? clanOps[targetLegionId] : null;
        if (myOp && myOp.type === '攻撃') {
            stagingBaseId = myOp.stagingBase;
            if (leader.personality === 'aggressive') {
                operationBonus = 60;
            } else if (leader.personality === 'balanced') {
                operationBonus = 30;
            }
        }

        // ★追加：もし「今いるお城」が攻撃作戦の出撃元なら、基準の点数にボーナスを足しておきます！
        if (stagingBaseId !== null && castle.id === stagingBaseId) {
            bestScore += operationBonus;
        }

        // 居城移転では現居城が比較基準。0除算回避は従来のMath.max(1, ...)を維持する。
        const relativeBaseline = {
            maxKokudaka: Math.max(1, castle.maxKokudaka),
            maxDefense: Math.max(1, castle.maxDefense),
            kokudaka: Math.max(1, castle.kokudaka),
            defense: Math.max(1, castle.defense)
        };

        // 自分が移動できるお城（自領で繋がっているお城）を順番に調べて、点数をつけていきます
        for (const target of reachableMyCastles) {
            if (minPopulation && !(target.population >= minPopulation)) continue;
            // 今いるお城は調べる必要がないので飛ばします
            if (target.id === castle.id) continue;

            // ★追加：目的地のお城が大雪なら、お引越し先候補から除外します！
            const tgtProv = this.game.getProvince(target.provinceId);
            if (tgtProv && tgtProv.statusEffects && tgtProv.statusEffects.includes('heavySnow')) {
                continue;
            }

            let score = 0;

            // ★追加：もしこのお城が、攻撃作戦の出撃元なら、ボーナスをあげます！
            if (stagingBaseId !== null && target.id === stagingBaseId) {
                score += operationBonus;
            }

            score = this._scoreCastleRelativeToBaseline(target, relativeBaseline, score);

            // 全部の点数を足して、今までの最高得点よりも高かったらメモを書き換えます！
            if (score > bestScore) {
                bestScore = score;
                bestCastle = target;
            }
        }

        // 一番良いお城が「今の城」でなければ、お引越しを実行！
        if (bestCastle && bestCastle.id !== castle.id) {
            // ==========================================
            // 仲良しのお供（武将）を連れて行きます
            // ==========================================
            const castleBushos = this.game.getCastleBushos(castle.id).filter(b => 
                window.BushoStatusRules.isActiveClanMember(b, castle.ownerClan) && 
                b.id !== castellan.id &&
                !b.isDaimyo &&         // ★追加：大名はお供にしない！
                !b.isCommander         // ★追加：国主もお供にしない！
            );
            // 当主・国主だけが残る居城から自発的に移ると、旧拠点の城主が0人となり
            // 以後の拠点AI行動が失われる。留守を任せる家臣がいない場合は移転しない。
            if (castleBushos.length === 0) return false;
            const keepCount = Math.max(3, Math.ceil(castleBushos.length * 0.4));
            
            // 随伴者がいる場合だけ、経験・一門補正を含む能力値を一人一度評価する。
            // 同点の留守居・随伴順は従来の安定ソートと同じ名簿順を保つ。
            const movers = castleBushos.length > keepCount
                ? castleBushos.map(busho => ({
                    busho,
                    score: busho.leadership + busho.strength
                        + (busho.factionId === castellan.factionId && busho.factionId !== 0 ? -200 : 0)
                })).sort((a, b) => b.score - a.score).slice(keepCount).map(entry => entry.busho)
                : [];
            // 随伴家臣と当主・国主は一度の居城移転として扱う。
            // 各人の移動途中で仮城主を任命しない。
            this.game.affiliationSystem.moveCastleGroup([...movers, castellan], bestCastle.id);
            movers.forEach(mover => { mover.isActionDone = true; });
            // AIによる正式な居城移転だけ本拠地を更新する。出陣・占領の移動では変更しない。
            if (castellan.isDaimyo) {
                const clan = this.game.getClan(clanId);
                if (clan) {
                    clan.homeCastleId = Number(bestCastle.id);
                    // 月内に既に算出済みの旧本拠地の配置評価を使い続けない。
                    // 城の評価・目的は必要時に再計算し、点数式やAIの候補選定は変更しない。
                    this.evaluationCache = {};
                }
            }
            castellan.isActionDone = true;
            
            return true; // 引越し完了の合図
        }

        return false; // 引越ししなかった合図
    }
    
    constructor(game) {
        this.game = game;
        this.evaluationCache = {};
        this.lastMonth = -1;
    }

    // 新規開始・ロードでは、別ゲームの武将評価や城役割を再利用しない。
    resetCaches() {
        this.evaluationCache = {};
        this.lastMonth = -1;
    }

    _getAdjacentCastles(castle) {
        return this.game.mapGraph.getAdjacentCastles(castle);
    }

    // 連結・通行資格の計算はMapGraphServiceを唯一の正本とする。
    // 同サービスのSetは起点を最後に追加する仕様なので、AI人事の従来BFSと同じ
    // 「起点が先頭、その後は到達順」に揃えて同点評価と移動先優先順を維持する。
    _getReachableOwnCastles(castle, clanId) {
        if (!castle) return [];
        const ids = this.game.mapGraph.getConnectedOwnIdsForMove(castle, clanId);
        const reachable = [castle];
        for (const id of ids) {
            if (Number(id) === Number(castle.id)) continue;
            const next = this.game.getCastle(id);
            if (next && Number(next.ownerClan) === Number(clanId)) reachable.push(next);
        }
        return reachable;
    }

    // 居城移転と軍団新設で共通する拠点の相対評価算術だけを一元化する。
    // 基準は呼出側が決める（移転は現居城、軍団新設は候補群の平均）。
    // 初期得点と4項目の加算順を保ち、既存の同点候補優先順を変えない。
    _scoreCastleRelativeToBaseline(target, baseline, initialScore = 0) {
        let score = initialScore;
        const rateMaxKoku = target.maxKokudaka / baseline.maxKokudaka;
        score += (rateMaxKoku >= 1.0) ? (rateMaxKoku - 1.0) * 30 : (rateMaxKoku - 1.0) * 60;
        const rateMaxDef = target.maxDefense / baseline.maxDefense;
        score += (rateMaxDef >= 1.0) ? (rateMaxDef - 1.0) * 30 : (rateMaxDef - 1.0) * 60;
        const rateKoku = target.kokudaka / baseline.kokudaka;
        score += (rateKoku >= 1.0) ? (rateKoku - 1.0) * 50 : (rateKoku - 1.0) * 100;
        const rateDef = target.defense / baseline.defense;
        score += (rateDef >= 1.0) ? (rateDef - 1.0) * 50 : (rateDef - 1.0) * 100;
        return score;
    }

    // 軍団の新設・解散で使う共通の前線判定。
    // 空き城、敵対・和睦など通行上安全とは言えない他家の城は警戒対象とし、
    // 自領および同盟・支配・従属先は警戒対象から除外する。
    // 軍団を新設するか、後方化で解散するかという判断自体は各呼出元に残す。
    _hasPotentialEnemyNeighbor(clanId, castles) {
        for (const castle of castles) {
            for (const adjCastle of this._getAdjacentCastles(castle)) {
                if (adjCastle.ownerClan === 0) return true;
                if (adjCastle.ownerClan !== clanId) {
                    const rel = this.game.getRelation(clanId, adjCastle.ownerClan);
                    if (!rel || !window.DiplomacyRules.isAllianceOrVassal(rel.status)) return true;
                }
            }
        }
        return false;
    }

    // AI人事の「配置人数」は同居する浪人・諸勢力等を含めず、
    // 当該大名家の通常の活動中武将だけを数える。
    _getActiveClanBushoCount(castle, clanId = castle ? castle.ownerClan : 0) {
        if (!castle || !Array.isArray(castle.samuraiIds) || castle.samuraiIds.length === 0) return 0;
        const numericClanId = Number(clanId);
        let count = 0;
        // 人数だけ欲しい高頻度経路では、一度配列を作ってfilterする処理を避けます。
        // getCastleBushos() と同じく未登場・死亡を除外し、AI配置人数の意味は従来どおりです。
        for (const id of castle.samuraiIds) {
            const b = this.game.getBusho(id);
            if (!b || !window.LifeStatusRules.isPresent(b)) continue;
            if (Number(b.clan) !== numericClanId || Number(b.belongKunishuId || 0) !== 0) continue;
            if (!window.BushoStatusRules.isActive(b)) continue;
            count++;
        }
        return count;
    }

    // ==========================================
    // ★追加：軍団の空き枠を探す、または新しく作る共通の魔法（人事部で一元管理）
    // ==========================================
    assignNewLegion(clanId, commanderId) {
        if (!this.game.legions) this.game.legions = [];
        const numericClanId = Number(clanId);
        const numericCommanderId = Number(commanderId);
        const clanLegions = this.game.legions.filter(l => Number(l.clanId) === numericClanId);

        // 同じ武将を複数軍団の国主にしない。歴史イベントなどから再任命要求が来ても、
        // すでに当家の軍団長なら既存の席次をそのまま返して一元的に再利用する。
        const currentLegion = clanLegions.find(l => Number(l.commanderId) === numericCommanderId && numericCommanderId > 0);
        if (currentLegion) return Number(currentLegion.legionNo) || -1;

        const activeNos = clanLegions.filter(l => Number(l.commanderId) > 0).map(l => Number(l.legionNo));
        const emptyLegion = clanLegions.find(l => l.commanderId === 0);
        let newLegionNo = -1;
        // 解散済み席を優先し、なければ空いている最小の席次を選ぶ。
        if (emptyLegion) {
            newLegionNo = emptyLegion.legionNo;
        } else {
            for (let i = 1; i <= 8; i++) {
                if (!activeNos.includes(i)) {
                    newLegionNo = i;
                    break;
                }
            }
        }
        if (newLegionNo !== -1) {
            this.game.castleManager.establishLegionSeat(numericClanId, newLegionNo, numericCommanderId);
        }
        return newLegionNo;
    }
    
    // ★追加：AI大名が軍団を新設する機能
    createNewLegionIfNeeded(clanId) {
        // 国主・随伴者の転任を伴う自発的な軍団新設は次の定例人事まで見送る。
        if (this.game.turnManager?.isInitialNewGameTurn?.()) return false;
        // ★追加：すでに軍団が最大数（8個）に達している場合は作らない！
        if (this.game.legions) {
            const activeLegionsCount = this.game.legions.filter(l => l.clanId === clanId && l.commanderId > 0).length;
            if (activeLegionsCount >= 8) return false; // ★変更：失敗時は false を返す
        }
        
        const myCastles = this.game.getClanCastles(clanId);
        const myDirectCastles = myCastles.filter(c => Number(c.legionId) === 0);
        
        // 条件：直轄領が8城以上
        if (myDirectCastles.length < 8) return false; // ★変更：失敗時は false を返す
        
        // 直轄兵力が条件を満たさない場合、国主候補・拠点評価を始めない。
        const totalSoldiers = myDirectCastles.reduce((sum, c) => sum + c.soldiers, 0);
        if (totalSoldiers <= 20000) return false;

        // ★今回追加：国ごとの直轄拠点の数を数えておきます
        const directCastleCountByProvince = {};
        myDirectCastles.forEach(c => {
            if (c.provinceId > 0) {
                directCastleCountByProvince[c.provinceId] = (directCastleCountByProvince[c.provinceId] || 0) + 1;
            }
        });

        const occupiedProvinces = new Set();
        // 行軍中の大名が占領先に滞在しても、本拠地の国は変わらない。
        const daimyoHomeCastle = this.game.getDaimyoHomeCastle(clanId);
        if (daimyoHomeCastle) occupiedProvinces.add(daimyoHomeCastle.provinceId);
        const clanLegions = this.game.legions.filter(l => l.clanId === clanId);
        clanLegions.forEach(l => {
            const cmd = this.game.getBusho(l.commanderId);
            if (cmd && cmd.castleId) {
                const cCastle = this.game.getCastle(cmd.castleId);
                if(cCastle) occupiedProvinces.add(cCastle.provinceId);
            }
        });
        
        // ★大名や国主がいない国が候補。またはに、すでにいたとしても「直轄拠点が6つ以上」残っている国なら候補にします
        const candidateCastles = myDirectCastles.filter(c => {
            // 本拠地は同国に直轄拠点が6つ以上あっても決して分配しない。
            // 周辺の直轄拠点については従来の候補ルールを変えない。
            if (daimyoHomeCastle && Number(c.id) === Number(daimyoHomeCastle.id)) return false;
            if (c.provinceId === 0) return false;
            // 誰もいない国ならOK
            if (!occupiedProvinces.has(c.provinceId)) return true;
            // すでに誰かいる国でも、直轄拠点が6つ以上残っているなら特別にOK
            if (occupiedProvinces.has(c.provinceId) && directCastleCountByProvince[c.provinceId] >= 6) return true;
            return false;
        });
        
        if (candidateCastles.length === 0) return false; // ★変更：失敗時は false を返す
        
        // 新国主の選定
        const myBushos = this.game.getClanBushos(clanId).filter(b => window.BushoStatusRules.isActive(b));
        const candidates = myBushos.filter(b => !b.isDaimyo && !b.isCommander && PersonnelRules.canAIAppointCommander(b));
        if (candidates.length === 0) return false; // ★変更：失敗時は false を返す
        
        // 派閥主・派閥人数・功績・名簿順の既存優先順位を全候補に適用する。
        const factionMemberCounts = new Map();
        if (candidates.filter(b => b.isFactionLeader).length > 1) {
            for (const b of myBushos) {
                if (Number.isNaN(b.factionId)) continue;
                factionMemberCounts.set(b.factionId, (factionMemberCounts.get(b.factionId) || 0) + 1);
            }
        }
        const factionSize = candidate => Number.isNaN(candidate.factionId) ? 0 : (factionMemberCounts.get(candidate.factionId) || 0);
        candidates.sort((a, b) => {
            if (!!a.isFactionLeader !== !!b.isFactionLeader) return a.isFactionLeader ? -1 : 1;
            if (a.isFactionLeader && b.isFactionLeader) {
                const diff = factionSize(b) - factionSize(a);
                if (diff !== 0) return diff;
            }
            return (b.achievementTotal || 0) - (a.achievementTotal || 0);
        });

        // 対象城の選定：大名の居城移動ロジック（スコア計算）を参照して平均を基準に評価
        let sumMaxKoku = 0, sumMaxDef = 0, sumKoku = 0, sumDef = 0;
        for (const target of candidateCastles) {
            sumMaxKoku += target.maxKokudaka;
            sumMaxDef += target.maxDefense;
            sumKoku += target.kokudaka;
            sumDef += target.defense;
        }
        const avgMaxKoku = Math.max(1, sumMaxKoku / candidateCastles.length);
        const avgMaxDef = Math.max(1, sumMaxDef / candidateCastles.length);
        const avgKoku = Math.max(1, sumKoku / candidateCastles.length);
        const avgDef = Math.max(1, sumDef / candidateCastles.length);

        // 軍団新設では候補群の平均値が比較基準。居城移転とは基準だけ異なる。
        const relativeBaseline = {
            maxKokudaka: avgMaxKoku,
            maxDefense: avgMaxDef,
            kokudaka: avgKoku,
            defense: avgDef
        };
        // 各国の本拠と担当拠点は旧来どおり上位2/3城。国の順位は本拠評価順とする。
        const castleScores = candidateCastles.map(target => ({
            castle: target, score: this._scoreCastleRelativeToBaseline(target, relativeBaseline)
        }));
        castleScores.sort((a, b) => b.score - a.score);
        const castlesByProvince = new Map();
        for (const { castle } of castleScores) {
            let group = castlesByProvince.get(castle.provinceId);
            if (!group) castlesByProvince.set(castle.provinceId, group = []);
            const maxAssignCount = occupiedProvinces.has(castle.provinceId) ? 2 : 3;
            if (group.length < maxAssignCount) group.push(castle);
        }

        // 任命前後で随伴資格・1/3上限の正本を共有する。
        const getDirectFactionEscorts = (newCommander, plannedCount = null, reservedCastellan = null) => {
            const directBushos = [];
            // 任命前は全候補数が必要。任命後は予定人数が上限なので、名簿順の先頭から必要数だけ取得する。
            if (plannedCount === 0) return directBushos;
            for (const b of this.game.getClanBushos(clanId)) {
                if (b === reservedCastellan || !window.BushoStatusRules.isActive(b) || b.factionId !== newCommander.factionId
                    || b.isDaimyo || b.isCommander || b.isCastellan || b.isGunshi || b.id === newCommander.id) continue;
                const bCastle = this.game.getCastle(b.castleId);
                if (!bCastle || Number(bCastle.legionId) !== 0) continue;
                directBushos.push(b);
                if (plannedCount !== null && directBushos.length === plannedCount) break;
            }
            if (plannedCount === null) directBushos.length = Math.floor(directBushos.length / 3);
            return directBushos;
        };
        // 事前判定中は状態を変更しない。同じ国主の随伴見積りは今回の探索内だけ再利用する。
        const commanderPlans = new Map();
        let selected = null;
        for (const targetCastles of castlesByProvince.values()) {
            if (!this._hasPotentialEnemyNeighbor(clanId, targetCastles)) continue;
            const baseCastle = targetCastles[0];
            const residentIds = new Set();
            for (const c of targetCastles) {
                for (const b of this.game.getCastleBushos(c.id)) {
                    if (window.BushoStatusRules.isActiveClanMember(b, clanId)) residentIds.add(b.id);
                }
            }
            for (const newCommander of candidates) {
                let plan = commanderPlans.get(newCommander);
                if (!plan) {
                    const escorts = newCommander.factionId !== 0 ? getDirectFactionEscorts(newCommander) : [];
                    const originCastle = this.game.getCastle(newCommander.castleId);
                    plan = { escorts, plannedEscortCount: escorts.length, originCastle,
                        sameCastleMoverIds: new Set([newCommander.id, ...escorts.map(b => b.id)]), relocationMoverIds: null };
                    commanderPlans.set(newCommander, plan);
                }
                const staysAtOrigin = plan.originCastle && Number(plan.originCastle.id) === Number(baseCastle.id);
                let plannedMoverIds;
                if (staysAtOrigin) {
                    plannedMoverIds = plan.sameCastleMoverIds;
                } else {
                    if (!plan.relocationMoverIds) {
                        const needsStayBehind = plan.originCastle && Number(plan.originCastle.ownerClan) === Number(clanId);
                        // 転任直後の城主選出で随伴資格を失う家臣を事前に除き、予定人数・名簿順は維持する。
                        const reservedCastellan = needsStayBehind && plan.plannedEscortCount > 0
                            ? this.game.affiliationSystem.previewVacantCastellanAfterDeparture(plan.originCastle, newCommander) : null;
                        const escorts = reservedCastellan && plan.escorts.includes(reservedCastellan)
                            ? getDirectFactionEscorts(newCommander, plan.plannedEscortCount, reservedCastellan) : plan.escorts;
                        plan.relocationMoverIds = new Set([newCommander.id, ...escorts.map(b => b.id)]);
                        plan.hasStayBehind = !needsStayBehind || this.game.getCastleBushos(plan.originCastle.id).some(b =>
                            window.BushoStatusRules.isActiveClanMember(b, clanId) && !plan.relocationMoverIds.has(b.id));
                    }
                    if (!plan.hasStayBehind) continue;
                    plannedMoverIds = plan.relocationMoverIds;
                }
                const futureLegionBushoIds = new Set(residentIds);
                for (const id of plannedMoverIds) futureLegionBushoIds.add(id);
                if (futureLegionBushoIds.size < targetCastles.length) continue;
                selected = { newCommander, baseCastle, targetCastles, plannedEscortCount: plan.plannedEscortCount };
                break;
            }
            if (selected) break;
        }
        if (!selected) return false;
        const { newCommander, baseCastle, targetCastles, plannedEscortCount } = selected;

        // ★修正：人事部の魔法を呼び出します！
        const newLegionNo = this.assignNewLegion(clanId, newCommander.id);
        
        // 番号が割り当てられなかったら失敗として中止します
        if (newLegionNo === -1) return false;
        
        // 国主が正式就任する前の到着先で仮城主を選ばない。
        // 先に出発元の城主だけ確定すると、留守居の新城主が後続の随伴候補に
        // 混入しないため、既存の「転任後の最新役職で随伴候補を再評価」を維持できる。
        const originalCommanderCastle = this.game.getCastle(newCommander.castleId);
        const affectedCastleLordIds = new Set([Number(baseCastle.id)]);
        if (Number(newCommander.castleId) !== Number(baseCastle.id)) {
            this.game.affiliationSystem.moveCastle(newCommander, baseCastle.id, {
                deferCastleLordUpdate: true, deferUI: true
            });
            if (originalCommanderCastle) this.game.updateCastleLord(originalCommanderCastle);
        }
        newCommander.isCommander = true;
        this.game.affiliationSystem.clearGunshiRole(newCommander); // 国主になる時は軍師役職を外す

        // 見積りの人数は保持し、最新の役職資格で随伴者を再評価する。
        // 複数の転任元・到着先は所属Systemで収集して最後に一度だけ更新する。
        if (newCommander.factionId !== 0) {
            const escorts = getDirectFactionEscorts(newCommander, plannedEscortCount).filter(b =>
                Number(b.castleId) !== Number(baseCastle.id));
            if (escorts.length > 0) {
                this.game.affiliationSystem.moveCastleGroup(escorts, baseCastle.id, {
                    deferCastleLordUpdate: true, affectedCastleLordIds, deferUI: true
                });
            }
        }

        // 対象城の軍団変更
        targetCastles.forEach(c => {
            c.legionId = newLegionNo;
            c.isDelegated = true; // AIなので委任
        });
        
        // 国主席・担当拠点・随伴家臣が確定した後だけ、残りの拠点の城主を選ぶ。
        // 最初の出発元は随伴者の資格選考時にすでに確定済み。
        if (originalCommanderCastle && Number(originalCommanderCastle.id) !== Number(baseCastle.id)) {
            affectedCastleLordIds.delete(Number(originalCommanderCastle.id));
        }
        affectedCastleLordIds.forEach(id => {
            const affected = this.game.getCastle(id);
            if (affected) this.game.updateCastleLord(affected);
        });
        this.game.affiliationSystem.updateUI();
        if (this.game.historySystem) {
            const clan = this.game.getClan(clanId);
            this.game.historySystem.record(`【国主任命】${clan ? clan.name : '大名家'}は${newCommander.fullName || newCommander.name}を国主に任命し、${baseCastle.name}を本拠としました。`, {
                clanIds: [clanId], category: 'appointment', inferCurrentTurn: false
            });
        }

        // 新設後の軍団構成で作戦を再立案する。
        this.game.aiOperationManager?.invalidateClanPlanning(clanId);

        return true; // ★追加：新設が成功したら true を返します
    }
    
    // ★今回追加：役目を終えた軍団や人手不足の軍団を解散させる魔法
    checkLegionDisband(clanId) {
        if (!this.game.legions) return false; // ★変更：失敗時は false を返す
        
        let hasDisbanded = false; // ★追加：解散したかどうかの印です
        const currentTurnId = this.game.getCurrentTurnId();
        // この大名家で活動中の軍団を調べます
        const activeLegions = this.game.legions.filter(l => l.clanId === clanId && l.commanderId > 0);
        
        activeLegions.forEach(legion => {
            // この軍団が持っているお城のリストを先に取得します
            const legionCastles = this.game.getClanCastles(clanId).filter(c => c.legionId === legion.legionNo);
            
            if (legionCastles.length === 0) {
                // お城が1つもなければ、期間に関係なく自動的に解散されます
                if (this.game.castleManager) this.game.castleManager.disbandLegion(legion.id);
                hasDisbanded = true;
                return;
            }

            // 拠点がある場合のみ、クールダウン（発足から24ヶ月未満）をチェックしてスキップします
            if (currentTurnId - legion.establishedTurnId < 24) return;

            // 【条件②】所属拠点数を所属武将数が下回っている場合
            // 人数不足時だけ正確な総数がログに必要。充足したら後続の名簿・抽出は不要。
            let legionBushoCount = 0;
            for (const c of legionCastles) {
                for (const b of this.game.getCastleBushos(c.id)) {
                    if (window.BushoStatusRules.isActiveClanMember(b, clanId)) legionBushoCount++;
                    if (legionBushoCount >= legionCastles.length) break;
                }
                if (legionBushoCount >= legionCastles.length) break;
            }
            
            if (legionBushoCount < legionCastles.length) {
                // 解散前に国主を退避しておく。disbandLegion() は commanderId を0へ戻すため、
                // 解散後に参照すると履歴・ログ上の国主名を失う。
                const cmd = this.game.getBusho(legion.commanderId);
                const clanName = this.game.getClan(clanId)?.name || "不明な大名家";
                const cmdName = cmd ? cmd.name : "不明な国主";
                if (this.game.castleManager) this.game.castleManager.disbandLegion(legion.id);
                console.log(`【軍団解散】${clanName}の「${cmdName}軍団」は、人手不足（拠点${legionCastles.length}に対して武将${legionBushoCount}人）のため解散されました。`);
                hasDisbanded = true;
                return; // 解散したので次の軍団へ
            }

            // 【条件①】すべての隣接拠点が「自勢力」または「同盟・支配・従属」しかない場合
            const hasEnemyNeighbor = this._hasPotentialEnemyNeighbor(clanId, legionCastles);

            // もし敵と全く面していなければ（完全な後方になったら）、
            // 「現在の軍団が上限（8枠）まで埋まっている場合のみ」解散します
            if (hasEnemyNeighbor) return;
            // 解散で国主席が空くので、初回の活動中軍団リストから現在の席だけ数える。
            let currentActiveCount = 0;
            for (const l of activeLegions) {
                if (l.commanderId > 0) currentActiveCount++;
            }
            if (currentActiveCount >= 8) {
                // disbandLegion() が commanderId を消す前に表示用情報を確保する。
                const cmd = this.game.getBusho(legion.commanderId);
                const clanName = this.game.getClan(clanId)?.name || "不明な大名家";
                const cmdName = cmd ? cmd.name : "不明な国主";
                if (this.game.castleManager) this.game.castleManager.disbandLegion(legion.id);
                console.log(`【軍団解散】${clanName}の「${cmdName}軍団」は、担当地域が完全に後方化し、かつ軍団枠が上限に達しているため解散され、直轄に編入されました。`);
                hasDisbanded = true;
                return;
            }
        });
        
        return hasDisbanded; // ★追加：1つでも解散したら true を返します
    }
    
    // 毎月、古いメモ（キャッシュ）を消して新しく調べ直す準備をします
    clearCacheIfNeeded() {
        if (this.game.month !== this.lastMonth) {
            this.evaluationCache = {};
            this.lastMonth = this.game.month;
        }
    }

    // 大名家の武将たちを、能力ごとにグループ分けします
    evaluateBushos(clanId) {
        if (!this.evaluationCache[clanId]) {
            this.evaluationCache[clanId] = {};
        }
        if (this.evaluationCache[clanId].bushoTypes) {
            return this.evaluationCache[clanId].bushoTypes;
        }

        const myBushos = this.game.getClanBushos(clanId).filter(b => window.BushoStatusRules.isActive(b));
        
        let totalSum = 0;
        let highestTotal = 0;
        const sums = { ldr: 0, str: 0, pol: 0, dip: 0, int: 0 };
        const totalByBushoId = new Map();
        const totals = [];

        // 素の合計点と能力別合計を同時に集計し、順位判定には数値だけを保持する。
        for (const b of myBushos) {
            const ldr = b.leadership, str = b.strength, pol = b.politics;
            const dip = b.diplomacy, int = b.intelligence;
            const total = ldr + str + pol + dip + int;
            totalSum += total;
            if (total > highestTotal) highestTotal = total;
            totalByBushoId.set(b.id, total);
            totals.push(total);
            sums.ldr += ldr; sums.str += str; sums.pol += pol;
            sums.dip += dip; sums.int += int;
        }

        const avgTotal = myBushos.length > 0 ? totalSum / myBushos.length : 0;

        // 上位20%と下位20%の基準点を決めます
        totals.sort((a, b) => b - a);
        const top20Index = Math.max(0, Math.floor(myBushos.length * 0.2) - 1);
        const bottom20Index = Math.min(myBushos.length - 1, Math.floor(myBushos.length * 0.8));
        const top20Threshold = totals.length ? totals[top20Index] : 0;
        const bottom20Threshold = totals.length ? totals[bottom20Index] : 0;

        const avgs = {
            ldr: sums.ldr / myBushos.length, str: sums.str / myBushos.length,
            pol: sums.pol / myBushos.length, dip: sums.dip / myBushos.length, int: sums.int / myBushos.length
        };

        const types = new Map();

        myBushos.forEach(b => {
            const t = totalByBushoId.get(b.id);
            let type = 'バランス型';

            // 万能型（エース）：上位20%かつ最高値の85%以上
            if (t >= top20Threshold && t >= highestTotal * 0.85) {
                type = '万能型';
            }
            // 無能型（留守番）：下位20%かつ平均の80%以下
            else if (t <= bottom20Threshold && t <= avgTotal * 0.8) {
                type = '無能型';
            }

            // 特化型（一芸の星）：特定の能力が平均の1.2倍以上（上位10%の代用として平均との差を強く見ます）
            const isSpecialist = (b.leadership >= avgs.ldr * 1.2) ||
                                 (b.strength >= avgs.str * 1.2) ||
                                 (b.politics >= avgs.pol * 1.2) ||
                                 (b.diplomacy >= avgs.dip * 1.2) ||
                                 (b.intelligence >= avgs.int * 1.2);
            
            // 特化型は万能型などと重ねてシールを貼ります
            types.set(b.id, { mainType: type, isSpecialist: isSpecialist });
        });

        this.evaluationCache[clanId].bushoTypes = types;
        return types;
    }

    // お城の役割（前線・後方など）と重要度を調べます
    evaluateCastles(clanId) {
        if (!this.evaluationCache[clanId]) {
            this.evaluationCache[clanId] = {};
        }
        if (this.evaluationCache[clanId].castleRoles) {
            return this.evaluationCache[clanId].castleRoles;
        }
        
        const myCastles = this.game.getClanCastles(clanId);
        const roles = new Map();
        // 前線・準前線の同期評価内だけ隣接一覧を共有する。地図構造は既存サービスを正本とし、
        // 所有・外交・兵力の評価結果は追加キャッシュせず、次の評価には持ち越さない。
        const adjacentByCastle = new Map();
        const getNeighbors = castle => {
            if (!adjacentByCastle.has(castle)) adjacentByCastle.set(castle, this._getAdjacentCastles(castle));
            return adjacentByCastle.get(castle);
        };

        // 前線・準前線で同じ相手勢力の不可侵判定を共有する。
        // 同期評価内だけ有効とし、外交の正本と月次の評価寿命は変えない。
        const enemyByClan = new Map();
        const isEnemyNeighbor = ownerClan => {
            if (ownerClan === clanId || ownerClan === 0) return false;
            if (!enemyByClan.has(ownerClan)) {
                const rel = this.game.getRelation(clanId, ownerClan);
                enemyByClan.set(ownerClan, !(rel && this.game.diplomacyManager.isNonAggression(rel.status)));
            }
            return enemyByClan.get(ownerClan);
        };

        // 本拠地の守備評価は、大名が一時出陣しても変えない。
        const daimyoHome = this.game.getDaimyoHomeCastle(clanId);
        const daimyoCastleId = daimyoHome ? Number(daimyoHome.id) : -1;

        myCastles.forEach(castle => {
            // 隣接関係は MapGraphService を正本にする（CSV片側記載も双方向として扱う）。
            const neighbors = getNeighbors(castle);

            let role = '後方拠点';
            let enemyPower = 0;
            let adjacentEnemyRoutes = 0;

            // 敵の戦力・経路数と味方の支援を同じ隣接走査で集計する。
            let allySupport = 0;
            for (const n of neighbors) {
                if (n.ownerClan === clanId) {
                    allySupport += 10;
                } else if (isEnemyNeighbor(n.ownerClan)) {
                    role = '前線拠点';
                    enemyPower += n.soldiers + n.defense;
                    adjacentEnemyRoutes++;
                }
            }

            // 自分が前線でなければ、お隣が前線かどうか調べます（準前線拠点）
            if (role === '後方拠点') {
                const isSubFront = neighbors.some(n => n.ownerClan === clanId
                    && getNeighbors(n).some(nn => isEnemyNeighbor(nn.ownerClan)));
                if (isSubFront) {
                    role = '準前線拠点';
                }
            }

            // 根拠地のシールを上書きで貼ります（前線であり根拠地でもある、という状態になります）
            const isBase = (castle.id === daimyoCastleId);

            // 軍事的重要度を計算
            let militaryImportance = adjacentEnemyRoutes * 10;
            if (neighbors.length >= 4) militaryImportance += 20; // 道が多い要衝

            // 危険度を計算
            const myDefPower = castle.soldiers + castle.defense;
            const dangerLevel = myDefPower > 0 ? (enemyPower / myDefPower) * 20 : 50;

            // 経済価値を計算
            const economicValue = (castle.kokudaka + castle.maxKokudaka + castle.commerce + castle.maxCommerce) / 100;

            // 受け皿スコア（防衛・集結性能）を計算
            const defenseScore = castle.defense + castle.maxDefense;
            const militaryScore = castle.soldiers + (castle.kokudaka / 10);
            const receiverScore = defenseScore + militaryScore + allySupport + (neighbors.length * 5);

            roles.set(castle.id, {
                role: role,
                isBase: isBase,
                militaryImportance: militaryImportance,
                dangerLevel: dangerLevel,
                economicValue: economicValue,
                receiverScore: receiverScore,
                totalScore: militaryImportance + dangerLevel + economicValue
            });
        });

        this.evaluationCache[clanId].castleRoles = roles;
        return roles;
    }
    
    // 大名家の目的（防衛、攻撃、内政など）を決めます
    determineClanGoal(clanId, legionId) {
        const cacheKey = `${clanId}_${legionId}`;
        if (!this.evaluationCache[cacheKey]) this.evaluationCache[cacheKey] = {};
        if (this.evaluationCache[cacheKey].goal) return this.evaluationCache[cacheKey].goal;

        const roles = this.evaluateCastles(clanId);
        let isBaseInDanger = false;
        let isFrontPushed = false;

        // 防衛条件を満たす評価だけ、現在の軍団所属を正本から確認する。
        // 根拠地防衛は最優先なので成立後に他拠点を調べる必要はない。
        for (const [cId, data] of roles) {
            const baseDanger = data.isBase && data.dangerLevel > 30;
            const frontDanger = !isFrontPushed && data.role === '前線拠点' && data.dangerLevel > 50;
            if (!baseDanger && !frontDanger) continue;
            const c = this.game.getCastle(cId);
            if (!c || Number(c.legionId) !== Number(legionId)) continue;
            if (baseDanger) {
                isBaseInDanger = true;
                break;
            }
            if (frontDanger) isFrontPushed = true;
        }

        // 作戦システムで攻撃準備中かチェック
        const clanOps = this.game.aiOperationManager.operations[clanId];
        const myOperation = clanOps ? clanOps[legionId] : null;
        const isPreparingAttack = (myOperation && myOperation.type === '攻撃');

        let goal;
        if (isBaseInDanger) {
            goal = '防衛（根拠地）';
        } else if (isFrontPushed) {
            goal = '防衛（前線）';
        } else if (isPreparingAttack) {
            goal = '攻撃準備';
        } else {
            // 特に危険がなく攻撃もしていなければ内政
            goal = '内政';
        }

        this.evaluationCache[cacheKey].goal = goal;
        return goal;
    }

    // お城のターンが来た時に、武将をお引越しさせるか決めます
    planMoveAction(castle, availableBushos) {
        if (this.game.turnManager?.isInitialNewGameTurn?.()) return [];
        this.clearCacheIfNeeded();
        const clanId = castle.ownerClan;
        
        // 候補の再探索は地図サービスへ委譲し、移動計画ごとの通行条件の複製をなくす。
        // この段階ではまだ所属移動を実行していないため、候補順序はBFSの到達順のまま。
        const myReachableCastles = this._getReachableOwnCastles(castle, clanId);

        // ★追加：武将の移動先を「同じ軍団のお城」だけに限定します！
        // 呼出元が大雪の候補を除外しても、この計画では同盟領を通る到達範囲を
        // 独自に再探索する。再探索後の候補にも既存の大雪通行制限を適用する。
        const sameLegionCastles = myReachableCastles.filter(c =>
            Number(c.legionId) === Number(castle.legionId)
            && !this.game.getProvince?.(c.provinceId)?.statusEffects?.includes('heavySnow'));


        // 1回の移動計画中は実際の所属変更を行わないため、各拠点の配置人数は不変です。
        // 候補武将×移動先の評価ごとに同じsamuraiIdsを数え直さず、この同期計画内だけ再利用します。
        const activeClanBushoCountByCastleId = new Map();
        let totalBushosInNetwork = 0;
        let totalScale = 0;
        let hasOtherTarget = false;
        for (const c of sameLegionCastles) {
            if (c.id !== castle.id) hasOtherTarget = true;
            const count = this._getActiveClanBushoCount(c, clanId);
            activeClanBushoCountByCastleId.set(Number(c.id), count);
            totalBushosInNetwork += count;
            totalScale += (c.maxKokudaka + c.maxCommerce);
        }
        const getActiveClanBushoCount = (c) => activeClanBushoCountByCastleId.get(Number(c && c.id)) || 0;
        
        const bushoTypes = this.evaluateBushos(clanId);
        const castleRoles = this.evaluateCastles(clanId);
        const clanGoal = this.determineClanGoal(clanId, castle.legionId);

        const currentRoleData = castleRoles.get(castle.id);
        if (!currentRoleData) return null;
        // 月内の武将・拠点・軍団目的の評価寿命は維持する。
        // 留守居を残せない場合や移動先が存在しない場合は、どの武将も転任できない。
        let remainingCount = getActiveClanBushoCount(castle);
        if (remainingCount <= 1 || !hasOtherTarget) return [];
        // 作戦データはこの同期計画中に変化しない。候補武将×到達拠点の内側で再検索しない。
        const clanOps = this.game.aiOperationManager.operations[clanId];
        const myOp = clanOps ? clanOps[castle.legionId] : null;

        const avgBushos = Math.max(1, totalBushosInNetwork / Math.max(1, sameLegionCastles.length));
        const avgScale = Math.max(1, totalScale / Math.max(1, sameLegionCastles.length));

        // 同じ計画内の候補評価と移動人数の比較で収容能力・人数採点を共用する。
        const calcCapacity = scale => Math.max(2, Math.floor(avgBushos * (scale / avgScale)));
        const calcCountScore = (count, capacity) => {
            if (count === 0) return 200;
            const diff = capacity - count;
            return diff > 0 ? diff * 20 : diff * 30;
        };

        // 候補武将がいない場合は拠点側の事前計算自体を行わない。
        let scoringTargets = null;
        const candidates = [];

        // 今のお城にいる武将たちを順番に見ていきます
        for (let busho of availableBushos) {
            if (busho.id === castle.castellanId || busho.isCommander) continue; // 城主と国主は移動しません

            const bTypeInfo = bushoTypes.get(busho.id);
            if (!bTypeInfo) continue;

            if (!scoringTargets) {
                // 拠点だけで決まる評価値は、同期した1回の配置計画内で一度だけ計算する。
                // 各武将の能力補正と加点順序は下の候補評価に残す。
                scoringTargets = sameLegionCastles.map(target => {
                    const targetScale = target.maxKokudaka + target.maxCommerce;
                    const countScore = calcCountScore(getActiveClanBushoCount(target), calcCapacity(targetScale));

                    const devRoom = targetScale - (target.kokudaka + target.commerce);
                    const roleData = castleRoles.get(target.id);
                    let baseScore = 0;
                    let specialistBonus = 0;
                    if (roleData) {
                        // 武将によらない加点を従来の順序で一度だけ確定する。
                        baseScore += roleData.totalScore / 5;
                        baseScore += countScore;
                        if (targetScale > 0 && devRoom > 0) {
                            const devRatio = devRoom / targetScale;
                            if (devRatio > 0.3 && devRoom > 300) {
                                baseScore += 20;
                                specialistBonus = 40;
                            } else if (devRatio > 0.1 && devRoom > 100) {
                                baseScore += 10;
                                specialistBonus = 20;
                            }
                        }
                    }

                    let defenseBase = null;
                    if (target.defense < target.maxDefense) {
                        const defScore = target.defense <= target.maxDefense / 4 ? 30 : 15;
                        const defRatio = Math.min(2.5, 1000 / Math.max(1, target.maxDefense));
                        defenseBase = defScore * defRatio;
                    }
                    let loyaltyScore = null;
                    if (target.peoplesLoyalty < 100) {
                        loyaltyScore = target.peoplesLoyalty <= 70 ? 50 : 100 - target.peoplesLoyalty;
                    }
                    return { target, roleData, baseScore, specialistBonus, defenseBase, loyaltyScore };
                });
            }

            const bType = bTypeInfo.mainType;
            // 能力getterは経験値・一門補正を計算する。同期計画では武将の状態が変化しない。
            const politics = busho.politics;
            const charm = busho.charm;
            const isDevelopmentSpecialist = bTypeInfo.isSpecialist && politics >= 70;
            const canSupportDomestic = politics >= 60 || charm >= 60;
            let currentCastleScore = 0;
            let bestTargetScore = 0;
            let targetForThisBusho = null;

            // 自領のすべてのお城（今の城を含む）に、この武将にとっての「魅力点数」をつけていきます
            for (const { target, roleData: tRoleData, baseScore, specialistBonus, defenseBase, loyaltyScore } of scoringTargets) {
                if (!tRoleData) continue;

                // 1〜3. 拠点基本評価・収容人数・開発余地の基本点を再利用する。
                let score = baseScore;
                if (isDevelopmentSpecialist && specialistBonus > 0) score += specialistBonus;

                // 3.5. 防御力・民忠の不足と担当武将の適性
                if (canSupportDomestic) {
                    if (defenseBase !== null) {
                        const polBonus = politics / 100;
                        score += Math.floor(defenseBase * polBonus);
                    }
                    if (loyaltyScore !== null) {
                        const charmBonus = charm / 100;
                        score += Math.floor(loyaltyScore * charmBonus);
                    }
                }

                // 4. 武将のタイプによる好み
                if (bType === '無能型') {
                    if (tRoleData.role === '前線拠点') score -= 100;
                    if (tRoleData.role === '後方拠点') score += 50;
                } else if (bType === '万能型') {
                    if (tRoleData.isBase) score += 80;
                    if (tRoleData.role === '前線拠点' || tRoleData.role === '準前線拠点') score += 50;
                }

                // 5. 弱い前線からの退避と、強い受け皿への集結
                if (tRoleData.role === '準前線拠点') {
                    score += tRoleData.receiverScore / 20;
                }

                // 6. 攻撃作戦の準備拠点・援軍拠点ならプラス
                if (clanGoal === '攻撃準備' && myOp) {
                    if (bType !== '無能型') {
                        if (myOp.stagingBase === target.id) {
                            score += 100; // 出撃拠点に集まる点数（一極集中を防ぐため少し下げます）
                        } else if (myOp.supportBase === target.id) {
                            score += 70;  // 忘れられていた「援軍用拠点」にもしっかり集まるようにします
                        }
                    }
                }

                // 計算した点数を、今の城と移動先で振り分けます
                if (target.id === castle.id) {
                    currentCastleScore = score; 
                } else {
                    if (score > bestTargetScore) {
                        bestTargetScore = score;
                        targetForThisBusho = target;
                    }
                }
            }

            // ★ここで「今の城」と「一番良い移動先」を比べます！
            const scoreDiff = bestTargetScore - currentCastleScore;
            
            // 50点以上の大差があれば、お引越し候補のリストに入れます
            if (targetForThisBusho && scoreDiff >= 50) {
                candidates.push({
                    busho: busho,
                    scoreDiff: scoreDiff,
                    target: targetForThisBusho
                });
            }
        }

        // 候補のリストを、行きたい気持ち（点数差）が強い順に並べ替えます
        candidates.sort((a, b) => b.scoreDiff - a.scoreDiff);

        // 目的地ごとにグループ分けをします（同じお城に行く人はまとめます）
        const targetGroups = new Map();
        for (let cand of candidates) {
            if (!targetGroups.has(cand.target.id)) {
                targetGroups.set(cand.target.id, { target: cand.target, movers: [], maxScoreDiff: cand.scoreDiff });
            }
            const group = targetGroups.get(cand.target.id);
            group.movers.push(cand.busho);
        }

        const moveActions = []; // まとめた行動を入れる箱です

        // 収容能力は移動人数に左右されない。人数だけを変えて採点する。
        const sourceCapacity = targetGroups.size > 0 && remainingCount > 1
            ? calcCapacity(castle.maxKokudaka + castle.maxCommerce) : null;

        // 目的地ごとに、まとめて移動の行動を作ります
        for (const group of targetGroups.values()) {
            if (remainingCount <= 1) break;
            const actualMovers = [];
            let targetCount = getActiveClanBushoCount(group.target);
            const targetCapacity = calcCapacity(group.target.maxKokudaka + group.target.maxCommerce);
            // 移動を仮確定した直後の採点は、次の武将の移動前採点と同じ。
            let currentTotalScore = calcCountScore(remainingCount, sourceCapacity) + calcCountScore(targetCount, targetCapacity);

            for (const busho of group.movers) {
                // 最低でも城主1人は残すため、1人になったら絶対にお引越しさせません
                if (remainingCount <= 1) break;

                const nextTotalScore = calcCountScore(remainingCount - 1, sourceCapacity) + calcCountScore(targetCount + 1, targetCapacity);

                // 移動した方が点数が高くなる（または同じ）なら、お引越し決定です！
                if (nextTotalScore >= currentTotalScore) {
                    actualMovers.push(busho);
                    remainingCount--;
                    targetCount++;
                    currentTotalScore = nextTotalScore;
                } else {
                    // 点数が下がるなら、これ以上このお城には送りません
                    break;
                }
            }
            // もし1人でも引っ越せるなら、行動のリストに追加します
            if (actualMovers.length > 0) {
                moveActions.push({
                    type: 'move',
                    stat: 'leadership',
                    score: 300 + group.maxScoreDiff,
                    cost: 0,
                    targetId: group.target.id,
                    movers: actualMovers
                });
            }
        }

        // もし行きたい人が誰もいなくて、空き城があった時のお留守番機能です
        if (moveActions.length === 0) {
            const emptyCastle = remainingCount > 4
                ? sameLegionCastles.find(c => getActiveClanBushoCount(c) <= 1 && c.id !== castle.id) : null;
            if (emptyCastle) {
                // 最低点の1人だけを選ぶ。同点は従来の安定ソートと同じ名簿先着。
                const totalAbility = b => b.leadership + b.strength + b.politics + b.diplomacy + b.intelligence;
                let mover = null;
                let minTotal;
                for (const b of availableBushos) {
                    if (b.id === castle.castellanId || b.isCastellan) continue;
                    if (!mover) {
                        mover = b;
                        continue;
                    }
                    if (minTotal === undefined) minTotal = totalAbility(mover);
                    const total = totalAbility(b);
                    if (total < minTotal) {
                        mover = b;
                        minTotal = total;
                    }
                }

                if (mover) {
                    moveActions.push({
                        type: 'move',
                        stat: 'leadership',
                        score: 250,
                        cost: 0,
                        targetId: emptyCastle.id,
                        movers: [mover]
                    });
                }
            }
        }

        // 完成した複数の移動リストを、そのまま返します！
        return moveActions;
    }
    /** 四半期の全国AI人事。TurnManagerは実行時期だけを決める。 */
    async processQuarterlyStaffing(month, playerClanId) {
        if (![1, 4, 7, 10].includes(month)) return;
        // 全国人事の描画待ち中に別タブへ操作権が移った場合も、
        // 通知を待たずにTurnManagerの共通ターン寿命判定で旧人事を停止する。
        const turnManager = this.game && this.game.turnManager;
        const generation = turnManager && typeof turnManager.captureTurnFlowGeneration === 'function'
            ? turnManager.captureTurnFlowGeneration() : null;
        const expectedYear = this.game.year;
        const expectedMonth = this.game.month;
        const isCurrentFlow = () => (generation === null || !turnManager
            || typeof turnManager.isTurnFlowGenerationCurrent !== 'function'
            || turnManager.isTurnFlowGenerationCurrent(generation))
            && this.game.year === expectedYear
            && this.game.month === expectedMonth;
        // 呼出し元から渡された実施月と実際のゲーム月がずれた古い処理を開始しない。
        if (!isCurrentFlow() || (expectedMonth !== undefined && Number(expectedMonth) !== Number(month))) return;
        let staffingProcessed = 0;
        // 初回の分割待ちは従来どおり4勢力後に確保し、以後は実際の
        // 処理時間に応じてブラウザへ制御を返す。軽い勢力にも毎回
        // 固定タイマーを挟まず、負荷の高い勢力では8msを目安に分割する。
        const nowForYield = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now() : Date.now());
        let lastStaffingYieldAt = null;

        for (const clan of this.game.clans) {
            if (!isCurrentFlow()) return;
            if (clan.id === 0 || clan.isDestroyed || clan.id === playerClanId) continue;

            // 四半期だけの全国処理なので、実機停止時にどの勢力の人事で止まったかを1勢力1回だけ記録します。
            if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                this.game.writeSystemDiagnostic(`month_start:staffing:clan_${clan.id}`);
            }

            const daimyo = this.game.getBusho(clan.leaderId);
            if (daimyo && daimyo.castleId) {
                const daimyoCastle = this.game.getCastle(daimyo.castleId);
                if (daimyoCastle) this.relocateDaimyo(daimyoCastle, daimyo);
            }

            if (month === 1) {
                let changed = true;
                let loopCount = 0;
                while (changed && loopCount < 10) {
                    const disbanded = this.checkLegionDisband(clan.id);
                    const created = this.createNewLegionIfNeeded(clan.id);
                    changed = Boolean(disbanded || created);
                    loopCount++;
                }
            } else {
                let created = true;
                let loopCount = 0;
                while (created && loopCount < 10) {
                    created = this.createNewLegionIfNeeded(clan.id);
                    loopCount++;
                }
            }

            staffingProcessed++;
            if (staffingProcessed === 4 || (lastStaffingYieldAt !== null && nowForYield() - lastStaffingYieldAt >= 8)) {
                await new Promise(resolve => setTimeout(resolve, 0));
                lastStaffingYieldAt = nowForYield();
                if (!isCurrentFlow()) return;
            }
        }
    }

}