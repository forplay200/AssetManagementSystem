"""Game-usage suggestions for image assets and the display names built from them.

Three sources are used, strongest first: the usage a member set at upload, clues in the file name, and
(optionally) image analysis. Image cues such as grayscale or a 16:9 shape are weak on their own, so they only
re-weight CLIP's ranking; when the evidence is thin the suggestion is withheld instead of guessed.
"""
import re

USAGES = {
    "normal": {"prefix": "3D_NORMAL", "label": "Normal map", "prompt": "a tangent-space normal map texture in purple and blue tones"},
    "height": {"prefix": "3D_HEIGHT", "label": "Height map", "prompt": "a grayscale height map or displacement texture"},
    "roughness": {"prefix": "3D_ROUGH", "label": "Roughness map", "prompt": "a grayscale roughness map texture for a 3D material"},
    "metallic": {"prefix": "3D_METAL", "label": "Metallic map", "prompt": "a black and white metallic map texture for a 3D material"},
    "mask": {"prefix": "3D_MASK", "label": "Mask", "prompt": "a black and white mask texture"},
    "albedo": {"prefix": "3D_BASE", "label": "Base colour texture", "prompt": "a seamless tileable colour texture of a material surface"},
    "trim": {"prefix": "TRIM", "label": "Trim sheet", "prompt": "a trim sheet texture made of horizontal strips of panels and edges"},
    "ui": {"prefix": "UI", "label": "UI / menu", "prompt": "a video game user interface, menu screen or button"},
    "background": {"prefix": "BG", "label": "Background", "prompt": "a video game background illustration of a scene or landscape"},
    "sprite": {"prefix": "SPR", "label": "Sprite", "prompt": "a 2D video game character sprite or sprite sheet"},
    "icon": {"prefix": "ICON", "label": "Icon", "prompt": "a small video game item icon"},
}
GRAYSCALE_MAPS = ("height", "roughness", "metallic", "mask")
TEXTURE_MAPS = ("normal", "albedo", "trim") + GRAYSCALE_MAPS
CUTOUT_USES = ("ui", "sprite", "icon")

# File-name words for each usage, checked in this order so specific texture maps come before general words.
FILENAME_CLUES = [
    ("normal", {"nrm", "nor", "norm", "normal", "normals", "normalmap"}),
    ("height", {"height", "heightmap", "disp", "displacement", "bump"}),
    ("roughness", {"rough", "roughness", "rgh"}),
    ("metallic", {"metal", "metallic", "metalness"}),
    ("mask", {"mask", "msk", "orm", "arm", "mra", "opacity"}),
    ("albedo", {"albedo", "basecolor", "basecolour", "diffuse", "diff", "col", "color", "colour", "bc"}),
    ("trim", {"trim", "trims", "trimsheet"}),
    ("icon", {"icon", "icons", "ico"}),
    ("ui", {"ui", "hud", "gui", "button", "btn", "menu", "panel"}),
    ("background", {"bg", "background", "backdrop", "sky"}),
    ("sprite", {"sprite", "sprites", "spritesheet", "idle", "walk", "run", "attack"}),
]
USAGE_CLUES = dict(FILENAME_CLUES)
# Words dropped from a suggested name because the prefix already says them; descriptive words such as "button" stay.
NAME_DROP = {
    "normal": {"nrm", "nor", "norm", "normal", "normals", "normalmap"},
    "height": {"height", "heightmap", "disp", "displacement"},
    "roughness": {"rough", "roughness", "rgh"},
    "metallic": {"metal", "metallic", "metalness"},
    "mask": {"mask", "msk"},
    "albedo": {"albedo", "basecolor", "basecolour", "diffuse", "diff", "col", "color", "colour", "bc"},
    "trim": {"trim", "trims", "trimsheet"},
    "icon": {"icon", "icons", "ico"},
    "ui": {"ui", "gui", "hud"},
    "background": {"bg", "background"},
    "sprite": {"sprite", "sprites"},
}
# Single letters are too common to trust anywhere but as the last word ("crate_n.png").
SUFFIX_CLUES = {"n": "normal"}
# The values the upload form stores for a texture's use.
TEXTURE_USAGE_MAP = {"color": "albedo", "normal": "normal", "roughness": "roughness", "metallic": "metallic", "mask": "mask"}
MIN_CONFIDENCE = 0.45
MIN_MARGIN = 0.15


def label(usage):
    return USAGES[usage]["label"] if usage in USAGES else "unknown"


