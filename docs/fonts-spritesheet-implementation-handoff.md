# TTF／OTF 字体与 PNG Spritesheet：实施交接

日期：2026-11-12（Asia/Kuala_Lumpur）  
状态：供其他 Agent 执行的规划文档；本次仅新增文档，未修改系统功能。

## 1. 已确定范围

本轮补充字体资产类别和已有 PNG 的基础 2D 动画预览。保持现有颜色风格，电脑端优先、兼顾手机，并继承既有权限、版本、回收站及 audit 行为。

| 项目 | 本轮交付 |
| --- | --- |
| Fonts | 新增 `.ttf`、`.otf` 上传、原件管理、字体预览、技术 metadata、版本、评论与手动标签 |
| PNG spritesheet | 用户明确指定的等尺寸网格图片；设置帧尺寸、起始帧、帧数、FPS 与默认循环；播放／暂停／重置 |
| 字体 AI | 不新增 AI 风格标签；文件内名称、样式属于技术 metadata |
| Spritesheet AI | 基于代表帧的静态视觉内容建议，沿用 CLIP 与人工审核；不识别动作 |

不包含：PSD／Aseprite／Blender 源文件、字体编辑或转换、字体安装、字体系列多文件打包、Web 字体和字体集合、动态图集导入、图集编辑、动作识别、视频导出。FYP 报告在功能验收后另行修改。

首轮 spritesheet 仅支持普通静态 PNG，单文件、单个动画片段、等尺寸无间距网格、从左到右再从上到下读取。不自动把所有 PNG 判断为动画。

## 2. 当前代码依据与检查入口

文档生成时，前一轮文字资产改动已出现在代码中。此观察不等于已验证前一轮全部功能。实施前读取适用仓库指引与当前 diff，保留其他任务的未提交改动。

| 文件／模块 | 实施检查点 |
| --- | --- |
| `frontend/src/utils/textAssets.js` | 当前提供 assetTypeOptions；统一加入 Fonts，保留文字／媒体分类 |
| `backend/src/utils/textAssets.js` | 检查后端格式分类映射，避免前后端筛选不一致 |
| `frontend/src/components/assets/AssetFormatOptions.jsx` | 上传扩展名从 assetTypeOptions 派生；保留音频与 TGA 选项，接入 PNG 用途选择 |
| `backend/src/utils/modelPackage.js` | 字体校验、规范 MIME、PNG 配置校验入口；不得误入模型配套文件分支 |
| `backend/src/middleware/modelUpload.js` | 上传限制与文件处理 |
| `backend/src/controllers/assetsController.js` | 上传／新版本、metadata 更新、授权预览、AI 回写、下载 |
| `backend/src/models/asset.js` | 已有 metadata、revision、contentVersionId 等字段 |
| `backend/src/models/version.js` | 已有版本 metadata、原始文件信息及 contentVersionId；需核对真实 snapshot 流程 |
| `backend/src/services/assetEditSessions.js` | metadata 保存的编辑权限、锁、revision 与 audit；复用既有事务流程 |
| `backend/src/services/assetAiJobs.js` | 字体不进入通用图片／文字 AI；spritesheet 任务携带受版本约束的配置 |
| `backend/src/utils/assetThumbnail.js` | 字体默认图标与 spritesheet 缩略图策略 |
| `frontend/src/components/assets/AssetPreview.jsx` | 当前已有独立 TextAssetPreview；新增 FontPreview／SpriteSheetPreview 分派，避免继续堆积组件逻辑 |
| `frontend/src/components/versions/VersionHistory.jsx` | 从历史版本读取字体／spritesheet 信息，不能读当前配置替代 |
| `frontend/src/components/metadata/MetadataPanel.jsx` | 技术信息、手动标签、AI 能力说明 |
| `ai-service/worker.py`、`ai-service/clip_tags.py` | spritesheet 代表帧与标签汇总、词库、候选及任务状态 |

