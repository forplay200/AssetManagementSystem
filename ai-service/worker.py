import redis
import json
import requests
import torch
import whisper
import csv
import os
import tensorflow as tf
import tensorflow_hub as hub

from minio import Minio
from io import BytesIO
from keybert import KeyBERT

from PIL import Image
from transformers import pipeline
from audio_analysis import analyze_audio, audio_failure
from glb_geometry import extract_glb_geometry
from model_metadata import extract_model_geometry, extract_model_metadata
from model_render import render_model_preview
from clip_tags import ClipVocabularyTagger
from text_analysis import TEXT_FORMATS, MAX_BYTES as MAX_TEXT_BYTES, MAX_WORKBOOK_PREVIEW_BYTES, analyze_text
from sprite_analysis import analyze_sprite_sheet, composite_neutral
from raster_image import open_tiff, open_webp
from pdf_analysis import analyze_pdf
from psd_analysis import analyze_psd_preview
from usage_naming import naming_suggestion
from worker_heartbeat import Heartbeat

BACKEND_HEADERS = {
    "X-AI-Service-Token": os.environ["AI_SERVICE_TOKEN"]
}
BACKEND_URL = os.getenv("BACKEND_URL", "http://backend:3000").rstrip("/")

minio_client = Minio(
    os.getenv("MINIO_ENDPOINT", "minio:9000"),
    access_key=os.getenv("MINIO_ACCESS_KEY", "minioadmin"),
    secret_key=os.getenv("MINIO_SECRET_KEY", "minioadmin"),
    secure=False
)

# Redis connection
r = redis.Redis(
    host="redis",
    port=6379,
    # BRPOP waits indefinitely while idle; newer clients otherwise impose a
    # socket read deadline and repeatedly restart the model-loading worker.
    socket_timeout=None,
    decode_responses=True
)

# A separate client with timeouts: the job loop's client waits indefinitely, a heartbeat write must not.
heartbeat = Heartbeat(redis.Redis(host="redis", port=6379, socket_timeout=5, socket_connect_timeout=5, decode_responses=True))
heartbeat.start()

print("Loading CLIP model...")

classifier = pipeline(
    "zero-shot-image-classification",
    model="openai/clip-vit-base-patch32",
    device=os.getenv("CLIP_DEVICE", "cpu")
)
visual_tagger = ClipVocabularyTagger(
    classifier,
    image_threshold=float(os.getenv("CLIP_IMAGE_MIN_SIMILARITY", "0.25")),
    model_threshold=float(os.getenv("CLIP_MODEL_MIN_SIMILARITY", "0.25")),
    max_score_gap=float(os.getenv("CLIP_MAX_SCORE_GAP", "0.04"))
)

kw_model = KeyBERT()


def classify_usage(image, prompts):
    """CLIP probabilities for AI-assisted naming's usage prompts (full phrases, so no extra template)."""
    results = classifier(image.convert("RGB"), candidate_labels=prompts, hypothesis_template="{}")
    return {result["label"]: result["score"] for result in results}


print("Loading Whisper model...")

whisper_model = whisper.load_model("base")

print("Whisper model loaded.")

print("Loading YAMNet model...")

yamnet_model = hub.load(
    os.getenv("YAMNET_MODEL_URL", "https://tfhub.dev/google/yamnet/1")
)

with tf.io.gfile.GFile(
    yamnet_model.class_map_path().numpy().decode("utf-8")
) as class_map_file:
    yamnet_class_names = [
        row["display_name"]
        for row in csv.DictReader(class_map_file)
    ]

print("YAMNet model loaded.")


print("CLIP model loaded.")
print("Worker started...")

def read_asset_bytes(key):
    response = minio_client.get_object("assets", key)
    try:
        data = response.read(50 * 1024 * 1024 + 1)
    finally:
        response.close()
        response.release_conn()
    if len(data) > 50 * 1024 * 1024:
        raise ValueError("Asset exceeds the analysis byte limit.")
    return data


