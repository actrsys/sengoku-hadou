/**
 * diplomacy.js
 * 外交システムを管理するクラス
 * 大名（Clan）間の感情値と関係状態を管理します。
 */

class DiplomacyManager {
    constructor(game) {
        this.game = game;
    }

    /**
     * 遅延初期化とデータ取得
     * データが存在しない場合はデフォルト値を生成して返します
     */
    getDiplomacyData(clanId, targetId) {
        const clan = this.game.getClan(clanId);
        if (!clan) return null;

        if (!clan.diplomacyValue) {
            clan.diplomacyValue = {};
        }

        if (!clan.diplomacyValue[targetId]) {
            // 相手側(targetId)のデータに自分(clanId)への設定があるか確認します
            const targetClan = this.game.getClan(targetId);
            if (targetClan && targetClan.diplomacyValue && targetClan.diplomacyValue[clanId]) {
                // もし相手側が設定を持っていれば、同じ値をコピーします
                const oppData = targetClan.diplomacyValue[clanId];
                let mirroredStatus = oppData.status;
                if (oppData.status === window.GameConstants.DiplomacyStatus.DOMINANT) {
                    mirroredStatus = window.GameConstants.DiplomacyStatus.SUBORDINATE;
                } else if (oppData.status === window.GameConstants.DiplomacyStatus.SUBORDINATE) {
                    mirroredStatus = window.GameConstants.DiplomacyStatus.DOMINANT;
                }
                clan.diplomacyValue[targetId] = {
                    status: mirroredStatus,
                    sentiment: oppData.sentiment,
                    trucePeriod: oppData.trucePeriod || 0,
                    isMarriage: oppData.isMarriage || false,
                    isEvent: oppData.isEvent || false, // ★追加：イベントフラグもコピーします
                    hostageIds: oppData.hostageIds ? [...oppData.hostageIds] : [], // ★相手が人質リストを持っていればコピー（同期）します
                    subordinateMonths: oppData.subordinateMonths || 0 // ★追加：従属・支配の継続月数も同期します
                };
            } else {
                // どちらも持っていなければ、初期値の50になります
                clan.diplomacyValue[targetId] = {
                    status: window.GameConstants.DiplomacyStatus.NORMAL, // 状態値の正本は GameConstants
                    sentiment: 50,  // 感情値: 0 - 100
                    trucePeriod: 0, // ★初期値は0にします
                    isMarriage: false, // ★今回追加：最初は結婚のシールは貼っていません
                    isEvent: false, // ★追加：最初はイベントフラグもなし
                    hostageIds: [], // ★新しく空っぽの人質リストを用意します
                    subordinateMonths: 0 // ★追加：従属・支配関係の継続月数を覚える箱
                };
            }
        }
        return clan.diplomacyValue[targetId];
    }

    /**
     * 二国間の現在の関係を返す
     */
    getRelation(clanId, targetId) {
        return this.getDiplomacyData(clanId, targetId);
    }

    /**
     * 婚姻は同盟・支配・従属などの基本状態とは別軸で保持する。
     * status変更側からこのフラグを副作用で消さず、婚姻そのものの成立・解消時だけ更新する。
     */
    setMarriageRelation(clanId, targetId, enabled) {
        const dataA = this.getDiplomacyData(clanId, targetId);
        const dataB = this.getDiplomacyData(targetId, clanId);
        if (!dataA || !dataB) return false;
        const value = enabled === true;
        dataA.isMarriage = value;
        dataB.isMarriage = value;
        return true;
    }

    setSentimentAbsolute(clanId, targetId, value) {
        const dataA = this.getDiplomacyData(clanId, targetId);
        const dataB = this.getDiplomacyData(targetId, clanId);
        if (!dataA || !dataB) return false;
        const numeric = Number(value);
        const sentiment = Math.max(0, Math.min(100, Number.isFinite(numeric) ? numeric : 50));
        dataA.sentiment = sentiment;
        dataB.sentiment = sentiment;
        return true;
    }

    setEventRelationFlag(clanId, targetId, enabled) {
        const dataA = this.getDiplomacyData(clanId, targetId);
        const dataB = this.getDiplomacyData(targetId, clanId);
        if (!dataA || !dataB) return false;
        const value = enabled === true;
        dataA.isEvent = value;
        dataB.isEvent = value;
        return true;
    }

    _hasActiveMarriageBetweenClans(clanAId, clanBId) {
        if (!Array.isArray(this.game.princesses)) return false;
        const a = Number(clanAId);
        const b = Number(clanBId);
        return this.game.princesses.some(p => {
            if (!p || p.status !== 'married' || Number(p.husbandId || 0) <= 0) return false;
            if (p.isDiplomaticMarriageActive === false) return false;
            if (window.LifeStatusRules && window.LifeStatusRules.isUnavailable(p)) return false;
            const husband = this.game.getBusho ? this.game.getBusho(p.husbandId) : null;
            if (!husband) return false;
            const origin = Number(p.originalClanId || 0);
            const husbandClan = Number(husband.clan || p.currentClanId || 0);
            return (origin === a && husbandClan === b) || (origin === b && husbandClan === a);
        });
    }

    refreshMarriageRelation(clanAId, clanBId) {
        const hasMarriage = this._hasActiveMarriageBetweenClans(clanAId, clanBId);
        this.setMarriageRelation(clanAId, clanBId, hasMarriage);
        return hasMarriage;
    }

    /**
     * 謀反・独立で政権が組み替わった時の外交再編を一元管理する。
     * 旧家の対外感情を反転して30～50へ収め、特殊statusを破棄する従来結果を保つ。
     * 通常の独立新勢力は従来どおり旧家の婚姻を引き継がない。旧大名家を謀反側が
     * 乗っ取る政権交代だけ preserveMarriageByFamily を使い、婚姻中の姫について
     * 「夫側の系統を除く実血縁かつ一門の現役武将」が新政権に残る場合のみ、
     * 外交婚姻を維持する。姫本人の所属・夫婦関係・originalClanId は変更しない。
     */
    reorganizeRelationsAfterRebellion(sourceClanId, successorClanId, { preserveMarriageByFamily = false } = {}) {
        sourceClanId = Number(sourceClanId) || 0;
        successorClanId = Number(successorClanId) || 0;
        if (sourceClanId <= 0 || successorClanId <= 0) return false;

        const sourceClan = this.game.getClan(sourceClanId);
        const successorClan = this.game.getClan(successorClanId);
        if (!sourceClan || !successorClan) return false;

        const relationSnapshots = [];
        (this.game.clans || []).forEach(otherClan => {
            const otherId = Number(otherClan && otherClan.id) || 0;
            if (otherId <= 0 || otherId === sourceClanId || otherId === successorClanId) return;
            const relation = this.getDiplomacyData(sourceClanId, otherId);
            if (!relation) return;
            relationSnapshots.push({
                otherId,
                sentiment: Number(relation.sentiment ?? 50),
                isMarriage: relation.isMarriage === true
            });
        });

        // 肉親一門による婚姻継承は、旧大名家IDをそのまま新政権が引き継ぐ政権交代だけの例外。
        // 新IDで独立する通常独立には適用せず、従来どおり旧家の婚姻をコピーしない。
        const shouldPreserveMarriageByFamily = preserveMarriageByFamily && sourceClanId === successorClanId;
        const marriageReorganization = shouldPreserveMarriageByFamily
            ? this._collectRebellionMarriageTargets(sourceClanId, successorClanId, relationSnapshots)
            : { inheritedTargets: new Set(), decisions: [] };
        const inheritedMarriageTargets = marriageReorganization.inheritedTargets;
        marriageReorganization.decisions.forEach(decision => {
            decision.princess.isDiplomaticMarriageActive = decision.keep === true;
        });

        relationSnapshots.forEach(snapshot => {
            const inverted = Math.max(30, Math.min(50, 100 - snapshot.sentiment));
            const status = window.DiplomacyRules.getBasicStatusForSentiment(inverted);

            this.changeStatus(successorClanId, snapshot.otherId, status);
            // 再編の友好度も通常外交と同じ双方向更新窓口を正本にする。
            // 既に確定した外交statusを閾値判定で再変更しないため、updateSentiment() は使わない。
            this.setSentimentAbsolute(successorClanId, snapshot.otherId, inverted);
            this.setMarriageRelation(
                successorClanId,
                snapshot.otherId,
                inheritedMarriageTargets.has(snapshot.otherId)
            );
        });

        // 旧家から分離して新勢力を立てた場合だけ、旧家との関係は従来どおり即時敵対にする。
        if (sourceClanId !== successorClanId) {
            this.changeStatus(sourceClanId, successorClanId, window.GameConstants.DiplomacyStatus.HOSTILE);
            this.setSentimentAbsolute(sourceClanId, successorClanId, 0);
            this.setMarriageRelation(sourceClanId, successorClanId, false);
        }

        // 諸勢力との関係反転も外交再編の一部としてここから専門部署へ依頼する。
        if (this.game.kunishuSystem && typeof this.game.kunishuSystem.getAliveKunishus === 'function') {
            const aliveKunishus = this.game.kunishuSystem.getAliveKunishus();
            aliveKunishus.forEach(kunishu => {
                const oldSentiment = Number(kunishu.getRelation(sourceClanId) ?? 50);
                const inverted = Math.max(30, Math.min(50, 100 - oldSentiment));
                this.game.kunishuSystem.setRelation(kunishu, successorClanId, inverted);
            });
        }

        return true;
    }

    _collectRebellionMarriageTargets(sourceClanId, successorClanId, relationSnapshots) {
        const marriageRelationTargets = new Set(
            relationSnapshots.filter(snapshot => snapshot.isMarriage).map(snapshot => Number(snapshot.otherId))
        );
        if (marriageRelationTargets.size === 0 || !Array.isArray(this.game.princesses)) {
            return { inheritedTargets: new Set(), decisions: [] };
        }

        if (window.FamilyLinker && typeof window.FamilyLinker.rebuildAllFamilyIds === 'function') {
            window.FamilyLinker.rebuildAllFamilyIds(this.game.bushos || [], this.game.princesses || []);
        }

        const kinContext = this._buildBloodKinContext();
        const inheritedTargets = new Set();
        const decisions = [];

        this.game.princesses.forEach(princess => {
            if (!princess || princess.status !== 'married' || Number(princess.husbandId || 0) <= 0) return;
            if (window.LifeStatusRules && window.LifeStatusRules.isUnavailable(princess)) return;

            const husband = this.game.getBusho ? this.game.getBusho(princess.husbandId) : null;
            if (!husband) return;

            const originClanId = Number(princess.originalClanId || 0);
            const husbandClanId = Number(husband.clan || princess.currentClanId || 0);
            let otherClanId = 0;

            // 姫が旧家出身なら嫁ぎ先、姫が他家出身なら旧家/後継家に残った夫の実家を婚姻相手として見る。
            if (originClanId === sourceClanId && husbandClanId > 0 && husbandClanId !== sourceClanId && husbandClanId !== successorClanId) {
                otherClanId = husbandClanId;
            } else if (originClanId > 0 && originClanId !== sourceClanId
                && (husbandClanId === sourceClanId || husbandClanId === successorClanId)) {
                otherClanId = originClanId;
            }

            if (!marriageRelationTargets.has(otherClanId)) return;
            const keep = this._hasBloodFamilyMemberInSuccessor(princess, husband, successorClanId, kinContext);
            decisions.push({ princess, keep });
            if (keep) inheritedTargets.add(otherClanId);
        });

        return { inheritedTargets, decisions };
    }

    _buildBloodKinContext() {
        const people = [...(this.game.bushos || []), ...(this.game.princesses || [])];
        const personById = new Map();
        const adjacency = new Map();
        const ensure = id => {
            id = Number(id) || 0;
            if (id <= 0) return null;
            if (!adjacency.has(id)) adjacency.set(id, new Set());
            return adjacency.get(id);
        };

        people.forEach(person => {
            const id = Number(person && person.id) || 0;
            if (id <= 0) return;
            personById.set(id, person);
            ensure(id);
        });

        people.forEach(person => {
            const childId = Number(person && person.id) || 0;
            if (childId <= 0) return;
            [person.realFatherId, person.realMotherId].forEach(rawParentId => {
                const parentId = Number(rawParentId) || 0;
                if (parentId <= 0 || !personById.has(parentId)) return;
                ensure(childId).add(parentId);
                ensure(parentId).add(childId);
            });
        });

        return { adjacency };
    }

    _hasBloodFamilyMemberInSuccessor(princess, husband, successorClanId, kinContext) {
        const startId = Number(princess && princess.id) || 0;
        if (startId <= 0) return false;

        const bloodKinIds = new Set([startId]);
        const queue = [startId];
        let queueHead = 0;
        const adjacency = kinContext && kinContext.adjacency ? kinContext.adjacency : new Map();
        while (queueHead < queue.length) {
            const current = queue[queueHead++];
            const relatives = adjacency.get(current) || [];
            relatives.forEach(relativeId => {
                const id = Number(relativeId) || 0;
                if (id <= 0 || bloodKinIds.has(id)) return;
                bloodKinIds.add(id);
                queue.push(id);
            });
        }

        // 「一門」であることも必要。婚姻で広がっただけの人物は、血が繋がっていてもここでは継承根拠にしない。
        const princessFamilyIds = new Set((princess.familyIds || []).map(id => Number(id) || 0));
        // 夫本人・夫の男系/養家一門は除外し、「夫側に残ったから婚姻継承」とは判定しない。
        const husbandLineIds = new Set((husband && husband.baseFamilyIds || []).map(id => Number(id) || 0));
        if (husband && Number(husband.id) > 0) husbandLineIds.add(Number(husband.id));

        return (this.game.bushos || []).some(busho => {
            const id = Number(busho && busho.id) || 0;
            if (id <= 0 || Number(busho.clan) !== Number(successorClanId)) return false;
            const isActive = window.BushoStatusRules && typeof window.BushoStatusRules.isActive === 'function'
                ? window.BushoStatusRules.isActive(busho)
                : busho.status === window.GameConstants.BushoStatus.ACTIVE;
            if (!isActive || busho.isHostage === true) return false;
            return bloodKinIds.has(id) && princessFamilyIds.has(id) && !husbandLineIds.has(id);
        });
    }

    applyMarriageSentimentBoost(clanId, targetId) {
        const cfg = window.MainParams.Diplomacy.Marriage;
        const dataA = this.getDiplomacyData(clanId, targetId);
        const dataB = this.getDiplomacyData(targetId, clanId);
        if (!dataA || !dataB) return;
        const current = Math.max(Number(dataA.sentiment || 0), Number(dataB.sentiment || 0));
        const next = Math.min(100, Math.max(cfg.SentimentFloor, current + cfg.SentimentIncrease));
        // 補正の起点は従来どおり双方向の高い友好度を使うが、
        // 中間値を両家へ直接書かず、最終値だけを既存の友好度・基本status正本から確定する。
        // 同盟・支配・従属・和睦などの特殊statusは updateSentiment 側で保護する。
        this.updateSentiment(clanId, targetId, next - Number(dataA.sentiment || 0));
    }

    getMarriageDiplomacyBonus(type, relation) {
        if (!relation || relation.isMarriage !== true) return 0;
        const cfg = window.MainParams.Diplomacy.Marriage;
        if (type === 'goodwill') return cfg.GoodwillProbBonus;
        if (type === 'alliance') return cfg.AllianceProbBonus;
        if (type === 'dominate') return cfg.DominateProbBonus;
        if (type === 'subordinate') return cfg.SubordinateProbBonus;
        return 0;
    }

    _getPrincessOriginClanId(princess) {
        if (!princess) return 0;
        const explicitClanId = Number(princess.originalClanId);
        if (Number.isFinite(explicitClanId) && explicitClanId > 0) return explicitClanId;

        // 姫の実父は現行データの realFatherId を正本にする。旧 fatherId へはフォールバックしない。
        const fatherId = Number(princess.realFatherId);
        const father = Number.isFinite(fatherId) && fatherId > 0 && this.game.getBusho
            ? this.game.getBusho(fatherId)
            : null;
        return Number(father && father.clan) || 0;
    }

    _chooseAIPrincessConflictTreatment(princess) {
        const holderClanId = Number(princess && princess.currentClanId || 0);
        const originClanId = Number(princess && princess.originalClanId || 0);
        const holderDaimyo = this.game.getClanDaimyo ? this.game.getClanDaimyo(holderClanId) : null;
        const holderDutyRaw = holderDaimyo && holderDaimyo.duty !== undefined ? holderDaimyo.duty : 50;
        const duty = Math.max(0, Math.min(100, Number(holderDutyRaw)));
        const relation = originClanId > 0 ? this.getRelation(holderClanId, originClanId) : null;
        const sentiment = Math.max(0, Math.min(100, Number(relation && relation.sentiment || 0)));

        // 開戦しただけで嫁いだ姫を五分五分で処断する旧挙動は避ける。
        // 基本は据置か離縁・返還で、処断は低義理かつ深刻な敵対時の少数例に留める。
        const killProb = Math.max(1, Math.min(15,
            2 + Math.max(0, 45 - duty) * 0.18 + Math.max(0, 20 - sentiment) * 0.12
        ));
        const releaseProb = Math.max(20, Math.min(48, 24 + duty * 0.22));
        const roll = Math.random() * 100;
        if (roll < killProb) return 'kill';
        if (roll < killProb + releaseProb) return 'release';
        return 'stay';
    }


    _awaitDiplomacyChoice(message, choices, customOpts = {}) {
        return new Promise(resolve => {
            const wrappedChoices = choices.map(choice => ({
                ...choice,
                onClick: () => resolve(choice.value)
            }));
            this.game.ui.showDialog(message, false, null, null, {
                ...customOpts,
                choices: wrappedChoices
            });
        });
    }

    async _resolvePlayerPrincessConflict(princess) {
        const originClanId = this._getPrincessOriginClanId(princess);
        const holderClanId = Number(princess && princess.currentClanId || 0);
        const historyClanIds = [originClanId, holderClanId];
        const originClan = this.game.getClan(originClanId);
        const originClanName = originClan ? originClan.name : "他勢力";
        let choice = null;
        while (!choice) {
            const selected = await this._awaitDiplomacyChoice(
                `${originClanName}から嫁いできた${princess.name}の処遇を決定してください。`,
                [
                    { label: '据置', value: 'stay', className: 'btn-primary' },
                    { label: '処断', value: 'kill', className: 'btn-danger' },
                    { label: '送り返す', value: 'release', className: 'btn-secondary' }
                ]
            );
            if (selected !== 'kill') {
                choice = selected;
                break;
            }

            const killConfirmed = await this._awaitDiplomacyChoice(
                `${princess.name}を本当に処断しますか？`,
                [
                    { label: '処断する', value: 'yes', className: 'btn-danger' },
                    { label: '戻る', value: 'no', className: 'btn-secondary' }
                ]
            );
            if (killConfirmed === 'yes') choice = 'kill';
        }

        if (choice === 'stay') {
            await this.game.ui.showDialogAsync(
                `「これも戦国の世の習い。最後までお供いたしましょう」`,
                false,
                0,
                { leftFace: princess.faceIcon || 'unknown_face.webp', leftName: princess.name }
            );
            this.game.ui.log(`${princess.name}は引き続き妻として留まることになりました`, { clanIds: historyClanIds, category: 'family', inferCurrentTurn: false });
            return;
        }

        const husband = this.game.getBusho(princess.husbandId);
        const marriageTargetClanId = Number(husband && husband.clan || princess.currentClanId || 0);
        if (husband && husband.wifeIds) husband.wifeIds = husband.wifeIds.filter(id => id !== princess.id);
        princess.husbandId = 0;

        if (choice === 'kill') {
            await this.game.ui.showDialogAsync(
                `「私の怨恨は悪鬼となり、数年ならずして家名断絶せしむことでしょう」`,
                false,
                0,
                { leftFace: princess.faceIcon || 'unknown_face.webp', leftName: princess.name }
            );
            this.game.lifeSystem.setLifeStatusRaw(princess, window.GameConstants.BushoStatus.DEAD);
            FamilyLinker.rebuildAllFamilyIds(this.game.bushos, this.game.princesses);
            if (originClanId > 0 && marriageTargetClanId > 0) this.refreshMarriageRelation(originClanId, marriageTargetClanId);
            this.game.ui.log(`${princess.name}を処断しました`, { clanIds: historyClanIds, category: 'family', inferCurrentTurn: false });
            await this.game.ui.showDialogAsync(`${princess.name}を処断しました。`, false, 0);
            return;
        }

        await this.game.ui.showDialogAsync(
            `「黄泉の国までお連れいただきとうございました……」`,
            false,
            0,
            { leftFace: princess.faceIcon || 'unknown_face.webp', leftName: princess.name }
        );
        princess.status = 'unmarried';
        princess.currentClanId = originClanId;
        if (originClan) {
            if (!Array.isArray(originClan.princessIds)) originClan.princessIds = [];
            if (!originClan.princessIds.includes(princess.id)) originClan.princessIds.push(princess.id);
        }
        FamilyLinker.rebuildAllFamilyIds(this.game.bushos, this.game.princesses);
        if (originClanId > 0 && marriageTargetClanId > 0) this.refreshMarriageRelation(originClanId, marriageTargetClanId);
        this.game.ui.log(`${princess.name}と離縁し、実家へ送り返しました`, { clanIds: historyClanIds, category: 'family', inferCurrentTurn: false });
        await this.game.ui.showDialogAsync(`${princess.name}を親元へと送り返しました。`, false, 0);
    }

    async _resolveAIPrincessConflict(princess) {
        const aiChoice = this._chooseAIPrincessConflictTreatment(princess);
        const holderClanId = Number(princess && princess.currentClanId || 0);
        const aiClan = this.game.getClan(holderClanId);
        const aiClanName = aiClan ? aiClan.name : "敵勢力";
        const originClanId = this._getPrincessOriginClanId(princess);
        const historyClanIds = [originClanId, holderClanId];
        const husband = this.game.getBusho(princess.husbandId);
        const marriageTargetClanId = Number(husband && husband.clan || princess.currentClanId || 0);

        if (aiChoice === 'stay') {
            this.game.ui.log(`${princess.name}は敵対後も${aiClanName}に妻として留まりました`, { clanIds: historyClanIds, category: 'family', inferCurrentTurn: false });
            return;
        }

        if (husband && husband.wifeIds) husband.wifeIds = husband.wifeIds.filter(id => id !== princess.id);
        princess.husbandId = 0;
        FamilyLinker.rebuildAllFamilyIds(this.game.bushos, this.game.princesses);

        if (aiChoice === 'kill') {
            this.game.lifeSystem.setLifeStatusRaw(princess, window.GameConstants.BushoStatus.DEAD);
            if (originClanId > 0 && marriageTargetClanId > 0) this.refreshMarriageRelation(originClanId, marriageTargetClanId);
            this.game.ui.log(`${princess.name}は${aiClanName}によって処断されました……`, { clanIds: historyClanIds, category: 'family', inferCurrentTurn: false });
            if (originClanId === Number(this.game.playerClanId)) {
                await this.game.ui.showDialogAsync(`${princess.name}は${aiClanName}によって処断されました……`, false, 0);
            }
            return;
        }

        princess.status = 'unmarried';
        princess.currentClanId = originClanId;
        const originClan = this.game.getClan(originClanId);
        if (originClan) {
            if (!Array.isArray(originClan.princessIds)) originClan.princessIds = [];
            if (!originClan.princessIds.includes(princess.id)) originClan.princessIds.push(princess.id);
        }
        if (originClanId > 0 && marriageTargetClanId > 0) this.refreshMarriageRelation(originClanId, marriageTargetClanId);
        this.game.ui.log(`${princess.name}は${aiClanName}によって離縁され、戻って参りました`, { clanIds: historyClanIds, category: 'family', inferCurrentTurn: false });
        if (originClanId === Number(this.game.playerClanId)) {
            await this.game.ui.showDialogAsync(`${princess.name}は離縁され、戻って参りました。`, false, 0);
        }
    }

    async _resolveCapturedHostagesAfterBreak(records) {
        if (!Array.isArray(records) || records.length === 0) return;
        records.forEach(record => this._convertCapturedHostageToPrisoner(record));

        const playerClanId = Number(this.game.playerClanId);
        const playerCapturedRecords = records.filter(record => Number(record.captorClanId) === playerClanId);
        const aiCapturedRecords = records.filter(record => Number(record.captorClanId) !== playerClanId);
        const aiResultMsgs = [];

        if (aiCapturedRecords.length > 0 && this.game.warManager) {
            const aiClans = [...new Set(aiCapturedRecords.map(record => Number(record.captorClanId)).filter(id => id > 0))];
            for (const captorClanId of aiClans) {
                const clanRecords = aiCapturedRecords.filter(record => Number(record.captorClanId) === captorClanId);
                const hostages = clanRecords.map(record => record.busho).filter(Boolean);
                const clan = this.game.getClan(captorClanId);
                const clanName = clan ? clan.name : "他勢力";
                const playerOriginRecords = clanRecords
                    .filter(record => Number(record.originClanId) === playerClanId && record.busho);

                await this.game.warManager.autoResolvePrisoners(hostages, captorClanId, { deferFactionUpdate: true });

                // AI処遇後の表示でも「どの家からどの家へ送られていた人質か」を失わないよう、
                // 武将だけへ写して元recordを捨てず、履歴の当事者IDも同じrecordを正本にする。
                playerOriginRecords.forEach(record => {
                    const busho = record.busho;
                    if (window.LifeStatusRules.isDead(busho)) {
                        aiResultMsgs.push(`人質として送っていた${busho.name}は${clanName}によって処断されました……`);
                        this.game.ui.log(`${busho.name}は${clanName}によって処断されました`, { clanIds: [record.originClanId, record.captorClanId], category: 'diplomacy', inferCurrentTurn: false });
                    } else if (Number(busho.clan) === captorClanId) {
                        aiResultMsgs.push(`人質として送っていた${busho.name}は${clanName}に臣従しました……`);
                        this.game.ui.log(`${busho.name}は${clanName}に登用されました`, { clanIds: [record.originClanId, record.captorClanId], category: 'diplomacy', inferCurrentTurn: false });
                    } else {
                        aiResultMsgs.push(`人質として送っていた${busho.name}は無事に解放され、戻って参りました！`);
                        this.game.ui.log(`${busho.name}が${clanName}より解放されました`, { clanIds: [record.originClanId, record.captorClanId], category: 'diplomacy', inferCurrentTurn: false });
                    }
                });
            }
        }

        if (aiResultMsgs.length > 0) {
            await this.game.ui.showDialogAsync(aiResultMsgs.join('\n'), false, 0);
        }

        if (playerCapturedRecords.length > 0 && this.game.warManager) {
            const playerCaptured = playerCapturedRecords.map(record => record.busho).filter(Boolean);
            const prisonerResult = await new Promise(resolve => {
                this.game.warManager.pendingPrisoners = playerCaptured;
                this.game.warManager.pendingKills = [];
                this.game.warManager.startPrisonerPhase({
                    skipWarCleanup: true,
                    deferFactionUpdate: true,
                    onComplete: resolve
                });
            });
            if (prisonerResult === false) return false;
        }
    }

    async resolveBreakAllianceConsequences(result) {
        if (!result || result.becameHostile !== true) return;

        const playerClanId = Number(this.game.playerClanId);
        const escapedRecords = Array.isArray(result.escapedHostageRecords) ? result.escapedHostageRecords : [];
        for (const record of escapedRecords) {
            const busho = record && record.busho;
            if (!busho) continue;
            if (Number(record.originClanId) === playerClanId) {
                this.game.ui.log(`人質として預けていた${busho.name}は脱走し、戻って参りました！`, { clanIds: [record.originClanId, record.captorClanId], category: 'diplomacy', inferCurrentTurn: false });
                await this.game.ui.showDialogAsync(`人質として預けていた${busho.name}は脱走し、無事に帰還しました！`, false, 0);
            } else if (Number(record.captorClanId) === playerClanId) {
                this.game.ui.log(`当家に預けられていた${busho.name}は脱走し、実家へ戻りました`, { clanIds: [record.originClanId, record.captorClanId], category: 'diplomacy', inferCurrentTurn: false });
                await this.game.ui.showDialogAsync(`当家に預けられていた${busho.name}は脱走し、実家へ戻りました。`, false, 0);
            }
        }

        const princesses = Array.isArray(result.atMercyPrincesses) ? result.atMercyPrincesses : [];
        for (const princess of princesses) {
            if (Number(princess.currentClanId) === playerClanId) {
                await this._resolvePlayerPrincessConflict(princess);
            } else {
                await this._resolveAIPrincessConflict(princess);
            }
        }

        const completed = await this._resolveCapturedHostagesAfterBreak(result.capturedHostageRecords || []);
        if (completed === false) return;

        // 同じ断交で複数の人質が帰還・処遇されても、途中の仮派閥を作らない。
        // 元の所属と預かり先を記録した結果レコードから最終状態だけを再編する。
        if (this.game.factionSystem) {
            const affectedClanIds = new Set();
            [...escapedRecords, ...(result.capturedHostageRecords || [])].forEach(record => {
                if (Number(record?.originClanId) > 0) affectedClanIds.add(Number(record.originClanId));
                if (Number(record?.captorClanId) > 0) affectedClanIds.add(Number(record.captorClanId));
            });
            affectedClanIds.forEach(id => this.game.factionSystem.updateFactions(id));
        }
    }

    _countHostileClans(clanId, { directOnly = false } = {}) {
        const allowed = directOnly ? new Set(this.getDirectNeighborClanIds(clanId).map(Number)) : null;
        let count = 0;
        this.game.clans.forEach(c => {
            const id = Number(c.id || 0);
            if (id <= 0 || id === Number(clanId) || c.isDestroyed) return;
            if (allowed && !allowed.has(id)) return;
            const rel = this.getRelation(clanId, id);
            if (rel && rel.status === window.GameConstants.DiplomacyStatus.HOSTILE) count++;
        });
        return count;
    }

