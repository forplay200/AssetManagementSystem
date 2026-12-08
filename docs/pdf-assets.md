# PDF 资产：实际实施范围

日期：2026-11-12。依据 `docs/pdf-assets-implementation-handoff.md` 实施；本文记录实际完成内容，供 FYP 报告同步。

## 已实现

| 功能 | 实际行为 |
| --- | --- |
| 上传校验 | `.pdf`，文件头须含 `%PDF-`，再由后端在受限子进程（`prlimit`：1 GiB 内存、30 s CPU、30 s 墙钟）用 pypdfium2 实际打开并读页数。拒绝加密（含仅 owner 密码的权限加密）、空文件、0 页、无法解析、超过 500 页；50 MiB 上限沿用非视频主文件。MIME 规范为 `application/pdf`，原件字节不改写。 |
| 分类 | 归入 Documents 筛选；前后端都不会把 PDF 当 UTF-8 文本解码。 |
| 预览 | PDF.js 6.5.438（≥ 4.2.67，含 CVE-2024-4367 修复），只渲染当前页的单个 canvas（像素上限 16,777,216，devicePixelRatio ≤ 2），页码导航、缩放、适应宽度；注解、表单、XFA、脚本均不启用，外链不可点击。沿用现有当前／历史版本／回收站受保护预览接口。PDF 响应附带 `Content-Security-Policy: sandbox; default-src 'none'` 与 `nosniff`。`?pdfPage=N` 可直接打开某页。 |
| 缩略图 | 后端子进程渲染第 1 页（最长边 640 px）→ sharp 转 WebP 并缓存；失败时卡片显示文档图标。最多 2 个 PDF 子进程并发，另有 8 个排队位；前端对 503 短暂重试。 |
| 视觉 AI | AI worker 在独立子进程（`RLIMIT_AS` 1.5 GiB、CPU/墙钟 60 s）渲染首、中、末页（去重，最长边 2048 px，单页 ≤ 4,194,304 像素，应用 /Rotate，白底），复用图片词库与阈值的 CLIP 分类。每个候选保留来源页码；跨页取最大分（`max-across-sampled-pages-v1`），界面说明这是"抽样页面"而非全文主题。 |
| 文字提取 | 前 20 页顺序提取，LF 换行，去除控制字符，UTF-8 总量 ≤ 2,097,152 字节（含页间 2 字节分隔），按字符边界截断并标记最后一页部分提取。区分已扫描页、有文字页、失败页、未扫描页与达到上限原因。不做 OCR。 |
| 关键词 | 提取文字按 `txt` 交给现有 `analyze_text`，继承其预算与英文限制；中文等显示 `skipped_unsupported_language`，正文仍可查看和搜索。不生成摘要。 |
| 数据 | 新表 `AssetDocumentPages`（assetId + contentVersionId + pageNumber 唯一，`ON DELETE CASCADE`）。`metadata.pdf` 只存处理状态，服务端拥有，元数据编辑不能改写。候选走 `pendingAiResult`，逐条审核；接受的标签在 `metadata.pdf.acceptedTags` 记录来源（页面图像页码／文字关键词）。 |
| 任务与竞态 | 队列 `jobType: pdf_analysis`，快照 requestId、文件名、contentVersionId。回写校验请求 ID、源文件名与 `X-AI-Content-Version-Id`；标签编辑导致的 revision 变化不丢弃同一文件版本的正文。同版本重新生成在一个事务里替换正文；失败的重跑保留上次正文并显示提示。新文件版本总会得到新的 contentVersionId。 |
| 内容搜索 | 搜索页新增"Document content"（参数 `documentContent`，≤ 200 字符）。数据库内参数化 ILIKE（通配符按字面匹配），只匹配当前活动资产的当前 contentVersionId，结果按资产合并，最多返回 3 个命中页及节选，界面以纯文本高亮；点击结果在首个命中页打开。中文子串可匹配；不是语义或分词搜索。 |
| 面板 | MetadataPanel 新增 PDF 区块：页数、文件自带标题／作者（忽略 "untitled" 等占位值）、实际分析页码（可点击跳页）、文字覆盖与截断说明、关键词状态、按页加载的折叠正文（单次最多 200,000 字符）。建议列表标注"Page image · p. …"或"Text keyword"。历史版本预览显示该版本自己的 PDF 结果。 |
| 清理 | 硬删除与回收站永久清理都会删除正文记录；表外键另有级联删除。 |

