const CONFIG = {
    backendUrl: 'http://127.0.0.1:8000',
    ttsUrl: 'http://127.0.0.1:9000'
};

const dom = {
    chatHistory: document.getElementById('chatHistory'),
    input: document.getElementById('userInput'),
    sendBtn: document.getElementById('sendBtn'),
    charSelect: document.getElementById('charSelect'),
    sessionId: document.getElementById('sessionId'),
    emotionTag: document.getElementById('currentEmotion'),
    resetBtn: document.getElementById('resetBtn')
};

// --- State ---
let currentEmotion = 'Neutral';

// --- Avatar Init ---
// avatarManager is defined in avatar.js (loaded before this file)
(async () => {
    await avatarManager.init();
    await avatarManager.loadCharacter(dom.charSelect.value);
})();

// --- Core Logic ---

async function sendMessage() {
    const text = dom.input.value.trim();
    if (!text) return;

    // 1. Add User Message
    addMessage(text, 'user');
    dom.input.value = '';

    // 2. Call Backend
    const character = dom.charSelect.value;
    const session = dom.sessionId.value;

    try {
        const response = await fetch(`${CONFIG.backendUrl}/chat/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                character: character,
                session_id: session,
                message: text
            })
        });

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        
        let assistantBubble = createAssistantMessage(character);
        let fullReply = "";

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            
            const chunk = decoder.decode(value, { stream: true });
            const lines = chunk.split('\n');
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const dataStr = line.slice(6).trim();
                    if (!dataStr) continue;
                    
                    try {
                        const evt = JSON.parse(dataStr);
                        if (evt.type === 'emotion') {
                            currentEmotion = evt.emotion;
                            updateEmotion(evt.emotion);
                        } else if (evt.type === 'chunk') {
                            fullReply += evt.content;
                            assistantBubble.textContent = fullReply;
                            dom.chatHistory.scrollTop = dom.chatHistory.scrollHeight;
                        } else if (evt.type === 'done') {
                            const actions = parseTextActions(fullReply);
                            playAudio(fullReply, character, session, currentEmotion, actions);
                        }
                    } catch (e) {
                        console.warn('Error parsing stream chunk', e);
                    }
                }
            }
        }
    } catch (e) {
        console.error(e);
        addMessage("Error: Could not connect to backend. Is it running?", 'system');
    }
}

// ── Text action parser ────────────────────────────────────────────────────────
// Scans the reply for stage directions (*rolls eyes*) and stutter patterns (B-But)
// Returns [{type, charIndex}] sorted by position
function parseTextActions(text) {
    const actions = [];
    const spoken  = text.replace(/\*[^*]+\*/g, ' ');   // strip stage dirs for timing

    // Spoken chars per second — Edge TTS speaks ~14-16 chars/sec for English
    const CHARS_PER_SEC = 14.5;

    // Stage directions: *rolls eyes*, *sighs*, *blushes*, etc.
    const stageRe = /\*([^*]+)\*/g;
    let m;
    let charsSoFar = 0;
    let lastIdx = 0;
    while ((m = stageRe.exec(text)) !== null) {
        // Count spoken chars up to this point (excluding prior stage dirs)
        const spokenUpTo = text.slice(lastIdx, m.index).replace(/\*[^*]+\*/g, '');
        charsSoFar += spokenUpTo.length;
        lastIdx = m.index + m[0].length;

        const directive = m[1].toLowerCase().trim();
        const delay     = charsSoFar / CHARS_PER_SEC;

        if (/roll.*(eye|gaze)|eye.*roll/i.test(directive)) {
            actions.push({ type: 'eyeRoll', delay });
        } else if (/sigh|exhale/i.test(directive)) {
            actions.push({ type: 'sigh', delay });
        } else if (/blush|flush|red/i.test(directive)) {
            actions.push({ type: 'blush', delay });
        } else if (/cross.*arm|fold.*arm/i.test(directive)) {
            actions.push({ type: 'bodyShift', delay, dir: -1 });
        } else if (/turn.*away|look.*away/i.test(directive)) {
            actions.push({ type: 'lookAway', delay });
        } else if (/smile|grin/i.test(directive)) {
            actions.push({ type: 'smile', delay });
        }
    }

    // Stutter patterns: B-But, A-Anyway, I-I, etc.
    const stutterRe = /\b([A-Za-z])-([A-Za-z])/g;
    const spokenText = text;
    while ((m = stutterRe.exec(spokenText)) !== null) {
        // Count spoken chars before this stutter (minus stage dirs)
        const spokenUpTo = text.slice(0, m.index).replace(/\*[^*]+\*/g, '');
        const delay = spokenUpTo.length / CHARS_PER_SEC;
        actions.push({ type: 'stutter', delay });
    }

    return actions.sort((a, b) => a.delay - b.delay);
}

async function playAudio(text, char, session, emotion = 'Neutral', actions = []) {
    try {
        const res = await fetch(`${CONFIG.ttsUrl}/speak`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                text: text,
                character: char,
                session_id: session,
                emotion: emotion
            })
        });
        const data = await res.json();
        if (data.audio_url) {
            avatarManager.scheduleActions(actions);
            await avatarManager.speakWithLipSync(data.audio_url);
        }
    } catch (e) {
        console.warn("TTS Failed:", e);
    }
}

// --- UI Helpers ---

function addMessage(text, role) {
    const div = document.createElement('div');
    div.className = `message ${role}`;

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.textContent = role === 'user' ? 'U' : dom.charSelect.value[0];

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;

    div.appendChild(avatar);
    div.appendChild(bubble);

    dom.chatHistory.appendChild(div);
    dom.chatHistory.scrollTop = dom.chatHistory.scrollHeight;
}

function createAssistantMessage(characterName) {
    const div = document.createElement('div');
    div.className = 'message assistant';

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.textContent = characterName[0];

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = '';

    div.appendChild(avatar);
    div.appendChild(bubble);

    dom.chatHistory.appendChild(div);
    dom.chatHistory.scrollTop = dom.chatHistory.scrollHeight;
    
    return bubble;
}

const EMOTION_COLORS = {
    Neutral:   '#ff6b9d',
    Flustered: '#ff9f7f',
    Angry:     '#ff4444',
    Soft:      '#a29bfe',
};

function updateEmotion(emotion) {
    if (!emotion) return;
    dom.emotionTag.textContent = emotion;
    dom.emotionTag.style.background = EMOTION_COLORS[emotion] || EMOTION_COLORS.Neutral;
    // Drive avatar expression
    avatarManager.setEmotion(emotion);
}

async function resetSession() {
    if (!confirm("Clear memory?")) return;
    const character = dom.charSelect.value;
    const session = dom.sessionId.value;
    await fetch(`${CONFIG.backendUrl}/reset/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: session, character: character })
    });
    location.reload();
}

