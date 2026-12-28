import React, { useEffect, useRef, useState } from 'react';
import { Mic, MonitorSpeaker, Music2, RotateCcw, Square, Upload, X } from 'lucide-react';
import {
  StudioAudioRecorder,
  supportsTabAudioCapture,
  type RecordingResult,
  type RecordingSource,
} from '../audio/audioRecorder';
import type { LeadSheet } from '../types';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  demos: LeadSheet[];
  isTranscribing: boolean;
  transcribeStatus: string;
  errorMessage: string | null;
  onUploadAudio: (file: File, title: string, artist: string) => Promise<void>;
  onSelectDemo: (demo: LeadSheet) => void;
}

const MAX_RECORD_SEC = 360;
const VU_BAR_COUNT = 16;

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  onClose,
  demos,
  isTranscribing,
  transcribeStatus,
  errorMessage,
  onUploadAudio,
  onSelectDemo,
}) => {
  const canCaptureTab = supportsTabAudioCapture();

  const [tab, setTab] = useState<'upload' | 'record' | 'demos'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Studio Recorder state
  const recorderRef = useRef<StudioAudioRecorder | null>(null);
  const [recordSource, setRecordSource] = useState<RecordingSource>(canCaptureTab ? 'tab' : 'mic');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveLevel, setLiveLevel] = useState(0);
  const [seenSignal, setSeenSignal] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [recordedResult, setRecordedResult] = useState<RecordingResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Stop any active capture if modal closes or unmounts
  useEffect(() => {
    if (!open && isRecording) {
      recorderRef.current?.cancel();
      setIsRecording(false);
      setLiveLevel(0);
    }
  }, [open, isRecording]);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
    };
  }, []);

  // Manage object URL lifecycle for recorded WAV preview
  useEffect(() => {
    if (!recordedResult) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(recordedResult.file);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [recordedResult]);

  if (!open) return null;

  const handleClose = () => {
    if (isTranscribing) return;
    if (isRecording) {
      recorderRef.current?.cancel();
      setIsRecording(false);
      setLiveLevel(0);
    }
    onClose();
  };

  const handleSwitchTab = (nextTab: 'upload' | 'record' | 'demos') => {
    if (isRecording) {
      recorderRef.current?.cancel();
      setIsRecording(false);
      setLiveLevel(0);
    }
    setRecordError(null);
    setTab(nextTab);
  };

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
    if (!title) {
      setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    }
  };

  const finalizeRecording = (result: RecordingResult | null) => {
    setIsRecording(false);
    setLiveLevel(0);
    if (!result) {
      setRecordError('Recording was too short. Please capture at least a few seconds of music.');
      return;
    }
    setRecordedResult(result);
    if (!result.hadSignal) {
      setRecordError(
        recordSource === 'tab'
          ? 'No audio signal was detected. Make sure the song was playing and "Share tab audio" was enabled.'
          : 'No audio signal was detected from your microphone. Check mic permission and volume.'
      );
    }
  };

  const handleStartRecording = async () => {
    setRecordError(null);
    setRecordedResult(null);
    setElapsedSec(0);
    setLiveLevel(0);
    setSeenSignal(false);

    if (!recorderRef.current) {
      recorderRef.current = new StudioAudioRecorder();
    }

    try {
      await recorderRef.current.start(
        recordSource,
        {
          onLevel: (rms, peak) => {
            // Map RMS perceptually to 0..1 for smooth VU meter
            const normalized = Math.min(1, Math.pow(rms * 5.5, 0.72));
            setLiveLevel(normalized);
            if (peak >= 0.012) setSeenSignal(true);
          },
          onTick: (sec) => setElapsedSec(sec),
          onAutoStop: (res) => finalizeRecording(res),
        },
        MAX_RECORD_SEC
      );
      setIsRecording(true);
    } catch (err) {
      setIsRecording(false);
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setRecordError(
          recordSource === 'tab'
            ? 'Tab sharing was cancelled or blocked. Click Start Recording and select a tab with audio enabled.'
            : 'Microphone access was denied. Please allow microphone permission in your browser settings.'
        );
      } else {
        setRecordError(err instanceof Error ? err.message : 'Could not start audio recording.');
      }
    }
  };

  const handleStopRecording = () => {
    const res = recorderRef.current?.stop() ?? null;
    finalizeRecording(res);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tab === 'upload' && selectedFile) {
      await onUploadAudio(selectedFile, title, artist);
    } else if (tab === 'record' && recordedResult && recordedResult.hadSignal) {
      const cleanTitle = title.trim() || 'Recorded Song';
      await onUploadAudio(recordedResult.file, cleanTitle, artist);
    }
  };

  const activeError = errorMessage || recordError;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Import song for piano arrangement">
      <div className="modal-sheet">
        <div className="modal-header">
          <div>
            <h2 className="serif-heading">New Piano Arrangement</h2>
            <p className="muted-caption">
              Upload an audio file or record directly from a browser tab or microphone — Opus extracts the main melody, harmony, and form.
            </p>
          </div>
          <button className="btn-icon-ghost" onClick={handleClose} disabled={isTranscribing}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            id="import-tab-upload"
            className={tab === 'upload' ? 'active' : ''}
            onClick={() => handleSwitchTab('upload')}
          >
            <Upload size={14} />
            <span className="label-desktop">Audio File (MP3/WAV)</span>
            <span className="label-mobile">Audio File</span>
          </button>
          <button
            id="import-tab-record"
            className={tab === 'record' ? 'active' : ''}
            onClick={() => handleSwitchTab('record')}
          >
            <Mic size={14} />
            <span className="label-desktop">Record Audio</span>
            <span className="label-mobile">Record</span>
          </button>
          <button
            id="import-tab-demos"
            className={tab === 'demos' ? 'active' : ''}
            onClick={() => handleSwitchTab('demos')}
          >
            <Music2 size={14} />
            <span className="label-desktop">Studio Sketches</span>
            <span className="label-mobile">Sketches</span>
          </button>
        </div>

        {activeError && (
          <div className="alert-banner error" role="alert">
            {activeError}
          </div>
        )}

        {tab === 'demos' ? (
          <div className="demo-grid">
            {demos.map((demo) => (
              <button
                key={demo.id || demo.title}
                className="demo-card"
                onClick={() => {
                  onSelectDemo(demo);
                  onClose();
                }}
              >
                <strong>{demo.title}</strong>
                <span>{demo.artist}</span>
                <small>
                  {demo.keySignature} · {demo.timeSignature} · {demo.tempoBpm} BPM · {demo.measures.length} bars
                </small>
              </button>
            ))}
          </div>
        ) : tab === 'record' ? (
          <form className="import-form" onSubmit={handleSubmit}>
            {/* Capture Source Picker */}
            <div className="record-source-grid">
              <button
                type="button"
                id="record-source-tab"
                className={`record-source-card ${recordSource === 'tab' ? 'selected' : ''}`}
                disabled={!canCaptureTab || isRecording || isTranscribing}
                onClick={() => {
                  setRecordSource('tab');
                  setRecordError(null);
                }}
              >
                <MonitorSpeaker size={18} className="gold-icon" />
                <div>
                  <strong>Browser Tab Audio</strong>
                  <span>
                    {canCaptureTab
                      ? 'Lossless stereo from YouTube Music or Spotify tab'
                      : 'Desktop Chrome / Edge only'}
                  </span>
                </div>
              </button>

              <button
                type="button"
                id="record-source-mic"
                className={`record-source-card ${recordSource === 'mic' ? 'selected' : ''}`}
                disabled={isRecording || isTranscribing}
                onClick={() => {
                  setRecordSource('mic');
                  setRecordError(null);
                }}
              >
                <Mic size={18} className="gold-icon" />
                <div>
                  <strong>Microphone</strong>
                  <span>Raw music capture from speakers or live instrument</span>
                </div>
              </button>
            </div>

            {/* Recording Deck */}
            <div className={`record-deck ${isRecording ? 'live' : ''}`}>
              {isRecording ? (
                <>
                  <div className="record-status-row">
                    <span className="rec-dot-badge">
                      <i className="rec-dot" /> REC
                    </span>
                    <span className="record-timer">
                      {formatTimer(elapsedSec)} / {formatTimer(MAX_RECORD_SEC)}
                    </span>
                  </div>

                  <div className="vu-meter" aria-hidden="true">
                    {Array.from({ length: VU_BAR_COUNT }).map((_, idx) => {
                      const threshold = (idx + 1) / VU_BAR_COUNT;
                      const lit = liveLevel >= threshold * 0.88;
                      const tone = idx >= 13 ? 'hot' : idx >= 9 ? 'warm' : 'ok';
                      return <span key={idx} className={`vu-bar ${lit ? `lit ${tone}` : ''}`} />;
                    })}
                  </div>

                  <p className="muted-caption record-hint">
                    {seenSignal
                      ? 'Audio signal detected — click Stop Recording when finished.'
                      : elapsedSec >= 3.5
                        ? recordSource === 'tab'
                          ? 'Waiting for audio… press Play on your YouTube Music / Spotify tab (and confirm "Share tab audio" is on).'
                          : 'Waiting for audio… play your music near the microphone.'
                        : recordSource === 'tab'
                          ? 'Switch to your YouTube Music / Spotify tab and press Play — leading silence is trimmed automatically.'
                          : 'Play your song now — leading silence is trimmed automatically.'}
                  </p>

                  <button
                    id="btn-stop-record"
                    type="button"
                    className="btn-record-stop"
                    onClick={handleStopRecording}
                  >
                    <Square size={14} /> Stop Recording
                  </button>
                </>
              ) : recordedResult ? (
                <>
                  <div className="record-status-row">
                    <strong className="record-ready-label">
                      Captured{' '}
                      {recordedResult.durationSec >= 60
                        ? formatTimer(recordedResult.durationSec)
                        : `${recordedResult.durationSec.toFixed(1)}s`}{' '}
                      stereo studio WAV
                    </strong>
                    <button
                      type="button"
                      className="btn-link-accent"
                      disabled={isTranscribing}
                      onClick={() => {
                        setRecordedResult(null);
                        setRecordError(null);
                      }}
                    >
                      <RotateCcw size={13} /> Record Again
                    </button>
                  </div>

                  {previewUrl && (
                    <audio className="record-audio-preview" controls src={previewUrl} />
                  )}
                </>
              ) : (
                <>
                  <button
                    id="btn-start-record"
                    type="button"
                    className="btn-record-start"
                    disabled={isTranscribing}
                    onClick={() => void handleStartRecording()}
                  >
                    {recordSource === 'tab' ? <MonitorSpeaker size={16} /> : <Mic size={16} />}
                    <span>
                      {recordSource === 'tab' ? 'Select Tab & Start Recording' : 'Start Microphone Recording'}
                    </span>
                  </button>
                  <p className="muted-caption record-hint">
                    {recordSource === 'tab'
                      ? 'Pick your YouTube Music or Spotify tab, check "Also share tab audio", then press Play (up to 6:00 full song; silence is trimmed automatically).'
                      : 'Voice noise-cancellation is disabled automatically for clean musical capture (up to 6:00 full song).'}
                  </p>
                </>
              )}
            </div>

            <div className="form-two-col">
              <label className="form-field">
                <span>Piece Title (optional)</span>
                <input
                  type="text"
                  maxLength={140}
                  placeholder="e.g. Suteki Da Ne"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="form-field">
                <span>Original Artist (optional)</span>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="Optional"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                />
              </label>
            </div>

            <button
              id="btn-start-transcribe-record"
              type="submit"
              className="btn-gold-export full-width"
              disabled={isTranscribing || isRecording || !recordedResult || !recordedResult.hadSignal}
            >
              {isTranscribing
                ? transcribeStatus || 'Processing…'
                : 'Transcribe & Arrange'}
            </button>
          </form>
        ) : (
          <form className="import-form" onSubmit={handleSubmit}>
            <div
              className="dropzone"
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFilePick(e.dataTransfer.files?.[0] || null);
              }}
            >
              <input
                ref={fileRef}
                type="file"
                accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg"
                hidden
                onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
              />
              <Upload size={22} className="gold-icon" />
              {selectedFile ? (
                <>
                  <strong>{selectedFile.name}</strong>
                  <span>{(selectedFile.size / (1024 * 1024)).toFixed(1)} MB · Tap to change</span>
                </>
              ) : (
                <>
                  <strong>Choose or drop MP3, WAV, M4A, or FLAC</strong>
                  <span>Up to 6:00 full song — isolates lead melody, chords, key &amp; form cleanly</span>
                </>
              )}
            </div>

            <div className="form-two-col">
              <label className="form-field">
                <span>Piece Title (optional)</span>
                <input
                  type="text"
                  maxLength={140}
                  placeholder="Auto-detected from filename"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="form-field">
                <span>Original Artist (optional)</span>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="Optional"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                />
              </label>
            </div>

            <button
              id="btn-start-transcribe"
              type="submit"
              className="btn-gold-export full-width"
              disabled={isTranscribing || !selectedFile}
            >
              {isTranscribing
                ? transcribeStatus || 'Processing…'
                : 'Transcribe & Arrange'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
