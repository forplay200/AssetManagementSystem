# GLB、基础动画预览、TGA、OGG 与 AI tagging 实施交接

日期：2026-11-12（Asia/Kuala_Lumpur）  
状态：供其他 Agent 执行的规划；本文生成时未实施以下功能。

## 1. 已确定目标

增加 GLB、TGA、OGG Vorbis，并接入现有资产上传、预览、版本管理、AI 建议及人工审核流程。扩展现有 FBX 与新增 GLB 的基础动画预览。

用户明确同意：音乐和音效不应强制产生 transcript 或文字摘要。此改进同时适用于现有 MP3／WAV 和新增 OGG，不能仅修正 OGG。

保持现有颜色风格，电脑端优先、兼顾手机。此次不修改 FYP 报告；实现并验收后再同步报告。不要顺带删除 GIF 或增加其他格式。

| 资产 | 第一阶段功能 | AI 范围 |
| --- | --- | --- |
| GLB | 自包含 glTF 2.0 二进制文件；模型、材质预览；文件内动画播放；技术 metadata | 静态模型代表图的 CLIP 标签建议 |
| FBX | 在现有模型预览上加入文件内动画播放 | 保持现有静态模型 AI 范围 |
| TGA | 原文件保存、图片预览、技术 metadata；作为 OBJ／FBX 配套贴图 | 图片解码后复用 CLIP；技术贴图允许不产生语义建议 |
| OGG | 首轮仅 Ogg Vorbis；音频播放、技术 metadata | YAMNet 声音标签；有语音且适用时转录和提取关键词 |

本轮不包含：模型／骨骼编辑、动画重定向、自动动作识别、动画质量评分、视频音轨 AI、PSD／Blender 源文件支持、引擎原生资产集成。

## 2. 当前代码依据与修改入口

以下是文档生成时检查到的状态。仓库已有大量未提交改动，实施者必须保留，不能 reset、覆盖或将其他工作的变化混入本任务。

| 入口 | 当前情况／需要检查的修改 |
| --- | --- |
| `backend/src/utils/modelPackage.js` | allowlist 没有 GLB／TGA／OGG；模型分支仅 OBJ／FBX；配套贴图按 PNG／JPEG 解码校验 |
| `backend/src/utils/modelReferences.js` | 配套文件识别、路径绑定与贴图扩展名 |
| `backend/src/middleware/modelUpload.js` | multipart、文件限制和配套文件入口 |
| `backend/src/controllers/assetsController.js` | 上传、更新、AI 回写及文件读取；检查版本与权限链路 |
| `backend/src/services/assetAiJobs.js` | AI job 分派、当前版本关联与状态 |
| `backend/src/utils/clipVocabulary.js` | 模型／图片词库和能力约束 |
| `frontend/src/pages/UploadPage.jsx` | 前端 allowlist、类型说明、上传表单 |
| `frontend/src/utils/loadModelPackage.js` | 当前 OBJ／FBX 加载与纹理资源映射 |
| `frontend/src/components/assets/ThreeModelPreview.jsx` | 当前没有动画 clip 播放机制；持续渲染画面不等于播放模型动画 |
| `frontend/src/components/assets/AssetPreview.jsx` | 新类型的预览分派 |
| `frontend/src/components/versions/VersionHistory.jsx` | 历史版本预览 |
| `frontend/src/components/metadata/MetadataPanel.jsx` | AI 建议、音频转录／摘要与技术信息展示 |
| `frontend/src/utils/formatters.js` | 类型分类与展示；不能只依靠浏览器上传的 MIME |
| `ai-service/worker.py` | 图片用 Pillow＋CLIP；音频无条件 Whisper＋KeyBERT 后运行 YAMNet；模型仅 OBJ／FBX |
| `ai-service/model_metadata.py` | 当前自行解析 OBJ／FBX，未支持 GLB |
| `ai-service/model_render.py` | 几何外形的 CPU 渲染，不包含真实材质贴图 |
| `ai-service/audio_tags.py` | YAMNet 标签筛选 |

实施前继续搜索 thumbnail、搜索过滤、版本替换、下载 MIME、AI regenerate、回收站预览等其他格式判断。以上清单不是全部修改文件。

## 3. 统一接入原则

