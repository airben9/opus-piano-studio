"""
Stage 2: Extensible Style- & Difficulty-Conditioned Piano Arrangement Engine.

Built-in style priority order:
  1. ghibli  - Studio Ghibli / Joe Hisaishi (quartal/add9 colors, sweeping LH arpeggios, lyrical RH)
  2. chopin  - Frédéric Chopin (Romantic nocturne/waltz LH, cantabile RH + inner voice, filigree)
  3. jazz    - Jazz Solo Piano (Bill Evans rootless voicings, walking bass / stride, reharmonization)
  4. mozart  - W. A. Mozart (Classical Sonata, Alberti bass, crisp slurs/staccato, transparent voicing)
  5. pop     - Modern Pop Ballad / Concert Piano Cover (intimate verse -> octave/arpeggio climax)

Plus full extensibility: users can define Custom Style Profiles (stored in Firestore) or register
future neural LoRA checkpoints via the same style schema.
"""

from __future__ import annotations
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from music_theory import (
    ChordInfo,
    closest_chord_tone,
    enforce_hand_span,
    get_key_meta,
    get_scale_pcs,
    parse_chord,
)


@dataclass
class StyleSpec:
    id: str
    name: str
    composer_ref: str
    subtitle: str
    harmony_color: str   # modal_quartal | romantic_chromatic | jazz_extended | classical_diatonic | pop_modern
    lh_pattern: str      # sweeping_arpeggio | nocturne_wide | walking_shell | alberti_classical | rhythmic_ballad | stride
    ornamentation: float # 0.0 - 1.0
    rubato_feel: float   # 0.0 - 1.0
    tempo_label: str
    default_pedal: bool
    accent_color: str


# Built-in styles in exact user-requested priority order
BUILTIN_STYLES: List[StyleSpec] = [
    StyleSpec(
        id="ghibli",
        name="Studio Ghibli",
        composer_ref="Joe Hisaishi Idiom",
        subtitle="Warm add9 & quartal voicings, nostalgic lyrical right hand, sweeping left-hand arpeggios",
        harmony_color="modal_quartal",
        lh_pattern="sweeping_arpeggio",
        ornamentation=0.55,
        rubato_feel=0.75,
        tempo_label="Andante nostalgico",
        default_pedal=True,
        accent_color="#4E7A66",
    ),
    StyleSpec(
        id="chopin",
        name="Chopin",
        composer_ref="Romantic Nocturne & Waltz",
        subtitle="Cantabile melody with singing inner voice, wide sweeping Romantic bass, expressive filigree",
        harmony_color="romantic_chromatic",
        lh_pattern="nocturne_wide",
        ornamentation=0.80,
        rubato_feel=0.90,
        tempo_label="Andante espressivo, rubato",
        default_pedal=True,
        accent_color="#8C4A4A",
    ),
    StyleSpec(
        id="jazz",
        name="Jazz Solo",
        composer_ref="Bill Evans & Modern Solo",
        subtitle="Reharmonized 9th/13th extensions, rootless A/B voicings, walking bass & syncopated comping",
        harmony_color="jazz_extended",
        lh_pattern="walking_shell",
        ornamentation=0.65,
        rubato_feel=0.60,
        tempo_label="Medium Swing",
        default_pedal=True,
        accent_color="#3E5C76",
    ),
    StyleSpec(
        id="mozart",
        name="Mozart",
        composer_ref="Classical Sonata",
        subtitle="Transparent Alberti bass & broken triads, crisp phrasing, balanced voice leading & scale fills",
        harmony_color="classical_diatonic",
        lh_pattern="alberti_classical",
        ornamentation=0.45,
        rubato_feel=0.25,
        tempo_label="Allegro grazioso",
        default_pedal=False,
        accent_color="#9A7438",
    ),
    StyleSpec(
        id="pop",
        name="Pop Concert",
        composer_ref="Modern Ballad & Cover",
        subtitle="Intimate sparse verse building into rhythmic chorus, octave melodies & driving concert arpeggios",
        harmony_color="pop_modern",
        lh_pattern="rhythmic_ballad",
        ornamentation=0.50,
        rubato_feel=0.50,
        tempo_label="Moderato con sentimento",
        default_pedal=True,
        accent_color="#6B5B7B",
    ),
]

STYLE_MAP: Dict[str, StyleSpec] = {s.id: s for s in BUILTIN_STYLES}


def list_builtin_styles() -> List[Dict[str, Any]]:
    return [
        {
            "id": s.id,
            "name": s.name,
            "composerRef": s.composer_ref,
            "subtitle": s.subtitle,
            "harmonyColor": s.harmony_color,
            "lhPattern": s.lh_pattern,
            "ornamentation": s.ornamentation,
            "rubatoFeel": s.rubato_feel,
            "tempoLabel": s.tempo_label,
            "defaultPedal": s.default_pedal,
            "accentColor": s.accent_color,
            "builtin": True,
        }
        for s in BUILTIN_STYLES
    ]


