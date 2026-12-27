"""
Stage 1: High-Accuracy Audio-to-Lead-Sheet MIR Extraction Engine.
Extracts beat-quantized main melody, rich HMM-decoded chords + slash bass,
key signature, meter (4/4 or 3/4), tempo, song structure, and dynamic energy curve.
"""

from __future__ import annotations
import json
import math
import os
import re
import subprocess
import tempfile
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

import librosa
import numpy as np

from music_theory import KEY_DATABASE, get_key_meta, get_scale_pcs, pc_name

# Temperley major/minor pitch-class profiles (stronger classical + pop accuracy than raw KS)
TEMPERLEY_MAJOR = np.array([5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0])
TEMPERLEY_MINOR = np.array([5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0])

CHORD_TEMPLATES_SPEC: List[Tuple[str, List[int], float]] = [
    ("",      [0, 4, 7],      1.00),
    ("m",     [0, 3, 7],      1.00),
    ("7",     [0, 4, 7, 10],  0.96),
    ("maj7",  [0, 4, 7, 11],  0.95),
    ("m7",    [0, 3, 7, 10],  0.96),
    ("sus4",  [0, 5, 7],      0.90),
    ("add9",  [0, 4, 7, 2],   0.92),
    ("dim",   [0, 3, 6],      0.88),
    ("aug",   [0, 4, 8],      0.84),
]


def _build_chord_templates() -> Tuple[List[Tuple[int, str, List[int]]], np.ndarray]:
    """Build 108 normalized chord pitch-class templates (12 roots x 9 qualities)."""
    meta: List[Tuple[int, str, List[int]]] = []
    vecs = []
    for root in range(12):
        for suffix, ivs, prior in CHORD_TEMPLATES_SPEC:
            v = np.zeros(12, dtype=np.float64)
            for idx, iv in enumerate(ivs):
                weight = 1.0 if idx == 0 else (0.85 if idx in (1, 2) else 0.65)
                v[(root + iv) % 12] = weight
            v /= np.linalg.norm(v) + 1e-8
            vecs.append(v * prior)
            meta.append((root, suffix, [(root + iv) % 12 for iv in ivs]))
    return meta, np.vstack(vecs)


CHORD_META, CHORD_MATRIX = _build_chord_templates()


