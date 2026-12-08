# Recycle Bin、Audit Log 与 Asset 编辑锁实施计划

日期：2026-11-04（Asia/Kuala_Lumpur）

状态：第一至第六阶段已完成；编辑锁、回收站、通知、清理、Workspace 审计与 Asset Activity 抽屉已在本机完整应用部署并启用，真实账号、对象存储、AI worker 与后台清理联调通过。依据：[功能确认](./recycle-bin-audit-lock-functional-confirmation.md)及用户 11 月 4 日的补充确认与部署授权。下文保留各阶段历史记录，当前状态以文末第六阶段记录为准。

## 1 交付范围

- Workspace 增加 Recycle Bin 和 Audit Log 页面；提供持久站内通知。
- Asset 保留 Details、Versions、Comments；顶部增加 Activity 按钮，打开右侧操作记录抽屉，不增加第四个标签。
- Start editing／Download and edit 获取整个资产的排他编辑锁，展示编辑者。成功提交或取消释放，连接期间续期，最后有效续期后 30 分钟到期。
- 后端统一执行编辑权限、生命周期、锁及基础版本检查。Owner 管理当前 Workspace 全部资产；Manager 只管理原上传资产，Owner 也不能绕过他人的有效锁。
- 删除先入回收站，保留 7 天并通知原上传者；原上传者异议即恢复；到期无异议可清理。
- 同一套事件支持两种日志视图，当前 Workspace 的全部成员角色均可看 Workspace 日志。
- 共享词库完全排除此轮审计及资产锁；查看和搜索不采集。普通下载和评论不获取编辑锁，仍遵守原权限。

## 2 日志采集与展示矩阵

后台保留一份事件。Workspace 列表在服务端筛选；Asset 抽屉按 workspaceId 与 assetId 过滤。分类以事件发生时的原上传者、操作者和角色为依据，不随之后的角色或姓名变化重新解释。

| 事件 | Workspace 默认列表 | 对应 Asset 抽屉 |
| --- | --- | --- |
| Workspace 创建、改名、邀请码重新生成 | 是，邀请码明文不保存 | 否 |
| 成员加入、移除、角色改变 | 是，含原角色与新角色 | 否 |
| 上传资产、保存文件快照、提交文件／模型资源版本 | 是 | 是 |
| 回收站删除、恢复、异议、清理结果 | 是 | 是 |
| 下载当前文件、历史版本、资源包 | 是 | 是 |
| 上传者修改自己的名称、tag、metadata、AI 建议 | 默认否 | 是 |
| 上传者重新生成自己的 tags | 默认否 | 是 |
| Owner 修改其他上传者的名称、tag、metadata、AI 建议或重新生成 tags | 是 | 是 |
| 评论新增、回复、编辑、删除 | 默认否 | 是 |
| 编辑锁取得、释放、过期、权限变化导致失效 | 默认否 | 是 |
| 系统自动处理 | 根据关联业务事件分类；不能当成 Owner 修改他人资产 | 属于该资产则显示业务摘要 |
| 重要失败／拒绝 | 依对应业务分类，显示结果，不伪装成成功 | 有合法查看权限时显示摘要 |
| 查看、搜索、预览请求、后台轮询、锁心跳、视频分段、共享词库 | 不采集 | 不采集 |

首期不另外增加 Workspace 的“展示所有低层事件”功能。通知投递状态归属删除事件详情，避免列表重复。AI 一次任务通过关联 ID 展示开始、完成／失败及实际变化，不把每个处理步骤展开成一串列表项。未应用的生成建议不能写成 tag 已改变。

下载事件区分请求获准、服务端完成／中断；不声称已验证用户在本地保存文件。预览与下载共用资源时必须识别用户操作入口，不能把加载模型材质或视频分段误记为下载。

## 3 编辑交互与并发规则

### 用户流程

1. 打开资产仅查看；后台返回当前锁的编辑人及到期时间，不返回锁凭证。
2. 用户点 Start editing 或 Download and edit，服务端原子申请锁；成功后返回本会话凭证、当前内容版本与修改序号。
3. 页面启用该会话的修改控件，其他页面显示编辑者及禁止修改的原因。普通下载不会取得锁；外部编辑建议使用 Download and edit 留下基础版本。
4. 首期建议每次编辑任务只打开一个待提交编辑器，例如 metadata 或文件上传，避免多个独立表单的未提交草稿互相影响。原有写入控件统一接入父级编辑会话，不各自建立锁。
5. 一次编辑任务提交成功后释放；失败保留当前页面草稿及有效锁，显示错误。取消丢弃尚未提交的草稿并释放。已成功提交的修改不能通过后续取消撤销。
6. 切换 Details／Versions／Comments、打开 Activity 抽屉不隐式释放锁。离开页面提示未保存状态；正常取消主动释放，异常断线由租期兜底。单纯浏览或关闭抽屉不记日志。

建议续期间隔 60 秒，状态轮询 10 秒；前端聚焦和提交前重新查询。以服务端时间为准。浏览器后台休眠可能造成续期停止，恢复后必须核实，不能根据本地倒计时继续提交。

### 服务端约束

