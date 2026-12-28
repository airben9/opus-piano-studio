/**
 * Browser WebAudio High-Accuracy MIR Audio-to-Lead-Sheet Extractor.
 * Decodes any MP3 / WAV / M4A / FLAC / OGG locally via AudioContext.decodeAudioData(),
 * isolates foreground melody & harmonic bed, runs YIN pitch tracking + Goertzel CQT chroma +
 * Temperley key estimation + 108-template HMM Viterbi chord & slash-bass decoding.
 */

import type { LeadSheet, LeadSheetMeasure } from '../types';

const TEMPERLEY_MAJOR = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
const TEMPERLEY_MINOR = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0];

const MAJ_KEYS = [
  'C major', 'Db major', 'D major', 'Eb major', 'E major', 'F major',
  'F# major', 'G major', 'Ab major', 'A major', 'Bb major', 'B major',
];
const MIN_KEYS = [
  'C minor', 'C# minor', 'D minor', 'Eb minor', 'E minor', 'F minor',
  'F# minor', 'G minor', 'G# minor', 'A minor', 'Bb minor', 'B minor',
];

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const CHORD_SPECS: Array<[string, number[], number]> = [
  ['',     [0, 4, 7],     1.0],
  ['m',    [0, 3, 7],     1.0],
  ['7',    [0, 4, 7, 10], 0.96],
  ['maj7', [0, 4, 7, 11], 0.95],
  ['m7',   [0, 3, 7, 10], 0.96],
  ['sus4', [0, 5, 7],     0.90],
  ['add9', [0, 4, 7, 2],  0.92],
  ['dim',  [0, 3, 6],     0.88],
  ['aug',  [0, 4, 8],     0.84],
];

interface ChordTemplate {
  root: number;
  suffix: string;
  pcs: number[];
  vec: Float64Array;
}

const CHORD_TEMPLATES: ChordTemplate[] = (() => {
  const list: ChordTemplate[] = [];
  for (let root = 0; root < 12; root++) {
    for (const [suffix, ivs, prior] of CHORD_SPECS) {
      const vec = new Float64Array(12);
      ivs.forEach((iv, idx) => {
        vec[(root + iv) % 12] = idx === 0 ? 1.0 : idx <= 2 ? 0.85 : 0.65;
      });
      let norm = 0;
      for (let i = 0; i < 12; i++) norm += vec[i] * vec[i];
      norm = Math.sqrt(norm) + 1e-8;
      for (let i = 0; i < 12; i++) vec[i] = (vec[i] / norm) * prior;
      list.push({ root, suffix, pcs: ivs.map((iv) => (root + iv) % 12), vec });
    }
  }
  return list;
})();

/** Downsample & extract center-weighted mono + vocal/lead signal at 11025 Hz for fast, accurate MIR */
function downsampleSignal(buf: AudioBuffer, targetSr = 11025, maxSec = 150) {
  const srcSr = buf.sampleRate;
  const maxSrcSamples = Math.min(buf.length, Math.floor(srcSr * maxSec));
  const left = buf.getChannelData(0);
  const right = buf.numberOfChannels > 1 ? buf.getChannelData(1) : left;
  const ratio = srcSr / targetSr;
  const outLen = Math.floor(maxSrcSamples / ratio);
  const mono = new Float32Array(outLen);
  const center = new Float32Array(outLen);

  for (let i = 0; i < outLen; i++) {
    const idx = Math.floor(i * ratio);
    const l = left[idx];
    const r = right[idx];
    const mid = 0.5 * (l + r);
    const side = 0.5 * (l - r);
    mono[i] = mid;
    // Emphasize center-panned vocal/lead while gently suppressing stereo side bleed
    center[i] = mid - 0.25 * Math.abs(side) * Math.sign(mid);
  }
  return { mono, center, sr: targetSr };
}

