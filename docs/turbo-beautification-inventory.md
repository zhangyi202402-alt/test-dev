# 极速蜗牛待美化内容清单（Issue #42）

本清单盘点基线为 `main` 的 `8621496`，逐项列全现有的人物、建筑（含场景构筑物与场景特效）、菜单（含面板、HUD 与提示）和按钮，供后续 #43/#44/#45 等美化 Issue 逐项勾选核对。本步只盘点，不提前美化任何内容。

**旧样子不用保留、可以全换。** 后续美化时每一项的造型、配色、材质、光影都可以整体替换，不需要保留旧外观；唯一要保留的是功能与可读性（例如按钮仍可点、文字仍可读、赛道仍可辨认）。勾选时在「换完」列把 `- [ ]` 改为 `- [x]`，并在对应 PR 里附该项换完后的截图。

分类统计：人物 19 项（P01–P19）、建筑 51 项（B01–B51）、菜单 23 项（M01–M23）、按钮 37 项（U01–U37），合计 130 项。

盘点方法：通读 `game/index.html`、`game/app.js`、`game/renderer3d.js`、`game/track3d.js`、`game/effects3d.js`、`game/race.js`、`game/multiplayer.js`、`game/styles.css`、`game/favicon.svg`，并在本地静态服务上用无头浏览器逐个入口打开核对（首页、刺激设置、排行榜、比赛中、城市段、完赛页，桌面与手机尺寸）。截图见 `docs/screenshots/issue42-*.jpg`。`tests/test_beautification_inventory.py` 会从源码提取按钮标识、菜单 id、场景种类与建模函数名，断言本清单逐项覆盖，防止漏项；新增可见元素时必须先补进本清单。

说明：

- 按钮全部是 `game/index.html` 里的静态 `<button>`，没有 JS 动态生成的按钮；动态生成的是菜单内容（开始/完赛说明卡、玩家列表、本局名次列表、排行榜列表）和 3D 名字标签，已在菜单/人物里逐项列出。
- 同一建模函数生成的同类物件（如五只 AI 蜗牛共用 `createSnailModel`、城市楼房共用一套实例化网格）按「角色/物件种类」逐项列，部件级条目（P10–P19）换完即视为所有共用该部件的角色都换完，但每个角色的配色/标识仍要逐项核对。
- 输入框不是按钮，归在所属菜单项里（M03、M04），美化菜单时一并换。

## 人物（19 项）

