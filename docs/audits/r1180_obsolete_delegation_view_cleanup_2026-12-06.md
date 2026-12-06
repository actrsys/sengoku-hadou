# r1180 通常監査・未使用委任画面の撤去

## 1. 監査対象
ライブラリ新着100件の再帰一覧と取得した完全版 `sengoku-hadou-main-r1179-siege-control-authority-cleanup-complete.zip`（92,333,247 B、SHA256 ea156baef16f5c7fa5f0c75d6d7babb409a857cf69fd63df373969659d588fcf）。内部r1179を確認して展開。現行ARCHITECTURE、運用規約、技術リファレンス、規則索引、r1177～r1179監査記録、r446/r563の関連履歴を照合。外部定期監査20:57報告はr1175候補確認までで実コード未監査。仕様変更禁止・通常監査を継続。

## 2. 監査範囲・新規発見・改修
- `showDelegateListModal` は製品コードの呼出元なし。`delegate_list` と `delegate_setting` は旧画面内部でのみ起動し、モーダル履歴はその場の状態、セーブ復元経路ではない。現行コマンドカタログ・国主評定・国主任命・所領分配を確認。通常プレイ到達経路のない旧委任View4関数と描画分岐2個、詳細扱いの識別子を除去。旧画面専用CSS7規則を削除。所領分配が使用する `delegate-list-*` クラスは維持。既存のCastle状態・軍団配属・攻撃移動許可・セーブ・AIは変更しない。実害のある確定不具合は0件。
- 旧画面専用テスト2件を削除し、通常buttonのSE検査の旧委任画面参照を現行評定の選択音宣言に置換。モデル・居城・所領分配の回帰テストは維持。仕様変更なし。
- 旧火計関連は前回保留を維持。ロード待機共通窓口は維持。

## 3. 検証
- 旧版 `node tests/run_tests.js` 1739成功、0失敗、1skip。新版1737成功、0失敗、1skip（旧画面専用2件の撤去による減少。配布外フォント実体検査のskipは従来同様）。
- Chromium/Playwrightで既存のlegion_council.htmlフィクスチャに旧新版CSSをそれぞれ適用し、PC1280×720、SP360×640で評定一覧・命令画面の4スクリーンショットを取得。PNGのSHA256が各新旧で一致。実シナリオの全画面・所領分配の実画像比較ではない。
- `python tools/check_manual.py` PASS。`node tools/verify_release_sources.js` 主要数式64,648件、`python tools/verify_excel_bin_parity.py` 全3冊の全出力フィールド一致。
- 未実施：全ライブラリページ、外部台帳、旧資料全巻逐語再読、全visualテスト、全ゲーム画面比較、実IndexedDB、長期自然観戦。

## 4. 配布差分
更新6ファイル（js/ui_info.js、css/style.css、tests/run_tests.js、js/config.js、index.html、docs/audits/README.md）、追加本記録1件、削除ファイルなし。空のdata/fonts/保持。仕様、ゲーム計算、乱数、AI、セーブ、画像、管理Excel、BIN変更なし。
