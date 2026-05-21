import os, re, asyncio
from pathlib import Path
from datetime import datetime
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import edge_tts

app = FastAPI(title="TTS Service (Edge)")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], allow_methods=["*"], allow_headers=["*"], allow_credentials=True
)

# -------- Paths --------
BASE  = Path(__file__).parent
MEDIA = BASE / "media"; MEDIA.mkdir(exist_ok=True)
AUDIO = MEDIA / "audio"; AUDIO.mkdir(exist_ok=True)

# -------- Config (env overridable) --------
# Public base for links returned to clients
PUBLIC_BASE = os.getenv("PUBLIC_BASE", "http://127.0.0.1:9000")
# Default voice/rate/pitch
EDGE_VOICE  = os.getenv("EDGE_VOICE", "en-US-AriaNeural")
EDGE_RATE   = os.getenv("EDGE_RATE",  "+0%")   # e.g. "+10%"
EDGE_PITCH  = os.getenv("EDGE_PITCH", "+0Hz")  # e.g. "+2st"
# Optional per-character voice mapping
VOICE_MAP = {
    "yuna": "en-US-AriaNeural",
    "sora": "en-US-GuyNeural",
    "mika": "en-US-JennyNeural",
}
# Emotion → voice modulation (rate, pitch)
EMOTION_MODIFIERS = {
    "Neutral":   {"rate": "+0%",   "pitch": "+0Hz"},
    "Flustered": {"rate": "+15%",  "pitch": "+25Hz"},  # faster, higher — nervous stammer energy
    "Angry":     {"rate": "+20%",  "pitch": "-10Hz"},  # sharp and fast, slightly gruff
    "Soft":      {"rate": "-12%",  "pitch": "-5Hz"},   # slower, intimate, lower
}

# -------- Helpers --------
def clean_text(t: str) -> str:
    """Light cleanup so TTS doesn’t stumble on RP markup."""
    t = t.replace("—", "-").replace("…", "...")
    t = re.sub(r"\*[^*]+\*", "", t)                         # remove *stage dirs*
    t = re.sub(r"\[[^\]]+\]|\([^)]*\)", "", t)             # remove [notes]/(notes)
    t = re.sub(r"(\b\w)-(\w)", r"\1… \2", t)               # smooth "B-baka" -> "B… baka"
    return re.sub(r"\s+", " ", t).strip()

def choose_voice(character: str) -> str:
    if not character: return EDGE_VOICE
    return VOICE_MAP.get(character.lower(), EDGE_VOICE)

def choose_modifiers(emotion: str) -> tuple[str, str]:
    mod = EMOTION_MODIFIERS.get(emotion, EMOTION_MODIFIERS["Neutral"])
    return mod["rate"], mod["pitch"]

def make_names(character: str, session_id: str):
    safe_char = "".join(c for c in (character or "Voice") if c.isalnum())
    safe_sess = "".join(c for c in (session_id or "default") if c.isalnum() or c in "-_")
    ts = datetime.utcnow().strftime("%Y%m%d-%H%M%S-%f")
    name = f"{safe_char}_{safe_sess}_{ts}"
    return name, AUDIO / f"{name}.mp3"

# -------- Static files --------
app.mount("/media", StaticFiles(directory=str(MEDIA)), name="media")

# -------- Routes --------
@app.get("/health")
def health():
    return {
        "ok": True,
        "voice": EDGE_VOICE,
        "rate": EDGE_RATE,
        "pitch": EDGE_PITCH,
        "public_base": PUBLIC_BASE
    }

@app.post("/speak")
async def speak(request: Request):
    """
    Body: { "text": "...", "character": "Yuna", "session_id": "demo-1" }
    Returns:
    {
      "text": "<echo of (cleaned) text>",
      "audio_url": "http://127.0.0.1:9000/media/audio/<file>.mp3",
      "format": "mp3",
      "voice": "<voice used>"
    }
    """
    data = await request.json()
    raw_text   = data["text"]
    character  = data.get("character", "Voice")
    session_id = data.get("session_id", "default")
    emotion    = data.get("emotion", "Neutral")

    text      = clean_text(raw_text)
    voice     = choose_voice(character)
    rate, pitch = choose_modifiers(emotion)
    out_name, out_mp3 = make_names(character, session_id)

    # Retry up to 3 times — Microsoft's WSS endpoint occasionally returns 403
    last_err = None
    for attempt in range(3):
        try:
            communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
            with open(out_mp3, "wb") as f:
                async for chunk in communicate.stream():
                    if chunk["type"] == "audio":
                        f.write(chunk["data"])
            break  # success
        except Exception as e:
            last_err = e
            if attempt < 2:
                await asyncio.sleep(1.5)
    else:
        raise RuntimeError(f"Edge TTS failed after 3 attempts: {last_err}")

    full_url = f"{PUBLIC_BASE}/media/audio/{out_mp3.name}"
    return {"text": text, "audio_url": full_url, "format": "mp3", "voice": voice, "emotion": emotion}
