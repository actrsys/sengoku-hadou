# r1198 共通選択モーダルの決定状態・ページ送り初期化の正本整理

## 正本と再開範囲
2026-12-08、ChatGPTライブラリの新着100件（直下・日付フォルダ横断）で最高版r1197を取得。`sengoku-hadou-main-r1197-selector-modal-state-cleanup-complete.zip`、92,373,069 B、13:38:32 JST、SHA256 `8841d040b5d7a0e5dbc220dbf055d5b1a62f7c4b46655dbb68a606c200ef18a6`。全ZIP CRC正常、config/index版一致。現行ARCHITECTURE、MAINTENANCE_POLICY、rule_registry、TECHNICAL_REFERENCEの最優先規則・UI関連、内部r1195〜r1197記録、外部定期監査04:04 r1188・10:59 r1191を照合。13:04のr1195監査は内部r1196記録の引用と取得可能な前チャット要約で参照し、外部原文は未取得。直前チャット全文・全ライブラリページ・旧技術資料全巻の逐語再読は未完了。r1191で指摘された援軍取消再入力は後続r1194〜r1196で対応済みと記録されているため、同一対策を追加しない。今回はその旧不具合の独立した実戦再現は未実施。

## 整理内容
- `UIInfoManager` のコンストラクタで `SelectorModalView` を必ず生成し、製品起動で定義→生成の順に読み込むことを確認。通常選択、武将選択同期、所領分配の初期・操作後の4か所に残っていた直接DOM操作の代替分岐を撤去し、既存 `SelectorModalView.setConfirmEnabled()` のみを利用する。通常の必要人数、武将選択の閲覧モード除外、所領分配の初期状態との比較はそれぞれ従来の担当に残す。
- `SelectorModalView.open()` がページ送り欄を空にして非表示化してから戻るため、`_renderListModal()` 内の同じ初期化を撤去。低メモリ用ページ送りの生成と通常・空一覧の表示を維持。所領分配の通常選択後の固有判定順・音・選択IDは変更しない。
- 製品JS3ファイル差引27行削減。新しい状態・関数・ラッパー・タイマーを追加しない。新規確定不具合0件（構造整理）。仕様・計算・AI・乱数・CSS・画像・セーブ形式・マニュアル変更なし。

## 検証
- 旧版・新版とも `node tests/run_tests.js` 1,740成功、0失敗、1skip（配布外フォント）。旧直接DOM操作を残さない検査と、所領分配の未変更・追加・元に戻す際の決定可否を既存テストへ統合。コンストラクタを迂回する2件の旧テストfixtureに専門View依存を補った。
- 実Chromium、製品固定DOM・CSS・SelectorModalView・UIInfoManager・武将/拠点の拡張Viewを部分接続し、PC1280×720、SP390×844タッチ有効、同SP低メモリの3構成で新旧各10状態、合計30組を比較。所領分配の行クリック、通常選択・解除、武将選択の空/選択あり/閲覧モード、空一覧への遷移で、決定可否・hidden・computed opacity/cursor・ボタン矩形・ページャー・選択ID・行表示・選択音呼出が一致。ゲームモデル、音声再生、武将補助状態、モーダル公開処理の一部は模擬。全ゲーム起動・実機SP・全画面ピクセル比較・実IndexedDB・長期自然観戦・全モーダル遷移は未実施。
- 管理Excel/BIN全出力フィールド一致、主要数式64,648件、マニュアル機械検査合格。全変更JS構文検査成功。旧火計・所領分配旧CSS・攻城連戦月次収支は対象外。管理データ等の再生成なし。

## 配布
追加1：docs/audits/r1198_selector_confirm_owner_cleanup_2026-12-08.md。更新7：docs/audits/README.md、index.html、js/config.js、js/ui_info.js、js/ui_info_busho.js、js/ui_info_kyoten.js、tests/run_tests.js。削除なし。r1198。元ZIPの全エントリを維持し、変更対象以外のファイル内容をバイト単位で維持する。