1. 前后端与 AI worker 使用一致的格式定义；服务端依据实际内容校验，不能只增加文件扩展名。
2. 原始文件保持原样。预览图、解码音频等为派生文件，不替换原件，不作为用户上传的新版本。
3. 初版沿用现有非视频主文件上限 50 MiB，不因加入 GLB 自动提高所有类型的上限。配套贴图沿用每张 10 MiB、每张 16,777,216 像素、整包 67,108,864 贴图像素及现有整包大小限制。
4. 对 GLB 内嵌贴图和独立 TGA 同样设置解码像素预算；独立 TGA 初版使用每张 16,777,216 像素上限。解析时间、解压后几何内存和预览复杂度也必须有明确预算，不能只限制上传字节数。实施者应记录所选数值和代表性样本结果。
5. 延续 Manager 仅修改自己上传资产、Owner 按现有治理规则操作、Collaborator 可预览和评论但没有下载入口／下载 API 权限的规则。所有派生资源继承原资产的授权检查。
6. 更新、Start Editing 锁、版本、回收站、清理和 audit 行为沿用现有实现；不能新增绕过这些检查的快速上传或回写路径。
7. AI 建议保持用户审核后采用。若现有音频链路仍直接把结果写成已保存标签，应在本任务中统一为建议／审核流程，并测试搜索只使用已接受标签。
8. 所有 AI job 与源版本／文件标识绑定。旧任务、已删除资产或切换版本后的结果不能覆盖当前内容。沿用现有任务鉴权机制。

## 4. GLB 与基础动画预览

### 4.1 文件范围

- 接受有效的 GLB 2.0，验证容器头、长度、JSON／BIN chunk、buffer 与 accessor 边界及引用。
- 初版要求资源自包含。拒绝外部文件／HTTP URI 依赖，不在服务端或浏览器自动请求模型声明的外部 URL。
- 内嵌资源首轮以标准 PNG／JPEG 贴图为范围；不把 TGA 配套上传能力延伸为 GLB 内嵌 TGA 支持。
- 明确解析器支持的扩展列表。初版不承诺 Draco、Meshopt、KTX2 等压缩或扩展；不支持的 required extension 要明确拒绝，不能展示损坏模型后宣称成功。
- GLB 使用独立格式分支，不能直接落入现有 FBX／OBJ package parser。无需额外上传 MTL 或 texture companion。
- 支持包含模型与其动画的文件。只有动作、没有可展示网格的文件暂不承诺预览，不做跨文件骨骼绑定。

### 4.2 预览与 metadata

- 前端使用与当前 Three.js 版本兼容的 GLTFLoader；沿用旋转、缩放、材质／几何查看能力。
- FBX 与 GLB 共用基础动画控件：片段选择、播放／暂停、循环、重置到开头；无片段时隐藏控件并显示静态预览。
- 默认暂停，用户主动播放；切换资产／版本后重置播放状态。循环切换、片段切换时停止旧 action，避免多个片段意外叠加。
- 先覆盖常见节点变换、骨骼动画与加载器支持的 morph 动画；不承诺制作软件中的 constraints、程序化效果能原样运行。
- 渲染循环按 delta 更新 AnimationMixer。动画播放时保持相机稳定；避免模型因静态包围盒过小被近远裁剪面截断。
- 卸载时释放 mixer/action、纹理、geometry、renderer 与对象 URL；历史版本、回收站预览和本地上传预览使用同一行为。
- 技术信息至少包括是否包含动画、片段名称与时长、动画数量、是否含 skin；mesh／vertex／triangle 数量需说明多实例与索引的统计口径。
- 片段名为空时显示 `Animation 1` 等中性名称。读取到 `Walk` 只是文件自带名称，不是 AI 识别。

### 4.3 AI 标签

- 增加 GLB 几何提取，正确应用 scene node transform 与实例；可引入成熟解析库，但要验证与前端支持范围一致。
- 第一阶段复用现有几何代表图 → CLIP 的流程，保持词库能力约束为 geometry。
- 第一阶段不要求带真实材质的后台渲染；前端能展示材质，不代表 AI 看到了材质。不要据此生成颜色／材质识别的能力承诺。
- 使用明确的静态展示姿态，不把任意一帧当作动作理解。骨骼／morph 文件应有样本验证代表图没有几何变形错误；失败时报告该项 AI 不可用，不输出误导性标签。
- 动画数量、骨骼存在与 clip 时长放在技术 metadata；不得冒充 AI 标签或置信度结果。
- 不增加 `walking`／`attacking` 等自动动作判断。低置信度允许零条建议；渲染／AI 失败不应删除已上传原件或阻止可用的人工管理。

## 5. TGA 图片与配套贴图

