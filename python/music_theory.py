"""Music theory, key-aware enharmonic spelling, chord parsing, and piano ergonomics."""

from __future__ import annotations
import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

NOTE_TO_PC: Dict[str, int] = {
    "C": 0, "B#": 0,
    "C#": 1, "Db": 1,
    "D": 2,
    "D#": 3, "Eb": 3,
    "E": 4, "Fb": 4,
    "F": 5, "E#": 5,
    "F#": 6, "Gb": 6,
    "G": 7,
    "G#": 8, "Ab": 8,
    "A": 9,
    "A#": 10, "Bb": 10,
    "B": 11, "Cb": 11,
}

# (fifths, prefer_flats, ly_tonic, ly_mode, tonic_pc, is_minor)
KEY_DATABASE: Dict[str, Tuple[int, bool, str, str, int, bool]] = {
    "C major":  (0,  False, "c",   "major", 0,  False),
    "G major":  (1,  False, "g",   "major", 7,  False),
    "D major":  (2,  False, "d",   "major", 2,  False),
    "A major":  (3,  False, "a",   "major", 9,  False),
    "E major":  (4,  False, "e",   "major", 4,  False),
    "B major":  (5,  False, "b",   "major", 11, False),
    "F# major": (6,  False, "fis", "major", 6,  False),
    "Gb major": (-6, True,  "ges", "major", 6,  False),
    "Db major": (-5, True,  "des", "major", 1,  False),
    "Ab major": (-4, True,  "aes", "major", 8,  False),
    "Eb major": (-3, True,  "ees", "major", 3,  False),
    "Bb major": (-2, True,  "bes", "major", 10, False),
    "F major":  (-1, True,  "f",   "major", 5,  False),
    "A minor":  (0,  False, "a",   "minor", 9,  True),
    "E minor":  (1,  False, "e",   "minor", 4,  True),
    "B minor":  (2,  False, "b",   "minor", 11, True),
    "F# minor": (3,  False, "fis", "minor", 6,  True),
    "C# minor": (4,  False, "cis", "minor", 1,  True),
    "G# minor": (5,  False, "gis", "minor", 8,  True),
    "Eb minor": (-6, True,  "ees", "minor", 3,  True),
    "Bb minor": (-5, True,  "bes", "minor", 10, True),
    "F minor":  (-4, True,  "f",   "minor", 5,  True),
    "C minor":  (-3, True,  "c",   "minor", 0,  True),
    "G minor":  (-2, True,  "g",   "minor", 7,  True),
    "D minor":  (-1, True,  "d",   "minor", 2,  True),
}

SHARP_SPELLING: List[Tuple[str, int, str]] = [
    ("C", 0, "c"), ("C", 1, "cis"), ("D", 0, "d"), ("D", 1, "dis"),
    ("E", 0, "e"), ("F", 0, "f"), ("F", 1, "fis"), ("G", 0, "g"),
    ("G", 1, "gis"), ("A", 0, "a"), ("A", 1, "ais"), ("B", 0, "b"),
]

FLAT_SPELLING: List[Tuple[str, int, str]] = [
    ("C", 0, "c"), ("D", -1, "des"), ("D", 0, "d"), ("E", -1, "ees"),
    ("E", 0, "e"), ("F", 0, "f"), ("G", -1, "ges"), ("G", 0, "g"),
    ("A", -1, "aes"), ("A", 0, "a"), ("B", -1, "bes"), ("B", 0, "b"),
]

MAJOR_SCALE_INTERVALS = [0, 2, 4, 5, 7, 9, 11]
MINOR_SCALE_INTERVALS = [0, 2, 3, 5, 7, 8, 10]
HARMONIC_MINOR_INTERVALS = [0, 2, 3, 5, 7, 8, 11]

CHORD_QUALITY_INTERVALS: Dict[str, List[int]] = {
    "maj":   [0, 4, 7],
    "min":   [0, 3, 7],
    "7":     [0, 4, 7, 10],
    "maj7":  [0, 4, 7, 11],
    "m7":    [0, 3, 7, 10],
    "mMaj7": [0, 3, 7, 11],
    "dim":   [0, 3, 6],
    "dim7":  [0, 3, 6, 9],
    "m7b5":  [0, 3, 6, 10],
    "aug":   [0, 4, 8],
    "sus2":  [0, 2, 7],
    "sus4":  [0, 5, 7],
    "7sus4": [0, 5, 7, 10],
    "add9":  [0, 4, 7, 14],
    "madd9": [0, 3, 7, 14],
    "6":     [0, 4, 7, 9],
    "m6":    [0, 3, 7, 9],
    "9":     [0, 4, 7, 10, 14],
    "maj9":  [0, 4, 7, 11, 14],
    "m9":    [0, 3, 7, 10, 14],
    "13":    [0, 4, 7, 10, 14, 21],
}


