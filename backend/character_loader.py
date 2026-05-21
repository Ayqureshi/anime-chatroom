import json
import os

def load_character(name):
    path = os.path.join(os.path.dirname(__file__), "characters", f"{name.lower()}.json")
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)
