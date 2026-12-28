/**
 * Stage 1 Neural MIR Engine (Node.js + ONNX Runtime).
 *
 * Pipeline:
 *   1. UVR MDX-Net (Kim_Vocal_2.onnx) -> isolates clean Vocals vs. Instrumental stem
 *      (with paired stereo FFT/iFFT and Tukey chunk overlap for fast CPU inference)
 *      and automatically detects vocal songs vs. instrumental/solo-piano pieces.
 *   2. Spotify Basic Pitch (basic_pitch.onnx) -> 88-key neural piano roll + neural note onsets
 *      on instrumental stem (drum-free neural chroma + bass + skyline) AND vocal stem.
 *   3. FCPE (fcpe.onnx) -> 360-bin neural singing-voice F0 salience on isolated vocals,
 *      fused with Basic Pitch vocal activations via Viterbi DP + peak-gated onset syllable splitting.
 *   4. Dual-source Spectral-Flux + Neural-Onset Comb-Filter Tempo + Ellis DP Beat & Downbeat Tracker.
 *   5. Bass-weighted Neural-Chroma Temperley Key + 108-template HMM Viterbi Chord & Slash-Bass decoding.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_CACHE_DIR = process.env.OPUS_MODEL_DIR || '/tmp/opus-models';
const LOCAL_BASIC_PITCH = path.join(__dirname, '..', 'models', 'basic_pitch.onnx');
const NUM_THREADS = Math.max(2, Math.min(4, os.cpus().length || 2));

const MODEL_URLS = {
  kim_vocal_2: 'https://huggingface.co/aaatmy/uvr-mdx-net-onnx/resolve/main/Kim_Vocal_2.onnx',
  fcpe: 'https://huggingface.co/Scicom-intl/fcpe-onnx/resolve/main/fcpe.onnx',
};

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
const FLAT_KEYS = new Set([
  'F major', 'Bb major', 'Eb major', 'Ab major', 'Db major', 'Gb major',
  'D minor', 'G minor', 'C minor', 'F minor', 'Bb minor', 'Eb minor',
]);

const CHORD_SPECS = [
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

const CHORD_TEMPLATES = (() => {
  const list = [];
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

// ============================================================================
// Fast Exact Mixed-Radix 7680-point FFT / iFFT (7680 = 3 * 5 * 512)
// ============================================================================

const BITREV_512 = new Uint16Array(512);
for (let i = 0; i < 512; i++) {
  let x = i;
  let r = 0;
  for (let b = 0; b < 9; b++) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  BITREV_512[i] = r;
}

const COS_512 = new Float64Array(512);
const SIN_512 = new Float64Array(512);
for (let i = 0; i < 512; i++) {
  const a = (-2 * Math.PI * i) / 512;
  COS_512[i] = Math.cos(a);
  SIN_512[i] = Math.sin(a);
}

function fft512(re, im, inverse = false) {
  const n = 512;
  for (let i = 0; i < n; i++) {
    const j = BITREV_512[i];
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sgn = inverse ? -1 : 1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < half; j++) {
        const ti = j * step;
        const wr = COS_512[ti];
        const wi = sgn * SIN_512[ti];
        const a = i + j;
        const b = a + half;
        const vr = re[b] * wr - im[b] * wi;
        const vi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - vr;
        im[b] = im[a] - vi;
        re[a] += vr;
        im[a] += vi;
      }
    }
  }
}

const N_FFT = 7680;
const M1 = 15;
const M2 = 512;
const DFT15_COS = new Float64Array(M1 * M1);
const DFT15_SIN = new Float64Array(M1 * M1);
for (let k = 0; k < M1; k++) {
  for (let n = 0; n < M1; n++) {
    const a = (-2 * Math.PI * k * n) / M1;
    DFT15_COS[k * M1 + n] = Math.cos(a);
    DFT15_SIN[k * M1 + n] = Math.sin(a);
  }
}
const TW_COS = new Float64Array(M1 * M2);
const TW_SIN = new Float64Array(M1 * M2);
for (let r = 0; r < M1; r++) {
  for (let c = 0; c < M2; c++) {
    const a = (-2 * Math.PI * r * c) / N_FFT;
    TW_COS[r * M2 + c] = Math.cos(a);
    TW_SIN[r * M2 + c] = Math.sin(a);
  }
}

const HANN_7680 = new Float32Array(N_FFT);
for (let i = 0; i < N_FFT; i++) {
  HANN_7680[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
}

const _subRe = new Float64Array(M2);
const _subIm = new Float64Array(M2);
const _midRe = new Float64Array(N_FFT);
const _midIm = new Float64Array(N_FFT);

function fft7680(inRe, inIm, outRe, outIm, inverse = false) {
  const sgn = inverse ? -1 : 1;
  for (let r = 0; r < M1; r++) {
    for (let c = 0; c < M2; c++) {
      const idx = c * M1 + r;
      _subRe[c] = inRe[idx];
      _subIm[c] = inIm[idx];
    }
    fft512(_subRe, _subIm, inverse);
    const twOff = r * M2;
    for (let c = 0; c < M2; c++) {
      const wr = TW_COS[twOff + c];
      const wi = sgn * TW_SIN[twOff + c];
      const xr = _subRe[c];
      const xi = _subIm[c];
      _midRe[twOff + c] = xr * wr - xi * wi;
      _midIm[twOff + c] = xr * wi + xi * wr;
    }
  }
  const invScale = inverse ? 1 / N_FFT : 1;
  for (let c = 0; c < M2; c++) {
    for (let k1 = 0; k1 < M1; k1++) {
      let sr = 0;
      let si = 0;
      const dOff = k1 * M1;
      for (let r = 0; r < M1; r++) {
        const xr = _midRe[r * M2 + c];
        const xi = _midIm[r * M2 + c];
        const cr = DFT15_COS[dOff + r];
        const ci = sgn * DFT15_SIN[dOff + r];
        sr += xr * cr - xi * ci;
        si += xr * ci + xi * cr;
      }
      const k = k1 * M2 + c;
      outRe[k] = sr * invScale;
      outIm[k] = si * invScale;
    }
  }
}

// ============================================================================
// ONNX Session Manager (with /tmp/opus-models caching)
// ============================================================================

const sessions = { bp: null, fcpe: null, mdx: null };
const downloadLocks = new Map();

async function ensureModelFile(name, url) {
  fs.mkdirSync(MODEL_CACHE_DIR, { recursive: true });
  const target = path.join(MODEL_CACHE_DIR, `${name}.onnx`);
  if (fs.existsSync(target) && fs.statSync(target).size > 1024 * 1024) {
    return target;
  }
  if (downloadLocks.has(name)) {
    return downloadLocks.get(name);
  }
  const p = (async () => {
    const tmp = `${target}.downloading.${Date.now()}`;
    const resp = await fetch(url, { redirect: 'follow' });
    if (!resp.ok) {
      throw new Error(`Failed to fetch neural model ${name} (HTTP ${resp.status})`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
    return target;
  })();
  downloadLocks.set(name, p);
  try {
    return await p;
  } finally {
    downloadLocks.delete(name);
  }
}

async function getBasicPitchSession() {
  if (!sessions.bp) {
    sessions.bp = await ort.InferenceSession.create(LOCAL_BASIC_PITCH, {
      executionProviders: ['cpu'],
      intraOpNumThreads: NUM_THREADS,
    });
  }
  return sessions.bp;
}

async function getFcpeSession() {
  if (!sessions.fcpe) {
    const modelPath = await ensureModelFile('fcpe', MODEL_URLS.fcpe);
    sessions.fcpe = await ort.InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
      intraOpNumThreads: NUM_THREADS,
    });
  }
  return sessions.fcpe;
}

async function getMdxSession() {
  if (!sessions.mdx) {
    const modelPath = await ensureModelFile('Kim_Vocal_2', MODEL_URLS.kim_vocal_2);
    sessions.mdx = await ort.InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
      intraOpNumThreads: NUM_THREADS,
    });
  }
  return sessions.mdx;
}

// ============================================================================
// WAV Decoder & Resampler
// ============================================================================

export function parseWavBuffer(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Invalid WAV audio stream.');
  }
  let offset = 12;
  let numChannels = 2;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    offset += 8;
    if (chunkId === 'fmt ') {
      audioFormat = buf.readUInt16LE(offset);
      numChannels = buf.readUInt16LE(offset + 2);
      sampleRate = buf.readUInt32LE(offset + 4);
      bitsPerSample = buf.readUInt16LE(offset + 14);
    } else if (chunkId === 'data') {
      dataStart = offset;
      dataSize = Math.min(chunkSize, buf.length - offset);
      break;
    }
    offset += chunkSize + (chunkSize % 2);
  }
  if (dataStart < 0) throw new Error('WAV missing data chunk.');

  const bytesPerSample = bitsPerSample / 8;
  const totalFrames = Math.floor(dataSize / (bytesPerSample * numChannels));
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);

  let pos = dataStart;
  for (let i = 0; i < totalFrames; i++) {
    let l = 0;
    let r = 0;
    if (audioFormat === 3 && bitsPerSample === 32) {
      l = buf.readFloatLE(pos);
      r = numChannels > 1 ? buf.readFloatLE(pos + 4) : l;
    } else if (bitsPerSample === 16) {
      l = buf.readInt16LE(pos) / 32768.0;
      r = numChannels > 1 ? buf.readInt16LE(pos + 2) / 32768.0 : l;
    } else {
      throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
    }
    left[i] = l;
    right[i] = r;
    pos += bytesPerSample * numChannels;
  }
  return { left, right, sampleRate };
}

function resampleLinear(src, srcSr, dstSr) {
  if (srcSr === dstSr) return src;
  const ratio = srcSr / dstSr;
  const outLen = Math.max(1, Math.floor(src.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const x = i * ratio;
    const x0 = Math.floor(x);
    const x1 = Math.min(src.length - 1, x0 + 1);
    const frac = x - x0;
    out[i] = src[x0] * (1 - frac) + src[x1] * frac;
  }
  return out;
}

// ============================================================================
// Neural Model Runners: MDX-Net (Kim_Vocal_2), Basic Pitch, FCPE
// ============================================================================

async function separateVocalsMdx(left44, right44) {
  const mdx = await getMdxSession();
  const hop = 1024;
  const dimF = 3072;
  const dimT = 256;
  const comp = 1.009;
  const chunkSamples = hop * (dimT - 1); // 261120 samples (~5.92s)
  const N = left44.length;
  const pad = N_FFT;
  const totalPad = N + pad + chunkSamples + pad;

  const padL = new Float32Array(totalPad);
  const padR = new Float32Array(totalPad);
  padL.set(left44, pad);
  padR.set(right44, pad);

  const outVocL = new Float32Array(totalPad);
  const outVocR = new Float32Array(totalPad);
  const outCnt = new Float32Array(totalPad);

  // 16% overlap Tukey window: cuts ONNX chunks nearly in half while keeping smooth crossfades
  const overlap = Math.floor(chunkSamples * 0.16);
  const step = chunkSamples - overlap;
  const fade = new Float32Array(chunkSamples);
  for (let i = 0; i < chunkSamples; i++) {
    if (i < overlap) {
      fade[i] = 0.5 * (1 - Math.cos((Math.PI * i) / overlap));
    } else if (i >= chunkSamples - overlap) {
      const d = chunkSamples - 1 - i;
      fade[i] = 0.5 * (1 - Math.cos((Math.PI * d) / overlap));
    } else {
      fade[i] = 1.0;
    }
  }

  // Precompute Hann^2 synthesis normalization once (identical for every chunk!)
  const halfN = N_FFT >> 1;
  const winNorm = new Float32Array(chunkSamples);
  for (let t = 0; t < dimT; t++) {
    const start = t * hop - halfN;
    for (let i = 0; i < N_FFT; i++) {
      const di = start + i;
      if (di >= 0 && di < chunkSamples) {
        const w = HANN_7680[i];
        winNorm[di] += w * w;
      }
    }
  }
  const synthGain = new Float32Array(chunkSamples);
  for (let i = 0; i < chunkSamples; i++) {
    synthGain[i] = (fade[i] * comp) / (winNorm[i] > 1e-6 ? winNorm[i] : 1);
  }

  const inRe = new Float64Array(N_FFT);
  const inIm = new Float64Array(N_FFT);
  const outRe = new Float64Array(N_FFT);
  const outIm = new Float64Array(N_FFT);
  const specData = new Float32Array(4 * dimF * dimT);
  const recL = new Float32Array(chunkSamples);
  const recR = new Float32Array(chunkSamples);
  const inputName = mdx.inputNames[0];
  const plane0 = 0;
  const plane1 = dimF * dimT;
  const plane2 = 2 * dimF * dimT;
  const plane3 = 3 * dimF * dimT;

  for (let pos = 0; pos < pad + N; pos += step) {
    if (pos + chunkSamples > totalPad) break;
    specData.fill(0);

    // Paired stereo forward STFT: L in Re, R in Im -> ONE fft7680 per frame!
    for (let t = 0; t < dimT; t++) {
      const start = pos + t * hop - halfN;
      for (let i = 0; i < N_FFT; i++) {
        const si = start + i;
        const w = HANN_7680[i];
        if (si >= 0 && si < totalPad) {
          inRe[i] = padL[si] * w;
          inIm[i] = padR[si] * w;
        } else {
          inRe[i] = 0;
          inIm[i] = 0;
        }
      }
      fft7680(inRe, inIm, outRe, outIm, false);
      // Extract X_L[f] and X_R[f] from Z = FFT(L + i*R)
      // f = 0: Z[0] = sum(L) + i*sum(R)
      specData[plane0 + t] = outRe[0];
      specData[plane1 + t] = 0;
      specData[plane2 + t] = outIm[0];
      specData[plane3 + t] = 0;
      for (let f = 1; f < dimF; f++) {
        const zr = outRe[f];
        const zi = outIm[f];
        const mr = outRe[N_FFT - f];
        const mi = outIm[N_FFT - f];
        const idx = f * dimT + t;
        // X_L = 0.5 * (Z[f] + conj(Z[N-f]))
        specData[plane0 + idx] = 0.5 * (zr + mr);
        specData[plane1 + idx] = 0.5 * (zi - mi);
        // X_R = -0.5i * (Z[f] - conj(Z[N-f])) = 0.5 * (zi + mi) + i * 0.5 * (mr - zr)
        specData[plane2 + idx] = 0.5 * (zi + mi);
        specData[plane3 + idx] = 0.5 * (mr - zr);
      }
    }

    const tensor = new ort.Tensor('float32', specData, [1, 4, dimF, dimT]);
    const res = await mdx.run({ [inputName]: tensor });
    const pred = res[mdx.outputNames[0]].data;

    recL.fill(0);
    recR.fill(0);
    // Paired stereo inverse STFT: Z[k] = X_L[k] + i * X_R[k] -> ONE ifft7680 per frame!
    for (let t = 0; t < dimT; t++) {
      inRe.fill(0);
      inIm.fill(0);
      const l0r = pred[plane0 + t];
      const l0i = pred[plane1 + t];
      const r0r = pred[plane2 + t];
      const r0i = pred[plane3 + t];
      inRe[0] = l0r - r0i;
      inIm[0] = l0i + r0r;
      for (let f = 1; f < dimF; f++) {
        const idx = f * dimT + t;
        const lr = pred[plane0 + idx];
        const li = pred[plane1 + idx];
        const rr = pred[plane2 + idx];
        const ri = pred[plane3 + idx];
        // Positive freq: X_L + i * X_R = (lr - ri) + i * (li + rr)
        inRe[f] = lr - ri;
        inIm[f] = li + rr;
        // Negative freq: conj(X_L) + i * conj(X_R) = (lr + ri) + i * (-li + rr)
        inRe[N_FFT - f] = lr + ri;
        inIm[N_FFT - f] = rr - li;
      }
      fft7680(inRe, inIm, outRe, outIm, true);
      const start = t * hop - halfN;
      for (let i = 0; i < N_FFT; i++) {
        const di = start + i;
        if (di >= 0 && di < chunkSamples) {
          const w = HANN_7680[i];
          recL[di] += outRe[i] * w;
          recR[di] += outIm[i] * w;
        }
      }
    }

    for (let i = 0; i < chunkSamples; i++) {
      const g = synthGain[i];
      outVocL[pos + i] += recL[i] * g;
      outVocR[pos + i] += recR[i] * g;
      outCnt[pos + i] += fade[i];
    }
  }

  const vocMono = new Float32Array(N);
  const instMono = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const c = outCnt[pad + i] > 1e-6 ? outCnt[pad + i] : 1;
    const vl = outVocL[pad + i] / c;
    const vr = outVocR[pad + i] / c;
    const vm = 0.5 * (vl + vr);
    const mm = 0.5 * (left44[i] + right44[i]);
    vocMono[i] = vm;
    instMono[i] = mm - vm;
  }
  return { vocMono, instMono };
}

async function runBasicPitch(y22k) {
  const bp = await getBasicPitchSession();
  const win = 43844;
  const padFront = 15 * 256;
  const yPad = new Float32Array(padFront + y22k.length + win);
  yPad.set(y22k, padFront);

  const nFramesTotal = Math.ceil(y22k.length / 256);
  const noteAll = new Float32Array(nFramesTotal * 88);
  const onsetAll = new Float32Array(nFramesTotal * 88);

  const inputName = bp.inputNames[0];
  let outFrame = 0;
  for (let pos = 0; pos + win <= yPad.length && outFrame < nFramesTotal; pos += 142 * 256) {
    const chunk = yPad.subarray(pos, pos + win);
    const tensor = new ort.Tensor('float32', chunk, [1, win, 1]);
    const res = await bp.run({ [inputName]: tensor });
    const noteData = res['StatefulPartitionedCall:1'].data;
    const onsetData = res['StatefulPartitionedCall:2'].data;

    const framesToCopy = Math.min(142, nFramesTotal - outFrame);
    for (let f = 0; f < framesToCopy; f++) {
      const srcOff = (15 + f) * 88;
      const dstOff = (outFrame + f) * 88;
      for (let k = 0; k < 88; k++) {
        noteAll[dstOff + k] = noteData[srcOff + k];
        onsetAll[dstOff + k] = onsetData[srcOff + k];
      }
    }
    outFrame += framesToCopy;
  }

  return { noteAll, onsetAll, nFrames: nFramesTotal, dt: 256 / 22050 };
}

const FCPE_MIN_M = 48;
const FCPE_MAX_M = 90;
const FCPE_K = FCPE_MAX_M - FCPE_MIN_M + 1;
const FCPE_WEIGHTS = (() => {
  const c0 = 1200 * Math.log2(32.7 / 10);
  const c1 = 1200 * Math.log2(1975.5 / 10);
  const W = new Float32Array(360 * FCPE_K);
  const colSum = new Float64Array(FCPE_K);
  for (let b = 0; b < 360; b++) {
    const cents = c0 + ((c1 - c0) * b) / 359;
    const hz = 10 * Math.pow(2, cents / 1200);
    const midi = 69 + 12 * Math.log2(hz / 440);
    for (let k = 0; k < FCPE_K; k++) {
      const d = (midi - (FCPE_MIN_M + k)) / 0.35;
      const w = Math.exp(-0.5 * d * d);
      W[b * FCPE_K + k] = w;
      colSum[k] += w;
    }
  }
  for (let b = 0; b < 360; b++) {
    for (let k = 0; k < FCPE_K; k++) {
      W[b * FCPE_K + k] /= Math.max(colSum[k], 1e-8);
    }
  }
  return W;
})();

async function runFcpeMidiSalience(voc16k) {
  const fcpe = await getFcpeSession();
  const chunkSamples = 16000 * 30;
  const rows = [];
  for (let pos = 0; pos < voc16k.length; pos += chunkSamples) {
    const seg = voc16k.subarray(pos, Math.min(voc16k.length, pos + chunkSamples));
    if (seg.length < 1600) break;
    const tensor = new ort.Tensor('float32', seg, [1, seg.length]);
    const res = await fcpe.run({ [fcpe.inputNames[0]]: tensor });
    const out = res[fcpe.outputNames[0]];
    const T = out.dims[1];
    const sal = out.data;
    const proj = new Float32Array(T * FCPE_K);
    for (let t = 0; t < T; t++) {
      const sOff = t * 360;
      const pOff = t * FCPE_K;
      for (let b = 0; b < 360; b++) {
        const sv = sal[sOff + b];
        if (sv < 0.01) continue;
        const wOff = b * FCPE_K;
        for (let k = 0; k < FCPE_K; k++) {
          proj[pOff + k] += sv * FCPE_WEIGHTS[wOff + k];
        }
      }
    }
    rows.push({ proj, T });
  }
  const totalT = rows.reduce((a, r) => a + r.T, 0);
  const merged = new Float32Array(totalT * FCPE_K);
  let off = 0;
  for (const r of rows) {
    merged.set(r.proj, off * FCPE_K);
    off += r.T;
  }
  return { proj: merged, nFrames: totalT, dt: 0.01 };
}

// ============================================================================
// Viterbi Melody Decoders (Vocal Fusion + Instrumental Skyline)
// ============================================================================

function viterbiDecodeMelody(scores, silScores, nFrames, K, minMidi, sustainBonus = 0.16, stepPen = 0.035, leapThresh = 8, leapPen = 0.22) {
  const S = K + 1;
  const dpPrev = new Float64Array(S);
  const dpCurr = new Float64Array(S);
  const back = new Int16Array(nFrames * S);

  for (let k = 0; k < K; k++) dpPrev[k] = scores[k];
  dpPrev[K] = silScores[0];

  for (let t = 1; t < nFrames; t++) {
    const sOff = t * K;
    const bOff = t * S;
    for (let curr = 0; curr < S; curr++) {
      let bestVal = -1e12;
      let bestPrev = 0;
      for (let prev = 0; prev < S; prev++) {
        let tr = 0;
        if (prev < K && curr < K) {
          if (prev === curr) tr = sustainBonus;
          else {
            const d = Math.abs(prev - curr);
            tr = -stepPen * d - (d > leapThresh ? leapPen : 0);
          }
        } else if (prev < K && curr === K) tr = -0.09;
        else if (prev === K && curr < K) tr = -0.06;
        else tr = 0.06;

        const val = dpPrev[prev] + tr;
        if (val > bestVal) {
          bestVal = val;
          bestPrev = prev;
        }
      }
      const em = curr < K ? scores[sOff + curr] : silScores[t];
      dpCurr[curr] = bestVal + em;
      back[bOff + curr] = bestPrev;
    }
    dpPrev.set(dpCurr);
  }

  const path = new Int16Array(nFrames);
  let lastBest = 0;
  for (let s = 1; s < S; s++) {
    if (dpPrev[s] > dpPrev[lastBest]) lastBest = s;
  }
  path[nFrames - 1] = lastBest;
  for (let t = nFrames - 2; t >= 0; t--) {
    path[t] = back[(t + 1) * S + path[t + 1]];
  }

  const midiFrames = new Int16Array(nFrames);
  for (let t = 0; t < nFrames; t++) {
    midiFrames[t] = path[t] < K ? path[t] + minMidi : -1;
  }
  return midiFrames;
}

function fuseVocalMelody(bpNote, bpOnset, nFrames, dtBp, fcpeProj, fcpeFrames, dtFcpe) {
  const K = FCPE_K;
  const scores = new Float32Array(nFrames * K);
  const sil = new Float32Array(nFrames);

  for (let t = 0; t < nFrames; t++) {
    const tm = t * dtBp;
    const fIdx = Math.min(fcpeFrames - 1, Math.max(0, Math.round(tm / dtFcpe)));
    const bOff = t * 88;
    const fOff = fIdx * K;
    const sOff = t * K;
    let maxS = 0;
    for (let k = 0; k < K; k++) {
      const bpIdx = (FCPE_MIN_M - 21) + k;
      const val = 0.65 * bpNote[bOff + bpIdx] + 0.55 * fcpeProj[fOff + k] + 0.25 * bpOnset[bOff + bpIdx];
      scores[sOff + k] = val;
      if (val > maxS) maxS = val;
    }
    sil[t] = maxS < 0.24 ? 0.38 : 0.08;
  }

  return viterbiDecodeMelody(scores, sil, nFrames, K, FCPE_MIN_M, 0.16, 0.035, 8, 0.22);
}

function extractInstrumentalMelody(bpNote, bpOnset, nFrames) {
  const minM = 52;
  const maxM = 88;
  const K = maxM - minM + 1;
  const scores = new Float32Array(nFrames * K);
  const sil = new Float32Array(nFrames);

  const regPrior = new Float32Array(K);
  for (let k = 0; k < K; k++) {
    const p = minM + k;
    regPrior[k] = 0.16 * Math.exp(-0.5 * Math.pow((p - 71) / 9.5, 2));
  }

  for (let t = 0; t < nFrames; t++) {
    const bOff = t * 88;
    const sOff = t * K;
    let maxN = 0;
    let aboveStrong = 0;
    for (let k = K - 1; k >= 0; k--) {
      const bpIdx = (minM - 21) + k;
      const nv = bpNote[bOff + bpIdx];
      const ov = bpOnset[bOff + bpIdx];
      if (nv > maxN) maxN = nv;
      scores[sOff + k] = nv + 0.30 * ov + regPrior[k] - 0.25 * aboveStrong;
      if (nv > 0.45 && nv > aboveStrong) aboveStrong = nv;
    }
    sil[t] = maxN < 0.28 ? 0.40 : 0.08;
  }

  return viterbiDecodeMelody(scores, sil, nFrames, K, minM, 0.22, 0.055, 6, 0.25);
}

// ============================================================================
// Dual-Source Spectral-Flux + Neural-Onset Comb Tempo & Ellis DP Beat Tracker
// ============================================================================

function computeOnsetNovelty(mix22k, instOnset, vocOnset, nFrames) {
  // 1. Multi-band log-magnitude spectral flux from full mix (captures drums/kick/snare/piano attacks!)
  const re = new Float64Array(512);
  const im = new Float64Array(512);
  const hann512 = new Float32Array(512);
  for (let i = 0; i < 512; i++) hann512[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 512);

  const prevMag = new Float64Array(256);
  const specFlux = new Float64Array(nFrames);
  const neuralFlux = new Float64Array(nFrames);

  for (let t = 0; t < nFrames; t++) {
    const start = t * 256;
    for (let i = 0; i < 512; i++) {
      const si = start + i;
      re[i] = si < mix22k.length ? mix22k[si] * hann512[i] : 0;
      im[i] = 0;
    }
    fft512(re, im, false);
    let fl = 0;
    for (let b = 2; b < 220; b++) {
      const mag = Math.log1p(10 * Math.sqrt(re[b] * re[b] + im[b] * im[b]));
      const diff = mag - prevMag[b];
      if (diff > 0) fl += diff;
      prevMag[b] = mag;
    }
    specFlux[t] = fl;

    const off = t * 88;
    let ns = 0;
    for (let k = 0; k < 88; k++) {
      const iv = instOnset[off + k];
      if (iv > 0.12) ns += iv;
      if (vocOnset) {
        const vv = vocOnset[off + k];
        if (vv > 0.16) ns += 0.45 * vv;
      }
    }
    neuralFlux[t] = ns;
  }

  // Local moving-average subtraction + half-wave rectification + z-normalization
  const cleanCurve = (arr) => {
    const out = new Float64Array(nFrames);
    const rad = 8;
    let sum = 0;
    let sq = 0;
    for (let t = 0; t < nFrames; t++) {
      const a = Math.max(0, t - rad);
      const b = Math.min(nFrames, t + rad + 1);
      let mu = 0;
      for (let i = a; i < b; i++) mu += arr[i];
      mu /= (b - a);
      const v = Math.max(0, arr[t] - mu);
      out[t] = v;
      sum += v;
      sq += v * v;
    }
    const mean = sum / Math.max(1, nFrames);
    const std = Math.sqrt(Math.max(0, sq / Math.max(1, nFrames) - mean * mean)) + 1e-8;
    for (let t = 0; t < nFrames; t++) out[t] /= std;
    return out;
  };

  const sf = cleanCurve(specFlux);
  const nf = cleanCurve(neuralFlux);
  const env = new Float64Array(nFrames);
  for (let t = 0; t < nFrames; t++) {
    env[t] = 0.55 * sf[t] + 0.45 * nf[t];
  }
  return env;
}

function trackBeatsAndDownbeats(mix22k, instOnset, vocOnset, harmChroma, nFrames, dt) {
  const env = computeOnsetNovelty(mix22k, instOnset, vocOnset, nFrames);
  const fps = 1 / dt;

  // Mean-centered autocorrelation up to 4x max beat lag
  let envMean = 0;
  for (let i = 0; i < nFrames; i++) envMean += env[i];
  envMean /= Math.max(1, nFrames);
  const z = new Float64Array(nFrames);
  for (let i = 0; i < nFrames; i++) z[i] = env[i] - envMean;

  const maxLagAll = Math.min(nFrames - 1, Math.ceil((60 / 54) * fps * 4) + 2);
  const acf = new Float64Array(maxLagAll + 1);
  for (let lag = 1; lag <= maxLagAll; lag++) {
    let s = 0;
    const lim = nFrames - lag;
    for (let i = 0; i < lim; i++) s += z[i] * z[i + lag];
    acf[lag] = s / Math.max(1, lim);
  }

  // Harmonic comb tempo scoring across 56..158 BPM
  const minLag = Math.max(10, Math.floor((60 / 158) * fps));
  const maxLag = Math.min(Math.floor(maxLagAll / 2), Math.ceil((60 / 56) * fps));
  const comb = new Float64Array(maxLag + 2);
  let bestLag = Math.round((60 / 90) * fps);
  let bestScore = -1e9;

  for (let lag = minLag; lag <= maxLag; lag++) {
    const c1 = acf[lag];
    const c2 = lag * 2 <= maxLagAll ? acf[lag * 2] : 0;
    const c4 = lag * 4 <= maxLagAll ? acf[lag * 4] : 0;
    const cHalf = Math.round(lag / 2) >= 1 ? acf[Math.round(lag / 2)] : 0;
    const bpm = (60 * fps) / lag;
    // Gentle broad pop/classical tempo prior centered at 92 BPM (covers 60..145 BPM cleanly)
    const prior = Math.exp(-0.5 * Math.pow((Math.log2(bpm / 92)) / 0.58, 2));
    const score = (c1 + 0.55 * c2 + 0.30 * c4 + 0.15 * cHalf) * (0.65 + 0.35 * prior);
    comb[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  // Parabolic interpolation for sub-frame BPM accuracy
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = comb[bestLag - 1];
    const y1 = comb[bestLag];
    const y2 = comb[bestLag + 1];
    const denom = 2 * (2 * y1 - y0 - y2);
    if (Math.abs(denom) > 1e-9) {
      const delta = Math.max(-0.5, Math.min(0.5, (y2 - y0) / denom));
      refinedLag = bestLag + delta;
    }
  }

  const exactBpm = (60 * fps) / refinedLag;
  const tempoBpm = Math.max(56, Math.min(160, Math.round(exactBpm)));
  const periodFrames = refinedLag;

  // Test 3/4 vs 4/4 meter periodicity
  const lag3 = Math.round(refinedLag * 3);
  const lag4 = Math.round(refinedLag * 4);
  const c3 = lag3 <= maxLagAll ? acf[lag3] : 0;
  const c4 = lag4 <= maxLagAll ? acf[lag4] : 0;
  const beatsPerBar = c3 > c4 * 1.25 && c3 > 0.05 ? 3 : 4;

  // Ellis (2007) Dynamic Programming Beat Tracker
  const tightness = 120.0;
  const minStep = Math.max(4, Math.round(periodFrames * 0.5));
  const maxStep = Math.min(nFrames - 1, Math.round(periodFrames * 2.0));
  const cumScore = new Float64Array(nFrames);
  const backLink = new Int32Array(nFrames).fill(-1);

  for (let t = 0; t < nFrames; t++) {
    let bestPrev = -1;
    let bestVal = 0;
    const pStart = Math.max(0, t - maxStep);
    const pEnd = t - minStep;
    for (let p = pStart; p <= pEnd; p++) {
      const ratio = (t - p) / periodFrames;
      const pen = -tightness * Math.pow(Math.log(ratio), 2);
      const val = cumScore[p] + pen;
      if (bestPrev < 0 || val > bestVal) {
        bestVal = val;
        bestPrev = p;
      }
    }
    // Smooth local onset envelope (3-frame Gaussian kernel)
    const loc =
      0.5 * env[t] +
      0.25 * (t > 0 ? env[t - 1] : env[t]) +
      0.25 * (t + 1 < nFrames ? env[t + 1] : env[t]);
    cumScore[t] = loc + (bestPrev >= 0 ? bestVal : 0);
    backLink[t] = bestPrev;
  }

  // Backtrack from best ending beat within final 2 beat periods
  let lastBeat = nFrames - 1;
  const tailStart = Math.max(0, nFrames - Math.round(periodFrames * 2));
  for (let t = tailStart; t < nFrames; t++) {
    if (cumScore[t] > cumScore[lastBeat]) lastBeat = t;
  }

  const rawBeatFrames = [];
  let cur = lastBeat;
  while (cur >= 0) {
    rawBeatFrames.push(cur);
    cur = backLink[cur];
  }
  rawBeatFrames.reverse();

  // Extrapolate backward to cover near t = 0 if first beat starts after > 0.75 * period
  while (rawBeatFrames.length > 0 && rawBeatFrames[0] > periodFrames * 0.85) {
    rawBeatFrames.unshift(Math.max(0, Math.round(rawBeatFrames[0] - periodFrames)));
  }

  const beatTimes = rawBeatFrames.map((f) => f * dt);

  // Choose downbeat phase in [0..beatsPerBar-1] maximizing onset accent + harmonic chroma change
  let bestPhase = 0;
  let bestPhaseScore = -1e9;
  for (let ph = 0; ph < beatsPerBar; ph++) {
    let sc = 0;
    let cnt = 0;
    for (let b = ph; b < rawBeatFrames.length; b += beatsPerBar) {
      const bf = rawBeatFrames[b];
      const onsetAccent = env[bf];
      // Harmonic change across beat boundary
      let harmDiff = 0;
      if (b > 0) {
        const pf = rawBeatFrames[b - 1];
        for (let p = 0; p < 12; p++) {
          harmDiff += Math.abs(harmChroma[bf * 12 + p] - harmChroma[pf * 12 + p]);
        }
      }
      sc += onsetAccent + 0.45 * harmDiff;
      cnt++;
    }
    if (cnt > 0 && sc / cnt > bestPhaseScore) {
      bestPhaseScore = sc / cnt;
      bestPhase = ph;
    }
  }

  const alignedBeats = beatTimes.slice(bestPhase);
  // Ensure trailing beat boundary for final bar quantization
  if (alignedBeats.length >= 2) {
    const lastStep = alignedBeats[alignedBeats.length - 1] - alignedBeats[alignedBeats.length - 2];
    alignedBeats.push(alignedBeats[alignedBeats.length - 1] + lastStep);
  }

  return { tempoBpm, exactBpm, beatsPerBar, beatTimes: alignedBeats };
}

function detectKeyFromNeuralChroma(harmChroma, nFrames) {
  const meanC = new Float64Array(12);
  for (let t = 0; t < nFrames; t++) {
    const off = t * 12;
    for (let p = 0; p < 12; p++) meanC[p] += harmChroma[off + p];
  }
  for (let p = 0; p < 12; p++) meanC[p] /= Math.max(1, nFrames);

  const avg = meanC.reduce((a, b) => a + b, 0) / 12;
  const std = Math.sqrt(meanC.reduce((a, b) => a + (b - avg) ** 2, 0) / 12) + 1e-8;
  const normC = Array.from(meanC, (v) => (v - avg) / std);
  const normP = (arr) => {
    const m = arr.reduce((a, b) => a + b, 0) / 12;
    const s = Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / 12) + 1e-8;
    return arr.map((v) => (v - m) / s);
  };
  const majP = normP(TEMPERLEY_MAJOR);
  const minP = normP(TEMPERLEY_MINOR);

  let bestScore = -1e9;
  let bestKey = 'C major';
  let bestPc = 0;
  let bestMinor = false;
  for (let pc = 0; pc < 12; pc++) {
    let sMaj = 0;
    let sMin = 0;
    for (let i = 0; i < 12; i++) {
      const v = normC[(pc + i) % 12];
      sMaj += v * majP[i];
      sMin += v * minP[i];
    }
    if (sMaj > bestScore) { bestScore = sMaj; bestKey = MAJ_KEYS[pc]; bestPc = pc; bestMinor = false; }
    if (sMin > bestScore) { bestScore = sMin; bestKey = MIN_KEYS[pc]; bestPc = pc; bestMinor = true; }
  }
  return { keySignature: bestKey, preferFlats: FLAT_KEYS.has(bestKey), tonicPc: bestPc, isMinor: bestMinor };
}

function decodeChordsNeuralHmm(beatHarm, beatBass, tonicPc, isMinor, preferFlats, beatsPerBar) {
  const nBeats = beatHarm.length;
  const nChords = CHORD_TEMPLATES.length;
  const scaleIvs = isMinor ? [0, 2, 3, 5, 7, 8, 11] : [0, 2, 4, 5, 7, 9, 11];
  const scalePcs = new Set(scaleIvs.map((iv) => (tonicPc + iv) % 12));

  const keyBonus = new Float64Array(nChords);
  CHORD_TEMPLATES.forEach((tpl, idx) => {
    const inScale = tpl.pcs.filter((p) => scalePcs.has(p)).length / tpl.pcs.length;
    if (inScale === 1) keyBonus[idx] = tpl.suffix === '' || tpl.suffix === 'm' ? 0.12 : 0.08;
    else if (scalePcs.has(tpl.root) && tpl.suffix === '7') keyBonus[idx] = 0.05;
    if (tpl.root === tonicPc && ((isMinor && (tpl.suffix === 'm' || tpl.suffix === 'm7')) || (!isMinor && (tpl.suffix === '' || tpl.suffix === 'maj7')))) {
      keyBonus[idx] += 0.04;
    }
  });

  const dp = Array.from({ length: nBeats }, () => new Float64Array(nChords));
  const back = Array.from({ length: nBeats }, () => new Int32Array(nChords));

  for (let t = 0; t < nBeats; t++) {
    const h = beatHarm[t];
    const b = beatBass[t];
    let hNorm = 0;
    let bNorm = 0;
    for (let i = 0; i < 12; i++) {
      hNorm += h[i] * h[i];
      bNorm += b[i] * b[i];
    }
    hNorm = Math.sqrt(hNorm) + 1e-8;
    bNorm = Math.sqrt(bNorm) + 1e-8;

    let bestPrevIdx = 0;
    let bestPrevVal = -1e9;
    if (t > 0) {
      for (let c = 0; c < nChords; c++) {
        if (dp[t - 1][c] > bestPrevVal) { bestPrevVal = dp[t - 1][c]; bestPrevIdx = c; }
      }
    }
    const isBarStart = t % beatsPerBar === 0;
    const isHalf = beatsPerBar === 4 && t % 4 === 2;
    const penalty = isBarStart ? 0.14 : isHalf ? 0.28 : 0.52;

    for (let c = 0; c < nChords; c++) {
      const tpl = CHORD_TEMPLATES[c];
      let em = keyBonus[c];
      for (let i = 0; i < 12; i++) em += tpl.vec[i] * (h[i] / hNorm);
      if (bNorm > 0.04) {
        em += 0.35 * (b[tpl.root] / bNorm);
      }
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
  for (let c = 1; c < nChords; c++) if (dp[nBeats - 1][c] > dp[nBeats - 1][lastBest]) lastBest = c;
  path[nBeats - 1] = lastBest;
  for (let t = nBeats - 2; t >= 0; t--) path[t] = back[t + 1][path[t + 1]];

  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
  return Array.from(path, (cIdx, t) => {
    const tpl = CHORD_TEMPLATES[cIdx];
    let sym = `${names[tpl.root]}${tpl.suffix}`;
    const b = beatBass[t];
    let bMax = 0;
    let bPc = tpl.root;
    for (let i = 0; i < 12; i++) if (b[i] > bMax) { bMax = b[i]; bPc = i; }
    if (bMax > 0.25 && bPc !== tpl.root && tpl.pcs.includes(bPc) && b[bPc] > b[tpl.root] * 1.6) {
      sym = `${sym}/${names[bPc]}`;
    }
    return sym;
  });
}

/**
 * Full Stage 1 Neural Audio-to-Lead-Sheet Transcription from a 16-bit PCM WAV buffer.
 */
