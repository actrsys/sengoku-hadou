# r1187 AI内政の完了処理共通化

## 1. 監査対象
ライブラリ再帰新着100件中の最高版候補 `sengoku-hadou-main-r1186-domestic-improvement-rules-cleanup-complete.zip`（92,347,942 B、SHA256 `d4178460151ba26948efa3effd92e29c5248be42a4f961e5b3624d08c974e805`）を取得・展開。1,085エントリのCRC正常、内部r1186。現行マニュアル・運用規約・技術リファレンスの監査・内政関連節・規則索引・r1186監査記録を確認。最新外部定期監査は正本未取得・実コード未監査。全ページ走査、外部台帳取得、旧資料全巻再読は未実施。

## 2. 監査範囲
`AIEngine._executeDomesticRepair`、`_executeDomesticCharity`、`execInternalAffairs`の徴兵・訓練・兵施し・石高・鉱山分岐。各内政完了時に功績付与、承認欲求更新、行動済み確定が同順序で重複。r1186の共通上限計算を維持。

## 3. 新規発見・改修
確定不具合0件。AI内政7種の成功後処理を `_completeDomesticAction(doer, achievement, recognition)` に集約。旧7箇所の処理を撤去。功績算式・承認欲求量・費用・経験値・効果上限・実行条件は不変。民施しは上限適用前効果に基づく功績、徴兵は固定功績、通常内政は実増分に基づく功績を維持。功績の正本はPersonnelRules、承認欲求の正本はFactionSystem。緊急・通常修復/施しの既存窓口を維持。プレイヤー側の固有処理、徴兵の新兵品質差、AI候補選定、他命令は変更なし。新規永続変数・設定・専門ファイル・互換ラッパーなし。

## 4. 継続事項
旧火計計算・所領分配旧CSSクラスは今回対象外。仕様変更なし。

## 5. 検証結果
- 改修前1,739成功・0失敗・1スキップ。初回改修後1,736成功・3失敗・1スキップ。広域徴兵の分岐抽出fixtureがAI実体でなかったため、実AIインスタンスへ接続し再実行で1,739成功・0失敗・1スキップ（配布外フォント）。
- 独立VM新旧比較6,048条件（成立4,128、不成立1,920）。製品AIの内政実行分岐と実際のDomesticRules・PersonnelRules・FactionSystemを使用。兵数・人口・資源・能力経験値・功績・承認欲求・行動済み状態・更新時点・乱数消費が全条件一致。判断からの全AIターン試験ではない。模擬ゲーム参照、SkillManager未接続。
- `verify_excel_bin_parity.py` 共通・1560・1570全出力一致。`verify_release_sources.js` 主要数式64,648件合格。`check_manual.py` 合格。配布CRCと差分は梱包後に照合。
- 実ブラウザ、実IndexedDB、長期自然観戦は未実施。

## 6. 配布差分
追加：本記録1件。更新：`docs/audits/README.md`、`index.html`、`js/ai.js`、`js/config.js`、`tests/run_tests.js`。削除ファイルなし。CSS・画像・管理データ・保存形式・マニュアル本文は不変。空フォントディレクトリ維持。一時比較スクリプトとログは配布しない。