    /**
     * 友好度を増減する。基本statusが閾値をまたいだ場合の状態変更は
     * changeStatus() を正本とし、イベント保護・旧AI外交計画も同時に整理する。
     * 同盟・主従・和睦などの特殊statusは友好度だけでは変えない。
     */
    updateSentiment(clanId, targetId, delta) {
        const relation = this.getDiplomacyData(clanId, targetId);
        if (!relation || !this.getDiplomacyData(targetId, clanId)) return;

        const nextSentiment = Math.max(0, Math.min(100, relation.sentiment + delta));
        this.setSentimentAbsolute(clanId, targetId, nextSentiment);
        if (!window.DiplomacyRules.isBasicSentimentStatus(relation.status)) return;

        const nextStatus = window.DiplomacyRules.getBasicStatusForSentiment(nextSentiment);
        if (nextStatus !== relation.status) {
            this.changeStatus(clanId, targetId, nextStatus);
        }
    }
    
    /**
     * 強制的に状態を変更し、相手側も同期する
     * ★追加：和睦の時に、期間（trucePeriod）も一緒に設定できるようにしました！
     */
    changeStatus(clanId, targetId, newStatus, trucePeriod = 0) {
        const dataA = this.getDiplomacyData(clanId, targetId);
        const dataB = this.getDiplomacyData(targetId, clanId);

        if (!dataA || !dataB) return;

        const oldStatusA = dataA.status;
        // 支配/従属を継続する時だけ継続月数を保つ。主従の向きが逆転した場合は新しい関係として0から数える。
        if (!window.DiplomacyRules.isVassalRelation(newStatus)
            || !window.DiplomacyRules.isVassalRelation(oldStatusA)
            || oldStatusA !== newStatus) {
            dataA.subordinateMonths = 0;
            dataB.subordinateMonths = 0;
        }

        // 基本外交statusだけを書き換える。婚姻(isMarriage)と人質(hostageIds)は独立した付加関係なので、
        // 同盟⇔支配/従属などの格上げ・格下げで副作用的に消してはいけない。
        // 和睦期間は和睦statusだけに属する値なので、別statusへ移る時に古い値を残さない。
        dataA.status = newStatus;
        dataA.trucePeriod = newStatus === window.GameConstants.DiplomacyStatus.TRUCE ? trucePeriod : 0;

        // 状態の反転処理と同調
        if (newStatus === window.GameConstants.DiplomacyStatus.DOMINANT) {
            dataB.status = window.GameConstants.DiplomacyStatus.SUBORDINATE;
        } else if (newStatus === window.GameConstants.DiplomacyStatus.SUBORDINATE) {
            dataB.status = window.GameConstants.DiplomacyStatus.DOMINANT;
        } else {
            // 同盟・敵対・和睦などは共通
            dataB.status = newStatus;
        }
        dataB.trucePeriod = newStatus === window.GameConstants.DiplomacyStatus.TRUCE ? trucePeriod : 0;

        // イベント保護は「そのイベントが作った関係」にだけ属する。後から別statusへ変わったら持ち越さない。
        // 歴史イベント側は changeStatus() の後で必要な関係にだけ isEvent=true を付け直す。
        if (oldStatusA !== newStatus) {
            dataA.isEvent = false;
            dataB.isEvent = false;
        }

        // ★今回追加：関係が変化したので、両方の大名家の「今月の外交目標」をリセットします！
        const clanA = this.game.getClan(clanId);
        if (clanA && clanA.currentDiplomacyTarget && clanA.currentDiplomacyTarget.targetId === targetId) {
            clanA.currentDiplomacyTarget = null;
        }
        
        const clanB = this.game.getClan(targetId);
        if (clanB && clanB.currentDiplomacyTarget && clanB.currentDiplomacyTarget.targetId === clanId) {
            clanB.currentDiplomacyTarget = null;
        }
    }

    /**
     * ★新しく追加！：毎月末に呼ばれて、和睦の期間を減らす魔法です
     */
    processEndMonth() {
        // 月末の期限満了を一旦収集する。全勢力の時計を先に進めた後、
        // 外交状態変更の正本 changeStatus() を勢力の組ごとに一度だけ通す。
        const expiredTrucePairs = new Map();
        const hostilityPairsNeedingResolution = new Map();
        const recordHostilePair = (clanId, targetId) => {
            const a = Number(clanId);
            const b = Number(targetId);
            if (a <= 0 || b <= 0 || a === b) return;
            const low = Math.min(a, b);
            const high = Math.max(a, b);
            hostilityPairsNeedingResolution.set(`${low}:${high}`, [low, high]);
        };
        this.game.clans.forEach(clan => {
            if (!clan.diplomacyValue || clan.isDestroyed) return;
            
            for (const targetId in clan.diplomacyValue) {
                const data = clan.diplomacyValue[targetId];
                
                // ★追加：状態が「支配」か「従属」だったら、継続期間を1ヶ月増やします
                if (window.DiplomacyRules.isVassalRelation(data.status)) {
                    data.subordinateMonths = (data.subordinateMonths || 0) + 1;
                }

                // もし状態が「和睦」で、期間が1以上残っていたら…
                if (data.status === window.GameConstants.DiplomacyStatus.TRUCE && data.trucePeriod > 0) {
                    data.trucePeriod -= 1; // 期間を1ヶ月減らします
                    
                    // 減らした結果、期間が0になったら…
                    if (data.trucePeriod <= 0) {
                        const a = Number(clan.id);
                        const b = Number(targetId);
                        if (a > 0 && b > 0 && a !== b) {
                            const low = Math.min(a, b);
                            const high = Math.max(a, b);
                            expiredTrucePairs.set(`${low}:${high}`, [low, high]);
                        }
                    }
                }
                // 和睦が「普通」に戻った後、通常の計略・援軍・開戦などによる
                // 友好度低下で敵対へ移った場合も、残った外交人質を月末に処遇する。
                // 即時処遇が必要な明示断交は既存の窓口で処理済み（hostageIdsは空）。
                if (data.status === window.GameConstants.DiplomacyStatus.HOSTILE
                    && Array.isArray(data.hostageIds) && data.hostageIds.length > 0) {
                    recordHostilePair(clan.id, targetId);
                }
            }
        });
        // 期限満了時の基本外交status変更とイベント保護・AI外交予定の破棄は
        // 他の外交成立／断交と同じ changeStatus() に委譲する。
        // 婚姻・人質は独立した付加関係なので、従来どおりここでは解除しない。
        for (const [clanAId, clanBId] of expiredTrucePairs.values()) {
            const relation = this.getRelation(clanAId, clanBId);
            if (!relation || relation.status !== window.GameConstants.DiplomacyStatus.TRUCE) continue;
            const nextStatus = window.DiplomacyRules.getBasicStatusForSentiment(relation.sentiment);
            this.changeStatus(clanAId, clanBId, nextStatus);
            if (nextStatus === window.GameConstants.DiplomacyStatus.HOSTILE) {
                recordHostilePair(clanAId, clanBId);
            }
        }
        if (hostilityPairsNeedingResolution.size === 0) return;
        const consequences = [];
        for (const [clanAId, clanBId] of hostilityPairsNeedingResolution.values()) {
            const relation = this.getRelation(clanAId, clanBId);
            if (!relation || relation.status !== window.GameConstants.DiplomacyStatus.HOSTILE) continue;
            // 敵対へ移った関係だけ、断交と同じ既存の処遇準備へ送る。
            const result = this._collectHostilityConsequences(clanAId, clanBId);
            if (result.escapedHostageRecords.length || result.capturedHostageRecords.length || result.atMercyPrincesses.length) {
                consequences.push(result);
            }
        }
        if (consequences.length === 0) return;
        // 通常の月末処理は同期的なまま。処遇画面が必要な場合だけ待機を返す。
        return (async () => {
            for (const result of consequences) await this.resolveBreakAllianceConsequences(result);
        })();
    }
    
    /**
     * 指定した大名家の同盟・支配・従属の数を数えます
     */
    getAllyCount(clanId) {
        let count = 0;
        this.game.clans.forEach(c => {
            if (c.id !== 0 && c.id !== clanId && !c.isDestroyed) {
                const r = this.getRelation(clanId, c.id);
                if (r && window.DiplomacyRules.isAllianceOrVassal(r.status)) {
                    count++;
                }
            }
        });
        return count;
    }

    /**
     * 戦略的パートナー（共通の敵がいる、または背後を突ける）かどうかと、そのスコアを判定します
     */
    evaluateStrategicValue(myClanId, targetClanId, mainThreatId, context = null) {
        let isStrategicPartner = false;
        let priorityBonus = 0;

        if (mainThreatId !== 0 && mainThreatId !== targetClanId) {
            const targetToThreatRel = this.getRelation(targetClanId, mainThreatId);
            const myToThreatRel = this.getRelation(myClanId, mainThreatId);
            const rel = this.getRelation(myClanId, targetClanId);
            
            // ① 共通の敵がいる場合
            if (targetToThreatRel && window.DiplomacyRules.isHostile(targetToThreatRel.status) && myToThreatRel && window.DiplomacyRules.isHostile(myToThreatRel.status)) {
                isStrategicPartner = true;
                priorityBonus += 1000;
            } 
            // ② 敵対していない相手で、怖い敵の背後を突ける場合
            else if (!window.DiplomacyRules.isHostile(rel.status)) {
                const isFriendlyWithThreat = targetToThreatRel && window.DiplomacyRules.isFriendly(targetToThreatRel.status);
                if (!isFriendlyWithThreat) {
                    let isAdjacent = false;
                    const threatCastles = context && context.mainThreatId === mainThreatId && Array.isArray(context.threatCastles)
                        ? context.threatCastles
                        : this.game.getClanCastles(mainThreatId);
                    const targetCastles = this.game.getClanCastles(targetClanId);
                    
                    for (let tc of targetCastles) {
                        for (let mc of threatCastles) {
                            if (MapGraphService.isAdjacent(tc, mc)) {
                                isAdjacent = true; break;
                            }
                        }
                        if (isAdjacent) break;
                    }
                    if (isAdjacent) {
                        isStrategicPartner = true;
                        priorityBonus += 300;
                    }
                }
            }
        }
        return { isStrategicPartner, priorityBonus };
    }

    /**
     * AIが外交相手を選ぶための「優先度リスト」を作成します
     */
    getDiplomacyPriorityList(myClanId, uniqueNeighbors, mainThreatId) {
        const diplomacyTargets = [];
        // 1回の候補比較中に主敵は変わらない。同じ主敵拠点の全件抽出を候補数ぶん繰り返さない。
        // 配列順は getClanCastles() の従来順をそのまま保持し、隣接判定の順序も変えない。
        const strategicContext = {
            mainThreatId,
            threatCastles: mainThreatId ? this.game.getClanCastles(mainThreatId) : []
        };
        uniqueNeighbors.forEach(targetClanId => {
            let priority = 0;
            const rel = this.getRelation(myClanId, targetClanId);
            
            // 1. 戦略的価値を調べる
            const strategic = this.evaluateStrategicValue(myClanId, targetClanId, mainThreatId, strategicContext);
            priority += strategic.priorityBonus;
            
            // 2. 現在の仲の良さで評価する
            if (!window.DiplomacyRules.isHostile(rel.status)) {
                priority += rel.sentiment * 2;
            } else {
                priority -= 500;
            }

            // ★追加：臣従イベントを目指す相手への優先度（スコア）アップ！
            const vassalageCfg = window.GameConfig.Main.Diplomacy.Vassalage;
            if (rel.status === '従属' && rel.sentiment < vassalageCfg.RequiredSentiment) {
                const months = window.DiplomacyRules.getVassalageProgress(rel,
                    this.game.getClan(myClanId)?.daimyoPrestige, this.game.getClan(targetClanId)?.daimyoPrestige);
                if (months !== null && months >= vassalageCfg.PreparationMonths) priority += 150;
                else if (months !== null && months >= vassalageCfg.EarlyMonths) priority += 50;
            }
            
            diplomacyTargets.push({ 
                clanId: targetClanId, 
                priority: priority,
                isStrategicPartner: strategic.isStrategicPartner 
            });
        });

        // 優先度が高い順に並べ替える
        diplomacyTargets.sort((a, b) => b.priority - a.priority);
        return diplomacyTargets;
    }
    
    /**
     * 親善による友好度の上昇量を計算します
     */
    calcGoodwillIncrease(gold, doer) {
        const statBonus = ((doer.diplomacy * 1.5) + (Math.sqrt(doer.loyalty) * 2)) / 20;
        const goldBonus = gold / 1000;
        const totalFloat = statBonus * goldBonus;
        return Math.max(1, Math.round(totalFloat));
    }
    
    /**
     * 外交の成功確率（％）を計算して返す魔法です
     * 武将のIDなどから、必要な情報を自動で集めて計算します！
     */
    getDiplomacyProb(doerId, targetId, type, gold = 0) {
        // IDから必要な情報を自分で集めます
        const doer = this.game.getBusho(doerId);
        const targetCastle = this.game.getCastle(targetId);
        const targetClanId = targetCastle.ownerClan;
        const doerClanId = doer.clan;
        const doerDiplomacy = doer.diplomacy;
        const myPower = this.game.getClanTotalSoldiers(doerClanId) || 1;
        const targetPower = this.game.getClanTotalSoldiers(targetClanId) || 1;

        const relation = this.getRelation(doerClanId, targetClanId);
        
        // 共通の敵がいるか
        const commonEnemy = this.game.clans.some(c => {
            if (c.id === 0 || c.id === doerClanId || c.id === targetClanId || c.isDestroyed) return false;
            const r1 = this.getRelation(doerClanId, c.id);
            const r2 = this.getRelation(targetClanId, c.id);
            return r1 && r2 && r1.status === '敵対' && r2.status === '敵対';
        });

        // 仲良しの大名家の数
        const allyCount = this.getAllyCount(targetClanId);
        
        let finalProb = 0;

        if (type === 'goodwill') {
            let acceptProb = 100;
            if (relation.sentiment <= 50) acceptProb = relation.sentiment * 2;
            if (commonEnemy) acceptProb += 30;
            if (allyCount >= 2) acceptProb -= (allyCount - 1) * 20;
            if (targetPower > myPower) acceptProb *= (Math.sqrt(myPower) / Math.sqrt(targetPower));
            
            // ★追加：持参した金による確率アップ（15金につき0.1%アップ。1500金で最大10%アップします）
            acceptProb += (gold / 15) * 0.1;
            
            // 技能による外交補正は SkillManager の現行共通APIだけを使います。
            if (typeof SkillManager !== 'undefined') {
                acceptProb += SkillManager.calcDiplomacyProbBonus('goodwill', doer, this.game);
            }
            
            // ★友好・同盟・支配・従属のいずれかの関係なら最終的な確率に+50%、和睦は+30%します
            if (window.DiplomacyRules.isFriendly(relation.status)) {
                acceptProb += 50;
            } else if (relation.status === '和睦') {
                acceptProb += 30;
            }
            // 婚姻はstatusとは独立した信頼材料として親善判定を後押しする。
            acceptProb += this.getMarriageDiplomacyBonus(type, relation);
            
            finalProb = Math.max(0, Math.min(100, acceptProb));

            // ★兵力差などで確率が下がっても、必ず50%以上の成功率になるお守り
            if (window.DiplomacyRules.isFriendly(relation.status) && finalProb < 50) {
                finalProb = 50;
            }
        }
        else if (type === 'alliance' || type === 'subordinate' || type === 'truce') {
            // 共通敵補正は同盟・従属願の『共に同じ相手へ備える』判断だけに使う。
            // 和睦でこれを使うと、A・B双方と敵対中にAと和睦しただけで、
            // Bとの和睦成功率まで変わるという他戦線依存が発生するため適用しない。
            const useCommonEnemyBonus = type !== 'truce' && commonEnemy;
            let threshold = useCommonEnemyBonus ? 90 : 120; 
            let acceptProb = useCommonEnemyBonus ? 90 : 70; 

            // 和睦と従属願の場合は、同盟よりもハードルを下げて成功しやすくします
            if (type === 'subordinate' || type === 'truce') {
                threshold -= 20; // 成功に必要な点数の基準を下げます
                acceptProb += 10; // 基本の成功確率を少し上げます
            }

            if (allyCount >= 2) {
                acceptProb -= (allyCount - 1) * 20; 
                threshold += (allyCount - 1) * 10;  
            }

            // 相手の方が兵力が多い場合のペナルティ計算
            if (targetPower > myPower) {
                // ただし、従属願（相手にひれ伏す）の場合は兵力差による確率低下をナシにします！
                if (type !== 'subordinate') {
                    acceptProb *= (Math.sqrt(myPower) / Math.sqrt(targetPower));
                }
            }

            const chance = relation.sentiment + doerDiplomacy;

            // ★追加: 技能による同盟ボーナス
            if (type === 'alliance' && typeof SkillManager !== 'undefined' && SkillManager.calcDiplomacyProbBonus) {
                acceptProb += SkillManager.calcDiplomacyProbBonus('alliance', doer, this.game);
            }

            if (type === 'subordinate') {
                const targetDaimyo = this.game.getClanDaimyo(targetClanId);
                const targetDuty = targetDaimyo ? targetDaimyo.duty : 50;
                acceptProb += (targetDuty - 50); 
            } else if (type === 'truce') {
                // 和睦を「受ける」判断は受諾側(targetClanId)が抱える敵対数を見る。
                // 申し込む側の敵対数は和睦を申し込む動機にだけ使い、ここへ混ぜない。
                const receiverEnemyCount = this._countHostileClans(targetClanId);
                acceptProb += (receiverEnemyCount * 15);
            }

            // 婚姻は同盟・従属願の成立を後押しするが、基本status自体は変えない。
            acceptProb += this.getMarriageDiplomacyBonus(type, relation);

            if (chance > threshold) {
                finalProb = Math.min(100, acceptProb);
            } else {
                finalProb = chance - threshold;
            }
        }
        // ★ここから追加：婚姻の成功確率（同盟より少し成功しやすく緩和します！）
        else if (type === 'marriage') {
            let threshold = commonEnemy ? 90 : 120; 
            let acceptProb = commonEnemy ? 90 : 70; 

            if (allyCount >= 2) {
                acceptProb -= (allyCount - 1) * 20; 
                threshold += (allyCount - 1) * 10;  
            }

            // ★緩和その１：兵力差による確率の低下を「3分の2」に緩和します！
            if (targetPower > myPower) {
                // 本来ならどれくらい確率を引かれるか（ペナルティの量）を計算します。兵力にはルートをかけて緩和します。
                const penalty = 1.0 - (Math.sqrt(myPower) / Math.sqrt(targetPower));
                // ペナルティの量を「3分の2」にオマケしてあげます
                const mitigatedPenalty = penalty * (2 / 3);
                // オマケしたあとのペナルティを使って、最終的な確率を計算します
                acceptProb *= (1.0 - mitigatedPenalty);
            }

            // ★緩和その２：友好度が低いことによるマイナス影響を「2分の1」に緩和します！
            // 満点(100)からどれくらい友好度が下がっているかを計算します
            const sentimentDrop = 100 - relation.sentiment;
            // 下がってしまった分を「半分（2分の1）だけ大目に見る」という魔法をかけます
            const effectiveSentiment = relation.sentiment + (sentimentDrop / 2);

            // オマケしてもらった友好度を使って、成功のハードルを超えられるかチェックします
            const chance = effectiveSentiment + doerDiplomacy;
            if (chance > threshold) {
                finalProb = Math.min(100, acceptProb);
            } else {
                finalProb = chance - threshold;
            }
        }
        else if (type === 'dominate') {
            const powerRatio = myPower / Math.max(1, targetPower);
            if (powerRatio >= 5) {
                let prob = 20;
                if (powerRatio >= 15) prob = 70;
                else prob = 20 + (powerRatio - 5) * (50 / 10);
                
                if (doerDiplomacy >= 50) prob += Math.min(10, (doerDiplomacy - 50) * 0.2);
                // 姻戚関係にある相手への降伏勧告は、完全な他家より受け入れられやすい。
                prob += this.getMarriageDiplomacyBonus(type, relation);
                
                let isAlreadySubordinate = false;
                this.game.clans.forEach(c => {
                    if (c.id !== 0 && c.id !== targetClanId && c.id !== doerClanId && !c.isDestroyed) {
                        const rel = this.getRelation(targetClanId, c.id);
                        if (rel && rel.status === '従属') isAlreadySubordinate = true;
                    }
                });
                
                if (isAlreadySubordinate) prob *= 0.2;
                
                finalProb = Math.max(0, Math.min(100, prob));
            }
        }

        // ★追加：使者を送った側の大名が、送られた側の大名の宿敵リストに入っている場合は確率を半減
        if (finalProb > 0) {
            const doerDaimyo = this.game.getClanDaimyo(doerClanId);
            const targetDaimyo = this.game.getClanDaimyo(targetClanId);
            
            if (doerDaimyo && targetDaimyo && targetDaimyo.nemesisIds && targetDaimyo.nemesisIds.includes(doerDaimyo.id)) {
                finalProb = Math.floor(finalProb / 2);
            }
        }

        if (finalProb > 0) {
            finalProb *= this.getAIClosingFrontMultiplier(targetClanId, doerClanId, null, type, type === 'dominate');
        }
        return finalProb;
    }
    
    /**
     * 「支配」関係による強制援軍かどうかを一元判定します。
     * ＜表裏比興＞などで主家の要請を拒否できる場合は強制扱いにしません。
     */
    _isForcedBossReinforcement(requesterClanId, helperForceId, isKunishu = false) {
        if (isKunishu) return false;
        const relation = this.getRelation(requesterClanId, helperForceId);
        if (!relation || relation.status !== '支配') return false;

        if (typeof SkillManager !== 'undefined' && SkillManager.canDeclineBossReinforcement(helperForceId, this.game)) {
            return false;
        }
        return true;
    }

    /**
     * 他の大名家や諸勢力が援軍要請を承諾する確率（％）を計算する魔法です（最新版）
     */
    getReinforcementAcceptProb(myClanId, helperForceId, enemyClanId, gold, isKunishu, myTotalSoldiers, enemyTotalSoldiers, helperCastleId = 0) {
        if (this._isForcedBossReinforcement(myClanId, helperForceId, isKunishu)) {
            return 100;
        }

        let sentiment = 50;
        let relationStatus = '普通';
        let helperToEnemySentiment = 50;
        let duty = 50;
        let isMarriage = false; // 結婚しているかを記録する箱を用意します

        if (isKunishu) {
            const kunishu = this.game.kunishuSystem.getKunishu(helperForceId);
            if (!kunishu) return 0;
            sentiment = kunishu.getRelation(myClanId);
            helperToEnemySentiment = (enemyClanId === 0) ? 50 : kunishu.getRelation(enemyClanId);
            const leader = this.game.getBusho(kunishu.leaderId);
            duty = leader ? leader.duty : 50;
        } else {
            const myToHelperRel = this.getRelation(myClanId, helperForceId);
            sentiment = myToHelperRel ? myToHelperRel.sentiment : 50;
            relationStatus = myToHelperRel ? myToHelperRel.status : '普通';
            isMarriage = myToHelperRel ? myToHelperRel.isMarriage : false; // 結婚シールを確認します
            
            const helperToEnemyRel = (enemyClanId === 0) ? null : this.getRelation(helperForceId, enemyClanId);
            helperToEnemySentiment = helperToEnemyRel ? helperToEnemyRel.sentiment : 50;
            
            const helperDaimyo = this.game.getClanDaimyo(helperForceId);
            duty = helperDaimyo ? helperDaimyo.duty : 50;
        }

        // ★AIが援軍を受諾する確率を求める計算式
        const sentimentBonus = sentiment / 200;
        const goldBonus = Math.min(1500, gold) / 20000;
        
        let relationBonus = 0;
        if (relationStatus === '同盟') {
            // 同盟そのものの援軍ボーナス。婚姻は下で独立して加算する。
            relationBonus = 0.15;
        } else if (relationStatus === '従属') {
            // 自分が相手に従属（支配されている状態）している時だけ、相手の義理に合わせて0%〜30%の間で変動させます
            relationBonus = duty * 0.003;
        }
        if (isMarriage) {
            // 婚姻は同盟・支配・従属などのstatusに依存せず、姻戚として援軍受諾を後押しする。
            relationBonus += window.MainParams.Diplomacy.Marriage.ReinforcementProbBonus;
        }
        
        const enemyHateBonus = (50 - helperToEnemySentiment) / 100;
        const powerBonus = -1 + ((Math.sqrt(Math.max(1, myTotalSoldiers)) / 2) / Math.max(0.1, (Math.sqrt(Math.max(1, enemyTotalSoldiers)) / 2)));
        const dutyBonus = 0.5 + (duty / 100);
        
        // ★追加：勢力A（要請元）が滅びたら勢力B（敵）と勢力C（援軍先）が隣接してしまい、かつ敵が強大な場合のバッファ維持ボーナス
        let bufferBonus = 0;
        if (!isKunishu && enemyClanId !== 0) {
            const helperTotalSoldiers = this.game.getClanTotalSoldiers(helperForceId) || 1;
            // 敵が自分（援軍先）の8割以上の兵力を持っている（格上かそれに迫る勢い）
            if (enemyTotalSoldiers >= helperTotalSoldiers * 0.8) {
                let isAlreadyAdjacent = false;
                let willBeAdjacent = false;
                
                const helperCastles = this.game.getClanCastles(helperForceId);
                const enemyCastles = this.game.getClanCastles(enemyClanId);
                const myCastles = this.game.getClanCastles(myClanId);
                
                // 初めから隣接しているかチェック
                for (let hc of helperCastles) {
                    for (let ec of enemyCastles) {
                        if (MapGraphService.isAdjacent(hc, ec)) {
                            isAlreadyAdjacent = true;
                            break;
                        }
                    }
                    if (isAlreadyAdjacent) break;
                }
                
                // 隣接していない場合、要請元の城が敵に奪われたら隣接してしまうかチェック
                if (!isAlreadyAdjacent) {
                    for (let hc of helperCastles) {
                        for (let mc of myCastles) {
                            if (MapGraphService.isAdjacent(hc, mc)) {
                                willBeAdjacent = true;
                                break;
                            }
                        }
                        if (willBeAdjacent) break;
                    }
                    
                    // 新たに強敵と隣接してしまうならボーナス（0.15 = 15%）を設定
                    if (willBeAdjacent) {
                        bufferBonus = 0.15;
                    }
                }
            }
        }
        
        let successRate = ((sentimentBonus + goldBonus + relationBonus + enemyHateBonus + powerBonus + bufferBonus) * dutyBonus);
        
        // 0%～100%の範囲に収める
        let prob = Math.max(0, Math.min(1, successRate)) * 100;
        
        // ★お願いした先の大名家の該当拠点（軍団）が攻撃の作戦中だったら確率を半分にする
        if (!isKunishu && this.game.aiOperationManager && this.game.aiOperationManager.operations) {
            const clanOps = this.game.aiOperationManager.operations[helperForceId];
            if (clanOps) {
                let targetLegionId = 0;
                if (helperCastleId) {
                    const hCastle = this.game.getCastle(helperCastleId);
                    if (hCastle) targetLegionId = hCastle.legionId || 0;
                }
                const helperOp = clanOps[targetLegionId];
                if (helperOp && helperOp.type === '攻撃') {
                    prob = Math.floor(prob / 2);
                }
            }
        }

        // ★追加：要請した側の大名が、要請された側の大名の宿敵なら確率半減
        if (!isKunishu && prob > 0) {
            const myDaimyo = this.game.getClanDaimyo(myClanId);
            const helperDaimyo = this.game.getClanDaimyo(helperForceId);
            if (myDaimyo && helperDaimyo && helperDaimyo.nemesisIds && helperDaimyo.nemesisIds.includes(myDaimyo.id)) {
                prob = Math.floor(prob / 2);
            }
        }

        return Math.max(0, Math.min(100, prob));
    }

    /**
     * 大名家へ援軍を要請するときの持参金を共通計算します。
     * 攻撃側・守備側で同じ戦力比ルールを使い、支配下の勢力は0金とします。
     */
    calcReinforcementOfferGold(requesterClanId, helperClanId, availableGold = 0) {
        const requesterPower = this.game.getClanTotalSoldiers(requesterClanId) || 1;
        const helperPower = this.game.getClanTotalSoldiers(helperClanId) || 1;
        const ratio = helperPower / Math.max(1, requesterPower);

        let gold = 300;
        if (ratio >= 3.0) {
            gold = 1000;
        } else if (ratio > 1.5) {
            gold = 300 + ((ratio - 1.5) / 1.5) * 700;
        }
        gold = Math.floor(gold / 100) * 100;
        gold = Math.min(gold, Math.max(0, Number(availableGold) || 0));

        const relation = this.game.getRelation(requesterClanId, helperClanId);
        if (relation && relation.status === window.GameConstants.DiplomacyStatus.DOMINANT) return 0;
        return gold;
    }

