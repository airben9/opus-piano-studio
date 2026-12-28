import type { PlaybackEvent } from '../types';

/**
 * Expressive Acoustic Grand Piano WebAudio Synthesizer.
 * Uses velocity-sensitive harmonic partials, subtle hammer attack transient,
 * string inharmonicity, and warm acoustic hall ambience.
 */
export class PianoPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: Set<AudioNode> = new Set();
  private timers: number[] = [];
  private isPlaying = false;
  private playSessionId = 0;
  private tempoScale = 1.0;
  private muteRh = false;
  private muteLh = false;
  private muteViolin = false;
  private rafId: number | null = null;
  private onProgress: ((measure: number, scoreSec: number, displaySec: number, playing: boolean) => void) | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.62;

      // Soft master compressor prevents clipping during thick fortissimo chords
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -13;
      comp.knee.value = 18;
      comp.ratio.value = 3.6;
      comp.attack.value = 0.005;
      comp.release.value = 0.22;

      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public setHandMute(muteRh: boolean, muteLh: boolean, muteViolin = false) {
    this.muteRh = muteRh;
    this.muteLh = muteLh;
    this.muteViolin = muteViolin;
  }

  public setTempoScale(scale: number) {
    this.tempoScale = Math.max(0.5, Math.min(1.5, scale));
  }

  private triggerViolinNote(midi: number, startTime: number, duration: number, velocity: number) {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;

    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const vel = Math.max(0.15, Math.min(1.0, velocity));
    const bowDur = Math.max(0.14, duration);
    const attack = Math.min(0.065, bowDur * 0.32);
    const release = 0.11;
    const stopAt = startTime + bowDur + release;

    // Warm bowed string envelope balanced so piano accompaniment & bass remain clearly audible
    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(vel * 0.21, startTime + attack);
    noteGain.gain.setValueAtTime(vel * 0.19, startTime + Math.max(attack, bowDur - 0.03));
    noteGain.gain.exponentialRampToValueAtTime(0.0001, stopAt);

    // Violin wooden body formant + gentle high-frequency rolloff (eliminates harsh sawtooth buzz)
    const bodyPeak = ctx.createBiquadFilter();
    bodyPeak.type = 'peaking';
    bodyPeak.frequency.value = 1050;
    bodyPeak.Q.value = 1.4;
    bodyPeak.gain.value = 3.5;

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(Math.min(4000, freq * (3.0 + vel * 2.0)), startTime);
    lpf.Q.value = 0.9;

    noteGain.connect(bodyPeak);
    bodyPeak.connect(lpf);
    lpf.connect(this.masterGain);

    // Expressive vibrato LFO on sustained notes (>= 0.32s), blooming smoothly after bow attack
    let vibOsc: OscillatorNode | null = null;
    let vibDepth: GainNode | null = null;
    if (bowDur >= 0.32) {
      vibOsc = ctx.createOscillator();
      vibDepth = ctx.createGain();
      vibOsc.type = 'sine';
      vibOsc.frequency.setValueAtTime(5.6, startTime);
      vibDepth.gain.setValueAtTime(0.0, startTime);
      vibDepth.gain.linearRampToValueAtTime(0.0, startTime + Math.min(0.16, bowDur * 0.35));
      vibDepth.gain.linearRampToValueAtTime(11, startTime + Math.min(0.38, bowDur * 0.75));
      vibOsc.connect(vibDepth);
      this.activeNodes.add(vibOsc);
      vibOsc.onended = () => {
        this.activeNodes.delete(vibOsc!);
        vibOsc?.disconnect();
        vibDepth?.disconnect();
      };
      vibOsc.start(startTime);
      vibOsc.stop(stopAt + 0.02);
    }

    const voices: Array<{ type: OscillatorType; ratio: number; gain: number; detune: number }> = [
      { type: 'sawtooth', ratio: 1.0, gain: 0.50, detune: 0 },
      { type: 'triangle', ratio: 1.0, gain: 0.42, detune: 2.2 },
      { type: 'sine', ratio: 2.0, gain: 0.14 * vel, detune: -1.5 },
    ];

    for (const v of voices) {
      const osc = ctx.createOscillator();
      const vGain = ctx.createGain();
      osc.type = v.type;
      osc.frequency.setValueAtTime(freq * v.ratio, startTime);
      osc.detune.setValueAtTime(v.detune, startTime);
      if (vibDepth) vibDepth.connect(osc.detune);
      vGain.gain.value = v.gain;
      osc.connect(vGain);
      vGain.connect(noteGain);

      this.activeNodes.add(osc);
      osc.onended = () => {
        this.activeNodes.delete(osc);
        osc.disconnect();
        vGain.disconnect();
      };
      osc.start(startTime);
      osc.stop(stopAt + 0.02);
    }
  }

  private triggerNote(midi: number, startTime: number, duration: number, velocity: number) {
    const ctx = this.ensureContext();
    if (!this.masterGain) return;

    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const vel = Math.max(0.16, Math.min(1.0, velocity));
    const isDeepBass = midi < 48; // Below C3
    const isBass = midi < 57;     // Below A3

    // Acoustic bass strings sustain longer and need equal-loudness + harmonic presence on laptop/phone speakers
    const registerDecay = isDeepBass ? 2.6 : midi < 65 ? 1.9 : 1.25;
    const totalDur = Math.max(0.32, duration + registerDecay * 0.45);
    const bassLoudnessBoost = midi < 43 ? 1.68 : isDeepBass ? 1.52 : isBass ? 1.32 : midi < 64 ? 1.12 : 1.0;

    const peakAmp = Math.min(0.58, vel * 0.35 * bassLoudnessBoost);
    const sustainAmp = Math.min(0.34, vel * (isBass ? 0.22 : 0.15) * bassLoudnessBoost);

    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(peakAmp, startTime + 0.008);
    noteGain.gain.exponentialRampToValueAtTime(Math.max(0.001, sustainAmp), startTime + Math.min(0.24, totalDur * 0.38));
    noteGain.gain.exponentialRampToValueAtTime(0.0001, startTime + totalDur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    // Keep bass filter floor high enough (1250 -> 580 Hz) so 2nd-5th bass harmonics sing clearly on all speakers
    const minAttackCutoff = isDeepBass ? 1450 : isBass ? 1200 : 700;
    const minDecayCutoff = isDeepBass ? 620 : isBass ? 520 : 420;
    const bright = Math.min(7200, Math.max(minAttackCutoff, freq * (3.0 + vel * 4.8)));
    filter.frequency.setValueAtTime(bright, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(minDecayCutoff, freq * 1.8), startTime + totalDur * 0.85);
    filter.Q.value = 0.7;

    noteGain.connect(filter);
    filter.connect(this.masterGain);

    // Real acoustic grand piano bass strings are rich in 2nd-5th harmonics (often stronger than the 65-130 Hz fundamental)
    const partials: Array<{ ratio: number; type: OscillatorType; gain: number; detune: number }> = isDeepBass
      ? [
          { ratio: 1.0, type: 'triangle', gain: 0.62, detune: 0 },
          { ratio: 2.0, type: 'triangle', gain: 0.56, detune: 1.2 },
          { ratio: 3.0, type: 'sine', gain: 0.34, detune: -1.4 },
          { ratio: 4.0, type: 'sine', gain: 0.22 * (0.65 + 0.35 * vel), detune: 2.1 },
          { ratio: 5.0, type: 'sine', gain: 0.13 * vel, detune: -2.5 },
        ]
      : isBass
        ? [
            { ratio: 1.0, type: 'triangle', gain: 0.70, detune: 0 },
            { ratio: 2.0, type: 'triangle', gain: 0.44, detune: 1.3 },
            { ratio: 3.0, type: 'sine', gain: 0.24, detune: -1.6 },
            { ratio: 4.0, type: 'sine', gain: 0.12 * vel, detune: 1.9 },
          ]
        : [
            { ratio: 1.0, type: 'triangle', gain: 0.78, detune: 0 },
            { ratio: 2.0, type: 'sine', gain: 0.26 * vel, detune: 1.4 },
            { ratio: 3.0, type: 'sine', gain: 0.09 * vel, detune: -1.8 },
          ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const pGain = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(freq * p.ratio, startTime);
      osc.detune.setValueAtTime(p.detune, startTime);
      pGain.gain.value = p.gain;
      osc.connect(pGain);
      pGain.connect(noteGain);

      this.activeNodes.add(osc);
      osc.onended = () => {
        this.activeNodes.delete(osc);
        osc.disconnect();
        pGain.disconnect();
      };
      osc.start(startTime);
      osc.stop(startTime + totalDur + 0.04);
    }
  }

  public play(
    events: PlaybackEvent[],
    totalDurationSec: number,
    onProgress: (measure: number, scoreSec: number, displaySec: number, playing: boolean) => void,
    startOffsetSec = 0
  ) {
    this.haltInternal();
    if (!events.length) return;

    const ctx = this.ensureContext();
    const sessionId = ++this.playSessionId;
    this.isPlaying = true;
    this.onProgress = onProgress;

    const begin = () => {
      if (!this.isPlaying || sessionId !== this.playSessionId) return;

      const clampedStart = Math.max(0, Math.min(Math.max(0, totalDurationSec - 0.05), startOffsetSec));
      const scale = this.tempoScale;
      const baseCtxTime = ctx.currentTime + 0.05;

      // Advance cursor to the first note at or after clampedStart (15ms tolerance for chord rolls)
      let cursor = 0;
      while (cursor < events.length && events[cursor].time < clampedStart - 0.015) {
        cursor += 1;
      }

      const chunkSec = 1.5;

      const scheduleChunk = (windowStartRelSec: number) => {
        if (!this.isPlaying || sessionId !== this.playSessionId) return;
        const windowEndRelSec = windowStartRelSec + chunkSec;
        while (cursor < events.length) {
          const ev = events[cursor];
          const relScaled = Math.max(0, (ev.time - clampedStart) / scale);
          if (relScaled >= windowEndRelSec) break;
          const muted =
            (ev.hand === 'rh' && this.muteRh) ||
            (ev.hand === 'lh' && this.muteLh) ||
            (ev.hand === 'violin' && this.muteViolin);
          if (!muted) {
            if (ev.hand === 'violin') {
              this.triggerViolinNote(ev.midi, baseCtxTime + relScaled, ev.duration / scale, ev.velocity);
            } else {
              this.triggerNote(ev.midi, baseCtxTime + relScaled, ev.duration / scale, ev.velocity);
            }
          }
          cursor += 1;
        }
        if (cursor < events.length && this.isPlaying && sessionId === this.playSessionId) {
          const elapsedRel = Math.max(0, ctx.currentTime - baseCtxTime);
          const nextDelayMs = Math.max(100, (windowEndRelSec - 0.35 - elapsedRel) * 1000);
          const tid = window.setTimeout(() => scheduleChunk(windowEndRelSec), nextDelayMs);
          this.timers.push(tid);
        }
      };

      scheduleChunk(0);

      // 60fps continuous score-time loop locked directly to WebAudio's hardware clock (ctx.currentTime)
      const tick = () => {
        if (!this.isPlaying || sessionId !== this.playSessionId) return;
        const elapsedRelSec = Math.max(0, ctx.currentTime - baseCtxTime);
        const currentScoreSec = clampedStart + elapsedRelSec * scale;
        if (currentScoreSec >= totalDurationSec + 0.45) {
          this.haltInternal();
          onProgress(1, 0, 0, false);
          return;
        }
        let activeMeasure = 1;
        for (let i = 0; i < events.length; i++) {
          if (events[i].time <= currentScoreSec + 0.01) {
            activeMeasure = events[i].measure;
          } else {
            break;
          }
        }
        onProgress(activeMeasure, Math.min(totalDurationSec, currentScoreSec), Math.min(totalDurationSec, currentScoreSec) / scale, true);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    };

    if (ctx.state === 'suspended') {
      void ctx.resume().then(begin).catch(begin);
    } else {
      begin();
    }
  }

  private haltInternal() {
    this.playSessionId += 1;
    this.isPlaying = false;
    for (const t of this.timers) {
      clearTimeout(t);
    }
    this.timers = [];
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const node of this.activeNodes) {
      try {
        (node as OscillatorNode).stop();
      } catch {
        // Already stopped
      }
    }
    this.activeNodes.clear();
  }

  /** Pause audio without resetting the playhead position */
  public pause() {
    this.haltInternal();
  }

  /** Stop audio and return to measure 1 */
  public stop() {
    this.haltInternal();
    if (this.onProgress) {
      this.onProgress(1, 0, 0, false);
    }
  }
}