def resolve_spotify_metadata(url: str) -> Dict[str, str]:
    """Resolve Spotify track title & artist via public Spotify oEmbed endpoint."""
    oembed_url = f"https://open.spotify.com/oembed?url={urllib.parse.quote(url, safe='')}"
    req = urllib.request.Request(oembed_url, headers={"User-Agent": "OpusPianoStudio/1.0"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    raw_title = data.get("title", "Spotify Track")
    # oEmbed title often looks like "Song Name - song and lyrics by Artist" or just "Song Name"
    title = raw_title
    artist = data.get("author_name", "")
    m = re.match(r"^(.*?)\s*-\s*song(?:\s+and\s+lyrics)?\s+by\s+(.*)$", raw_title, re.I)
    if m:
        title, artist = m.group(1).strip(), m.group(2).strip()
    return {
        "title": title or "Untitled Track",
        "artist": artist or "Unknown Artist",
        "thumbnail": data.get("thumbnail_url", ""),
    }


def download_audio_from_url(url: str, source_type: str, work_dir: str) -> Tuple[str, str, str]:
    """
    Download audio via yt-dlp for YouTube URLs or Spotify metadata-matched search.
    Returns (wav_path, title, artist).
    """
    title = "Untitled Song"
    artist = "Unknown Artist"
    target = url.strip()

    if source_type == "spotify":
        meta = resolve_spotify_metadata(target)
        title = meta["title"]
        artist = meta["artist"]
        query = f"{title} {artist} official audio" if artist != "Unknown Artist" else f"{title} audio"
        target = f"ytsearch1:{query}"

    out_template = os.path.join(work_dir, "downloaded.%(ext)s")
    cmd = [
        "yt-dlp",
        "--no-playlist",
        "--max-filesize", "35M",
        "--extract-audio",
        "--audio-format", "wav",
        "--audio-quality", "0",
        "--print-json",
        "-o", out_template,
        target,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        if source_type == "spotify":
            raise RuntimeError(
                f"Resolved Spotify track '{title}' by {artist}, but automatic stream fetch was blocked. "
                f"Please upload an MP3/WAV file of this track to transcribe it."
            )
        raise RuntimeError(
            f"Could not fetch audio from YouTube (cloud IP rate-limit or unavailable video). "
            f"Please upload an MP3/WAV file directly. Details: {err[:180]}"
        )

    # Parse metadata from yt-dlp JSON if YouTube
    if source_type == "youtube" and proc.stdout.strip():
        try:
            info = json.loads(proc.stdout.strip().splitlines()[-1])
            title = info.get("track") or info.get("title") or title
            artist = info.get("artist") or info.get("uploader") or artist
        except Exception:
            pass

    wav_path = os.path.join(work_dir, "downloaded.wav")
    if not os.path.exists(wav_path):
        # Find whatever audio file was written and convert with ffmpeg
        candidates = [
            os.path.join(work_dir, f)
            for f in os.listdir(work_dir)
            if f.startswith("downloaded.")
        ]
        if not candidates:
            raise RuntimeError("Audio download completed but no audio file was produced.")
        wav_path = convert_to_wav(candidates[0], os.path.join(work_dir, "normalized.wav"))

    return wav_path, title[:160], artist[:120]


def convert_to_wav(input_path: str, output_path: str, max_duration_sec: int = 240) -> str:
    """Convert any audio format (mp3/m4a/flac/ogg/wav) to stereo 22050Hz WAV capped at max_duration_sec."""
    cmd = [
        "ffmpeg", "-y", "-i", input_path,
        "-t", str(max_duration_sec),
        "-ar", "22050", "-ac", "2",
        "-f", "wav", output_path,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg audio decoding failed: {(proc.stderr or '')[:200]}")
    return output_path


def _isolate_foreground_and_harmony(y_stereo: np.ndarray, sr: int) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Separate harmonic bed, center-focused lead foreground (vocals/melody), and low bass band.
    Returns (y_harmonic, y_lead_foreground, y_bass).
    """
    if y_stereo.ndim == 2 and y_stereo.shape[0] == 2:
        left, right = y_stereo[0], y_stereo[1]
        y_mono = 0.5 * (left + right)
        y_side = 0.5 * (left - right)
    else:
        y_mono = y_stereo.flatten()
        y_side = np.zeros_like(y_mono)

    # Remove drums/percussion cleanly using high-margin HPSS
    y_harm, _ = librosa.effects.hpss(y_mono, margin=(1.2, 3.0))

    # Spectral center-channel foreground isolation for vocals/lead instrument
    n_fft = 2048
    hop = 512
    S_harm = librosa.stft(y_harm, n_fft=n_fft, hop_length=hop)
    S_side = librosa.stft(y_side, n_fft=n_fft, hop_length=hop)
    mag_h = np.abs(S_harm)
    mag_s = np.abs(S_side)

    # Wiener-style center mask emphasizing vocals/lead melody (220Hz - 2400Hz)
    center_mask = (mag_h ** 2) / (mag_h ** 2 + 0.75 * (mag_s ** 2) + 1e-8)
    freqs = librosa.fft_frequencies(sr=sr, n_fft=n_fft)
    band_weight = np.ones_like(freqs)
    band_weight[freqs < 175.0] = 0.12
    band_weight[freqs > 3200.0] = 0.25
    S_lead = S_harm * center_mask * band_weight[:, None]
    y_lead = librosa.istft(S_lead, hop_length=hop, length=len(y_harm))

    # Low bass band (35Hz - 230Hz) for root & slash-bass detection
    bass_weight = np.zeros_like(freqs)
    bass_weight[(freqs >= 35.0) & (freqs <= 230.0)] = 1.0
    bass_weight[(freqs > 230.0) & (freqs <= 320.0)] = 0.4
    S_bass = S_harm * bass_weight[:, None]
    y_bass = librosa.istft(S_bass, hop_length=hop, length=len(y_harm))

    return y_harm, y_lead, y_bass


def _detect_key(chroma_mean: np.ndarray) -> str:
    """Estimate global key using Temperley major/minor correlation."""
    best_key = "C major"
    best_score = -1e9
    maj_norm = (TEMPERLEY_MAJOR - TEMPERLEY_MAJOR.mean()) / (TEMPERLEY_MAJOR.std() + 1e-8)
    min_norm = (TEMPERLEY_MINOR - TEMPERLEY_MINOR.mean()) / (TEMPERLEY_MINOR.std() + 1e-8)
    c_norm = (chroma_mean - chroma_mean.mean()) / (chroma_mean.std() + 1e-8)

    maj_names = ["C major", "Db major", "D major", "Eb major", "E major", "F major",
                 "F# major", "G major", "Ab major", "A major", "Bb major", "B major"]
    min_names = ["C minor", "C# minor", "D minor", "Eb minor", "E minor", "F minor",
                 "F# minor", "G minor", "G# minor", "A minor", "Bb minor", "B minor"]

    for pc in range(12):
        rot_c = np.roll(c_norm, -pc)
        s_maj = float(np.dot(rot_c, maj_norm))
        s_min = float(np.dot(rot_c, min_norm))
        if s_maj > best_score:
            best_score = s_maj
            best_key = maj_names[pc]
        if s_min > best_score:
            best_score = s_min
            best_key = min_names[pc]
    return best_key


def _infer_meter_and_downbeat(
    beat_times: np.ndarray,
    onset_env: np.ndarray,
    chroma_beats: np.ndarray,
    sr: int,
    hop: int,
) -> Tuple[int, int]:
    """Infer 4/4 vs 3/4 time signature and downbeat offset from harmonic change & accent periodicity."""
    n_beats = len(beat_times)
    if n_beats < 12:
        return 4, 0

    beat_frames = librosa.time_to_frames(beat_times, sr=sr, hop_length=hop)
    beat_frames = np.clip(beat_frames, 0, len(onset_env) - 1)
    beat_strength = onset_env[beat_frames]

    # Harmonic change novelty between consecutive beats
    h_diff = np.zeros(n_beats)
    for i in range(1, n_beats):
        h_diff[i] = float(np.linalg.norm(chroma_beats[:, i] - chroma_beats[:, i - 1]))
    combined = 0.55 * (beat_strength / (beat_strength.max() + 1e-8)) + 0.45 * (h_diff / (h_diff.max() + 1e-8))

    def score_meter(m: int) -> Tuple[float, int]:
        phase_scores = [float(np.mean(combined[p::m])) for p in range(m)]
        best_p = int(np.argmax(phase_scores))
        contrast = phase_scores[best_p] - float(np.mean(phase_scores))
        return contrast, best_p

    c4, p4 = score_meter(4)
    c3, p3 = score_meter(3)
    # Slight prior toward 4/4 unless 3/4 clearly dominates (waltzes)
    if c3 > c4 * 1.18 and c3 > 0.035:
        return 3, p3
    return 4, p4


def _decode_chords_viterbi(
    chroma_beats: np.ndarray,
    bass_beats: np.ndarray,
    key_sig: str,
    beats_per_bar: int,
) -> List[str]:
    """HMM Viterbi decoding of beat-level chords with diatonic key prior and slash-bass inversion detection."""
    n_beats = chroma_beats.shape[1]
    n_chords = len(CHORD_META)
    _, prefer_flats, _, _, tonic_pc, is_minor = get_key_meta(key_sig)
    scale_pcs = set(get_scale_pcs(key_sig, harmonic=is_minor))

    # Diatonic prior vector
    key_bonus = np.zeros(n_chords, dtype=np.float64)
    for idx, (root, suffix, pcs) in enumerate(CHORD_META):
        in_scale = sum(1 for p in pcs if p in scale_pcs) / len(pcs)
        if in_scale == 1.0:
            key_bonus[idx] = 0.11 if suffix in ("", "m") else 0.08
        elif root in scale_pcs and suffix == "7":
            key_bonus[idx] = 0.04  # secondary dominant
        if root == tonic_pc and ((is_minor and suffix in ("m", "m7")) or (not is_minor and suffix in ("", "maj7"))):
            key_bonus[idx] += 0.04

    # Emission score per beat
    norms = np.linalg.norm(chroma_beats, axis=0, keepdims=True) + 1e-8
    c_unit = chroma_beats / norms
    emissions = (CHORD_MATRIX @ c_unit) + key_bonus[:, None]  # (n_chords, n_beats)

    # Viterbi decoding with bar-aware transition penalty
    dp = np.zeros((n_chords, n_beats), dtype=np.float64)
    back = np.zeros((n_chords, n_beats), dtype=np.int32)
    dp[:, 0] = emissions[:, 0]

    for t in range(1, n_beats):
        # Changing chords on beat 1 (bar boundary) is cheap; mid-bar changes cost more
        is_bar_start = (t % beats_per_bar == 0)
        is_half_bar = (beats_per_bar == 4 and t % 4 == 2)
        change_penalty = 0.18 if is_bar_start else (0.34 if is_half_bar else 0.55)

        prev = dp[:, t - 1]
        best_prev_idx = int(np.argmax(prev))
        best_prev_val = prev[best_prev_idx]

        # Either stay in same chord (cost 0) or jump from best previous chord (cost change_penalty)
        stay_scores = prev
        switch_scores = best_prev_val - change_penalty
        use_stay = stay_scores >= switch_scores
        dp[:, t] = emissions[:, t] + np.where(use_stay, stay_scores, switch_scores)
        back[:, t] = np.where(use_stay, np.arange(n_chords), best_prev_idx)

    path = np.zeros(n_beats, dtype=np.int32)
    path[-1] = int(np.argmax(dp[:, -1]))
    for t in range(n_beats - 2, -1, -1):
        path[t] = back[path[t + 1], t + 1]

    # Format chord symbols with clean slash-bass detection
    symbols: List[str] = []
    for t in range(n_beats):
        root, suffix, pcs = CHORD_META[int(path[t])]
        sym = f"{pc_name(root, prefer_flats)}{suffix}"
        # Check if bass strongly plays a non-root chord tone (inversion)
        b_col = bass_beats[:, t]
        if np.max(b_col) > 0.25:
            b_pc = int(np.argmax(b_col))
            if b_pc != root and b_pc in pcs and b_col[b_pc] > b_col[root] * 1.45:
                sym = f"{sym}/{pc_name(b_pc, prefer_flats)}"
        symbols.append(sym)

    return symbols


def _extract_quantized_melody(
    y_lead: np.ndarray,
    sr: int,
    beat_times: np.ndarray,
    beats_per_bar: int,
    key_sig: str,
) -> List[List[Dict[str, Any]]]:
    """
    Extract clean, phrase-segmented, octave-stabilized melody notes per bar
    on an integer 16th-note grid (ticks_per_beat = 4).
    """
    hop = 512
    f0, voiced_flag, voiced_prob = librosa.pyin(
        y_lead,
        fmin=librosa.note_to_hz("C3"),
        fmax=librosa.note_to_hz("C6"),
        sr=sr,
        frame_length=2048,
        hop_length=hop,
    )
    frame_times = librosa.frames_to_time(np.arange(len(f0)), sr=sr, hop_length=hop)

    # Convert to MIDI pitches with voiced-probability gating
    midi_frames = np.full(len(f0), np.nan)
    valid = (~np.isnan(f0)) & (voiced_prob > 0.25)
    midi_frames[valid] = librosa.hz_to_midi(f0[valid])

    # Stabilize octave jumps against global voiced median
    voiced_vals = midi_frames[~np.isnan(midi_frames)]
    if len(voiced_vals) > 0:
        med_pitch = float(np.median(voiced_vals))
        # Clamp melodic register into comfortable singing/RH piano range (C4-A5 ideally)
        target_shift = 0
        if med_pitch < 58:
            target_shift = 12
        elif med_pitch > 80:
            target_shift = -12
        midi_frames = midi_frames + target_shift
        med_pitch += target_shift

        # Remove isolated 1-octave tracking glitches
        for i in range(len(midi_frames)):
            if not np.isnan(midi_frames[i]):
                if midi_frames[i] - med_pitch > 14:
                    midi_frames[i] -= 12
                elif med_pitch - midi_frames[i] > 14:
                    midi_frames[i] += 12

    scale_pcs = set(get_scale_pcs(key_sig, harmonic=True))
    n_bars = len(beat_times) // beats_per_bar
    ticks_per_beat = 4
    bar_ticks = beats_per_bar * ticks_per_beat

    # Estimate beat duration at the end for last beat extrapolation
    avg_beat = float(np.median(np.diff(beat_times))) if len(beat_times) > 1 else 0.5

    measures_melody: List[List[Dict[str, Any]]] = []
    for bar_idx in range(n_bars):
        b_start_idx = bar_idx * beats_per_bar
        grid_pitches: List[Optional[int]] = []

        for sub in range(bar_ticks):
            beat_off = sub // ticks_per_beat
            frac = (sub % ticks_per_beat) / float(ticks_per_beat)
            bt_i = b_start_idx + beat_off
            t0 = beat_times[bt_i]
            t1 = beat_times[bt_i + 1] if (bt_i + 1) < len(beat_times) else (t0 + avg_beat)
            slot_start = t0 + frac * (t1 - t0)
            slot_end = t0 + (frac + 1.0 / ticks_per_beat) * (t1 - t0)

            mask = (frame_times >= slot_start) & (frame_times < slot_end)
            slot_vals = midi_frames[mask]
            slot_vals = slot_vals[~np.isnan(slot_vals)]
            if len(slot_vals) >= 1:
                raw_m = float(np.median(slot_vals))
                rounded = int(round(raw_m))
                # Gentle scale gravity when fractional pitch sits near boundary
                if rounded % 12 not in scale_pcs and abs(raw_m - rounded) > 0.32:
                    alt = int(math.floor(raw_m)) if raw_m < rounded else int(math.ceil(raw_m))
                    if alt % 12 in scale_pcs:
                        rounded = alt
                grid_pitches.append(max(55, min(88, rounded)))
            else:
                grid_pitches.append(None)

        # Clean 1-tick micro-gaps (vibrato/consonant dropouts) between identical pitches
        for i in range(1, bar_ticks - 1):
            if grid_pitches[i] is None and grid_pitches[i - 1] is not None and grid_pitches[i - 1] == grid_pitches[i + 1]:
                grid_pitches[i] = grid_pitches[i - 1]
            # Remove isolated 1-tick pitch spikes
            if (
                grid_pitches[i] is not None
                and grid_pitches[i - 1] is not None
                and grid_pitches[i + 1] == grid_pitches[i - 1]
                and grid_pitches[i] != grid_pitches[i - 1]
            ):
                grid_pitches[i] = grid_pitches[i - 1]

        # Run-length encode into clean notes (dropping isolated 1-tick blips unless surrounded by notes)
        notes: List[Dict[str, Any]] = []
        i = 0
        while i < bar_ticks:
            p = grid_pitches[i]
            if p is None:
                i += 1
                continue
            j = i + 1
            while j < bar_ticks and grid_pitches[j] == p:
                j += 1
            dur = j - i
            if dur >= 2 or (i % 2 == 0 and dur == 1 and (j < bar_ticks and grid_pitches[j] is not None)):
                notes.append({"start": i, "dur": dur, "midi": int(p)})
            i = j

        measures_melody.append(notes)

    return measures_melody


def _detect_sections_and_energy(
    y_mono: np.ndarray,
    sr: int,
    beat_times: np.ndarray,
    beats_per_bar: int,
) -> Tuple[List[str], List[float]]:
    """Estimate per-bar normalized energy (0..1) and musical form labels (Intro, Verse, Chorus, Bridge, Outro)."""
    n_bars = len(beat_times) // beats_per_bar
    if n_bars == 0:
        return [], []

    rms = librosa.feature.rms(y=y_mono, frame_length=2048, hop_length=512)[0]
    rms_times = librosa.frames_to_time(np.arange(len(rms)), sr=sr, hop_length=512)
    avg_beat = float(np.median(np.diff(beat_times))) if len(beat_times) > 1 else 0.5

    bar_energies: List[float] = []
    for b in range(n_bars):
        t0 = beat_times[b * beats_per_bar]
        end_idx = (b + 1) * beats_per_bar
        t1 = beat_times[end_idx] if end_idx < len(beat_times) else t0 + beats_per_bar * avg_beat
        m = (rms_times >= t0) & (rms_times < t1)
        val = float(np.mean(rms[m])) if np.any(m) else 0.0
        bar_energies.append(val)

    arr = np.array(bar_energies, dtype=np.float64)
    lo, hi = float(np.percentile(arr, 10)), float(np.percentile(arr, 95))
    norm_e = np.clip((arr - lo) / (hi - lo + 1e-8), 0.05, 1.0)
    energies = [round(float(x), 3) for x in norm_e]

    # Label 4- or 8-bar structural blocks based on position & energy arc
    block = 8 if n_bars >= 24 else 4
    labels: List[str] = []
    chorus_count = 0
    verse_count = 0
    median_e = float(np.median(norm_e))

    for start in range(0, n_bars, block):
        end = min(n_bars, start + block)
        blk_e = float(np.mean(norm_e[start:end]))
        frac = start / max(1, n_bars)
        if start == 0 and blk_e < median_e * 0.92 and n_bars >= 12:
            sec = "Intro"
        elif end == n_bars and blk_e < median_e * 0.88 and n_bars >= 16:
            sec = "Outro"
        elif blk_e >= median_e * 1.04:
            chorus_count += 1
            sec = f"Chorus {chorus_count}" if chorus_count > 1 else "Chorus"
        elif frac > 0.55 and frac < 0.82 and chorus_count >= 1:
            sec = "Bridge"
        else:
            verse_count += 1
            sec = f"Verse {verse_count}" if verse_count > 1 else "Verse"
        labels.extend([sec] * (end - start))

    return labels[:n_bars], energies


def extract_lead_sheet_from_audio(
    audio_path: str,
    title: str = "Untitled Piece",
    artist: str = "Unknown Artist",
    max_bars: int = 64,
) -> Dict[str, Any]:
    """Full Stage 1 MIR extraction from an audio file into a clean Structured Lead Sheet dict."""
    with tempfile.TemporaryDirectory(prefix="opus_mir_") as td:
        wav_path = convert_to_wav(audio_path, os.path.join(td, "input.wav"), max_duration_sec=210)
        y_stereo, sr = librosa.load(wav_path, sr=22050, mono=False)

    if y_stereo.ndim == 1:
        y_mono = y_stereo
    else:
        y_mono = np.mean(y_stereo, axis=0)

    # Trim silence
    y_mono_trim, trim_idx = librosa.effects.trim(y_mono, top_db=28)
    if len(y_mono_trim) < sr * 2:
        trim_idx = (0, len(y_mono))
    if y_stereo.ndim == 2:
        y_stereo = y_stereo[:, trim_idx[0]:trim_idx[1]]
    else:
        y_stereo = y_stereo[trim_idx[0]:trim_idx[1]]
    y_mono = y_mono[trim_idx[0]:trim_idx[1]]

    # 1. Isolate harmonic, foreground melody, and bass
    y_harm, y_lead, y_bass = _isolate_foreground_and_harmony(y_stereo, sr)

    # 2. Tuning estimation & beat tracking
    hop = 512
    tuning = float(librosa.estimate_tuning(y=y_harm, sr=sr))
    onset_env = librosa.onset.onset_strength(y=y_mono, sr=sr, hop_length=hop)
    tempo_est, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_env, sr=sr, hop_length=hop, start_bpm=104.0
    )
    tempo_val = float(np.atleast_1d(tempo_est)[0])
    # Octave disambiguation into comfortable pianist BPM range
    while tempo_val > 156:
        tempo_val /= 2.0
    while tempo_val < 62 and tempo_val > 10:
        tempo_val *= 2.0
    tempo_bpm = int(round(max(56, min(168, tempo_val))))

    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)
    if len(beat_times) < 8:
        # Synthesize regular beat grid fallback
        dur = len(y_mono) / float(sr)
        step = 60.0 / max(60, tempo_bpm)
        beat_times = np.arange(0.0, max(dur, step * 16), step)

    # 3. CQT Chroma for harmony & bass
    chroma_harm = librosa.feature.chroma_cqt(y=y_harm, sr=sr, hop_length=hop, tuning=tuning)
    chroma_bass = librosa.feature.chroma_cqt(
        y=y_bass, sr=sr, hop_length=hop, tuning=tuning, fmin=librosa.note_to_hz("C1"), n_octaves=3
    )
    beat_frames_clean = np.clip(librosa.time_to_frames(beat_times, sr=sr, hop_length=hop), 0, chroma_harm.shape[1] - 1)
    chroma_beats = librosa.util.sync(chroma_harm, beat_frames_clean, aggregate=np.median)
    bass_beats = librosa.util.sync(chroma_bass, beat_frames_clean, aggregate=np.median)

    # Align shapes
    n_beats = min(len(beat_times), chroma_beats.shape[1], bass_beats.shape[1])
    beat_times = beat_times[:n_beats]
    chroma_beats = chroma_beats[:, :n_beats]
    bass_beats = bass_beats[:, :n_beats]

    # 4. Global Key & Meter/Downbeat
    key_sig = _detect_key(np.mean(chroma_harm, axis=1))
    beats_per_bar, downbeat_offset = _infer_meter_and_downbeat(
        beat_times, onset_env, chroma_beats, sr, hop
    )
    beat_times = beat_times[downbeat_offset:]
    chroma_beats = chroma_beats[:, downbeat_offset:]
    bass_beats = bass_beats[:, downbeat_offset:]

    # Trim to whole bars and cap at max_bars for crisp printable scores
    n_bars = min(max_bars, len(beat_times) // beats_per_bar)
    if n_bars < 4:
        n_bars = max(1, len(beat_times) // beats_per_bar)
    usable_beats = n_bars * beats_per_bar
    beat_times = beat_times[:usable_beats]
    chroma_beats = chroma_beats[:, :usable_beats]
    bass_beats = bass_beats[:, :usable_beats]

    # 5. HMM Chord decoding, Melody extraction, Structure & Energy
    beat_chords = _decode_chords_viterbi(chroma_beats, bass_beats, key_sig, beats_per_bar)
    melody_per_bar = _extract_quantized_melody(y_lead, sr, beat_times, beats_per_bar, key_sig)
    sections, energies = _detect_sections_and_energy(y_mono, sr, beat_times, beats_per_bar)

    measures: List[Dict[str, Any]] = []
    for bar_idx in range(n_bars):
        bar_chord_slice = beat_chords[bar_idx * beats_per_bar:(bar_idx + 1) * beats_per_bar]
        # Compact chord changes within bar (beat 0 and optional beat 2 for 4/4)
        chords_in_bar = [{"beat": 0, "symbol": bar_chord_slice[0]}]
        if beats_per_bar == 4 and len(bar_chord_slice) >= 3 and bar_chord_slice[2] != bar_chord_slice[0]:
            chords_in_bar.append({"beat": 2, "symbol": bar_chord_slice[2]})
        elif beats_per_bar == 3 and len(bar_chord_slice) >= 3 and bar_chord_slice[2] != bar_chord_slice[0]:
            chords_in_bar.append({"beat": 2, "symbol": bar_chord_slice[2]})

        measures.append({
            "number": bar_idx + 1,
            "section": sections[bar_idx] if bar_idx < len(sections) else "Main",
            "energy": energies[bar_idx] if bar_idx < len(energies) else 0.55,
            "chords": chords_in_bar,
            "melody": melody_per_bar[bar_idx] if bar_idx < len(melody_per_bar) else [],
        })

    return {
        "title": title,
        "artist": artist,
        "keySignature": key_sig,
        "tempoBpm": tempo_bpm,
        "timeSignature": f"{beats_per_bar}/4",
        "beatsPerBar": beats_per_bar,
        "ticksPerBeat": 4,
        "measures": measures,
    }


def get_demo_lead_sheets() -> List[Dict[str, Any]]:
    """
    Three rich, conservatory-grade original demo lead sheets so pianists can immediately
    audition Ghibli, Chopin, Jazz, Mozart, and Pop arrangements and download LilyPond PDFs.
    """
    # 1. Wind Over the Meadow (Ghibli-inspired 3/4 waltz in G major, 24 bars)
    ghibli_chords = [
        # Intro (4 bars)
        ("Intro", 0.28, "Gmaj7", [(0, 6, 71), (6, 2, 74), (8, 4, 78)]),
        ("Intro", 0.30, "D/F#",  [(0, 8, 76), (8, 4, 74)]),
        ("Intro", 0.32, "Em9",   [(0, 6, 71), (6, 2, 69), (8, 4, 67)]),
        ("Intro", 0.34, "Cmaj7", [(0, 12, 69)]),
        # Theme A (8 bars)
        ("Theme A", 0.48, "Gadd9", [(0, 4, 71), (4, 4, 74), (8, 4, 79)]),
        ("Theme A", 0.52, "D/F#",  [(0, 6, 78), (6, 2, 76), (8, 4, 74)]),
        ("Theme A", 0.50, "Em7",   [(0, 4, 76), (4, 4, 71), (8, 4, 74)]),
        ("Theme A", 0.46, "Bm7",   [(0, 8, 71), (8, 4, 69)]),
        ("Theme A", 0.54, "Cmaj7", [(0, 4, 67), (4, 4, 71), (8, 4, 76)]),
        ("Theme A", 0.56, "G/B",   [(0, 6, 74), (6, 2, 71), (8, 4, 67)]),
        ("Theme A", 0.52, "Am9",   [(0, 4, 69), (4, 4, 71), (8, 4, 72)]),
        ("Theme A", 0.58, "D7sus4",[(0, 8, 74), (8, 4, 72)]),
        # Chorus (8 bars - soaring climax)
        ("Chorus", 0.78, "Cmaj7",  [(0, 4, 76), (4, 4, 79), (8, 4, 83)]),
        ("Chorus", 0.84, "D/C",    [(0, 6, 81), (6, 2, 79), (8, 4, 78)]),
        ("Chorus", 0.82, "Bm7",    [(0, 4, 79), (4, 4, 78), (8, 4, 74)]),
        ("Chorus", 0.80, "Em9",    [(0, 8, 76), (8, 4, 71)]),
        ("Chorus", 0.88, "Am9",    [(0, 4, 72), (4, 4, 76), (8, 4, 79)]),
        ("Chorus", 0.92, "D9",     [(0, 6, 78), (6, 2, 76), (8, 4, 74)]),
        ("Chorus", 0.86, "Gmaj7",  [(0, 8, 79), (8, 4, 76)]),
        ("Chorus", 0.76, "E7",     [(0, 8, 74), (8, 4, 71)]),
        # Coda (4 bars)
        ("Coda", 0.55, "Am9",      [(0, 4, 72), (4, 4, 74), (8, 4, 76)]),
        ("Coda", 0.45, "D7",       [(0, 6, 74), (6, 2, 72), (8, 4, 69)]),
        ("Coda", 0.35, "Cmaj7",    [(0, 8, 71), (8, 4, 69)]),
        ("Coda", 0.25, "Gadd9",    [(0, 12, 67)]),
    ]
    demo1 = {
        "id": "demo-ghibli-meadow",
        "title": "Wind Over the Meadow",
        "artist": "Studio Sketch (3/4 Waltz)",
        "keySignature": "G major",
        "tempoBpm": 102,
        "timeSignature": "3/4",
        "beatsPerBar": 3,
        "ticksPerBeat": 4,
        "measures": [
            {
                "number": idx + 1,
                "section": sec,
                "energy": en,
                "chords": [{"beat": 0, "symbol": ch}],
                "melody": [{"start": s, "dur": d, "midi": m} for (s, d, m) in mel],
            }
            for idx, (sec, en, ch, mel) in enumerate(ghibli_chords)
        ],
    }

    # 2. Nocturne in Twilight (Expressive 4/4 lyrical piece in E minor, 16 bars)
    nocturne_bars = [
        ("Verse", 0.36, [("0", "Em")],      [(0, 6, 71), (6, 2, 72), (8, 4, 71), (12, 4, 67)]),
        ("Verse", 0.40, [("0", "Am7")],     [(0, 6, 69), (6, 2, 71), (8, 8, 72)]),
        ("Verse", 0.44, [("0", "D7")],      [(0, 4, 74), (4, 4, 72), (8, 4, 71), (12, 4, 69)]),
        ("Verse", 0.38, [("0", "Gmaj7")],   [(0, 12, 71), (12, 4, 67)]),
        ("Verse", 0.48, [("0", "Cmaj7")],   [(0, 6, 76), (6, 2, 74), (8, 4, 72), (12, 4, 71)]),
        ("Verse", 0.52, [("0", "Am9")],     [(0, 6, 72), (6, 2, 71), (8, 8, 69)]),
        ("Verse", 0.56, [("0", "F#m7b5"), ("2", "B7")], [(0, 4, 71), (4, 4, 69), (8, 4, 66), (12, 4, 63)]),
        ("Verse", 0.45, [("0", "Em")],      [(0, 16, 64)]),
        ("Chorus", 0.78, [("0", "Em"), ("2", "G/D")],   [(0, 4, 76), (4, 4, 79), (8, 6, 78), (14, 2, 76)]),
        ("Chorus", 0.85, [("0", "Cmaj7"), ("2", "G/B")],[(0, 4, 79), (4, 4, 76), (8, 8, 74)]),
        ("Chorus", 0.82, [("0", "Am7"), ("2", "D7")],   [(0, 4, 72), (4, 4, 74), (8, 4, 76), (12, 4, 78)]),
        ("Chorus", 0.88, [("0", "Gmaj7"), ("2", "B7")], [(0, 8, 79), (8, 4, 78), (12, 4, 75)]),
        ("Chorus", 0.92, [("0", "Em9")],    [(0, 6, 83), (6, 2, 81), (8, 4, 79), (12, 4, 76)]),
        ("Chorus", 0.84, [("0", "Cmaj7"), ("2", "Am7")],[(0, 4, 76), (4, 4, 74), (8, 4, 72), (12, 4, 69)]),
        ("Outro",  0.62, [("0", "B7sus4"), ("2", "B7")],[(0, 8, 71), (8, 4, 69), (12, 4, 66)]),
        ("Outro",  0.34, [("0", "Em")],     [(0, 16, 64)]),
    ]
    demo2 = {
        "id": "demo-nocturne-twilight",
        "title": "Nocturne in Twilight",
        "artist": "Romantic Lyrical Theme (4/4)",
        "keySignature": "E minor",
        "tempoBpm": 76,
        "timeSignature": "4/4",
        "beatsPerBar": 4,
        "ticksPerBeat": 4,
        "measures": [
            {
                "number": idx + 1,
                "section": sec,
                "energy": en,
                "chords": [{"beat": int(b), "symbol": sym} for (b, sym) in chs],
                "melody": [{"start": s, "dur": d, "midi": m} for (s, d, m) in mel],
            }
            for idx, (sec, en, chs, mel) in enumerate(nocturne_bars)
        ],
    }

    # 3. Autumn Cafe in Eb (Classic Jazz ii-V-I standard in Eb major, 16 bars)
    jazz_bars = [
        ("Head A", 0.48, [("0", "Fm9")],      [(2, 2, 72), (4, 4, 74), (8, 4, 75), (12, 4, 79)]),
        ("Head A", 0.52, [("0", "Bb13")],     [(0, 6, 77), (6, 2, 75), (8, 8, 74)]),
        ("Head A", 0.50, [("0", "Ebmaj9")],   [(0, 4, 70), (4, 4, 72), (8, 4, 74), (12, 4, 77)]),
        ("Head A", 0.54, [("0", "Abmaj7")],   [(0, 10, 75), (10, 2, 74), (12, 4, 72)]),
        ("Head A", 0.58, [("0", "Dm7b5")],    [(0, 4, 74), (4, 4, 72), (8, 4, 70), (12, 4, 68)]),
        ("Head A", 0.62, [("0", "G7")],       [(0, 6, 71), (6, 2, 74), (8, 8, 72)]),
        ("Head A", 0.56, [("0", "Cm9")],      [(0, 8, 70), (8, 4, 67), (12, 4, 70)]),
        ("Head A", 0.60, [("0", "C7")],       [(0, 6, 72), (6, 2, 70), (8, 8, 69)]),
        ("Bridge", 0.72, [("0", "Fm9")],      [(0, 4, 75), (4, 4, 77), (8, 4, 79), (12, 4, 80)]),
        ("Bridge", 0.78, [("0", "Bb9")],      [(0, 6, 79), (6, 2, 77), (8, 8, 74)]),
        ("Bridge", 0.76, [("0", "Ebmaj7"), ("2", "C7")], [(0, 4, 75), (4, 4, 74), (8, 4, 72), (12, 4, 70)]),
        ("Bridge", 0.74, [("0", "Fm7"), ("2", "Bb7")],   [(0, 4, 72), (4, 4, 75), (8, 4, 77), (12, 4, 74)]),
        ("Head A'", 0.84, [("0", "Ebmaj9")],  [(0, 6, 79), (6, 2, 77), (8, 4, 75), (12, 4, 74)]),
        ("Head A'", 0.80, [("0", "Abmaj7"), ("2", "G7")], [(0, 4, 72), (4, 4, 75), (8, 4, 74), (12, 4, 71)]),
        ("Head A'", 0.68, [("0", "Fm9"), ("2", "Bb13")],  [(0, 4, 72), (4, 4, 74), (8, 4, 77), (12, 4, 75)]),
        ("Head A'", 0.45, [("0", "Ebmaj9")],  [(0, 16, 75)]),
    ]
    demo3 = {
        "id": "demo-jazz-autumn",
        "title": "Blue Autumn Cafe",
        "artist": "Jazz Standard Study (4/4)",
        "keySignature": "Eb major",
        "tempoBpm": 112,
        "timeSignature": "4/4",
        "beatsPerBar": 4,
        "ticksPerBeat": 4,
        "measures": [
            {
                "number": idx + 1,
                "section": sec,
                "energy": en,
                "chords": [{"beat": int(b), "symbol": sym} for (b, sym) in chs],
                "melody": [{"start": s, "dur": d, "midi": m} for (s, d, m) in mel],
            }
            for idx, (sec, en, chs, mel) in enumerate(jazz_bars)
        ],
    }

    return [demo1, demo2, demo3]
