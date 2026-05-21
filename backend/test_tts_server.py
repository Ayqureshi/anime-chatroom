
import requests
import json
import time

def test_tts():
    url = "http://127.0.0.1:9000/speak"
    payload = {
        "text": "Hello! I am ready to speak.",
        "character": "Yuna",
        "session_id": "test-1"
    }
    
    print(f"Sending request to {url}...")
    try:
        response = requests.post(url, json=payload)
        if response.status_code == 200:
            print("Success!")
            print(json.dumps(response.json(), indent=2))
        else:
            print(f"Failed with status {response.status_code}")
            print(response.text)
    except Exception as e:
        print(f"Error: {e}")
        print("Make sure the TTS server is running on port 9000!")

if __name__ == "__main__":
    test_tts()
