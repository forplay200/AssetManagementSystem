import os
import subprocess
from tempfile import NamedTemporaryFile

import numpy as np
import webrtcvad

from audio_tags import select_audio_tags

SAMPLE_RATE = 16000


def decode_audio(content, extension):
    maximum = float(os.getenv("AUDIO_MAX_SECONDS", "600"))
    if not 0 < maximum <= 1800:
        maximum = 600
    with NamedTemporaryFile(suffix=extension) as source:
        source.write(content)
        source.flush()
        demuxer = ["-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"] if extension.lower() == ".m4a" else []
        process = subprocess.run(
            ["ffmpeg", "-v", "error", "-xerror", "-nostdin", "-protocol_whitelist", "file",
             "-max_alloc", "67108864", *demuxer, "-i", source.name, "-t", str(maximum + 1),
             "-map", "0:a:0", "-threads", "1", "-ac", "1", "-ar", str(SAMPLE_RATE),
             "-f", "s16le", "pipe:1"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=45, check=True,
        )
    pcm = process.stdout
    if not pcm or len(pcm) > int(maximum * SAMPLE_RATE * 2) + 2:
        raise ValueError("Audio exceeds the analysis duration limit or could not be decoded.")
    return pcm


def has_speech(pcm, mode):
    detector = webrtcvad.Vad(int(os.getenv("AUDIO_VAD_MODE", "3" if mode == "auto" else "2")))
    frame_size = 960  # 30 ms, 16 kHz, signed 16-bit mono
    minimum_ms = max(30, int(os.getenv("AUDIO_MIN_VOICED_MS", "450")))
    minimum_run = min(5, (minimum_ms + 29) // 30)
    voiced = longest = consecutive = 0
    for offset in range(0, len(pcm) - frame_size + 1, frame_size):
        if detector.is_speech(pcm[offset:offset + frame_size], SAMPLE_RATE):
            voiced += 1
            consecutive += 1
            longest = max(longest, consecutive)
            if voiced * 30 >= minimum_ms and longest >= minimum_run:
                return True
        else:
            consecutive = 0
    return False


def audio_failure(reason=None):
    return {
        "type": "audio", "audioTags": [], "transcript": None, "keywords": [], "summary": None,
        "audioClassificationStatus": "failed", "transcriptionStatus": "failed",
        **({"transcriptionReason": reason} if reason else {}),
    }


def analyze_audio(content, extension, mode, yamnet, class_names, whisper, keybert):
    result = audio_failure()
    try:
        pcm = decode_audio(content, extension)
    except (ValueError, OSError, subprocess.SubprocessError):
        return {**result, "transcriptionReason": "The audio could not be decoded for analysis."}
    waveform = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    try:
        score_sum = None
        frames = 0
        chunk_size = 15 * SAMPLE_RATE
        for start in range(0, len(waveform), chunk_size):
            scores, _, _ = yamnet(waveform[start:start + chunk_size])
            scores = np.asarray(scores)
            total = scores.sum(axis=0)
            score_sum = total if score_sum is None else score_sum + total
            frames += len(scores)
        if frames and np.max(np.abs(waveform)) >= 0.001:
            result["audioTags"] = select_audio_tags(score_sum / frames, class_names)
        result["audioClassificationStatus"] = "completed"
    except Exception as error:
        print("Audio classification failed:", type(error).__name__, flush=True)

    if mode == "music":
        return {**result, "transcriptionStatus": "skipped_user_choice", "transcriptionReason": "Transcription skipped for music / sound effects."}
    try:
        if not has_speech(pcm, mode):
            return {**result, "transcriptionStatus": "skipped_no_speech", "transcriptionReason": "No reliable speech detected."}
        decoded = whisper.transcribe(waveform, fp16=False, condition_on_previous_text=False)
        segments = [
            segment["text"].strip() for segment in decoded["segments"]
            if segment["no_speech_prob"] < 0.6 and segment["avg_logprob"] >= -1.0
            and segment["compression_ratio"] <= 2.4 and segment["text"].strip()
        ]
        transcript = " ".join(segments)[:24000]
        if not transcript:
            return {**result, "transcriptionStatus": "skipped_no_speech", "transcriptionReason": "No reliable speech detected."}
    except Exception as error:
        print("Audio transcription failed:", type(error).__name__, flush=True)
        return {**result, "transcriptionReason": "Transcription failed. You can run audio analysis again."}
    result.update(transcriptionStatus="completed", transcript=transcript)
    try:
        result["keywords"] = [word for word, _score in keybert.extract_keywords(transcript, top_n=5)]
    except Exception as error:
        print("Transcript keyword extraction failed:", type(error).__name__, flush=True)
    return result
