# r1139 旧調査命令・未使用選択識別子の撤去（2026-12-05 JST）

## 起点と判断
ライブラリZIP/PATCH再帰一覧198項目を全ページ確認（Google Drive再帰非対応警告あり）。最高版r1138（92,146,703 B）の会話添付完全版を分離展開し、版表記・前回記録・現行マニュアル・運用規約・技術リファレンスの人事／コマンド領域を照合。19時回定期監査は実コード未検証のため実績に代用しない。

## 到達性と変更
現行のCOMMAND_MENU_STRUCTURE/COMMAND_SPECSに調査命令・旧引抜選択識別子は存在しない。startCommandはカタログ未登録命令を拒否、getValidTargetsも空配列を返す。resolveMapSelectionはvalidTargetsの確認が先行する。選択モードの直接設定は援軍専用経路、駆虎呑狼二段目、または現行選択の復帰であり、ロードは選択状態をリセットする。生産JS・HTML・CSS・ツール・データ定義の識別子検索で独立した入口なし。旧調査の担当者選択・確定・実行・地図ガイド・地図解決、PersonnelRules.calcInvestigate/getInvestigateProb、専用InvestigateDifficultyを撤去。未使用のkunishu_headhunt_target、kunishu_headhunt、headhunt_select_castle、info_investigate、investigationも撤去。現行の引抜・離間・暗殺・諸勢力コマンドは変更なし。investigatedUntil/Accuracyは現行表示・Castleモデル・保存の参照を持つため維持し、セーブ構造を変えない。技術リファレンス旧原文・監査履歴は保全。新規ラッパー・キャッシュ・専門ファイルなし。

## 検証
既存の地図対象種別対応試験を拡張し、カタログの地図選択と専用モードに対するガイドの完全対応・大名ラベル抑制リストの包含を検査。廃止済み調査選択は既存候補検査から除き、汎用の事前／事後イベント寿命検査は現行移動命令IDへ置換（期待結果不変）。総合試験1703成功0失敗1skip（配布対象外フォント）。マニュアル機械検査、3シナリオ管理Excel/BINフィールド一致、配布ソース・数式検査合格。版更新後の総合再試験も1703成功0失敗1skip。旧版総合再試験・全経路動的計測・実ブラウザ描画・実DB・自然長期観戦は未実施。静的到達性に基づく未使用コード削除であり、現行ゲームのルール変更ではない。

## 配布差分
追加：`docs/audits/r1139_unused_investigation_command_2026-12-05.md`。
更新：`docs/audits/README.md`、`index.html`（版のみ）、`js/command_system.js`、`js/config.js`、`js/personnel_rules.js`、`js/ui_map.js`、`tests/run_tests.js`。
削除ファイル：なし。空の `data/fonts/` 維持。CSS・画像・管理データ無変更。一時ログ・作業ファイルは配布外。
