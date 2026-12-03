import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {compileGameFile} from '../src/game-file.js';
import {createWorkTimeEngine} from '../src/index.js';
import {replaySource1234,workModelSymbols1234} from './game-1.0.1234-symbols.mjs';
import {digest,extractNative,loadReplaySnapshot,sequenceArgs} from './native-replay.mjs';

const usage='node scripts/sample-game-1.0.1234-work-time.mjs <snapshot.js> [seed-count] [start-seed] [output.json]';
const defaultOutput='.test-artifacts/game-1.0.1234-native/trials.json';
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--help'){
 console.log(`${usage}\nDefaults: 16 seeds, starting seed 1.\nOutput: ${defaultOutput}.`);
 process.exit(0);
}
const [snapshot,rawSeedCount='16',rawStartSeed='1',output=defaultOutput]=args;
if(args.length>4||!snapshot?.trim()||!output.trim())throw Error(usage);
const {source,sourceVersion,sourceUrl,sha256,checkOutputPath}=loadReplaySnapshot(snapshot,output,[replaySource1234]);
const {seeds}=sequenceArgs(rawSeedCount,'1',rawStartSeed);
const {version:workTimeVersion}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
const modelModules=['game-file.js','effective-engine.js','batch-time.js','gathering-pack.js'];
const modelDigests=()=>Object.fromEntries(modelModules.map(name=>
 [name,digest(readFileSync(new URL('../src/'+name,import.meta.url)))]));
const modelSha256=modelDigests();
const compiled=compileGameFile(source,{symbols:workModelSymbols1234,sourceVersion,sourceUrl});
assert.deepEqual(compiled.diagnostics,[]);
assert.equal(compiled.source.sha256,sha256);
const {gameFile}=await import('data:text/javascript;base64,'+Buffer.from(compiled.code).toString('base64'));
const engine=createWorkTimeEngine(gameFile);
const {native,declarationCount}=extractNative(source,{
 createPlayer:'cno',startWork:'_l',tick:'W5o',context:'Sfo',world:'V',siteEntrance:'Fs',job:'ct',
 questDay:'Sw',questWeek:'nno',levelXp:'ps',level:'He',rawRate:'P4o',workChance:'K4o',
 workSpeed:'M7',levelSpeed:'Sp',capacity:'dn',workAction:'Rfe',tickMs:'uo',
 withRarity:'pe',baseItemId:'io',itemTier:'Zo',encode:'Bn',earringBonus:'Gp',
 essence:'PY',crucibleLevel:'jH',crucibleOutput:'A8',fragmentId:'Lc',
 roll:'Wn',mainQualitySalt:'vfe',bonusDropSalt:'yfe',bonusQualitySalt:'Sfe',
 fragmentDropSalt:'Hfe',fragmentQualitySalt:'Gfe',
});
const tickSeconds=native.tickMs/1000;
assert.equal(gameFile.tickMs,native.tickMs);
const clock=1000000,actorId=0,bankId=1,maxTicks=100000;
const bank=native.world.bankById.get(bankId),origin=native.siteEntrance(native.world,bank.x,bank.y,actorId);
const paths=new Map();
const keyfinder={itemId:986,tier:4,plus:25};
const earring=native.encode(native.withRarity(keyfinder.itemId,keyfinder.tier),keyfinder.plus);
const approximate=(actual,expected,label)=>assert.ok(Math.abs(actual-expected)<1e-9,`${label}: ${actual} vs ${expected}`);
const isFragment=id=>native.baseItemId(id)===native.fragmentId;
const add=(items,id,count=1)=>{items[id]=(items[id]??0)+count;};

function updateQuests(player,tick){
 const day=native.questDay(tick);
 if(player.quests.day!==day)player.quests={day,week:native.questWeek(tick),daily:[],weekly:[]};
}

