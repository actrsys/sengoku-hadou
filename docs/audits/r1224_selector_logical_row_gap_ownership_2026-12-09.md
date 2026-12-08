# r1224 共通一覧の論理行間計測一元化・視覚検査契約修復

## 正本・参照
- ChatGPTライブラリ直近100件（作成日時降順、再帰）でr1223完全版92,441,724 Bを確認。会話添付ZIPのSHA256 `5bd547ebe428f88283f1feddde448864e0d0cbc5f6732181bba540c9a3f3bf74` は12月9日00:01定期監査記録と一致。新規展開し内部版表記・CRCを確認。全ページ再走査なし、Google Drive再帰非対応警告あり。
- ARCHITECTUREの監査判断・責務・論理座標・配布規則、運用規約、関連技術リファレンス、r1223内部記録、00:01外部監査を照合。定期監査の提案をそのまま採用せず実コード・検査コードを再確認。

## 発見と対応
- SEL-1224-01（構造整理）：SelectorModalViewの行高補正、行送り実測、UIInfoManagerの仮想行本体のgap指定に同一のrowGap/gap/0取得式が3か所存在。既存専門ViewのgetLogicalListRowGap(innerWrapper)へ一本化。computed style取得を一度にし、論理CSS px、既存の数値解釈・fallback・描画タイミング・CSS・履歴除外は維持。旧式を全撤去。新規常駐状態・個別例外・互換処理なし。
- SEL-1224-02（検査不備）：r1223で廃止した引数を視覚検査の4箇所が渡しており、現行APIはisConnectedのない旧引数に対してnullを返す。製品に互換分岐を復活させず、既存検査へ実一覧DOMを渡す。文字幅検査のView代替は実Viewを生成し、当該検査でのみ必要なopen/行高の代替を上書きする方式へ変更（新旧の製品コードへの不要なガード追加なし）。既存の検査条件・許容差は維持。
- SEL-1201-02（継続調査）：空諸勢力一覧のソート見出し外観は変更しない。自然進行到達・外観仕様判断、r1216→r1222全差分の独立再監査は未実施。

## 検証
- Node v22.16.0。総合回帰テスト旧・新1751成功、0失敗、1skip（非同梱フォント）。既存テストに小数rowGap、gapへのfallback、normal時の0、単一computed style取得、定義の一元化を追加。変更JS・テスト構文検査合格。
- Chromiumで製品CSS・一覧レンダラー・検査用候補を使い、PC/スマホ/低メモリの11条件（0/1/27/80/220件、復元位置を含む）×6状態を新旧比較。HTML・行寸法・行間・位置・ページャー・操作履歴・候補取得順は66状態一致。スクロールバー更新は記録用関数に代替。
- 既存視覚検査のvalidateLowMemoryPagerLayoutとvalidateIncrementalListTextFitを一時ランナーで個別実行し合格。整数行フィット、PC縮小時の論理行高不変、補助footer、通常/仮想/低メモリの文字調整および予約解除を確認。全視覚検査・全ゲーム起動・実機スマホ・自然観戦・実性能計測は未実施。
- 管理Excel/BINの全出力項目一致。主要数式64648件の存在検査合格（数式再計算なし）。マニュアル規則変更不要。変更対象外ZIPエントリの内容・CRC・空data/fonts/・版表記を配布時に照合。

## 配布差分
追加1：本記録。更新7：docs/audits/README.md、index.html、js/config.js、js/selector_modal_view.js、js/ui_info.js、tests/run_tests.js、tests/run_visual_tests.js。削除ファイルなし。