export async function transcribeWavNeural(wavBuffer, options = {}) {
  const title = String(options.title || 'Untitled Piece').trim().slice(0, 140) || 'Untitled Piece';
  const artist = String(options.artist || 'Neural Transcription').trim().slice(0, 120);
  const maxBars = Math.max(8, Math.min(240, Number(options.maxBars || 220)));

  const { left, right, sampleRate } = parseWavBuffer(wavBuffer);
  const maxSamples = Math.min(left.length, Math.floor(sampleRate * 365));
  const left44 = resampleLinear(left.subarray(0, maxSamples), sampleRate, 44100);
  const right44 = resampleLinear(right.subarray(0, maxSamples), sampleRate, 44100);

  const mixMono44 = new Float32Array(left44.length);
  for (let i = 0; i < left44.length; i++) mixMono44[i] = 0.5 * (left44[i] + right44[i]);
  const mix22k = resampleLinear(mixMono44, 44100, 22050);

  // 1. MDX-Net Kim_Vocal_2 neural vocal separation
  const { vocMono, instMono } = await separateVocalsMdx(left44, right44);
  let vocSq = 0;
  let mixSq = 0;
  for (let i = 0; i < mixMono44.length; i++) {
    vocSq += vocMono[i] * vocMono[i];
    mixSq += mixMono44[i] * mixMono44[i];
  }
  const vocRatio = Math.sqrt(vocSq / Math.max(1, vocMono.length)) / (Math.sqrt(mixSq / Math.max(1, mixMono44.length)) + 1e-8);
  const isVocalSong = vocRatio > 0.14;

  // 2. Basic Pitch on Instrumental (drum-free neural chroma + bass + skyline)
  const inst22k = isVocalSong ? resampleLinear(instMono, 44100, 22050) : mix22k;
  const instBp = await runBasicPitch(inst22k);

  // 3. Melody extraction: Vocal Fusion (Basic Pitch + FCPE) vs Instrumental Skyline
  let melFrames;
  let melOnsetAct = instBp.onsetAll;
  if (isVocalSong) {
    const voc22k = resampleLinear(vocMono, 44100, 22050);
    const voc16k = resampleLinear(vocMono, 44100, 16000);
    const [vocBp, fcpeOut] = await Promise.all([
      runBasicPitch(voc22k),
      runFcpeMidiSalience(voc16k),
    ]);
    const vocMel = fuseVocalMelody(
      vocBp.noteAll, vocBp.onsetAll, vocBp.nFrames, vocBp.dt,
      fcpeOut.proj, fcpeOut.nFrames, fcpeOut.dt
    );
    const instSky = extractInstrumentalMelody(instBp.noteAll, instBp.onsetAll, instBp.nFrames);

    // Keep pure vocal melody during vocal phrases & normal rests!
    // Only fill in instrumental skyline during long continuous instrumental intros/interludes (>= 3.5s silent)
    melFrames = new Int16Array(instBp.nFrames).fill(-1);
    const minGapFrames = Math.round(3.5 / instBp.dt);
    let t = 0;
    while (t < instBp.nFrames) {
      if (t < vocMel.length && vocMel[t] >= 0) {
        melFrames[t] = vocMel[t];
        t++;
      } else {
        let end = t;
        while (end < instBp.nFrames && (end >= vocMel.length || vocMel[end] < 0)) end++;
        if (end - t >= minGapFrames) {
          // Leave 0.35s breath margin at edges of instrumental bridge
          const padEdge = Math.round(0.35 / instBp.dt);
          for (let k = t + padEdge; k < end - padEdge; k++) {
            const sp = instSky[k];
            if (sp >= 60 && instBp.noteAll[k * 88 + (sp - 21)] > 0.45) {
              melFrames[k] = sp;
            }
          }
        }
        t = end;
      }
    }
    melOnsetAct = vocBp.onsetAll;
  } else {
    melFrames = extractInstrumentalMelody(instBp.noteAll, instBp.onsetAll, instBp.nFrames);
  }

  // 4. Drum-free Neural Piano-Roll Chroma (Harmonic + Bass)
  const harmChroma = new Float64Array(instBp.nFrames * 12);
  const bassChroma = new Float64Array(instBp.nFrames * 12);
  for (let t = 0; t < instBp.nFrames; t++) {
    const nOff = t * 88;
    const cOff = t * 12;
    for (let k = 0; k < 88; k++) {
      const v = instBp.noteAll[nOff + k];
      if (v < 0.03) continue;
      const midi = k + 21;
      const pc = midi % 12;
      if (midi >= 28 && midi <= 55) {
        const w = midi < 48 ? 1.3 : 1.0;
        bassChroma[cOff + pc] += v * w;
      }
      if (midi >= 45 && midi <= 84) harmChroma[cOff + pc] += v;
    }
  }

  // 5. Dual-source Spectral-Flux + Neural-Onset Comb Tempo & Ellis DP Beat/Downbeat Tracking
  const { tempoBpm, beatsPerBar, beatTimes } = trackBeatsAndDownbeats(
    mix22k,
    instBp.onsetAll,
    isVocalSong ? melOnsetAct : null,
    harmChroma,
    instBp.nFrames,
    instBp.dt
  );
  const nBars = Math.max(4, Math.min(maxBars, Math.floor((beatTimes.length - 1) / beatsPerBar)));
  const nBeats = nBars * beatsPerBar;

  const { keySignature, preferFlats, tonicPc, isMinor } = detectKeyFromNeuralChroma(harmChroma, instBp.nFrames);

  // Sync neural chroma directly to DP beat timestamps (zero tempo drift!)
  const beatHarm = [];
  const beatBass = [];
  for (let b = 0; b < nBeats; b++) {
    const t0 = beatTimes[b];
    const t1 = beatTimes[b + 1];
    const f0 = Math.max(0, Math.floor(t0 / instBp.dt));
    const f1 = Math.min(instBp.nFrames, Math.max(f0 + 1, Math.floor(t1 / instBp.dt)));
    const h = new Float64Array(12);
    const ba = new Float64Array(12);
    for (let f = f0; f < f1; f++) {
      const off = f * 12;
      for (let p = 0; p < 12; p++) {
        h[p] += harmChroma[off + p];
        ba[p] += bassChroma[off + p];
      }
    }
    const cnt = Math.max(1, f1 - f0);
    for (let p = 0; p < 12; p++) { h[p] /= cnt; ba[p] /= cnt; }
    beatHarm.push(h);
    beatBass.push(ba);
  }
  const beatChords = decodeChordsNeuralHmm(beatHarm, beatBass, tonicPc, isMinor, preferFlats, beatsPerBar);

  // 6. Per-bar RMS Energy & Form Segmentation
  const barRms = [];
  for (let bar = 0; bar < nBars; bar++) {
    const s0 = Math.max(0, Math.floor(beatTimes[bar * beatsPerBar] * 44100));
    const s1 = Math.min(mixMono44.length, Math.floor(beatTimes[(bar + 1) * beatsPerBar] * 44100));
    let sq = 0;
    for (let i = s0; i < s1; i++) sq += mixMono44[i] * mixMono44[i];
    barRms.push(Math.sqrt(sq / Math.max(1, s1 - s0)));
  }
  const sortedRms = [...barRms].sort((a, b) => a - b);
  const loRms = sortedRms[Math.floor(sortedRms.length * 0.1)] || 0;
  const hiRms = sortedRms[Math.floor(sortedRms.length * 0.95)] || 1;
  const barEnergies = barRms.map((v) => Math.round(Math.max(0.18, Math.min(1.0, (v - loRms) / (hiRms - loRms + 1e-6))) * 100) / 100);

  const block = nBars >= 24 ? 8 : 4;
  const medE = [...barEnergies].sort((a, b) => a - b)[Math.floor(barEnergies.length / 2)] || 0.55;
  const sections = [];
  let chCnt = 0;
  let vCnt = 0;
  for (let s = 0; s < nBars; s += block) {
    const e = Math.min(nBars, s + block);
    const avgE = barEnergies.slice(s, e).reduce((a, b) => a + b, 0) / (e - s);
    const frac = s / nBars;
    let lbl = 'Verse';
    if (s === 0 && avgE < medE * 0.92 && nBars >= 12) lbl = 'Intro';
    else if (e === nBars && avgE < medE * 0.88 && nBars >= 16) lbl = 'Outro';
    else if (avgE >= medE * 1.04) { chCnt++; lbl = chCnt > 1 ? `Chorus ${chCnt}` : 'Chorus'; }
    else if (frac > 0.55 && frac < 0.82 && chCnt >= 1) lbl = 'Bridge';
    else { vCnt++; lbl = vCnt > 1 ? `Verse ${vCnt}` : 'Verse'; }
    for (let k = s; k < e; k++) sections.push(lbl);
  }

  // 7. Beat-Locked Onset-Aware Musical Melody Quantization onto clean 16th-note grid
  const ticksPerBeat = 4;
  const barTicks = beatsPerBar * ticksPerBeat;
  const measures = [];

  for (let barIdx = 0; barIdx < nBars; barIdx++) {
    const bCh = beatChords.slice(barIdx * beatsPerBar, (barIdx + 1) * beatsPerBar);
    const chords = [{ beat: 0, symbol: bCh[0] }];
    if (beatsPerBar >= 3 && bCh[2] && bCh[2] !== bCh[0]) chords.push({ beat: 2, symbol: bCh[2] });

    const slotPitch = new Int16Array(barTicks).fill(-1);
    const slotOnset = new Uint8Array(barTicks);

    for (let bOff = 0; bOff < beatsPerBar; bOff++) {
      const bStart = beatTimes[barIdx * beatsPerBar + bOff];
      const bEnd = beatTimes[barIdx * beatsPerBar + bOff + 1];
      const bSpan = Math.max(0.05, bEnd - bStart);
      for (let sIdx = 0; sIdx < ticksPerBeat; sIdx++) {
        const sub = bOff * ticksPerBeat + sIdx;
        const t0 = bStart + (sIdx / ticksPerBeat) * bSpan;
        const t1 = bStart + ((sIdx + 1) / ticksPerBeat) * bSpan;
        const f0 = Math.max(0, Math.floor(t0 / instBp.dt));
        const f1 = Math.min(instBp.nFrames, Math.max(f0 + 1, Math.floor(t1 / instBp.dt)));

        const counts = new Map();
        let voicedCount = 0;
        for (let f = f0; f < f1; f++) {
          const p = melFrames[f];
          if (p >= 0) {
            voicedCount++;
            counts.set(p, (counts.get(p) || 0) + 1);
          }
        }
        if (voicedCount >= Math.max(1, Math.floor((f1 - f0) * 0.45))) {
          let bestP = -1;
          let bestC = 0;
          for (const [p, c] of counts.entries()) {
            if (c > bestC) { bestC = c; bestP = p; }
          }
          slotPitch[sub] = bestP;
          const bpIdx = bestP - 21;
          if (bpIdx >= 0 && bpIdx < 88) {
            let maxOn = 0;
            for (let f = f0; f < f1; f++) {
              const ov = melOnsetAct[f * 88 + bpIdx];
              const prevOv = f > 0 ? melOnsetAct[(f - 1) * 88 + bpIdx] : 0;
              if (ov > maxOn && ov >= prevOv) maxOn = ov;
            }
            if (maxOn > 0.48) slotOnset[sub] = 1;
          }
        }
      }
    }

    // Bridge isolated 1-tick dropouts inside sustained vowels
    for (let i = 1; i < barTicks - 1; i++) {
      if (slotPitch[i] === -1 && slotPitch[i - 1] >= 0 && slotPitch[i - 1] === slotPitch[i + 1]) {
        slotPitch[i] = slotPitch[i - 1];
      }
    }

    const melody = [];
    let i = 0;
    while (i < barTicks) {
      const p = slotPitch[i];
      if (p < 0) { i++; continue; }
      let j = i + 1;
      while (j < barTicks && slotPitch[j] === p) {
        if (slotOnset[j] === 1 && j - i >= 2) break;
        j++;
      }
      const dur = j - i;
      const hasLeft = i > 0 && slotPitch[i - 1] >= 0;
      const hasRight = j < barTicks && slotPitch[j] >= 0;
      // Preserve real 16th-note pickups/syllables (especially in ballads < 110 BPM), filtering only stray isolated 1-tick specks
      const keepShort =
        (tempoBpm < 110 && (hasLeft || hasRight)) ||
        (i % 2 === 0 && hasRight && Math.abs(slotPitch[j] - p) <= 7);
      if (dur >= 2 || keepShort) {
        melody.push({ start: i, dur, midi: p });
      }
      i = j;
    }

    // Fix isolated 1-note octave-drop glitches (e.g. 77 -> 58 -> 77 becomes 77 -> 70 -> 77)
    for (let k = 1; k < melody.length - 1; k++) {
      const cur = melody[k];
      const prev = melody[k - 1];
      const next = melody[k + 1];
      if (cur.dur <= 2 && prev.midi - cur.midi >= 11 && next.midi - cur.midi >= 11) {
        cur.midi += 12;
      } else if (cur.dur <= 2 && cur.midi - prev.midi >= 11 && cur.midi - next.midi >= 11) {
        cur.midi -= 12;
      }
    }

    // Bridge 1-tick consonant/breath gaps into clean legato notation (e.g. dotted-8th + 16th rest -> quarter)
    for (let k = 0; k < melody.length - 1; k++) {
      const cur = melody[k];
      const next = melody[k + 1];
      const gap = next.start - (cur.start + cur.dur);
      if (gap === 1 && (cur.dur === 3 || cur.dur === 5 || cur.dur === 7 || (cur.dur === 1 && cur.start % 2 === 0))) {
        cur.dur += 1;
      }
    }

    measures.push({
      number: barIdx + 1,
      section: sections[barIdx] || 'Main',
      energy: barEnergies[barIdx] ?? 0.55,
      chords,
      melody,
    });
  }

  // Uniformly lift baritone/bass melodies (< 58 median) by +12 so they sing cleanly above LH piano chords
  const allPitches = [];
  for (const m of measures) for (const n of m.melody) allPitches.push(n.midi);
  if (allPitches.length > 0) {
    allPitches.sort((a, b) => a - b);
    const medP = allPitches[Math.floor(allPitches.length / 2)];
    if (medP < 58) {
      for (const m of measures) for (const n of m.melody) n.midi += 12;
    }
  }

  return {
    leadSheet: {
      title,
      artist,
      keySignature,
      tempoBpm,
      timeSignature: `${beatsPerBar}/4`,
      beatsPerBar,
      ticksPerBeat,
      measures,
    },
    diagnostics: {
      vocalMode: isVocalSong,
      vocalRatio: Math.round(vocRatio * 1000) / 1000,
      beatStartSec: Math.round((beatTimes[0] || 0) * 1000) / 1000,
      engine: isVocalSong ? 'MDX-Net Kim_Vocal_2 + FCPE + Basic Pitch + DP Beat Tracker' : 'Basic Pitch Neural Skyline + Neural Chroma + DP Beat Tracker',
    },
  };
}