    /**
     * AIが援軍要請を受けたときの「実効承諾確率」を返します。
     *
     * - 通常の確率計算は getReinforcementAcceptProb() に一元化
     * - 大雪中は原則として援軍を拒否
     * - ただし「支配」関係で、援軍拒否可能スキルを持たない場合は強制参加
     *
     * 実際にサイコロを振る処理とは分離し、AIの候補評価でも同じ確率を使えるようにします。
     */
    getAIReinforcementAcceptanceInfo({
        requesterClanId,
        helperForceId,
        enemyClanId,
        gold = 0,
        isKunishu = false,
        requesterTotalSoldiers = 0,
        enemyTotalSoldiers = 0,
        helperCastleId = 0,
        isHeavySnow = false
    }) {
        const forcedByDominance = this._isForcedBossReinforcement(requesterClanId, helperForceId, isKunishu);

        // 大雪時は原則拒否。ただし、拒否権のない「支配」関係だけは強制参加します。
        if (isHeavySnow && !forcedByDominance) {
            return {
                probability: 0,
                forcedByDominance: false,
                blockedByHeavySnow: true
            };
        }

        const probability = forcedByDominance
            ? 100
            : this.getReinforcementAcceptProb(
                requesterClanId,
                helperForceId,
                enemyClanId,
                gold,
                isKunishu,
                requesterTotalSoldiers,
                enemyTotalSoldiers,
                helperCastleId
            );

        return {
            probability: Math.max(0, Math.min(100, probability)),
            forcedByDominance,
            blockedByHeavySnow: false
        };
    }

    /**
     * AI援軍要請の最終承諾判定。
     * 攻撃側・守備側とも必ずこの窓口からサイコロを振ります。
     */
    checkAIReinforcementAcceptance(options, randomFn = Math.random) {
        const info = this.getAIReinforcementAcceptanceInfo(options);
        const accepted = info.forcedByDominance || (randomFn() * 100 < info.probability);
        return { ...info, accepted };
    }

    /**
     * 外交の成功判定を行います
     */
    checkDiplomacySuccess(doerId, targetId, type, gold = 0) {
        // 外交担当が自分で計算した確率を使って、サイコロを振ります
        const prob = this.getDiplomacyProb(doerId, targetId, type, gold);
        return (Math.random() * 100) < prob;
    }
    
    /**
     * 外交人質が終了したときの共通窓口。
     * 「脱走」「通常捕虜化」「滅亡」「死亡」「預かり家離脱」の結果を同一窓口で扱い、
     * 人質印の解除と、所属変更に伴う妻・姫名簿の同期はここで一度だけ行う。
     * 通常捕虜化は後続の捕虜処遇が参照する拘束先の拠点を維持する。
     */
    _finishHostage(hostage, outcome, record = null) {
        if (!hostage) return null;
        const originClanId = Number(record ? record.originClanId : hostage.originalClanId) || 0;
        const holderClanId = Number(record ? record.captorClanId : hostage.clan) || 0;
        hostage.isHostage = false;
        hostage.originalClanId = undefined;

        if (outcome === 'origin_extinct' || outcome === 'holder_extinct' || outcome === 'died' || outcome === 'left_holder') {
            // 滅亡・死亡・預かり家からの通常離脱では担保だけ解除する。
            // 武将・妻の所属と未亡人処理は各結果の専門システムへ委譲する。
            const originClan = this.game.getClan(originClanId);
            const holderClan = this.game.getClan(holderClanId);
            const relationA = originClan && originClan.diplomacyValue && originClan.diplomacyValue[holderClanId];
            const relationB = holderClan && holderClan.diplomacyValue && holderClan.diplomacyValue[originClanId];
            [relationA, relationB].forEach(relation => {
                if (relation && Array.isArray(relation.hostageIds)) {
                    relation.hostageIds = relation.hostageIds.filter(id => Number(id) !== Number(hostage.id));
                }
            });
            return hostage;
        }

        const friendlyCastles = outcome === 'escaped' && originClanId > 0
            ? this.game.getClanCastles(originClanId) : [];
        if (outcome === 'escaped' && friendlyCastles.length === 0) {
            // 実家の拠点がない脱走者は、従来どおり浪人化の専門窓口を使う。
            this.game.affiliationSystem.becomeRonin(hostage, 'desertion', { deferFactionUpdate: true });
            return hostage;
        }
        if (originClanId > 0) {
            // 受入時のjoinClanによる功績減算は繰り返さない。
            // 派閥情報だけは預かり家から持ち帰らず、所属担当の移籍窓口で整理する。
            const previousClanId = this.game.affiliationSystem.transferClanRaw(hostage, originClanId);
            this.game.affiliationSystem.syncSpousesForClanChange(hostage, previousClanId, originClanId, { refreshDiplomacy: false });
        }
        if (outcome === 'escaped') {
            const escapeCastle = friendlyCastles[Math.floor(Math.random() * friendlyCastles.length)];
            this.game.affiliationSystem.moveCastle(hostage, escapeCastle.id);
        }
        return hostage;
    }

    /** 預かり家から通常の所属離脱が生じたときは担保だけ終了する。所属・妻は人事担当へ委譲。 */
    settleHostageOnAffiliationDeparture(hostage) {
        if (!hostage || hostage.isHostage !== true) return;
        this._finishHostage(hostage, 'left_holder');
    }

    /** 人質本人の死亡では担保関係だけを終え、死去・未亡人処理はLifeSystemに任せる。 */
    settleHostageOnDeath(hostage) {
        if (!hostage || hostage.isHostage !== true) return;
        this._finishHostage(hostage, 'died');
    }

    /** 実家・預かり家いずれの滅亡時も、人質の担保関係だけを共通解除する。 */
    settleHostagesFromExtinctClan(extinctClanId) {
        const originClanId = Number(extinctClanId) || 0;
        if (originClanId <= 0 || !Array.isArray(this.game.bushos)) return;
        this.game.bushos.forEach(hostage => {
            if (!hostage || hostage.isHostage !== true) return;
            const originExtinct = Number(hostage.originalClanId) === originClanId;
            const holderExtinct = Number(hostage.clan) === originClanId;
            if (originExtinct || holderExtinct) {
                this._finishHostage(hostage, originExtinct ? 'origin_extinct' : 'holder_extinct');
            }
        });
    }

    _returnEscapedHostageHome(hostage) {
        return this._finishHostage(hostage, 'escaped') !== null;
    }

    _makeCapturedHostageRecord(hostage) {
        if (!hostage) return { busho: null, originClanId: 0, captorClanId: 0 };
        return {
            busho: hostage,
            originClanId: Number(hostage.originalClanId) || 0,
            captorClanId: Number(hostage.clan) || 0
        };
    }

    _convertCapturedHostageToPrisoner(record) {
        return this._finishHostage(record && record.busho, 'captured', record);
    }

    /**
     * 状態が敵対に移った後の姫・人質の処遇を一度だけ準備する。
     * 明示的な断交と和睦期限満了が同じ外交付加関係を整理する。
     * UIを伴う最終処遇は resolveBreakAllianceConsequences() で行う。
     */
    _collectHostilityConsequences(doerClanId, targetClanId) {
        // 婚姻・人質は基本statusとは別軸で保持する。
        // 関係破棄の結果が実際の敵対に至った時だけ、人質の脱走/拘束と嫁いだ姫の処遇へ進む。
        let atMercyPrincesses = [];
        let capturedHostages = [];
        let capturedHostageRecords = [];
        let escapedHostages = [];
        let escapedHostageRecords = [];

        {
            this.game.bushos.forEach(b => {
                if (b.isHostage && ((Number(b.originalClanId) === Number(doerClanId) && Number(b.clan) === Number(targetClanId)) || (Number(b.originalClanId) === Number(targetClanId) && Number(b.clan) === Number(doerClanId)))) {
                    let chance = 0.5 - ((b.strength ?? 30) * 0.002) + (Math.random() * 0.3);
                    if (chance > 0.5) capturedHostages.push(b);
                    else escapedHostages.push(b);
                }
            });

            if (this.game.princesses) {
                this.game.princesses.forEach(p => {
                    const originClan = this._getPrincessOriginClanId(p);
                    const isBreakerPrincessInTarget = (originClan === doerClanId && p.currentClanId === targetClanId);
                    const isTargetPrincessInBreaker = (originClan === targetClanId && p.currentClanId === doerClanId);
                    if (p.status === 'married' && (isBreakerPrincessInTarget || isTargetPrincessInBreaker)) {
                        atMercyPrincesses.push(p);
                    }
                });
            }

            // 逃げ切った人質は、帰還前に元所属/受入側を記録してから人質関係を終了する。
            // 人質中は一時的に受入家の clan を持つため、城だけでなく所属も実家へ戻す。
            escapedHostageRecords = escapedHostages.map(b => this._makeCapturedHostageRecord(b));
            escapedHostages.forEach(b => {
                this._returnEscapedHostageHome(b);
            });

            // 捕まった人質も外交上の「人質」ではなく通常の捕虜へ移行する。
            // 捕虜処遇は prisoner.clan を元所属として参照するため、所属を実家へ戻した上で、
            // 捕らえた側は別レコードに保持して後続処理へ渡す。
            capturedHostageRecords = capturedHostages.map(b => this._makeCapturedHostageRecord(b));

            // 敵対化した時点で外交上の「人質」という担保関係は終了する。
            // 婚姻フラグは姫の処遇が決まるまで維持する。
            const dataA = this.getDiplomacyData(doerClanId, targetClanId);
            const dataB = this.getDiplomacyData(targetClanId, doerClanId);
            if (dataA) dataA.hostageIds = [];
            if (dataB) dataB.hostageIds = [];
        }

        return {
            becameHostile: true, atMercyPrincesses, capturedHostages, capturedHostageRecords,
            escapedHostages, escapedHostageRecords
        };
    }

    /**
     * 同盟や従属を破棄した時のペナルティを計算して適用します
     */
    applyBreakAlliancePenalty(doerClanId, targetClanId, doerBusho = null) {
        const relation = this.getRelation(doerClanId, targetClanId);
        const oldStatus = relation.status;
        const oldSentiment = relation.sentiment;

        let targetDrop = -60; 
        let globalDrop = 0; 
        let isBetrayal = false;
        let isBreakDomination = false;

        if (oldStatus === '同盟' && oldSentiment >= 70) {
            targetDrop = -70; globalDrop = -10; isBetrayal = true;
        } else if (oldStatus === '従属' && oldSentiment >= 70) {
            targetDrop = -100; globalDrop = -10; isBetrayal = true;
        } else if (oldStatus === '支配') {
            targetDrop = -100; 
            globalDrop = -15;  
            isBetrayal = true; 
            isBreakDomination = true; 
        }

        // ★追加: 表裏比興によるペナルティ軽減処理
        let mods = { targetDropMult: 1.0, globalDropMult: 1.0, preventLoyaltyDrop: false };
        if (typeof SkillManager !== 'undefined') {
            mods = SkillManager.getBreakAlliancePenaltyModifiers(doerBusho, doerClanId, this.game);
        }

        // スキルの効果に合わせて数値を増減させます
        targetDrop = Math.floor(targetDrop * mods.targetDropMult);
        globalDrop = Math.floor(globalDrop * mods.globalDropMult);

        this.updateSentiment(doerClanId, targetClanId, targetDrop);

        const newRel = this.getRelation(doerClanId, targetClanId);
        const newStatus = window.DiplomacyRules.getBasicStatusForSentiment(newRel.sentiment);
        this.changeStatus(doerClanId, targetClanId, newStatus);

        if (isBetrayal) {
            this.game.clans.forEach(c => {
                if (c.id !== 0 && c.id !== doerClanId && c.id !== targetClanId && !c.isDestroyed) {
                    this.updateSentiment(doerClanId, c.id, globalDrop);
                }
            });
        }

        // 忠誠低下を防ぐ効果がなければ、そのまま低下させます
        if (isBreakDomination && !mods.preventLoyaltyDrop) {
            this.game.bushos.forEach(busho => {
                if (busho.clan === doerClanId && window.BushoStatusRules.isActive(busho) && !busho.isDaimyo) {
                    busho.loyalty = Math.max(0, busho.loyalty - 5); 
                }
            });
        }
        
        const consequences = newStatus === window.GameConstants.DiplomacyStatus.HOSTILE
            ? this._collectHostilityConsequences(doerClanId, targetClanId)
            : { becameHostile: false, atMercyPrincesses: [], capturedHostages: [], capturedHostageRecords: [], escapedHostages: [], escapedHostageRecords: [] };

        return { 
            oldStatus, newStatus, isBetrayal, isBreakDomination, ...consequences
        };
    }
    
    /**
     * 外交の経験値を計算し加算する魔法です
     * 内政などと同じ仕様で、isExecuteフラグを受け取ります
     */
    calcDiplomacyExp(doer, type, isSuccess, isExecute = false) {
        if (!doer) return 0;
        let exp = 0;
        
        if (['goodwill', 'subordinate', 'truce', 'break_alliance'].includes(type)) {
            exp = 5;
        } else if (['alliance', 'marriage', 'dominate'].includes(type)) {
            exp = isSuccess ? 15 : 5;
        }

        if (isExecute) {
            doer.expDiplomacy = (doer.expDiplomacy || 0) + exp;
        }
        
        return exp;
    }

    /**
     * 指定した関係が「攻撃してはいけない関係（不可侵）」かどうかを判定します
     */
    isNonAggression(status) {
        return window.DiplomacyRules.isProtectedFromImmediateAttack(status);
    }

    /**
     * 武将の敬称付き呼び名を取得する共通窓口。
     * 官位・将軍候補・将軍の扱いは ConversationStandingRules を正本とする。
     */
    getCallName(busho, speaker = null) {
        if (window.ConversationStandingRules) {
            return window.ConversationStandingRules.getDiplomaticCallName(this.game, busho, speaker);
        }
        return busho ? `${busho.familyNameStr || busho.fullName || ''}殿` : '殿';
    }

    _getDaimyoReference(daimyo, clanName, suffix = '様') {
        if (!daimyo) return `${clanName || '当家'}当主${suffix}`;
        const special = window.ConversationStandingRules
            ? window.ConversationStandingRules.getSpecialAuthority(this.game, daimyo)
            : { key: 'none' };
        if (special.key === 'shogun') return `公方${suffix}`;
        const rank = window.ConversationStandingRules
            ? window.ConversationStandingRules.getHighestCourtRank(this.game, daimyo)
            : null;
        if (rank) return `${rank.rankName2}${suffix}`;
        return `${clanName || '当家'}当主・${daimyo.fullName}${suffix}`;
    }


    /**
     * 小姓など第三者が、来訪した他家当主をプレイヤー当主へ取り次ぐ時の呼称。
     * 本人同士の直接呼称とは分け、特殊権威・官位を優先し、無官の近親者だけ御父君等へ流す。
     */
    _getThirdPartyDaimyoReference(daimyo, clanName, questioner = null, { hostile = false } = {}) {
        const suffix = hostile ? '殿' : '様';
        if (!daimyo) return `${clanName || '当家'}当主${suffix}`;
        if (window.ConversationStandingRules) {
            if (typeof window.ConversationStandingRules.getSpecialAuthorityCallName === 'function') {
                const specialCall = window.ConversationStandingRules.getSpecialAuthorityCallName(this.game, daimyo);
                if (specialCall) return specialCall;
            }
            if (typeof window.ConversationStandingRules.getHighestCourtRank === 'function') {
                const rank = window.ConversationStandingRules.getHighestCourtRank(this.game, daimyo);
                if (rank) return `${rank.rankName2}${suffix}`;
            }
            if (questioner && typeof window.ConversationStandingRules.getRelativeReferenceCallName === 'function') {
                const relativeCall = window.ConversationStandingRules.getRelativeReferenceCallName(this.game, questioner, daimyo);
                if (relativeCall) return relativeCall;
            }
        }
        return `${clanName || '当家'}当主・${daimyo.fullName || daimyo.name || '当主'}${suffix}`;
    }

    getThirdPartyDaimyoReference(daimyo, clanName, questioner = null, options = {}) {
        return this._getThirdPartyDaimyoReference(daimyo, clanName, questioner, options);
    }

    /**
     * 外交会話用の関係温度を返す。
     * 格式とは混ぜず、敵対なら少し硬く、友好的な関係なら少し柔らかい言い回しへ使う。
     */
    getDiplomacyRelationshipTone(senderClanId, receiverClanId) {
        // 会話表示のためだけに外交データを新規生成しない。既存の関係状態を読むだけに留める。
        const senderClan = this.game && typeof this.game.getClan === 'function' ? this.game.getClan(senderClanId) : null;
        const receiverClan = this.game && typeof this.game.getClan === 'function' ? this.game.getClan(receiverClanId) : null;
        const relation = senderClan && senderClan.diplomacyValue ? senderClan.diplomacyValue[receiverClanId] : null;
        const reverse = receiverClan && receiverClan.diplomacyValue ? receiverClan.diplomacyValue[senderClanId] : null;
        const current = relation || reverse || null;
        const status = current ? current.status : null;
        if (window.DiplomacyRules && window.DiplomacyRules.isHostile(status)) {
            return { key: 'hostile', status, sentiment: Number(current && current.sentiment || 0) };
        }
        if (window.DiplomacyRules && window.DiplomacyRules.isFriendly(status)) {
            return { key: 'friendly', status, sentiment: Number(current && current.sentiment || 0) };
        }
        return { key: 'neutral', status, sentiment: Number(current && current.sentiment || 0) };
    }

    /**
     * 大名家の格式・威信と使者本人の身分/官位/功績を踏まえ、外交導入を一元生成する。
     * 使者は主君の格を背負う。ただし将軍・左馬頭など本人が特殊な公的権威を持つ場合は、
     * 主君の「名代」として自分を下げず、本人自身がこの外交を取り持つ立場として話す。
     * 敵対/友好の関係温度は格式とは別軸で、応対の愛想だけへ薄く反映する。
     */
    buildDiplomacyGreeting(senderBusho, receiverDaimyo) {
        const senderClan = this.game.getClan(senderBusho && senderBusho.clan);
        const senderClanName = senderClan ? senderClan.name : '当家';
        const senderCallName = this.getCallName(senderBusho, receiverDaimyo);
        const receiverCallName = this.getCallName(receiverDaimyo, senderBusho);
        const context = window.ConversationStandingRules
            ? window.ConversationStandingRules.getDiplomacyContext(this.game, senderBusho, receiverDaimyo)
            : { receiverDeferenceLevel: 0, senderDeferenceLevel: 0, envoyOutranksLord: false, senderDaimyo: this.game.getClanDaimyo(senderBusho.clan), envoySpecial: { level: 0, key: 'none' } };
        context.relationshipTone = this.getDiplomacyRelationshipTone(senderBusho && senderBusho.clan, receiverDaimyo && receiverDaimyo.clan);
        const senderFamilyRelation = context.senderToReceiverFamilyRelation || 'none';
        const receiverFamilyRelation = context.receiverToSenderFamilyRelation || 'none';
        const senderAddressesFamily = window.ConversationStandingRules
            && window.ConversationStandingRules.isDirectFamilyRelation(senderFamilyRelation);
        const receiverAddressesFamily = window.ConversationStandingRules
            && window.ConversationStandingRules.isDirectFamilyRelation(receiverFamilyRelation);
        const receiverRegardsSenderAsSeniorFamily = window.ConversationStandingRules
            && window.ConversationStandingRules.isSeniorFamilyRelation(receiverFamilyRelation);

        let greetMsg1 = '';
        let greetMsg2 = '';

        if (senderBusho && senderBusho.isDaimyo) {
            const senderPosture = context.senderSpeakerPosture && context.senderSpeakerPosture.key || 'normal';
            if (senderPosture === 'senior_close') {
                greetMsg1 = `「${receiverCallName}。大事な話があって、わし自ら来た」`;
            } else if (senderPosture === 'senior_extended') {
                greetMsg1 = `「${receiverCallName}。少し大事な用向きがあって、わし自ら参った」`;
            } else if (senderPosture === 'higher_court') {
                greetMsg1 = `「${receiverCallName}。大事な用向きゆえ、わし自ら参った」`;
            } else if (Number(context.senderDeferenceLevel || 0) >= 2) {
                greetMsg1 = `「${receiverCallName}。折り入ってお願いがあり、某自ら参上いたしました」`;
            } else if (Number(context.senderDeferenceLevel || 0) === 1) {
                greetMsg1 = `「${receiverCallName}。大事な用向きゆえ、わし自ら参りました」`;
            } else {
                greetMsg1 = `「${receiverCallName}。大事な用件ゆえ、わし自ら参りました」`;
            }
        } else {
            const senderDaimyo = context.senderDaimyo || this.game.getClanDaimyo(senderBusho.clan);
            const envoySpecial = context.envoySpecial || { level: 0, key: 'none' };
            const familyLead = senderAddressesFamily ? `${receiverCallName}。` : '';
            if (Number(envoySpecial.level || 0) >= 3) {
                greetMsg1 = `「${familyLead}両家のため、此度はわし自ら参った」`;
            } else if (Number(envoySpecial.level || 0) >= 2) {
                greetMsg1 = `「${familyLead}両家のため、此度は某自ら参った」`;
            } else if (context.envoyOutranksLord) {
                const daimyoRef = this._getDaimyoReference(senderDaimyo, senderClanName, '殿');
                greetMsg1 = `「${familyLead}此度は${daimyoRef}の意を受け、使者として参りました」`;
            } else {
                const daimyoRef = this._getDaimyoReference(senderDaimyo, senderClanName, '様');
                if (senderAddressesFamily) {
                    // 父上・兄上等へ「お目通りを賜り」は他人行儀すぎるので、家族呼称を使う時は用件だけ簡潔に述べる。
                    greetMsg1 = `「${familyLead}此度は${daimyoRef}の名代として参りました」`;
                } else {
                    greetMsg1 = Number(context.senderDeferenceLevel || 0) >= 2
                        ? `「此度は${daimyoRef}の名代として参りました。お目通り、かたじなく存じます」`
                        : `「此度は${daimyoRef}の名代として罷り越しました」`;
                }
            }
        }

        const receiverDeference = Number(context.receiverDeferenceLevel || 0);
        const relationshipTone = context.relationshipTone && context.relationshipTone.key || 'neutral';
        if (receiverAddressesFamily) {
            // 親族本人への応対では、格式による敬称より家族呼称を優先する。ただし敵対/友好の温度は残す。
            // 年長親族には「父上か」のようなぞんざいな係助詞を付けず、年少側は「信忠か」のように自然に受ける。
            if (receiverRegardsSenderAsSeniorFamily) {
                if (relationshipTone === 'hostile') {
                    greetMsg2 = `「……${senderCallName}。して、此度はどのような御用でしょうか？」`;
                } else if (relationshipTone === 'friendly') {
                    greetMsg2 = `「${senderCallName}。よくお越しくださいました。御用向きは？」`;
                } else {
                    greetMsg2 = `「${senderCallName}。して、此度はどのような御用向きでしょうか？」`;
                }
            } else if (relationshipTone === 'hostile') {
                greetMsg2 = `「……${senderCallName}か。して、用向きは？」`;
            } else if (relationshipTone === 'friendly') {
                greetMsg2 = `「${senderCallName}か。よく来た。して、用向きは？」`;
            } else {
                greetMsg2 = `「${senderCallName}か。して、此度の用向きは？」`;
            }
        } else if (relationshipTone === 'hostile') {
            if (receiverDeference >= 3) {
                greetMsg2 = `「これは${senderCallName}。……御用向きを承りましょう」`;
            } else if (receiverDeference === 2) {
                greetMsg2 = `「${senderCallName}か。……して、此度の御用向きは？」`;
            } else if (receiverDeference === 1) {
                greetMsg2 = `「${senderCallName}か。使者の役目は承った。して、御用向きは？」`;
            } else if (senderBusho && senderBusho.isDaimyo) {
                greetMsg2 = `「……これは${senderCallName}。して、此度は何用にござるか？」`;
            } else {
                greetMsg2 = `「……使者か。して、用向きは？」`;
            }
        } else if (relationshipTone === 'friendly') {
            if (receiverDeference >= 3) {
                greetMsg2 = `「これは${senderCallName}。よくお越しくだされた。御用向きを承ろう」`;
            } else if (receiverDeference === 2) {
                greetMsg2 = `「これは${senderCallName}。遠路ご苦労であった。御用向きは？」`;
            } else if (receiverDeference === 1) {
                greetMsg2 = `「これは${senderCallName}。使者の役目、ご苦労にござる。御用向きは？」`;
            } else if (senderBusho && senderBusho.isDaimyo) {
                greetMsg2 = `「これは${senderCallName}。よう参られた。御用向きはいかに？」`;
            } else {
                greetMsg2 = `「おお、使者か。して、御用向きはいかに？」`;
            }
        } else if (receiverDeference >= 3) {
            greetMsg2 = `「これは${senderCallName}。御自らとは……御用向きを承りましょう」`;
        } else if (receiverDeference === 2) {
            greetMsg2 = `「これは${senderCallName}。遠路ご足労いただいた。御用向きは？」`;
        } else if (receiverDeference === 1) {
            greetMsg2 = `「${senderCallName}か。使者の役目、ご苦労にござる。御用向きは？」`;
        } else if (senderBusho && senderBusho.isDaimyo) {
            greetMsg2 = `「これは${senderCallName}……御用向きはいかに？」`;
        } else {
            greetMsg2 = `「うむ。して、御用向きはいかに？」`;
        }

        return { greetMsg1, greetMsg2, context };
    }

    _styleDiplomacyTextForSpeaker(text, postureKey) {
        let result = String(text || '');
        if (!['senior_close', 'senior_extended', 'higher_court'].includes(postureKey)) return result;

        if (window.ConversationStandingRules
            && typeof window.ConversationStandingRules.applyIndependentDaimyoRegister === 'function') {
            result = window.ConversationStandingRules.applyIndependentDaimyoRegister(result);
        }

        result = result
            .replace(/承知仕った/g, '承知した')
            .replace(/承知いたす/g, '承知した')
            .replace(/承知いたしました/g, '承知した')
            .replace(/左様にござるか/g, 'そうか')
            .replace(/左様にござる/g, 'そうだな')
            .replace(/にござる/g, 'だ')
            .replace(/存ずる/g, '思う')
            .replace(/存じまする/g, '思う')
            .replace(/頂戴いたす/g, '受け取ろう')
            .replace(/お受けいたそう/g, '受けよう')
            .replace(/返答いたす/g, '返答しよう')
            .replace(/お願いいたす/g, '頼みたい')
            .replace(/お願い申し上げる/g, '頼みたい')
            .replace(/参りましょうぞ/g, '参ろう')
            .replace(/参りましょう/g, '参ろう')
            .replace(/なされる/g, 'する')
            .replace(/なされた/g, 'した')
            .replace(/なされよ/g, 'されよ');

        if (postureKey === 'senior_close') {
            return result
                .replace(/さすがは([^。]+)。くれぐれも約定を違えられぬよう頼みたい/g, 'さすがは$1だ。約定は違えるでないぞ')
                .replace(/ご承諾いただけるか/g, '承知してくれるか')
                .replace(/吉日を選びましょうぞ/g, '吉日を選ぶとしよう')
                .replace(/ではこれにて失礼いたす/g, 'では、今日はこれで戻ろう')
                .replace(/どうぞお受け取りくだされ/g, '受け取ってくれ')
                .replace(/どうかお納めくだされ/g, '納めてくれ')
                .replace(/お引き取りくだされ/g, '今日は引き取ってくれ')
                .replace(/お引き取りを/g, '今日は引き取ってくれ')
                .replace(/ご容赦くだされ/g, 'そこは分かってくれ')
                .replace(/ご一考いただきたい/g, '一度考えてみてくれ')
                .replace(/いただきたい/g, 'もらいたい')
                .replace(/くだされ/g, 'くれ')
                .replace(/賜りたく/g, '受けたく')
                .replace(/願いたく/g, '願って');
        }

        return result
            .replace(/ご承諾いただけるか/g, '承知してもらえるか')
            .replace(/吉日を選びましょうぞ/g, '吉日を選ぶとしよう')
            .replace(/ではこれにて失礼いたす/g, 'では、今日はこれで失礼しよう')
            .replace(/どうぞお受け取りくだされ/g, '受け取ってもらいたい')
            .replace(/どうかお納めくだされ/g, '納めてもらいたい')
            .replace(/お引き取りくだされ/g, '引き取ってもらいたい')
            .replace(/お引き取りを/g, '引き取ってもらいたい')
            .replace(/ご容赦くだされ/g, 'そこは容赦してもらいたい')
            .replace(/ご一考いただきたい/g, '一度考えてもらいたい')
            .replace(/いただきたい/g, 'もらいたい')
            .replace(/くだされ/g, 'もらいたい')
            .replace(/賜りたく/g, '受けたく')
            .replace(/願いたく/g, '願って');
    }

    _applyDiplomacyConversationRegisters(messages, conversationContext) {
        if (!conversationContext) return messages;
        const senderPosture = conversationContext.senderSpeakerPosture && conversationContext.senderSpeakerPosture.key || 'normal';
        const receiverPosture = conversationContext.receiverSpeakerPosture && conversationContext.receiverSpeakerPosture.key || 'normal';
        return {
            demandMsg: this._styleDiplomacyTextForSpeaker(messages.demandMsg, senderPosture),
            acceptMsg: this._styleDiplomacyTextForSpeaker(messages.acceptMsg, receiverPosture),
            rejectMsg: this._styleDiplomacyTextForSpeaker(messages.rejectMsg, receiverPosture),
            replyAcceptMsg: this._styleDiplomacyTextForSpeaker(messages.replyAcceptMsg, senderPosture),
            replyRejectMsg: this._styleDiplomacyTextForSpeaker(messages.replyRejectMsg, senderPosture)
        };
    }