- 所有资产写入路径统一检查，不只禁用按钮；同用户不同标签页也属于不同会话。
- 事务内按固定次序锁定 Asset、编辑会话及关联业务行，再检查当前权限、生命周期、会话凭证、租期和修改序号。
- 锁凭证绑定用户、Workspace、Asset 与会话；不出现在日志或锁状态接口。过期后再取得锁必须发新凭证，旧凭证永远不能复活。
- 成员移除／降级、账号停用后，提交与续期读取当前授权，不依赖旧 token 内的角色。清理失效锁并记录原因。
- 删除是单次原子操作：不能与另一会话抢锁同时成功；持锁者删除自己的编辑对象也必须校验凭证，成功删除使会话失效。
- Asset 修改序号每次内容修改递增；独立的内容版本 ID 标识二进制文件／模型包版本。评论和锁心跳不增加内容修改序号。
- 客户端同时携带会话凭证与 expectedRevision；上传还携带 baseContentVersionId。缺失不能默认为当前值。保留 expectedFilename 仅作兼容提示，不能替代新检查。
- 旧会话过期后，重新取得锁不等于旧文件来源变新；保留上传草稿原基础版本。来源无法恢复时明确让用户核对来源，不自动宣称已合并。系统不自动合并二进制文件。
- 明确返回业务错误码：ASSET_LOCKED、LOCK_EXPIRED、REVISION_CONFLICT、ASSET_TRASHED、PERMISSION_CHANGED；对无查看权者先拒绝授权，不泄露资产或编辑者信息。

### AI 异步写入

用户启动 Regenerate 时先获取有效锁，任务保存发起人、原上传者、基础内容版本、revision 和关联会话。完成时重新检查资产状态、currentAiJobId、文件版本和会话有效性，不能因为是内部接口就绕过保护。

建议完成时仍满足全部条件才应用结果，并在本次编辑任务完成后释放锁；若锁已过期或用户已取消，将有效结果保留为待应用建议，重新取得锁后显式应用；源文件已过时则标为过时，不可应用。没有交互会话的首次上传 AI 结果也必须做版本检查，有人编辑时暂存建议。用户取消不保证停止已在运行的计算，但必须阻止其继续修改 Asset。

## 4 数据结构与服务划分

延续当前 PostgreSQL／Sequelize；锁的唯一事实来源放在数据库，Redis 不承担第二套编辑锁状态。以下为建议结构：

| 数据 | 主要字段／约束 |
| --- | --- |
| Asset 扩展 | lifecycleState、revision、contentVersionId；active / trashed / purging；原 userId 保持原上传者 |
| AssetEditSession | assetId 唯一、sessionId、holderUserId、凭证摘要、baseRevision、baseContentVersionId、acquiredAt、heartbeatAt、expiresAt；过期更新必须原子化 |
| AssetTrashCycle | cycleId、assetId、workspaceId、上传者及资产名称快照、deletedBy、reason、deletedAt、purgeAfter、status、restoredAt／By、holdReason；每资产最多一个未结束删除周期 |
| AuditEvent | eventId、workspaceId、assetId（可空）、对象与操作者快照、actorRole、initiatorId、action、result、before／after、时间、correlationId、requestId、visibilityClass、schemaVersion |
| Notification | recipientId、workspaceId、type、cycleId、eventId、createdAt、readAt、有限展示内容；按事件及收件人去重 |
| PurgeJob | cycleId 唯一、领取租期、重试时间／次数、对象清单、逐项清理结果、最后错误；重复运行必须幂等 |
| 版本来源扩展 | 为现有 Version 和当前内容补充稳定内容 ID、baseContentVersionId、实际提交者／时间；保留旧快照，不伪造原作者 |

AuditEvent 与业务成功写入处于同一个数据库事务；审计写入失败则业务写入回滚。业务拒绝／失败事件在回滚后单独记录，不能被回滚一同抹掉。避免把相同重试重复显示为多次成功。

审计表不会因 Asset 或成员删除而级联清空。保存必要对象快照；不要依赖必须存在的 Asset 外键来展示已清理记录。按 `(workspaceId, occurredAt, eventId)` 与 `(workspaceId, assetId, occurredAt, eventId)` 建索引，游标分页，限制每页上限。

before／after 只保存允许的业务字段。禁止密码、token、锁凭证、邀请码、签名 URL、完整文件内容。建议评论事件只保存 commentId、动作及有限摘要，删除后不通过日志公开完整正文；tag 和 metadata 保留必要变更值并做敏感字段过滤。

建议新增后端服务 auditService、assetEditSessions、assetLifecycle、notifications、assetPurgeJobs，统一由现有 controller 调用。系统任务显示 system，并保留发起用户，不把后台处理者当作内容作者。

## 5 回收站状态与清理

正常流程：`active → trashed → purging → purged`；期限内 Restore 或 Object and Restore：`trashed → active`，并结束原 cycle。purged 表示清理周期完成，Asset 主记录可移除，但事件和最小删除摘要保留。