- 首轮支持常见 8-bit 灰度、24-bit RGB、32-bit RGBA TGA，以及对应的常见 RLE 编码；不支持的位深／类型要明确报错。
- 用实际解码验证文件，正确处理颜色通道、上下原点、透明度与 RLE 边界。
- 服务端生成 PNG 等浏览器可展示的派生图；保留 TGA 原件及真实下载名称。不能假设浏览器 `<img>` 能直接显示 TGA。
- 现有 sharp 路径不能仅修改 allowlist 后继续调用；选用经验证的 TGA 解码方案，并统一独立图片、配套贴图与 AI 的解码结果。
- OBJ／FBX 的 TGA 配套贴图应继续使用现有资源绑定／缺失提示机制。浏览器通过匹配版本的 TGA loader 或经授权的 PNG 派生资源加载；整包下载必须包含原始 TGA。
- AI 将解码结果规范化后复用 CLIP；透明背景采用一致合成规则，避免随机背景影响标签。
- 提供可选贴图用途字段，例如 `unspecified`、`color`、`normal`、`roughness`、`metallic`、`mask`。这属于人工用途声明，不是 CLIP 自动鉴定。
- 对用户明确指定的 normal／roughness／metallic／mask，默认跳过普通图片语义 AI 并说明原因，保留技术 metadata 与手动标签。unspecified／color 可运行 CLIP，但允许无建议。
- 模型配套 TGA 默认是所属模型资源，不为每个 companion 自动创建独立资产或独立标签任务。

## 6. OGG 与全部音频的 AI 行为改进

### 6.1 容器与解码

- 首轮 `.ogg` 只接受 Ogg Vorbis 音频；拒绝 Ogg Theora 视频、Opus／Speex 或其他未支持编码，并给出具体原因。
- 单声道／双声道为初版范围。检查实际 stream、duration、sample rate、channels；对异常文件和过大解码输出提前中止。
- 音频时长沿用并统一现有音频策略；若仓库没有时长／解码预算，实施者必须定义可配置预算并记录，不能默认无限。不要直接套用视频 180 秒限制给背景音乐。
- 供 YAMNet 使用的波形规范为 16 kHz mono；仅分析用转换，保留原音频用于下载和播放。
- 在目标桌面浏览器及至少一个手机环境验证 OGG 播放。无法播放时给出明确说明；如生成兼容派生音频，必须纳入授权、版本绑定和清理。

### 6.2 语音不是必填结果

建议在上传及 regenerate AI 时提供可选的 Audio content 选择，默认 `Auto`：

| 选择 | 声音标签 | 转录与文字摘要 |
| --- | --- | --- |
| Auto | 运行 YAMNet | 先做语音活动检测；有足够语音证据才运行转录 |
| Speech / Mixed | 运行 YAMNet | 尝试语音检测与转录；仍允许无可靠结果 |
| Music / Sound effects | 运行 YAMNet | 默认跳过；需要分析歌词／对白时可改为 Speech / Mixed |

该选项不增加必填负担。既有 MP3／WAV 未设置时按 Auto 处理。内容偏好变更遵守资产修改权限，不允许 Collaborator 改动。

- 使用可配置的语音活动检测与质量规则；不能仅凭 Whisper 返回非空文字就认定存在语音，也不能将 YAMNet 的单个 Speech 分数当成可靠转录保证。
- 语音检测不保证完全正确。界面允许用户通过现有 regenerate 流程调整内容选择，不宣称能完美区分歌声与人声。
- 静音／纯音乐／音效允许正常完成 AI 任务，同时 transcript、keywords、summary 均为空。
- 只有可用 transcript 才运行 KeyBERT。现有 `Audio discusses: ...` 是关键词拼接，不应冒充语义摘要；优先展示为 Transcript keywords，除非另行实现并验证真实摘要功能。
- 不要为了填字段生成 `This audio contains music` 等占位 summary；声音类别已经由 audioTags 表达。
- YAMNet 无高置信度结果时允许零标签，不能强制返回 top 1。
- 静音或未检测到语音是正常结果；解码失败、语音模型异常则是失败／部分成功，不能伪装为“没有语音”。转录失败不应丢弃已完成的声音标签。

### 6.3 结果协议与 UI

实施者应在现有 metadata 结构上兼容扩展，建议至少表达：

```json
{
  "audioContentMode": "auto",
  "audioClassificationStatus": "completed",
  "transcriptionStatus": "skipped_no_speech",
  "transcriptionReason": "No reliable speech detected",
  "transcript": null,
  "keywords": [],
  "summary": null,
  "audioTags": []
}
```

- 上述为结果字段示意，不要求直接照抄数据库结构；内容偏好、任务状态和结果要分别放在合适位置。
- transcription 状态至少区分 pending、completed、skipped_user_choice、skipped_no_speech、failed；声音分类有自己的状态。
- 无 transcript 时收起／隐藏空正文，显示一行如 `Transcription skipped: music / sound effects` 或 `No reliable speech detected`，不显示空白大面板。
- 长 transcript 延续折叠／展开和独立滚动；错误信息可重试，但无语音无需显示红色错误。
- regenerate 后用新结果替换旧的 AI transcript／keywords／summary，防止无语音文件继续展示旧版本文字；不得删除用户手动或已接受的标签。
- 兼容历史记录缺少新字段的情况。不要自动重跑全部历史音频；用户主动 regenerate 后使用新规则。

