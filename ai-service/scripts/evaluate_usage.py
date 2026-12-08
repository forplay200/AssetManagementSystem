"""Offline trial: does image analysis add useful usage suggestions beyond file-name rules?

Runs two methods on the same labelled images and grades each suggestion:
  filename        - only the uploader's setting and file-name clues (the baseline)
  filename+image  - the same, plus image analysis when the name has no clue

  python scripts/evaluate_usage.py SAMPLES --init        write SAMPLES/labels.csv to fill in
  python scripts/evaluate_usage.py SAMPLES               run the trial (uses CLIP)
  python scripts/evaluate_usage.py SAMPLES --no-clip     run without CLIP (normal-map colours only)
  python scripts/evaluate_usage.py --summarize RESULTS   rebuild the summary after editing results.csv

See usage_trial/README.md for the sample design and the decision rule.
"""
import argparse
import csv
import json
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from usage_naming import USAGES, filename_usage, suggest_usage  # noqa: E402

IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".tga", ".webp", ".bmp", ".gif", ".tif", ".tiff")
METHODS = ("filename", "filename+image")
RESULTS = {
    "adopted": "直接采用",
    "needs_edit": "需修改",
    "abstained": "放弃猜测",
    "confidently_wrong": "错误且自信",
}
LABEL_FIELDS = ["filename", "group", "actual_usage", "texture_usage", "notes"]
RESULT_FIELDS = ["filename", "group", "actual_usage", "method", "suggested_usage", "suggested_name", "confidence",
                 "source", "result", "reason", "details"]


def clip_classifier():
    from transformers import pipeline

    pipe = pipeline("zero-shot-image-classification", model="openai/clip-vit-base-patch32")

    def classify(image, prompts):
        results = pipe(image.convert("RGB"), candidate_labels=prompts, hypothesis_template="{}")
        return {result["label"]: result["score"] for result in results}

    return classify


