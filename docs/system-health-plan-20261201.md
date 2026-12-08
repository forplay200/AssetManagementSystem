# System Health 页面（规划，2026-12-01）

> **状态**：第一版已实现并验证（见 [2026-12-01 改动记录](changes-20261201.md) 第 5 节），尚未 commit。

> 范围：管理员功能建议的 ③ 第一版。失败任务统计、卡住的清除任务留到第二版。
> 依据：2026-11-28 AI 服务与 AI worker 停止约 10 小时，侧栏的 “Services operational” 仍显示正常（它只检查数据库、Redis、MinIO），用户上传后一直停在 *Generating AI results…*，没人发现。

## 一、要回答的问题
“为什么用户上传成功了，AI 结果却一直没出来？”——管理员打开页面就能看到：**12 项等待，最久 38 分钟，Worker 心跳已过期 10 小时**。

## 二、现状调查
- 上传后的 AI 分析路径是：**后端直接把任务推进 Redis 队列 `ai_jobs` → AI worker 以 BRPOP 取出处理**。后端**不调用** AI 服务（FastAPI）的 API；AI 服务的 `/health` 只能说明该容器在运行，**不代表上传分析在进行**。
- Worker 主循环在空闲时无限期阻塞，目前没有任何心跳；视频任务的 heartbeat 只代表某个任务的租约，无法判断空闲的 worker 是否在线。
- 大部分队列任务带 `createdAt`，但编辑会话中的 AI 请求与视频任务没有，无法算出等待时间。

## 三、设计

### 3.1 Worker 心跳
- 新模块 `ai-service/worker_heartbeat.py`：worker 启动即开始，每 **15 秒**写入 Redis `ai_worker:heartbeat:{容器名}`：状态（`starting` 载入模型中 / `idle` / `busy`）、启动时间、更新时间；忙碌时附**任务类型与开始时间**。
- 心跳由独立线程写入，使用有超时的独立 Redis 连接；写入失败只记录日志，**不影响 AI 处理**。
- 记录保留 24 小时：worker 停止后，页面仍能显示“最后心跳在 10 小时前”。超过 **60 秒**没更新即视为离线。
- **隐私**：心跳只记任务类型，不记资产 ID、文件名或工作区。

### 3.2 队列等待时间
- 后端 `resourceQuota.enqueue` 统一为每个任务加上 `queuedAt`（重新派发的任务保留原时间）；AI 服务的旧 `/jobs` 入口同样加上。
- 最久等待：读取队列尾端最多 200 项（即最先会被处理的任务），取最早的 `queuedAt`；旧任务退而使用 `createdAt`。

### 3.3 后端 `GET /api/admin/system-health`（仅 System Administrator）
| 项目 | 内容 |
|---|---|
| AI worker | 在线状态（忙碌 / 空闲 / 启动中 / 离线 / 从未回报 / 未知）、最后心跳时间与距今秒数、正在处理的任务类型与已进行时间 |
| AI 队列 | 等待数量、最久等待时间 |
| 核心服务 | 数据库、Redis 队列、文件存储、AI 服务 API（各 3 秒超时） |
| 总结 | `ok` / `warning` / `critical` 与问题清单 |

- **critical**：数据库、Redis、文件存储无响应；worker 离线或从未回报。
- **warning**：worker 启动中；最久等待 ≥ 10 分钟；同一任务处理 ≥ 15 分钟；AI 服务 API 无响应（不影响上传分析，如实说明）。
- 回应只含数量与时间，**不含任何资产信息**。

### 3.4 前端 “System health” 页面（`/admin/health`）
- 侧栏新增 “System health”（只对 System Administrator）。
- 顶部总结：状态标题 + 关键数字一句（例：*12 jobs waiting, oldest 38 min · AI worker: heartbeat expired 10 h ago*）+ 问题说明（例：重启 worker 之前，上传会停在 *Generating AI results…*）。
- 三张卡片：AI worker、AI 队列、核心服务。
- 每 30 秒自动刷新（页面可见时），并可手动刷新。

## 四、验证
1. 正常运行：页面显示 worker 空闲、0 项等待、总结 OK。
2. **重现 11-28**：停止 `ai-worker`，上传一张图片 → 页面显示等待 1 项与等待时间，约 60 秒后心跳过期，总结变 critical 并说明原因；重启 worker → 回到 OK，等待的任务被处理。
3. 停止 `ai-service` → 只出现 warning，并说明不影响上传分析。
4. 非管理员调用 → 403；回应中没有资产 ID。
