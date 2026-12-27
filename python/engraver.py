"""
Stage 3: Copyist Pass, Publication-Grade LilyPond 2.24 Engraving & MusicXML 4.0 Export.

Clean Urtext piano score layout:
  - NO fingering hints (per user preference)
  - Key- and chord-aware enharmonic spelling
  - Beat-boundary-aware rhythmic partitioning (zero illegal durations, zero bar-check failures)
  - True multi-voice Grand Staff polyphony (RH Voice 1 stems up, RH Voice 2 stems down)
  - Optical LilyPond engraving -> print-ready vector PDF
  - Synchronized MusicXML 4.0 -> interactive Verovio WASM rendering in the PWA
"""

from __future__ import annotations
import os
import subprocess
import tempfile
import xml.sax.saxutils as saxutils
from typing import Any, Dict, List, Optional, Tuple

from music_theory import get_key_meta, parse_chord, spell_midi

# Legal notation durations in 16th-note ticks (ticks_per_beat = 4)
# Maps tick_count -> (lilypond_dur, xml_type, dots)
DURATION_TABLE: Dict[int, Tuple[str, str, int]] = {
    16: ("1",  "whole",   0),
    12: ("2.", "half",    1),
    8:  ("2",  "half",    0),
    6:  ("4.", "quarter", 1),
    4:  ("4",  "quarter", 0),
    3:  ("8.", "eighth",  1),
    2:  ("8",  "eighth",  0),
    1:  ("16", "16th",    0),
}
VALID_DUR_DESC = [16, 12, 8, 6, 4, 3, 2, 1]


def _decompose_span(start_tick: int, dur_ticks: int, bar_ticks: int) -> List[Tuple[int, int]]:
    """
    Partition a duration starting at start_tick into clean, sight-readable legal musical durations
    respecting beat & half-bar boundaries (so 4/4 syncopations tie cleanly across beat 3).
    Returns list of (sub_start, sub_dur).
    """
    result: List[Tuple[int, int]] = []
    cur = start_tick
    rem = dur_ticks
    half_bar = 8 if bar_ticks == 16 else bar_ticks

    while rem > 0:
        # Respect middle-of-bar boundary in 4/4 unless starting on beat 1 with whole/dotted-half/half
        max_here = rem
        if bar_ticks == 16 and cur < half_bar and (cur + rem) > half_bar:
            if not (cur == 0 and rem in (12, 16)):
                max_here = half_bar - cur

        # If starting off-beat (odd tick), first complete to next 8th or quarter boundary
        if cur % 2 == 1 and max_here > 1:
            chosen = 1
        elif cur % 4 == 2 and max_here not in (2, 4, 6) and max_here > 2:
            chosen = 2
        else:
            chosen = 1
            for d in VALID_DUR_DESC:
                if d <= max_here:
                    # Avoid awkward dotted values starting on weak subdivisions
                    if d in (3, 6, 12) and (cur % 2 != 0):
                        continue
                    if d == 12 and cur != 0:
                        continue
                    if d == 8 and (cur % 4 != 0):
                        continue
                    if d == 6 and (cur % 4 != 0):
                        continue
                    chosen = d
                    break

        result.append((cur, chosen))
        cur += chosen
        rem -= chosen

    return result


