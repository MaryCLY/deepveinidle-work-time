import {callRule,requireCapability,tickMilliseconds,MissingCapabilityError} from './adapter.js';
import {createWorkRouteResolver,walkBatchRoute} from './batch-time.js';

const feature='estimateAlchemyTime';
const products=new Set(['house','boss','enhance']);
// Native banking and phase transitions, excluding walking and its start ticks.
const initialTicks=5,refillTicks=6,finishTicks=4;
const positiveInteger=value=>Number.isSafeInteger(value)&&value>0;
const identifier=value=>Number.isSafeInteger(value)&&value>=0;
const positiveNumber=value=>Number.isFinite(value)&&value>0;
const maxSafeInteger=BigInt(Number.MAX_SAFE_INTEGER);
const maximum=(left,right)=>left>right?left:right;
const ceilingDivision=(numerator,denominator)=>numerator>0n?(numerator+denominator-1n)/denominator:0n;

function safeInteger(value){
 if(value>maxSafeInteger)throw Error('quantityOverflow');
 return Number(value);
}

function batchWork(count,batchSize,progressPerTick,itemThreshold,maxPerTick){
 const items=BigInt(count),size=BigInt(batchSize),increment=BigInt(progressPerTick);
 const threshold=BigInt(itemThreshold),limit=BigInt(maxPerTick);
 const fullBatches=items/size,tailItems=items%size;
 const fullProgress=fullBatches*size*threshold;
 // Full batches have the same size. Each needs enough ticks for the item cap
 // and for the threshold. When progress is slower, the ceiling of cumulative
 // progress satisfies both and leaves the overshoot available to the next batch.
 const fullTicks=maximum(fullBatches*ceilingDivision(size,limit),ceilingDivision(fullProgress,increment));
 const remainingProgress=fullTicks*increment-fullProgress;
 const tailTicks=maximum(ceilingDivision(tailItems,limit),ceilingDivision(tailItems*threshold-remainingProgress,increment));
 return {workTicks:safeInteger(fullTicks+tailTicks),batches:safeInteger(ceilingDivision(items,size))};
}

function seconds(ticks,tickSeconds){
 const duration=ticks*tickSeconds;
 if(!Number.isSafeInteger(ticks)||!Number.isFinite(duration)||duration>Number.MAX_SAFE_INTEGER)throw Error('quantityOverflow');
 return duration;
}

export function createAlchemyEstimator(game){
 const routeFeature=feature+'.route';
 const resolveRoute=createWorkRouteResolver(game,routeFeature);
 const rule=(name,...args)=>callRule(game,name,feature,...args);

 return function estimateAlchemyTime({character,task}={}){
  const {product,itemId,count,siteId}=task??{};
  if(!products.has(product)||!identifier(itemId)||siteId!==undefined&&!identifier(siteId)){
   throw Error('invalidWorkConfiguration: alchemy task');
  }
  if(!positiveInteger(count))throw Error('invalidQuantity');
  const skill=character?.skills?.alchemy;
  if(!positiveInteger(skill?.level)||!positiveInteger(skill.progressPerTick)||!positiveNumber(skill.dissolveSpeedMultiplier)){
   throw Error('invalidWorkConfiguration: alchemy skill');
  }

  const base={seconds:null,workSeconds:null,overheadSeconds:null,batches:null,quantity:null,materials:null,products:null,source:game.source??null};
  const enabled=game.alchemyFeatures?.alchemy;
  requireCapability(typeof enabled==='boolean',feature,'alchemyFeatures');
  if(!enabled)return {...base,status:'alchemyDisabled'};
  const minimum=game.alchemyConfig?.productLevel?.[product];
  requireCapability(positiveInteger(minimum),feature,'alchemyConfig.productLevel');
  if(skill.level<minimum)return {...base,status:'levelTooLow',reason:'productLevel'};

  const boss=product==='boss';
  const milliEssence=boss?rule('alchemyBossYield',skill.level,itemId):rule('alchemyYield',product,itemId);
  if(!identifier(milliEssence))throw Error('invalidResult: alchemy yield');
  if(milliEssence===0)return {...base,status:'ineligibleItem'};
  const inputLevel=rule('alchemyInputLevel',itemId);
  if(!identifier(inputLevel))throw Error('invalidResult: alchemy input level');
  if(skill.level<inputLevel)return {...base,status:'levelTooLow',reason:'inputLevel'};

  const outputId=rule('alchemyOutputItem',product);
  if(!identifier(outputId))throw Error('invalidResult: alchemy output item');
  const quantity=safeInteger(BigInt(count)*BigInt(milliEssence)/1000n);
  const yields={...base,quantity,materials:{[itemId]:count},products:quantity>0?{[outputId]:quantity}:{}};
  const movement=character.movement;
  if(!identifier(movement?.capacity))return {...yields,status:'unknownTime',reason:'movementConfiguration'};
  if(movement.capacity<2)return {...yields,status:'unreachable',reason:'inventoryCapacity'};

  let workTicks,batches,tickSeconds;
  try{
   let batchSize=count;
   if(count>movement.capacity-1){
    const item=rule('item',itemId);
    if(typeof item?.stackable!=='boolean')throw Error('invalidResult: alchemy input item');
    if(!item.stackable)batchSize=movement.capacity-1;
   }
   const maxPerTick=game.alchemyConfig.maxPerTick;
   requireCapability(positiveInteger(maxPerTick),feature,'alchemyConfig.maxPerTick');
   const baseProgress=rule('alchemyBaseProgress',itemId);
   const productSpeed=boss?rule('alchemyBossSpeed',skill.level):1;
   if(!positiveInteger(baseProgress)||!positiveNumber(productSpeed))throw Error('invalidResult: alchemy progress');
   const speed=skill.dissolveSpeedMultiplier*productSpeed;
   const threshold=Math.max(1,Math.round(baseProgress/speed));
   if(!positiveNumber(speed)||!positiveInteger(threshold))throw Error('invalidResult: alchemy threshold');
   ({workTicks,batches}=batchWork(count,batchSize,skill.progressPerTick,threshold,maxPerTick));
   tickSeconds=tickMilliseconds(game,feature)/1000;
  }catch(error){
   if(!(error instanceof MissingCapabilityError))throw error;
   return {...yields,status:'unknownTime',reason:'alchemyTiming',capability:error.capability};
  }
  const workSeconds=seconds(workTicks,tickSeconds);
  const computed={...yields,workSeconds,batches};
  if(!positiveNumber(movement.strideSpeed))return {...computed,status:'unknownTime',reason:'movementConfiguration'};

  let route;
  try{
   const jobId=callRule(game,'alchemyJobId',routeFeature,product);
   if(!identifier(jobId))throw Error('invalidResult: alchemy job');
   route=resolveRoute(jobId,siteId);
  }catch(error){
   if(!(error instanceof MissingCapabilityError)||error.feature!==routeFeature)throw error;
   return {...computed,status:'unknownTime',reason:'workLocation',capability:error.capability};
  }
  if(!route)return {...computed,status:'unknownTime',reason:'workLocation'};
  const {totalWalkTicks,walkStarts}=walkBatchRoute(route,batches,movement.strideSpeed);
  const overheadTicks=initialTicks+(batches-1)*refillTicks+finishTicks+totalWalkTicks+walkStarts;
  return {...computed,status:'ok',siteId:route.siteId,bankId:route.bankId,
   overheadSeconds:seconds(overheadTicks,tickSeconds),seconds:seconds(workTicks+overheadTicks,tickSeconds)};
 };
}
