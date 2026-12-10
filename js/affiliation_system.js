/**
 * affiliation_system.js
 * 武将の「所属変更（お引越し）」をすべて一元管理するお引越しセンターです！
 * 城主や軍師の任命などの人事もここで行います。
 */

class AffiliationSystem {
    constructor(game) {
        this.game = game;
    }

    /**
     * 軍師役職の解除窓口。
     * 軍師は大名家に属する役職なので、所属変更・国主/城主/大名就任などで外す時はここを使う。
     */
    clearGunshiRole(busho) {
        if (!busho) return false;
        const wasGunshi = busho.isGunshi === true;
        busho.isGunshi = false;
        return wasGunshi;
    }

    /** この城の軍団を指揮する国主かどうか。城主再選出にも同じ正本を用いる。 */
    _isCommanderInCastle(busho, castle) {
        if (!castle || !busho || Number(castle.ownerClan) !== Number(busho.clan)) return false;
        const legionNo = Number(castle.legionId);
        if (!(legionNo > 0)) return false;
        const legion = PersonnelRules.findCommanderLegion(this.game?.legions, busho);
        return !!legion && legionNo === Number(legion.legionNo);
    }

    /**
     * 一勢力一軍師を保証する唯一の任命窓口。
     * 既存軍師が複数いた場合も全員の役職を外してから、指定した一人だけを任命する。
     */
    appointClanGunshi(clanId, busho) {
        const numericClanId = Number(clanId) || 0;
        if (!busho || numericClanId <= 0 || Number(busho.clan) !== numericClanId) return false;
        if (busho.isDaimyo || busho.isCommander || busho.isCastellan) return false;
        if (window.BushoStatusRules && !window.BushoStatusRules.isActive(busho)) return false;

        const members = this.game && typeof this.game.getClanBushos === 'function'
            ? this.game.getClanBushos(numericClanId)
            : (Array.isArray(this.game && this.game.bushos) ? this.game.bushos.filter(member => Number(member.clan) === numericClanId) : []);
        const previousGunshi = members.find(member => member.isGunshi) || null;
        members.forEach(member => {
            if (member.isGunshi) this.clearGunshiRole(member);
        });
        busho.isGunshi = true;
        if ((!previousGunshi || Number(previousGunshi.id) !== Number(busho.id))
            && this.game.phase === 'game' && !this.game.isRestoringSave && this.game.historySystem) {
            const clan = this.game.getClan ? this.game.getClan(numericClanId) : null;
            const clanName = clan ? clan.name : '大名家';
            this.game.historySystem.record(`【軍師任命】${clanName}は${busho.fullName || busho.name}を軍師に任命しました。`, {
                clanIds: [numericClanId], category: 'appointment', inferCurrentTurn: false
            });
        }
        return true;
    }

    /**
     * 低レベル所属書換API。特殊イベントや独立処理など、周辺処理を呼び出し側が
     * すでに管理している場合だけ使用します。通常は joinClan / becomeRonin を使用してください。
     * busho.clan の直接代入はこのクラス以外では行いません。
     */
    setClanIdRaw(busho, newClanId) {
        if (!busho) return;
        const nextClanId = Number(newClanId) || 0;
        const oldClanId = Number(busho.clan) || 0;
        if (oldClanId !== nextClanId && busho.isGunshi) {
            // 軍師は「人物の属性」ではなく所属大名家での役職。別家へ持ち越さない。
            this.clearGunshiRole(busho);
        }
        if (oldClanId === nextClanId) return;
        busho.clan = nextClanId;
        // 別家への移籍・離脱で、旧家における在籍と未確定の端数を持ち越さない。
        busho.clanTenureMonths = 0;
        busho.achievementRemainder = 0;
        // GameManager の勢力別武将索引だけを無効化します。活動状態や生死は索引へ焼き込まないため、
        // それらの変更ではversion更新不要です。
        this.game.bushoAffiliationVersion = (this.game.bushoAffiliationVersion || 0) + 1;
    }

    /**
     * 正規の所属変更で人質が預かり家を離れる場合、担保関係の終了だけ外交担当へ委譲。
     * 人質を最初に送る時は元家から預かり家への移籍なので対象外とする。
     * 所属更新・妻の追従は引き続きこの部署で一度だけ行う。
     */
    _settleDepartingHostage(busho, nextClanId) {
        if (!busho || busho.isHostage !== true) return;
        const currentClanId = Number(busho.clan) || 0;
        if (currentClanId <= 0 || currentClanId === Number(nextClanId)
            || currentClanId === Number(busho.originalClanId)) return;
        this.game.diplomacyManager?.settleHostageOnAffiliationDeparture(busho);
    }

    /**
     * 低レベル配置書換API。城内名簿の同期まで必要な通常移動では moveCastle を使用してください。
     * busho.castleId の直接代入はこのクラス以外では行いません。
     */
    setCastleIdRaw(busho, newCastleId, { recordStayHistory = false, stayHistoryFromCastleId } = {}) {
        if (!busho) return;
        // 低レベル更新は原則履歴を動かさない。家督・国主継承など、
        // 名簿と役職を呼び出し元が管理する実際の転任だけ明示的に指定する。
        if (recordStayHistory) this._recordCastleArrival(busho, stayHistoryFromCastleId === 0 ? 0 : busho.castleId, newCastleId);
        busho.castleId = Number(newCastleId) || 0;
    }

    /** 城を移った事実と着任月の同期は、所属移動の正本からだけ依頼する。 */
    _recordCastleArrival(busho, fromCastleId, toCastleId) {
        const from = Number(fromCastleId) || 0;
        const to = Number(toCastleId) || 0;
        if (!busho || from === to || to <= 0) return;
        const factions = this.game && this.game.factionSystem;
        if (factions && typeof factions.handleMove === 'function') {
            factions.handleMove(busho, from, to);
        }
    }

    /**
     * 低レベル活動状態書換API。active / ronin は所属・活動状態としてこの部署が所有します。
     * dead / unborn は LifeSystem の責務です。
     */
    setActivityStatusRaw(busho, newStatus) {
        if (!busho) return;
        const S = window.GameConstants.BushoStatus;
        if (newStatus !== S.ACTIVE && newStatus !== S.RONIN) {
            console.warn('AffiliationSystem: activity status 以外の書換要求を拒否しました', newStatus, busho.id);
            return;
        }
        const wasUnborn = busho.status === S.UNBORN;
        busho.status = newStatus;
        // 初登場は予定所属の期間を数えない。血縁の継承は実際の所属確定後にLifeSystemが行う。
        if (wasUnborn) {
            busho.clanTenureMonths = 0;
            busho.achievementRemainder = 0;
        }
        // 元服・初登場時はそれ以前の未登場期間を在城履歴へ含めない。
        // 再登用・出奔など通常の活動状態変更では着任月を維持する。
        if (wasUnborn && this.game && Number.isFinite(Number(this.game.year)) && Number.isFinite(Number(this.game.month))) {
            busho.arrivalTurn = Number(this.game.year) * 12 + Number(this.game.month);
        }
    }

