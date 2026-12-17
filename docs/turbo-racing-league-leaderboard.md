# 《极速蜗牛》保存成绩与共同排行榜（Issue #10）

本文记录一局结算后成绩怎样保存、共同排行榜怎样读。规则以
[同局与排行榜规则](turbo-racing-league-multiplayer-rules.md) 为准，房间见
[实时同局](turbo-racing-league-realtime-room.md)，名次见
[本局名次与结算](turbo-racing-league-race-results.md)。

## 现在能做什么

- 一局结束后，完赛朋友的成绩由服务器自动保存；结果页写清保存状态：
  正在保存（确认前不算已上榜）、已保存并重新读取确认上榜、保存失败
  尚未上榜，或本局无人完赛没有成绩需要保存。
- 入口页和结果页都能打开共同排行榜，电脑和手机一样：所有朋友同一份，
  按最快完赛用时显示前 20 条，每条有昵称、到毫秒的用时、本局名次和日期。
  换一台设备读的是同一个服务器接口，所以看到同一份榜。
- 保存失败时名次照常显示、绝不显示已上榜，保留「重试保存」按钮；
  排行榜读不到时明确说读不到，不会装成一张空榜。

## 成绩从哪来（前端不决定名次或上榜）

- 成绩只能来自房间 Durable Object 的服务器冻结结算
  （`worker/room.js`），写入 D1 的代码只在 `worker/leaderboard.js`。
  只有带服务器完赛毫秒的完赛者有一条成绩；未完赛和退出没有成绩，
  伪造不出来。客户端不能提交昵称、用时、名次等成绩字段：
  `GET /api/leaderboard` 只读（其他方法 405），重试消息
  `{type:"retry_score_save"}` 只是一个触发，消息里塞什么字段都被忽略，
  且只有本局仍有效的参赛者（已通过房间连接确认身份、还在结算名单里）
  才能触发。
- 开局时服务器给每局生成并持久化一个稳定的 race identity（随机 UUID，
  不发给客户端）；D1 表 `race_scores` 以 `(race_id, player_id)` 为主键，
  重复结算、alarm 重入、自动重试和手动重试都不会重复插入。每次完赛
  是新的一局、新的一条。回大厅开下一局会清空旧 identity。
- 旧版本存下的房间没有这些字段：正在跑或已结算的局按房间码、局号和
  服务器开局时刻生成确定性的 identity（重读不会变），已结算且有人
  完赛的旧局会补一次保存。

## 保存、重试与确认

- 结算先广播名次，保存随后在后台进行，不阻塞房间：自动重试有上限
  （共 3 次、间隔递增），每次写完都从 D1 重新读取本局成绩并逐字段
  核对，全部对上才标为 `saved`。写不进、读不回、读回的不一致，或
  D1 binding 缺失，都按保存失败处理，房间不崩溃，状态标为 `failed`
  并保留「重试保存」。手动重试走同一条保存加重新读取核对的路。
- 保存途中房主回大厅开下一局：成绩仍会写进 D1，但旧状态不会写到新局
  上（identity 必须仍对得上）。短断线回来看到同一份保存状态；房间被
  回收后重建时，未保存完的结算会接着保存。

## 接口与表

- `GET /api/leaderboard` → `{entries:[{nickname, finishMs, rank, date}]}`，
  前 20 条，按 `finishMs` 升序；用时相同时按完赛时刻和内部键定一个
  稳定次序，所有设备一致。`date` 是服务器完赛时刻的 ISO 时间，界面
  显示本地日期。不公开 player id、race identity 或恢复凭据。D1 缺失
  或读失败返回 503 和清楚的中文说明。
- 房间快照带 `scoreSave:{status}`，`status` 为 `saving` / `saved` /
  `failed` / `not_applicable`，不带 identity。
- 表结构在可审查的 `migrations/0001_race_scores.sql`：`race_id`、
  `player_id`、`nickname`、`finish_ms`、`race_rank`、`finished_at`，
  主键 `(race_id, player_id)`，另有榜单排序索引。

## 本地运行与部署交接

D1 binding 名固定为 `DB`。本地方式按 Cloudflare 官方文档
（<https://developers.cloudflare.com/d1/best-practices/local-development/>）：
`wrangler.jsonc` 里 `preview_database_id` 命名本地测试库，仓库里的
`database_id` 只是全零占位。

```bash
npx wrangler d1 migrations apply turbo-racing-league --local
npx wrangler dev --local
```

部署时由协调者执行（本文不部署）：建好 D1 后只在部署配置里注入真实
`database_id`（不提交进公开仓库，也不要提交账号、邮箱、令牌或公开
游戏 URL），跑
`wrangler d1 migrations apply turbo-racing-league --remote` 应用
`migrations/0001_race_scores.sql`，确认 binding 名是 `DB`，再部署
Worker。顺序上先 migration 后 Worker，否则结算会按保存失败处理
（名次不受影响，修好后点「重试保存」即可）。

## 测试与限制

```bash
python -m unittest discover -s tests -v
```

`tests/test_leaderboard.py` 用真实 SQLite 跑 migration 和 D1 形状的
`prepare/bind/run/all`，覆盖保存、读取/前 20/并列次序、重复幂等、
客户端伪造无效、保存失败与 binding 缺失、有限自动重试、手动重试、
保存后重读核对（写丢和不一致都不算上榜）、无人完赛、旧存储房间、
下一局 identity 重置、短断线状态和界面文案。另在本地实跑
Worker + 本地 D1 做多客户端集成和故障注入（见 Issue/PR 报告）。

限制：自动化、本地模拟和无头浏览器都不是真机——两台真实设备同局后
各自看到同一份共同排行榜、真手机上的保存失败重试，仍需手动验收。
服务器也没有重跑完整物理（见 #8/#9 的信任边界）：这里保证的是成绩
只能来自服务器结算且不可由客户端改写，不是完整物理防作弊。
