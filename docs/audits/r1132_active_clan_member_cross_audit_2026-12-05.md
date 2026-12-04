# r1132 武将資格横断監査・命令可否と医術補正の共通化（2026-12-05 JST）

## 起点・判断
ライブラリZIP/PATCH再帰一覧186項目の全ページで最高版r1131を確認（Google Drive再帰一覧非対応の警告あり）。会話成果物の同名ZIP 92,123,379 B、SHA-256 `b42873443d090ae6441bbb4eea6f11aae915031b755811a7a6610043dd5aac39` を分離展開して使用。現行マニュアルの監査・正本・名簿・配布関連条項、運用規約、技術リファレンスの在城名簿契約、r1131監査記録を照合。定期監査23:57回はr1123の準備段階で詳細監査・実行試験未完了のため代用しない。

## 累積差分再監査と改修
r1124からr1131までの各版の変更JS差分を逐次抽出して照合し、既存 `BushoStatusRules.isActiveClanMember()` の呼出箇所を横断検索。旧 `AIEngine._isAttackEligibleBusho` と `isActiveOwnerBusho` 局所関数は撤去済み。共通資格は所属IDの厳密一致と現役のみであり、通常大名家への限定・数値ID正規化・役職・行動済みの条件を勝手に加えない。今回 `CommandSystem.canExecuteCommand`、`TurnManager._hasCompletedCastleActions`、`SkillManager.calcDeathProbModifier`、`calcDisasterDamageModifier` の4箇所を既存Rulesへ直接委譲。短絡終了、在城名簿と順序、空名簿は全員行動済みとしない契約、費用・上限検査、医術の効果0.5倍、既存の中立・所在なしの早期終了を保持。給金や防諜等の数値ID正規化・諸勢力除外、史実イベントの固有条件は無変更。新規キャッシュ、互換ラッパー、新規Rulesなし。史実イベント内と状態通知内の残存資格式の詳細検証は別途実施対象とする。

## 検証
置換後の既存総合試験1696成功・0失敗・1skip。実GameManager.getCastleBushos/getBusho/getCastle、CommandSystemとCOMMAND_SPECS、TurnManager、SkillManagerの実装を使用した追加境界試験：所有者ID型2×所属3×活動状態5×行動済み2×医術2×在城名簿掲載2×別武将状態3×資金2×石高上限2=2880条件、各4結果を検査。旧版の3ソースと改修版を同じ追加試験で独立実行し双方合格。医術の早期終了5条件も検査。最終総合試験1697成功・0失敗・1skip（配布対象外フォント）。マニュアル機械検査・Excel/BIN整合性検査・配布ソース検査は合格。状態・所属ID・名簿・資源を逐次変更して再照会する。候補の大名旗・諸勢力IDの有無も設定し従来資格維持を確認するが独立した全組合せではない。実ブラウザの表示・死亡抽選や災害の全進行・旧版総合再試験・実DB・長期自然観戦・累積全版の独立実行比較は未実施。

## 配布差分
追加：`docs/audits/r1132_active_clan_member_cross_audit_2026-12-05.md`。
更新：`docs/audits/README.md`、`index.html`（版指定のみ）、`js/command_system.js`、`js/config.js`（版のみ）、`js/skill_manager.js`、`js/turn_manager.js`、`tests/run_tests.js`。
削除：なし。CSS・画像・管理データ・マニュアル本文・保存形式無変更。空のdata/fonts/を維持。一時コードとログは配布しない。
