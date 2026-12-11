/**
 * reinforcement_service.js
 * 援軍の自動編成・資源持ち出しを一元管理する専門サービス。
 *
 * 外交上の「援軍を出すかどうか」は DiplomacyManager の共通受諾判定が担当し、
 * 出すと決まった後の兵数・武将数・装備・兵糧・城在庫の減算をここで統一する。
 */
class ReinforcementService {
    constructor(game) {
        this.game = game;
    }

    _getConfig() {
        return window.WarParams.Reinforcement;
    }

    _selectByStrength(availableBushos, soldierCount) {
        const config = this._getConfig();

        let bushoCount = 1;
        if (soldierCount >= config.TwoBushoThreshold) bushoCount = 2;
        if (soldierCount >= config.ThreeBushoThreshold) bushoCount = 3;
        // 大兵力援軍では、1部隊上限に必要な人数まで自動で武将を増やす。
        bushoCount = Math.max(bushoCount, TroopAllocationService.getRequiredUnitCount(soldierCount));
        bushoCount = Math.min(bushoCount, 5, availableBushos.length);
        if (availableBushos.length <= 1) return availableBushos.slice(0, bushoCount);
        // 編成中に変化しない武勇（経験値・一門補正込み）は候補ごとに一度だけ取得。
        // 安定ソートで同点時の名簿順を維持する。
        return availableBushos.map(busho => ({ busho, strength: busho.strength }))
            .sort((a, b) => b.strength - a.strength)
            .slice(0, bushoCount)
            .map(entry => entry.busho);
    }

    _selectBushos(helperCastle, soldierCount) {
        const availableBushos = this.game.getCastleBushos(helperCastle.id)
            .filter(busho => window.BushoStatusRules.isActiveClanMember(busho, helperCastle.ownerClan));
        return this._selectByStrength(availableBushos, soldierCount);
    }

    _calcEquipment(stock, soldierCount, requireMinimumStock = false) {
        const config = this._getConfig();
        const currentStock = stock || 0;
        if (requireMinimumStock && currentStock < soldierCount * config.SelfEquipmentMinimumStockRatio) {
            return 0;
        }
        return Math.min(currentStock, Math.floor(soldierCount * config.EquipmentCapRatio));
    }

    _consumeCastleResources(helperCastle, data) {
        // 援軍の物資は城の実在庫からのみ持ち出す。自動編成で兵糧が不足しても、
        // 戦場側へ必要量だけを生成せず、実際に引き出せた数量を援軍データに記録する。
        // 手動選択後に在庫が変わった場合も同じ窓口で守る。
        helperCastle.soldiers = Math.max(0, helperCastle.soldiers - data.soldiers);
        for (const key of ['rice', 'horses', 'guns']) {
            const stock = Math.max(0, Number(helperCastle[key]) || 0);
            const carried = Math.min(stock, Math.max(0, Number(data[key]) || 0));
            data[key] = carried;
            helperCastle[key] = stock - carried;
        }
    }

    _buildData(helperCastle, soldierCount, { requireMinimumEquipmentStock = false, flags = {} } = {}) {
        const config = this._getConfig();
        const bushos = this._selectBushos(helperCastle, soldierCount);
        soldierCount = TroopAllocationService.clampArmySoldiers(soldierCount, bushos, helperCastle.soldiers);
        const data = {
            castle: helperCastle,
            bushos,
            soldiers: soldierCount,
            rice: soldierCount * config.RicePerSoldier,
            horses: this._calcEquipment(helperCastle.horses, soldierCount, requireMinimumEquipmentStock),
            guns: this._calcEquipment(helperCastle.guns, soldierCount, requireMinimumEquipmentStock),
            ...flags,
            morale: helperCastle.morale ?? 50,
            training: helperCastle.training ?? 50
        };
        this._consumeCastleResources(helperCastle, data);
        return data;
    }

