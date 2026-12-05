/**
 * courtRank_system.js
 * 官位システムを一元管理するファイルです。
 */

class CourtRankSystem {
    constructor(game) {
        this.game = game;
        this.ranks = []; // ここに読み込んだ全ての官位データをしまっておきます
        
        // ★追加：朝廷が現在持っている（誰も持っていない）官位のIDリストです
        this.availableRanks = []; 
        
        // ★追加：特別な官位（征夷大将軍・左馬頭）のIDを一元管理する箱です！
        this.RANK_ID_SHOGUN = 1;
        this.RANK_IDS_CANDIDATE = [98, 99];
    }

    // CSVから読み込んだデータをセットする魔法です
    setRankData(data) {
        this.ranks = data;
        
        // ★追加：データがセットされたら、まずは全ての官位を朝廷の在庫に入れます
        this.availableRanks = this.ranks.map(r => r.id);
        
        // ★追加：その後、すでに武将が持っている官位を在庫から消す魔法を使います！
        this.syncAvailableRanks();
    }

    // ==========================================
    // ★ここから追加：官位の在庫管理システム
    // ==========================================
    
    // 全武将をチェックして、誰かが持っている官位を朝廷の在庫から消す魔法です
    syncAvailableRanks() {
        if (!this.game || !this.game.bushos) return;

        const usedRankIds = new Set();
        this.game.bushos.forEach(b => {
            // 死んでいない（活動中など）武将が持っている官位をチェックします
            if (!window.LifeStatusRules.isDead(b) && b.courtRankIds && b.courtRankIds.length > 0) {
                b.courtRankIds.forEach(id => usedRankIds.add(id));
            }
        });

        // 誰かが持っているIDは、朝廷の空きリスト(availableRanks)から外します
        this.availableRanks = this.availableRanks.filter(id => !usedRankIds.has(id));
    }

    // 武将が死んだ時などに、官位を朝廷に返す魔法です
    returnRank(rankId) {
        if (!this.availableRanks.includes(rankId)) {
            this.availableRanks.push(rankId);
        }
    }

    // 朝廷から武将に官位を与える魔法です（これから使います！）
    grantRank(busho, rankId) {
        const index = this.availableRanks.indexOf(rankId);
        // 朝廷がその官位を持っていれば
        if (index !== -1) {
            // 朝廷の在庫から消して…
            this.availableRanks.splice(index, 1);
            // 武将の持ち物リストに入れます！
            if (!busho.courtRankIds.includes(rankId)) {
                busho.courtRankIds.push(rankId);
            }
            return true; // 成功！
        }
        return false; // 朝廷が持っていなかったら失敗…
    }
    // ==========================================

    // 指定したIDの官位データを取り出す魔法です
    getRankData(id) {
        return this.ranks.find(r => r.id === id);
    }

    // 威信は保有する最高官位1件だけを反映する。順位・同格の選択は共通窓口に委ねる。
    getBushoRankBonus(busho) {
        return this.getHighestRankData(busho)?.gainPrestige ?? 0;
    }

    // 武将が持っている官位の中で、一番偉い（rankNoが小さい）官位データを返します。
    // 会話・威信などがrankNoを独自再解釈せず、この窓口を共用します。
    getHighestRankData(busho) {
        if (!busho || !busho.courtRankIds || busho.courtRankIds.length === 0) return null;
        let highest = null;
        for (const id of busho.courtRankIds) {
            const rank = this.getRankData(id);
            // 同順位なら従来の安定ソートと同じく先に保有していた官位を維持する。
            if (rank && (!highest || Number(rank.rankNo) < Number(highest.rankNo))) highest = rank;
        }
        return highest;
    }

    // 武将が持っている官位の中で、一番偉い官位名を返します。
    getHighestRankName(busho) {
        const rank = this.getHighestRankData(busho);
        return rank ? rank.rankName2 : "なし";
    }
    