| 编号 | 名称 | 类别 | 所在文件/函数 | 当前样子简述 | 换完 |
| --- | --- | --- | --- | --- | --- |
| P01 | 玩家蜗牛「你」 | 人物 | `game/track3d.js` `snailDescriptors`（`kind: "player"`）、`game/renderer3d.js` `createSnailModel` | 金黄圆润大头蜗牛，清漆红壳星星图案+奶白螺旋、蓝色条纹围巾、金边 7 号徽章、腮红微笑大眼睛（#43 已换） | - [x] |
| P02 | AI 对手「小蓝」 | 人物 | `game/race.js` 对手表、`createSnailModel` | 蓝壳波浪图案+`head-accessory` 水滴头饰，蓝虹膜大眼睛（#43 已换） | - [x] |
| P03 | AI 对手「阿紫」 | 人物 | `game/race.js` 对手表、`createSnailModel` | 紫壳月亮图案+蝴蝶结，紫虹膜（#43 已换） | - [x] |
| P04 | AI 对手「橙子」 | 人物 | `game/race.js` 对手表、`createSnailModel` | 橙壳圆点图案+嫩芽头饰（#43 已换） | - [x] |
| P05 | AI 对手「青青」 | 人物 | `game/race.js` 对手表、`createSnailModel` | 青绿壳三叶草图案+叶子头饰（#43 已换） | - [x] |
| P06 | AI 对手「粉粉」 | 人物 | `game/race.js` 对手表、`createSnailModel` | 粉壳爱心图案+爱心蝴蝶结（#43 已换） | - [x] |
| P07 | 联机朋友蜗牛（远程玩家） | 人物 | `snailDescriptors`（`kind: "remote"`）、`createSnailModel`、`syncSnails` | 服务器壳色+派对帽+圆点图案，头顶渐变名字牌（#43 已换） | - [x] |
| P08 | 看台观众（NPC 人群） | 人物 | `game/renderer3d.js` `buildEnvironmentZones`（`spectator-crowd`） | `spectator-crowd` 身体+`spectator-head` 头+`spectator-hair` 头发+`spectator-arm` 举手欢呼，肤色/发色/衣服多色（#43 已换） | - [x] |
| P09 | 网站图标蜗牛 | 人物 | `game/favicon.svg` | 渐变糖果壳+奶白螺旋+双大眼+腮红+蓝围巾的平面 SVG（#43 已换） | - [x] |
| P10 | 蜗牛脚与躯干 | 人物 | `createSnailModel`（`foot`、`torso`） | `snail-foot` 波浪裙边脚+`snail-toe` 脚趾+`snail-torso` 胖躯干+`snail-belly` 奶油肚皮，绒面光泽皮肤（#43 已换） | - [x] |
| P11 | 蜗牛壳与螺旋纹 | 人物 | `createSnailModel`（`shell`、螺旋 `ring`、`stripe`） | `snail-shell` 清漆大圆壳+`shell-rim` 奶白壳边+`shell-spiral` 立体螺旋管+`shell-gem` 中心宝石+`shell-pattern` 每人专属图案（#43 已换） | - [x] |
| P12 | 玩家 7 号圆牌 | 人物 | `createSnailModel`（`disc`，仅玩家） | `number-badge` 凸面奶油圆牌+金边+红圈黑 7（#43 已换） | - [x] |
| P13 | 脖子与头 | 人物 | `createSnailModel`（`neck`、`head`） | `snail-neck` 粗脖子+`snail-head` 大圆头+`snail-muzzle` 口鼻+`snail-smile` 微笑+`snail-blush` 腮红+`snail-nostril` 鼻孔（#43 已换） | - [x] |
| P14 | 眼柄、眼球与瞳孔 | 人物 | `createSnailModel`（`stalk`、`eye`、`pupil`）、`syncSnails` 摆动 | `eye-stalk`/`stalk` 粗眼柄+`snail-eye`/`eye` 大眼白+`iris` 彩虹膜+`pupil` 瞳孔+`eye-highlight` 双高光+`eyelid` 眼皮眨眼（#43 已换） | - [x] |
| P15 | 护目镜与镜带 | 人物 | `createSnailModel`（`lens`、`strap`） | `goggle-frame` 彩色镜框+`goggle-lens` 半透明镜片+`goggle-bridge` 鼻桥+`goggle-strap` 镜带+`strap-stripe` 奶白条纹（#43 已换） | - [x] |
| P16 | 玩家围巾 | 人物 | `createSnailModel`（`scarf`，仅玩家）、`syncSnails` 飘动 | `scarf-wrap` 条纹围脖+`scarf-knot` 围巾结+`scarf` 飘尾+`scarf-stripe` 条纹，随速度拉长摆动（#43 已换） | - [x] |
| P17 | 蜗牛脚下投影圆 | 人物 | `createSnailModel`（`shadow`） | `snail-shadow` 径向渐变柔边椭圆投影（#43 已换） | - [x] |
| P18 | 名字标签牌 | 人物 | `createSnailModel` `setLabel`、`labelTexture` | `name-label` 渐变圆角牌+壳色圆点+小指针+白字，仅联机朋友显示（#43 已换） | - [x] |
| P19 | 蜗牛动画姿态 | 人物 | `syncSnails`、`updateCamera` | 颠簸+挤压拉伸、眨眼、头饰弹跳、眼柄滞后摆动、围巾飘动、转向/漂移/坡道姿态（#43 已核对） | - [x] |

## 建筑（49 项，含场景构筑物与场景特效）

赛道分五段环境（`game/track3d.js` `SCENERY_ZONES`），每段的地面/路肩配色与纹理由 `game/renderer3d.js` `buildTrackMeshes`、`groundTexture`、`grassTexture`、`stoneTexture` 生成；场景物件布局在 `createSceneryPlan`，建模在 `buildEnvironmentZones`、`buildScenery`、`buildGuardrails`、`buildDangerSigns`、`buildBackdrop`、`buildGantry`。

