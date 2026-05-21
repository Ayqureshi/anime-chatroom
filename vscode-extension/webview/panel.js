// panel.js — Anime Assistant sidebar webview
// Handles: portrait animation, speech bubble, audio lip-sync
// Receives postMessage from extension.js

(function () {
'use strict';

// ── Config ────────────────────────────────────────────────────────────────────

const FACE = {
    skinTone: '#e8c8b8',
    mouth: { x: 0.50, y: 0.187, w: 0.035, h: 0.012 },
    eyeL:  { x: 0.47,  y: 0.149, w: 0.035, h: 0.02 },
    eyeR:  { x: 0.535, y: 0.149, w: 0.035, h: 0.02 },
};

const EMOTION_BODY = {
    Neutral:   { tilt: 0,      riseY: 0,   swayAmp: 2.5, swaySpeed: 0.4,  breathAmp: 0.003 },
    Flustered: { tilt: 0.015,  riseY: -6,  swayAmp: 4,   swaySpeed: 0.85, breathAmp: 0.005 },
    Angry:     { tilt: -0.025, riseY: -10, swayAmp: 1,   swaySpeed: 2.2,  breathAmp: 0.007 },
    Soft:      { tilt: 0.01,   riseY: 3,   swayAmp: 2,   swaySpeed: 0.22, breathAmp: 0.002 },
};

// ── DOM ───────────────────────────────────────────────────────────────────────

const canvas     = document.getElementById('portraitCanvas');
const ctx        = canvas.getContext('2d');
const bubbleWrap = document.getElementById('bubbleWrap');
const bubble     = document.getElementById('bubble');
const dot        = document.getElementById('dot'); // may be null if nameplate removed
const stage      = document.getElementById('stage');

// ── State ─────────────────────────────────────────────────────────────────────

let emotion  = 'Neutral';
let speaking = false;

// Mouth
let mJaw = 0, mWide = 0, mRound = 0;

// Blink (shared timer — both eyes in sync)
let blinkT = 0, blinkDir = 1, blinkTimer;
let lidDroop = 0.05;

// Eye dart
let eyeTX = 0, eyeTY = 0, eyeCX = 0, eyeCY = 0, eyeDartTimer = 2;

// Head noise (organic drift)
let headX = 0, headY = 0;
const hpX = [Math.random()*10, Math.random()*10, Math.random()*10];
const hpY = [Math.random()*10, Math.random()*10, Math.random()*10];

// Body
let bodyTilt = 0, bodyRiseY = 0, bodyBreathAmp = 0.003;

// Hair physics — spring rotation around face pivot
let hairAngle = 0, hairAngVel = 0, prevHeadX = 0;

// Micro-expressions
let microSmile = 0, microBrowRaise = 0, microHeadTilt = 0;
let microTimer  = 5 + Math.random() * 8;
let microActive = null; // { type, age, duration, hold }

// Image
const img = new Image();
let displayImg = null;   // processed (background removed) version
let imgReady = false;
const t0 = performance.now();

// Flood-fill from all edges: removes dark pixels connected to the image border
// without touching dark pixels inside the character (hair, outfit, etc.)
function removeBlackBg(source) {
    const w = source.naturalWidth, h = source.naturalHeight;
    const oc = document.createElement('canvas');
    oc.width = w; oc.height = h;
    const octx = oc.getContext('2d');
    octx.drawImage(source, 0, 0);

    const id   = octx.getImageData(0, 0, w, h);
    const data = id.data;
    const visited = new Uint8Array(w * h);
    const queue   = [];

    const isBg = (pi) => data[pi] < 40 && data[pi+1] < 40 && data[pi+2] < 40;

    const seed = (x, y) => {
        if (x < 0 || y < 0 || x >= w || y >= h) return;
        const idx = y * w + x;
        if (visited[idx] || !isBg(idx * 4)) return;
        visited[idx] = 1;
        queue.push(idx);
    };

    // Seed from all four edges
    for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
    for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }

    while (queue.length) {
        const idx = queue.pop();
        data[idx * 4 + 3] = 0; // make transparent
        const x = idx % w, y = (idx / w) | 0;
        seed(x - 1, y); seed(x + 1, y);
        seed(x, y - 1); seed(x, y + 1);
    }

    octx.putImageData(id, 0, 0);
    const out = new Image();
    out.src = oc.toDataURL('image/png');
    return out;
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerpV(a, b, t) { return a + (b - a) * t; }
function nextBlink() {
    const base = emotion === 'Flustered' ? 1.2 : 3.0;
    return base + Math.random() * 2.8;
}

blinkTimer = nextBlink();

// ── Resize canvas to fill stage ───────────────────────────────────────────────

function resize() {
    const dpr  = window.devicePixelRatio || 1;
    const cssW = stage.clientWidth  || 220;
    const cssH = stage.clientHeight || 380;
    canvas.width  = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width  = cssW + 'px';
    canvas.style.height = cssH + 'px';
}
new ResizeObserver(resize).observe(stage);
resize();

// ── Load portrait ─────────────────────────────────────────────────────────────

img.onload  = () => {
    displayImg = removeBlackBg(img);
    displayImg.onload = () => { imgReady = true; };
};
img.onerror = () => console.warn('[panel] portrait not found:', window.PORTRAIT_URI);
img.src     = window.PORTRAIT_URI;

// ── Main animation loop ───────────────────────────────────────────────────────

function loop() {
    draw();
    requestAnimationFrame(loop);
}

function draw() {
    const dpr  = window.devicePixelRatio || 1;
    const W    = canvas.width  / dpr;
    const H    = canvas.height / dpr;
    const dt   = 1 / 60;
    const t    = (performance.now() - t0) / 1000;

    // ── Update systems ────────────────────────────────────────────────────────
    updateBlink(dt);
    updateEyeDart(dt);
    updateHead(t);
    updateBody(dt, t);
    updateHairPhysics(dt);
    updateMicroExpressions(dt);

    // ── Clear ─────────────────────────────────────────────────────────────────
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    if (!imgReady) { ctx.restore(); return; }

    // ── Image layout — zoomed, bottom-anchored ───────────────────────────────
    const aspect = img.naturalWidth / img.naturalHeight;
    const sw = W * 3.0;
    const sh = sw / aspect;
    const sx = (W - sw) / 2;
    const sy = H - sh * 0.52;

    const body     = EMOTION_BODY[emotion] || EMOTION_BODY.Neutral;
    const breatheY = Math.sin(t * 0.85) * 1.8;
    const sway     = speaking
        ? Math.sin(t * 7) * 1.2
        : Math.sin(t * body.swaySpeed) * body.swayAmp * 0.7
        + Math.sin(t * body.swaySpeed * 1.618) * body.swayAmp * 0.3;

    // Speaking head bob — very gentle nod
    const speakBob = speaking ? Math.sin(t * 4.8) * 0.8 * Math.min(1, mJaw * 5) : 0;

    const offX = headX;
    const offY = headY + bodyRiseY + sway + breatheY + speakBob;

    // Face pivot in canvas space (used for hair physics rotation)
    const facePivotX = sx + offX + sw * 0.5;
    const facePivotY = sy + offY + sh * 0.155;

    ctx.save();
    ctx.translate(W / 2, H);
    ctx.rotate(bodyTilt + microHeadTilt);
    ctx.scale(1 + bodyBreathAmp, 1 + bodyBreathAmp);
    ctx.translate(-W / 2, -H);
    // Hair physics: extra rotation around face centre — hair swings more than body
    ctx.translate(facePivotX, facePivotY);
    ctx.rotate(hairAngle);
    ctx.translate(-facePivotX, -facePivotY);
    ctx.drawImage(displayImg, sx + offX, sy + offY, sw, sh);
    ctx.restore();

    // ── Landmark helpers ──────────────────────────────────────────────────────
    const px = fx => sx + offX + fx * sw;
    const py = fy => sy + offY + fy * sh;
    const pw = fw => fw * sw;
    const ph = fh => fh * sh;

    // Mouth (micro-smile boosts mWide slightly)
    const savedWide = mWide;
    mWide = clamp(mWide + microSmile, -1, 1);
    drawMouth(px, py, pw, ph);
    mWide = savedWide;

    // Blink — shared value, both eyes move together
    const blink = clamp(blinkT + lidDroop, 0, 1);
    drawBlink(FACE.eyeL, blink, px, py, pw, ph);
    drawBlink(FACE.eyeR, blink, px, py, pw, ph);
    drawIris(FACE.eyeL, blink, px, py, pw, ph);
    drawIris(FACE.eyeR, blink, px, py, pw, ph);

    ctx.restore(); // dpr scale
}

// ── Autonomous update systems ─────────────────────────────────────────────────

function updateBlink(dt) {
    const DROOP = { Neutral: 0.05, Flustered: 0.02, Angry: 0.10, Soft: 0.14 };
    lidDroop += ((DROOP[emotion] || 0.05) - lidDroop) * 0.015;

    blinkTimer -= dt;
    if (blinkTimer <= 0) {
        const speed = blinkDir === 1 ? 20 : 9;
        blinkT += blinkDir * dt * speed;
        if (blinkT >= 1) { blinkT = 1; blinkDir = -1; }
        else if (blinkT <= 0 && blinkDir === -1) {
            blinkT = 0; blinkDir = 1;
            blinkTimer = nextBlink();
        }
    }
}

function updateEyeDart(dt) {
    eyeDartTimer -= dt;
    if (eyeDartTimer <= 0) {
        const range = emotion === 'Angry' ? 0.12 : 0.22;
        eyeTX = (Math.random() * 2 - 1) * range;
        eyeTY = (Math.random() * 2 - 1) * range * 0.45;
        eyeDartTimer = 1.2 + Math.random() * 2.5;
    }
    eyeCX += (eyeTX - eyeCX) * 0.28;
    eyeCY += (eyeTY - eyeCY) * 0.28;
}

function updateHead(t) {
    // Very subtle drift — just enough to feel alive, not shake
    const amp  = emotion === 'Angry' ? 0.6 : emotion === 'Soft' ? 1.0 : 0.8;
    const ampY = amp * 0.5;
    const nx = Math.sin(t * 0.17 + hpX[0]) * amp
             + Math.sin(t * 0.41 + hpX[1]) * amp * 0.3;
    const ny = Math.sin(t * 0.13 + hpY[0]) * ampY
             + Math.sin(t * 0.37 + hpY[1]) * ampY * 0.3;
    // Eye coupling kept very small so eyes moving doesn't jerk the whole body
    headX = nx * 0.7 + eyeCX * 2.5 * 0.3;
    headY = ny;
}

function updateBody(_dt, _t) {
    const target = EMOTION_BODY[emotion] || EMOTION_BODY.Neutral;
    bodyTilt      = lerpV(bodyTilt,      target.tilt,      0.02);
    bodyRiseY     = lerpV(bodyRiseY,     target.riseY,     0.02);
    bodyBreathAmp = lerpV(bodyBreathAmp, target.breathAmp, 0.02);
}

function updateHairPhysics(dt) {
    // Spring-damper toward a target angle driven by head horizontal acceleration
    const accel    = headX - prevHeadX;
    prevHeadX      = headX;
    const target   = -headX * 0.0006;          // gentle lean with head
    hairAngVel    += (target - hairAngle) * 0.03 + accel * 0.004;
    hairAngVel    *= 0.92;                      // more damping = less shake
    hairAngle     += hairAngVel * dt * 60;
    hairAngle      = clamp(hairAngle, -0.012, 0.012); // tighter limit
}

function updateMicroExpressions(dt) {
    microTimer -= dt;
    if (microTimer <= 0 && !microActive) {
        const types = ['smile', 'browRaise', 'headTilt', 'lipPress'];
        microActive = {
            type    : types[Math.floor(Math.random() * types.length)],
            age     : 0,
            fadeIn  : 0.35,
            hold    : 0.5 + Math.random() * 0.8,
            fadeOut : 0.4,
        };
        microTimer = 7 + Math.random() * 10;
    }

    if (microActive) {
        microActive.age += dt;
        const { fadeIn, hold, fadeOut } = microActive;
        const total = fadeIn + hold + fadeOut;
        let strength = 0;
        if (microActive.age < fadeIn)               strength = microActive.age / fadeIn;
        else if (microActive.age < fadeIn + hold)   strength = 1;
        else                                         strength = 1 - (microActive.age - fadeIn - hold) / fadeOut;

        if (microActive.age >= total) { microActive = null; strength = 0; }

        const type = microActive?.type;
        microSmile     = lerpV(microSmile,     type === 'smile'    ? strength * 0.85 : 0, 0.12);
        microBrowRaise = lerpV(microBrowRaise, type === 'browRaise'? strength * 0.6 : 0, 0.10);
        microHeadTilt  = lerpV(microHeadTilt,  type === 'headTilt' ? strength * 0.012 : 0, 0.08);
        // lipPress: briefly close jaw
        if (type === 'lipPress') mJaw = lerpV(mJaw, strength > 0.5 ? -0.03 : mJaw, 0.15);
    } else {
        microSmile     = lerpV(microSmile,     0, 0.08);
        microBrowRaise = lerpV(microBrowRaise, 0, 0.08);
        microHeadTilt  = lerpV(microHeadTilt,  0, 0.06);
    }
}

// ── Draw helpers ──────────────────────────────────────────────────────────────

function drawMouth(px, py, pw, ph) {
    const jaw = mJaw;
    const m   = FACE.mouth;
    const mx         = px(m.x);
    const my         = py(m.y) - ph(m.h) * 0.1;
    const bW         = pw(m.w);
    const bH         = ph(m.h);

    // Idle (not speaking) — let the portrait's natural mouth show, no overlay
    if (jaw < 0.02) return;

    const openW = bW * clamp(0.9 + mWide * 0.08, 0.7, 1.05);
    const openH = bH * clamp(jaw * 1.3, 0, 1.2);
    const lipH  = bH * 0.28;
    if (openH < 0.8) return;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(mx, my + openH * 0.1, openW * 0.52, (openH + lipH) * 0.58, 0, 0, Math.PI * 2);
    ctx.clip();

    ctx.beginPath();
    ctx.ellipse(mx, my + openH * 0.15, openW / 2, openH / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20,6,10,0.97)';
    ctx.fill();

    if (jaw > 0.25) {
        const ta = clamp((jaw - 0.25) * 1.8, 0, 0.9);
        const ty = my + openH * 0.35;
        ctx.beginPath();
        ctx.ellipse(mx, ty, openW * 0.21, openH * 0.14, 0, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(210,80,95,${ta})`;
        ctx.fill();
    }

    ctx.beginPath();
    ctx.moveTo(mx - openW / 2, my);
    ctx.quadraticCurveTo(mx, my - lipH * 0.6, mx + openW / 2, my);
    ctx.quadraticCurveTo(mx, my + lipH * 0.3, mx - openW / 2, my);
    ctx.fillStyle = 'rgba(195,90,110,0.88)';
    ctx.fill();

    const lowerY = my + openH * 0.5;
    ctx.beginPath();
    ctx.ellipse(mx, lowerY, openW * 0.46, lipH * 0.55, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(210,110,125,0.75)';
    ctx.fill();

    ctx.restore();
}

function drawBlink(eye, amount, px, py, pw, ph) {
    if (amount < 0.03) return;
    const ex = px(eye.x), ey = py(eye.y);
    const rx = pw(eye.w) / 2, ry = ph(eye.h) / 2;
    const lidBot = (ey - ry) + (ry * 2 * amount);

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    const g = ctx.createLinearGradient(ex, ey - ry, ex, lidBot);
    g.addColorStop(0,    FACE.skinTone);
    g.addColorStop(0.75, FACE.skinTone);
    g.addColorStop(1,    shadeHex(FACE.skinTone, -20));
    ctx.fillStyle = g;

    ctx.beginPath();
    ctx.moveTo(ex - rx, ey);
    ctx.ellipse(ex, ey, rx, ry, 0, Math.PI, 0);
    ctx.lineTo(ex + rx, lidBot);
    ctx.lineTo(ex - rx, lidBot);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(ex, ey, rx, ry, 0, Math.PI, 0);
    ctx.strokeStyle = 'rgba(12,6,10,0.95)';
    ctx.lineWidth   = Math.max(1.5, ry * 0.4);
    ctx.lineCap     = 'round';
    ctx.stroke();
    ctx.restore();
}

function drawIris(eye, blinkAmount, px, py, pw, ph) {
    if (blinkAmount > 0.85) return;
    const fade = blinkAmount > 0.6 ? 1 - (blinkAmount - 0.6) / 0.25 : 1;

    const ex = px(eye.x), ey = py(eye.y);
    const ew = pw(eye.w), eh = ph(eye.h);
    const ix = ex + eyeCX * ew * 0.35;
    const iy = ey + eyeCY * eh * 0.4;
    const irisR = Math.min(ew, eh) * 0.38;
    const pupilR = irisR * 0.42;

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.beginPath();
    ctx.ellipse(ex, ey, ew / 2, eh / 2, 0, 0, Math.PI * 2);
    ctx.clip();

    // Iris — blue radial gradient
    const g = ctx.createRadialGradient(ix, iy - irisR * 0.2, irisR * 0.05, ix, iy, irisR);
    g.addColorStop(0,    'rgba(140,190,235,0.95)');
    g.addColorStop(0.45, 'rgba(70,130,200,0.92)');
    g.addColorStop(0.82, 'rgba(35,80,160,0.96)');
    g.addColorStop(1,    'rgba(12,30,80,0.99)');
    ctx.beginPath();
    ctx.arc(ix, iy, irisR, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    // Limbal ring — dark band at iris edge
    ctx.beginPath();
    ctx.arc(ix, iy, irisR, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(8,12,35,0.85)';
    ctx.lineWidth   = irisR * 0.16;
    ctx.stroke();

    // Pupil
    ctx.beginPath();
    ctx.arc(ix, iy, pupilR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6,4,10,0.96)';
    ctx.fill();

    // Primary specular — large bright top-left catch light
    ctx.beginPath();
    ctx.arc(ix - irisR * 0.22, iy - irisR * 0.28, irisR * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.90)';
    ctx.fill();

    // Secondary specular — small dim bottom-right
    ctx.beginPath();
    ctx.arc(ix + irisR * 0.25, iy + irisR * 0.22, irisR * 0.11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(210,235,255,0.55)';
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.restore();
}

function shadeHex(hex, amt) {
    const n = parseInt(hex.replace('#',''), 16);
    const r = clamp((n >> 16) + amt, 0, 255);
    const g = clamp(((n >> 8) & 0xff) + amt, 0, 255);
    const b = clamp((n & 0xff) + amt, 0, 255);
    return `rgb(${r},${g},${b})`;
}

// ── Audio + lip sync ──────────────────────────────────────────────────────────

let audioCtx, analyser, sourceNode;

async function playSpeech(audioUrl) {
    if (!audioUrl) return;

    // Resolve relative URL from TTS server
    const fullUrl = audioUrl.startsWith('http') ? audioUrl : `${window.TTS_BASE}${audioUrl}`;

    try {
        const res  = await fetch(fullUrl);
        const buf  = await res.arrayBuffer();

        if (!audioCtx) {
            audioCtx = new AudioContext();
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            analyser.connect(audioCtx.destination);
        }

        const decoded = await audioCtx.decodeAudioData(buf);
        if (sourceNode) { try { sourceNode.stop(); } catch (_) {} }
        sourceNode = audioCtx.createBufferSource();
        sourceNode.buffer = decoded;
        sourceNode.connect(analyser);
        sourceNode.start();

        speaking = true;
        dot?.classList.add('speaking');

        const freqData = new Uint8Array(analyser.frequencyBinCount);
        const lipLoop  = () => {
            if (!speaking) return;
            analyser.getByteFrequencyData(freqData);
            const phoneme = estimatePhoneme(freqData, audioCtx.sampleRate);
            const s = 0.18;
            mJaw   += (phoneme.jaw   - mJaw)   * s;
            mWide  += (phoneme.wide  - mWide)  * s;
            mRound += (phoneme.round - mRound) * s;
            requestAnimationFrame(lipLoop);
        };
        lipLoop();

        sourceNode.onended = () => {
            speaking = false;
            mJaw = 0; mWide = 0; mRound = 0;
            dot?.classList.remove('speaking');
        };
    } catch (e) {
        console.warn('[panel] audio playback failed:', e);
        speaking = false;
    }
}

function estimatePhoneme(freqData, sampleRate) {
    const nyq = sampleRate / 2;
    const N   = freqData.length;
    const band = (lo, hi) => {
        const a = Math.max(0, Math.round(lo / nyq * N));
        const b = Math.min(N - 1, Math.round(hi / nyq * N));
        let s = 0;
        for (let i = a; i <= b; i++) s += freqData[i];
        return b > a ? s / ((b - a + 1) * 255) : 0;
    };

    const total = band(80, 8000);
    if (total < 0.04) return { jaw: 0, wide: 0, round: 0 };

    const fund   = band(80,   350);
    const f1low  = band(350,  800);
    const f1high = band(800,  1400);
    const f2     = band(1400, 2800);
    const sib    = band(4000, 8000);

    const openness = (f1high * 1.1 + f1low * 0.3) * (1 + fund * 0.3);
    const jaw      = clamp(openness * 0.7, 0, 0.75);

    if (sib > 0.22 && fund < 0.15) return { jaw: jaw * 0.15, wide: 0.25, round: 0 };

    const f2f1 = f2 / (f1high + f1low + 0.001);
    let wide = 0, round = 0;
    if (f2f1 > 1.6) {
        wide = clamp((f2f1 - 1.6) * 1.2, 0, 1);
    } else if (fund > f1high * 1.3 && jaw < 0.55) {
        round = clamp((fund / (f1high + 0.001) - 1.0) * 0.7, 0, 0.85);
        wide  = -round * 0.5;
    }

    return { jaw, wide, round };
}

// ── Message bridge ────────────────────────────────────────────────────────────

window.addEventListener('message', ({ data }) => {
    switch (data.type) {
        case 'startExplain':
            // Clear bubble, show loading
            bubble.textContent = '';
            bubbleWrap.style.display = 'block';
            emotion = 'Neutral';
            break;

        case 'chunk':
            bubble.textContent += data.text;
            // Auto-scroll
            bubble.scrollTop = bubble.scrollHeight;
            break;

        case 'speak':
            emotion = data.emotion || 'Neutral';
            playSpeech(data.audioUrl);
            break;

        case 'error':
            bubble.textContent = data.text;
            bubbleWrap.style.display = 'block';
            break;
    }
});

// ── Start ─────────────────────────────────────────────────────────────────────

loop();
window._vscode?.postMessage({ type: 'log', text: 'panel ready' });

})();