def _normalize_voice_measure(events: List[Dict[str, Any]], bar_ticks: int) -> List[Dict[str, Any]]:
    """
    Normalize a list of voice events into a contiguous, non-overlapping sequence covering
    exact ticks [0, bar_ticks), filling gaps with clean rests and splitting awkward durations with ties.
    """
    ordered = sorted(events, key=lambda e: int(e.get("start", 0)))
    raw_segments: List[Dict[str, Any]] = []
    cursor = 0

    for ev in ordered:
        st = max(cursor, int(ev.get("start", 0)))
        if st >= bar_ticks:
            break
        if st > cursor:
            raw_segments.append({"start": cursor, "dur": st - cursor, "pitches": [], "is_rest": True})
        dur = min(int(ev.get("dur", 1)), bar_ticks - st)
        if dur <= 0:
            continue
        pitches = sorted({int(p) for p in ev.get("pitches", [])})
        raw_segments.append({
            "start": st,
            "dur": dur,
            "pitches": pitches,
            "is_rest": len(pitches) == 0,
            "arpeggiate": bool(ev.get("arpeggiate", False)),
            "slur_start": bool(ev.get("slur_start", False)),
            "slur_end": bool(ev.get("slur_end", False)),
            "staccato": bool(ev.get("staccato", False)),
            "pedal": ev.get("pedal"),
            "pedal_off": bool(ev.get("pedal_off", False)),
        })
        cursor = st + dur

    if cursor < bar_ticks:
        raw_segments.append({"start": cursor, "dur": bar_ticks - cursor, "pitches": [], "is_rest": True})

    # Decompose every segment into strictly legal notated durations with ties
    notated: List[Dict[str, Any]] = []
    for seg in raw_segments:
        parts = _decompose_span(seg["start"], seg["dur"], bar_ticks)
        for pi, (pst, pdur) in enumerate(parts):
            is_first = (pi == 0)
            is_last = (pi == len(parts) - 1)
            notated.append({
                "start": pst,
                "dur": pdur,
                "pitches": seg["pitches"],
                "is_rest": seg["is_rest"],
                "tie_start": (not seg["is_rest"]) and (not is_last),
                "tie_stop": (not seg["is_rest"]) and (not is_first),
                "arpeggiate": seg.get("arpeggiate", False) and is_first,
                "slur_start": seg.get("slur_start", False) and is_first,
                "slur_end": seg.get("slur_end", False) and is_last,
                "staccato": seg.get("staccato", False) and is_first and is_last,
                "pedal": seg.get("pedal") if is_first else None,
                "pedal_off": seg.get("pedal_off", False) and is_last,
            })

    return notated


def _escape_ly_str(s: str) -> str:
    return (s or "").replace("\\", "").replace('"', "'").replace("\n", " ").strip()


def _render_ly_voice_tokens(
    tokens: List[Dict[str, Any]],
    key_sig: str,
    chord_sym: str,
    attach_dynamic: Optional[str] = None,
    attach_hairpin: Optional[str] = None,
    include_pedal: bool = False,
) -> str:
    """Convert normalized notated tokens into clean LilyPond 2.24 syntax."""
    chord_obj = parse_chord(chord_sym, key_sig)
    parts: List[str] = []
    dyn_emitted = False

    for ti, tok in enumerate(tokens):
        ly_dur, _, _ = DURATION_TABLE[tok["dur"]]
        if tok["is_rest"]:
            parts.append(f"r{ly_dur}")
            continue

        spelled = [spell_midi(p, key_sig, chord_obj)[3] for p in tok["pitches"]]
        if len(spelled) == 1:
            base = f"{spelled[0]}{ly_dur}"
        else:
            base = f"<{' '.join(spelled)}>{ly_dur}"

        suffix = ""
        if tok.get("arpeggiate") and len(spelled) > 1:
            suffix += "\\arpeggio"
        if tok.get("staccato"):
            suffix += "-."
        if tok.get("slur_start"):
            suffix += "("
        if tok.get("slur_end"):
            suffix += ")"
        if not dyn_emitted and attach_dynamic:
            suffix += f"\\{attach_dynamic}"
            dyn_emitted = True
        if ti == 0 and attach_hairpin in ("<", ">"):
            suffix += f"\\{attach_hairpin}"
        elif ti == len(tokens) - 1 and attach_hairpin in ("<", ">"):
            suffix += "\\!"
        if include_pedal and tok.get("pedal") == "on":
            suffix += "\\sustainOn"
        if include_pedal and tok.get("pedal_off"):
            suffix += "\\sustainOff"
        if tok.get("tie_start"):
            suffix += "~"

        parts.append(base + suffix)

    return " ".join(parts)


