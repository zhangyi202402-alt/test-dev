# 极速蜗牛 3D 画面美化 skill 确认（Issue #41）

本步只确认做法，不改游戏画面。结论：**没有单个现成 skill 能同时覆盖人物、建筑、菜单按钮，并同时做到「造型卡通可爱 + 材质光影真实有质感」；选定的是一个可落地的组合做法**——以 Three.js 材质体系（PBR 为主、卡通分阶为辅）为实现层，以风格化美术方向（有限色板、清晰剪影、暖光冷影）为造型/色彩层，以高对比大触控区的 UI 规则为菜单按钮层。组合中每一层都有明确来源、都能用现有程序化几何实现，不需要外部模型管线；这不是拿无关 skill 凑数，而是把三层各自最合适的做法拼成一套统一规则，后续 #43/#44/#45 按本文逐项执行与验收。

基线：`main` 的 `8621496`。现有实现是 Three.js 程序化几何（`game/renderer3d.js` 用球体/胶囊/圆柱/圆锥/方盒拼蜗牛、楼房、树木等，Canvas 生成纹理，`InstancedMesh` 批量布景），没有外部模型加载管线；菜单按钮是 `game/index.html` + `game/styles.css` 的 DOM/CSS。选型必须适配这两点。

## 候选与取舍