def _split_words(base):
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", base)
    return [word for word in re.split(r"[^A-Za-z0-9]+", spaced) if word]


def _base_and_extension(filename):
    name = filename.replace("\\", "/").rsplit("/", 1)[-1]
    match = re.match(r"^(.*?)(\.[A-Za-z0-9]+)?$", name)
    return match.group(1), (match.group(2) or "").lower()


def name_tokens(filename):
    base, _ = _base_and_extension(filename)
    return [word.lower() for word in _split_words(base)]


def user_usage(texture_usage):
    """The usage a member chose at upload (TGA texture use today), which is used as given."""
    usage = TEXTURE_USAGE_MAP.get(texture_usage or "")
    return {"usage": usage, "confidence": 1.0, "source": "user", "reason": "Set by the uploader."} if usage else None


def filename_usage(filename):
    """The usage a file name points to, or None. Clues for different usages lower the confidence."""
    tokens = name_tokens(filename)
    found = [usage for usage, clues in FILENAME_CLUES if any(token in clues for token in tokens)]
    if len(tokens) > 1 and tokens[-1] in SUFFIX_CLUES and SUFFIX_CLUES[tokens[-1]] not in found:
        found.insert(0, SUFFIX_CLUES[tokens[-1]])
    if not found:
        return None
    return {"usage": found[0], "confidence": 0.9 if len(found) == 1 else 0.6, "source": "filename",
            "reason": f"The file name suggests {label(found[0]).lower()}.", "alternatives": found[1:3]}


def image_signals(image):
    """Cheap measurements: whether the image looks like a tangent-space normal map, is grayscale, has transparent
    areas, and its shape. Only the normal-map test counts as strong evidence; the rest are hints."""
    import numpy as np

    width, height = image.size
    rgba = image.convert("RGBA")
    rgba.thumbnail((128, 128))
    pixels = np.asarray(rgba, dtype=np.float32)
    alpha = pixels[..., 3]
    transparent = float((alpha < 16).mean())
    opaque = pixels[alpha >= 16][:, :3]
    if opaque.size == 0:
        opaque = pixels[..., :3].reshape(-1, 3)
    red, green, blue = opaque[:, 0], opaque[:, 1], opaque[:, 2]
    spread = float((opaque.max(axis=1) - opaque.min(axis=1)).mean())
    # Each pixel of a normal map encodes a unit vector, so its length stays close to 1.
    length_error = float(np.abs(np.linalg.norm(opaque / 127.5 - 1.0, axis=1) - 1.0).mean())
    normal_map = (float(blue.mean()) > 170 and abs(float(red.mean()) - 128) < 40 and abs(float(green.mean()) - 128) < 40
                  and float((blue >= 128).mean()) > 0.95 and length_error < 0.15 and transparent < 0.05)
    ratio = width / height if height else 1.0

    def power_of_two(value):
        return value > 0 and (value & (value - 1)) == 0

    return {
        "normalMap": bool(normal_map),
        "grayscale": spread < 8,
        "transparent": transparent > 0.2,
        "square": abs(ratio - 1) < 0.02,
        "powerOfTwo": power_of_two(width) and power_of_two(height),
        "wide": 1.6 <= ratio <= 1.9,
        "measurements": {
            "meanRgb": [round(float(channel.mean()), 1) for channel in (red, green, blue)],
            "colourSpread": round(spread, 1), "normalLengthError": round(length_error, 3),
            "transparentShare": round(transparent, 3), "width": width, "height": height,
        },
    }


def weighted_scores(scores, signals):
    """Re-weights CLIP's probabilities with the weak image hints, then normalises them again."""
    adjusted = dict(scores)

    def scale(usages, factor):
        for usage in usages:
            if usage in adjusted:
                adjusted[usage] *= factor

    # Gentle factors: a line drawing is also grayscale, so no single hint may decide the usage.
    if signals["grayscale"]:
        scale(("normal", "albedo", "background", "sprite"), 0.6)
        scale(GRAYSCALE_MAPS, 1.3)
    else:
        scale(GRAYSCALE_MAPS, 0.5)
    if signals["transparent"]:
        scale(("background", "trim", "albedo", "normal") + GRAYSCALE_MAPS, 0.6)
        scale(CUTOUT_USES, 1.3)
    if signals["wide"]:
        scale(("background", "ui"), 1.2)
        scale(TEXTURE_MAPS, 0.7)
    if signals["square"] and signals["powerOfTwo"]:
        scale(TEXTURE_MAPS, 1.1)
    total = sum(adjusted.values()) or 1.0
    return {usage: value / total for usage, value in adjusted.items()}