    // ==========================================
    // ★ここから追加：朝廷への貢献度システム
    // ==========================================

    // 指定した大名家の「朝廷への貢献度」を調べる魔法です
    getContribution(clanId) {
        const clan = this.game.getClan(clanId);
        return clan ? (clan.courtContribution || 0) : 0;
    }

    // 貢献度に応じた連続的な限界獲得率を積分する。献上額の分割で効率を変えない。
    // 各直線区間では dC/dG = rate - slope * (C - start) を厳密に解く。
    calcContributionAfterTribute(current, goldAmount) {
        const { ContributionCap: cap, ContributionRatePoints: points } = GameConfig.Main.Court;
        let value = current;
        let remaining = goldAmount;
        if (value >= cap || remaining <= 0) return value;
        const [firstValue, firstRate] = points[0];
        if (value < firstValue) {
            const spent = Math.min(remaining, (firstValue - value) / firstRate);
            value += spent * firstRate;
            remaining -= spent;
        }
        for (let i = 1; i < points.length && remaining > 0; i++) {
            const [start, startRate] = points[i - 1];
            const [end, endRate] = points[i];
            if (value >= end) continue;
            const slope = (startRate - endRate) / (end - start);
            const rate = startRate - slope * (value - start);
            const cost = slope === 0 ? (end - value) / rate : Math.log1p(slope * (end - value) / endRate) / slope;
            if (remaining >= cost) {
                value = end;
                remaining -= cost;
            } else {
                value += slope === 0 ? remaining * rate : -rate * Math.expm1(-slope * remaining) / slope;
                remaining = 0;
            }
        }
        value = Math.min(cap, value + remaining * points[points.length - 1][1]);
        // 理論上の整数境界に残る浮動小数点誤差だけ除く。通常の端数は保存値に保持する。
        const nearest = Math.round(value);
        return Math.abs(value - nearest) < 1e-8 ? nearest : value;
    }

    addContribution(clanId, goldAmount) {
        const clan = this.game.getClan(clanId);
        if (!clan) return false;
        clan.courtContribution = this.calcContributionAfterTribute(clan.courtContribution || 0, goldAmount);
        return true;
    }

    // ★追加：指定した大名家の「朝廷からの信用」を調べる魔法です
    getTrust(clanId) {
        const clan = this.game.getClan(clanId);
        return clan ? (clan.courtTrust || 0) : 0;
    }

    // ★追加：朝廷からの信用を上げる魔法です
    addTrust(clanId, trustAmount) {
        const clan = this.game.getClan(clanId);
        if (!clan) return false;

        // 上限の1000を超えないように見張る魔法（Math.min）をかけておきます！
        clan.courtTrust = Math.min(1000, (clan.courtTrust || 0) + trustAmount);
        
        return true;
    }
    
    // ==========================================
    // ★月初めの官位授与チェック
    // ==========================================

    // ★武将の「優先官位ID」のリストを答えてくれる専用の窓口（魔法）です！
    getPreferredRankIds(busho) {
        if (!busho) return [];
        let preferredRankIds = [];
        const bushoId = Number(busho.id);
        const bushoName = busho.fullName;

        // 国主限定の優先官位
        if (busho.isCommander && !busho.isDaimyo) {
            if (bushoId === 1401002) preferredRankIds = [169]; // 木下秀吉: 筑前守
            else if (bushoId === 1006078) preferredRankIds = [132]; // 柴田勝家: 修理亮
            else if (bushoId === 1006117) preferredRankIds = [112]; // 丹羽長秀: 越前守
            else if (bushoId === 1006087) preferredRankIds = [179, 180]; // 滝川一益: 左近将監
            else if (bushoId === 1201003) preferredRankIds = [214]; // 明智光秀: 日向守
        }
        
        // 大名限定の優先官位
        if (busho.isDaimyo) {
            // 織田信長（ID:1006006、または名前で判定）
            if (bushoId === 1006006 || bushoName === '織田信長') {
                preferredRankIds = [46, 25, 26, 27, 28, 9, 10, 11, 12, 6, 5]; // 弾正大弼、参議、権大納言、内大臣、右大臣
            }
        }
        return preferredRankIds;
    }

