import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {compileGameFile} from '../src/game-file.js';
import {createWorkTimeEngine} from '../src/index.js';
import {extractNative,loadReplaySnapshot,sequenceArgs} from './native-replay.mjs';

const replaySource={
 sourceVersion:'1.0.1231',
 sourceUrl:'https://deepveinidle.com/assets/index-CPPQ2U3-.js',
 sha256:'d7df4b5764ea6cde2817d8f9be6e5102036cf9ceb20247654f9bf6528eb09bae',
};
const workModelSymbols1231={
 tickMs:'mo',recipes:'xe',upgradeRecipes:'Km',items:'wc',item:'ie',recipeInputs:'ln',recipeOutput:'Gy',
 itemSupportsRarity:'Gb',rarityThresholds:'lr',hotRarityMultiplier:'$L',world:'Q',siteEntrance:'Rs',walkPath:'SD',
 withRarity:'Fe',baseItemId:'lo',itemTier:'ee',upgradeMaterials:'jv',upgradeResult:'Tb',
 levelSpeedCoefficient:'l9o',upgradeBaseTicks:'wto',bonusMinimumUncommon:'dv',
 coinItemId:'gs',dungeonKeyTier:'ooo',dungeonKeyChance:'pHo',dungeonKeyBaseTicks:'fHo',
 levelXp:'rs',skillPet:'moo',skillPetChance:'nq',
 alchemyFeatures:'te',alchemyConfig:'qe',alchemyJobId:'WZ',alchemyOutputItem:'hDo',alchemyInputLevel:'aE',
 alchemyBaseProgress:'Vto',alchemyYield:'_H',alchemyBossYield:'eDo',alchemyBossSpeed:'xse',
};
const usage='node scripts/sample-alchemy-work-time.mjs <snapshot.js> [seed-count] [start-seed] [output.json]';
const defaultOutput='.test-artifacts/alchemy-native/trials.json';
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--help'){
 console.log(`${usage}\nDefaults: 8 seeds, starting seed 1.\nOutput: ${defaultOutput}.`);
 process.exit(0);
}
const [snapshot,rawSeedCount='8',rawStartSeed='1',output=defaultOutput]=args;
if(args.length>4||!snapshot?.trim()||!output.trim())throw Error(usage);
const {source,sourceVersion,sourceUrl,sha256,checkOutputPath}=loadReplaySnapshot(snapshot,output,[replaySource]);
const {seeds}=sequenceArgs(rawSeedCount,'1',rawStartSeed);

const compiled=compileGameFile(source,{symbols:workModelSymbols1231,sourceVersion,sourceUrl});
assert.deepEqual(compiled.diagnostics,[]);
assert.equal(compiled.source.sha256,sha256);
const {gameFile}=await import('data:text/javascript;base64,'+Buffer.from(compiled.code).toString('base64'));
const engine=createWorkTimeEngine(gameFile);
const {native,declarationCount}=extractNative(source,{
 createPlayer:'Deo',context:'gho',tick:'nTo',startAlchemy:'Qto',
 world:'Q',siteEntrance:'Rs',item:'ie',withRarity:'Fe',outputItem:'hDo',
 level:'Ye',levelXp:'rs',questDay:'Mb',questWeek:'Geo',tickMs:'mo',
 dissolveSpeed:'sDo',progressPerTick:'sG',capacity:'Us',
 mountStride:'jD',coatMoveBonus:'KZ',swiftBonus:'LL',brewStrength:'jn',masteryMultiplier:'hn',
});
const tickSeconds=native.tickMs/1000;
assert.equal(gameFile.tickMs,native.tickMs);
const actorId=0,clock=1000000,bankId=1,maxTicks=100000;
const bank=native.world.bankById.get(bankId);
const origin=native.siteEntrance(native.world,bank.x,bank.y,actorId);
const eventKinds=new Set(['withdrew','walkStarted','arrived','dissolved','deposited','bonus','pet','routeStopped']);

function createPlayer(factors,itemId,count){
 const player=native.createPlayer(actorId,'native-alchemy-replay',origin.x,origin.y,clock);
 player.skills.alchemy=native.levelXp(factors.level);
 player.homeBank=bankId;
 player.unlimitedBank=true;
 Object.assign(player.masteries,{craft:factors.craft,move:factors.move,rare:0});
 Object.assign(player.perks,{quick:factors.quick,pockets:factors.pockets});
 player.equipment.flask=factors.flask;
 if(factors.lab>0){
  player.house.lab=factors.lab;
  player.houseFurniture.lab=1;
 }
 player.quests={day:native.questDay(clock),week:native.questWeek(clock),daily:[],weekly:[]};
 player.bank[itemId]=count;
 return player;
}

function characterSnapshot(player){
 // Match the stride calculated when the native client starts a walk.
 const strideSpeed=Math.round((native.mountStride(player)+Math.round(native.coatMoveBonus(player.equipment)*1000))
  *(1+native.swiftBonus*native.brewStrength(player,'swift'))*native.masteryMultiplier(player.masteries,'move'));
 return {
  skills:{alchemy:{level:native.level(player.skills.alchemy),progressPerTick:native.progressPerTick(player),
   dissolveSpeedMultiplier:native.dissolveSpeed(player,'house')}},
  movement:{strideSpeed,capacity:native.capacity(player)},
 };
}

