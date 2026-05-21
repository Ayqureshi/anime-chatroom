# backend/app.py
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from typing import Optional
import json

from chat_logic import generate_character_response, generate_character_response_stream
from memory import (
    init_db, ensure_session, add_message,
    update_emotion_from_user_text, get_emotion,
    build_memory_snippet, append_fact, get_state, reset_session
)

app = FastAPI(title="Anime Chatroom API", version="0.1.0")

# Initialize SQLite tables on startup
init_db()

# Allow local dev frontends
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # tighten later if you want
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
async def health():
    return {"ok": True}

@app.post("/chat/")
async def chat(request: Request):
    """
    Body:
    {
      "session_id": "demo-1",
      "character": "Yuna",
      "message": "You looked really strong in battle!",
      // optional override if you want to force it
      "emotion": "Flustered"
    }
    """
    data = await request.json()
    session_id: str = data["session_id"]
    character: str  = data["character"]
    user_input: str = data["message"]
    forced_emotion: Optional[str] = data.get("emotion")

    # Ensure session + default state exist
    ensure_session(session_id, character)

    # Update emotion from user text (unless an emotion was forced)
    if forced_emotion:
        emotion = forced_emotion
    else:
        emotion = update_emotion_from_user_text(session_id, character, user_input)

    # Store user message
    add_message(session_id, character, "user", user_input)

    # Build memory/context snippet for the LLM
    memory_snippet = build_memory_snippet(session_id, character)

    async def event_stream():
        # 1. Send emotion first
        yield f"data: {json.dumps({'type': 'emotion', 'emotion': emotion})}\n\n"

        # 2. Stream chunks
        full_reply = ""
        for chunk in generate_character_response_stream(
            user_input=user_input,
            character_name=character,
            emotion_state=emotion,
            memory=memory_snippet
        ):
            full_reply += chunk
            yield f"data: {json.dumps({'type': 'chunk', 'content': chunk})}\n\n"

        # 3. Save assistant reply & check facts
        add_message(session_id, character, "assistant", full_reply.strip())
        low = user_input.lower()
        if any(k in low for k in ("love", "cute", "strong", "thank")):
            append_fact(session_id, character, "User complimented/confessed recently")

        # 4. Notify done
        yield f"data: {json.dumps({'type': 'done'})}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")

@app.get("/state/")
async def state(session_id: str, character: str):
    """
    Query params:
      /state/?session_id=demo-1&character=Yuna
    """
    ensure_session(session_id, character)
    return get_state(session_id, character)

@app.post("/reset/")
async def reset(request: Request):
    """
    Body:
    {
      "session_id": "demo-1",
      "character": "Yuna"
    }
    """
    data = await request.json()
    session_id: str = data["session_id"]
    character: str  = data["character"]
    ensure_session(session_id, character)
    reset_session(session_id, character)
    return {"ok": True, "session_id": session_id, "character": character}
