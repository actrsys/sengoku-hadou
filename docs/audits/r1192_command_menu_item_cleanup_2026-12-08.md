# r1192 通常コマンドメニュー項目の描画共通化

## 正本・調査
ChatGPTライブラリ新着100件（直下・日付フォルダ横断）で最高版r1191、`sengoku-hadou-main-r1191-special-command-menu-cleanup-complete.zip`（92,359,003 B、SHA-256 `fc9218a275671563ab08c20a21b9efb16c92bfe2fca347adf5b37b92dc52d960`）。全1,090エントリCRC正常、設定と起動HTML版表記一致。ARCHITECTURE.mdの現行規則・MAINTENANCE_POLICY.md・TECHNICAL_REFERENCE.mdのUI/コマンド関連箇所・rule_registry.jsonの入口およびr1191監査記録を照合。外部定期監査12月8日10時台はr1188候補までで実コード未監査。全ページ走査と外部台帳取得は未実施。

## 改修
- UIManagerのPC/スマホ双方の上位・下位メニューで重複する項目の分類・命令表示名取得・実行資格問い合わせ・ボタン生成を `_appendCommandMenuItems` へ集約。COMMAND_MENU_STRUCTURE、CommandSystem.getSpecs()、isCategoryDisabled()、canExecuteCommand() を従来どおり参照し、ボタン自体は既存 `_appendCommandMenuButton` を使用。命令起動用のローカル関数2本と旧4描画ループを撤去。スマホの空きセル数は共通処理が返す実描画件数を使用。
- PCの選択済み階層の開閉・スマホの戻り先・命令終了・特殊操作は既存の固有経路を維持。命令終了のPC/スマホでの取消処理の差は対象外とし、仕様判断なしに変更しない。UI差分32行追加・54行削除（差引22行削減）。新規設定・永続変数・互換ラッパー・専門ファイルなし。
- 新規確定不具合0件。旧火計・所領分配旧CSSは今回対象外。マニュアル本文、計算、乱数、AI、CSS、画像、管理データ、保存形式は無変更。

## 検証
- 旧版総合回帰1,739成功・0失敗・1skip。新版初回は起動ローダーのキャッシュ版番号更新漏れで1件失敗。HTMLのキャッシュ指定をr1192に揃えて再実行し、1,739成功・0失敗・1skip（配布対象外のフォント実体）を確認。
- 旧新の製品UIManagerとCOMMAND_MENU_STRUCTURE/COMMAND_SPECSをVMで比較。通常メニュー4,636条件（全階層、PC/SP、資格、クリック、描画後の入力失効、欠落spec、未知階層、資格関数なし、資格問い合わせ順序）、単独メニュー1,344条件（援軍取消、自拠点復帰、領域の有無等）で、構造・class・文言・無効状態・呼出順・選択状態が一致。模擬DOM・模擬ゲームによる比較であり、人工境界は不具合認定ではない。比較スクリプトは作業用で配布外。
- node --check js/ui.js、管理Excel/BIN全出力フィールド照合、主要数式64,648件検査合格。実ブラウザ・実IndexedDB・長期自然観戦・旧資料全巻再読は未実施。

## 配布
更新：docs/audits/README.md、index.html、js/config.js、js/ui.js。追加：本記録。削除ファイル：なし。版r1192。