- 删除事务同时写入生命周期、7 天截止时间、删除周期、站内通知和审计；任何一项失败则整体回滚，不启动一个无法通知的保护期。
- 7 天按服务端 deletedAt 起算，展示本地时区和具体截止时间；不等待用户标记已读。
- 清理 worker 仅领取到期且未暂停的当前周期；恢复、异议与领取使用同一行锁顺序。期限内已成功提交的异议必须阻止清理。以事务检查时的服务端时间判定边界。
- 领取前检查原上传者可否使用异议入口；不可达时按第 10 节默认值暂停，不默认为同意。
- 恢复在同一事务关闭旧 cycle、恢复 active、创建通知及事件。旧 worker 即使重试也不能操作新 cycle。
- 进入 purging 后不再允许恢复，界面明确说明已经开始永久清理；首期不提供提前清空回收站入口。
- worker 先持久保存清理对象清单再访问对象存储；清理包含当前及历史文件、3D 资源、视频中间结果、AI 任务输出等，排除仍被有效对象引用的资源。
- 数据库事务不能回滚 MinIO 删除。逐项成功记录并重试，确认全部对象完成后再移除业务数据并写 purge completed；失败保留 purging／失败详情，不伪装完成。
- 多进程通过数据库任务租期领取；重启后恢复未完成任务，过期 worker 不能凭旧领取状态结束其他周期。
- 入回收站时取消／作废 AI 写回；恢复不重放旧回调，用户可重新生成。任务晚到产生的临时对象须纳入过期任务清理。

所有正常入口排除 trashed／purging：Library、搜索、Dashboard 数量统计、详情、当前／历史下载、预览、模型资源、视频帧、评论写入及内部 AI 回调。后台内部详情接口也必须检查生命周期。检查 `/uploads` 静态服务是否实际暴露资产；如有则迁移到受控访问。已有签名 URL 无法仅靠数据库立即撤销，需盘点签名机制并采用短有效期或受控代理，同时明确它无法收回用户已下载的文件。

## 6 接口规划

优先延续既有 `/api/assets` 和 `/api/teams` 结构；新名称可随具体路由规范微调。

| 接口 | 职责 |
| --- | --- |
| GET /api/teams/current/audit-events | 当前 Workspace 管理日志；按服务端展示策略、时间、操作者、类别、结果分页 |
| GET /api/assets/:id/audit-events | 当前 Asset 全部可展示事件；普通成员按资产查看权限读取 |
| GET /api/assets/:id/edit-session | 返回编辑者与状态，不返回凭证 |
| POST /api/assets/:id/edit-session | 原子获取锁，返回凭证及基础版本 |
| POST /api/assets/:id/edit-session/heartbeat | 核对当前权限及凭证后续期 |
| DELETE /api/assets/:id/edit-session | 验证凭证后取消／释放，不释放其他会话 |
| DELETE /api/assets/:id | 既有删除改为入回收站，返回 cycleId 与 purgeAfter；更新调用端文案 |
| GET /api/teams/current/recycle-bin | 按回收站资格列出记录及当前可用动作 |
| POST /api/assets/:id/restore | 针对指定 cycle 普通恢复 |
| POST /api/assets/:id/object-and-restore | 原上传者提出异议并原子恢复，防止重放旧周期 |
| GET /api/notifications；PATCH /api/notifications/:id/read | 当前用户站内通知及已读状态；不能标记他人通知 |

现有 rename、metadata、tags（含 legacy 路由）、versions、模型包修改、AI 请求／review／result 都必须逐项检查。回收站操作使用专门的访问规则，不能直接复用“仅 active”中间件导致无法恢复，也不能为恢复放宽所有正常接口。

对象存储上传先暂存，真正应用前在事务内重新校验锁及版本；校验失败清理暂存对象，不覆盖现有文件。大文件上传期间由页面续期，最终保存仍以服务端校验为准。

## 7 前端改动位置

| 位置 | 实施内容 |
| --- | --- |
| frontend/src/App.jsx 与 components/layout/AppShell | 注册 Workspace Audit Log、Recycle Bin，增加通知入口 |
| pages/AssetDetailPage.jsx | 顶部 Activity／Start editing／Download and edit、编辑人状态、统一会话管理、删除文案 |
| 新 AssetActivityDrawer | 时间线、类别筛选、变更详情、分页、跳转 Versions；按需加载，关闭后保留当前标签及草稿 |
| 新 WorkspaceAuditLogPage | 当前 Workspace 管理事件列表、筛选、分页；已永久删除对象显示快照，不链接失效页面 |
| 新 RecycleBinPage | 名称、上传者、删除人、原因、剩余时间、清理状态；恢复／异议按钮按后端资格显示 |
| 新通知面板 | 未读状态、删除通知、截止时间、异议并恢复入口；已结束周期显示结果，不能重放旧动作 |
| components/metadata/MetadataPanel.jsx | 所有 tag／metadata／AI 建议操作接入会话与 revision，保留失败草稿 |
| components/versions/VersionHistory.jsx、components/assets/ModelPackageEditor.jsx | 文件来源版本显示、提交锁校验、过时冲突提示、Current 标记 |
| services/assetService.js 等 | 统一传锁凭证、revision、cycleId，新增日志／回收站／通知 service |

抽屉支持键盘关闭、焦点管理与窄屏全宽显示；加载失败不影响原资产查看。当前权限变化后隐藏不可用写入控件，不能仅等页面刷新。

## 8 实施顺序与每阶段完成标准