继续搜索卡片、列表、图标、搜索过滤、回收站、下载 MIME、regenerate、trial quota 及 API 文档中的格式判断。文件命名与模块拆分可按仓库习惯调整。

## 3. 字体格式与校验

- 新增 Fonts 类别，首轮仅单字体 TTF／OTF；检查真实 sfnt 结构、表目录及边界，不能只依赖后缀或浏览器 MIME。
- 字体集合 TTC／OTC、WOFF／WOFF2、位图字体 FNT 不在范围内，改后缀也不能通过。
- 第一阶段以常见静态轮廓字体为验收范围。检测到 variable／color 字体等尚未实现的变体，明确提示不在首轮范围，不能静默显示错误效果。以后可单独扩展默认实例／彩色字形支持。
- 建议字体原文件上限 20 MiB，作为本轮特定策略；不得影响其他类型的既有上限。解析设超时、表边界与内存预算，记录实际选择。
- 使用成熟字体解析库，不自行实现完整字体规范。可评估 fontTools 或适合当前部署的等价实现；在真实运行环境验证，不能只在开发机通过。
- MIME 规范为 `font/ttf`／`font/otf`，依据已验证格式确定；兼容上传时的 octet-stream。原件不重写、不转码、不自动安装到服务器或用户系统。
- 解析失败应在上传校验阶段清晰返回；存储／任务失败产生的临时文件按现有机制清理。

### 3.1 技术 metadata

至少尝试读取：字体 family、subfamily／style、full name、PostScript name、weight class、italic 标记、glyph 数量与 Unicode cmap 覆盖信息。缺少字段显示 Unknown／省略，不生成猜测值。

字体名称和厂商字段视为普通用户内容，安全显示，不作为 HTML、CSS 规则或路径直接拼接。内部加载 ID 使用系统生成的唯一值。

cmap 覆盖结果用于检查当前样本文字的字符，不一次把数万个字符渲染到界面。cmap 中包含某字符只说明存在映射，不等于证明整种语言或复杂组合排版完全支持。

若提取到版权／许可文字或链接，只按原文作为参考信息展示；不得自动标记“可商用”或从技术 embedding 标志推导法律许可。无需新增强制许可审批流程。

## 4. 字体预览与 AI 边界

- 使用授权的预览请求获取文件，再通过 FontFace／等价浏览器能力在独立样例区域加载；不得使用公开对象 URL 绕过 workspace 权限。
- 每个资产／内容版本使用唯一的内部 font family，避免同名字体或不同版本相互污染。字体仅应用于预览区域，不改变站点 UI 字体。
- 提供默认英文字母、数字、标点样例，以及用户可编辑的样本文字。建议输入上限 500 Unicode code points，字号 12–96 px；均为本地预览设置。
- 不额外合成不存在的粗体／斜体。初版只展示上传文件本身的样式，不提供虚假的样式切换。
- 基于 cmap 提示输入中缺少的可见字符；显示缺字清单／数量，允许 fallback 呈现但必须说明。忽略适当的空白控制字符；组合字符与 shaping 不能靠 code point 检查保证正确。
- 加载失败与缺字是两种状态：字体加载失败不得使用默认字体冒充成功。保留 metadata、手动标签和按权限下载。
- 字体加载期间显示状态；切换资产／版本时防止迟到结果覆盖，卸载时从 FontFaceSet 删除对应字体并释放资源。
- 第一阶段卡片使用 Fonts 图标与名称，无需生成服务端字体图片；避免为缩略图增加字体渲染部署依赖。
- 字体没有 AI 标签任务。显示 `AI suggestions are not available for fonts` 或隐藏不适用入口；不能永久停留在 Pending 或显示错误。metadata 读取不标成 AI 识别。
- `fantasy`、`retro`、`horror` 等用途标签由用户手动添加，不用 CLIP 看一张字体样例后宣称可靠风格分类。

## 5. PNG Spritesheet 配置

### 5.1 用途与配置结构