function replay({task,factors,character,seed}){
 const {product,itemId,count,siteId:requestedSiteId}=task,outputItem=native.outputItem(product);
 const player=createPlayer(factors,itemId,count);
 const context={...native.context(native.world,seed),hypothetical:true};
 const label=`${product}/${itemId}/${count}/${seed}`;
 assert.ok(native.startAlchemy(player,context,product,[{id:itemId,qty:count}],null),label);
 if(requestedSiteId!==undefined){
  // The client chooses the nearest site at startup. Set the requested site
  // before the first tick to replay the public API's explicit destination.
  const requestedSite=native.world.siteById.get(requestedSiteId);
  assert.ok(requestedSite?.jobIds.includes(player.route.jobId),label);
  player.route.siteId=requestedSite.id;
 }
 const siteId=player.route.siteId;
 const events=[];
 let workTicks=0,walkTicks=0,dissolved=0,amount=0,batches=0;
 for(let elapsed=1;elapsed<=maxTicks;elapsed++){
  if(player.activity==='working')workTicks++;
  if(player.activity==='walking')walkTicks++;
  const tick=clock+elapsed,day=native.questDay(tick);
  if(player.quests.day!==day)player.quests={day,week:native.questWeek(tick),daily:[],weekly:[]};
  const emitted=[];
  native.tick(player,context,tick,emitted);
  for(const event of emitted){
   if(eventKinds.has(event.kind))events.push({tick:elapsed,...event});
   if(event.kind==='dissolved'){
    dissolved+=event.items;
    amount+=event.amount;
   }else if(event.kind==='withdrew')batches++;
   else if(event.kind==='walkStarted')assert.equal(event.speed,character.movement.strideSpeed,label);
  }
  if(player.route)continue;
  assert.equal(player.lastStop?.reason,'done',label);
  assert.equal(native.level(player.skills.alchemy),factors.level,label);
  assert.equal(dissolved,count,label);
  assert.equal(player.bank[itemId]??0,0,label);
  assert.equal(player.bank[outputItem]??0,amount,label);
  assert.equal(player.pack.length,0,label);
  assert.ok(Math.abs(player.x-bank.x)<=1&&Math.abs(player.y-bank.y)<=1,label);
  return {seed,elapsed,workTicks,walkTicks,overheadTicks:elapsed-workTicks,
   batches,dissolved,amount,siteId,bankId,outputItem,events};
 }
 throw Error(`Native alchemy did not finish within ${maxTicks} ticks (${label}).`);
}

const baseline={level:100,flask:null,lab:0,quick:0,craft:0,pockets:0,move:0};
const boosted={level:126,flask:774,lab:12,quick:4,craft:15,pockets:3,move:50};
const cases=[
 {product:'boss',itemId:1,tier:0,count:1,factors:baseline}, // Copper, a fractional essence remainder.
 {product:'boss',itemId:1,tier:0,count:27,factors:baseline},
 {product:'boss',itemId:1,tier:0,count:28,factors:baseline}, // Minimum work tick on the partial trip.
 {product:'boss',itemId:1,tier:0,count:55,factors:baseline},
 {product:'house',itemId:100,tier:0,count:55,factors:baseline}, // Stackable rough gems.
 {product:'enhance',itemId:5,tier:2,count:54,factors:baseline}, // Encoded quality and two full trips.
 {product:'boss',itemId:5,tier:1,count:61,factors:boosted}, // Boss speed above 120; extra capacity.
 {product:'enhance',itemId:5,tier:1,count:61,factors:boosted}, // Same factors without the boss speed bonus.
 {product:'house',itemId:100,tier:0,count:55,siteId:458,factors:boosted}, // Explicit distant cauldron.
];
const summaries=[];
for(const {product,itemId:baseItemId,tier,count,siteId,factors} of cases){
 const task={product,itemId:tier===0?baseItemId:native.withRarity(baseItemId,tier),count};
 if(siteId!==undefined)task.siteId=siteId;
 const character=characterSnapshot(createPlayer(factors,task.itemId,count));
 const trials=seeds.map(seed=>replay({task,factors,character,seed}));
 assert.equal(typeof engine.estimateAlchemyTime,'function','The public engine must expose estimateAlchemyTime.');
 const model=engine.estimateAlchemyTime({character,task});
 for(const trial of trials){
  const label=`${product}/${task.itemId}/${count}/${trial.seed}`;
  assert.equal(model.status,'ok',`${label}: ${model.reason}`);
  for(const [name,expected] of [['seconds',trial.elapsed],['workSeconds',trial.workTicks],['overheadSeconds',trial.overheadTicks]]){
   assert.ok(Math.abs(model[name]/tickSeconds-expected)<1e-8,`${label}: ${name} ${model[name]/tickSeconds} vs ${expected} ticks`);
  }
  assert.equal(model.batches,trial.batches,label);
  assert.equal(model.siteId,trial.siteId,label);
  assert.equal(model.bankId,trial.bankId,label);
  assert.equal(model.quantity,trial.amount,label);
  assert.deepEqual(model.materials,{[task.itemId]:count},label);
  assert.deepEqual(model.products,trial.amount>0?{[trial.outputItem]:trial.amount}:{},label);
 }
 summaries.push({task,name:native.item(task.itemId).name,tier,factors,character,model,trials});
}

const sourceInfo={sourceVersion,sourceUrl,sha256,nativeDeclarations:declarationCount,tickSeconds,actorId,clock,bankId,seeds,
 conditions:'Empty pack and carry, all materials in main-city storage, one selected stack, unchanged level during task.'};
const outputPath=path.resolve(output);
mkdirSync(path.dirname(outputPath),{recursive:true});
checkOutputPath();
writeFileSync(outputPath,JSON.stringify({sourceInfo,summaries},null,2)+'\n');
console.log(`Game ${sourceVersion} · ${summaries.length} alchemy cases · ${summaries.length*seeds.length} native runs · ${outputPath}`);
console.log('Model and native replay agree on work, logistics, batches and base yield.');
