# r1182 通常監査・捕虜処遇の大名登用補正持越し修正

## 1. 監査対象
ライブラリ再帰新着100件の最高版候補 ` sengoku-hadou-main-r1181-commander-seat-lookup-cleanup-complete.zip `（92,335,332 B、SHA256 `b15f956faf31b604de25213c4ad21ee1417f6a6373a8d7415eda68b634184e8f`、内部r1181、ZIP 1080エントリ）を取得・展開。現行開発規則・マニュアル運用規約・所属/捕虜/外交の技術記述、規則索引、r1181内部監査、前回軍団所属整合性記録を照合。最新外部定期監査（22:55開始）は正本取得・実コード検査未完了だったため今回独立検査。ライブラリ全ページ走査・旧資料全巻再読・外部台帳取得は未実施。

## 2. 監査範囲
- `war_effort.js`：processCaptures、getReleaseReturnCastle、_releasePrisonerToClan、startPrisonerPhase、handleDaimyoPrisonerAction、processHireList、finishPrisonerPhase、autoResolvePrisoners、calcPrisonerHireProb。
- `diplomacy.js`：断交人質の捕虜変換・AI処遇・プレイヤー処遇の完了待機と派閥更新保留。
- `affiliation_system.js`：捕虜解放の移動、履歴、在城名簿・国主席・城主席の確定。通常家と諸勢力の帰還経路に条件差があるため統合しない。

## 3. 新規発見・修正
確定不具合1件（中）：戦後の捕虜大名登用成功で `daimyoHiredBonus = 0.5` を設定する一方、旧初期化は `endWar` 内の戦後継続にのみ置かれていた。次の戦争を挟まず断交でプレイヤーが人質を捕虜とした場合、`DiplomacyManager._resolveCapturedHostagesAfterBreak()` が直接 `startPrisonerPhase()` を呼ぶため、別家の人質の `processHireList()` にも前戦の補正が残る。同じ戦後処遇内の補正は意図された動作。AI処遇は元々ローカル変数を0から開始している。

修正はプレイヤー処遇共通入口 `startPrisonerPhase()` へ既存の初期化を移し、戦後側の旧初期化を撤去。補正量・上限・相性・一門/宿敵補正・乱数抽選の数と順・同一処遇中の補正・通常戦後と断交時の完了契約は維持する。新しい永続値・互換関数は設けない。仕様変更・バランス再調整はなし。

## 4. 継続事項
- 大名の登用挑戦回数、一般捕虜の拒否フラグが再捕縛時にどう扱われるべきかは今回変更しない。明示仕様と自然到達時の確認が必要であり確定不具合とはしない。
- 諸勢力解放の在城履歴条件差、旧火計計算・所領分配旧CSSクラスは保留。r961/r962の解決済み案件は再登録しない。

## 5. 検証
- 原本 `node tests/run_tests.js`：1738成功、0失敗、1skip。新規の連続処遇試験を修正前に追加すると1738成功、1失敗、1skip。別家人質に0.5が渡ることを確認した。
- 修正後1739成功、0失敗、1skip。追加試験は実際の捕虜大名登用操作・会話コールバック・家臣登用・通常戦後完了と、次月の断交用共通入口・人質登用・外交への完了通知を使用。登用の成功確定、所属更新、UIはfixture。受渡しの補正 `[0,0.5,0]`、断交時の派閥保留、終了通知各1回を確認。自然観戦や実ブラウザの再現ではない。
- `python tools/check_manual.py` PASS。`node tools/verify_release_sources.js` 64648主要数式、`python tools/verify_excel_bin_parity.py` 3冊の出力フィールド全一致。既存フォント実体検査のみskip。
- 実ブラウザ・実IndexedDB・全画面画像比較・長期自然観戦は未実施。

## 6. 配布
更新5ファイル（js/war_effort.js、js/config.js、index.html、tests/run_tests.js、docs/audits/README.md）、本記録1件追加、削除なし。CSS・画像・管理データ・セーブ形式・AI確率・計算式は無変更。単層完全版ZIP、空フォントディレクトリ維持。
