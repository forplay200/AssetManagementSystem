from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
import redis
import json
import hmac
import os
import requests
from datetime import datetime, timezone

app = FastAPI()

r = redis.Redis.from_url(os.environ.get("REDIS_URL", "redis://redis:6379"), decode_responses=True)

class JobRequest(BaseModel):
    assetId: int = Field(gt=0)
    jobType: str = Field(min_length=1, max_length=80)


def require_service_token(x_ai_service_token: str | None = Header(default=None)):
    expected = os.environ.get("AI_SERVICE_TOKEN")
    if not expected:
        raise HTTPException(status_code=503, detail="AI service authentication is not configured")
    if not x_ai_service_token:
        raise HTTPException(status_code=401, detail="AI service authentication required")
    if not hmac.compare_digest(expected.encode("utf-8"), x_ai_service_token.encode("utf-8")):
        raise HTTPException(status_code=403, detail="Invalid AI service credentials")


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "ai-service"
    }

@app.post("/jobs", dependencies=[Depends(require_service_token)])
def create_job(job: JobRequest):
    try:
        info = requests.get(f'{os.environ.get("BACKEND_URL", "http://backend:3000")}/api/assets/{job.assetId}/info',
                            headers={"X-AI-Service-Token": os.environ["AI_SERVICE_TOKEN"]}, timeout=15)
        info.raise_for_status()
    except requests.RequestException:
        raise HTTPException(status_code=503, detail="Asset identity could not be verified")
    if info.json().get("mimetype") in ("video/mp4", "video/webm", "video/quicktime"):
        raise HTTPException(status_code=409, detail="Video tasks must be created through the backend durable job API")

    payload = {
        "assetId": job.assetId,
        "jobType": job.jobType,
        # Lets the backend's System Health page report how long the oldest job has waited.
        "queuedAt": datetime.now(timezone.utc).isoformat()
    }

    r.lpush(
        "ai_jobs",
        json.dumps(payload)
    )

    return {
        "assetId": job.assetId,
        "jobType": job.jobType,
        "status": "queued"
    }

