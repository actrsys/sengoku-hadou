const fs=require('fs'), vm=require('vm'), assert=require('assert');
const path=require('path'); const root=path.resolve(__dirname, '..');
const w={BushoStatusRules:{isActive:b=>b.status==='active'},LifeStatusRules:{isPresent:b=>b.status==='active'},DiplomacyRules:{isAllianceOrVassal:()=>false},GameConstants:{BushoStatus:{ACTIVE:'active'}}};
const rulesContext={window:{}};
vm.runInNewContext(fs.readFileSync(`${root}/js/constants.js`,'utf8'),rulesContext);
w.BushoStatusRules.isActiveClanMember=rulesContext.window.BushoStatusRules.isActiveClanMember;
const math=Object.create(Math); let randomCalls=0; math.random=()=>{randomCalls++; return 0.5;};
const ctx=vm.createContext({window:w,console,Math:math,Set,Map,Number,Array,Object,Legion:class Legion{constructor(d){Object.assign(this,d)}}});
vm.runInContext(fs.readFileSync(`${root}/js/config.js`,'utf8'),ctx);
ctx.GameConfig=w.GameConfig;
for(const f of ['game_math.js','personnel_rules.js','affiliation_system.js','ai_staffing.js','castle_manager.js','ai_operation.js'])vm.runInContext(fs.readFileSync(`${root}/js/${f}`,'utf8'),ctx);
const Aff=vm.runInContext('AffiliationSystem',ctx), Staff=vm.runInContext('AIStaffing',ctx);
function run(mode) {
randomCalls=0;
const threeCastles=mode!=='original';
const castles=Array.from({length:9},(_,i)=>({id:i+1,ownerClan:i===8?2:1,legionId:0,provinceId:i===2||i===3||(threeCastles&&i===4)?2:mode==='alternate'&&(i===6||i===7)?3:1,castellanId:0,name:`城${i+1}`,samuraiIds:[],soldiers:5000,kokudaka:i===2?900:300,defense:i===2?900:300,maxKokudaka:1000,maxDefense:1000,commerce:300}));
const people=[];
function person(id,castleId,o={}){const p={id,clan:1,castleId,status:'active',isCastellan:false,isDaimyo:false,isCommander:false,isGunshi:false,isFactionLeader:false,factionId:0,loyalty:95,achievementTotal:0,baseLeadership:50,baseIntelligence:50,basePolitics:50,baseDiplomacy:50,leadership:50,strength:50,politics:50,diplomacy:50,intelligence:50,charm:50,fullName:`武将${id}`,name:`武将${id}`,...o};people.push(p);castles[castleId-1].samuraiIds.push(id);return p}
const lord=person(100,1,{isDaimyo:true,isCastellan:true,innovation:50});castles[0].castellanId=100;
const candidate=person(101,2,{isCastellan:true,isFactionLeader:true,factionId:10,achievementTotal:2000,leadership:90});castles[1].castellanId=101;
const firstEscort=person(102,2,{factionId:10,leadership:90,intelligence:90,politics:90,loyalty:100});
const stays=person(103,2,{factionId:0,loyalty:55,leadership:30});
const secondEscort=person(104,threeCastles?4:5,{factionId:10});
const thirdEscort=person(105,6,{factionId:10});
if (mode==='filled') { const localLord=person(106,4,{isCastellan:true}); castles[3].castellanId=localLord.id; }
const map=new Map(castles.map(c=>[c.id,c])), peopleMap=new Map(people.map(p=>[p.id,p]));
const clan={id:1,name:'仮想家',leaderId:100,homeCastleId:1};
const game={year:1570,month:1,phase:'game',playerClanId:3,castles,bushos:people,legions:[], getBusho:id=>peopleMap.get(Number(id)),getCastle:id=>map.get(Number(id)),getClan:id=>Number(id)===1?clan:null,getClanBushos:id=>people.filter(p=>Number(p.clan)===Number(id)),getCastleBushos:id=>(map.get(Number(id))?.samuraiIds||[]).map(id=>peopleMap.get(id)).filter(Boolean),getClanCastles:id=>castles.filter(c=>c.ownerClan===Number(id)),getClanDaimyo:id=>people.find(p=>p.clan===Number(id)&&p.isDaimyo),getDaimyoHomeCastle:()=>map.get(1),getRelation:()=>null,getCurrentTurnId:()=>1570*12+1,mapGraph:{getAdjacentCastles:c=>c.id===3||(mode==='alternate'&&c.id===7)?[map.get(9)]:[]},aiOperationManager:null};
game.aiOperationManager=new (vm.runInContext('AIOperationManager',ctx))(game);
game.getLegionByClanNo=(clan,no)=>game.legions.find(l=>l.clanId===Number(clan)&&l.legionNo===Number(no));
game.castleManager=new (vm.runInContext('CastleManager',ctx))(game);
game.affiliationSystem=new Aff(game); game.affiliationSystem.updateUI=()=>{}; game.updateCastleLord=c=>game.affiliationSystem.updateCastleLord(c);game.factionSystem={handleMove:()=>{}};
// 予定1名を旧城の新城主を除いて確保したら、後続候補の資格判定は不要。
let lateCandidateChecks=0;
const isActive=b=>b.status==='active';
w.BushoStatusRules.isActive=b=>{
    if(candidate.isCommander && b===thirdEscort)lateCandidateChecks++;
    return isActive(b);
};
const moveCastleGroup=game.affiliationSystem.moveCastleGroup;
game.affiliationSystem.moveCastleGroup=function(...args){
    assert.strictEqual(lateCandidateChecks,0,'任命後は予定人数を確保した時点で候補走査を終了');
    return moveCastleGroup.apply(this,args);
};
const staff=new Staff(game);

const history=[]; let uiUpdates=0; let moves=0;
game.historySystem={record:(...args)=>history.push(args)};
game.affiliationSystem.updateUI=()=>uiUpdates++;
game.factionSystem.handleMove=()=>moves++;
const before=JSON.stringify({castles,people,legions:game.legions});
const ok=staff.createNewLegionIfNeeded(1);
assert.strictEqual(randomCalls,0,'空席の城主選出の事前見積りは乱数を消費しない');
if(mode==='shortage') {
    assert.strictEqual(ok,false,'繰上げ先が軍団内の家臣なら2名しか確保できず3城の新設不可');
    assert.strictEqual(JSON.stringify({castles,people,legions:game.legions}),before,'不成立時は全状態を維持');
    assert.strictEqual(history.length,0); assert.strictEqual(uiUpdates,0); assert.strictEqual(moves,0);
    return;
}
assert.strictEqual(ok,true,'実際のAI新設メソッドで軍団が成立');
const assigned=castles.filter(c=>c.legionId>0);
assert.strictEqual(assigned.length,mode==='filled'?3:2,'担当数は既存条件のまま');
if(mode==='alternate') assert.deepStrictEqual(assigned.map(c=>c.id),[7,8],'不足地域を見送り次地域に新設');
assert.strictEqual(castles[1].castellanId,firstEscort.id,'旧城は新城主が留守居する');
const staffCount=assigned.reduce((sum,c)=>sum+game.getCastleBushos(c.id).filter(p=>p.status==='active'&&p.clan===1).length,0);
assert.ok(staffCount>=assigned.length,`新軍団の配置人数${staffCount}は担当城${assigned.length}以上`);
assert.strictEqual(secondEscort.castleId,mode==='alternate'?7:3,'旧城主になった家臣の代わりに別の直轄家臣が随伴');
assert.strictEqual(thirdEscort.castleId,6,'予定人数を超えて随伴させない');
}
for(const mode of ['original','shortage','filled','alternate']) run(mode);
console.log('r702 / STAFF-1254-02 軍団新設の随伴候補繰上げ・実配属人数: 4条件合格');