def image_usage(image, classify, signals=None):
    """A usage from the image alone, or a withheld suggestion (usage None) when the evidence is thin.
    classify(image, prompts) returns {prompt: probability}; it is CLIP in practice and a stub in tests."""
    signals = signals or image_signals(image)
    if signals["normalMap"]:
        return {"usage": "normal", "confidence": 0.9, "source": "image", "reason": "The colours match a tangent-space normal map.",
                "alternatives": [], "signals": signals}
    if classify is None:
        return {"usage": None, "confidence": 0.0, "source": "image", "reason": "No image model was used.", "alternatives": [], "signals": signals}
    prompts = {USAGES[usage]["prompt"]: usage for usage in USAGES}
    raw = classify(image, list(prompts))
    scores = weighted_scores({prompts[prompt]: float(score) for prompt, score in raw.items() if prompt in prompts}, signals)
    ranked = sorted(scores.items(), key=lambda item: (-item[1], item[0]))
    (top, best), (second, runner_up) = ranked[0], ranked[1]
    scored = {usage: round(score, 3) for usage, score in ranked[:4]}

    def withheld(reason):
        return {"usage": None, "confidence": round(best, 3), "source": "image", "reason": reason,
                "alternatives": [top, second], "scores": scored, "signals": signals}

    # Neither CLIP nor simple statistics can tell height, roughness, metallic and mask maps apart, so never guess one.
    if top in GRAYSCALE_MAPS:
        return withheld("A grayscale map: it could be a height, roughness, metallic or mask map. Please choose.")
    if best < MIN_CONFIDENCE or best - runner_up < MIN_MARGIN:
        return withheld(f"Not sure: {label(top).lower()} or {label(second).lower()}. Please choose.")
    return {"usage": top, "confidence": round(best, 3), "source": "image", "reason": f"The image looks like {label(top).lower()}.",
            "alternatives": [usage for usage, _ in ranked[1:3]], "scores": scored, "signals": signals}


def suggested_name(filename, usage):
    """Prefix plus the tidied original name, e.g. "crate_01_Normal.png" -> "3D_NORMAL_crate_01.png".
    Words that only restate the usage and an existing prefix are dropped; the extension is kept in lower case."""
    base, extension = _base_and_extension(filename)
    prefix = USAGES[usage]["prefix"]
    for spec in USAGES.values():
        if base.upper().startswith(spec["prefix"] + "_"):
            base = base[len(spec["prefix"]) + 1:]
            break
    if usage == "albedo":
        base = re.sub(r"base[_\- ]?colou?r", " ", base, flags=re.IGNORECASE)
    words = _split_words(base)
    clues = NAME_DROP.get(usage, set())
    kept = [word for index, word in enumerate(words)
            if word.lower() not in clues and not (index == len(words) - 1 and SUFFIX_CLUES.get(word.lower()) == usage and len(words) > 1)]
    return f"{prefix}_{'_'.join(kept) or 'asset'}{extension}"


def suggest_usage(filename, image=None, classify=None, texture_usage=None, use_image=True):
    """The best suggestion: the uploader's own setting, then file-name clues, then (if allowed) the image.
    The image never overrides a file-name clue; it is only consulted when the name says nothing."""
    chosen = user_usage(texture_usage) or filename_usage(filename)
    if chosen is None and use_image and image is not None:
        chosen = image_usage(image, classify)
    if chosen is None:
        chosen = {"usage": None, "confidence": 0.0, "source": "filename", "reason": "The file name has no usage clue."}
    chosen = {"alternatives": [], **chosen}
    chosen["suggestedName"] = suggested_name(filename, chosen["usage"]) if chosen["usage"] else None
    return chosen


def naming_suggestion(filename, image=None, classify=None, texture_usage=None):
    """What AI-assisted naming stores with an image's AI results: the suggestion, plus the name for every usage
    so a member who picks a different use (or must pick one) sees its name without another analysis."""
    result = suggest_usage(filename, image, classify, texture_usage)
    return {
        "usage": result["usage"],
        "confidence": round(float(result["confidence"] or 0), 3),
        "source": result["source"],
        "reason": result["reason"],
        "alternatives": list(result.get("alternatives") or []),
        "suggestedName": result["suggestedName"],
        "names": {usage: suggested_name(filename, usage) for usage in USAGES},
    }
