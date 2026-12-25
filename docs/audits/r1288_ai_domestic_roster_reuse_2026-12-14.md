# r1288 AI内政候補評価の在城名簿重複取得削減（PERF-1288-01）

## 対象と判断
- 基底：直前の制作成果物 `sengoku-hadou-main-r1287-trade-adjacency-index-complete.zip`（SHA-256 `f7f9854a8a192b774b8a83a33fbab3bbf435e2b7e3599bacb0f7181fe9d3a112`）。内部版r1287確認。ライブラリ直下1317項目、日付フォルダ183・194項目、最新版フォルダ7項目の全ページを調査。ライブラリ一覧には直前のr1287がまだ現れず、添付された実体を使用。より上位の候補なし。Google Drive等の非正本フォルダは対象外。定期監査12/14 20:15（r1286）は保存競合を扱うため今回の根拠にしない。
- ARCHITECTUREのAUDIT-LATEST/AUDIT-SCOPE/AUDIT-REAL/AUDIT-TEST、所属・生命状態の正本、内政規則、TECHNICAL_REFERENCEのAI・内政・月次分割、マニュアル運用規約、r662回帰の候補更新契約を照合。ルール本文は変更しない。

## 原因・修正
通常の `AIEngine.execInternalAffairs()` の各行動の候補構築で、行動武将・最初の浪人・褒美候補のため `GameManager.getCastleBushos()` を3回呼び、同じ `samuraiIds` を走査して現存武将の配列をそれぞれ構築していた。この区間にawaitや所属・生命状態の確定処理はなく、`AIStaffing.planMoveAction()` も候補の立案に限定される。実際の移動・登用・褒美・調略などの確定は候補構築後。1回の同期候補構築中のみ名簿を共有する。行動資格フィルタは既存の局所窓口に維持、filterの別配列で後続のソートを行うため登用・褒美候補の名簿順を変更しない。行動回数算定時と各行動開始（制御譲渡・世代検査の後）には必ず再取得する。給与・資源・実行時資格の再計算には手を加えない。永続キャッシュ、フラグ、算式、乱数呼出、UI変更なし。

## 独立前後比較
Node VM、BINの共通masterと両scenario stateを実DataManager・各モデルで生成し、GameManagerの実索引・在城名簿取得とAI内政実行メソッドを使用。ブラウザUI呼出先のみ空実装、診断出力停止、setTimeoutはマイクロタスク、performance.nowは0固定。観戦相当（playerClanId=-100）、全有主・城主あり拠点を順に実行。初月制限あり×3難易度、初月制限なし（復元相当の隔離条件）×上級、計2000拠点分/版。各組の初期状態は別々に生成し、同じLCG乱数列を消費。拠点・武将・勢力・姫・国・軍団・諸勢力・履歴・作戦のJSON全文、乱数呼出数と列ハッシュを厳密比較。全8組一致。初月制限なしは実ロード操作ではなく制限フラグを有効にしない隔離条件。

| 条件 | 拠点 | 旧名簿取得 | 新名簿取得 | 旧武将ID照会 | 新武将ID照会 | 乱数（両版同数） |
|---|---:|---:|---:|---:|---:|---:|
|1560 初月・上級|249|4209|2573|60129|46449|15977|
|1560 初月・初級|249|3099|1921|45253|35383|11614|
|1560 初月・中級|249|3641|2239|53864|41892|13931|
|1570 初月・上級|251|4093|2509|64088|50116|15923|
|1570 初月・初級|251|2945|1831|49998|39690|11598|
|1570 初月・中級|251|3578|2206|57747|45567|13991|
|1560 初月制限なし・上級|249|4311|2679|86705|73589|15684|
|1570 初月制限なし・上級|251|4245|2667|102831|90147|15273|
|計|2000|30121|18625|520615|422833|113991|