| 阶段 | 工作 | 完成标准 |
| --- | --- | --- |
| 1. 基础数据与事件 | 幂等迁移、事件模型／分类、版本来源字段、共用事务服务 | 空库与既有库迁移可重复执行；旧数据不伪造历史；事件不随对象删除丢失 |
| 2. 编辑锁后端 | 会话获取／续期／释放、revision、全部写入入口及 AI 检查 | 两个并发请求仅一个拿锁；过期／旧版本／权限变更均不能覆盖 |
| 3. 回收站后端 | 软删除、恢复／异议、通知、访问过滤、清理 worker | 完整 7 天流程与恢复竞态通过；文件清理失败可重试；通知与删除一致 |
| 4. 日志接入与查询 | Workspace／成员／下载／评论及资产事件接入、两个查询视图 | 同一事件两处一致；个人日常修改仅出现在 Asset，Owner 跨成员修改出现在两处 |
| 5. 前端完整流程 | 三标签不变、Activity 抽屉、编辑会话、回收站、日志与通知 | 两账号实际操作顺畅，状态／失败／空列表清楚，旧删除文案全部替换 |
| 6. 联调与上线准备 | 多会话、对象存储、后台任务、迁移回归及文档 | 下列验收矩阵通过，演示资料真实，备份与清理开关就绪 |

阶段 1 建立审计服务后，阶段 2、3 的新增写入立即接入事件，不留“先改数据以后补日志”的空窗。阶段 4 补齐现有业务入口。分阶段提交，但在统一验证前不对用户启用不完整流程。

## 9 验证计划

后端沿用 Node test runner；前端沿用 React Testing Library。并发正确性必须用实际 PostgreSQL 事务验证，不能只依赖模拟对象。对象清理用隔离存储桶／测试前缀，绝不以现有资产作破坏性测试。

| 场景 | 预期 |
| --- | --- |
| Owner 与原上传 Manager 同时拿锁；同用户两个标签页 | 唯一有效会话；失败者看到编辑人；旧凭证无效 |
| 锁有效时通过直接 API 修改、删除、legacy tag 路由 | 全部拒绝；读取、合法下载、评论继续可用 |
| 续期／取消／30 分钟到期，后台标签页恢复 | 服务端时间准确；过期需重新获取，不能复活旧锁 |
| 旧文件 v1、锁过期、其他人保存 v2、原用户再上传 | 拒绝覆盖，显示基础与当前版本；草稿不被自动改称基于 v2 |
| AI 在取消、改版本、降级、回收站后完成 | 不覆盖新数据；有效建议可待应用，过时结果不能应用 |
| 7 天前、恰好到期、到期后的删除周期 | 期限内不清理；到期任务只操作仍有效周期 |
| 异议／恢复与清理领取并发；恢复后再次删除 | 只产生一个合法结果；旧周期任务不能删除新周期对象 |
| worker 中断、双 worker、对象不存在、部分删除失败 | 幂等重试，无重复成功记录；全部完成后才显示清理完成 |
| 通知或成功事件写入失败 | 删除／业务事务回滚，不产生无人获知的清理窗口 |
| 不同 Workspace、不同角色、成员移除／降级 | 无跨 Workspace 访问；降级上传者按第 10 节异议资格处理 |
| 自己 Regenerate 与 Owner 修改他人 tags | 前者只在 Asset；后者两处均可见；实际差异与发起者正确 |
| 下载、预览、搜索、共享词库 | 仅下载产生相应事件，无预览分段噪声 |
| 原文件、历史版本、3D 贴图、视频资源入回收站后恢复 | 隐藏期间无正常读取绕过；恢复后全部引用有效 |
| Activity 抽屉、键盘、分页、空列表、权限变更 | 保持原三个标签与草稿；失败可重试，内容隔离 |

实施时运行 backend 的 npm test，前端相关测试及非 watch 全套测试（CI=true npm test -- --watchAll=false），再运行 npm run build。根据实际新增测试文件更新后端显式 test 列表，避免新测试未被执行。各阶段实际执行结果见第 12 节。

## 10 首期补充默认值与暂缓项

以下是为让实施可推进提出的默认设计，区别于用户已经逐项确认的核心规则；用户后续可调整：

- Owner 删除其他人的 Asset 必填简短原因；删除自己的可选。
- 普通恢复沿用管理权限；回收站 Owner 看全部、Manager 看自己的。仍是 Workspace 成员的原上传者即使被降为 Collaborator，仍可看到自己的待删除通知／有限回收站条目并提出异议，不能因此获得普通文件编辑或下载权。
- 原上传者被移除或停用：暂停自动清理并显示原因；恢复有效成员身份后重新通知并给足 7 天。首期不提供 Owner 越过此暂停的永久删除入口，无法恢复的个案保持待处理。
- 站内通知位于应用顶部；无需邮件／外部消息。成功保存站内通知即进入保护期，不以已读为清理条件。
- 暂缓强制抢锁、提前清空回收站、CSV 导出、日志定期删除、二进制自动合并及新增 Workspace 删除业务。
- 首期日志由业务 API 只追加、无编辑删除入口；这不等于数据库管理员无法修改，若以后需要防篡改证明需独立设计。

