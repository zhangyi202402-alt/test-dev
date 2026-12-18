# 极速蜗牛第 2–5 关重写：同类游戏关卡设计调研

背景：2026-12-18 用户试玩后明确指出，五关除第一关外「根本不是正常
关卡，太短、难度和障碍也不合理」，要求先在网络上搜索同类游戏看怎么
处理，再重写第 2–5 关（第 1 关保留）。

重写前的实测（模拟试玩者驾驶真实物理，`scripts/simulated_playtest.mjs`，
强提示、每档 4 个种子）：第 2 关平均 9.7 秒、第 3 关 8.8 秒、第 4 关
9.6 秒、第 5 关 20.1 秒。第 3–5 关还是正式赛道的切片（312 / 200 /
689 段），不是为关卡设计的赛道；第 3 关换安全路线还要绕草地避开
一块触发板，属于惩罚式选路。这些就是本次要改掉的问题。

## 调研结论（带出处）

### 单关时长：以分钟计，30 秒只是教学

- Mario Kart 8 在 150cc 下每条赛道平均约 2–3 分钟（3 圈），多人
  约 3–4 分钟，最长赛道 Rainbow Road 约 4.5 公里。
  出处：<https://www.vintageisthenewold.com/faq/how-long-does-a-mario-kart-8-race-last>、
  <https://orbispatches.com/gaming-faq/how-long-is-mario-kart-8>
- Asphalt 9 / Asphalt Legends 官方称早期有约 30 秒的快速赛帮助学习，
  后期变长；多数赛道 1 分钟内可完成被评太短。TouchDrive 让新手保持
  在赛车线上、在分岔点选路线。
  出处：<https://www.gameloft.com/blog/players/new-legend-begun-welcome-asphalt-9>、
  <https://gameovertip.com/asphalt-legends-beginners-guide-tips-tricks/>、
  <https://asphalt-9-legends.en.download.it/>
- Trials Fusion 的简单赛道 1 分钟内可完成，难度分档
  （Beginner/Easy/Medium/Hard/Extreme），早期赛道可全程不松油门，
  之后才需要刹车与慢速控制。
  出处：<http://www.psu.com/a023135/Trials-Fusion-PS4-review?page=2>、
  <https://www.newgamenetwork.com/article/1042/trials-fusion-review/>

启示：卡通赛车单局以分钟计；30 秒量级只适合最初教学。极速蜗牛是
移动端小游戏，单关 45–90 秒已是偏短的取舍，不能再短到十几秒。
本次目标：第 2 关约 45 秒、第 3 关约 52 秒、第 4 关约 59 秒、
第 5 关约 65 秒（模拟实测校准，见 PR 说明），逐关变长。

### 新机制引入节奏：先教、再练、后组合，一次只教一个

- 通用关卡设计方法：introduce（安全引入）→ develop/test（低压
  练习）→ twist（与已知机制组合）→ conclude（综合检验），一次只教
  一个新东西；难度走锯齿曲线（紧张-释放交替、峰值渐高），不要全程
  高压或全程平淡；距离要用时间表达（先测移动速度再定间距）；
  检查点放在难点之前、重生要快；小刺激约每 3 秒、中事件约每 30 秒。
  出处：<https://vrschool.online/courses/rlp-video-game-design-b-playtesting-levels-launch-and-the-capstone/lessons/rlp-video-game-design-b-playte-how-levels-teach-pacing-flow-and-guidance/>、
  <https://techbypixel.com/articles/level-design-2d-games>、
  <https://huanmoovo.github.io/ludo-atlas/en/docs/fundamentals/level-design/>、
  <https://gamedesign.gg/articles/level-design-principles/?utm_source=share&utm_medium=social&utm_campaign=article-share&utm_content=level-design-principles>
- Trials Fusion 检查点密集，撞了按一下回最近检查点；难度曲线被评为
  自然递增，但 Medium 到 Hard 的跳档被批评过陡——避免难度跳档。
  出处：<https://www.trustedreviews.com/reviews/trials-fusion>、
  <https://www.honestgamers.com/12253/xbox-360/trials-fusion/review.html>、
  <https://stevivor.com/reviews/trials-fusion/>
