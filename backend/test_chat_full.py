
import requests
import json
import time

def test_full_chat():
    # 1. Configuration
    chat_url = "http://127.0.0.1:8000/chat/"
    
    # 2. Data to send
    payload = {
        "session_id": "cli-test-1",
        "character": "Yuna",
        "message": "Hello Yuna! Are you free for a duel?",
        "emotion": "Neutral"  # Optional: force emotion for test
    }
    
    print(f"--- Sending Message to {chat_url} ---")
    print(f"User: {payload['message']}")
    
    try:
        # 3. Send POST request
        start = time.time()
        response = requests.post(chat_url, json=payload, stream=True)
        
        # 4. Handle Response
        if response.status_code == 200:
            print("\n[Success - Streaming]")
            print(f"Character: {payload['character']}")
            print("Reply: ", end="", flush=True)
            
            emotion = None
            for line in response.iter_lines():
                if line:
                    decoded = line.decode("utf-8")
                    if decoded.startswith("data: "):
                        data_str = decoded[6:].strip()
                        if not data_str: continue
                        try:
                            data = json.loads(data_str)
                            if data.get("type") == "emotion":
                                emotion = data.get("emotion")
                            elif data.get("type") == "chunk":
                                print(data.get("content", ""), end="", flush=True)
                            elif data.get("type") == "done":
                                continue
                        except json.JSONDecodeError:
                            pass
            
            duration = time.time() - start
            print(f"\n\n[Finished in {duration:.2f}s]")
            print(f"Emotion: {emotion}")

        else:
            print(f"\n[Failed] Status {response.status_code}")
            print(response.text)

    except requests.exceptions.ConnectionError:
        print("\n[Error] Could not connect to http://127.0.0.1:8000")
        print("Make sure you are running 'uvicorn app:app --reload' in the backend folder!")
    except Exception as e:
        print(f"\n[Error] {e}")

if __name__ == "__main__":
    test_full_chat()
