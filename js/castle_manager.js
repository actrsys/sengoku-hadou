/**
 * castle_manager.js
 * 城の管理（所有者の変更など）を専門に行うファイルです
 */
class CastleManager {
    constructor(game) {
        this.game = game;
    }

    /**
     * 現役国主の在城地を軍団の正式な席から求める。
     * Busho.isCommander は表示用の補助値なので、任命候補の除外条件には使用しない。
     * 新設直後など城の軍団番号が未割当でも、現職国主が在城していれば保護する。
     */
    getActiveCommanderCastleIds(clanId) {
        const numericClanId = Number(clanId);
        const result = new Set();
        for (const legion of this.game.legions || []) {
            if (Number(legion.clanId) !== numericClanId || Number(legion.commanderId || 0) <= 0) continue;
            const commander = this.game.getBusho(legion.commanderId);
            if (!commander || Number(commander.clan) !== numericClanId) continue;
            const castle = this.game.getCastle(commander.castleId);
            if (castle && Number(castle.ownerClan) === numericClanId) result.add(Number(castle.id));
        }
        return result;
    }

    /**
     * 低レベル所有者書換API。通常の落城・譲渡は changeOwner() を使用してください。
     * 特殊なロールバックなど、changeOwner() の副作用を発生させたくない場合だけ使用します。
     * ownerClan の直接代入はこのクラス以外では行いません。
     */
    setOwnerIdRaw(castle, newOwnerId) {
        if (!castle) return;
        castle.ownerClan = Number(newOwnerId) || 0;
        this.game.castleOwnershipVersion = (this.game.castleOwnershipVersion || 0) + 1;
        // 勢力色Canvasは通常、所有者が変わった拠点の領域だけを局所更新する。
        // シナリオ切替・初回描画ではupdateClanColors側が全描画へ自動フォールバックする。
        if (!(this.game._castleColorDirtyIds instanceof Set)) this.game._castleColorDirtyIds = new Set();
        const castleId = Number(castle.id);
        if (Number.isFinite(castleId)) this.game._castleColorDirtyIds.add(castleId);
    }

    // 城の持ち主を変更する魔法です。isEventがtrueの時は、イベントによる平和的な変更として扱います。
    changeOwner(castle, newOwnerId, isEvent = false, newLegionId = 0, previousCastellanId = undefined) {
        // 所有者の保存・比較・忠誠/外交副作用では同じ数値IDを用いる。
        newOwnerId = Number(newOwnerId) || 0;
        const oldOwnerId = Number(castle.ownerClan);
        const oldLegionId = Number(castle.legionId || 0);
        // 合戦では捕縛・撤退により、所有者変更前に旧城主が名簿から外れる。
        // 戦争開始時に控えた城主IDが渡された場合はそれを旧軍団長の判定正本にする。
        const oldCastellanId = previousCastellanId === undefined
            ? Number(castle.castellanId || 0) : Number(previousCastellanId || 0);

        this.setOwnerIdRaw(castle, newOwnerId);
        castle.legionId = Number(newLegionId); // 攻撃側の軍団IDになる
        // 元の本拠地を失った場合は記録だけ失効させる。次の本拠地取得時に
        // 残存する直轄拠点から再選定する（軍団領の強制接収はしない）。
        if (oldOwnerId !== Number(newOwnerId)) {
            const oldClan = this.game.getClan(oldOwnerId);
            if (oldClan && Number(oldClan.homeCastleId) === Number(castle.id)) {
                oldClan.homeCastleId = 0;
            }
        }

        // 石山城と尾山城のこっそり改名イベント
        if (castle.id === 33 || castle.id === 74) {
            // 本願寺家の定義は諸勢力専門部署へ一元化し、ここでは結果だけを利用します。
            const isHonganji = newOwnerId !== 0
                && this.game.kunishuSystem
                && this.game.kunishuSystem.isHonganjiClan(newOwnerId);

            // 石山城（ID:33）の改名処理
            if (castle.id === 33) {
                if (isHonganji && castle.name === '石山城') {
                    castle.name = '石山御坊';
                    castle.yomi = 'いしやまごぼう';
                } else if (!isHonganji && castle.name === '石山御坊') {
                    castle.name = '石山城';
                    castle.yomi = 'いしやまじょう';
                }
            }
            
            // 尾山城（ID:74）の改名処理
            if (castle.id === 74) {
                if (isHonganji && castle.name === '尾山城') {
                    castle.name = '尾山御坊';
                    castle.yomi = 'おやまごぼう';
                } else if (!isHonganji && castle.name === '尾山御坊') {
                    castle.name = '尾山城';
                    castle.yomi = 'おやまじょう';
                }
            }
        }

        // 調査状態などをリセットします
        castle.investigatedUntil = 0;
        
        // 落城・譲渡後は旧勢力の手動設定を引き継がず、新軍団番号に応じた初期委任へ戻す。
        // 従来の実効動作（軍団領は自動委任）を維持し、攻撃・移動許可は所有者変更時だけ初期化する。
        castle.isDelegated = Number(newLegionId) > 0;
        if (oldOwnerId !== Number(newOwnerId)) {
            castle.allowAttack = true;
            castle.allowMove = true;
        }

        // 旧国主の居城を失った場合、または旧軍団に城が残らない場合は軍団を解散する。
        if (oldOwnerId !== 0 && oldLegionId !== 0) {
            const targetLegion = this.game.legions.find(l => Number(l.clanId) === oldOwnerId && Number(l.legionNo) === oldLegionId);
            if (targetLegion && ((oldCastellanId > 0 && oldCastellanId === Number(targetLegion.commanderId))
                || !this.game.castles.some(c => Number(c.ownerClan) === oldOwnerId && Number(c.legionId) === oldLegionId))) {
                this.disbandLegion(targetLegion.id);
            }
        }

        // 残存拠点の有無を一度だけ判定する。滅亡時は旧家の忠誠低下を行わない。
        if (oldOwnerId !== 0 && oldOwnerId !== newOwnerId) {
            if (!this.game.castles.some(c => Number(c.ownerClan) === oldOwnerId)) {
                const destroyedClan = this.game.getClan(oldOwnerId);
                if (destroyedClan) destroyedClan.isDestroyed = true;
            } else if (!isEvent) {
                this._applyCastleOwnershipLoyaltyChange(oldOwnerId, -3);
            }
        }

        // 合戦等による所有変更だけ、獲得勢力の忠誠度と諸勢力の関係値に反映する。
        if (!isEvent) {
            // ★追加：新しく城を得た勢力の武将たちの忠誠度を上げます！
            if (newOwnerId !== 0 && oldOwnerId !== newOwnerId) {
                this._applyCastleOwnershipLoyaltyChange(newOwnerId, 3);
            }

            // 持ち主が変わったことによる諸勢力の反発をチェックします
            if (oldOwnerId !== newOwnerId && newOwnerId !== 0) {
                this.game.kunishuSystem.applyRelationDropOnCastleCapture(castle, newOwnerId);
            }
        }

        // ★今回追加：城の持ち主が変わったので、これを外交相手として覚えていた大名家の記憶をリセットします！
        this.game.clans.forEach(clan => {
            if (clan.currentDiplomacyTarget) {
                // 失った大名か、新しく得た大名がターゲットだったら、記憶を忘れさせます
                if (clan.currentDiplomacyTarget.targetId === oldOwnerId || clan.currentDiplomacyTarget.targetId === newOwnerId) {
                    clan.currentDiplomacyTarget = null;
                }
            }
        });

        // 作戦の変更・破棄は作戦管理の正規窓口へ委譲する。
        this.game.aiOperationManager?.onCastleOwnerChanged(castle.id);
    }

