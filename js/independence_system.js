/**
 * independence_system.js
 * 城主の裏切り（独立・寝返り・謀反）システム
 */

class IndependenceSystem {
    constructor(game) {
        this.game = game;
    }

    // 独立・寝返り・謀反では会話／戦闘演出をまたぐため、旧ゲームの
    // 非同期処理がタイトル復帰・ロード後の画面や勢力を操作しないようにする。
    _captureIndependenceFlow() {
        const turnManager = this.game && this.game.turnManager;
        const expectedYear = this.game.year;
        const expectedMonth = this.game.month;
        const generation = turnManager && typeof turnManager.captureTurnFlowGeneration === 'function'
            ? turnManager.captureTurnFlowGeneration() : null;
        return () => this.game.year === expectedYear
            && this.game.month === expectedMonth
            && (generation === null || !turnManager
                || typeof turnManager.isTurnFlowGenerationCurrent !== 'function'
                || turnManager.isTurnFlowGenerationCurrent(generation));
    }

    _logIndependence(text, clanIds) {
        this.game.ui.log(text, {
            clanIds,
            category: 'independence',
            inferCurrentTurn: false
        });
    }

    /**
     * 独立・寝返り確定後に変化した大名家の派閥を再編する唯一の終端窓口。
     * 派閥の選出はFactionSystemが正本。途中での更新は親の勝敗処理に保留する。
     * 一つの家を重複して再編しない（同家を二重指定する特殊ケースも許容）。
     */
    _rebuildFactionsAfterRebellion(...clanIds) {
        const factions = this.game && this.game.factionSystem;
        if (!factions) return;
        const ids = new Set(clanIds.map(id => Number(id) || 0).filter(id => id > 0));
        ids.forEach(id => factions.updateFactions(id));
    }

    /**
     * 月末に呼び出されるメイン処理
     */
    async checkIndependence() {
        const isCurrentFlow = this._captureIndependenceFlow();
        const potentialRebels = this.game.castles.filter(c => {
            if (c.ownerClan === 0) return false; 
            if (!c.castellanId) return false; 
            const castellan = this.game.getBusho(c.castellanId);
            if (!castellan || castellan.isDaimyo) return false; 
            if (castellan.belongKunishuId > 0) return false;
            const clanCastles = this.game.getClanCastles(c.ownerClan);
            if (clanCastles.length <= 1) return false;
            return true;
        }).map(c => ({ castle: c, ownerClan: c.ownerClan, castellanId: c.castellanId }));

        const I = window.WarParams.Independence;
        const thresholdBase = I.ThresholdBase;
        const dutyDiv = I.ThresholdDutyDiv;
        const ambDiv = I.ThresholdAmbitionDiv;

        for (const candidate of potentialRebels) {
            if (!isCurrentFlow()) return;
            const { castle, ownerClan, castellanId } = candidate;
            // 前の拠点の独立・寝返りで、月末開始時の候補が別勢力や別城主へ
            // 変わることがある。古い候補で同月中に二度目の独立判定をしない。
            if (Number(castle.ownerClan) !== Number(ownerClan)
                || Number(castle.castellanId) !== Number(castellanId)
                || this.game.getClanCastles(ownerClan).length <= 1) continue;
            const castellan = this.game.getBusho(castellanId);
            const daimyo = this.game.getClanDaimyo(ownerClan);
            if (!castellan || !daimyo) continue;
            if (daimyo.factionId !== 0 && castellan.factionId === daimyo.factionId) continue; 

            const threshold = thresholdBase + ((50 - castellan.duty) / dutyDiv) + ((castellan.ambition - 50) / ambDiv);
            if (castellan.loyalty <= threshold) {
                await this.calculateAndExecute(castle, castellan, daimyo, threshold);
                if (!isCurrentFlow()) return;
            }
        }
    }

    /**
     * 大名の総合ステータスによる補正値の計算 (200~400の範囲で -20~+20)
     */
    calcDaimyoPowerBonus(busho) {
        const total = busho.leadership + busho.strength + busho.politics + busho.diplomacy + busho.intelligence;
        const diff = total - 300;
        const clampedDiff = Math.max(-100, Math.min(100, diff));
        return (clampedDiff / 100) * 20;
    }

    /**
     * ★新機能：新しい主君への忠誠度を相性ベースで動的に計算する
     * 基礎値60 ＋ 相性ボーナス（最大50）で、最大100
     */
    calcNewLoyalty(busho, daimyo) {
        const affDiff = PersonnelRules.calcAffinityDiff(daimyo.affinity, busho.affinity);
        const loyaltyUp = 50 - affDiff;
        return Math.min(100, 60 + loyaltyUp);
    }

    async calculateAndExecute(castle, castellan, daimyo, threshold) {
        const I = window.WarParams.Independence;
        const probLoyalty = I.ProbLoyaltyFactor;
        const probAffinity = I.ProbAffinityFactor;
        const daimyoBonus = this.calcDaimyoPowerBonus(daimyo);
        const affinityDiff = PersonnelRules.calcAffinityDiff(castellan.affinity, daimyo.affinity);
        
        let prob = ((threshold - castellan.loyalty) * probLoyalty) + (affinityDiff * probAffinity) - (daimyoBonus * 2);
        
        // 大名と「一門」関係なら、独立する確率をグッと減らすおまじない！
        // 城主(castellan)と大名(daimyo)の家族ID(familyIds)に共通のものがあるか調べます
        const isFamily = castellan.familyIds.some(id => daimyo.familyIds.includes(id));
        if (isFamily) {
            prob = prob * 0.7; // 一門なら、独立する確率を７０％に減らします！
        }
        
        if (prob <= 0) return;
        if (Math.random() * 1000 < prob) {
            // ★変更：いきなり独立するのではなく、お家乗っ取りの作戦会議を開きます！
            await this.planCoupDetatOrRebellion(castle, castellan, daimyo);
        }
    }
    
