# r1185 プレイヤー内政の実行後処理共通化・通常監査

## 1. 監査対象
ライブラリ再帰新着100件から最高版候補 `2026-12-06_PM_7734.33MB/sengoku-hadou-main-r1184-legion-castle-candidate-cleanup-complete.zip`（92,342,923 B、SHA256 `989937e078bccc513e291116e10fcfbb4575e4f761d55329f6a49d175a091b2b`）を取得し分離展開。内部r1184を確認。現行マニュアル・運用規約・技術リファレンスの内政／コマンド関連節・規則索引・r1184監査記録・r1167関連記録を照合。外部定期監査12月7日0時台は正本未取得、実コード未監査。全ライブラリページ・外部台帳・旧資料全巻は未取得／未精査。

## 2. 監査範囲
`command_system.js` の `executeCommand()`、`_validateLocalCommandActors()`、`_calcPlayerDomesticMerit()`、`executeCharity()`、`command_catalog.js` の `COMMAND_SPECS`、`domestic_rules.js` の内政効果、`PersonnelRules.addAchievement()` と `FactionSystem.updateRecognition()` を確認。開始時上限と一括処理途中の上限到達を区別する現行規則（RULE-DOMESTIC）を保持する。

## 3. 新規発見・改修
新規確定不具合0件。石高・鉱山開発、城壁修復、訓練、兵施しの5分岐で重複していた功績付与・承認欲求更新を、既存の行動済み確定と同じ成功ブロックに集約。実行種別の同一判定3か所をローカル変数に集約、未使用 `cost` を撤去。資源チェック、効果計算、資源控除、上限、実増分集計、功績→承認欲求→行動済みの順は不変。費用不足の武将は未行動のまま。民施しは全員分費用先払い・承認欲求15・別功績式のため統合しない。新規API、設定、保存状態、仕様変更なし。

## 4. 継続事項
旧火計計算、所領分配旧CSSクラスは保留継続。内政の表示費用はカタログの設定値を参照する。実表示検査未実施のため画面全般を正常とは断定しない。

## 5. 検証結果
- 改修前後 `node tests/run_tests.js` 各1,739成功・0失敗・1skip（配布外フォント）。既存テスト変更なし。
- 独立VM新旧比較13,500条件。内政5種類×開始値5×金6×米5×兵数3×参加人数3×派閥構成2。実製品の設定・カタログ・計算Rules・功績・FactionSystem・CommandSystemを読込。拠点状態、武将の経験／功績端数／承認欲求／行動状態、承認欲求更新時点の状態、結果文・履歴文・失敗ダイアログ、乱数消費数が完全一致。ゲーム参照とUIは模擬。自然観戦ではない。
- `verify_excel_bin_parity.py` 共通・1560・1570全出力一致。`verify_release_sources.js` 主要数式64,648件合格。`check_manual.py` PASS。
- 実ブラウザ、実IndexedDB、長期自然観戦、全画面画像比較は未実施。

## 6. 配布差分
更新4ファイル：js/command_system.js、js/config.js、index.html、docs/audits/README.md。本記録1件追加。削除なし。マニュアル本文・管理データ・CSS・画像・AI・保存仕様は不変。空フォントディレクトリ維持。