def resolve_style(style_id: str, custom_style: Optional[Dict[str, Any]] = None) -> StyleSpec:
    if custom_style:
        base = STYLE_MAP.get(custom_style.get("baseStyle", "ghibli"), BUILTIN_STYLES[0])
        return StyleSpec(
            id=style_id,
            name=custom_style.get("name", base.name),
            composer_ref=f"Custom ({base.name} Base)",
            subtitle=custom_style.get("subtitle", base.subtitle),
            harmony_color=custom_style.get("harmonyColor", base.harmony_color),
            lh_pattern=custom_style.get("lhPattern", base.lh_pattern),
            ornamentation=float(custom_style.get("ornamentation", base.ornamentation)),
            rubato_feel=float(custom_style.get("rubatoFeel", base.rubato_feel)),
            tempo_label=custom_style.get("tempoLabel", base.tempo_label),
            default_pedal=base.default_pedal,
            accent_color="#9A7438",
        )
    return STYLE_MAP.get(style_id, BUILTIN_STYLES[0])


def _enrich_chord_for_style(chord: ChordInfo, style: StyleSpec, henle: int, energy: float) -> ChordInfo:
    """Apply style-idiomatic harmonic enrichment (Ghibli add9/maj7, Jazz 9/13, Chopin chromatic)."""
    ivs = list(chord.intervals)
    qual = chord.quality

    if style.harmony_color == "modal_quartal":  # Ghibli / Joe Hisaishi
        if henle >= 3:
            if qual == "maj" and 14 not in ivs:
                ivs.append(14)  # add9 sparkle
                if energy < 0.65 and 11 not in ivs:
                    ivs.append(11)  # lush maj7 color in lyrical passages
            elif qual == "min" and 10 not in ivs:
                ivs.append(10)  # m7
                if henle >= 5:
                    ivs.append(14)  # m9 warmth
            elif qual == "7" and henle >= 5 and 14 not in ivs:
                ivs.append(14)  # 9th dominant

    elif style.harmony_color == "jazz_extended":  # Jazz Solo Piano
        if qual == "maj":
            ivs = [0, 4, 7, 11] + ([14] if henle >= 4 else []) + ([21] if henle >= 7 else [])
        elif qual == "min":
            ivs = [0, 3, 7, 10] + ([14] if henle >= 4 else [])
        elif qual == "7":
            ivs = [0, 4, 7, 10] + ([14] if henle >= 4 else []) + ([21] if henle >= 6 else [])
        elif qual == "dim":
            ivs = [0, 3, 6, 9]
        elif qual == "m7" and henle >= 5 and 14 not in ivs:
            ivs.append(14)
        elif qual == "maj7" and henle >= 5 and 14 not in ivs:
            ivs.append(14)

    elif style.harmony_color == "romantic_chromatic":  # Chopin
        if henle >= 5:
            if qual == "7" and 14 not in ivs and energy > 0.6:
                ivs.append(14)  # dominant 9th tension
            elif qual == "min" and energy > 0.7 and 10 not in ivs:
                ivs.append(10)

    elif style.harmony_color == "pop_modern":  # Pop Concert
        if henle >= 4 and qual in ("maj", "min") and 14 not in ivs and energy > 0.45:
            ivs.append(14)

    # classical_diatonic (Mozart) deliberately stays pure triads / dominant 7ths!
    return ChordInfo(
        symbol=chord.symbol,
        root_name=chord.root_name,
        root_pc=chord.root_pc,
        quality=qual,
        intervals=sorted(set(ivs)),
        bass_pc=chord.bass_pc,
        bass_name=chord.bass_name,
    )


def _bass_midi(pc: int, low: int = 36, high: int = 47) -> int:
    """Place bass pitch class cleanly in the resonant piano bass register (C2-B2 by default)."""
    m = low + ((pc - low) % 12)
    while m > high:
        m -= 12
    while m < low:
        m += 12
    return m