function createPlayer(job,{level=100,rawRate,flask=null,earringEquipped=false}={}){
 const player=native.createPlayer(actorId,'local-native-replay',origin.x,origin.y,clock);
 player.skills[job.skill]=native.levelXp(level);
 if(rawRate!==undefined){
  // Set a synthetic speed so recorded rolls straddle each specified threshold.
  const levelSpeed=native.levelSpeed(player.skills[job.skill],job.levelReq);
  player.perks.quick=(rawRate*job.baseTicks/levelSpeed-1)/.005;
  approximate(native.rawRate(job,player),rawRate,'native raw action rate');
 }
 player.equipment.flask=flask;
 player.equipment.earring=earringEquipped?earring:null;
 player.unlimitedBank=true;
 updateQuests(player,clock);
 return player;
}

function makeContext(seed,rarity=1){
 const context={...native.context(native.world,seed),paths,hypothetical:true};
 if(rarity!==1)context.windows=[{fromTick:clock,toTick:clock+maxTicks,rarityMult:rarity}];
 return context;
}

function characterize(job,player){
 return {skills:{[job.skill]:{
  level:native.level(player.skills[job.skill]),speedMultiplier:native.workSpeed(player,job.skill).combined,
  luck:0,rareFindBonus:0,failureMultiplier:1,keyDropMultiplier:1+native.earringBonus(player.equipment,'keyfinder'),
 }},movement:{strideSpeed:player.strideSpeed,capacity:native.capacity(player)}};
}

function rolledTier(probabilities,roll){
 let threshold=0;
 for(let tier=4;tier>0;tier--){
  threshold+=probabilities[tier];
  if(roll<threshold)return tier;
 }
 return 0;
}

// Seeds were selected by the native roll values around the fragment and quality thresholds.
function probe({name,jobId=1,level=1,rawRate=1,seed,rarity=1,earringEquipped=false,pack=null,
 fragmentTier=null,packedTier=null,banked=false,mainTier=0,bonusTier=null,caught=false}){
 const job=native.job(jobId),factors={level,rawRate,earringEquipped};
 const player=createPlayer(job,factors),context=makeContext(seed,rarity);
 const character=characterize(job,player);
 const packCapacity=native.capacity(player);
 if(pack!==null){
  if(packedTier!==null)player.pack.push({itemId:native.withRarity(native.fragmentId,packedTier),qty:2});
  const openSlots=pack==='space'?2:1;
  while(player.pack.length<packCapacity-openSlots)player.pack.push({itemId:2,qty:1});
 }
 const ticks=clock+1,initialPack=structuredClone(player.pack),events=[];
 player.lastTick=ticks;
 native.workAction(player,context,job,ticks,events);
 const produced=events.find(event=>event.kind==='produced');
 assert.equal(produced?.tier??null,caught?null:mainTier,name);
 assert.equal(events.some(event=>event.kind==='caught'),caught,name);
 if(caught)assert.equal(player.stunUntil,ticks+job.caught.stunTicks,name);
 const bonus=events.find(event=>event.kind==='bonus'&&native.baseItemId(event.itemId)===job.bonus?.itemId);
 assert.equal(bonus?native.itemTier(bonus.itemId):null,bonusTier,name);
 const found=events.filter(event=>event.kind==='bonus'&&isFragment(event.itemId));
 const fragment=fragmentTier===null?null:native.withRarity(native.fragmentId,fragmentTier);
 assert.deepEqual(found.map(event=>event.itemId),fragment===null?[]:[fragment],name);
 const expectedPack=initialPack.filter(row=>isFragment(row.itemId));
 if(fragment!==null&&!banked){
  const matching=expectedPack.find(row=>row.itemId===fragment);
  if(matching)matching.qty++;
  else expectedPack.push({itemId:fragment,qty:1});
 }
 const fragmentsInPack=player.pack.filter(row=>isFragment(row.itemId));
 const fragmentsInBank=Object.fromEntries(Object.entries(player.bank).filter(([id])=>isFragment(Number(id))));
 assert.deepEqual(fragmentsInPack,expectedPack,name);
 assert.deepEqual(fragmentsInBank,banked?{[fragment]:1}:{},name);
 const rollValues=Object.fromEntries(['mainQuality','bonusDrop','bonusQuality','fragmentDrop','fragmentQuality'].map(kind=>
  [kind,native.roll(seed,context.secretAt,native[kind+'Salt'],actorId,1,ticks)]));
 const options={character,task:{jobId,count:1},environment:{tick:ticks,worldRarityBonus:rarity-1}};
 if(produced)assert.equal(rolledTier(engine.workQualities(options),rollValues.mainQuality),produced.tier,name);
 if(bonus){
  const expectation=engine.estimateWorkExpectation(options);
  const probabilities=[0,1,2,3,4].map(tier=>
   (expectation.products[native.withRarity(job.bonus.itemId,tier)]??0)/job.bonus.chance);
  assert.equal(rolledTier(probabilities,rollValues.bonusQuality),native.itemTier(bonus.itemId),name);
 }
 return {name,jobId,seed,tick:ticks,factors,character,rarity,packCapacity,initialPack,slotsAfter:player.pack.length,
  fragmentsInPack,fragmentsInBank,rollValues,events};
}

