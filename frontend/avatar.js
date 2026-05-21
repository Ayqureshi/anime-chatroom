/**
 * avatar.js
 *
 * Three render paths, chosen automatically:
 *   1. Live2D   — .model3.json found in models/{char}/
 *   2. Portrait — portrait.png found in models/{char}/  ← your drawing
 *   3. Fallback — big gradient letter
 *
 * Portrait mode drives canvas overlays from Audio2Face blendshapes:
 *   jawOpen      → mouth opens
 *   eyeBlinkL/R  → eyelids close
 *   browDownL/R  → brow furrow overlay
 *   mouthSmile   → subtle mouth curve
 *
 * Face landmark positions are in 0–1 fractions of the image.
 * Tune FACE_CONFIG per character after you see the first result.
 */

// ── Face landmark config (x, y = centre; w, h = size — all 0..1 of image) ───
// x=0 is left edge, y=0 is top edge of the image.
// Head-and-shoulders layout:
//   y=0.0  top of head
//   y=0.25 eyes
//   y=0.38 nose
//   y=0.48 mouth
//   y=0.65 chin
//   y=1.0  bottom of shoulders
// Coordinates are fractions of the FULL image (0=top, 1=bottom)
// This image is full-body so face features sit in the top ~25%
const FACE_CONFIG = {
    Yuna: {
        skinTone: '#e8c8b8',
        mouth: { x: 0.50, y: 0.187, w: 0.035, h: 0.012 },
        eyeL:  { x: 0.47, y: 0.149, w: 0.035, h: 0.02 },
        eyeR:  { x: 0.535, y: 0.149, w: 0.035, h: 0.02 },
        browL: { x: 0.465, y: 0.129, w: 0.035, h: 0.015 },
        browR: { x: 0.535, y: 0.129, w: 0.035, h: 0.015 },
    },
    Sora: {
        skinTone: '#f0c8a8',
        mouth: { x: 0.50, y: 0.23, w: 0.12, h: 0.03 },
        eyeL:  { x: 0.43, y: 0.15, w: 0.10, h: 0.03 },
        eyeR:  { x: 0.57, y: 0.15, w: 0.10, h: 0.03 },
        browL: { x: 0.43, y: 0.12, w: 0.10, h: 0.02 },
        browR: { x: 0.57, y: 0.12, w: 0.10, h: 0.02 },
    },
    Mika: {
        skinTone: '#f7cdb0',
        mouth: { x: 0.50, y: 0.23, w: 0.12, h: 0.03 },
        eyeL:  { x: 0.43, y: 0.15, w: 0.10, h: 0.03 },
        eyeR:  { x: 0.57, y: 0.15, w: 0.10, h: 0.03 },
        browL: { x: 0.43, y: 0.12, w: 0.10, h: 0.02 },
        browR: { x: 0.57, y: 0.12, w: 0.10, h: 0.02 },
    },
};

// ── A2F blendshape → Live2D parameter map (used when Live2D model is present) ─
const A2F_TO_LIVE2D = {
    jawOpen:          { param: 'ParamMouthOpenY', scale:  1.0 },
    mouthSmileLeft:   { param: 'ParamMouthForm',  scale:  0.5 },
    mouthSmileRight:  { param: 'ParamMouthForm',  scale:  0.5 },
    mouthFrownLeft:   { param: 'ParamMouthForm',  scale: -0.5 },
    mouthFrownRight:  { param: 'ParamMouthForm',  scale: -0.5 },
    eyeBlinkLeft:     { param: 'ParamEyeLOpen',   scale: -1.0 },
    eyeBlinkRight:    { param: 'ParamEyeROpen',   scale: -1.0 },
    eyeWideLeft:      { param: 'ParamEyeLOpen',   scale:  0.5 },
    eyeWideRight:     { param: 'ParamEyeROpen',   scale:  0.5 },
    browDownLeft:     { param: 'ParamBrowLY',     scale: -1.0 },
    browDownRight:    { param: 'ParamBrowRY',     scale: -1.0 },
    browInnerUp:      { param: 'ParamBrowLY',     scale:  0.6 },
};