def _build_chord_voicing_in_range(
    chord: ChordInfo,
    low: int,
    high: int,
    max_notes: int = 4,
    include_root: bool = True,
) -> List[int]:
    """Generate sorted chord pitches inside [low, high]."""
    pcs = []
    for iv in chord.intervals:
        if not include_root and iv % 12 == 0:
            continue
        pc = (chord.root_pc + iv) % 12
        if pc not in pcs:
            pcs.append(pc)
    if not pcs:
        pcs = [(chord.root_pc + iv) % 12 for iv in chord.intervals[:3]]

    notes: List[int] = []
    for m in range(low, high + 1):
        if m % 12 in pcs:
            notes.append(m)
    if not notes:
        return [closest_chord_tone((low + high) // 2, chord, low, high)]

    # Pick balanced spacing up to max_notes
    if len(notes) <= max_notes:
        return notes
    # Prioritize distinct pitch classes around center of range
    center = (low + high) // 2
    ranked = sorted(notes, key=lambda n: abs(n - center))
    chosen: List[int] = []
    used_pcs = set()
    for n in ranked:
        if len(chosen) >= max_notes:
            break
        if n % 12 not in used_pcs:
            chosen.append(n)
            used_pcs.add(n % 12)
    return sorted(chosen)


def _dynamic_for_bar(energy: float, prev_energy: Optional[float], section: str) -> Tuple[Optional[str], Optional[str]]:
    """Map bar energy & section to realistic Urtext dynamic marking & hairpin."""
    if energy < 0.30:
        dyn = "p"
    elif energy < 0.48:
        dyn = "mp"
    elif energy < 0.68:
        dyn = "mf"
    elif energy < 0.85:
        dyn = "f"
    else:
        dyn = "ff"

    hairpin = None
    if prev_energy is not None:
        if energy - prev_energy > 0.14:
            hairpin = "<"
        elif prev_energy - energy > 0.14:
            hairpin = ">"

    return dyn, hairpin


def _generate_lh_segment(
    chord: ChordInfo,
    next_chord: ChordInfo,
    start_tick: int,
    seg_ticks: int,
    beats_per_bar: int,
    style: StyleSpec,
    henle: int,
    energy: float,
    max_span: int,
    scale_pcs: List[int],
    is_last_bar: bool,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Generate expressive, style-idiomatic Left Hand Voice 1 (and optional Voice 2 sustained bass)
    for a chord span [start_tick, start_tick + seg_ticks).
    """
    lh_v1: List[Dict[str, Any]] = []
    lh_v2: List[Dict[str, Any]] = []

    bass = _bass_midi(chord.bass_pc, 34 if energy > 0.7 else 38, 47 if energy > 0.7 else 50)
    fifth = bass + ((chord.root_pc + 7 - bass) % 12)
    if fifth - bass < 5:
        fifth += 12
    third_iv = 3 if "m" in chord.quality or "dim" in chord.quality else 4
    tenth = bass + 12 + ((chord.root_pc + third_iv - bass) % 12)
    if tenth > 67:
        tenth -= 12
    ninth = bass + 12 + ((chord.root_pc + 2 - bass) % 12)
    seventh_iv = 11 if "maj7" in chord.quality or "maj9" in chord.quality else 10
    seventh = bass + ((chord.root_pc + seventh_iv - bass) % 12)
    if seventh - bass < 8:
        seventh += 12
    octave_bass = bass + 12

    # Final bar cadence: resonant full arpeggiated resolution
    if is_last_bar and seg_ticks >= 8:
        final_chord = [bass, fifth, octave_bass]
        if henle >= 5 and energy < 0.7:
            final_chord.append(tenth)
        pitches, arp = enforce_hand_span(final_chord, max_span, keep_top=False)
        lh_v1.append({"start": start_tick, "dur": seg_ticks, "pitches": pitches, "arpeggiate": arp or (henle >= 4)})
        return lh_v1, lh_v2

    # Henle 1-2 (Beginner): clean, steady harmonic foundation
    if henle <= 2:
        if seg_ticks >= 8:
            mid = _build_chord_voicing_in_range(chord, 48, 59, max_notes=2)
            pitches, arp = enforce_hand_span([bass] + mid[:1], min(max_span, 10), keep_top=False)
            lh_v1.append({"start": start_tick, "dur": seg_ticks, "pitches": pitches, "arpeggiate": False})
        else:
            lh_v1.append({"start": start_tick, "dur": seg_ticks, "pitches": [bass], "arpeggiate": False})
        return lh_v1, lh_v2

    pattern = style.lh_pattern

    # 1. STUDIO GHIBLI — Sweeping rolling arpeggios (1 - 5 - 9 - 10 - 12) & warm open tenths
    if pattern == "sweeping_arpeggio":
        if henle >= 7 and energy >= 0.70 and seg_ticks >= 8:
            # Shimmering 16th/8th sweeping orchestral-piano wave across 1.5 octaves
            arp_seq = [bass, fifth, octave_bass, ninth, tenth, octave_bass + 7, tenth, ninth]
            step = 2  # 8th notes for lyrical clarity; 16ths in peak climaxes at Grade 8-9
            if henle >= 8 and energy >= 0.84:
                step = 1
                arp_seq = [bass, fifth, octave_bass, ninth, tenth, fifth + 12, tenth, ninth,
                           octave_bass, fifth, ninth, tenth, fifth + 12, tenth, ninth, fifth]
            idx = 0
            t = start_tick
            while t < start_tick + seg_ticks:
                dur = min(step, start_tick + seg_ticks - t)
                p = arp_seq[idx % len(arp_seq)]
                p = max(31, min(69, p))
                lh_v1.append({"start": t, "dur": dur, "pitches": [p], "arpeggiate": False})
                t += dur
                idx += 1
        elif beats_per_bar == 3 and seg_ticks == 12:
            # Signature Hisaishi waltz arpeggio (e.g. Merry-Go-Round / Meadow Waltz)
            if henle >= 5:
                seq = [bass, fifth, ninth, tenth, fifth + 12, tenth]
                for i, p in enumerate(seq):
                    lh_v1.append({"start": start_tick + i * 2, "dur": 2, "pitches": [max(33, min(68, p))], "arpeggiate": False})
            else:
                mid = _build_chord_voicing_in_range(chord, 48, 60, max_notes=2)
                p_mid, _ = enforce_hand_span(mid, max_span, keep_top=False)
                lh_v1.append({"start": start_tick, "dur": 4, "pitches": [bass], "arpeggiate": False})
                lh_v1.append({"start": start_tick + 4, "dur": 4, "pitches": p_mid, "arpeggiate": False})
                lh_v1.append({"start": start_tick + 8, "dur": 4, "pitches": p_mid, "arpeggiate": False})
        else:
            # Flowing 8th-note Ghibli wave
            seq = [bass, fifth, octave_bass, ninth if henle >= 4 else tenth,
                   tenth, fifth + 12 if henle >= 6 else octave_bass, tenth, fifth]
            idx = 0
            t = start_tick
            while t < start_tick + seg_ticks:
                dur = min(2, start_tick + seg_ticks - t)
                p = max(33, min(67, seq[idx % len(seq)]))
                lh_v1.append({"start": t, "dur": dur, "pitches": [p], "arpeggiate": False})
                t += dur
                idx += 1
        return lh_v1, lh_v2

    # 2. CHOPIN — Romantic Nocturne wide broken chords / Chopin Waltz LH
    if pattern == "nocturne_wide":
        deep_bass = _bass_midi(chord.bass_pc, 28 if (henle >= 7 and energy > 0.78) else 34, 44)
        mid_chord = _build_chord_voicing_in_range(chord, 48, 61, max_notes=3 if henle >= 5 else 2)
        mid_chord, mid_arp = enforce_hand_span(mid_chord, max_span, keep_top=False)

        if beats_per_bar == 3 and seg_ticks == 12:
            # Classic Chopin Waltz LH: resonant bass on 1, warm chord on 2 & 3 (or broken arpeggio in climaxes)
            b_notes = [deep_bass, deep_bass + 12] if (henle >= 7 and energy > 0.78) else [deep_bass]
            b_notes, _ = enforce_hand_span(b_notes, max_span, keep_top=False)
            lh_v1.append({"start": start_tick, "dur": 4, "pitches": b_notes, "arpeggiate": False})
            lh_v1.append({"start": start_tick + 4, "dur": 4, "pitches": mid_chord, "arpeggiate": False, "staccato": energy < 0.7})
            lh_v1.append({"start": start_tick + 8, "dur": 4, "pitches": mid_chord, "arpeggiate": False, "staccato": energy < 0.7})
        else:
            # Classic Chopin Nocturne LH: low bass -> 5th -> 10th -> upper chord tone sweeping across bar
            low_b = deep_bass
            p5 = low_b + ((chord.root_pc + 7 - low_b) % 12)
            if p5 - low_b < 6:
                p5 += 12
            p8 = low_b + 12
            p10 = low_b + 12 + ((chord.root_pc + third_iv - low_b) % 12)
            p12 = p5 + 12
            if henle >= 6 and energy > 0.65:
                # Lush wide Romantic Nocturne pattern with double-note top
                top_pair, _ = enforce_hand_span([p10, p12], max_span, keep_top=False)
                seq_p = [[low_b], [p5], [p10], top_pair, [p8], [p10], [p12], [p10]]
            else:
                seq_p = [[low_b], [p5], [p8], [p10], [p5], [p8], [p10], [p8]]
            t = start_tick
            idx = 0
            while t < start_tick + seg_ticks:
                dur = min(2, start_tick + seg_ticks - t)
                ps = [max(28, min(66, x)) for x in seq_p[idx % len(seq_p)]]
                lh_v1.append({"start": t, "dur": dur, "pitches": ps, "arpeggiate": False})
                t += dur
                idx += 1
        return lh_v1, lh_v2

    # 3. JAZZ SOLO — Bill Evans Rootless Voicings + Walking Bass / Shell Voicings
    if pattern in ("walking_shell", "stride"):
        if pattern == "stride" or (henle >= 7 and energy > 0.75):
            # Stride / energetic jazz LH: bass on 1 & 3, rootless/shell chord on 2 & 4
            rootless = _build_chord_voicing_in_range(chord, 48, 63, max_notes=3, include_root=False)
            rootless, _ = enforce_hand_span(rootless, max_span, keep_top=False)
            t = start_tick
            beat_i = 0
            while t < start_tick + seg_ticks:
                dur = min(4, start_tick + seg_ticks - t)
                if beat_i % 2 == 0:
                    p = bass if beat_i == 0 else fifth
                    lh_v1.append({"start": t, "dur": dur, "pitches": [max(33, min(55, p))], "arpeggiate": False})
                else:
                    lh_v1.append({"start": t, "dur": dur, "pitches": rootless, "arpeggiate": False, "staccato": True})
                t += dur
                beat_i += 1
        elif henle >= 5 and seg_ticks >= 8:
            # Walking Jazz Bass leading smoothly into next chord's root!
            next_bass = _bass_midi(next_chord.bass_pc, 36, 48)
            n_beats = seg_ticks // 4
            walk = [bass]
            if n_beats >= 2:
                walk.append(closest_chord_tone(bass + 4, chord, 36, 52))
            if n_beats >= 3:
                walk.append(fifth if abs(fifth - bass) <= 9 else bass + 7)
            if n_beats >= 4:
                # Chromatic approach note (half-step above or below next chord root!)
                approach = next_bass - 1 if abs(walk[-1] - (next_bass - 1)) <= abs(walk[-1] - (next_bass + 1)) else next_bass + 1
                walk.append(max(33, min(55, approach)))
            for i in range(n_beats):
                t = start_tick + i * 4
                dur = min(4, start_tick + seg_ticks - t)
                p = walk[i % len(walk)]
                # On beat 1, occasionally add warm shell (root + 7th or root + 3rd)
                if i == 0 and energy < 0.65:
                    shell, arp = enforce_hand_span([p, seventh], max_span, keep_top=False)
                    lh_v1.append({"start": t, "dur": dur, "pitches": shell, "arpeggiate": arp})
                else:
                    lh_v1.append({"start": t, "dur": dur, "pitches": [p], "arpeggiate": False})
        else:
            # Bill Evans warm shell / rootless voicing held cleanly
            shell = _build_chord_voicing_in_range(chord, 45, 60, max_notes=3, include_root=(henle <= 4))
            shell, arp = enforce_hand_span([bass] + shell[:2] if henle <= 4 else shell, max_span, keep_top=False)
            lh_v1.append({"start": start_tick, "dur": seg_ticks, "pitches": shell, "arpeggiate": arp})
        return lh_v1, lh_v2

    # 4. MOZART — Authentic Classical Alberti Bass / Broken Triad
    if pattern == "alberti_classical":
        triad = _build_chord_voicing_in_range(chord, 45, 59, max_notes=3, include_root=True)
        while len(triad) < 3:
            triad.append(triad[-1] + 4)
        lo, mid, hi = triad[0], triad[1], triad[2]
        if beats_per_bar == 3 and seg_ticks == 12:
            # Classical 3/4 Alberti / broken chord (lo - mid - hi - mid - hi - mid)
            seq = [lo, mid, hi, mid, hi, mid]
            step = 2
        elif henle >= 6 and energy > 0.60:
            # Crisp 16th-note Sonata Alberti bass (lo - hi - mid - hi)!
            seq = [lo, hi, mid, hi]
            step = 1
        else:
            # Classic 8th-note Alberti bass (lo - hi - mid - hi)
            seq = [lo, hi, mid, hi]
            step = 2
        t = start_tick
        idx = 0
        while t < start_tick + seg_ticks:
            dur = min(step, start_tick + seg_ticks - t)
            lh_v1.append({"start": t, "dur": dur, "pitches": [seq[idx % len(seq)]], "arpeggiate": False})
            t += dur
            idx += 1
        return lh_v1, lh_v2

    # 5. POP CONCERT / BALLAD — Sparse intimate verse -> driving rhythmic/arpeggio chorus
    if energy < 0.42:
        # Sparse open-fifth sustained ballad bass
        pitches, arp = enforce_hand_span([bass, fifth, octave_bass] if henle >= 4 else [bass, fifth], max_span, keep_top=False)
        lh_v1.append({"start": start_tick, "dur": seg_ticks, "pitches": pitches, "arpeggiate": arp})
    elif energy < 0.72:
        # Flowing pop 1-5-8-5-9-8 pattern
        seq = [bass, fifth, octave_bass, fifth, tenth if henle >= 5 else octave_bass, fifth, octave_bass, fifth]
        t = start_tick
        idx = 0
        while t < start_tick + seg_ticks:
            dur = min(2, start_tick + seg_ticks - t)
            lh_v1.append({"start": t, "dur": dur, "pitches": [max(31, min(66, seq[idx % len(seq)]))], "arpeggiate": False})
            t += dur
            idx += 1
    else:
        # Dramatic Concert Pop Cover Chorus: deep octave hit + sweeping 8th/16th power arpeggio!
        low_oct = [bass - 12, bass] if (bass >= 41 and henle >= 6) else [bass, octave_bass]
        low_oct, _ = enforce_hand_span(low_oct, max_span, keep_top=False)
        lh_v1.append({"start": start_tick, "dur": 2, "pitches": low_oct, "arpeggiate": False})
        seq = [fifth, octave_bass, tenth, fifth + 12, tenth, octave_bass, fifth]
        t = start_tick + 2
        idx = 0
        step = 1 if (henle >= 8 and energy >= 0.85) else 2
        while t < start_tick + seg_ticks:
            dur = min(step, start_tick + seg_ticks - t)
            p = max(31, min(68, seq[idx % len(seq)]))
            lh_v1.append({"start": t, "dur": dur, "pitches": [p], "arpeggiate": False})
            t += dur
            idx += 1

    return lh_v1, lh_v2


def _arrange_rh_measure(
    melody_notes: List[Dict[str, Any]],
    chords_with_spans: List[Tuple[int, int, ChordInfo]],
    bar_ticks: int,
    style: StyleSpec,
    henle: int,
    energy: float,
    max_span: int,
    scale_pcs: List[int],
    is_last_bar: bool,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Generate Right Hand Voice 1 (cantabile melody / chords / octaves / ornaments)
    and optional Voice 2 (independent singing inner harmony for Chopin/Ghibli/Jazz at Henle >= 5).
    """
    rh_v1: List[Dict[str, Any]] = []
    rh_v2: List[Dict[str, Any]] = []

    def chord_at(tick: int) -> ChordInfo:
        for s, e, ch in chords_with_spans:
            if s <= tick < e:
                return ch
        return chords_with_spans[0][2]

    # If a bar has no vocal melody (e.g. instrumental intro/bridge), create a tasteful piano motif!
    if not melody_notes:
        for s, e, ch in chords_with_spans:
            seg = e - s
            voicing = _build_chord_voicing_in_range(ch, 60, 76, max_notes=3 if henle >= 4 else 2)
            voicing, arp = enforce_hand_span(voicing, max_span, keep_top=True)
            if style.id == "ghibli" and seg >= 8 and henle >= 4:
                # Delicate upper-register Ghibli bell/music-box motif
                bell = _build_chord_voicing_in_range(ch, 67, 81, max_notes=3)
                step = 4 if seg >= 12 else 2
                t = s
                i = 0
                while t < e:
                    d = min(step, e - t)
                    rh_v1.append({"start": t, "dur": d, "pitches": [bell[i % len(bell)]], "arpeggiate": False})
                    t += d
                    i += 1
            else:
                rh_v1.append({"start": s, "dur": seg, "pitches": voicing, "arpeggiate": arp or (style.id in ("ghibli", "chopin"))})
        return rh_v1, rh_v2

    # Sort & clamp melody notes cleanly without overlaps
    sorted_mel = sorted(melody_notes, key=lambda n: int(n["start"]))
    cleaned_mel: List[Dict[str, Any]] = []
    cursor = 0
    for n in sorted_mel:
        st = max(cursor, int(n["start"]))
        if st >= bar_ticks:
            break
        dur = min(int(n["dur"]), bar_ticks - st)
        if dur <= 0:
            continue
        cleaned_mel.append({"start": st, "dur": dur, "midi": int(n["midi"])})
        cursor = st + dur

    # Phrase slurs across consecutive melody notes in the bar
    for idx, mn in enumerate(cleaned_mel):
        st = mn["start"]
        dur = mn["dur"]
        top_p = mn["midi"]
        ch = chord_at(st)
        is_strong_beat = (st % 4 == 0)
        is_first = (idx == 0)
        is_last = (idx == len(cleaned_mel) - 1)

        # Raise melody an octave in dramatic Ghibli/Pop/Chopin climaxes at high Henle if sitting low
        if henle >= 6 and energy >= 0.80 and top_p < 72 and style.id in ("ghibli", "pop", "chopin"):
            top_p += 12

        pitches = [top_p]
        arp = False
        staccato = False

        # --- Style & Henle-calibrated RH voicing ---
        if henle >= 3:
            # Find warm harmony notes beneath top melody note
            harmony_pool = _build_chord_voicing_in_range(ch, max(55, top_p - max_span), top_p - 2, max_notes=4)
            # Filter out dissonant minor 2nds right beneath the melody
            harmony_pool = [h for h in harmony_pool if (top_p - h) not in (1, 2)]

            if style.id == "ghibli":
                # Lush 3rds/6ths in verses; sweeping full octaves + inner add9 chord in Chorus!
                if henle >= 7 and energy >= 0.75 and (is_strong_beat or dur >= 4):
                    pitches = [top_p - 12, top_p] + (harmony_pool[-1:] if harmony_pool else [])
                elif henle >= 5 and (is_strong_beat or dur >= 4) and harmony_pool:
                    pitches = harmony_pool[-2:] + [top_p] if energy >= 0.6 else [harmony_pool[-1], top_p]
                elif is_strong_beat and harmony_pool:
                    pitches = [harmony_pool[-1], top_p]

            elif style.id == "chopin":
                # Singing cantabile top line; Romantic inner chords & octave climaxes
                if henle >= 7 and energy >= 0.78 and (is_strong_beat or dur >= 4):
                    pitches = [top_p - 12, top_p] + (harmony_pool[-1:] if harmony_pool else [])
                    arp = (dur >= 6 and is_strong_beat)
                elif henle >= 5 and is_strong_beat and harmony_pool:
                    # Keep Voice 1 singing cleanly; put subtle inner harmony into Voice 2 on long notes!
                    if dur >= 6 and len(harmony_pool) >= 2:
                        rh_v2.append({
                            "start": st,
                            "dur": dur // 2,
                            "pitches": [harmony_pool[-1]],
                            "arpeggiate": False,
                        })
                        rh_v2.append({
                            "start": st + dur // 2,
                            "dur": dur - dur // 2,
                            "pitches": [harmony_pool[-2]],
                            "arpeggiate": False,
                        })
                    else:
                        pitches = [harmony_pool[-1], top_p]
                elif henle >= 4 and is_strong_beat and harmony_pool:
                    pitches = [harmony_pool[-1], top_p]

            elif style.id == "jazz":
                # Bill Evans lush 3-4 note closed/drop-2 chord voicings beneath the melody on strong beats!
                jazz_pool = _build_chord_voicing_in_range(ch, max(53, top_p - max_span), top_p - 2, max_notes=4, include_root=False)
                jazz_pool = [h for h in jazz_pool if (top_p - h) >= 2]
                if henle >= 5 and (is_strong_beat or dur >= 4) and jazz_pool:
                    take = 3 if henle >= 7 else 2
                    pitches = jazz_pool[-take:] + [top_p]
                    arp = (dur >= 8 and henle >= 6)
                elif is_strong_beat and jazz_pool:
                    pitches = [jazz_pool[-1], top_p]

            elif style.id == "mozart":
                # Clean transparent Mozart: single singing melody with occasional sweet 3rds/6ths & crisp staccato
                if henle >= 5 and is_strong_beat and energy > 0.65 and harmony_pool:
                    # Prefer sweet 3rd or 6th below melody
                    sweet = [h for h in harmony_pool if (top_p - h) in (3, 4, 8, 9)]
                    if sweet:
                        pitches = [sweet[-1], top_p]
                staccato = (dur == 2 and not is_first and idx % 2 == 1)

            elif style.id == "pop":
                # Pop Concert: clean lyrical opening -> soaring octaves + thick chords in Chorus!
                if henle >= 6 and energy >= 0.72:
                    pitches = [top_p - 12, top_p] + (harmony_pool[-1:] if (henle >= 7 and harmony_pool and is_strong_beat) else [])
                elif henle >= 4 and energy >= 0.48 and is_strong_beat and harmony_pool:
                    pitches = [harmony_pool[-1], top_p]

        # Enforce ergonomic pianist hand span!
        pitches, auto_arp = enforce_hand_span(pitches, max_span, keep_top=True)
        arp = arp or auto_arp

        # Chopin / Mozart / Ghibli melodic ornamentation on long sustained melody notes (Henle >= 7)
        if (
            henle >= 7
            and dur >= 8
            and not is_last_bar
            and style.ornamentation >= 0.55
            and style.id in ("chopin", "mozart", "ghibli")
        ):
            # Split long sustained note into main note + graceful scalar turnaround leading to next note
            main_dur = dur - 4
            rh_v1.append({
                "start": st,
                "dur": main_dur,
                "pitches": pitches,
                "arpeggiate": arp,
                "slur_start": is_first,
                "slur_end": False,
                "staccato": False,
            })
            # Build 2 graceful 8th-note or 4 16th-note filigree passing notes in key
            next_p = cleaned_mel[idx + 1]["midi"] if (idx + 1) < len(cleaned_mel) else top_p
            direction = 1 if next_p >= top_p else -1
            step_size = 1 if (henle >= 8 and style.id in ("chopin", "mozart")) else 2
            n_orn = 4 // step_size
            cur_p = top_p
            for oi in range(n_orn):
                # Step along diatonic scale toward neighbor / next pitch
                cand = cur_p + direction
                while cand % 12 not in scale_pcs and 55 <= cand <= 90:
                    cand += direction
                cur_p = max(58, min(88, cand))
                rh_v1.append({
                    "start": st + main_dur + oi * step_size,
                    "dur": step_size,
                    "pitches": [cur_p],
                    "arpeggiate": False,
                    "slur_start": False,
                    "slur_end": (is_last and oi == n_orn - 1),
                    "staccato": False,
                })
        else:
            rh_v1.append({
                "start": st,
                "dur": dur,
                "pitches": pitches,
                "arpeggiate": arp,
                "slur_start": (is_first and len(cleaned_mel) > 1),
                "slur_end": (is_last and len(cleaned_mel) > 1),
                "staccato": staccato,
            })

    return rh_v1, rh_v2


def arrange_lead_sheet(
    lead_sheet: Dict[str, Any],
    style_id: str = "ghibli",
    henle_grade: int = 6,
    max_hand_span: int = 14,
    pedal_markings: Optional[bool] = None,
    custom_style: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Transform a Structured Lead Sheet into a full multi-voice Grand Staff Piano Arrangement.
    """
    style = resolve_style(style_id, custom_style)
    henle = max(1, min(9, int(henle_grade)))
    max_span = max(10, min(16, int(max_hand_span)))
    use_pedal = style.default_pedal if pedal_markings is None else bool(pedal_markings)

    key_sig = lead_sheet.get("keySignature", "C major")
    tempo_bpm = int(lead_sheet.get("tempoBpm", 96))
    beats_per_bar = int(lead_sheet.get("beatsPerBar", 4))
    ticks_per_beat = int(lead_sheet.get("ticksPerBeat", 4))
    bar_ticks = beats_per_bar * ticks_per_beat
    scale_pcs = get_scale_pcs(key_sig, harmonic=True)
    raw_measures = lead_sheet.get("measures", [])
    n_bars = len(raw_measures)

    # Pre-parse enriched chords per bar for smooth lookahead (e.g. jazz walking bass)
    parsed_bars: List[List[Tuple[int, int, ChordInfo]]] = []
    for bar in raw_measures:
        energy = float(bar.get("energy", 0.55))
        bar_chords = bar.get("chords") or [{"beat": 0, "symbol": "C"}]
        bar_chords = sorted(bar_chords, key=lambda c: int(c.get("beat", 0)))
        spans: List[Tuple[int, int, ChordInfo]] = []
        for ci, c_obj in enumerate(bar_chords):
            st = max(0, min(bar_ticks - 1, int(c_obj.get("beat", 0)) * ticks_per_beat))
            en = (
                max(st + 1, min(bar_ticks, int(bar_chords[ci + 1].get("beat", beats_per_bar)) * ticks_per_beat))
                if (ci + 1) < len(bar_chords)
                else bar_ticks
            )
            base_ch = parse_chord(c_obj.get("symbol", ""), key_sig)
            enriched = _enrich_chord_for_style(base_ch, style, henle, energy)
            spans.append((st, en, enriched))
        if spans and spans[0][0] > 0:
            spans[0] = (0, spans[0][1], spans[0][2])
        parsed_bars.append(spans)

    arranged_measures: List[Dict[str, Any]] = []
    prev_section: Optional[str] = None
    prev_dyn: Optional[str] = None
    prev_energy: Optional[float] = None

    for bar_idx, bar in enumerate(raw_measures):
        energy = float(bar.get("energy", 0.55))
        section = str(bar.get("section", "Main"))
        is_last_bar = (bar_idx == n_bars - 1)
        chords_spans = parsed_bars[bar_idx]

        # Next chord lookahead
        if bar_idx + 1 < n_bars:
            next_bar_first_chord = parsed_bars[bar_idx + 1][0][2]
        else:
            next_bar_first_chord = chords_spans[-1][2]

        # Section rehearsal mark only when section changes
        rehearsal_mark = section if section != prev_section else None
        prev_section = section

        # Dynamic marking & hairpin
        dyn, hairpin = _dynamic_for_bar(energy, prev_energy, section)
        emit_dyn = dyn if (dyn != prev_dyn or rehearsal_mark is not None or bar_idx == 0) else None
        prev_dyn = dyn
        prev_energy = energy

        # Build RH Voices
        rh_v1, rh_v2 = _arrange_rh_measure(
            melody_notes=bar.get("melody", []),
            chords_with_spans=chords_spans,
            bar_ticks=bar_ticks,
            style=style,
            henle=henle,
            energy=energy,
            max_span=max_span,
            scale_pcs=scale_pcs,
            is_last_bar=is_last_bar,
        )

        # Build LH Voices per chord segment
        lh_v1: List[Dict[str, Any]] = []
        lh_v2: List[Dict[str, Any]] = []
        for ci, (st, en, ch) in enumerate(chords_spans):
            nxt_ch = chords_spans[ci + 1][2] if (ci + 1) < len(chords_spans) else next_bar_first_chord
            seg_v1, seg_v2 = _generate_lh_segment(
                chord=ch,
                next_chord=nxt_ch,
                start_tick=st,
                seg_ticks=en - st,
                beats_per_bar=beats_per_bar,
                style=style,
                henle=henle,
                energy=energy,
                max_span=max_span,
                scale_pcs=scale_pcs,
                is_last_bar=is_last_bar,
            )
            # Sustain pedal change cleanly aligned to harmonic changes
            if use_pedal and seg_v1:
                seg_v1[0]["pedal"] = "on"
                seg_v1[-1]["pedal_off"] = True
            lh_v1.extend(seg_v1)
            lh_v2.extend(seg_v2)

        arranged_measures.append({
            "number": bar_idx + 1,
            "section": section,
            "rehearsalMark": rehearsal_mark,
            "dynamic": emit_dyn,
            "hairpin": hairpin,
            "energy": energy,
            "primaryChord": chords_spans[0][2].symbol,
            "rh_v1": rh_v1,
            "rh_v2": rh_v2,
            "lh_v1": lh_v1,
            "lh_v2": lh_v2,
        })

    # Flatten playback event list for WebAudio Grand Piano engine in the browser
    playback_events: List[Dict[str, Any]] = []
    sec_per_tick = (60.0 / max(40, tempo_bpm)) / float(ticks_per_beat)
    dyn_vel = {"pp": 0.42, "p": 0.54, "mp": 0.65, "mf": 0.76, "f": 0.88, "ff": 0.96}
    cur_vel = 0.72

    for m_idx, m in enumerate(arranged_measures):
        if m["dynamic"] in dyn_vel:
            cur_vel = dyn_vel[m["dynamic"]]
        bar_offset_ticks = m_idx * bar_ticks
        for hand, voice_key, vel_scale in [
            ("rh", "rh_v1", 1.0),
            ("rh", "rh_v2", 0.76),
            ("lh", "lh_v1", 0.78),
            ("lh", "lh_v2", 0.72),
        ]:
            for ev in m[voice_key]:
                pitches = ev.get("pitches", [])
                if not pitches:
                    continue
                t_start = (bar_offset_ticks + ev["start"]) * sec_per_tick
                dur_sec = ev["dur"] * sec_per_tick
                is_arp = bool(ev.get("arpeggiate", False))
                for pi, midi_p in enumerate(pitches):
                    roll_offset = pi * 0.028 if is_arp else 0.0
                    playback_events.append({
                        "measure": m["number"],
                        "hand": hand,
                        "midi": int(midi_p),
                        "time": round(t_start + roll_offset, 4),
                        "duration": round(max(0.08, dur_sec - roll_offset), 4),
                        "velocity": round(min(1.0, cur_vel * vel_scale), 3),
                    })

    playback_events.sort(key=lambda e: (e["time"], e["midi"]))

    return {
        "title": lead_sheet.get("title", "Untitled Piece"),
        "artist": lead_sheet.get("artist", ""),
        "styleId": style.id,
        "styleName": style.name,
        "composerRef": style.composer_ref,
        "tempoLabel": style.tempo_label,
        "henleGrade": henle,
        "maxHandSpan": max_span,
        "pedalMarkings": use_pedal,
        "keySignature": key_sig,
        "tempoBpm": tempo_bpm,
        "timeSignature": f"{beats_per_bar}/4",
        "beatsPerBar": beats_per_bar,
        "ticksPerBeat": ticks_per_beat,
        "totalDurationSec": round(n_bars * bar_ticks * sec_per_tick, 2),
        "measures": arranged_measures,
        "playbackEvents": playback_events,
    }
