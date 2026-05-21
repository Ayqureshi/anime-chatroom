# backend/peek.py
import os
import sqlite3
from textwrap import shorten

def locate_db():
    """
    Resolve the SQLite path robustly whether this script is run from
    project root or from the backend/ folder.
    """
    here = os.path.abspath(os.path.dirname(__file__))
    db_path = os.path.join(here, "chat_memory.sqlite3")
    return db_path

def exists_or_hint(path):
    if not os.path.exists(path):
        print(f"❌ Database not found at: {path}")
        print("Hints:")
        print("  • Make sure your FastAPI app called init_db() (it creates the DB).")
        print("  • Hit the /chat endpoint at least once to populate data.")
        print("  • Verify the file name is 'chat_memory.sqlite3' in backend/.")
        raise SystemExit(1)

def print_rows(cur, q, title, limit=None):
    print(f"\n== {title} ==")
    if limit:
        q += f" LIMIT {int(limit)}"
    rows = list(cur.execute(q))
    if not rows:
        print("(empty)")
        return
    for r in rows:
        # shorten long text fields for cleaner viewing
        r = tuple(shorten(str(x), width=140, placeholder="…") for x in r)
        print(r)

def main():
    db = locate_db()
    exists_or_hint(db)
    con = sqlite3.connect(db)
    cur = con.cursor()

    print_rows(cur,
        "SELECT session_id, character, created_at FROM sessions "
        "ORDER BY created_at DESC",
        "sessions")

    print_rows(cur,
        "SELECT session_id, character, emotion, last_update, facts FROM state "
        "ORDER BY last_update DESC",
        "state")

    print_rows(cur,
        "SELECT session_id, character, role, content, ts FROM messages "
        "ORDER BY id DESC",
        "last 12 messages",
        limit=12)

    con.close()
    print("\n✅ Done.")

if __name__ == "__main__":
    main()
