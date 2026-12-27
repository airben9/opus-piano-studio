"""
Phase 2 Data Pipeline: Automated Lead-Sheet Reduction & Henle Difficulty Labeling.
Converts engraved MusicXML solo piano scores into bar-interleaved (LeadSheet -> PianoScore) JSONL pairs.
"""

from __future__ import annotations
import argparse
import glob
import json
import os
from typing import Dict, List


def estimate_henle_grade(notes_per_bar: float, avg_polyphony: float, max_span: int, leap_rate: float) -> int:
    """Ergonomic Henle 1-9 estimator calibrated to span, polyphony, density, and leaps."""
    score = (
        min(3.0, notes_per_bar / 10.0)
        + min(2.5, (avg_polyphony - 1.0) * 1.1)
        + min(2.0, max(0, max_span - 7) / 4.5)
        + min(1.5, leap_rate * 3.0)
    )
    return max(1, min(9, int(round(1 + score))))


def build_bar_interleaved_sample(
    style: str,
    key_sig: str,
    meter: str,
    henle: int,
    bars: List[Dict[str, str]],
) -> Dict[str, object]:
    header = f"<STYLE={style}> <HENLE={henle}> <KEY={key_sig}> <METER={meter}>"
    chunks = [header]
    for idx, b in enumerate(bars, start=1):
        chunks.append(f"<BAR_{idx}_LEAD> {b['lead']} </BAR_{idx}_LEAD>")
        chunks.append(f"<BAR_{idx}_SCORE> {b['score']} </BAR_{idx}_SCORE>")
    return {"style": style, "henle_grade": henle, "text": "\n".join(chunks)}


def process_musicxml_folder(input_dir: str, style: str, output_path: str) -> int:
    try:
        import music21  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Install music21 (`pip install music21`) to run MusicXML dataset preparation.") from exc

    files = sorted(glob.glob(os.path.join(input_dir, "**", "*.mxl"), recursive=True))
    files += sorted(glob.glob(os.path.join(input_dir, "**", "*.musicxml"), recursive=True))
    written = 0

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as out_f:
        for path in files:
            try:
                score = music21.converter.parse(path)
                key_obj = score.analyze("key")
                key_sig = f"{key_obj.tonic.name}_{key_obj.mode}"
                parts = list(score.parts)
                if len(parts) < 2:
                    continue
                rh_measures = list(parts[0].getElementsByClass("Measure"))
                lh_measures = list(parts[1].getElementsByClass("Measure"))
                n_bars = min(len(rh_measures), len(lh_measures))
                if n_bars < 4:
                    continue

                bars_data: List[Dict[str, str]] = []
                total_notes = 0
                max_span = 7
                leaps = 0
                prev_top = None

                for i in range(n_bars):
                    rh_el = list(rh_measures[i].notes)
                    lh_el = list(lh_measures[i].notes)
                    mel_tokens = []
                    rh_tokens = []
                    lh_tokens = []

                    for el in rh_el:
                        pitches = [p.midi for p in el.pitches] if el.isChord else [el.pitch.midi]
                        top = max(pitches)
                        if len(pitches) > 1:
                            max_span = max(max_span, max(pitches) - min(pitches))
                        if prev_top is not None and abs(top - prev_top) >= 9:
                            leaps += 1
                        prev_top = top
                        dur_q = round(float(el.quarterLength) * 4)
                        mel_tokens.append(f"{top}:{dur_q}")
                        rh_tokens.append(f"{'+'.join(map(str, sorted(pitches)))}:{dur_q}")
                        total_notes += len(pitches)

                    for el in lh_el:
                        pitches = [p.midi for p in el.pitches] if el.isChord else [el.pitch.midi]
                        dur_q = round(float(el.quarterLength) * 4)
                        lh_tokens.append(f"{'+'.join(map(str, sorted(pitches)))}:{dur_q}")
                        total_notes += len(pitches)

                    chord_sym = music21.harmony.chordSymbolFigureFromChord(
                        music21.chord.Chord([n for n in rh_el + lh_el][:4])
                    ) if (rh_el or lh_el) else "N"
                    bars_data.append({
                        "lead": f"CHORD:{chord_sym} | MEL:{' '.join(mel_tokens)}",
                        "score": f"RH:{' '.join(rh_tokens)} | LH:{' '.join(lh_tokens)}",
                    })

                henle = estimate_henle_grade(
                    notes_per_bar=total_notes / max(1, n_bars),
                    avg_polyphony=max(1.0, total_notes / max(1, n_bars * 4)),
                    max_span=max_span,
                    leap_rate=leaps / max(1, total_notes),
                )
                sample = build_bar_interleaved_sample(style, key_sig, "4/4", henle, bars_data)
                out_f.write(json.dumps(sample) + "\n")
                written += 1
            except Exception:
                continue

    return written


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--input-dir", required=True)
    p.add_argument("--style", required=True)
    p.add_argument("--output", required=True)
    args = p.parse_args()
    count = process_musicxml_folder(args.input_dir, args.style, args.output)
    print(f"Prepared {count} bar-interleaved piano arrangement samples -> {args.output}")