PNG 默认仍是普通 Image。上传时可以选择 `Use as spritesheet`；已有 PNG 可通过遵守编辑锁与权限的配置入口启用。普通图片浏览不强制填写动画参数。

建议存储结构如下，最终命名适配既有 metadata，不放入 `metadata.ai`：

```json
{
  "spriteSheet": {
    "schemaVersion": 1,
    "sourceContentVersionId": "current-content-version-id",
    "frameWidth": 64,
    "frameHeight": 64,
    "startFrame": 0,
    "frameCount": 8,
    "fps": 12,
    "loop": true,
    "order": "row-major"
  }
}
```

- `startFrame` 内部为 0-based；界面明确使用从 1 开始的帧编号并转换，不混用。
- `loop` 是保存的初始偏好；用户临时改变播放循环不自动保存。
- 首轮不支持 offset、margin、padding、旋转帧、trimmed frame、不同帧尺寸、每帧不同时间、多个命名动作或 JSON atlas 导入。
- 配置必须由服务端验证；拒绝未知可执行内容或任意路径，不能只依赖输入框限制。

### 5.2 网格规则与预算

设图片尺寸为 W×H，帧尺寸为 fw×fh：

```text
columns = W / fw
rows = H / fh
capacity = columns * rows
frameIndex = startFrame + playbackFrame
x = (frameIndex % columns) * fw
y = floor(frameIndex / columns) * fh
```

- W、H 来自服务端真实图片解码。fw／fh 为正整数且不大于原图尺寸；W、H 必须能分别整除 fw、fh。
- startFrame 为非负整数，frameCount 为正整数，并满足 startFrame + frameCount ≤ capacity。允许最后一行有未选中的格子。
- FPS 首轮为整数 1–60；建议 frameCount 最多 256，单个 spritesheet 解码预算最多 16,777,216 像素，原文件仍不超过现有 PNG 主文件大小限制。
- 解码时检查 APNG／多帧 PNG，本轮 spritesheet 模式只接受单幅静态 PNG；不要把 APNG 原生帧与网格帧混合。
- 以上预算是项目初版选择。对已有超预算普通 PNG，保持原有管理行为，只阻止启用本轮 spritesheet 模式，不回溯删除文件。
- 配置无效时保留源图可查看，显示具体字段错误；不能静默缩减帧数、猜测布局或播放错帧。

## 6. Spritesheet 播放与保存行为

- 提供 `Animation / Sheet` 切换，默认暂停；Sheet 显示原始整图，Animation 显示单帧。
- 控件至少包含播放／暂停、重置、帧位置／拖动选择、循环；像素画默认采用 nearest-neighbor 显示，并提供合适的适应容器缩放。
- 允许查看当前帧编号与总帧数。单帧素材可显示，但播放控件禁用或隐藏。
- 按经过时间计算帧位置，不能把 requestAnimationFrame 次数当作 FPS。非循环播放停在最后一帧；切换素材或隐藏页面时暂停，恢复后不意外跳过整个动画。
- canvas 只裁切已解码图片，避免给每一帧预生成完整 bitmap 数组；切换／卸载时停止 animation loop、释放 image bitmap 与对象 URL。
- 图片透明区以现有风格的棋盘格／背景区分，不改变全站颜色风格。手机控件可换行，画布不撑出页面。
- 预览控件、字号、样本文字、当前帧、临时速度／循环都是本地状态，不写 metadata、不产生 audit。
- 帧尺寸、起始帧、帧数、默认 FPS／loop 的持久化使用明确 Save；有未保存修改时沿用现有离开提示，不每改一个字段就提交。
- 配置保存需要原有修改权限、Start Editing 锁、revision 检查和事务；新增一个有意义的配置更新 audit 事件，包含精简 before／after，不记录播放帧。

## 7. 版本与配置绑定