function applyBlendshapesToLive2D(model, blendshapes) {
    const acc = {};
    for (const [bs, map] of Object.entries(A2F_TO_LIVE2D)) {
        const v = blendshapes[bs];
        if (v === undefined) continue;
        acc[map.param] = (acc[map.param] || 0) + v * map.scale;
    }
    const core = model.internalModel.coreModel;
    for (const [param, value] of Object.entries(acc)) {
        const c = Math.max(-1, Math.min(1, value));
        try { core.setParameterValueById(param, c); }
        catch (_) { try { core.setParamFloat(param, c); } catch (__) {} }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
//  PortraitAnimator — 2D canvas portrait with face/eye/body movement
// ─────────────────────────────────────────────────────────────────────────────

// Emotion → body language config
const EMOTION_BODY = {
    Neutral:   { tilt: 0,     riseY: 0,    swayAmp: 3,   swaySpeed: 0.4, breathAmp: 0.003 },
    Flustered: { tilt: 0.018, riseY: -8,   swayAmp: 5,   swaySpeed: 0.9, breathAmp: 0.006 },
    Angry:     { tilt:-0.03,  riseY: -12,  swayAmp: 1,   swaySpeed: 2.5, breathAmp: 0.008 },
    Soft:      { tilt: 0.012, riseY: 4,    swayAmp: 2,   swaySpeed: 0.25,breathAmp: 0.002 },
};

function lerpV(a, b, t) { return a + (b - a) * t; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// ── Phoneme estimator from raw FFT data ───────────────────────────────────────
// Returns { jaw, wide, round }
//   jaw   0..1  — how open vertically (AH=1, M=0)
//   wide -1..1  — lip spread: +1=EE/IH (teeth show), -1=OO/UW (pursed)
//   round 0..1  — lip rounding for OO/OH
function estimatePhoneme(freqData, sampleRate) {
    const nyquist  = sampleRate / 2;
    const binCount = freqData.length;

    const band = (loHz, hiHz) => {
        const lo = Math.max(0,          Math.round(loHz / nyquist * binCount));
        const hi = Math.min(binCount-1, Math.round(hiHz / nyquist * binCount));
        let sum = 0;
        for (let i = lo; i <= hi; i++) sum += freqData[i];
        return hi > lo ? (sum / ((hi - lo + 1) * 255)) : 0;
    };

    const total  = band(80,  8000);
    if (total < 0.04) return { jaw: 0, wide: 0, round: 0 };  // silence

    const fund   = band(80,   350);   // fundamental / voiced
    const f1low  = band(350,  800);   // F1 low  → closed/mid vowels
    const f1high = band(800,  1400);  // F1 high → open vowels (AH, AE)
    const f2     = band(1400, 2800);  // F2      → front (EE) vs back (OO)
    const sib    = band(4000, 8000);  // sibilants (S, SH, F)

    // Openness — mainly F1
    const openness = (f1high * 1.1 + f1low * 0.3) * (1 + fund * 0.3);
    const jaw      = clamp(openness * 0.7, 0, 0.75);

    // Sibilant: nearly-closed, slight spread
    if (sib > 0.22 && fund < 0.15) {
        return { jaw: jaw * 0.15, wide: 0.25, round: 0 };
    }

    // F2/F1 ratio → front vs back vowel
    const f2f1 = f2 / (f1high + f1low + 0.001);
    let wide = 0, round = 0;

    if (f2f1 > 1.6) {
        // Front vowel EE/IH — spread lips
        wide = clamp((f2f1 - 1.6) * 1.2, 0, 1);
    } else if (fund > f1high * 1.3 && jaw < 0.55) {
        // Strong fundamental, low F1 → back/round OO/OH
        round = clamp((fund / (f1high + 0.001) - 1.0) * 0.7, 0, 0.85);
        wide  = -round * 0.5;
    }

    return { jaw, wide, round };
}

class PortraitAnimator {
    constructor(canvas, imgSrc, config) {
        this.canvas  = canvas;
        this.ctx     = canvas.getContext('2d');
        this.config  = config;
        this.bs      = {};
        this.speaking = false;
        this.rafId   = null;
        this.t0      = performance.now();
        this.ready   = false;
        this.emotion = 'Neutral';

        // ── Smoothed phoneme mouth state ──────────────────────────────────────
        this._mouthJaw   = 0;   // 0=closed  1=wide open
        this._mouthWide  = 0;   // -1=pursed  +1=spread (EE)
        this._mouthRound = 0;   // 0=flat  1=round (OO)

        // ── Autonomous blink state — L and R independent for asymmetry ──────────
        this._blinkTL     = 0;   this._blinkTR     = 0;
        this._blinkDirL   = 1;   this._blinkDirR   = 1;
        this._blinkTimerL = this._nextBlinkDelay();
        this._blinkTimerR = this._blinkTimerL + (Math.random() - 0.5) * 0.06;
        this._doublePendingL = false; this._doublePendingR = false;
        this._lidDroop    = 0.05;  // permanent partial droop between blinks

        // ── Eye dart (iris saccade) ───────────────────────────────────────────
        this._eyeTargetX  = 0;
        this._eyeTargetY  = 0;
        this._eyeCurX     = 0;
        this._eyeCurY     = 0;
        this._eyeDartTimer = 1.5 + Math.random() * 2;

        // ── Head micro-movement — driven by perlin-like noise sines ───────────
        this._headX = 0;
        this._headY = 0;
        // Random phase offsets so each character has different drift pattern
        this._hpX = [Math.random() * 10, Math.random() * 10, Math.random() * 10];
        this._hpY = [Math.random() * 10, Math.random() * 10, Math.random() * 10];

        // ── Smoothed body-language values ─────────────────────────────────────
        this._bodyTilt   = 0;
        this._bodyRiseY  = 0;

        this.img = new Image();
        this.img.onload = () => {
            this.ready = true;
            this._resize();
            this._loop();
        };
        this.img.onerror = () => console.warn('[Portrait] Failed to load:', imgSrc);
        this.img.src = imgSrc;

        this._ro = new ResizeObserver(() => this._resize());
        this._ro.observe(canvas.parentElement);
    }

    // ── Public API ────────────────────────────────────────────────────────────

    applyBlendshapes(bs) { this.bs = bs; }

    // Called from phoneme estimator each frame
    setPhoneme({ jaw = 0, wide = 0, round = 0 } = {}) {
        const s = 0.18;  // smoothing — higher = snappier, lower = lazier
        this._mouthJaw   += (jaw   - this._mouthJaw)   * s;
        this._mouthWide  += (wide  - this._mouthWide)  * s;
        this._mouthRound += (round - this._mouthRound) * s;
        // Forward to blendshape system so A2F path also benefits
        this.bs = { ...this.bs, jawOpen: this._mouthJaw,
                    mouthSmileLeft:  Math.max(0,  this._mouthWide) * 0.5,
                    mouthSmileRight: Math.max(0,  this._mouthWide) * 0.5,
                    mouthFrownLeft:  Math.max(0, -this._mouthWide) * 0.3,
                    mouthFrownRight: Math.max(0, -this._mouthWide) * 0.3 };
    }

    // Legacy — keep for any callers
    setJawFromVolume(v) { this.setPhoneme({ jaw: v }); }

    setSpeaking(active) {
        this.speaking = active;
        if (!active) {
            this._mouthJaw = 0; this._mouthWide = 0; this._mouthRound = 0;
            this.bs = {};
        }
    }

    setEmotion(emotion) {
        this.emotion = emotion || 'Neutral';
    }

    // ── Resize ────────────────────────────────────────────────────────────────

    _resize() {
        const stage = this.canvas.parentElement;
        const dpr   = window.devicePixelRatio || 1;
        const cssW  = stage.clientWidth  || 380;
        const cssH  = stage.clientHeight || 600;
        this.canvas.width  = Math.round(cssW * dpr);
        this.canvas.height = Math.round(cssH * dpr);
        this.canvas.style.width  = cssW + 'px';
        this.canvas.style.height = cssH + 'px';
        this._dpr  = dpr;
        this._cssW = cssW;
        this._cssH = cssH;
    }

    // ── Main loop ─────────────────────────────────────────────────────────────

    _loop() {
        this._draw();
        this.rafId = requestAnimationFrame(() => this._loop());
    }

    _draw() {
        if (!this.ready) return;
        const { ctx, img, config } = this;
        const dpr = this._dpr || 1;
        const W   = this._cssW || 380;
        const H   = this._cssH || 600;
        const dt  = 1 / 60;
        const t     = (performance.now() - this.t0) / 1000;
        const debug = window._avatarDebug || false;

        // ── Update autonomous systems ─────────────────────────────────────────
        this._updateBlink(dt);
        this._updateEyeDart(dt);
        this._updateHeadMovement(dt);
        this._updateBodyLanguage(dt);

        // ── Context setup ─────────────────────────────────────────────────────
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, W, H);

        // ── Image layout — bottom-anchored ────────────────────────────────────
        const imgAspect = img.naturalWidth / img.naturalHeight;
        let sw, sh, sx, sy;
        sw = W * 2.95;
        sh = sw / imgAspect;
        sx = (W - sw) / 2;
        sy = H - sh * 0.7;

        // ── Body language transforms (pivot at bottom centre) ─────────────────
        const body    = EMOTION_BODY[this.emotion] || EMOTION_BODY.Neutral;
        const breathe  = Math.sin(t * 0.85) * this._bodyBreathAmp;
        const breatheY = Math.sin(t * 0.85) * 1.8; // subtle vertical chest rise
        // Organic double-sine sway avoids mechanical metronome feel
        const sway    = this.speaking
            ? Math.sin(t * 7) * 1.2
            : Math.sin(t * body.swaySpeed) * body.swayAmp * 0.7
            + Math.sin(t * body.swaySpeed * 1.618) * body.swayAmp * 0.3;

        // Head micro-movement applied as image offset
        const imgOffsetX = this._headX;
        const imgOffsetY = this._headY + this._bodyRiseY + sway + breatheY;

        ctx.save();
        ctx.translate(W / 2, H);
        ctx.rotate(this._bodyTilt);
        ctx.scale(1 + breathe, 1 + breathe);
        ctx.translate(-W / 2, -H);
        ctx.drawImage(img, sx + imgOffsetX, sy + imgOffsetY, sw, sh);
        ctx.restore();

        // ── Landmark helpers (account for offsets) ────────────────────────────
        const ox = imgOffsetX, oy = imgOffsetY;
        const px = (fx) => sx + ox + fx * sw;
        const py = (fy) => sy + oy + fy * sh;
        const pw = (fw) => fw * sw;
        const ph = (fh) => fh * sh;

        // ── Blendshape overlays ───────────────────────────────────────────────
        const bs = this.bs;

        // ── Phoneme mouth ─────────────────────────────────────────────────────
        const jaw   = this._mouthJaw;
        const wide  = this._mouthWide;
        const round = this._mouthRound;
        this._drawMouth(ctx, config.mouth, px, py, pw, ph, jaw, wide, round);

        // Eye blink (A2F or autonomous) — L and R are now independent
        const blinkL = clamp((bs.eyeBlinkLeft  || 0) + this._blinkTL + this._lidDroop, 0, 1);
        const blinkR = clamp((bs.eyeBlinkRight || 0) + this._blinkTR + this._lidDroop, 0, 1);
        this._drawBlink(ctx, config.eyeL, blinkL, px, py, pw, ph);
        this._drawBlink(ctx, config.eyeR, blinkR, px, py, pw, ph);

        // Eye highlights (iris dart)
        this._drawEyeHighlight(ctx, config.eyeL, blinkL, px, py, pw, ph, -1);
        this._drawEyeHighlight(ctx, config.eyeR, blinkR, px, py, pw, ph,  1);

        // Brow furrow
        const browDL = bs.browDownLeft  || 0;
        const browDR = bs.browDownRight || 0;
        if (browDL > 0.1) this._drawBrowFurrow(ctx, config.browL, browDL, px, py, pw, ph, -1);
        if (browDR > 0.1) this._drawBrowFurrow(ctx, config.browR, browDR, px, py, pw, ph,  1);

        // Debug overlay
        if (debug) this._drawDebug(ctx, config, px, py, pw, ph);

        ctx.restore(); // dpr scale
    }

    // ── Autonomous systems ────────────────────────────────────────────────────

    _updateBlink(dt) {
        // Lid droop — heavier for Soft/Angry, lighter for Flustered
        const DROOP = { Neutral: 0.05, Flustered: 0.02, Angry: 0.1, Soft: 0.14 };
        this._lidDroop += ((DROOP[this.emotion] || 0.05) - this._lidDroop) * 0.015;

        const advance = (side) => {
            const tKey     = `_blinkT${side}`;
            const dirKey   = `_blinkDir${side}`;
            const timerKey = `_blinkTimer${side}`;
            const pendKey  = `_doublePending${side}`;

            this[timerKey] -= dt;
            if (this[timerKey] > 0) return;

            // Close faster than open — more natural eyelid physics
            const speed = this[dirKey] === 1 ? 20 : 9;
            this[tKey] += this[dirKey] * dt * speed;

            if (this[tKey] >= 1) {
                this[tKey] = 1;
                this[dirKey] = -1;
            } else if (this[tKey] <= 0 && this[dirKey] === -1) {
                this[tKey] = 0;
                this[dirKey] = 1;
                // 22% chance of a quick double-blink ~200ms later
                if (!this[pendKey] && Math.random() < 0.22) {
                    this[pendKey] = true;
                    const self = this;
                    setTimeout(() => {
                        self[timerKey] = 0; // fire immediately
                        self[pendKey] = false;
                    }, 180 + Math.random() * 160);
                } else {
                    this[timerKey] = this._nextBlinkDelay();
                }
            }
        };

        advance('L');
        advance('R');
    }

    _nextBlinkDelay() {
        const base = this.emotion === 'Flustered' ? 1.2 : 3.0;
        return base + Math.random() * 2.8;
    }

    _updateEyeDart(dt) {
        this._eyeDartTimer -= dt;
        if (this._eyeDartTimer <= 0) {
            const range = this.emotion === 'Angry' ? 0.12 : 0.22;
            this._eyeTargetX = (Math.random() * 2 - 1) * range;
            this._eyeTargetY = (Math.random() * 2 - 1) * range * 0.45;
            this._eyeDartTimer = 1.2 + Math.random() * 2.5;
        }
        // Fast snap — real saccades are near-instantaneous
        const speed = 0.28;
        this._eyeCurX += (this._eyeTargetX - this._eyeCurX) * speed;
        this._eyeCurY += (this._eyeTargetY - this._eyeCurY) * speed;
    }

    _updateHeadMovement(_dt) {
        const t = (performance.now() - this.t0) / 1000;
        // Organic drift using sum of incommensurate sines — no two cycles align
        // Amplitudes tuned per emotion: calmer = smaller drift
        const amp = this.emotion === 'Angry' ? 1.8
                  : this.emotion === 'Soft'  ? 3.5
                  : 3.0;
        const ampY = amp * 0.55;

        const nx = Math.sin(t * 0.17 + this._hpX[0]) * amp
                 + Math.sin(t * 0.41 + this._hpX[1]) * amp * 0.45
                 + Math.sin(t * 0.93 + this._hpX[2]) * amp * 0.18;
        const ny = Math.sin(t * 0.13 + this._hpY[0]) * ampY
                 + Math.sin(t * 0.37 + this._hpY[1]) * ampY * 0.4
                 + Math.sin(t * 0.79 + this._hpY[2]) * ampY * 0.15;

        // Blend noise with eye-follow so head tracks gaze naturally
        this._headX = nx * 0.6 + this._eyeCurX * 14 * 0.4;
        this._headY = ny;
    }

    _updateBodyLanguage(_dt) {
        const target = EMOTION_BODY[this.emotion] || EMOTION_BODY.Neutral;
        const speed  = 0.02;
        this._bodyTilt       = lerpV(this._bodyTilt,      target.tilt,      speed);
        this._bodyRiseY      = lerpV(this._bodyRiseY,     target.riseY,     speed);
        this._bodyBreathAmp  = lerpV(this._bodyBreathAmp || 0.003, target.breathAmp, speed);
    }

    // ── Draw helpers ──────────────────────────────────────────────────────────

    _drawMouth(ctx, m, px, py, pw, ph, jaw, wide, _round) {
        if (jaw < 0.02) return;

        const mx    = px(m.x);
        // Shift the mouth centre upward slightly so the opening starts at the
        // top lip rather than the middle of the zone — fixes the "too low" look
        const my    = py(m.y) - ph(m.h) * 0.1;
        const baseW = pw(m.w);
        const baseH = ph(m.h);

        const openW  = baseW * clamp(0.9 + wide * 0.08, 0.7, 1.05);
        const openH  = baseH * clamp(jaw * 1.3, 0, 1.2);
        const lipH   = baseH * 0.28;   // upper / lower lip band height

        if (openH < 0.8) return;

        ctx.save();

        // Clip to the full mouth bounding oval so nothing bleeds outside
        ctx.beginPath();
        ctx.ellipse(mx, my + openH * 0.1, openW * 0.52, (openH + lipH) * 0.58, 0, 0, Math.PI * 2);
        ctx.clip();

        // ── Dark mouth cavity ─────────────────────────────────────────────────
        ctx.beginPath();
        ctx.ellipse(mx, my + openH * 0.15, openW / 2, openH / 2, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20, 6, 10, 0.97)';
        ctx.fill();

        // ── Tongue — pinkish-red, appears in lower half when open enough ──────
        if (jaw > 0.25) {
            const tongueAlpha = clamp((jaw - 0.25) * 1.8, 0, 0.9);
            const tongueY     = my + openH * 0.35;
            const tongueW     = openW * 0.42;
            const tongueH     = openH * 0.28;
            // Tongue body
            ctx.beginPath();
            ctx.ellipse(mx, tongueY, tongueW / 2, tongueH / 2, 0, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(210, 80, 95, ${tongueAlpha})`;
            ctx.fill();
            // Tongue centre line (subtle)
            ctx.beginPath();
            ctx.moveTo(mx, tongueY - tongueH * 0.3);
            ctx.lineTo(mx, tongueY + tongueH * 0.4);
            ctx.strokeStyle = `rgba(170, 55, 70, ${tongueAlpha * 0.5})`;
            ctx.lineWidth = tongueW * 0.06;
            ctx.lineCap = 'round';
            ctx.stroke();
        }

        // ── Upper lip — darker pink arch across the top of the opening ────────
        ctx.beginPath();
        // Upper lip: flat bottom, arched top
        ctx.moveTo(mx - openW / 2, my);
        ctx.quadraticCurveTo(mx, my - lipH * 0.6, mx + openW / 2, my);
        ctx.quadraticCurveTo(mx, my + lipH * 0.3, mx - openW / 2, my);
        ctx.fillStyle = 'rgba(195, 90, 110, 0.88)';
        ctx.fill();

        // ── Lower lip — soft rounded band at the bottom ───────────────────────
        const lowerY = my + openH * 0.5;
        ctx.beginPath();
        ctx.ellipse(mx, lowerY, openW * 0.46, lipH * 0.55, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(210, 110, 125, 0.75)';
        ctx.fill();

        ctx.restore();
    }

    _drawBlink(ctx, eye, amount, px, py, pw, ph) {
        if (amount < 0.03) return;
        const ex = px(eye.x), ey = py(eye.y);
        const rx = pw(eye.w) / 2;
        const ry = ph(eye.h) / 2;

        // Lid descends from top — bottom edge tracks down by `amount`
        const lidBottom = (ey - ry) + (ry * 2 * amount);

        ctx.save();

        // Clip to the eye ellipse
        ctx.beginPath();
        ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
        ctx.clip();

        // Skin fill with slight gradient (lighter top, slightly darker at lash)
        const grad = ctx.createLinearGradient(ex, ey - ry, ex, lidBottom);
        grad.addColorStop(0,   this.config.skinTone);
        grad.addColorStop(0.75, this.config.skinTone);
        grad.addColorStop(1,   this._shadeColor(this.config.skinTone, -20));
        ctx.fillStyle = grad;

        // Fill: top half-ellipse arc down to lidBottom
        ctx.beginPath();
        ctx.moveTo(ex - rx, ey);
        ctx.ellipse(ex, ey, rx, ry, 0, Math.PI, 0);  // top arc
        ctx.lineTo(ex + rx, lidBottom);
        ctx.lineTo(ex - rx, lidBottom);
        ctx.closePath();
        ctx.fill();

        // Eyelash — thick curved line along top arc
        ctx.beginPath();
        ctx.ellipse(ex, ey, rx, ry, 0, Math.PI, 0);
        ctx.strokeStyle = 'rgba(12,6,10,0.95)';
        ctx.lineWidth   = Math.max(1.5, ry * 0.4);
        ctx.lineCap     = 'round';
        ctx.stroke();

        // Soft shadow at the lid's lower edge
        if (amount > 0.1) {
            const sg = ctx.createLinearGradient(ex, lidBottom - ry * 0.2, ex, lidBottom + ry * 0.12);
            sg.addColorStop(0, 'rgba(8,4,12,0.38)');
            sg.addColorStop(1, 'rgba(8,4,12,0)');
            ctx.fillStyle = sg;
            ctx.fillRect(ex - rx, lidBottom - ry * 0.2, rx * 2, ry * 0.32);
        }

        ctx.restore();
    }

    // ── Triggered animations ──────────────────────────────────────────────────

    triggerEyeRoll() {
        // Animate iris in a clockwise arc: up → right → down, ~0.6s
        const steps = 40;
        const dur   = 600;
        let i = 0;
        const roll = () => {
            const p   = i / steps;
            const ang = -Math.PI / 2 + p * Math.PI * 1.5; // up → right → down
            this._eyeTargetX = Math.cos(ang) * 0.55;
            this._eyeTargetY = Math.sin(ang) * 0.55;
            // Snap the current position to follow (override smooth drift)
            this._eyeCurX = this._eyeTargetX;
            this._eyeCurY = this._eyeTargetY;
            i++;
            if (i <= steps) setTimeout(roll, dur / steps);
            else {
                // Return to centre
                this._eyeTargetX = 0;
                this._eyeTargetY = 0;
            }
        };
        roll();
    }

    triggerStutter() {
        // Rapid tiny head shake left-right + brief eye widen
        const shakes = [6, -8, 5, -4, 2, 0];
        shakes.forEach((x, i) => {
            setTimeout(() => {
                this._headTargetX = x;
                this._headX       = x * 0.8;
                if (i === 0) {
                    // Briefly force blink timer to elongate (eyes stay wider)
                    this._blinkTimer = Math.max(this._blinkTimer, 1.2);
                }
            }, i * 55);
        });
    }

    triggerSigh() {
        // Slow eyes down + slight body sink then rise
        this._bodyRiseY = 6;
        setTimeout(() => { this._bodyRiseY = -3; }, 300);
        setTimeout(() => { this._bodyRiseY = 0;  }, 800);
        // Half-close eyes briefly
        this._blinkT   = 0.45;
        this._blinkDir = -1;
        setTimeout(() => { this._blinkT = 0; }, 500);
    }

    triggerBlush() {
        // Eyes widen + head dips slightly
        this._blinkTimer = 2.5;   // postpone next blink so eyes stay wide
        this._headTargetY = 6;
        setTimeout(() => { this._headTargetY = 0; }, 700);
    }

    triggerLookAway() {
        // Eyes dart to the side for ~1s then return
        const dir = Math.random() > 0.5 ? 1 : -1;
        this._eyeTargetX = 0.7 * dir;
        this._eyeTargetY = -0.1;
        this._headTargetX = 12 * dir;
        setTimeout(() => {
            this._eyeTargetX  = 0;
            this._eyeTargetY  = 0;
            this._headTargetX = 0;
        }, 1100);
    }

    triggerBodyShift(dir = -1) {
        // Lean body to one side
        const target = 0.025 * dir;
        const prev   = this._bodyTilt;
        this._bodyTilt = target;
        setTimeout(() => { this._bodyTilt = prev; }, 900);
    }

    triggerSmile() {
        // Force a positive mouth form briefly via blendshapes
        this.bs = { ...this.bs, mouthSmileLeft: 0.6, mouthSmileRight: 0.6 };
        setTimeout(() => {
            this.bs = { ...this.bs, mouthSmileLeft: 0, mouthSmileRight: 0 };
        }, 800);
    }

    _shadeColor(hex, amount) {
        const n = parseInt(hex.replace('#', ''), 16);
        const r = Math.max(0, Math.min(255, (n >> 16) + amount));
        const g = Math.max(0, Math.min(255, ((n >> 8) & 0xff) + amount));
        const b = Math.max(0, Math.min(255, (n & 0xff) + amount));
        return `rgb(${r},${g},${b})`;
    }

    _drawEyeHighlight(ctx, eye, blinkAmount, px, py, pw, ph, _side) {
        if (blinkAmount > 0.7) return; // hidden during blink
        const ex = px(eye.x), ey = py(eye.y);
        const ew = pw(eye.w), eh = ph(eye.h);

        // Iris position shifts with eye dart
        const irisX = ex + this._eyeCurX * ew * 0.4;
        const irisY = ey + this._eyeCurY * eh * 0.5;
        const r     = Math.min(ew, eh) * 0.18;

        // Iris (dark circle)
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(ex, ey, ew / 2, eh / 2, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.beginPath();
        ctx.arc(irisX, irisY, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20,10,20,0.35)';
        ctx.fill();
        // Specular highlight
        ctx.beginPath();
        ctx.arc(irisX - r * 0.3, irisY - r * 0.35, r * 0.28, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.fill();
        ctx.restore();
    }

    _drawBrowFurrow(ctx, brow, amount, px, py, pw, ph, direction) {
        const bx = px(brow.x), by = py(brow.y);
        const bw = pw(brow.w) * 0.4;
        const angle = amount * 0.3 * direction;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(-bw, 0);
        ctx.lineTo(bw, 0);
        ctx.strokeStyle = `rgba(40,20,25,${amount * 0.45})`;
        ctx.lineWidth = ph(brow.h) * 1.2;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
    }

    _drawDebug(ctx, config, px, py, pw, ph) {
        ctx.save();
        ctx.font = '10px monospace';
        const zones = [
            { label: 'mouth', zone: config.mouth, color: '#00ff88' },
            { label: 'eyeL',  zone: config.eyeL,  color: '#70a1ff' },
            { label: 'eyeR',  zone: config.eyeR,  color: '#70a1ff' },
            { label: 'browL', zone: config.browL,  color: '#ff6b9d' },
            { label: 'browR', zone: config.browR,  color: '#ff6b9d' },
        ];
        for (const { label, zone, color } of zones) {
            const zx = px(zone.x) - pw(zone.w) / 2;
            const zy = py(zone.y) - ph(zone.h) / 2;
            ctx.strokeStyle = color; ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 3]);
            ctx.strokeRect(zx, zy, pw(zone.w), ph(zone.h));
            ctx.fillStyle = color;
            ctx.fillText(label, zx + 2, zy - 3);
        }
        ctx.restore();
    }

    destroy() {
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this._ro.disconnect();
    }
}

// ─────────────────────────────────────────────────────────────────────────────
//  AvatarManager
// ─────────────────────────────────────────────────────────────────────────────
class AvatarManager {
    constructor() {
        this.a2fUrl = 'http://127.0.0.1:9002';

        // Live2D
        this.pixiApp  = null;
        this.l2dModel = null;

        // Portrait
        this.portrait  = null;    // PortraitAnimator instance
        this.character = null;

        // Shared
        this.audioCtx = null;
        this.analyser = null;
        this.lipRaf   = null;
        this.a2fReady = false;

        // Render mode: 'live2d' | 'portrait' | 'fallback'
        this.mode = 'fallback';
    }

    // ── Init ─────────────────────────────────────────────────────────────────

    async init() {
        this.a2fReady = await this._probeA2F();
        console.log(`[Avatar] A2F bridge: ${this.a2fReady ? 'READY' : 'offline (frequency fallback)'}`);

        // Try to init PIXI (Live2D path)
        if (typeof PIXI !== 'undefined' && PIXI.live2d) {
            const stage = document.getElementById('avatarStage');
            this.pixiApp = new PIXI.Application({
                view:            document.getElementById('avatarCanvas'),
                width:           stage.clientWidth  || 260,
                height:          stage.clientHeight || 500,
                backgroundAlpha: 0,
                antialias:       true,
                autoDensity:     true,
                resolution:      window.devicePixelRatio || 1,
            });
            new ResizeObserver(() => {
                if (!this.pixiApp) return;
                const s = document.getElementById('avatarStage');
                this.pixiApp.renderer.resize(s.clientWidth, s.clientHeight);
                if (this.l2dModel) this._fitLive2D(this.l2dModel);
            }).observe(stage);
        }
    }

    async _probeA2F() {
        try {
            const r = await fetch(`${this.a2fUrl}/health`, { signal: AbortSignal.timeout(2000) });
            return (await r.json()).ok === true;
        } catch { return false; }
    }

    // ── Load character ────────────────────────────────────────────────────────

    async loadCharacter(character) {
        this.character = character;

        // Tear down old portrait animator
        if (this.portrait) { this.portrait.destroy(); this.portrait = null; }

        // Tear down old Live2D model
        if (this.l2dModel) {
            this._stopLipSync();
            this.pixiApp?.stage.removeChild(this.l2dModel);
            this.l2dModel.destroy();
            this.l2dModel = null;
        }

        this.mode = 'fallback';

        // Update fallback letter immediately
        const initial = document.getElementById('avatarInitial');
        if (initial) initial.textContent = character[0].toUpperCase();

        // Try Live2D first
        if (this.pixiApp) {
            const loaded = await this._tryLive2D(character);
            if (loaded) { this._show('live2d'); return; }
        }

        // Try portrait image
        const portraitLoaded = await this._tryPortrait(character);
        if (portraitLoaded) { this._show('portrait'); return; }

        // Fallback letter
        this._show('fallback');
    }

    async _tryLive2D(character) {
        const path = `./models/${character.toLowerCase()}/${character.toLowerCase()}.model3.json`;
        try {
            const model = await PIXI.live2d.Live2DModel.from(path, { autoInteract: false });
            this._fitLive2D(model);
            this.pixiApp.stage.addChild(model);
            this.l2dModel = model;
            this.mode = 'live2d';
            try { model.motion('idle'); } catch (_) {}
            console.log(`[Avatar] Live2D loaded: ${character}`);
            return true;
        } catch { return false; }
    }

    async _tryPortrait(character) {
        const base = `./models/${character.toLowerCase()}/portrait`;
        // Try png then jpg then jpeg
        for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
            const src = `${base}.${ext}`;
            const exists = await this._imageExists(src);
            if (exists) {
                const canvas = document.getElementById('portraitCanvas');
                const config = FACE_CONFIG[character] || FACE_CONFIG.Yuna;
                this.portrait = new PortraitAnimator(canvas, src, config);
                this.mode = 'portrait';
                console.log(`[Avatar] Portrait loaded: ${src}`);
                return true;
            }
        }
        return false;
    }

    _imageExists(src) {
        return new Promise(resolve => {
            const img = new Image();
            img.onload  = () => resolve(true);
            img.onerror = () => resolve(false);
            img.src = src;
        });
    }

    _fitLive2D(model) {
        if (!this.pixiApp) return;
        const rw = this.pixiApp.renderer.width, rh = this.pixiApp.renderer.height;
        const mw = model.internalModel.originalWidth, mh = model.internalModel.originalHeight;
        const scale = (rh / mh) * 1.05;
        model.scale.set(scale);
        model.x = (rw - mw * scale) / 2;
        model.y = (rh - mh * scale) / 2;
    }

    // ── Show / hide layers ────────────────────────────────────────────────────

    _show(mode) {
        document.getElementById('avatarCanvas').style.display    = mode === 'live2d'   ? 'block' : 'none';
        document.getElementById('portraitCanvas').style.display  = mode === 'portrait' ? 'block' : 'none';
        document.getElementById('avatarFallback').style.display  = mode === 'fallback' ? 'flex'  : 'none';
    }

    // ── Emotions ──────────────────────────────────────────────────────────────

    setEmotion(emotion) {
        if (this.mode === 'live2d' && this.l2dModel) {
            const map = { Neutral: 'neutral', Flustered: 'flustered', Angry: 'angry', Soft: 'soft' };
            try { this.l2dModel.expression(map[emotion] || 'neutral'); } catch (_) {}
            try { this.l2dModel.motion(emotion.toLowerCase(), undefined, PIXI.live2d.MotionPriority.NORMAL); }
            catch (_) { try { this.l2dModel.motion('idle'); } catch (__) {} }
        }
        if (this.mode === 'portrait' && this.portrait) {
            this.portrait.setEmotion(emotion);
        }
    }

    // ── Scheduled Actions ─────────────────────────────────────────────────────

    scheduleActions(actions) {
        // Clear any previously scheduled action timers
        if (this._actionTimers) {
            this._actionTimers.forEach(id => clearTimeout(id));
        }
        this._actionTimers = actions.map(({ type, delay, dir }) =>
            setTimeout(() => {
                if (!this.portrait) return;
                switch (type) {
                    case 'eyeRoll':   this.portrait.triggerEyeRoll(); break;
                    case 'stutter':   this.portrait.triggerStutter(); break;
                    case 'sigh':      this.portrait.triggerSigh(); break;
                    case 'blush':     this.portrait.triggerBlush(); break;
                    case 'lookAway':  this.portrait.triggerLookAway(); break;
                    case 'bodyShift': this.portrait.triggerBodyShift(dir ?? 1); break;
                    case 'smile':     this.portrait.triggerSmile(); break;
                }
            }, delay * 1000)
        );
    }

    // ── Speak ─────────────────────────────────────────────────────────────────

    async speakWithLipSync(audioUrl) {
        if (this.a2fReady) {
            await this._speakWithA2F(audioUrl);
        } else {
            await this._speakWithFrequency(audioUrl);
        }
    }

    // ── A2F path ──────────────────────────────────────────────────────────────

    async _speakWithA2F(audioUrl) {
        // Fetch blendshape animation from bridge
        let framesResult;
        try {
            const r = await fetch(`${this.a2fUrl}/animate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ audio_url: audioUrl })
            });
            framesResult = await r.json();
        } catch (e) {
            console.warn('[Avatar] A2F fetch failed:', e);
            await this._speakWithFrequency(audioUrl);
            return;
        }

        if (!framesResult.frames?.length) {
            console.warn('[Avatar] A2F: no frames — frequency fallback');
            await this._speakWithFrequency(audioUrl);
            return;
        }

        const frames = framesResult.frames;
        const ctx    = await this._getAudioCtx();
        let buf;
        try {
            buf = await fetch(audioUrl).then(r => r.arrayBuffer()).then(ab => ctx.decodeAudioData(ab));
        } catch {
            await this._speakWithFrequency(audioUrl);
            return;
        }

        this._stopLipSync();
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);

        this._setSpeaking(true);
        const startTime = ctx.currentTime;
        src.start(startTime);

        let frameIdx = 0;
        const tick = () => {
            const elapsed = ctx.currentTime - startTime;
            while (frameIdx < frames.length - 1 && frames[frameIdx + 1].time <= elapsed) frameIdx++;

            const bs = frames[frameIdx].blendshapes;

            if (this.mode === 'live2d' && this.l2dModel) {
                applyBlendshapesToLive2D(this.l2dModel, bs);
            } else if (this.mode === 'portrait' && this.portrait) {
                this.portrait.applyBlendshapes(bs);
            }

            if (elapsed < framesResult.duration) {
                this.lipRaf = requestAnimationFrame(tick);
            } else {
                this._stopLipSync();
                this._setSpeaking(false);
            }
        };
        this.lipRaf = requestAnimationFrame(tick);

        src.onended = () => {
            this._stopLipSync();
            this._setSpeaking(false);
            if (this.portrait) this.portrait.setSpeaking(false);
        };

        if (this.portrait) this.portrait.setSpeaking(true);
    }

    // ── Frequency fallback path ───────────────────────────────────────────────

    async _speakWithFrequency(audioUrl) {
        const ctx = await this._getAudioCtx();
        let buf;
        try {
            buf = await fetch(audioUrl).then(r => r.arrayBuffer()).then(ab => ctx.decodeAudioData(ab));
        } catch {
            new Audio(audioUrl).play().catch(() => {});
            return;
        }

        this._stopLipSync();
        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 512;
        this.analyser.smoothingTimeConstant = 0.6;

        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.analyser);
        this.analyser.connect(ctx.destination);
        src.start(0);

        this._setSpeaking(true);
        if (this.portrait) this.portrait.setSpeaking(true);

        const sampleRate = ctx.sampleRate;
        const freq       = new Uint8Array(this.analyser.frequencyBinCount);

        const tick = () => {
            this.analyser.getByteFrequencyData(freq);
            const phoneme = estimatePhoneme(freq, sampleRate);

            if (this.mode === 'live2d' && this.l2dModel) {
                try { this.l2dModel.internalModel.coreModel
                        .setParameterValueById('ParamMouthOpenY', phoneme.jaw); }
                catch (_) {}
            } else if (this.mode === 'portrait' && this.portrait) {
                this.portrait.setPhoneme(phoneme);
            }
            this.lipRaf = requestAnimationFrame(tick);
        };
        this.lipRaf = requestAnimationFrame(tick);

        src.onended = () => {
            this._stopLipSync();
            this._setSpeaking(false);
            if (this.portrait) this.portrait.setSpeaking(false);
        };
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    async _getAudioCtx() {
        if (!this.audioCtx || this.audioCtx.state === 'closed')
            this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
        return this.audioCtx;
    }

    _stopLipSync() {
        if (this.lipRaf) { cancelAnimationFrame(this.lipRaf); this.lipRaf = null; }
    }

    _setSpeaking(active) {
        document.getElementById('speakingDot')?.classList.toggle('speaking', active);
    }
}

// ── Singleton ─────────────────────────────────────────────────────────────────
const avatarManager = new AvatarManager();
