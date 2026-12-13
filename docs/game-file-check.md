# 游戏文件预处理诊断

游戏文件预处理沿用同步入口 `compileGameFile(source, options)`。在提取声明闭包的过程中逐项检查并返回 `{code, features, diagnostics, source}`；不新增独立检查API、CLI或第二个预处理入口。

- 检查必要声明、可提取依赖及被省略的外部初始化；每个能力独立收集诊断，单项失败不污染其他能力。
- `reduce`／`reduceRight` 分别跟踪累加器、元素和源数组；只有回调始终返回未重绑的原累加器时，才将独立初值视为与源数组分离，其他回调保守保留源别名，通过外部累加器、元素或第四个回调参数修改已选声明时仍报告遗漏初始化。
- 未发生属性改写的对象字面量方法按其函数体分析，普通方法绑定接收者 `this`，嵌套箭头沿用词法 `this`；已改写或未知的方法保留保守写入检查。空 Map／WeakMap 的命中即返回、计算后 set 并返回同一值可作为冷缓存提取；Map 在正整数容量上限处先 clear 的同类路径也适用，外部预填仍报告遗漏初始化。
- 客户端异步启动函数只检查能同步执行的部分，包括首次必经的 `await` 的操作数。条件等待可能被跳过，仍检查后续写入。模块自身等待异步初始化时，继续检查可能在模块就绪前执行的写入。
- 调用方构建脚本逐条打印 `diagnostics`，兼容性诊断不主动阻断生成产物。版本与 SHA 仅作追溯。
- 源码语法、输入参数等错误导致无法预处理时明确抛错，不返回伪造产物。
- 预处理不执行游戏代码，不导入生成模块，不使用合成角色逐配方试跑。实际计算仍按使用分支检查必要能力并明确报错。
- 这些检查不证明未来规则的精度或语义兼容性，也不作版本一致性检查。

验证复用预处理器的声明、依赖、初始化和局部失败测试，并在隔离安装的包中实际验证诊断与可用能力。原始测试记录和冻结数据保持只读。

## 采集掉落声明

保留产物的无材料采矿、钓鱼和伐木需要采集掉落规则。已提取源码可直接使用语义化导出，压缩快照通过 `symbols` 提供对应符号。正式服 1.0.1227 的完整映射见[原生回放共用模块](../scripts/native-replay.mjs)。正式服 1.0.1234 的完整映射见 [README](../README.md#准备游戏文件) 与[原生回放符号表](../scripts/game-1.0.1234-symbols.mjs)。[正式服 1.0.1234 客户端](https://deepveinidle.com/assets/index-BuJfTp4i.js)

碎片使用 `dungeonKeyFragmentId`、`dungeonKeyFragmentChance(baseTicks, baseRarityMultiplier)` 和 `dungeonKeyFragmentRarityMultiplier(baseRarityMultiplier)`。基础刻数继续从 `dungeonKeyBaseTicks(job, xp)` 和 `levelXp(level)` 获取。`workRarityOverflow(over)` 返回普通采集速度溢出在寻宝倍率项上的增量。使用碎片规则的游戏文件在速率超过上限且计算品质时需要此能力。各项声明独立诊断，旧版游戏文件使用原有三种完整钥匙声明。

当原生碎片抽取另传品质表时，映射 `dungeonKeyFragmentRarityThresholds`。表使用与 `rarityThresholds` 相同的四个累计阈值字段。编译器识别到独立表缺少映射或显式映射失败时，报告诊断并将该能力标为 `null`，以免误用普通品质表。只提供声明的 ESM 需导出所用的独立表。运行时只在碎片可能掉落且需要估算占包时读取该表。

## 炼金声明

炼金声明有语义化导出或 `symbols` 显式映射时才尝试提取。正式服 1.0.1231 的 `index-CPPQ2U3-.js` 可使用原生回放脚本中 `workModelSymbols1231` 的完整映射。调用方加载可信原始源码，把该映射传给 `compileGameFile` 的 `symbols` 选项。该资源的 SHA-256 为 `d7df4b5764ea6cde2817d8f9be6e5102036cf9ceb20247654f9bf6528eb09bae`。 [原生回放脚本](../scripts/sample-alchemy-work-time.mjs) [正式服客户端](https://deepveinidle.com/assets/index-CPPQ2U3-.js)

炼金能力包括启用开关 `alchemyFeatures`、规则配置 `alchemyConfig`、动作与精华物品映射 `alchemyJobId`、`alchemyOutputItem`、原料等级与基础进度 `alchemyInputLevel`、`alchemyBaseProgress`，以及 `alchemyYield`、`alchemyBossYield`、`alchemyBossSpeed`。各项沿用独立诊断。新版压缩符号应按对应源码核对。

正式服 1.0.1235 的完整映射见 [1.0.1235 符号表](../scripts/game-1.0.1235-symbols.mjs)。物品查询保留原生的离线默认模式，合法及强化物品按原声明查询，非法 ID 抛错。首次调用按需填充查询缓存，其余外部缓存写入仍按初始化规则审计。 [正式服客户端](https://deepveinidle.com/assets/index-BpsmCjz-.js)

坩埚制钥匙用 `crucibleRecipes` 提供单独的配方表，`crucibleLevelReq(job, tier)` 获取品质门槛，`crucibleEssence(tier)` 获取精华的物品 ID 和数量。`withRarity` 编码输入碎片和输出钥匙的品质。

## 生活 Boss 声明

投喂能力有语义化导出或 `symbols` 显式映射时才尝试提取。以下示例对应正式服 1.0.4915 的 `index-szBaIgSm.js`，SHA-256 为 `7fdb0dbe3a5aa0bda15768e45c55a5f064508b5259e1b6f44c0cb5e271b3272c`。将 `source` 替换为调用方加载的可信源码。部署改变符号后以新源码核对映射。 [正式服客户端](https://deepveinidle.com/assets/index-szBaIgSm.js)

```js
const {code, diagnostics} = compileGameFile(source, {
  sourceVersion: '1.0.4915',
  sourceUrl: 'https://deepveinidle.com/assets/index-szBaIgSm.js',
  symbols: {
    tickMs: 'ue', recipes: 'Ve', upgradeRecipes: 'Un', items: 'li', item: 'Xe',
    recipeInputs: 'ba', recipeOutput: 'du', itemSupportsRarity: 'Nd',
    rarityThresholds: 'Vh', levelSpeedCoefficient: '_le', upgradeBaseTicks: '$B',
    hotRarityMultiplier: 'mA', world: 'P', siteEntrance: 'xs', walkPath: 'ik',
    bonusMinimumUncommon: 'Cb', withRarity: '$o', baseItemId: 're', itemTier: 'eo',
    upgradeMaterials: 'Xp', upgradeResult: '_d',
    bosses: 'ke', bossUnlockLevel: 'Br', bossFeedRecipe: 'Up', bossFeedParts: 'hz',
    bossUsesFarmingSpeed: 'Xue', bossHeartLayout: 'ct', bossKrakenLayout: 'Ra',
    bossColonyLayout: 'rr', bossBlightLayout: 'Xa', bossSiegeLayout: 'sn',
  },
});
```