/** Exact Goertzel DFT energy at a single target frequency (Hz) */
function goertzelMag(samples: Float32Array, offset: number, winLen: number, sr: number, freq: number): number {
  const k = (winLen * freq) / sr;
  const omega = (2 * Math.PI * k) / winLen;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < winLen; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (winLen - 1));
    q0 = coeff * q1 - q2 + samples[offset + i] * w;
    q2 = q1;
    q1 = q0;
  }
  const power = q1 * q1 + q2 * q2 - q1 * q2 * coeff;
  return Math.sqrt(Math.max(0, power));
}

/** Compute 12-bin harmonic chroma and 12-bin low bass chroma over a window */
function computeFrameChroma(samples: Float32Array, offset: number, winLen: number, sr: number) {
  const harm = new Float64Array(12);
  const bass = new Float64Array(12);
  // Bass octaves: C2 (36) to B3 (59)
  for (let midi = 36; midi <= 59; midi++) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    bass[midi % 12] += goertzelMag(samples, offset, winLen, sr, freq);
  }
  // Harmonic octaves: C3 (48) to B5 (83)
  for (let midi = 48; midi <= 83; midi++) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    harm[midi % 12] += goertzelMag(samples, offset, winLen, sr, freq);
  }
  return { harm, bass };
}

/** de Cheveigné & Kawahara YIN pitch estimator (CMNDF + parabolic interpolation) */
function yinPitch(samples: Float32Array, offset: number, winLen: number, sr: number): { midi: number | null; conf: number } {
  const half = winLen >> 1;
  const minTau = Math.max(4, Math.floor(sr / 1050)); // ~C6
  const maxTau = Math.min(half - 2, Math.floor(sr / 130)); // ~C3
  if (maxTau <= minTau) return { midi: null, conf: 0 };

  // Energy gate
  let energy = 0;
  for (let i = 0; i < winLen; i++) energy += samples[offset + i] * samples[offset + i];
  if (Math.sqrt(energy / winLen) < 0.012) return { midi: null, conf: 0 };

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const d = samples[offset + i] - samples[offset + i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let running = 0;
  let bestTau = -1;
  let bestVal = 1.0;

  for (let tau = 1; tau <= maxTau; tau++) {
    running += diff[tau];
    cmndf[tau] = running > 0 ? (diff[tau] * tau) / running : 1;
    if (tau >= minTau && cmndf[tau] < bestVal) {
      bestVal = cmndf[tau];
      bestTau = tau;
    }
  }

  // First local minimum under threshold 0.24
  let chosenTau = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmndf[tau] < 0.24 && cmndf[tau] <= cmndf[tau - 1] && cmndf[tau] <= cmndf[tau + 1]) {
      chosenTau = tau;
      break;
    }
  }
  if (chosenTau === -1 && bestVal < 0.34) chosenTau = bestTau;
  if (chosenTau <= 1) return { midi: null, conf: 0 };

  // Parabolic refinement
  const s0 = cmndf[chosenTau - 1];
  const s1 = cmndf[chosenTau];
  const s2 = cmndf[chosenTau + 1];
  const denom = 2 * (2 * s1 - s2 - s0);
  const refinedTau = Math.abs(denom) > 1e-6 ? chosenTau + (s2 - s0) / denom : chosenTau;
  const freq = sr / refinedTau;
  const midi = 69 + 12 * Math.log2(freq / 440);
  return { midi, conf: 1 - cmndf[chosenTau] };
}

