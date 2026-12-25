/**
 * ai_operation.js - AIの作戦（長期計画）システム
 * 大名家ごとの作戦（攻撃、防衛、集結、内政）の立案・準備・実行の管理
 */

class AIOperationManager {
    constructor(game) {
        this.game = game;
        this.operations = {};
        // ★追加：徴兵用のお城を記憶しておく箱です
        this.draftBases = {}; 
        // ★追加：各大名の各軍団に作戦の方針を持たせるための箱です
        this.grandObjectives = {};
        // ★今回追加：各大名家の過去60ヶ月分の所持拠点を記憶する箱です
        this.historyOwnedCastles = {};
    }

    save() {
        return {
            operations: this.operations,
            draftBases: this.draftBases, // ★追加：セーブデータに残します
            grandObjectives: this.grandObjectives, // ★追加：方針もセーブに残します
            historyOwnedCastles: this.historyOwnedCastles // ★今回追加：過去の所持拠点もセーブに残します
        };
    }

    load(data) {
        this.operations = data.operations;
        this.draftBases = data.draftBases;
        this.grandObjectives = data.grandObjectives;
        this.historyOwnedCastles = data.historyOwnedCastles;
    }

    // 新しいゲームでは、前ゲームの作戦・徴兵拠点・大方針・旧所領履歴をすべて破棄する。
    resetAllState() {
        this.operations = {};
        this.draftBases = {};
        this.grandObjectives = {};
        this.historyOwnedCastles = {};
    }

    // ★Round6：軍団が解散・国主不在になった時、その軍団専用の作戦メモをまとめて片付けます。
    // operationsだけを消すとgrandObjectivesやdraftBasesが同じ軍団Noの再利用時に残るため、3種類を一括処理します。
    clearLegionPlanning(clanId, legionId) {
        clanId = Number(clanId);
        legionId = Number(legionId || 0);

        const clearFrom = (store) => {
            if (!store || !store[clanId]) return;
            delete store[clanId][legionId];
            if (Object.keys(store[clanId]).length === 0) {
                delete store[clanId];
            }
        };

        clearFrom(this.operations);
        clearFrom(this.draftBases);
        clearFrom(this.grandObjectives);
    }

    // 軍団新設では作戦だけ、大名交代・滅亡では大目標も白紙に戻す。
    // 徴兵拠点・旧所領履歴は従来の存続条件に従い、ここでは破棄しない。
    invalidateClanPlanning(clanId, { resetObjectives = false } = {}) {
        delete this.operations[clanId];
        if (resetObjectives) delete this.grandObjectives[clanId];
    }

    // 単一作戦の終了。軍団の大目標・徴兵拠点・他の作戦は保持する。
    // 出撃処理が参照していた作戦には従来どおり完了状態を記録する。
    retireOperation(clanId, legionId, completedOperation = null) {
        if (completedOperation) completedOperation.status = '完了';
        delete this.operations[clanId][legionId];
    }

    // 所有変更に関係する攻撃・調略目標を整理する。所有変更側は作戦データを書き換えない。
    onCastleOwnerChanged(castleId) {
        if (!this.operations) return;
        const usesCastle = target => (target.isKunishuTarget === false && target.targetId === castleId)
            || target.stagingBase === castleId || target.supportBase === castleId;
        for (const clanIdStr in this.operations) {
            const clanId = Number(clanIdStr);
            const opDict = this.operations[clanId];
            for (const legionIdStr in opDict) {
                const legionId = Number(legionIdStr);
                const op = opDict[legionId];
                const hasAttackTargets = op.type === '攻撃' && op.attackTargets?.length > 0;
                const attackRelated = op.type === '攻撃' && (hasAttackTargets
                    ? op.attackTargets.some(usesCastle) : usesCastle(op));
                const sabotageRelated = op.sabotageTargets?.some(t => t.castleId === castleId);
                if (!attackRelated && !sabotageRelated) continue;

                if (op.sabotageTargets?.length > 0) {
                    op.sabotageTargets = op.sabotageTargets.filter(t => t.castleId !== castleId);
                }
                if (op.type !== '攻撃') continue;
                if (!hasAttackTargets) {
                    if (attackRelated) this.retireOperation(clanId, legionId);
                    continue;
                }

                op.attackTargets = op.attackTargets.filter(t => !usesCastle(t));
                let foundValid = false;
                while (op.attackTargets.length > 0) {
                    const next = op.attackTargets[0];
                    // 現行目標が残っていれば準備の進捗をそのまま維持する。
                    if (next.targetId === op.targetId && next.isKunishuTarget === op.isKunishuTarget
                        && next.stagingBase === op.stagingBase) {
                        foundValid = true;
                        break;
                    }
                    const targetCastle = next.isKunishuTarget ? null : this.game.getCastle(next.targetId);
                    const stagingCastle = this.game.getCastle(next.stagingBase);
                    const isTargetOk = next.isKunishuTarget || (targetCastle && targetCastle.ownerClan !== clanId);
                    const isBaseOk = stagingCastle && stagingCastle.ownerClan === clanId;
                    if (isTargetOk && isBaseOk) {
                        foundValid = true;
                        op.targetId = next.targetId;
                        op.isKunishuTarget = next.isKunishuTarget;
                        op.stagingBase = next.stagingBase;
                        op.supportBase = next.supportBase;
                        op.requiredForce = next.requiredForce;
                        op.requiredRice = next.requiredRice;
                        op.turnsRemaining = next.turnsRemaining;
                        op.maxTurns = next.maxTurns;
                        op.status = next.turnsRemaining <= 0 ? '実行中' : '準備中';
                        break;
                    }
                    op.attackTargets.shift();
                }
                if (!foundValid) this.retireOperation(clanId, legionId);
            }
        }
    }

    // 出撃元の操作・委任設定は作戦策定と実行直前で同じ判定を使う。
    // 他家AIの委任UI設定は判断に用いず、プレイヤーの直轄城はAIの出撃元にしない。
    canUseAsAttackBase(castle) {
        if (!castle) return false;
        if (Number(castle.ownerClan) !== Number(this.game.playerClanId)) return true;
        return castle.isDelegated === true && castle.allowAttack === true;
    }

    // 評定方針に反する既存の攻撃作戦だけを即時整理します。
    // 方針の意味判定は LegionPolicySystem、作戦データの破棄は作戦専門部署で担当します。
    reconcileLegionPolicy(clanId, legionId) {
        clanId = Number(clanId);
        legionId = Number(legionId || 0);
        const clanOps = this.operations && this.operations[clanId];
        const op = clanOps ? clanOps[legionId] : null;
        if (!op || op.type !== '攻撃') return true;
        if (!this.game.legionPolicySystem || this.game.legionPolicySystem.isOperationAllowed(clanId, legionId, op)) return true;

        this.retireOperation(clanId, legionId);
        const logInfo = this.getOperationLogInfo(clanId, legionId);
        console.log(`${logInfo.clanName} (軍団長: ${logInfo.commanderName}) の攻撃作戦を、評定方針に従って中止しました。`);
        return false;
    }

    async onClanBecameAIControlled(clanId) {
        clanId = Number(clanId || 0);
        if (!clanId || !this.game.getClan(clanId)) return;
        // プレイヤー時は月次作戦会議から除外される直轄軍団0だけ、観戦開始時にAI用作戦を補う。
        if (!this.operations[clanId]) this.operations[clanId] = {};
        if (!this.operations[clanId][0] && this.game.getClanCastles(clanId).some(c => Number(c.legionId || 0) === 0)) {
            await this.generateOperation(clanId, 0);
        }
    }

    onClanBecamePlayerControlled(clanId) {
        clanId = Number(clanId || 0);
        if (!clanId) return;
        // 直轄はプレイヤー自身が判断するため、観戦中にAIが作った直轄作戦を残さない。
        this.clearLegionPlanning(clanId, 0);
        // 非直轄軍団はAI運用を継続するが、以前の評定命令がある場合は復帰時点で再適用する。
        for (let legionNo = 1; legionNo <= 8; legionNo++) {
            if (this.isActiveLegion(clanId, legionNo)) this.reconcileLegionPolicy(clanId, legionNo);
        }
    }

    // ★Round6：非直轄軍団が「現在も有効な軍団」かを一元判定します。
    isActiveLegion(clanId, legionId) {
        clanId = Number(clanId);
        legionId = Number(legionId || 0);
        if (legionId === 0) return true;
        if (!this.game.legions) return false;

        const legion = this.game.getLegionByClanNo(clanId, legionId);
        if (!legion || Number(legion.commanderId || 0) <= 0) return false;

        const commander = this.game.getBusho(legion.commanderId);
        return !!(
            commander &&
            window.BushoStatusRules.isActive(commander) &&
            Number(commander.clan) === clanId
        );
    }

    // 所領を持つ有効軍団を、最初の拠点の出現順で抽出する。
    // 大目標一括設定と月次作戦で同じ軍団資格・番号正規化を使う。
    _getActiveOwnedLegionIds(clanId, clanCastles) {
        const ownedIds = new Set();
        for (const castle of clanCastles) ownedIds.add(Number(castle.legionId || 0));
        const activeIds = [];
        for (const legionId of ownedIds) {
            if (legionId === 0 || this.isActiveLegion(clanId, legionId)) activeIds.push(legionId);
        }
        return activeIds;
    }

    // 隣接資格の正本はMapGraphServiceの双方向索引。ただしAIの同点候補順には
    // 元の隣接配列順が使われていたため、従来の記載順を先に並べ、逆向きのみの辺を後置する。
    // 単独テストの軽量fixtureなどmapGraph未初期化時だけ元配列をそのまま利用する。
    _getAdjacentIds(castle) {
        if (!castle) return [];
        const recorded = Array.isArray(castle.adjacentCastleIds) ? castle.adjacentCastleIds : [];
        if (!this.game.mapGraph || typeof this.game.mapGraph.getAdjacentIds !== 'function') return recorded;
        const graphIds = this.game.mapGraph.getAdjacentIds(castle);
        if (!recorded.length) return graphIds;
        const validIds = new Set(graphIds.map(Number));
        const seen = new Set();
        const ordered = [];
        for (const rawId of recorded) {
            const id = Number(rawId);
            if (validIds.has(id) && !seen.has(id)) {
                ordered.push(id);
                seen.add(id);
            }
        }
        for (const rawId of graphIds) {
            const id = Number(rawId);
            if (!seen.has(id)) {
                ordered.push(id);
                seen.add(id);
            }
        }
        return ordered;
    }