const actionProbes=[
 {name:'new fragment stack',seed:7668,pack:'space',fragmentTier:0},
 {name:'merge into matching stack with full pack',seed:7668,pack:'full',packedTier:0,fragmentTier:0},
 {name:'different qualities use distinct stacks',seed:170727,rarity:4,pack:'space',packedTier:0,fragmentTier:1},
 {name:'full pack sends unmatched quality to bank',seed:170727,rarity:4,pack:'full',packedTier:0,fragmentTier:1,banked:true},
 {name:'base chance misses',seed:90806},
 {name:'keyfinder raises drop chance',seed:90806,earringEquipped:true,fragmentTier:0},
 {name:'overflow leaves fragment drop chance unchanged',seed:90806,rawRate:3},
 {name:'base rarity misses drop despite keyfinder',seed:22818,earringEquipped:true},
 {name:'rarity four doubles drop chance',seed:22818,rarity:4,fragmentTier:0},
 {name:'base quality threshold',seed:170727,fragmentTier:0},
 {name:'rarity four doubles quality threshold',seed:170727,rarity:4,fragmentTier:1},
 {name:'overflow and keyfinder leave fragment quality unchanged',seed:170727,rawRate:3,rarity:2.93,earringEquipped:true,fragmentTier:0},
 {name:'caught attempt produces no fragment',jobId:240,seed:7668,caught:true},
 {name:'rate 0.9 keeps base main quality',level:100,seed:570,rawRate:.9},
 {name:'rate 1 keeps base main quality',level:100,seed:570,rawRate:1},
 {name:'rate 2 raises main quality',level:100,seed:570,rawRate:2,mainTier:1},
 {name:'rate 2 below overflow cap',level:100,seed:166,rawRate:2},
 {name:'rate 3 reaches overflow cap',level:100,seed:166,rawRate:3,mainTier:1},
 {name:'rate 3 cannot exceed overflow cap',level:100,seed:7171,rawRate:3},
 {name:'fixed main quality stays common',jobId:344,level:100,seed:570,rawRate:3},
 {name:'bonus base quality',jobId:30,level:100,seed:26397,rawRate:1,bonusTier:1},
 {name:'bonus gains rarity without changing drop occurrence',jobId:30,level:100,seed:26397,rawRate:2,bonusTier:2},
 {name:'bonus retains minimum uncommon quality',jobId:30,level:100,seed:68,rawRate:3,bonusTier:1},
].map(probe);

