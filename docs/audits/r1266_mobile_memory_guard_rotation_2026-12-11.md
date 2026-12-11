# r1266 戦闘中の端末切替後のメモリガード解除（UI-1266-01）

## 正本・調査範囲
ライブラリ新着100件中最高版 r1265（file_000000000d24820bb66337c869f2b8eb、92,583,742 B、SHA256 fd127bb681fef9c59cccbc454f42d288cb61a58379242d84e83aa93ad3b2a709）。全ページ未確認、Google Drive再帰非対応警告あり。ARCHITECTUREの安定性・軽量化・ちらつき禁止・画面寿命、MAINTENANCE_POLICY、r1265監査記録、現行UI/CSSを照合。

## 発見・修正
スマホ表示で `suspendMainMapForBattle` → `pauseBackgroundUpdates` → `releaseMobileTransientMapResources` により `mobile-memory-guard` を付与。休止中にPC表示へ切替して終戦すると `resumeBackgroundUpdates` から呼ばれる `recoverMobileMapResources` がPC判定で早期returnし、旧classが残る。再びスマホ表示へ戻るとCSS style.css:7209以降で城カードのfilter・animation等が不要に抑止される。現在の端末モードではなく休止中に付いたclassを解放すべきなので、既存の解除窓口の早期returnだけを撤去。新規状態・キャッシュ・タイマー・例外処理なし。通常のPC/スマホ、地図復旧、操作パネル同期、戦闘計算・乱数・セーブ形式・CSSは維持。PC開始→スマホへの切替中に背景を追加非表示にする変更は行わない（今回の修正範囲外）。

## 再現と検証
製品HTML/CSSとui.js/ui_map.jsを読み込んだChromiumで、野戦・攻城戦・双方所有の3種類×開始/復帰/再切替の4系列（SP→PC→SP、SP→SP→SP、PC→SP→PC、PC→PC→SP）。本物のsuspendMainMapForBattle、handleLayoutModeChange、resumeMainMapAfterBattle、releaseMobileTransientMapResources、recoverMobileMapResourcesを使用。各系列で休止中は地図描画とパネル更新0回、最後の所有者解除後は各1回・復旧1回・display復元・予約解放を確認。実CSSのglow-blue城カードのcomputed filterを検査。旧版9/12合格、3/12不一致（SP→PC→SPでguard残存・filter none）、新版12/12合格。初回のブラウザ試験は製品CSPでインライン試験コードが阻止されたため、隔離fixtureに限りbypass_cspを指定し再実行。重いrenderMap、情報更新、Canvas復旧などは呼出数を計測するstub。実端末回転やゲーム全体の通し検証ではない。

追加回帰はtests/run_tests.js末尾のr1266テスト（4系列×3所有者、実UI共通窓口）。新版1769成功0失敗1skip（フォント非同梱）。旧版1768成功は前回記録値。JS構文77ファイル、Excel/BIN 3系統、主要数式64648件合格。視覚回帰は12秒上限により終了コード124、28件の成功表示まで確認、全体未完了。実機、自然戦闘、実Canvasの回転描画・画素比較、メモリ/速度実測なし。

## 継続事項
UI-1266-01 局所再現・回帰解決。実端末での自然戦闘/回転確認待ち。PC開始からSPに切り替えた時の休止方針、resizeの遅延処理と地図世代境界は別途調査。従来の仕様確認事項は維持し、指定台帳を未取得のため代替台帳を増設しない。次回はresize予約と旧地図の中心座標の持越しを精査する。

## 配布差分
追加1：本記録。更新5：docs/audits/README.md、index.html、js/config.js、js/ui_map.js、tests/run_tests.js。削除0。公開環境/GitHubは変更なし。
