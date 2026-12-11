# r1265 戦闘中のタイトル復帰における不要な地図復旧撤去（PERF-1265-01）

## 正本・調査範囲
ChatGPTライブラリ再帰新着100件中最高版r1264（file_0000000050b88211b7bea43655abea0d、92,578,789 B）。ZIP SHA256 `d8a2f02b4b9a16bb4e4aee38f322306751d8d9d9b7d3c3cebeec761863e1ffd1`、CRC正常、展開済み1164ファイルすべて一致。全ページ未確認、Drive再帰非対応警告あり。ARCHITECTUREの実到達性・画面寿命・ちらつき禁止・監査規則、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの全画面戦闘・地図合成・タイトル復帰境界、r1264の監査と前回のリザルト寿命記録を参照。ゲーム中にロードできると仮定しない。タイトル復帰は別タブで操作権が失効する経路も存在する（現行の共通 `returnToTitle`）。

## 発見・修正
`UIManager.returnToTitle()` は旧ターン世代を失効させ、ロード幕を公開した後、戦争・野戦Managerの `abortForScenarioTransition()`、`forceResetModals({skipBackgroundRecovery:true})`、`resetMapViewState()`、地図資源の破棄の順で実行する。旧版では両Managerの中断が `resumeMainMapAfterBattle()` を先行実行し、最後の所有者解除時に `resumeBackgroundUpdates()` が発生した。停止中の旧地図はスマホでは全復旧予約があり、復旧窓口のCanvas健全性検査・必要な全描画・情報/拠点/勢力色/雪等の更新を通ってから直後に破棄される。現行の強制タイトル復帰では背景Canvasを再生成しない設計意図に反する。旧ゲームの再開や戦闘計算の不具合を立証したわけではない。

タイトル復帰時だけ既存の `skipBackgroundRecovery:true` を両Manager中断に渡し、地図所有者の解放を直後の共通 `forceResetModals()` に委譲する。戦闘世代失効・完了待機解放・旧部隊参照の解放は変更しない。復旧省略時は背景停止・スマホのメモリガードclass・背面操作パネル更新予約も解放する。地図表示・所有者Set・旧描画予約は既存の強制リセットと `resetMapViewState()` を正本とする。通常終戦、直接中断の既定動作、新規開始・ロード側、画面デザイン・演出時間・ゲーム計算・乱数・セーブ形式を変更しない。新規管理変数・タイマーなし。既存のタイトル復帰専用条件の適用範囲を補完したため現行仕様の文書変更なし。

## 検証
旧版総合1767成功0失敗1skip。新版最終1768成功0失敗1skip（フォント実体非同梱）。追加回帰は本物のUIManager・WarManager・FieldWarManagerのタイトル復帰、中断、強制モーダルリセット、背景停止・復旧を接続する。PC/SP、野戦のみ・攻城戦のみ・双方所有の6条件、およびそれぞれの通常復帰を検証。初回は中断APIのソース文字列を固定した旧回帰2件が不一致、その後呼出文字列の旧回帰1件も不一致。実装の呼出契約に合わせ3箇所の構造検査を更新し、最終全件合格。回帰の対象・動作上の要件は緩和していない。

独立Chromium検証：製品HTML/CSS、ui.js、ui_map.js、war.js、field_war.jsを読み、PC 1280x720、SP相当540x960で各7条件。タイトル復帰6条件は旧版で地図復旧窓口1回と追随描画予約1回、新版で両方0回。旧新版とも地図破棄に向けたリセット1回、所有者・休止class・旧戦闘終了callbackの解放、元displayへの復帰を確認。通常閉鎖6条件は旧新版とも最終所有者解除時だけ復旧1回、追随描画予約1回、共通2rAFまでcoverを保持してから非表示。別途2条件で実際の `resetMapViewState()` とrAFを接続し、予約済み旧復旧フレームの取消・全復旧フラグの消去・旧処理の無実行を確認。旧8/14合格・6不一致、新14/14合格。重い描画、戦闘データ、タイトルUIの一部はfixtureであり、復旧窓口呼出数の比較であって実Canvas描画時間やメモリ容量の比較ではない。再現は新規追加のtests/run_tests.js末尾のテスト、または製品HTMLと上記4JSでUIManager prototypeに実map-scroll-container、war-modal、field-war-modalを与え、suspendMainMapForBattle(owner)で休止し、returnToTitle()後に復旧回数を計測。通常閉鎖はcloseCoveredViewAfterRecovery(cover,{recoverUnderCover:()=>ui.resumeMainMapAfterBattle(owner)})を使う。

JS構文77ファイル合格、Excel/BIN出力フィールド3系統一致、数式12126+26261+26261=64648件存在検査合格。視覚回帰55件成功、終了コード0。マニュアル整合性検査実行。実機、自然戦闘から別タブ復帰の通し、全画素旧新版比較、メモリと処理速度実測は未実施。ライブラリ全ページは未確認。

## 継続事項
PERF-1265-01 局所回帰合格、実ゲームの別タブ失効と低メモリ実機での検証待ち。通常終了時の端末回転（SP→PC→SP）における `mobile-memory-guard` の解放と背景レイアウト同期は別途検証候補であり現時点では確定不具合ではない。新規開始・ロードの直接境界は変更せず必要性と到達性を別途調査。WAR-1264-01、WAR-1263-01、WAR-1262-01の自然戦闘検証、WAR-1261-02/03、WAR-1260-01、WAR-1259-02、WAR-1256-01/02の確認待ちを維持。既存の指定台帳は今回未取得、代替台帳は増設しない。

## 配布差分
追加1：本記録。更新7：docs/audits/README.md、index.html、js/config.js、js/ui.js、js/war.js、js/field_war.js、tests/run_tests.js。削除0。公開環境/GitHubは変更なし。