| 编号 | 名称 | 类别 | 所在文件/函数 | 当前样子简述 | 换完 |
| --- | --- | --- | --- | --- | --- |
| B01 | 山地弯道段地面（`mountain`） | 建筑 | `SCENERY_ZONES`、`buildTrackMeshes`（`terrain-mountain`） | 糖果绿草地：修剪条纹+草叶斑点+小野花，暖沙色路肩（#44 已换） | - [x] |
| B02 | 城市街道段地面（`city`） | 建筑 | `SCENERY_ZONES`、`buildTrackMeshes`（`terrain-city`） | 暖米色方砖人行道：圆角砖缝+明暗交替砖面，奶油色路肩（#44 已换） | - [x] |
| B03 | 海岸桥梁段地面（`coast`） | 建筑 | `SCENERY_ZONES`、`buildTrackMeshes`（`terrain-coast`） | 奶油沙滩：波浪涟漪纹+贝壳彩点，暖沙路肩（#44 已换） | - [x] |
| B04 | 沙漠坡地段地面（`desert`） | 建筑 | `SCENERY_ZONES`、`buildTrackMeshes`（`terrain-desert`） | 蜜糖沙地：风纹波浪+小石子彩点，深蜜糖路肩（#44 已换） | - [x] |
| B05 | 隧道与终点看台段地面（`tunnel-festival`） | 建筑 | `SCENERY_ZONES`、`buildTrackMeshes`（`terrain-tunnel-festival`） | 庆典草地：修剪条纹+更密的五彩小花，暖沙路肩（#44 已换） | - [x] |
| B06 | 赛道路面与标线 | 建筑 | `buildTrackMeshes`、`roadTexture` | 暖蓝灰沥青：骨料斑点+轮迹抛光带，珊瑚红/奶油路缘，奶油边线与车道虚线（#44 已换） | - [x] |
| B07 | 窄路悬崖崖面 | 建筑 | `buildTrackMeshes`（`narrow-cliff-face`） | `narrow-cliff-face` 暖色层理石纹崖面，路肩只剩一条唇边（#44 已换） | - [x] |
| B08 | 海岸海水 | 建筑 | `buildTrackMeshes`（`coast-water`） | `coast-water` 清漆物理水面：渐变蓝+波光弧线+两岸泡沫边，缓慢流动（#44 已换） | - [x] |
| B09 | 海岸桥墩 | 建筑 | `buildTrackMeshes`（`bridge-pier`） | `bridge-pier` 奶油锥形桥墩+`bridge-pier-band` 珊瑚色带与柱头盘（#44 已换） | - [x] |
| B10 | 绿色加速带 | 建筑 | `buildTrackMeshes`（`boost-pad`）、`boostTexture` | `boost-pad` 薄荷绿圆角加速带：白边光晕+描边三重箭头，呼吸闪烁（#44 已换） | - [x] |
| B11 | 木板桥近道桥面 | 建筑 | `buildTrackMeshes`、`shortcutGeometry`、`plankTexture` | 暖木板桥面：木纹年轮+圆角板端+钉头，深浅木色交替（#44 已换） | - [x] |
| B12 | 木板桥桥桩 | 建筑 | `buildTrackMeshes`（`postMesh`） | `bridge-post` 木桩+`bridge-post-cap` 珊瑚球帽+`bridge-rope` 下垂绳索栏杆（#44 已换） | - [x] |
| B13 | 起点棋盘线 | 建筑 | `buildTrackMeshes`、`checkerTexture` | `start-line` 倒角棋盘格+绿色边条（#44 已换） | - [x] |
| B14 | 终点棋盘线 | 建筑 | `buildTrackMeshes`、`checkerTexture` | `finish-line` 倒角棋盘格+金色边条，与起点可区分（#44 已换） | - [x] |
| B15 | 起点龙门架「极速蜗牛」（`gantry`） | 建筑 | `buildGantry`、`textTexture` | `gantry-post` 奶油柱+珊瑚环/底座+`gantry-finial` 金球+`gantry-banner` Toon 绿横幅白字+`gantry-bunting` 五彩三角旗（#44 已换） | - [x] |
| B16 | 终点龙门架「终 点」 | 建筑 | `buildGantry`、`textTexture` | 同起点造型，`gantry-banner` 紫色横幅「终 点」+五彩三角旗（#44 已换） | - [x] |
| B17 | 护栏立柱 | 建筑 | `buildGuardrails`（`guardrail-post`） | `guardrail-post` 奶油圆柱立柱+`guardrail-cap` 珊瑚球帽（窄路与隧道段除外）（#44 已换） | - [x] |
| B18 | 护栏横杆 | 建筑 | `buildGuardrails`（`guardrail-rail`） | `guardrail-rail` 珊瑚红/奶油高光横杆，随坡道倾斜（#44 已换） | - [x] |
| B19 | 弯道危险指示牌（`danger-sign`） | 建筑 | `buildDangerSigns`、`createSceneryMarkers` | `danger-sign` Toon 红底白边箭头牌，青绿杆+珊瑚球顶，立在弯道外侧（#44 已换） | - [x] |
| B20 | 窄路悬崖警告牌（`narrow-sign`） | 建筑 | `buildDangerSigns`、`createSceneryMarkers` | `narrow-sign` Toon 红底白边「窄路悬崖」牌，青绿杆+珊瑚球顶（#44 已换） | - [x] |
| B21 | 路边文字告示牌（`sign-board`） | 建筑 | `game/race.js` `decorate`（`sign`）、`buildScenery` | `sign-board` Toon 蜜黄圆角牌+棕字，木杆+珊瑚球顶，文案有 GO!、近道 →、木板桥、安全点、桥边会掉落、窄路悬崖、悬崖弯道、过山车路段、陡坡俯冲、终点（#44 已换） | - [x] |
| B22 | 方向路牌（`signpost`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`signpost-pole`、`signpost-board`） | `signpost-pole` 木杆+`signpost-finial` 珊瑚球顶+`signpost-board` Toon 糖果色「蜗牛赛道 ›」牌（黄/绿/粉/蓝）（#44 已换） | - [x] |
| B23 | 城市楼房楼体与窗户 | 建筑 | `createSceneryPlan`（`building`）、`buildEnvironmentZones`（`building`）、`buildingTexture` | `building` 糖果粉彩楼体：圆角玻璃窗（部分暖光）+花箱+条纹遮阳棚+拱门圆窗，八色轮换、矮胖比例（#44 已换） | - [x] |
| B24 | 楼房屋顶 | 建筑 | `buildEnvironmentZones`（`building-roof`） | `building-roof` 圆润穹顶屋顶（珊瑚/青/紫/蜜糖/粉/蓝）+`roof-finial` 金球+`building-chimney` 陶土烟囱（#44 已换） | - [x] |
| B25 | 观众看台台阶 | 建筑 | `createSceneryPlan`（`spectator-stand`）、`buildEnvironmentZones`（`spectator-stand`） | `spectator-stand` 三层糖果色台阶（奶油/粉/薄荷）+奶油前沿（观众本体见 P08）（#44 已换） | - [x] |
| B26 | 看台顶棚 | 建筑 | `buildEnvironmentZones`（`spectator-roof`） | `spectator-roof` 红白条纹弧形遮阳棚+`stand-pole` 青绿支柱+`stand-bunting` 前沿五彩三角旗（#44 已换） | - [x] |
| B27 | 隧道拱门 | 建筑 | `createSceneryPlan`（`tunnel-arch`）、`buildEnvironmentZones`（`tunnel-arch`） | `tunnel-arch` 暖石拱门+`tunnel-trim` 珊瑚饰环+`tunnel-keystone` 金色拱心石（#44 已换） | - [x] |
| B28 | 隧道侧墙 | 建筑 | `buildEnvironmentZones`（`tunnel-wall`） | `tunnel-wall` 暖石块侧墙+草绿墙顶，留有透光缝（#44 已换） | - [x] |
| B29 | 路灯（`lamp`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`lamp-pole`、`lamp-head`） | `lamp-pole` 青绿灯杆（喇叭底座）+`lamp-head` 暖光球形灯罩+`lamp-cap` 珊瑚灯帽（#44 已换） | - [x] |
| B30 | 松树（`pine`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`pine-trunk`、`pine-canopy`） | `pine-trunk` 根部外扩树干+`pine-canopy` 三层圆润深绿树冠团+`pine-top` 金色顶球（#44 已换） | - [x] |
| B31 | 阔叶树（`tree`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`tree-trunk`、`tree-canopy`）；旧布景 `game/race.js` `decorate` 与 `buildScenery` 也有同名 `tree` | `tree-trunk` 树干+`tree-canopy` 四团叶纹树冠，四分之一为粉色樱花树（#44 已换） | - [x] |
| B32 | 棕榈树（`palm`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`palm-trunk`、`palm-frond`） | `palm-trunk` 环纹倾斜棕干+`palm-frond` 七片下垂叶团+`palm-coconut` 椰子，海岸段（#44 已换） | - [x] |
| B33 | 仙人掌（`cactus`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`cactus`、`cactus-arm`） | `cactus` 光滑条纹绿主干+`cactus-arm` 双臂+`cactus-flower` 粉色顶花，沙漠段（#44 已换） | - [x] |
| B34 | 灌木丛（`bush`） | 建筑 | `game/race.js` `decorate`、`buildScenery` | `bush` 双团叶纹灌木+`bush-flower` 彩色小花点，山地与终点段（#44 已换） | - [x] |
| B35 | 蘑菇（`mushroom`） | 建筑 | `game/race.js` `decorate`、`buildScenery` | `mushroom-stem` 奶油菌柄+`mushroom-cap` 红底白斑圆顶伞盖（#44 已换） | - [x] |
| B36 | 花（`flower`） | 建筑 | `game/race.js` `decorate`、`buildScenery` | `flower-stem` 绿茎+`flower-petals` 粉/紫/白/橙花瓣盘+`flower-center` 金色花心（#44 已换） | - [x] |
| B37 | 花盆（`pot`） | 建筑 | `game/race.js` `decorate`、`buildScenery` | `pot` 陶土花盆+盆沿+`pot-plant` 叶团植物（#44 已换） | - [x] |
| B38 | 花园围栏桩（`post`） | 建筑 | `game/race.js` `decorate`、`buildScenery` | `post` 奶油花园围栏桩+`post-cap` 珊瑚球帽，山地与终点段贴赛道排布（#44 已换） | - [x] |
| B39 | 岩石（`rock`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`rock`）；旧布景 `decorate`/`buildScenery` 也有 `rock` | `rock` 暖灰低多边形岩石，四种灰调轮换、压扁比例（#44 已换） | - [x] |
| B40 | 远山与雪顶（`mountain`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`mountain`、`mountain-snow`） | `mountain` 渐变蓝绿圆润山体+`mountain-snow` 白色雪顶（#44 已换） | - [x] |
| B41 | 沙丘（`dune`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`dune`） | `dune` 渐变蜜糖沙丘，光滑压扁球体，沙漠段（#44 已换） | - [x] |
| B42 | 海上浮标（`buoy`） | 建筑 | `createSceneryPlan`、`buildEnvironmentZones`（`buoy`） | `buoy` 红白条纹浮标+`buoy-top` 金色顶球，海岸段水面（#44 已换） | - [x] |
| B43 | 远景群山 | 建筑 | `buildBackdrop`（`hills`） | `backdrop-hills` 一圈渐变雾蓝绿远山，带淡紫/淡蓝雾色变化（#44 已换） | - [x] |
| B44 | 云朵 | 建筑 | `buildBackdrop`（`puffs`） | `cloud-puffs` 蓬松五团云朵（暖白微光）+`backdrop-balloon` 三只条纹庆典热气球（#44 已换） | - [x] |
| B45 | 天空与太阳 | 建筑 | `game/effects3d.js` `buildSky`（`sky-dome`）、`createEffects` | `sky-dome` 糖果天蓝渐变：深蓝天顶→浅蓝→暖奶油地平线，太阳圆盘+双层光晕，雾色与地平线协调（#44 已换） | - [x] |
| B46 | 光照与阴影 | 建筑 | `createRenderer`（半球光、方向光、阴影、色调映射） | 暖金阳光+冷蓝天空填充+暖棕地面反弹（暖光冷影），柔和阴影带 bias 防痤疮，随画质档位开关（#44 已换） | - [x] |
| B47 | 漂移烟与草地尘 | 建筑 | `game/effects3d.js` `createEffects`（`spawnSmoke`、`softDotTexture`） | 多瓣蓬松烟雾精灵：漂移暖白烟/草地沙尘，柔边大粒子（#44 已换） | - [x] |
| B48 | 加速火花 | 建筑 | `createEffects`（`spawnSpark`） | 四角星光加速火花：薄荷绿与金色交替，加速时向后喷（#44 已换） | - [x] |
| B49 | 高速速度线 | 建筑 | `createEffects`（`updateSpeedLines`） | 高速速度线：加色混合、线头薄荷白线尾渐隐，高速时出现（#44 已换） | - [x] |
| B50 | 联动分流门（#52/#54–#57） | 建筑 | `buildLinkedGates`（`linked-gates`、`linked-gate-post`、`linked-gate-banner`、`linked-gate-sign`、`linked-gate-plate`） | 同色双门+触发板：开门绿箭头升起、关门红叉落下，与美化版糖果材质同套（#58 集成新增） | - [x] |
| B51 | 周期升降桥（#53/#56/#57） | 建筑 | `buildPeriodicBridges`（`periodic-bridges`、`periodic-bridge-deck`、`periodic-bridge-slab`、`periodic-bridge-sand`、`periodic-bridge-rail`、`periodic-bridge-post`、`periodic-bridge-banner`、`periodic-bridge-sign`、`periodic-bridge-signal`） | 升降桥面+沙色慢速带+红黄绿信号灯，与美化版建筑同套（#58 集成新增） | - [x] |

