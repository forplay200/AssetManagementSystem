# 视频扩展交接：WebM、3 分钟与 100 MiB

日期：2026-11-06（Asia/Kuala_Lumpur）

状态：**供其他 Agent 实施的规划文档。本次只整理方案，未执行功能修改。**

本文将本轮讨论的建议整理为具体实施目标：在已有 MP4 视频功能上增加 WebM，将最长时间由 60 秒提高至 180 秒，将视频文件上限由 50 MiB 提高至 100 MiB，并将抽帧上限由 30 帧提高至 45 帧。实施以现有视频管线为基础，不重新开发一套视频系统。

相关文件：

- [现有视频功能与验收记录](video-assets.md)
- [首版视频实施交接](video-asset-implementation-handoff.md)
- [视频范围与报告影响](video-asset-support-scope-plan.md)

## 1. 本轮目标配置

| 项目 | 扩展后目标 |
| --- | --- |
| MP4 | H.264；无音轨或 AAC-LC 音轨，沿用现有 profile、像素格式和 level 校验 |
| WebM | VP8 或 VP9；无音轨或 Opus / Vorbis 音轨 |
| WebM 视频范围 | 首轮限定 8-bit、4:2:0；VP9 profile 0；不开放 AV1、10-bit/HDR 或透明视频 |
| 媒体轨道 | 一条视频轨、零或一条音轨，最多双声道；沿用不支持额外媒体轨道的规则 |
| 视频时长 | `0 < durationSeconds ≤ 180` |
| 视频文件大小 | `0 < size ≤ 104857600` bytes，即 100 MiB |
| 编码尺寸 | 长边 ≤ 1920，短边 ≤ 1080；横竖屏均可 |
| 帧率 | 沿用 ≤ 60 fps 校验，不将平均/报告帧率称为 VFR 峰值保证 |
| 抽帧上限 | 45 帧，均匀覆盖全片，保留实际解码时间点 |
| 候选数 | 仍最多 10 个 |
| 长期保存的证据图 | 仍每候选最多 2 张、每任务最多 10 张并去重 |
| AI 音轨处理 | 不增加；声音仅用于正常播放 |
| 播放方式 | 本轮保留鉴权 Blob 预览，补充大文件加载与取消处理 |

文件大小与时长限制必须同时满足：3 分钟并不代表任何码率的视频都能上传。前端说明统一使用 MiB，避免把 100 MiB 与 100,000,000 bytes 混用。