def init_labels(samples):
    path = os.path.join(samples, "labels.csv")
    if os.path.exists(path):
        sys.exit(f"{path} already exists; edit it instead.")
    names = sorted(name for name in os.listdir(samples) if name.lower().endswith(IMAGE_EXTENSIONS))
    with open(path, "w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=LABEL_FIELDS)
        writer.writeheader()
        for name in names:
            writer.writerow({"filename": name, "group": "A" if filename_usage(name) else "B", "actual_usage": "", "texture_usage": "", "notes": ""})
    print(f"Wrote {path} with {len(names)} images. Fill in actual_usage ({', '.join(USAGES)}, or other; use | for several).")


def read_labels(samples):
    path = os.path.join(samples, "labels.csv")
    if not os.path.exists(path):
        sys.exit(f"{path} not found. Run with --init first.")
    allowed = set(USAGES) | {"other"}
    rows = []
    with open(path, newline="", encoding="utf-8-sig") as handle:
        for row in csv.DictReader(handle):
            actual = [value.strip() for value in (row.get("actual_usage") or "").split("|") if value.strip()]
            if not actual:
                print(f"Skipping {row['filename']}: actual_usage is empty.")
                continue
            unknown = [value for value in actual if value not in allowed]
            if unknown:
                sys.exit(f"{row['filename']}: unknown usage {unknown}. Use one of: {', '.join(sorted(allowed))}.")
            rows.append({**row, "actual": actual})
    return rows


def grade(suggestion, actual, confident):
    if not suggestion["usage"]:
        return "abstained"
    if suggestion["usage"] in actual:
        return "adopted"
    return "confidently_wrong" if suggestion["confidence"] >= confident else "needs_edit"


def run(samples, out, classify, confident):
    from PIL import Image

    rows = read_labels(samples)
    results = []
    for row in rows:
        with Image.open(os.path.join(samples, row["filename"])) as opened:
            image = opened.copy()
        texture = (row.get("texture_usage") or "").strip() or None
        for method in METHODS:
            suggestion = suggest_usage(row["filename"], image if method == "filename+image" else None, classify, texture, use_image=method == "filename+image")
            details = {key: suggestion[key] for key in ("alternatives", "scores", "signals") if suggestion.get(key)}
            if "signals" in details:
                details["signals"] = {key: value for key, value in details["signals"].items() if key != "measurements"} | details["signals"].get("measurements", {})
            results.append({
                "filename": row["filename"], "group": row.get("group", ""), "actual_usage": "|".join(row["actual"]), "method": method,
                "suggested_usage": suggestion["usage"] or "", "suggested_name": suggestion["suggestedName"] or "",
                "confidence": suggestion["confidence"], "source": suggestion["source"],
                "result": grade(suggestion, row["actual"], confident), "reason": suggestion["reason"],
                "details": json.dumps(details, ensure_ascii=False),
            })
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, "results.csv")
    with open(path, "w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=RESULT_FIELDS)
        writer.writeheader()
        writer.writerows(results)
    print(f"Wrote {path} ({len(rows)} images x {len(METHODS)} methods).")
    return path


def summarize(results_path, adopt_target, wrong_limit):
    with open(results_path, newline="", encoding="utf-8-sig") as handle:
        rows = list(csv.DictReader(handle))
    lines = ["# AI 用途建议试验结果", "", f"来源：`{os.path.basename(results_path)}`（共 {len({row['filename'] for row in rows})} 张图）", "",
             "| 组别 | 方法 | 张数 | " + " | ".join(RESULTS.values()) + " |", "|---|---|---|" + "---|" * len(RESULTS)]
    shares = {}
    for group in sorted({row["group"] for row in rows}):
        for method in METHODS:
            subset = [row for row in rows if row["group"] == group and row["method"] == method]
            if not subset:
                continue
            counts = Counter(row["result"] for row in subset)
            shares[(group, method)] = {key: counts[key] / len(subset) for key in RESULTS}
            cells = [f"{counts[key]} ({counts[key] / len(subset):.0%})" for key in RESULTS]
            lines.append(f"| {group} | {method} | {len(subset)} | " + " | ".join(cells) + " |")

    lines += ["", "## 判断", ""]
    b = shares.get(("B", "filename+image"))
    if b:
        passed = b["adopted"] >= adopt_target and b["confidently_wrong"] < wrong_limit
        lines.append(f"- B 组（无线索）“文件名 + 图像分析”：直接采用 {b['adopted']:.0%}（目标 ≥ {adopt_target:.0%}），"
                     f"错误且自信 {b['confidently_wrong']:.0%}（上限 < {wrong_limit:.0%}）。")
        lines.append("- **结论：通过，值得开发图像分析与建议卡。**" if passed
                     else "- **结论：未通过，建议采用“文件名规则 + 手选用途 → 自动生成前缀”。**")
    else:
        lines.append("- 没有 B 组数据，无法判断。")
    by_key = {(row["filename"], row["method"]): row for row in rows}
    overturned = [row["filename"] for row in rows if row["group"] == "A" and row["method"] == "filename" and row["result"] == "adopted"
                  and by_key.get((row["filename"], "filename+image"), {}).get("result") != "adopted"]
    lines.append(f"- A 组中被图像分析推翻的正确文件名建议：{len(overturned)} 张" + (f"（{', '.join(overturned)}）" if overturned else "") + "。")
    wrong = [row for row in rows if row["result"] == "confidently_wrong"]
    if wrong:
        lines += ["", "## 错误且自信的建议", "", "| 文件名 | 方法 | 实际用途 | 建议 | 可信度 |", "|---|---|---|---|---|"]
        lines += [f"| {row['filename']} | {row['method']} | {row['actual_usage']} | {row['suggested_usage']} | {row['confidence']} |" for row in wrong]
    path = os.path.join(os.path.dirname(results_path), "summary.md")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    print(f"\nWrote {path}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("samples", nargs="?", help="folder with the trial images and labels.csv")
    parser.add_argument("--init", action="store_true", help="write a labels.csv template and stop")
    parser.add_argument("--out", help="folder for results.csv and summary.md (default: SAMPLES/results)")
    parser.add_argument("--no-clip", action="store_true", help="skip CLIP; only the normal-map colour test runs")
    parser.add_argument("--confident", type=float, default=0.6, help="confidence at or above which a wrong suggestion counts as confidently wrong")
    parser.add_argument("--adopt-target", type=float, default=0.5, help="share of group B to adopt directly for a pass")
    parser.add_argument("--wrong-limit", type=float, default=0.15, help="share of group B confidently wrong must stay below this")
    parser.add_argument("--summarize", metavar="RESULTS", help="rebuild summary.md from an edited results.csv")
    args = parser.parse_args()
    if args.summarize:
        summarize(args.summarize, args.adopt_target, args.wrong_limit)
        return
    if not args.samples:
        parser.error("give the samples folder")
    if args.init:
        init_labels(args.samples)
        return
    classify = None if args.no_clip else clip_classifier()
    results = run(args.samples, args.out or os.path.join(args.samples, "results"), classify, args.confident)
    summarize(results, args.adopt_target, args.wrong_limit)


if __name__ == "__main__":
    main()