/** Estimate tempo BPM and meter (4/4 vs 3/4) from onset envelope autocorrelation */
function estimateTempoAndMeter(mono: Float32Array, sr: number) {
  const hop = 256;
  const nFrames = Math.floor((mono.length - 512) / hop);
  const env = new Float32Array(Math.max(1, nFrames));
  let prevRms = 0;
  for (let f = 0; f < nFrames; f++) {
    let sum = 0;
    const base = f * hop;
    for (let i = 0; i < 512; i++) sum += mono[base + i] * mono[base + i];
    const rms = Math.sqrt(sum / 512);
    env[f] = Math.max(0, rms - prevRms);
    prevRms = rms * 0.7 + prevRms * 0.3;
  }

  const fps = sr / hop;
  const minLag = Math.floor((60 / 152) * fps);
  const maxLag = Math.min(nFrames - 1, Math.ceil((60 / 64) * fps));
  let bestLag = Math.round((60 / 100) * fps);
  let bestCorr = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < nFrames - lag; i++) sum += env[i] * env[i + lag];
    // Mild prior favoring 80-130 BPM natural piano tempos
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow((bpm - 104) / 38, 2));
    const score = sum * (0.75 + 0.25 * prior);
    if (score > bestCorr) {
      bestCorr = score;
      bestLag = lag;
    }
  }

  const tempoBpm = Math.max(60, Math.min(160, Math.round((60 * fps) / bestLag)));
  // Check 3-beat vs 4-beat bar accent correlation
  const corrAt = (mult: number) => {
    const lag = Math.round(bestLag * mult);
    if (lag >= nFrames) return 0;
    let s = 0;
    for (let i = 0; i < nFrames - lag; i++) s += env[i] * env[i + lag];
    return s / Math.max(1, nFrames - lag);
  };
  const c3 = corrAt(3);
  const c4 = corrAt(4);
  const beatsPerBar = c3 > c4 * 1.18 ? 3 : 4;

  // Find first strong onset for clean downbeat alignment
  let maxEnv = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > maxEnv) maxEnv = env[i];
  let startSec = 0;
  for (let i = 0; i < env.length; i++) {
    if (env[i] > maxEnv * 0.16) {
      startSec = Math.max(0, (i * hop) / sr - 0.04);
      break;
    }
  }

  return { tempoBpm, beatsPerBar, startSec };
}

function detectKeySignature(chromaMean: Float64Array): { keySignature: string; preferFlats: boolean; tonicPc: number; isMinor: boolean } {
  const mean = chromaMean.reduce((a, b) => a + b, 0) / 12;
  const std = Math.sqrt(chromaMean.reduce((a, b) => a + (b - mean) ** 2, 0) / 12) + 1e-8;
  const normC = Array.from(chromaMean, (v) => (v - mean) / std);

  const normProfile = (arr: number[]) => {
    const m = arr.reduce((a, b) => a + b, 0) / 12;
    const s = Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / 12) + 1e-8;
    return arr.map((v) => (v - m) / s);
  };
  const majP = normProfile(TEMPERLEY_MAJOR);
  const minP = normProfile(TEMPERLEY_MINOR);

  let bestScore = -1e9;
  let bestKey = 'C major';
  let bestPc = 0;
  let bestMinor = false;

  for (let pc = 0; pc < 12; pc++) {
    let sMaj = 0;
    let sMin = 0;
    for (let i = 0; i < 12; i++) {
      const val = normC[(pc + i) % 12];
      sMaj += val * majP[i];
      sMin += val * minP[i];
    }
    if (sMaj > bestScore) {
      bestScore = sMaj;
      bestKey = MAJ_KEYS[pc];
      bestPc = pc;
      bestMinor = false;
    }
    if (sMin > bestScore) {
      bestScore = sMin;
      bestKey = MIN_KEYS[pc];
      bestPc = pc;
      bestMinor = true;
    }
  }

  const flatKeys = new Set(['F major', 'Bb major', 'Eb major', 'Ab major', 'Db major', 'D minor', 'G minor', 'C minor', 'F minor', 'Bb minor', 'Eb minor']);
  return { keySignature: bestKey, preferFlats: flatKeys.has(bestKey), tonicPc: bestPc, isMinor: bestMinor };
}