    /**
     * ① 浪人から仕官したり、敵から寝返ったりして「新しい大名家」に入る時の魔法
     * @param {object} busho - お引越しする武将
     * @param {number} newClanId - 新しい大名家のID
     * @param {number} newCastleId - 新しく入るお城のID
     * @param {number|null} forceLoyalty - イベント専用の固定忠誠度（指定がなければ相性計算）
     * @param {boolean} keepAchievement - ★追加：イベント等で功績を半分にしたくない場合に true を指定します
     */
    joinClan(busho, newClanId, newCastleId, forceLoyalty = null, keepAchievement = false, options = {}) {
        const oldClanId = busho.clan;
        this._settleDepartingHostage(busho, newClanId);

        // 1. 今いるお城から出ます
        this.leaveCastle(busho, options);

        // 2. もし元々どこかの大名家にいて、別の大名家に移るなら、功績を半分にします！
        // ★修正：keepAchievement が true の場合は功績をそのまま維持します！
        if (oldClanId !== 0 && oldClanId !== newClanId && !keepAchievement) {
            busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
        }

        // 3. 前の派閥のデータなどを綺麗に忘れさせます
        this.resetFactionData(busho);

        // 4. 新しい大名家の所属にします
        this.setClanIdRaw(busho, newClanId);
        
        // ★修正：死亡や未登場の武将は状態を強制的に変えないようにします
        if (window.LifeStatusRules.isPresent(busho)) {
            this.setActivityStatusRaw(busho, window.GameConstants.BushoStatus.ACTIVE);
        }
        
        busho.isCastellan = false;
        busho.isDaimyo = false;
        busho.isCommander = false; // ★ここを追加：国主のバッジも外します

        // 5. 新しい殿様との相性を計算して、最初の忠誠度を決めます！
        // ★追加：イベント専用などで忠誠度が指定されている場合は、相性計算をスキップして固定します
        if (forceLoyalty !== null) {
            busho.loyalty = forceLoyalty;
        } else {
            this.updateLoyaltyForNewLord(busho, newClanId);
        }

        // 6. 別城へ着任した場合、今月から新城での在城期間を数える。
        // 引抜・捕虜登用では旧城からの離脱時点が一定しないため、
        // 旧城の滞在歴を推定して追加せず、既存の履歴処理で着任月だけを更新する。
        if (Number(busho.castleId) !== Number(newCastleId)) {
            this._recordCastleArrival(busho, 0, newCastleId);
        }
        this.enterCastle(busho, newCastleId, options);

        // 7. 既婚武将の妻は夫の所属へ追従させる。
        // 人質は現行仕様が別途未確定なので、外交婚姻フラグの張替えだけは行わない。
        this.syncSpousesForClanChange(busho, oldClanId, newClanId, {
            refreshDiplomacy: busho.isHostage !== true
        });

        // 通常の単独仕官では即時再編する。諸勢力の一括取込・旗揚げ等は
        // 全員の仕官と新大名の就任が確定してから、呼出元が一度だけ再編する。
        if (options.deferFactionUpdate !== true && this.game && this.game.factionSystem) {
            if (oldClanId !== 0 && oldClanId !== newClanId) this.game.factionSystem.updateFactions(oldClanId);
            if (newClanId !== 0) this.game.factionSystem.updateFactions(newClanId);
        }

        // 画面の絵をすぐに描き直す魔法！
        if (options.deferUI !== true) this.updateUI();
    }

    /**
     * 一つの命令・史実イベントで複数武将が同じ家へ仕官する場合の共通窓口。
     * 各人の所属・活動・妻・着任履歴は joinClan が確定し、
     * 城主は全員が移動した後に関係拠点だけ一度ずつ選出する。
     * 派閥・画面は通常ここで一括更新し、イベントの共通終了処理が
     * 担当する場合は deferFactionUpdate / deferUI を尊重する。
     */
    joinClanGroup(bushos, newClanId, newCastleId, forceLoyalty = null, keepAchievement = false, options = {}) {
        // 呼出元が後から正式な城主任命を行う場合に備え、影響拠点を返す。
        // 一括処理の空集合は無操作であり、画面や派閥を更新しない。
        if (!Array.isArray(bushos) || bushos.length === 0) {
            return { affectedCastleIds: [], affectedClanIds: [] };
        }
        const affectedCastleIds = new Set();
        const affectedClanIds = new Set();
        for (const busho of bushos) {
            if (!busho) continue;
            const oldCastleId = Number(busho.castleId) || 0;
            const oldClanId = Number(busho.clan) || 0;
            if (oldCastleId > 0) affectedCastleIds.add(oldCastleId);
            if (oldClanId > 0) affectedClanIds.add(oldClanId);
            this.joinClan(busho, newClanId, newCastleId, forceLoyalty, keepAchievement, {
                ...options, deferFactionUpdate: true, deferCastleLordUpdate: true, deferUI: true
            });
        }
        if (Number(newCastleId) > 0) affectedCastleIds.add(Number(newCastleId));
        if (options.deferCastleLordUpdate !== true) {
            affectedCastleIds.forEach(id => {
                const castle = this.game.getCastle(id);
                if (castle) this.updateCastleLord(castle);
            });
        }
        if (Number(newClanId) > 0) affectedClanIds.add(Number(newClanId));
        if (options.deferFactionUpdate !== true && this.game.factionSystem) {
            affectedClanIds.forEach(id => this.game.factionSystem.updateFactions(id));
        }
        if (options.deferUI !== true) this.updateUI();
        return { affectedCastleIds: [...affectedCastleIds], affectedClanIds: [...affectedClanIds] };
    }

