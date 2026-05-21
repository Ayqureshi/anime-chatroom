import requests
import math
import json
from character_loader import load_character

LMSTUDIO_URL = "http://localhost:1234/v1/chat/completions"

# ------- Token budgeting helpers (approximate) -------

def approx_tokens(text: str) -> int:
    """
    Heuristic token estimate: ~4 chars per token (English, short lines).
    It's not perfect but good enough to budget max_tokens.
    """
    if not text:
        return 0
    # be conservative: assume 3.75 chars/token
    return max(1, math.ceil(len(text) / 3.75))

def count_chat_messages_tokens(messages) -> int:
    total = 0
    for m in messages:
        # rough overhead per message for roles/formatting
        total += 6
        total += approx_tokens(m.get("content", ""))
    return total

def calc_max_tokens(messages, context_window=8192, safety_margin=256, hard_cap=512, hard_floor=64):
    """
    context_window: model context (tokens). Many Mistral-based models are 8k.
    safety_margin: keep room so the model won't hit the ceiling.
    hard_cap: never allow responses longer than this to keep latency stable.
    """
    used = count_chat_messages_tokens(messages)
    budget = context_window - used - safety_margin
    if budget < hard_floor:
        # fall back to a short reply if prompt is huge
        return hard_floor
    return min(hard_cap, budget)

# ------- Prompt builders -------

def _build_system_prompt(character, emotion_state, memory):
    return f"""You are {character['name']}, a {character['archetype']}.
{character['base_prompt']}

Rules:
- Stay fully in character (anime-style dialogue).
- Do NOT include meta-instructions or prefixes like "User:" or "Respond as ...".
- 1–4 lines unless explicitly asked for more.
- Use subtle stage directions only when helpful (e.g., *blushes*, *sighs*).
- End with a complete, natural sentence. Avoid ellipses ("...") unless truly in-character and *complete*.

Current Emotion: {emotion_state}
Emotion guidance: {character['emotion_modifiers'].get(emotion_state, '')}
Memory/context:
{memory if memory else 'N/A'}"""

def _build_messages(system_text: str, user_text: str):
    return [
        {"role": "system", "content": system_text.strip()},
        {"role": "user",   "content": user_text.strip()},
    ]

# ------- Output cleanup and finishing -------

_TERMINATORS = (".", "!", "?", "~", "♪", "♡")

def looks_incomplete(s: str) -> bool:
    if not s:
        return True
    t = s.strip()
    # Obvious truncation markers
    if t.endswith("...") or t.endswith("..") or t.endswith("—") or t.endswith("-"):
        return True
    # If there's no terminal punctuation in the last ~40 chars, consider incomplete
    tail = t[-40:]
    if not any(p in tail for p in _TERMINATORS):
        return True
    return False

def sanitize_reply(text: str) -> str:
    if not text:
        return text
    # Remove accidental prompt echoes
    for marker in ("Respond as", "User:", "USER:", "You:", "YOU:"):
        idx = text.find(marker)
        if idx != -1:
            text = text[:idx].strip()
    return text.strip()

def finish_naturally(previous_reply: str) -> str:
    """
    Tiny follow-up call: ask the model to finish the thought in 1 short line.
    This is local (LM Studio) and very fast.
    """
    follow_messages = [
        {
            "role": "system",
            "content": "You are polishing an anime character's reply. Do not rewrite; just finish the last sentence naturally in 1 short line. No ellipses."
        },
        {
            "role": "user",
            "content": f"Continue and finish naturally (1 line max):\n{previous_reply.strip()}"
        }
    ]
    payload = {
        "model": "openhermes",
        "messages": follow_messages,
        "temperature": 0.6,
        "max_tokens": 48,
        "stop": ["\nUser:", "\nUSER:", "\nYou:", "\nYOU:"]
    }
    try:
        r = requests.post(LMSTUDIO_URL, json=payload, timeout=30)
        r.raise_for_status()
        add = r.json()["choices"][0]["message"]["content"].strip()
        # If the continuation repeats the whole thing, just return original
        if len(add) < 2:
            return previous_reply.strip()
        # Combine gracefully
        combined = previous_reply.rstrip()
        # Ensure spacing
        if not combined.endswith((" ", "\n")):
            combined += " "
        combined += add
        return combined.strip()
    except Exception:
        # Fallback: add a period if totally missing
        t = previous_reply.strip()
        if not t.endswith(_TERMINATORS):
            t += "."
        return t

