"""Liveness record for the System Health page.

The AI worker writes its state to Redis every few seconds from a background thread. The record names the kind of job
being processed and since when, never the asset, so administrators can see whether AI work is moving without seeing
workspace content.
"""
import json
import socket
import threading
from datetime import datetime, timezone

KEY_PREFIX = "ai_worker:heartbeat:"
INTERVAL_SECONDS = 15
# Kept for a day so that after a long outage the page can still say when the worker was last seen.
TTL_SECONDS = 24 * 60 * 60


def utc_now():
    return datetime.now(timezone.utc).isoformat()


class Heartbeat:
    def __init__(self, client, worker_id=None, clock=utc_now, interval=INTERVAL_SECONDS):
        self.client = client
        self.worker_id = (worker_id or socket.gethostname() or "worker")[:64]
        self.key = KEY_PREFIX + self.worker_id
        self.clock = clock
        self.interval = interval
        self.started_at = clock()
        self._state = "starting"
        self._job = None
        self._lock = threading.Lock()
        self._stop = threading.Event()

    def record(self):
        with self._lock:
            return {
                "workerId": self.worker_id,
                "state": self._state,
                "job": self._job,
                "startedAt": self.started_at,
                "updatedAt": self.clock(),
            }

    def beat(self):
        try:
            self.client.set(self.key, json.dumps(self.record()), ex=TTL_SECONDS)
            return True
        except Exception as error:  # A heartbeat failure must never stop AI processing.
            print("Worker heartbeat could not be written:", error, flush=True)
            return False

    def idle(self):
        self._set("idle", None)

    def busy(self, job_type):
        self._set("busy", {"jobType": str(job_type or "unknown")[:80], "since": self.clock()})

    def _set(self, state, job):
        with self._lock:
            self._state = state
            self._job = job
        self.beat()

    def start(self):
        thread = threading.Thread(target=self._run, name="worker-heartbeat", daemon=True)
        thread.start()
        return thread

    def _run(self):
        while not self._stop.is_set():
            self.beat()
            self._stop.wait(self.interval)

    def stop(self):
        self._stop.set()