def text_analysis_result(object_key, format, preview_key=None):
    try:
        data = None
        key = preview_key if format == "xlsx" else object_key
        limit = MAX_WORKBOOK_PREVIEW_BYTES if format == "xlsx" else MAX_TEXT_BYTES
        if key and minio_client.stat_object("assets", key).size <= limit:
            response = minio_client.get_object("assets", key, length=limit + 1)
            try:
                data = response.read(limit + 1)
            finally:
                response.close()
                response.release_conn()
        return analyze_text(data, format, kw_model, object_key)
    except Exception as error:
        print("Text asset read failed:", error, flush=True)
        result = analyze_text(None, format, kw_model, object_key)
        result["analysis"]["status"] = "failed"
        return result


def raster_analysis_result(asset, object_key, extension, headers):
    decoder = "webp-first-frame" if extension == "webp" else "tiff-first-page"
    try:
        content = read_asset_bytes(object_key)
        if extension == "webp":
            image = open_webp(content, composite_neutral)
        else:
            try:
                image = open_tiff(content, composite_neutral)
            except (OSError, ValueError, NotImplementedError) as error:
                # The upload validator and preview use libvips, which can support
                # TIFF encodings that the worker's Pillow build cannot decode.
                print("Using the validated TIFF preview:", type(error).__name__, flush=True)
                preview = requests.get(f"{BACKEND_URL}/api/assets/{asset['id']}/ai-image", headers=headers, timeout=30)
                preview.raise_for_status()
                with Image.open(BytesIO(preview.content), formats=["PNG"]) as png:
                    with png.convert("RGBA") as rgba:
                        image = composite_neutral(rgba)
                decoder = "tiff-preview-fallback"
        with image:
            _, tags, clip = visual_tagger.classify(image, asset["clipVocabulary"], "image")
    except requests.RequestException as error:
        # Preserve retries for transport errors and temporary backend outages.
        if error.response is None or error.response.status_code >= 500 or error.response.status_code == 409:
            raise
        tags, clip = [], {"status": "failed"}
    except Exception as error:
        print("Raster analysis failed:", type(error).__name__, flush=True)
        tags, clip = [], {"status": "failed"}
    return {"type": "image", "imageTags": tags, "clip": {**clip, "sourceFilename": object_key, "decoder": decoder}}


