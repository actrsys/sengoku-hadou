# r1105 勢力単位の作戦白紙化の責務統合（2026-12-04 JST）

## 起点・判断
ライブラリのZIP/PATCH/MD/TXT再帰一覧441項目を全ページ照合（外部Google Drive再帰非対応）。最高版r1104完全版（1000エントリ、SHA-256 ca3c2231ea9918a6b72d484396c74b151f4b4e015813e371d552040e3b3a17c9）、内部版表記・CRC正常、展開済み全ファイルとのバイト一致確認。定期監査はr1100の12:01・13:01記録、現行設計・運用規約・技術リファレンス・r1104内部記録を参照。新規の確定不具合とはせず、専門部署の状態書換責務の整理を対象とする。

## 改修
AI軍団新設（AIStaffing.createNewLegionIfNeeded）、大名交代（LifeSystem.applyDaimyoChangeEffects）、勢力滅亡（LifeSystem.checkClanExtinction）の作戦辞書直接削除をAIOperationManager.invalidateClanPlanningへ統合。新設時は作戦のみ、交代・滅亡時は大目標も削除し、徴兵拠点・旧所領履歴・他家のデータを維持する既存の差を変更しない。呼出位置、軍団単位のclearLegionPlanning、所有変更時のonCastleOwnerChangedはそのまま。セーブ形式、ゲームルール、AI判断は無変更。軍団単位のAI出撃後の削除など別責務経路は今回対象外。常駐キャッシュ・互換ラッパーなし。

## 検証
Node v22.16.0。初回全回帰は旧模擬作戦管理を使用した軍団新設4件が失敗（1672成功、4失敗、1skip）。3件の本体回帰fixtureと独立随伴回帰fixtureを実AIOperationManagerに接続し直し、軍団新設r618・滅亡A-115の既存実経路で他家作戦・大目標・徴兵拠点・旧所領履歴の保持/破棄を検査。大名交代の実メソッドに生前/死亡継承の2条件を加え、共通窓口の一回呼出・保存対象4辞書の変化を検証。最終全回帰1677成功、0失敗、1skip（配布外フォント）。マニュアル検査、Excel/BIN全3組、主要数式存在64644件、配布正本検査合格。自然な長期観戦・実DB・全ブラウザ回帰・実機性能・旧版の独立全経路比較は未実施。台帳の新設なし。

## 配布差分
追加：docs/audits/r1105_clan_planning_invalidation_2026-12-04.md。
更新：docs/audits/README.md、index.html、js/config.js、js/ai_operation.js、js/ai_staffing.js、js/life_system.js、tests/run_tests.js、tests/legion_escort_regression.js。
削除：なし。data/fonts/空フォルダ維持。試験ログは配布外。
