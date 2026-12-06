# r1173 今川氏真・島津義久・島津義弘の顔グラフィック更新

## 対象・根拠
ライブラリ新着100件でr1172完全版（92,278,370 B）を最新候補と確認。内部版・CRC・SHA256 `c7c204b646cac473e862ca195abdc04f62bc884e119d199b54e0e9e01e40793c` を確認し展開。現行マニュアルの正本管理・顔素材・ロード・配布規則、運用規約、顔選択の技術資料、r1152/r1155/r1172記録を照合。添付「6件のWebP.zip」「共通データ(3).xlsm」を使用。

## 変更
添付WebP6枚は248×248 RGB、全件正常decode。3枚を同名置換し、変更後の3枚を追加。生成・加工・再圧縮なし。管理用共通Excelは添付原本をバイト単位で格納。正式変換器のreadOfficeWorkbook/buildCommon/buildScenario/validate/compressedJsonをChromiumで実行しcommon.binを生成（警告0・エラー0）。実行用データ差分は武将4042名中、次の3名のfaceIconのみ。
- 1004010 今川氏真：imagawa_ujizane.webp|1583:imagawa_ujizane2.webp
- 1026012 島津義久：shimazu_yoshihisa.webp|1583:shimazu_yoshihisa2.webp
- 1026013 島津義弘：shimazu_yoshihiro.webp|1585:shimazu_yoshihiro2.webp

既存のBusho・PortraitRules・DataManager.joinData・LifeSystem.checkFaceChange・GameManager._collectFaceAssetNamesを利用。固有分岐、互換処理、永続状態を追加しない。ゲームルール、両シナリオExcel/BIN、index.bin、CSS、セーブ実装は無変更。新規開始用データを更新し、既存セーブに保存された顔変更指定を強制更新しない。規則変更がないためARCHITECTURE等は無変更。

## 検証
- 総合回帰1738成功・0失敗・1skip（配布外フォント実体）。
- 実クラスの開始年7条件（1560、1570、1582～1586）×3名、年次更新5年×3名で期待ファイル名と一致。初回先読みの6素材参照・実体存在を確認。独立VMの初回fixtureにはPersonnelRulesがなく失敗したため依存を追加して再実行し成功。本体の不具合ではない。
- Excel/BIN全出力項目3冊一致、主要シート数式12126+26261+26261=64648件。添付との全6素材・共通Excelのバイト一致。ZIPの全ファイル差分・CRC・版指定を検査。
- 実ブラウザでの変換器実行は完了。ゲーム全画面の描画、自然観戦、実IndexedDB、Excel実機再計算、ライブラリ全ページ・最新外部定期監査本文・旧技術資料全文の再読は未実施。前回の外交監査保留事項は変更なし。

## 配布差分
追加4：変更後顔WebP3枚、本記録。更新9：通常顔WebP3枚、共通Excel、common.bin、管理用Excel説明、監査索引、index.html、js/config.js。削除なし。検証用一時ファイルは配布外。