def process_asset(payload):
    request_headers = dict(BACKEND_HEADERS)
    if payload.get("requestId"):
        request_headers["X-AI-Request-Id"] = payload["requestId"]
    asset_id = payload["assetId"]
    if payload.get("jobId"):
        from video_processing import process_video
        process_video(payload, visual_tagger, minio_client, BACKEND_URL, BACKEND_HEADERS)
        return

    
    
    asset_response = requests.get(
        f"{BACKEND_URL}/api/assets/{asset_id}/info",
        headers=request_headers,
        timeout=30
    )


    
    print("Status:")
    print(asset_response.status_code)

    
    asset_response.raise_for_status()
    asset = asset_response.json()
    if asset.get("mimetype") in ("video/mp4", "video/webm", "video/quicktime"):
        # Legacy /jobs messages cannot create or complete an ID-less video task.
        return

    object_key = asset["filename"]
    if payload.get("sourceFilename") and payload["sourceFilename"] != object_key:
        return
    request_headers["X-AI-Source-Filename"] = object_key
    technical = asset.get("technical") or {}
    extension = (asset.get("originalname") or object_key).rsplit(".", 1)[-1].lower()
    if extension in ("ttf", "otf"):
        return
    sprite_sheet = payload.get("spriteSheet")
    current_sheet = asset.get("spriteSheet")
    if (sprite_sheet or current_sheet) and (
        not sprite_sheet or not current_sheet
        or sprite_sheet.get("configHash") != current_sheet.get("configHash")
        or sprite_sheet.get("sourceContentVersionId") != current_sheet.get("sourceContentVersionId")
    ):
        return

    print(f"Object Key: {object_key}")
    print(f"\nProcessing Asset {asset_id}")

    if current_sheet:
        result = analyze_sprite_sheet(lambda: read_asset_bytes(object_key), current_sheet, visual_tagger, asset.get("clipVocabulary"), object_key)
        api_response = requests.post(
            f"{BACKEND_URL}/api/assets/{asset_id}/ai-result",
            headers=request_headers,
            timeout=30,
            json={"metadata": {"ai": result}},
        )
    elif extension == "psd":
        job = payload.get("psd")
        if payload.get("jobType") != "psd_analysis" or not job or not payload.get("requestId") or (
            job.get("contentVersionId") != technical.get("sourceContentVersionId")
            or job.get("processorVersion") != technical.get("processorVersion")
        ):
            return
        request_headers["X-AI-Content-Version-Id"] = job["contentVersionId"]
        def load_psd_preview():
            response = requests.get(f"{BACKEND_URL}/api/assets/{asset_id}/ai-psd-image", headers=request_headers, timeout=30)
            response.raise_for_status()
            return response.content
        result = analyze_psd_preview(load_psd_preview, visual_tagger, job, object_key)
        api_response = requests.post(
            f"{BACKEND_URL}/api/assets/{asset_id}/ai-result", headers=request_headers, timeout=30,
            json={"metadata": {"ai": result}},
        )
    elif extension == "pdf":
        # The backend verifies the request ID, file and content version before storing anything.
        if payload.get("contentVersionId") is None:
            return
        request_headers["X-AI-Content-Version-Id"] = payload["contentVersionId"]
        body = analyze_pdf(read_asset_bytes(object_key), visual_tagger, asset["clipVocabulary"], kw_model, object_key,
                           technical.get("pageCount"))
        api_response = requests.post(f"{BACKEND_URL}/api/assets/{asset_id}/ai-result", headers=request_headers,
                                     timeout=60, json=body)
    elif extension in TEXT_FORMATS or extension == "xlsx":
        api_response = requests.post(
            f"{BACKEND_URL}/api/assets/{asset_id}/ai-result",
            headers=request_headers,
            timeout=30,
            json={"metadata": {"ai": text_analysis_result(object_key, extension, asset.get("workbookPreviewKey"))}},
        )
    elif extension in ("webp", "tif", "tiff"):
        result = raster_analysis_result(asset, object_key, extension, request_headers)
        api_response = requests.post(
            f"{BACKEND_URL}/api/assets/{asset_id}/ai-result",
            headers=request_headers,
            timeout=30,
            json={"metadata": {"ai": result}},
        )
    elif object_key.lower().endswith((".png", ".jpg", ".jpeg", ".gif", ".tga")):

        print("Image Asset Detected")

        image = None
        if technical.get("textureUsage") in ("normal", "roughness", "metallic", "mask"):
            results, tags, clip_metadata = [], [], {"status": "skipped_technical_texture"}
        else:
            if object_key.lower().endswith(".tga"):
                preview = requests.get(f"{BACKEND_URL}/api/assets/{asset_id}/ai-image", headers=request_headers, timeout=30)
                preview.raise_for_status()
                foreground = Image.open(BytesIO(preview.content)).convert("RGBA")
                image = composite_neutral(foreground)
            else:
                image = Image.open(BytesIO(read_asset_bytes(object_key)))
            results, tags, clip_metadata = visual_tagger.classify(image, asset["clipVocabulary"], "image")
        clip_metadata["sourceFilename"] = object_key

        # AI-assisted naming: the uploader's texture use, then file-name clues, then the image itself.
        # A failure here never blocks the tag results.
        naming = None
        try:
            naming = naming_suggestion(asset.get("originalname") or object_key, image, classify_usage, technical.get("textureUsage"))
        except Exception as error:
            print("Naming suggestion failed:", type(error).__name__, flush=True)

        print("\nCLIP Results:")
        print(results[:10])

        print("\nGenerated Tags:")
        print(tags)

        api_response = requests.post(
            f"{BACKEND_URL}/api/assets/{asset_id}/ai-result",
            headers=request_headers,
            timeout=30,
            json={                
                "metadata": {
                "ai": {
                    "type": "image",
                    "imageTags": tags,
                    "clip": clip_metadata,
                    **({"usage": naming} if naming else {})
                        }

        }

            }
        )

    elif object_key.lower().endswith((".mp3", ".wav", ".ogg", ".m4a")):
        extension = "." + object_key.rsplit(".", 1)[-1].lower()
        try:
            content = read_asset_bytes(object_key)
        except Exception as error:
            print("Audio asset read failed:", type(error).__name__, flush=True)
            result = audio_failure("The saved audio file could not be read for analysis.")
        else:
            result = analyze_audio(content, extension, technical.get("audioContentMode", "auto"),
                                   yamnet_model, yamnet_class_names, whisper_model, kw_model)
        api_response = requests.post(
            f"{BACKEND_URL}/api/assets/{asset_id}/ai-result",
            headers=request_headers,
            timeout=30,
            json={"metadata": {"ai": result}},
        )


    elif object_key.lower().endswith((".obj", ".fbx", ".glb")):
        print("3D Asset Detected")

        model_bytes = read_asset_bytes(object_key)
        glb = object_key.lower().endswith(".glb")
        model_metadata = ({"type": "3d", "vertexCount": technical.get("vertexCount"),
                           "faceCount": technical.get("triangleCount")} if glb
                          else extract_model_metadata(object_key, model_bytes))

        try:
            vertices, triangles = (extract_glb_geometry(model_bytes) if glb
                                   else extract_model_geometry(object_key, model_bytes))
            rendered_preview = render_model_preview(
                vertices,
                triangles
            )
            semantic_results, semantic_tags, clip_metadata = visual_tagger.classify(
                rendered_preview,
                asset["clipVocabulary"],
                "3d",
                render_capabilities=("geometry",)
            )
            print("\n3D CLIP Results:")
            print(semantic_results[:10])
        except Exception as render_error:
            print("3D semantic rendering failed:", render_error)
            semantic_tags = []
            clip_metadata = {
                "model": "openai/clip-vit-base-patch32",
                "vocabularyVersion": asset.get("clipVocabulary", {}).get("version"),
                "vocabularyRevision": asset.get("clipVocabulary", {}).get("revision"),
                "status": "failed",
                "renderCapabilities": ["geometry"],
                "tagScores": []
            }

        model_metadata["semanticTags"] = semantic_tags
        clip_metadata["sourceFilename"] = object_key
        model_metadata["clip"] = clip_metadata

        print("\n3D Metadata:")
        print(model_metadata)

        api_response = requests.post(
            f"{BACKEND_URL}/api/assets/{asset_id}/ai-result",
            headers=request_headers,
            timeout=30,
            json={
                "metadata": {
                    "ai": model_metadata
                }
            }
        )


    else:

        print(
            f"Skipping asset {asset_id} because file type is unsupported"
        )

        return

    print("\nStore Result:")
    print(api_response.status_code)
    api_response.raise_for_status()
    print("\nAI processing completed.")


heartbeat.idle()
while True:
    _, raw_payload = r.brpop("ai_jobs")
    payload = None
    try:
        payload = json.loads(raw_payload)
        heartbeat.busy(payload.get("jobType") if isinstance(payload, dict) else None)
        process_asset(payload)
    except requests.RequestException as request_error:
        print("AI job request failed:", request_error, flush=True)
        status = request_error.response.status_code if request_error.response is not None else None
        attempts = payload.get("attempts", 0) if isinstance(payload, dict) else 3
        if (status is None or status >= 500) and attempts < 3:
            r.lpush("ai_jobs", json.dumps({**payload, "attempts": attempts + 1}))
    except Exception as processing_error:
        print("AI job processing failed:", processing_error, flush=True)
    finally:
        heartbeat.idle()