## 菜单（23 项，含面板、HUD 与提示）

菜单结构在 `game/index.html`，样式在 `game/styles.css`，动态内容由 `game/app.js` 的 `syncOverlay`、`drawHud`、`drawDanger` 和 `game/multiplayer.js` 的 `renderRoom`、`renderResults`、`openLeaderboard` 生成。画布本身是 `#game`（3D 画面）与 `#hud`（2D 叠加层），触控区容器是 `#controls`（按钮见 U01–U03）。

| 编号 | 名称 | 类别 | 所在文件/函数 | 当前样子简述 | 换完 |
| --- | --- | --- | --- | --- | --- |
| M01 | 开始页说明卡 | 菜单 | `#overlay`、`#overlay-card`、`syncOverlay`（ready 态） | 奶油纸面大圆角卡+顶部糖果条纹+可可描边，珊瑚渐变大标题、绿色胶囊小标题、白纸按键胶囊（#45 已换） | - [x] |
| M02 | 单机完赛结算卡 | 菜单 | `#overlay`、`#overlay-card`、`syncOverlay`（finished 态） | 同款奶油结算卡，名次大标题+黄色胶囊用时牌+统计胶囊（#45 已换） | - [x] |
| M03 | 联机入口面板 | 菜单 | `#multiplayer-panel`、`#room-entry`、`#nickname`、`#room-code`、`#room-message` | 奶油面板+波浪下划线标题，凹陷白纸输入框（52px 高）、绿色立体创建/加入钮、黄色排行榜钮（#45 已换） | - [x] |
| M04 | 房间大厅面板 | 菜单 | `#room-lobby`、`#lobby-code`、`#share-link`、`#player-list`、`#lobby-status`、`renderRoom` | 奶油大厅面板，黄色房间码牌、白纸玩家胶囊（离线虚线变淡）、绿色房主开始钮+粉色离开钮（#45 已换） | - [x] |
| M05 | 比赛中的房间条 | 菜单 | `#room-bar`、`#room-bar-text` | 奶油胶囊房间条+可可描边，条内按钮 ≥44px 立体小胶囊（#45 已换） | - [x] |
| M06 | 本局名次面板 | 菜单 | `#race-results`、`#results-title`、`#results-meta`、`#results-summary`、`#results-list`、`#score-save-status`、`#results-status`、`renderResults` | 奶油名次面板，白纸名次行+黄色名次牌，自己一行绿底粗边高亮（#45 已换） | - [x] |
| M07 | 共同排行榜面板 | 菜单 | `#leaderboard-panel`、`#leaderboard-title`、`#leaderboard-status`、`#leaderboard-list`、`openLeaderboard` | 奶油排行榜面板，白纸成绩行+黄色条次牌（#45 已换） | - [x] |
| M08 | 刺激设置面板 | 菜单 | `#thrill-panel`、`#thrill-title`、`#thrill-summary`、`syncThrillUi` | 奶油刺激设置面板，三档白纸钮、选中绿填+✓+粗边，绿色虚线说明框（#45 已换） | - [x] |
| M09 | WebGL 失败提示面板 | 菜单 | `#webgl-fallback`、`showWebglFallback` | 奶油警告面板+糖果条纹+⚠ 标题（#45 已换） | - [x] |
| M10 | HUD 进度条 | 菜单 | `game/app.js` `drawHud` | 深绿奶油边胶囊轨道，绿渐变进度、棋盘格终点旗+「终点」、红「你」圆点、对手彩点白边（#45 已换） | - [x] |
| M11 | HUD 名次框与最近对手提示 | 菜单 | `drawHud` | 深绿奶油边圆角名次框「🏁 名次」，下方同款最近对手胶囊（#45 已换） | - [x] |
| M12 | HUD 计时框 | 菜单 | `drawHud` | 深绿奶油边计时框，白字大用时（#45 已换） | - [x] |
| M13 | HUD 速度框 | 菜单 | `drawHud` | 深绿奶油边速度框「速度 km/h」，加速变绿（#45 已换） | - [x] |
| M14 | HUD 中央提示字 | 菜单 | `drawHud` | 奶油胶囊提示牌，语义色描边+深色字（危险红/草地棕/加速绿），不只靠颜色（#45 已换） | - [x] |
| M15 | HUD 漂移蓄力条 | 菜单 | `drawHud` | 深绿面板内「漂移蓄力」标签+刻度蓄力条，蓄满变绿并写「满了，松开冲刺！」（#45 已换） | - [x] |
| M16 | HUD 紧张音效指示 | 菜单 | `drawHud` | 深绿奶油边面板，文字+绿/黄/红强度条（#45 已换） | - [x] |
| M17 | 倒计时灯与数字 | 菜单 | `drawHud`（countdown 态） | 深绿胶囊灯座三圆灯（奶油圈+高光），中央奶油圆牌数字/绿色 GO! 圆牌（#45 已换） | - [x] |
| M18 | 危险警告叠加层 | 菜单 | `drawDanger` | 红色暗角+侧边辉光，三角感叹号双描边（奶油外圈+深红内圈）（#45 已换） | - [x] |
| M19 | 底部操作提示条 | 菜单 | `#hint`、`syncOverlay` | 奶油胶囊操作提示条+可可描边（#45 已换） | - [x] |
| M20 | 比赛通知条 | 菜单 | `#race-notice`、`updateNotice` | 浅绿胶囊通知条+深绿描边立体底边（#45 已换） | - [x] |
| M21 | 连接状态横幅 | 菜单 | `#connection-banner`、`showBanner` | 奶黄横幅+棕色粗描边立体底边（#45 已换） | - [x] |
| M22 | 屏幕阅读器状态文本 | 菜单 | `#race-status`（`.sr-only`） | 视觉不可见实时状态文本，文案与可见状态一致（#45 已核对，无外观） | - [x] |
| M23 | 慢帧画质提示 | 菜单 | `#quality-prompt`、`#quality-prompt-title`、`#quality-prompt-text` | 奶油纸面底部提示卡+可可描边，问继续最细腻还是切流畅（#46 方案 1 新增，同款糖果样式） | - [x] |