@dataclass
class ChordInfo:
    symbol: str
    root_name: str
    root_pc: int
    quality: str
    intervals: List[int]
    bass_pc: int
    bass_name: str


def get_key_meta(key_sig: str) -> Tuple[int, bool, str, str, int, bool]:
    """Return (fifths, prefer_flats, ly_tonic, ly_mode, tonic_pc, is_minor)."""
    cleaned = key_sig.strip()
    if cleaned in KEY_DATABASE:
        return KEY_DATABASE[cleaned]
    # Try case-insensitive match
    for k, v in KEY_DATABASE.items():
        if k.lower() == cleaned.lower():
            return v
    return KEY_DATABASE["C major"]


def get_scale_pcs(key_sig: str, harmonic: bool = False) -> List[int]:
    _, _, _, _, tonic_pc, is_minor = get_key_meta(key_sig)
    intervals = (
        HARMONIC_MINOR_INTERVALS if (is_minor and harmonic)
        else MINOR_SCALE_INTERVALS if is_minor
        else MAJOR_SCALE_INTERVALS
    )
    return [(tonic_pc + iv) % 12 for iv in intervals]


def parse_chord(symbol: str, fallback_key: str = "C major") -> ChordInfo:
    """Parse standard chord symbol like 'Cmaj7', 'F#m7b5/C', 'G9', 'Bbadd9', 'Am/G'."""
    s = (symbol or "").strip()
    if not s or s.upper() in ("N", "N.C.", "NC"):
        _, _, _, _, tonic_pc, is_minor = get_key_meta(fallback_key)
        root_name = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"][tonic_pc]
        qual = "min" if is_minor else "maj"
        return ChordInfo(
            symbol=f"{root_name}{'m' if is_minor else ''}",
            root_name=root_name,
            root_pc=tonic_pc,
            quality=qual,
            intervals=list(CHORD_QUALITY_INTERVALS[qual]),
            bass_pc=tonic_pc,
            bass_name=root_name,
        )

    bass_part: Optional[str] = None
    if "/" in s:
        main_part, bass_part = s.split("/", 1)
    else:
        main_part = s

    m = re.match(r"^([A-G])([#b]?)(.*)$", main_part.strip())
    if not m:
        return parse_chord("", fallback_key)

    root_letter, acc, suffix = m.group(1), m.group(2), m.group(3).strip()
    root_name = root_letter + acc
    root_pc = NOTE_TO_PC.get(root_name, 0)

    # Normalize quality suffix
    suf = suffix.replace("Δ", "maj").replace("ø", "m7b5").replace("°", "dim")
    if suf in ("", "M", "maj"):
        quality = "maj"
    elif suf in ("m", "min", "-"):
        quality = "min"
    elif suf in ("maj7", "M7"):
        quality = "maj7"
    elif suf in ("maj9", "M9"):
        quality = "maj9"
    elif suf in ("m7", "min7", "-7"):
        quality = "m7"
    elif suf in ("m9", "min9", "-9"):
        quality = "m9"
    elif suf in ("mMaj7", "mM7"):
        quality = "mMaj7"
    elif suf in ("m7b5", "min7b5", "-7b5"):
        quality = "m7b5"
    elif suf in ("dim7",):
        quality = "dim7"
    elif suf in ("dim",):
        quality = "dim"
    elif suf in ("aug", "+"):
        quality = "aug"
    elif suf in ("sus2",):
        quality = "sus2"
    elif suf in ("sus4", "sus"):
        quality = "sus4"
    elif suf in ("7sus4", "7sus"):
        quality = "7sus4"
    elif suf in ("add9", "add2"):
        quality = "add9"
    elif suf in ("madd9", "m(add9)"):
        quality = "madd9"
    elif suf in ("6",):
        quality = "6"
    elif suf in ("m6",):
        quality = "m6"
    elif suf in ("9",):
        quality = "9"
    elif suf in ("13",):
        quality = "13"
    elif suf.startswith("7"):
        quality = "7"
    elif suf.startswith("m"):
        quality = "min"
    else:
        quality = "maj"

    bass_pc = root_pc
    bass_name = root_name
    if bass_part:
        bm = re.match(r"^([A-G][#b]?)", bass_part.strip())
        if bm and bm.group(1) in NOTE_TO_PC:
            bass_name = bm.group(1)
            bass_pc = NOTE_TO_PC[bass_name]

    return ChordInfo(
        symbol=s,
        root_name=root_name,
        root_pc=root_pc,
        quality=quality,
        intervals=list(CHORD_QUALITY_INTERVALS.get(quality, [0, 4, 7])),
        bass_pc=bass_pc,
        bass_name=bass_name,
    )


