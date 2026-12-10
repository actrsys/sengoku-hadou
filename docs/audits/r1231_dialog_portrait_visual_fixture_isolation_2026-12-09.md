# r1231 連続会話の視覚回帰fixtureの独立化（SEL-1230-VIS-02）

## 正本・判断
- ChatGPTライブラリの直近100件（再帰・作成日時降順）でr1230完全版92,458,730 Bを確認。同名の会話添付ZIPのSHA256は `9b46254a969095b30edcf0bda5cb73c78c1d3cde492a2dbb867715f6eda11662`。内部版r1230を照合。全ページ再走査は未実施、Google Drive再帰非対応警告あり。
- 現行ARCHITECTUREの実ゲーム到達性・人工テスト・正本・検証規則、運用規約、技術リファレンスの会話引継ぎ、r1230監査記録、12/9 01:00定期監査を参照。製品の会話・面談・ユーザー設定の実装3ファイルはr1229/r1230でバイト一致。

## 再現・原因・修正
- r1230全視覚検査の `validateDialogPortraitReuse` 失敗を調査。独立実行の旧fixtureは `MessageAutoAdvanceRules` 未定義。実製品の `user_settings.js` を読み込ませた診断試行でPC成功、スマホの文章が旧文のままになる問題を再現。設定ソースだけを局所化し初期化のCDP例外を検査した試行で、2回目の評価が `SyntaxError: Identifier 'UIManager' has already been declared` となることを確認。document.open/writeでDOMを置換する予定の評価自体が失敗するため、PC側のDOM・クリックハンドラが残り、スマホ検査が正しく成立しなかった。
- 対応は `tests/run_visual_tests.js` の該当fixtureのみ。実製品の設定正本を読み込み、UIManager/InterviewViewの宣言を各fixtureの局所スコープに隔離。既存の検査用クラス公開方式（window上のfixture用参照）に揃え、初期化のCDP例外を即失敗として報告。合格条件・待機時間は変更しない。独自設定値、製品側の例外・互換処理・タイマー・新規管理状態は追加しない。製品の会話ロジックの問題として扱わない。監査ID SEL-1230-VIS-02 は検査修復・全視覚完走により解決。
- 配布物識別用の版表記のみr1231に更新。ゲーム仕様、データ、実行ロジック、CSSは無変更。マニュアル規則変更なし。

## 検証
- 局所化したfixtureの単独Chromium検査はPC・スマホ双方合格（本文切替、同一顔DOM保持、異なる顔の交換、面談の顔DOM保持・消去）。
- 全視覚ランナー `node tests/run_visual_tests.js` 終了0、成功表示55行。前回停止したr602から年初・月末通知、外交・援軍・地図引継ぎ、最終の戦況・戦争リザルトまで完走。低メモリ一覧と4,000名一覧の検査も合格。版表記更新前の実行だが、該当fixtureとUIコードは配布版と同一。
- 版表記更新後の総合回帰 `node tests/run_tests.js` 1752 passed / 0 failed / 1 skipped、終了0。管理Excel・BIN出力全項目一致、主要シート数式64,648件の存在検査合格（再計算なし）。
- 実機スマホ、全ゲーム起動・長期自然観戦・実際の音声再生は未実施。実ブラウザの検査用画面での確認であり、全ゲームの無欠陥を保証しない。

## 配布差分
- 追加: docs/audits/r1231_dialog_portrait_visual_fixture_isolation_2026-12-09.md
- 更新: docs/audits/README.md、index.html、js/config.js、tests/run_visual_tests.js
- 削除ファイルなし。旧直接クラス宣言経路を置換し残さない。ゲーム実行コードは版表記を除き変更なし。
