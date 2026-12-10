# r1239 停止診断の保存領域アクセス拒否時の例外漏出修正

## 正本・監査対象
- ライブラリ再帰直近100件で最高版r1238（file_000000005d488211ba3f7c15c7620317、92,486,725 B、12/10 13:39:46 JST作成）を取得し、内部版表記・CRCを照合。SHA256 `3ac7fa48637c40011813a2e86d1fbbd0495873b77f7a68bbc77aace5270bc1e4`。Google Drive再帰非対応警告あり、全ページ再走査なし。12/10 12:56の外部r1235監査原文、現行ARCHITECTURE、MAINTENANCE_POLICY、TECHNICAL_REFERENCEの診断関連、r1238内部監査と照合。
- DIAG-1239-01（確定不具合）：`GameManager.writeSystemDiagnostic` 冒頭の `typeof sessionStorage` は、Storageの存在確認であってもWindowのgetterを実行する。アクセス拒否時にSecurityErrorがtryの外へ漏れ、呼出元のゲーム進行を中断し得る。Chromiumのabout:blankの実Storage getterで旧版のゲーム中・タイトル・PCの3条件を再現。通常のStorage取得・保存の例外処理は既存のread/restore窓口に実装済み。

## 改修・判断
- `writeSystemDiagnostic` 冒頭の重複したStorage存在確認を削除。Storage有無・アクセス拒否の判定は既存 `restoreSystemDiagnosticRaw` に委譲。タイトルの早期returnを維持し、PC判定を既存tryの内側へ移動。DOMを持たないシミュレーションでも例外が外へ漏れない。保存成功時だけバッジを消す既存規則、診断内容・保存順・通常のUI、ゲーム仕様・乱数・計算・データ形式を維持。新規製品関数、状態、タイマー、互換処理、個別例外なし。マニュアル規則変更なし。
- 再発防止検査1件追加。Storage getterが投げる場合、未定義の場合、タイトル/PCではアクセスしないこと、失敗時はバッジ消去を呼ばないことを検証。既存検査の合格条件は緩和しない。初回改修後の総合検査でDOMのない環境の3件が失敗したため、製品側の既存try範囲にPC判定を移し、再検査を行った。

## 検証
- Node v22.16.0。旧版1755成功0失敗1skip、最終版1756成功0失敗1skip。非同梱4フォントによる既存skip。Chromiumの検査用documentによるアクセス拒否の実再現：about:blankで `void sessionStorage` がSecurityErrorになることを確認。実GameManager.prototypeから作成した対象をゲーム中非PC・タイトル非PC・ゲーム中PCに設定し、`writeSystemDiagnostic` を呼ぶ。旧版3条件すべてSecurityError、新版3条件すべて外部例外なし。readはnull、restoreはfalse。通常プレイでの自然発生は未確認。正常なStorageを模した184条件の追加ブラウザ比較ではPC/SPのDOM・CSS・保存値・閉鎖動作と代表PNGハッシュが旧版と一致（1200×800、390×700）。
- 全視覚回帰 `node tests/run_visual_tests.js` は旧版終了コード0、最終製品コード版成功表示55件・終了コード0。今回の旧版ログには並行実行の書込による欠損があり項目順完全一致の根拠には使わない。前回r1238の正常ログ55件と最終版の項目を比較。最後のVM検査アサーション追加は製品コードおよび視覚検査に影響しない。
- 管理Excel/BIN全出力3系統一致、主要数式存在64648件（再計算ではない）、マニュアル検査合格、変更JS構文検査合格。管理データと非同梱フォント仕様を維持。配布ZIPのCRC・変更対象外バイト・版番号照合。

## 継続事項
- DIAG-1231-01：実二タブ検査をPlaywright/Chromiumで試みたが、同一オリジンの検査用HTTPページ遷移が `net::ERR_BLOCKED_BY_ADMINISTRATOR` で拒否。実共有ストレージの競合・生存判定・異常終了回収は未検証、部分対応維持。今回の修正で解決とはしない。実機スマホ、全ゲーム起動、長期自然観戦、実性能測定も未実施。SEL-1201-02、攻城統合収支、落城兵糧・撤退残置資源、自動保存失敗通知/再試行の状態を維持。指定台帳は過去監査で所在未確認、代替台帳なし。

## 配布差分
- 更新：js/game.js、tests/run_tests.js、js/config.js、index.html、docs/audits/README.md。
- 追加：本監査記録。削除ファイルなし。
