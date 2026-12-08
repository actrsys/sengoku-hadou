# r1197 共通一覧の行高補正・決定ボタン初期化の一元化

## 正本と範囲
2026-12-08、ChatGPTライブラリ直下・日付フォルダ横断の新着100件における最高版r1196を取得。`sengoku-hadou-main-r1196-dialog-footer-input-cleanup-complete.zip`、92,370,942 B、13:25:05 JST、SHA256 `1539608ab087aa25f09b65cac5536db6bd5231071ddaff69e5a2e76da9f253ae`、全1,095エントリCRC正常、内部configと起動HTML版一致。現行ARCHITECTURE、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの関連UI規則、rule_registry、r1196内部記録、13:04外部定期監査（r1195）を照合。全ページ再走査・外部台帳取得なし。

## 整理内容
- `SelectorModalView.resetListRowFit()` に一覧の行高補正解除を集約。既知の一覧DOMを渡して重複取得を避ける。行高測定、最小行数、ヘッダー枠、CSSカスタムプロパティ、計算戻り値を維持。
- `setConfirmEnabled(true)` へ決定ボタン非表示時の無効状態・opacity・cursor初期化を委譲。クリック解除と表示切替の順序は従来どおり。
- `selectorVisibleItemRows` は製品JS・CSS・HTML・同梱資料に読取箇所がなく、設定・削除と旧静的テストのみ。実際のページ行数は既存のfit戻り値を使用するため、不要DOM属性の書込・削除を完全撤去。旧静的テストを共通処理の使用と属性撤去の検査に改め、既存ボタン初期化テストに非表示時の初期化を追加。
- 数量指定の確定・取消の既存confirmingと内容inertは固有の非同期契約を持つため変更なし。会話終了や他画面の入力遮断へ予防ガードは追加しない。新規確定不具合0件。

## 検証
- 旧版・新版とも総合1,740成功、0失敗、1skip（配布外フォント）。
- 実Chromiumで製品selector DOM、CSS、SelectorModalViewを接続し、PC1280×720、SP390×844タッチ有効、各4高さ×2ヘッダー条件×3一覧件数×2最小行数、計96条件を新旧比較。行高、補正値、測定行間隔、繰返しfit、解除後class・CSS値、決定ボタンのhidden/disabled/opacity/cursor/onclick、閉鎖後一覧解放・スクロール位置が一致。削除した未使用属性そのものは比較対象外。全ゲーム起動・個別情報画面の全遷移・実機スマホ・実IndexedDB・長期自然観戦・旧資料全巻再読は未実施。
- Excel/BIN全出力項目一致、主要数式64,648件。マニュアル機械検査・配布正本検査実施。
- 旧火計・所領分配旧CSSは対象外。

## 配布
更新5：docs/audits/README.md、index.html、js/config.js、js/selector_modal_view.js、tests/run_tests.js。追加1：本記録。削除ファイルなし。ゲーム仕様・計算・AI・CSS・画像・管理データ・セーブ形式の変更なし。r1197。