    /**
     * ② 追放されたり、下野（自分から辞める）して「浪人」になる時の魔法
     * @param {object} busho - 浪人になる武将
     * @param {string} reason - 浪人になる理由（'banish': 追放, 'desertion': 自発的出奔など）
     */
    // 同一事件で複数名が逃れる場合は、呼出元が確定した移住先へ直接送り、
    // 城主再選出とUI更新を全員の移動後にまとめられる。通常の下野は従来どおり。
    becomeRonin(busho, reason = 'desertion', options = {}) {
        // ★ここから追加：最強の関所！自動で作られた頭領は浪人になれず、ここで消滅します！
        if (busho.isAutoLeader) {
            this.setClanIdRaw(busho, 0);
            this.game.lifeSystem.setLifeStatusRaw(busho, window.GameConstants.BushoStatus.DEAD); // 浪人ではなく、死亡（消滅）扱い
            busho.isCastellan = false;
            busho.isDaimyo = false;
            busho.isCommander = false; // ★ここを追加：国主のバッジも外します
            busho.belongKunishuId = 0; // 諸勢力からも外します
            this.leaveCastle(busho, options); // お城から綺麗にいなくなります
            return; // これ以上下の「浪人になる処理」には進ませません！
        }

        const oldClanId = busho.clan;
        this._settleDepartingHostage(busho, 0);

        // ★後で「元々の家臣」と判定できるように、所属をメモしておきます
        busho._lastClanId = oldClanId;

        // ★大名家が滅亡したかどうかのチェック（元いた大名家の城が0個なら滅亡と判断します）
        const isClanDestroyed = (oldClanId !== 0) && (this.game.getClanCastles(oldClanId).length === 0);
        
        // ★変更：スキルマネージャーに滅亡時の生存（諸勢力化）スキルがないか聞きに行きます
        // （プレイヤー大名の場合はこの魔法は使わずに通常のゲームオーバーへ進ませます！）
        if (isClanDestroyed && oldClanId !== this.game.playerClanId && typeof SkillManager !== 'undefined') {
            const survivalInfo = SkillManager.getExtinctionSurvivalInfo(busho, this.game);
            
            // 自分が生存スキルを持っている場合、スキルマネージャーからの情報をもとに諸勢力を結成する
            if (survivalInfo && survivalInfo.isSurvive) {
                this._createSurvivalKunishu(busho, oldClanId, survivalInfo, options);
                return; // 浪人にはならずに終了
            }
            
            // 自分が持っていなくても、すでに生存スキルによる諸勢力が結成されていればそこに合流する
            if (this.game && this.game.kunishuSystem) {
                const survivalKunishu = this.game.kunishuSystem.kunishus.find(k => k._survivalClanId === oldClanId && !k.isDestroyed);
                if (survivalKunishu) {
                    this._joinSurvivalKunishu(busho, survivalKunishu, options);
                    // 新規結成・通常の浪人化と同じく、旧家側の派閥と表示も更新する。
                    if (options.deferFactionUpdate !== true && this.game.factionSystem) this.game.factionSystem.updateFactions(oldClanId);
                    if (options.deferUI !== true) this.updateUI();
                    return; // 浪人にはならずに終了
                }
            }
        }

        // 1. 大名家を抜けるので、功績を半分にします！
        if (oldClanId !== 0) {
            busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
        }

        // 2. 派閥のデータなどを綺麗に忘れさせます
        this.resetFactionData(busho);

        // 3. 浪人になるので、肩書きを外します
        this.setClanIdRaw(busho, 0);
        
        // ★修正：死亡や未登場の武将は状態を強制的に変えないようにします
        if (window.LifeStatusRules.isPresent(busho)) {
            this.setActivityStatusRaw(busho, window.GameConstants.BushoStatus.RONIN);
            busho.loyalty = 50; // ★浪人になったので、忠誠度を50にします！
        }
        
        busho.isCastellan = false;
        busho.isDaimyo = false;
        busho.isCommander = false; // ★ここを追加：国主のバッジも外します

        // 4. 既婚武将の妻は無所属へ移し、通常の出奔では外交婚姻も再評価する。
        // 人質は現行仕様が別途未確定なので、外交婚姻フラグの張替えだけは行わない。
        this.syncSpousesForClanChange(busho, oldClanId, 0, {
            refreshDiplomacy: busho.isHostage !== true
        });

        // 5. お城から出ます
        this.leaveCastle(busho, options);
        
        // ★追加：大名家が滅亡したわけではない場合（追放や出奔）、元主君を宿敵として記録します
        if (oldClanId !== 0 && !isClanDestroyed) {
            const daimyo = this.game.getClanDaimyo(oldClanId);
            if (daimyo && busho.id !== daimyo.id && !busho.nemesisIds.includes(daimyo.id)) {
                const nemesisCount = (reason === 'banish') ? 180 : 60;
                busho.nemesisList.push({ id: daimyo.id, count: nemesisCount });
                busho.nemesisIds.push(daimyo.id);
            }
        }

        // ★新しい処理：滅亡した場合はそのまま留まり、自ら出奔した場合は近いお城を探します
        if (busho.castleId) {
            const currentCastle = this.game.getCastle(busho.castleId);
            let targetCastle = null;

            // 滅亡ではなく、自ら出奔した場合のみ、お引越し先を探します
            if (!options.destinationCastleId && oldClanId !== 0 && !isClanDestroyed && currentCastle) {
                // --- 波紋のように道を辿って、一番近いお城を探す魔法（幅優先探索） ---
                const queue = [{ castle: currentCastle, steps: 0 }];
                let queueHead = 0;
                const visited = new Set([currentCastle.id]);
                const bestGroup = [];
                const maxSearchSteps = 15;
                let nearestSteps = Infinity;
                let bestAffDiff = Infinity;

                while (queueHead < queue.length) {
                    const { castle, steps } = queue[queueHead++];
                    if (steps > nearestSteps || steps > maxSearchSteps) break;

                    // 最短階層の中で相性差が最小の拠点だけを、探索順に保持する。
                    if (castle.id !== currentCastle.id && castle.ownerClan !== 0 && castle.ownerClan !== oldClanId) {
                        const lord = this.game.getBusho(castle.castellanId) || this.game.getClanDaimyo(castle.ownerClan);
                        const affDiff = lord ? PersonnelRules.calcAffinityDiff(busho.affinity, lord.affinity) : 50;
                        nearestSteps = steps;
                        if (affDiff < bestAffDiff) {
                            bestAffDiff = affDiff;
                            bestGroup.length = 0;
                        }
                        if (affDiff === bestAffDiff) bestGroup.push(castle);
                    }

                    // これ以上遠い階層は候補にならない。既に入った同階層は最後まで比較する。
                    if (steps >= nearestSteps || steps >= maxSearchSteps) continue;
                    if (castle.adjacentCastleIds) {
                        for (const adjId of castle.adjacentCastleIds) {
                            if (!visited.has(adjId)) {
                                visited.add(adjId);
                                const adjC = this.game.getCastle(adjId);
                                if (adjC) queue.push({ castle: adjC, steps: steps + 1 });
                            }
                        }
                    }
                }

                if (bestGroup.length > 0) {
                    // 候補1件の場合も従来どおり乱数を1回消費する。
                    targetCastle = bestGroup[Math.floor(Math.random() * bestGroup.length)];
                }
            }

            // 新しい行き先が見つかっていればそこへ、見つからなければ（滅亡時など）元のお城の周辺にとどまります
            const nextCastleId = options.destinationCastleId || (targetCastle ? targetCastle.id : busho.castleId);
            // 下野先が別城である場合だけ滞在開始月を更新する。
            // 旧城での実際の離脱日が不定なので、架空の滞在履歴は作らない。
            if (Number(busho.castleId) !== Number(nextCastleId)) {
                this._recordCastleArrival(busho, 0, nextCastleId);
            }
            this.enterCastle(busho, nextCastleId, options);
        }

        // ★軽量化：抜けた元大名家だけ派閥を再編します。
        if (options.deferFactionUpdate !== true && this.game && this.game.factionSystem && oldClanId !== 0) {
            this.game.factionSystem.updateFactions(oldClanId);
        }

        // ★ここから追加：画面の絵をすぐに描き直す魔法！
        if (options.deferUI !== true) this.updateUI();
    }

