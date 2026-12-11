# r1264 攻城戦の固定操作欄解放（WAR-1264-01）

## 正本・調査範囲
ChatGPTライブラリ再帰新着100件中の最高版r1263（file_00000000cb6082118a3cb8f1bb6867f0、92,575,127 B）を使用。配布ZIPのSHA256 `ab08d9b9d14b93faaaede15f6c42cb4e657add3681c58c81bfc0a779f5dc57fe`、1164項目（1163ファイル、3ディレクトリ）、CRC正常、展開済み全ファイル一致。全ページ未確認、Drive再帰非対応警告あり。ARCHITECTUREの監査・画面寿命・会話引継ぎ規定、MAINTENANCE_POLICY、TECHNICAL_REFERENCEのタイトル復帰境界、r1263監査を参照。攻城戦の操作欄・戦況コールバックと捕虜処遇の引継ぎを調査した。

## 確認事項と改修
攻城戦の固定 `#war-controls` は開幕時に `replaceChildren()` で旧ボタンを取り除くが、通常閉鎖・強制画面リセットでは非表示にするだけだった。結果、作戦ボタン、思考メッセージ、戦況メッセージとそのクリック閉包が次の攻城戦までDOMに残る。戦況コールバック自体は既存の世代失効で正常に抑止される。二重戦闘計算や資源増殖が確認されたわけではない。メモリ上の旧操作参照を残さないための解放処理改善と分類する。

既存の開幕時の作戦欄クリアと入力遮断、AIガード非表示をUIManagerの `_releaseWarControls()` に集約。開幕の非表示準備、通常閉鎖の `afterHide`、強制リセットの全モーダル非表示後に同じ処理を使用。背景復旧paint待ちの間は作戦欄を消さず、旧閉鎖失効時は従来のcover世代判定に委ねる。通常の作戦選択・戦況表示・戦闘計算・乱数・CSS・待機時間・セーブ形式に変更なし。新規永続状態・タイマーなし。既存の短時間世代ガード付きタイマーは失効後無作用で自然終了する。全タイマーの物理取消やヒープ容量の測定は行っていない。

## 検証結果
旧版総合1766成功（直前の実行記録）、新版最終1767成功0失敗1skip（配布仕様によるフォント実体未収録）。追加回帰はcover閉鎖完了・非同期復帰中の表示保持・即時閉鎖・再公開の正規UI処理を使用。抽出式の既存cover試験はdocument.getElementByIdのfixtureを補完。JS構文77ファイル、マニュアルregistry・規則マーカー・リンク・原文来歴・資料階層の検査、Excel/BIN3系統完全一致、主要数式64648件存在検査合格。製品視覚回帰55件成功表示、プロセス終了、失敗表示なし（終了コードの個別捕捉なし）。

独立Chromium試験：製品HTML・CSS・UIManagerを用い、PC 1280×720・SP相当540×960で各6条件を比較。地図復旧・顔待機・一部Manager依存を簡略化。CSPは隔離試験のみバイパス。下記は閉鎖後の作戦欄子要素数（PC/SP同じ）。

| 条件 | 旧 | 新 |
|---|---:|---:|
| 作戦選択後閉鎖 | 2 | 0 |
| 戦況表示中閉鎖 | 1 | 0 |
| 思考中閉鎖 | 1 | 0 |
| 戦況表示中強制リセット | 1 | 0 |
| 再公開 | 0 | 0 |
| 通常戦況完了（表示中） | 1 | 1 |

正常完了では進行callback1回、失効時は0回で旧新版一致。閉鎖時は旧8不一致、新12条件合格（通常完了・再公開を含む）。再現方法：`Object.create(UIManager.prototype)` に製品の `warModal`、`warControls` と有効な攻撃側command stateを設定、`setWarModalVisible(true)` で公開。`renderWarControls(true)` の最初のボタンを1回選択、または `showWarThinkingMessage`、`showWarActionMessage(['旧戦況'], callback)` を実行し、`await setWarModalVisible(false)` または `forceResetModals({skipBackgroundRecovery:true})` の直後に `warControls.childElementCount` と disabled-area、hiddenを比較。再公開・2050ms経過による正常完了も確認。捕虜処遇は実際のwar_effort.jsの `_guardPrisonerPhaseCallback`、`startPrisonerPhase`、`finishPrisonerPhase` をVMで実行。正常、session差替、戦争世代、操作勢力、flow失効、finishing、処断完了、処断待機中失効、処断待機中差替の計9条件で旧新版とも合格。死亡処理・UI表示等はfixtureであり、実際の捕虜処遇全体ではない。既存の処断待機・ターン復帰Promise回帰も合格。捕虜コード変更なし。

## 継続事項
WAR-1264-01 局所回帰合格、実戦での連続攻城戦→戦後会話の通し確認待ち。WAR-1263-01、WAR-1262-01自然戦闘検証、WAR-1261-02/03、WAR-1260-01、WAR-1259-02、WAR-1256-01/02を維持。指定台帳は今回未取得、代替台帳の追加なし。実機・長期自然観戦・全画素旧新版比較・ヒープ実測は未実施。次は戦争リザルト→捕虜処遇→終戦完了の画面引継ぎと、捕虜処遇の選択状態・旧選択DOMを重点調査する。

## 配布差分
追加1：本記録。更新5：docs/audits/README.md、index.html、js/config.js、js/ui.js、tests/run_tests.js。削除0。GitHub・公開環境は変更なし。