名簿取得11,496回（38.17%）、武将ID照会97,782回（18.78%）減。名簿配列の重複生成を減らす。計測対象は上記隔離内政処理全体の呼出回数であり、全ゲームCPU/メモリ削減率ではない。単発の処理時間は初月6条件で改善と悪化が混在し、初月制限なし2条件では1079.83→802.00ms、1453.43→802.00msだったが、VM・GC・計測順の影響があるため安定した短縮率は主張しない。局所時間の反復計測は環境の時間制限で未完了。

## 回帰と配布
- r662の現役・所属・未行動・次行動の再取得テストを強化し、名簿と実行候補の配列分離および登用・褒美への共有を確認。r585等の本番コード断片試験4箇所は共有名簿の局所変数を渡すように修正、期待値は変更していない。初回実行では旧断片テストの局所変数不足が発生したが修正後の総合回帰を完走した。
- `node tests/run_tests.js`: 1788 passed, 0 failed, 1 skipped（配布方針によるフォント実体検査）。
- js配下77ファイル・テストファイルの構文検査、`python tools/check_manual.py`、`node tools/verify_release_sources.js`、`python tools/verify_excel_bin_parity.py` 合格。
- UI・CSS・画像・データは変更なし。実ブラウザのピクセル比較・実端末・メモリ実測・全月次進行・長期自然進行は未実施。前回の定期監査保留事項は解決扱いにしない。
- 更新5：`js/ai.js`、`tests/run_tests.js`、`js/config.js`、`index.html`、`docs/audits/README.md`。追加1：本記録。削除0。元ZIPのディレクトリ・空フォント配置先を保持する。