function replayGathering({job,task,factors,estimate,seed}){
 const player=createPlayer(job,factors),context=makeContext(seed);
 player.homeBank=bankId;
 assert.ok(native.startWork(player,context,estimate.siteId,job.id,'bank',task.count));
 const deposits=[],fragmentEvents=[],products={};
 let workTicks=0,walkTicks=0,returning=false;
 for(let elapsed=1;elapsed<=maxTicks;elapsed++){
  const tick=clock+elapsed,events=[];
  if(player.activity==='walking')walkTicks++;
  if(player.activity==='working')workTicks++;
  const deposit=player.activity==='banking'?structuredClone(player.pack):null;
  if(returning&&deposit)player.route=null;
  updateQuests(player,tick);
  native.tick(player,context,tick,events);
  for(const event of events){
   if(['produced','bonus','pet'].includes(event.kind))add(products,event.itemId,event.qty??1);
   if(event.kind==='bonus'&&isFragment(event.itemId))fragmentEvents.push({tick:elapsed,itemId:event.itemId});
   if(event.kind==='deposited'){
    assert.ok(deposit);
    deposits.push({tick:elapsed,attempts:player.actionIndex,slots:deposit.length,fragments:deposit.filter(row=>isFragment(row.itemId))});
   }
  }
  if(returning&&player.route===null){
   assert.equal(player.activity,'idle');
   assert.equal(player.pack.length,0);
   assert.ok(Math.abs(player.x-bank.x)<=1&&Math.abs(player.y-bank.y)<=1);
   assert.equal(player.actionIndex,task.count);
   assert.equal(native.level(player.skills[job.skill]),factors.level);
   if(factors.rawRate>=1)assert.equal(workTicks,task.count);
   return {seed,elapsed,workTicks,walkTicks,overheadTicks:elapsed-workTicks,deposits,fragmentEvents,products};
  }
  if(!returning&&player.route?.limit===0){
   // Append a native bank leg to match the public gathering endpoint.
   player.route.limit=null;
   player.route.phase='toBank';
   player.activity='idle';
   returning=true;
  }
  assert.ok(player.route||returning,JSON.stringify(player.lastStop));
 }
 throw Error(`Gathering did not finish for job ${job.id}, seed ${seed}.`);
}

function replayCrucible({job,task,factors,character,estimate,seed}){
 const player=createPlayer(job,factors),context=makeContext(seed);
 const {tier,count}=task,fragment=native.withRarity(native.fragmentId,tier);
 const essence=native.essence(tier),product=native.crucibleOutput(job,tier);
 const materials={[fragment]:count,[essence.itemId]:essence.qty*count};
 Object.assign(player.bank,materials);
 const belowLevel={...player,skills:{alchemy:native.levelXp(native.crucibleLevel(job,tier)-1)}};
 assert.equal(native.startWork(belowLevel,context,estimate.siteId,job.id,'bank',count,tier),false);
 assert.ok(native.startWork(player,context,estimate.siteId,job.id,'bank',count,tier));
 const chance=native.workChance(job,player);
 approximate(estimate.actionSeconds,tickSeconds/chance,'crucible action expectation');
 assert.deepEqual(estimate.materials,materials);
 assert.deepEqual(estimate.products,{[product]:count});
 const events=[];
 let workTicks=0,walkTicks=0,produced=0,elapsed=0;
 for(let relativeTick=1;relativeTick<=maxTicks;relativeTick++){
  const tick=clock+relativeTick,emitted=[];
  if(player.activity==='working')workTicks++;
  if(player.activity==='walking')walkTicks++;
  updateQuests(player,tick);
  native.tick(player,context,tick,emitted);
  for(const event of emitted){
   if(event.kind==='walkStarted'){
    assert.equal(event.speed,character.movement.strideSpeed);
    events.push({tick:relativeTick,kind:event.kind,speed:event.speed,pathLength:event.path.length});
   }else if(event.kind==='produced'){
    produced++;
    assert.equal(event.jobId,job.id);
    assert.equal(event.itemId,product);
    assert.equal(player.bank[product],produced);
    assert.equal(player.bank[fragment]??0,count-produced);
    assert.equal(player.bank[essence.itemId]??0,(count-produced)*essence.qty);
    assert.equal(player.pack.length,0);
    events.push({tick:relativeTick,...event,fragmentRemaining:player.bank[fragment]??0,
     essenceRemaining:player.bank[essence.itemId]??0,productInBank:player.bank[product]});
    if(produced===count)elapsed=relativeTick;
   }else if(['arrived','routeStopped','withdrew','deposited'].includes(event.kind))events.push({tick:relativeTick,...event});
  }
  if(player.route)continue;
  assert.equal(produced,count);
  assert.equal(relativeTick,elapsed+1);
  assert.equal(player.lastStop?.reason,'done');
  assert.equal(native.level(player.skills.alchemy),factors.level);
  assert.equal(events.filter(event=>event.kind==='walkStarted').length,1);
  assert.equal(events.filter(event=>event.kind==='arrived').length,1);
  assert.equal(events.filter(event=>event.kind==='withdrew'||event.kind==='deposited').length,0);
  assert.equal(estimate.batches,1);
  assert.equal(estimate.returnWalkTicks,0);
  approximate(estimate.overheadSeconds,(elapsed-workTicks)*tickSeconds,'crucible logistics');
  return {seed,chance,elapsed,workTicks,walkTicks,overheadTicks:elapsed-workTicks,events};
 }
 throw Error(`Crucible did not finish for tier ${tier}, seed ${seed}.`);
}

