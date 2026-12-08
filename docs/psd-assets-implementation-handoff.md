# PSD 美术源文件管理：实施交接

日期：2026-11-12（Asia/Kuala_Lumpur）  
状态：供其他 Agent 实施的规划文档；本次只新增文档，未修改功能代码。

## 1. 已确认目标

将 PSD 作为可编辑美术源文件纳入资产库：完整保存原件，查看文件已保存的合成画面和只读图层信息，并通过现有 CLIP 生成视觉标签建议。

| 项目 | 首轮交付 |
| --- | --- |
| 格式 | 标准 `.psd`，RGB、8 bits/channel；不包含 PSB |
| 分类 | Images，附加 PSD／Source artwork 标识；不新增独立主类别 |
| 管理 | 上传、原件下载、版本、评论、手动标签及既有治理功能 |
| 预览 | 优先读取文件已保存的 merged composite，生成 PNG 预览与缩略图 |
| 图层 | 只读名称、类型、分组、保存的可见性；默认折叠 |
| AI | 合成画面交给 CLIP，候选经人工审核；无合成画面则跳过 |

不提供在线 PSD 编辑、图层显隐交互与重新合成、图层导出、逐图层 AI、智能对象编辑、PSD 动画、文字提取／全文搜索、OCR 或摘要。不将 PSD 自动作为模型配套贴图。

保持现有颜色风格、桌面优先、手机基本可用。本轮不修改 FYP 报告；完成后记录实际支持范围，供报告同步。

## 2. 当前代码依据与入口

实施前阅读适用仓库指引及当前 diff，保留其他任务的未提交修改。现有代码已出现 PDF、文字、字体、spritesheet 和其他媒体扩展；不能用旧文件覆盖这些工作。