## 比較再現用（隔離試験）
旧版と新版を展開し、次のスクリプトをNodeで実行する。引数1は新版展開ルート、引数2は旧版のjs/ai.js。引数3に `later` を渡すと初月制限なし、上級のみ。テストのUIダミーは実ゲームには追加しない。
```js
const fs=require('fs'),path=require('path'),vm=require('vm'),zlib=require('zlib'),assert=require('assert'),{performance}=require('perf_hooks');
const root=process.argv[2]; const later=process.argv[4]==='later';const read=f=>fs.readFileSync(path.join(root,f),'utf8');const bin=f=>JSON.parse(zlib.inflateSync(fs.readFileSync(path.join(root,f))).toString('utf8').replace(/^\uFEFF/,''));
const common=bin('data/common.bin');
function load(old,seed,folder,difficulty){
 let draws=0,randomHash=0, randomSeed=seed>>>0,rosterReads=0,personReads=0;const rng=Object.create(Math);rng.random=()=>{randomSeed=(Math.imul(randomSeed,1664525)+1013904223)>>>0;draws++;randomHash=(Math.imul(randomHash,31)+randomSeed)>>>0;return randomSeed/4294967296};
 const ctx=vm.createContext({console:{log(){},warn(){},error(){}},Math:rng,setTimeout:fn=>{queueMicrotask(fn);return 1;},clearTimeout(){},addEventListener(){},performance:{now:()=>0},structuredClone, common:structuredClone(common),scenario:bin(`data/scenarios/${folder}/scenario.bin`),difficulty,later});ctx.window=ctx;
 for(const name of ['config','constants','game_math','map_graph','domestic_rules','economy_rules','personnel_rules','ai_domestic_priority_rules','models','family_system','portrait_rules','data_manager','skill_manager','history_system','diplomacy','kunishu_system','legion_policy_system','life_system','courtRank_system','faction_system','strategy_system','command_catalog','ai_staffing','ai_operation','affiliation_system','castle_manager','turn_manager','game','ai']) vm.runInContext(name==='ai'&&old?fs.readFileSync(process.argv[3],'utf8'):read(`js/${name}.js`),ctx,{filename:`${name}.js`});
 const game=vm.runInContext(`(()=>{const s=scenario,c=common;MainParams.StartYear=s.scenario.startYear;MainParams.StartMonth=s.scenario.startMonth; const game=Object.create(GameManager.prototype);Object.assign(game,{phase:'game',year:MainParams.StartYear,month:MainParams.StartMonth,gameStartYear:MainParams.StartYear,gameStartMonth:MainParams.StartMonth,playerClanId:-100,clans:DataManager.applyDiplomacyToClanRows(DataManager.mergeMasterAndState(c.clansMaster,s.clansState,'clan',{enabledOnly:true}),s.diplomacy).map(x=>new Clan(x)),castles:DataManager.mergeMasterAndState(c.castlesMaster,s.castlesState,'castle',{enabledOnly:true}).map(x=>new Castle(x)),bushos:DataManager.mergeMasterAndState(c.warriorsMaster,s.warriorsState,'busho',{requireAllMaster:true}).map(x=>new Busho(x)),princesses:DataManager.mergeMasterAndState(c.princessMaster,s.princessState,'princess',{requireAllMaster:true}).map(x=>new Princess(x)),provinces:c.provinces.map(x=>new Province(x)),courtRanks:c.courtRanks.map(x=>new CourtRank(x)),legions:(s.legions||[]).map(x=>new Legion(x))});Busho.configureRuntime({getClanDaimyo:id=>game.getClanDaimyo(id)});DataManager.joinData(game.clans,game.castles,game.bushos,game.princesses,game.legions); game.turnManager=new TurnManager(game); if(!later)game.turnManager.beginNewGameFirstTurn(); game.mapGraph=new MapGraphService(game);game.kunishuSystem=new KunishuSystem(game);game.kunishuSystem.setKunishuData((s.kunishus||[]).map(x=>new Kunishu(x)));game.legionPolicySystem=new LegionPolicySystem(game);game.aiOperationManager=new AIOperationManager(game);game.aiStaffing=new AIStaffing(game);game.aiEngine=new AIEngine(game);game.factionSystem=new FactionSystem(game);game.affiliationSystem=new AffiliationSystem(game);game.diplomacyManager=new DiplomacyManager(game);game.courtRankSystem=new CourtRankSystem(game);game.strategySystem=new StrategySystem(game);game.lifeSystem=new LifeSystem(game);game.castleManager=new CastleManager(game);game.historySystem=new HistorySystem(game);game.writeSystemDiagnostic=()=>{}; game.ui={updateCastleInfo(){},updateMap(){},updateAll(){},updateClanColors(){},updateCastleStatusMarks(){},renderMap(){},updateMainUI(){},log(){},updateInfo(){}};window.UserSettings={difficulty};return game;})()`,ctx);
 const gcb=game.getCastleBushos,gb=game.getBusho;game.getCastleBushos=function(id){rosterReads++;return gcb.call(this,id)};game.getBusho=function(id){personReads++;return gb.call(this,id)};
 return {game,counts:()=>({draws,randomHash,rosterReads,personReads})};
}
async function run(old,folder,seed,difficulty){const {game:g,counts}=load(old,seed,folder,difficulty);const initial=counts();let castles=0;const start=performance.now();for(const c of g.castles){const b=g.getBusho(c.castellanId);if(c.ownerClan>0&&b){try{await g.aiEngine.execInternalAffairs(c,b);castles++}catch(e){console.error(folder,c.id,e.stack);throw e;}}}return {castles,counts:counts(),initial,ms:performance.now()-start,state:JSON.stringify([g.castles,g.bushos,g.clans,g.princesses,g.provinces,g.legions,g.kunishuSystem.kunishus,g.historySystem.entries,g.aiOperationManager.operations])}}
(async()=>{for(const f of ['1560_okehazama','1570_anegawa'])for(const difficulty of (later?['advanced']:['advanced','beginner','intermediate'])){const a=await run(true,f,1288,difficulty),b=await run(false,f,1288,difficulty);assert.equal(a.state,b.state);assert.equal(a.counts.draws,b.counts.draws);assert.equal(a.counts.randomHash,b.counts.randomHash);delete a.state;delete b.state;console.log(JSON.stringify({f,difficulty,a,b}));}})().catch(e=>{console.error(e);process.exit(1)});

```