    createAutoSelfReinforcement(helperCastle, flags = {}) {
        const config = this._getConfig();
        let soldierCount = Math.floor(helperCastle.soldiers * config.SelfSoldierRatio);
        if (soldierCount < config.MinimumSoldiers) soldierCount = config.MinimumSoldiers;
        if (soldierCount > helperCastle.soldiers) soldierCount = helperCastle.soldiers;

        return this._buildData(helperCastle, soldierCount, {
            requireMinimumEquipmentStock: true,
            flags
        });
    }

    createAutoClanReinforcement(helperCastle, relation, helperDaimyo, flags = {}) {
        const config = this._getConfig();
        const duty = helperDaimyo ? helperDaimyo.duty : 50;
        const sentiment = relation ? relation.sentiment : 0;
        const rate = (sentiment + duty) / config.AllyRateDivisor;
        let soldierCount = Math.floor(helperCastle.soldiers * rate);
        soldierCount = Math.max(config.MinimumSoldiers, Math.min(soldierCount, helperCastle.soldiers));

        return this._buildData(helperCastle, soldierCount, {
            requireMinimumEquipmentStock: false,
            flags
        });
    }
    createAutoKunishuReinforcement(kunishu, helperCastle, relationValue, flags = {}) {
        const config = this._getConfig();
        const rate = relationValue / config.KunishuRateDivisor;
        let soldierCount = Math.floor(kunishu.soldiers * rate);
        soldierCount = Math.max(config.MinimumSoldiers, Math.min(soldierCount, kunishu.soldiers));

        const bushos = this._selectByStrength(
            this.game.kunishuSystem.getKunishuMembers(kunishu.id),
            soldierCount
        );
        soldierCount = TroopAllocationService.clampArmySoldiers(soldierCount, bushos, kunishu.soldiers);
        const data = {
            castle: helperCastle,
            kunishuId: kunishu.id,
            bushos,
            soldiers: soldierCount,
            rice: soldierCount * config.RicePerSoldier,
            horses: 0,
            guns: 0,
            ...flags,
            morale: kunishu.morale ?? 50,
            training: kunishu.training ?? 50
        };
        kunishu.soldiers = Math.max(0, kunishu.soldiers - soldierCount);
        return data;
    }

    createManualCastleReinforcement(helperCastle, bushos, resources, flags = {}) {
        const selectedBushos = Array.isArray(bushos) ? bushos : [];
        const soldiers = TroopAllocationService.clampArmySoldiers(resources.soldiers, selectedBushos, helperCastle.soldiers);
        const data = {
            castle: helperCastle,
            bushos: selectedBushos,
            soldiers,
            rice: Math.max(0, Number(resources.rice) || 0),
            horses: Math.max(0, Number(resources.horses) || 0),
            guns: Math.max(0, Number(resources.guns) || 0),
            ...flags,
            morale: helperCastle.morale ?? 50,
            training: helperCastle.training ?? 50
        };
        this._consumeCastleResources(helperCastle, data);
        return data;
    }

    // 攻守の持参金は、要請ではなく援軍データが成立した時にだけ支払う。
    // 金額の計算・受諾判断は DiplomacyManager、実際の負担確定はここに集約する。
    payAcceptedOffer(requesterCastle, gold) {
        if (gold > 0) requesterCastle.gold -= gold;
    }

    // 編成時には武将の行動済み状態を変更しないため、取消でも資源だけを戻す。
    // 委任援軍の拒否時に限る既存の在庫上限適用は呼出元から指定する。
    restoreCastleReinforcement(data, stockLimit = Infinity) {
        if (!data || !data.castle) return;
        const castle = data.castle;
        for (const key of ['soldiers', 'rice', 'horses', 'guns']) {
            castle[key] = Math.min(stockLimit, (castle[key] || 0) + (Number(data[key]) || 0));
        }
    }

}

window.ReinforcementService = ReinforcementService;
