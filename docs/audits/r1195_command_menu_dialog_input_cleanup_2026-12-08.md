# r1195 コマンドメニューの会話中背面入力遮断・共通化

## 正本・監査範囲
ライブラリ新着100件の直下・日付フォルダ横断一覧の最高版r1194。取得元 `sengoku-hadou-main-r1194-reinforcement-cancel-dialog-reentry-complete.zip`（92,365,944 B、2026-12-08 11:18:35 JST、SHA256 `66bdb8ee3fdb76c2e2f5391b89afe11f6c592226e3c4fd29e5485800556eb5bf`）。内部config/index版一致。11:59外部定期監査（ZIP・MD463項目の全ページ走査、実コード未監査）、保存済み10:59 r1191記録、内部r1194記録、現行ARCHITECTUREの監査・責務、MAINTENANCE_POLICY、TECHNICAL_REFERENCEのUI関連を照合。今回自身の全ページ走査、外部台帳再取得は未実施。

## 確定不具合と改修
通常PCメニューの命令終了をクリックして確認を表示した後に背面ボタンへEnterとSpaceを入力すると、確認キューに2件追加され、模擬地図更新回数が2→6となった。実Chromium 144、製品UIManager/CommandSystem/CSS/固定会話DOM、部分接続環境による実入力。通常クリック経路は _appendCommandMenuButton → _confirmFinishTurn → showDialog → processDialogQueue。ターン同一性の正本は変更しない。旧版の確認重複を確定不具合とし、月送り二重実行は実証していない。

通常・単独操作・SP命令終了のボタン生成を既存 _appendCommandMenuButton に集約。クリック入口で既存 isDialogShowing と固定会話DOMのhidden状態を参照し、準備中・表示中・閉鎖待ちの背面入力を遮断する。通常コマンドの入力資格と地図取消順、単独操作・SP命令終了の固有経路は standardInput 引数で区別。r1194の援軍専用ガードを撤去し、同じ共通窓口から参照する。旧ボタン生成2か所を撤去、ui.js差引7行削減。会話進行、描画可否、ターン確定、命令仕様、乱数、データ、CSSは変更しない。新規状態・タイマー・互換ラッパーなし。

## 検証
- 旧版総合1,739成功・0失敗・1skip、改修後の初回1,739成功・0失敗・1skip。共通ボタンの準備中・公開中・閉鎖待ち・復帰を検査する1件を追加し、最終1,740成功・0失敗・1skip（配布外フォント）。既存守備援軍取消Promise試験も合格。
- 実Chromium 144.0.7559.96、PC1280×720、SP390×844（タッチ有効）：製品UIManager/CommandSystem/CSS、固定会話DOMで、命令終了・攻撃自軍・攻撃他家・防衛自軍・防衛他家の各PC/SP計10条件。クリック後のフォーカスを確認しEnter/Spaceを入力、追加キュー0・余分な地図更新0、取消後の再操作可能、確定後の後続呼出1回。旧版PC命令終了の同操作で追加キュー2。顔準備・地図描画・戦闘開始・ターン確定・一部初期化は模擬。試験は部分接続であり、全ゲーム起動、実機SP、実IndexedDB、長期自然観戦、全モーダルの背面入力検査は未実施。
- 管理Excel/BIN全出力フィールド一致、主要数式64,648件、マニュアル機械検査合格。旧火計・所領分配旧CSSは対象外、旧資料全巻再読なし。

## 配布
更新5：js/ui.js、js/config.js、index.html、tests/run_tests.js、docs/audits/README.md。追加1：本記録。削除ファイルなし。r1195。ゲーム仕様・AI・計算式・CSS・画像・管理データ・セーブ形式・マニュアル本文無変更。