- 帧配置跟随文件版本，不能仅保存为当前资产的全局设置。创建历史版本时复制当时的配置，历史／回收站预览读取该记录自己的配置。
- 上传新 PNG 版本时，可以预填旧配置，但必须按新图片尺寸重新校验。只有通过校验并由更新提交保存后，才绑定新的 contentVersionId。
- 新图不兼容时要求用户调整配置或明确改成普通 Image；不能无提示沿用旧参数。替换成其他类型时清除当前 spritesheet 配置，保留历史版本原配置。
- 在同一文件上修改配置属于 metadata 更新，不伪造新的文件上传版本；递增既有 revision，保留 audit。原本的历史文件版本不能被修改。
- 使用规范化配置 hash／配置 revision 加源 contentVersionId 绑定预览和 AI 任务。只检查文件名不足以防止“文件未变但配置已变”的旧结果回写。
- 配置更新时使用字段级合并，不能覆盖 textAnalysis、audio、model 或其他 metadata；字体技术 metadata 同样按版本隔离。

## 8. Spritesheet AI 标签

- 普通 PNG 保持现有 CLIP 流程。已保存为 spritesheet 的 PNG 改为按保存配置提取代表帧，不把整张重复网格直接当作唯一主体图。
- 第一阶段最多取选定动画的首、中、末三帧；去掉重复索引，透明空帧跳过。取样策略确定且可复现，只有一帧时正常分析该帧。
- 透明背景采用与现有图片 AI 一致的合成规则；小图可按像素画规则放大用于输入，不修改原件。
- 使用同一图片词库／能力约束；候选按既有相似度规则过滤、去重并汇总。建议按词条对有效帧分数求均值后排序，记录汇总方法；不要把 CLIP 分数当概率。
- 结果仅代表静态视觉内容，例如角色／物体类别；不新增 walking、jumping、attacking 等动作识别承诺，也不把用户命名或 FPS 当 AI 识别结果。
- 全透明、无有效帧或低置信度允许零建议，并显示正常的无结果原因。解析／模型故障单独报错，不影响原件保存与人工管理。
- 候选由用户接受／拒绝后进入正式标签；搜索不将未接受候选当正式标签。regenerate 不删除手动或已接受标签。
- 配置保存使旧候选失效；初次上传按现有流程排队，后续配置编辑不必自动反复运行 AI，显示需要重新生成的状态。
- 任务快照记录源文件、contentVersionId、规范化配置 hash 与取样索引；回写同时校验当前源和配置，拒绝旧任务迟到覆盖。
- 不自动重跑所有 PNG。只有明确启用 spritesheet 或主动 regenerate 的资产采用此逻辑。

## 9. 分类、权限与生命周期

- Fonts 是新主类别；spritesheet 仍归 Image，附加 Sprite sheet 徽标／用途信息。初版无需新增与 Image 互相冲突的主类别。
- 卡片可以保留整张 sheet 缩略图；动画预览在详情中提供，不要求列表自动播放，也不要求新增服务器帧缩略图任务。
- Manager 仅修改自己上传资产；Owner 按既有治理规则操作；Collaborator 可预览／评论但无下载入口或下载 API 权限。
- 浏览器预览字体／图片需要获取相应内容，沿用现有受保护预览边界；不宣称禁止下载按钮能防止用户提取已显示内容。
- 字体、PNG 原件、历史版本及任何派生资源全部使用既有授权、回收站、恢复、purge、配额和清理流程。
- 字体加载与播放只产生正常预览请求，不新增每次按键／播放操作的 audit 事件。
- 不回退文字资产分类与预览、条件音频转录、GLB／FBX 动画和 TGA 配套贴图功能。

## 10. 实施步骤与交付

