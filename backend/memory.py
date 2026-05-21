# backend/memory.py
import os
import sqlite3
from datetime import datetime, timedelta

DB_PATH = os.path.join(os.path.dirname(__file__), "chat_memory.sqlite3")

EMOTIONS = ("Neutral", "Flustered", "Soft", "Angry")

COMPLIMENT_WORDS = {"cute", "pretty", "beautiful", "strong", "amazing", "awesome", "proud", "brave"}
INSULT_WORDS     = {"stupid", "idiot", "hate", "ugly", "weak", "useless", "annoying", "shut up"}
AFFECTION_WORDS  = {"love", "like you", "care", "miss you", "hug", "kiss"}

def _conn():
    return sqlite3.connect(DB_PATH)

def init_db():
    with _conn() as con:
        cur = con.cursor()
        cur.execute("""
        CREATE TABLE IF NOT EXISTS sessions (
            session_id TEXT NOT NULL,
            character  TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (session_id, character)
        )""")
        cur.execute("""
        CREATE TABLE IF NOT EXISTS state (
            session_id TEXT NOT NULL,
            character  TEXT NOT NULL,
            emotion    TEXT NOT NULL,
            last_update TEXT NOT NULL,
            facts      TEXT DEFAULT '',
            PRIMARY KEY (session_id, character),
            FOREIGN KEY (session_id, character)
              REFERENCES sessions(session_id, character)
        )""")
        cur.execute("""
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            character  TEXT NOT NULL,
            role       TEXT NOT NULL,   -- 'user' or 'assistant'
            content    TEXT NOT NULL,
            ts         TEXT NOT NULL
        )""")
        con.commit()

def ensure_session(session_id: str, character: str):
    with _conn() as con:
        cur = con.cursor()
        cur.execute("INSERT OR IGNORE INTO sessions(session_id, character, created_at) VALUES(?,?,?)",
                    (session_id, character, datetime.utcnow().isoformat()))
        cur.execute("INSERT OR IGNORE INTO state(session_id, character, emotion, last_update, facts) VALUES(?,?,?,?,?)",
                    (session_id, character, "Neutral", datetime.utcnow().isoformat(), ""))
        con.commit()

def get_emotion(session_id: str, character: str) -> str:
    with _conn() as con:
        cur = con.cursor()
        cur.execute("SELECT emotion FROM state WHERE session_id=? AND character=?", (session_id, character))
        row = cur.fetchone()
        return row[0] if row else "Neutral"

def set_emotion(session_id: str, character: str, emotion: str):
    if emotion not in EMOTIONS: emotion = "Neutral"
    with _conn() as con:
        cur = con.cursor()
        cur.execute("UPDATE state SET emotion=?, last_update=? WHERE session_id=? AND character=?",
                    (emotion, datetime.utcnow().isoformat(), session_id, character))
        con.commit()

def append_fact(session_id: str, character: str, fact: str, max_len=400):
    with _conn() as con:
        cur = con.cursor()
        cur.execute("SELECT facts FROM state WHERE session_id=? AND character=?", (session_id, character))
        row = cur.fetchone()
        facts = (row[0] or "")
        new = (facts + (" | " if facts else "") + fact).strip()
        if len(new) > max_len:
            new = new[-max_len:]  # trim from the front
        cur.execute("UPDATE state SET facts=?, last_update=? WHERE session_id=? AND character=?",
                    (new, datetime.utcnow().isoformat(), session_id, character))
        con.commit()

def get_facts(session_id: str, character: str) -> str:
    with _conn() as con:
        cur = con.cursor()
        cur.execute("SELECT facts FROM state WHERE session_id=? AND character=?", (session_id, character))
        row = cur.fetchone()
        return row[0] if row and row[0] else ""

def add_message(session_id: str, character: str, role: str, content: str):
    with _conn() as con:
        cur = con.cursor()
        cur.execute("INSERT INTO messages(session_id, character, role, content, ts) VALUES(?,?,?,?,?)",
                    (session_id, character, role, content, datetime.utcnow().isoformat()))
        con.commit()

def recent_history(session_id: str, character: str, limit: int = 6):
    with _conn() as con:
        cur = con.cursor()
        cur.execute("""
            SELECT role, content FROM messages
            WHERE session_id=? AND character=?
            ORDER BY id DESC LIMIT ?
        """, (session_id, character, limit))
        rows = cur.fetchall()
        # return newest→oldest as a small formatted snippet
        rows.reverse()
        return "\n".join(f"{r.upper()}: {c}" for r, c in rows)

def _contains_any(text: str, vocab: set) -> bool:
    t = text.lower()
    return any(w in t for w in vocab)

def update_emotion_from_user_text(session_id: str, character: str, user_text: str):
    """
    Very simple heuristic FSM:
    - Compliment → Flustered
    - Affection → Soft
    - Insult → Angry
    - Otherwise → gentle decay toward Neutral after 10 minutes
    """
    current = get_emotion(session_id, character)
    t = user_text.lower()

    if _contains_any(t, INSULT_WORDS):
        set_emotion(session_id, character, "Angry")
        return "Angry"

    if _contains_any(t, AFFECTION_WORDS):
        set_emotion(session_id, character, "Soft")
        return "Soft"

    if _contains_any(t, COMPLIMENT_WORDS):
        set_emotion(session_id, character, "Flustered")
        return "Flustered"

    # decay toward Neutral based on time (optional simple decay)
    with _conn() as con:
        cur = con.cursor()
        cur.execute("SELECT last_update FROM state WHERE session_id=? AND character=?", (session_id, character))
        row = cur.fetchone()
        if row:
            try:
                last = datetime.fromisoformat(row[0])
                if datetime.utcnow() - last > timedelta(minutes=10):
                    set_emotion(session_id, character, "Neutral")
                    return "Neutral"
            except Exception:
                pass

    return current

def build_memory_snippet(session_id: str, character: str, history_lines: int = 6) -> str:
    facts = get_facts(session_id, character)
    history = recent_history(session_id, character, limit=history_lines)
    parts = []
    if facts:
        parts.append(f"Known facts: {facts}")
    if history:
        parts.append("Recent exchanges:\n" + history)
    return "\n".join(parts) if parts else "No prior context."

def get_state(session_id: str, character: str):
    with _conn() as con:
        cur = con.cursor()
        cur.execute("SELECT emotion, last_update, facts FROM state WHERE session_id=? AND character=?",
                    (session_id, character))
        row = cur.fetchone()
        if not row:
            return {"emotion": "Neutral", "last_update": None, "facts": ""}
        return {"emotion": row[0], "last_update": row[1], "facts": row[2]}

def reset_session(session_id: str, character: str):
    with _conn() as con:
        cur = con.cursor()
        cur.execute("DELETE FROM messages WHERE session_id=? AND character=?", (session_id, character))
        cur.execute("""UPDATE state SET emotion='Neutral', last_update=datetime('now'), facts=''
                       WHERE session_id=? AND character=?""", (session_id, character))
        con.commit()
