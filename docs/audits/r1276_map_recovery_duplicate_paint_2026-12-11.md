# r1276 地図復旧と解像度変更の全描画重複削減（PERF-1276-01）

## 対象・根拠
- 正本：ChatGPTライブラリ直下 `sengoku-hadou-main-r1275-map-inertia-resize-zoom-diagnostic-complete.zip`、92,620,940 bytes、SHA-256 `ec4d5bcb1749eeae25af018c8e7126e861e12b39981c5e83ef418032c14c4157`。内部config/indexの版表記r1275、1175ファイル、CRC正常。ライブラリ再帰新着100件で最高版。全ページ未確認、Drive再帰非対応警告あり。
- ARCHITECTURE §1/2、UI・軽量化規定、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの継続Canvas・非表示復帰・レイヤー再提示・表示用画像の規定、直近r1275記録と外部非表示復帰監査を踏まえた継続監査。旧記録を新規仕様の根拠にしない。
- 実経路：`UIManager.suspendMainMapForBattle` / `pauseBackgroundUpdates` → `handleLayoutModeChange` → `syncMapLayoutResources` が停止中のレイアウト更新を保留 → `resumeBackgroundUpdates` で `syncMapLayoutResources` / `renderMap` → 正規復旧 → 軽量の次フレーム検査。低メモリモーダルまたはスマホ戦闘で全復旧予約が立ったまま端末モードが変化すると到達する。

## 発見・改修
旧renderMapは解像度変更後に `updateSnowOverlay` / `updateClanColors` を呼び、その直後、同一シナリオの全復旧予約があれば `recoverPersistentMapPresentation(false)` が成功hashを無効化して再度描画した。勢力色・雪が既に現モードの寸法で生成済みでも全pixel計算を繰り返す。

r1276は同じrenderMap内で全復旧窓口を通常更新より先に呼ぶ。通常更新は既存の成功hash・同一Canvas判定を使用するため、成功済みの全面描画を重ねない。失敗時に成功hashを立てない既存契約と通常更新による再試行は残す。全復旧予約なしの描画順、描画関数、解像度、パターン、境界色、レイヤー順、再提示条件、次フレームの健全性確認、画像読込・差替の世代管理には変更なし。新規管理状態、タイマー、キャッシュ、API、ゲームルールなし。復旧と通常更新の呼出順だけ変更。描画時間・メモリ削減率は未計測。

## 再現・比較
Chromium（製品style.cssと実ui_map.js、128×96の2勢力・2国の検証IDマップ、実HTML Canvas）で `renderMap` → 背景停止 → `syncMapLayoutResources` 保留 → 表示モード変更後の同期・復旧・通常更新を接続。城カード・情報パネル・地図下地画像は試験用に簡略化した。実Canvas `_paintCanvasByStrips` とレイヤー再提示の呼出を計数し、getImageDataで全RGBAを比較した。

|モード変更|雪|全復旧予約|旧版の勢力色/雪全描画|新版|
|---|---|---|---|---|
|PC→通常SP、通常SP→PC、低メモリSP→PC、PC→低メモリSP（各4条件）|なし|あり|2/0|1/0|
|同上|あり|あり|2/2|1/1|
|同上|なし|なし|1/0|1/0|
|同上|あり|なし|1/1|1/1|
|PC→PC、通常SP→通常SP（各4条件）|なし/あり|なし|0/0|0/0|
|同上|なし|あり|1/0|1/0|
|同上|あり|あり|1/1|1/1|

計24条件。8条件で重複描画を削減し、全体で全面描画42→30回（差12）。残る16条件は描画回数一致。全24条件で旧新版のRGBAのSHA-256、各Canvas寸法、既存Canvas同一性、子要素ID順序、レイヤー再提示回数（強制1、通常0）、全復旧予約消費が一致。実製品の全画面スクリーンショット比較ではない。実機のcontextlostやcompositor欠損そのものは発生させていない。

Node追加回帰は `tests/run_tests.js` の「r1276 解像度変更と強制地図復旧が重なっても継続Canvasの全描画は一回だけ」。PC/通常SP/低メモリSPの全9遷移×積雪有無×強制有無＝36条件、実renderMapと描画キャッシュ判定を使用。Canvas描画自体は計数fixture。初回fixtureのclassList不足で1失敗したためテスト側だけ修正し再実行、追加検査合格。旧版総合1778成功0失敗1skip、新版1779成功0失敗1skip。フォント非同梱によるskip。視覚回帰55成功・終了コード0。JS本体構文77合格、追加テスト構文合格。Excel/BIN3系統完全一致、主要数式12126+26261+26261=64648件存在。マニュアル整合性合格。画像切替r526、解像度変更r527既存回帰合格。

## 変更・継続
変更 `js/ui_map.js`（通常更新と強制復旧の順序）、`tests/run_tests.js`、`js/config.js`、`index.html`、監査索引。追加本記録。既存設計を維持するためマニュアル無変更。ゲーム計算・乱数・データ・CSS・素材に変更なし。公開環境/GitHubは無変更。

実機、自然戦闘からの全画面通し、フルサイズ地図の性能/メモリ実測、ライブラリ全ページ、実contextlost後の復旧と表示用画像差替の実機競合は未検証。UI-1275-03（取消イベントが欠落するピンチ）は前回の未確定扱いを維持、他の仕様確認待ち事項も変更なし。次は継続Canvasのcontextlost/restored、降雪中の端末モード変更が重なる場合の描画成功記録と解像度の同期を確認する。