    // 同家の大名、または所属軍団の現役国主が持つ下位官位だけを候補にする。
    // 軍団番号は勢力内番号。拠点に同居しているだけの他家武将へは渡さない。
    _collectTransferSources(busho, leader, getCastle) {
        const sources = new Map();
        const addDonor = donor => {
            if (!donor || donor.id === busho.id || !window.BushoStatusRules.isActiveClanMember(donor, busho.clan)) return;
            const highest = this.getHighestRankData(donor);
            if (!highest) return;
            for (const id of donor.courtRankIds) {
                const rank = this.getRankData(id);
                if (rank && rank.rankNo > highest.rankNo && id !== this.RANK_ID_SHOGUN && !this.RANK_IDS_CANDIDATE.includes(id)) {
                    sources.set(id, donor);
                }
            }
        };
        addDonor(leader);
        // 国主への譲渡は大名からのみ。一門・一般家臣は所属軍団の国主からも受けられる。
        if (!busho.isCommander && this.game.getLegionByClanNo) {
            const castle = getCastle();
            if (castle && Number(castle.ownerClan) === Number(busho.clan) && Number(castle.legionId) > 0) {
                const legion = this.game.getLegionByClanNo(busho.clan, castle.legionId);
                const commander = legion && this.game.getBusho(legion.commanderId);
                if (commander && commander.id !== leader.id) addDonor(commander);
            }
        }
        return sources;
    }

    // 保有IDを一度に移動する。朝廷在庫の返還・消費は発生させない。
    _transferRank(donor, recipient, rankId) {
        const index = donor.courtRankIds.indexOf(rankId);
        if (index < 0 || recipient.courtRankIds.includes(rankId) || this.availableRanks.includes(rankId)) return false;
        donor.courtRankIds.splice(index, 1);
        recipient.courtRankIds.push(rankId);
        return true;
    }

    // ★候補官位の中から領地などを考えて1つ選んで授与する共通の魔法
    selectAndGrantRank(busho, candidates, ownedProvinces, messages, transferSources = null) {
        if (!candidates || candidates.length === 0) return null;

        // 候補の中で「一番偉い（rankNoが一番小さい）ランク」を見つけます
        let bestRankNo = candidates[0].rankNo;
        const finalCandidates = [];
        for (const rank of candidates) {
            if (rank.rankNo < bestRankNo) {
                bestRankNo = rank.rankNo;
                finalCandidates.length = 0;
            }
            // 元の順序を保つことで同順位の乱数選択も従来と一致する。
            if (rank.rankNo === bestRankNo) finalCandidates.push(rank);
        }

        // ★優先官位のリストは、新しく作った専用の窓口から受け取ります！
        const preferredRankIds = this.getPreferredRankIds(busho);
        const bushoName = busho.fullName;

        let selectedRank = null;

        // もし優先官位が設定されていて、一番偉いランクの候補の中にそれが含まれていたら、それを確定で選びます
        if (preferredRankIds.length > 0) {
            const preferredCandidates = finalCandidates.filter(r => preferredRankIds.includes(r.id));
            if (preferredCandidates.length > 0) {
                // 複数ある場合（左近将監や参議など）はランダムに1つ選びます
                selectedRank = preferredCandidates[Math.floor(Math.random() * preferredCandidates.length)];
            }
        }

        // 優先官位が選ばれなかった場合は、通常通りの選び方をします
        if (!selectedRank) {
            // 史実優先を守り、同格では在庫を使わない再叙任を優先する。
            const transferable = transferSources ? finalCandidates.filter(r => transferSources.has(r.id)) : [];
            const selectable = transferable.length ? transferable : finalCandidates;
            // 領地と一致する「◯◯守」「◯◯介」を優先候補として探します
            const priorityRanks = selectable.filter(r => {
                const name = r.rankName2;
                if (!name || name === "隠岐守" || name === "秋田城介") return false;
                
                if (name.endsWith("守") || name.endsWith("介")) {
                    const provinceName = name.slice(0, -1);
                    return ownedProvinces.includes(provinceName);
                }
                return false;
            });

            if (priorityRanks.length > 0) {
                selectedRank = priorityRanks[Math.floor(Math.random() * priorityRanks.length)];
            } else {
                selectedRank = selectable[Math.floor(Math.random() * selectable.length)];
            }
        }

        // いよいよ官位を授与します！
        const donor = transferSources?.get(selectedRank.id);
        const granted = donor ? this._transferRank(donor, busho, selectedRank.id) : this.grantRank(busho, selectedRank.id);
        if (granted) {
            const rankFullName = selectedRank.rankName1 ? `${selectedRank.rankName1} ${selectedRank.rankName2}` : selectedRank.rankName2;
            
            const msg = donor ? `${donor.fullName}の推挙により、${bushoName}が${rankFullName}に叙されました。` : `朝廷より、${bushoName}が${rankFullName}に叙されました。`;
            messages.push(msg);
            this.game.ui.log(`【叙任】${msg}`, { clanIds: Number(busho.clan) > 0 ? [busho.clan] : [], category: 'court', inferCurrentTurn: false });
            
            return selectedRank.rankNo; // 新しくもらったランクの数字を返します
        }
        return null;
    }