## 界面优化（第二轮）

- 查看器默认"整页"显示，可切换"适应宽度"；放大缩小在两种模式上叠加。查看器获得焦点后可用 ←/→、PageUp/PageDown、Home/End 翻页。
- 手机上工具栏压缩为一行（按钮 32 px，百分比在小屏隐藏）；加载完成后不再保留固定最小高度。
- 历史版本里的小查看器可切换为大查看器。
- PDF 区块新增"在提取文字中查找"：后端 `GET …/document-pages?find=`（≤ 200 字符，只查该文件版本、最多返回 50 页节选），结果高亮，点击即在预览与正文面板中打开该页，并说明只扫描了哪些页。
- 分析完成时详情页自动加载 PDF 结果，不必再点 Refresh results。
- 资源库卡片和列表显示"PDF · N pages"；内容搜索结果在只扫描了部分页面时注明"Searched pages 1–20 of 85"等覆盖范围。

## 依赖与部署

- 后端镜像：`apk add python3 py3-pip`，`pip install --break-system-packages pypdfium2==5.15.2`（musllinux wheel）；脚本 `backend/scripts/pdf_inspect.py`。可用 `PDF_PYTHON` 指定解释器。
- AI 镜像：`ai-service/requirements-pdf.txt`（pypdfium2==5.15.2）。可调 `PDF_CHILD_SECONDS`、`PDF_CHILD_MEMORY_MB`。
- 许可证：pypdfium2 为 BSD-3-Clause／Apache-2.0；wheel 在 `pypdfium2-*.dist-info/licenses/` 附带 PDFium 及依赖许可证，分发镜像时需保留。PDF.js 为 Apache-2.0（`public/pdfjs/LICENSE`）。
- 前端：`pdfjs-dist@6.5.438`。`npm start`／`npm run build` 前自动运行 `scripts/copy-pdf-worker.js`，把 worker、CMaps、standard fonts、WASM、ICC 原样复制到 `public/pdfjs/`（已加入 `.gitignore`）。worker 不能经 CRA/Babel 打包，否则生产环境无法加载。nginx 为 `/pdfjs/` 设置 `.mjs`、`.wasm` 的 MIME。
- 数据库：启动时运行 `20261112000000-add-pdf-document-pages`；全新数据库由 sync 建表。

## 验证记录

- 自制样本：`ai-service/tests/fixtures/pdf/make_fixtures.py`（概念图、25 页风格指南、中英混排、2 MiB 截断、旋转页、2／3 页、两种加密、损坏、伪装、0 页）。
- 后端：`pdfAssets.test.js`（真实 pypdfium2 校验与缩略图、结果校验、搜索 SQL 结构）与 `pdfAssets.integration.test.js`（PostgreSQL：回写、旧请求拒绝、重新生成、失败保留、当前版本／工作区隔离、通配符、中文、历史版本正文、接受来源、元数据防改写）。集成测试需 `TEST_PDF_DATABASE_URL=postgres://…@localhost/pdf_test`。
- Python：`tests/test_pdf_processing.py`（页选择、UTF-8 截断、20 页范围、2 MiB 上限、旋转、中文、加密／损坏、超时／崩溃、来源与部分失败）。
- 浏览器：Chromium 桌面与 iPhone 13 视口实测上传、缩略图、翻页、中文渲染、正文面板、内容搜索跳页、历史版本预览。QA 环境的 CLIP 与 KeyBERT 为替身，模型输出质量未在此验证；部署容器内 pypdfium2 wheel 也需在实际镜像中再确认。

## 未包含

抽样页面的证据缩略图（视觉建议目前只标页码，可点击跳页）、OCR、摘要、PDF 编辑／表单／签名／附件、PDF 内脚本、布局或表格还原、翻译、解锁加密、全历史内容搜索、语义或分词搜索、页面证据图存储。