    // AIの国内平定進捗と攻撃立案は同じ敵対・鎮圧資格を使う。
    _isHostileSubjugationTarget(kunishu, clanId, originCastle, connectedCastleIds) {
        return window.DiplomacyRules.isHostile(window.DiplomacyRules.getBasicStatusForSentiment(kunishu.getRelation(clanId)))
            && this.game.kunishuSystem.getSubjugationEligibility(kunishu, clanId, originCastle, connectedCastleIds).eligible;
    }

    // 国内平定の進捗は「攻撃可能な諸勢力」の数を示す。
    // 出撃元にいる候補だけを数えるので、接続領域はその拠点自身で十分。
    // 鎮圧可否（商人・壊滅・到達条件）はKunishuSystemを唯一の正本とする。
    _countPacificationTargets(clanId, castles) {
        const kunishuSystem = this.game.kunishuSystem;
        let count = 0;
        for (const castle of castles) {
            const connectedCastleIds = new Set([Number(castle.id)]);
            const candidates = kunishuSystem.getKunishusInCastle(castle.id);
            for (const kunishu of candidates) {
                if (this._isHostileSubjugationTarget(kunishu, clanId, castle, connectedCastleIds)) {
                    count++;
                }
            }
        }
        return count;
    }

    // 長期方針の目標数は、全軍団への配布・月次評価・新規立案で同じ正本を使う。
    // 外交上の「友好」と自領の除外は、作戦目標に共通する資格判定。
    _isNonFriendlyObjectiveOwner(clanId, ownerClanId) {
        const rel = this.game.getRelation(clanId, ownerClanId);
        return !rel || !window.DiplomacyRules.isFriendly(rel.status);
    }

    // 地方・国の兵力評価は残目標数と同じ非友好判定を用いる。照会順も維持する。
    _sumNonFriendlyTerritorySoldiers(clanId, castles) {
        let soldiers = 0;
        for (const castle of castles) {
            if (castle.ownerClan !== clanId && this._isNonFriendlyObjectiveOwner(clanId, castle.ownerClan)) {
                soldiers += castle.soldiers;
            }
        }
        return soldiers;
    }

    _countGrandObjectiveTargets(clanId, objectiveType, targetId, legionCastles = []) {
        if (objectiveType === '大名攻略') {
            return this.game.getClanCastles(targetId).length;
        }
        if (objectiveType === '地方統一' || objectiveType === '国攻略') {
            const castles = objectiveType === '地方統一'
                ? this.game.getRegionCastles(targetId) : this.game.getProvinceCastles(targetId);
            let count = 0;
            for (const castle of castles) {
                if (castle.ownerClan !== clanId && this._isNonFriendlyObjectiveOwner(clanId, castle.ownerClan)) count++;
            }
            return count;
        }
        if (objectiveType === '反攻作戦') {
            const pastOwnedIds = this.getPastOwnedCastleIds(clanId);
            const currentOwnedIds = new Set(this.game.getClanCastles(clanId).map(c => c.id));
            let count = 0;
            for (const id of pastOwnedIds) {
                if (currentOwnedIds.has(id)) continue;
                const castle = this.game.getCastle(id);
                if (castle && this._isNonFriendlyObjectiveOwner(clanId, castle.ownerClan)) count++;
            }
            return count;
        }
        if (objectiveType === '国内平定') {
            return this._countPacificationTargets(clanId, legionCastles);
        }
        return 0;
    }

    // 過去の所領履歴を重複のないID集合として取得する唯一の窓口。
    // 作戦評価とAI攻撃判断の双方から呼ばれ、月次履歴の更新後は毎回取り直す。
    // 履歴配列の記録順とID型を変えず、新しいSetを返す（キャッシュしない）。
    getPastOwnedCastleIds(clanId) {
        const history = (this.historyOwnedCastles && this.historyOwnedCastles[clanId]) || [];
        const ids = new Set();
        history.forEach(list => list.forEach(id => ids.add(id)));
        return ids;
    }

    // ★追加：特定の大名勢力のすべての軍団に、一括で方針を持たせる一元化ロジックです！
    setGrandObjectiveToAllLegions(clanId, objectiveType, targetId, turnCount) {
        if (!this.grandObjectives) this.grandObjectives = {};
        if (!this.grandObjectives[clanId]) this.grandObjectives[clanId] = {};

        const clanCastles = this.game.getClanCastles(clanId);
        const myCastleCount = clanCastles.length;
        
        // その大名家が持っているすべての軍団ID（0の直轄や1～8の軍団）を重複なく集めます
        const legionIds = this._getActiveOwnedLegionIds(clanId, clanCastles);

        // 国内平定だけは軍団別に数えるため、共通の目標数判定を軍団内で再評価する。
        const initialTargetCount = objectiveType === '国内平定' ? 0 :
            this._countGrandObjectiveTargets(clanId, objectiveType, targetId);

        // 見つかったすべての軍団に、方針をセットします！
        for (const legionId of legionIds) {
            let legionTargetCount = initialTargetCount;
            // 国内平定だけは、自軍団の領内にいる諸勢力の数を数えるので軍団ごとに計算します
            if (objectiveType === '国内平定') {
                const legionCastles = clanCastles.filter(c => c.legionId === legionId);
                legionTargetCount = this._countGrandObjectiveTargets(clanId, objectiveType, targetId, legionCastles);
            }

            this.grandObjectives[clanId][legionId] = {
                type: objectiveType,
                targetClanId: objectiveType === '大名攻略' ? targetId : 0,
                targetProvId: objectiveType === '国攻略' ? targetId : 0,
                targetRegionId: objectiveType === '地方統一' ? targetId : 0,
                turnCount: turnCount,
                historyTargetCount: [legionTargetCount], // 目標の初期数を記憶させます
                prevMyCastleCount: myCastleCount // 自分の拠点数を記憶させます
            };
        }
    }

    // ★追加：すべての作戦を巡回して、不正なデータ（矛盾）がないか健康診断をする魔法です！
    validateAllOperations() {
        for (const clanIdStr in this.operations) {
            const clanId = Number(clanIdStr);
            const clanOps = this.operations[clanId];
            if (!clanOps || typeof clanOps !== 'object') {
                delete this.operations[clanId];
                continue;
            }

            const legionKeys = Object.keys(clanOps);
            if (legionKeys.length === 0) continue;
            // 同期診断中は勢力自体を変更しない。軍団ごとに同じ勢力を検索しない。
            const clan = typeof this.game.getClan === 'function'
                ? this.game.getClan(clanId)
                : this.game.clans.find(c => Number(c.id) === clanId);
            for (const legionIdStr of legionKeys) {
                const legionId = Number(legionIdStr);
                const op = clanOps[legionId];
                let isInvalid = false;
                let invalidReason = '';

                if (!clan || clan.id === 0 || clan.isDestroyed) {
                    isInvalid = true;
                    invalidReason = '勢力消滅';
                } else if (!op || typeof op !== 'object') {
                    isInvalid = true;
                    invalidReason = '作戦データ欠損';
                } else if (legionId !== 0 && !this.isActiveLegion(clanId, legionId)) {
                    // イベント・死亡・軍団再編で作戦より先に軍団が消えた正常な後片付け対象です
                    const logInfo = this.getOperationLogInfo(clanId, legionId);
                    console.info(`【AI作戦整理】${logInfo.clanName} の旧軍団${legionId}の作戦記録(${op.type || '不明'})を整理しました。`);
                    this.clearLegionPlanning(clanId, legionId);
                    continue;
                } else {
                    if (op.type === '攻撃') {
                        if (!op.stagingBase || isNaN(op.requiredForce) || isNaN(op.requiredRice) || isNaN(op.turnsRemaining) || isNaN(op.maxTurns)) {
                            isInvalid = true;
                            invalidReason = '攻撃作戦の数値/出撃元不整合';
                        } else {
                            const stagingCastle = this.game.getCastle(op.stagingBase);
                            if (!stagingCastle ||
                                Number(stagingCastle.ownerClan) !== clanId ||
                                Number(stagingCastle.legionId || 0) !== legionId) {
                                isInvalid = true;
                                invalidReason = '出撃元の所属変更';
                            }
                        }
                    } else if (op.type === '外交' || op.type === '内政') {
                        if (isNaN(op.turnsRemaining) || isNaN(op.maxTurns)) {
                            isInvalid = true;
                            invalidReason = '期間データ不整合';
                        }
                    } else {
                        isInvalid = true;
                        invalidReason = '未知の作戦種別';
                    }
                }

                if (isInvalid) {
                    const logInfo = this.getOperationLogInfo(clanId, legionId);
                    console.warn(`【AI自己診断】${logInfo.clanName} (軍団長: ${logInfo.commanderName}) の不正な作戦データ(${op ? op.type : '不明'} / ${invalidReason})を検知したため、破棄しました。`);
                    this.clearLegionPlanning(clanId, legionId);
                }
            }
        }
    }

    async processMonthlyOperations() {
        // ★追加：毎月の作戦会議を始める前に、まず全体の健康診断を行います！
        this.validateAllOperations();
        const isPC = typeof document !== 'undefined' && document.body && document.body.classList.contains('is-pc');
        const turnManager = this.game && this.game.turnManager;
        const turnFlowGeneration = turnManager && typeof turnManager.captureTurnFlowGeneration === 'function'
            ? turnManager.captureTurnFlowGeneration()
            : null;
        const isCurrentFlow = () => {
            if (!this.game || this.game.phase !== 'game' || this.game.isRestoringSave) return false;
            if (turnFlowGeneration !== null && turnManager && typeof turnManager.isTurnFlowGenerationCurrent === 'function') {
                return turnManager.isTurnFlowGenerationCurrent(turnFlowGeneration);
            }
            return true;
        };
        let processedLegions = 0;
        // 月初の作戦生成は最初の勢力で描画機会を渡し、その後も約8msの
        // 同期処理ごとにブラウザへ制御を返す。計算の軽い勢力にも一律で
        // タイマーを挟むと、ブラウザのタイマー間隔制限が月全体に累積する。
        // 実際のAI判断・勢力順・スマホの軍団単位の分割は変更しない。
        const nowForYield = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now() : Date.now());
        let lastClanYieldAt = -Infinity;