## 11 迁移与启用

先备份数据库和对象存储，使用增量幂等迁移。当前启动流程会调用 migrations 后执行 sequelize.sync({ alter: true })，必须检查新模型及迁移一致，避免 sync 意外改变日志保留外键或约束。

既有 Asset 初始化为 active，revision 建立新基线；内容版本建立稳定 ID，但不重排旧版本编号、不捏造旧作者及历史事件。必要未知来源标记为 legacy／unknown。

先在隔离环境部署全套功能并保持永久清理关闭，验证入回收站、恢复、日志和锁，再启用清理 worker。启用清理需要完成备份及完整对象清单验证。不能把只包含新数据库结构、却没有生命周期过滤的中间版本上线。

回退优先停止清理 worker 和新写入；旧代码不知道 trashed 状态且保留直接删除逻辑，不能直接回滚到旧应用运行。保留兼容修复版本和新增数据，不通过删除新字段回退。已经永久删除的对象无法靠应用回退恢复。

## 12 实施记录（2026-11-04）

已实现第一阶段基础：

- 新增幂等增量迁移 `backend/migrations/20261104000000-add-asset-governance.js`，启动迁移序列已注册，尚未在运行数据库执行。
- 新增 AuditEvent、AssetEditSession、AssetTrashCycle、Notification、AssetPurgeJob 模型；Asset 增加生命周期与 revision，Asset／Version 增加内容版本来源字段。
- 新增可注入数据库的 auditService：动作白名单、个人与跨成员修改分类、事件角色快照、敏感字段过滤、评论正文排除、事务一致性要求、Workspace／Asset 查询及游标分页。
- 日志保留表不依赖 Asset／User 的删除级联；既有资产默认 active、revision 0，不生成虚构历史。内容版本 UUID 尚未回填，将在接入文件写入时建立稳定基线；旧 submittedBy／submittedAt 保持未知。
- 将新增测试纳入 backend 的显式 npm test 列表。

验证：新增 9 项测试全部通过；后端全套 183 项中 182 通过、1 跳过、0 失败。首次沙箱内 HTTP 路由测试受 localhost 连接权限限制，以允许 localhost 的执行权限重跑后通过。迁移验证目前覆盖模拟旧库／空库重复执行及无连接模型加载，尚未完成真实 PostgreSQL 迁移联调。

第一阶段结束时没有修改资产写入控制器或前端，立即删除行为仍存在。下列第二阶段在此基础上继续接入。

### 第二阶段：编辑锁、版本检查及 AI 写回保护

- `assetEditSessions` 使用 Asset 数据库行锁串行化抢锁，绑定用户及会话，凭证只存摘要。实现获取、查询、续期、取消和提交释放；状态只公开编辑人等展示字段。
- 获取、续期、提交时重新读取账号与成员权限；Owner 不绕过有效锁。持锁者被降级或移除时，合法新编辑者可使原会话失效。不同标签页不能共用另一会话的凭证。
- 已接入改名、metadata、tag（包括 legacy 路由）、保存快照、文件／模型资源版本上传、AI 发起和视频建议 review；替换上传在接收文件前做预检，在最终事务再校验。
- 成功修改、revision 递增、审计和释放处于同一事务，审计失败回滚。文件上传还核对基础内容版本；获取锁时为既有资产建立稳定内容 ID，旧版本作者字段仍保持未知。
- Asset 页面新增编辑状态、Start editing、Download and edit、Cancel editing；普通查看不拿锁。页面连接时每分钟续期，每 10 秒刷新状态，离开后停止续期，由最后心跳后 30 分钟到期。正常提交释放，校验错误保留有效会话与草稿。
- 客户端凭证按账号登录、Workspace、Asset 隔离，仅在本标签页内存保留；页面卸载清除本地凭证，不在其他资产或 Workspace 复用。旧状态响应不能清除新取得的会话。
- 失去会话后保留页面草稿供用户参考，重新开始需明确丢弃草稿并加载最新数据。文件上传显示来源版本选择与确认；选择旧来源会被服务器拒绝，不自动声称合并成功。
- 图像／模型／文字／音频异步结果统一先进入 pending suggestions；通过关联 request ID、filename、revision 拒绝过期回调。应用建议必须另有有效编辑锁，且不会覆盖无关 metadata 字段。AI worker 已传递请求关联 ID，需要和后端一同更新。
- 视频后台只保存候选结果，不直接改资产 tag；发起、review 等修改资产的操作受锁控制。

阶段二首期实现选择：所有非视频 AI 异步结果先待应用，使用者显式应用，避免异步结束后突然后台修改资产；这比第 3 节的可选自动应用流程更保守。该选择不改变 Regenerate 的日志展示分类。

部署状态：`.env.example` 与 Docker Compose 增加 `ASSET_GOVERNANCE_ENABLED=false`。未修改现有运行环境或迁移其数据库。保持关闭，待回收站、日志和通知接齐后统一启用。关闭时保留原应用行为；若在测试环境打开，删除暂时返回 `RECYCLE_BIN_PENDING`，不会进入旧的物理删除分支。