    // ★追加：スキルマネージャーの情報をもとに諸勢力を結成
    _createSurvivalKunishu(busho, oldClanId, survivalInfo, options = {}) {
        // 大名家を抜ける処理
        busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
        this.resetFactionData(busho);
        
        this.setClanIdRaw(busho, 0);
        this.setActivityStatusRaw(busho, window.GameConstants.BushoStatus.ACTIVE);
        busho.isCastellan = false;
        busho.isDaimyo = false;
        busho.isCommander = false;
        
        const newKunishuId = this.game.kunishuSystem.allocateRegularDynamicKunishuId();
        
        let familyName = busho.familyName || busho.name.split('|')[0] || busho.name;
        let familyYomi = busho.familyYomi || busho.yomi.split('|')[0] || busho.yomi;
        
        // スキルマネージャーから渡された数値をそのままセットします
        const newKunishu = new Kunishu({
            id: newKunishuId,
            name: familyName + "家",
            yomi: familyYomi + "け",
            castleId: busho.castleId,
            leaderId: busho.id,
            maxSoldiers: survivalInfo.maxSoldiers,
            soldiers: survivalInfo.soldiers,
            training: survivalInfo.training,
            defaultTraining: survivalInfo.defaultTraining,
            morale: survivalInfo.morale,
            defaultMorale: survivalInfo.defaultMorale,
            horses: survivalInfo.horses,
            maxHorses: survivalInfo.maxHorses,
            guns: survivalInfo.guns,
            maxGuns: survivalInfo.maxGuns,
            defense: survivalInfo.defense,
            maxDefense: survivalInfo.maxDefense,
            ideology: survivalInfo.ideology
        });
        newKunishu._survivalClanId = oldClanId; // 残党である目印

        // ★追加：自分たちを滅ぼした勢力を探して、関係値を0（敵対）にします
        const myCastle = this.game.getCastle(busho.castleId);
        let enemyClanId = 0;
        if (myCastle && myCastle.lastAttackerClanId > 0 && !myCastle.lastAttackerIsKunishu) {
            // 最後に攻撃してきたのが大名家なら、それを敵とみなします
            enemyClanId = myCastle.lastAttackerClanId;
        } else if (myCastle && myCastle.ownerClan > 0 && myCastle.ownerClan !== oldClanId) {
            // 万が一記録が取れなかった時の保険として、今お城を奪っている大名家を敵とみなします
            enemyClanId = myCastle.ownerClan;
        }
        
        // 敵が見つかったら、関係値を0にして箱にしまいます
        if (enemyClanId > 0) {
            this.game.kunishuSystem.setRelation(newKunishu, enemyClanId, 0);
        }
        
        this.game.kunishuSystem.kunishus.push(newKunishu);
        busho.belongKunishuId = newKunishuId;
        
        // 妻の所属・旧家の姫名簿・外交婚姻を、通常の所属変更と同じ窓口で同期する。
        this.syncSpousesForClanChange(busho, oldClanId, 0, {
            refreshDiplomacy: busho.isHostage !== true
        });
        
        // 残党結成も滅亡時の一括処遇の一部。途中では城主を確定しない。
        this.leaveCastle(busho, options);
        this.enterCastle(busho, newKunishu.castleId, options);
        
        this.game.ui.log(`【${survivalInfo.skillName}】${busho.name}は滅亡を逃れ、${this.game.getCastle(newKunishu.castleId).name}周辺に潜伏し抗戦を続けるようです。`);

        // すでに浪人化された旧家臣を回収する
        this.game.bushos.forEach(b => {
            if (window.BushoStatusRules.isRonin(b) && b._lastClanId === oldClanId && b.id !== busho.id) {
                this._joinSurvivalKunishu(b, newKunishu, options);
            }
        });

        // 通常の浪人化と同じく、同一事件の一括移籍中は派閥再編を保留できる。
        if (options.deferFactionUpdate !== true && this.game && this.game.factionSystem && oldClanId !== 0) {
            this.game.factionSystem.updateFactions(oldClanId);
        }
        // 動的諸勢力が既存の大名家・諸勢力と同名でも、作成直後から表示名を識別できるようにする。
        if (this.game && typeof this.game.updateClanDisplayNames === 'function') this.game.updateClanDisplayNames();
        
        // 通常時の描画は維持し、一括処理中だけ最後へまとめる。
        if (options.deferUI !== true) this.updateUI();
    }

    // ★追加：旧家臣が生存スキルの諸勢力に合流する処理
    _joinSurvivalKunishu(busho, kunishu, options = {}) {
        const oldClanId = Number(busho.clan) || 0;
        // 旧家から直接合流した場合のみ一度だけ半減。すでに浪人化済みの家臣は
        // becomeRonin() で半減済みなので、ここで二重に減らさない。
        if (oldClanId !== 0) {
            busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
        }
        this.resetFactionData(busho);
        this.setClanIdRaw(busho, 0);
        
        // ★修正：死亡や未登場の武将は状態を強制的に変えないようにします
        if (window.LifeStatusRules.isPresent(busho)) {
            this.setActivityStatusRaw(busho, window.GameConstants.BushoStatus.ACTIVE);
        }
        
        busho.isCastellan = false;
        busho.isDaimyo = false;
        busho.isCommander = false;
        busho.belongKunishuId = kunishu.id;
        
        // すでに浪人化済みなら oldClanId=0 なので何もせず、旧家から直接合流する時だけ同期する。
        this.syncSpousesForClanChange(busho, oldClanId, 0, {
            refreshDiplomacy: busho.isHostage !== true
        });

        // 滅亡後の別城からの残党合流も、実際の着任月を所属移動の正本で記録する。
        // 旧家での滞在期間は所属変更で不定のため推定せず、合流先への着任だけ確定する。
        // 単独合流は従来どおり即時更新、一括滅亡中は城主確定を最後まで保留。
        this.moveCastle(busho, kunishu.castleId, { ...options, stayHistoryFromCastleId: 0, deferUI: true });
    }

