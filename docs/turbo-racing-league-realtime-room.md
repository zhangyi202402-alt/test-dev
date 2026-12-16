# 《极速蜗牛》实时同局（Issue #8）

本文记录同一房间实时比赛的本地可验证实现。玩法以
[玩法确认记录](turbo-racing-league-gameplay.md) 为准，同局规则以
[同局与排行榜规则](turbo-racing-league-multiplayer-rules.md) 为准。

## 现在能做什么

- 单机模式保留，仍是全屏伪 3D 跟随视角、本地 AI 对手、漂移、加速带和木板桥。
- 房主填昵称创建房间，得到 6 位房间码和可复制的分享链接；朋友打开链接或输入
  房间码，填昵称加入，不注册账号。重名自动加 `-2`、`-3` 后缀。
- 大厅显示房间码、分享链接、玩家、房主和断线状态。只有房主能开始；服务器定下
  3 秒倒计时的结束时刻，开局后拒绝中途加入。
- 同局时远端蜗牛是真人，不跑本地 AI；客户端在服务器更新之间做短时预测和平滑
  插值，并显示昵称。正式名次仍是 Issue #9，所以同局 HUD 只显示人数和进度。
- 刷新、关页或主动退出记为本局退出，中间进度不保留；只能等房主回大厅开下一局。
- 网络或 WebSocket 中断时显示重连提示。恢复凭据只存在当前页面内存里，约 10 秒内
  可回原局，超过后服务器记为退出。

不做正式名次结算（#9）、D1 共同排行榜（#10）或公开发布（#11）。

后续：本局名次结算已在 Issue #9 实现，沿用下面的客户端上报位置信任模型，
见 [本局名次与结算](turbo-racing-league-race-results.md)。本文其余内容是
#8 当时的记录。

## 结构与权威边界

- `game/`：现有游戏加 `multiplayer.js`。前端负责本地蜗牛物理、房间界面、约每
  100 毫秒上报一次进度、倒计时对时和远端插值。
- `worker/room.js`：无 Cloudflare、WebSocket、DOM 依赖的纯房间规则；时间、玩家
  id 和恢复凭据都由调用方注入，因此 CI 的 Python unittest 可调用 Node 直接测。
- `worker/index.js`：Worker 路由和一个房间一个 Durable Object。Durable Object
  用 WebSocket Hibernation、连接附件、持久存储和 alarm 处理倒计时与断线期限。
- `wrangler.jsonc`：静态资源指向 `./game`，声明 `ROOMS` Durable Object binding
  和 SQLite-backed `RaceRoom`。没有真实 account/database id、路由或凭据。

服务器权威校验房间阶段、房主权限、昵称与重名、倒计时开始时间、中途加入、
玩家身份、进度频率、坐标与速度范围、不能倒退，以及按服务器时间和赛道物理上限
计算的最大前进量。快照不广播恢复凭据。

限制也要说清楚：服务器没有重跑每个客户端的完整物理，客户端仍上报自己的位置。
这套校验能拒绝瞬移、超范围、倒退和过快更新，但不能证明每个合法范围内的位置都
来自诚实操作。若以后要防作弊或做正式成绩，需要在 #9 前再决定是否改成服务器
模拟输入；本 Issue 不把客户端任意状态当事实，也不声称已做到完整服务器物理。

技术保护上限不是新玩法规则：房间最多 12 人、昵称最多 12 个字符、进度更新至少
间隔 40 毫秒。房主永久退出时，服务器让最早的仍在局玩家接任，以便能开下一局。

## 本地运行与测试

核心测试不需要账号或网络服务：

```bash
python -m unittest discover -s tests -v
```

本地同局服务使用 Wrangler/Miniflare 模拟 binding，不登录、不部署：

```bash
npx wrangler dev --local --ip 127.0.0.1 --port 8791
```

然后打开终端显示的本地地址。开发时实测版本为 Wrangler 4.174.0；仓库没有提交
`node_modules` 或本地 Wrangler 状态。直接用普通静态服务器打开 `game/` 时只能
单机，建房会明确提示没有同局服务。

## 尚未完成：公网与真机验收

用户尚未提供 Cloudflare 账号，也未确认注册、部署、额度或价格，所以本实现没有
注册、部署或上线，也不能声称一台电脑和一台手机已在公网完成手动验收。本地双
客户端和无头浏览器只能证明协议与界面流程，不能替代朋友所在地的访问速度、
WebSocket 稳定性、真实手机触控和移动网络断线测试。

部署前需要用户确认：是否用自己的 Cloudflare 账号、当时免费/付费额度与价格、
公开地址或域名、以及是否接受上述客户端上报位置的信任模型。凭据不应发到聊天或
写进仓库。

## 官方文档来源（2026-12-16 核对）

- WebSocket Hibernation 示例：<https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/>
- Durable Objects 入门、binding 与声明式 exports：<https://developers.cloudflare.com/durable-objects/get-started/>
- SQLite-backed Durable Object 存储：<https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/>
- Durable Object alarms：<https://developers.cloudflare.com/durable-objects/api/alarms>
- Workers 静态资源：<https://developers.cloudflare.com/workers/static-assets/>
