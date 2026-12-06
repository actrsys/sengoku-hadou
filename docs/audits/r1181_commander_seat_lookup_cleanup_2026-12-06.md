# r1181 通常監査・国主席検索の一元化

## 1. 対象
ライブラリ再帰新着100件の最高版候補r1180 `sengoku-hadou-main-r1180-obsolete-delegation-view-cleanup-complete.zip`（92,332,988 B、SHA256 19131dcb4a500015e236f744425d955d1db5abe441616b0b77eba246d1a0af6a）。展開、内部版確認。現行マニュアルの所属・国主席・継承・面談規則、運用規約、規則索引、関連技術記述、r1146・r1180内部記録、21:57開始の外部r1180監査と保存ロード監査を照合。ライブラリ全ページ・旧資料全巻の逐語再読は未実施。

## 2. 監査範囲・改修
所属管理の城主判定・転任、LifeSystem死亡時の国主席確認・国主継承、InterviewSystemの方針対象範囲・作戦取得に同家の軍団長検索が重複していた。`PersonnelRules.findCommanderLegion(legions,busho)` に検索を集約、旧3関数を撤去、6呼出箇所を置換。同家・数値ID照合、先頭一致、派生バッジ非依存、未該当nullを維持。配列正本はGameManagerの初期化・DataManager・SaveManagerで保証される。別家への所属変更などを処理するため家ID条件を持たない検索は別契約なので変更しない。検索結果のキャッシュを追加せず、軍団長の変更を即時反映する。役職確定・継承・移動・会話生成の各System責務は変更なし。新規確定不具合0件、仕様変更なし。

## 3. 検証
- 改修前1737成功0失敗1skip。初回改修後は単体VMがPersonnelRulesを未読込で浪人移動試験1失敗。本番読込順に合わせて修正、テストローダーの依存供給を更新。新規の検索順・ID型・席変更・派生バッジ非依存テスト1件追加。途中のテスト挿入位置誤りによる構文エラーを修正。最終1738成功0失敗1skip（配布外フォント実体）。
- 1560/1570シナリオBINの各4042武将状態行、国主席90/70席を使用。各行の原値とID文字列化・派生バッジ変更の条件を、旧実装3関数と新共通関数で比較。48,504比較が同一の軍団参照またはnull。BIN行の比較であり、自然進行ではない。
- `python tools/check_manual.py` PASS。`node tools/verify_release_sources.js` 主要数式64,648件合格。`python tools/verify_excel_bin_parity.py` 3冊の出力フィールド全一致。
- 実ブラウザの新旧画像比較、実IndexedDB、長期自然観戦、外部台帳取得は未実施。前回の所領分配CSS・旧火計の保留は維持。

## 4. 配布
更新8ファイル（js/personnel_rules.js、js/affiliation_system.js、js/life_system.js、js/interview_system.js、js/config.js、index.html、tests/run_tests.js、docs/audits/README.md）、本記録1件追加。削除ファイルなし。数値設定・CSS・画像・管理Excel・BIN・セーブ形式は無変更。単層ZIP、空フォントディレクトリ保持。
