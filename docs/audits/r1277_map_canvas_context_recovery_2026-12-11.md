# r1277 地図Canvasの描画成功判定と自動復元監査（UI-1277-01/02）

## 正本・規則
ChatGPTライブラリ再帰新着100件の最高版 r1276 完全版 `sengoku-hadou-main-r1276-map-recovery-duplicate-paint-complete.zip`、92,625,437 bytes、SHA-256 `335edf16c2fb27a5ea702ffe943c5626416715f534cbc1daf3dd4112df012ea1`。内部config/index r1276、1176ファイル、CRC正常。Drive再帰非対応警告・後続ページ未確認。ARCHITECTURE §1/2/5/6、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの継続Canvas・非表示復帰・帯描画、r1276記録を照合。実経路は renderMap / updateClanColors / updateSnowOverlay / resumeBackgroundUpdates / 次フレームの復旧。Canvas 2Dの資源喪失はブラウザが通知する既存の信頼境界。通常操作でGPU資源喪失そのものを発生させてはいない。

## UI-1277-01 成功記録と雪の復旧
2D contextが失われると描画命令が例外を投げず無作用となり得る。旧帯状・局所描画はcontextが非nullなら成功を返し、空のCanvasを成功hashとして記録する。また雪の軽量復旧は寸法だけを見ており、失敗hashが無効でも再試行しなかった。直接の雪更新でモードが変わる際も、既存Canvasの寸法変更によってpixelが消えたのに旧hashが一致して省略された。通常のlayout同期は先に雪dirtyを立てるので、最後のケースは直接更新の境界検証であり通常操作の発生頻度は未確認。

- `_canPaintMapCanvas` に取得失敗と `isContextLost()` の確認・既存成功記録の無効化を集約。帯状/局所の開始と終了だけで判定し、pixel単位の確認を追加しない。API非対応時は従来経路を維持。
- `_ensureMapOverlayCanvas` の内部寸法変更時に既存成功記録を無効化。雪の復旧要否は期待寸法と既存成功hash・同一DOMで確認し、描画失敗を次の既存復旧機会で再試行。雪の画素readbackは追加しない。通常の天候dirtyのみを合成面欠損とは見なさず、初雪の健全なPC地図の再提示抑止を維持。
- 新規状態・タイマー・イベントリスナーなし。計算式、解像度、色、模様、レイヤー順、正常系描画順、ゲーム処理・乱数に変更なし。

## UI-1277-02 自動復元の取消
旧 `_bindMapCanvasRecovery` は `contextlost` で `preventDefault()` を実行していた。Canvas 2Dでは取消が自動復元を止めるため、既存 `contextrestored` による復旧契約と矛盾する。不要な取消のみ撤去し、現行Canvas照合・無効化・復元通知・背景休止判定を維持した。根拠: MDN https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/contextlost_event および https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/isContextLost 。実機の自動復元成功そのものは未検証。

## 比較・検査
Chromium製品ui_map.js、CSS、実Canvas（64×64または128×96の検証用ID地図）。障害注入は `getContext` のnull、`isContextLost` のtrue、putImageData無作用をProxyで模擬し、実際のOS/GPU障害を発生させたわけではない。
- PC/通常SP/低メモリSP × 勢力色/雪 × 描画前喪失・描画中喪失・取得失敗＝18条件。雪の直接更新でのモード切替3条件を追加。旧版3/21、新版21/21。旧版の雪は失敗後の軽量復旧で透明のまま。新版は失敗時にhashを立てず、復旧後に元のRGBAと一致。寸法切替でも雪が描かれる。
- 取消可能な `contextlost` イベントを実Canvasで人工dispatch（2層×3モード=6条件）。旧版6件取消、新版6件非取消。別途人工 `contextrestored` をdispatchした場合は双方ともhash再記録・元RGBA復元。ブラウザ自体の自動復元成功を実証したものではない。
- 前回r1276の正常系24条件を旧新版で再比較。RGBA全値・寸法・Canvas同一性・DOM順序・再提示回数・全面描画回数が一致。128×96の小型地図を使用。
- 回帰テスト追加1件（3モード×2層×5障害/正常/非対応条件=30組に局所描画・イベント通知を追加検査）、既存初雪検査を新しい寸法照合契約へ合わせる。初回はfixtureの寸法取得・画素状態模擬不足で2失敗、fixtureを修正して再実行。最終1780成功0失敗1skip（フォント非同梱）。旧版1779成功は前回実行ログ。
- JS本体構文77ファイル合格、変更テスト構文合格。Excel/BIN3系統完全一致、主要数式64648件存在。マニュアル整合性合格。視覚回帰は下記追記。

## 変更・継続
追加: 本記録。更新: docs/audits/README.md, index.html, js/config.js, js/ui_map.js, tests/run_tests.js。削除なし。仕様・マニュアル・データ・CSS・素材変更なし。旧版の不要なイベント取消を撤去。公開環境/GitHub無変更。旧仕様確認事項・UI-1275-03は維持。実機のGPU資源喪失、自然戦闘、全サイズ地図の速度/メモリ測定は未実施。次はcontextrestoredの通知が背景停止・旧DOM差替と重なった際の復旧順序、連続障害の再試行と合成面再提示回数を調べる。

視覚回帰：成功表示55件、終了コード0。
