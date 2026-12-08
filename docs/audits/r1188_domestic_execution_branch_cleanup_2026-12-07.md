# r1188 通常内政の実行分岐共通化

## 1. 監査対象
ライブラリ再帰新着100件内で最高版の完全版候補 `sengoku-hadou-main-r1187-ai-domestic-completion-cleanup-complete.zip`（92,350,161 B、SHA256 `8da62f535238b26e952becaa15fe1c81fcf10f716856d236e415a4ebf8ce45bd`）。取得・展開、CRC正常、内部r1187。現行マニュアル・運用規約・内政関連技術リファレンス・r1187個別監査を確認。最新外部定期監査は正本未取得・実コード未監査。全ページ走査・台帳取得・旧資料全巻再読は未実施。

## 2. 監査範囲
CommandSystem.executeCommand の通常内政5分岐、AIEngine.execInternalAffairs の石高・鉱山開発2分岐、DomesticRules.applyImprovement、COMMAND_SPECS、関連回帰テスト。

## 3. 新規発見・改修
確定不具合0件。プレイヤーは開発・修復の3分岐と訓練・兵施しの2分岐を各1分岐へ集約し、命令名は既存COMMAND_SPECS.labelを参照。開発・修復の効果算定後費用消費、訓練・兵施しの費用消費後効果算定という元の順序を維持。AIの石高・鉱山開発は既存設定の個別費用を選んで1分岐へ統合。予算不足時は従来同様に次候補へ。民施し・緊急修復・通常修復・徴兵の固有経路は変更しない。新規関数、設定、永続変数、互換層、専門ファイルなし。共通Rulesの呼出箇所数に依存する既存テスト2アサーションを共通窓口の参照確認に変更し、既存の実増分・上限の動作検査は維持。

## 4. 継続事項
旧火計計算・所領分配旧CSSクラスは対象外。仕様変更なし。

## 5. 検証結果
- 改修前・改修後の総合回帰は各1,739成功・0失敗・1スキップ（配布外フォント実体）。
- プレイヤー5種類の製品executeCommandとSkillManager等を接続したVM比較13,500条件で拠点・武将・承認欲求更新順・表示／履歴・乱数消費一致。
- AIの実行分岐を切り出し、製品AIEngine、DomesticRules、PersonnelRules、FactionSystemを接続したVM比較14,580条件一致。石高・鉱山と非対象（訓練）、資源量・利用可能金・効果上限・能力・忠誠・功績を組合せ。初回の比較は模擬gameのgetClanDaimyo欠落で停止し、補完後完走。全AIターン試験ではない。
- 管理Excel/BIN全出力フィールド一致、主要数式64,648件、マニュアル機械検査合格。
- 実ブラウザ、実IndexedDB、長期自然観戦は未実施。

## 6. 配布差分
追加：`docs/audits/r1188_domestic_execution_branch_cleanup_2026-12-07.md`。更新：`docs/audits/README.md`, `index.html`, `js/ai.js`, `js/command_system.js`, `js/config.js`, `tests/run_tests.js`。削除ファイルなし。CSS・画像・管理データ・セーブ形式・マニュアル本文不変。空フォントディレクトリ維持。比較用スクリプト・ログは非収録。