1. 检查当前仓库改动与规则，明确类型映射、metadata schema、内容版本快照和任务身份协议。
2. 加入字体校验、metadata、Fonts 分类及授权下载，完成字体预览和资源释放。
3. 加入 PNG spritesheet 模式、服务端配置校验、保存权限与 audit；完成历史配置快照。
4. 完成单片段网格播放、原图切换、响应式布局及异常提示。
5. 接入代表帧 CLIP、配置 hash、候选审核与旧任务保护；字体 AI 显示为不适用。
6. 运行对应测试与人工验收，更新格式支持矩阵、API／功能文档、部署依赖及已知限制。报告修改另行进行。

不因任务可拆分就覆盖其他 agent 的文件或回滚工作。完成后列出实际实现项与检查结果；本文本身不是完成证明。

## 11. 验收矩阵

| 范围 | 通过条件 |
| --- | --- |
| 字体基础 | 至少一个 TTF 和一个 OTF 静态轮廓字体上传、分类、原件下载、metadata 与预览成功 |
| 字体变体／坏文件 | 集合／改后缀文件、损坏表目录、越界、超预算和未支持字体变体有明确错误 |
| 字体显示 | 自定义样本文字／字号可用；缺字有提示；加载失败不冒充 fallback 成功；UI 本身字体不变 |
| 字体隔离 | 同 family 的不同版本不串用；切换／卸载释放 FontFace；字体 AI 无永久 Pending |
| PNG 基本 | 普通 PNG 不出现强制配置；横条、竖条、矩阵 sheet 均按约定顺序播放 |
| 配置边界 | 0／负数／小数尺寸、无法整除、起始帧越界、超帧数／FPS、APNG、超像素预算被正确处理 |
| 播放 | 暂停／重置／循环／拖动帧、单帧及非循环末帧正确；页面隐藏与切换资产后不残留播放 |
| 配置保存 | 预览不写入；Save 才提交；无权限／缺锁／旧 revision 保存失败；取消不改变原配置 |
| 版本／恢复 | 不同布局的两个 PNG 版本分别使用自己的配置；新布局不兼容有提示；回收站预览与恢复正常 |
| AI | 首中末取样正确；透明帧跳过；低置信度允许为空；不把技术 metadata 当动作识别；接受／拒绝可用 |
| 配置竞态 | 同文件配置改变后旧 AI 回写被拒绝；新文件版本同样保护；手动／已接受标签不被删除 |
| 多角色 | Manager、Owner、Collaborator 权限与下载／预览边界不变；字体预览资源不能跨 workspace 读取 |
| UI／资源 | 桌面与至少一个手机环境可用；大字号／宽 sheet 不撑出页面；多次切换无持续增长的动画循环或字体注册 |
| 回归 | 文字分类、Markdown／表格预览、GLB／FBX 动画、TGA、OGG 和无语音音频状态正常 |

字体样本使用可合法测试／分发的文件；spritesheet 使用自制或明确许可素材。记录字体轮廓类型、字符覆盖样例、图片尺寸／帧配置、目标浏览器与测试结果。

自动测试重点覆盖配置数学、权限／版本事务、AI 配置竞态、格式校验和状态；浏览器人工检查字体渲染与动画效果。纯说明文字不增加镜像测试。

## 12. 参考依据

- [Godot 字体使用](https://docs.godotengine.org/en/stable/tutorials/ui/gui_using_fonts.html)：字体输入类型与使用背景。
- [FontFace API](https://developer.mozilla.org/en-US/docs/Web/API/FontFace)：按需加载与隔离字体预览。
- [fontTools TTFont](https://fonttools.readthedocs.io/en/latest/ttLib/ttFont.html)：字体表、metadata 与字符映射检查的可选实现。
- [Aseprite spritesheet](https://www.aseprite.org/docs/sprite-sheet/)：等尺寸网格与帧组织背景。
- 前一轮交接：`docs/text-assets-expansion-implementation-handoff.md`、`docs/glb-tga-ogg-ai-implementation-handoff.md`。

本文件中的首轮范围、20 MiB 字体上限、帧数／FPS／像素预算等属于项目实施选择，不是格式标准上限或已完成的性能验证。调整预算需在交付记录写明理由和实测结果。
