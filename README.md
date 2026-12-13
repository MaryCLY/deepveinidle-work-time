# DeepVeinIdle Work Time

`@dvi-lab/work-time` 根据角色最终属性、游戏文件和任务目标，估算采集、制造、偷窃、升级和炼金溶解的耗时、材料消耗与产量。使用 ESM，构建需要 Node.js 20.9+。

## 安装

从 [GitHub Releases](https://github.com/MaryCLY/deepveinidle-work-time/releases) 安装 npm 包。

```sh
pnpm add 'https://github.com/MaryCLY/deepveinidle-work-time/releases/download/v0.7.2/dvi-lab-work-time-0.7.2.tgz'
```

使用 npm 的项目也可以用 `npm install` 安装同一地址。

自 v0.7.0 起支持正式服 1.0.1235。

## 准备游戏文件

在 Node.js 构建脚本中，将可信游戏源码编译为 ESM。下例使用正式服 1.0.1235 的压缩符号，包含普通工作、升级、钥匙碎片、速度溢出、溶解和坩埚制钥匙。换用其他压缩快照时，按源码核对符号映射。导入生成文件时会执行其中的游戏声明。

```js
import {readFile, writeFile} from 'node:fs/promises';
import {compileGameFile} from '@dvi-lab/work-time/game-file';

const source = await readFile('./vendor/game-original.js', 'utf8');
const {code, diagnostics} = compileGameFile(source, {
  sourceVersion: '1.0.1235',
  symbols: {
    tickMs: 'po', recipes: 'He', upgradeRecipes: 'Ep', items: 'Jao', item: 'ne',
    recipeInputs: 'bn', recipeOutput: 'W1', itemSupportsRarity: 'Gw',
    rarityThresholds: 'Hi', hotRarityMultiplier: 'IJo', world: 'J',
    siteEntrance: 'Ts', walkPath: 'sT', withRarity: 'ue', baseItemId: 'so',
    itemTier: 'Xo', upgradeMaterials: 'ax', upgradeResult: 'Dw',
    levelSpeedCoefficient: 'uzo', upgradeBaseTicks: 'Gio', bonusMinimumUncommon: 'Y2',
    coinItemId: 'ss', dungeonKeyBaseTicks: 'z$o', levelXp: 'ks', skillPet: 'pso', skillPetChance: 'TL',
    dungeonKeyFragmentId: 'jc', dungeonKeyFragmentChance: 'X$o',
    dungeonKeyFragmentRarityMultiplier: 'IG', dungeonKeyFragmentRarityThresholds: 'wao', workRarityOverflow: 'GK',
    alchemyFeatures: 'te', alchemyConfig: 'We', alchemyJobId: 'Dao', alchemyOutputItem: 'K4o',
    alchemyInputLevel: 'N8', alchemyBaseProgress: 'E4o', alchemyYield: 'dY',
    alchemyBossYield: 'D4o', alchemyBossSpeed: 'yde',
    crucibleRecipes: 'PD', crucibleLevelReq: 'JH', crucibleEssence: 'VY',
  },
});
for (const {feature, code, message} of diagnostics) {
  console.warn(`${feature} [${code}] ${message}`);
}
await writeFile('./generated-game.js', code);
```

编译器接受游戏发布 bundle 或已提取的 ESM 源码。版本和摘要用于追溯来源。初始化检查只关心会改变所选规则的写入，单项提取失败会列入 `diagnostics`，其余能力仍可使用。各版本映射及诊断见[游戏文件预处理文档](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.7.2/docs/game-file-check.md)。

## 计算任务

```js
import {createWorkTimeEngine} from '@dvi-lab/work-time';
import {gameFile} from './generated-game.js';

const engine = createWorkTimeEngine(gameFile);
const result = engine.estimateTaskTime({
  character: {
    skills: {
      mining: {level: 20, speedMultiplier: 1.5, luck: 0.1, rareFindBonus: 0.2, keyDropMultiplier: 1},
    },
    movement: {strideSpeed: 1000, capacity: 28},
  },
  environment: {tick: 100, worldRarityBonus: 0},
  task: {jobId: 1, quantity: 100},
});
```

`character` 填最终等级和倍率。加成用小数表示，例如 `0.2` 表示 20%。普通工作统一按最终等级和速度计算单次耗时。计算品质时传入快照 `environment`，计算物流时传入 `movement`。字段单位及各任务所需属性见[输入契约](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.6.0/docs/final-character-contract.md)。

## 任务与结果

- `jobId` 填配方数值 ID，升级填 `'upgrade-ID'`。
- `count` 和 `quantity` 二选一。`count` 是正整数尝试次数，`quantity` 是正数目标产量，按单次产量向上取整后反推期望次数。
- `tier` 取 0–4，默认为 0。采集用目标品质，制造和升级用输入品质。多分支升级需提供编码后的 `inputItemId`。
- `siteId` 可指定工作点。采集可设 `discard: true` 丢弃产物。丢弃采集产物、偷窃和升级时跳过物流。
- 保留产物的无材料采矿、钓鱼和伐木按配方副产物、钥匙或钥匙碎片、技能宠物的占包估算往返时间。提供对应技能的 `keyDropMultiplier`（1 表示没有钥匙掉率加成）、计算掉率所需的品质属性及 `environment`。钥匙碎片按品质分别堆叠，计入采集占包。
- 游戏单独指定碎片品质表时，映射 `dungeonKeyFragmentRarityThresholds`。寻钥耳环作用于 `keyDropMultiplier`，碎片品质使用基础稀有倍率。掉率为零时无需查询碎片品质。
- 缺少寻路或占包所需的游戏规则时，批次与完整任务估算返回 `unknownTime` 和缺失的 `capability`。已知的工作耗时、材料和产物仍可读取。
- 使用含速度溢出规则的游戏文件时，采集主产物和适用的配方副产物按溢出后的寻宝倍率计算品质。每 Tick 的行动成功率最高为 1。

实例方法均接收 `{character, task, environment}`。

| 方法 | 结果 |
| --- | --- |
| `estimateTaskTime` | 总耗时 `seconds`、工作耗时 `workSeconds`（含风险等待）、物流耗时 `overheadSeconds` 和任务期望。 |
| `estimateWorkExpectation` | 尝试次数、产量、风险、品质、单次动作与等待秒数、材料与产物。 |
| `estimateBatchTime` | 按 `count` 计算动作和物流耗时。 |
| `workActionSeconds` | 单次动作秒数，无法执行时为 `null`。 |
| `workQualities` | 普通至传奇的五项品质概率。 |

`materials` 和 `products` 按编码后的物品 ID 汇总期望数量。`count` 模式下，结果的 `quantity` 是目标品质的期望产量。普通采集和制造的物流以空包从主城仓库出发，每批存仓，最后回仓。

用 `status` 判断 `ok`、`levelTooLow`、`unreachable` 或 `unknownTime`。缺少物流数据时，总耗时为 `null`，已知工作耗时仍由 `workSeconds` 返回。

## 炼金溶解

`estimateAlchemyTime` 自 v0.5.0 起提供。

```js
const result = engine.estimateAlchemyTime({
  character: {
    skills: {alchemy: {level: 110, progressPerTick: 1545, dissolveSpeedMultiplier: 2}},
    movement: {strideSpeed: 1000, capacity: 28},
  },
  task: {product: 'house', itemId: 1, count: 28},
});
```

`product` 取 `'house'`、`'boss'` 或 `'enhance'`，分别对应家园、首领和强化精华。`itemId` 使用完整物品 ID（含品质），`count` 为单种原料的投料件数。`progressPerTick` 是角色每 Tick 获得的整数溶解进度。`dissolveSpeedMultiplier` 使用等级、实验室和烧瓶生效后的通用溶解速度倍率。引擎另算首领精华专用加速。

正式服 1.0.1235 的高品质原料按新版原生进度阈值溶解，每升一档的每小时基础精华产量倍率来自溶解节奏。固定投料的精华件数仍由原生单件产量决定。角色属性按输入快照固定，跨越坚定耳环（Steadfast）的整小时速度档位时，需要按不同速度快照分别估算。

结果包括 `seconds`、`workSeconds`、`overheadSeconds`、`batches`、耗材 `materials` 和基础精华 `quantity`、`products`。按角色属性固定、主城仓库有充足的可用原料和储存空间、空包出发、零溶解进度和精华余量估算。默认选择靠近主城仓库的炼金锅，也可用 `task.siteId` 指定。总耗时包含取料、往返和最终入库。其他结果状态见[炼金设计](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.6.0/docs/design.md#炼金溶解)。构建时按[炼金声明](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.6.0/docs/game-file-check.md#炼金声明)映射当前快照。

## 坩埚制钥匙

游戏文件提供坩埚配方时，用 `estimateTaskTime` 估算制钥匙。例如 `task: {jobId: 993, count: 10, tier: 1}` 估算制作十件罕见钥匙。`tier` 为输入碎片和输出钥匙的品质，也决定炼金门槛和精华用量。角色提供 `character.skills.alchemy.level` 和普通工作用的 `speedMultiplier`，后者应排除烧瓶的溶解加速。

坩埚在制作时直接扣除仓库材料并存入成品。物流从主城仓库出发，只走一次去程，由 `movement.strideSpeed` 决定走路耗时，可用 `task.siteId` 指定坩埚。缺少路线时仍返回已知的工作耗时、材料和产物。

## 生活 Boss 投喂

`engine.estimateBossFeedRate({character, task: {bossId, itemId}})` 估算持续投喂一件物品的平均耗时。`itemId` 包含品质编码。使用该投喂技能对应的最终等级、`speedMultiplier` 和 `movement`。`movement.capacity` 是取料时可用于该物品的有效格数。

构建投喂用的游戏文件时，传入当前客户端的符号映射。参照[正式服 1.0.4915 构建示例](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.3.0/docs/game-file-check.md#生活-boss-声明)。

结果含 `feedSecondsPerItem`、`logisticsSecondsPerItem`、`secondsPerItem`、`itemsPerHour`、游戏文件来源和代表路线。纯投喂按完整一件计算，物流按稳定补料循环折算。`secondsPerItemRange` 给出已算出的站位路线的耗时范围。分项缺失时保留可独立计算的结果。公开契约和游戏文件能力见[投喂模型](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.3.0/docs/design.md#生活-boss-投喂)。

适配回放见[1.0.1235 验证记录](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.7.0/docs/game-1.0.1235-verification.md)。

## 开发

测试需要 `tar`。

```sh
npm ci --ignore-scripts
npm test
npm pack --ignore-scripts
```

参见[设计](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.7.0/docs/design.md)、[验证记录](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.6.0/docs/verification.md)和[历史数据来源](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.6.0/tests/fixtures/work-time-baseline/README.md)。

### 原生过程回放

在 work-time 仓库安装开发所需依赖后，把原始游戏 JavaScript 快照作为第一个参数传入。脚本离线运行，根据 SHA-256 选择已核对的原生符号。使用 `--help` 查看各脚本的采样参数。

#### 1.0.1234 和 1.0.1235 钥匙与采集回放

```sh
node scripts/sample-game-1.0.1234-work-time.mjs /path/to/index-BuJfTp4i.js
node scripts/sample-game-1.0.1234-work-time.mjs /path/to/index-BpsmCjz-.js
```

回放记录碎片掉落和品质边界、采集往返及坩埚扣料入库事件。1.0.1235 的结果默认写入 `.test-artifacts/game-1.0.1235-native/work-time.json`。1.0.1234 的结果默认写入 `.test-artifacts/game-1.0.1234-native/trials.json`。

#### 原生采集回放

```sh
node scripts/sample-gathering-work-time.mjs /path/to/game-snapshot.js
node scripts/sample-gathering-work-time.mjs /path/to/game-snapshot.js 48 95,280,447,448,1000,4000 49 .test-artifacts/gathering-drop-native/holdout.json
```

采集回放使用 1.0.1227，按固定种子记录装包、周转和回仓，比较新旧估算。默认结果为 `.test-artifacts/gathering-drop-native/trials.json`。

#### 原生制造回放

```sh
node scripts/sample-crafting-work-time.mjs /path/to/game-snapshot.js
```

制造回放使用 1.0.1227，按指定次数统计领料、制作和回仓事件，与 `estimateTaskTime` 对照。默认结果为 `.test-artifacts/crafting-native/trials.json`。

#### 原生技能首领投喂回放

```sh
node scripts/sample-boss-feed-work-time.mjs /path/to/game-snapshot.js
```

投喂回放使用 1.0.1227 的合成首领阶段和单种补给，分别核对纯投喂与稳定补料的秒/件。默认结果为 `.test-artifacts/boss-feed-native/trials.json`。

#### 原生炼金回放

```sh
node scripts/sample-alchemy-work-time.mjs /path/to/game-snapshot.js
```

炼金回放支持正式服 1.0.1231 和 1.0.1235，核对取料批次、纯溶解耗时、回仓总耗时和入库精华。1.0.1235 的结果默认写入 `.test-artifacts/game-1.0.1235-native/alchemy.json`。1.0.1231 的结果默认写入 `.test-artifacts/alchemy-native/trials.json`。见[炼金验证记录](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.6.0/docs/alchemy-verification.md)。

本包代码采用 [MIT](LICENSE)。游戏资源的权利与来源见 [NOTICE](https://github.com/MaryCLY/deepveinidle-work-time/blob/v0.6.0/NOTICE.md)。