    /**
     * 従属家が主家へ「主従を解いて同盟へ改めたい」と申し入れる時の共通会話。
     * 「対等」を直接突きつける言い方は避けつつ、主従解消の意思は曖昧にしない。
     * プレイヤー発・AI発のどちらも同じ文面を通し、片側だけ別の意味にならないようにする。
     */
    _getVassalAllianceUpgradeMessages(conversationContext = null) {
        const senderPosture = conversationContext && conversationContext.senderSpeakerPosture
            ? conversationContext.senderSpeakerPosture.key : 'normal';
        const receiverPosture = conversationContext && conversationContext.receiverSpeakerPosture
            ? conversationContext.receiverSpeakerPosture.key : 'normal';
        return {
            demandMsg: this._styleDiplomacyTextForSpeaker(
                `「長らくの御庇護により、当家が家を保てたこと、深く感謝しております」`,
                senderPosture
            ),
            demandMsg2: this._styleDiplomacyTextForSpeaker(
                `「願わくば主従の約を解き、これよりは盟友として力を合わせることをお許しいただきたく存じます」`,
                senderPosture
            ),
            acceptMsg: this._styleDiplomacyTextForSpeaker(
                `「申し出の趣、よく分かった。よかろう。今日より主従の約を解き、盟友として共に歩もう」`,
                receiverPosture
            ),
            rejectMsg: this._styleDiplomacyTextForSpeaker(
                `「申し出の趣は承った。されど、今はまだ主従の約を解く時ではない。今しばらく力を貸してもらいたい」`,
                receiverPosture
            ),
            replyAcceptMsg: this._styleDiplomacyTextForSpeaker(
                `「かたじけない。これまでの御恩を忘れず、盟友として力を合わせて参りましょう」`,
                senderPosture
            ),
            replyRejectMsg: this._styleDiplomacyTextForSpeaker(
                `「承知いたしました。此度は願いを収め、これまでどおり務めを果たします」`,
                senderPosture
            )
        };
    }

    /**
     * 外交会話のメッセージを一括管理する魔法です
     */
    getDiplomacyMessages(type, isSenderDaimyo, senderClanName, receiverClanName, senderCallName, receiverCallName, princessName = "姫", targetBushoName = "貴家", conversationContext = null) {
        let demandMsg = "";
        let acceptMsg = "";
        let rejectMsg = "";
        let replyAcceptMsg = "";
        let replyRejectMsg = "";

        if (type === 'goodwill') {
            demandMsg = `「両家の仲を深めたく参りました。心ばかりですが、お受け取りくだされ」`;
            acceptMsg = isSenderDaimyo ? `「${senderCallName}直々の御厚意、かたじけない。ありがたく頂戴いたします」` : `「ありがたい申し出にござる。御厚意、確かに頂戴いたす」`;
            rejectMsg = `「お心遣いはありがたいが、此度は受け取れぬ。お持ち帰り願いたい」`;
            replyAcceptMsg = isSenderDaimyo
                ? `「かたじけない。これを機に、両家の仲がさらに深まれば何よりにござる」`
                : `「ありがたきお言葉。主君へも確かに申し伝えます」`;
            replyRejectMsg = isSenderDaimyo
                ? `「そうか。では、此度はこれまでとしよう」`
                : `「承知いたしました。主君にはそのように申し伝えます」`;
        } else if (type === 'alliance') {
            demandMsg = `「両家繁栄の為、どうか我らと盟約を結んでくだされ」`;
            acceptMsg = `「うむ、承知仕った。これより我らは盟友にござる」`;
            rejectMsg = `「重大事ゆえ、今は盟約を結べぬ。此度は見送らせてもらいたい」`;
            replyAcceptMsg = isSenderDaimyo
                ? `「うむ。では、これよりは盟友として力を合わせて参ろう」`
                : `「かたじけない。この盟約、主君へ確かに申し伝えます」`;
            replyRejectMsg = isSenderDaimyo
                ? `「そうか。では、此度はこれまでとしよう」`
                : `「承知いたしました。主君にはそのように申し伝えます」`;
        } else if (type === 'dominate') {
            demandMsg = `「もはや大勢は決し申した。これ以上の抵抗は無益。${senderClanName}の傘下に加わられよ」`;
            acceptMsg = `「……承知仕った。かくなる上は${senderClanName}に従属いたす」`;
            rejectMsg = `「断る。まだ当家が膝を屈する時ではない。その申し出は受けられぬ」`;
            replyAcceptMsg = `「かたじけない。共に${senderClanName}を盛り立てて参りましょうぞ」`;
            replyRejectMsg = isSenderDaimyo
                ? `「そうか。ならば此度はこれまでとしよう」`
                : `「承知いたした。申し出は確かにお伝え申した。では、これにて失礼いたす」`;
        } else if (type === 'truce') {
            demandMsg = isSenderDaimyo
                ? `「${receiverCallName}。これ以上兵を損なうは本意ではない。互いに矛を収め、兵を休めぬか」`
                : `「これ以上戦を長引かせても兵を損なうばかり。互いに矛を収め、和睦を結びたく参りました」`;
            acceptMsg = `「……よかろう。当家にも戦を長引かせる益はない。互いに兵を退き、約定を結ぼう」`;
            rejectMsg = `「……今ここで兵を退く理由はない。和睦の話は受けられぬ」`;
            replyAcceptMsg = isSenderDaimyo
                ? `「かたじけない。約定は違えぬ。これにて両家、しばし矛を収めよう」`
                : `「ご承諾、かたじけなく存じます。此度の約定、主君へ確かに申し伝えまする」`;
            replyRejectMsg = isSenderDaimyo
                ? `「そうか。ならば此度はこれまでとしよう」`
                : `「承知いたしました。主君にはその旨、確かに申し伝えます」`;
        } else if (type === 'vassalage') {
            demandMsg = `「どうか我らを${receiverClanName}の末席にお加えいただきたく存じます」`;
            acceptMsg = `「よくぞご決心なされた。今後はその力、当家で存分に振るわれよ」`;
            replyAcceptMsg = isSenderDaimyo ? `「恐悦至極……今日より${receiverCallName.replace('殿', '様')}を主君と仰ぎ奉りまする」` : `「ははっ！　ありがたき幸せに存じまする！」`;
        } else if (type === 'subordinate') {
            demandMsg = `「当家は${receiverClanName}の傘下に入りたく存じます。どうか御庇護を賜りたく……」`;
            acceptMsg = `「申し出の趣、承知した。これより当家が後ろ盾となろう」`;
            rejectMsg = `「申し出の趣は承った。されど今は、貴家を庇護に迎える時ではない。此度は見送ろう」`;
            replyAcceptMsg = isSenderDaimyo ? `「ありがたき幸せ……此度の御恩、決して忘れませぬ」` : `「ありがたきお言葉。主君へ急ぎ申し伝えます」`;
            replyRejectMsg = isSenderDaimyo
                ? `「承知いたしました。此度は願いを収めます」`
                : `「承知いたしました。主君にはそのように申し伝えます」`;
        } else if (type === 'marriage') {
            demandMsg = `「両家の縁を深めるため、当家の${princessName}を${targetBushoName}に娶っていただきたい」`;
            acceptMsg = `「願ってもない申し出にござる。ありがたくお受けいたそう」`;
            rejectMsg = `「ううむ……こればかりはお受けいたしかねる。どうかお引き取りくだされ」`;
            replyAcceptMsg = isSenderDaimyo
                ? `「かたじけない。では帰国ののち、吉日を定めるとしよう」`
                : `「ご承諾、かたじけなく存じます。主君へ持ち帰り、早速吉日を定めましょう」`;
            replyRejectMsg = isSenderDaimyo
                ? `「そうか。此度は残念だが、致し方あるまい」`
                : `「承知いたしました。主君にはそのように申し伝えます」`;
        }

        // 同じ外交内容でも、官位・威信・使者本人の格によって礼の厚さだけを薄く変える。
        // 成否や外交効果そのものは変えず、隠れた格差を会話から少し推測できる程度に留める。
        const senderRespect = Number(conversationContext && conversationContext.senderDeferenceLevel || 0);
        const receiverRespect = Number(conversationContext && conversationContext.receiverDeferenceLevel || 0);
        if (senderRespect >= 2) {
            if (type === 'goodwill') demandMsg = `「両家の御縁を深めたく、心ばかりの品をお持ちいたしました。どうかお納めくだされ」`;
            if (type === 'alliance') demandMsg = `「恐れながら、両家繁栄のため盟約をお結びいただきたく存じます」`;
            if (type === 'truce') demandMsg = `「これ以上兵を損なうは双方のためになりますまい。矛を収め、和睦をお願いしたく参りました」`;
        } else if (senderRespect === 1) {
            if (type === 'alliance') demandMsg = `「両家繁栄のため、盟約を結んでいただきたく参りました」`;
            if (type === 'truce' && !isSenderDaimyo) demandMsg = `「これ以上戦を長引かせぬため、両家の和睦につきご一考いただきたく存じます」`;
        }

        if (receiverRespect >= 2) {
            if (type === 'goodwill') {
                acceptMsg = `「これはかたじけない。御厚意、ありがたく頂戴いたします」`;
                rejectMsg = `「ありがたいお申し出ながら、今はお受けいたしかねます。ご容赦くだされ」`;
            } else if (type === 'alliance') {
                acceptMsg = `「承知いたしました。これより両家、盟友として力を合わせましょう」`;
                rejectMsg = `「重大事ゆえ、今しばらく家中で評議いたしたく存じます」`;
            } else if (type === 'truce') {
                acceptMsg = `「承知いたしました。此度は矛を収めることといたしましょう」`;
            }
        }

        // 将軍・左馬頭本人は、使者か大名本人かを問わず普通の家臣・大名テンプレートへ落とさない。
        // 本人の公的権威から、この外交を自ら勧め、取り持つ常体にする。
        const envoySpecialLevel = Number(conversationContext && conversationContext.envoySpecial && conversationContext.envoySpecial.level || 0);
        if (envoySpecialLevel >= 2) {
            if (type === 'goodwill') {
                demandMsg = `「両家の仲を深めたい。心ばかりの品だ、受け取ってもらいたい」`;
                replyAcceptMsg = `「うむ。両家の間が、これを機に少しでも近づけば何よりだ」`;
                replyRejectMsg = `「そうか。此度は致し方あるまい」`;
            } else if (type === 'alliance') {
                demandMsg = `「両家で盟約を結びたい。どうだ、考えてもらいたい」`;
                replyAcceptMsg = `「うむ。この盟約が末永く続くことを願おう」`;
                replyRejectMsg = `「そうか。此度は致し方あるまい」`;
            } else if (type === 'truce') {
                demandMsg = `「これ以上の争いは双方のためになるまい。矛を収め、和睦するのがよかろう」`;
                replyAcceptMsg = `「うむ。これで両家の争いも収まろう」`;
                replyRejectMsg = `「そうか。なお争いを続けるというなら、致し方あるまい」`;
            } else if (type === 'dominate') {
                demandMsg = `「大勢は決しておる。${senderClanName}の傘下に入るのがよかろう」`;
            } else if (type === 'vassalage') {
                demandMsg = `「我らが${receiverClanName}の末席に加わるのがよかろう」`;
                replyAcceptMsg = `「うむ。これよりは共に歩んで参ろう」`;
                replyRejectMsg = `「そうか。此度は致し方あるまい」`;
            } else if (type === 'subordinate') {
                demandMsg = `「当家は${receiverClanName}の庇護を受けるのがよかろう」`;
                replyAcceptMsg = `「うむ。当家としても異存はあるまい」`;
                replyRejectMsg = `「そうか。此度は致し方あるまい」`;
            } else if (type === 'marriage') {
                demandMsg = `「両家の縁を深めるなら、当家の${princessName}を${targetBushoName}に娶ってもらいたい」`;
            }
        }

        // 関係温度は格とは別軸。敵対相手には礼を保ったまま少し硬く、友好的な相手には断る時も角を立てない。
        const relationshipTone = conversationContext && conversationContext.relationshipTone && conversationContext.relationshipTone.key || 'neutral';
        if (relationshipTone === 'hostile') {
            if (type === 'goodwill') {
                acceptMsg = `「……品は受け取ろう。遺恨はあれど、此度の厚意は受けておく」`;
                rejectMsg = `「……今さら親善の品とはな。此度は受け取れぬ。お持ち帰りくだされ」`;
            } else if (type === 'alliance') {
                acceptMsg = `「……承知した。これまでの遺恨はいったん置き、盟約を結ぶといたそう」`;
                rejectMsg = `「……盟約とは、にわかには信じ難い話よ。此度はお断りいたす」`;
            } else if (type === 'marriage') {
                rejectMsg = `「……両家の間柄を思えば、今その縁談を受けるわけには参らぬ」`;
            }
        } else if (relationshipTone === 'friendly') {
            if (type === 'goodwill') {
                acceptMsg = `「かたじけない。変わらぬ御厚意、ありがたく頂戴します」`;
                rejectMsg = `「お心遣い、ありがたく存じます。ただ、此度はお受けいたしかねます」`;
            } else if (type === 'alliance') {
                rejectMsg = `「ありがたいお話なれど、今は盟約を結ぶ時ではござらぬ。ご容赦を」`;
            } else if (type === 'marriage') {
                rejectMsg = `「ありがたいお話なれど、此度の縁談はお受けいたしかねます。ご容赦くだされ」`;
            }
        }

        // 敵対温度は愛想を削るだけで、将軍・左馬頭・明確な高官への最低限の格式までは消さない。
        // 特に和睦・従属要求の拒否で「何をほざくか」等へ落ちるのを防ぐ。
        if (receiverRespect >= 2) {
            if (type === 'truce') {
                rejectMsg = `「……此度の和睦には応じられぬ。どうかお引き取り願いたい」`;
            } else if (type === 'dominate') {
                rejectMsg = `「……申し出は受けられぬ。まだ従うつもりはない。お引き取り願いたい」`;
            } else if (type === 'subordinate') {
                rejectMsg = `「……申し出はありがたいが、今は受け入れられぬ。お引き取り願いたい」`;
            }
        }

        return this._applyDiplomacyConversationRegisters(
            { demandMsg, acceptMsg, rejectMsg, replyAcceptMsg, replyRejectMsg },
            conversationContext
        );
    }
    
    /**
     * プレイヤー側から外交を行った時の会話ダイアログを再生する魔法です
     */
    async playDiplomacyConversation(senderBusho, receiverDaimyo, type, isSuccess, princess = null, targetBusho = null) {
        if (!this.game.ui.showDialogAsync) return; 

        // ★会話劇が始まった瞬間に、今のBGMをメモして外交用のBGMに変更します！
        if (window.AudioManager) {
            window.AudioManager.memorizeCurrentBgm();
            window.AudioManager.playBGM('SC_ex_Scene3_Odyssey.ogg');
        }

        const senderClan = this.game.getClan(senderBusho.clan);
        const receiverClan = this.game.getClan(receiverDaimyo.clan);

        const isSenderDaimyo = senderBusho.isDaimyo;
        const senderClanName = senderClan ? senderClan.name : "当家";
        const receiverClanName = receiverClan ? receiverClan.name : "貴家";

        const senderCallName = this.getCallName(senderBusho, receiverDaimyo);
        const receiverCallName = this.getCallName(receiverDaimyo, senderBusho);

        const senderNameStr = senderBusho.fullName;
        const receiverNameStr = receiverDaimyo.fullName;

        let princessName = "姫";
        if (princess) princessName = princess.name;

        let targetBushoName = "貴家";
        if (targetBusho) {
            // 縁談だけ独自の「姓+官位+殿」を作らず、将軍・左馬頭・官位・血縁を含む共通呼称へ通す。
            targetBushoName = this.getCallName(targetBusho, senderBusho);
        }

        const greeting = this.buildDiplomacyGreeting(senderBusho, receiverDaimyo);
        const { greetMsg1, greetMsg2, context: conversationContext } = greeting;
        const msgs = this.getDiplomacyMessages(
            type, isSenderDaimyo, senderClanName, receiverClanName,
            senderCallName, receiverCallName, princessName, targetBushoName, conversationContext
        );
        const currentRelation = this.getRelation(senderBusho.clan, receiverDaimyo.clan);
        const isVassalAllianceUpgrade = type === 'alliance'
            && currentRelation
            && currentRelation.status === window.GameConstants.DiplomacyStatus.SUBORDINATE;
        if (isVassalAllianceUpgrade) {
            Object.assign(msgs, this._getVassalAllianceUpgradeMessages(conversationContext));
        }

        // ★修正：プレイヤーが使者を送った時は、驚かす必要がないのでSE（playEventSoundAndBlock）を鳴らさないように削除しました！

        await this.game.ui.showDialogAsync(greetMsg1, false, 0, { leftFace: senderBusho.faceIcon, leftName: senderNameStr });
        await this.game.ui.showDialogAsync(greetMsg2, false, 0, { leftFace: receiverDaimyo.faceIcon, leftName: receiverNameStr });

        if (msgs.demandMsg) {
            await this.game.ui.showDialogAsync(msgs.demandMsg, false, 0, { leftFace: senderBusho.faceIcon, leftName: senderNameStr });
        }
        if (msgs.demandMsg2) {
            await this.game.ui.showDialogAsync(msgs.demandMsg2, false, 0, { leftFace: senderBusho.faceIcon, leftName: senderNameStr });
        }

        if (isSuccess === true) {
            if (msgs.acceptMsg) await this.game.ui.showDialogAsync(msgs.acceptMsg, false, 0, { leftFace: receiverDaimyo.faceIcon, leftName: receiverNameStr });
            if (msgs.replyAcceptMsg) await this.game.ui.showDialogAsync(msgs.replyAcceptMsg, false, 0, { leftFace: senderBusho.faceIcon, leftName: senderNameStr });
        } else if (isSuccess === false) {
            if (msgs.rejectMsg) await this.game.ui.showDialogAsync(msgs.rejectMsg, false, 0, { leftFace: receiverDaimyo.faceIcon, leftName: receiverNameStr });
            if (msgs.replyRejectMsg) await this.game.ui.showDialogAsync(msgs.replyRejectMsg, false, 0, { leftFace: senderBusho.faceIcon, leftName: senderNameStr });
        } else if (isSuccess === 'negotiate') {
            const rawNegotiateMsg = type === 'truce'
                ? `「和睦には異存ない。されど、ただ矛を収めるだけでは家中が納得せぬ。条件を一つ飲んでもらいたい」`
                : type === 'subordinate'
                    ? `「従属には異存ない。されど、無条件で庇護に迎えるわけにはいかぬ。条件を一つ飲んでもらいたい」`
                    : `「うむ……無条件でというわけにはいかぬな」`;
            const negotiateMsg = this._styleDiplomacyTextForSpeaker(
                rawNegotiateMsg,
                conversationContext && conversationContext.receiverSpeakerPosture ? conversationContext.receiverSpeakerPosture.key : 'normal'
            );
            await this.game.ui.showDialogAsync(negotiateMsg, false, 0, { leftFace: receiverDaimyo.faceIcon, leftName: receiverNameStr });
        }
    }
    
    /**
     * ★新設：同盟が成立した時のデータ書き換えを一手に引き受ける専門の魔法です
     */
    applyAllianceData(clanA, clanB) {
        const relation = this.getRelation(clanA, clanB);
        if (relation) {
            const nextSentiment = relation.sentiment < 31
                ? 50
                : Math.min(100, relation.sentiment + 20);
            this.setSentimentAbsolute(clanA, clanB, nextSentiment);
        }

        // 同盟成立の状態変更は既存の正規窓口を利用する。
        this.changeStatus(clanA, clanB, '同盟');
    }

    /**
     * ★新設：支配・従属が成立した時のデータ書き換えを一手に引き受ける専門の魔法です
     */
    applyDominationData(dominantClanId, subordinateClanId) {
        const relation = this.getRelation(dominantClanId, subordinateClanId);
        if (relation) {
            const nextSentiment = relation.sentiment <= 40
                ? 50
                : Math.min(100, relation.sentiment + 10);
            this.setSentimentAbsolute(dominantClanId, subordinateClanId, nextSentiment);
        }

        // 状態を支配・従属に変更します
        // （changeStatusの仕様で、片方を「支配」にすると相手側は自動で「従属」になります）
        this.changeStatus(dominantClanId, subordinateClanId, '支配');

    }
    
    /**
     * 和睦の基本外交状態・停戦期間を唯一の窓口で確定する。
     * 通常和睦は双方の友好度50固定、朝廷和睦のみ旧仕様の+30を指定する。
     * 貢金や朝廷信用など契約固有の費用は、各専門Systemが引き続き担当する。
     */
    applyTruceData(clanA, clanB, { sentimentDelta = null } = {}) {
        this.changeStatus(clanA, clanB, window.GameConstants.DiplomacyStatus.TRUCE, 6);
        if (sentimentDelta === null) this.setSentimentAbsolute(clanA, clanB, 50);
        else this.updateSentiment(clanA, clanB, sentimentDelta);
    }

    // 外交条件の成立文を、一度だけ履歴・結果へ合成する。
    // 履行済み条件の文面は各条件の正本（_applyNegotiatedConditionData）から受け取る。
    _formatAgreementHistory(baseText, fulfilledConditionText = '') {
        const detail = String(fulfilledConditionText || '').trim();
        if (!detail) return baseText;
        // 無条件成立時の既存文面は変えず、条件が付くときだけ文末を整える。
        const separator = /[。.!?！？]$/.test(baseText) ? ' ' : '。 ';
        return `${baseText}${separator}${detail}`;
    }

    _recordDiplomacyHistory(text, clanIds = []) {
        if (!text || !this.game.historySystem) return;
        this.game.historySystem.record(text, { clanIds, category: 'diplomacy', inferCurrentTurn: false });
    }

    /** 外交の結果記録と、必要な結果モーダルへの引き渡しを担当する。 */
    showDiplomacyResult(doerClanId, isPlayerInvolved, msg, logMsg = "", aiMsg = "", onClose = null, relatedClanIds = null, options = {}) {
        const historyClanIds = Array.isArray(relatedClanIds) && relatedClanIds.length > 0 ? relatedClanIds : [doerClanId];
        const historyText = logMsg || aiMsg;
        if (historyText) this._recordDiplomacyHistory(historyText, historyClanIds);

        if (isPlayerInvolved) {
            const refreshBehindResult = doerClanId === this.game.playerClanId
                ? () => {
                    this.game.ui.updatePanelHeader();
                    this.game.ui.renderCommandMenu();
                    this.game.ui.renderMap();
                }
                : null;
            // 最後の外交会話を閉じる前に結果画面を成立させ、その覆いの下で地図等を更新する。
            // 大きなCanvas再合成を会話の最終フレームへ重ねず、会話→結果を一枚でhandoffする。
            this.game.ui.showResultModal(msg, onClose, null, refreshBehindResult, options);
        } else if (aiMsg !== "") {
            this.game.ui.showDialog(aiMsg, false, onClose);
        } else {
            // メッセージが無い場合も、閉じられた後の処理だけはちゃんと引き継ぎます
            if (onClose) onClose();
        }
    }
    
    // 外交会話・条件交渉の前後で共有する短命な実行条件。
    // ターン寿命の世代管理はTurnManager、地図候補と参加武将の資格はCommandSystemを正本とする。
    _captureDiplomacyOrder(doer, targetCastle, type) {
        const game = this.game;
        const manager = game.turnManager;
        const command = game.commandSystem;
        const isPlayerOrder = Number(doer.clan) === Number(game.playerClanId)
            && !game.isWatchMode && !game.isProcessingAI;
        return {
            doer, clanId: Number(doer.clan), targetCastle,
            targetClanId: Number(targetCastle.ownerClan), type,
            year: game.year, month: game.month,
            manager, generation: manager?.captureTurnFlowGeneration?.() ?? null,
            isPlayerOrder,
            turnContext: isPlayerOrder ? command?._captureCommandTurnContext?.() ?? null : null
        };
    }

    _isDiplomacyOrderCurrent(order) {
        if (!order) return false;
        const game = this.game;
        if (game.diplomacyManager && game.diplomacyManager !== this) return false;
        if (game.year !== order.year || game.month !== order.month) return false;
        if (order.generation !== null
            && !order.manager?.isTurnFlowGenerationCurrent?.(order.generation)) return false;
        if (game.getBusho(order.doer.id) !== order.doer
            || Number(order.doer.clan) !== order.clanId
            || (order.manager && game.getCastle(order.targetCastle.id) !== order.targetCastle)
            || Number(order.targetCastle.ownerClan) !== order.targetClanId
            || order.targetClanId === order.clanId
            || game.getClan(order.clanId)?.isDestroyed
            || game.getClan(order.targetClanId)?.isDestroyed) return false;
        if (!order.isPlayerOrder) return true;
        if (Number(game.playerClanId) !== order.clanId) return false;
        const command = game.commandSystem;
        if (order.turnContext && !command?._isCommandTurnCurrent?.(order.turnContext)) return false;
        if (command?._validateLocalCommandActors
            && !command._validateLocalCommandActors([order.doer.id])) return false;
        if (command?.getValidTargets
            && !command.getValidTargets(order.type).some(id => Number(id) === Number(order.targetCastle.id))) return false;
        return true;
    }

    // 通常の対外婚姻で選択した姫・婿候補も、会話を閉じた時点の状態で確認する。
    _isMarriageSelectionCurrent(order, princess, targetBusho) {
        if (!this._isDiplomacyOrderCurrent(order)) return false;
        const sourceClan = this.game.getClan(order.clanId);
        const targetDaimyo = this.game.getClanDaimyo(order.targetClanId);
        return !!(princess && targetBusho && sourceClan && targetDaimyo
            && this.game.getPrincess(princess.id) === princess
            && this.game.getBusho(targetBusho.id) === targetBusho
            && princess.status === 'unmarried'
            && sourceClan.princessIds?.some(id => Number(id) === Number(princess.id))
            && Number(targetBusho.clan) === order.targetClanId
            && this._isMarriageGroomEligible(targetBusho, targetDaimyo));
    }

    _isMarriageGroomEligible(targetBusho, targetDaimyo) {
        const family = Array.isArray(targetBusho?.familyIds) ? targetBusho.familyIds : [];
        const leaderFamily = Array.isArray(targetDaimyo?.familyIds) ? targetDaimyo.familyIds : [];
        return !!(targetBusho && targetDaimyo && !targetBusho.female
            && (typeof window.BushoStatusRules?.isActive !== 'function' || window.BushoStatusRules.isActive(targetBusho))
            && (Number(targetBusho.id) === Number(targetDaimyo.id)
                || family.some(id => Number(id) === Number(targetDaimyo.id))
                || leaderFamily.some(id => Number(id) === Number(targetBusho.id))));
    }

    // 通常AI婚姻の候補は月初と実行直前で同じ資格を使う。和睦条件の候補とは別。
    getAIMarriagePair(myClanId, targetClanId, myPower, targetPower) {
        myClanId = Number(myClanId);
        targetClanId = Number(targetClanId);
        const playerId = Number(this.game.playerClanId);
        if (myClanId <= 0 || targetClanId <= 0 || myClanId === targetClanId
            || myClanId === playerId || targetClanId === playerId
            || !Number.isFinite(myPower) || !Number.isFinite(targetPower) || !(myPower < targetPower)) return null;
        const source = this.game.getClan(myClanId);
        const target = this.game.getClan(targetClanId);
        if (!source || source.isDestroyed || !target || target.isDestroyed || !source.princessIds?.length) return null;
        const rel = this.getRelation(myClanId, targetClanId);
        if (!rel || rel.isMarriage || rel.isEvent || window.DiplomacyRules.isVassalRelation(rel.status)) return null;
        const myLeader = this.game.getClanDaimyo(myClanId);
        const targetLeader = this.game.getClanDaimyo(targetClanId);
        if (!myLeader || !targetLeader || targetLeader.nemesisIds?.includes(myLeader.id)) return null;
        const targetCastle = this.game.getCastle(targetLeader.castleId);
        if (!targetCastle || Number(targetCastle.ownerClan) !== targetClanId) return null;
        const ops = this.game.aiOperationManager?.operations?.[myClanId] || {};
        if (Object.values(ops).some(op => op?.type === '攻撃' && op.attackTargets?.some(t =>
            Number(this.game.getCastle(t.targetId)?.ownerClan) === targetClanId))) return null;
        // 通常婚姻と同じ当主一門の姫に限定し、AIは生成姫だけを使用する。
        const familyIds = new Set((myLeader.familyIds || []).map(Number));
        const princesses = source.princessIds.map(id => this.game.getPrincess(id)).filter(p => p
            && Number(p.id) >= 90000 && p.status === 'unmarried' && !Number(p.husbandId || 0)
            && Number(p.currentClanId) === myClanId
            && p.familyIds?.some(id => familyIds.has(Number(id))));
        if (!princesses.length) return null;
        const grooms = this.game.getClanBushos(targetClanId).filter(b => b
            && Number(b.clan) === targetClanId && this._isMarriageGroomEligible(b, targetLeader)
            && !b.wifeIds?.length && !b.isHostage);
        if (!grooms.length) return null;
        // 当主本人を優先し、同資格なら年齢差の小さい組を選ぶ。配偶者がいる武将は対象外。
        const pairs = princesses.flatMap(princess => grooms.map(groom => ({ princess, groom, targetCastle })));
        pairs.sort((a, b) => Number(Number(b.groom.id) === Number(targetLeader.id)) - Number(Number(a.groom.id) === Number(targetLeader.id))
            || Math.abs(Number(a.princess.birthYear || 0) - Number(a.groom.birthYear || 0))
             - Math.abs(Number(b.princess.birthYear || 0) - Number(b.groom.birthYear || 0))
            || Number(a.princess.id) - Number(b.princess.id) || Number(a.groom.id) - Number(b.groom.id));
        return pairs[0];
    }

