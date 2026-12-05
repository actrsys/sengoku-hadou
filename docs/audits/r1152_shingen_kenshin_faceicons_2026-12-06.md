# r1152 武田信玄・上杉謙信の顔画像差し替え

## 対象・根拠
ライブラリ新着100件の再帰一覧で r1151 完全版（92,207,190 B）を最新候補と確認。手元の同名配布ZIPをCRC検査し、内部版 r1151 を確認して展開。現行開発規則、運用規約、規則索引、顔画像・起動・配布関連の技術リファレンス、直近の継続監査記録を照合した。ライブラリ全ページ、旧技術資料全文の逐語再読は未実施。

## 変更
添付「4件のWebP.zip」の4ファイルを同名の既存顔画像へバイト単位で置換。全件WebP、248×248、RGB、正常にデコードできることを確認。生成・加工・再圧縮なし。共通管理Excelの参照名と既存顔画像名が一致しており、参照・画像選択・先読み・表示処理、管理Excel、BIN、ゲームルールは変更しない。ゲーム版のみr1152へ更新。現行マニュアルは規則変更がないため更新不要。

## 検証
- node tests/run_tests.js: 1719 passed, 0 failed, 1 skipped（配布対象外のフォント実体検査）。
- python tools/check_manual.py: PASS。
- node tools/verify_release_sources.js: 共通・1560・1570の主要シート数式64,644件検査合格。
- python tools/verify_excel_bin_parity.py: 共通・1560・1570の出力フィールド完全一致。
- 添付との4ファイルの完全一致、旧版との全ファイル差分、ZIPのCRC、版指定、空のdata/fonts/を配布生成時に検証。
- 実ブラウザ描画・実機表示は未実施。Web公開時の既存素材キャッシュ更新は配信側の運用条件に従う。前回の謀反勝敗等の監査保留事項は変更なし。

## ファイル変更
追加:
- `docs/audits/r1152_shingen_kenshin_faceicons_2026-12-06.md`

更新:
- `data/images/faceicons/takeda_shingen.webp`
- `data/images/faceicons/takeda_shingen2.webp`
- `data/images/faceicons/uesugi_kenshin.webp`
- `data/images/faceicons/uesugi_kenshin2.webp`
- `docs/audits/README.md`
- `index.html`
- `js/config.js`

削除: なし。