## 按钮（37 项）

全部为 `game/index.html` 静态按钮，样式在 `game/styles.css`（糖果立体胶囊钮：主按钮绿渐变+深绿底边、次按钮 `.quiet` 奶油纸面+可可描边、触控垫奶油圆盘、刺激档位选中绿填+✓+粗边；全部图标+文字、≥44px）。没有 JS 动态生成的按钮。

| 编号 | 名称 | 类别 | 所在文件/函数 | 当前样子简述 | 换完 |
| --- | --- | --- | --- | --- | --- |
| U01 | 左转触控垫（`data-control="left"`） | 按钮 | `game/index.html` `#controls`、`.pad-left` | 88px 奶油圆盘「◀ 左转」，按下变绿下沉缩小（#45 已换） | - [x] |
| U02 | 右转触控垫（`data-control="right"`） | 按钮 | `#controls`、`.pad-right` | 88px 奶油圆盘「▶ 右转」，按下变绿下沉缩小（#45 已换） | - [x] |
| U03 | 漂移触控垫（`data-control="drift"`） | 按钮 | `#controls`、`.pad-drift` | 80px 黄色圆盘「↷ 漂移」，按下变橙下沉（#45 已换） | - [x] |
| U04 | 刺激设置入口（`#thrill-button`） | 按钮 | `game/index.html`、`game/app.js` | 奶油胶囊「⚙ 刺激设置」可可描边立体钮（#45 已换） | - [x] |
| U05 | 画面刺激「强」（`data-thrill-visual="strong"`） | 按钮 | `#thrill-panel`、`.thrill-choices` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U06 | 画面刺激「弱」（`data-thrill-visual="weak"`） | 按钮 | `#thrill-panel`、`.thrill-choices` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U07 | 画面刺激「关」（`data-thrill-visual="off"`） | 按钮 | `#thrill-panel`、`.thrill-choices` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U08 | 声音刺激「强」（`data-thrill-audio="strong"`） | 按钮 | `#thrill-panel`、`.thrill-choices` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U09 | 声音刺激「弱」（`data-thrill-audio="weak"`） | 按钮 | `#thrill-panel`、`.thrill-choices` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U10 | 声音刺激「关」（`data-thrill-audio="off"`） | 按钮 | `#thrill-panel`、`.thrill-choices` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U11 | 刺激设置「完成」（`#thrill-close`） | 按钮 | `#thrill-panel` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U12 | 单机开始（`#start-button`） | 按钮 | `#overlay`、`.actions` | 大号绿色立体胶囊「▶ 单机开始」，全页最醒目（#45 已换） | - [x] |
| U13 | 重新开始（`#restart-button`） | 按钮 | `#overlay`、`.actions` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U14 | 创建房间（`#create-room`） | 按钮 | `#room-entry` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U15 | 加入房间（`#join-room`） | 按钮 | `#room-entry` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U16 | 打开排行榜（`#open-leaderboard`） | 按钮 | `#room-entry` | 黄色立体胶囊「★ 共同排行榜 · 最快 20 条」（#45 已换） | - [x] |
| U17 | 复制分享链接（`#copy-link`） | 按钮 | `#room-lobby` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U18 | 房主开始（`#start-room`） | 按钮 | `#room-lobby` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U19 | 离开大厅（`#leave-room`） | 按钮 | `#room-lobby` | 粉色纸面「← 离开」次按钮（#45 已换） | - [x] |
| U20 | 回大厅开下一局（`#next-race`） | 按钮 | `#room-bar` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U21 | 退出本局（`#leave-race`） | 按钮 | `#room-bar` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U22 | 重试保存（`#retry-score-save`） | 按钮 | `#race-results` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U23 | 名次页看排行榜（`#results-leaderboard`） | 按钮 | `#race-results` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U24 | 名次页回大厅（`#results-next`） | 按钮 | `#race-results` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U25 | 名次页离开房间（`#results-leave`） | 按钮 | `#race-results` | 粉色纸面「← 离开房间」次按钮（#45 已换） | - [x] |
| U26 | 排行榜重新读取（`#leaderboard-refresh`） | 按钮 | `#leaderboard-panel` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U27 | 排行榜关闭（`#leaderboard-close`） | 按钮 | `#leaderboard-panel` | 糖果立体胶囊钮（图标+文字、悬停抬起/按下下沉/焦点蓝圈/禁用虚线斜纹，≥44px）（#45 已换） | - [x] |
| U28 | 设置最细腻（`data-quality-choice="finest"`） | 按钮 | `#thrill-panel` | 白纸档位钮，选中绿填+✓+粗边（#46 新增） | - [x] |
| U29 | 设置流畅（`data-quality-choice="smooth"`） | 按钮 | `#thrill-panel` | 白纸档位钮，选中绿填+✓+粗边（#46 新增） | - [x] |
| U30 | 继续最细腻（`#quality-keep`） | 按钮 | `#quality-prompt` | 绿色糖果立体胶囊钮 ≥52px（#46 新增） | - [x] |
| U31 | 切流畅模式（`#quality-smooth`） | 按钮 | `#quality-prompt` | 奶油纸面次按钮 ≥52px（#46 新增） | - [x] |
| U32 | 进入下一关（`#next-level-button`） | 按钮 | `#overlay .actions` | 糖果胶囊主按钮，通关后出现（#58 集成新增） | - [x] |
| U33 | 第1关 · 山地热身（`#level1-button`） | 按钮 | `.level-actions` | 糖果胶囊按钮，未解锁禁用并写明解锁条件（#58 集成新增） | - [x] |
| U34 | 第2关 · 城市联动门（`#level2-button`） | 按钮 | `.level-actions` | 糖果胶囊按钮，未解锁禁用并写明解锁条件（#58 集成新增） | - [x] |
| U35 | 第3关 · 岔路选择（`#level3-button`） | 按钮 | `.level-actions` | 糖果胶囊按钮，未解锁禁用并写明解锁条件（#58 集成新增） | - [x] |
| U36 | 第4关 · 周期变化（`#level4-button`） | 按钮 | `.level-actions` | 糖果胶囊按钮，未解锁禁用并写明解锁条件（#58 集成新增） | - [x] |
| U37 | 第5关 · 三段综合（`#level5-button`） | 按钮 | `.level-actions` | 糖果胶囊按钮，未解锁禁用并写明解锁条件（#58 集成新增） | - [x] |

