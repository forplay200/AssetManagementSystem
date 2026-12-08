"""Static CLIP evidence from a bounded set of PNG sprite sheet cells."""
import math
from contextlib import nullcontext
from io import BytesIO
from PIL import Image

MAX_PIXELS = 16_777_216
FRAME_STRATEGY = "mean-across-visible-frames-v1"


def representative_frames(config):
    start, count = config["startFrame"], config["frameCount"]
    return list(dict.fromkeys((start, start + (count - 1) // 2, start + count - 1)))


def crop_sprite_frame(image, config, index):
    width, height = config["frameWidth"], config["frameHeight"]
    columns = image.width // width
    x, y = (index % columns) * width, (index // columns) * height
    return image.crop((x, y, x + width, y + height))


def composite_neutral(foreground):
    background = Image.new("RGBA", foreground.size, (128, 128, 128, 255))
    return Image.alpha_composite(background, foreground).convert("RGB")


def analyze_sprite_sheet(load_bytes, config, visual_tagger, vocabulary, source):
    sample = representative_frames(config)
    evidence = {"status": "completed", "sampledFrames": sample, "effectiveFrames": [],
                "sourceContentVersionId": config["sourceContentVersionId"], "configHash": config["configHash"],
                "aggregation": FRAME_STRATEGY}
    result = {"type": "image", "imageTags": [], "clip": {"status": "completed", "sourceFilename": source, "spriteSheet": evidence}}
    try:
        rankings, eligible, provenance = [], set(), {}
        with Image.open(BytesIO(load_bytes())) as opened:
            if (opened.format != "PNG" or getattr(opened, "n_frames", 1) != 1 or opened.size != (config["width"], config["height"])
                    or opened.width * opened.height > MAX_PIXELS):
                raise ValueError("Unexpected sprite sheet dimensions or format")
            image = opened.convert("RGBA")
            try:
                for index in sample:
                    with crop_sprite_frame(image, config, index) as frame:
                        with frame.getchannel("A") as alpha:
                            if alpha.getbbox() is None:
                                continue
                        # Scale only small frames, with a bound on both output dimensions.
                        factor = min(8, 224 // max(frame.size))
                        enlarged = frame.resize((frame.width * factor, frame.height * factor), Image.Resampling.NEAREST) if factor > 1 else nullcontext(frame)
                        with enlarged as prepared, composite_neutral(prepared) as rgb:
                            ranking, accepted, provenance = visual_tagger.classify(rgb, vocabulary, "image")
                        evidence["effectiveFrames"].append(index)
                        rankings.append({item["label"]: item for item in ranking})
                        eligible.update(accepted)
            finally:
                image.close()
        if not rankings:
            evidence["status"] = "no_visible_frames"
            result["clip"]["status"] = "no_visible_frames"
            return result
        average = []
        for name in sorted(eligible):
            scores = [ranking.get(name) for ranking in rankings]
            if any(not item or not math.isfinite(item["score"]) for item in scores):
                continue
            score = sum(item["score"] for item in scores) / len(scores)
            if score >= provenance.get("minimumSimilarity", 0.25):
                average.append({**scores[0], "score": score})
        average.sort(key=lambda item: (-item["score"], item["label"]))
        best_by_facet = {}
        selected = []
        for item in average:
            best = best_by_facet.setdefault(item["facet"], item["score"])
            if best - item["score"] <= provenance.get("maximumScoreGap", 0.04):
                selected.append({**item, "score": round(item["score"], 6)})
        selected = selected[:5]
        result["imageTags"] = [item["label"] for item in selected]
        result["clip"].update({**provenance, "tagScores": selected, "sourceFilename": source, "spriteSheet": evidence})
    except Exception as error:
        print("Sprite sheet analysis failed:", type(error).__name__, flush=True)
        evidence["status"] = "failed"
        result["clip"]["status"] = "failed"
    return result