WebM 的编码组合依据：[MDN WebM 容器说明](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Containers#webm)。上述 3 分钟、100 MiB、45 帧是本项目的工程范围选择，不是格式标准或实测性能结论。

## 2. 选择 3 分钟的理由

平台面向游戏开发中的短视频资产，如 gameplay demonstrations、animation previews 和 reference clips。3 分钟比原有 1 分钟提供更多展示空间，同时保持短片管理范围。

当前播放会在取得完整文件后开始，放大文件上限会增加首次等待和浏览器内存使用。当前抽帧还会对每个目标时间点重新从开头解码，因此放宽时长必须同时处理重复解码。

5 分钟可作为后续扩展；10 分钟以上不属于本轮目标。本轮不引入自动转码、完整视频理解、音轨 AI、流媒体服务器或游戏引擎集成。

## 3. 代码核对结果与修改入口

以下为 2026-11-06 读取结果；实施前复核最新代码，尤其保护已有治理、版本与权限修改。

| 文件 | 当前限制/行为 | 必需修改 |
| --- | --- | --- |
| `backend/src/utils/videoMetadata.js` | 50 MiB、60 秒；检查 MP4 ftyp/brand、H.264/AAC；container 固定 mp4 | 按真实容器分流 MP4/WebM 校验，扩大视频限制 |
| `backend/src/middleware/modelUpload.js` | 主文件及 multer 单文件上限 50 MiB，整个上传文件集合上限 100 MiB | 支持 100 MiB 视频，保留其他资产和模型附件上限 |
| `backend/src/utils/modelPackage.js` | allowlist 只有 mp4；只给 mp4 probe；主文件统一限 50 MiB | 接入 webm，规范化真实 MIME，采用视频专属大小规则 |
| `backend/src/services/assetAiJobs.js` | `isVideo` 仅识别 video/mp4；job 快照最多 30 帧；回调拒绝超过 30 帧；300 秒任务期限 | 扩展类型判定、任务采样快照、结果验证与一致的期限策略 |
| `backend/src/controllers/assetsController.js` / `videoJobsController.js` | 视频路径涉及入队、版本、回写、证据、删除与权限 | 检查每个入口是否经过共同视频类型判断，保持治理约束 |
| `backend/src/utils/clipVocabulary.js` / `searchQuery.js` | 视频识别与 MIME 筛选需覆盖新类型 | WebM 使用 image 词库域；Videos 筛选加入 video/webm |
| `ai-service/worker.py` / `main.py` | 需防止新类型进入旧的无 jobId 路径；worker 有 MP4 专属判断 | WebM 必须使用既有持久视频任务，不绕过租约和来源检查 |
| `ai-service/video_processing.py` | 50 MiB、60 秒、30 帧；源文件名 source.mp4；复核仅接受 H.264；逐帧从头解码 | 两种容器/编码验证、扩大上限、读取采样快照、优化解码 |
| `ai-service/video_decoder.py` | 解码子进程 CPU 45 秒、单文件输出 4 MiB 等限制 | 与新抽帧方式一起评估，保持有界资源 |
| `frontend/src/pages/UploadPage.jsx` | accept、大小判断、说明只覆盖旧范围 | 支持 WebM，按视频/其他资产分别显示和校验 |
| `frontend/src/components/versions/VersionHistory.jsx` | accept、50 MiB、MP4 正则和 MIME 分支 | WebM 新版本上传及历史预览，独立于下载权限 |
| `frontend/src/components/assets/AssetPreview.jsx` | 只将 video/mp4 识别为视频 | 识别 video/webm，复用 VideoPreview |
| `frontend/src/components/assets/VideoPreview.jsx` | 鉴权 Blob 播放 | 验证 100 MiB 加载、取消、切换与对象 URL 释放 |
| 视频 metadata / suggestions、列表图标/缩略图及详情分支 | 可能含 MIME 或扩展名判断 | 一并搜索 mp4、video/mp4、旧提示与硬编码 |
| Swagger、配置说明、视频文档和测试 | 旧支持矩阵与旧边界 | 实现完成后同步更新，保留旧验收的历史性质 |

禁止全仓库直接替换 `60`、`30`、`50`、`300`。这些数字还用于租约、网络超时、非视频文件和其他业务规则。

## 4. 格式与上传校验

### 4.1 区分容器与编码

- `.mp4` 和 `.webm` 只是候选类型，必须验证文件内容。客户端 MIME 不作为可信判断依据。
- MP4 保留现有 ftyp/brand 与 H.264/AAC-LC 规则。
- WebM 应验证 EBML 的 DocType 为 `webm`，同时检查 ffprobe 媒体流。不要因为 ffprobe 返回 `matroska,webm` 就接受普通 MKV 改名文件；两者共享解复用器。
- EBML 头读取/解析设置体积上限，不能简单按固定字节位置猜测 DocType，不能无界扫描整个文件。
- MP4 和 WebM 的 profile 校验分开；VP8 不套用 H.264 level 要求，VP9 profile 0 不套用 H.264 profile 名单。
- 缺少可选的旋转/SAR 信息时按容器语义规范化，明确非法信息与缺失信息的区别。正常 WebM 不应仅因缺少 MP4 特有字段而被误拒绝。
- 时长必须有效且有限。部分浏览器录制 WebM 可能缺少容器 duration；本轮默认明确拒绝并提示重新导出，不把未知时长当 0，也不通过无限解码推算时长。
- 拒绝超过上限、额外轨道、损坏头、加密/不支持编码、透明或高位深输入；在当前工具可识别范围内检查，而不是宣称阻止所有异常文件。
- 服务器规范化 MIME 为 `video/mp4` 或 `video/webm`，metadata 中记录实际 container/videoCodec/audioCodec，不能继续固定写 mp4。

示例错误提示：`This WebM uses an unsupported video codec. Use VP8 or 8-bit VP9 with Opus/Vorbis audio, or no audio.`

### 4.2 大小限制必须分层一致

- 视频允许 100 MiB；非视频主文件继续 50 MiB。模型 materials、textures 和完整 package 沿用当前额度。
- Multipart 层允许候选视频接收至 100 MiB，但必须在持久化前按实际内容执行最终类型及大小检查。改后缀不能让 80 MiB 的普通文件绕过非视频上限。
- 如 parser 全局上限放宽为 100 MiB，流式计数和最终校验仍需分别保护材料、纹理及其他主文件。
- 视频仍只上传一个主文件，禁止用附件扩大容量；保持临时目录清理和写入失败补偿。
- 总请求限制区分文件字节和 multipart 开销。现有文件集合 100 MiB 上限可以容纳单个恰好 100 MiB 视频；反向代理 HTTP body 上限需额外容纳表单边界和字段。
- 新上传和版本替换共用相同规则。非法替换不得改变当前文件、版本记录或既有分析结果。
- 前端两处上传入口、Backend、Worker 下载上限、部署代理和用户说明必须同步。

## 5. 抽帧策略与处理效率

### 5.1 新任务采样配置

保留短片原有约 2 秒采样粒度，仅将上限改为 45：

```text
D = durationSeconds
N = min(45, max(1, ceil(D / 2)))
t_i = (i + 0.5) × D / N, i = 0 ... N-1
```

例如：60 秒取 30 个目标点，90 秒取 45 个目标点，180 秒仍取 45 个目标点，间隔约 4 秒。这里的 4 秒是最长视频的均匀采样间隔，不是所有视频固定每 4 秒采样。

- 新任务保存明确的策略版本（例如 midpoint-v2）、intervalSeconds=2、maxFrames=45。
- Worker 必须按任务不可变 input 执行，不能只读全局最新常量。旧任务保持 maxFrames=30 的快照语义。
- Backend 回调按该任务的快照计算合理 requestedCount 并验证结果，不仅把 `> 30` 改成 `> 45`。拒绝超额、伪造时间点、重复帧及统计不一致。
- 记录真实解码时间点，处理非零 start_time、VFR、旋转和极短视频回退。requested time 与 actual PTS 分开，不能用目标点伪造解码依据。
- 沿用至少成功解码请求帧数的一半（向上取整）、且至少一帧的规则；部分失败要可见，0 候选仍可成功。
- 仍最多 10 个候选及 10 张长期证据图，45 帧不是保存 45 张证据的要求。分数仍为相似度，不改称概率。

### 5.2 优化当前重复从头解码

当前每个采样点单独执行 FFmpeg，在输入后用 select 挑选目标点，意味着晚时间点可能反复解码前面的内容。延长到 180 秒并提高至 45 帧会放大这项成本。

推荐优先实现一次顺序解码，在每个目标时间点附近选择第一张满足条件的实际画面，最多输出 45 帧；也可使用精确 seek，但必须验证 VFR、关键帧跳转及真实 PTS 对齐。选择一种经过验证的方式即可，不需要同时实现两套。

- 不将整个视频先展开成全部帧再选 45 张。
- 提取帧、记录 PTS 与推理保持一一对应；大时间戳间隔可能让同一帧跨越多个目标点，需去重并报告实际成功数。
- 短片和极短片保留可用性；不能为优化长片移除首帧回退。
- 模型继续复用 CLIP 和 image 词库域，不增加模型或改变标签审核规则。
- FFmpeg 的 `enable_drefs` 等选项具有格式适用性。新增 WebM 后检查参数是否被对应解复用器接受，避免沿用 MP4 参数导致全部 WebM 失败；保留本地文件、协议限制和安全的参数数组调用。

### 5.3 超时、租约和资源

**180 秒视频时长与 300 秒 AI 任务超时是不同概念。** 本轮默认保留现有 300 秒处理期限，先优化解码，不将期限自动乘以三。

如果优化后的边界样本仍需要调整期限，集中定义并同步：Backend validLease、超时恢复判断、Worker check_deadline、watchdog，以及任务输入中的期限策略。不能只放宽 Worker 而让 Backend 先拒绝结果；watchdog 需晚于任务期限并留清理/回报余量。心跳和租约不因视频更长而失效。

一次顺序解码可能触及现有子进程 45 秒 CPU/墙钟限制，应与整体任务预算一起设置有界额度。保留内存、文件描述符、输出大小和临时磁盘保护。

按现有每张采样图最多 500,000 bytes 估算，100 MiB 原文件加 45 张图约 121.5 MiB，另需预留日志与处理开销。更新旧的约 74 MiB 说明；这是磁盘预算估算，不是实测峰值。一次输出多图时须同时限制数量、单图大小和合计大小，不能依赖每个文件的限制代替总量限制。

## 6. 预览、版本、权限与治理

- MP4 与 WebM 共用受保护 VideoPreview；当前及历史预览均按实际 MIME 选择播放器。
- 版本列表的 Preview 按钮支持 WebM；不能让 Collaborator 因没有下载权限而失去历史预览入口。
- 100 MiB 仍使用鉴权 Blob，显示加载和错误；取消请求、切换 workspace/版本、离开页面时停止播放并释放 URL。网格不预取整段视频。
- 检查现有预览/上传请求超时能否覆盖更大文件，调整要局限于相应请求，不随意放大所有 API 超时。
- 状态轮询、改名、标签审核不得重新下载整个视频或重置播放进度。
- 视频格式互换（MP4→WebM、WebM→MP4）后，当前 metadata 正确重建，历史版本保持自己的容器、编码、尺寸和源文件。
- 保留原上传者权限：Owner 按现有治理规则管理；Manager 只修改自己的资产；其他 Manager 仍可管理共享词库；Collaborator 可预览评论、无产品下载入口，download API 仍拒绝。
- **实施时以最新治理代码为准。** 工作区已有 governanceEnabled、来源版本确认等逻辑；本轮不得回退这些逻辑，也不得用旧视频文档覆盖后续加入的删除、来源版本和审计规则。
- 所有新增类型进入相同的来源绑定、租约、审核、清理和权限流程。被治理状态禁止操作的资产，不能通过 WebM 路径绕过限制。
- 重新生成保留人工标签；未审核/拒绝候选不进入已确认标签搜索。WebM 在 Videos 筛选中可见。

## 7. 建议实施顺序

1. **统一策略与类型识别**：建立 MP4/WebM 支持表和视频容量配置，梳理每处 MIME、扩展名和上限。
2. **Backend 校验与上传**：真实 WebM 识别、codec 规则、180 秒、100 MiB，保持非视频限制与原子版本替换。
3. **任务契约与 Worker**：按任务快照采样，支持 VP8/VP9，扩大下载上限，优化抽帧并保持旧任务兼容。
4. **Frontend 与检索**：两个上传入口、当前/历史预览、metadata、筛选和提示一致。
5. **完整验证**：格式边界、三分钟样本、权限、治理、失败恢复、存储清理和旧功能回归。
6. **同步文档**：更新实际支持矩阵、运行说明和本轮验收记录；最后修改报告对应范围。

兼容部署应协调 Backend 和 Worker：在旧 Worker 被替换前不要开放 WebM 或 45 帧任务；旧排队任务要按其快照处理。只放宽格式与现有 JSON 参数通常不需要新表，若实现需要字段变更则通过正常迁移处理，不清空数据。

## 8. 验收清单

| 类别 | 必测内容 |
| --- | --- |
| 合法格式 | 原 MP4；VP8/Opus、VP9/Opus、Vorbis、无音轨 WebM；横竖屏及极短片 |
| 不支持组合 | AV1、10-bit/HDR、透明视频、多轨；H.264 文件伪装 WebM；普通 MKV 改后缀 |
| 文件识别 | 假扩展名、错误客户端 MIME、损坏 EBML、无有效 duration；明确失败且无残留 |
| 大小 | 100 MiB 恰等于上限可接受，超一字节拒绝；非视频超过 50 MiB 仍拒绝；模型附件上限保持 |
| 时长 | 60 秒、90 秒、180 秒及刚超 180 秒；文件同时符合大小限制 |
| 抽帧 | 60 秒最多 30 帧、180 秒最多 45 帧；真实 PTS、VFR、非零起点、重复画面时间点、失败比例 |
| Job 兼容 | 旧 30 帧任务、新 45 帧任务；结果超额拒绝；重复消息、过期租约、旧版本回调不能覆盖 |
| 版本 | MP4↔WebM 替换、历史预览、非法替换不改旧数据；来源版本/治理检查仍生效 |
| 审核与搜索 | 接受/编辑/拒绝、重新生成、移除标签；WebM 类型筛选与已确认标签搜索 |
| 权限 | 四种角色、跨 Workspace；当前/历史预览可用，Collaborator 下载仍拒绝 |
| 播放 | 3 分钟、接近 100 MiB、慢网、取消、切换；Blob URL 释放，审核不重置播放 |
| 资源与恢复 | MP4 和 VP9 边界样本的解码/推理总耗时、临时磁盘、内存；超时、失败、重试及清理 |

Backend 新测试加入实际 npm test 执行列表；Frontend 跑相关组件测试、lint/build；AI 跑 pytest 并包含真实 MP4/WebM 媒体测试。不能仅 mock ffprobe 就认为 WebM 解码已通过。

至少对 60/180 秒、MP4/VP8/VP9 分别记录处理耗时和成功采样数量，比较优化前后的重复解码开销。新增播放测试记录浏览器与设备，标签相关性评价与功能通过分开记录。

完成条件：两种容器均可上传、播放、查看 metadata、生成并审核标签、检索、更新版本和按现有规则删除；100 MiB/180 秒/45 帧规则在所有层一致；权限、治理、旧任务与旧 MP4 无相关回归。

## 9. 报告修改位置

功能完成后，更新 Chapter 1 的 1.5.2 System Scope：

> The system supports MP4 videos encoded with H.264 and WebM videos encoded with VP8 or VP9. Supported audio tracks include AAC-LC for MP4 and Opus or Vorbis for WebM; videos without audio are also supported. Each video is limited to 100 MiB and three minutes. Visual tag suggestions are generated from up to 45 sampled frames and are subject to user review.

1.2 Introduction、1.3 Problem Statements 和 1.5.1 User Scope 中此前增加的“视频资产”说明仍适用，无需因新增 WebM 重新写研究问题或增加 Objective。

后续实现章节更新格式验证和抽帧方式；测试章节增加 WebM、180 秒与 100 MiB 边界。旧文档中的 60 秒/50 MiB/30 帧需要更新为新范围，但保留明确标记为首版历史验收的数据，不能把旧测试直接算成新范围已通过。

## 10. Agent 交付要求

- 列出变更文件、最终支持矩阵、配置与启动方式。
- 说明抽帧优化采用的方式、PTS 如何对应，以及旧任务如何兼容。
- 给出执行过的检查、结果和未完成项。
- 说明有无调整任务超时，以及 Backend/Worker/watchdog 是否一致。
- 更新 [video-assets.md](video-assets.md) 的实际范围和本轮验收记录。
- 不自动修改原始 Word report，不自动部署到原有服务，不清空用户数据库或素材。
