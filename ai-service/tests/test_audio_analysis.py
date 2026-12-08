import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np

from audio_analysis import analyze_audio, has_speech


class AudioAnalysisTests(unittest.TestCase):
    def setUp(self):
        self.classifier = Mock(return_value=(np.array([[0.8, 0.01]]), None, None))
        self.whisper = Mock()
        self.keywords = Mock(return_value=[("level design", 0.8)])
        self.keybert = Mock(extract_keywords=self.keywords)

    def analyze(self, content, mode="auto"):
        return analyze_audio(content, ".ogg", mode, self.classifier, ["sound", "noise"], self.whisper, self.keybert)

    def test_silence_has_no_forced_transcript_or_labels(self):
        pcm = bytes(16000 * 2)
        self.assertFalse(has_speech(pcm, "auto"))
        with patch("audio_analysis.decode_audio", return_value=pcm):
            result = self.analyze(b"")
        self.assertEqual(result["transcriptionStatus"], "skipped_no_speech")
        self.assertEqual(result["audioTags"], [])
        self.assertIsNone(result["transcript"])
        self.assertIsNone(result["summary"])
        self.whisper.transcribe.assert_not_called()

    def test_music_choice_keeps_sound_tags_and_skips_transcription(self):
        pcm = np.full(16000, 8192, dtype="<i2").tobytes()
        with patch("audio_analysis.decode_audio", return_value=pcm), patch("audio_analysis.has_speech") as vad:
            result = self.analyze(b"", "music")
        self.assertEqual(result["audioTags"], ["sound"])
        self.assertEqual(result["transcriptionStatus"], "skipped_user_choice")
        vad.assert_not_called()
        self.whisper.transcribe.assert_not_called()

    def test_transcription_failure_preserves_yamnet_results(self):
        self.whisper.transcribe.side_effect = RuntimeError("Speech model unavailable")
        pcm = np.full(16000, 8192, dtype="<i2").tobytes()
        with patch("audio_analysis.decode_audio", return_value=pcm), patch("audio_analysis.has_speech", return_value=True):
            result = self.analyze(b"")
        self.assertEqual(result["audioTags"], ["sound"])
        self.assertEqual(result["audioClassificationStatus"], "completed")
        self.assertEqual(result["transcriptionStatus"], "failed")

    def test_real_vorbis_decode_and_speech_gate(self):
        ogg = subprocess.check_output(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
             "-t", "1", "-c:a", "libvorbis", "-f", "ogg", "pipe:1"]
        )
        result = self.analyze(ogg)
        self.assertEqual(result["audioClassificationStatus"], "completed")
        self.assertEqual(result["transcriptionStatus"], "skipped_no_speech")

    def test_real_aac_m4a_is_decoded_and_silence_skips_transcription(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "sample.m4a"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono",
                            "-t", "1", "-c:a", "aac", str(path)], check=True)
            result = analyze_audio(path.read_bytes(), ".m4a", "auto", self.classifier, ["sound", "noise"], self.whisper, self.keybert)
        self.assertEqual(result["audioClassificationStatus"], "completed")
        self.assertEqual(result["transcriptionStatus"], "skipped_no_speech")
        self.whisper.transcribe.assert_not_called()
