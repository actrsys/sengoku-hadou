# r1236 停止診断バッジの表示責務一元化・保留検査完了

## 正本・判断
- ChatGPTライブラリ直近100件の再帰一覧で確認した最高版はr1235完全版（92,475,720 B、2026-12-10 11:15:56 JST作成）。取得済みZIPのサイズ・内部版表記・CRC照合。SHA256 `d9a56bc35f2e95183a0d1d25285e634c68bf0e57d3a55a02755714d77f52b56e`。Google Drive再帰非対応警告あり。ライブラリ全ページの再走査なし。
- 前回r1236候補は未配布であり、作業環境で確認できた候補ファイルはARCHITECTURE.mdとindex.htmlのみ。改修済みJS・検査結果を直接引き継げないため、r1235から前回方針を再構築した。過去の検査値の転記ではなく今回の検査を実施。
- ARCHITECTUREの改修判断・責務・検査配布規則、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの実機診断節、r1235内部監査記録、手元にある12/10 05:55定期監査原文を照合。
- DIAG-1236-01（構造整理、確定不具合ではない）：タイトルのshowEarlyPersistentTransitionCheckpointとGameManager._showPreviousAIDiagnosticはどちらも実起動時の回収経路。診断バッジの二重表示防止、DOM生成、閉鎖イベントをそれぞれ定義していた。取得元・表示文言には意図された差があるため保存側や文言判定は統合しない。

## 改修
- 専門View `SystemDiagnosticBadgeView.show(id, text, onClose)` に表示・二重表示防止・閉鎖を集約。保存値の取得・有効期限・閉鎖時の値一致解放は既存MobileTransitionCheckpointとGameManagerの窓口を維持。IDとCSSは変更なし。旧DOM生成式・閉鎖ハンドラは呼出元から完全撤去。
- 起動manifestでは専門Viewをapp_bootstrapより前へ配置。初回batch内の依存順を維持。新規ファイル1件は表示と保存の責務分離のため。可変常駐状態・timer・互換ラッパー・例外対応なし。clickは閉鎖時にDOMを除去するため1回限りのlistenerに統一（離脱済みDOMへの人工的な再clickは対象外）。
- 静的検査は新しい正本の所在と依存順を確認するよう更新。既存の期限回帰を強化し、早期/後期の先着表示維持、文言、閉鎖後の新記録保護・同一記録解放、session診断非削除を検証。初回は旧実装位置を検査する静的テスト1件が失敗し、当該条件を共通Viewに移して再検査（条件緩和なし）。ゲームの計算・乱数・AI判断・セーブ形式・静的外観・マスターデータ無変更。現行規則の改訂不要。

## 今回の検査
- Node v22.16.0、旧版・新版とも `node tests/run_tests.js` 1755成功0失敗1skip、終了コード0。skipは従来の非同梱フォント。既存テスト強化のみで件数不変。
- Chromium 144、旧版・新版の `node tests/run_visual_tests.js` とも成功表示55件、終了コード0。成功項目と順序一致（計測JSONの時間・フレーム数の揺らぎは同一値と主張しない）。版表記更新済み候補で実施。前回の保留理由を解消。
- 追加の実Chromium比較：実コードから回収関数を抽出し、実CSS/DOMとテスト用保存域で、12入力×早期/後期順2×閉鎖前の新記録書込有無2×1200×800/390×700の2表示構成＝96条件。表示HTML・computed style・寸法・先着DOM同一性・閉鎖前後の保存値が一致。代表画面各1枚のPNG SHA256も新旧一致（PC 5e3d330a93b2cdb153e39a269d4e3a158686fac9a7e7d381cbf8d00a27db3e70、SP 18efcc2b432b19e445c03f79563a82bb81559c43e71be1546ae647fc50471485）。保存域はテスト用Mapであり、実ブラウザの異なるタブ間ストレージ競合を検証したものではない。全ゲーム起動・実機スマホ・長期自然観戦・性能実測は未実施。
- `verify_excel_bin_parity.py` 3系統全出力一致、`verify_release_sources.js` 主要数式64,648件の存在検査（数式再計算ではない）、変更製品JS構文検査、`check_manual.py` 合格。配布差分・CRC・版表記・空フォントフォルダを最終照合する。

## 継続事項
- DIAG-1231-01部分対応。別タブの生存・異常終了判定および原子的競合排除は未解決。操作権から生存を推測しない。実二タブ検査を次の検証条件とする。SEL-1201-02自然到達、攻城統合収支、落城兵糧・撤退残置資源も継続。自動保存失敗時通知/同月再試行は仕様確認候補のまま。指定台帳は以前の監査で所在未確認、代替台帳を作らない。

## 配布差分（昇順）
- 追加: docs/audits/r1236_system_diagnostic_badge_view_ownership_2026-12-10.md、js/system_diagnostic_badge_view.js
- 更新: docs/audits/README.md、index.html、js/app_bootstrap.js、js/config.js、js/game.js、tests/run_tests.js
- 削除ファイルなし。旧重複処理は撤去済み。フォント非同梱仕様維持。