## 核对记录（#42 盘点时）

- 桌面 1280×800 与手机 390×844 打开首页：开始页说明卡（M01）、联机入口（M03）、单机开始（U12）、创建/加入房间（U14/U15）、打开排行榜（U16）、刺激设置入口（U04）可见；手机尺寸另见触控垫（U01–U03）。截图 `issue42-home-desktop.jpg`、`issue42-home-mobile.jpg`。
- 点击刺激设置入口打开面板（M08、U05–U11），桌面与手机各一张：`issue42-thrill-desktop.jpg`、`issue42-thrill-mobile.jpg`。
- 排行榜面板（M07、U26/U27）本地静态预览打开核对（榜单数据需 Worker，截图里状态行为预览说明）：`issue42-leaderboard-desktop.jpg`。
- 比赛中画面（demo 定位）核对玩家/对手蜗牛、赛道、护栏、路边布景与 HUD（M10–M16）：`issue42-race-desktop.jpg`、`issue42-race-mobile.jpg`；城市段核对楼房与路灯（B23/B24/B29）：`issue42-city-desktop.jpg`。
- 完赛页核对结算卡（M02）与重新开始（U13）：`issue42-finish-desktop.jpg`。
- 未在本地静态预览里实际进入的：真实联机大厅/名次/房间条（M04–M06、U17–U25，需 Worker 房间服务）、WebGL 失败面板（M09，需禁用 WebGL）、倒计时与危险叠加的动态瞬间（M17/M18）。这些按源码逐项列入，整合美化时需在联机环境再复核一次。