def spell_midi(
    midi: int,
    key_sig: str = "C major",
    chord: Optional[ChordInfo] = None,
) -> Tuple[str, int, int, str]:
    """
    Spell a MIDI pitch with key- and chord-aware enharmonic spelling.
    Returns (step_letter, alter, xml_octave, lilypond_pitch_str).
    """
    midi = max(21, min(108, int(round(midi))))
    pc = midi % 12
    octave = (midi // 12) - 1  # C4 = 60 -> octave 4

    fifths, prefer_flats, _, _, tonic_pc, is_minor = get_key_meta(key_sig)

    # Chord-local spelling override (e.g. Bb chord uses flats, F# chord uses sharps)
    use_flats = prefer_flats
    if chord is not None:
        if "b" in chord.root_name or chord.root_name in ("F",):
            use_flats = True
        elif "#" in chord.root_name or chord.root_name in ("E", "B", "A", "D"):
            use_flats = False
        # In minor keys, raised leading tone (tonic_pc - 1) is almost always sharp unless tonic is C/F/Bb/Eb/Ab
        if is_minor and pc == (tonic_pc - 1) % 12 and tonic_pc in (9, 4, 11, 6, 1, 8, 2):
            use_flats = False

    table = FLAT_SPELLING if use_flats else SHARP_SPELLING
    step, alter, ly_base = table[pc]

    # LilyPond absolute octave marks: C3 = c, C4 = c', C5 = c'', C2 = c,
    ly_oct_diff = octave - 3
    if ly_oct_diff > 0:
        ly_oct = "'" * ly_oct_diff
    elif ly_oct_diff < 0:
        ly_oct = "," * (-ly_oct_diff)
    else:
        ly_oct = ""

    return step, alter, octave, f"{ly_base}{ly_oct}"


def enforce_hand_span(
    pitches: List[int],
    max_span: int = 14,
    keep_top: bool = True,
) -> Tuple[List[int], bool]:
    """
    Ensure a simultaneous chord is ergonomically playable by one hand.
    Returns (adjusted_sorted_pitches, should_arpeggiate).
    max_span: 12 = octave, 14 = 9th, 16 = 10th.
    """
    unique = sorted({max(21, min(108, int(p))) for p in pitches})
    if len(unique) <= 1:
        return unique, False

    span = unique[-1] - unique[0]
    if span <= max_span:
        return unique, False

    # Moderately wide chord (up to 4 semitones over hand span) -> mark arpeggiated roll
    if span <= max_span + 4 and len(unique) <= 4:
        return unique, True

    # Otherwise fold extreme notes inward by octave while preserving the top (melody) or bottom (bass)
    if keep_top:
        top = unique[-1]
        adjusted = [top]
        for p in unique[:-1]:
            while top - p > max_span:
                p += 12
            if p < top:
                adjusted.append(p)
        adjusted = sorted(set(adjusted))
        if len(adjusted) > 4:
            adjusted = [adjusted[0]] + adjusted[-3:]
        return adjusted, (adjusted[-1] - adjusted[0] > max_span)
    else:
        bottom = unique[0]
        adjusted = [bottom]
        for p in unique[1:]:
            while p - bottom > max_span:
                p -= 12
            if p > bottom:
                adjusted.append(p)
        adjusted = sorted(set(adjusted))
        if len(adjusted) > 4:
            adjusted = adjusted[:3] + [adjusted[-1]]
        return adjusted, (adjusted[-1] - adjusted[0] > max_span)


def closest_chord_tone(
    target_midi: int,
    chord: ChordInfo,
    min_midi: int = 36,
    max_midi: int = 84,
) -> int:
    """Find nearest pitch matching one of chord's pitch classes within [min_midi, max_midi]."""
    pcs = {(chord.root_pc + iv) % 12 for iv in chord.intervals}
    best = target_midi
    best_dist = 999
    for m in range(max(21, min_midi), min(108, max_midi) + 1):
        if m % 12 in pcs:
            d = abs(m - target_midi)
            if d < best_dist:
                best_dist = d
                best = m
    return best


def pc_name(pc: int, prefer_flats: bool = False) -> str:
    sharps = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    flats = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
    return (flats if prefer_flats else sharps)[pc % 12]