    // 大名・家臣の月次叙任候補を同じ条件で抽出する。
    // 在庫は直前の授与・返還で変わるため、資格を満たす官位がある抽出時だけSetを作る。
    _collectPromotionCandidates(busho, currentRankNo, basePrestige, contribution, daimyoRankNo = null, meritMultiplier = GameConfig.Main.Court.CommanderFamilyMeritMultiplier, getTransferSources = null) {
        let available = null;
        const preferredRankIds = this.getPreferredRankIds(busho);
        return this.ranks.filter(r => {
            if (r.rankNo < 4 && !preferredRankIds.includes(r.id)) return false;
            if (this.RANK_IDS_CANDIDATE.includes(r.id)) return false;
            if (r.rankNo >= currentRankNo) return false;
            if (daimyoRankNo !== null) {
                if (r.rankNo < daimyoRankNo + GameConfig.Main.Court.MinimumRankGap) return false;
                if ((busho.achievementTotal || 0) < r.necessaryPrestige * meritMultiplier) return false;
            }
            if (!(basePrestige >= r.necessaryPrestige && contribution >= (r.necessaryPrestige * GameConfig.Main.Court.ContributionRequirementMultiplier))) return false;
            if (!available) available = new Set(this.availableRanks);
            return available.has(r.id) || (getTransferSources !== null && getTransferSources().has(r.id));
        });
    }