    /**
     * ③ 同じ大名家の中で、別のお城に「移動」する時の魔法
     * @param {object} busho - 移動する武将
     * @param {number} newCastleId - 移動先のお城のID
     */
    moveCastle(busho, newCastleId, options = {}) {
        const previousCastleId = busho.castleId;
        // 通常転任ではここが唯一の在城履歴記録箇所。
        // 戦後の捕虜帰還は移動元の滞在を保証できないため、移動元0を明示する。
        if (Number(previousCastleId) !== Number(newCastleId)) {
            this._recordCastleArrival(busho,
                options.stayHistoryFromCastleId === 0 ? 0 : previousCastleId, newCastleId);
        }
        // 1. 今のお城から出ます。戦後の一括移動などでは城主再選を最後まで保留できます。
        this.leaveCastle(busho, options);
        
        // 2. 新しいお城に入る前にバッジを外します
        busho.isCastellan = false; 
        
        // 国主の在職は軍団データが正本。ただしAI人事の新設中は、先に席だけ確保して
        // 直轄城から移動し、最後に所領を割り当てる。その暫定席はここで解散しない。
        const myLegion = PersonnelRules.findCommanderLegion(this.game?.legions, busho);
        const oldCastle = this.game.getCastle(previousCastleId);
        const wasSeatedCommander = !!myLegion && (busho.isCommander === true
            || (oldCastle && this._isCommanderInCastle(busho, oldCastle)));
        if (wasSeatedCommander) {
            const newCastle = this.game.getCastle(newCastleId);
            if (newCastle && this._isCommanderInCastle(busho, newCastle)) {
                busho.isCommander = true; // 正本に合わせて派生フラグを復元する
            } else if (this.game.castleManager) {
                this.game.castleManager.disbandLegion(myLegion.id);
            }
        } else if (!myLegion && busho.isCommander) {
            busho.isCommander = false; // 席のない古い表示状態だけ解消
        }

        // プレイヤー当主が国主の所領へ入る場合は、既存の撤退時と同じく
        // 該当軍団だけを正規窓口で解散して、当主の居城を直轄にする。
        if (busho.isDaimyo && this.game.phase === 'game' && !this.game.isWatchMode
            && Number(busho.clan) === Number(this.game.playerClanId)) {
            const targetCastle = this.game.getCastle(newCastleId);
            if (targetCastle && Number(targetCastle.ownerClan) === Number(busho.clan)
                && Number(targetCastle.legionId) > 0) {
                const legion = this.game.getLegionByClanNo(busho.clan, targetCastle.legionId);
                if (legion) this.game.castleManager.disbandLegion(legion.id);
            }
        }

        // 3. 新しいお城に入ります
        this.enterCastle(busho, newCastleId, options);
        // ★ここから追加：画面の絵をすぐに描き直す魔法！
        if (options.deferUI !== true) this.updateUI();
    }

    // 城の所有者変更は CastleManager.changeOwner() に一元化しました。

    /**
     * 同じ命令で複数人が移動するときは、各人の所属・在城更新だけ先に行い、
     * 出発元と到着先の城主を最終状態から一度だけ決める。
     * 一人ずつ自動選出すると移動途中の仮城主が任命履歴に残るため。
     */
    moveCastleGroup(bushos, newCastleId, options = {}) {
        if (!Array.isArray(bushos) || bushos.length === 0) return;
        const sourceIds = new Set();
        bushos.forEach(busho => {
            if (!busho) return;
            const previousId = Number(busho.castleId);
            if (previousId > 0 && previousId !== Number(newCastleId)) sourceIds.add(previousId);
            this.moveCastle(busho, newCastleId, { deferCastleLordUpdate: true, deferUI: true });
        });
        const destination = this.game.getCastle(newCastleId);
        if (options.deferCastleLordUpdate === true) {
            // 一括独立など、呼出元が複数の処遇をひとつの操作として確定する場合。
            // 所属Systemが実際の移動元・移動先を収集し、最終更新だけ呼出元に委ねる。
            if (options.affectedCastleLordIds) {
                sourceIds.forEach(id => options.affectedCastleLordIds.add(id));
                if (destination) options.affectedCastleLordIds.add(Number(destination.id));
            }
        } else {
            sourceIds.forEach(id => {
                const source = this.game.getCastle(id);
                if (source) this.updateCastleLord(source);
            });
            if (destination) this.updateCastleLord(destination);
        }
        // 史実イベント等で既に共通の終了描画がある場合のみ、途中描画を保留する。
        // 通常の一括転任やAI人事はこれまでどおり一度だけ即時更新する。
        if (options.deferUI !== true) this.updateUI();
    }

    /**
     * （共通の道具）お城から出る時の処理
     */
    leaveCastle(busho, options = {}) {
        if (busho.castleId) {
            const oldCastle = this.game.getCastle(busho.castleId);
            if (oldCastle) {
                // お城のリストから自分を消します
                oldCastle.samuraiIds = oldCastle.samuraiIds.filter(id => Number(id) !== Number(busho.id));
                
                // もし自分が城主だったら、城主を空っぽにします
                if (Number(oldCastle.castellanId) === Number(busho.id)) {
                    this.setCastellanRaw(oldCastle, null);
                }
                if (options.deferCastleLordUpdate !== true) this.updateCastleLord(oldCastle);
            }
        }
    }

    /**
     * （共通の道具）お城に入る時の処理
     */
    enterCastle(busho, newCastleId, options = {}) {
        this.setCastleIdRaw(busho, newCastleId);
        const newCastle = this.game.getCastle(newCastleId);
        if (newCastle) {
            // ★修正：死亡や未登場の武将はお城のリストには入れないようにします
            if (window.LifeStatusRules.isPresent(busho)) {
                // お城のリストに自分がいなければ、名前を書きます
                if (!newCastle.samuraiIds.some(id => Number(id) === Number(busho.id))) {
                    newCastle.samuraiIds.push(Number(busho.id));
                }
            }
            if (options.deferCastleLordUpdate !== true) this.updateCastleLord(newCastle);
        }
    }

    /**
     * 通常の別家移籍に伴う妻（姫）の所属と外交婚姻を同期する。
     * 独立・寝返りも妻の現所属・姫名簿はここで同期する。ただし独立時の
     * 外交関係の継承・破棄は後続の DiplomacyManager.reorganizeRelationsAfterRebellion() が正本。
     */
    syncSpousesForClanChange(busho, oldClanId, newClanId, { refreshDiplomacy = true } = {}) {
        if (!busho || !this.game || !Array.isArray(busho.wifeIds) || busho.wifeIds.length === 0) return;
        const oldId = Number(oldClanId) || 0;
        const newId = Number(newClanId) || 0;
        if (oldId === newId) return;

        const oldClan = oldId > 0 ? this.game.getClan(oldId) : null;
        const newClan = newId > 0 ? this.game.getClan(newId) : null;
        if (oldClan && Array.isArray(oldClan.princessIds)) {
            oldClan.princessIds = oldClan.princessIds.filter(id => !busho.wifeIds.some(wId => Number(wId) === Number(id)));
        }
        if (newClan) {
            if (!Array.isArray(newClan.princessIds)) newClan.princessIds = [];
            busho.wifeIds.forEach(wId => {
                if (!newClan.princessIds.some(id => Number(id) === Number(wId))) newClan.princessIds.push(Number(wId));
            });
        }

        // 全妻の所属を先に更新してから外交婚姻を再評価する。
        // 同じ実家の妻が複数いる場合も、途中状態で旧婚姻を残さないため順序を分ける。
        const touchedPairs = new Map();
        busho.wifeIds.forEach(wId => {
            const wife = this.game.getPrincess(wId);
            if (!wife) return;
            const originId = Number(wife.originalClanId) || 0;
            wife.currentClanId = newId;
            if (!refreshDiplomacy || !this.game.diplomacyManager || originId <= 0) return;
            [[originId, oldId], [originId, newId]].forEach(([a, b]) => {
                if (a <= 0 || b <= 0 || a === b) return;
                const key = a < b ? `${a}:${b}` : `${b}:${a}`;
                if (!touchedPairs.has(key)) touchedPairs.set(key, [a, b]);
            });
        });
        if (refreshDiplomacy && this.game.diplomacyManager) {
            touchedPairs.forEach(([a, b]) => this.game.diplomacyManager.refreshMarriageRelation(a, b));
        }
    }

