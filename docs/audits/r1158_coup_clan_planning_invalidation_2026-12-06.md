# r1158 謀反政権交代時の作戦白紙化・軍団解散後の再立案監査（2026-12-06 JST）

## 1. 対象
ライブラリ直下・日付フォルダ再帰全9ページ898項目を照合（Google Drive再帰非対応警告）。最高版r1157完全版92,223,611 B、SHA256 6870c8d71d917c836b4856d646342fb1c83aacdac244b40c51a2e37deb89fcd1、CRC正常、展開済み1052ファイル全バイト一致、追加・欠落0、config/indexの版一致。現行ARCHITECTURE・運用規約・技術リファレンスの関連節、r1105/r1153/r1156/r1157の内部記録、前回r1157独立監査、取得済み定期0500記録を照合。技術資料全文・最新定期監査全件の逐語再読は未完了。

## 2. 新規確定不具合1件と修正
通常相続ではLifeSystem.applyDaimyoChangeEffectsからAIOperationManager.invalidateClanPlanning(clanId,{resetObjectives:true})を呼び、同勢力の作戦・長期目標を白紙に戻している。謀反成功では新当主が国主ならAffiliationSystem.resetFactionData→CastleManager.disbandLegion→clearLegionPlanningが正常に作動するが、旧当主の直轄作戦・長期目標が残る。実謀反勝利処理を通したfixtureで旧当主の出撃元・目標・準備期間を持つ作戦が残留することを再現（r1157追加試験の白紙化assert失敗）。謀反では外交関係も再編されるため、新政権の下での再立案が必要。既存の大名交代時の作戦白紙化契約に合わせ、IndependenceSystemの謀反成功分岐でclan.leaderId確定直後に既存invalidateClanPlanningを一度呼ぶ。軍団解散時の作戦・徴兵拠点・長期目標の3種消去は従来どおり。存続する徴兵拠点と所領履歴、他家の作戦は保持。失敗した謀反で旧主の直轄作戦は白紙化しない。外交・忠誠・戦闘・城主任命式、AIの作戦立案式を変更しない。正本の計算・辞書削除を複製しない。

## 3. 検証
既存r1153回帰を拡充。旧当主の直轄、国主軍団、別家の同番号軍団の作戦、長期目標、徴兵拠点、所領履歴を設定。討死・追放・主家勝利・引き分け×貢献度3点=12条件合格。成功6条件では旧軍団席・軍団固有計画・徴兵拠点消去、旧政権の作戦と大目標白紙化、別家の計画と所領履歴維持、AIOperationManager.save/loadのJSON往復、翌月processMonthlyOperationsによる直轄の内政作戦生成・直轄化された拠点を含めた徴兵拠点の再選定、別家の同番号軍団の作戦進捗、解散軍団の不復活を検証。失敗・引き分け6条件は旧主の直轄作戦・大目標維持を確認。攻撃候補の評価・外交思考・諸勢力、戦闘結果はfixture。強制謀反指定を使う既存結合試験であり、自然観戦や全体SaveManager/実IndexedDB復元の試験ではない。TurnManagerの月末独立→月初四半期人事→作戦処理、SaveManagerのAI作戦保存/復元呼出は静的確認。r1157追加試験は白紙化assertで停止。修正後の独立試験および総合回帰1722成功0失敗1既存skip（配布外フォント）。マニュアル機械検査PASS、管理Excel/BIN全3対象完全一致、主要数式12126+26261+26261=64648件合格。

## 4. 継続事項
実ブラウザ、実IndexedDB、長期自然観戦、実戦闘、四半期人事での同月軍団再新設を含む謀反後の全体復元、旧技術資料の全行再読は未実施。次の候補は謀反の直前に保持していた旧政権の外交行動計画・軍団方針と月次再計画、または謀反後に四半期人事で同じ軍団番号を再利用する場合の全体保存復元。既存の台帳は今回更新していない。仮勢力復旧分岐は到達性未確定なので変更しない。

## 5. 配布差分
追加：docs/audits/r1158_coup_clan_planning_invalidation_2026-12-06.md。
更新：ARCHITECTURE.md、docs/audits/README.md、index.html、js/config.js、js/independence_system.js、tests/run_tests.js。
削除：なし。管理Excel・BIN・素材・CSS・セーブ形式・公開環境無変更。旧規則の責務を維持し当主交代時の作戦破棄を一貫させる最小改修。試験一時ファイルは配布外。
