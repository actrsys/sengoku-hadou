# r1178 通常監査・列伝タブ判定一元化／旧選択終了処理撤去

## 1. 監査対象
ライブラリ新着100項目の再帰一覧からr1177完全版を特定・取得。`sengoku-hadou-main-r1177-obsolete-siege-map-cleanup-complete.zip`、92,328,775 B、SHA256 837d24ce40afd660d8f4a1819107a5a3803a422f53ce76bc9529cf6afd940457。内部版r1177を確認。現行ARCHITECTURE・運用規約・技術リファレンス（武将詳細・選択モーダル関連）・r1177監査記録を照合。通常監査に限定し仕様変更は行わない。

## 2. 監査範囲・改修
- `js/ui_info_busho.js` の `_hasDisplayableBushoBiography()` はテストからしか呼ばれず、`_renderBushoDetail()` が同一の判定式を独自に実装していた。既存関数へ正規化済み本文を渡す形に統一し、本文の取得は従来どおり一度だけ。空欄・全角換算10文字以下の非表示条件、半角0.5、空白除外、タブ名、選択状態、本文の取り扱いを維持する。既存境界テストは実画面が同じ関数を呼ぶことも確認するよう更新。
- `js/ui.js` の旧 `closeSelector()` に実行コード・HTML・ツールの呼出元なし。現在の終了経路は `UIInfoManager.closeCommonModal()` と `SelectorModalView.close()` であり、AIガード・背景復帰・後処理を含む現行経路は無変更。旧関数だけを削除し、結果画面終了テストのソース範囲終端を次の現役関数へ変更。現役のselector DOMキャッシュは維持。
- 仕様・数値・乱数・ゲームデータ・CSSの変更なし。新しい永続変数や互換層なし。

## 3. 継続事項
r1177の旧火計式と武芸防御説明の関連は未解決。仕様判断を伴うため変更しない。呼出元の見つからない他の関数は契約・到達性を追加確認するまで維持する。確定した新規実プレイ不具合は0件。

## 4. 検証結果
- 旧新 `node tests/run_tests.js`: 1,739成功、0失敗、1skip（配布外フォント実体）。
- 全4,042名の共通BINデータを使用し、旧新の実際の `_renderBushoDetail()` のタブ生成部分をNode VMで実行（後続の顔表示直前まで、DOMはスタブ）。PC/SP×基本/列伝初期タブの16,168条件で生成タブHTML・選択状態・正規化本文が完全一致。表示対象3,082名。全詳細画面のピクセル比較ではない。
- 新版 `node tests/run_visual_tests.js`: 18秒上限で停止（終了124）。成功ログ28行。武将詳細列伝タブPC/SP同一表示範囲を含む。全体未完走。
- `python tools/check_manual.py` 合格。`node tools/verify_release_sources.js` 主要シート数式64,648件、`python tools/verify_excel_bin_parity.py` 共通・1560・1570全出力フィールド一致。
- 最新外部定期監査、台帳、全ライブラリページ、旧資料全巻の逐語再読、長期自然観戦、実IndexedDB、全画面新旧ピクセル比較は未実施。

## 5. 配布差分
更新6ファイル（js/ui_info_busho.js、js/ui.js、tests/run_tests.js、js/config.js、index.html、docs/audits/README.md）、追加本記録1件、削除ファイルなし。data/fonts/を保持。現行規則本文は無変更。