    async executeRebellion(castle, castellan, oldDaimyo, intention = 'indep', forceTargetClanId = null, { deferFactionUpdate = false } = {}) {
        const isCurrentFlow = this._captureIndependenceFlow();
        const oldClanId = castle.ownerClan;
        
        // ★追加：誰が裏切ったか後で確認するために、今の「主家」の武将たちをメモしておきます！
        const oldClanBushoIds = this.game.getClanBushos(oldClanId).map(b => b.id);

        // ★追加：複数のお城が同時に寝返ったか調べるために、最初のお城の持ち主を全部メモしておきます！
        const initialClanMap = new Map();
        this.game.castles.forEach(c => initialClanMap.set(c.id, c.ownerClan));
        
        const I = window.WarParams.Independence;

        // --- ★追加：派閥主を神輿（みこし）に担ぐ処理 ---
        let rebellionLeader = castellan; // デフォルトは謀反を起こした城主
        let isProxyRebellion = false;    // 神輿担ぎかどうかを覚える旗

        // もし独立を起こす城主が派閥に属していて、なおかつ派閥主ではない場合
        if (castellan.factionId !== 0 && !castellan.isFactionLeader) {
            // 同じ大名家で、同じ派閥のリーダー（派閥主）を探す
            const factionLeader = this.game.getClanBushos(oldClanId).find(b => b.factionId === castellan.factionId && b.isFactionLeader && !b.belongKunishuId);
            if (factionLeader) {
                // 派閥主が、今の殿様よりも独立計画に賛同してくれるかを計算
                const { joinScore, stayScore } = this.calculateLoyaltyScores(factionLeader, castellan, oldDaimyo);
                
                // ★追加：派閥主自身も、独立・謀反に踏み切れるだけの野心や不満があるか判定します！
                const I = window.WarParams.Independence;
                const thresholdBase = I.ThresholdBase;
                const dutyDiv = I.ThresholdDutyDiv;
                const ambDiv = I.ThresholdAmbitionDiv;
                const probLoyalty = I.ProbLoyaltyFactor;
                const probAffinity = I.ProbAffinityFactor;

                const leaderThreshold = thresholdBase + ((50 - factionLeader.duty) / dutyDiv) + ((factionLeader.ambition - 50) / ambDiv);
                
                let leaderProb = 0;
                if (factionLeader.loyalty <= leaderThreshold) {
                    const daimyoBonus = this.calcDaimyoPowerBonus(oldDaimyo);
                    const affinityDiff = PersonnelRules.calcAffinityDiff(factionLeader.affinity, oldDaimyo.affinity);
                    leaderProb = ((leaderThreshold - factionLeader.loyalty) * probLoyalty) + (affinityDiff * probAffinity) - (daimyoBonus * 2);
                    
                    // 大名と「一門」関係なら確率を下げる魔法です
                    const isFamily = factionLeader.familyIds.some(id => oldDaimyo.familyIds.includes(id));
                    if (isFamily) {
                        leaderProb = leaderProb * 0.7;
                    }
                }

                // スコアで賛同し、かつ派閥主自身の決起確率のサイコロにも成功した場合のみ神輿になる！
                if (joinScore > stayScore && leaderProb > 0 && (Math.random() * 1000 < leaderProb)) {
                    rebellionLeader = factionLeader; // 派閥主が神輿になる！
                    isProxyRebellion = true;
                }
            }
        }

        // ★修正：独立・寝返り処理の途中で役職がリセットされても呼応するように、元の派閥IDを記憶しておきます！
        const leaderOriginalFactionId = rebellionLeader.factionId;
        
        // --- ★ここから：寝返り先を探す処理 ---
        let targetClanId = null;
        let targetDaimyo = null;
        let bestScore = -1;

        // ★追加：もし強制的な寝返り先（forceTargetClanId）が指定されていたら、無条件でそこに決めます！
        if (forceTargetClanId) {
            targetClanId = forceTargetClanId;
            targetDaimyo = this.game.getClanDaimyo(targetClanId);
        }
        // ★追加：独立志向(indep)でなければ、寝返り先を探します
        else if (intention !== 'indep') {
            // 相性の計算基準を rebellionLeader（神輿になる人物）に変更
            const oldAffinityDiff = PersonnelRules.calcAffinityDiff(rebellionLeader.affinity, oldDaimyo.affinity);

            for (const clan of this.game.clans) {
                if (clan.id === 0 || clan.id === oldClanId) continue; 
                const rel = this.game.getRelation(oldClanId, clan.id);
                if (!rel || rel.status !== '敵対') continue;
                
                // ★変更：その敵対大名が、起点の城から「地続きで繋がっている自勢力の城」と隣接しているか探します
                let isNear = false; // 最初は「近くない」としておきます
                
                // 起点の城から地続きで繋がっている自勢力の城のIDをすべて集めます！
                const connectedCastleIds = castle.getConnectedCastles(this.game);
                
                // 地続きの城を一つずつ調べます
                for (const connectedId of connectedCastleIds) {
                    const connectedCastle = this.game.getCastle(connectedId);
                    if (connectedCastle && connectedCastle.adjacentCastleIds) {
                        for (const adjId of connectedCastle.adjacentCastleIds) {
                            const adjCastle = this.game.getCastle(adjId);
                            if (adjCastle && adjCastle.ownerClan === clan.id) {
                                isNear = true; // 隣接する城の持ち主がこの敵対大名家なら「近い！」とメモします
                                break;
                            }
                        }
                    }
                    if (isNear) break; // 1つでも見つかればOKなので、探すのをやめます
                }
                
                // もし元の主家と隣接する城が1つもなかったら、この大名家は遠すぎるので無視（スキップ）します
                if (!isNear) continue;
                
                const enemyDaimyo = this.game.getClanDaimyo(clan.id);
                if (!enemyDaimyo) continue;

                // ★今回追加：自拠点（起点となるお城）と直接隣接しているかどうかも調べます！
                let isDirectlyNear = false;
                if (castle.adjacentCastleIds) {
                    for (const adjId of castle.adjacentCastleIds) {
                        const adjCastle = this.game.getCastle(adjId);
                        if (adjCastle && adjCastle.ownerClan === clan.id) {
                            isDirectlyNear = true;
                            break;
                        }
                    }
                }

                // ★変更：寝返り前の「そのままの敵対大名の戦力」を計算します
                let enemyCurrentPower = this.calcClanPower(clan.id);
                
                // 相性の計算基準を rebellionLeader に変更
                const enemyAffinityDiff = PersonnelRules.calcAffinityDiff(rebellionLeader.affinity, enemyDaimyo.affinity);
                let affinityBonus = 0;
                if (enemyAffinityDiff < oldAffinityDiff) {
                    affinityBonus = oldAffinityDiff - enemyAffinityDiff; 
                }

                // ★変更：元の主家の戦力による足切りをなくし、戦力が低い勢力でも寝返り先の候補に入れます
                // （戦力が大きいほど score が高くなり選ばれやすいのはそのままです）
                let score = enemyCurrentPower + affinityBonus;

                // ★今回追加：過去に調略を仕掛けてきた勢力なら、寝返りの点数をアップさせます！
                if (rebellionLeader.lastApproachedClanId === clan.id) {
                    score += 50; // ボーナスの点数です。バランスを見て調整してくださいね。
                }

                // ★今回追加：自拠点と直接隣接していない場合は、寝返りたい気持ち（スコア）を少し下げます！
                if (!isDirectlyNear) {
                    score -= 20; // マイナスする点数です。バランスを見て数字は好きに変えてみてくださいね。
                }

                if (score > bestScore) {
                    bestScore = score;
                    targetClanId = clan.id;
                    targetDaimyo = enemyDaimyo;
                }
            }
        }

        // ★追加：データが変わってマップの色がフライングで塗り替わるのを防ぐストッパーをかけます！
        this.game.isSuspendingColorUpdate = true;

        let isDefection = false;
        let newClanId;
        let newClanName;
        let nameChangeInfo = null;
        
        // ★ここから追加：寝返り先が決まったら、プレイヤーかどうかを確認します！
        if (targetClanId) {
            // ★変更：強制寝返り（総取り等）の場合は、面会イベントを省略して無条件で受け入れます！
            if (targetClanId === this.game.playerClanId && !forceTargetClanId) {
                // プレイヤー勢力なら面会イベントを呼び出します
                const isAccepted = await this.askPlayerForDefection(rebellionLeader, oldClanId);
                if (!isCurrentFlow()) return;
                // もし面会で「断る」を選んだら、寝返りは諦めて独立ルートに変更します
                if (!isAccepted) {
                    targetClanId = null;
                }
            }
        }
        // ★ここまで追加

        if (targetClanId) {
            isDefection = true;
            newClanId = targetClanId;
            const targetClan = this.game.getClan(targetClanId);
            newClanName = targetClan ? targetClan.name : "敵対大名";

            // ★追加：大名家が変わるので功績半分！
            if (castellan.clan !== 0 && castellan.clan !== newClanId) {
                castellan.achievementTotal = Math.floor((castellan.achievementTotal || 0) / 2);
            }
            this.game.affiliationSystem.transferClanRaw(castellan, newClanId, { syncSpouses: true });
            castellan.loyalty = this.calcNewLoyalty(castellan, targetDaimyo);
            this.game.castleManager.changeOwner(castle, newClanId);
            
        } else {
            newClanId = Math.max(...this.game.clans.map(c => c.id)) + 1;
            const newColor = this.generateDistinctColor(castle);
            
            // ★ライフシステムの一元管理魔法を呼び出して、大名就任時の改名と顔変更を行います！
            if (this.game.lifeSystem) {
                nameChangeInfo = this.game.lifeSystem.applyDaimyoNameAndFaceChange(rebellionLeader);
            }

            // ★新大名家の名前は神輿の人物ベース（改名後なら新しい名前が使われます）
            newClanName = rebellionLeader.clanNameStr;
            
            // ★新大名家の読み仮名も神輿の人物から取ります！
            const newClanYomi = rebellionLeader.clanYomiStr;

            const newClan = new Clan({
                id: newClanId, name: newClanName, yomi: newClanYomi, color: newColor, leaderId: rebellionLeader.id
            });

            // 外交再編は、参加武将の所属が確定してから DiplomacyManager に一括で任せる。
            // ここでは先に新勢力だけ登録し、旧家の外交データを直接編集しない。
            this.game.clans.push(newClan);

            rebellionLeader.isDaimyo = true;
            
            // ★追加：新しい大名が住んでいるお城のおまかせ（委任）を解除します
            const daimyoCastle = this.game.getCastle(rebellionLeader.castleId);
            if (daimyoCastle) {
                daimyoCastle.isDelegated = false;
            }

            // ★大名家が変わる（新設）ので功績半分！
            if (castellan.clan !== 0 && castellan.clan !== newClanId) {
                castellan.achievementTotal = Math.floor((castellan.achievementTotal || 0) / 2);
            }
            this.game.affiliationSystem.transferClanRaw(castellan, newClanId, { syncSpouses: true });
            if (castellan.id === rebellionLeader.id) {
                castellan.loyalty = 100;
            } else {
                castellan.loyalty = this.calcNewLoyalty(castellan, rebellionLeader);
            }
            this.game.castleManager.changeOwner(castle, newClanId);

        }

        // ★神輿（派閥主）本人の処遇
        // 派閥の呼応と遠方家臣の合流が終わるまで、脱出元の城主を選び直さない。
        let proxyLeaderSourceCastle = null;
        if (isProxyRebellion) {
            const leaderCastle = this.game.getCastle(rebellionLeader.castleId);
            // ★神輿（派閥主）も大名家が変わるので功績半分！
            if (rebellionLeader.clan !== 0 && rebellionLeader.clan !== newClanId) {
                rebellionLeader.achievementTotal = Math.floor((rebellionLeader.achievementTotal || 0) / 2);
            }
            if (rebellionLeader.isCastellan && leaderCastle) {
                // 派閥主がどこかの城主なら、その城も新勢力になる
                this.game.castleManager.changeOwner(leaderCastle, newClanId);
                this.game.affiliationSystem.transferClanRaw(rebellionLeader, newClanId, { syncSpouses: true });
                if (rebellionLeader.isDaimyo) {
                    rebellionLeader.loyalty = 100;
                } else {
                    rebellionLeader.loyalty = this.calcNewLoyalty(rebellionLeader, targetDaimyo);
                }
            } else {
                // 城主でない（どこかの城の部下）なら、脱出して起点の城に合流する
                if (leaderCastle && leaderCastle.id !== castle.id) {
                    proxyLeaderSourceCastle = leaderCastle;
                }
                this.game.affiliationSystem.transferClanRaw(rebellionLeader, newClanId, { syncSpouses: true });
                this.game.affiliationSystem.moveCastle(rebellionLeader, castle.id, {
                    deferCastleLordUpdate: true, deferUI: true
                });
                if (rebellionLeader.isDaimyo) {
                    rebellionLeader.loyalty = 100;
                } else {
                    rebellionLeader.loyalty = this.calcNewLoyalty(rebellionLeader, targetDaimyo);
                }
            }
        }

        // ★先に独立・寝返りのメインメッセージを作り、ログに出力します
        const oldClanName = this.game.getClan(oldClanId)?.name || "不明";
        let msg = "";
        
        const castellanNameStr = castellan.fullName;
        // 改名していれば古い名前を、していなければそのままの名前を表示用に使います
        const info = nameChangeInfo;
        const leaderNameStr = (info && info.isNameChanged) ? info.oldNameStr : rebellionLeader.fullName;
        
        // ★メッセージの出し分け
        if (isProxyRebellion) {
            if (isDefection) {
                if (forceTargetClanId) {
                    // 総取りなどによる強制合流の場合（神輿パターンの時）
                    msg = `${castle.name}の${leaderNameStr}は${newClanName}に臣従しました！`;
                } else {
                    // 通常の自発的な寝返りの場合
                    msg = `${oldClanName}の${castellanNameStr}が${leaderNameStr}を唆して${newClanName}に寝返りました！`;
                }
            } else {
                msg = `${oldClanName}の${castellanNameStr}が${leaderNameStr}を大名として擁立し、独立を宣言しました！`;
            }
        } else {
            if (isDefection) {
                if (forceTargetClanId) {
                    // 総取りなどによる強制合流の場合
                    msg = `${castle.name}の${leaderNameStr}は${newClanName}に臣従しました！`;
                } else {
                    // 通常の自発的な寝返りの場合
                    msg = `${oldClanName}の${leaderNameStr}が、${castle.name}ごと${newClanName}に寝返りました！`;
                }
            } else {
                msg = `${oldClanName}の${leaderNameStr}が、${castle.name}にて独立を宣言しました！`;
            }
        }

        // ★変更：独立して改名があった場合は、お知らせの文章を別にして記憶します
        let nameChangeMsg = "";
        if (info && info.isNameChanged && !isDefection) {
            nameChangeMsg = `大名となるにあたり、${info.oldNameStr}は「${info.newNameStr}」と名を改めました。`;
        }
        
        // ここで一番最初にログに書き込みます！（改名のログも別で書き込みます）
        this._logIndependence(msg, [oldClanId, newClanId]);
        if (nameChangeMsg !== "") {
            this._logIndependence(nameChangeMsg, [oldClanId, newClanId]);
        }

        // 独立・寝返りの同一処理中に旧主家への退避・捕虜解放が重なっても、
        // 退避先の仮城主を次の派閥呼応判定へ混入させない。最終配置後に一度だけ確定する。
        const deferredRebellionCastleLords = new Set();

        // 部下たちの去就
        // ★主君の基準を rebellionLeader にする
        // ★修正：記憶しておいた元の派閥ID(leaderOriginalFactionId)を渡して判定させます
        let captiveMsgs = await this.resolveSubordinates(castle, rebellionLeader, oldDaimyo, newClanId, oldClanId, leaderOriginalFactionId, deferredRebellionCastleLords);

        if (!isCurrentFlow()) return;

        // ★派閥主が別の城の城主だった場合、その城の部下たちも処遇を決定する
        if (isProxyRebellion && rebellionLeader.isCastellan) {
            const leaderCastle = this.game.getCastle(rebellionLeader.castleId);
            if (leaderCastle && leaderCastle.id !== castle.id) {
                const extraMsgs = await this.resolveSubordinates(leaderCastle, rebellionLeader, oldDaimyo, newClanId, oldClanId, leaderOriginalFactionId, deferredRebellionCastleLords);
                if (!isCurrentFlow()) return;
                if (extraMsgs.length > 0) captiveMsgs = captiveMsgs.concat(extraMsgs);
                deferredRebellionCastleLords.add(Number(leaderCastle.id));
            }
        }

        // ★基準を rebellionLeader にして派閥全体の呼応を処理
        // ★修正：記憶しておいた元の派閥ID(leaderOriginalFactionId)を渡して判定させます
        await this.resolveFactionWideRebellion(rebellionLeader, oldClanId, newClanId, oldDaimyo, leaderOriginalFactionId, deferredRebellionCastleLords);
        if (!isCurrentFlow()) return;
        this.resolveDistantFactionMembers(rebellionLeader, oldClanId, newClanId, oldDaimyo,
            leaderOriginalFactionId, deferredRebellionCastleLords);
        // 城主確定は全拠点の処遇・転任が終わってから一度だけ行う。
        // 独立の起点、旧拠点、呼応拠点、遠方家臣の出発元・到着先を同じ集合で扱う。
        deferredRebellionCastleLords.add(Number(castle.id));
        if (proxyLeaderSourceCastle) deferredRebellionCastleLords.add(Number(proxyLeaderSourceCastle.id));
        deferredRebellionCastleLords.forEach(id => {
            const affectedCastle = this.game.getCastle(id);
            if (affectedCastle) this.game.updateCastleLord(affectedCastle);
        });

        // 独立勢力の外交は、最終的に誰が新勢力へ残ったか確定してから再編する。
        // 寝返りは既存勢力へ合流するため対象外。
        if (!isDefection && this.game.diplomacyManager
            && typeof this.game.diplomacyManager.reorganizeRelationsAfterRebellion === 'function') {
            this.game.diplomacyManager.reorganizeRelationsAfterRebellion(oldClanId, newClanId);
        }

        // ★追加：裏切った武将たち全員を、元の大名の「宿敵」に登録します！（期間は120ヶ月）
        oldClanBushoIds.forEach(id => {
            const traitor = this.game.getBusho(id);
            if (traitor && traitor.clan === newClanId) {
                // すでに宿敵リストにいるか確認して、いなければ追加します
                if (!oldDaimyo.nemesisIds.includes(traitor.id)) {
                    oldDaimyo.nemesisList.push({ id: traitor.id, count: 120 });
                    oldDaimyo.nemesisIds.push(traitor.id);
                } else {
                    // すでにいる場合は、期間を120ヶ月に上書き（延長）してあげます
                    const nemesis = oldDaimyo.nemesisList.find(n => n.id === traitor.id);
                    if (nemesis && nemesis.count < 120) {
                        nemesis.count = 120;
                    }
                }
            }
        });

        // 独立・寝返り後は旧主家と新勢力の双方に所属の増減が発生する。
        // 途中の離反者移籍では選挙せず、両家の最終名簿で一度ずつ確定する。
        // 謀反の勝敗別処理では補正・仮派閥復旧の後まで親が保留する。
        if (!deferFactionUpdate) this._rebuildFactionsAfterRebellion(oldClanId, newClanId);
        
        // ★Round7：独立・寝返りで実際に値が変わった旧勢力と新勢力だけ威信を更新します。
        // 全勢力の再計算はイベント終了後の共通更新でも行われるため、演出直前の瞬間負荷を抑えます。
        if (typeof this.game.updateClanPrestige === 'function') {
            this.game.updateClanPrestige(oldClanId);
            if (Number(newClanId) !== Number(oldClanId)) {
                this.game.updateClanPrestige(newClanId);
            }
        } else if (typeof this.game.updateAllClanPrestige === 'function') {
            this.game.updateAllClanPrestige();
        }
        
        // ★ここから複数城に対応した演出魔法の始まりです！
        // 今回勢力が変わった城（独立・寝返りに参加した城）のIDをすべて集めます
        const changedCastleIds = [];
        this.game.castles.forEach(c => {
            const oldOwner = initialClanMap.get(c.id);
            if (oldOwner === oldClanId && c.ownerClan === newClanId) {
                changedCastleIds.push(c.id);
            }
        });
        // 万が一見つからなかったら起点のお城だけを入れます
        if (changedCastleIds.length === 0) changedCastleIds.push(castle.id);

        // まずは最初のメッセージを出します
        await this.game.ui.showDialogAsync(msg, false, 0);
        if (!isCurrentFlow()) return;

        // もし改名があった場合は、ここで続けて改名のダイアログを出します
        if (nameChangeMsg !== "") {
            await this.game.ui.showDialogAsync(nameChangeMsg, false, 0);
            if (!isCurrentFlow()) return;
        }

        // 画面を勝手に触られないようにバリアを張ります
        const mapPresentation = this.game.ui?.waitForThinkingPresentationMinimum?.();
        if (mapPresentation) {
            await mapPresentation;
            if (!isCurrentFlow()) return;
        }
        if (typeof this.game.ui.showMapGuard === 'function') this.game.ui.showMapGuard();

        // ★Round23：カメラ移動はplayBattleBlink側へ一元化。
        // ここで起点城へ先に動かすと、参加城群の中心へもう一度動いて二段階に見えるため削除しました。

        // お城の元の色と、新しい色を調べます
        let oldColor = { r: 255, g: 255, b: 255 };
        let newColorRgb = { r: 255, g: 255, b: 255 };
        const oldClanData = this.game.getClan(oldClanId);
        if (oldClanData && oldClanData.color && typeof DataManager !== 'undefined') oldColor = DataManager.hexToRgb(oldClanData.color);
        const newClanDataObj = this.game.getClan(newClanId);
        if (newClanDataObj && newClanDataObj.color && typeof DataManager !== 'undefined') newColorRgb = DataManager.hexToRgb(newClanDataObj.color);

        // 参加したお城をすべて同時にチカチカ点滅させます！
        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic('independence:blink_start');
        }
        const independenceBlinkCompleted = await this.game.ui.playBattleBlink(changedCastleIds, oldColor, newColorRgb, 1000);
        if (!isCurrentFlow()) return;
        if (independenceBlinkCompleted === false) {
            // 演出のみの中断なら独立処理の一時遮断を確実に解除する。
            this.game.isSuspendingColorUpdate = false;
            if (typeof this.game.ui.hideMapGuard === 'function') this.game.ui.hideMapGuard(true);
            return;
        }
        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic('independence:blink_done');
        }

        // ★点滅が終わったらストッパーを外して、新しい色を塗れるようにします。
        this.game.isSuspendingColorUpdate = false;

        // Round7:
        // 以前は白い発光Canvasを保持している「途中」で renderMap() を呼び、
        // 発光用バッファ＋勢力色ImageData＋新しいDOMが同時に存在していました。
        // 古いスマホではここがメモリ/GPUピークになるため、
        // 発光演出を完全に片付けてから地図更新を1回だけ行います。
        // 点滅CanvasのGPU解放にも1イベントループ分の隙間を与えます。
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!isCurrentFlow()) return;

        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic('independence:capture_start');
        }

        // ★Round10：通常の城制圧と同じタイミングで色を切り替えます。
        // 白い制圧エフェクトが最大になった瞬間(onHalfway)に下の勢力色を更新するため、
        // エフェクトが消えた時には既に新勢力色が見える状態になります。
        let colorUpdatedDuringCapture = false;
        const applyNewClanColor = () => {
            if (!isCurrentFlow() || colorUpdatedDuringCapture) return;
            colorUpdatedDuringCapture = true;
            if (this.game.ui && typeof this.game.ui.updateClanColors === 'function') {
                if (typeof this.game.writeSystemDiagnostic === 'function') this.game.writeSystemDiagnostic('independence:color_update:start');
                this.game.ui.updateClanColors();
                if (typeof this.game.writeSystemDiagnostic === 'function') this.game.writeSystemDiagnostic('independence:color_update:done');
            }
        };

        if (typeof this.game.ui.playCaptureEffect === 'function') {
            const independenceCaptureCompleted = await this.game.ui.playCaptureEffect(changedCastleIds, applyNewClanColor);
            if (!isCurrentFlow()) return;
            if (independenceCaptureCompleted === false) {
                if (typeof this.game.ui.hideMapGuard === 'function') this.game.ui.hideMapGuard(true);
                return;
            }
        } else {
            applyNewClanColor();
        }
        // 実装差やエフェクト中断があっても、色更新だけは必ず完了させます。
        applyNewClanColor();

        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic('independence:capture_done');
        }

        // 次のメッセージを出す前に、新しい色を1フレーム確実に描画させます。
        await new Promise(resolve => {
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
            else setTimeout(resolve, 0);
        });
        if (!isCurrentFlow()) return;

        // AI/月末処理中はフルrenderMap()を安全地点へまとめます。
        // 特にスマホ観戦は制圧演出直後に全城DOMを再生成するとGPU/DOMメモリの山ができるため、
        // 変わった城カードと勢力色だけを局所反映し、完全再描画は月次の安全地点へ延期します。
        if (this.game.ui && typeof this.game.ui.renderMap === 'function') {
            const isMobileWatch = !!(
                this.game.isProcessingAI && this.game.isWatchMode &&
                typeof document !== 'undefined' && document.body && !document.body.classList.contains('is-pc')
            );
            if (this.game.isProcessingAI && (!this.game.isWatchMode || isMobileWatch)) {
                this.game._aiDeferredMapRefresh = true;
                if (isMobileWatch && typeof this.game.ui.refreshCastleOwnershipPresentation === 'function') {
                    this.game.ui.refreshCastleOwnershipPresentation(changedCastleIds);
                    if (typeof this.game.writeSystemDiagnostic === 'function') {
                        this.game.writeSystemDiagnostic('independence:render_light_done');
                    }
                } else if (typeof this.game.writeSystemDiagnostic === 'function') {
                    this.game.writeSystemDiagnostic('independence:render_deferred');
                }
            } else {
                this.game.ui.renderMap();
                if (typeof this.game.writeSystemDiagnostic === 'function') {
                    this.game.writeSystemDiagnostic('independence:render_done');
                }
            }
        }
        // バリアを解除します
        if (typeof this.game.ui.hideMapGuard === 'function') this.game.ui.hideMapGuard(true);
        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic('independence:post_render');
        }
        // 追加のメッセージを作ります
        let extraMsg = "";
        if (!isDefection) {
            // 独立して大名になった時だけメッセージを入れます
            extraMsg = `${rebellionLeader.name}が大名となりました！`;
        }
        // 捕虜になった武将たちのお知らせがあれば追加します
        if (captiveMsgs && captiveMsgs.length > 0) {
            if (extraMsg !== "") {
                extraMsg += '\n\n';
            }
            extraMsg += captiveMsgs.join('\n');
        }
        // もし表示する文字が何かあれば、画面にメッセージを出します
        if (extraMsg !== "") {
            if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                this.game.writeSystemDiagnostic('independence:result_dialog_start');
            }
            await this.game.ui.showDialogAsync(extraMsg, false, 0);
            if (!isCurrentFlow()) return;
            if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                this.game.writeSystemDiagnostic('independence:result_dialog_done');
            }
        }

        // ★追加：自分の担当大名家から独立が起きて新大名家が誕生した場合に、どちらを担当するか選べる魔法！
        if (oldClanId === this.game.playerClanId && !isDefection) {
            // 現在の旧勢力の大名（討死して代替わりしている可能性も考慮）を探します
            const currentOldDaimyo = this.game.getClanDaimyo(oldClanId);
            if (currentOldDaimyo && rebellionLeader) {
                // 名前から「|」を取り除いて綺麗な表示にします
                const oldLeaderName = currentOldDaimyo.fullName;
                const newLeaderName = rebellionLeader.fullName;

                // ★変更：選んだ大名家のID（番号）を受け取るようにします
                const chosenClanId = await new Promise(resolve => {
                    const showSelectMenu = () => {
                        if (!isCurrentFlow()) { resolve(null); return; }
                        this.game.ui.showDialog("操作する勢力を選択してください。", false, null, null, {
                            choices: [
                                {
                                    label: oldLeaderName,
                                    className: 'btn-primary', // 緑色のボタン（旧勢力）
                                    onClick: () => confirmSelection(oldClanName, oldClanId)
                                },
                                {
                                    label: newLeaderName,
                                    className: 'btn-danger', // 赤色の警告ボタン（新勢力）
                                    onClick: () => confirmSelection(newClanName, newClanId)
                                }
                            ]
                        });
                    };

                    const confirmSelection = (targetClanName, targetClanId) => {
                        if (!isCurrentFlow()) { resolve(null); return; }
                        this.game.ui.showDialog(`${targetClanName}を操作します。本当によろしいですか？`, true, 
                            () => {
                                // 古い確認ボタンは新シナリオの操作勢力を書き換えない。
                                if (!isCurrentFlow()) { resolve(null); return; }
                                // ［この勢力を操作］を選んだら担当大名家を決定
                                this.game.playerClanId = targetClanId;
                                
                                // パネルを新しい担当勢力の情報で更新します（メニューの描画は消しました！）
                                if (this.game.ui) {
                                    this.game.ui.updatePanelHeader();
                                }
                                // 選んだIDを外に渡して約束（Promise）を終わらせます
                                resolve(targetClanId);
                            },
                            () => {
                                if (!isCurrentFlow()) { resolve(null); return; }
                                // ［戻る］なら最初の勢力選択へ一段戻ります。
                                showSelectMenu();
                            },
                            { okText: 'この勢力を操作', cancelText: '戻る' }
                        );
                    };

                    // 最初にメニューを呼び出します
                    showSelectMenu();
                });
                if (!isCurrentFlow()) return;

                // ★追加：メニューの選択が終わったあとに、ナレーションを表示します！
                if (chosenClanId === oldClanId) {
                    // 旧勢力を選んだ場合
                    await this.game.ui.showDialogAsync(`引き続き${oldClanName}を操作します。`, false, 0);
                } else {
                    // 新勢力を選んだ場合
                    await this.game.ui.showDialogAsync(`これ以降、${newClanName}を操作します。`, false, 0);
                }
            }
        }
    }

    // ★修正：独立処理中に派閥がリセットされても判定できるように、記憶した元の派閥ID(targetFactionId)をオプションで受け取れるようにします
    calculateLoyaltyScores(busho, newDaimyo, oldDaimyo, targetFactionId = null) {
        const affNew = PersonnelRules.calcAffinityDiff(busho.affinity, newDaimyo.affinity);
        const affOld = PersonnelRules.calcAffinityDiff(busho.affinity, oldDaimyo.affinity);
        let joinScore = (100 - affNew) * 2.0 + (busho.ambition * 0.5);
        let stayScore = (100 - affOld) * 2.0 + (busho.loyalty * 0.5);

        joinScore += this.calcDaimyoPowerBonus(newDaimyo);
        stayScore += this.calcDaimyoPowerBonus(oldDaimyo);

        if (busho.loyalty < 90) joinScore += (90 - busho.loyalty);
        joinScore += (50 - busho.duty) * 0.4;

        if (busho.factionId !== 0) {
            // ★修正：メモしておいた派閥IDが指定されていればそれを使い、なければ現在のIDを使います
            const leaderFaction = (targetFactionId !== null && targetFactionId !== 0) ? targetFactionId : newDaimyo.factionId;
            if (busho.factionId === leaderFaction) joinScore += 50;
            if (busho.factionId === oldDaimyo.factionId) stayScore += 50;
        }
        return { joinScore, stayScore };
    }

    async resolveSubordinates(castle, newDaimyo, oldDaimyo, newClanId, oldClanId, leaderOriginalFactionId = null, deferredCastleLordIds = null) {
        const subordinates = this.game.getCastleBushos(castle.id).filter(b => window.BushoStatusRules.isActiveClanMember(b, oldClanId) && b.id !== newDaimyo.id);
        const captives = [], joiners = [];
        const escapeCastles = this.game.castles.filter(c => c.ownerClan === oldClanId && c.id !== castle.id);
        
        subordinates.forEach(busho => {
            // ★修正：記憶しておいた元の派閥IDを渡します
            const { joinScore, stayScore } = this.calculateLoyaltyScores(busho, newDaimyo, oldDaimyo, leaderOriginalFactionId);
            if (joinScore > stayScore) {
                // ★大名家が変わるので功績半分！
                if (busho.clan !== 0 && busho.clan !== newClanId) {
                    busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
                }
                this.game.affiliationSystem.transferClanRaw(busho, newClanId, { syncSpouses: true });
                busho.loyalty = this.calcNewLoyalty(busho, newDaimyo);
                joiners.push(busho);
            } else {
                // ★反対派（寝返り・独立に追随しない場合）
                if (busho.duty >= 30) {
                    // 義理が高い武将の場合
                    if (escapeCastles.length > 0) {
                        // 逃げる城がある場合は脱出判定
                        if ((busho.strength + busho.intelligence) * (Math.random() + 0.5) > (newDaimyo.leadership + newDaimyo.intelligence) * 0.8) {
                            const target = escapeCastles[Math.floor(Math.random() * escapeCastles.length)];
                            // ★新しいお引越しセンターの魔法を使います！
                            if (deferredCastleLordIds) {
                                deferredCastleLordIds.add(Number(castle.id));
                                deferredCastleLordIds.add(Number(target.id));
                            }
                            this.game.affiliationSystem.moveCastle(busho, target.id,
                                deferredCastleLordIds ? { deferCastleLordUpdate: true, deferUI: true } : {});
                            if (!deferredCastleLordIds) this.game.updateCastleLord(target);
                        } else {
                            castle.samuraiIds = castle.samuraiIds.filter(id => id !== busho.id);
                            this.game.affiliationSystem.setCastleIdRaw(busho, 0); captives.push(busho);
                        }
                    } else {
                        // ★変更：逃げる城がない場合は、潔く野に下る（浪人になる）
                        // 独立の呼応判定が終わるまでは途中名簿で派閥を再編しない。
                        const departureCastleId = Number(busho.castleId) || 0;
                        this.game.affiliationSystem.becomeRonin(busho, 'desertion', {
                            deferFactionUpdate: true,
                            deferCastleLordUpdate: !!deferredCastleLordIds,
                            deferUI: !!deferredCastleLordIds
                        });
                        if (deferredCastleLordIds) {
                            if (departureCastleId > 0) deferredCastleLordIds.add(departureCastleId);
                            if (Number(busho.castleId) > 0) deferredCastleLordIds.add(Number(busho.castleId));
                        }
                        this._logIndependence(`  -> ${busho.name}は新体制に従わず、野に下りました。`, [oldClanId, newClanId]);
                    }
                } else {
                    // 義理が低い場合は、逃げる城があってもなくても消極的合流（節操なく従う）
                    // ★大名家が変わるので功績半分！
                    if (busho.clan !== 0 && busho.clan !== newClanId) {
                        busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
                    }
                    this.game.affiliationSystem.transferClanRaw(busho, newClanId, { syncSpouses: true });
                    busho.loyalty = Math.max(0, Math.min(40, this.calcNewLoyalty(busho, newDaimyo) - 50)); // 消極的合流は低めに設定
                    joiners.push(busho);
                }
            }
        });
        if (joiners.length > 0) this._logIndependence(`  -> ${castle.name}にて${joiners.length}名が追随しました。`, [oldClanId, newClanId]);
        return captives.length > 0 ? await this.handleCaptives(captives, oldClanId, newClanId, newDaimyo, deferredCastleLordIds) : [];
    }

    async resolveFactionWideRebellion(leader, oldClanId, newClanId, oldDaimyo, leaderOriginalFactionId = null, deferredCastleLordIds = null) {
        const isCurrentFlow = this._captureIndependenceFlow();
        // ★修正：記憶しておいた元の派閥IDを基準として使います
        const targetFactionId = (leaderOriginalFactionId !== null && leaderOriginalFactionId !== 0) ? leaderOriginalFactionId : leader.factionId;
        
        const otherCastles = this.game.castles.filter(c => c.ownerClan === oldClanId && c.castellanId !== 0 && c.castellanId !== leader.id);
        for (const castle of otherCastles) {
            if (!isCurrentFlow()) return;
            const busho = this.game.getBusho(castle.castellanId);
            if (busho && window.BushoStatusRules.isActiveClanMember(busho, oldClanId) && busho.factionId !== 0 && busho.factionId === targetFactionId && !busho.isDaimyo && !busho.isCommander && !busho.isFactionLeader) {
                // ★修正：記憶しておいた元の派閥IDを渡します
                const { joinScore, stayScore } = this.calculateLoyaltyScores(busho, leader, oldDaimyo, leaderOriginalFactionId);
                if (joinScore > stayScore) {
                    this._logIndependence(`  -> 呼応！${castle.name}の城主、${busho.name}が${leader.name}に与しました！`, [oldClanId, newClanId]);
                    this.game.castleManager.changeOwner(castle, newClanId);
                    // ★大名家が変わるので功績半分！
                    if (busho.clan !== 0 && busho.clan !== newClanId) {
                        busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
                    }
                    this.game.affiliationSystem.transferClanRaw(busho, newClanId, { syncSpouses: true });
                    busho.loyalty = this.calcNewLoyalty(busho, leader);
                    await this.resolveSubordinates(castle, leader, oldDaimyo, newClanId, oldClanId, leaderOriginalFactionId, deferredCastleLordIds);
                    if (!isCurrentFlow()) return;
                    if (deferredCastleLordIds) deferredCastleLordIds.add(Number(castle.id));
                    else this.game.updateCastleLord(castle);
                }
            }
        }
    }

    resolveDistantFactionMembers(newDaimyo, oldClanId, newClanId, oldDaimyo, leaderOriginalFactionId = null, deferredCastleLordIds = null) {
        // ★修正：記憶しておいた元の派閥IDを基準として使います
        const targetFactionId = (leaderOriginalFactionId !== null && leaderOriginalFactionId !== 0) ? leaderOriginalFactionId : newDaimyo.factionId;
        if (!targetFactionId || targetFactionId === 0) return; 
        
        const potential = this.game.getClanBushos(oldClanId).filter(b => window.BushoStatusRules.isActive(b) && !b.isCastellan && b.factionId === targetFactionId && !b.isDaimyo && !b.isCommander && !b.isFactionLeader);
        // 神輿に担がれた派閥主が元は城主でない場合、移動・所属変更後でも
        // 城主欄の再選出はこの処理より後になる。合流先は大名本人の現所在を正本とする。
        const mainCastle = this.game.getCastle(newDaimyo.castleId);
        if (!mainCastle || Number(mainCastle.ownerClan) !== Number(newClanId)) return;

        // 同一の独立に呼応した遠方家臣は、移動途中に城主を選び直さない。
        // 資格判定と追随確率は従来の各人ごとの計算を維持する。
        const joiners = [];
        potential.forEach(busho => {
            const { joinScore, stayScore } = this.calculateLoyaltyScores(busho, newDaimyo, oldDaimyo, leaderOriginalFactionId);
            if (joinScore > stayScore && Math.random() * 300 < joinScore) joiners.push(busho);
        });
        if (joiners.length === 0) return;

        // 所属と妻の同期は従来の共通窓口に任せる。移動の前に全員の所属を確定し、
        // 所在・在城履歴・城主更新は AffiliationSystem の一括移動に任せる。
        joiners.forEach(busho => {
            if (busho.clan !== 0 && busho.clan !== newClanId) {
                busho.achievementTotal = Math.floor((busho.achievementTotal || 0) / 2);
            }
            this.game.affiliationSystem.transferClanRaw(busho, newClanId, { syncSpouses: true });
            busho.loyalty = this.calcNewLoyalty(busho, newDaimyo);
        });
        this.game.affiliationSystem.moveCastleGroup(joiners, mainCastle.id,
            deferredCastleLordIds ? {
                deferCastleLordUpdate: true, affectedCastleLordIds: deferredCastleLordIds, deferUI: true
            } : {});
        joiners.forEach(busho => {
            this._logIndependence(`  -> ${busho.name}が拠点を脱出し、${newDaimyo.name}の元へ駆けつけました！`, [oldClanId, newClanId]);
        });
    }

    async handleCaptives(captives, oldClanId, newClanId, newDaimyo, deferredCastleLordIds = null) {
        const isCurrentFlow = this._captureIndependenceFlow();
        const returnCastles = this.game.castles.filter(c => c.ownerClan === oldClanId);
        // 捕縛時に所在を0へ外された武将は、解放時には通常の転任窓口から再配置する。
        // 旧拠点の城主フラグを他拠点へ持ち越さず、在城名簿・着任月・新城主を同じ正本で同期する。
        const releaseCaptive = p => {
            if (returnCastles.length > 0) {
                const target = returnCastles[Math.floor(Math.random() * returnCastles.length)];
                this.game.affiliationSystem.setClanIdRaw(p, oldClanId);
                if (deferredCastleLordIds) deferredCastleLordIds.add(Number(target.id));
                this.game.affiliationSystem.moveCastle(p, target.id, {
                    stayHistoryFromCastleId: 0,
                    ...(deferredCastleLordIds ? { deferCastleLordUpdate: true, deferUI: true } : {})
                });
            } else {
                // 捕虜の帰属が確定するまで派閥を再選出しない。
                this.game.affiliationSystem.becomeRonin(p, 'desertion', { deferFactionUpdate: true });
            }
        };
        let alertMsgs = [];
        for (const p of captives) {
            if (!isCurrentFlow()) return alertMsgs;
            if (oldClanId === this.game.playerClanId) {
                if (PersonnelRules.calcAffinityDiff(p.affinity, newDaimyo.affinity) > 60) {
                    // 処断の生死判定は従来どおり。死亡確定後の妻・婚姻・官位・在城・人質解除はLifeSystemが正本。
                    await this.game.lifeSystem.executeDeath(p, { deferFactionUpdate: true });
                    if (!isCurrentFlow()) return alertMsgs;
                    alertMsgs.push(`処断：${p.name}は処断されました。`);
                } else {
                    releaseCaptive(p);
                    alertMsgs.push(`解放：${p.name}は解放されました。`);
                }
            } else if (newClanId === this.game.playerClanId) {
                // ★プレイヤーの城に寝返った場合、戦争画面ではないので捕虜画面を出さず、逃がしてあげる魔法にします！
                releaseCaptive(p);
                alertMsgs.push(`${p.name}は元の主君のもとへ逃げ去りました。`);
            } else {
                if (Math.random() < 0.3) {
                    await this.game.lifeSystem.executeDeath(p, { deferFactionUpdate: true });
                    if (!isCurrentFlow()) return alertMsgs;
                }
                else releaseCaptive(p);
            }
        }
        return alertMsgs;
    }
    
    /**
     * 大名家の総戦力を計算する道具
     */
    calcClanPower(clanId) {
        let pop = 0, sol = 0, koku = 0, gold = 0, rice = 0;
        const clanCastles = this.game.getClanCastles(clanId);
        clanCastles.forEach(c => { 
            pop += c.population; sol += c.soldiers; koku += c.kokudaka; gold += c.gold; rice += c.rice; 
        });
        return Math.floor(pop / 2000) + Math.floor(sol / 20) + Math.floor(koku / 20) + Math.floor(gold / 50) + Math.floor(rice / 100);
    }
    
    /**
     * ★追加：イベント等で特定の行動（'indep': 独立, 'defect': 寝返り, 'coup': 謀反）を強制的に起こす魔法
     */
    async forceAction(castle, castellan, oldDaimyo, forceActionType) {
        await this.planCoupDetatOrRebellion(castle, castellan, oldDaimyo, forceActionType);
    }

    // =========================================================================
    // ★ここから追加：お家乗っ取りの作戦会議と、裏での決戦を行う魔法！
    // =========================================================================

    async planCoupDetatOrRebellion(castle, castellan, oldDaimyo, forceAction = null) {
        const isCurrentFlow = this._captureIndependenceFlow();
        // 1. まずは反乱のリーダー（神輿）を探します。
        let rebellionLeader = castellan;
        const oldClanId = castle.ownerClan;
        
        if (castellan.factionId !== 0 && !castellan.isFactionLeader) {
            const factionLeader = this.game.getClanBushos(oldClanId).find(b => b.factionId === castellan.factionId && b.isFactionLeader && !b.belongKunishuId);
            if (factionLeader) {
                const { joinScore, stayScore } = this.calculateLoyaltyScores(factionLeader, castellan, oldDaimyo);
                if (joinScore > stayScore) {
                    rebellionLeader = factionLeader;
                }
            }
        }

        // 2. 勢力内の全員を呼び出して、どっちの味方か振り分けます。
        const allMembers = this.game.getClanBushos(oldClanId).filter(b => window.BushoStatusRules.isActive(b));
        const totalMembers = allMembers.length;

        let rebelMembers = [];
        let daimyoMembers = [];

        // 全員が必ずどちらかに属するように、スコアの条件を少しずつ甘くしていくループです
        let thresholdOffset = 0;
        let allAssigned = false;

        while (!allAssigned && thresholdOffset < 100) {
            rebelMembers = [];
            daimyoMembers = [];

            for (const b of allMembers) {
                // 本人たちは確定で自分の陣営へ
                if (b.id === rebellionLeader.id) {
                    rebelMembers.push(b);
                    continue;
                }
                if (b.id === oldDaimyo.id) {
                    daimyoMembers.push(b);
                    continue;
                }

                // すでに派閥に属している場合
                if (b.factionId !== 0) {
                    // リーダーと同じ派閥なら反乱軍、それ以外はすべて主家（大名）軍
                    if (b.factionId === rebellionLeader.factionId) {
                        rebelMembers.push(b);
                    } else {
                        daimyoMembers.push(b);
                    }
                } else {
                    // 無所属の場合は、スコアで判定します（offset分だけ条件を緩和します）
                    const { joinScore, stayScore } = this.calculateLoyaltyScores(b, rebellionLeader, oldDaimyo);
                    if (joinScore + thresholdOffset > stayScore) {
                        rebelMembers.push(b);
                    } else {
                        daimyoMembers.push(b);
                    }
                }
            }

            if (rebelMembers.length + daimyoMembers.length === totalMembers) {
                allAssigned = true;
            } else {
                thresholdOffset += 5; // まだ迷っている人がいたら、条件を甘くして再計算
            }
        }

        // 3. ★改修：謀反・独立・寝返りのスコア計算と性格による判定
        const personality = rebellionLeader.personality || 'balanced';
        
        // 性格が隠遁者（hermit）の場合は野に下ります
        if (personality === 'hermit') {
            this._logIndependence(`【下野】${rebellionLeader.name}は野に下りました。`, [oldClanId]);
            this.game.affiliationSystem.becomeRonin(rebellionLeader);
            // もし神輿と城主が違う人物なら、城主も一緒に浪人にします
            if (castellan.id !== rebellionLeader.id && window.BushoStatusRules.isActive(castellan)) {
                this.game.affiliationSystem.becomeRonin(castellan);
            }
            return;
        }

        const rebelRatio = rebelMembers.length / totalMembers;
        let canCoup = false;

        // 性格によって、謀反を起こすために必要な味方の割合を変えます
        if (personality === 'aggressive') {
            if (rebelRatio >= 1 / 2) canCoup = true;
        } else if (personality === 'c' || personality === 'cautious') {
            if (rebelRatio >= 4 / 5) canCoup = true;
        } else {
            // balance, balanced など
            if (rebelRatio >= 2 / 3) canCoup = true;
        }

        // 野心と義理の数字を準備します（40より下、100より上は切り捨てます）
        const ambition = Math.max(40, Math.min(100, rebellionLeader.ambition ?? 70));
        const duty = Math.max(40, Math.min(100, rebellionLeader.duty ?? 70));

        let coupScore = 50;   // 謀反スコア
        let indepScore = 50;  // 独立スコア
        let defectScore = 50; // 寝返りスコア

        // 【野心による志向の計算】
        if (ambition >= 70) {
            const diff = ambition - 70;
            coupScore += diff;
            indepScore += diff;
            defectScore -= diff;
        } else {
            const diff = 70 - ambition;
            defectScore += diff;
            indepScore += Math.floor(diff / 2); // 独立志向も少しあります
            coupScore -= diff;
        }

        // 【義理による志向の計算】
        if (duty >= 70) {
            const diff = duty - 70;
            indepScore += diff;
            coupScore -= diff;
            defectScore -= diff;
        } else {
            const diff = 70 - duty;
            coupScore += diff;
            defectScore += diff;
            indepScore -= diff;
        }

        // 味方が足りなくて謀反できない場合は、謀反スコアを無くします
        if (!canCoup) {
            coupScore = -9999;
        }

        // 一番点数が高い行動を選びます（同点の場合は 謀反 ＞ 寝返り ＞ 独立 の順で優先します）
        let action = 'indep';
        let maxScore = indepScore;

        if (defectScore >= maxScore) {
            action = 'defect';
            maxScore = defectScore;
        }
        if (coupScore >= maxScore) {
            action = 'coup';
            maxScore = coupScore;
        }

        // ★追加：イベントから行動が強制指定された場合は、それを最優先します！
        if (forceAction) {
            action = forceAction;
        }
        
        // 決定した行動を実行します
        if (action === 'coup') {
            this._logIndependence(`${rebellionLeader.name}が主君である${oldDaimyo.name}に対し、謀反を起こしました。`, [oldClanId]);
            await this.game.ui.showDialogAsync(`${rebellionLeader.name}が主君である${oldDaimyo.name}に対し、謀反を起こしました！`);
            if (!isCurrentFlow()) return;

            // ★ここから追加：謀反の時もカメラを移動してチカチカさせます！
            // ただし、プレイヤー大名家の場合は野戦画面になるのでチカチカさせません！
            const isPlayerDaimyo = (oldClanId === this.game.playerClanId);
            
            if (!isPlayerDaimyo) {
                const mapPresentation = this.game.ui?.waitForThinkingPresentationMinimum?.();
                if (mapPresentation) {
                    await mapPresentation;
                    if (!isCurrentFlow()) return;
                }
                if (typeof this.game.ui.showMapGuard === 'function') this.game.ui.showMapGuard();
                
                // ★Round23：カメラ移動はplayBattleBlink側へ一元化し、二重移動を防ぎます。

                // 謀反に参加する城（反乱軍の城）をすべて集めます
                const rebelCastleIds = [];
                rebelMembers.forEach(b => {
                    if (b.castleId && !rebelCastleIds.includes(b.castleId)) {
                        rebelCastleIds.push(b.castleId);
                    }
                });
                if (rebelCastleIds.length === 0) rebelCastleIds.push(castle.id);

                // 元の色を調べて、謀反軍の仮の色（少し赤っぽく）と交互に点滅させます
                let oldColor = { r: 255, g: 255, b: 255 };
                let rebelColor = { r: 255, g: 100, b: 100 }; 
                const oldClanData = this.game.getClan(oldClanId);
                if (oldClanData && oldClanData.color && typeof DataManager !== 'undefined') oldColor = DataManager.hexToRgb(oldClanData.color);

                // 反乱軍の城をすべて同時に点滅させます！
                const rebellionBlinkCompleted = await this.game.ui.playBattleBlink(rebelCastleIds, oldColor, rebelColor, 1000);
                // 遷移後は旧謀反から新画面の入力ガードを解除しない。
                if (!isCurrentFlow()) return;
                if (typeof this.game.ui.hideMapGuard === 'function') this.game.ui.hideMapGuard(true);
                if (rebellionBlinkCompleted === false) return;
            }

            // 裏で野戦を行います！
            const warResult = await this.executeSecretFieldWar(daimyoMembers, rebelMembers, oldDaimyo, rebellionLeader);
            if (!isCurrentFlow()) return;
            const result = warResult.result;

            // ★追加：ここで野戦での総被害数を計算し、全拠点から割合で減らします！
            const totalDead = warResult.deadAttacker + warResult.deadDefender;
            if (totalDead > 0) {
                // 旧勢力（oldClanId）が持っている全てのお城を集めます
                const clanCastles = this.game.getClanCastles(oldClanId);
                const totalClanSoldiers = clanCastles.reduce((sum, c) => sum + c.soldiers, 0);
                
                if (totalClanSoldiers > 0) {
                    clanCastles.forEach(c => {
                        // そのお城が全体の兵士の中で何割を持っているかを計算し、被害数を割り振ります
                        const ratio = c.soldiers / totalClanSoldiers;
                        const lost = Math.floor(totalDead * ratio);
                        c.soldiers = Math.max(0, c.soldiers - lost);
                    });
                }
            }
            
            if (result === 'rebel_win') {
                // 【反乱軍の勝利】
                
                // ★追加：データが変わってマップの色がフフライングで塗り替わるのを防ぐストッパーをかけます！
                this.game.isSuspendingColorUpdate = true;
                
                // ★ここから修正：旧大名が討死するか追放されるかを判定します
                const currentYear = this.game.year;
                const oldDaimyoCastleId = Number(oldDaimyo.castleId);
                const isDaimyoDead = oldDaimyo.deathFlag === true || currentYear >= oldDaimyo.originalEndYear;

                // 討死時は大名としての死亡処理を維持し、通常の家督相続だけを省略する。
                // 追放時は死亡処理を通らないため、役職をここで解除する。

                if (isDaimyoDead) {
                    this._logIndependence(`反乱軍が勝利し、${oldDaimyo.name}は討死しました。`, [oldClanId]);
                    // 大名死亡処理（life_systemにお任せします）
                    await this.game.lifeSystem.executeDeath(oldDaimyo, { skipDaimyoSuccession: true, deferFactionUpdate: true, deferCastleLordUpdate: true });
                    if (!isCurrentFlow()) return;
                } else {
                    this._logIndependence(`反乱軍が勝利し、${oldDaimyo.name}は追放されました。`, [oldClanId]);
                    oldDaimyo.isDaimyo = false;
                    // 追放の場合は後で他の家臣と一緒に浪人として逃亡させます
                }

                // ★ここから追加：逃亡先の城を探す魔法です
                let escapeCastleId = castle.id; // 万が一見つからなかった時のために、今の城を覚えておきます
                const oldClanData = this.game.getClan(oldClanId);
                
                if (oldClanData) {
                    let candidateClans = [];
                    // 外交の箱（diplomacyValue）を調べて、敵対していない大名家をリストアップします
                    for (const targetIdStr in oldClanData.diplomacyValue) {
                        const targetId = Number(targetIdStr);
                        if (targetId === oldClanId) continue;
                        
                        const rel = oldClanData.diplomacyValue[targetId];
                        // 敵対していなければ、候補に入れます（仲の良さも一緒にメモします）
                        if (rel && rel.status !== '敵対') {
                            candidateClans.push({ id: targetId, sentiment: rel.sentiment });
                        }
                    }
                    
                    // 仲が良い順に並べ替えます
                    candidateClans.sort((a, b) => b.sentiment - a.sentiment);
                    
                    let targetCastles = [];
                    // 仲が良い大名家から順番に、城を持っているか調べます
                    for (const cClan of candidateClans) {
                        const cList = this.game.getClanCastles(cClan.id);
                        if (cList.length > 0) {
                            targetCastles = cList.slice(); // 共有の勢力別拠点索引は並べ替えず、逃亡先探索のローカル配列だけソートします
                            break; 
                        }
                    }
                    
                    // もし、仲の良い大名家が一つも城を持っていなかったら…敵以外の誰かの城を探します
                    if (targetCastles.length === 0) {
                        targetCastles = this.game.castles.filter(c => c.ownerClan !== oldClanId && c.ownerClan !== 0);
                    }
                    
                    // ターゲットの城が見つかったら、今の城から「一番近い城」を選びます
                    if (targetCastles.length > 0) {
                        targetCastles.sort((a, b) => {
                            const distA = Math.abs(castle.x - a.x) + Math.abs(castle.y - a.y);
                            const distB = Math.abs(castle.x - b.x) + Math.abs(castle.y - b.y);
                            return distA - distB;
                        });
                        escapeCastleId = targetCastles[0].id;
                    }
                }
                // ★逃亡先探しここまで
                
                // ★変更：主家側として戦って負けた武将たちを全員「浪人」にして、逃亡先に移動させます！（討死した大名本人は除外）
                const roninBushos = []; // 後で一門の子どもたちを探すためのメモ帳です
                const displacedCastleIds = new Set([Number(escapeCastleId), oldDaimyoCastleId]);
                daimyoMembers.forEach(b => {
                    if (b.id !== oldDaimyo.id || !isDaimyoDead) {
                        if (b.castleId) displacedCastleIds.add(Number(b.castleId));
                        // 逃亡先は謀反結果で既に確定している。通常の浪人の行先抽選を
                        // 二重に通さず、複数名の退去中は城主再任命を最後まで保留する。
                        this.game.affiliationSystem.becomeRonin(b, 'desertion', {
                            destinationCastleId: escapeCastleId,
                            deferCastleLordUpdate: true, deferFactionUpdate: true, deferUI: true
                        });
                        roninBushos.push(b);
                    }
                });
                // ★追加：主家や逃げた武将の「一門」で、まだ登場していない子どもたちを処理します！
                const unbornFamily = this.game.bushos.filter(b => {
                    if (!window.LifeStatusRules.isUnborn(b)) return false; // まだ登場していない人だけを探します
                    // 旧主家または所属未定の一門のみを扱い、別大名家だけでなく
                    // 別諸勢力へ登場予定の未登場者も敗残者として横取りしない。
                    if ((Number(b.clan) !== Number(oldClanId) && Number(b.clan) !== 0)
                        || Number(b.belongKunishuId || 0) !== 0) return false;

                    // 亡くなった旧大名の一門かチェック
                    const isFamilyOfOldDaimyo = b.familyIds.some(fId => oldDaimyo.familyIds.includes(fId));
                    // 逃げた武将たちの一門かチェック
                    const isFamilyOfRonin = roninBushos.some(ronin => b.familyIds.some(fId => ronin.familyIds.includes(fId)));
                    
                    return isFamilyOfOldDaimyo || isFamilyOfRonin;
                });
                
                unbornFamily.forEach(b => {
                    this.game.affiliationSystem.setClanIdRaw(b, 0); // ★まだ生まれていない武将も含め、大名家IDを0にして浪人として登場するようにします
                    
                    if (window.LifeStatusRules.canAppearEarly(b, currentYear)) {
                        // すでに生まれているなら、今すぐ元服して一緒に逃げます
                        this.game.affiliationSystem.setActivityStatusRaw(b, window.GameConstants.BushoStatus.RONIN); // 浪人にします
                        b.loyalty = 50;
                        b.isCastellan = false;
                        b.isDaimyo = false;
                        // お引越しセンターの魔法で、安全に逃亡先の城に入れます
                        this.game.affiliationSystem.enterCastle(b, escapeCastleId, {
                            deferCastleLordUpdate: true
                        });
                        // 謀反敗者とともに早期元服した一門は通常の年初登場を通らない。
                        // 生命Systemの既存式で登場時点の能力補正を一度だけ同期する。
                        this.game.lifeSystem?._syncPreBirthStatus?.(b, currentYear);
                        this.game.lifeSystem?.recalculateBushoAgeStats?.(b, currentYear);
                        
                        // フルネームから「|」を消して綺麗なお名前にします
                        const cleanName = b.name.replace('|', '');
                        this._logIndependence(`【逃亡】${cleanName}は一門の危機に元服を早め、行動を共にしました。`, [oldClanId]);
                    }
                });

                // ★安全装置：反乱リーダーが新しい大名になるため、軍団長バッジや派閥などの過去の役職を綺麗にリセットします！
                this.game.affiliationSystem.resetFactionData(rebellionLeader);
                rebellionLeader.isDaimyo = true;

                // ==========================================
                // ★ダミーで作った「新大名家」を解体し「旧大名家」に統合します！
                // ==========================================
                // 自動でダミー勢力（反乱リーダーが当主になっている別の勢力）を探し出します
                const dummyClan = this.game.clans.find(c => c.leaderId === rebellionLeader.id && c.id !== oldClanId && !c.isDestroyed);
                
                if (dummyClan) {
                    const newClanId = dummyClan.id;
                    
                    // 1. フライングで新勢力(newClanId)に変更された城を、全て旧勢力(oldClanId)に戻します
                    this.game.castles.forEach(c => {
                        if (c.ownerClan === newClanId) {
                            this.game.castleManager.setOwnerIdRaw(c, oldClanId);
                        }
                    });
                    
                    // 2. 同じく新勢力に変更された武将たちも、全て旧勢力に戻します
                    this.game.bushos.forEach(b => {
                        if (b.clan === newClanId) {
                            this.game.affiliationSystem.setClanIdRaw(b, oldClanId);
                        }
                    });

                    // 3. システムに誤って登録されたダミーの「新勢力」を消去（滅亡扱い）します
                    dummyClan.isDestroyed = true;
                }
                // ==========================================

                // ★追加：新しい大名が住んでいるお城のおまかせ（委任）を解除します
                const daimyoCastle = this.game.getCastle(rebellionLeader.castleId);
                if (daimyoCastle) {
                    daimyoCastle.isDelegated = false;
                }

                // ★ライフシステムの一元管理魔法を呼び出して、大名就任時の改名と顔変更を行います！
                let nameChangeInfo = null;
                if (this.game.lifeSystem) {
                    nameChangeInfo = this.game.lifeSystem.applyDaimyoNameAndFaceChange(rebellionLeader);
                }

                // 勢力名を変更
                const clan = this.game.getClan(oldClanId);
                if (clan) {
                    clan.name = rebellionLeader.clanNameStr;
                    
                    // ★読み仮名も一緒に変更します！
                    clan.yomi = rebellionLeader.clanYomiStr;
                    
                    clan.leaderId = rebellionLeader.id;

                    // 通常の家督相続と同じく、新政権の下で作戦と長期目標を再立案する。
                    this.game.aiOperationManager?.invalidateClanPlanning(oldClanId, { resetObjectives: true });

                    // 政権交代後の外交関係は DiplomacyManager が一元的に再編する。
                    // 旧来どおり友好度は反転し特殊関係は破棄するが、婚姻だけは
                    // 姫の実血縁一門が新政権に残っている場合に限って継承する。
                    if (this.game.diplomacyManager
                        && typeof this.game.diplomacyManager.reorganizeRelationsAfterRebellion === 'function') {
                        this.game.diplomacyManager.reorganizeRelationsAfterRebellion(
                            oldClanId, oldClanId, { preserveMarriageByFamily: true }
                        );
                    }
                }
                // 新当主・勢力名・最終在城名簿が確定してから城主を一度ずつ選出する。
                // 新当主の居城も含め、革新性による選考と任命履歴は所属Systemを正本とする。
                displacedCastleIds.add(Number(rebellionLeader.castleId));
                displacedCastleIds.forEach(id => {
                    const affectedCastle = this.game.getCastle(id);
                    if (affectedCastle) this.game.updateCastleLord(affectedCastle);
                });

                // 一括逃亡中は旧主家の派閥を途中選挙しない。
                // 新大名の就任が確定した最終名簿でのみ、所属と派閥主を一度再編する。
                this._rebuildFactionsAfterRebellion(oldClanId);

                // 勢力情報が変わったので威信を更新
                if (typeof this.game.updateAllClanPrestige === 'function') this.game.updateAllClanPrestige();

                // ★追加：ストッパーを外して、新しい色を塗れるようにします！
                this.game.isSuspendingColorUpdate = false;

                // 謀反成功時は大名家の色がそのまま引き継がれるため光る演出は不要です。
                // ただし古いスマホのAI観戦中は、月末処理の途中で全国DOMを再生成せず月初安全地点へまとめます。
                const isMobileWatch = !!(
                    this.game.isWatchMode && this.game.isProcessingAI &&
                    typeof document !== 'undefined' && document.body && !document.body.classList.contains('is-pc')
                );
                if (isMobileWatch) {
                    this.game._aiDeferredMapRefresh = true;
                    if (typeof this.game.writeSystemDiagnostic === 'function') {
                        this.game.writeSystemDiagnostic('rebellion:map:mobile_watch_deferred', daimyoCastle || null);
                    }
                } else if (this.game.ui && typeof this.game.ui.renderMap === 'function') {
                    this.game.ui.renderMap();
                    // 一括逃亡中のUI更新は保留したため、プレイヤー操作中に開いている
                    // 拠点パネルだけ最終配置に合わせて一度更新する。
                    if (!this.game.isProcessingAI && this.game.ui.currentCastle
                        && typeof this.game.ui.updatePanelHeader === 'function') {
                        this.game.ui.updatePanelHeader();
                    }
                }

                // 結果のメッセージを出します！
                const oldDaimyoNameStr = oldDaimyo.fullName;
                const info = nameChangeInfo;
                const leaderNameStr = (info && info.isNameChanged) ? info.oldNameStr : rebellionLeader.fullName;
                
                let resultMsg = "";
                if (isDaimyoDead) {
                    resultMsg = `${oldDaimyoNameStr}は討死しました！\n${leaderNameStr}が新たな大名となります！`;
                } else {
                    resultMsg = `${oldDaimyoNameStr}は追放されました！\n${leaderNameStr}が新たな大名となります！`;
                }
                await this.game.ui.showDialogAsync(resultMsg);
                if (!isCurrentFlow()) return;

                // ★変更：改名があった場合は、文章を分けてダイアログを出します
                if (info && info.isNameChanged) {
                    const nameChangeMsg = `大名となるにあたり、${info.oldNameStr}は「${info.newNameStr}」と名を改めました。`;
                    this._logIndependence(nameChangeMsg, [oldClanId]); // ログにも記録しておきます
                    await this.game.ui.showDialogAsync(nameChangeMsg);
                    if (!isCurrentFlow()) return;
                }

            } else if (result === 'daimyo_win') {
                // 【主家軍の勝利】
                await this.game.ui.showDialogAsync(`${oldDaimyo.name}が勝利をおさめ、首魁の${rebellionLeader.name}は自領に逃亡しました。`);
                if (!isCurrentFlow()) return;
                this._logIndependence(`${oldDaimyo.name}が勝利をおさめ、首魁の${rebellionLeader.name}は自領に逃亡しました。`, [oldClanId]);

                // 主家軍の勝利後も、反乱勢力の離脱が確定するまでは元の派閥を維持する。
                // 一時的に旧大名のisDaimyoを外して選挙すると、大名が派閥主になったまま残る。
                // 先に敗残側の独立を終え、残留する主家の最終名簿だけで再編する。
                await this.executeRebellion(castle, castellan, oldDaimyo, 'indep', null, { deferFactionUpdate: true });
                if (!isCurrentFlow()) return;

                // 勝利した主家側の功績優遇は派閥選出時だけ維持し、実功績には加算しない。
                // 大名は正式な役職のまま候補から除外し、再編はFactionSystemを正本とする。
                const loyalSurvivors = daimyoMembers.filter(b =>
                    Number(b.clan) === Number(oldClanId) && window.BushoStatusRules.isActive(b) && !b.isDaimyo);
                const originalAchievements = new Map();
                try {
                    loyalSurvivors.forEach(b => {
                        originalAchievements.set(b.id, b.achievementTotal || 0);
                        b.achievementTotal = (b.achievementTotal || 0) + 3000;
                    });
                    // 主家のみ戦勝時の一時功績補正で選出する。
                    this._rebuildFactionsAfterRebellion(oldClanId);
                } finally {
                    loyalSurvivors.forEach(b => {
                        b.achievementTotal = originalAchievements.get(b.id);
                    });
                }
                // 敗残者が創設した新家は、主家の特別な功績補正を適用せず別途確定する。
                if (Number(rebellionLeader.clan) !== Number(oldClanId)) {
                    this._rebuildFactionsAfterRebellion(rebellionLeader.clan);
                }

            } else {
                // 【引き分け】
                await this.game.ui.showDialogAsync(`決着は着かず、首魁の${rebellionLeader.name}は自領に逃亡しました。`);
                if (!isCurrentFlow()) return;
                this._logIndependence(`決着は着かず、首魁の${rebellionLeader.name}は自領に逃亡しました。`, [oldClanId]);

                // 引き分け時の仮派閥は独立呼応の判定専用。確率判定で旧家に残る
                // 反乱軍参加者まで、戦闘用IDを持った派閥家臣にしてはならない。
                const originalFactionStates = new Map(rebelMembers.map(b => [b.id, {
                    factionId: b.factionId, isFactionLeader: b.isFactionLeader
                }]));
                const dummyFactionId = rebellionLeader.factionId || 999;
                rebellionLeader.factionId = dummyFactionId;
                rebellionLeader.isFactionLeader = true;
                rebelMembers.forEach(b => {
                    b.factionId = dummyFactionId;
                });

                // 独立参加者の派閥は従来の所属変更窓口で消去される。
                // 参加しなかった旧家残留者だけを元の状態へ戻す。
                try {
                    await this.executeRebellion(castle, castellan, oldDaimyo, 'indep', null, { deferFactionUpdate: true });
                } finally {
                    rebelMembers.forEach(b => {
                        const original = originalFactionStates.get(b.id);
                        if (!original || Number(b.clan) !== Number(oldClanId)
                            || !window.BushoStatusRules.isActive(b) || b.factionId !== dummyFactionId) return;
                        b.factionId = original.factionId;
                        b.isFactionLeader = original.isFactionLeader;
                    });
                }
                if (!isCurrentFlow()) return;
                // 戦闘専用の仮派閥を復旧した後、旧主家と独立側の双方を最終名簿で再編する。
                this._rebuildFactionsAfterRebellion(oldClanId, rebellionLeader.clan);
            }

        } else {
            // スコア計算の結果、寝返りか独立に決まった場合の処理です
            await this.executeRebellion(castle, castellan, oldDaimyo, action);
        }
    }

    async executeSecretFieldWar(daimyoMembers, rebelMembers, oldDaimyo, rebellionLeader) {
        // 1. 大名と反乱リーダーを必ず総大将（一番最初）に置いて、残りのメンバーから強い順に4人を選びます
        const sortByStr = (a, b) => (b.leadership + b.strength) - (a.leadership + a.strength);
        
        const otherDaimyoMembers = daimyoMembers.filter(b => b.id !== oldDaimyo.id).sort(sortByStr).slice(0, 4);
        const daimyoTeamBushos = [oldDaimyo, ...otherDaimyoMembers];

        const otherRebelMembers = rebelMembers.filter(b => b.id !== rebellionLeader.id).sort(sortByStr).slice(0, 4);
        const rebelTeamBushos = [rebellionLeader, ...otherRebelMembers];

        // 2. 兵士数を「派閥の人数比」に合わせて、現在の勢力の総兵力を分け合います！
        const totalCount = daimyoMembers.length + rebelMembers.length;
        
        // 今のその大名家（旧主家）が持っている兵士の合計を調べます
        const currentTotalSoldiers = this.game.getClanTotalSoldiers(oldDaimyo.clan);
        
        // 調べた兵士の合計数を、それぞれの人数比で分け合います
        const daimyoTotalPool = Math.floor(currentTotalSoldiers * (daimyoMembers.length / totalCount));
        const rebelTotalPool = currentTotalSoldiers - daimyoTotalPool;

        // 各部隊に割り振る兵士数を計算して箱にしまいます
        const daimyoPerUnit = Math.floor(daimyoTotalPool / daimyoTeamBushos.length);
        const rebelPerUnit = Math.floor(rebelTotalPool / rebelTeamBushos.length);

        const daimyoAssignments = daimyoTeamBushos.map(b => ({
            busho: b,
            soldiers: daimyoPerUnit,
            troopType: 'ashigaru'
        }));

        const rebelAssignments = rebelTeamBushos.map(b => ({
            busho: b,
            soldiers: rebelPerUnit,
            troopType: 'ashigaru'
        }));

        // 3. 野戦システム(FieldWarManager)に渡すための「ダミーの戦場データ」を作ります
        // ポイント：ownerClan を -1（中立扱い）にすることで、プレイヤーが操作できない「完全なAI戦」になり、画面を隠したまま裏で超高速で戦ってくれます！
        // エラーが起きないように、出発元のお城などのダミーデータもしっかり持たせます！
        const isPlayerDaimyo = (oldDaimyo.clan === this.game.playerClanId);
        const defClanId = isPlayerDaimyo ? oldDaimyo.clan : -1;

        // この時点から、勢力名を「謀反武将の苗字＋家」にしてあげます
        const rebelClanName = rebellionLeader.clanNameStr;

        // ★追加：大名と謀反リーダーが現在いるお城のデータを探して、士気と訓練度を取り出します！
        const daimyoCastle = this.game.getCastle(oldDaimyo.castleId);
        const rebelCastle = this.game.getCastle(rebellionLeader.castleId);

        // 見つからなかった場合の保険として「50」を入れておきます
        const daimyoMorale = daimyoCastle ? daimyoCastle.morale : 50;
        const daimyoTraining = daimyoCastle ? daimyoCastle.training : 50;
        const rebelMorale = rebelCastle ? rebelCastle.morale : 50;
        const rebelTraining = rebelCastle ? rebelCastle.training : 50;

        const fakeWarState = {
            attacker: { 
                ownerClan: -1, 
                name: rebelClanName, 
                soldiers: rebelTotalPool,
                rice: Math.floor(rebelTotalPool * 1.0), // ★反乱軍の兵士数の1.0倍のお米を持たせます
                morale: rebelMorale,
                training: rebelTraining,
                isKunishu: false
            },
            defender: { 
                id: 0, 
                ownerClan: defClanId, 
                name: "主家軍", 
                soldiers: daimyoTotalPool,
                morale: daimyoMorale,
                training: daimyoTraining,
                isDelegated: false,
                isKunishu: false
            },
            sourceCastle: {
                id: 0,
                name: "決戦場",
                ownerClan: -1,
                isDelegated: false,
                isKunishu: false
            },
            defFieldRice: Math.floor(daimyoTotalPool * 1.0), // ★主家軍の兵士数の1.0倍のお米を持たせます
            atkAssignments: rebelAssignments,
            defAssignments: daimyoAssignments,
            deadSoldiers: { attacker: 0, defender: 0 },
            isKunishuSubjugation: false
        };

        // 4. 本物の野戦システムを呼び出して、見えないマス目の上で戦わせます！
        return new Promise((resolve) => {
            if (!this.game.fieldWarManager) {
                this.game.fieldWarManager = new window.FieldWarManager(this.game);
            }
            
            // プレイヤー大名の場合は通常の野戦画面が表示され、AI大名の場合は一瞬で結果が出ます
            this.game.fieldWarManager.startFieldWar(fakeWarState, (resultType) => {
                // ★追加：謀反の野戦（プレイヤー担当）が終わった時だけ、曲を元に戻します！
                if (window.AudioManager && isPlayerDaimyo) {
                    window.AudioManager.restoreMemorizedBgm();
                }

                // 結果を翻訳して返します
                // attacker = 反乱軍, defender = 主家軍
                let finalResult = 'draw';
                if (resultType === 'attacker_win' || resultType === 'defender_retreat') {
                    finalResult = 'rebel_win';
                } else if (resultType === 'attacker_lose' || resultType === 'attacker_retreat') {
                    finalResult = 'daimyo_win';
                }
                
                // ★変更：結果と一緒に、記録された被害の数も返します！
                resolve({ 
                    result: finalResult, 
                    deadAttacker: fakeWarState.deadSoldiers.attacker, 
                    deadDefender: fakeWarState.deadSoldiers.defender 
                });
            });
        });
    }
    
    /**
     * 新大名家用の色を生成する処理
     * （隣接度合いに応じてペナルティを変え、324パターンの固定色から最適な色を探索）
     */
    generateDistinctColor(castle) {
        const degree1Clans = new Set(); // 第1隣接（直接隣接 ＆ 旧主家）
        const degree2Clans = new Set(); // 第2隣接（第1隣接の隣）
        const degree3Clans = new Set(); // 第3隣接（第2隣接の隣）
        const degree4Clans = new Set(); // ★追加：第4隣接（第3隣接の隣）
        
        // 独立元の主家（元の持ち主）は絶対に避ける色として第1隣接に設定します
        if (castle.ownerClan !== 0) {
            degree1Clans.add(castle.ownerClan);
        }
        
        // 1. 独立する城に直接隣接する城の持ち主（第1隣接）を取得します
        if (castle.adjacentCastleIds) {
            for (const adjId of castle.adjacentCastleIds) {
                const adjCastle = this.game.getCastle(adjId);
                if (adjCastle && adjCastle.ownerClan !== 0) {
                    degree1Clans.add(adjCastle.ownerClan);
                }
            }
        }
        
        // 第2～第4隣接は「前段の勢力が持つ全城の、元データに記録された隣接先」から探す。
        // 第1隣接は上で旧主家も含めて確定済み。各段階で見つけた勢力は、
        // その段階の走査が終わってから除外集合へ加える（同じ段階の追加候補を省かない）。
        // ここでMapGraphの双方向補完を使うと旧来の色評価範囲が変わるため利用しない。
        const assignedClans = new Set(degree1Clans);
        const collectNextDegree = (sourceClans, destinationClans) => {
            for (const c of this.game.castles) {
                if (!sourceClans.has(c.ownerClan) || !c.adjacentCastleIds) continue;
                for (const adjId of c.adjacentCastleIds) {
                    const adjCastle = this.game.getCastle(adjId);
                    if (adjCastle && adjCastle.ownerClan !== 0 && !assignedClans.has(adjCastle.ownerClan)) {
                        destinationClans.add(adjCastle.ownerClan);
                    }
                }
            }
            for (const clanId of destinationClans) assignedClans.add(clanId);
        };
        collectNextDegree(degree1Clans, degree2Clans);
        collectNextDegree(degree2Clans, degree3Clans);
        collectNextDegree(degree3Clans, degree4Clans);

        // 生存している（城を持っている）大名家のリストを作ります
        const aliveClanIds = new Set(this.game.castles.filter(c => c.ownerClan !== 0).map(c => c.ownerClan));
        
        // 距離ごとに大名家の色を分ける箱を用意します
        const deg1Colors = [];
        const deg2Colors = [];
        const deg3Colors = [];
        const deg4Colors = []; // ★追加：第4隣接の色を入れる箱
        const otherColors = [];
        
        for (const clanId of aliveClanIds) {
            const clan = this.game.getClan(clanId);
            if (clan && clan.color) {
                const rgb = this.hexToRgb(clan.color);
                if (rgb) {
                    if (degree1Clans.has(clanId)) deg1Colors.push(rgb);
                    else if (degree2Clans.has(clanId)) deg2Colors.push(rgb);
                    else if (degree3Clans.has(clanId)) deg3Colors.push(rgb);
                    else if (degree4Clans.has(clanId)) deg4Colors.push(rgb); // ★追加
                    else otherColors.push(rgb);
                }
            }
        }
        
        let bestColor = "#ffffff";
        let maxScore = -1;
        
        // 色相(H)を36段階、彩度(S)を3段階、明度(L)を3段階の、合計324パターンを総当たりでテストします
        const s_values = [0.5, 0.75, 1.0];
        const l_values = [0.3, 0.5, 0.7];

        for (let i = 0; i < 36; i++) {
            const h = i / 36; 
            for (const s of s_values) {
                for (const l of l_values) {
                    const hex = this.hslToHex(h, s, l);
                    const rgb = this.hexToRgb(hex);
                    
                    // 各グループ（第1隣接など）の中で、一番似ている（距離が近い）色との差を計算する道具です
                    const calcMinDist = (colors) => {
                        let minDist = Infinity;
                        for (const exColor of colors) {
                            // 色の違いを計算します
                            const dist = Math.sqrt(Math.pow(rgb.r - exColor.r, 2) + Math.pow(rgb.g - exColor.g, 2) + Math.pow(rgb.b - exColor.b, 2));
                            if (dist < minDist) minDist = dist;
                        }
                        return minDist === Infinity ? 1000 : minDist; // 比較対象がいなければ満点（1000）
                    };

                    const dist1 = calcMinDist(deg1Colors);
                    const dist2 = calcMinDist(deg2Colors);
                    const dist3 = calcMinDist(deg3Colors);
                    const dist4 = calcMinDist(deg4Colors); // ★追加
                    const distOther = calcMinDist(otherColors);

                    // 点数計算：数字が大きいほど「他の勢力と色が違って見やすい」という意味になります。
                    // 近くの大名ほど「絶対に似てはいけない」のでそのままの厳しさで評価します。
                    // 遠くの大名はある程度似ていても仕方ないので、数字を水増しして甘く評価します。
                    const score = Math.min(
                        dist1,              // 第1隣接（旧主家含む）はそのまま（最重視）
                        dist2 * 1.2,        // 第2隣接は少し甘く
                        dist3 * 1.5,        // 第3隣接はさらに甘く
                        dist4 * 1.8,        // ★追加：第4隣接はさらに甘く
                        distOther * 2.0     // 遠方の大名はかなり甘く
                    );

                    // 一番点数が高かった（一番被らない）色をベストな色として記録します
                    if (score > maxScore) {
                        maxScore = score;
                        bestColor = hex;
                    }
                }
            }
        }
        
        return bestColor;
    }

    /**
     * HSLからHEXへの変換
     */
    hslToHex(h, s, l) {
        let r, g, b;
        if (s === 0) {
            r = g = b = l; 
        } else {
            const hue2rgb = (p, q, t) => {
                if (t < 0) t += 1;
                if (t > 1) t -= 1;
                if (t < 1 / 6) return p + (q - p) * 6 * t;
                if (t < 1 / 2) return q;
                if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
                return p;
            };
            const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
            const p = 2 * l - q;
            r = hue2rgb(p, q, h + 1 / 3);
            g = hue2rgb(p, q, h);
            b = hue2rgb(p, q, h - 1 / 3);
        }
        const toHex = x => Math.round(x * 255).toString(16).padStart(2, '0');
        return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    }

    /**
     * HEXからRGBへの変換
     */
    hexToRgb(hex) {
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16)
        } : null;
    }

    /**
     * ★追加：プレイヤー勢力に寝返ろうとした場合の面会処理
     */
    async askPlayerForDefection(rebellionLeader, oldClanId) {
        const isCurrentFlow = this._captureIndependenceFlow();
        return new Promise((resolve) => {
            const playerClan = this.game.getClan(this.game.playerClanId);
            const myDaimyo = this.game.getClanDaimyo(this.game.playerClanId);
            
            // 案内役の取得 (小姓など)
            let myCastle = null;
            if (myDaimyo) myCastle = this.game.getCastle(myDaimyo.castleId);
            if (!myCastle) myCastle = this.game.getClanCastles(this.game.playerClanId)[0];
            const nav = myCastle ? this.game.getNavigatorInfo(myCastle) : { faceIcon: 'unknown_face.webp', name: '小姓' };

            const oldClanName = this.game.getClan(oldClanId)?.name || "不明";
            const traitorNameStr = rebellionLeader.fullName;
            const myDaimyoNameStr = myDaimyo ? myDaimyo.fullName : '当主';

            // 寝返り希望者との直接会話も、面談・外交と同じ呼称正本を使います。
            // 将軍・官位・近親関係・同姓人物の識別をこのイベントだけ独自に組み立てません。
            const traitorCallName = (window.ConversationStandingRules
                && typeof window.ConversationStandingRules.getDiplomaticCallName === 'function')
                ? window.ConversationStandingRules.getDiplomaticCallName(this.game, rebellionLeader, myDaimyo)
                : `${rebellionLeader.familyNameStr || rebellionLeader.fullName || rebellionLeader.name || 'その者'}殿`;

            const greetMsg = `「${oldClanName}の${traitorNameStr}と申す者が殿を頼って参りました。お会いになりますか？」`;
            
            const doRejectFirst = () => {
                resolve(false);
            };

            const doAcceptFirst = async () => {
                if (!isCurrentFlow()) { resolve(false); return; }
                await this.game.ui.showDialogAsync(`「此度はお目通りをお許しいただき、恐悦至極に存じまする」`, false, 0, {
                    leftFace: rebellionLeader.faceIcon, leftName: traitorNameStr, isEvent: true
                });

                if (!isCurrentFlow()) { resolve(false); return; }
                await this.game.ui.showDialogAsync(`「うむ……${traitorCallName}。本日は何ゆえ参られたか」`, false, 0, {
                    leftFace: myDaimyo ? myDaimyo.faceIcon : 'unknown_face.webp', leftName: myDaimyoNameStr, isEvent: true
                });

                if (!isCurrentFlow()) { resolve(false); return; }
                await this.game.ui.showDialogAsync(`「はっ。${oldClanName}には愛想が尽き申した。拙者を${playerClan.name}の家臣にしてくだされ」`, false, 0, {
                    leftFace: rebellionLeader.faceIcon, leftName: traitorNameStr, isEvent: true
                });

                if (!isCurrentFlow()) { resolve(false); return; }
                this.game.ui.showDialog(`「${traitorNameStr}を家臣に加えますか？」`, true,
                    async () => { // 家臣に加える
                        if (!isCurrentFlow()) { resolve(false); return; }
                        await this.game.ui.showDialogAsync(`「よかろう。今後は当家の一員として働かれるがよい」`, false, 0, {
                            leftFace: myDaimyo ? myDaimyo.faceIcon : 'unknown_face.webp', leftName: myDaimyoNameStr, isEvent: true
                        });
                        if (!isCurrentFlow()) { resolve(false); return; }
                        await this.game.ui.showDialogAsync(`「ははっ。精一杯働きまする！」`, false, 0, {
                            leftFace: rebellionLeader.faceIcon, leftName: traitorNameStr, isEvent: true
                        });
                        resolve(isCurrentFlow());
                    },
                    async () => { // 断る
                        if (!isCurrentFlow()) { resolve(false); return; }
                        await this.game.ui.showDialogAsync(`「悪いが貴殿のことは信用できぬ。お引き取り願おう」`, false, 0, {
                            leftFace: myDaimyo ? myDaimyo.faceIcon : 'unknown_face.webp', leftName: myDaimyoNameStr, isEvent: true
                        });
                        if (!isCurrentFlow()) { resolve(false); return; }
                        await this.game.ui.showDialogAsync(`「残念なことですな……後悔なされますぞ」`, false, 0, {
                            leftFace: rebellionLeader.faceIcon, leftName: traitorNameStr, isEvent: true
                        });
                        resolve(false);
                    },
                    {
                        leftFace: nav.faceIcon, leftName: nav.name,
                        okText: '家臣に加える', okClass: 'btn-primary',
                        cancelText: '断る', cancelClass: 'btn-danger'
                    }
                );
            };

            this.game.ui.showDialog(greetMsg, true,
                doAcceptFirst,
                doRejectFirst,
                {
                    leftFace: nav.faceIcon, leftName: nav.name,
                    okText: '面会する', okClass: 'btn-primary',
                    cancelText: '断る', cancelClass: 'btn-secondary',
                    // 面会を断った時は次の会話へ続かず通常画面へ戻るため、確認を先に閉じます。
                    closeBeforeCancel: true
                }
            );
        });
    }
}