| 候选 | 来源 | 覆盖 | 取舍 |
| --- | --- | --- | --- |
| 本地技能库（`muse.skill_search` 查 "Three.js 3D beautification"、"3D game art direction toon shading"、"UI visual design game menu"） | 本机技能目录 | 只有 `image_search`（找参考图）、`smb_product_shots`（商品图修图）、`form_design`（表单）等相邻项 | **不选**：没有直接匹配的 3D 游戏美化 skill；`image_search` 只可辅助找参考图，不能当做法本身 |
| `threejs-materials`（外部 agent skill，多个镜像） | [cloudai-x/threejs-skills 版](https://skilly.sh/skills/cloudai-x--threejs-skills--skills--threejs-materials)、[LobeHub 版](https://lobehub.com/skills/amidvoshakul-opencode-secops-blueprint-threejs-materials) | Three.js 全部材质类型与取舍：`MeshStandardMaterial`/`MeshPhysicalMaterial` 的 PBR（roughness/metalness、clearcoat、transmission）、`MeshToonMaterial` 卡通分阶、性能阶梯（Basic > Lambert > Phong > Standard > Physical） | **选为实现层**：与现有代码同栈（已在用 `MeshStandardMaterial`），人物/建筑可直接套；不全局安装该 skill，只把方法适配进本文 |
| `MeshToonMaterial` 卡通分阶教程 | [sbcode.net Three.js 教程](https://sbcode.net/threejs/meshtoonmaterial/) | `gradientMap` 三/四/五阶分阶、NearestFilter 硬分阶 | **选为辅助**：用于需要明确卡通分阶的扁平色块（招牌、横幅、扁平道具）与分阶核对；不全场使用，避免与 PBR 质感互相打架（见下「材质分工」） |
| `game-graphics`（外部 agent skill） | [SkillsCat](https://skills.cat/skills/ascoding11/ascoding11-github-io/game-graphics) | 游戏画面判断顺序：先定方向（色板+光+造型语言）、大杠杆优先（色彩明度、光、造型、地面天空、接触阴影、表面、屏幕特效）、可读性（眯眼测试、不能只靠颜色区分）、分档不改设计 | **选为流程层**：决定美化顺序与验收方法（先截图看、再改、再截图证明） |
| 小游戏美术方向（色板/造型语言/绘画式光） | [paintridge](https://paintridge.pages.dev/blog/art-direction-small-game-palette-shape-light/) | 有限色板（主色+次色+强调色<10%、每色三档明度）、暖光冷影、圆/方/三角造型语言、大中小层级 | **选为造型/色彩层** |
| 游戏视觉语言（可读性与剪影） | [Chapter 3: Art, Sound, and Feel](https://reader.techforeveryone.app/high-school/game-development-expanded/chapter-3/) | 60/30/10 配色、灰度仍可读、剪影测试、对比层级（玩家/危险最高、背景最低） | **选为可读性规则** |
| `pixel-look`（外部 agent skill） | [SkillMD](https://skillmd.com/skills/kyh/pixel-look) | 2D 像素画美术方向 | **不选**：只适合 2D 像素风，与本游戏 3D 程序化几何不匹配；仅借鉴「先把画面规则写成带数字的清单」这一条，已体现在本文 |
| Three.js 性能（InstancedMesh/LOD/draw call） | [MasterAllArts 性能篇](https://www.masterallarts.com/learn/threejs-from-zero/09-performance-instancing-lod/)、[材质与光影篇](https://www.masterallarts.com/learn/threejs-from-zero/03-materials-light-shadow/) | 同几何同材质合并为一次 draw call、材质复用、默认 `MeshStandardMaterial`、需要 clearcoat/透射才上 `MeshPhysicalMaterial`、一盏主光+半球光优于多盏点光 | **选为性能护栏** |
| WCAG 2.2 对比度与目标尺寸 | [WCAG 2.2 摘要](https://www.irurueta.com/ui-ux/figma/accessible-and-inclusive-design.html) | 正文对比 ≥4.5:1、大字 ≥3:1、控件边界 ≥3:1；目标尺寸 AA ≥24×24px、AAA ≥44×44px | **选为菜单按钮层**（取更严的 44px 作为触控下限） |

选择理由汇总：

- **同栈可落地**：实现层就是现有 Three.js 自带材质类，人物（`createSnailModel`）、建筑（`buildEnvironmentZones` 等）改材质参数与几何比例即可，不引入模型文件、贴图管线或新依赖；菜单按钮是 DOM/CSS，UI 层规则直接套。
- **同时满足两个目标**：「卡通可爱」靠造型层（圆润夸张比例、有限色板、清晰剪影、卡通分阶色块），「真实有质感」靠 PBR 层（roughness/metalness 区分材质、clearcoat 壳面光泽、暖阳+冷影+柔和阴影+ACES 色调映射，现已具备后三者）。单用 Toon 会丢质感，单用写实 PBR 会丢可爱，所以必须组合且分工明确。
- **适合各种年龄**：高明度有限色板、大剪影、按钮大触控区+高对比、不只靠颜色传达状态（形状/文字/位置冗余），儿童与年长玩家都可辨认。
- **不全局安装外部 skill**：外部 skill 只作方法来源，规则沉淀在本文，#43/#44/#45 直接引用，避免外部插件接管全局工作。

## 选定规则

### 造型（卡通可爱）

- 圆润夸张：人物与建筑以圆/胶囊/圆角为主造型语言，关键比例夸张（大头、大壳、大眼睛；楼房矮胖、屋顶醒目）；三角尖角只用于危险/速度语义（警告牌、加速带箭头）。
- 大中小层级：每个物件一个主形体、几个次形体、少量小细节；同类物件重复时变比例/朝向/配色，不整排复制同一尺寸。
- 清晰剪影：物件填成纯黑仍能认出是什么（蜗牛、楼房、树、路灯互不混淆）；近镜头物件加倒角/提高分段数，远景可低多边形。
- 接触感：每个落地物件有接触阴影（真实阴影或贴地软圆），不悬浮、不穿地。

### 材质分工（真实有质感）

- 默认 `MeshStandardMaterial`（PBR）：身体、楼体、地面、路面、树木等，用 `roughness` 区分哑光/半光（皮肤布料高、塑料中、金属低），`metalness` 只给真金属件；Canvas 纹理继续用，但纹理只做细节不做造型。
- `MeshPhysicalMaterial` 只给主角级光泽件：蜗牛壳（clearcoat 清漆层）、护目镜镜片、眼睛高光面、水面；数量受控，因为它是最贵的材质档。
- `MeshToonMaterial` + `gradientMap`（3–4 阶、NearestFilter）只给扁平色块：招牌、横幅、告示牌、扁平道具；同一物件家族只用一套材质系统，不在同一角色身上混 Toon 与 PBR 造成光影不一致。
- 复用材质与几何：同类物件共享材质实例，批量布景继续走 `InstancedMesh`（每实例可单独配色），不为每个物件新建材质。

### 光影

- 一盏暖色主光（太阳）+ 冷色半球/环境填充，暖光冷影：受光面偏暖、阴影面偏蓝紫，不用纯黑阴影；不堆多盏点光。
- 保持 sRGB 输出 + ACES 色调映射，高光滚降不过曝；雾色与天空地平线同色，远景自动变淡、变不饱和。
- 阴影只由主光投射、柔和边缘；低画质档关阴影时保留贴地接触圆，保证落地感不丢。

### 色彩

- 有限色板：主色约 60%（天空/地面）、次色约 30%（建筑/植被/路面）、强调色约 10% 以内（玩家、加速、危险、目标）；每种材料准备阴影/中间/高光三档明度。
- 语义色固定：危险=红、加速/可走=绿、玩家=专属色+号码牌；装饰不得占用语义色；状态区分不能只靠颜色，必须同时有形状/文字/位置差异（兼顾色觉差异）。
- 背景比玩法元素更安静：远景低饱和、低对比；玩家与危险物对比最高。灰度截图里玩家、赛道、危险仍可分辨。

### 菜单与按钮辨认（UI）

- 按钮必须一眼看出能点：实心底+明确边界+按下反馈（下沉/缩放/变色），主按钮与次按钮层级分明；菜单面板与 3D 背景之间有足够明度差，不糊在一起。
- 对比度：正文 ≥4.5:1，大标题 ≥3:1，按钮边界/选中态 ≥3:1（WCAG 2.2 AA）。
- 触控区：所有可点元素 ≥44×44 CSS px（取 WCAG AAA/平台建议的更严值），相邻按钮不重叠；手机 390×844 下主按钮与触控垫拇指可达。
- 风格与 3D 一致：同色板、同圆角语言（圆润胶囊）、同语义色；图标+文字双通道，不只靠图标猜功能。

### 最细腻画面与性能

- 「最细腻」= 现有高画质档（`game/effects3d.js` `QUALITY_TIERS.high`：pixelRatioCap 1.6、阴影 2048、粒子预算 420、雾 300–1250、曝光 1.06）下画面完整呈现上述规则；美化不得要求超过高档的预算。
- 分档只降精度不改设计：中/低档降 pixelRatio、阴影尺寸、粒子数（低档关阴影），但色板、造型、剪影、语义色在各档一致；自动档按现有帧时控制器升降，不新增常驻开销。
- 性能护栏：新增细节优先复用几何/材质与 `InstancedMesh`；`MeshPhysicalMaterial` 与透明材质数量受控；验收时看 `renderer.info.render` 的 draw call 不因美化失控增长，并在中档（pixelRatioCap 1.25、阴影 1024）实测可玩。

## 映射到后续 Issue

| Issue | 范围 | 套用本文哪几节 | 特别注意 |
| --- | --- | --- | --- |
| #43 美化全部人物 | 玩家/AI/联机蜗牛、观众、图标及部件动画姿态 | 造型、材质分工（壳 clearcoat、眼睛高光、身体 PBR）、色彩（每角色专属色+标识冗余）、光影 | 剪影先行；玩家与对手靠颜色+围巾/号码牌双通道区分；姿态动画与新造型一起核对 |
| #44 美化全部建筑 | 五段地面/赛道、楼房、看台、隧道、树木、招牌、远景、天空光照、特效 | 造型、材质分工（楼体/地面 PBR、招牌 Toon 分阶）、色彩（每段主色不同但同色板体系）、光影、性能（InstancedMesh） | 赛道可辨认与危险语义色不被装饰占用；远景安静、近景细腻 |
| #45 美化全部菜单和按钮 | 开始/结算/联机/排行榜/设置面板、HUD、全部按钮与触控垫 | 菜单与按钮辨认、色彩（与 3D 同色板同语义）、造型（圆角胶囊语言） | 对比度与 44px 触控区逐项量；按钮能点性优先于装饰 |

三者都以 #42 的待美化清单（PR #48）逐项勾选防漏项；本 PR 与 PR #48 均可独立合并，#43–#45 在两者合并之后再开工。

## 验收核对方法（#43/#44/#45 通用）

1. 截图证据：本地静态服务+无头浏览器，桌面 1280×800 与手机 390×844 各截关键画面（首页、比赛中、城市段、完赛/面板），与美化前同机位对比；PR 正文嵌入截图并标注验证内容。
2. 剪影/眯眼测试：截图缩小或模糊后，玩家、赛道走向、危险物、主按钮仍可辨认；灰度版仍可分辨玩家与背景。
3. 逐项勾选：对照 #42 清单编号逐项打勾，清单外新增可见元素先补清单；每项有换完截图。
4. 数值核对：按钮触控区 ≥44px、文字对比度达标（量 CSS 值计算）；材质分工符合本文（Physical/Toon 只在允许范围，代码审查核对）。
5. 性能核对：高档画面完整、中档可玩；记录 draw call 与画质档位，不以「测试全绿」代替画面验收；真机手感与观感留待用户确认并如实标注未验证项。

## 本步验证记录

- 本地技能库已查（见候选表第一行）：无直接匹配，故查外部 skill 与教程后组合选定，没有拿无关 skill 凑数。
- 已核对现有代码适配性：`game/renderer3d.js` 已用 `MeshStandardMaterial`+Canvas 纹理+`InstancedMesh`，`game/effects3d.js` 已有三档画质与 ACES/阴影基础，菜单按钮为 DOM/CSS——三层规则均可直接落地，无需外部模型管线。
- 当前游戏画面截图（美化前基线，供 #43–#45 对比）：`docs/screenshots/issue41-home-desktop.jpg`、`issue41-home-mobile.jpg`、`issue41-race-desktop.jpg`、`issue41-race-mobile.jpg`。
- 未验证：美化后实际观感（本步不改画面）、真机性能与手感——留待 #43–#45 实施后由截图与用户试玩确认。
