"""Analyze only the already normalized, private composite supplied by the backend."""
from io import BytesIO
from PIL import Image
from sprite_analysis import composite_neutral


def analyze_psd_preview(load_png, tagger, job, source):
    vocabulary = job["vocabulary"]
    evidence = {"contentVersionId": job["contentVersionId"], "processorVersion": job["processorVersion"],
                "source": "embedded_composite"}
    status, tags = "completed", []
    try:
        with Image.open(BytesIO(load_png()), formats=["PNG"]) as image:
            if not 0 < image.width <= 2048 or not 0 < image.height <= 2048:
                raise ValueError("The normalized PSD preview is outside its bounds")
            with image.convert("RGBA") as rgba, composite_neutral(rgba) as rgb:
                _, tags, _ = tagger.classify(rgb, vocabulary, "image")
    except Exception as error:
        status = "failed"
        print("PSD composite analysis failed:", type(error).__name__, flush=True)
    return {"type": "image", "imageTags": tags, "clip": {"status": status, "sourceFilename": source,
            "vocabularyRevision": vocabulary["revision"], "psd": evidence}}