function decodeChordsViterbi(
  beatHarm: Float64Array[],
  beatBass: Float64Array[],
  tonicPc: number,
  isMinor: boolean,
  preferFlats: boolean,
  beatsPerBar: number
): string[] {
  const nBeats = beatHarm.length;
  const nChords = CHORD_TEMPLATES.length;
  const scaleIvs = isMinor ? [0, 2, 3, 5, 7, 8, 11] : [0, 2, 4, 5, 7, 9, 11];
  const scalePcs = new Set(scaleIvs.map((iv) => (tonicPc + iv) % 12));

  const keyBonus = new Float64Array(nChords);
  CHORD_TEMPLATES.forEach((tpl, idx) => {
    const inScale = tpl.pcs.filter((p) => scalePcs.has(p)).length / tpl.pcs.length;
    if (inScale === 1) keyBonus[idx] = tpl.suffix === '' || tpl.suffix === 'm' ? 0.11 : 0.08;
    else if (scalePcs.has(tpl.root) && tpl.suffix === '7') keyBonus[idx] = 0.04;
    if (tpl.root === tonicPc && ((isMinor && (tpl.suffix === 'm' || tpl.suffix === 'm7')) || (!isMinor && (tpl.suffix === '' || tpl.suffix === 'maj7')))) {
      keyBonus[idx] += 0.04;
    }
  });

  const dp = Array.from({ length: nBeats }, () => new Float64Array(nChords));
  const back = Array.from({ length: nBeats }, () => new Int32Array(nChords));

  for (let t = 0; t < nBeats; t++) {
    const h = beatHarm[t];
    let norm = 0;
    for (let i = 0; i < 12; i++) norm += h[i] * h[i];
    norm = Math.sqrt(norm) + 1e-8;

    let bestPrevIdx = 0;
    let bestPrevVal = -1e9;
    if (t > 0) {
      for (let c = 0; c < nChords; c++) {
        if (dp[t - 1][c] > bestPrevVal) {
          bestPrevVal = dp[t - 1][c];
          bestPrevIdx = c;
        }
      }
    }
    const isBarStart = t % beatsPerBar === 0;
    const isHalf = beatsPerBar === 4 && t % 4 === 2;
    const penalty = isBarStart ? 0.18 : isHalf ? 0.34 : 0.55;

    for (let c = 0; c < nChords; c++) {
      let em = keyBonus[c];
      const v = CHORD_TEMPLATES[c].vec;
      for (let i = 0; i < 12; i++) em += v[i] * (h[i] / norm);
      if (t === 0) {
        dp[0][c] = em;
      } else {
        const stay = dp[t - 1][c];
        const sw = bestPrevVal - penalty;
        if (stay >= sw) {
          dp[t][c] = em + stay;
          back[t][c] = c;
        } else {
          dp[t][c] = em + sw;
          back[t][c] = bestPrevIdx;
        }
      }
    }
  }

  const path = new Int32Array(nBeats);
  let lastBest = 0;
  for (let c = 1; c < nChords; c++) {
    if (dp[nBeats - 1][c] > dp[nBeats - 1][lastBest]) lastBest = c;
  }
  path[nBeats - 1] = lastBest;
  for (let t = nBeats - 2; t >= 0; t--) path[t] = back[t + 1][path[t + 1]];

  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
  return Array.from(path, (cIdx, t) => {
    const tpl = CHORD_TEMPLATES[cIdx];
    let sym = `${names[tpl.root]}${tpl.suffix}`;
    const b = beatBass[t];
    let bMax = 0;
    let bPc = tpl.root;
    for (let i = 0; i < 12; i++) {
      if (b[i] > bMax) { bMax = b[i]; bPc = i; }
    }
    if (bMax > 0.25 && bPc !== tpl.root && tpl.pcs.includes(bPc) && b[bPc] > b[tpl.root] * 1.45) {
      sym = `${sym}/${names[bPc]}`;
    }
    return sym;
  });
}

/**
 * Full Stage 1 Browser MIR Extraction: File (MP3/WAV/M4A/FLAC/OGG) -> Structured Lead Sheet.
 */
