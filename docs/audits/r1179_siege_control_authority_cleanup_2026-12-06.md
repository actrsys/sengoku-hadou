# r1179 通常監査・攻城戦操作資格の一元化

## 1. 監査対象
ライブラリ新着100項目の再帰一覧で r1178 完全版を確認。コンテナ内同名ZIP `sengoku-hadou-main-r1178-biography-selector-cleanup-complete.zip`（92,331,071 B、SHA256 b85aa28eb1f7146e2af957474976a9cd2d8c1ee5de99ac4393deeb0a65349717、CRC正常、1,077エントリ）と作業コピー全ファイルを照合。内部版r1178、ARCHITECTURE・運用規約・技術リファレンスの戦争/UI関連・規則索引・r1177/r1178監査記録を確認。直近の外部定期監査（20:57報告）はr1175候補確認のみ、実コード未監査。仕様変更なしの通常監査を実施。

## 2. 監査範囲・新規発見・改修
- `js/ui.js` の `renderWarControls()` が、`js/war.js` の `WarManager.checkIsMyTurn()` と本隊・四援軍の操作資格を二重管理していた。画面側には諸勢力除外条件も複製されていなかった。ただし実コードの唯一の呼出元は `WarManager.advanceWarTurn()` の操作可能分岐であり、通常の到達経路での誤操作は確認されていない。確定実プレイ不具合とは認定せず、既存の `checkIsMyTurn(s)` を直接参照する共通化だけ行う。観戦時の画面遮蔽、遮蔽の確定順、ボタン生成・クリック・撤退判定・SE・実行側の資格判定は維持。新しい状態・API・設定値なし。
- 既存の操作不能UI回帰テストを共通資格参照および観戦条件を確認する形に更新。件数増加なし。
- `trackLoadingTask()` は現行のロード待機契約に明記されたAPIなので維持。旧 `showDelegateListModal()` は製品コードからの呼出元がないが委任画面群のテスト・関連契約が残るため、一括撤去は今回保留。旧火計関連も前回の保留を維持。確定した実プレイ不具合は0件。

## 3. 検証
- 旧版・新版 `node tests/run_tests.js`：ともに1739成功、0失敗、1skip（配布外フォント実体）。新版の初回は起動ローダーの版クエリ更新漏れ1件を検出、修正後に全件再実行した。
- 旧新の実際の `WarManager.checkIsMyTurn()` と `UIManager.renderWarControls()` をNode VM上で実行。6役割×観戦2×所有者4（0/1/2/文字列1）×委任2×諸勢力2＝192条件。既存呼出元と同じ資格判定で168条件を両版とも除外。到達24条件についてDOMスタブのボタン構造・テキスト・クラス・遮蔽・選択と決定のSE・クリック2回時の命令発行が一致。観戦時のクリック無効を確認。実ブラウザ・ピクセル比較ではない。
- `python tools/check_manual.py` PASS。`node tools/verify_release_sources.js` 主要数式64,648件、`python tools/verify_excel_bin_parity.py` 全3冊の全出力フィールド一致。
- 未実施：全ライブラリページ、外部台帳取得、旧資料全巻逐語再読、実ブラウザ、全画面新旧比較、実IndexedDB、長期自然観戦。

## 4. 配布差分
更新5ファイル（js/ui.js、tests/run_tests.js、js/config.js、index.html、docs/audits/README.md）、追加本記録1件、削除ファイルなし。WarManagerと計算・AI・CSS・画像・管理Excel・BIN・セーブ実装は無変更。空のdata/fonts/保持。現行マニュアルの規則本文は変更不要。
