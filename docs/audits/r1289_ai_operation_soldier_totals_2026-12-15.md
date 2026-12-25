# r1289 AI月次作戦の実兵数集計再利用（PERF-1289-01）

## 基底・設計照合
- 直前の会話添付 `sengoku-hadou-main-r1288-ai-domestic-roster-reuse-complete.zip`（SHA256 `eace1faf3823ea0abdf7c714e1a5f425097175e44d44b39fa4366bdcade58ae7`）を展開、内部r1288確認。ライブラリ直下1333項目、日付フォルダ183・194項目、最新版フォルダ7項目を全ページ確認。r1288以上のZIPは一覧に未反映、会話添付の実体を使用。Google Drive等の非正本フォルダを除外。
- 定期監査12/15 00:02はr1286の婚姻資格・保存監査保留を対象とするため、本改修の根拠にしない。未解決事項を解決扱いにしない。
- ARCHITECTUREのAUDIT-LATEST/SCOPE/REAL/TEST、状態正本、月次とAI作戦、マニュアル運用規約、r939等の既存作戦コンテキストを照合。規則本文の変更なし。

## 原因と改修
通常の `AIOperationManager.generateOperation()` は各出撃元で `AIEngine.decideAttackTarget()` を呼ぶ。従来は各判断の中だけで勢力兵数集計を再利用していたので、同一同期区間の次の出撃元で同じ `GameManager.getClanTotalSoldiers()` の所属拠点reduceを再度実施していた。作戦候補構築は戦闘・内政確定を行わず、実兵数は不変。既存の `operationDecisionContext` に既存Mapの寿命を延ばして共有する。スマホ向けの既存yield直前にMapをclearし、再開時は実兵数を取得し直す。世代検査やawaitの位置は維持。単発判断・次回の作戦生成には別のMapを使う。誤差率、乱数消費、各援軍戦力の浮動小数点演算順序、資格判定、候補順序・同点順は変更しない。永続キャッシュ、別管理機構、タイマーを追加しない。調略・経路探索本体は無変更。

## 独立前後比較
Node VMで実BIN共通・シナリオデータを実DataManager・モデルで復元し、実GameManager・実AIOperationManager.generateOperation・実AIEngine.decideAttackTargetを動かした。PC相当はdocument.body.classListのPC判定true、スマホ相当はdocument未定義、setTimeoutはマイクロタスクに置換。初月の全有領勢力・全軍団を観戦相当で直接順に立案（通常の月次進行全体ではない）。3難易度、2シナリオ、2モード、同一LCGシードで比較。候補のID列、決定先・スコア・出兵数・兵糧、全拠点・人物・勢力・諸勢力・作戦保存データのJSON全文、乱数の回数・列ハッシュが全12組一致。集計呼出計測には作戦立案中の他の兵力照会も含む。計測ラッパーは本体外。

|端末相当|シナリオ|難易度|作戦数|判断数|旧集計回数|新集計回数|旧拠点加算数|新拠点加算数|乱数回数(両版)|
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
|pc|1560_okehazama|advanced|182|242|21025|15114|56436|40668|2247|
|pc|1560_okehazama|beginner|182|242|21025|15114|56436|40668|2247|
|pc|1560_okehazama|intermediate|182|242|21025|15114|56436|40668|2247|
|pc|1570_anegawa|advanced|154|243|19320|11446|56395|33831|5231|
|pc|1570_anegawa|beginner|154|243|19320|11446|56410|33846|5230|
|pc|1570_anegawa|intermediate|154|243|19318|11444|56383|33819|5230|
|sp|1560_okehazama|advanced|182|242|21025|15660|56436|42106|2247|
|sp|1560_okehazama|beginner|182|242|21025|15660|56436|42106|2247|
|sp|1560_okehazama|intermediate|182|242|21025|15660|56436|42106|2247|
|sp|1570_anegawa|advanced|154|243|19320|12524|56395|36850|5231|
|sp|1570_anegawa|beginner|154|243|19320|12524|56410|36865|5230|
|sp|1570_anegawa|intermediate|154|243|19318|12522|56383|36838|5230|

