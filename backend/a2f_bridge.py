"""
a2f_bridge.py — FastAPI bridge between the chatroom and NVIDIA Audio2Face
Port: 9002

Setup (one-time):
  1. Install Audio2Face inside NVIDIA Omniverse, open it
  2. In Audio2Face: Edit → Preferences → enable "Streaming Audio Player"
  3. pip install grpcio grpcio-tools soundfile resampy numpy
  4. Generate gRPC stubs from the proto:
       cd backend
       python -m grpc_tools.protoc -I proto --python_out=proto --grpc_python_out=proto proto/audio2face.proto
  5. Run: uvicorn a2f_bridge:app --port 9002

Audio2Face must be running (Omniverse) with the streaming service enabled.
The gRPC server listens on localhost:50051 by default.
"""

import io
import os
import struct
import numpy as np
import soundfile as sf
import resampy
import grpc
import requests as http_requests
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

# ── Generated gRPC stubs (run grpc_tools.protoc to create these) ──────────────
import sys
sys.path.insert(0, str(Path(__file__).parent / "proto"))
try:
    import audio2face_pb2
    import audio2face_pb2_grpc
    GRPC_STUBS_READY = True
except ImportError:
    GRPC_STUBS_READY = False
    print("⚠️  gRPC stubs not found — run grpc_tools.protoc first (see docstring)")

# ── Config ────────────────────────────────────────────────────────────────────
A2F_GRPC_HOST = os.getenv("A2F_HOST",  "localhost")
A2F_GRPC_PORT = int(os.getenv("A2F_PORT", "50051"))
A2F_SAMPLE_RATE = 22050   # Audio2Face requires 22050 Hz mono float32
CHUNK_BYTES     = 4096    # bytes per gRPC chunk (~512 float32 samples)

# ── App ───────────────────────────────────────────────────────────────────────
app = FastAPI(title="Audio2Face Bridge")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)

# ── Audio helpers ─────────────────────────────────────────────────────────────

def load_and_prepare(audio_url: str) -> np.ndarray:
    """
    Fetch audio from TTS server URL, decode, convert to
    22050 Hz mono float32 (what Audio2Face requires).
    """
    resp = http_requests.get(audio_url, timeout=15)
    resp.raise_for_status()

    # soundfile can decode MP3 if libsndfile ≥ 1.1.0, otherwise fall back to pydub
    try:
        audio, sr = sf.read(io.BytesIO(resp.content))
    except Exception:
        # pydub fallback for MP3
        from pydub import AudioSegment
        seg = AudioSegment.from_file(io.BytesIO(resp.content), format="mp3")
        seg = seg.set_frame_rate(A2F_SAMPLE_RATE).set_channels(1).set_sample_width(4)
        samples = np.frombuffer(seg.raw_data, dtype=np.float32)
        return samples

    if audio.ndim > 1:
        audio = audio.mean(axis=1)          # stereo → mono
    audio = audio.astype(np.float32)

    if sr != A2F_SAMPLE_RATE:
        audio = resampy.resample(audio, sr, A2F_SAMPLE_RATE)

    return audio


def audio_to_chunks(audio: np.ndarray):
    """Yield raw float32 bytes in CHUNK_BYTES-sized pieces."""
    raw = audio.tobytes()
    for i in range(0, len(raw), CHUNK_BYTES):
        yield raw[i : i + CHUNK_BYTES]


# ── gRPC helpers ──────────────────────────────────────────────────────────────

def stream_to_a2f(audio: np.ndarray):
    """
    Stream audio to Audio2Face and return the response containing
    blendshape names + per-frame values.
    """
    if not GRPC_STUBS_READY:
        raise RuntimeError("gRPC stubs not generated — see setup instructions")

    channel = grpc.insecure_channel(f"{A2F_GRPC_HOST}:{A2F_GRPC_PORT}")
    stub    = audio2face_pb2_grpc.Audio2FaceServiceStub(channel)

    def request_iterator():
        # 1. Header frame first
        yield audio2face_pb2.PushAudioStreamRequest(
            header=audio2face_pb2.PushAudioRequestHeader(
                samplerate=float(A2F_SAMPLE_RATE),
                prevent_neutral=False,
            )
        )
        # 2. Audio chunks
        for chunk in audio_to_chunks(audio):
            yield audio2face_pb2.PushAudioStreamRequest(audio_data=chunk)

    response = stub.PushAudioStream(request_iterator(), timeout=60)
    return response


def parse_response(response) -> list[dict]:
    """
    Convert gRPC response into a JSON-friendly list of frames:
    [{"time": 0.0, "blendshapes": {"jawOpen": 0.42, ...}}, ...]
    """
    if not response.success:
        raise RuntimeError(f"Audio2Face error: {response.error_msg}")

    bs_names = list(response.bs_names)
    frames   = []

    for entry in response.entries:
        bs_dict = {
            name: round(float(val), 4)
            for name, val in zip(bs_names, entry.values)
        }
        frames.append({"time": round(entry.time, 4), "blendshapes": bs_dict})

    return frames


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    ok = False
    msg = "gRPC stubs not generated"

    if GRPC_STUBS_READY:
        try:
            channel = grpc.insecure_channel(f"{A2F_GRPC_HOST}:{A2F_GRPC_PORT}")
            grpc.channel_ready_future(channel).result(timeout=2)
            ok  = True
            msg = "Audio2Face reachable"
        except grpc.FutureTimeoutError:
            msg = f"Audio2Face not reachable at {A2F_GRPC_HOST}:{A2F_GRPC_PORT}"

    return {"ok": ok, "msg": msg}


@app.post("/animate")
async def animate(request: Request):
    """
    Body: { "audio_url": "http://127.0.0.1:9000/media/audio/Yuna_....mp3" }

    Returns:
    {
      "frames": [
        { "time": 0.0, "blendshapes": { "jawOpen": 0.0, "eyeBlinkLeft": 0.1, ... } },
        { "time": 0.016, "blendshapes": { ... } },
        ...
      ],
      "duration": 3.2
    }
    """
    data      = await request.json()
    audio_url = data["audio_url"]

    try:
        audio  = load_and_prepare(audio_url)
        response = stream_to_a2f(audio)
        frames   = parse_response(response)
        duration = len(audio) / A2F_SAMPLE_RATE

        return {"frames": frames, "duration": round(duration, 3)}

    except Exception as e:
        return {"error": str(e), "frames": [], "duration": 0}