验证结果：后端全套 197 项中 196 通过、1 跳过；前端全套 35 个 suite、125 项全部通过；CI 模式 production build 通过；AI worker Python 语法编译通过。14 项 PostgreSQL 集成测试全部通过，覆盖实际旧库增量迁移、建表、重复迁移、后续 sync，以及并发拿锁、同账号多标签、租期边界、过期凭证、旧版本、权限变化、真实 metadata／rename 控制器、AI 回调与审计失败回滚。

PostgreSQL 测试只对本机、数据库名为 `governance_test` 的显式 `TEST_GOVERNANCE_DATABASE_URL` 运行，并会重置该测试库；未配置则跳过这组集成测试。测试使用临时容器，验证完毕后移除。

尚待阶段三及以后：7 天回收站事务、异议即恢复、通知与清理任务；Workspace 管理／成员／下载／评论审计全面接入；Workspace 日志页与 Asset Activity 抽屉；完整对象存储和端到端联调。阶段二不代表全套功能已经上线。

### 第三阶段：回收站、站内通知与清理任务

已完成代码及隔离环境验证，尚未部署到运行中的应用：

- `assetLifecycle` 实现进入回收站、普通恢复、异议即恢复、回收站分页与通知读写。删除事务同时写 Asset 状态、删除周期、7 天截止时间、审计与通知；通知失败会整体回滚，文件、版本及评论仍保留。
- Owner 删除他人资产必填原因；删除仍遵守编辑锁。进入回收站会取消未结束 AI 任务、使旧编辑会话失效，清空待写回 AI 上下文；恢复保留原 Asset ID、上传者及已有文件版本。
- 原上传者即使降为 Collaborator，仍可在自己的回收站条目中提出异议并恢复，不能因此普通编辑或下载。Owner 看全部条目，其余成员只看自己的原上传资产。
- 恢复接口绑定 cycleId。恢复结束旧删除周期，再次删除创建新周期并重新计算 7 天；旧通知或旧 worker 不可操作新周期。正常恢复须早于截止时间，已暂停的情况允许恢复；进入 purging 后不再允许恢复。
- 移除成员或停用账号会在对应事务中暂停其待清理周期。监控也会检查无法使用异议入口的上传者；恢复有效成员身份／账号后，创建新通知并重给完整 7 天。
- `assetPurgeJobs` 先保存当前文件、历史文件、模型资源、视频输出和私有目录遗留对象的清单，再领取带 token 的清理租期。对象删除逐项持久化进度；全部完成才移除 Asset／Version／Comment／AI 任务及标签关联，保留审计、删除摘要、通知和共享 tag 本身。
- 清理前检查其他有效资产及历史资源包的引用，避免误删共享文件。清理中断、对象删除失败或准备清单失败均保留可重试状态；租期替换后旧 worker 不能继续执行。错误摘要和下次重试时间可在回收站查看。
- Library、搜索与 Dashboard 统计排除非 active 资产。Workspace 资产中间件阻止当前／历史下载、预览、模型资源、视频帧、详情和评论读取；内部 AI info／callback 也检查生命周期。评论修改使用 Asset 行锁，与删除事务串行化，不能从旧评论接口绕过回收站。治理模式关闭 `/uploads` 静态访问，统一走受控接口。
- 前端新增 Recycle bin 页面、删除原因对话框和顶部通知入口。通知链接绑定删除周期，标记已读不代表批准删除；恢复后通知删除者。功能导航依赖当前 Workspace 返回的 governanceEnabled，不在关闭状态显示未启用入口。
- 新增增量唯一索引迁移 `20261104010000-add-recycle-bin-constraints.js`：每资产最多一个未结束周期，每接收者／事件最多一条通知。重复迁移与后续 sync 已用 PostgreSQL 验证。
- OpenAPI 更新回收站、恢复／异议、通知及条件式删除契约。

运行开关：`ASSET_GOVERNANCE_ENABLED=false` 与独立的 `ASSET_PURGE_ENABLED=false` 均保持关闭。治理开关启用后，保留期监控可运行；只有清理开关也启用才领取永久删除任务。阶段二的 RECYCLE_BIN_PENDING 暂停分支已被实际回收站事务替换，治理模式不会进入旧的立即物理删除分支。

验证结果：后端全套 215 项中 214 通过、1 跳过；前端 38 个 suite、130 项全部通过；CI production build 通过；OpenAPI YAML 解析通过。32 项 PostgreSQL 集成测试全部通过，包括新增的回收站生命周期、事务回滚、旧周期重放、权限隔离、过期截止、上传者暂停／重新通知、清理重试、租期替换、共享文件保护、唯一约束和 HTTP 访问过滤。

其中一项同时连接独立的真实 MinIO：验证原文件进入回收站和恢复后仍可读取，之后永久清理移除当前文件、历史 OBJ／MTL、贴图、视频证据及遗留对象，同时保留无关对象。该测试仅接受显式 `TEST_GOVERNANCE_MINIO_PORT=19039` 并创建独立随机测试 bucket；未配置时跳过对象存储测试。运行数据库与现有对象存储均未使用，临时 PostgreSQL／MinIO 容器在验证完成后移除。