        for (const clan of this.game.clans) {
            // 無所属・滅亡勢力では作戦計算も画面更新も行わないため、待機予約自体を省く。
            // 生存勢力の描画機会とawait後の失効・滅亡再判定は従来どおり保持する。
            if (clan.id === 0 || clan.isDestroyed) {
                if (!isCurrentFlow()) return;
                continue;
            }
            if (nowForYield() - lastClanYieldAt >= 8) {
                await new Promise(resolve => setTimeout(resolve, 0));
                lastClanYieldAt = nowForYield();
            }
            if (!isCurrentFlow()) return;
            if (clan.id === 0 || clan.isDestroyed) continue;
            // 実機診断は月初の古い253/252表示ではなく、作戦更新中の勢力を直接残します。
            if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                this.game.writeSystemDiagnostic(`month_start:operations:clan_${clan.id}`);
            }

            const isPlayerClan = (clan.id === this.game.playerClanId);

            // ★変更：外交などの全体方針は、プレイヤー大名家以外の時だけAIに考えさせます
            if (!isPlayerClan) {
                // 月初の外交的不満を更新し、同じ前線情報で外交計画を立てる。
                const expansionFrontier = this.decreaseSentimentForHighTension(clan.id);

                // 友好度は更新されても隣接勢力の顔ぶれは変わらないため、同じ順序で渡す。
                // 外交状態の判定は後段の専門処理で改めて行う。
                this.thinkMonthlyDiplomacy(clan, expansionFrontier);
            }
            if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                this.game.writeSystemDiagnostic(`month_start:operations:clan_${clan.id}:diplomacy_done`);
            }
            
            // ★今回追加：過去60ヶ月分の所持拠点を記憶する魔法です
            if (!this.historyOwnedCastles) this.historyOwnedCastles = {};
            if (!this.historyOwnedCastles[clan.id]) this.historyOwnedCastles[clan.id] = [];
            
            // 現在の所持拠点を調べてリストの先頭に追加します
            // 履歴と直後の軍団別集計は、同じ同期区間の所領一覧を共用する。
            const myCastles = this.game.getClanCastles(clan.id);
            const currentCastleIds = myCastles.map(c => c.id);
            this.historyOwnedCastles[clan.id].unshift(currentCastleIds);
            
            // もし記憶が60ヶ月分を超えたら、一番古い記憶（最後尾）を消します
            if (this.historyOwnedCastles[clan.id].length > 60) {
                this.historyOwnedCastles[clan.id].pop();
            }
            
            if (!this.operations[clan.id]) {
                this.operations[clan.id] = {};
            }
            if (!this.draftBases[clan.id]) {
                this.draftBases[clan.id] = {};
            }

            // ★修正：数値の0と文字の"0"が混ざって重複しないように、必ず数値(Number)に統一します！
            const legionIds = this._getActiveOwnedLegionIds(clan.id, myCastles);
            // 軍団ごとのfilterを月次作戦ループ内で繰り返さない。Mapのkeyは数値legionIdなので、
            // c.legionId === legionId だった従来の厳密比較（文字列"1"は不一致）もそのまま維持する。
            const castlesByLegionId = new Map();
            legionIds.forEach(legionId => castlesByLegionId.set(legionId, []));
            myCastles.forEach(c => {
                if (castlesByLegionId.has(c.legionId)) castlesByLegionId.get(c.legionId).push(c);
            });

            for (const legionId of legionIds) {
                // await中に軍団が解散・再編されても旧軍団の計画を再開しない。
                // 既存の軍団実体と国主IDを照合し、独立した世代カウンタは設けない。
                const planningLegion = legionId === 0 ? null : this.game.getLegionByClanNo(clan.id, legionId);
                const planningCommanderId = planningLegion ? Number(planningLegion.commanderId || 0) : 0;
                const isLegionCurrent = () => legionId === 0 || (
                    this.isActiveLegion(clan.id, legionId)
                    && this.game.getLegionByClanNo(clan.id, legionId) === planningLegion
                    && Number(planningLegion.commanderId || 0) === planningCommanderId
                );
                processedLegions++;
                // 古いスマホでは一勢力が複数軍団を持つ時も連続CPU時間を切ります。
                if (!isPC && processedLegions % 2 === 0) {
                    await new Promise(resolve => setTimeout(resolve, 0));
                    if (!isCurrentFlow()) return;
                }
                if (!isLegionCurrent()) continue;
                // ★追加：プレイヤー大名家で、かつ直轄（ID0）の場合は、勝手に作戦を立てないようにスキップします！
                if (isPlayerClan && legionId === 0) continue;

                const myLegionCastles = castlesByLegionId.get(legionId) || [];

                // ★ここから追加：方針のカウントと成果チェック
                if (!this.grandObjectives) this.grandObjectives = {};
                if (!this.grandObjectives[clan.id]) this.grandObjectives[clan.id] = {};
                
                const grandObj = this.grandObjectives[clan.id][legionId];
                if (grandObj) {
                    const currentMyCastleCount = myCastles.length;
                    
                    // 前月よりも自拠点の数が減っていたら方針を消去して再考
                    if (currentMyCastleCount < grandObj.prevMyCastleCount) {
                        delete this.grandObjectives[clan.id][legionId];
                    } else {
                        grandObj.prevMyCastleCount = currentMyCastleCount;
                        
                        const objectiveTargetId = grandObj.type === '大名攻略' ? grandObj.targetClanId :
                            grandObj.type === '地方統一' ? grandObj.targetRegionId : grandObj.targetProvId;
                        const currentTargetCount = this._countGrandObjectiveTargets(
                            clan.id, grandObj.type, objectiveTargetId, myLegionCastles);

                        const needsTerritoryRoute = grandObj.type === '大名攻略' || grandObj.type === '地方統一'
                            || grandObj.type === '国攻略' || grandObj.type === '反攻作戦';
                        // 達成済み・友好化済みの目標には到達探索が不要。国内平定は別の資格判定を使う。
                        let shouldCancel = currentTargetCount === 0 && (needsTerritoryRoute || grandObj.type === '国内平定');
                        if (!shouldCancel && grandObj.type === '大名攻略') {
                            shouldCancel = !this._isNonFriendlyObjectiveOwner(clan.id, grandObj.targetClanId);
                        }

                        if (!shouldCancel && needsTerritoryRoute) {
                            // 同一軍団の連結領域を一度ずつ探索する。結果の寿命はこの方針判定だけ。
                            const reachableEnemyCastleIds = new Set();
                            const visitedForRoute = new Set();
                            for (const myC of myLegionCastles) {
                                if (visitedForRoute.has(myC.id)) continue;
                                const territory = MapGraphService.getReachableTerritory(this.game, myC, true);
                                territory.myCastles.forEach(c => visitedForRoute.add(c.id));
                                territory.enemyCastles.forEach(c => reachableEnemyCastleIds.add(c.id));
                            }

                            if (grandObj.type === '大名攻略') {
                                shouldCancel = !this.game.getClanCastles(grandObj.targetClanId)
                                    .some(c => reachableEnemyCastleIds.has(c.id));
                            } else if (grandObj.type === '地方統一' || grandObj.type === '国攻略') {
                                const targetCastles = grandObj.type === '地方統一'
                                    ? this.game.getRegionCastles(grandObj.targetRegionId)
                                    : this.game.getProvinceCastles(grandObj.targetProvId);
                                // 外交データは照会時に遅延初期化される。全候補の照会順を維持する。
                                let hasRoute = false;
                                for (const castle of targetCastles) {
                                    if (castle.ownerClan !== clan.id
                                        && this._isNonFriendlyObjectiveOwner(clan.id, castle.ownerClan)
                                        && !hasRoute && reachableEnemyCastleIds.has(castle.id)) hasRoute = true;
                                }
                                shouldCancel = !hasRoute;
                            } else {
                                // 反攻作戦は旧所領のうち、現在の自領と友好勢力を除く。
                                const pastOwnedSet = this.getPastOwnedCastleIds(clan.id);
                                const currentMyCastleIds = new Set(this.game.getClanCastles(clan.id).map(c => c.id));
                                let hasRoute = false;
                                for (const cid of pastOwnedSet) {
                                    if (currentMyCastleIds.has(cid)) continue;
                                    const tgtC = this.game.getCastle(cid);
                                    if (tgtC && this._isNonFriendlyObjectiveOwner(clan.id, tgtC.ownerClan)
                                        && reachableEnemyCastleIds.has(tgtC.id)) {
                                        hasRoute = true;
                                        break;
                                    }
                                }
                                shouldCancel = !hasRoute;
                            }
                        }

                        if (shouldCancel) {
                            delete this.grandObjectives[clan.id][legionId];
                        } else {
                            // 過去の履歴の最後（前月）よりも数が減っていたらターンをリセット
                            if (grandObj.historyTargetCount && grandObj.historyTargetCount.length > 0) {
                                const lastCount = grandObj.historyTargetCount[grandObj.historyTargetCount.length - 1];
                                if (currentTargetCount < lastCount) {
                                    grandObj.turnCount = 24;
                                } else {
                                    grandObj.turnCount--;
                                }
                            } else {
                                grandObj.turnCount--;
                            }
    
                            if (!grandObj.historyTargetCount) grandObj.historyTargetCount = [];
                            grandObj.historyTargetCount.push(currentTargetCount);
                            
                            // 過去24回分毎月覚えておく
                            if (grandObj.historyTargetCount.length > 24) {
                                grandObj.historyTargetCount.shift();
                            }
    
                            // 24ヶ月成果が出なかったら消去
                            if (grandObj.turnCount <= 0) {
                                delete this.grandObjectives[clan.id][legionId];
                            }
                        }
                    }
                }
                // ★ここまで追加

                // 評定で今月の方針が変わっていた場合、古い攻撃作戦を持ち越しません。
                this.reconcileLegionPolicy(clan.id, legionId);

                const operationAction = !this.operations[clan.id][legionId] ? 'generate' : 'update';
                if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                    this.game.writeSystemDiagnostic(`month_start:operations:clan_${clan.id}:legion_${legionId}:${operationAction}_start`);
                }
                if (operationAction === 'generate') {
                    await this.generateOperation(clan.id, legionId);
                } else {
                    await this.updateOperation(clan.id, legionId);
                }
                if (!isCurrentFlow()) return;
                if (!isLegionCurrent()) continue;
                if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                    this.game.writeSystemDiagnostic(`month_start:operations:clan_${clan.id}:legion_${legionId}:operation_done`);
                }

                // r299実機停止記録がoperation_doneで残ったため、重い作戦生成の一時配列が
                // GC可能になった直後に古いスマホだけ一度息継ぎします。AI判断・作戦内容は変えません。
                if (!isPC) {
                    await new Promise(resolve => setTimeout(resolve, 0));
                    if (!isCurrentFlow()) return;
                }
                if (!isLegionCurrent()) continue;

                // ★追加：作戦とは別に、毎月「徴兵用のお城」を考えて選びます！
                if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                    this.game.writeSystemDiagnostic(`month_start:operations:clan_${clan.id}:legion_${legionId}:draft_base_start`);
                }
                this.selectDraftBase(clan.id, legionId, myLegionCastles);
                if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                    this.game.writeSystemDiagnostic(`month_start:operations:clan_${clan.id}:legion_${legionId}:draft_base_done`);
                }
            }
            if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                this.game.writeSystemDiagnostic(`month_start:operations:clan_${clan.id}:done`);
            }
        }
    }

    // 月初不満と外交計画は同一の構造的前線を共有する。既存のAI隣接順を保つ。
    decreaseSentimentForHighTension(clanId) {
        const frontier = this.game.diplomacyManager.getAIExpansionFrontier(clanId, castle => this._getAdjacentIds(castle));
        this.game.diplomacyManager.decreaseAIHighTension(clanId, frontier);
        return frontier;
    }

    // ★ここから追加：徴兵用の拠点を選ぶ魔法です
    selectDraftBase(clanId, legionId, precomputedLegionCastles = null) {
        // まずは前の月の記憶を消しておきます
        this.draftBases[clanId][legionId] = null;

        // 月次作戦ループですでに同じ軍団城配列を持っている場合は再filterしません。
        // 所有権・軍団所属は作戦生成では変化しないため、選定集合と順序は従来と同一です。
        const myClanCastles = Array.isArray(precomputedLegionCastles)
            ? precomputedLegionCastles
            : this.game.getClanCastles(clanId).filter(c => c.legionId === legionId);
        // お城が1つしかない時は、輸送できないので選びません！
        if (myClanCastles.length <= 1) return; 

        let startCastle;
        const op = this.operations[clanId][legionId];

        // 攻撃作戦中なら出撃元、それ以外は同軍団の大名所在城を優先する。
        if (op && op.type === '攻撃' && op.stagingBase) {
            startCastle = this.game.getCastle(op.stagingBase);
        } else {
            const daimyo = this.game.getClanDaimyo(clanId);
            const daimyoCastle = daimyo && daimyo.castleId ? this.game.getCastle(daimyo.castleId) : null;
            startCastle = daimyoCastle && daimyoCastle.legionId === legionId
                ? daimyoCastle : this.game.getCastle(myClanCastles[0].id);
        }
        if (!startCastle) return;

        // スタート地点から、道が繋がっている自分のお城を探し出します（飛び地対策）
        const checkedCastleIds = new Set();
        const searchQueue = [startCastle];
        let searchHead = 0;
        let bestCastle = null;
        let maxPopulation = -1;
        checkedCastleIds.add(startCastle.id);

        while (searchHead < searchQueue.length) {
            const current = searchQueue[searchHead++];
            // 探索順のまま最大人口を選ぶ。同点では先着を維持し、別の到達一覧は作らない。
            const population = current.population;
            if (population > maxPopulation) {
                maxPopulation = population;
                bestCastle = current;
            }

            const adjacentIds = this._getAdjacentIds(current);
            if (adjacentIds.length) {
                adjacentIds.forEach(adjId => {
                    // 同期探索中は所有・軍団が変わらないため、資格外の隣接城も再照会しない。
                    if (checkedCastleIds.has(adjId)) return;
                    checkedCastleIds.add(adjId);
                    const c = this.game.getCastle(adjId);
                    if (c && c.ownerClan === clanId && c.legionId === legionId) {
                        searchQueue.push(c);
                    }
                });
            }
        }

        // 決まったら、記憶の箱にしまいます
        if (bestCastle) {
            this.draftBases[clanId][legionId] = bestCastle.id;
        }
    }

    // ★今回追加：毎月1回だけ、大名家として外交の狙いを1つに絞って覚えておく魔法です！
    thinkMonthlyDiplomacy(clan, expansionFrontier = null) {
        // 一旦、今までの記憶を忘れます
        clan.currentDiplomacyTarget = null;

        const myClanId = clan.id;
        const myPower = this.game.aiEngine.getClanPrestige(myClanId);
        const myDaimyo = this.game.getClanDaimyo(myClanId) || { duty: 50, intelligence: 50 };
        const smartness = this.game.aiEngine.getAISmartness(myDaimyo.intelligence);

        // 毎月の不満更新で収集済みなら同じ順序の配列を使う。
        // 単独での外交判断も既存の入口を維持し、未指定時だけ再収集する。
        const frontier = expansionFrontier || this.game.diplomacyManager.getAIExpansionFrontier(myClanId, castle => this._getAdjacentIds(castle));
        const directNeighbors = frontier.neighborClanIds;
        let diplomacyCandidates = [...directNeighbors];

        // 従属先とは領地が離れていても主従関係そのものが外交経路になる。
        // 平和的な「従属→同盟」格上げや関係改善を検討できるよう、主家を候補へ必ず含める。
        for (const otherClan of this.game.clans) {
            if (!otherClan || Number(otherClan.id) <= 0 || Number(otherClan.id) === Number(myClanId) || otherClan.isDestroyed) continue;
            const rel = this.game.getRelation(myClanId, otherClan.id);
            if (rel && rel.status === window.GameConstants.DiplomacyStatus.SUBORDINATE && !diplomacyCandidates.includes(otherClan.id)) {
                diplomacyCandidates.push(otherClan.id);
            }
        }

        // ★追加：お隣さんの中で「敵対」している相手がいれば、さらにその向こう隣の勢力もリストに入れます！
        directNeighbors.forEach(neighborId => {
            const rel = this.game.getRelation(myClanId, neighborId);
            if (rel && rel.status === '敵対') {
                const enemyCastles = this.game.getClanCastles(neighborId);
                enemyCastles.forEach(enemyCastle => {
                    const adjacentIds = this._getAdjacentIds(enemyCastle);
                    if (adjacentIds.length) {
                        adjacentIds.forEach(adjId => {
                            const adjCastle = this.game.getCastle(adjId);
                            // 空き城(0)でもなく、自分でもなく、その敵対勢力自身でもないなら、リストに追加します！
                            if (adjCastle && adjCastle.ownerClan !== 0 && adjCastle.ownerClan !== myClanId && adjCastle.ownerClan !== neighborId) {
                                if (!diplomacyCandidates.includes(adjCastle.ownerClan)) {
                                    diplomacyCandidates.push(adjCastle.ownerClan);
                                }
                            }
                        });
                    }
                });
            }
        });

        // 出来上がったリストを、いつもの名前の箱に入れ直します
        const uniqueNeighbors = diplomacyCandidates;
        if (uniqueNeighbors.length === 0) return;

        const allyCount = this.game.diplomacyManager.getAllyCount(myClanId);
        // 最大脅威と相手ごとの推定値だけを使う。候補順のまま最大値を決め、同点は先着。
        const enemyThreatPowers = new Map();
        let mainThreatId = 0;
        let maxThreatPower = -Infinity;
        uniqueNeighbors.forEach(targetClanId => {
            const rel = this.game.getRelation(myClanId, targetClanId);
            const isProtected = rel && this.game.diplomacyManager.isNonAggression(rel.status);
            if (!isProtected) {
                const trueEnemyPower = this.game.aiEngine.getClanPrestige(targetClanId);
                const errorRange = GameMath.applyAIEstimateDifficulty(GameMath.calcStrategicEstimateErrorRange(myDaimyo.intelligence), myClanId, this.game.playerClanId, window.UserSettings?.difficulty, window.GameConfig?.AI?.AI?.DifficultyModifiers);
                const errorRate = GameMath.calcEstimateErrorRate(Math.random(), errorRange);
                const perceivedPower = trueEnemyPower * errorRate;
                enemyThreatPowers.set(targetClanId, perceivedPower);
                if (perceivedPower > maxThreatPower) {
                    maxThreatPower = perceivedPower;
                    mainThreatId = targetClanId;
                }
            }
        });

        // 優先度が高い順に並べたリストをもらいます
        const diplomacyTargets = this.game.diplomacyManager.getDiplomacyPriorityList(myClanId, uniqueNeighbors, mainThreatId);

        // 同期的な候補比較中だけ直接隣接の収集結果を共有する。次の月・勢力には持ち越さない。
        const decisionContext = {};
        // 全相手・全手段の資格と基礎重みを収集する。候補数で立案率を増幅させない。
        const candidates = [];
        for (const targetData of diplomacyTargets) {
            const targetId = targetData.clanId;
            const targetPower = this.game.aiEngine.getClanPrestige(targetId);
            const perceivedPower = enemyThreatPowers.get(targetId) ?? targetPower;
            for (const decision of this.game.diplomacyManager.collectAIDiplomacyCandidates(
                myClanId, targetId, myPower, targetPower, perceivedPower,
                myDaimyo.duty, smartness, targetData.isStrategicPartner, allyCount, frontier, decisionContext
            )) {
                candidates.push({ ...decision, targetId, priority: targetData.priority,
                    powerRatio: myPower / Math.max(1, perceivedPower), sentiment: this.game.getRelation(myClanId, targetId).sentiment });
            }
        }
        clan.currentDiplomacyTarget = this._selectMonthlyDiplomacyPlan(candidates);
    }

    // 月次計画の選択正本。緊急和睦は平時の抑制を受けず、前線圧力に応じて従来の基礎率を調整。
    // 通常外交は種類ごとの最大重みを年率から月率へ換算した枠内で競合させる。
    _selectMonthlyDiplomacyPlan(candidates) {
        if (!candidates.length) return null;
        const cfg = window.AIParams.AI.DiplomacyPlanning;
        const weightedPick = (items, weight, roll) => {
            let remaining = roll * items.reduce((sum, item) => sum + weight(item), 0);
            for (const item of items) {
                remaining -= weight(item);
                if (remaining < 0) return item;
            }
            return items[items.length - 1];
        };
        const urgent = candidates.filter(c => c.action === 'truce' || c.action === 'court_truce');
        let selected = null;
        const urgentWeight = c => c.weight * (cfg.UrgentPressureFloor + (1 - cfg.UrgentPressureFloor)
            * Math.max(0, Math.min(1, (c.score - cfg.TrucePressureThreshold) / (cfg.TrucePressureMax - cfg.TrucePressureThreshold))));
        if (urgent.length && Math.random() < Math.max(...urgent.map(urgentWeight))) {
            selected = weightedPick(urgent, urgentWeight, Math.random());
        }
        if (!selected) {
            const groups = new Map();
            for (const c of candidates) {
                if (c.action === 'truce' || c.action === 'court_truce') continue;
                const key = c.reason === 'vassal_peaceful_upgrade' ? c.reason : c.action;
                let need = 1;
                if (key === 'marriage') {
                    need = cfg.MarriageNeedFloor + (1 - cfg.MarriageNeedFloor) * Math.max(0, Math.min(1, 1 - c.powerRatio));
                } else if (key === 'alliance') {
                    // 閾値ぎりぎりの同盟を抑え、十分な親交があるほど重くする。
                    const readiness = Math.max(0, Math.min(1, (c.sentiment - (window.AIParams.AI.AllianceThreshold - 15)) / (100 - (window.AIParams.AI.AllianceThreshold - 15))));
                    need = cfg.AllianceReadinessFloor + (1 - cfg.AllianceReadinessFloor) * readiness;
                }
                const weight = c.weight * need;
                if (!(weight > 0)) continue;
                let group = groups.get(key);
                if (!group) {
                    group = { items: [], weight: 0, monthlyRate: GameMath.annualChanceToMonthly(cfg.AnnualChance[key]) };
                    groups.set(key, group);
                }
                group.items.push({ candidate: c, weight });
                group.weight = Math.max(group.weight, weight);
            }
            const choices = [...groups.values()];
            const rate = g => g.weight * g.monthlyRate;
            const total = choices.reduce((sum, g) => sum + rate(g), 0);
            if (total > 0) {
                const roll = Math.random();
                const chance = Math.min(cfg.RoutineMonthlyCap, total);
                if (roll < chance) {
                    const group = weightedPick(choices, rate, roll / chance);
                    selected = weightedPick(group.items, item => item.weight * Math.max(0.25, 1 + (item.candidate.priority || 0) / 500), Math.random()).candidate;
                }
            }
        }
        if (!selected) return null;
        const plan = { targetId: selected.targetId, action: selected.action, gold: selected.gold, reason: selected.reason || '' };
        if (selected.action === 'truce') plan.score = selected.score;
        return plan;
    }

    async generateOperation(clanId, legionId) {
        // スマホ向け分割待機の間にタイトル復帰・セーブ復元・次ターンへ移った場合、
        // 旧シナリオの判断結果を新しい作戦保存先に確定してはならない。
        // 保存先の同一性と既存TurnManagerの世代を利用し、独自の世代管理は増やさない。
        const planningStore = this.operations;
        // 軍団解散では全体のoperations参照は変わらないが、勢力別の箱だけが削除され得る。
        const clanPlanningStore = planningStore && planningStore[clanId];
        const planningLegion = Number(legionId) === 0 ? null : this.game.getLegionByClanNo(clanId, legionId);
        const planningCommanderId = planningLegion ? Number(planningLegion.commanderId || 0) : 0;
        const turnManager = this.game && this.game.turnManager;
        const turnFlowGeneration = turnManager && typeof turnManager.captureTurnFlowGeneration === 'function'
            ? turnManager.captureTurnFlowGeneration()
            : null;
        const isCurrentPlanning = () => {
            if (this.operations !== planningStore || !clanPlanningStore || this.operations[clanId] !== clanPlanningStore) return false;
            // 同じ軍団番号への国主再任命も、旧作戦の続行とは扱わない。
            if (Number(legionId) !== 0 && (
                !this.isActiveLegion(clanId, legionId)
                || this.game.getLegionByClanNo(clanId, legionId) !== planningLegion
                || Number(planningLegion.commanderId || 0) !== planningCommanderId
            )) return false;
            if (turnFlowGeneration !== null && turnManager && typeof turnManager.isTurnFlowGenerationCurrent === 'function'
                && !turnManager.isTurnFlowGenerationCurrent(turnFlowGeneration)) return false;
            // 観戦中に開始した直轄作戦が、プレイヤーへの復帰後に復活しないようにする。
            // プレイヤー直轄0を立案しない既存の月次方針と同じ判定にする。
            if (Number(legionId) === 0 && Number(clanId) === Number(this.game.playerClanId)) return false;
            return true;
        };

        // 地図の隣接構造は一度の作戦立案中は不変。
        // 各出撃元から重複して探索しても、元の接続順で組み立てる処理は拠点ごとに一度だけ。
        // 所有者・外交・兵力などの可変条件はここへ保存せず、従来どおり探索時に評価する。
        const operationAdjacentIds = new Map();
        const getOperationAdjacentIds = castle => {
            if (operationAdjacentIds.has(castle)) return operationAdjacentIds.get(castle);
            const ids = this._getAdjacentIds(castle);
            operationAdjacentIds.set(castle, ids);
            return ids;
        };

        // この作戦生成だけで使う評価コンテキスト。AIEngineが初回参照時に上洛経路・所領履歴を確定する。
        // ループごとの判断順・乱数消費は変えず、次月や別軍団へ結果を持ち越さない。
        const operationDecisionContext = {};
        const getPastOwnedCastleIdsForOperation = () => {
            if (!operationDecisionContext.pastOwnedSet) {
                operationDecisionContext.pastOwnedSet = this.getPastOwnedCastleIds(clanId);
            }
            return operationDecisionContext.pastOwnedSet;
        };

        const myClanCastles = this.game.getClanCastles(clanId).filter(c => c.legionId === legionId);
        if (myClanCastles.length === 0) return;

        const startY = Number(this.game.gameStartYear || window.MainParams.StartYear);
        const startM = Number(this.game.gameStartMonth || window.MainParams.StartMonth);
        const currentY = Number(this.game.year);
        const currentM = Number(this.game.month);
        const elapsedTurns = ((currentY - startY) * 12) + (currentM - startM);
        
        // ★修正：ゲーム開始3ヶ月間の攻撃作戦禁止期間を削除し、開幕から作戦を立てるようにします
        if (isNaN(elapsedTurns)) {
            this.setInternalOperation(clanId, legionId);
            return;
        }
        
        const myBossId = window.DiplomacyRules.getLivingSuzerainId(this.game.clans, clanId);

        // ★追加：周りの敵対勢力の数を数えます！
        const adjacentEnemyClans = new Set();

        for (const myCastle of myClanCastles) {
            const adjacentIds = getOperationAdjacentIds(myCastle);
            if (adjacentIds.length) {
                for (const adjId of adjacentIds) {
                    const adjCastle = this.game.getCastle(adjId);
                    // 空き城(0)ではなく、自分の家でもないお城を調べます
                    if (adjCastle && adjCastle.ownerClan !== 0 && adjCastle.ownerClan !== clanId) {
                        const rel = this.game.getRelation(clanId, adjCastle.ownerClan);
                        if (rel && rel.status === '敵対') {
                            adjacentEnemyClans.add(adjCastle.ownerClan);
                        }
                    }
                }
            }
        }

        const enemyCount = adjacentEnemyClans.size;

        // 攻撃作戦の候補を全部記録しておく箱を用意します
        let operationCandidates = [];

        // ★大雪が降っている国（provinceId）のリストを最初に作っておきます！
        const heavySnowProvIds = new Set();
        this.game.provinces.forEach(p => {
            if (p.statusEffects && p.statusEffects.includes('heavySnow')) {
                heavySnowProvIds.add(p.id);
            }
        });

        // 大名家のすべてのお城を順番に見て、一番攻めやすい場所を探します！
        // 大勢力では各出撃元の到達圏探索が連続しやすい。判定順・乱数順は変えず、
        // スマホだけ数城ごとにイベントループへ制御を返してOSの長時間占有を避けます。
        const isPC = typeof document !== 'undefined' && document.body && document.body.classList.contains('is-pc');
        let scannedOperationBases = 0;
        for (const myCastle of myClanCastles) {
            scannedOperationBases++;
            if (!isPC && scannedOperationBases % 4 === 0) {
                // 同期区間で共有した実兵数は制御譲渡をまたいで持ち越さない。
                operationDecisionContext.clanSoldierTotalCache?.clear();
                await new Promise(resolve => setTimeout(resolve, 0));
                if (!isCurrentPlanning()) return;
            }
            // 直轄城と攻撃禁止の委任城はAIの出撃元にしない。
            if (!this.canUseAsAttackBase(myCastle)) continue;

            // ★出撃する自分のお城が大雪の時は、出陣できないので重い計算をスパッと飛ばします！
            if (heavySnowProvIds.has(myCastle.provinceId)) {
                continue;
            }

            const myGeneral = this.game.getBusho(myCastle.castellanId);
            if (!myGeneral || myGeneral.isActionDone) continue; 

            // ★飛び地対応＆超高速化：このお城から「自領だけを通って」辿り着ける敵城を直接探し出します！
            const neighbors = [];
            const visited = new Set();
            // 到達可否と順序だけが必要。使用しない距離を各要素に保持しない。
            const queue = [myCastle];
            let queueHead = 0;
            visited.add(myCastle.id);

            while (queueHead < queue.length) {
                const current = queue[queueHead++];

                const adjacentIds = getOperationAdjacentIds(current);
                if (adjacentIds.length) {
                    adjacentIds.forEach(adjId => {
                        if (!visited.has(adjId)) {
                            visited.add(adjId);
                            const adjCastle = this.game.getCastle(adjId);
                            if (adjCastle) {
                                // ★修正：直轄（軍団ID0）なら、他の軍団の城も通過OKにします！
                                if (adjCastle.ownerClan === clanId && (adjCastle.legionId === legionId || legionId === 0)) {
                                    // 自領ならさらに奥へ進めます
                                    queue.push(adjCastle);
                                } else if (adjCastle.ownerClan !== clanId) {
                                    // 自領以外（敵や空き城）なら、そこが攻撃可能な目標です！
                                    neighbors.push(adjCastle);
                                }
                            }
                        }
                    });
                }
            }

            const validEnemies = neighbors.filter(target => {
                let isDirectlyAdjacent = false;
                const adjacentIds = getOperationAdjacentIds(target);
                if (adjacentIds.length) {
                    isDirectlyAdjacent = adjacentIds.some(adjId => {
                        const adjCastle = this.game.getCastle(adjId);
                        // ★修正：ここも直轄なら他の軍団を隣接の足場にできるようにします！
                        return adjCastle && adjCastle.ownerClan === clanId && (adjCastle.legionId === legionId || legionId === 0);
                    });
                }
                if (!isDirectlyAdjacent) return false;

                // 国主評定の軍事方針を専門部署に確認します。
                if (this.game.legionPolicySystem && !this.game.legionPolicySystem.canAttackClan(clanId, legionId, target.ownerClan)) {
                    return false;
                }

                if (target.ownerClan === 0) {
                    if ((target.immunityUntil || 0) >= this.game.getCurrentTurnId()) return false;
                    return true;
                }
                
                const rel = this.game.getRelation(clanId, target.ownerClan);
                const isProtected = rel && this.game.diplomacyManager.isNonAggression(rel.status);
                
                // ★書き換え：同盟国と従属先も、破棄して攻撃する候補として特別に入れます！
                // 和睦は除外し、支配先は外交閉塞時のみ破棄評価へ進めます
                if (isProtected) {
                    if (rel.status === '和睦') return false;
                    if (rel.status === '支配' && !this.game.diplomacyManager.getAIExpansionBonus(clanId, target.ownerClan,
                        operationDecisionContext.expansionFrontier ||= this.game.diplomacyManager.getAIExpansionFrontier(clanId))) return false; 
                } else if ((target.immunityUntil || 0) >= this.game.getCurrentTurnId()) {
                    return false;
                }

                if (window.DiplomacyRules.isProtectedFromImmediateAttack(
                    window.DiplomacyRules.getSuzerainRelationStatus(myBossId, target.ownerClan, (a, b) => this.game.getRelation(a, b)))) return false;
                return true;
            });

            // 諸勢力も敵のリストに入れます。攻勢禁止なら自主鎮圧も立案しません。
            // ★繋がっている自領のお城すべてにいる諸勢力を探します！
            const councilAllowsOffense = !this.game.legionPolicySystem || this.game.legionPolicySystem.isOffenseAllowed(clanId, legionId);
            if (!myCastle.isDelegated && councilAllowsOffense) {
                visited.forEach(visitedCastleId => {
                    const vCastle = this.game.getCastle(visitedCastleId);
                    if (vCastle) {
                        for (const k of this.game.kunishuSystem.getKunishusInCastle(vCastle.id)) {
                            if (!this._isHostileSubjugationTarget(k, clanId, myCastle, visited)) continue;
                            validEnemies.push({
                                isKunishuTarget: true,
                                kunishu: k,
                                id: vCastle.id, // ★その諸勢力がいるお城のID
                                ownerClan: -1,
                                soldiers: k.soldiers,
                                defense: k.defense,
                                name: k.getName(this.game),
                                provinceId: vCastle.provinceId // ★追加：AIの雪判定などで使うために国のIDも入れます
                            });
                        }
                    }
                });
            }

            // 敵がいたら、ai.jsの戦力分析を使って点数をつけてもらいます！
            if (validEnemies.length > 0) {
                const decision = this.game.aiEngine.decideAttackTarget(myCastle, myGeneral, validEnemies, operationDecisionContext);
                
                // 点数がついたら、とりあえず候補の箱に入れておきます
                if (decision && decision.score > 0) {
                    let finalScore = decision.score;

                    // ★ここから追加：方針に合致する目標なら、スコアを大幅にアップ（ただし絶対ではない程度）
                    const myGrandObj = (this.grandObjectives && this.grandObjectives[clanId] && this.grandObjectives[clanId][legionId]) 
                                        ? this.grandObjectives[clanId][legionId] : null;

                    if (myGrandObj) {
                        const target = decision.target;
                        const isKunishu = target.isKunishuTarget;
                        // 地方・国攻略では諸勢力だけ出撃元の国を使う既存判定を維持する。
                        const objectiveProvinceId = isKunishu ? myCastle.provinceId : target.provinceId;
                        let isTargetMatch = false;
                        switch (myGrandObj.type) {
                            case '大名攻略':
                                isTargetMatch = !isKunishu && target.ownerClan === myGrandObj.targetClanId;
                                break;
                            case '地方統一': {
                                const province = this.game.getProvince(objectiveProvinceId);
                                isTargetMatch = !!province && province.regionId === myGrandObj.targetRegionId;
                                break;
                            }
                            case '国攻略':
                                isTargetMatch = objectiveProvinceId === myGrandObj.targetProvId;
                                break;
                            case '反攻作戦':
                                // 諸勢力候補のidも所在拠点IDなので同じ旧所領判定を使う。
                                isTargetMatch = getPastOwnedCastleIdsForOperation().has(target.id);
                                break;
                            case '国内平定':
                                isTargetMatch = !!isKunishu;
                                break;
                        }

                        if (isTargetMatch) {
                            // 100%ではない絶妙なバランスでスコアを引き上げます（+40点）
                            finalScore += 40;
                        }
                    }
                    
                    operationCandidates.push({
                        castleId: myCastle.id,
                        target: decision.target,
                        sendSoldiers: decision.sendSoldiers,
                        sendRice: decision.sendRice,
                        score: finalScore
                    });
                }
            }
        }

        // 候補の箱をスコアの高い順に並べ替えます！
        operationCandidates.sort((a, b) => b.score - a.score);

        // ★追加：攻撃目標のスコア順から、調略の第一～第三目標を抽出します！
        const myDaimyo = this.game.getClanDaimyo(clanId) || { intelligence: 50 };
        const myDaimyoInt = myDaimyo.intelligence;
        
        // 攻撃・調略の目標数上限は同じ智謀段階で決める。
        const maxTargets = myDaimyoInt >= 90 ? 3 : myDaimyoInt >= 70 ? 2 : 1;

        let sabotageTargets = [];
        let addedCastleIds = new Set();

        for (const cand of operationCandidates) {
            if (cand.target.isKunishuTarget) continue; // 諸勢力は除外
            if (cand.target.ownerClan === 0) continue; // 空き城は除外
            
            // 同盟・支配・従属・和睦関係ではないかをチェック
            const rel = this.game.getRelation(clanId, cand.target.ownerClan);
            const isProtected = rel && window.DiplomacyRules.isProtectedFromImmediateAttack(rel.status);
            
            if (!isProtected && !addedCastleIds.has(cand.target.id)) {
                // 城IDとその城を所有している大名家IDをセットで記憶します
                sabotageTargets.push({
                    castleId: cand.target.id,
                    clanId: cand.target.ownerClan
                });
                addedCastleIds.add(cand.target.id);
                
                // 上限に達したら探すのをやめます
                if (sabotageTargets.length >= maxTargets) break;
            }
        }

        // 敵が2つ以上いたら「外交作戦」を考えます！
        if (enemyCount >= 2) {
            // 1年（12ヶ月）の間にどれくらいの確率で立案するかを決めます
            let yearlyProb = 0;
            if (enemyCount === 2) yearlyProb = 0.10;      // 2勢力：ごくまれ (10%)
            else if (enemyCount === 3) yearlyProb = 0.20; 
            else if (enemyCount === 4) yearlyProb = 0.35; 
            else if (enemyCount === 5) yearlyProb = 0.50; // 5勢力：そこそこ (50%)
            else if (enemyCount === 6) yearlyProb = 0.65; 
            else if (enemyCount >= 7) yearlyProb = 0.80;  // 7勢力以上：かなりの高確率 (80%)

            // 12ヶ月で上の確率になるように、1ヶ月あたりのサイコロの確率を計算する魔法です！
            const monthlyProb = GameMath.annualChanceToMonthly(yearlyProb);

            // サイコロを振ります！
            if (Math.random() < monthlyProb) {
                // 期間の計算：敵が2勢力なら3ヶ月。そこから敵が2つ増えるごとに1ヶ月プラスします
                const duration = 3 + Math.floor((enemyCount - 2) / 2);
                
                this.operations[clanId][legionId] = {
                    type: '外交',
                    sabotageTargets: sabotageTargets, // ★変更：新しく作った調略目標を記憶させます
                    turnsRemaining: 0, // すぐに実行するので準備期間はゼロです
                    maxTurns: duration,
                    status: '実行中'
                };
                // ★変更：大名家名や軍団長名、方針を取得してコンソールに出力します
                const logInfo = this.getOperationLogInfo(clanId, legionId);
                console.log(`${logInfo.clanName} (軍団長: ${logInfo.commanderName}) が【外交作戦】を立案しました！(方針: ${logInfo.grandObjStr}, 隣接敵対: ${enemyCount}勢力, 期間: ${duration}ヶ月, 調略目標: ${sabotageTargets.length}件)`);
                return; // 外交作戦が決まったら、今回の作戦会議はこれでおしまいです
            }
        }

        let attackTargets = [];
        let highestScore = -1;
        
        // 候補の箱の中から、点数が高い作戦を順番に見つけます！
        if (operationCandidates.length > 0) {
            // ★変更：最高の作戦を1つだけでなく、複数見つけるようにループの条件を変えます
            for (const cand of operationCandidates) {
                let supportBaseId = null;
                const targetId = cand.target.isKunishuTarget ? cand.target.kunishu.id : cand.target.id;
                const isKunishuTarget = cand.target.isKunishuTarget === true;

                // ★追加：すでに同じ目標がリストに入っていたら、飛ばして次を探します
                const isAlreadyAdded = attackTargets.some(t => t.targetId === targetId && t.isKunishuTarget === isKunishuTarget);
                if (isAlreadyAdded) continue;

                // 候補はスコア降順に並んでいるので、最初の別出撃元だけが必要。
                // 全一致を配列化せず先頭で検索を止め、選択順と得点は維持する。
                const sameTargetSupport = operationCandidates.find(c => {
                    const cTargetId = c.target.isKunishuTarget ? c.target.kunishu.id : c.target.id;
                    const cIsKunishu = c.target.isKunishuTarget === true;
                    return cTargetId === targetId && cIsKunishu === isKunishuTarget && c.castleId !== cand.castleId;
                });

                if (sameTargetSupport) {
                    supportBaseId = sameTargetSupport.castleId; // 同じ目標への点数が2番目に高かった城
                } else {
                    // 同じ目標に届く他の城がなかった場合、出撃元のお隣の城（自領）を予備として選ぶ魔法
                    const stagingCastle = this.game.getCastle(cand.castleId);
                    const stagingAdjacentIds = stagingCastle ? getOperationAdjacentIds(stagingCastle) : [];
                    // 直轄なら他軍団の自領も候補。同点は隣接順の先着を維持する。
                    let maxSupportPower = -Infinity;
                    for (const id of stagingAdjacentIds) {
                        const c = this.game.getCastle(id);
                        if (!c || c.ownerClan !== clanId || (c.legionId !== legionId && legionId !== 0)) continue;
                        const power = c.soldiers + c.defense;
                        if (power > maxSupportPower) {
                            maxSupportPower = power;
                            supportBaseId = c.id;
                        }
                    }
                }

                // 最初の（一番点数が高い）作戦の点数を記録しておきます
                if (highestScore === -1) {
                    highestScore = cand.score;
                }
                
                // ★追加：敵との戦力差（見込み）を計算して、準備期間を決めます！
                const enemyForce = cand.target.isKunishuTarget ? 
                    this.game.kunishuSystem.calcMilitaryStrength(cand.target.kunishu) : 
                    (cand.target.soldiers + cand.target.defense);
                const myForce = this.game.getCastle(cand.castleId).soldiers;
                const ratio = enemyForce / Math.max(1, myForce); // 敵の戦力が自分の何倍か？

                let prepTurns = 4;
                if (ratio <= 0.25) {
                    prepTurns = 0; // 敵が1/4以下なら0ヶ月（すぐに実行）
                } else if (ratio >= 1.3) {
                    prepTurns = 4; // ★敵が1.3倍以上の時の最大準備期間4ヶ月
                } else {
                    // ★\なめらかに0〜4ヶ月の間で計算します
                    prepTurns = Math.round(((ratio - 0.25) / 1.05) * 4);
                }
                
                // 新規開始月の自主攻撃は、即時出撃だけを翌月へ繰り延べる。
                // 候補ごとに先に補正し、既存の積雪・軍団間の予定競合調整と作戦期限に反映する。
                if (prepTurns === 0 && turnManager?.isInitialNewGameTurn?.()) prepTurns = 1;

                // ★雪国かどうかを判定するための準備をします
                // 陸奥、出羽、越後、越中、越前、加賀、能登、若狭、信濃、上野、下野、飛騨、佐渡、蝦夷
                const snowProvs = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 28, 65, 67];
                const myCastle = this.game.getCastle(cand.castleId);
                const targetProvId = cand.target.provinceId; // ★諸勢力も別のお城にいる可能性があるので、ターゲットの国のIDをそのまま使います
                const isSnowArea = snowProvs.includes(myCastle.provinceId) || snowProvs.includes(targetProvId);
                
                // ★ここから変更：「他の軍団との目標・タイミング被り」と「雪の期間」を両方チェックして調整する魔法！
                let isAdjusting = true;
                
                // 調整が必要なくなる（isAdjusting が false になる）まで、何度も繰り返しチェックします
                while (isAdjusting) {
                    isAdjusting = false; // 一旦「調整は不要」としておきます
                    
                    // 1. まず、雪の期間（12, 1, 2月）にぶつからないかチェックして、ぶつかるならズラします
                    if (isSnowArea) {
                        let execMonth = (this.game.month + prepTurns) % 12;
                        if (execMonth === 0) execMonth = 12;
                        
                        while (execMonth === 12 || execMonth === 1 || execMonth === 2) {
                            prepTurns++; // 出撃を1ヶ月遅らせます
                            execMonth = (this.game.month + prepTurns) % 12;
                            if (execMonth === 0) execMonth = 12;
                            
                            // 月をズラしたので、他の軍団とタイミングが被ってしまったかもしれません。
                            // もう一度チェックをやり直すために、調整中フラグを立てます。
                            isAdjusting = true; 
                        }
                    }

                    // 2. 次に、同じ大名家の「他の軍団」が、同じ目標に同じタイミングで攻めようとしていないかチェックします
                    if (this.operations[clanId]) {
                        for (const otherLegionIdStr in this.operations[clanId]) {
                            const otherLegionId = Number(otherLegionIdStr);
                            
                            // 自分以外の軍団の作戦だけを見ます
                            if (otherLegionId !== legionId) {
                                const otherOp = this.operations[clanId][otherLegionId];
                                
                                // もし「攻撃」作戦で、目標が全く同じで、出撃するタイミング（残り準備期間）も同じだったら
                                if (otherOp && otherOp.type === '攻撃' && otherOp.targetId === targetId && otherOp.isKunishuTarget === isKunishuTarget && otherOp.turnsRemaining === prepTurns) {
                                    prepTurns++; // 渋滞を避けるために、出撃を1ヶ月遅らせます
                                    
                                    // 月をズラしたので、今度は雪の期間にぶつかってしまったかもしれません。
                                    // もう一度雪のチェックからやり直すために、調整中フラグを立ててループを最初からやり直します。
                                    isAdjusting = true; 
                                    break; 
                                }
                            }
                        }
                    }
                }
                
                // ★変更：作戦をリストの箱にしまいます
                attackTargets.push({
                    targetId: targetId, 
                    isKunishuTarget: isKunishuTarget,
                    score: cand.score,
                    stagingBase: cand.castleId,
                    supportBase: supportBaseId,
                    requiredForce: cand.sendSoldiers, 
                    requiredRice: cand.sendRice,      
                    turnsRemaining: prepTurns, 
                    maxTurns: prepTurns + 3
                });

                // ★変更：決めた数（最大1～3個）まで目標を見つけたら、探すのをやめます
                if (attackTargets.length >= maxTargets) break;
            }
        }

        // すべてのお城を見終わって、もし攻撃の作戦が見つかっていたらサイコロを振ります！
        if (attackTargets.length > 0) {
            // 第一目標のデータを取り出します
            const firstTarget = attackTargets[0];
            
            // ★追加：一番点数が高かった出撃元のお城の兵士数が、√石高×200以上あるかチェックします！
            const stagingCastle = this.game.getCastle(firstTarget.stagingBase);
            if (stagingCastle) {
                // ★新規追加：諸勢力への攻撃なら、必要な兵士数のハードルを下げます（200 から 120 に）
                let requiredSoldiers = Math.sqrt(stagingCastle.kokudaka) * 200;
                if (firstTarget.isKunishuTarget) {
                    requiredSoldiers = Math.sqrt(stagingCastle.kokudaka) * 120;
                }

                if (stagingCastle.soldiers < requiredSoldiers) {
                    // 兵士が足りない場合は、この月の攻撃作戦を諦めて内政にします
                    this.setInternalOperation(clanId, legionId, sabotageTargets);
                    return;
                }
            }

            // ai.jsでやっていた確率のサイコロをここで振って、やるかどうか決めます
            // 調整：highestScore（点数）を 1.5倍 にして、作戦を実行しやすくします！
            if (Math.random() * 100 < (highestScore * 1.5)) {
                this.operations[clanId][legionId] = {
                    type: '攻撃',
                    attackTargets: attackTargets, // ★追加：第一～第三までの目標リストを全部記憶します
                    planningScore: firstTarget.score,
                    targetId: firstTarget.targetId, 
                    isKunishuTarget: firstTarget.isKunishuTarget,
                    stagingBase: firstTarget.stagingBase,
                    supportBase: firstTarget.supportBase,
                    requiredForce: firstTarget.requiredForce, 
                    requiredRice: firstTarget.requiredRice,      
                    assignedUnits: [], 
                    turnsRemaining: firstTarget.turnsRemaining, 
                    maxTurns: firstTarget.maxTurns,   
                    status: firstTarget.turnsRemaining <= 0 ? '実行中' : '準備中',
                    sabotageTargets: sabotageTargets
                };

                // ★ここから追加：攻撃作戦が決まった時に、方針を決定します！
                if (!this.grandObjectives) this.grandObjectives = {};
                if (!this.grandObjectives[clanId]) this.grandObjectives[clanId] = {};
                
                // ★今回追加：すでに方針が存在している場合は、上書きせずにそのまま維持します！
                if (!this.grandObjectives[clanId][legionId]) {
                    const targetCastle = this.game.getCastle(firstTarget.targetId);
                    if (targetCastle) {
                        const myTotalSoldiers = this.game.getClanTotalSoldiers(clanId);
                        const targetClanId = targetCastle.ownerClan;
                        const targetProvId = targetCastle.provinceId;
                        
                        // 初期値を '拠点攻略' から null に変更します
                        let objectiveType = null; 
                        let targetRegionId = 0; // ★追加：地方のIDを覚えておく箱

                        // 攻撃先が空き拠点(IDが0)や諸勢力でない場合
                        if (targetClanId !== 0 && !firstTarget.isKunishuTarget) {
                            // ★追加：大名攻略より先に、規模の大きい「地方統一」ができるかチェックします！
                            if (targetProvId > 0) {
                                const targetProv = this.game.getProvince(targetProvId);
                                if (targetProv && targetProv.regionId > 0) {
                                    targetRegionId = targetProv.regionId;
                                    const enemyRegionSoldiers = this._sumNonFriendlyTerritorySoldiers(
                                        clanId, this.game.getRegionCastles(targetRegionId));

                                    if (myTotalSoldiers > enemyRegionSoldiers) {
                                        objectiveType = '地方統一';
                                    }
                                }
                            }
                            
                            // 地方統一にならなかった場合、大名攻略の判定
                            if (!objectiveType) {
                                const targetClanTotalSoldiers = this.game.getClanTotalSoldiers(targetClanId);
                                if (myTotalSoldiers > targetClanTotalSoldiers) {
                                    objectiveType = '大名攻略';
                                }
                            }
                        }

                        // 大名攻略にならなかった場合、国攻略の判定
                        // !objectiveType（nullの時）だけ計算を行います
                        if (!objectiveType && !firstTarget.isKunishuTarget && targetProvId > 0) {
                            const enemyProvSoldiers = this._sumNonFriendlyTerritorySoldiers(
                                clanId, this.game.getProvinceCastles(targetProvId));

                            if (myTotalSoldiers > enemyProvSoldiers) {
                                objectiveType = '国攻略';
                            }
                        }

                        // ★今回追加：国攻略にもならなかった場合、反攻作戦の判定
                        if (!objectiveType && !firstTarget.isKunishuTarget) {
                            // 攻めようとしている相手の城が、過去に持っていた城なら反攻作戦にします
                            if (getPastOwnedCastleIdsForOperation().has(firstTarget.targetId)) {
                                objectiveType = '反攻作戦';
                            }
                        }

                        // ★追加：諸勢力への攻撃作戦になった場合は、「国内平定」を方針に設定します！
                        if (!objectiveType && firstTarget.isKunishuTarget) {
                            objectiveType = '国内平定';
                        }

                        // ★objectiveTypeがセットされている時だけ、方針を記録します
                        if (objectiveType) {
                            const objectiveTargetId = objectiveType === '大名攻略' ? targetClanId :
                                objectiveType === '地方統一' ? targetRegionId : targetProvId;
                            const legionCastles = objectiveType === '国内平定'
                                ? this.game.getClanCastles(clanId).filter(c => c.legionId === legionId) : [];
                            const initialTargetCount = this._countGrandObjectiveTargets(
                                clanId, objectiveType, objectiveTargetId, legionCastles);

                            const myCastleCount = this.game.getClanCastles(clanId).length;
                            
                            this.grandObjectives[clanId][legionId] = {
                                type: objectiveType,
                                targetClanId: targetClanId,
                                targetProvId: targetProvId,
                                targetRegionId: targetRegionId, // ★追加：地方のIDも保存します
                                turnCount: 24, // 24ターン（2年間）待機
                                historyTargetCount: [initialTargetCount], // 過去24回分を毎月覚える箱
                                prevMyCastleCount: myCastleCount // 前月分の自拠点数
                            };
                        }
                    }
                }
                
                // ★変更：大名家名や軍団長名、方針、具体的な攻撃先や出撃元の名前を取得して出力します
                const logInfo = this.getOperationLogInfo(clanId, legionId);
                const { targetName, stagingName } = this._getAttackLocationNames(firstTarget);

                console.log(`${logInfo.clanName} (軍団長: ${logInfo.commanderName}) が ${targetName} への【攻撃作戦】を立案しました！(方針: ${logInfo.grandObjStr}, 第一出撃元: ${stagingName}, 準備: ${firstTarget.turnsRemaining}ヶ月)`);
                return;
            }
        }

        // 攻撃する場所がなかったり、サイコロに外れたら、おとなしく内政作戦にします
        this.setInternalOperation(clanId, legionId, sabotageTargets);
    }

    setInternalOperation(clanId, legionId, sabotageTargets = []) {
        this.operations[clanId][legionId] = {
            type: '内政',
            targetId: null,
            sabotageTargets: sabotageTargets, // ★変更：新しく作った調略目標を記憶させます
            isKunishuTarget: false,
            stagingBase: null,
            requiredForce: 0,
            requiredRice: 0,
            assignedUnits: [],
            turnsRemaining: 1, // 内政はすぐに実行中になります
            maxTurns: 1,
            status: '準備中'
        };
        // ★変更：大名家名や軍団長名、方針を取得して出力します
        const logInfo = this.getOperationLogInfo(clanId, legionId);
        console.log(`${logInfo.clanName} (軍団長: ${logInfo.commanderName}) は今月、【内政作戦】を行います。(方針: ${logInfo.grandObjStr}, 調略目標: ${sabotageTargets.length}件)`);
    }

    async updateOperation(clanId, legionId) {
        const op = this.operations[clanId][legionId];
        // ★変更：大名家名や軍団長名、方針を最初に取得しておきます
        const logInfo = this.getOperationLogInfo(clanId, legionId);

        // 1. 期限切れのチェック
        op.maxTurns--;
        if (op.maxTurns <= 0) {
            console.log(`${logInfo.clanName} (軍団長: ${logInfo.commanderName}) の作戦【${op.type}】は期限切れで中止されました。(方針: ${logInfo.grandObjStr})`);
            this.retireOperation(clanId, legionId);
            await this.generateOperation(clanId, legionId);
            return;
        }

        // 2. 準備中の場合
        if (op.status === '準備中') {
            // ★今後の拡張：ここで武将を集める命令を出します。
            
            // 今回はカウントダウンを進めるだけです
            op.turnsRemaining--;
            if (op.turnsRemaining <= 0) {
                op.status = '実行中';
                console.log(`${logInfo.clanName} (軍団長: ${logInfo.commanderName}) の作戦【${op.type}】の準備が完了し、実行フェーズに入りました！`);
            } else if (op.type === '攻撃') {
                // ★追加：作戦の具体的な目標拠点や出撃元の名前を取得します
                const { targetName, stagingName } = this._getAttackLocationNames(op);

                // ★追加：まだ準備中の場合（カウントダウンが0より大きい時）にログを出します
                console.log(`${logInfo.clanName} (軍団長: ${logInfo.commanderName}) は ${targetName} への【攻撃作戦】を準備中です。(方針: ${logInfo.grandObjStr}, 出撃元: ${stagingName}, 残り準備期間: ${op.turnsRemaining}ヶ月)`);
            }
        }
    }
    
    // 立案時と準備中で攻撃先・出撃元の名称取得を共用する。目標の種類と取得順は維持する。
    _getAttackLocationNames(target) {
        let targetName;
        if (target.isKunishuTarget) {
            const kunishu = this.game.kunishuSystem.getKunishu(target.targetId);
            targetName = kunishu ? kunishu.getName(this.game) : "不明な諸勢力";
        } else {
            const targetCastle = this.game.getCastle(target.targetId);
            targetName = targetCastle ? targetCastle.name : "不明な拠点";
        }
        const stagingCastle = this.game.getCastle(target.stagingBase);
        const stagingName = stagingCastle ? stagingCastle.name : "不明な拠点";
        return { targetName, stagingName };
    }

    // ★追加：コンソール表示用に大名家名、軍団長名、方針をまとめて取得する魔法です！
    getOperationLogInfo(clanId, legionId) {
        const clan = this.game.getClan(clanId);
        const clanName = clan ? clan.name : "不明な大名家";

        let commanderName = "不明";
        if (legionId === 0) {
            const daimyo = this.game.getClanDaimyo(clanId);
            commanderName = daimyo ? daimyo.name : "大名直轄";
        } else {
            const legion = this.game.getLegionByClanNo(clanId, legionId) || null;
            if (legion && legion.commanderId) {
                const commander = this.game.getBusho(legion.commanderId);
                commanderName = commander ? commander.name : "不明";
            }
        }

        let grandObjStr = "なし";
        if (this.grandObjectives && this.grandObjectives[clanId] && this.grandObjectives[clanId][legionId]) {
            const obj = this.grandObjectives[clanId][legionId];
            if (obj.type === '大名攻略') {
                const targetClan = this.game.getClan(obj.targetClanId);
                grandObjStr = targetClan ? `【${targetClan.name}の攻略】` : "【不明な大名の攻略】";
            } else if (obj.type === '地方統一') {
                const provs = this.game.getRegionProvinces(obj.targetRegionId);
                const regionName = (provs.length > 0 && provs[0].region) ? provs[0].region : "不明な";
                grandObjStr = `【${regionName}地方の統一】`;
            } else if (obj.type === '国攻略') {
                const targetProv = this.game.getProvince(obj.targetProvId);
                grandObjStr = targetProv ? `【${targetProv.province}の統一】` : "【不明な国の攻略】";
            } else if (obj.type === '反攻作戦') {
                // ★今回追加：反攻作戦の時の表示です
                grandObjStr = "【反攻作戦(失地回復)】";
            } else if (obj.type === '国内平定') {
                // ★追加：国内平定の時の表示です
                grandObjStr = "【国内平定(諸勢力鎮圧)】";
            }
        }

        return { clanName, commanderName, grandObjStr };
    }
}