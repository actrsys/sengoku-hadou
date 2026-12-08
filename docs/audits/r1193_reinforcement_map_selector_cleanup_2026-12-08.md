# r1193 援軍地図選択開始処理の共通化

## 正本・調査
ChatGPTライブラリ新着100件（直下・日付フォルダ横断）で最高版r1192、`sengoku-hadou-main-r1192-command-menu-item-cleanup-complete.zip`（92,361,076 B、SHA-256 `e3cc75b2b415e847ca89e2172a18db2020aa20d69192762db1a76ea6101697b4`）。内部config・起動HTMLの版表記一致。ARCHITECTUREの監査・責務・戦争規則、MAINTENANCE_POLICY、TECHNICAL_REFERENCEのUI/戦争準備関連、rule_registryの入口、r1192内部記録、r1191外部監査（12月8日10:59）を照合。全ページ走査と台帳の独立取得は未実施。

## 改修
攻撃・防衛×自軍・他家の援軍地図選択4経路で重複していたモーダル初期化、tempReinfData設定、選択モード設定、対象ID生成、地図描画、案内ログ、選択メニュー描画をUIManager._showReinforcementMapSelectorに集約。各既存公開入口は固有の引数と取消コールバックを渡す。処理順、対象順、案内文、取消結果は維持。防衛他家援軍の旧3引数呼出はwar_effort.jsの1か所のみであり、明示的にnullを渡す4引数形に統一。command_system.jsの復帰経路は元から4引数形。引数型による互換分岐を完全撤去。新しい永続状態・設定・専門ファイル・互換ラッパーなし。

外部監査で報告された援軍取消二重呼出候補について、renderSelectionModeMenu→showDialog→processDialogQueue→cancelMapSelection→onCancel→startWarの実装を追跡。顔準備await前後と既存の戦争世代・ターン世代の確認を読んだ。通常の連打で確認表示前に複数キューが成立するかの実ブラウザ検証は未実施であり、人工コールバック試験を実害と断定せずガード追加・仕様変更を保留。新規確定不具合0件。旧火計・所領分配旧CSSは対象外。

## 検証
- 製品UIManagerの旧新VM比較60条件：4経路、候補0/1/2件、援軍データ有無、防衛旧3引数相当と4引数、取消有無。モーダル初期化時の旧状態、データ・対象順、描画・案内・取消呼出順と戻り値が一致。模擬ゲーム・UIであり実ブラウザではない。
- node --check js/ui.js、js/war_effort.js 成功。総合回帰 1,739成功・0失敗・1skip（配布対象外フォント）。改修前の総合再実行は未実施。
- 管理Excel/BIN全出力フィールド、主要数式64,648件、マニュアル機械検査合格。実ブラウザ・実IndexedDB・長期自然観戦・旧資料全巻再読は未実施。

## 配布
更新5：docs/audits/README.md、index.html、js/config.js、js/ui.js、js/war_effort.js。追加1：本記録。削除ファイルなし。版r1193。マニュアル本文、CSS、画像、管理データ、計算式、乱数、AI判断、セーブ形式無変更。