// --- Status Health Checks ---

async function checkStatus() {
    const check = async (url, elId) => {
        try {
            const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
            const ok = r.ok && (await r.json()).ok;
            document.getElementById(elId).classList.toggle('active', ok);
            document.getElementById(elId).classList.toggle('inactive', !ok);
        } catch {
            document.getElementById(elId).classList.remove('active');
            document.getElementById(elId).classList.add('inactive');
        }
    };
    await Promise.all([
        check(`${CONFIG.backendUrl}/health`, 'backendStatus'),
        check(`${CONFIG.ttsUrl}/health`,     'ttsStatus'),
        check('http://127.0.0.1:9002/health', 'a2fStatus'),
    ]);
}

// --- Character Switch ---

const CHARACTER_GREETINGS = {
    Yuna: "H-hmph. I suppose I can make time for you. Don't get the wrong idea!",
    Sora: "Oh... you're here. I was just thinking about something. No, it's nothing.",
    Mika: "HI HI HI! Oh this is so exciting! I just finished a new invention — wait, talk first, demo later!"
};

function updateWelcomeMessage(character) {
    const firstBubble = document.querySelector('.message.assistant .bubble');
    if (firstBubble) {
        firstBubble.textContent = CHARACTER_GREETINGS[character] || `Hello! I'm ${character}.`;
    }
    const firstAvatar = document.querySelector('.message.assistant .avatar');
    if (firstAvatar) {
        firstAvatar.textContent = character[0];
    }
}

dom.charSelect.addEventListener('change', () => {
    const character = dom.charSelect.value;
    updateWelcomeMessage(character);
    dom.emotionTag.textContent = 'Neutral';
    dom.emotionTag.style.background = EMOTION_COLORS.Neutral;
    currentEmotion = 'Neutral';
    // Update nameplate + load new model
    const nameEl = document.getElementById('avatarName');
    if (nameEl) nameEl.textContent = character;
    avatarManager.loadCharacter(character);
});

// Run status checks on load and every 15s
checkStatus();
setInterval(checkStatus, 15000);

// --- Listeners ---

dom.sendBtn.addEventListener('click', sendMessage);
dom.input.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendMessage();
});
dom.resetBtn.addEventListener('click', resetSession);

// Press D to toggle landmark debug overlay on portrait
document.addEventListener('keydown', (e) => {
    if (e.key === 'd' || e.key === 'D') {
        window._avatarDebug = !window._avatarDebug;
        console.log(`[Avatar] Debug overlay: ${window._avatarDebug ? 'ON' : 'OFF'}`);
    }
});
