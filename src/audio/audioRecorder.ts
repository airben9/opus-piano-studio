/**
 * Studio-quality browser audio recorder (lossless stereo PCM WAV) supporting:
 * 1. Browser Tab Audio capture (desktop Chrome/Edge — record directly from a YouTube Music / Spotify tab)
 * 2. Raw Microphone capture (phone & desktop — disables voice echo/noise suppression for music fidelity)
 */

export type RecordingSource = 'tab' | 'mic';

export interface RecordingResult {
  file: File;
  durationSec: number;
  hadSignal: boolean;
  peakLevel: number;
}

export interface RecorderCallbacks {
  onLevel?: (rmsLevel: number, peakLevel: number) => void;
  onTick?: (elapsedSec: number) => void;
  onAutoStop?: (result: RecordingResult) => void;
  onError?: (message: string) => void;
}

/** Detect whether this browser supports capturing audio from another browser tab */
export function supportsTabAudioCapture(): boolean {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return false;
  if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') return false;
  // Mobile Safari / Android Chrome either omit getDisplayMedia or cannot capture another tab's audio
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return false;
  return true;
}

export function supportsMicCapture(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

const PCM_WORKLET_CODE = `
class OpusPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0] && input[0].length > 0) {
      const ch0 = new Float32Array(input[0]);
      const ch1 = input.length > 1 && input[1] && input[1].length > 0
        ? new Float32Array(input[1])
        : new Float32Array(input[0]);
      this.port.postMessage([ch0, ch1], [ch0.buffer, ch1.buffer]);
    }
    return true;
  }
}
registerProcessor('opus-pcm-capture', OpusPcmCaptureProcessor);
`;

function concatInt16(chunks: Int16Array[], totalLen: number): Int16Array {
  const out = new Int16Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function floatToInt16Chunk(src: Float32Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const s = src[i] < -1 ? -1 : src[i] > 1 ? 1 : src[i];
    out[i] = Math.round(s * 32767);
  }
  return out;
}

/** Encode stereo Int16 PCM arrays into a standard 16-bit PCM WAV Blob (with gentle dead-air trimming) */
function encodeStereoWav(
  rawL: Int16Array,
  rawR: Int16Array,
  sampleRate: number
): { blob: Blob; durationSec: number; hadSignal: boolean; peakLevel: number } {
  const len = Math.min(rawL.length, rawR.length);
  let peakInt = 0;
  for (let i = 0; i < len; i++) {
    const al = rawL[i] < 0 ? -rawL[i] : rawL[i];
    const ar = rawR[i] < 0 ? -rawR[i] : rawR[i];
    const a = al > ar ? al : ar;
    if (a > peakInt) peakInt = a;
  }

  const peakLevel = peakInt / 32768;
  const hadSignal = peakLevel >= 0.008;

  // Trim leading silence (e.g. time spent switching to YouTube Music tab & pressing Play) while keeping 80ms pre-roll
  let startIdx = 0;
  let endIdx = len;
  if (hadSignal) {
    const leadThresh = Math.max(262, Math.floor(peakInt * 0.03));
    const tailThresh = Math.max(164, Math.floor(peakInt * 0.015));
    while (
      startIdx < len &&
      Math.max(Math.abs(rawL[startIdx]), Math.abs(rawR[startIdx])) < leadThresh
    ) {
      startIdx++;
    }
    startIdx = Math.max(0, startIdx - Math.floor(sampleRate * 0.08));

    while (
      endIdx > startIdx + sampleRate &&
      Math.max(Math.abs(rawL[endIdx - 1]), Math.abs(rawR[endIdx - 1])) < tailThresh
    ) {
      endIdx--;
    }
    endIdx = Math.min(len, endIdx + Math.floor(sampleRate * 0.25));
  }

  const outFrames = Math.max(1, endIdx - startIdx);
  const dataBytes = outFrames * 2 * 2; // stereo 16-bit
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // Stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  // Gentle normalization if recorded softly via microphone (boost up to -1.5 dBFS without clipping)
  const gain = peakLevel > 0.008 && peakLevel < 0.72 ? Math.min(3.5, 0.84 / peakLevel) : 1.0;

  let pos = 44;
  for (let i = startIdx; i < endIdx; i++) {
    const l = Math.max(-32767, Math.min(32767, Math.round(rawL[i] * gain)));
    const r = Math.max(-32767, Math.min(32767, Math.round(rawR[i] * gain)));
    view.setInt16(pos, l, true);
    view.setInt16(pos + 2, r, true);
    pos += 4;
  }

  return {
    blob: new Blob([buf], { type: 'audio/wav' }),
    durationSec: outFrames / sampleRate,
    hadSignal,
    peakLevel,
  };
}

export class StudioAudioRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private workletUrl: string | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private tickTimer: number | null = null;

  private chunksL: Int16Array[] = [];
  private chunksR: Int16Array[] = [];
  private totalSamples = 0;
  private sampleRate = 44100;
  private startedAtMs = 0;
  private maxDurationSec = 360;
  private recording = false;
  private callbacks: RecorderCallbacks = {};

  async start(source: RecordingSource, callbacks: RecorderCallbacks = {}, maxDurationSec = 360): Promise<void> {
    this.cleanup();
    this.callbacks = callbacks;
    this.maxDurationSec = maxDurationSec;
    this.chunksL = [];
    this.chunksR = [];
    this.totalSamples = 0;

    let stream: MediaStream;
    if (source === 'tab') {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('Browser tab audio capture is not supported on this device. Switch to Microphone or upload an audio file.');
      }
      const displayOpts = {
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        preferCurrentTab: false,
        selfBrowserSurface: 'exclude',
        systemAudio: 'include',
      } as DisplayMediaStreamOptions;

      stream = await navigator.mediaDevices.getDisplayMedia(displayOpts);
      if (stream.getAudioTracks().length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error(
          'No tab audio was shared. In the browser picker, select your YouTube Music / Spotify tab and make sure "Also share tab audio" is checked.'
        );
      }
    } else {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone recording is not available in this browser.');
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
        },
      });
    }

    this.stream = stream;

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.ctx = ctx;
    this.sampleRate = ctx.sampleRate || 44100;

    // Build an audio-only MediaStream for WebAudio source so the unused video track doesn't interfere
    const audioOnlyStream = new MediaStream(stream.getAudioTracks());
    const srcNode = ctx.createMediaStreamSource(audioOnlyStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.72;
    this.analyser = analyser;

    // Silent sink keeps the audio processing graph active without playing feedback echo
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    srcNode.connect(analyser);

    let usedWorklet = false;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const blob = new Blob([PCM_WORKLET_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        this.workletUrl = url;
        await ctx.audioWorklet.addModule(url);
        const worklet = new AudioWorkletNode(ctx, 'opus-pcm-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
        });
        worklet.port.onmessage = (evt) => {
          if (!this.recording) return;
          const [l, r] = evt.data as [Float32Array, Float32Array];
          this.chunksL.push(floatToInt16Chunk(l));
          this.chunksR.push(floatToInt16Chunk(r));
          this.totalSamples += l.length;
        };
        srcNode.connect(worklet);
        worklet.connect(silentGain);
        silentGain.connect(ctx.destination);
        this.workletNode = worklet;
        usedWorklet = true;
      } catch {
        usedWorklet = false;
      }
    }

    if (!usedWorklet) {
      const processor = ctx.createScriptProcessor(4096, 2, 2);
      processor.onaudioprocess = (e) => {
        if (!this.recording) return;
        const inL = e.inputBuffer.getChannelData(0);
        const inR = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : inL;
        this.chunksL.push(floatToInt16Chunk(inL));
        this.chunksR.push(floatToInt16Chunk(inR));
        this.totalSamples += inL.length;
      };
      srcNode.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.scriptNode = processor;
    }

    this.recording = true;
    this.startedAtMs = performance.now();

    // Auto-finish if user stops sharing the browser tab from Chrome's floating toolbar
    const primaryTrack = stream.getAudioTracks()[0];
    if (primaryTrack) {
      primaryTrack.onended = () => {
        if (this.recording) {
          const result = this.stop();
          if (result) this.callbacks.onAutoStop?.(result);
        }
      };
    }

    // Live audio level meter (~30-60fps)
    const timeBuf = new Float32Array(analyser.fftSize);
    const pollLevel = () => {
      if (!this.recording || !this.analyser) return;
      this.analyser.getFloatTimeDomainData(timeBuf);
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < timeBuf.length; i++) {
        const v = Math.abs(timeBuf[i]);
        sumSq += v * v;
        if (v > peak) peak = v;
      }
      const rms = Math.sqrt(sumSq / timeBuf.length);
      this.callbacks.onLevel?.(rms, peak);
      this.rafId = window.requestAnimationFrame(pollLevel);
    };
    this.rafId = window.requestAnimationFrame(pollLevel);

    // Timer + max duration guard (up to 6:00)
    this.tickTimer = window.setInterval(() => {
      if (!this.recording) return;
      const elapsed = (performance.now() - this.startedAtMs) / 1000;
      this.callbacks.onTick?.(elapsed);
      if (elapsed >= this.maxDurationSec) {
        const result = this.stop();
        if (result) this.callbacks.onAutoStop?.(result);
      }
    }, 200);
  }

  stop(): RecordingResult | null {
    if (!this.recording) return null;
    this.recording = false;

    const sr = this.sampleRate;
    const rawL = concatInt16(this.chunksL, this.totalSamples);
    const rawR = concatInt16(this.chunksR, this.totalSamples);

    this.cleanup();

    if (rawL.length < sr * 0.5) {
      return null;
    }

    const { blob, durationSec, hadSignal, peakLevel } = encodeStereoWav(rawL, rawR, sr);
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    const file = new File([blob], `recorded_song_${stamp}.wav`, { type: 'audio/wav' });
    return { file, durationSec, hadSignal, peakLevel };
  }

  cancel(): void {
    this.recording = false;
    this.cleanup();
  }

  private cleanup(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      try {
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      this.scriptNode.onaudioprocess = null;
      try {
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode = null;
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.analyser = null;
    this.chunksL = [];
    this.chunksR = [];
    this.totalSamples = 0;
  }
}