后续阶段：Workspace 创建／改名／成员角色等管理事件、下载审计等全面接入；Workspace Audit Log 页面与 Asset Activity 右侧抽屉；完整应用部署联调。评论修改已在第三阶段为生命周期事务接入相应 Asset 事件，不能将当前进度视为完整 Workspace 审计已上线。

### 第四、五阶段：审计全面接入及两个界面入口

已完成代码与测试，尚未对运行中的应用启用：

- Workspace 创建、改名、加入／移除成员、成员角色修改及邀请码重新生成进入管理日志。角色事件保存操作者及受影响成员的身份快照、原角色和新角色；成员之后改名或离开不会改写旧事件。邀请码明文不进入事件。
- Workspace 管理变更先锁 Workspace 行并重新核对当前 Owner，再将业务写入和成功事件置于同一事务。审计失败会回滚角色／邀请码等变更。两个 Owner 同时降级的测试确保仍保留最后一位 Owner；自我降级／退出事件保留变更前的操作者角色。
- 平台管理员启用／停用成员账号时，只在其所属 Workspace 留下必要的成员访问变化；不记录账号邮箱、密码、恢复凭证。相关暂停清理操作仍和账号修改在同一事务。
- 上传、快照、文件版本、改名、tag、metadata、AI 请求／待应用结果／应用／视频 review／处理失败，以及已有评论、回收站和锁事件均接入对应分类。tag 记录实际前后集合及新增／移除项，文件事件关联快照，后台 AI 与用户发起者区分。
- 关键资产写入的失败／拒绝由响应完成后的审计中间件记录，不会记成成功修改。目标必须属于请求者当前 Workspace，跨 Workspace 猜测不会生成可读的其他 Workspace 对象摘要；共享词库及普通读取不经过该事件映射。
- 当前文件、主文件、ZIP 和历史版本下载先持久化 requested 事件，再观察服务端响应，记录 completed／interrupted／failed，使用同一关联 ID 且每次最多一个终态。服务端完成不代表用户本地保存；进程崩溃或终态审计失败时只能保留请求证据，不推定完成。
- 预览、音视频分段、查看、搜索与共享词库不记入日志。治理模式下音视频播放器隐藏原生下载项，引导使用已有的资产／版本 Download 操作。日志记录应用下载接口，不能证明或穷举浏览器对已收到的预览另行保存的行为。
- 新增只读查询接口 `/api/teams/current/audit-events` 与 `/api/assets/:id/audit-events`。每次检查当前账号／成员资格；当前 Workspace 所有成员角色可读管理日志，Asset 日志按资产查看资格开放，回收站或已清理资产的相关管理摘要仍在 Workspace 列表保留。
- Workspace 默认列表始终执行服务端 visibilityClass 策略，即使传 assetId 过滤也不能扩大为完整 Asset 事件。上传者自己的 tag／metadata／名称／Regenerate 操作只在 Asset 历史，Owner 修改他人资产显示在两个入口。
- 支持类别、结果、操作者记录名称、对象记录名称、日期范围、稳定游标分页；限制每页上限并校验过滤值。按事件发生时的快照搜索。查询不改变审计事件，也没有编辑／清空日志 API。
- Workspace 增加 Audit log 导航及页面。Asset 保留 Details、Versions、Comments 三个标签，顶部 Activity 打开右侧抽屉；按需加载，支持详情、筛选、重试、分页和跳转文件历史。复用既有模态层的键盘关闭、焦点归还与焦点约束；关闭抽屉不改变标签、草稿或编辑会话。窄屏抽屉占全宽。
- 返回 assetAvailable 供前端判断链接；已删除对象只显示快照，不提供失效资产链接。角色变更以容易理解的原角色 → 新角色显示；下载说明明确服务端状态的含义。
- 修正 Version History 将保存快照的人显示为 Author 的旧标示。新增 `20261104020000-add-current-file-provenance.js`，为后续提交记录实际提交者、提交时间和基础文件 ID，保存快照时复制这些来源。既有未知作者不回填伪造信息；Versions 标记 Current / Latest，历史项分别标记 Snapshot saved by 与 File submitted by，日志可跳转并突出对应快照。
- 更新 OpenAPI 的审计、编辑会话与应用 AI 建议接口；YAML 解析及 70 个本地引用检查通过。

验证结果：后端全套 229 项中 228 通过、1 跳过；前端 39 个 suite、137 项全部通过；CI production build 通过；diff 格式检查通过。46 项隔离 PostgreSQL 集成测试全部运行通过，其中包括真实 MinIO 文件保留／清理回归。新增验证覆盖角色与邀请码事务回滚、Owner 并发降级、角色与成员名称快照、所有成员角色相同管理视图、跨 Workspace 拒绝、只读接口、过滤与游标、实际自身／跨成员 Regenerate 分类、上传来源、失败写入、下载完成／失败／客户端中断。前端验证覆盖筛选分页、失败重试、角色展示，以及关闭抽屉后 Comments 标签和未提交评论仍保留。

部署状态：本轮只修改代码、测试、API 文档与实施记录。`ASSET_GOVERNANCE_ENABLED=false`、`ASSET_PURGE_ENABLED=false` 保持关闭；没有迁移现有运行数据库或重建正在运行的应用。测试专用 PostgreSQL／MinIO 容器在验证后移除。