const environment={tick:clock,worldRarityBonus:0};
const mean=values=>values.reduce((sum,value)=>sum+value,0)/values.length;
function timingMetrics(model,trials){
 return Object.fromEntries([['workSeconds','workTicks'],['overheadSeconds','overheadTicks'],['seconds','elapsed']].map(([field,ticks])=>{
  const observed=trials.map(trial=>trial[ticks]*tickSeconds);
  return [field,{estimate:model[field],meanObserved:mean(observed),meanAbsoluteError:mean(observed.map(value=>Math.abs(value-model[field])))}];
 }));
}

const gatheringCases=[
 ...[.9,1,2,3].map(rawRate=>({jobId:30,count:450,rawRate})),
 {jobId:344,count:90,rawRate:3,earringEquipped:true},
 {jobId:27,count:450,rawRate:.9,earringEquipped:true},
];
const gathering=gatheringCases.map(({jobId,count,...preset})=>{
 const job=native.job(jobId),task={jobId,count,tier:0},factors={level:100,...preset};
 const player=createPlayer(job,factors),character=characterize(job,player);
 const model=engine.estimateTaskTime({character,task,environment});
 assert.equal(model.status,'ok');
 assert.ok(Object.keys(model.products).every(id=>!isFragment(Number(id))));
 approximate(model.actionSeconds,tickSeconds/native.workChance(job,player),'gathering action expectation');
 const trials=seeds.map(seed=>replayGathering({job,task,factors,estimate:model,seed}));
 return {task,factors,character,environment,model,metrics:timingMetrics(model,trials),trials};
});

const crucibleCases=[
 {tier:0,level:50,count:1},{tier:0,level:60,count:20},{tier:1,level:60,count:20},
 {tier:2,level:70,count:5},{tier:3,level:80,count:5},{tier:4,level:90,count:5,siteId:458,flask:774},
];
const crucible=crucibleCases.map(({tier,level,count,siteId,flask})=>{
 const job=native.job(993),task={jobId:job.id,tier,count,...siteId===undefined?{}:{siteId}};
 const factors={level,flask:flask??null},character=characterize(job,createPlayer(job,factors));
 const model=engine.estimateTaskTime({character,task});
 assert.equal(model.status,'ok');
 const trials=seeds.map(seed=>replayCrucible({job,task,factors,character,estimate:model,seed}));
 return {task,factors,character,model,metrics:timingMetrics(model,trials),trials};
});

assert.deepEqual(modelDigests(),modelSha256);
const sourceInfo={sourceVersion,sourceUrl,sha256,workTimeVersion,modelSha256,nativeDeclarations:declarationCount,tickSeconds,
 clock,actorId,bankId,origin,keyfinder,seeds};
const outputPath=path.resolve(output);
mkdirSync(path.dirname(outputPath),{recursive:true});
checkOutputPath();
writeFileSync(outputPath,JSON.stringify({sourceInfo,actionProbes,gathering,crucible},null,2)+'\n');
console.log(`Game ${sourceVersion} · ${actionProbes.length} action probes · ${seeds.length*(gathering.length+crucible.length)} native routes · ${outputPath}`);
