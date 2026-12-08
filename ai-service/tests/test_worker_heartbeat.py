import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from worker_heartbeat import KEY_PREFIX, TTL_SECONDS, Heartbeat


class FakeRedis:
    def __init__(self, fail=False):
        self.values = {}
        self.expiry = {}
        self.fail = fail

    def set(self, key, value, ex=None):
        if self.fail:
            raise ConnectionError("redis is down")
        self.values[key] = value
        self.expiry[key] = ex


class Clock:
    def __init__(self):
        self.ticks = 0

    def __call__(self):
        self.ticks += 1
        return f"2026-12-01T12:00:{self.ticks:02d}+00:00"


class HeartbeatTests(unittest.TestCase):
    def test_starts_as_starting_and_keeps_the_record_for_a_day(self):
        client = FakeRedis()
        heartbeat = Heartbeat(client, worker_id="worker-1", clock=Clock())
        self.assertTrue(heartbeat.beat())
        key = KEY_PREFIX + "worker-1"
        record = json.loads(client.values[key])
        self.assertEqual(record["state"], "starting")
        self.assertEqual(record["workerId"], "worker-1")
        self.assertIsNone(record["job"])
        self.assertEqual(client.expiry[key], TTL_SECONDS)

    def test_busy_records_only_the_job_type_and_start_time(self):
        client = FakeRedis()
        heartbeat = Heartbeat(client, worker_id="worker-1", clock=Clock())
        heartbeat.busy("video_visual_tags")
        record = json.loads(client.values[heartbeat.key])
        self.assertEqual(record["state"], "busy")
        self.assertEqual(set(record["job"]), {"jobType", "since"})
        self.assertEqual(record["job"]["jobType"], "video_visual_tags")
        heartbeat.idle()
        record = json.loads(client.values[heartbeat.key])
        self.assertEqual(record["state"], "idle")
        self.assertIsNone(record["job"])

    def test_unknown_job_types_are_labelled_and_long_ones_truncated(self):
        client = FakeRedis()
        heartbeat = Heartbeat(client, worker_id="worker-1", clock=Clock())
        heartbeat.busy(None)
        self.assertEqual(json.loads(client.values[heartbeat.key])["job"]["jobType"], "unknown")
        heartbeat.busy("x" * 200)
        self.assertEqual(len(json.loads(client.values[heartbeat.key])["job"]["jobType"]), 80)

    def test_a_failed_write_never_raises(self):
        heartbeat = Heartbeat(FakeRedis(fail=True), worker_id="worker-1", clock=Clock())
        self.assertFalse(heartbeat.beat())
        heartbeat.busy("auto_tag")
        heartbeat.idle()

    def test_the_background_thread_writes_until_stopped(self):
        client = FakeRedis()
        heartbeat = Heartbeat(client, worker_id="worker-1", clock=Clock(), interval=0.01)
        thread = heartbeat.start()
        heartbeat.stop()
        thread.join(timeout=1)
        self.assertFalse(thread.is_alive())
        self.assertIn(heartbeat.key, client.values)


if __name__ == "__main__":
    unittest.main()