def finish_naturally_stream(previous_reply: str):
    follow_messages = [
        {
            "role": "system",
            "content": "You are polishing an anime character's reply. Do not rewrite; just finish the last sentence naturally in 1 short line. No ellipses."
        },
        {
            "role": "user",
            "content": f"Continue and finish naturally (1 line max):\n{previous_reply.strip()}"
        }
    ]
    payload = {
        "model": "openhermes",
        "messages": follow_messages,
        "temperature": 0.6,
        "max_tokens": 48,
        "stop": ["\nUser:", "\nUSER:", "\nYou:", "\nYOU:"],
        "stream": True
    }
    
    # We yield a space block to ensure spacing if needed
    if not previous_reply.endswith((" ", "\n")):
        yield " "
        
    try:
        r = requests.post(LMSTUDIO_URL, json=payload, stream=True, timeout=30)
        r.raise_for_status()
        for line in r.iter_lines():
            if line:
                decoded_line = line.decode('utf-8')
                if decoded_line.startswith("data: "):
                    data_str = decoded_line[6:]
                    if data_str == "[DONE]":
                        break
                    try:
                        data = json.loads(data_str)
                        content = data["choices"][0]["delta"].get("content", "")
                        if content:
                            yield content
                    except json.JSONDecodeError:
                        pass
    except Exception:
        t = previous_reply.strip()
        if not t.endswith(_TERMINATORS):
            yield "."

# ------- Main entry -------

def generate_character_response(user_input, character_name, emotion_state, memory):
    try:
        character = load_character(character_name)
        system_text = _build_system_prompt(character, emotion_state, memory)
        messages = _build_messages(system_text, user_input)

        payload = {
            "model": "openhermes",  # LM Studio ignores the name
            "messages": messages,
            "temperature": 0.75,
            "stop": ["\nUser:", "\nUSER:", "\nYou:", "\nYOU:"]
        }

        # Budget max_tokens dynamically
        payload["max_tokens"] = calc_max_tokens(messages)

        r = requests.post(LMSTUDIO_URL, json=payload, timeout=60)
        r.raise_for_status()
        reply = r.json()["choices"][0]["message"]["content"]
        reply = sanitize_reply(reply)

        if looks_incomplete(reply):
            # Try a tiny follow-up to finish naturally
            reply = finish_naturally(reply)
            reply = sanitize_reply(reply)

        # Final safety: ensure terminal punctuation
        t = reply.strip()
        if t and not t.endswith(_TERMINATORS):
            t += "."
        return t

    except requests.exceptions.RequestException as e:
        print("🚨 LM Studio API error:", e)
        return "The local LLM isn’t responding. Is LM Studio’s server running at http://localhost:1234/v1?"

    except Exception as e:
        print("🚨 Internal error:", e)
        return "Oops! Something broke in the anime universe..."

def generate_character_response_stream(user_input, character_name, emotion_state, memory):
    try:
        character = load_character(character_name)
        system_text = _build_system_prompt(character, emotion_state, memory)
        messages = _build_messages(system_text, user_input)

        payload = {
            "model": "openhermes",
            "messages": messages,
            "temperature": 0.75,
            "stop": ["\nUser:", "\nUSER:", "\nYou:", "\nYOU:"],
            "stream": True
        }
        payload["max_tokens"] = calc_max_tokens(messages)

        r = requests.post(LMSTUDIO_URL, json=payload, stream=True, timeout=60)
        r.raise_for_status()

        generated_text = ""
        for line in r.iter_lines():
            if line:
                decoded_line = line.decode('utf-8')
                if decoded_line.startswith("data: "):
                    data_str = decoded_line[6:]
                    if data_str == "[DONE]":
                        break
                    try:
                        data = json.loads(data_str)
                        content = data["choices"][0]["delta"].get("content", "")
                        if content:
                            generated_text += content
                            yield content
                    except json.JSONDecodeError:
                        pass

        # check completion
        if looks_incomplete(generated_text):
            for extra_chunk in finish_naturally_stream(generated_text):
                generated_text += extra_chunk
                yield extra_chunk
        
        # final safety check (only added visually, we buffer it in `full_text` up the chain if needed)
        t = generated_text.strip()
        if t and not t.endswith(_TERMINATORS):
            yield "."

    except requests.exceptions.RequestException as e:
        print("🚨 LM Studio API error:", e)
        yield "The local LLM isn't responding. Is LM Studio running?"

    except Exception as e:
        print("🚨 Internal error:", e)
        yield "Oops! Something broke in the anime universe..."