    /**
     * 平和的な勢力吸収で、武将移籍後も旧家に残る未婚姫を吸収先へ移す。
     */
    transferUnmarriedPrincesses(oldClanId, newClanId) {
        if (!this.game || !Array.isArray(this.game.princesses)) return;
        const oldId = Number(oldClanId) || 0;
        const newId = Number(newClanId) || 0;
        if (oldId <= 0 || newId <= 0 || oldId === newId) return;
        const oldClan = this.game.getClan(oldId);
        const newClan = this.game.getClan(newId);
        if (!newClan) return;
        if (!Array.isArray(newClan.princessIds)) newClan.princessIds = [];

        this.game.princesses.forEach(princess => {
            if (!princess || Number(princess.currentClanId) !== oldId) return;
            if (princess.status !== 'unmarried' || Number(princess.husbandId || 0) > 0) return;
            // 滅亡家から引き取る未婚姫は、以後は新主家からの外交婚姻に使われる。
            // 旧家のままだと婚姻成立後の共通照合が新主家との姻戚を見失う。
            // 戦争による滅亡時の未婚姫引取と同じ扱いとし、既婚姫の実家は変えない。
            princess.originalClanId = newId;
            princess.currentClanId = newId;
            if (oldClan && Array.isArray(oldClan.princessIds)) {
                oldClan.princessIds = oldClan.princessIds.filter(id => Number(id) !== Number(princess.id));
            }
            if (!newClan.princessIds.some(id => Number(id) === Number(princess.id))) {
                newClan.princessIds.push(Number(princess.id));
            }
        });
    }

    /**
     * 大名家を丸ごと吸収する一括移管の正本。
     * 外交・史実イベントの成立判定や会話は呼び出し側が担当し、軍団・領地・所属・姫の
     * 移管と派閥の確定だけをここで共通化する。通常の一人ずつの移籍は既存APIに任せる。
     * `includeDead` は既存イベントごとの対象範囲を維持するための指定。
     */
    absorbClan(subordinateClanId, dominantClanId, {
        excludeBushoId = 0, fixedLoyalty = null, includeDead = true,
        markExtinctionNotified = false, deferFactionUpdate = false
    } = {}) {
        const oldId = Number(subordinateClanId) || 0;
        const newId = Number(dominantClanId) || 0;
        if (oldId <= 0 || newId <= 0 || oldId === newId) return false;

        // 所属は移管を開始する前に確定する。進行途中の索引再構築に左右されない。
        const members = (typeof this.game.getClanBushos === 'function'
            ? this.game.getClanBushos(oldId) : this.game.bushos.filter(b => Number(b.clan) === oldId))
            .filter(b => Number(b.id) !== Number(excludeBushoId)
                && (includeDead || !window.LifeStatusRules.isDead(b))).slice();
        const castles = this.game.getClanCastles(oldId).slice();
        const legions = (this.game.legions || []).filter(l => Number(l.clanId) === oldId).slice();
        legions.forEach(l => this.game.castleManager.disbandLegion(l.id));
        castles.forEach(c => this.game.castleManager.changeOwner(c, newId, true, 0));

        members.forEach(b => {
            if (fixedLoyalty !== null) {
                // 固定忠誠の史実イベントは従来どおり正規joinClanを使用する。
                // ただし一括移籍途中の仮城主・派閥・UI確定だけを保留する。
                this.joinClan(b, newId, b.castleId, fixedLoyalty, false, {
                    deferFactionUpdate: true, deferCastleLordUpdate: true, deferUI: true
                });
            } else {
                b.isDaimyo = false;
                this.transferClanRaw(b, newId, { syncSpouses: true });
                this.updateLoyaltyForNewLord(b, newId);
            }
        });
        this.transferUnmarriedPrincesses(oldId, newId);
        // 平和的な吸収でも旧主家は消滅する。外家へ預けた人質は移籍対象に
        // 含まれないため、滅亡時と同じ外交の共通窓口で担保だけ解除する。
        this.game.diplomacyManager?.settleHostagesFromExtinctClan?.(oldId);
        if (markExtinctionNotified) {
            const absorbed = this.game.getClan(oldId);
            if (absorbed) absorbed.extinctionNotified = true;
        }

        // 旧家の家臣が全員移動し終わった後だけ役職・派閥を確定する。
        // 固定忠誠イベントの通常joinClanでも、移動の途中に仮城主を選ばない。
        if (fixedLoyalty !== null && typeof this.game.updateCastleLord === 'function') {
            castles.forEach(c => this.game.updateCastleLord(c));
        }
        // 通常の臣従はここで最終確定する。史実イベントのように
        // 上位の共通終了処理が全国を再編する場合だけ、その一度へ委譲する。
        if (!deferFactionUpdate && this.game.factionSystem) {
            this.game.factionSystem.updateFactions(oldId);
            this.game.factionSystem.updateFactions(newId);
        }
        return true;
    }

    /**
     * 周辺処理を呼び出し側が管理する別家移籍用の共通窓口。
     * 旧派閥・承認欲求は必ず破棄し、必要な通常移籍だけ妻/婚姻も同期する。
     */
    transferClanRaw(busho, newClanId, { syncSpouses = false } = {}) {
        if (!busho) return 0;
        const oldClanId = Number(busho.clan) || 0;
        const nextClanId = Number(newClanId) || 0;
        if (oldClanId === nextClanId) return oldClanId;
        // 城主の引抜・臣従・史実イベントなども通る正規の一括移籍入口。
        // 預かり家から離れた人質の担保だけ、通常移籍と同じ外交窓口で終了する。
        this._settleDepartingHostage(busho, nextClanId);
        this.resetFactionData(busho);
        this.setClanIdRaw(busho, nextClanId);
        if (syncSpouses) this.syncSpousesForClanChange(busho, oldClanId, nextClanId, { refreshDiplomacy: true });
        return oldClanId;
    }