    /**
     * 外交コマンドを実行する魔法です
     */
    async executeDiplomacy(doerId, targetCastleId, type, gold = 0) {
        const doer = this.game.getBusho(doerId);
        const targetCastle = this.game.getCastle(targetCastleId);
        if (!doer || !targetCastle) return;
        const order = this._captureDiplomacyOrder(doer, targetCastle, type);
        if (!this._isDiplomacyOrderCurrent(order)) return;
        
        const targetClanId = targetCastle.ownerClan;
        let msg = "";
        let aiMsg = ""; 
        let logMsg = ""; 
        const isPlayerInvolved = (doer.clan === this.game.playerClanId || targetClanId === this.game.playerClanId);

        const doerClanName = this.game.getClan(doer.clan).name;
        const targetClanName = this.game.getClan(targetClanId).name;

        if (type === 'goodwill') {
            let isSuccess = true;
            if (targetClanId !== this.game.playerClanId) {
                isSuccess = this.checkDiplomacySuccess(doerId, targetCastleId, type, gold);
            }

            if (doer.clan === this.game.playerClanId && targetClanId !== this.game.playerClanId) {
                const targetDaimyo = this.game.getClanDaimyo(targetClanId);
                if (targetDaimyo) await this.playDiplomacyConversation(doer, targetDaimyo, type, isSuccess);
                if (!this._isDiplomacyOrderCurrent(order)) return;
            }

            if (!this._isDiplomacyOrderCurrent(order)) return;
            if (isSuccess) {
                const payer = this.game.getCastle(doer.castleId);
                if (!Number.isSafeInteger(gold) || gold < 0 || !payer || payer.gold < gold) return;
            }
            this.calcDiplomacyExp(doer, type, isSuccess, true);

            if (isSuccess) {
                const increase = this.calcGoodwillIncrease(gold, doer);
                this.updateSentiment(doer.clan, targetClanId, increase);
                
                const castle = this.game.getCastle(doer.castleId); 
                if(castle) castle.gold -= gold;
                
                msg = `${doer.name}の働きにより、${targetClanName}との関係が改善しました！`;
                logMsg = `${doerClanName}が${targetClanName}に親善を行いました`;
                doer.achievementTotal += Math.floor(doer.diplomacy * 0.2) + 10;
                this.game.factionSystem.updateRecognition(doer, 15);
            } else {
                msg = `${this.game.getClan(targetClanId).name}に親善の品を突き返されました……`;
                this._recordDiplomacyHistory(`【外交】${doerClanName}の${targetClanName}への親善は受け入れられませんでした。`, [doer.clan, targetClanId]);
                doer.achievementTotal += 5;
                this.game.factionSystem.updateRecognition(doer, 5);
            }

        } else if (type === 'alliance') {
            const allianceRelationBefore = this.getRelation(doer.clan, targetClanId);
            const isVassalAllianceUpgrade = allianceRelationBefore
                && allianceRelationBefore.status === window.GameConstants.DiplomacyStatus.SUBORDINATE;
            let isSuccess = this.checkDiplomacySuccess(doerId, targetCastleId, type);

            if (doer.clan === this.game.playerClanId && targetClanId !== this.game.playerClanId) {
                const targetDaimyo = this.game.getClanDaimyo(targetClanId);
                if (targetDaimyo) await this.playDiplomacyConversation(doer, targetDaimyo, type, isSuccess);
                if (!this._isDiplomacyOrderCurrent(order)) return;
            }

            if (!this._isDiplomacyOrderCurrent(order)) return;
            this.calcDiplomacyExp(doer, type, isSuccess, true);

            if (isSuccess) {
                this.applyAllianceData(doer.clan, targetClanId);
                
                msg = isVassalAllianceUpgrade
                    ? `${targetClanName}との主従関係を解き、同盟を結びました！`
                    : `同盟の締結に成功しました！`;
                if (!isPlayerInvolved) {
                    aiMsg = isVassalAllianceUpgrade
                        ? `${doerClanName}が${targetClanName}との主従関係を解き、同盟を結びました！`
                        : `${doerClanName}が${targetClanName}と同盟を締結しました！`;
                } else {
                    logMsg = isVassalAllianceUpgrade
                        ? `${doerClanName}が${targetClanName}との主従関係を解き、同盟を結びました`
                        : `${doerClanName}が${targetClanName}と同盟を結びました`;
                }
                doer.achievementTotal += Math.floor(doer.diplomacy * 0.2) + 10;
                this.game.factionSystem.updateRecognition(doer, 30);
            } else {
                this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Alliance);
                msg = isVassalAllianceUpgrade
                    ? `${targetClanName}に主従関係の解消と同盟への移行を願いましたが、受け入れられませんでした。`
                    : `同盟の締結に失敗しました……`;
                this._recordDiplomacyHistory(
                    isVassalAllianceUpgrade
                        ? `【外交】${doerClanName}の${targetClanName}への主従解消・同盟移行の申し出は成立しませんでした。`
                        : `【外交】${doerClanName}の${targetClanName}への同盟提案は成立しませんでした。`,
                    [doer.clan, targetClanId]
                );
                doer.achievementTotal += 5;
                this.game.factionSystem.updateRecognition(doer, 10);
            }

        } else if (type === 'break_alliance') {
            const result = this.applyBreakAlliancePenalty(doer.clan, targetClanId, doer);
            this.calcDiplomacyExp(doer, type, true, true);

            msg = `${result.oldStatus}関係を破棄しました`;
            logMsg = `${doerClanName}が${targetClanName}との関係を破棄しました`;
            if (result.isBetrayal) msg += `\n諸大名からの心証が悪化しました……`;
            if (result.isBreakDomination) msg += `\n家臣団の中でも動揺が広がっているようです……`;
            
            doer.isActionDone = true;
            // 戦後の人質・姫の処遇はAI判断や捕虜処理をawaitする場合もある。
            // 最初の対象者だけから次の画面の有無を推測せず、実処理のPromiseをUIへ返す。
            // 次の会話が開けば旧リザルトを引き渡し、会話が不要なら処遇完了時に閉じる。
            const hasFollowup = result.becameHostile && (
                result.escapedHostageRecords.length > 0
                || result.capturedHostageRecords.length > 0
                || result.atMercyPrincesses.length > 0
            );
            this.showDiplomacyResult(doer.clan, isPlayerInvolved, msg, logMsg, "", () =>
                this.resolveBreakAllianceConsequences(result).catch(e => {
                    console.error('断交後処遇の実行に失敗しました:', e);
                }),
            [doer.clan, targetClanId], { handoffToNextDialog: !!hasFollowup });
            return;
            
        } else if (type === 'subordinate') {
            const prob = this.getDiplomacyProb(doerId, targetCastleId, type);
            const dice = Math.random() * 100;
            const isSuccess = dice < prob;
            const canNegotiate = !isSuccess && dice < (prob + 30);
            

            let subordinationConversation = null;
            if (doer.clan === this.game.playerClanId && targetClanId !== this.game.playerClanId) {
                const targetDaimyo = this.game.getClanDaimyo(targetClanId);
                if (targetDaimyo) {
                    const greeting = this.buildDiplomacyGreeting(doer, targetDaimyo);
                    subordinationConversation = { senderBusho: doer, receiverDaimyo: targetDaimyo, context: greeting.context };
                    let convSuccess = false;
                    if (isSuccess) convSuccess = true;
                    else if (canNegotiate) convSuccess = 'negotiate';
                    await this.playDiplomacyConversation(doer, targetDaimyo, type, convSuccess);
                    if (!this._isDiplomacyOrderCurrent(order)) return;
                }
            }

            if (!this._isDiplomacyOrderCurrent(order)) return;
            const handleSuccess = (conditionType, conditionData) => {
                if (!this._isDiplomacyOrderCurrent(order)
                    || !this._isNegotiatedConditionCurrent(conditionType, conditionData, doer.clan, targetClanId)) return;
                this.applyDominationData(targetClanId, doer.clan);

                const conditionMsg = this._applyNegotiatedConditionData(
                    conditionType, conditionData, doer.clan, targetClanId, { agreementType: 'subordinate' }
                );

                msg = `${this.game.getClan(targetClanId).name}に従属しました！${conditionMsg}`;
                const agreementHistory = this._formatAgreementHistory(
                    isPlayerInvolved
                        ? `${doerClanName}が${targetClanName}に従属しました`
                        : `${targetClanName}が${doerClanName}を支配下に置きました！`,
                    conditionMsg
                );
                if (!isPlayerInvolved) aiMsg = agreementHistory;
                else logMsg = agreementHistory;
                doer.achievementTotal += Math.floor(doer.diplomacy * 0.2) + 10;
                this.game.factionSystem.updateRecognition(doer, 30);

                doer.isActionDone = true;
                this.showDiplomacyResult(doer.clan, isPlayerInvolved, msg, logMsg, aiMsg, null, [doer.clan, targetClanId]);
            };
            
            const handleFailure = (wasNegotiation = false) => {
                if (!this._isDiplomacyOrderCurrent(order)) return;
                this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Dominate);
                msg = wasNegotiation
                    ? `条件が折り合わず、${this.game.getClan(targetClanId).name}への従属を断念しました。`
                    : `${this.game.getClan(targetClanId).name}に従属の願いを受け入れてもらえませんでした。`;
                this._recordDiplomacyHistory(`【外交】${doerClanName}の${targetClanName}への従属願は成立しませんでした。`, [doer.clan, targetClanId]);
                doer.achievementTotal += 5;
                this.game.factionSystem.updateRecognition(doer, 10);
                
                doer.isActionDone = true;
                this.showDiplomacyResult(doer.clan, isPlayerInvolved, msg, "", "", null, [doer.clan, targetClanId]);
            };
            