def generate_lilypond(arrangement: Dict[str, Any]) -> str:
    """
    Generate publication-grade LilyPond 2.24 source for a PianoStaff Grand Staff.
    Styled after Henle / Schirmer print editions — clean, uncluttered, zero fingering clutter.
    """
    title = _escape_ly_str(arrangement.get("title", "Untitled Piece"))
    artist = _escape_ly_str(arrangement.get("artist", ""))
    style_name = _escape_ly_str(arrangement.get("styleName", "Piano"))
    henle = int(arrangement.get("henleGrade", 6))
    tempo_label = _escape_ly_str(arrangement.get("tempoLabel", "Moderato"))
    tempo_bpm = int(arrangement.get("tempoBpm", 96))
    time_sig = arrangement.get("timeSignature", "4/4")
    beats_per_bar = int(arrangement.get("beatsPerBar", 4))
    ticks_per_beat = int(arrangement.get("ticksPerBeat", 4))
    bar_ticks = beats_per_bar * ticks_per_beat
    key_sig = arrangement.get("keySignature", "C major")
    use_pedal = bool(arrangement.get("pedalMarkings", True))

    _, _, ly_tonic, ly_mode, _, _ = get_key_meta(key_sig)
    measures = arrangement.get("measures", [])

    subtitle = f"Arranged in the style of {style_name} · Henle Grade {henle}"
    composer_line = f"Original: {artist}" if artist else "Solo Piano Edition"

    rh_lines: List[str] = []
    lh_lines: List[str] = []

    for m_idx, m in enumerate(measures):
        bar_num = m["number"]
        ch_sym = m.get("primaryChord", "C")
        rehearsal = m.get("rehearsalMark")
        dyn = m.get("dynamic")
        hairpin = m.get("hairpin")

        # Rehearsal mark in RH
        mark_prefix = ""
        if rehearsal:
            safe_mark = _escape_ly_str(rehearsal)
            mark_prefix = f'\\mark \\markup {{ \\box \\bold \\small "{safe_mark}" }} '

        v1_tokens = _normalize_voice_measure(m.get("rh_v1", []), bar_ticks)
        has_rh_v2 = bool(m.get("rh_v2"))

        if has_rh_v2:
            v2_tokens = _normalize_voice_measure(m.get("rh_v2", []), bar_ticks)
            ly_v1 = _render_ly_voice_tokens(v1_tokens, key_sig, ch_sym, attach_dynamic=dyn, attach_hairpin=hairpin)
            ly_v2 = _render_ly_voice_tokens(v2_tokens, key_sig, ch_sym)
            rh_bar = f"{mark_prefix}<< {{ \\voiceOne {ly_v1} }} \\\\ {{ \\voiceTwo {ly_v2} }} >> \\oneVoice"
        else:
            ly_v1 = _render_ly_voice_tokens(v1_tokens, key_sig, ch_sym, attach_dynamic=dyn, attach_hairpin=hairpin)
            rh_bar = f"{mark_prefix}{ly_v1}"

        lh_tokens = _normalize_voice_measure(m.get("lh_v1", []), bar_ticks)
        lh_bar = _render_ly_voice_tokens(lh_tokens, key_sig, ch_sym, include_pedal=use_pedal)

        bar_end = '\\bar "|."' if m_idx == len(measures) - 1 else "|"
        rh_lines.append(f"  {rh_bar} {bar_end} % m.{bar_num}")
        lh_lines.append(f"  {lh_bar} {bar_end} % m.{bar_num}")

    rh_body = "\n".join(rh_lines)
    lh_body = "\n".join(lh_lines)

    ly = f'''\\version "2.24.0"

#(set-global-staff-size 18.5)

\\paper {{
  #(set-paper-size "a4")
  top-margin = 16\\mm
  bottom-margin = 16\\mm
  left-margin = 16\\mm
  right-margin = 16\\mm
  system-system-spacing.basic-distance = #15
  system-system-spacing.minimum-distance = #12
  markup-system-spacing.basic-distance = #14
  ragged-last-bottom = ##f
  print-page-number = ##t
  oddFooterMarkup = \\markup {{
    \\fill-line {{
      \\small \\italic "Opus Piano Studio · Concert Edition"
      \\fromproperty #'page:page-number-string
    }}
  }}
  evenFooterMarkup = \\oddFooterMarkup
}}

\\header {{
  title = \\markup {{ \\fontsize #4 \\bold "{title}" }}
  subtitle = \\markup {{ \\fontsize #0.5 \\italic "{subtitle}" }}
  composer = "{composer_line}"
  tagline = ##f
}}

global = {{
  \\key {ly_tonic} \\{ly_mode}
  \\time {time_sig}
  \\numericTimeSignature
  \\tempo "{tempo_label}" 4 = {tempo_bpm}
}}

rightHand = {{
  \\global
  \\clef treble
  \\set Score.rehearsalMarkFormatter = #format-mark-box-alphabet
{rh_body}
}}

leftHand = {{
  \\global
  \\clef bass
  \\set Staff.pedalSustainStyle = #'bracket
{lh_body}
}}

\\score {{
  \\new PianoStaff \\with {{
    instrumentName = "Piano"
    \\consists "Span_arpeggio_engraver"
  }} <<
    \\set PianoStaff.connectArpeggios = ##f
    \\new Staff = "right" {{ \\rightHand }}
    \\new Staff = "left" {{ \\leftHand }}
  >>
  \\layout {{
    indent = 10\\mm
    \\context {{
      \\Score
      \\override BarNumber.font-size = #-1
      \\override DynamicText.font-size = #-0.5
      \\override RehearsalMark.padding = #2.2
    }}
  }}
}}
'''
    return ly