    /**
     * （共通の道具）派閥や承認欲求のデータをまっさらにリセットする処理
     */
    resetFactionData(busho) {
        busho.factionId = 0;
        busho.isFactionLeader = false;
        busho.recognitionNeed = 0;
        busho.factionSeikaku = "無所属";
        busho.factionHoshin = "無所属";
        busho.factionName = "";
        busho.factionYomi = "";
        busho.belongKunishuId = 0;

        // ★修正：もし軍団の国主だった場合、城の管理システムにお願いして軍団ごと解散させます！
        if (this.game && this.game.legions && this.game.castleManager) {
            const myLegion = this.game.legions.find(l => Number(l.commanderId) === Number(busho.id));
            if (myLegion) {
                this.game.castleManager.disbandLegion(myLegion.id);
            }
        }
    }

    /**
     * （共通の道具）新しい殿様との相性で忠誠度を決める処理
     */
    updateLoyaltyForNewLord(busho, clanId) {
        // 新しい殿様（大名）を探します
        const daimyo = this.game.getClanDaimyo(clanId) || { affinity: 50 };
        
        // 殿様との相性の「ズレ（差）」を計算します（0〜50の数字になります）
        const affDiff = PersonnelRules.calcAffinityDiff(daimyo.affinity, busho.affinity);
        
        // ズレが0（ピッタリ）なら50アップ、ズレが50（真逆）なら0アップにします
        const loyaltyUp = 50 - affDiff;
        
        // 基本の50にアップ分を足して、最高100までにします
        busho.loyalty = Math.min(100, 50 + loyaltyUp);
    }

    /**
     * （共通の道具）画面の絵をすぐに描き直す魔法！
     */
    updateUI(forceDuringAI = false) {
        if (!this.game || !this.game.ui) return;

        // ★最重要安定化：
        // AI思考中の武将移動・登用・下野のたびに renderMap() を呼ぶと、
        // 城DOM再生成＋雪レイヤー＋領土色ImageData更新が短時間に何度も重なります。
        // AI中は内部データだけ更新し、次に通常画面を描くタイミングまで延期します。
        if (this.game.isProcessingAI && !forceDuringAI) {
            this.game._aiDeferredMapRefresh = true;
            return;
        }

        try {
            this.game.ui.renderMap();
            this.game._aiDeferredMapRefresh = false;
            // パネルが開いている（お城が選択されている）時だけ更新するように安全対策をします
            if (this.game.ui.currentCastle && typeof this.game.ui.updatePanelHeader === 'function') {
                this.game.ui.updatePanelHeader();
            }
        } catch (e) {
            console.warn("UI更新をスキップしました", e);
        }
    }
    
    /**
     * ========================================================
     * ★ここからは「人事部」の魔法です！★
     * ========================================================
     */

    /**
     * ① AI大名の軍師任命
     */
    appointAIGunshi(castle, castellan) {
        if (castellan.isDaimyo && Number(castle.ownerClan) !== Number(this.game.playerClanId)) {
            const currentGunshi = this.game.getClanGunshi(castle.ownerClan);
            if (!currentGunshi) {
                const daimyoFactionId = castellan.factionId;
                // 自家の在城名簿を一巡し、最高順位の同点者だけを元の順序で保持する。
                // 智謀降順・相性差昇順・功績降順。抽選は全候補の評価終了後だけ行う。
                const tied = [];
                let bestIntelligence = -Infinity;
                let bestAffinityDiff = Infinity;
                let bestAchievement = -Infinity;
                for (const c of this.game.getClanCastles(castle.ownerClan)) {
                    for (const b of this.game.getCastleBushos(c.id)) {
                        if (!window.BushoStatusRules.isActiveClanMember(b, castle.ownerClan)
                            || b.isDaimyo || b.isCommander || b.isCastellan || b.factionId !== daimyoFactionId) continue;
                        const intelligence = b.intelligence;
                        if (intelligence < bestIntelligence) continue;
                        const affinityDiff = PersonnelRules.calcAffinityDiff(b.affinity, castellan.affinity);
                        const achievement = b.achievementTotal || 0;
                        const comparison = intelligence - bestIntelligence || bestAffinityDiff - affinityDiff || achievement - bestAchievement;
                        if (comparison < 0) continue;
                        if (comparison > 0) {
                            tied.length = 0;
                            bestIntelligence = intelligence;
                            bestAffinityDiff = affinityDiff;
                            bestAchievement = achievement;
                        }
                        tied.push(b);
                    }
                }
                if (tied.length > 0) {
                    const newGunshi = tied[tied.length > 1 ? Math.floor(Math.random() * tied.length) : 0];
                    this.appointClanGunshi(castle.ownerClan, newGunshi);
                }
            }
        }
    }

    /**
     * 城側の正本が別の城主へ切り替わる時、以前の城主バッジだけを確実に掃除する。
     * 城内全員へ影響を広げず、castle.castellanId が指していた人物だけを対象にする。
     */
    _clearPreviousCastellanFlag(castle, nextCastellanId = 0) {
        const previousId = Number(castle && castle.castellanId) || 0;
        const nextId = Number(nextCastellanId) || 0;
        if (previousId <= 0 || previousId === nextId || !this.game || typeof this.game.getBusho !== 'function') return;
        const previous = this.game.getBusho(previousId);
        if (previous) previous.isCastellan = false;
    }

    /**
     * 城主任命の低レベル正本。選考・履歴・在城資格は呼出元が決め、
     * Castle.castellanId と旧・新城主の表示フラグだけを一度に一致させる。
     * 自動選考と正式任命・戦後配置のどちらからもこの窓口を使う。
     */
    setCastellanRaw(castle, newCastellan = null) {
        if (!castle) return;
        const nextId = Number(newCastellan?.id || 0);
        this._clearPreviousCastellanFlag(castle, nextId);
        castle.castellanId = nextId;
        if (newCastellan) newCastellan.isCastellan = true;
    }

    /**
     * ② 城主の自動決定と更新
     */
    updateCastleLord(castle) {
        if (!castle || castle.ownerClan === 0) {
            if (castle) {
                this.setCastellanRaw(castle, null);
            }
            return;
        }

        const bushos = this.game.getCastleBushos(castle.id).filter(b => window.BushoStatusRules.isActiveClanMember(b, castle.ownerClan));
        if (bushos.length === 0) {
            this.setCastellanRaw(castle, null);
            return;
        }
        
        const daimyo = bushos.find(b => b.isDaimyo);
        if (daimyo) {
            bushos.forEach(b => { b.isCastellan = false; });
            this.setCastellanRaw(castle, daimyo);
            castle.isDelegated = false;
            if (daimyo.isGunshi) this.clearGunshiRole(daimyo);
            return;
        }
        
        const commander = bushos.find(b => this._isCommanderInCastle(b, castle));
        if (commander) {
            commander.isCommander = true; // 表示用フラグは軍団側の正本から復旧する
            bushos.forEach(b => { b.isCastellan = false; });
            this.setCastellanRaw(castle, commander);
            if (commander.isGunshi) this.clearGunshiRole(commander);
            return;
        }

        // 城内にいる城主バッジを持っている武将のリストを作成します
        const lords = bushos.filter(b => b.isCastellan);
        
        if (lords.length >= 2) {
            // 城主が２人以上いる場合は、その複数の中から新しい城主を決めます
            this.electCastellan(castle, lords);
        } else if (lords.length === 1) {
            // 城主が１人だけなら、元々の城主をそのまま維持します
            this.setCastellanRaw(castle, lords[0]);
            if (lords[0].isGunshi) this.clearGunshiRole(lords[0]);
        } else {
            // 城主が誰もいない場合は、城内の全武将から新しい城主を決めます
            this.electCastellan(castle, bushos);
        }
    }

