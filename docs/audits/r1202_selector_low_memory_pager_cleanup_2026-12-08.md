# r1202 低メモリ一覧ページャーの共通生成・表示初期化整理

## 正本・根拠
- ライブラリの直近80件（直下・日付フォルダ横断）で最高版r1201を確認。92,383,754 B、2026-12-08 18:44:22 JST作成、SHA256 `33a601f8ae8c44c78858d8eac1a38505b59732a4c13da0aad2e46e854e70e50a`。内部config.jsおよびindex.htmlの版一致。全ページ再走査は未実施。Google Drive再帰非対応は対象外。
- ARCHITECTUREの監査判断・責務・表示維持、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの一覧・低メモリ節、r1201内部記録、12月8日16時の外部定期監査を確認。これより新しい定期監査原文は取得していない。外部記録の空一覧指摘はr1201の継続事項として扱う。

## 改修
- SEL-1202-01（解決）：`UIInfoManager._renderListModal` の低メモリ経路では、計測用の前/次ボタンとページ数表示を固定HTMLで生成した後、同構造のHTMLを実表示用に別記述していた。既存分岐内のローカル `renderPager(pageIndex, totalPages)` へテンプレート・ボタン境界判定を集約。計測時は0,1を渡し従来と同じ両ボタン無効・1/1表示。実表示は従来のpageIndex/totalPagesを渡す。既存のページ送り状態を正本とし、新規常駐状態・設定・公開API・互換ラッパーなし。
- SEL-1202-02（解決）：初回計測で設定済みの `low-memory-paged-list`、`hide-native-scroll` 除去、ページャーhidden除去をページ描画ごとに繰り返していた。`onItemsRendered` の唯一の呼出元（武将複数選択UI同期）および通常/仮想経路、SelectorModalViewの開閉時初期化を確認。表示モードは同一一覧寿命内で変化しないため、計測前の一度に限定。ページ毎のDOM交換・イベント付与、スクロール復元値、行数計測、クリック可否、SE、閉鎖時解放は維持。ボタンDOMを常駐化するとフォーカス等が変化し得るため今回は行わない。
- SEL-1201-02（継続保留）：空ソート一覧のhover/pointerとクリック可否の不一致。空一覧の全実到達条件・表示仕様の承認なしに外観を変更しない。
- 次回調査候補：武将複数選択初回描画の `onItemsRendered` と `_renderBushoSelector` 末尾の `_updateBushoSelectorUI()` の重複。空一覧・単一選択・閲覧の例外および仮想描画時の同期順序を確認してから判断。今回未改修。

## 検証
- Node v22.16.0、改修前後 `node tests/run_tests.js` とも1740成功、0失敗、1skip（配布外フォント）。既存低メモリ検査にテンプレート・モード初期化の単一性を追加（件数増加なし）。変更JS構文検査合格。
- Chromium実ブラウザでr1201/r1202を比較。既存visual fixtureと製品CSS、実SelectorModalView/UIInfoManagerを使用。UIManager・音声境界と一覧入力データは模擬。低メモリ360×640、390×844で各5条件（空、1件、27件初回、復帰1000、末尾復帰）、通常PC・SPで各3条件（空、27件、220件）。各7状態（初期、次、次、前、行クリック、ソート、再表示）計112組でDOM、クラス、ページャー、位置、スクロール、矩形、コールバック/SE記録一致。代表27件初回から再表示までの操作で表示クラスadd/removeとページャー表示指定はそれぞれ7→2回。全視覚テスト・全ゲーム起動・実機スマホ・長期自然観戦は未実施。
- `python tools/check_manual.py` 合格。`python tools/verify_excel_bin_parity.py` 全3データ群一致、主要数式64,648件検査合格。

## 配布
- 更新5：js/ui_info.js、js/config.js、index.html、tests/run_tests.js、docs/audits/README.md。追加1：本記録。削除なし。ゲームルール・計算・乱数・AI・CSS・管理データ・保存形式・マニュアル規則は変更なし。