## 7. 实施顺序与交付

1. **基线与协议**：检查当前改动，确认媒体限制、AI 回写、建议审核、版本与派生资源协议；记录支持矩阵与预算。
2. **音频分支**：加入 Ogg Vorbis 校验／播放，改造所有音频的条件转录与独立状态；先完成静音、纯音乐、音效、语音与混合样本验证。
3. **TGA 分支**：独立上传与预览，再接入模型配套贴图、CLIP 和用途字段。
4. **GLB 分支**：内容校验、资源解析、静态预览、metadata、历史版本；再增加 FBX／GLB 动画控件。
5. **GLB AI**：代表图、CLIP、无建议／失败路径、版本绑定；避免把动画播放完成当成 AI 动作识别完成。
6. **系统集成**：全局类型过滤、缩略图、AI regenerate、权限、锁、版本、回收站、清理、audit 与 trial quota 回归。
7. **交付记录**：列明实际支持／不支持格式变体、样本来源、检查结果、限制和失败案例；更新功能文档。FYP 报告留待功能完成后修改。

不要求不同阶段同时开发。每阶段完成后运行对应检查，不为纯文案变化增加镜像测试。

## 8. 必须通过的验收案例

| 范围 | 核心案例与通过条件 |
| --- | --- |
| GLB 静态 | 自包含带贴图模型上传、旋转、下载、版本预览正常；scene transform 与多 mesh 不丢失 |
| GLB 校验 | 外部 URI、越界 buffer、损坏长度、不支持的 required extension、超预算输入明确失败，不发起外部请求 |
| 动画 | FBX／GLB 各有带网格动画样本；至少验证骨骼与 morph 或节点动画；多个 clip 可切换，暂停／循环／重置正常 |
| 无动画 | 静态模型不显示误导性播放控件；无网格文件给出明确范围说明 |
| GLB AI | 静态几何图可用于建议；低置信度允许为空；clip 名称不会变成“AI 识别动作”；AI 失败保留资产 |
| TGA | RGB、RGBA、灰度、RLE 与不同原点样本预览方向／透明度正确；损坏／超预算文件被拒绝 |
| 配套 TGA | OBJ／FBX 贴图绑定、预览、历史版本和整包原件下载正常 |
| TGA AI | 普通颜色图能生成或正常返回空建议；用户声明的 normal map 跳过语义 AI，有明确状态 |
| OGG | 合法 Vorbis mono／stereo 可播放并分析；假扩展名、Theora、非支持 codec 被拒绝 |
| 非语音音频 | MP3／WAV／OGG 的音乐、音效、静音可以没有 transcript／summary；不产生强制占位文字 |
| 语音／混合 | 可用语音产生转录及关键词；混合素材保持声音标签；误判可通过内容选择与 regenerate 调整 |
| 部分失败 | 转录失败仍保留声音标签，并显示独立错误；不把模型错误当成无语音 |
| 版本竞态 | 旧 AI 任务不能覆盖新版本；无语音新结果清除旧 AI 文字，但保留已接受／手动标签 |
| 权限与生命周期 | Manager 无法改他人资产；Collaborator 无下载；派生资源需授权；锁、删除、恢复、清理与历史预览保持一致 |
| 人工审核 | AI 候选与已保存标签区分，接受／拒绝可用，搜索不把未接受候选当成正式标签 |
| UI | 桌面与手机基本可用；音频无空白长面板；多次切换资产／版本不残留播放与渲染资源 |

使用自制或有明确许可的测试素材；验收记录包含格式／codec／关键属性，不能仅使用改后缀文件作为成功样本。新增依赖要进入项目依赖与部署说明，在真实 worker 容器验证解码与模型调用。

## 9. 参考依据

- [Three.js Animation System](https://threejs.org/manual/pages/animation-system.html)：动画片段与 AnimationMixer 播放机制。
- [Godot 可用 3D 格式](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_3d_scenes/available_formats.html)：GLB／glTF 与资源组织。
- [Trimesh GLTF／GLB 解析](https://trimesh.org/trimesh.exchange.gltf.html)：可选解析实现，使用前验证实际支持范围。
- [Pillow 图片格式](https://pillow.readthedocs.io/en/stable/handbook/image-file-formats.html)：TGA 解码支持。
- [TensorFlow YAMNet](https://tensorflow.google.cn/tutorials/audio/transfer_learning_audio)：模型输入为规范化音频波形。

本文中的第一阶段范围和预算是项目实施选择，不代表格式标准上限或已经完成的性能验证。