| 入口 | 修改／核对方向 |
| --- | --- |
| `backend/src/utils/modelPackage.js` | allowlist 与专用校验分派；PSD 不进入 inspectRaster、inspectText、OBJ／FBX package 分支 |
| `backend/src/utils/textAssets.js`、`frontend/src/utils/textAssets.js` | Images 格式映射、known extensions 和非文字排除；分类与解码能力分离 |
| `frontend/src/components/assets/AssetFormatOptions.jsx` | 上传允许扩展名从类别派生；保留音频、TGA、PNG spritesheet 选项 |
| `frontend/src/components/assets/AssetPreview.jsx` | 新增 PSD 专用分派，必须在通用 image/* 路径之前判断 |
| `frontend/src/components/metadata/MetadataPanel.jsx` | PSD 技术信息、图层摘要、预览／AI 状态 |
| `frontend/src/components/versions/VersionHistory.jsx` | 使用历史原件、对应预览和图层 metadata |
| `backend/src/controllers/assetsController.js` | 上传／更新、候选回写、源版本验证、授权预览／下载 |
| `backend/src/utils/assetThumbnail.js` | 当前主要是普通图片解码；PSD 使用专用派生图，不能直接把原件交给 sharp |
| `backend/src/utils/pdfAsset.js`、`pdfAnalysis.js` | 可参考隔离校验、结果验证等模式，但 PSD 结果需要独立 schema |
| `backend/src/services/assetAiJobs.js` | 先确认实际 job 类型支持；不要因服务名通用就假定全部媒体可直接复用 |
| `backend/src/utils/searchQuery.js` | Images 过滤、metadata 查询、候选／已接受标签语义 |
| `ai-service/worker.py` | 新增 PSD 专用分支及源版本验证，避免落入普通图片流程 |
| `ai-service/clip_tags.py` | 复用图片词库、阈值、候选协议和透明背景处理 |

同时检查卡片、图标、下载文件名／MIME、回收站、purge、试用配额、regenerate 与 API 文档。建议新增独立 PSD processing／analysis 模块，避免继续扩大 worker 条件分支。

## 3. 格式验证与处理预算

- 使用 `psd-tools`，固定实际验证版本并在部署容器验证。不能仅在开发机 pip 安装成功就宣称部署完成。
- 实际检查 `8BPS` 签名、PSD version 1、结构与长度、画布尺寸、depth 和 color mode；PSB version 2 即使改为 .psd 也要拒绝。
- 首轮允许 RGB、8-bit，CMYK／Lab／Grayscale、16／32-bit 及其他变体明确提示不在本轮范围。这是项目选择，不是库能力声明。
- MIME 规范为 `image/vnd.adobe.photoshop`；允许浏览器以 octet-stream 上传，通过解析后纠正 MIME。不得只依据 MIME 接受。
- 图层中存在文字、调整图层、效果或智能对象，不自动构成拒绝理由：若文件提供可用合成图，仍可按该画面预览。系统不重新实现这些图层的效果。
- 合法、预算内但没有合成图的 PSD 仍可保存；真正损坏、无法验证或超限的输入明确失败，不能一律当作“无预览”。

建议初版预算：

| 项目 | 起始策略 |
| --- | --- |
| 原文件大小 | ≤ 50 MiB，沿用现有非视频主文件范围 |
| 画布像素 | ≤ 16,777,216；宽高均为正，单边 ≤ 16,384 px |
| 图层结构 | 最多 1,000 个图层／分组节点、分组深度最多 32 |
| 解析／预览子任务 | 60 秒超时，独立进程有明确内存上限；部署时根据样本确定并记录 |
| 派生详情预览 | 最长边 ≤ 2048 px，保持比例和透明度 |
| 缩略图 | 复用现有卡片尺寸预算，从详情预览派生 |
| CLIP 输入 | 复用现有模型输入处理，不改写原件 |

预算须前后端／worker 一致。图层节点检查应尽早进行，并启用所选库版本提供的结构／分配限制；不能等无限量解析完成后才计算图层数。

源文件小、输出预览小都不能保证解码内存小。先解码大画布再缩小的峰值内存必须被限制。原生／复杂解码使用可终止的隔离进程，超时能实际结束任务。

不访问智能对象外部链接、文件路径或网络资源，不提取／执行嵌入内容，不加载外部字体来重建画面。图层名称等作为不可信普通文字展示。

## 4. 合成图提取与回退策略

### 4.1 主路径

1. 验证并读取技术 metadata 与有界图层树。
2. 检查 `PSDImage.has_preview()`；仅在有真实 merged data 时读取已保存合成图，例如 `topil()`。
3. 按嵌入 ICC profile 做经验证的 sRGB 转换，保留 alpha；无 profile 时记录采用的假设，不承诺色彩校准级一致性。
4. 生成私有 PNG 详情预览和缩略图，供前端与 AI 使用。

`has_preview()`、`topil()` 等行为须以锁定版本为准。不要不加区分地调用 `composite()`，因为它可能在没有合成数据时重新合成图层，进入本轮未支持的渲染范围。

### 4.2 回退矩阵

| 文件情况 | 前端 | AI |
| --- | --- | --- |
| 可用的已保存合成图 | 正常详情预览与缩略图 | 运行 CLIP |
| 无合成图，只有嵌入 thumbnail | 缩略图可用于卡片；详情明确“仅有嵌入缩略图”，可显示实际低分辨率图 | 跳过，不将小缩略图自动放大当可靠输入 |
| 无合成图也无 thumbnail | PSD 图标、metadata、图层列表和正常原件管理 | skipped_no_composite |
| 解析通过，但合成图解码／色彩转换失败 | 显示具体预览处理错误，保留可用 metadata 与原件 | skipped_preview_failed／等价原因 |
| 合成图完全透明 | 显示透明画布，不判定文件损坏 | 正常跳过或零建议，说明无可见内容 |

缺少预览是正常支持状态，不与损坏文件或 worker 故障混为一谈。用户可在制作软件中重新保存带兼容合成预览的文件，再上传新版本；系统不代替用户重写源文件。

预览表示“文件内保存的合成画面”，不承诺验证它与每个图层的当前内容完全一致。不要将嵌入 thumbnail 与 full composite 都标记成同一来源。

## 5. 原件、技术 metadata 与图层列表

- 原始 PSD 字节完整保存，下载仍返回 PSD。派生 PNG 不替代原件、不创建用户内容新版本。
- 技术字段至少包含 canvas width／height、color mode、bit depth、是否有合成预览、是否有 thumbnail、预览来源与状态。
- 区分非分组图层数、分组数、节点总数；不能混用不同统计口径。
- 图层列表提供：名称、类型、分组层级、文件保存的可见性。若展示“最终是否可见”，必须结合父分组状态；否则明确为图层自身可见性标记。
- 节点 ID 使用版本内稳定路径／索引，不以名称唯一标识；不同图层可能同名。
- 列表只读、默认折叠，内部滚动；无显隐开关、重命名、拖拽、删除或图层图像导出。
- 大列表按需获取，主列表／卡片接口仅返回简要计数与状态，不附带完整图层树或二进制数据。
- 隐藏图层名称仍是文件结构信息，不是 AI 建议；不自动将图层名转换为标签或文字全文索引。
- 图层文本内容、智能对象载荷、附件、原始 Photoshop 描述块等不送前端，不默认加入搜索。

建议结果组织（名称可适配既有 schema）：

```json
{
  "psd": {
    "sourceContentVersionId": "source-version",
    "width": 2048,
    "height": 2048,
    "colorMode": "RGB",
    "bitDepth": 8,
    "layerCount": 12,
    "groupCount": 2,
    "preview": {
      "status": "ready",
      "source": "embedded_composite",
      "width": 2048,
      "height": 2048
    },
    "processorVersion": "psd-v1"
  }
}
```

示例不要求直接照抄字段。技术信息不放入 metadata.ai，不依赖用户接受 AI 候选后才可展示。

## 6. CLIP 与候选审核

- 仅对成功读取的完整合成画面生成视觉建议；输入是规范化预览图，不是 PSD 原字节，不分析每个图层。
- 透明背景沿用现有图片 AI 的一致合成方式。metadata 记录来源为 embedded_composite、源版本和处理版本。
- 复用图片词库和置信筛选，不声称理解隐藏图层、制作步骤、素材许可、图层语义或 PSD 动画。
- 图层叫 Sword 不等于 AI 识别到剑；不得把文件名／图层名作为视觉检测结果混入 imageTags。
- 低置信度允许零条候选，不为凑数量强制输出。CLIP 分数不是正确率，不显示为概率保证。
- 候选进入 pendingAiResult 或现有审核协议；接受／拒绝、去重与已保存标签搜索沿用现有机制。
- regenerate 不删除用户手动或已接受标签；新候选不能绕过审核直接写入正式标签。
- 分别表达 previewStatus 和 aiStatus：预览就绪、AI 失败时仍可查看；无合成图时 AI 为正常跳过，不显示永久 Pending。
- metadata 更新使用验证后的字段合并，不整块替换资产的其他字段。

## 7. 前端预览、分类与下载

- PSD 归 Images，显示 PSD／Source artwork 徽标。识别真实 originalname／验证格式，不依赖可编辑的显示名称。
- AssetPreview 先检测 PSD，再处理通用 image/*。不能让浏览器 `<img>` 直接请求 PSD 原件后显示坏图。
- 用私有派生 PNG 显示详情，支持缩放／适应容器与透明棋盘格；明确是合成预览。
- 未生成时显示处理中；缺合成图、仅 thumbnail 和处理失败分别说明。不能无提示用旧版本预览占位。
- 用户下载按钮返回原始 PSD；本轮不新增导出 PNG 或导出图层按钮。
- Collaborator 仍可预览／评论，无下载入口或下载 API 权限；派生图继承原资产授权，不能成为公开资源。
- 只读图层面板在手机上可折叠，不撑高整个页面；保留现有色彩与文字可阅读性。
- 切换资产／版本时取消请求、释放对象 URL，并防止迟到响应替换当前预览。

## 8. 任务、版本与生命周期

- 上传完成后按现有体系排队；PSD 技术提取／预览与可选 AI 阶段应能区分，不能因 AI 配额不足而永远没有基础预览。
- 任务绑定 assetId、sourceFilename、contentVersionId、request／job ID、processorVersion 和词库快照；worker 回写使用既有鉴权并验证全部相关身份。
- 预览和图层 metadata 按源内容版本隔离。新版本上传后重新生成，历史预览读取历史结果，不能用当前图层树替代。
- 同文件 regenerate 的旧任务也必须被 request ID 排除。结果只在事务校验仍为有效任务后发布。
- 派生文件先写 job 私有暂存，成功发布后再供读取；重试幂等，失效／失败任务清理 orphan 对象。
- 上传新文件时不能继续将旧候选或旧预览显示为当前文件结果；同版本重试可保留仍有效预览并标明状态。
- Manager 仅修改自己上传资产，Owner 按现有治理规则操作；锁、revision、评论、audit、trial quota 与存储规则不变。
- 回收站中仅授权视图可访问原件／派生图／图层信息；永久删除时清理其版本关联派生资源，检查共享引用后再移除对象。
- 首轮每个 PSD 是独立资产，不自动把其导出 PNG 当作新版本，也不自动建立源文件关联网络。

## 9. 实施顺序

1. 核对现有格式映射、权限、job 协议、派生资源与版本结构，确定处理预算和锁定依赖。
2. 实现 PSD 格式校验与技术 metadata，接入 Images 分类和原件管理。
3. 实现已保存合成图提取、thumbnail 回退、私有派生资源及各分支状态。
4. 实现 PSD 专用预览、只读图层树、历史版本和回收站预览。
5. 接入 CLIP 候选、无预览跳过、审核与旧任务保护。
6. 验证权限／生命周期／部署，更新格式支持矩阵、API 与功能说明；整理已完成和未支持范围。

不以“扩展名允许上传”作为完成证明，不在本轮扩大到图层编辑或重新渲染。

## 10. 验收矩阵

| 范围 | 必须通过的案例 |
| --- | --- |
| 格式与预算 | 合法 RGB 8-bit PSD；假扩展名、PSB、CMYK、16／32-bit、损坏／超限输入有清晰结果 |
| 原件 | 上传与授权下载字节一致；生成 PNG 不改变原 PSD、不创建伪新版本 |
| 合成预览 | 带合成图的普通、透明、含文字／效果图层 PSD 正常读取已保存画面，不依赖重新合成 |
| 回退 | 无合成图但有 thumbnail、两者皆无、解码失败分别显示；合法无预览文件可正常管理 |
| 色彩／透明 | sRGB 与带 ICC 样本检查颜色转换；透明区域正常；全透明不算损坏且不强制生成标签 |
| 图层树 | 嵌套分组、同名图层、隐藏父分组、文字／智能对象类型；计数口径一致，不取外部资源 |
| AI | 有合成图才分析；候选可接受／拒绝；零建议、失败、跳过状态正确；图层名不冒充识别 |
| 权限 | Manager 无法改他人资产；Collaborator 可预览／评论但不能下载原件；派生图及历史接口不跨 workspace |
| 版本竞态 | 新旧版本画面与图层信息各自正确；旧 job／旧 regenerate 不能覆盖当前结果 |
| 回收站／清理 | 删除后常规视图不可访问，授权回收站预览及恢复正常，purge 清理正确且不误删仍有引用对象 |
| 隔离 | 大结构／超时不会拖垮其他 worker；临时文件及失败派生图被清理，AI 故障不删除原件 |
| UI | 桌面与至少一个手机环境正常；长图层列表默认折叠、独立滚动；切换版本无旧图残留 |
| 回归 | PDF、文字／数据、字体、spritesheet、GLB／FBX、TGA 及音频／视频保持现有行为 |

使用自制或明确许可的 PSD 样本，记录保存工具、是否包含合成数据、颜色模式、图层种类与实际结果。自动检查覆盖格式／预算、状态、权限、版本竞态和清理；合成预览与颜色用样本人工检查。无需为纯说明文字添加镜像测试。

## 11. 参考资料与交付说明

- [psd-tools 安装与支持范围](https://psd-tools.readthedocs.io/en/latest/)
- [PSDImage API：has_preview、topil、thumbnail、解析预算](https://psd-tools.readthedocs.io/en/latest/reference/psd_tools.html)
- [psd-tools 官方仓库](https://github.com/psd-tools/psd-tools)
- 前一轮交接：`docs/pdf-assets-implementation-handoff.md`、`docs/fonts-spritesheet-implementation-handoff.md`。

最终交付记录列出实际依赖版本、部署步骤、预算、验收结果及限制，特别说明预览来源和未支持变体。本规划中的预算为项目初版选择，不是 PSD 标准限制或已完成的性能验证。
