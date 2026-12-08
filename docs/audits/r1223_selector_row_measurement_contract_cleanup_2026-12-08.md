# r1223 共通一覧の行高計測対象一元化・未使用契約撤去

## 正本と監査範囲
- ChatGPTライブラリの再帰・作成日時降順直近100件でr1222完全版（92,439,475 B）を確認し、同サイズの会話添付ZIPを新規展開。SHA256 `1c205755507dfa90abc2d5915a266fb3c7b5822bcd57ede0b075e5a891ad7d71`。内部config・indexの版一致。全ページ再走査なし、Google Drive再帰非対応警告あり。
- ARCHITECTUREの監査判断・責務・固定論理座標・配布規則、運用規約、技術リファレンスのUI原則、r1222の内部監査、r1206の20:56外部定期監査を確認。SEL-1201-02の空一覧外観は未改修。

## 発見と対応
- SEL-1223-01（構造整理）：共通一覧描画でSelectorModalView.openから得たlistContainerを保持しているにもかかわらず、行高補正のたびにViewがgetElementsで一覧と他のDOMを再取得していた。全製品JSの呼び出し元を確認し、fitListViewportToWholeRowsへ渡す対象を既存のlistContainerとする。未使用の最小行数指定（全呼出で1）を撤去。行高測定も必ず同じDOMを渡すため、省略時の再取得分岐を撤去。両関数の存在確認はViewの生成・読込順と全参照を確認し撤去。実測不能時のnull/0と仮想一覧の既存rowStep/40の代替は維持。論理px・計算・描画順・補正対象・CSSは変更しない。
- SEL-1223-02（構造整理）：詳細画面共通入口_openInfoShellのtabsHtml引数は製品呼出5か所全てで未指定。引数と転送だけを撤去、Viewのopen自体のtabsHtmlは一覧等で利用するため保持。武将詳細のshowTabsも維持。個別条件・新規関数・常駐状態・互換ラッパー追加なし。現行マニュアル変更不要。

## 検証
- Node v22.16.0、旧1750成功/0失敗/1skip、新1751成功/0失敗/1skip（非同梱フォント）。行高計測対象の回帰1件追加。旧新の実装をVMの同一計測条件（論理viewport200、行40.5、gap10、見出しあり）で比較し、3行・行高42.5・行送り52.5で一致。補正中のgetElementById呼出は旧10、新0（検査用DOM、実性能の計測ではない）。非接続DOMのnull/0も確認。
- 変更JS・テストの構文検査合格。管理Excel/BIN全出力項目一致。主要シート数式64648件の存在検査合格（再計算なし）。マニュアル整合性検査合格。実ブラウザ・実機スマホ・全ゲーム起動・長期自然観戦未実施。
- 変更対象外の全ZIPエントリ内容比較、CRC・空data/fonts/・版表記を配布時に確認。

## 配布差分
追加1：本記録。更新6：docs/audits/README.md、index.html、js/config.js、js/selector_modal_view.js、js/ui_info.js、tests/run_tests.js。削除ファイルなし。