    // 新設・解散済み席の再利用を確定する。席次選定・任命資格・転任の順序は呼出元が管理する。
    establishLegionSeat(clanId, legionNo, commanderId) {
        if (!this.game.legions) this.game.legions = [];
        const establishedTurnId = this.game.getCurrentTurnId();
        const legion = this.game.getLegionByClanNo(clanId, legionNo);
        if (legion) {
            // 空席の再新設は新規軍団として扱う。同じ保存形式の旧版に残った空席方針もここで破棄する。
            if (Number(legion.commanderId) === 0) this.game.legionPolicySystem?.setPolicy(clanId, legionNo, null);
            legion.commanderId = Number(commanderId);
            legion.establishedTurnId = establishedTurnId;
            return legion;
        }
        const maxId = this.game.legions.reduce((max, l) => Math.max(max, Number(l.id) || 0), 0);
        const newLegion = new Legion({ id: maxId + 1, clanId, legionNo, commanderId, establishedTurnId });
        this.game.legions.push(newLegion);
        return newLegion;
    }

    // 軍団解散の正規窓口。軍団モデル・所属城・AI計画を一度に初期化します。
    disbandLegion(legionId) {
        if (!legionId || legionId === 0 || !this.game.legions) return 0;
        
        const legion = this.game.legions.find(l => Number(l.id) === Number(legionId));
        if (!legion) return 0;

        const commanderId = Number(legion.commanderId || 0);
        if (commanderId > 0) {
            const commander = this.game.getBusho(commanderId);
            if (commander) commander.isCommander = false;
        }

        const clanId = Number(legion.clanId);
        const legionNo = Number(legion.legionNo);
        legion.commanderId = 0;
        legion.objective = null;
        legion.status = 'wait';
        legion.targetId = 0;
        legion.route = [];
        // 解散した軍団への評定命令は失効する。既定値の決定は評定専門部署へ委譲する。
        this.game.legionPolicySystem?.setPolicy(clanId, legionNo, null);

        // 現行AI作戦管理の正規APIへ解散を通知します。旧形式の直接削除フォールバックは持ちません。
        if (this.game.aiOperationManager?.clearLegionPlanning) {
            this.game.aiOperationManager.clearLegionPlanning(clanId, legionNo);
        }

        let count = 0;
        // c.legionId は軍団固有IDではなく、その大名家内の軍団Noです。
        for (const castle of this.game.castles) {
            if (Number(castle.ownerClan) !== clanId || Number(castle.legionId) !== legionNo) continue;
            castle.legionId = 0;
            castle.isDelegated = false;
            count++;
        }
        return count;
    }

    // 落城・獲得による忠誠変動。現役家臣だけを対象に、所属索引は変更しない。
    _applyCastleOwnershipLoyaltyChange(clanId, delta) {
        for (const busho of this.game.getClanBushos(clanId)) {
            if (!window.BushoStatusRules.isActive(busho) || busho.isDaimyo) continue;
            busho.loyalty = delta < 0
                ? Math.max(0, busho.loyalty + delta)
                : Math.min(100, busho.loyalty + delta);
        }
    }
}