export async function extractLeadSheetFromFile(
  file: File,
  titleOverride?: string,
  artistOverride?: string,
  maxBars = 48
): Promise<LeadSheet> {
  const arrayBuf = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  let audioBuf: AudioBuffer;
  try {
    audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
  } finally {
    await ctx.close().catch(() => {});
  }

  const { mono, center, sr } = downsampleSignal(audioBuf, 11025, 160);
  const { tempoBpm, beatsPerBar, startSec } = estimateTempoAndMeter(mono, sr);
  const beatDur = 60 / tempoBpm;
  const totalDur = mono.length / sr;
  const usableDur = Math.max(beatDur * beatsPerBar * 4, totalDur - startSec);
  const nBars = Math.max(4, Math.min(maxBars, Math.floor(usableDur / (beatDur * beatsPerBar))));
  const nBeats = nBars * beatsPerBar;

  // Beat-level chroma & RMS energy
  const beatHarm: Float64Array[] = [];
  const beatBass: Float64Array[] = [];
  const globalChroma = new Float64Array(12);
  const barRms: number[] = [];

  for (let b = 0; b < nBeats; b++) {
    const t0 = startSec + b * beatDur;
    const off = Math.max(0, Math.min(mono.length - 1025, Math.floor(t0 * sr)));
    const winLen = Math.min(2048, mono.length - off);
    const { harm, bass } = computeFrameChroma(mono, off, winLen, sr);
    beatHarm.push(harm);
    beatBass.push(bass);
    for (let i = 0; i < 12; i++) globalChroma[i] += harm[i];
  }

  for (let bar = 0; bar < nBars; bar++) {
    const s0 = Math.floor((startSec + bar * beatsPerBar * beatDur) * sr);
    const s1 = Math.min(mono.length, Math.floor((startSec + (bar + 1) * beatsPerBar * beatDur) * sr));
    let sum = 0;
    for (let i = s0; i < s1; i++) sum += mono[i] * mono[i];
    barRms.push(Math.sqrt(sum / Math.max(1, s1 - s0)));
  }

  const sortedRms = [...barRms].sort((a, b) => a - b);
  const loRms = sortedRms[Math.floor(sortedRms.length * 0.1)] || 0;
  const hiRms = sortedRms[Math.floor(sortedRms.length * 0.95)] || 1;
  const barEnergies = barRms.map((v) => Math.round(Math.max(0.15, Math.min(1.0, (v - loRms) / (hiRms - loRms + 1e-6))) * 100) / 100);

  // Key & HMM Viterbi Chords
  const { keySignature, preferFlats, tonicPc, isMinor } = detectKeySignature(globalChroma);
  const beatChords = decodeChordsViterbi(beatHarm, beatBass, tonicPc, isMinor, preferFlats, beatsPerBar);

  // YIN Melody extraction on 16th-note grid
  const ticksPerBeat = 4;
  const barTicks = beatsPerBar * ticksPerBeat;
  const scaleIvs = isMinor ? [0, 2, 3, 5, 7, 8, 11] : [0, 2, 4, 5, 7, 9, 11];
  const scalePcs = new Set(scaleIvs.map((iv) => (tonicPc + iv) % 12));

  const rawSlots: Array<number | null> = [];
  const voicedPitches: number[] = [];
  const totalSlots = nBars * barTicks;

  for (let slot = 0; slot < totalSlots; slot++) {
    const slotTime = startSec + (slot / ticksPerBeat) * beatDur;
    const off = Math.max(0, Math.min(center.length - 1025, Math.floor(slotTime * sr)));
    const { midi, conf } = yinPitch(center, off, 1024, sr);
    if (midi !== null && conf > 0.65) {
      rawSlots.push(midi);
      voicedPitches.push(midi);
    } else {
      rawSlots.push(null);
    }
  }

  // Stabilize melody register into C4-A5 piano singing range & smooth octave jumps
  let medPitch = 69;
  if (voicedPitches.length > 0) {
    voicedPitches.sort((a, b) => a - b);
    medPitch = voicedPitches[Math.floor(voicedPitches.length / 2)];
  }
  const shift = medPitch < 58 ? 12 : medPitch > 80 ? -12 : 0;
  medPitch += shift;

  const cleanSlots: Array<number | null> = rawSlots.map((m) => {
    if (m === null) return null;
    let val = m + shift;
    if (val - medPitch > 13) val -= 12;
    else if (medPitch - val > 13) val += 12;
    let rounded = Math.round(val);
    if (!scalePcs.has(rounded % 12) && Math.abs(val - rounded) > 0.3) {
      const alt = val < rounded ? Math.floor(val) : Math.ceil(val);
      if (scalePcs.has(alt % 12)) rounded = alt;
    }
    return Math.max(55, Math.min(88, rounded));
  });

  // Median / gap smoothing
  for (let i = 1; i < cleanSlots.length - 1; i++) {
    if (cleanSlots[i] === null && cleanSlots[i - 1] !== null && cleanSlots[i - 1] === cleanSlots[i + 1]) {
      cleanSlots[i] = cleanSlots[i - 1];
    }
    if (cleanSlots[i] !== null && cleanSlots[i - 1] === cleanSlots[i + 1] && cleanSlots[i] !== cleanSlots[i - 1]) {
      cleanSlots[i] = cleanSlots[i - 1];
    }
  }

  // Section labeling
  const block = nBars >= 24 ? 8 : 4;
  const medE = [...barEnergies].sort((a, b) => a - b)[Math.floor(barEnergies.length / 2)] || 0.55;
  const sections: string[] = [];
  let chCount = 0;
  let vCount = 0;
  for (let start = 0; start < nBars; start += block) {
    const end = Math.min(nBars, start + block);
    const avgE = barEnergies.slice(start, end).reduce((a, b) => a + b, 0) / (end - start);
    const frac = start / nBars;
    let label = 'Verse';
    if (start === 0 && avgE < medE * 0.92 && nBars >= 12) label = 'Intro';
    else if (end === nBars && avgE < medE * 0.88 && nBars >= 16) label = 'Outro';
    else if (avgE >= medE * 1.04) { chCount++; label = chCount > 1 ? `Chorus ${chCount}` : 'Chorus'; }
    else if (frac > 0.55 && frac < 0.82 && chCount >= 1) label = 'Bridge';
    else { vCount++; label = vCount > 1 ? `Verse ${vCount}` : 'Verse'; }
    for (let k = start; k < end; k++) sections.push(label);
  }

  const measures: LeadSheetMeasure[] = [];
  for (let barIdx = 0; barIdx < nBars; barIdx++) {
    const barChords = beatChords.slice(barIdx * beatsPerBar, (barIdx + 1) * beatsPerBar);
    const chords = [{ beat: 0, symbol: barChords[0] }];
    if (beatsPerBar >= 3 && barChords[2] && barChords[2] !== barChords[0]) {
      chords.push({ beat: 2, symbol: barChords[2] });
    }

    const barSlots = cleanSlots.slice(barIdx * barTicks, (barIdx + 1) * barTicks);
    const melody = [];
    let i = 0;
    while (i < barTicks) {
      const p = barSlots[i];
      if (p === null) { i++; continue; }
      let j = i + 1;
      while (j < barTicks && barSlots[j] === p) j++;
      const dur = j - i;
      if (dur >= 2 || (i % 2 === 0 && j < barTicks && barSlots[j] !== null)) {
        melody.push({ start: i, dur, midi: p });
      }
      i = j;
    }

    measures.push({
      number: barIdx + 1,
      section: sections[barIdx] || 'Main',
      energy: barEnergies[barIdx] ?? 0.55,
      chords,
      melody,
    });
  }

  const cleanTitle = (titleOverride || file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')).trim() || 'Untitled Piece';
  return {
    title: cleanTitle.slice(0, 140),
    artist: (artistOverride || 'Audio Transcription').trim().slice(0, 120),
    keySignature,
    tempoBpm,
    timeSignature: `${beatsPerBar}/4`,
    beatsPerBar,
    ticksPerBeat,
    measures,
  };
}

/**
 * Decode any browser-supported audio file (MP3, WAV, M4A, FLAC, OGG) via WebAudio
 * and encode a clean stereo 16-bit PCM WAV ArrayBuffer for server-side neural MIR.
 * Supports full-length songs up to 6 minutes (360s) by selecting the highest stereo
 * sample rate (44.1 / 32 / 22.05 / 18 kHz) that fits safely under the 32 MiB HTTP limit.
 */
export async function encodeAudioFileToWavBuffer(
  file: File,
  maxSec = 360
): Promise<{ wavBuffer: ArrayBuffer; durationSec: number; sampleRate: number }> {
  const rawBuf = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(rawBuf.slice(0));
  } finally {
    await ctx.close().catch(() => {});
  }

  const srcSr = decoded.sampleRate;
  const srcLen = Math.min(decoded.length, Math.floor(srcSr * maxSec));
  const durationSec = srcLen / srcSr;

  // Keep 16-bit stereo WAV safely under 26.5 MB (well below Cloud Run's 32 MiB HTTP/1.1 cap)
  let targetSr = 44100;
  if (durationSec > 295) {
    targetSr = 18000; // <= 25.9 MB for 6:00 (9 kHz Nyquist — well above C8 = 4,186 Hz)
  } else if (durationSec > 200) {
    targetSr = 22050; // <= 26.0 MB for 4:55 (11 kHz Nyquist)
  } else if (durationSec > 145) {
    targetSr = 32000; // <= 25.6 MB for 3:20 (16 kHz Nyquist)
  }

  const outFrames = Math.max(1, Math.floor((srcLen * targetSr) / srcSr));
  let outL: Float32Array;
  let outR: Float32Array;

  // Use browser OfflineAudioContext for band-limited anti-aliased resampling when downsampling
  if (targetSr !== srcSr && typeof OfflineAudioContext !== 'undefined') {
    try {
      const trimmed = new AudioBuffer({
        length: srcLen,
        numberOfChannels: Math.min(2, decoded.numberOfChannels),
        sampleRate: srcSr,
      });
      trimmed.copyToChannel(decoded.getChannelData(0).subarray(0, srcLen), 0);
      if (trimmed.numberOfChannels > 1) {
        trimmed.copyToChannel(decoded.getChannelData(1).subarray(0, srcLen), 1);
      }
      const offline = new OfflineAudioContext(2, outFrames, targetSr);
      const srcNode = offline.createBufferSource();
      srcNode.buffer = trimmed;
      srcNode.connect(offline.destination);
      srcNode.start(0);
      const rendered = await offline.startRendering();
      outL = rendered.getChannelData(0);
      outR = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : outL;
    } catch {
      const srcL = decoded.getChannelData(0);
      const srcR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : srcL;
      outL = new Float32Array(outFrames);
      outR = new Float32Array(outFrames);
      const ratio = srcSr / targetSr;
      for (let i = 0; i < outFrames; i++) {
        const x = i * ratio;
        const x0 = Math.floor(x);
        const x1 = Math.min(srcLen - 1, x0 + 1);
        const frac = x - x0;
        outL[i] = srcL[x0] * (1 - frac) + srcL[x1] * frac;
        outR[i] = srcR[x0] * (1 - frac) + srcR[x1] * frac;
      }
    }
  } else {
    const srcL = decoded.getChannelData(0);
    const srcR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : srcL;
    if (targetSr === srcSr) {
      outL = srcL.subarray(0, outFrames);
      outR = srcR.subarray(0, outFrames);
    } else {
      outL = new Float32Array(outFrames);
      outR = new Float32Array(outFrames);
      const ratio = srcSr / targetSr;
      for (let i = 0; i < outFrames; i++) {
        const x = i * ratio;
        const x0 = Math.floor(x);
        const x1 = Math.min(srcLen - 1, x0 + 1);
        const frac = x - x0;
        outL[i] = srcL[x0] * (1 - frac) + srcL[x1] * frac;
        outR[i] = srcR[x0] * (1 - frac) + srcR[x1] * frac;
      }
    }
  }

  const finalFrames = Math.min(outL.length, outR.length);
  const dataBytes = finalFrames * 2 * 2; // stereo, 16-bit
  const wav = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(wav);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, targetSr, true);
  view.setUint32(28, targetSr * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < finalFrames; i++) {
    const l = Math.max(-1, Math.min(1, outL[i]));
    const r = Math.max(-1, Math.min(1, outR[i]));
    view.setInt16(pos, Math.round(l * 32767), true);
    view.setInt16(pos + 2, Math.round(r * 32767), true);
    pos += 4;
  }

  return { wavBuffer: wav, durationSec, sampleRate: targetSr };
}

