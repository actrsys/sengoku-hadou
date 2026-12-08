# r1190 通常コマンドメニューのボタン生成共通化・通常監査

## 1. 対象と正本
ChatGPTライブラリ再帰新着100件中の最高版 r1189、`sengoku-hadou-main-r1189-domestic-result-type-cleanup-complete.zip`、92,354,617 B、SHA-256 `a75f17066bb4232c9d6b663d09098266d3adaf138a93e2cc8b559ecfc8f3d91c`。config.js・index.htmlの版表記を照合し、ZIP全1,088項目CRC正常。ARCHITECTURE.mdの設計原則・責務、MAINTENANCE_POLICY.md、TECHNICAL_REFERENCE.mdコマンド領域、rule_registry.jsonの構造、r1189内部監査、12/8 04:04外部記録、最新10時台の外部監査（実コード未監査）を確認した。ライブラリ全ページ走査と台帳取得は未実施。

## 2. 監査・改修
- UIManager.renderCommandMenu / renderPcCommandMenu の通常ボタン生成・class設定・無効化・クリック時入力資格確認・地図選択解除・呼出を比較し、同一処理を UIManager._appendCommandMenuButton に集約。旧ローカル関数2本を完全撤去。通常コマンドの候補・資格は従来通りCOMMAND_SPECSとCommandSystemが正本。PCの列・選択経路とスマホの階層・余白・戻る処理は維持。
- スマホの命令終了は従来の直接コールバックを維持（PCと地図選択解除の経路が異なる）。無理な統合による挙動変更を避ける。未使用のcommand-overlay取得とPC再帰のparentCol引数を撤去。新規設定・永続変数・互換ラッパー・専門ファイルなし。
- コマンドの表示名を用いるメニュー階層検索はカタログ上のカテゴリラベルであり、結果処理の命令種別判定とは異なる。カテゴリ状態を再設計する根拠は今回得られず変更なし。指南書の分類・見出しも維持。
- 新規確定不具合0件。旧火計計算・所領分配旧CSSの実描画は今回対象外。仕様、計算、乱数、画面文言は変更なし。

## 3. 検証
- 改修前の全件試験は20秒の実行制限で中断し、完走結果なし。改修後総合回帰1,739成功・0失敗・1skip（配布対象外フォント実体）。試験中に模擬UIのrenderMap不足による既存更新スキップログあり。実描画成功を意味しない。
- 独立VM試験：旧新の製品UIManagerとCOMMAND_MENU_STRUCTURE/COMMAND_SPECSを使用。PC/SP、全カテゴリ・子カテゴリと主画面、全有効・全無効・一部無効の3条件、描画時と各ボタンのクリック（操作資格が有効/失効）を比較。計2,670比較で生成DOM相当のタグ・class・文言・無効状態・順序・階層/PC経路・呼出トレース一致。無効ボタンはブラウザ同様クリックを発火しない試験。命令実行と資格の判定は模擬。外部スクリプトは配布外。
- JavaScript構文確認、マニュアル機械検査、管理Excel/BIN全出力フィールド一致、主要数式64,648件検査成功。実ブラウザ、実IndexedDB、長期自然観戦、旧資料全巻再読は未実施。

## 4. 配布範囲
更新：js/ui.js、js/config.js、index.html、docs/audits/README.md。追加：本記録。削除ファイルなし。CSS・画像・管理データ・計算・AI・保存形式・マニュアル本文・既存試験は無変更。UI差分は27行追加・43行削除。版番号はr1190。