- #43 人物美化：P01–P19 已全部换完并勾选，截图见 `docs/screenshots/issue43-*.jpg`（玩家近景、对手同框、看台观众、比赛中跟随视角，桌面与手机）。建筑/菜单/按钮未动，仍待 #44/#45 等后续 Issue。

- #44 建筑美化：B01–B49 已全部换完并勾选，截图见 `docs/screenshots/issue44-*.jpg`（五段场景、城市楼房、看台、隧道，桌面与手机）。

- #45 菜单和按钮美化：M01–M22、U01–U27 已全部换完并勾选，截图见 `docs/screenshots/issue45-*.jpg`（首页、刺激设置、排行榜、大厅/名次示例数据、完赛、比赛中 HUD 与触控垫、倒计时、断线横幅、WebGL 失败，桌面与手机）。统一奶油纸面面板+可可描边+糖果条纹，按钮为立体糖果胶囊（悬停抬起、按下下沉、焦点蓝圈、禁用虚线斜纹、选中带✓），正文对比 ≥4.5:1、触控区 ≥44px（量测见 PR）。真实联机面板与真机触控待用户验收。

- #46 集成检查：#43/#44/#45 合并后清单全勾；用户 2026-12-18 确认画质方案 1（锁定最细腻+慢帧弹提示），新增 M23、U28–U31 并同款样式勾选，清单 122/122。核对记录见 `docs/turbo-finest-visual-check.md`，截图见 `docs/screenshots/issue46-*.jpg`。真机核对未做。

- #58 五关集成：新增 B50 联动分流门、B51 周期升降桥、U32–U37 五关按钮，沿用美化版造型材质与按钮样式并勾选，清单 130/130。
