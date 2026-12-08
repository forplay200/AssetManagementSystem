# AI 用途建议试验

对应 [规划文档第二部分第 5 节](../../docs/folder-and-ai-rename-plan-20261123.md)。目的：确认图像分析是否比“只看文件名”多提供了可用的建议，再决定是否开发。

## 准备样本

1. 新建一个样本文件夹（例如 `usage_trial/samples/`），放入 30–40 张图片。
2. 两组各约一半：
   - **A 组（有线索）**：文件名含 `_normal`、`_albedo`、`ui_` 等。
   - **B 组（无线索）**：文件名如 `image01.png`、`new project.png`。
3. 覆盖主要用途：normal、height / roughness / metallic / mask、albedo、trim、ui、background、sprite、icon。
4. 实际用途须由素材作者或组员确认。

## 运行

在 ai-worker 容器内运行（容器已有 CLIP 模型）。在项目根目录执行：

```powershell
docker compose run --rm --no-deps -v "${PWD}/ai-service:/app" ai-worker python scripts/evaluate_usage.py usage_trial/samples --init
```

脚本会生成 `labels.csv`，并按文件名预填组别。逐行填写 `actual_usage`：
- 可选值：`normal`、`height`、`roughness`、`metallic`、`mask`、`albedo`、`trim`、`ui`、`background`、`sprite`、`icon`、`other`。
- 有多个合理答案时用 `|` 分隔，例如 `ui|background`。
- `texture_usage` 只在模拟“上传者已指定用途”时填写，可选 `color`、`normal`、`roughness`、`metallic`、`mask`。

然后运行试验：

```powershell
docker compose run --rm --no-deps -v "${PWD}/ai-service:/app" ai-worker python scripts/evaluate_usage.py usage_trial/samples
```

结果写到 `usage_trial/samples/results/`：
- `results.csv`：每张图、每种方法一行。
- `summary.md`：统计表与判断。

## 结果分类

脚本按“建议用途是否等于实际用途”自动分类：

| 分类 | 条件 |
|---|---|
| 直接采用 | 建议用途正确 |
| 需修改 | 建议用途错误，但可信度低于 0.6 |
| 放弃猜测 | 信息不足，显示“无法确定” |
| 错误且自信 | 建议用途错误，且可信度 ≥ 0.6 |

脚本只判断用途，**不判断名称是否顺眼**。请人工检查 `results.csv` 的 `suggested_name`：若用途对但名称仍需修改，把该行 `result` 改成 `needs_edit`，再重算统计：

```powershell
docker compose run --rm --no-deps -v "${PWD}/ai-service:/app" ai-worker python scripts/evaluate_usage.py --summarize usage_trial/samples/results/results.csv
```

## 判断标准（事先定好）

- B 组“文件名 + 图像分析”直接采用 ≥ 50%，且错误且自信 < 15% → 开发图像分析与建议卡。
- 达不到 → 采用“文件名规则 + 手选用途 → 自动生成前缀”，并为 PNG / JPG 加上用途选项。
- A 组用来确认图像分析不会推翻正确的文件名建议（规则上文件名优先，应为 0）。
