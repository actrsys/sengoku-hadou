# r1284 保存・ロードの全面遮断中のキー操作（UI-1284-01）
2026-12-11 JST

## 対象・根拠
ライブラリ直近の再帰100項目と2026-12-10_AM、12-11_AMの全74・89項目を照合。取得範囲の最高版r1283（93,047,983 bytes、SHA-256 52db8c9a6b11a1d7afbf4f731312c0bab2c33086a09f901b32a1189ad4299860、内部版r1283）を展開。現行マニュアルのAUDIT-LATEST/SCOPE/REAL/TEST、入力・ちらつき・保存規則、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの保存担当、r1281–1283の関連監査を照合。新規独立定期監査は取得した範囲に見当たらず。直下全ページ・旧日付フォルダ・前チャット全文の再取得は未実施。

## UI-1284-01
r1283の共通キーガードは引継ぎ暗幕のみ対象。操作要素を持たない保存ガード（SaveManager）・ロード幕（UIManager）もCSSで全体のポインター操作を遮断するが、Tabによるフォーカス移動とEnter/Spaceの標準ボタン起動は残る。通常のオートセーブはTurnManagerのplayer_turn:before_autosaveからexecuteAutoSaveを呼び、終了まで待つ。スロット読込はloadGameFromLocalがデータ読込待機前にロード幕を表示する。これらの入力遮断責務は既存ガードであり、非同期処理本体や保存書込の排他管理を変更する必要はない。

再現：Chromiumの隔離DOMで本番ui.js/ui_map.js/save_manager.js/command_system.jsとCSSを使用。SaveManager.executeAutoSaveまたはloadGameFromLocalをボタンから開始。保存データ生成またはスロット読込のPromiseを未完了に保ち、Tab、EnterまたはSpaceを実際のブラウザキー入力で送信。背面の本番_appendCommandMenuButton→_confirmFinishTurn→showDialog入口の呼出数を計測。ゲームの月進行・DB/通信・描画準備は模擬し、確認画面そのものと月送りは実行しない。旧版は4条件全てTabで命令終了へ移動、確認入口1回。新版は移動せず入口0回。ガード解除後は両版とも1回。保存の終了は実際のhideSaveGuard、ロードはhideLoadingScreenで行う。実際の月進行での自然発生・他の遮断層との重なり方は未測定。

修正：UIManager.initContextMenu内の操作対象を持たない3つの全面遮断レイヤーの一覧を、既存キーボード遮断と右クリック/長押しの間で共有。keydown/keyup、Tab/Enter/Space、修飾Tab例外、非表示・無効レイヤーの判定はr1283を維持。AI思考・戦闘・イベント等は操作可能な前面画面や部分的な遮断があるため一律対象に含めない。観戦の右クリック予約は従来優先。新規イベント登録・フラグ・タイマーなし。ゲーム計算・乱数・セーブ構造・CSS・素材・規則本文は変更しない。

## 検証
- Chromium保存/ロード・Enter/Space 4条件：旧版1回→新版0回、解除後各1回。隔離試験（実DBや通常ゲーム全体での試験ではない）。
- 前版引継ぎ暗幕のChromium再試験：Enter/Space各0→解除後各1回。PC右クリック、タッチ相当長押しも0→1回。確認画面PNGハッシュは前版記録と一致（PC 69122847a8ef34a70b9f03e190e9eed8bc1bed9755a8199b490e937d92d9efb5、タッチ 1c788ae56602e1ff0de6159500f283ced28eb7391a837cda6a70e2a601915701）。
- 既存回帰2件を強化（3全面遮断、非表示各条件、その他ガードの一律遮断なし、共通定義の検査）。総合1786成功、0失敗、1スキップ（フォント実体）。構文77/77。管理Excel/BIN共通・1560・1570一致、数式検査合格、マニュアル検査合格。
- 実機、自然なゲーム進行、全画面視覚回帰、複数タブ通信は未実施。

## 変更ファイル
追加：docs/audits/r1284_passive_shield_keyboard_2026-12-11.md。
更新：docs/audits/README.md、index.html、js/config.js、js/ui.js、tests/run_tests.js。
削除：なし。配布の空ディレクトリを維持。

## 継続事項
UI-1282-03 会話終了microtaskと強制reset競合：通常到達性未確定のため未改修。AI/戦闘ガード・通常モーダルの前面／背面入力の分離は引き続き検証対象。既存のr1281実通信2タブ、r1279旧ロード監視寿命、積雪単独欠損の保留を維持。