            if (isSuccess) {
                handleSuccess('none', null);
            } else if (canNegotiate) {
                this.negotiateSubordinationConditions(
                    doer.clan, targetClanId, handleSuccess, () => handleFailure(true), subordinationConversation
                );
            } else {
                handleFailure(false);
            }
            return;
            
        } else if (type === 'truce') {
            const prob = this.getDiplomacyProb(doerId, targetCastleId, type);
            const dice = Math.random() * 100;
            const isSuccess = dice < prob;
            const canNegotiate = !isSuccess && dice < (prob + 30);


            let truceConversation = null;
            if (doer.clan === this.game.playerClanId && targetClanId !== this.game.playerClanId) {
                const targetDaimyo = this.game.getClanDaimyo(targetClanId);
                if (targetDaimyo) {
                    const greeting = this.buildDiplomacyGreeting(doer, targetDaimyo);
                    truceConversation = { senderBusho: doer, receiverDaimyo: targetDaimyo, context: greeting.context };
                    let convSuccess = false;
                    if (isSuccess) convSuccess = true;
                    else if (canNegotiate) convSuccess = 'negotiate';
                    await this.playDiplomacyConversation(doer, targetDaimyo, type, convSuccess);
                    if (!this._isDiplomacyOrderCurrent(order)) return;
                }
            }

            if (!this._isDiplomacyOrderCurrent(order)) return;
            const handleSuccess = (conditionType, conditionData) => {
                if (!this._isDiplomacyOrderCurrent(order)
                    || !this._isNegotiatedConditionCurrent(conditionType, conditionData, doer.clan, targetClanId)) return;
                this.applyTruceData(doer.clan, targetClanId);

                const conditionMsg = this._applyNegotiatedConditionData(
                    conditionType, conditionData, doer.clan, targetClanId
                );
                
                msg = `${this.game.getClan(targetClanId).name}との和睦が成立しました！${conditionMsg}`;
                const agreementHistory = this._formatAgreementHistory(
                    isPlayerInvolved
                        ? `${doerClanName}が${targetClanName}と和睦しました`
                        : `${doerClanName}と${targetClanName}が和睦しました。`,
                    conditionMsg
                );
                if (!isPlayerInvolved) aiMsg = agreementHistory;
                else logMsg = agreementHistory;
                
                doer.achievementTotal += Math.floor(doer.diplomacy * 0.2) + 10;
                this.game.factionSystem.updateRecognition(doer, 30);

                doer.isActionDone = true;
                this.showDiplomacyResult(doer.clan, isPlayerInvolved, msg, logMsg, aiMsg, null, [doer.clan, targetClanId]);
            };
            
            const handleFailure = (wasNegotiation = false) => {
                if (!this._isDiplomacyOrderCurrent(order)) return;
                this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Alliance);
                msg = wasNegotiation
                    ? `条件が折り合わず、${this.game.getClan(targetClanId).name}との和睦は決裂しました。`
                    : `${this.game.getClan(targetClanId).name}に和睦を拒まれました。`;
                this._recordDiplomacyHistory(`【外交】${doerClanName}と${targetClanName}の和睦交渉は成立しませんでした。`, [doer.clan, targetClanId]);
                doer.achievementTotal += 5;
                this.game.factionSystem.updateRecognition(doer, 10);
                
                doer.isActionDone = true;
                this.showDiplomacyResult(doer.clan, isPlayerInvolved, msg, "", "", null, [doer.clan, targetClanId]);
            };
            
            if (isSuccess) {
                handleSuccess('none', null);
            } else if (canNegotiate) {
                this.negotiateTruceConditions(
                    doer.clan, targetClanId, handleSuccess, () => handleFailure(true), truceConversation
                );
            } else {
                handleFailure(false);
            }
            return;
            
        } else if (type === 'dominate') {
            let isSuccess = false;
            
            const myPower = this.game.getClanTotalSoldiers(doer.clan) || 1;
            const targetPower = this.game.getClanTotalSoldiers(targetClanId) || 1;
            
            if (myPower / targetPower < 5) {
                isSuccess = false;
            } else {
                isSuccess = this.checkDiplomacySuccess(doerId, targetCastleId, type);
            }

            if (doer.clan === this.game.playerClanId && targetClanId !== this.game.playerClanId) {
                const targetDaimyo = this.game.getClanDaimyo(targetClanId);
                if (targetDaimyo) await this.playDiplomacyConversation(doer, targetDaimyo, type, isSuccess);
                if (!this._isDiplomacyOrderCurrent(order)) return;
            }

            if (!this._isDiplomacyOrderCurrent(order)) return;
            this.calcDiplomacyExp(doer, type, isSuccess, true);

            if (isSuccess) {
                this.applyDominationData(doer.clan, targetClanId);

                msg = `${this.game.getClan(targetClanId).name}を支配下に置くことに成功しました！`;
                if (!isPlayerInvolved) aiMsg = `${doerClanName}が${targetClanName}を支配下に置きました！`;
                else logMsg = `${doerClanName}が${targetClanName}を支配下に置きました`;
                doer.achievementTotal += Math.floor(doer.diplomacy * 0.2) + 20;
                this.game.factionSystem.updateRecognition(doer, 40);
            } else {
                this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Dominate);
                msg = `支配の要求は拒否されました……`;
                this._recordDiplomacyHistory(`【外交】${doerClanName}の${targetClanName}への降伏勧告は拒否されました。`, [doer.clan, targetClanId]);
                doer.achievementTotal += 5;
                this.game.factionSystem.updateRecognition(doer, 10);
            }
        } else if (type === 'court_truce') {
            this.game.courtRankSystem.applyCourtTruce(doer, targetClanId, gold);

            msg = `朝廷の仲裁により、${targetClanName}との和睦が成立しました！`;
            if (!isPlayerInvolved) aiMsg = `朝廷の仲裁により、${doerClanName}と${targetClanName}との和睦が成立しました。`;
            else logMsg = `${doerClanName}が朝廷に働きかけ${targetClanName}と和睦しました`;

            if (targetClanId === this.game.playerClanId) {
                msg = `朝廷の介入により、当家は${doerClanName}と和睦することになりました……`;
            }
        }
        
        if (!this._isDiplomacyOrderCurrent(order)) return;
        doer.isActionDone = true;
        this.showDiplomacyResult(doer.clan, isPlayerInvolved, msg, logMsg, aiMsg, null, [doer.clan, targetClanId]);
    }
    
    /**
     * 従属により指定した拠点を割譲する処理
     */
    applyCastleCessionData(castleId, subordinateClanId, dominantClanId) {
        const castleA = this.game.getCastle(castleId);
        if (!castleA) return;

        const myCastles = this.game.getClanCastles(subordinateClanId).filter(c => c.id !== castleId);
        if (myCastles.length === 0) return;

        const myLegionCastles = myCastles.filter(c => c.legionId === castleA.legionId);
        const daimyo = this.game.getClanDaimyo(subordinateClanId);
        const isDaimyoInA = (daimyo && daimyo.castleId === castleId);
        const commanderInA = this.game.bushos.find(b =>
            Number(b.castleId) === Number(castleId) &&
            b.isCommander &&
            Number(b.clan) === Number(subordinateClanId) &&
            Number(b.belongKunishuId || 0) === 0 &&
            window.BushoStatusRules.isActive(b)
        );

        let castleB = null;

        if (isDaimyoInA) {
            const directCastles = myCastles.filter(c => c.legionId === 0);
            if (directCastles.length > 0) {
                castleB = directCastles[0];
            } else {
                const noCommanderCastles = myCastles.filter(c => {
                    const lord = this.game.getBusho(c.castellanId);
                    return !(lord && lord.isCommander);
                });
                if (noCommanderCastles.length > 0) {
                    castleB = noCommanderCastles[0];
                } else {
                    castleB = myCastles[0];
                }
            }
        } else {
            // ★変更：城を譲り渡す際、居残る武将や物資の避難先を「大名居城」に最優先で固定します
            if (daimyo && daimyo.castleId) {
                castleB = this.game.getCastle(daimyo.castleId);
            }
            if (!castleB && myLegionCastles.length > 0) {
                castleB = myLegionCastles[0];
            } else if (!castleB) {
                const directCastles = myCastles.filter(c => c.legionId === 0);
                if (directCastles.length > 0) {
                    castleB = directCastles[0];
                } else {
                    castleB = myCastles[0];
                }
            }
        }

        if (!castleB) castleB = myCastles[0];

        const bushosInA = this.game.getCastleBushos(castleId).filter(b => b.clan === subordinateClanId && window.BushoStatusRules.isActive(b));
        const lordB = this.game.getBusho(castleB.castellanId);

        if (isDaimyoInA && castleB.legionId !== 0 && lordB && lordB.isCommander) {
            lordB.isCastellan = false;
            const targetLegionNo = Number(castleB.legionId);
            const legion = this.game.getLegionByClanNo(subordinateClanId, targetLegionNo);
            if (legion) this.game.castleManager.disbandLegion(legion.id);
        }

        let disbandedCommander = false;
        if (commanderInA && myLegionCastles.length === 0) {
            commanderInA.isCastellan = false;
            const targetLegionNo = Number(castleA.legionId);
            const legion = this.game.getLegionByClanNo(subordinateClanId, targetLegionNo);
            if (legion) this.game.castleManager.disbandLegion(legion.id);
            disbandedCommander = true;
        }

        bushosInA.forEach(b => {
            const wasCastellan = b.isCastellan;
            // 一旦全員の城主フラグを外します
            b.isCastellan = false;

            // 大名か、解散されなかった国主で、元々城主だった場合のみ
            if (wasCastellan && (b.isDaimyo || b.isCommander) && !disbandedCommander) {
                // 移動先Bの城主が国主で、自分が大名ではない場合は城主になれません
                if (lordB && lordB.isCommander && !b.isDaimyo) {
                    // 何もしない（Aでの城主身分は剥奪のまま）
                } else {
                    this.game.affiliationSystem.setCastellanRaw(castleB, b);
                }
            }

        });

        // 割譲に伴う退避は一つの命令であり、移動途中の仮城主を任命・履歴化しない。
        // 城主・国主の既存の処遇を確定した後、全員の配置を共通の一括移動窓口で反映する。
        // 旧城・移動先の最終城主と在城履歴は AffiliationSystem が一度だけ整合させる。
        this.game.affiliationSystem.moveCastleGroup(bushosInA, castleB.id);

        // 割譲時の兵士受入も、実際に収容できた人数だけを士気・訓練度へ反映する。
        // 上限超過で失われる兵士を重みに含めない（計算式はGameMathが正本）。
        const acceptedSoldiers = Math.min(castleA.soldiers,
            Math.max(0, GameConfig.Limits.CastleStock - castleB.soldiers));
        if (acceptedSoldiers > 0) {
            castleB.training = GameMath.weightedAverageFloor(castleB.training || 0, castleB.soldiers, castleA.training || 0, acceptedSoldiers);
            castleB.morale = GameMath.weightedAverageFloor(castleB.morale || 0, castleB.soldiers, castleA.morale || 0, acceptedSoldiers);
        }

        // ★追加：物資（金・兵糧・兵士・馬・鉄砲）を全て引越し先のお城に運びます！
        castleB.gold = Math.min(GameConfig.Limits.CastleStock, castleB.gold + castleA.gold);
        castleB.rice = Math.min(GameConfig.Limits.CastleStock, castleB.rice + castleA.rice);
        castleB.soldiers += acceptedSoldiers;
        castleB.horses = Math.min(GameConfig.Limits.CastleStock, (castleB.horses || 0) + (castleA.horses || 0));
        castleB.guns = Math.min(GameConfig.Limits.CastleStock, (castleB.guns || 0) + (castleA.guns || 0));

        // 運び終わったので、元の城（A）の物資はからっぽにします。
        castleA.gold = 0;
        castleA.rice = 0;
        castleA.soldiers = 0;
        castleA.horses = 0;
        castleA.guns = 0;

        if (castleA.soldiers < 1500) castleA.soldiers = 1500;
        if (castleA.rice < 2500) castleA.rice = 2500;
        if (castleA.defense < 200) castleA.defense = Math.min(200, castleA.maxDefense || 9999);
        if (castleA.peoplesLoyalty < 51) castleA.peoplesLoyalty = 51;
        // ★追加：割譲した城の訓練・士気が50未満の場合は50にします！
        if ((castleA.training || 0) < 50) castleA.training = 50;
        if ((castleA.morale || 0) < 50) castleA.morale = 50;

        this.game.castleManager.changeOwner(castleA, dominantClanId, true);
    }

    /**
     * 従属・支配の際の条件交渉を行う魔法です
     */
    negotiateSubordinationConditions(subordinateClanId, dominantClanId, onSuccess, onFailure, conversation = null) {
        const subClan = this.game.getClan(subordinateClanId);
        const domClan = this.game.getClan(dominantClanId);
        if (!subClan || !domClan) {
            if (onFailure) onFailure();
            return;
        }

        const isPlayer = (subordinateClanId === this.game.playerClanId);
        if (!isPlayer) {
            if (onSuccess) onSuccess('none', null);
            return;
        }

        const senderBusho = conversation && conversation.senderBusho ? conversation.senderBusho : this.game.getClanDaimyo(subordinateClanId);
        const receiverDaimyo = conversation && conversation.receiverDaimyo ? conversation.receiverDaimyo : this.game.getClanDaimyo(dominantClanId);
        const context = conversation && conversation.context ? conversation.context : null;
        const senderFace = senderBusho ? senderBusho.faceIcon : 'unknown_face.webp';
        const senderName = senderBusho ? senderBusho.fullName : subClan.name;
        const receiverFace = receiverDaimyo ? receiverDaimyo.faceIcon : 'unknown_face.webp';
        const receiverName = receiverDaimyo ? receiverDaimyo.fullName : domClan.name;

        let options = [];
        let availablePrincess = null;
        if (subClan.princessIds && subClan.princessIds.length > 0) {
            for (let pId of subClan.princessIds) {
                const p = this.game.getPrincess(pId);
                if (p && p.status === 'unmarried') {
                    availablePrincess = p;
                    break;
                }
            }
        }

        if (availablePrincess) {
            const domBushos = this.game.getClanBushos(dominantClanId).filter(b => window.BushoStatusRules.isActive(b) && !b.female);
            const domDaimyo = this.game.getClanDaimyo(dominantClanId);
            domBushos.sort((a, b) => {
                const getWeight = (target) => {
                    const isKinsman = domDaimyo && (target.id === domDaimyo.id || (Array.isArray(target.familyIds) && target.familyIds.includes(domDaimyo.id)) || (domDaimyo.familyIds && domDaimyo.familyIds.includes(target.id)));
                    const isUnmarried = (!target.wifeIds || target.wifeIds.length === 0);
                    if (isKinsman && isUnmarried) return 4;
                    if (isKinsman) return 3;
                    if (isUnmarried) return 2;
                    return 1;
                };
                const weightA = getWeight(a);
                const weightB = getWeight(b);
                if (weightA !== weightB) return weightB - weightA;
                return Math.abs(a.birthYear - availablePrincess.birthYear) - Math.abs(b.birthYear - availablePrincess.birthYear);
            });
            const targetBusho = domBushos.length > 0 ? domBushos[0] : null;
            if (targetBusho) {
                const option = { type: 'marriage', princess: availablePrincess, busho: targetBusho };
                if (this._isNegotiatedConditionCurrent(option.type, option, subordinateClanId, dominantClanId)) options.push(option);
            }
        }

        const daimyo = this.game.getClanDaimyo(subordinateClanId);
        if (daimyo) {
            const dFamily = Array.isArray(daimyo.familyIds) ? daimyo.familyIds : [];
            const kinsmen = this.game.getClanBushos(subordinateClanId).filter(b => {
                if (b.isDaimyo || !window.BushoStatusRules.isActive(b)) return false;
                const bFamily = Array.isArray(b.familyIds) ? b.familyIds : [];
                return bFamily.includes(daimyo.id) || dFamily.includes(b.id);
            });
            if (kinsmen.length > 0) {
                const option = { type: 'hostage', busho: kinsmen[0] };
                if (this._isNegotiatedConditionCurrent(option.type, option, subordinateClanId, dominantClanId)) options.push(option);
            }
        }

        const subCastles = this.game.getClanCastles(subordinateClanId);
        if (subCastles.length >= 2) {
            const domCastles = this.game.getClanCastles(dominantClanId);
            const targetCastle = subCastles.find(sc => {
                const castellan = this.game.getBusho(sc.castellanId);
                if (castellan && castellan.isDaimyo) return false;
                return domCastles.some(dc => MapGraphService.isAdjacent(sc, dc));
            });
            if (targetCastle) {
                const option = { type: 'castle', castle: targetCastle };
                if (this._isNegotiatedConditionCurrent(option.type, option, subordinateClanId, dominantClanId)) options.push(option);
            }
        }

        if (options.length === 0) {
            const noTerms = this._styleDiplomacyTextForSpeaker(
                `「されど、今ここで折り合える条件も見当たらぬ。此度は話を見送るほかあるまい」`,
                context && context.receiverSpeakerPosture ? context.receiverSpeakerPosture.key : 'normal'
            );
            this.game.ui.showDialog(noTerms, false, () => {
                if (onFailure) onFailure();
            }, null, { leftFace: receiverFace, leftName: receiverName });
            return;
        }

        const selectedOption = options[Math.floor(Math.random() * options.length)];
        let conditionText = '';
        if (selectedOption.type === 'marriage') {
            const targetIsSpeaker = receiverDaimyo && Number(selectedOption.busho.id) === Number(receiverDaimyo.id);
            const targetCallName = targetIsSpeaker ? '' : this.getCallName(selectedOption.busho, receiverDaimyo);
            conditionText = targetIsSpeaker
                ? `「従属の証として、貴家の${selectedOption.princess.name}を我がもとへ迎えたい。それを条件としよう」`
                : `「従属の証として、貴家の${selectedOption.princess.name}と${targetCallName}との縁組を願いたい。それを条件としよう」`;
        } else if (selectedOption.type === 'hostage') {
            const hostageCallName = this.getCallName(selectedOption.busho, receiverDaimyo);
            conditionText = `「従属の証として、${hostageCallName}を当家へ預けてもらいたい。それなら庇護を受け入れよう」`;
        } else if (selectedOption.type === 'castle') {
            conditionText = `「境目の${selectedOption.castle.name}を当家へ割譲してもらいたい。それを従属の条件としよう」`;
        }
        conditionText = this._styleDiplomacyTextForSpeaker(
            conditionText,
            context && context.receiverSpeakerPosture ? context.receiverSpeakerPosture.key : 'normal'
        );

        const acceptCondition = () => {
            const reply = this._styleDiplomacyTextForSpeaker(
                `「承知いたしました。その条件を受け、貴家の御庇護に従います」`,
                context && context.senderSpeakerPosture ? context.senderSpeakerPosture.key : 'normal'
            );
            this.game.ui.showDialog(reply, false, () => {
                if (onSuccess) onSuccess(selectedOption.type, selectedOption);
            }, null, { leftFace: senderFace, leftName: senderName });
        };

        const rejectCondition = () => {
            const reply = this._styleDiplomacyTextForSpeaker(
                `「……その条件まではお受けできませぬ。此度の願いは取り下げます」`,
                context && context.senderSpeakerPosture ? context.senderSpeakerPosture.key : 'normal'
            );
            this.game.ui.showDialog(reply, false, () => {
                if (onFailure) onFailure();
            }, null, { leftFace: senderFace, leftName: senderName });
        };

        this.game.ui.showDialog(conditionText, false, null, null, {
            leftFace: receiverFace,
            leftName: receiverName,
            choices: [
                { label: '条件を受ける', className: 'btn-primary', onClick: acceptCondition },
                { label: '断る', className: 'btn-secondary', onClick: rejectCondition }
            ]
        });
    }

    /**
     * 人質が送られた時のデータ書き換え魔法です
     */
    applyHostageData(hostageId, subordinateClanId, dominantClanId) {
        const hostage = this.game.getBusho(hostageId);
        if (!hostage) return;

        // 相手の大名（当主）がどこにいるか探します
        const dominantDaimyo = this.game.getClanDaimyo(dominantClanId);
        const targetCastleId = dominantDaimyo ? dominantDaimyo.castleId : null;

        if (!targetCastleId) return;

        // 元の大名家のIDを覚えておきます
        hostage.originalClanId = subordinateClanId;
        // 人質シールのフラグを立てます
        hostage.isHostage = true;

        // 人事部（お引越しセンター）にお願いして、相手大名の居城へお引越し＆所属変更させます
        // ※この時、相性計算を飛ばして忠誠度を強制的に100にします！
        this.game.affiliationSystem.joinClan(hostage, dominantClanId, targetCastleId, 100);

        // 人質リストに追加します（自分と相手、両方の外交データに同じように記録します）
        const relationA = this.getDiplomacyData(subordinateClanId, dominantClanId);
        if (relationA && relationA.hostageIds && !relationA.hostageIds.includes(hostageId)) {
            relationA.hostageIds.push(hostageId);
        }
        
        const relationB = this.getDiplomacyData(dominantClanId, subordinateClanId);
        if (relationB && relationB.hostageIds && !relationB.hostageIds.includes(hostageId)) {
            relationB.hostageIds.push(hostageId);
        }
    }

    /**
     * 婚姻が成立した時の、データ書き換え一斉処理です
     */
    _applyMarriageLinkData(princessId, targetBushoId, sourceClanId, targetClanId, { isMainWife = false, boostSentiment = true } = {}) {
        const sourceClan = this.game.getClan(sourceClanId);
        const princess = this.game.getPrincess(princessId);
        const targetBusho = this.game.getBusho(targetBushoId);
        if (!princess || !targetBusho || !sourceClan) return false;

        princess.currentClanId = targetClanId;
        princess.husbandId = targetBushoId;
        princess.status = 'married';
        princess.isDiplomaticMarriageActive = true;
        if (Number(princess.originalClanId || 0) <= 0) princess.originalClanId = sourceClanId;

        if (!Array.isArray(sourceClan.princessIds)) sourceClan.princessIds = [];
        sourceClan.princessIds = sourceClan.princessIds.filter(id => Number(id) !== Number(princessId));

        if (!Array.isArray(targetBusho.wifeIds)) targetBusho.wifeIds = [];
        if (!targetBusho.wifeIds.includes(princessId)) {
            if (isMainWife) targetBusho.wifeIds.unshift(princessId);
            else targetBusho.wifeIds.push(princessId);
        }

        FamilyLinker.rebuildAllFamilyIds(this.game.bushos, this.game.princesses);
        this.setMarriageRelation(sourceClanId, targetClanId, true);
        if (boostSentiment) this.applyMarriageSentimentBoost(sourceClanId, targetClanId);
        return true;
    }

    applyMarriageLinkData(princessId, targetBushoId, sourceClanId, targetClanId, options = {}) {
        return this._applyMarriageLinkData(princessId, targetBushoId, sourceClanId, targetClanId, options);
    }

    applyMarriageData(princessId, targetBushoId, targetClanId, isMainWife = false) {
        // 対外婚姻コマンドは現在プレイヤー側から行うため、実家はplayerClanIdを正本にする。
        // 婚姻成立は姻戚フラグと友好度だけを更新し、同盟・支配・従属などのstatusは上書きしない。
        return this.applyMarriageLinkData(
            princessId, targetBushoId, this.game.playerClanId, targetClanId,
            { isMainWife, boostSentiment: true }
        );
    }

    /**
     * 婚姻コマンドを実行する魔法です
     */
    async executeMarriage(doerId, targetCastleId, princessId, targetBushoId) {
        const doer = this.game.getBusho(doerId);
        const targetCastle = this.game.getCastle(targetCastleId);
        if (!doer || !targetCastle) return;
        const order = this._captureDiplomacyOrder(doer, targetCastle, 'marriage');
        if (!this._isDiplomacyOrderCurrent(order)) return;
        
        const targetClanId = targetCastle.ownerClan;
        const targetBusho = this.game.getBusho(targetBushoId);
        const princess = this.game.getPrincess(princessId);
        if (this.game.commandSystem && !this._isMarriageSelectionCurrent(order, princess, targetBusho)) return;

        const isSuccess = this.checkDiplomacySuccess(doerId, targetCastleId, 'marriage');
        
        if (doer.clan === this.game.playerClanId && targetClanId !== this.game.playerClanId) {
            const targetDaimyo = this.game.getClanDaimyo(targetClanId);
            // ★変更：会話処理に向けて、姫と対象武将のオブジェクトをパスします
            if (targetDaimyo) {
                await this.playDiplomacyConversation(doer, targetDaimyo, 'marriage', isSuccess, princess, targetBusho);
                if (!this._isMarriageSelectionCurrent(order, princess, targetBusho)) return;
            }
        }

        if (!this._isDiplomacyOrderCurrent(order)) return;
        this._completeOrdinaryMarriage(doer, targetClanId, princessId, targetBushoId, princess, targetBusho, isSuccess, true);
    }

    // AI同士は会話待ちを発生させず、その場で成立・不成立を確定する。
    executeAIMarriage(doerId, targetCastleId) {
        const doer = this.game.getBusho(doerId);
        const castle = this.game.getCastle(targetCastleId);
        if (!doer || !castle || doer.isActionDone || !window.BushoStatusRules.isActive(doer)) return false;
        const sourceCastle = this.game.getCastle(doer.castleId);
        if (!sourceCastle || Number(sourceCastle.ownerClan) !== Number(doer.clan)) return false;
        const order = this._captureDiplomacyOrder(doer, castle, 'marriage');
        if (!this._isDiplomacyOrderCurrent(order) || order.isPlayerOrder) return false;
        const ai = this.game.aiEngine;
        const pair = this.getAIMarriagePair(order.clanId, order.targetClanId,
            ai.getClanPrestige(order.clanId), ai.getClanPrestige(order.targetClanId));
        if (!pair || pair.targetCastle !== castle || !this._isMarriageSelectionCurrent(order, pair.princess, pair.groom)) return false;
        if (!(this.getDiplomacyProb(doerId, targetCastleId, 'marriage') > 0)) return false;
        const success = this.checkDiplomacySuccess(doerId, targetCastleId, 'marriage');
        this._completeOrdinaryMarriage(doer, order.targetClanId, pair.princess.id, pair.groom.id, pair.princess, pair.groom, success, false);
        return true;
    }

    _completeOrdinaryMarriage(doer, targetClanId, princessId, targetBushoId, princess, targetBusho, isSuccess, isPlayer) {
        const doerClan = this.game.getClan(doer.clan);
        const targetClan = this.game.getClan(targetClanId);
        this.calcDiplomacyExp(doer, 'marriage', isSuccess, true);
        if (isSuccess) {
            if (isPlayer) this.applyMarriageData(princessId, targetBushoId, targetClanId, true);
            else this.applyMarriageLinkData(princessId, targetBushoId, doer.clan, targetClanId, { isMainWife: true, boostSentiment: true });
            doer.isActionDone = true;
            doer.achievementTotal += Math.floor(doer.diplomacy * 0.2) + 20;
            this.game.factionSystem.updateRecognition(doer, 30);
            const msg = `${targetClan.name}と婚姻関係を結びました！\n${princess.name}は${targetBusho.name}の正室として迎えられました。`;
            const logMsg = `${doerClan.name}が${targetClan.name}と婚姻関係を結びました`;
            const aiMsg = `${doerClan.name}の${princess.name}が${targetClan.name}の${targetBusho.name}へ嫁ぎ、婚姻が成立しました。`;
            this.showDiplomacyResult(doer.clan, isPlayer, msg, isPlayer ? logMsg : '', isPlayer ? '' : aiMsg, null, [doer.clan, targetClanId]);
        } else {
            this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Alliance);
            doer.isActionDone = true;
            doer.achievementTotal += 5;
            this.game.factionSystem.updateRecognition(doer, 10);
            const msg = `${targetClan.name}との婚姻交渉に失敗しました……`;
            this._recordDiplomacyHistory(`【外交】${doerClan.name}と${targetClan.name}の婚姻交渉は成立しませんでした。`, [doer.clan, targetClanId]);
            this.showDiplomacyResult(doer.clan, isPlayer, msg, '', '', null, [doer.clan, targetClanId]);
        }
    }

    /**
     * 臣従願を実行して、相手の大名家に乗り換える魔法です！
     */
    async executeVassalage(doerId, targetCastleId) {
        const targetCastle = this.game.getCastle(targetCastleId);
        const doer = this.game.getBusho(doerId);
        if (!targetCastle || !doer) return;
        const order = this._captureDiplomacyOrder(doer, targetCastle, 'vassalage');
        if (!this._isDiplomacyOrderCurrent(order)) return;
        
        const targetClanId = targetCastle.ownerClan;
        const myClanId = this.game.playerClanId;
        
        const targetClan = this.game.getClan(targetClanId);

        if (doer && doer.clan === this.game.playerClanId && targetClanId !== this.game.playerClanId) {
            const targetDaimyo = this.game.getClanDaimyo(targetClanId);
            if (targetDaimyo) await this.playDiplomacyConversation(doer, targetDaimyo, 'vassalage', true);
        }
        
        if (!this._isDiplomacyOrderCurrent(order)) return;

        // 城・軍団・武将・姫の一括移管を所属Systemへ委譲。
        // 一人ずつ派閥や仮城主を確定せず、旧家と新家の最終名簿で再編する。
        this.game.affiliationSystem.absorbClan(myClanId, targetClanId);

        // 外交担当者に行動完了のシールを貼ります
        if (doer) doer.isActionDone = true;
        
        this._recordDiplomacyHistory(`【臣従】${this.game.getClan(myClanId)?.name || '当家'}が${targetClan.name}に臣従しました。`, [myClanId, targetClanId]);

        // 4. プレイヤーの操作担当を、新しい大名家に切り替えます！
        this.game.playerClanId = targetClanId;
        
        const msg = `当家は${targetClan.name}に臣従しました。これより${targetClan.name}として天下統一を目指します！`;
        
        // ★臣従の場合は、自分の操作担当(playerClanId)が相手の大名家(targetClanId)に切り替わっているので注意！
        // 画面を更新させるために、実行者として targetClanId を渡します。
        this.showDiplomacyResult(targetClanId, true, msg);
    }
    
    // AI→プレイヤー外交の結果画面後に旧ターンのcallbackを残さない。
    // 完了通知はTurnManagerのturn-flow世代へ結び、ロード／タイトル復帰／別ターンへ進んだ後は実行しません。
    _scheduleProposalCompletion(onComplete, delay = 100) {
        if (typeof onComplete !== 'function') return null;
        const game = this.game;
        const turnManager = game && game.turnManager;
        const expectedIndex = Number(game && game.currentIndex);
        const expectedCastle = game && game.turnQueue && Number.isInteger(expectedIndex)
            ? game.turnQueue[expectedIndex] || null
            : null;

        // GameManagerではTurnManagerが常設される。専門部署が欠ける異常状態では、
        // UI都合の生timerへ退避せず完了callbackを安全側で破棄する。
        if (!turnManager || typeof turnManager.scheduleTurnFlowContinuation !== 'function') return null;
        return turnManager.scheduleTurnFlowContinuation(onComplete, delay, {
            expectedIndex: Number.isInteger(expectedIndex) ? expectedIndex : null,
            expectedCastle
        });
    }

    /**
     * AIからプレイヤーへの外交提案を受ける処理です
     */
    proposeDiplomacyToPlayer(doer, targetClanId, type, gold, onComplete, score = 0) {
        const doerClan = this.game.getClan(doer.clan);

        // AI親善の金は会話表示時に先払いしない。失効・拒否時には未成立の取引を残さず、
        // 承諾確定の共通寿命判定を通過した時だけ双方の金を更新する。
        const targetClan = this.game.getClan(targetClanId);
        const myDaimyo = this.game.getClanDaimyo(targetClanId);
        const enemyDaimyo = this.game.getClanDaimyo(doer.clan);
        
        // プレイヤー本拠の正本を利用する。拠点一覧の先頭とは限らない。
        let myCastle = this.game.getDaimyoHomeCastle?.(targetClanId) || null;
        if (!myCastle && myDaimyo) myCastle = this.game.getCastle(myDaimyo.castleId);
        if (!myCastle) myCastle = this.game.getClanCastles(targetClanId)[0];
        const proposalOrder = myCastle ? this._captureDiplomacyOrder(doer, myCastle, type) : null;
        const isProposalCurrent = () => this._isDiplomacyOrderCurrent(proposalOrder);
        const nav = myCastle ? this.game.getNavigatorInfo(myCastle) : { faceIcon: 'unknown_face.webp', name: '小姓' };

        const isEnemy = this.game.getRelation(targetClanId, doer.clan)?.status === '敵対';
        const isDaimyoSelf = (doer.isDaimyo);
        const enemyDaimyoRef = this._getThirdPartyDaimyoReference(
            enemyDaimyo,
            doerClan.name,
            myDaimyo,
            { hostile: isEnemy }
        );

        const myCallName = this.getCallName(myDaimyo, doer);
        const enemyCallName = this.getCallName(doer, myDaimyo);
        const greeting = this.buildDiplomacyGreeting(doer, myDaimyo);
        const conversationContext = greeting.context;

        let introMsg = "";
        if (isDaimyoSelf) {
            if (isEnemy) {
                introMsg = type === 'truce'
                    ? `「殿、${enemyDaimyoRef}が、和睦の件で面会を求めております。お会いになりますか？」`
                    : `「殿、${enemyDaimyoRef}が面会を求めております。お会いになりますか？」`;
            } else {
                introMsg = `「殿、${enemyDaimyoRef}がお見えになっております。お会いになりますか？」`;
            }
        } else if (conversationContext && conversationContext.envoySpecial && conversationContext.envoySpecial.level >= 2) {
            introMsg = `「殿、${doerClan.name}より${enemyCallName}が使者として参っております。お会いになりますか？」`;
        } else {
            introMsg = `「殿、${doerClan.name}から使者が参っております。お会いになられますか？」`;
        }

        const myDaimyoFace = myDaimyo ? myDaimyo.faceIcon : 'unknown_face.webp';
        const myDaimyoNameStr = myDaimyo ? myDaimyo.fullName : '当主';
        const doerNameStr = doer.fullName;

        const msgs = this.getDiplomacyMessages(
            type, isDaimyoSelf, doerClan.name, targetClan.name,
            enemyCallName, myCallName, '姫', '貴家', conversationContext
        );

        const currentProposalRelation = this.getRelation(doer.clan, targetClanId);
        const isVassalAllianceUpgrade = type === 'alliance'
            && currentProposalRelation
            && currentProposalRelation.status === window.GameConstants.DiplomacyStatus.SUBORDINATE;
        if (isVassalAllianceUpgrade) {
            // 高義理の従属家による平和的な主従解消は、プレイヤー発と同じ共通会話を使う。
            Object.assign(msgs, this._getVassalAllianceUpgradeMessages(conversationContext));
        }

        // ★修正：使者が来た瞬間はBGMを変えず、代わりに「使者が来ました！」というお知らせのSEを鳴らします！
        if (window.playEventSoundAndBlock) window.playEventSoundAndBlock();

        const doReject = () => {
            if (!isProposalCurrent()) return;
            this.calcDiplomacyExp(doer, type, false, true);
            const rejectNames = { goodwill: '親善', alliance: '同盟', dominate: '従属要求', truce: '和睦' };
            const rejectHistory = isVassalAllianceUpgrade
                ? `【外交】${targetClan.name}は${doerClan.name}からの主従解消・同盟移行の申し出を認めませんでした。`
                : `【外交】${targetClan.name}は${doerClan.name}からの${rejectNames[type] || '提案'}を拒否しました。`;
            this._recordDiplomacyHistory(rejectHistory, [doer.clan, targetClanId]);

            if (type === 'goodwill') {
                // 未成立の会話では引落しを行わないため、拒否側の返金も不要。
                this.game.ui.showResultModal(`親善の品を突き返しました。`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            } else if (type === 'alliance') {
                this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Alliance);
                this.game.ui.showResultModal(isVassalAllianceUpgrade ? `主従関係の解消と同盟への移行を見送りました。` : `同盟の提案を拒否しました。`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            } else if (type === 'dominate') {
                this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Dominate);
                this.game.ui.showResultModal(`従属の要求を断固として拒否しました！`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            } else if (type === 'truce') {
                this.updateSentiment(doer.clan, targetClanId, window.MainParams.Diplomacy.FailureSentiment.Alliance);
                this.game.ui.showResultModal(`和睦の打診を拒否しました。`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            }
        };

        const rejectAction = () => {
            if (!isProposalCurrent()) return;
            let msg1 = msgs.rejectMsg;
            let msg2 = msgs.replyRejectMsg;

            this.game.ui.showDialog(msg1, false, () => {
                this.game.ui.showDialog(msg2, false, doReject, null, {
                    leftFace: doer.faceIcon, leftName: doerNameStr
                });
            }, null, {
                leftFace: myDaimyoFace, leftName: myDaimyoNameStr
            });
        };

        const doAccept = () => {
            if (!isProposalCurrent()) return;
            if (type === 'goodwill') {
                // AI外交計画で金額を決めた後も、会話中に保有金や所属拠点が変わり得る。
                // 贈答金は了承時に一度だけ確定し、不足時に受取側へ金を生成しない。
                const doerCastle = this.game.getCastle(doer.castleId);
                // 使者との面会先に選んだプレイヤー大名の居城をそのまま受領先とする。
                // 拠点一覧の先頭を再検索すると、複数拠点を持つ家で別拠点へ入金される。
                const giftGold = Number(gold);
                if (!doerCastle || Number(doerCastle.ownerClan) !== Number(doer.clan)
                    || !myCastle || Number(myCastle.ownerClan) !== Number(targetClanId)
                    || !Number.isFinite(giftGold) || giftGold < 0
                    || Number(doerCastle.gold) < giftGold) {
                    this.game.ui.showResultModal('親善の金を用意できなくなったため、贈答は成立しませんでした。', () => {
                        this._scheduleProposalCompletion(onComplete, 100);
                    });
                    return;
                }
                doerCastle.gold -= giftGold;
                myCastle.gold = Math.min(GameConfig.Limits.CastleStock, myCastle.gold + giftGold);
            }
            this.calcDiplomacyExp(doer, type, true, true);

            if (type === 'goodwill') {
                const increase = this.calcGoodwillIncrease(gold, doer);
                this.updateSentiment(doer.clan, targetClanId, increase);
                this.game.ui.log(`【外交】${targetClan.name}は${doerClan.name}からの親善を受け入れました。`, { clanIds: [doer.clan, targetClanId], category: 'diplomacy', inferCurrentTurn: false });
                this.game.ui.showResultModal(`${doerClan.name}との関係が改善しました！`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            } else if (type === 'alliance') {
                this.applyAllianceData(doer.clan, targetClanId);
                
                const allianceLog = isVassalAllianceUpgrade
                    ? `【外交】${targetClan.name}は${doerClan.name}との主従関係を解き、同盟を結びました。`
                    : `【外交】${targetClan.name}は${doerClan.name}と同盟を結びました。`;
                this.game.ui.log(allianceLog, { clanIds: [doer.clan, targetClanId], category: 'diplomacy', inferCurrentTurn: false });
                this.game.ui.showResultModal(isVassalAllianceUpgrade ? `${doerClan.name}との主従関係を解き、同盟を結びました！` : `${doerClan.name}と同盟を結びました！`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            } else if (type === 'dominate') {
                this.applyDominationData(doer.clan, targetClanId);

                this.game.ui.log(`【外交】${targetClan.name}は${doerClan.name}に従属しました。`, { clanIds: [doer.clan, targetClanId], category: 'diplomacy', inferCurrentTurn: false });
                this.game.ui.showResultModal(`${doerClan.name}に従属しました……`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            } else if (type === 'truce') {
                this.applyTruceData(doer.clan, targetClanId);

                this.game.ui.log(`【外交】${targetClan.name}は${doerClan.name}と和睦しました。`, { clanIds: [doer.clan, targetClanId], category: 'diplomacy', inferCurrentTurn: false });
                this.game.ui.showResultModal(`${doerClan.name}と和睦しました。`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            }
        };

        const acceptAction = () => {
            if (!isProposalCurrent()) return;
            let msg1 = msgs.acceptMsg;
            let msg2 = msgs.replyAcceptMsg;

            if (msg1 && msg2) {
                this.game.ui.showDialog(msg1, false, () => {
                    this.game.ui.showDialog(msg2, false, doAccept, null, {
                        leftFace: doer.faceIcon, leftName: doerNameStr
                    });
                }, null, {
                    leftFace: myDaimyoFace, leftName: myDaimyoNameStr
                });
            } else {
                doAccept();
            }
        };

        // 和睦条件を詰める時も、別の事務的な確認画面へ飛ばさず使者との会話を続ける。
        const negotiateAction = () => {
            if (!isProposalCurrent()) return;
            const requiredScore = 60;
            const penalty = 30;

            const finishBreakdown = () => {
                if (!isProposalCurrent()) return;
                const reply = this._styleDiplomacyTextForSpeaker(
                    `「左様にござるか。ならば此度の話はここまでにいたしましょう」`,
                    conversationContext && conversationContext.senderSpeakerPosture ? conversationContext.senderSpeakerPosture.key : 'normal'
                );
                this.game.ui.showDialog(reply, false, doReject, null, {
                    leftFace: doer.faceIcon,
                    leftName: doerNameStr
                });
            };

            const offerUnconditionalFallback = (message) => {
                if (!isProposalCurrent()) return;
                this.game.ui.showDialog(message, false, null, null, {
                    leftFace: doer.faceIcon,
                    leftName: doerNameStr,
                    choices: [
                        { label: '無条件で和睦', className: 'btn-primary', onClick: acceptAction },
                        { label: '交渉を打ち切る', className: 'btn-secondary', onClick: finishBreakdown }
                    ]
                });
            };

            if (score - penalty < requiredScore) {
                const noConcessionRaw = isDaimyoSelf
                    ? `「和睦は望むが、そこまで譲るつもりはない。無条件で矛を収められぬなら、此度は持ち帰ろう」`
                    : `「和睦は願っておりますが、そこまでの譲歩は申しつかっておりませぬ。無条件でなければ、此度は持ち帰ります」`;
                const noConcession = this._styleDiplomacyTextForSpeaker(
                    noConcessionRaw,
                    conversationContext && conversationContext.senderSpeakerPosture ? conversationContext.senderSpeakerPosture.key : 'normal'
                );
                offerUnconditionalFallback(noConcession);
                return;
            }

            const options = this._buildTruceConditionOptions(doer.clan, targetClanId, { aiVsAi: false });
            const selectedOption = this._selectTruceConditionOption(options, doer.clan, targetClanId, score);
            if (!selectedOption) {
                const noTermsRaw = isDaimyoSelf
                    ? `「条件を求める考えは分かった。だが今は差し出せるものがない。無条件の和睦を考えてもらいたい」`
                    : `「条件を求められるのはもっとも。されど今は差し出せるものがござらぬ。無条件の和睦をお考え願いたい」`;
                const noTerms = this._styleDiplomacyTextForSpeaker(
                    noTermsRaw,
                    conversationContext && conversationContext.senderSpeakerPosture ? conversationContext.senderSpeakerPosture.key : 'normal'
                );
                offerUnconditionalFallback(noTerms);
                return;
            }

            const onConditionAccept = () => {
                if (!isProposalCurrent()) return;
                if (!this._isNegotiatedConditionCurrent(selectedOption.type, selectedOption, doer.clan, targetClanId)) {
                    this.game.ui.showResultModal('交渉中に提示条件を履行できなくなったため、和睦は成立しませんでした。', () => {
                        this._scheduleProposalCompletion(onComplete, 100);
                    });
                    return;
                }
                this.applyTruceData(doer.clan, targetClanId);

                const conditionMsg = this._applyNegotiatedConditionData(
                    selectedOption.type, selectedOption, doer.clan, targetClanId
                );
                this.calcDiplomacyExp(doer, type, true, true);
                const historyText = this._formatAgreementHistory(
                    `【外交】${targetClan.name}は${doerClan.name}と条件付きで和睦しました。`,
                    conditionMsg
                );
                this.game.ui.log(historyText, { clanIds: [doer.clan, targetClanId], category: 'diplomacy', inferCurrentTurn: false });
                this.game.ui.showResultModal(`${doerClan.name}と和睦しました。${conditionMsg}`, () => {
                    this._scheduleProposalCompletion(onComplete, 100);
                });
            };

            const onConditionReject = () => {
                if (!isProposalCurrent()) return;
                const conditionRejectRaw = isDaimyoSelf
                    ? `「その条件でも叶わぬか……。残念だが、此度は兵を収めるには至らぬようだ」`
                    : `「その条件でも叶いませぬか……。残念ながら、此度は兵を収めるには至らぬようにござる」`;
                const reply = this._styleDiplomacyTextForSpeaker(
                    conditionRejectRaw,
                    conversationContext && conversationContext.senderSpeakerPosture ? conversationContext.senderSpeakerPosture.key : 'normal'
                );
                this.game.ui.showDialog(reply, false, doReject, null, {
                    leftFace: doer.faceIcon,
                    leftName: doerNameStr
                });
            };

            const conditionText = this._getTruceConditionOfferText(selectedOption, conversationContext, doer);
            this.game.ui.showDialog(conditionText, false, null, null, {
                leftFace: doer.faceIcon,
                leftName: doerNameStr,
                choices: [
                    { label: 'その条件で和睦', className: 'btn-primary', onClick: onConditionAccept },
                    { label: '断る', className: 'btn-secondary', onClick: onConditionReject }
                ]
            });
        };

        this.game.ui.showDialog(introMsg, true,
            () => {
                if (!isProposalCurrent()) return;
                // ★「面会する」を選んで本格的に会話劇が始まる瞬間に、外交用のBGMに変更します！
                if (window.AudioManager) {
                    window.AudioManager.memorizeCurrentBgm();
                    window.AudioManager.playBGM('SC_ex_Scene3_Odyssey.ogg');
                }

                const greetMsg1 = greeting.greetMsg1;
                const greetMsg2 = greeting.greetMsg2;

                this.game.ui.showDialog(greetMsg1, false, () => {
                    if (!isProposalCurrent()) return;
                    this.game.ui.showDialog(greetMsg2, false, () => {
                        if (!isProposalCurrent()) return;
                        let demandMsg = msgs.demandMsg;
                        let confirmMsg = "";
                        let okText = "";
                        let cancelText = "";
                        
                        if (type === 'goodwill') {
                            confirmMsg = `「${doerClan.name}からの親善の品をお受け取りになられますか？\n（手土産金：${gold}）」`;
                            okText = '受け取る';
                            cancelText = '突き返す';
                        } else if (type === 'alliance') {
                            if (isVassalAllianceUpgrade) {
                                confirmMsg = `「殿、${doerClan.name}は主従の約を解き、同盟へ改めたいとの申し出です。お認めになりますか？」`;
                                okText = '盟友として認める';
                                cancelText = '今は認めない';
                            } else {
                                confirmMsg = `「${doerClan.name}との同盟を承諾なされますか？」`;
                                okText = '同盟する';
                                cancelText = '断る';
                            }
                        } else if (type === 'dominate') {
                            confirmMsg = `「殿……${doerClan.name}に従属なされますか？」`;
                            okText = '従属する';
                            cancelText = '断る';
                        } else if (type === 'truce') {
                            confirmMsg = `「${doerClan.name}との和睦をお受けなされますか？」`;
                        }

                        const showDecision = () => {
                            if (!isProposalCurrent()) return;
                            if (type === 'truce') {
                                this.game.ui.showDialog(confirmMsg, false, null, null, {
                                    leftFace: nav.faceIcon, leftName: nav.name,
                                    choices: [
                                        { label: '和睦する', className: 'btn-primary', onClick: acceptAction },
                                        { label: '条件を示させる', className: 'btn-danger', onClick: negotiateAction },
                                        { label: '断る', className: 'btn-secondary', onClick: rejectAction }
                                    ]
                                });
                            } else {
                                this.game.ui.showDialog(confirmMsg, true,
                                    acceptAction,
                                    rejectAction,
                                    {
                                        leftFace: nav.faceIcon, leftName: nav.name,
                                        okText: okText, okClass: 'btn-primary',
                                        cancelText: cancelText, cancelClass: 'btn-danger'
                                    }
                                );
                            }
                        };
                        const showRemainingDemand = () => {
                            if (!isProposalCurrent()) return;
                            if (msgs.demandMsg2) {
                                this.game.ui.showDialog(msgs.demandMsg2, false, showDecision, null, {
                                    leftFace: doer.faceIcon, leftName: doerNameStr
                                });
                                return;
                            }
                            showDecision();
                        };

                        this.game.ui.showDialog(demandMsg, false,
                            showRemainingDemand,
                            null,
                            {
                                leftFace: doer.faceIcon, leftName: doerNameStr
                            }
                        );
                    }, null, {
                        leftFace: myDaimyoFace, leftName: myDaimyoNameStr
                    });
                }, null, {
                    leftFace: doer.faceIcon, leftName: doerNameStr
                });
            },
            () => {
                doReject();
            },
            {
                leftFace: nav.faceIcon, leftName: nav.name,
                okText: '面会する', okClass: 'btn-primary',
                cancelText: isVassalAllianceUpgrade ? '面会を見送る' : '追い返す', cancelClass: 'btn-secondary'
            }
        );
    }
    
    /**
     * AI和睦で「現在の前線相手」だけを扱うための共通判定。
     * 親善・同盟などは二段先の外交候補も許すが、和睦は実際に領地が接している敵対勢力に限定する。
     */
    /** 直接隣接する他家IDを、領地・隣接データの元の走査順で取得する唯一の窓口。 */
    getDirectNeighborClanIds(clanId) {
        const ownCastles = this.game.getClanCastles ? this.game.getClanCastles(clanId) : [];
        const result = new Set();
        ownCastles.forEach(castle => {
            const adjacentIds = Array.isArray(castle.adjacentCastleIds) ? castle.adjacentCastleIds : [];
            adjacentIds.forEach(adjId => {
                const adjacent = this.game.getCastle ? this.game.getCastle(adjId) : null;
                const ownerClan = adjacent ? Number(adjacent.ownerClan || 0) : 0;
                if (ownerClan > 0 && ownerClan !== Number(clanId)) result.add(ownerClan);
            });
        });
        return [...result];
    }

    areClansDirectlyAdjacent(clanAId, clanBId, directNeighborClanIds = null) {
        const targetId = Number(clanBId);
        if (targetId <= 0 || Number(clanAId) === targetId) return false;
        // 同一判定内で既に収集した一覧があれば再走査せず使う。
        // 単独呼出では従来どおり現在の隣接関係を取得する。
        const neighbors = Array.isArray(directNeighborClanIds)
            ? directNeighborClanIds : this.getDirectNeighborClanIds(clanAId);
        return neighbors.some(id => Number(id) === targetId);
    }

    canAttemptAITruce(clanId, targetClanId, directNeighborClanIds = null) {
        const clan = this.game.getClan(clanId);
        const target = this.game.getClan(targetClanId);
        if (!clan || !target || clan.isDestroyed || target.isDestroyed) return false;
        const rel = this.getRelation(clanId, targetClanId);
        if (!rel || rel.status !== window.GameConstants.DiplomacyStatus.HOSTILE) return false;
        return this.areClansDirectlyAdjacent(clanId, targetClanId, directNeighborClanIds);
    }

    _getAITrucePressureScore(clanId, opponentClanId) {
        const myPower = Math.max(1, Number(this.game.getClanTotalSoldiers(clanId) || 1));
        const opponentPower = Math.max(1, Number(this.game.getClanTotalSoldiers(opponentClanId) || 1));
        const directEnemyIds = this.getDirectNeighborClanIds(clanId).filter(id => {
            const rel = this.getRelation(clanId, id);
            return rel && rel.status === window.GameConstants.DiplomacyStatus.HOSTILE;
        });

        let totalEnemyCount = 0;
        this.game.clans.forEach(c => {
            if (Number(c.id) <= 0 || Number(c.id) === Number(clanId) || c.isDestroyed) return;
            const rel = this.getRelation(clanId, c.id);
            if (rel && rel.status === window.GameConstants.DiplomacyStatus.HOSTILE) totalEnemyCount++;
        });

        const powerPressure = Math.min(45, (opponentPower / myPower) * 15);
        const directFrontPressure = directEnemyIds.length * 22;
        const extraWarPressure = Math.min(12, Math.max(0, totalEnemyCount - directEnemyIds.length) * 4);
        const castleCount = this.game.getClanCastles ? this.game.getClanCastles(clanId).length : 0;
        const survivalPressure = castleCount > 0 && castleCount <= 2 ? 10 : 0;
        return Math.max(0, Math.min(120, directFrontPressure + powerPressure + extraWarPressure + survivalPressure));
    }

    _getAITruceConditionAcceptanceProb(requestClanId, targetClanId, option) {
        if (!option) return 0;
        const pressure = this._getAITrucePressureScore(requestClanId, targetClanId);
        const requestPower = Math.max(1, Number(this.game.getClanTotalSoldiers(requestClanId) || 1));
        const targetPower = Math.max(1, Number(this.game.getClanTotalSoldiers(targetClanId) || 1));
        const ratio = requestPower / targetPower;
        const costPenalty = option.type === 'castle' ? 44 : (option.type === 'hostage' ? 24 : 8);

        let acceptProb = 18 + (pressure * 0.72) - costPenalty;
        if (ratio < 0.65) acceptProb += 10;
        else if (ratio > 1.5) acceptProb -= 12;

        if (option.type === 'marriage') acceptProb += 5;
        if (option.type === 'castle') {
            const castleCount = this.game.getClanCastles ? this.game.getClanCastles(requestClanId).length : 0;
            if (castleCount <= 2) acceptProb -= 20;
            else if (castleCount === 3) acceptProb -= 8;
        }

        return Math.max(5, Math.min(90, Math.round(acceptProb)));
    }

    _checkAITruceConditionAcceptance(requestClanId, targetClanId, option) {
        const prob = this._getAITruceConditionAcceptanceProb(requestClanId, targetClanId, option);
        return (Math.random() * 100) < prob;
    }

    getVassalIndependenceDisposition(subordinateClanId, dominantClanId, subordinatePower = null, dominantPower = null, frontier = null) {
        const rel = this.getRelation(subordinateClanId, dominantClanId);
        if (!rel || rel.status !== window.GameConstants.DiplomacyStatus.SUBORDINATE || rel.isEvent) {
            return { desire: 0, peacefulPreference: 100, wantsIndependence: false, prefersPeaceful: true };
        }

        const cfg = window.AIParams.AI.VassalIndependence;
        const daimyo = this.game.getClanDaimyo(subordinateClanId);
        const ambitionRaw = daimyo && daimyo.ambition !== undefined ? daimyo.ambition : 50;
        const dutyRaw = daimyo && daimyo.duty !== undefined ? daimyo.duty : 50;
        const ambition = Math.max(0, Math.min(100, Number(ambitionRaw)));
        const duty = Math.max(0, Math.min(100, Number(dutyRaw)));
        const subPower = Math.max(1, Number(subordinatePower !== null ? subordinatePower : this.game.getClanTotalSoldiers(subordinateClanId)) || 1);
        const bossPower = Math.max(1, Number(dominantPower !== null ? dominantPower : this.game.getClanTotalSoldiers(dominantClanId)) || 1);
        const powerRatio = subPower / bossPower;
        const parityBonus = (Math.min(1.5, powerRatio) / 1.5) * cfg.PowerParityWeight;
        const lowSentimentBonus = Math.max(0, 70 - Number(rel.sentiment || 0)) * cfg.LowSentimentWeight;
        const monthsBonus = Math.min(cfg.MonthsMaxBonus, (Number(rel.subordinateMonths || 0) / 24) * cfg.MonthsMaxBonus);

        const desire = Math.max(0, Math.min(100,
            ambition * cfg.AmbitionWeight
            + parityBonus
            + lowSentimentBonus
            + monthsBonus
            - duty * cfg.DutyRestraintWeight
            + this.getAIBreakAffinityBonus(subordinateClanId, dominantClanId)
            + this.getAIExpansionBonus(subordinateClanId, dominantClanId, frontier || this.getAIExpansionFrontier(subordinateClanId))
            - this.getAIVassalageRestraint(subordinateClanId, dominantClanId, rel)
        ));

        let peacefulPreference = duty * cfg.PeacefulDutyWeight
            + Number(rel.sentiment || 0) * cfg.PeacefulSentimentWeight
            + (100 - ambition) * cfg.PeacefulLowAmbitionWeight;
        if (rel.isMarriage) peacefulPreference += cfg.PeacefulMarriageBonus;
        peacefulPreference = Math.max(0, Math.min(100, peacefulPreference));

        return {
            desire,
            peacefulPreference,
            ambition,
            duty,
            powerRatio,
            wantsIndependence: desire >= cfg.DesireThreshold,
            prefersPeaceful: peacefulPreference >= cfg.PeacefulRouteThreshold
        };
    }

    /**
     * AIが特定の相手に対して、どの外交コマンドを実行するか判定して返す魔法です
     */
     
    determineAIDiplomacyAction(myClanId, targetClanId, myPower, targetClanTotal, perceivedTargetTotal, myDaimyoDuty, smartness, isStrategicPartner, allyCount, expansionFrontier = null, decisionContext = null) {
        const rel = this.getRelation(myClanId, targetClanId);

        // ★追加：相手の大名から「宿敵」として恨まれている場合、交渉しても失敗しやすいので外交対象から外します！
        // （無駄な資金や行動回数を消費しないようにする賢いAIの魔法です）
        const myDaimyo = this.game.getClanDaimyo(myClanId); // ★高速化：索引を使って一瞬で見つけます
        const targetDaimyo = this.game.getClanDaimyo(targetClanId); // ★高速化：索引を使って一瞬で見つけます
        if (myDaimyo && targetDaimyo && targetDaimyo.nemesisIds && targetDaimyo.nemesisIds.includes(myDaimyo.id)) {
            return { action: 'none', gold: 0 };
        }

        // 従属家が対等化を望む場合、義理が高いほどいきなり主家へ刃を向けず、
        // まず親善を重ねてから「従属→同盟」への平和的な格上げを申し入れる。
        if (rel && rel.status === window.GameConstants.DiplomacyStatus.SUBORDINATE && !rel.isEvent) {
            const disposition = this.getVassalIndependenceDisposition(myClanId, targetClanId, myPower, targetClanTotal, expansionFrontier);
            if (disposition.wantsIndependence && disposition.prefersPeaceful) {
                const cfg = window.AIParams.AI.VassalIndependence;
                const excessDesire = Math.max(0, disposition.desire - cfg.DesireThreshold);
                const actionChance = Math.min(0.85,
                    (cfg.PeacefulActionBaseChance + excessDesire * cfg.PeacefulActionDesireScale)
                    * (0.5 + disposition.peacefulPreference / 200)
                );
                if (Math.random() < actionChance) {
                    const allianceThreshold = window.AIParams.AI.AllianceThreshold;
                    if (Number(rel.sentiment || 0) < allianceThreshold) {
                        return { action: 'goodwill', gold: 300, reason: 'vassal_peaceful_upgrade' };
                    }
                    return { action: 'alliance', gold: 0, reason: 'vassal_peaceful_upgrade' };
                }
            }
        }
        
        // 同盟・主従の既存件数による提案率補正は一度だけ計算する。
        // 既存主従の平和的対等化は新規の外交関係を増やさない別動機なので対象外。
        const sendProbModifier = allyCount >= 2 ? Math.max(0.1, 1.0 - (allyCount - 1) * 0.2) : 1;

        // AI和睦は現在の前線相手だけを対象にする。
        // 二段先まで広げた一般外交候補から、領地が接していない敵対勢力へ和睦を打診しない。
        // 前線敵の数と和睦資格は、同じ瞬間の直接隣接一覧で判断する。
        // canAttemptAITruceの独立呼出では従来どおり最新の一覧を得る。
        // 月次候補比較の短命文脈にだけ保持する。拡張前線とは隣接の定義が異なる。
        // 宿敵等の早期除外では収集せず、単独照会は従来どおり最新値を読む。
        const directNeighborClanIds = decisionContext
            ? (decisionContext.directNeighborClanIds ??= this.getDirectNeighborClanIds(myClanId))
            : this.getDirectNeighborClanIds(myClanId);
        const directEnemyIds = directNeighborClanIds.filter(cId => {
            const clan = this.game.getClan(cId);
            if (!clan || clan.isDestroyed) return false;
            const r = this.getRelation(myClanId, cId);
            return r && r.status === window.GameConstants.DiplomacyStatus.HOSTILE;
        });
        const enemyCount = directEnemyIds.length;
        const canAttemptTruce = this.canAttemptAITruce(myClanId, targetClanId, directNeighborClanIds);

        const myClan = this.game.getClan(myClanId);
        const courtTrust = myClan ? (myClan.courtTrust || 0) : 0;

        if (canAttemptTruce && enemyCount >= 2) {
            let isAttackTarget = false;
            if (this.game.aiOperationManager && this.game.aiOperationManager.operations[myClanId]) {
                const ops = this.game.aiOperationManager.operations[myClanId];
                for (const legId in ops) {
                    const op = ops[legId];
                    if (op.type === '攻撃' && op.attackTargets) {
                        if (op.attackTargets.some(t => {
                            const tCastle = this.game.getCastle(t.targetId);
                            return tCastle && tCastle.ownerClan === targetClanId;
                        })) {
                            isAttackTarget = true;
                            break;
                        }
                    }
                }
            }
            if (!isAttackTarget) {
                const truceProb = Math.min(1, (enemyCount - 1) * 0.2) * sendProbModifier
                    * this.getAIClosingFrontMultiplier(myClanId, targetClanId, expansionFrontier, 'truce');
                if (Math.random() < truceProb) {
                    if (courtTrust >= 500) {
                        return { action: 'court_truce', gold: 2000 };
                    } else {
                        // 申し込む動機・条件の重さ・条件受諾を同じ前線圧力で評価する。
                        // 別々の式では、二正面で拮抗する相手との和睦が候補に上がらず、
                        // 本来選ばれるはずの縁組条件へ到達できなくなる。
                        const truceScore = this._getAITrucePressureScore(myClanId, targetClanId);
                        if (truceScore >= 60) {
                            return { action: 'truce', gold: 0, score: truceScore };
                        }
                    }
                }
            }
        }

        // 劣勢の家だけが通常婚姻を検討する。和睦の緊急判断は優先し、
        // 成功見込みがなければ親善・同盟など既存の外交へ進む。
        const marriagePair = this.getAIMarriagePair(myClanId, targetClanId, myPower, targetClanTotal);
        if (marriagePair && this.getDiplomacyProb(myDaimyo.id, marriagePair.targetCastle.id, 'marriage') > 0
            && Math.random() < smartness * sendProbModifier
                * this.getAIClosingFrontMultiplier(myClanId, targetClanId, expansionFrontier, 'marriage')) {
            return { action: 'marriage', gold: 0 };
        }

        // 自分がどこかに従属しているかチェックします
        let amISubordinate = false;
        this.game.clans.forEach(c => {
            if (c.id !== 0 && c.id !== myClanId && !c.isDestroyed) {
                const r = this.getRelation(myClanId, c.id);
                if (r && r.status === '従属') {
                    amISubordinate = true;
                }
            }
        });

        // 支配要求の判定
        // ★相手の大名が「征夷大将軍」を持っているかをチェックします！
        // 官位システムが持っている将軍IDを使います
        const isTargetShogun = targetDaimyo && targetDaimyo.courtRankIds && targetDaimyo.courtRankIds.includes(this.game.courtRankSystem.RANK_ID_SHOGUN);

        // ★すでに「支配」している相手には、もう支配要求を行わないようにチェックを書き足します！
        // さらに、相手が征夷大将軍の場合は支配要求（降伏勧告）を行わないようにガードを追加します！
        if (!amISubordinate && rel.status !== '支配' && targetClanTotal * 8 <= myPower && !isTargetShogun) {
            // 自分の領地と相手の領地が直接くっついているか調べます
            let isDirectlyAdjacent = false;
            const myCastles = this.game.getClanCastles(myClanId);
            const targetCastles = this.game.getClanCastles(targetClanId);
            
            for (let mc of myCastles) {
                for (let tc of targetCastles) {
                    // お城同士の道が繋がっているか確認します
                    if (MapGraphService.isAdjacent(mc, tc)) {
                        isDirectlyAdjacent = true;
                        break;
                    }
                }
                if (isDirectlyAdjacent) break;
            }

            let isSafeToDominate = true;

            // チェック１：同じ「国（尾張など）」に城を持っているか調べます
            const myProvinces = new Set();
            myCastles.forEach(c => myProvinces.add(c.provinceId));

            for (let tc of targetCastles) {
                if (myProvinces.has(tc.provinceId)) {
                    isSafeToDominate = false; 
                    break;
                }
            }

            // チェック２：二条城（城ID:26）への道を塞いでしまわないか調べます
            if (isSafeToDominate) {
                const nijoCastleId = 26;
                const nijoCastle = this.game.getCastle(nijoCastleId);
                
                if (nijoCastle && nijoCastle.ownerClan !== myClanId) {
                    let queue = [];
                    let queueHead = 0;
                    let visited = new Set();
                    let parentMap = new Map(); 
                    
                    for (let mc of myCastles) {
                        queue.push(mc.id);
                        visited.add(mc.id);
                    }
                    
                    let foundNijo = false;
                    
                    while (queueHead < queue.length) {
                        let currentId = queue[queueHead++];
                        
                        if (currentId === nijoCastleId) {
                            foundNijo = true;
                            break; 
                        }
                        
                        let currentCastle = this.game.getCastle(currentId);
                        if (currentCastle && currentCastle.adjacentCastleIds) {
                            for (let adjId of currentCastle.adjacentCastleIds) {
                                if (!visited.has(adjId)) {
                                    let adjCastle = this.game.getCastle(adjId);
                                    if (adjCastle) {
                                        if (adjCastle.ownerClan === myClanId || adjCastle.ownerClan === 0 || adjCastle.ownerClan === targetClanId || adjCastle.id === nijoCastleId) {
                                            visited.add(adjId);
                                            parentMap.set(adjId, currentId); 
                                            queue.push(adjId);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    
                    if (foundNijo) {
                        let currId = nijoCastleId;
                        while (parentMap.has(currId)) {
                            let pId = parentMap.get(currId);
                            let pCastle = this.game.getCastle(pId);
                            
                            if (pCastle && pCastle.ownerClan === targetClanId) {
                                isSafeToDominate = false;
                                break;
                            }
                            currId = pId; 
                        }
                    }
                }
            }

            if (isDirectlyAdjacent && isSafeToDominate && Math.random() < 0.05 * sendProbModifier * this.getAIClosingFrontMultiplier(myClanId, targetClanId, expansionFrontier, 'dominate')) { 
                return { action: 'dominate', gold: 0 };
            }
        }

        // 親善・同盟の判定
        // ★修正：同盟や支配・従属状態の相手でも、条件を満たせば親善を行うようにしました！

        // 自発臣従の準備時期はイベントと同じ威信条件・継続期間から判断する。
        const vassalageCfg = window.GameConfig.Main.Diplomacy.Vassalage;
        const vassalageMonths = window.DiplomacyRules.getVassalageProgress(rel,
            this.game.getClan(myClanId)?.daimyoPrestige, this.game.getClan(targetClanId)?.daimyoPrestige);
        const isAimingVassalage = vassalageMonths !== null && vassalageMonths >= vassalageCfg.PreparationMonths
            && rel.sentiment < vassalageCfg.RequiredSentiment;
        
        // ★修正：臣従を目指している場合も、外交の土俵に上がれるように条件に追加します
        if (myPower < perceivedTargetTotal * 0.8 || isStrategicPartner || isAimingVassalage) {
            if (Math.random() < smartness * sendProbModifier) {
                const allianceThreshold = isStrategicPartner ? (window.AIParams.AI.AllianceThreshold) - 15 : (window.AIParams.AI.AllianceThreshold);
                let goodwillThreshold = isStrategicPartner ? (window.AIParams.AI.GoodwillThreshold) + 20 : (window.AIParams.AI.GoodwillThreshold);

                // ★追加：同盟、支配、従属関係にある相手には、関係値が100になるまで親善の対象にします！
                if (window.DiplomacyRules.isAllianceOrVassal(rel.status)) {
                    goodwillThreshold = 100;
                }

                if (rel.sentiment < goodwillThreshold) {
                     const ratio = perceivedTargetTotal / Math.max(1, myPower); 
                     
                     let willGoodwill = true;
                     if (rel.sentiment <= 50) {
                         let skipProb = (50 - rel.sentiment) * 2; 
                         if (isStrategicPartner) { 
                             skipProb -= 30; 
                         }
                         if (rel.status === '敵対' && !isStrategicPartner) { 
                             skipProb += 60; 
                         }

                         // ★追加：臣従を狙っている場合は、足切りされる確率を半分に減らしてあげます
                         if (isAimingVassalage) {
                             skipProb = skipProb / 2;
                         }

                         if (Math.random() * 100 < skipProb) {
                             willGoodwill = false;
                         }
                     }

                     // ★追加：同盟・支配・従属相手への親善は、大名の義理が低いほどサボりやすくなります！
                     if (willGoodwill && window.DiplomacyRules.isAllianceOrVassal(rel.status)) {
                         // 義理100で1.0(100%実行)、義理0で0.5(50%の確率で実行)になる計算式です
                         let executeProb = 0.5 + (myDaimyoDuty / 200);
                         // ★追加：臣従を目指している時は、サボる確率を少し減らします（確率を+20%アップ）
                         if (isAimingVassalage) {
                             executeProb = Math.min(1.0, executeProb + 0.2);
                         }

                         // サイコロを振って、確率より大きい数字が出たら親善をサボります
                         if (Math.random() > executeProb) {
                             willGoodwill = false;
                         }
                     }

                     if (!willGoodwill || (rel.sentiment <= 30 && ratio < 3.0 && !isStrategicPartner && !isAimingVassalage)) {
                         return { action: 'none', gold: 0 };
                     } else {
                         // ★追加：関係値が100以上の時は親善しません（念のためのストッパーです）
                         if (rel.sentiment >= 100) {
                             return { action: 'none', gold: 0 };
                         }

                         const multiplier = this.getAIClosingFrontMultiplier(myClanId, targetClanId, expansionFrontier, 'goodwill');
                         if (multiplier < 1 && Math.random() >= multiplier) return { action: 'none', gold: 0 };

                         let goodwillGold = 300; 
                         if (ratio >= 3.0) {
                             goodwillGold = 1000; 
                         } else if (ratio > 1.5) {
                             goodwillGold = 300 + ((ratio - 1.5) / 1.5) * 700;
                         }

                         // ★追加：臣従を目指している場合は、少しだけ奮発して親善しやすくします
                         if (isAimingVassalage && goodwillGold < 600) {
                             goodwillGold = 600;
                         }

                         // ★ここから追加：成功率が70%未満なら、金額を上乗せして確率を上げる賢いAIの魔法！
                         if (myDaimyo && targetDaimyo && targetDaimyo.castleId) {
                             // お金0でのベース成功率を予測します
                             // （※もしこのコードを ai.js に書いている場合は、this.getDiplomacyProb を this.game.diplomacyManager.getDiplomacyProb に変更してください）
                             const baseProb = this.getDiplomacyProb(myDaimyo.id, targetDaimyo.castleId, 'goodwill', 0);
                             
                             if (baseProb < 70) {
                                 // 70%に届くために足りない確率を計算します
                                 const shortage = 70 - baseProb;
                                 // 1%上げるのに150金（0.1%で15金）必要なので、必要な追加金額を計算します
                                 const neededGold = Math.ceil(shortage * 150);
                                 
                                 // AIが元々予定していた金額より多く必要なら、奮発して金額を増やします
                                 if (goodwillGold < neededGold) {
                                     goodwillGold = neededGold;
                                 }
                             }
                         }

                         // 最大1500金までに制限して、100金単位で綺麗に丸めます
                         goodwillGold = Math.min(1500, Math.floor(goodwillGold / 100) * 100); 
                         
                         // 0金で親善しないように最低額を200金に保証します
                         if (goodwillGold < 200) goodwillGold = 200; 

                         return { action: 'goodwill', gold: goodwillGold };
                     }
                } else if (rel.sentiment > allianceThreshold) {
                     // ★追加：すでに同盟や支配をしている相手には、新しく「同盟」の提案はしません
                     if (!window.DiplomacyRules.isAllianceOrVassal(rel.status)) {
                         const multiplier = this.getAIClosingFrontMultiplier(myClanId, targetClanId, expansionFrontier);
                         if (multiplier === 1 || Math.random() < multiplier) return { action: 'alliance', gold: 0 };
                     }
                }
            }
        }

        return { action: 'none', gold: 0 };
    }
    
    // 大名家全体の構造的な攻撃余地。雪・兵力・行動済み・一時的な和睦や免疫は
    // 永続的な外交封鎖と区別する。領内の敵対非商人諸勢力と空き城も攻撃余地とする。
    getAIExpansionFrontier(clanId, adjacentIdsFor = null) {
        const id = Number(clanId);
        const own = this.game.getClanCastles ? this.game.getClanCastles(id) : [];
        const neighbors = new Set();
        let otherTarget = false;
        for (const castle of own) {
            const adjacentIds = adjacentIdsFor ? adjacentIdsFor(castle) : MapGraphService.getAdjacentIds(this.game, castle);
            for (const adjacentId of adjacentIds) {
                const adjacent = this.game.getCastle(adjacentId);
                if (!adjacent || Number(adjacent.ownerClan) === id) continue;
                const owner = Number(adjacent.ownerClan);
                if (owner === 0) otherTarget = true;
                else if (owner > 0) {
                    const clan = this.game.getClan(owner);
                    if (clan && !clan.isDestroyed) neighbors.add(owner);
                }
            }
            if (this.game.kunishuSystem && this.game.kunishuSystem.getKunishusInCastle(castle.id).some(k =>
                window.DiplomacyRules.isHostile(window.DiplomacyRules.getBasicStatusForSentiment(k.getRelation(id)))
                && this.game.kunishuSystem.getSubjugationEligibility(k, id, castle, new Set([Number(castle.id)])).eligible)) {
                otherTarget = true;
            }
        }
        const bossId = window.DiplomacyRules.getLivingSuzerainId(this.game.clans, id);
        const openClanIds = [];
        const currentOpenClanIds = [];
        const rules = window.DiplomacyRules;
        for (const target of neighbors) {
            const status = this.getRelation(id, target)?.status;
            const bossStatus = rules.getSuzerainRelationStatus(bossId, target, (a, b) => this.getRelation(a, b));
            // 和睦は期限が来れば攻撃余地へ戻るため、恒久的な閉塞の理由にしない。
            if (rules.isAllianceOrVassal(status) || rules.isAllianceOrVassal(bossStatus)) continue;
            openClanIds.push(target);
            // 現在の和睦評価では自家と主家の双方の不可侵制約を考慮する。
            if (!rules.isProtectedFromImmediateAttack(status) && !rules.isProtectedFromImmediateAttack(bossStatus)) currentOpenClanIds.push(target);
        }
        return { neighborClanIds: [...neighbors], openClanIds, currentOpenClanIds, otherTarget,
            stalled: neighbors.size > 0 && openClanIds.length === 0 && !otherTarget };
    }

    // 既存の円環相性差を利用。人物不明の場合は相性補正なし。
    getAIBreakAffinityBonus(clanId, targetId) {
        const a = this.game.getClanDaimyo(clanId), b = this.game.getClanDaimyo(targetId);
        if (!a || !b || a.affinity == null || b.affinity == null) return 0;
        return (PersonnelRules.calcAffinityDiff(a.affinity, b.affinity) - 25) * window.AIParams.AI.DiplomaticExpansion.AffinityWeight;
    }

    getAIExpansionBonus(clanId, targetId, frontier) {
        return Number(clanId) !== Number(this.game.playerClanId) && frontier.stalled
            && frontier.neighborClanIds.includes(Number(targetId)) ? window.AIParams.AI.DiplomaticExpansion.BlockedBonus : 0;
    }

    // 臣従可能な威信差にある主従関係の維持評価。支配側・従属側の双方で
    // 同じ従属側の継続月数を参照し、同盟や威信差不足には適用しない。
    getAIVassalageRestraint(clanId, targetId, rel = this.getRelation(clanId, targetId)) {
        if (!rel || !window.DiplomacyRules.isVassalRelation(rel.status)) return 0;
        const isDominant = rel.status === window.GameConstants.DiplomacyStatus.DOMINANT;
        const subId = isDominant ? targetId : clanId;
        const domId = isDominant ? clanId : targetId;
        const sub = this.game.getClan(subId), dom = this.game.getClan(domId);
        if (!sub || !dom || sub.isDestroyed || dom.isDestroyed) return 0;
        const subRel = isDominant ? this.getRelation(subId, domId) : rel;
        const months = window.DiplomacyRules.getVassalageProgress(subRel, sub.daimyoPrestige, dom.daimyoPrestige);
        if (months === null) return 0;
        const cfg = window.GameConfig.Main.Diplomacy.Vassalage;
        const restraint = window.AIParams.AI.DiplomaticExpansion.VassalageRestraint;
        const base = months >= cfg.PreparationMonths ? restraint.Preparation
            : months >= cfg.EarlyMonths ? restraint.Early : restraint.Initial;
        return base * Math.max(0, Math.min(1, Number(subRel.sentiment) / cfg.RequiredSentiment));
    }

    // 同盟破棄と月次不満は同一の基礎評価を使用。友好度による破棄加点は別段階。
    calcAIBreakPressure(clanId, targetId, myPower, targetPower, duty, frontier, minEnemyPower) {
        const ratio = targetPower / Math.max(1, minEnemyPower ?? myPower);
        return Math.max(0, 1 - ratio) * 2.5 + (50 - duty) * 0.3
            + this.getAIBreakAffinityBonus(clanId, targetId) + this.getAIExpansionBonus(clanId, targetId, frontier)
            - this.getAIVassalageRestraint(clanId, targetId);
    }

    getAIMinFrontPower(frontier) {
        if (Object.prototype.hasOwnProperty.call(frontier, 'minEnemyPower')) return frontier.minEnemyPower;
        let min = null;
        for (const id of frontier.openClanIds) {
            const power = this.game.aiEngine.getClanPrestige(id);
            min = min === null ? power : Math.min(min, power);
        }
        frontier.minEnemyPower = min;
        return min;
    }

    // 最後の攻撃余地に対する外交評価。恒久的な不可侵と、関係改善・期限付き和睦を区別する。
    // 既存主従への親善など、すでに閉じた相手への関係維持は減点しない。
    getAIClosingFrontMultiplier(clanId, targetId, frontier = null, type = 'alliance', becomesSubordinate = false) {
        if (Number(clanId) === Number(this.game.playerClanId)) return 1;
        const soft = type === 'marriage' || type === 'goodwill' || type === 'truce';
        if (!soft && type !== 'alliance' && type !== 'subordinate' && type !== 'dominate') return 1;
        const state = frontier || this.getAIExpansionFrontier(clanId);
        if (state.otherTarget || !state.openClanIds.length) return 1;
        // 和睦の評価時のみ、自家・主家双方の期限付き和睦を現在の攻撃余地から除く。
        // 恒久的閉塞・破棄圧力の判定では従来どおり将来の攻撃余地に含める。
        const open = type === 'truce' ? state.currentOpenClanIds : state.openClanIds;
        if (!open.length) return 1;
        const remaining = open.filter(id => id !== Number(targetId) && !(becomesSubordinate
            && window.DiplomacyRules.isAllianceOrVassal(this.getRelation(targetId, id)?.status)));
        const cfg = window.AIParams.AI.DiplomaticExpansion;
        return remaining.length === 0 ? (soft ? cfg.SoftClosingFrontMultiplier : cfg.ClosingFrontMultiplier) : 1;
    }

    // 月初の不満更新。特殊外交statusを直接変更しない。
    decreaseAIHighTension(clanId, frontier) {
        const cfg = window.AIParams.AI.DiplomaticExpansion;
        const myPower = this.game.aiEngine.getClanPrestige(clanId);
        const duty = this.game.getClanDaimyo(clanId)?.duty ?? 50;
        for (const targetId of frontier.neighborClanIds) {
            const rel = this.getRelation(clanId, targetId);
            if (!rel || rel.isEvent || !window.DiplomacyRules.isAllianceOrVassal(rel.status) || rel.sentiment < cfg.BreakSentiment) continue;
            const targetPower = this.game.aiEngine.getClanPrestige(targetId);
            if (this.calcAIBreakPressure(clanId, targetId, myPower, targetPower, duty, frontier, this.getAIMinFrontPower(frontier)) > 0) {
                this.updateSentiment(clanId, targetId, -cfg.TensionMonthlyDrop);
            }
        }
    }

    /** 破棄判断の正本。計画・出撃直前で共用する。 */
    calcBreakAllianceScore(myClanId, targetClanId, myPower, targetClanTotal, myDaimyoDuty, frontier = null) {
        const rel = this.getRelation(myClanId, targetClanId);
        if (!rel || rel.isEvent) return -999;
        const cfg = window.AIParams.AI.DiplomaticExpansion;
        const state = frontier || this.getAIExpansionFrontier(myClanId);

        if (rel.status === '従属') {
            const plan = this.game.getClan(myClanId)?.currentDiplomacyTarget;
            if (plan && Number(plan.targetId) === Number(targetClanId) && plan.reason === 'vassal_peaceful_upgrade'
                && (plan.action === 'goodwill' || plan.action === 'alliance')) return -999;
            const disposition = this.getVassalIndependenceDisposition(myClanId, targetClanId, myPower, targetClanTotal, state);
            if (!disposition.wantsIndependence) return -999;
            const independence = window.AIParams.AI.VassalIndependence;
            let directness = 1 - (disposition.duty / 100) * independence.DirectBreakDutySuppression;
            if (disposition.prefersPeaceful) directness *= 0.45;
            const score = (15 + Math.max(0, disposition.desire - independence.DesireThreshold)) * directness;
            return score > 0 ? score : -999;
        }
        if (rel.status !== '同盟' && rel.status !== '支配') return -999;
        if (rel.sentiment >= cfg.BreakSentiment) return -999;
        const dominant = rel.status === '支配';
        if (dominant && !this.getAIExpansionBonus(myClanId, targetClanId, state)) return -999;
        const score = this.calcAIBreakPressure(myClanId, targetClanId, myPower, targetClanTotal, myDaimyoDuty, state, this.getAIMinFrontPower(state))
            + (cfg.BreakSentiment - rel.sentiment) * 0.3 - (dominant ? cfg.DominantBreakPenalty : 0);
        return score > 0 ? score : -999;
    }

    getAIBreakScoreForAttack(clanId, targetId, frontier = null) {
        const duty = this.game.getClanDaimyo(clanId)?.duty ?? 50;
        return this.calcBreakAllianceScore(clanId, targetId, this.game.aiEngine.getClanPrestige(clanId),
            this.game.aiEngine.getClanPrestige(targetId), duty, frontier);
    }

    /**
     * ★新規追加：援軍として呼べるお城や諸勢力のリストを探す専門の魔法です！
     * 自勢力・他勢力、攻撃・守備のすべてをここで判定し、全権を担います。
     */
    findAvailableReinforcements(isSelf, isDefending, initiatorCastleId, targetCastle, myClanId, enemyClanId, connectedCastles) {
        let forces = [];
        
        // ★追加：敵対陣営に参加している勢力（大名家や諸勢力）を除外するためのリストを作成
        const hostileClans = new Set();
        const hostileKunishus = new Set();

        if (enemyClanId) {
            hostileClans.add(Number(enemyClanId));
        }

        if (this.game.warManager && this.game.warManager.state && this.game.warManager.state.active) {
            const s = this.game.warManager.state;
            
            // 自分が防衛側なら、攻撃陣営（メイン、援軍）を敵とみなす
            if (isDefending) {
                if (s.attacker) {
                    if (s.attacker.isKunishu) hostileKunishus.add(Number(s.attacker.kunishuId));
                    else hostileClans.add(Number(s.attacker.ownerClan));
                }
                if (s.reinforcement) {
                    if (s.reinforcement.isKunishuForce) hostileKunishus.add(Number(s.reinforcement.kunishuId));
                    else hostileClans.add(Number(s.reinforcement.castle.ownerClan));
                }
                if (s.selfReinforcement) {
                    hostileClans.add(Number(s.selfReinforcement.castle.ownerClan));
                }
            } 
            // 自分が攻撃側なら、防衛陣営（メイン、援軍）を敵とみなす
            else {
                if (s.defender) {
                    if (s.defender.isKunishu) hostileKunishus.add(Number(s.defender.kunishuId));
                    else hostileClans.add(Number(s.defender.ownerClan));
                }
                if (s.oldDefClanId) hostileClans.add(Number(s.oldDefClanId));

                if (s.defReinforcement) {
                    if (s.defReinforcement.isKunishuForce) hostileKunishus.add(Number(s.defReinforcement.kunishuId));
                    else hostileClans.add(Number(s.defReinforcement.castle.ownerClan));
                }
                if (s.defSelfReinforcement) {
                    hostileClans.add(Number(s.defSelfReinforcement.castle.ownerClan));
                }
            }
        }

        // 援軍候補の距離資格は「接続領＋その隣接」「攻撃対象＋その隣接」。
        // 双方向接続の正本はMapGraphServiceを利用し、援軍固有の資格・候補順は変えない。
        const connectedIdSet = new Set(Array.from(connectedCastles || [], id => Number(id)));
        const connectedOrAdjacentIds = new Set(connectedIdSet);
        const targetId = Number(targetCastle.id);
        const targetOrAdjacentIds = new Set([targetId]);

        for (const id of connectedIdSet) {
            const connectedCastle = this.game.getCastle(id);
            if (!connectedCastle) continue;
            for (const adjacentId of MapGraphService.getAdjacentIds(this.game, connectedCastle)) {
                connectedOrAdjacentIds.add(Number(adjacentId));
            }
        }
        const registeredTarget = this.game.getCastle(targetId);
        if (registeredTarget) {
            for (const adjacentId of MapGraphService.getAdjacentIds(this.game, registeredTarget)) {
                targetOrAdjacentIds.add(Number(adjacentId));
            }
        }

        this.game.castles.forEach(c => {
            // 1. 共通の条件：大雪の国からは出陣できません
            const prov = this.game.getProvince(c.provinceId);
            if (prov && prov.statusEffects && prov.statusEffects.includes('heavySnow')) return;
            
            // ★修正：自分自身（出陣元の城）および対象（攻撃/防衛されている城）かどうかを判定します
            const isInitiatorOrTarget = (Number(c.id) === Number(initiatorCastleId) || Number(c.id) === Number(targetCastle.id));

            // 2. 自勢力（自分の別のお城）を探す場合
            if (isSelf) {
                // ★大名家の自軍援軍として、出陣元や対象の城は除外します
                if (isInitiatorOrTarget) return;

                if (Number(c.ownerClan) !== Number(myClanId)) return;
                
                // 道が繋がっているか、すぐ隣か
                const isConnected = connectedOrAdjacentIds.has(Number(c.id));
                const isNextToEnemy = targetOrAdjacentIds.has(Number(c.id));
                
                if (isConnected || isNextToEnemy) {
                    const availableBushos = this.game.getCastleBushos(c.id).filter(b => b.clan === c.ownerClan && window.BushoStatusRules.isActive(b));
                    // 守備の場合は兵糧も500必要
                    const minRice = isDefending ? 500 : 0;
                    
                    if (c.soldiers >= 1000 && c.rice >= minRice && availableBushos.length > 0) {
                        forces.push(c); // 自勢力の場合はお城のデータをそのまま渡します
                    }
                }
            } 
            // 3. 他勢力（同盟国や諸勢力）を探す場合
            else {
                // 目標が諸勢力かどうかで敵大名を判定
                const isTargetKunishu = targetCastle.isKunishu;
                const actualEnemyClanId = isTargetKunishu ? 0 : Number(enemyClanId);
                const cOwnerClanId = Number(c.ownerClan);

                // --- 大名家のチェック ---
                // ★大名家の他勢力援軍として、出陣元や対象の城は除外します
                if (!isInitiatorOrTarget && cOwnerClanId !== 0 && cOwnerClanId !== Number(myClanId)) {
                    // ★追加：敵対陣営として参加確定している勢力は呼べない
                    if (hostileClans.has(cOwnerClanId)) {
                        // 除外
                    } else {
                        const enemyRel = this.getRelation(cOwnerClanId, actualEnemyClanId);
                        const isEnemyAlly = enemyRel && window.DiplomacyRules.isProtectedFromImmediateAttack(enemyRel.status);
                        const isEnemyMaxGoodwill = enemyRel && enemyRel.sentiment >= 100;
                        
                        // 敵と仲良し過ぎないかチェック（戦争相手と同盟・支配・従属等ではないか）
                        if (!isEnemyAlly && !isEnemyMaxGoodwill) {
                            
                            // ★自分と「同盟・支配・従属」関係にあるかをチェックします！
                            const myRel = this.getRelation(Number(myClanId), cOwnerClanId);
                            const isMyAllyOrVassal = myRel && window.DiplomacyRules.isAllianceOrVassal(myRel.status);
                            
                            // ★同盟・支配・従属関係であれば、自勢力を通って繋がる拠点（攻撃先と隣接していなくても）を援軍として呼べるようにします！
                            let isConnected = false;
                            if (isMyAllyOrVassal) {
                                isConnected = connectedOrAdjacentIds.has(Number(c.id));
                            }
                            
                            // 自軍側が応援を呼ぶ時は、対象と直接隣接していればOK（敵の敵は味方として）
                            const isNextToEnemy = !isDefending && (targetOrAdjacentIds.has(Number(c.id)));
                            
                            if (isConnected || isNextToEnemy) {
                                const availableBushos = this.game.getCastleBushos(c.id).filter(b => b.clan === c.ownerClan && window.BushoStatusRules.isActive(b));
                                const minRice = isDefending ? 500 : 0;
                                
                                if (c.soldiers >= 1000 && c.rice >= minRice && availableBushos.length > 0) {
                                    const clan = this.game.getClan(c.ownerClan);
                                    const castellan = this.game.getBusho(c.castellanId) || {name: "城主"};
                                    forces.push({ castle: c, force: { isKunishu: false, id: c.ownerClan, name: clan ? clan.name : "大名家", leaderName: castellan.name, soldiers: c.soldiers } });
                                }
                            }
                        }
                    }
                }

                // --- 諸勢力のチェック ---
                // その城にいる諸勢力を全員チェックします
                const kunishus = this.game.kunishuSystem.getKunishusInCastle(c.id);
                kunishus.forEach(k => {
                    // 攻撃対象の諸勢力自身は呼べないようにガード
                    if (isTargetKunishu && targetCastle.kunishuId === k.id) return;
                    
                    // ★追加：敵対陣営として参加確定している諸勢力は呼べない
                    if (hostileKunishus.has(Number(k.id))) return;

                    // ★今回追加：商人勢力は戦わないので援軍として呼べないようにガードします！
                    if (k.ideology === '商人') return;

                    const enemyKunishuRel = isTargetKunishu ? 0 : k.getRelation(actualEnemyClanId);
                    // ★関係条件（友好度）を撤廃。兵力と敵との関係のみチェック
                    const canRequest = isTargetKunishu ? 
                        (k.soldiers >= 1000) : 
                        (k.soldiers >= 1000 && enemyKunishuRel < 100);

                    if (canRequest) {
                        const isConnected = connectedOrAdjacentIds.has(Number(c.id));
                        const isNextToEnemy = !isDefending && (targetOrAdjacentIds.has(Number(c.id)));
                        
                        if (isConnected || isNextToEnemy) {
                            const members = this.game.kunishuSystem.getKunishuMembers(k.id);
                            if (members.length > 0) {
                                const leader = this.game.getBusho(k.leaderId) || members[0];
                                forces.push({ castle: c, force: { isKunishu: true, id: k.id, name: k.getName(this.game), leaderName: leader.name, soldiers: k.soldiers } });
                            }
                        }
                    }
                });
            }
        });

        return forces;
    }

    /**
     * 和睦条件の候補を一元生成する。
     * 条件交渉は外交会話の一部として扱い、プレイヤー向け/AI向けで候補生成を重複させない。
     */
    _buildTruceConditionOptions(requestClanId, targetClanId, { aiVsAi = false } = {}) {
        const reqClan = this.game.getClan(requestClanId);
        const tgtClan = this.game.getClan(targetClanId);
        if (!reqClan || !tgtClan) return [];

        const options = [];
        const reqDaimyo = this.game.getClanDaimyo(requestClanId);
        const tgtDaimyo = this.game.getClanDaimyo(targetClanId);

        // 縁組。90000番台はゲーム中に生成した架空姫。
        // AI同士では史実姫を自動消費せず、プレイヤーが条件を差し出す場合も架空姫を先に要求する。
        const princessIds = Array.isArray(reqClan.princessIds) ? reqClan.princessIds : [];
        const unmarriedPrincesses = princessIds
            .map(id => this.game.getPrincess(id))
            .filter(p => p && p.status === 'unmarried');
        const generatedPrincess = unmarriedPrincesses.find(p => Number(p.id) >= 90000) || null;
        let availablePrincess = null;
        if (aiVsAi) {
            availablePrincess = generatedPrincess;
        } else if (Number(requestClanId) === Number(this.game.playerClanId)) {
            availablePrincess = generatedPrincess || unmarriedPrincesses[0] || null;
        } else {
            availablePrincess = unmarriedPrincesses[0] || null;
        }
        if (availablePrincess) {
            const targetBushos = this.game.bushos
                .filter(b => Number(b.clan) === Number(targetClanId) && window.BushoStatusRules.isActive(b) && !b.female && (!aiVsAi || !Array.isArray(b.wifeIds) || b.wifeIds.length === 0))
                .sort((a, b) => {
                    const weight = busho => {
                        const familyIds = Array.isArray(busho.familyIds) ? busho.familyIds : [];
                        const daimyoFamilyIds = tgtDaimyo && Array.isArray(tgtDaimyo.familyIds) ? tgtDaimyo.familyIds : [];
                        const isKinsman = !!(tgtDaimyo && (Number(busho.id) === Number(tgtDaimyo.id) || familyIds.includes(tgtDaimyo.id) || daimyoFamilyIds.includes(busho.id)));
                        const isUnmarried = !Array.isArray(busho.wifeIds) || busho.wifeIds.length === 0;
                        if (isKinsman && isUnmarried) return 4;
                        if (isKinsman) return 3;
                        if (isUnmarried) return 2;
                        return 1;
                    };
                    const diff = weight(b) - weight(a);
                    if (diff !== 0) return diff;
                    return Math.abs(Number(a.birthYear || 0) - Number(availablePrincess.birthYear || 0))
                        - Math.abs(Number(b.birthYear || 0) - Number(availablePrincess.birthYear || 0));
                });
            if (targetBushos[0]) {
                const option = { type: 'marriage', princess: availablePrincess, busho: targetBushos[0] };
                if (this._isNegotiatedConditionCurrent(option.type, option, requestClanId, targetClanId, { aiVsAi })) options.push(option);
            }
        }

        // 人質。AI同士は一門が少ない家から自動で取り上げない既存の安全策を維持する。
        if (reqDaimyo) {
            const dFamily = Array.isArray(reqDaimyo.familyIds) ? reqDaimyo.familyIds : [];
            const kinsmen = this.game.getClanBushos(requestClanId).filter(b => {
                if (b.isDaimyo || !window.BushoStatusRules.isActive(b)) return false;
                const bFamily = Array.isArray(b.familyIds) ? b.familyIds : [];
                return bFamily.includes(reqDaimyo.id) || dFamily.includes(b.id);
            });
            if (kinsmen.length > 0 && (!aiVsAi || kinsmen.length > 3)) {
                const option = { type: 'hostage', busho: kinsmen[0] };
                if (this._isNegotiatedConditionCurrent(option.type, option, requestClanId, targetClanId, { aiVsAi })) options.push(option);
            }
        }

        // 城割譲。大名居城は除外し、相手領と接する境目の城だけを候補にする。
        const reqCastles = this.game.getClanCastles(requestClanId);
        if (reqCastles.length >= 2) {
            const reqDaimyoCastleId = reqDaimyo ? Number(reqDaimyo.castleId) : -1;
            const tgtCastles = this.game.getClanCastles(targetClanId);
            const candidateCastles = reqCastles.filter(c => {
                if (Number(c.id) === reqDaimyoCastleId) return false;
                if (aiVsAi && Number(c.legionId || 0) !== 0) return false;
                const castellan = this.game.getBusho(c.castellanId);
                if (!aiVsAi && castellan && castellan.isDaimyo) return false;
                return tgtCastles.some(dc => MapGraphService.isAdjacent(c, dc));
            });
            if (candidateCastles[0]) {
                const option = { type: 'castle', castle: candidateCastles[0] };
                if (this._isNegotiatedConditionCurrent(option.type, option, requestClanId, targetClanId, { aiVsAi })) options.push(option);
            }
        }

        return options;
    }

    /**
     * 条件の重さを戦況に合わせて選ぶ。
     * 大きく劣勢なら城、やや劣勢なら人質、拮抗なら縁組を優先し、
     * 「たまたま乱数で最も重い条件が飛んでくる」印象を避ける。
     */
    _selectTruceConditionOption(options, requestClanId, targetClanId, pressureScore = 0) {
        if (!Array.isArray(options) || options.length === 0) return null;
        const requestPower = Math.max(1, Number(this.game.getClanTotalSoldiers(requestClanId) || 1));
        const targetPower = Math.max(1, Number(this.game.getClanTotalSoldiers(targetClanId) || 1));
        const ratio = requestPower / targetPower;
        const pressure = Number(pressureScore || 0);
        let priority;
        if (pressure >= 90 || ratio < 0.65) priority = ['castle', 'hostage', 'marriage'];
        else if (pressure >= 75 || ratio < 0.85) priority = ['hostage', 'castle', 'marriage'];
        else priority = ['marriage', 'hostage', 'castle'];
        for (const type of priority) {
            const found = options.find(option => option.type === type);
            if (found) return found;
        }
        return options[0];
    }

    _getTruceConditionDemandText(option, conversationContext = null, speaker = null) {
        if (!option) return '';
        let text = '';
        if (option.type === 'marriage') {
            const targetIsSpeaker = speaker && Number(option.busho.id) === Number(speaker.id);
            const targetCallName = targetIsSpeaker ? '' : this.getCallName(option.busho, speaker);
            text = targetIsSpeaker
                ? `「和睦の証として、貴家の${option.princess.name}姫を我がもとへ迎えたい。それなら兵を退こう」`
                : `「和睦の証として、貴家の${option.princess.name}姫と${targetCallName}との縁組を願いたい。それなら兵を退こう」`;
        } else if (option.type === 'hostage') {
            const hostageCallName = this.getCallName(option.busho, speaker);
            text = `「和睦の証として、${hostageCallName}を当家へ預けてもらいたい。それなら此度の戦を収めよう」`;
        } else if (option.type === 'castle') {
            text = `「境目の${option.castle.name}を当家へ渡してもらいたい。それをもって兵を退こう」`;
        }
        const posture = conversationContext && conversationContext.receiverSpeakerPosture
            ? conversationContext.receiverSpeakerPosture.key
            : 'normal';
        return this._styleDiplomacyTextForSpeaker(text, posture);
    }

    _getTruceConditionOfferText(option, conversationContext = null, speaker = null) {
        if (!option) return '';
        let text = '';
        if (option.type === 'marriage') {
            const targetCallName = this.getCallName(option.busho, speaker);
            text = `「和睦の証として、当家の${option.princess.name}姫を${targetCallName}へ嫁がせましょう。この縁で矛を収めていただきたい」`;
        } else if (option.type === 'hostage') {
            const hostageCallName = this.getCallName(option.busho, speaker);
            text = `「では和睦の証として、${hostageCallName}を人質に出そう。それで兵を退いていただけるか」`;
        } else if (option.type === 'castle') {
            text = `「では境目の${option.castle.name}を貴家へ渡しましょう。それで此度の戦を収めていただきたい」`;
        }
        const posture = conversationContext && conversationContext.senderSpeakerPosture
            ? conversationContext.senderSpeakerPosture.key
            : 'normal';
        return this._styleDiplomacyTextForSpeaker(text, posture);
    }

    // 従属・和睦の条件として選んだ姫・人質・城の現在資格。
    // 条件生成と確定で共用し、年月/使者の寿命は呼出元の外交命令で別途確認する。
    _isNegotiatedConditionCurrent(type, conditionData, sourceClanId, targetClanId, { aiVsAi = false } = {}) {
        if (!type || type === 'none') return true;
        if (!conditionData || conditionData.type !== type) return false;
        const sourceClan = this.game.getClan(sourceClanId);
        const targetClan = this.game.getClan(targetClanId);
        if (!sourceClan || !targetClan || sourceClan.isDestroyed || targetClan.isDestroyed
            || Number(sourceClanId) === Number(targetClanId)) return false;
        const sourceDaimyo = this.game.getClanDaimyo(sourceClanId);
        if (type === 'marriage') {
            const princess = conditionData.princess;
            const husband = conditionData.busho;
            return !!(princess && husband
                && this.game.getPrincess(princess.id) === princess
                && this.game.getBusho(husband.id) === husband
                && sourceClan.princessIds?.some(id => Number(id) === Number(princess.id))
                && princess.status === 'unmarried'
                && (!aiVsAi || Number(princess.id) >= 90000)
                && Number(husband.clan) === Number(targetClanId)
                && !husband.female && window.BushoStatusRules.isActive(husband)
                && (!aiVsAi || !Array.isArray(husband.wifeIds) || husband.wifeIds.length === 0));
        }
        if (type === 'hostage') {
            const hostage = conditionData.busho;
            if (!hostage || !sourceDaimyo || this.game.getBusho(hostage.id) !== hostage
                || Number(hostage.clan) !== Number(sourceClanId)
                || hostage.isDaimyo || !window.BushoStatusRules.isActive(hostage)) return false;
            const sourceFamily = Array.isArray(sourceDaimyo.familyIds) ? sourceDaimyo.familyIds : [];
            const hostageFamily = Array.isArray(hostage.familyIds) ? hostage.familyIds : [];
            if (!hostageFamily.some(id => Number(id) === Number(sourceDaimyo.id))
                && !sourceFamily.some(id => Number(id) === Number(hostage.id))) return false;
            if (aiVsAi) {
                const eligible = this.game.getClanBushos(sourceClanId).filter(b =>
                    !b.isDaimyo && window.BushoStatusRules.isActive(b)
                    && ((Array.isArray(b.familyIds) && b.familyIds.some(id => Number(id) === Number(sourceDaimyo.id)))
                        || sourceFamily.some(id => Number(id) === Number(b.id))));
                if (eligible.length <= 3) return false;
            }
            return true;
        }
        if (type === 'castle') {
            const castle = conditionData.castle;
            if (!castle || this.game.getCastle(castle.id) !== castle
                || Number(castle.ownerClan) !== Number(sourceClanId)) return false;
            const ownCastles = this.game.getClanCastles(sourceClanId);
            if (ownCastles.length < 2 || (sourceDaimyo && Number(sourceDaimyo.castleId) === Number(castle.id))
                || (aiVsAi && Number(castle.legionId || 0) !== 0)) return false;
            const castellan = this.game.getBusho(castle.castellanId);
            if (castellan?.isDaimyo) return false;
            return this.game.getClanCastles(targetClanId).some(other => MapGraphService.isAdjacent(castle, other));
        }
        return false;
    }

    /**
     * 従属・和睦の婚姻／人質／拠点割譲を共通の履行窓口で反映する。
     * requestClanId が差し出す側、targetClanId が受け取る側。
     * 婚姻の友好度補正と条件文だけは外交契約により異なるため明示指定する。
     * 候補資格は _isNegotiatedConditionCurrent()、外交関係そのものは各交渉の担当が確定する。
     */
    _applyNegotiatedConditionData(conditionType, conditionData, requestClanId, targetClanId,
        { agreementType = 'truce' } = {}) {
        if (!conditionType || conditionType === 'none' || !conditionData) return '';
        const isTruce = agreementType === 'truce';
        // 成立結果と永久履歴はどの家からどの家へ移ったかを示す一つの事実文とする。
        // 会話の発言者（差し出す／預かる）によって同じ履行結果の意味を変えない。
        const sourceClanName = this.game.getClan(requestClanId).name;
        const targetClanName = this.game.getClan(targetClanId).name;

        if (conditionType === 'marriage') {
            const princess = conditionData.princess;
            const busho = conditionData.busho;
            if (!princess || !busho) return '';
            this._applyMarriageLinkData(
                princess.id, busho.id, requestClanId, targetClanId,
                { isMainWife: false, boostSentiment: !isTruce }
            );
            return isTruce
                ? `\n${sourceClanName}の${princess.name}が${targetClanName}の${busho.name}へ嫁ぎ、縁組が成立しました。`
                : `\n${sourceClanName}の${princess.name}が${targetClanName}の${busho.name}の側室として迎えられました。`;
        }
        if (conditionType === 'hostage' && conditionData.busho) {
            this.applyHostageData(conditionData.busho.id, requestClanId, targetClanId);
            return isTruce
                ? `\n${sourceClanName}の${conditionData.busho.name}が和睦の証として${targetClanName}へ人質に送られました。`
                : `\n${sourceClanName}の${conditionData.busho.name}が${targetClanName}へ人質として送られました。`;
        }
        if (conditionType === 'castle' && conditionData.castle) {
            this.applyCastleCessionData(conditionData.castle.id, requestClanId, targetClanId);
            return `\n${sourceClanName}領の${conditionData.castle.name}が割譲され、${targetClanName}領となりました。`;
        }
        return '';
    }

    /**
     * 和睦の際の条件交渉。
     * プレイヤーが申し込んだ場合は、相手当主が会話の中で具体条件を提示してから選ばせる。
     */
    negotiateTruceConditions(requestClanId, targetClanId, onSuccess, onFailure, conversation = null) {
        const reqClan = this.game.getClan(requestClanId);
        const tgtClan = this.game.getClan(targetClanId);
        if (!reqClan || !tgtClan) {
            if (onFailure) onFailure();
            return;
        }

        const isPlayer = Number(requestClanId) === Number(this.game.playerClanId);
        const isTargetPlayer = Number(targetClanId) === Number(this.game.playerClanId);

        // AIからプレイヤーへの条件交渉は proposeDiplomacyToPlayer 側で、プレイヤーの選択を含めて処理する。
        if (!isPlayer && isTargetPlayer) {
            if (onSuccess) onSuccess('none', null);
            return;
        }

        const aiVsAi = !isPlayer && !isTargetPlayer;
        const options = this._buildTruceConditionOptions(requestClanId, targetClanId, { aiVsAi });
        const pressureScore = aiVsAi ? this._getAITrucePressureScore(requestClanId, targetClanId) : 0;
        const selectedOption = this._selectTruceConditionOption(options, requestClanId, targetClanId, pressureScore);
        if (!selectedOption) {
            if (onFailure) onFailure();
            return;
        }

        if (aiVsAi) {
            // 相手が条件を出しただけで自動成立させず、申し込んだ側AIが
            // 「その譲歩をしてまで和睦したいか」を改めて判定する。
            if (this._checkAITruceConditionAcceptance(requestClanId, targetClanId, selectedOption)) {
                if (onSuccess) onSuccess(selectedOption.type, selectedOption);
            } else if (onFailure) {
                onFailure();
            }
            return;
        }

        const senderBusho = conversation && conversation.senderBusho ? conversation.senderBusho : this.game.getClanDaimyo(requestClanId);
        const receiverDaimyo = conversation && conversation.receiverDaimyo ? conversation.receiverDaimyo : this.game.getClanDaimyo(targetClanId);
        const context = conversation && conversation.context ? conversation.context : null;
        const conditionText = this._getTruceConditionDemandText(selectedOption, context, receiverDaimyo);
        const receiverFace = receiverDaimyo ? receiverDaimyo.faceIcon : 'unknown_face.webp';
        const receiverName = receiverDaimyo ? receiverDaimyo.fullName : tgtClan.name;
        const senderFace = senderBusho ? senderBusho.faceIcon : 'unknown_face.webp';
        const senderName = senderBusho ? senderBusho.fullName : reqClan.name;

        const acceptCondition = () => {
            const reply = this._styleDiplomacyTextForSpeaker(
                `「承知いたしました。その条件にて和睦を願います。約定は違えませぬ」`,
                context && context.senderSpeakerPosture ? context.senderSpeakerPosture.key : 'normal'
            );
            this.game.ui.showDialog(reply, false, () => {
                if (onSuccess) onSuccess(selectedOption.type, selectedOption);
            }, null, { leftFace: senderFace, leftName: senderName });
        };

        const rejectCondition = () => {
            const reply = this._styleDiplomacyTextForSpeaker(
                `「……その条件は受けられませぬ。残念ながら、此度の和睦は見送るほかありますまい」`,
                context && context.senderSpeakerPosture ? context.senderSpeakerPosture.key : 'normal'
            );
            this.game.ui.showDialog(reply, false, () => {
                if (onFailure) onFailure();
            }, null, { leftFace: senderFace, leftName: senderName });
        };

        this.game.ui.showDialog(conditionText, false, null, null, {
            leftFace: receiverFace,
            leftName: receiverName,
            choices: [
                { label: '条件を受ける', className: 'btn-primary', onClick: acceptCondition },
                { label: '断る', className: 'btn-secondary', onClick: rejectCondition }
            ]
        });
    }

}