- 极限摩托 2（Trial Xtreme 2）：36+ 关卡、5 个环境，数百障碍
  （坡道、巨轮胎、石块、木板），通关低难度才解锁高难度同系列，
  失败可从最近 checkpoint 重玩；连续障碍要提前观察落点和间距。
  出处：<https://a.9game.cn/topic/2022mtcyxpxbqsmtj/>、
  <https://www.mfunz.com/game/14522.html>、
  <https://www.114shouji.com/game/315998.html>

启示：第 2 关联动门先在安全直道教学、再低压练习、最后与弯道组合；
第 4 关周期桥先用长绿灯教学桥看懂节奏、再正式桥、最后快周期；
第 5 关只组合已学机制。每个难点前放安全点/存档点，失败只回最近
安全点，不重打整关。

### 障碍密度与预警：开局平缓、压力渐进、前方可见

- Hill Climb Racing 无终点距离模式，难度靠地形渐变与燃油罐间距
  拉大：Highway 开头平坦、约 1400 米后才有陡坡，燃油罐间距逐步
  变大（150、330、540、780、1080……米），多数赛道燃油罐每 90 米
  一个。同一赛道每次一致、可学习。
  出处：<https://hillcrmapk.com/hill-climb-racing-distance-tips/>、
  <https://aitoolsforapps.com/hill-climb-racing-upgrades-coins-and-records-274/f/fuel-canister-map-and-range>、
  <https://hillcrmapk.com/hill-climb-racing-highway-stage/>
- Trail Boss BMX：40 条手工 3D 关卡，相对短的赛道配每档 3 个挑战，
  难度分档递增；相机拉后能看清前方提前规划；多条路线与可选近道。
  出处：<https://www.savingcontent.com/2019/08/30/trail-boss-bmx-review/>、
  <https://play.google.com/store/apps/details?id=com.noodlecake.trailboss&hl=en-us&gl=us>

启示：每关开局约 200 段（约 5 秒）平缓热身、没有障碍；门/桥等
中事件间隔约 330 段（约 8–9 秒），事件之间有弯道、坡道、加速带
等小刺激填充，不连续堆叠；每个门/桥/悬崖前 30 段以上有路牌预警，
触发板到门留 22 段（约 0.6 秒以上）换道距离；路线选择是可选风险
（木板桥近道 vs 主路，靠转向选），不是必经惩罚——不再有「绕草地
避开触发板换路线」的设计。

### 失败容错与对手强度

- 失败成本低：Trials 的密集检查点、极限摩托 2 的 checkpoint 重玩
  都说明，难点可以难，但重试要快、只重试难点本身。
- 对手强度分档递增：早期关对手明显弱于玩家（教学不被追赶打断），
  后期逐步接近正式赛道强度，最后一关最强但仍可通关；压力来自
  组合密度和对手，不来自必撞障碍或无解设计。

## 落地规则（本次重写执行标准）

1. 第 2–5 关各自是独立设计的完整赛道（trackSpec），不再是正式
   赛道切片；第 1 关和正式赛道、联机、排行榜、美化样式、画质
   方案不变。
2. 长度梯度：终点段约 1870 / 2216 / 2452 / 2686 段，模拟实测
   时长约 45 / 52 / 59 / 65 秒（45–90 秒量级），逐关变长。
3. 每关结构：热身段（无障碍）→ 新机制教学（低压）→ 练习
   （与弯道/坡道交替）→ 组合/终局 → 冲刺段。紧张与释放交替，
   不全程高压。
4. 障碍预警与间距：门/桥/悬崖前有路牌（提前 30 段以上）；触发板
   在门前 22 段；中事件间隔约 330 段；关门是软护栏（减速+导向），
   桥低位是慢速带，都不卡死、不必撞；悬崖/窄路前有安全点。
5. 岔路是物理选路：木板桥近道（快、掉落风险）对主路发卡弯
   （稳、漂移蓄力），靠转向在岔口选，路牌提前说明；不再绕草地
   避触发板。
6. 安全点每约 450 段一个，难点前必有；失败回最近安全点，
   门/桥状态复位到可读的初始状态。
7. 对手 paceScale 逐关递增（0.98 → 1.00 → 1.02 → 1.06），
   最后一关最强；用模拟试玩验证普通档可通关、名次合理。
8. 验证：模拟试玩（熟练/普通/新手三档、多人种子）记录每关实测
   时长与失败点；无头浏览器实际进入每关截图（桌面+手机）；
   全量测试通过。模拟数据非真人试玩，如实标注。