剩余第六阶段：在独立的完整应用环境验证前端、真实 API、对象存储和 AI worker 的组合流程，准备演示数据、备份与启用顺序；确认完整流程后再启用运行环境的治理功能，永久清理维持独立开关。当前代码交付不等于功能已在用户正在打开的应用上线。

### 第六阶段：本机完整应用部署、启用及真实流程验收（已完成）

用户授权执行后，已在当前 Docker Compose 应用完成部署。访问地址为 http://localhost/，并非公网部署。最终检查时间为 2026-11-04 19:03（Asia/Kuala_Lumpur）。上文第一至第五阶段的“尚未部署／开关关闭”均为当时的历史状态。

- 先停止写入，对 PostgreSQL 与 MinIO 数据卷做冷备份，并保存数据库逻辑备份、旧镜像标签、旧配置及原始数据／文件校验清单；没有重建或删除原有数据卷。
- 运行三项治理增量迁移及现有启动流程后，部署后端、前端及更新的 AI worker。后端依赖锁文件与原镜像一致，复用已安装依赖；前端使用当前源码的 production build；worker 复用原模型运行环境并更新 worker.py。具体构建上下文、Dockerfile 与镜像 ID 保存在备份目录，未用旧源码替代本轮实现。
- 先启用 `ASSET_GOVERNANCE_ENABLED=true`，保持 `ASSET_PURGE_ENABLED=false` 验证恢复与冲突；随后启用清理。当前根 `.env` 两个开关均为 true，容器实际配置已核对。`.env.example` 仍保留安全的默认关闭值，新环境须自行明确启用。
- 前端、后端、PostgreSQL、MinIO、Redis、AI service、AI worker 七项服务运行，重启计数均为 0；API 的数据库／Redis／MinIO 健康检查、AI health 与前端 HTTP 200 均通过，AI 队列为 0。

在专用测试 Workspace 创建 Owner、Manager、Collaborator 三个账号，通过真实 API、浏览器、数据库、对象存储及 AI worker 验证：

1. 上传 OBJ、AI 回调生成待应用建议，再凭编辑锁应用；后台结果未直接覆盖资产。
2. Owner 与 Manager 同时申请编辑锁，仅一人成功；过期锁及持新锁提交的旧来源文件均被拒绝，较新文件保持完整。
3. Manager 个人 metadata 变更仅见于 Asset；Owner 修改他人同类字段见于两个日志入口。角色变更保存原角色与新角色，实际权限在服务端立即生效。
4. 真实下载产生 requested 与 completed 记录；文件替换保留原快照，原文件提交者与保存快照的人分别显示。
5. 浏览器保留 Details／Versions／Comments 三标签；Activity 抽屉筛选、详情及关闭可用，未提交评论和原标签保留。
6. Owner 在浏览器删除测试资产后显示完整 7 天保护期，原上传者收到原因、期限及周期链接；已读不会批准清理。上传者降为 Collaborator 后仍可在浏览器 Object and restore，立即恢复，无需 Owner 批准。
7. 仅将专用测试删除周期的到期时间调整至过去，确认保护期内不领取清理任务、独立清理关闭时也不领取；启用后由实际后台任务清理当前文件及历史文件，完成状态及永久删除摘要仍在 Workspace 日志。
8. 验证结束后仅移除测试 Workspace、三个测试账号及其附属记录。再核对原有各表原字段内容、43 个存储对象的大小及 SHA-256，与部署前完全一致：4 个原账号、2 个原 Workspace、17 个原资产、3 个原版本、7 条原评论全部保留。新增字段按迁移初始化，不伪造旧事件；AI job 的维护用 updatedAt 不计入原数据指纹。

完整运行验收报告共 16 项通过（含测试数据清理）。此前后端 229 项中 228 通过、1 项可选真实 MP4 探测跳过；46 项真实 PostgreSQL 集成案例通过，包含真实 MinIO 回归；前端全套 39 suites／137 项通过。本阶段另修复新页面浏览器标题及有编辑资格时的提示文案，相关 3 suites／19 项回归及 production build 通过，修复后的前端已重新部署。

备份与证据目录：`C:/Newfolder/fyp/AssetManagementSystem/backups/governance-20261104-061431/`。内含：

- `database-before.dump`、`postgres-cold.tar.gz`、`minio-cold.tar.gz`：部署前数据库及对象卷备份；旧镜像保留为 `pre-governance-20261104` 标签。
- `preservation-verification.json`：最终原数据／存储核对全部匹配。
- `runtime-validation.json`：16 项真实流程结果，最终 stage 为 cleaned；`deployment-final.json`：服务、镜像及实际开关状态。
- `activity-validation.jpg`：浏览器中测试资产的 Activity 抽屉；截图对应已移除的测试资料。
- `ui-tests.log`、`frontend-build.log`、`build-contexts/`、`governance-runtime-check.cjs`：回归、构建及验收执行记录。

备份目录包含旧配置、账号散列及临时验证凭证，已通过根 `.gitignore` 排除，不应作为公开演示文件。回退仍遵守第 11 节：先停止清理和写入，再做兼容修复或成套恢复；不能直接运行不理解回收站状态的旧后端。永久清理无法通过应用自身撤销。
