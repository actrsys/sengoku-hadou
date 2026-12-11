# r1278 勢力色Canvasの再試行漏れ是正（UI-1278-01）

## 正本・規則
ChatGPTライブラリ再帰新着100件の最高版r1277完全版 `sengoku-hadou-main-r1277-map-canvas-context-recovery-complete.zip` (file_00000000e064820689d4b986fa49a331)、92,630,055 B、SHA-256 d75f8a8933c5252d5ad71d6ec1d13ecaac8f8d7e2dd20d21ca100a5b06ad0878。1178 ZIPエントリ（1177ファイル）、CRC正常、config/index r1277。21時台定期監査も同じSHA。後続ページ未確認・Drive再帰非対応警告。ARCHITECTUREの地図表示・寿命管理、MAINTENANCE_POLICY、TECHNICAL_REFERENCE §継続Canvas、r1276/1277と定期監査を照合。

## 再現・原因
`_isClanColorOverlayHealthy` は寸法・領土点のalphaのみを確認する。成功hashとDOM参照が失効していても、取得失敗などで旧画素が透明化しなければtrueになり、`recoverPersistentMapPresentation(false)` では再描画しない。雪には既存成功hash・同一DOMの判定がある。所有者変更直後にgetContextが一時nullを返す障害注入、または復元通知後の描画が続けて失敗する障害注入で、障害解除後も次の軽量復旧が旧色を保持することを再現。別途通常更新が呼ばれれば直るため永久に更新不能とは断定しない。

## 変更
`_isClanColorOverlayHealthy` に現行Canvasと成功記録の照合を追加。既存 `_invalidateMapOverlayPixels` と `recoverPersistentMapPresentation` に再試行を委ね、状態・タイマー・画素readback・個別例外を増やさない。正常なhashがある場合の画素健全性確認、背景休止、旧DOM照合、再提示順、初雪時の挙動は維持。戦闘・乱数・仕様・CSS・素材・データ無変更。

## 検証
- Chromium実Canvas 64×64、製品CSS、実UIMapメソッド。PC/通常スマホ/低メモリの各モードで勢力色・雪×旧DOM通知、休止中の復元通知、連続取得失敗を実行（18条件）。勢力色の所有者変更直後の不透明旧画素保持を各モードで追加（3条件）。合計21条件、旧版15合格6不一致、新版21合格0不一致。旧DOM通知は更新0、休止中は描画0、復帰後1回の描画と次回省略、連続失敗はhash無効、解除後は元RGBAと一致。旧色残存のケースは正規更新で求めた新所有者のRGBAと一致。実GPU障害ではなくgetContextの一時null・人工イベント・clearRectによる障害注入。
- 手順（所有者変更）: 64×64の全画素ID=1、城1/勢力1、勢力2と積雪あり。初回 `updateClanColors()`/`updateSnowOverlay()`。所有者を2にして `castleOwnershipVersion++`。勢力色Canvasの `getContext` を一時的に `()=>null` へ置換して `updateClanColors()`、hash=nullを確認。元getContextへ復元し `recoverPersistentMapPresentation(false)`、新所有者のRGBA・hashを確認。その後の直接更新を対照にする。連続失敗は初期描画後getContextをnull化→contextlost/restoredをdispatch→軽量復旧→getContext復元→軽量復旧→もう一度復旧し描画回数不増を確認。旧DOMは差替後に旧Canvasへ通知、休止中は消去後に通知→復帰を実行。
- r1277既存回帰を拡充（3モードで連続取得失敗、旧alpha保持、成功記録回復）。旧版・新版とも総合1780成功0失敗1skip（フォント）。本体JS構文77・変更テスト構文合格。管理用Excel/BIN 3系統一致、主要数式12126+26261+26261=64648件。マニュアル検査合格。
- 正常時24条件（128×96地図、6モード遷移×積雪有無×強制復旧有無）：RGBA全値のハッシュ・寸法・DOM同一性・レイヤー順・描画/再提示回数が一致。強制復旧1回とr1276の重複削減を維持。

## 変更一覧・継続
追加: 本記録。更新: docs/audits/README.md, index.html, js/config.js, js/ui_map.js, tests/run_tests.js。削除なし。公開環境・GitHub無変更。UI-1275-03等既存の確認待ち事項維持。実機GPU障害、実際のOS自動復元、自然戦闘、原寸地図での性能実測、全ページ確認は未実施。次は地図下地画像の非同期差替・decode失敗からの復旧と旧DOM参照を調べる。

視覚回帰：55件成功・終了コード0。
