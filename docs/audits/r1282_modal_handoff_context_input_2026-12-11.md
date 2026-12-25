# r1282 モーダル引継ぎ暗幕の右クリック・長押し入力遮断（UI-1282-01）
2026-12-11 JST

## 対象・根拠
ライブラリ直下913項目（全ページ）と2026-12-10 AM、2026-12-11 AMの日付フォルダ163項目を確認。確認範囲でr1281より新しい本体完全版・差分は検出されなかった。過去の日付フォルダ全件は未再走査。直前の完全版ZIP（93,039,713 bytes、SHA-256 b5fad3fc4a498577b78c0f37b3fd33361fb31b612592e95b7b32e20f00baaf6d）の全1,181ファイルを作業元とバイト単位で照合し、差分・余分なファイルなし。内部GameConfig.Meta.Versionはr1281。ARCHITECTUREのAUDIT-SCOPE、AUDIT-REAL、AUDIT-TEST、UIの引継ぎ・入力規則、技術リファレンス15、18、マニュアル運用規約、r1281監査記録を参照。今回の新規定期監査成果は取得した最新100項目に見当たらず、既存の定期監査・直前の作業記録の判断は現行実装を根拠に再評価した。過去チャット全文の再取得はしていない。

## UI-1282-01（修正済み）
実ゲーム到達経路: 通常の命令終了確認（UIManager._confirmFinishTurn）の「いいえ」はcloseBeforeCancel=trueで会話を先に閉じる。MutationObserverを使う共通引継ぎ暗幕は背面の復帰paintを待つ間、pointer-events:autoで画面を覆う。出陣などの明示的な非同期handoffでは完了まで保持される。ところがdocumentの右クリック/長押し処理UIManager.initContextMenuのinputShieldSelectorsには共通暗幕が含まれず、前面モーダルが消えた状態で背後の「命令終了」ボタンをclickできる。通常会話・ターン進行を人工的に壊さず、通常の取消と暗幕保持の間に入力する問題。PCでは短いpaint待ちでも到達可能な構造。タッチ端末では600ms長押しを受理するだけの暗幕保持時間が条件で、実機で自然に600ms以上継続する頻度は未測定。

修正: 既存のinputShieldSelectorsへ #modal-handoff-backdrop を1件追加。表示・visibility・pointer-events・祖先hiddenの判定を共用する。観戦終了予約が遮断判定に先行する既存の例外、フォーム/独自スクロールバーのネイティブ操作除外、右クリック/長押しの処理順を維持。暗幕の表示寿命、待機時間、CSS、ルール、計算、乱数、セーブ形式を変更しない。追加のタイマー・ガード・状態・ラッパーなし。版番号のみ更新し、キャッシュ版参照と揃える。

## 検証
- Chromium隔離DOMで本番UIManagerの processDialogQueue、_initModalHandoffBackdrop、_appendCommandMenuButton、initContextMenu と本番暗幕CSSを実行。命令終了確認と同じ closeBeforeCancel=true で実際のボタンをクリックして会話を閉じ、MutationObserverが暗幕を公開。waitForCoveredMapPaintのPromise完了だけを制御し、待機中の入力条件を決定的に再現した。実際のPC右クリックおよびCDPタッチ開始→670ms待機→終了を送信。暗幕中に背面ボタンが発火した回数は旧版PC=1、タッチ=1、新版PC=0、タッチ=0。暗幕解除後は旧新とも各1回発火。操作結果の計測点は本番共通コマンドボタンのcallback入口であり、実ゲーム全体の月送りを行った試験ではない。実機・実ゲームでの連打の発生頻度は未確認。
- 修正前後の確認画面PNG完全一致（隔離DOM）: PC SHA-256 69122847a8ef34a70b9f03e190e9eed8bc1bed9755a8199b490e937d92d9efb5、タッチ 1c788ae56602e1ff0de6159500f283ced28eb7391a837cda6a70e2a601915701。これは確認画面の隔離比較であり、全画面視覚回帰ではない。
- 既存の非モーダル遮断セレクタの検査を対象リスト内に限定して強化。本番イベント登録関数を使用する回帰1件を追加（PC/タッチの暗幕表示中、解除後、観戦終了予約を各確認）。
- node tests/run_tests.js: 1785 passed, 0 failed, 1 skipped（フォント実体非同梱）。JS構文77/77、Excel/BIN共通・1560・1570一致、管理用Excel主要数式検査合格、マニュアル機械検査合格。実ゲーム全画面比較、実機、自然発生の長押し、実通信・複数タブ試験は未実施。

## 変更ファイル
追加: docs/audits/r1282_modal_handoff_context_input_2026-12-11.md。
更新: docs/audits/README.md、index.html、js/config.js、js/ui.js、tests/run_tests.js。
削除: なし。現行規則本文とゲームデータ・素材は変更なし。

## 継続事項
- UI-1282-02（未確定）: モーダル引継ぎ暗幕中のキーボードによる背面フォーカス操作を実ブラウザで検証。右クリック/長押しとは別の入力経路なので未検証のガードを追加しない。閉鎖から次の画面公開までに通常のTab/Enterで命令が誤起動し、前面入力やネイティブ編集を壊さず共通処理で防止できることを確認して判断する。
- UI-1282-03（未確定）: cleanupAndNextのmicrotaskで予約する会話終了処理と同一タスク中のforceResetModalsの競合。通常の援軍選択・タイトル復帰など主経路にはcloseBeforeOk/Cancelがある。援軍候補が再検索で0件になった場合の例外会話→backToMapに同指定がないが、通常状態から0件になる条件は未確定。人工状態だけで修正しない。実ゲームの自然到達性を確認し、旧終了予約が新しい入力や会話に作用する場合に最小修正する。
- UI-1281-01の実際の2タブ試験およびUI-1279-03旧ロード監視の寿命、積雪Canvas単独欠損の軽量化とのトレードオフは従来の保留を維持。
