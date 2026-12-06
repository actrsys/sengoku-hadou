# r1177 通常監査・旧攻城コマンド／地方ハイライト撤去

## 1. 監査対象
ライブラリ新着100項目の再帰一覧でr1176完全版を確認し取得。`sengoku-hadou-main-r1176-obsolete-context-menu-cleanup-complete.zip`、92,327,031 B、SHA256 9315131b4b97ed7e17f9bca4438bfa6524eba2c86620844e8d4215e5086f9596。CRC正常、内部r1176表記一致、1,075エントリ。現行ARCHITECTURE、運用規約、技術リファレンスの戦争・UI関連記述、r1176監査記録を照合。外交等の仕様再検討はユーザー指示により行わない。

## 2. 監査範囲・新規発見
- `js/war.js` の旧 `getAvailableCommands()` は実行コード・HTML・CSS・ツールに呼出元なし。現行コマンド描画は `js/ui.js` の攻城戦操作部、AI選択は `WarManager` 内の現行処理が担当。旧一覧の定義のみを撤去し、`checkIsMyTurn()` と現行のコマンド、撤退条件、選択・計算・乱数は変更しない。
- `js/ui_map.js` の旧 `highlightRegion()` / `clearHighlight()` と `province-overlay` は呼出元なし。旧レイヤーの生成・消去処理とモバイル一時資源解放配列内の残存IDを削除。現役 `hover-blink-overlay` / `keep-blink-overlay`、継続レイヤー、CSSの動的光彩クラスは維持。既存の一時資源テストを更新し、旧IDの不在を検証。
- 旧 `WarSystem.calcFire()`、その専用設定 `FireSuccessBase` / `FireDamageFactor` と `SkillManager.calcBugeiFireDefenseBonus()` は現行火計経路から参照されない。ただし武芸の旧説明定義に火計防御の記述があり、現行の意味を無断で変更しないため、今回は関連一式を削除・復活・変更しない。確定した実プレイ不具合とは分類しない。
- 他の未参照候補は到達性が確定しておらず変更しない。ゲーム仕様変更なし。

## 3. 検証結果
- r1176/r1177とも `node tests/run_tests.js` 1739成功、0失敗、1skip（配布外フォント実体）。
- `python tools/check_manual.py` PASS。`node tools/verify_release_sources.js` 主要数式64,648件、`python tools/verify_excel_bin_parity.py` 3冊の全出力フィールド一致。
- 新版の `node tests/run_visual_tests.js` を15秒上限で実行し、成功ログ28行。攻城戦PC/SP最終computed layout、野戦、地図光彩・軍団マーカー、雪Canvas、モーダル20回切替（PC/SP/低メモリ）通過。時間切れにつき全体完走なし。今回の旧新スクリーンショット比較は未実施。
- 旧版からの差分を照合：実装の変更は旧3関数の削除、旧レイヤーIDの削除、版指定のみ。CSS・管理データ・画像・AI・現行戦闘計算・セーブ実装を変更しない。
- 全ライブラリページ・外部台帳・最新外部定期監査・旧資料全巻の逐語再読、長期自然観戦、実IndexedDBは未実施。解決済み案件の再登録なし。

## 4. 配布差分
更新5ファイル（js/war.js、js/ui_map.js、tests/run_tests.js、js/config.js、index.html）と監査索引（計6）、追加本記録1件、削除ファイルなし。空のdata/fonts/を保持。現行規則本文は変更不要。