    /** 転任前の人員見積り用。正常な単一城主状態では、残留城主は乱数なしで確定できる。 */
    previewVacantCastellanAfterDeparture(castle, departing) {
        const remaining = this.game.getCastleBushos(castle.id).filter(b =>
            b !== departing && window.BushoStatusRules.isActiveClanMember(b, castle.ownerClan));
        // 既存の城主を維持する場合は随伴資格が変わらない。大名・国主優先も実選出と同じ。
        if (remaining.length === 0 || remaining.some(b => b.isCastellan || b.isDaimyo || this._isCommanderInCastle(b, castle))) return null;
        return this._selectCastellanByScore(castle, remaining);
    }

    // 城主の忠誠段階・採点は正式任命と事前見積りで共通。役職付与や履歴はここでは行わない。
    _selectCastellanByScore(castle, bushos) {
        // 最も高い忠誠段階の候補を一度の走査で集める。現職城主は最高段階に含める。
        const candidates = [];
        let bestTier = -1;
        for (const b of bushos) {
            const loyalty = b.loyalty;
            const tier = loyalty >= 90 || b.isCastellan ? 3 : loyalty >= 80 ? 2 : loyalty >= 70 ? 1 : 0;
            if (tier < bestTier) continue;
            if (tier > bestTier) {
                candidates.length = 0;
                bestTier = tier;
            }
            candidates.push(b);
        }

        const daimyo = this.game.getClanDaimyo(castle.ownerClan); // ★高速化：索引を使って一瞬で見つけます
        const innovation = daimyo ? daimyo.innovation : 50;
        const abilityFactor = innovation / 100;
        const meritFactor = (100 - innovation) / 100;

        return GameMath.maxBy(candidates, b => {
            const leadership = b.leadership;
            const leadScore = Math.min(leadership, 80) * 0.8 + Math.max(leadership - 80, 0) * 0.8 * 0.3;
            const strength = b.strength;
            const strScore = Math.min(strength, 50) * 0.5 + Math.max(strength - 50, 0) * 0.5 * 0.3;
            const politics = b.politics;
            const polScore = Math.min(politics, 80) * 0.8 + Math.max(politics - 80, 0) * 0.8 * 0.3;
            const diplomacy = b.diplomacy;
            const dipScore = Math.min(diplomacy, 60) * 0.6 + Math.max(diplomacy - 60, 0) * 0.6 * 0.3;
            const intelligence = b.intelligence;
            const intScore = Math.min(intelligence, 60) * 0.6 + Math.max(intelligence - 60, 0) * 0.6 * 0.3;
            const charm = b.charm;
            const charmScore = Math.min(charm, 70) * 0.8 + Math.max(charm - 70, 0) * 0.8 * 0.3;
            const abilityScore = leadScore + strScore + polScore + dipScore + intScore + charmScore;
            const meritScore = Math.sqrt((b.achievementTotal || 0) * 64);
            let score = (abilityScore * abilityFactor) + (meritScore * meritFactor);

            if (b.isCastellan) score += Math.floor(Math.random() * 41) + 80;
            if (b.isFactionLeader) score += 10000;
            if (b.isRetired) score -= 50000;
            if (b.isGunshi) score -= 100000;
            return score;
        });
    }

    electCastellan(castle, bushos) {
        const previousCastellanId = Number(castle && castle.castellanId) || 0;
        // 国主が存在する城では、城主の再任命ロジックを走らせないようにガードします
        if (bushos && bushos.some(b => this._isCommanderInCastle(b, castle))) return;

        if (castle.ownerClan === this.game.playerClanId) {
            const currentLord = bushos.find(b => b.id === castle.castellanId);
            if (currentLord) {
                bushos.forEach(b => b.isCastellan = false);
                this.setCastellanRaw(castle, currentLord);
                return; 
            }
        }

        const best = this._selectCastellanByScore(castle, bushos);

        bushos.forEach(b => b.isCastellan = false);
        this.setCastellanRaw(castle, best);
        
        if (best.isGunshi) {
            this.clearGunshiRole(best);
        }
        
        if (Number(best.id) !== previousCastellanId && this.game.phase === 'game' && !this.game.isRestoringSave && this.game.historySystem) {
            const clan = this.game.getClan ? this.game.getClan(castle.ownerClan) : null;
            const clanName = clan ? clan.name : '大名家';
            this.game.historySystem.record(`【城主任命】${clanName}は${best.fullName || best.name}を${castle.name}の城主に任命しました。`, {
                clanIds: [castle.ownerClan], category: 'appointment', inferCurrentTurn: false
            });
        }
    }

    updateAllCastlesLords() {
        this.game.castles.forEach(c => this.updateCastleLord(c));
    }
    
    /**
     * 月初の浪人移動処理
     */
     processRoninMovements() {
        // 全武将から「浪人」かつ「諸勢力に所属していない（IDが0または未定義）」武将を抽出
        const ronins = this.game.bushos.filter(b => window.BushoStatusRules.isRonin(b) && !b.belongKunishuId);
        // 全国拠点順は、複数候補から実際に移動先を抽選する時だけ必要になる。
        let castleOrderById;
        for (const ronin of ronins) {
            const currentCastle = this.game.getCastle(ronin.castleId);
            if (!currentCastle) continue;

            // MapGraphServiceは新しい候補配列を返すため、複製は不要。
            const neighbors = this.game.mapGraph.getAdjacentCastles(currentCastle);
            if (neighbors.length === 0 || Math.random() >= 0.05) continue;

            // 旧来のgame.castles順と5%判定→移動先抽選の乱数順を維持する。
            if (neighbors.length > 1) {
                castleOrderById ??= new Map(this.game.castles.map((castle, index) => [Number(castle.id), index]));
                neighbors.sort((a, b) => (castleOrderById.get(Number(a.id)) ?? Number.MAX_SAFE_INTEGER)
                    - (castleOrderById.get(Number(b.id)) ?? Number.MAX_SAFE_INTEGER));
            }
            const targetCastle = neighbors[Math.floor(Math.random() * neighbors.length)];
            this.moveCastle(ronin, targetCastle.id);
        }
    }

}