合計2,016作戦、2,910出撃元評価、乱数44,864回（各版）。集計呼出242,066→164,228、拠点加算676,992→460,371。計測時間は並行実行・VM/GCの影響を含み、改善と悪化が混在したため時間短縮率を主張しない。実端末メモリ・長期進行・ブラウザ描画比較は未実施。新Mapは作戦コンテキスト内の同期区間のみ、最大でも既存の勢力数に制限される。

## 回帰・配布
- 既存の兵数キャッシュ回帰を新しい共有範囲とyield時破棄に合わせて強化。既存総合回帰ログ末尾 `1788 passed, 0 failed, 1 skipped` を確認（フォント本体非収録）。並行実行の親シェルは時間制限で終了したため、その終了コードではなく各比較ログ6行ずつおよび総合テストの完了行を根拠とする。
- ゲームルール・セーブ形式・乱数・UI/CSS・画像・Excel/BINは無変更。実際の処理時間、ピクセル一致、実機・全月次長期進行は保証していない。
- 更新6：`js/ai.js`、`js/ai_operation.js`、`js/config.js`、`index.html`、`tests/run_tests.js`、`docs/audits/README.md`。追加1：本記録。削除0。元ZIPのディレクトリ構造および空フォント配置先を保持。

## 再現用コード（隔離試験）
旧版・新版を展開。以下を任意のjsファイルに保存し、`node compare.js 新版ルート 旧版ルート`、PCは環境変数 `PC=1` を指定する。比較は旧版のai.jsとai_operation.jsだけ差し替える。他のゲームコードは同一。
```js
const fs=require('fs'),path=require('path'),vm=require('vm'),zlib=require('zlib'),assert=require('assert'),{performance}=require('perf_hooks');
const root=process.argv[2]; const later=process.argv[4]==='later';const read=f=>fs.readFileSync(path.join(root,f),'utf8');const bin=f=>JSON.parse(zlib.inflateSync(fs.readFileSync(path.join(root,f))).toString('utf8').replace(/^\uFEFF/,''));
const common=bin('data/common.bin');
function load(old,seed,folder,difficulty){
 let draws=0,randomHash=0, randomSeed=seed>>>0,rosterReads=0,personReads=0,totalReads=0,totalCastles=0,decisions=0;const rng=Object.create(Math);rng.random=()=>{randomSeed=(Math.imul(randomSeed,1664525)+1013904223)>>>0;draws++;randomHash=(Math.imul(randomHash,31)+randomSeed)>>>0;return randomSeed/4294967296};
 const ctx=vm.createContext({console:{log(){},warn(){},error(){}},Math:rng,setTimeout:fn=>{queueMicrotask(fn);return 1;},clearTimeout(){},addEventListener(){},performance:{now:()=>0},structuredClone, common:structuredClone(common),scenario:bin(`data/scenarios/${folder}/scenario.bin`),difficulty,later, ...(process.env.PC==='1'?{document:{body:{classList:{contains:()=>true}}}}:{})});ctx.window=ctx;
 for(const name of ['config','constants','game_math','map_graph','domestic_rules','economy_rules','personnel_rules','ai_domestic_priority_rules','models','family_system','portrait_rules','data_manager','skill_manager','history_system','diplomacy','kunishu_system','legion_policy_system','life_system','courtRank_system','faction_system','strategy_system','command_catalog','ai_staffing','ai_operation','affiliation_system','castle_manager','turn_manager','game','troop_allocation','ai']) vm.runInContext(old&&['ai','ai_operation'].includes(name)?fs.readFileSync(path.join(process.argv[3],`js/${name}.js`),'utf8'):read(`js/${name}.js`),ctx,{filename:`${name}.js`});
 const game=vm.runInContext(`(()=>{const s=scenario,c=common;MainParams.StartYear=s.scenario.startYear;MainParams.StartMonth=s.scenario.startMonth; const game=Object.create(GameManager.prototype);Object.assign(game,{phase:'game',year:MainParams.StartYear,month:MainParams.StartMonth,gameStartYear:MainParams.StartYear,gameStartMonth:MainParams.StartMonth,playerClanId:-100,clans:DataManager.applyDiplomacyToClanRows(DataManager.mergeMasterAndState(c.clansMaster,s.clansState,'clan',{enabledOnly:true}),s.diplomacy).map(x=>new Clan(x)),castles:DataManager.mergeMasterAndState(c.castlesMaster,s.castlesState,'castle',{enabledOnly:true}).map(x=>new Castle(x)),bushos:DataManager.mergeMasterAndState(c.warriorsMaster,s.warriorsState,'busho',{requireAllMaster:true}).map(x=>new Busho(x)),princesses:DataManager.mergeMasterAndState(c.princessMaster,s.princessState,'princess',{requireAllMaster:true}).map(x=>new Princess(x)),provinces:c.provinces.map(x=>new Province(x)),courtRanks:c.courtRanks.map(x=>new CourtRank(x)),legions:(s.legions||[]).map(x=>new Legion(x))});Busho.configureRuntime({getClanDaimyo:id=>game.getClanDaimyo(id)});DataManager.joinData(game.clans,game.castles,game.bushos,game.princesses,game.legions); game.turnManager=new TurnManager(game); if(!later)game.turnManager.beginNewGameFirstTurn(); game.mapGraph=new MapGraphService(game);game.kunishuSystem=new KunishuSystem(game);game.kunishuSystem.setKunishuData((s.kunishus||[]).map(x=>new Kunishu(x)));game.legionPolicySystem=new LegionPolicySystem(game);game.aiOperationManager=new AIOperationManager(game);game.aiStaffing=new AIStaffing(game);game.aiEngine=new AIEngine(game);game.factionSystem=new FactionSystem(game);game.affiliationSystem=new AffiliationSystem(game);game.diplomacyManager=new DiplomacyManager(game);game.courtRankSystem=new CourtRankSystem(game);game.strategySystem=new StrategySystem(game);game.lifeSystem=new LifeSystem(game);game.castleManager=new CastleManager(game);game.historySystem=new HistorySystem(game);game.writeSystemDiagnostic=()=>{}; game.ui={updateCastleInfo(){},updateMap(){},updateAll(){},updateClanColors(){},updateCastleStatusMarks(){},renderMap(){},updateMainUI(){},log(){},updateInfo(){}};window.UserSettings={difficulty};return game;})()`,ctx);
 const gcb=game.getCastleBushos,gb=game.getBusho;game.getCastleBushos=function(id){rosterReads++;return gcb.call(this,id)};game.getBusho=function(id){personReads++;return gb.call(this,id)};
 const total=game.getClanTotalSoldiers;game.getClanTotalSoldiers=function(id){totalReads++;totalCastles+=this.getClanCastles(id).length;return total.call(this,id)};const decide=game.aiEngine.decideAttackTarget;const evaluated=[];game.aiEngine.decideAttackTarget=function(...args){decisions++;const d=decide.apply(this,args);evaluated.push([args[0].id,args[2].map(c=>[c.id,!!c.isKunishuTarget,c.kunishu?.id]),d?{id:d.target.id,kunishu:d.target.kunishu?.id,score:d.score,sendSoldiers:d.sendSoldiers,sendRice:d.sendRice}:null]);return d;};
 return {game,evaluated,counts:()=>({draws,randomHash,rosterReads,personReads,totalReads,totalCastles,decisions})};
}

async function run(old,folder,seed,difficulty){const {game:g,counts,evaluated}=load(old,seed,folder,difficulty);let plans=0;const start=performance.now();for(const c of g.clans){if(c.id<=0)continue;const ids=[...new Set(g.getClanCastles(c.id).map(x=>x.legionId))];g.aiOperationManager.operations[c.id]={};for(const id of ids){try{await g.aiOperationManager.generateOperation(c.id,id);plans++}catch(e){console.error(folder,c.id,id,e.stack);throw e;}}}return {plans,counts:counts(),ms:performance.now()-start,state:JSON.stringify([g.castles,g.bushos,g.clans,g.princesses,g.provinces,g.legions,g.kunishuSystem.kunishus,g.historySystem.entries,g.aiOperationManager.save(),evaluated])}}
(async()=>{for(const f of ['1560_okehazama','1570_anegawa'])for(const difficulty of ['advanced','beginner','intermediate']){const a=await run(true,f,1289,difficulty),b=await run(false,f,1289,difficulty);assert.equal(a.state,b.state);assert.equal(a.counts.draws,b.counts.draws);assert.equal(a.counts.randomHash,b.counts.randomHash);delete a.state;delete b.state;console.log(JSON.stringify({f,difficulty,a,b}));}})().catch(e=>{console.error(e);process.exit(1)});

```