    processMonthlyPromotions() {
        let messages = [];

        if (!this.game || !this.game.clans) return messages;

        this.game.clans.forEach(clan => {
            if (clan.id === 0) return; // 空き家（中立）はチェックしません

            const leader = this.game.getBusho(clan.leaderId);
            if (!leader || window.LifeStatusRules.isUnavailable(leader)) return;

            // 当主の現在の最高ランクを調べます (rankNoは小さいほど偉い)
            let currentMaxRankNo = this.getHighestRankData(leader)?.rankNo ?? 20;

            // ★もし当主が「左馬頭」を持っていて、朝廷に「征夷大将軍」が空いていたら特別に就任する魔法！
            if (leader.courtRankIds && this.RANK_IDS_CANDIDATE.some(id => leader.courtRankIds.includes(id))) {
                if (this.availableRanks.includes(this.RANK_ID_SHOGUN)) {
                    this.grantRank(leader, this.RANK_ID_SHOGUN);
                    
                    const samanoKamiId = leader.courtRankIds.find(id => this.RANK_IDS_CANDIDATE.includes(id));
                    leader.courtRankIds = leader.courtRankIds.filter(id => id !== samanoKamiId);
                    this.returnRank(samanoKamiId);
                    
                    const leaderName = leader.fullName;
                    const msg = `${leaderName}が征夷大将軍に就任しました。`;
                    messages.push(msg);
                    this.game.ui.log(`【叙任】${msg}`, { clanIds: [clan.id], category: 'court', inferCurrentTurn: false });
                    return;
                }
            }

            // 威信と貢献度を取得
            const basePrestige = clan.basePrestige || 0;
            const contribution = clan.courtContribution || 0;

            // ------------------------------------------
            // 1. 大名の官位チェック
            // ------------------------------------------
            const candidates = this._collectPromotionCandidates(leader, currentMaxRankNo, basePrestige, contribution);

            // 候補がない場合は領国を参照する必要がない。
            if (candidates.length > 0) {
                // 大名家が所有しているお城の国名を集めます
                const clanCastles = this.game.getClanCastles ? this.game.getClanCastles(clan.id) : [];
                const ownedProvinces = [];
                clanCastles.forEach(c => {
                    if (c.province) {
                        const pName = c.province.replace(/国$/, '');
                        if (!ownedProvinces.includes(pName)) ownedProvinces.push(pName);
                    }
                });

                // 共通の魔法を呼び出して、大名に官位を授与します
                const newDaimyoRankNo = this.selectAndGrantRank(leader, candidates, ownedProvinces, messages);
                if (newDaimyoRankNo !== null) {
                    currentMaxRankNo = newDaimyoRankNo;
                }
            }

            // ------------------------------------------
            // 2. 家臣の官位チェック（大名が官位を持っている場合のみ）
            // 同一武将は一度だけ。国主→一門→一般家臣、各区分内は功績順（同点は名簿順）。
            // 一門はFamilyLinkerの派生一門IDを使用し、他家・未登場者を含めない。
            // ------------------------------------------
            if (currentMaxRankNo < 20) {
                const rules = GameConfig.Main.Court;
                const familyIds = leader.familyIds || [];
                const groups = [[], [], []];
                for (const busho of this.game.getClanBushos(clan.id)) {
                    if (busho.id === leader.id || busho.isDaimyo || !window.BushoStatusRules.isActiveClanMember(busho, clan.id)) continue;
                    const group = busho.isCommander ? 0 : (busho.familyIds || []).some(id => familyIds.includes(id)) ? 1 : 2;
                    groups[group].push(busho);
                }
                groups.forEach((group, index) => {
                    const multiplier = index === 2 ? rules.RetainerMeritMultiplier : rules.CommanderFamilyMeritMultiplier;
                    group.sort((a, b) => (b.achievementTotal || 0) - (a.achievementTotal || 0));
                    for (const busho of group) {
                        const currentRank = this.getHighestRankData(busho)?.rankNo ?? 20;
                        // 資格を満たす在庫外候補があるときだけ譲渡元を調べる。選択まで同じ局所結果を使う。
                        let castle;
                        const getCastle = () => {
                            if (castle === undefined) castle = (this.game.castles ? this.game.getCastle(busho.castleId) : null) || null;
                            return castle;
                        };
                        let transferSources = null;
                        const getTransferSources = () => {
                            if (transferSources === null) transferSources = this._collectTransferSources(busho, leader, getCastle);
                            return transferSources;
                        };
                        const candidates = this._collectPromotionCandidates(busho, currentRank, basePrestige, contribution, currentMaxRankNo, multiplier, getTransferSources);
                        if (candidates.length === 0) continue;
                        const province = getCastle()?.province;
                        const provinces = province ? [province.replace(/国$/, '')] : [];
                        this.selectAndGrantRank(busho, candidates, provinces, messages, transferSources);
                    }
                });
            }
        });

        return messages;
    }
    