def compile_lilypond_pdf(lilypond_source: str) -> bytes:
    """Compile LilyPond 2.24 source directly to crisp vector PDF bytes."""
    with tempfile.TemporaryDirectory(prefix="opus_ly_") as td:
        ly_path = os.path.join(td, "score.ly")
        out_base = os.path.join(td, "score")
        with open(ly_path, "w", encoding="utf-8") as f:
            f.write(lilypond_source)

        proc = subprocess.run(
            ["lilypond", "--pdf", "-dno-point-and-click", "-o", out_base, ly_path],
            capture_output=True,
            text=True,
            timeout=90,
        )
        pdf_path = out_base + ".pdf"
        if proc.returncode != 0 or not os.path.exists(pdf_path):
            raise RuntimeError(f"LilyPond engraving error: {(proc.stderr or proc.stdout)[-500:]}")
        with open(pdf_path, "rb") as pf:
            return pf.read()


def generate_musicxml(arrangement: Dict[str, Any]) -> str:
    """
    Generate clean MusicXML 4.0 for live browser rendering via Verovio WASM.
    Exact Grand Staff (2 staves, multi-voice, dynamics, rehearsal marks, ties, arpeggios).
    """
    title = saxutils.escape(arrangement.get("title", "Untitled Piece"))
    style_name = saxutils.escape(arrangement.get("styleName", "Piano"))
    henle = int(arrangement.get("henleGrade", 6))
    tempo_label = saxutils.escape(arrangement.get("tempoLabel", "Moderato"))
    tempo_bpm = int(arrangement.get("tempoBpm", 96))
    beats_per_bar = int(arrangement.get("beatsPerBar", 4))
    ticks_per_beat = int(arrangement.get("ticksPerBeat", 4))
    bar_ticks = beats_per_bar * ticks_per_beat
    key_sig = arrangement.get("keySignature", "C major")
    fifths, _, _, ly_mode, _, _ = get_key_meta(key_sig)
    measures = arrangement.get("measures", [])

    out: List[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
        '<score-partwise version="4.0">',
        '  <work>',
        f'    <work-title>{title}</work-title>',
        '  </work>',
        '  <identification>',
        f'    <creator type="arranger">Arranged in the style of {style_name} · Henle Grade {henle}</creator>',
        '  </identification>',
        '  <part-list>',
        '    <score-part id="P1">',
        '      <part-name>Piano</part-name>',
        '    </score-part>',
        '  </part-list>',
        '  <part id="P1">',
    ]

    def emit_voice_xml(
        tokens: List[Dict[str, Any]],
        voice_id: int,
        staff_id: int,
        ch_sym: str,
        stem_dir: Optional[str] = None,
    ) -> None:
        chord_obj = parse_chord(ch_sym, key_sig)
        for tok in tokens:
            dur = tok["dur"]
            _, xml_type, dots = DURATION_TABLE[dur]
            if tok["is_rest"]:
                out.append('      <note>')
                out.append('        <rest/>')
                out.append(f'        <duration>{dur}</duration>')
                out.append(f'        <voice>{voice_id}</voice>')
                out.append(f'        <type>{xml_type}</type>')
                for _ in range(dots):
                    out.append('        <dot/>')
                out.append(f'        <staff>{staff_id}</staff>')
                out.append('      </note>')
                continue

            for pi, midi_p in enumerate(tok["pitches"]):
                step, alter, octave, _ = spell_midi(midi_p, key_sig, chord_obj)
                out.append('      <note>')
                if pi > 0:
                    out.append('        <chord/>')
                out.append('        <pitch>')
                out.append(f'          <step>{step}</step>')
                if alter != 0:
                    out.append(f'          <alter>{alter}</alter>')
                out.append(f'          <octave>{octave}</octave>')
                out.append('        </pitch>')
                out.append(f'        <duration>{dur}</duration>')
                if tok.get("tie_stop"):
                    out.append('        <tie type="stop"/>')
                if tok.get("tie_start"):
                    out.append('        <tie type="start"/>')
                out.append(f'        <voice>{voice_id}</voice>')
                out.append(f'        <type>{xml_type}</type>')
                for _ in range(dots):
                    out.append('        <dot/>')
                if stem_dir:
                    out.append(f'        <stem>{stem_dir}</stem>')
                out.append(f'        <staff>{staff_id}</staff>')
                # Notations (ties, slurs, arpeggio, staccato)
                has_notations = (
                    tok.get("tie_start")
                    or tok.get("tie_stop")
                    or (pi == 0 and (tok.get("slur_start") or tok.get("slur_end") or tok.get("staccato")))
                    or (tok.get("arpeggiate") and len(tok["pitches"]) > 1)
                )
                if has_notations:
                    out.append('        <notations>')
                    if tok.get("tie_stop"):
                        out.append('          <tied type="stop"/>')
                    if tok.get("tie_start"):
                        out.append('          <tied type="start"/>')
                    if pi == 0 and tok.get("slur_start"):
                        out.append('          <slur type="start" number="1"/>')
                    if pi == 0 and tok.get("slur_end"):
                        out.append('          <slur type="stop" number="1"/>')
                    if pi == 0 and tok.get("staccato"):
                        out.append('          <articulations><staccato/></articulations>')
                    if tok.get("arpeggiate") and len(tok["pitches"]) > 1:
                        out.append('          <arpeggiate/>')
                    out.append('        </notations>')
                out.append('      </note>')

    for m_idx, m in enumerate(measures):
        bar_num = m["number"]
        ch_sym = m.get("primaryChord", "C")
        out.append(f'    <measure number="{bar_num}">')

        if m_idx == 0:
            out.append('      <attributes>')
            out.append(f'        <divisions>{ticks_per_beat}</divisions>')
            out.append(f'        <key><fifths>{fifths}</fifths><mode>{ly_mode}</mode></key>')
            out.append(f'        <time><beats>{beats_per_bar}</beats><beat-type>4</beat-type></time>')
            out.append('        <staves>2</staves>')
            out.append('        <clef number="1"><sign>G</sign><line>2</line></clef>')
            out.append('        <clef number="2"><sign>F</sign><line>4</line></clef>')
            out.append('      </attributes>')
            out.append('      <direction placement="above">')
            out.append('        <direction-type>')
            out.append(f'          <words font-style="italic" font-weight="bold">{tempo_label} (♩ = {tempo_bpm})</words>')
            out.append('        </direction-type>')
            out.append(f'        <sound tempo="{tempo_bpm}"/>')
            out.append('      </direction>')

        if m.get("rehearsalMark"):
            safe_r = saxutils.escape(m["rehearsalMark"])
            out.append('      <direction placement="above">')
            out.append(f'        <direction-type><rehearsal enclosure="rectangle">{safe_r}</rehearsal></direction-type>')
            out.append('      </direction>')

        if m.get("dynamic"):
            dyn = saxutils.escape(m["dynamic"])
            out.append('      <direction placement="below">')
            out.append(f'        <direction-type><dynamics><{dyn}/></dynamics></direction-type>')
            out.append('        <staff>1</staff>')
            out.append('      </direction>')

        # Staff 1: Right Hand Voice 1 (+ optional Voice 2)
        v1_tokens = _normalize_voice_measure(m.get("rh_v1", []), bar_ticks)
        has_v2 = bool(m.get("rh_v2"))
        emit_voice_xml(v1_tokens, voice_id=1, staff_id=1, ch_sym=ch_sym, stem_dir="up" if has_v2 else None)

        if has_v2:
            out.append(f'      <backup><duration>{bar_ticks}</duration></backup>')
            v2_tokens = _normalize_voice_measure(m.get("rh_v2", []), bar_ticks)
            emit_voice_xml(v2_tokens, voice_id=2, staff_id=1, ch_sym=ch_sym, stem_dir="down")

        # Backup to Staff 2: Left Hand
        out.append(f'      <backup><duration>{bar_ticks}</duration></backup>')
        lh_tokens = _normalize_voice_measure(m.get("lh_v1", []), bar_ticks)
        emit_voice_xml(lh_tokens, voice_id=5, staff_id=2, ch_sym=ch_sym)

        if m_idx == len(measures) - 1:
            out.append('      <barline location="right"><bar-style>light-heavy</bar-style></barline>')

        out.append('    </measure>')

    out.append('  </part>')
    out.append('</score-partwise>')
    return "\n".join(out)