    // ==========================================
    // ★ここから追加：朝廷コマンドの実行処理（command_system.jsからのお引っ越し）
    // ==========================================
    
    // ★追加：貢物による「信用」の上がり幅を計算する専用の魔法です！
    calcTributeTrustIncrease(gold, doer, isExecute = false) {
        if (isExecute) {
            doer.expDiplomacy = (doer.expDiplomacy || 0) + Math.floor(gold / 300);
        }
        return Math.max(1, Math.floor(gold * (doer.diplomacy / 100) * 0.15));
    }

    // ★追加：朝廷和睦による経験値を計算・加算する専用の魔法です！
    calcCourtTruceExp(doer, isExecute = false) {
        if (isExecute) {
            doer.expDiplomacy = (doer.expDiplomacy || 0) + 5;
        }
        return 5;
    }

    // ★追加：貢物をした使者の「功績」の上がり幅を計算する専用の魔法です！
    calcTributeAchievement(gold) {
        return 5 + Math.floor(gold / 500);
    }

    // 朝廷に貢物を贈る魔法！
    executeTribute(doerId, gold) {
        const doer = this.game.getBusho(doerId);
        const castle = this.game.getCurrentTurnCastle();
        
        if (castle.gold < gold) {
            this.game.ui.showDialog("資金が足りません", false);
            return;
        }
        
        // お城の貯金箱からお金を減らします
        castle.gold -= gold;
        
        // 魔法で大名家の「朝廷への貢献度」をアップさせます！
        this.addContribution(this.game.playerClanId, gold);
        
        // ★差し替え：信用の上昇値を専門部署（自分自身）の魔法で出します！（ここで経験値も足します）
        const trustIncrease = this.calcTributeTrustIncrease(gold, doer, true);
        
        // 新しく作った魔法で、大名家の「朝廷からの信用」をアップさせます！
        this.addTrust(this.game.playerClanId, trustIncrease);
        
        // 使者は行動済みにします
        doer.isActionDone = true;
        // ★差し替え：実績のボーナスも専門部署の魔法で出します！
        PersonnelRules.addAchievement(doer, this.calcTributeAchievement(gold));
        this.game.factionSystem.updateRecognition(doer, 10);
        
        this.game.ui.showResultModal(
            `${doer.name}を使者として、朝廷に金${gold}を献上しました！`,
            null,
            null,
            () => {
                this.game.ui.updatePanelHeader();
                this.game.ui.renderCommandMenu();
            }
        );
    }
    
    // ★追加：朝廷和睦の実行処理を一元化（プレイヤー・AI共通）
    applyCourtTruce(doer, targetClanId, gold) {
        const castle = this.game.getCastle(doer.castleId);
        if (castle) castle.gold -= gold;
        
        this.addTrust(doer.clan, -500);
        this.calcCourtTruceExp(doer, true);
        // 和睦の外交状態は外交Systemへ委譲し、朝廷固有の友好度+30だけを指定する。
        this.game.diplomacyManager.applyTruceData(doer.clan, targetClanId, { sentimentDelta: 30 });

        doer.isActionDone = true;
        PersonnelRules.addAchievement(doer, Math.floor(doer.diplomacy * 0.2) + 10);
        if (this.game.factionSystem && this.game.factionSystem.updateRecognition) {
            this.game.factionSystem.updateRecognition(doer, 20);
        }
    }
    
    // 朝廷の信用を消費して強制的に和睦する魔法！
    executeCourtTruce(doerId, targetCastleId) {
        // メッセージのお仕事も外交システム側で一括管理するようにしたので、そちらを呼び出します
        this.game.diplomacyManager.executeDiplomacy(doerId, targetCastleId, 'court_truce', 2000);
    }
}