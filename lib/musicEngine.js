/**
 * Pure Node.js Concert Piano Arrangement, MusicXML 4.0, LilyPond 2.24,
 * and Verovio Bravura SMuFL Vector PDF Engraving Engine.
 *
 * Built-in style priority order:
 *   1. ghibli  (Studio Ghibli / Joe Hisaishi)
 *   2. chopin  (Frédéric Chopin Romantic Nocturne & Waltz)
 *   3. jazz    (Bill Evans & Modern Solo Jazz)
 *   4. mozart  (W. A. Mozart Classical Sonata)
 *   5. pop     (Modern Pop Ballad & Concert Cover)
 */

import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import PDFDocument from 'pdfkit';
import SVGtoPDF from 'svg-to-pdfkit';

const NOTE_TO_PC = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
  F: 5, 'E#': 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
};

// [fifths, preferFlats, lyTonic, lyMode, tonicPc, isMinor]
const KEY_DATABASE = {
  'C major':  [0,  false, 'c',   'major', 0,  false],
  'G major':  [1,  false, 'g',   'major', 7,  false],
  'D major':  [2,  false, 'd',   'major', 2,  false],
  'A major':  [3,  false, 'a',   'major', 9,  false],
  'E major':  [4,  false, 'e',   'major', 4,  false],
  'B major':  [5,  false, 'b',   'major', 11, false],
  'F# major': [6,  false, 'fis', 'major', 6,  false],
  'Gb major': [-6, true,  'ges', 'major', 6,  false],
  'Db major': [-5, true,  'des', 'major', 1,  false],
  'Ab major': [-4, true,  'aes', 'major', 8,  false],
  'Eb major': [-3, true,  'ees', 'major', 3,  false],
  'Bb major': [-2, true,  'bes', 'major', 10, false],
  'F major':  [-1, true,  'f',   'major', 5,  false],
  'A minor':  [0,  false, 'a',   'minor', 9,  true],
  'E minor':  [1,  false, 'e',   'minor', 4,  true],
  'B minor':  [2,  false, 'b',   'minor', 11, true],
  'F# minor': [3,  false, 'fis', 'minor', 6,  true],
  'C# minor': [4,  false, 'cis', 'minor', 1,  true],
  'G# minor': [5,  false, 'gis', 'minor', 8,  true],
  'Eb minor': [-6, true,  'ees', 'minor', 3,  true],
  'Bb minor': [-5, true,  'bes', 'minor', 10, true],
  'F minor':  [-4, true,  'f',   'minor', 5,  true],
  'C minor':  [-3, true,  'c',   'minor', 0,  true],
  'G minor':  [-2, true,  'g',   'minor', 7,  true],
  'D minor':  [-1, true,  'd',   'minor', 2,  true],
};

const SHARP_SPELLING = [
  ['C', 0, 'c'], ['C', 1, 'cis'], ['D', 0, 'd'], ['D', 1, 'dis'],
  ['E', 0, 'e'], ['F', 0, 'f'], ['F', 1, 'fis'], ['G', 0, 'g'],
  ['G', 1, 'gis'], ['A', 0, 'a'], ['A', 1, 'ais'], ['B', 0, 'b'],
];

const FLAT_SPELLING = [
  ['C', 0, 'c'], ['D', -1, 'des'], ['D', 0, 'd'], ['E', -1, 'ees'],
  ['E', 0, 'e'], ['F', 0, 'f'], ['G', -1, 'ges'], ['G', 0, 'g'],
  ['A', -1, 'aes'], ['A', 0, 'a'], ['B', -1, 'bes'], ['B', 0, 'b'],
];

const CHORD_QUALITY_INTERVALS = {
  maj: [0, 4, 7], min: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10], mMaj7: [0, 3, 7, 11], dim: [0, 3, 6], dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7],
  '7sus4': [0, 5, 7, 10], '9sus4': [0, 5, 7, 10, 14], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14],
  '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], '6/9': [0, 4, 7, 9, 14], '9': [0, 4, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14], 'maj9#11': [0, 4, 7, 11, 14, 18],
  m9: [0, 3, 7, 10, 14], m11: [0, 3, 7, 10, 14, 17],
  '13': [0, 4, 7, 10, 14, 21], '7b9': [0, 4, 7, 10, 13],
  '7#11': [0, 4, 7, 10, 14, 18], '7alt': [0, 4, 10, 13, 15, 20],
};

const DURATION_TABLE = {
  16: ['1', 'whole', 0],
  12: ['2.', 'half', 1],
  8:  ['2', 'half', 0],
  6:  ['4.', 'quarter', 1],
  4:  ['4', 'quarter', 0],
  3:  ['8.', 'eighth', 1],
  2:  ['8', 'eighth', 0],
  1:  ['16', '16th', 0],
};
const VALID_DUR_DESC = [16, 12, 8, 6, 4, 3, 2, 1];

export const BUILTIN_STYLES = [
  {
    id: 'ghibli',
    name: 'Studio Ghibli',
    composerRef: 'Joe Hisaishi Idiom',
    subtitle: 'Warm add9 & quartal voicings, modal IV->iv colors, sweeping left-hand harp arpeggios',
    harmonyColor: 'modal_quartal',
    lhPattern: 'sweeping_arpeggio',
    ornamentation: 0.55,
    rubatoFeel: 0.75,
    tempoLabel: 'Andante nostalgico',
    defaultPedal: true,
    accentColor: '#4E7A66',
    builtin: true,
  },
  {
    id: 'chopin',
    name: 'Chopin',
    composerRef: 'Romantic Nocturne & Ballade',
    subtitle: 'Cantabile melody with singing inner duet, wide Romantic bass 10ths, chromatic voice leading',
    harmonyColor: 'romantic_chromatic',
    lhPattern: 'nocturne_wide',
    ornamentation: 0.80,
    rubatoFeel: 0.90,
    tempoLabel: 'Andante espressivo, rubato',
    defaultPedal: true,
    accentColor: '#8C4A4A',
    builtin: true,
  },
  {
    id: 'jazz',
    name: 'Jazz Solo',
    composerRef: 'Bill Evans & Oscar Peterson',
    subtitle: 'ii-V & tritone reharmonization, altered 9/13 voicings, walking bass, syncopated comping & stride',
    harmonyColor: 'jazz_extended',
    lhPattern: 'walking_shell',
    ornamentation: 0.70,
    rubatoFeel: 0.60,
    tempoLabel: 'Medium Swing (Swing 8ths)',
    defaultPedal: false,
    accentColor: '#3E5C76',
    builtin: true,
  },
  {
    id: 'mozart',
    name: 'Mozart',
    composerRef: 'Classical Sonata',
    subtitle: 'Transparent Alberti bass & broken triads, crisp phrasing, balanced voice leading & scale fills',
    harmonyColor: 'classical_diatonic',
    lhPattern: 'alberti_classical',
    ornamentation: 0.45,
    rubatoFeel: 0.25,
    tempoLabel: 'Allegro grazioso',
    defaultPedal: false,
    accentColor: '#9A7438',
    builtin: true,
  },
  {
    id: 'pop',
    name: 'Pop Concert',
    composerRef: 'Modern Ballad & Cover',
    subtitle: 'Intimate sparse verse building into rhythmic chorus, octave melodies & driving concert arpeggios',
    harmonyColor: 'pop_modern',
    lhPattern: 'rhythmic_ballad',
    ornamentation: 0.50,
    rubatoFeel: 0.50,
    tempoLabel: 'Moderato con sentimento',
    defaultPedal: true,
    accentColor: '#6B5B7B',
    builtin: true,
  },
];

const STYLE_MAP = Object.fromEntries(BUILTIN_STYLES.map((s) => [s.id, s]));

function getKeyMeta(keySig) {
  const cleaned = String(keySig || 'C major').trim();
  if (KEY_DATABASE[cleaned]) return KEY_DATABASE[cleaned];
  for (const [k, v] of Object.entries(KEY_DATABASE)) {
    if (k.toLowerCase() === cleaned.toLowerCase()) return v;
  }
  return KEY_DATABASE['C major'];
}

function getScalePcs(keySig, harmonic = false) {
  const [, , , , tonicPc, isMinor] = getKeyMeta(keySig);
  const ivs = isMinor
    ? (harmonic ? [0, 2, 3, 5, 7, 8, 11] : [0, 2, 3, 5, 7, 8, 10])
    : [0, 2, 4, 5, 7, 9, 11];
  return ivs.map((iv) => (tonicPc + iv) % 12);
}

function parseChord(symbol, fallbackKey = 'C major') {
  const s = String(symbol || '').trim();
  if (!s || ['N', 'N.C.', 'NC'].includes(s.toUpperCase())) {
    const [, , , , tonicPc, isMinor] = getKeyMeta(fallbackKey);
    const rootName = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][tonicPc];
    const quality = isMinor ? 'min' : 'maj';
    return {
      symbol: `${rootName}${isMinor ? 'm' : ''}`,
      rootName,
      rootPc: tonicPc,
      quality,
      intervals: [...CHORD_QUALITY_INTERVALS[quality]],
      bassPc: tonicPc,
      bassName: rootName,
    };
  }

  let mainPart = s;
  let bassPart = null;
  if (s.includes('/')) {
    [mainPart, bassPart] = s.split('/', 2);
  }
  const m = mainPart.trim().match(/^([A-G])([#b]?)(.*)$/);
  if (!m) return parseChord('', fallbackKey);

  const rootName = m[1] + m[2];
  const rootPc = NOTE_TO_PC[rootName] ?? 0;
  const suf = m[3].trim().replace('Δ', 'maj').replace('ø', 'm7b5').replace('°', 'dim');

  let quality = 'maj';
  if (['', 'M', 'maj'].includes(suf)) quality = 'maj';
  else if (['m', 'min', '-'].includes(suf)) quality = 'min';
  else if (['maj7', 'M7'].includes(suf)) quality = 'maj7';
  else if (['maj9', 'M9'].includes(suf)) quality = 'maj9';
  else if (['m7', 'min7', '-7'].includes(suf)) quality = 'm7';
  else if (['m9', 'min9', '-9'].includes(suf)) quality = 'm9';
  else if (['mMaj7', 'mM7'].includes(suf)) quality = 'mMaj7';
  else if (['m7b5', 'min7b5', '-7b5'].includes(suf)) quality = 'm7b5';
  else if (suf === 'dim7') quality = 'dim7';
  else if (suf === 'dim') quality = 'dim';
  else if (['aug', '+'].includes(suf)) quality = 'aug';
  else if (suf === 'sus2') quality = 'sus2';
  else if (['sus4', 'sus'].includes(suf)) quality = 'sus4';
  else if (['7sus4', '7sus'].includes(suf)) quality = '7sus4';
  else if (['add9', 'add2'].includes(suf)) quality = 'add9';
  else if (['madd9', 'm(add9)'].includes(suf)) quality = 'madd9';
  else if (suf === '6') quality = '6';
  else if (suf === 'm6') quality = 'm6';
  else if (suf === '9') quality = '9';
  else if (suf === '13') quality = '13';
  else if (suf.startsWith('7')) quality = '7';
  else if (suf.startsWith('m')) quality = 'min';

  let bassPc = rootPc;
  let bassName = rootName;
  if (bassPart) {
    const bm = bassPart.trim().match(/^([A-G][#b]?)/);
    if (bm && NOTE_TO_PC[bm[1]] !== undefined) {
      bassName = bm[1];
      bassPc = NOTE_TO_PC[bassName];
    }
  }

  return {
    symbol: s,
    rootName,
    rootPc,
    quality,
    intervals: [...(CHORD_QUALITY_INTERVALS[quality] || [0, 4, 7])],
    bassPc,
    bassName,
  };
}

function spellMidi(midi, keySig = 'C major', chord = null) {
  const m = Math.max(21, Math.min(108, Math.round(midi)));
  const pc = m % 12;
  const octave = Math.floor(m / 12) - 1;
  const [, preferFlats, , , tonicPc, isMinor] = getKeyMeta(keySig);

  let useFlats = preferFlats;
  if (chord) {
    if (chord.rootName.includes('b') || chord.rootName === 'F') useFlats = true;
    else if (chord.rootName.includes('#') || ['E', 'B', 'A', 'D'].includes(chord.rootName)) useFlats = false;
    if (isMinor && pc === (tonicPc + 11) % 12 && [9, 4, 11, 6, 1, 8, 2].includes(tonicPc)) {
      useFlats = false;
    }
  }
  const [step, alter, lyBase] = (useFlats ? FLAT_SPELLING : SHARP_SPELLING)[pc];
  const octDiff = octave - 3;
  const lyOct = octDiff > 0 ? "'".repeat(octDiff) : octDiff < 0 ? ','.repeat(-octDiff) : '';
  return { step, alter, octave, ly: `${lyBase}${lyOct}` };
}

function enforceHandSpan(pitches, maxSpan = 14, keepTop = true) {
  const unique = [...new Set(pitches.map((p) => Math.max(21, Math.min(108, Math.round(p)))))].sort((a, b) => a - b);
  if (unique.length <= 1) return { pitches: unique, arpeggiate: false };
  const span = unique[unique.length - 1] - unique[0];
  if (span <= maxSpan) return { pitches: unique, arpeggiate: false };
  if (span <= maxSpan + 4 && unique.length <= 4) return { pitches: unique, arpeggiate: true };

  if (keepTop) {
    const top = unique[unique.length - 1];
    const adj = [top];
    for (let i = 0; i < unique.length - 1; i++) {
      let p = unique[i];
      while (top - p > maxSpan) p += 12;
      if (p < top) adj.push(p);
    }
    let res = [...new Set(adj)].sort((a, b) => a - b);
    if (res.length > 4) res = [res[0], ...res.slice(-3)];
    return { pitches: res, arpeggiate: res[res.length - 1] - res[0] > maxSpan };
  }
  const bottom = unique[0];
  const adj = [bottom];
  for (let i = 1; i < unique.length; i++) {
    let p = unique[i];
    while (p - bottom > maxSpan) p -= 12;
    if (p > bottom) adj.push(p);
  }
  let res = [...new Set(adj)].sort((a, b) => a - b);
  if (res.length > 4) res = [...res.slice(0, 3), res[res.length - 1]];
  return { pitches: res, arpeggiate: res[res.length - 1] - res[0] > maxSpan };
}

function closestChordTone(targetMidi, chord, minMidi = 36, maxMidi = 84) {
  const pcs = new Set(chord.intervals.map((iv) => (chord.rootPc + iv) % 12));
  let best = targetMidi;
  let bestDist = 999;
  for (let m = Math.max(21, minMidi); m <= Math.min(108, maxMidi); m++) {
    if (pcs.has(m % 12)) {
      const d = Math.abs(m - targetMidi);
      if (d < bestDist) {
        bestDist = d;
        best = m;
      }
    }
  }
  return best;
}

function bassMidi(pc, low = 36, high = 47) {
  let m = low + (((pc - low) % 12) + 12) % 12;
  while (m > high) m -= 12;
  while (m < low) m += 12;
  return m;
}

function buildVoicingInRange(chord, low, high, maxNotes = 4, includeRoot = true) {
  const pcs = [];
  for (const iv of chord.intervals) {
    if (!includeRoot && iv % 12 === 0) continue;
    const pc = (chord.rootPc + iv) % 12;
    if (!pcs.includes(pc)) pcs.push(pc);
  }
  if (!pcs.length) pcs.push(...chord.intervals.slice(0, 3).map((iv) => (chord.rootPc + iv) % 12));
  const notes = [];
  for (let m = low; m <= high; m++) {
    if (pcs.includes(m % 12)) notes.push(m);
  }
  if (!notes.length) return [closestChordTone(Math.floor((low + high) / 2), chord, low, high)];
  if (notes.length <= maxNotes) return notes;
  const center = (low + high) / 2;
  const ranked = [...notes].sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
  const chosen = [];
  const used = new Set();
  for (const n of ranked) {
    if (chosen.length >= maxNotes) break;
    if (!used.has(n % 12)) {
      chosen.push(n);
      used.add(n % 12);
    }
  }
  return chosen.sort((a, b) => a - b);
}

function resolveStyle(styleId, customStyle = null) {
  if (customStyle) {
    const base = STYLE_MAP[customStyle.baseStyle] || BUILTIN_STYLES[0];
    return {
      ...base,
      id: styleId,
      name: customStyle.name || base.name,
      composerRef: `Custom (${base.name} Base)`,
      subtitle: customStyle.subtitle || base.subtitle,
      harmonyColor: customStyle.harmonyColor || base.harmonyColor,
      lhPattern: customStyle.lhPattern || base.lhPattern,
      ornamentation: Number(customStyle.ornamentation ?? base.ornamentation),
      rubatoFeel: Number(customStyle.rubatoFeel ?? base.rubatoFeel),
      tempoLabel: customStyle.tempoLabel || base.tempoLabel,
    };
  }
  return STYLE_MAP[styleId] || BUILTIN_STYLES[0];
}

function makeChordObj(rootPc, quality, preferFlats, bassPc = rootPc) {
  const names = preferFlats
    ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
    : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const rootName = names[((rootPc % 12) + 12) % 12];
  const bassName = names[((bassPc % 12) + 12) % 12];
  const intervals = [...(CHORD_QUALITY_INTERVALS[quality] || CHORD_QUALITY_INTERVALS.maj)];
  const suf = quality === 'maj' ? '' : quality === 'min' ? 'm' : quality;
  const symbol = bassPc === rootPc ? `${rootName}${suf}` : `${rootName}${suf}/${bassName}`;
  return { symbol, rootName, rootPc: ((rootPc % 12) + 12) % 12, quality, intervals, bassPc: ((bassPc % 12) + 12) % 12, bassName };
}

/** Check whether a candidate reharmonized chord harmonizes cleanly with all melody notes in [st, en) */
function isChordMelodySafe(candChord, melodyNotes, st, en) {
  if (!melodyNotes || !melodyNotes.length) return true;
  const thirdIv = candChord.intervals.includes(3) ? 3 : 4;
  const rootPc = candChord.rootPc;
  const thirdPc = (rootPc + thirdIv) % 12;
  for (const mn of melodyNotes) {
    const mSt = Math.round(Number(mn.start));
    const mEn = mSt + Math.round(Number(mn.dur));
    if (mEn <= st || mSt >= en) continue;
    const pc = ((Math.round(Number(mn.midi)) % 12) + 12) % 12;
    // Avoid harsh avoid-notes (minor 2nd above chord root or minor 2nd above major 3rd)
    if (pc === (rootPc + 1) % 12 && !candChord.intervals.includes(13)) return false;
    if (thirdIv === 4 && pc === (thirdPc + 1) % 12) return false;
  }
  return true;
}

function enrichChordForStyle(chord, style, henle, energy) {
  const ivs = [...chord.intervals];
  const q = chord.quality;
  if (style.harmonyColor === 'modal_quartal') {
    if (henle >= 3) {
      if (q === 'maj' || q === 'maj7') {
        ivs.splice(0, ivs.length, 0, 4, 7, 14, ...(henle >= 5 && energy < 0.78 ? [11] : []), ...(henle >= 8 ? [18] : []));
      } else if (q === 'min' || q === 'm7') {
        ivs.splice(0, ivs.length, 0, 3, 7, 10, ...(henle >= 4 ? [14] : []), ...(henle >= 8 ? [17] : []));
      } else if (q === '7') {
        ivs.splice(0, ivs.length, 0, 5, 7, 10, ...(henle >= 5 ? [14] : []));
      }
    }
  } else if (style.harmonyColor === 'jazz_extended') {
    if (q === 'maj' || q === 'maj7' || q === 'add9') {
      if (henle <= 2) ivs.splice(0, ivs.length, 0, 4, 7, 11);
      else if (henle <= 4) ivs.splice(0, ivs.length, 0, 4, 7, 11, 14);
      else if (henle <= 6) ivs.splice(0, ivs.length, 0, 4, 7, 11, 14, 21);
      else ivs.splice(0, ivs.length, 0, 4, 7, 11, 14, 18, 21); // maj13#11
    } else if (q === 'min' || q === 'm7' || q === 'madd9') {
      if (henle <= 2) ivs.splice(0, ivs.length, 0, 3, 7, 10);
      else if (henle <= 4) ivs.splice(0, ivs.length, 0, 3, 7, 10, 14);
      else ivs.splice(0, ivs.length, 0, 3, 7, 10, 14, 17); // m11
    } else if (q === '7' || q === '9' || q === '13') {
      if (henle <= 2) ivs.splice(0, ivs.length, 0, 4, 7, 10);
      else if (henle <= 4) ivs.splice(0, ivs.length, 0, 4, 7, 10, 14);
      else if (henle <= 6) ivs.splice(0, ivs.length, 0, 4, 7, 10, 14, 21); // 13
      else ivs.splice(0, ivs.length, 0, 4, 10, 13, 18, 21); // 13b9#11 altered jazz color
    } else if (q === 'dim') {
      ivs.splice(0, ivs.length, 0, 3, 6, 9);
    }
  } else if (style.harmonyColor === 'romantic_chromatic') {
    if (henle >= 5 && q === '7') ivs.splice(0, ivs.length, 0, 4, 7, 10, ...(henle >= 7 ? [13] : [14]));
    if (henle >= 5 && q === 'min' && energy > 0.55) ivs.push(10, ...(henle >= 7 ? [14] : []));
    if (henle >= 7 && q === 'maj' && energy < 0.65) ivs.push(11);
  } else if (style.harmonyColor === 'classical_diatonic') {
    // Purify to authentic 18th-century Classical clarity (triads & dominant 7ths only)
    if (['maj7', 'maj9', 'add9', '6', 'sus2'].includes(q)) ivs.splice(0, ivs.length, 0, 4, 7);
    else if (['m7', 'm9', 'madd9', 'm6'].includes(q)) ivs.splice(0, ivs.length, 0, 3, 7);
    else if (['9', '13', '7sus4'].includes(q)) ivs.splice(0, ivs.length, 0, 4, 7, 10);
  } else if (style.harmonyColor === 'pop_modern') {
    if (henle >= 4 && (q === 'maj' || q === 'min') && !ivs.includes(14)) ivs.push(14);
    if (henle >= 7 && q === 'maj' && energy < 0.6 && !ivs.includes(11)) ivs.push(11);
  }
  return { ...chord, intervals: [...new Set(ivs)].sort((a, b) => a - b) };
}

/**
 * Style-specific harmonic reharmonization pass (ii-V / tritone subs for Jazz,
 * IV->iv6 modal interchange for Ghibli, chromatic dim7 bridges for Chopin,
 * stepwise slash bass for Pop) with melody-safety checks.
 */
function reharmonizeParsedBars(parsedBars, rawMeasures, style, henle, keySig, beatsPerBar, barTicks) {
  const [, preferFlats, , , tonicPc] = getKeyMeta(keySig);
  const nBars = parsedBars.length;
  const out = parsedBars.map((spans) => spans.map(([s, e, c]) => [s, e, c]));

  for (let i = 0; i < nBars - 1; i++) {
    const spans = out[i];
    const nextChord = out[i + 1][0][2];
    const mel = rawMeasures[i]?.melody || [];
    const curChord = spans[0][2];
    const nextRoot = nextChord.rootPc;

    // 1. JAZZ REHARMONIZATION: Secondary ii-V turnarounds & Tritone Substitutions (bII7#11)
    if (style.harmonyColor === 'jazz_extended' && henle >= 4 && beatsPerBar === 4 && spans.length === 1) {
      const domRoot = (nextRoot + 7) % 12;
      const iiRoot = (nextRoot + 2) % 12;
      const tritoneRoot = (nextRoot + 1) % 12;
      const isNextMinor = nextChord.quality.startsWith('m') && !nextChord.quality.startsWith('maj');

      if (henle >= 7 && curChord.rootPc !== tritoneRoot) {
        // Henle 7-9: Try full ii7 -> bII7#11 (tritone sub!) or ii7 -> V7b9 on beats 3-4
        const candIi = makeChordObj(iiRoot, isNextMinor ? 'm7b5' : 'm9', preferFlats);
        const candSub = makeChordObj(tritoneRoot, '7#11', true);
        const candDom = makeChordObj(domRoot, isNextMinor ? '7b9' : '13', preferFlats);
        const subOk = isChordMelodySafe(candSub, mel, 12, 16);
        const domOk = isChordMelodySafe(candDom, mel, 12, 16);
        const iiOk = iiRoot !== curChord.rootPc && isChordMelodySafe(candIi, mel, 8, 12);

        if (iiOk && (subOk || domOk)) {
          out[i] = [
            [0, 8, curChord],
            [8, 12, candIi],
            [12, 16, subOk && i % 2 === 1 ? candSub : (domOk ? candDom : candSub)],
          ];
        } else if (subOk && curChord.rootPc === domRoot) {
          // Classic tritone substitution on second half of a dominant bar
          out[i] = [[0, 8, curChord], [8, 16, candSub]];
        } else if (domOk && curChord.rootPc !== domRoot) {
          out[i] = [[0, 8, curChord], [8, 16, candDom]];
        }
      } else if (henle >= 5 && curChord.rootPc !== domRoot) {
        // Henle 5-6: Insert passing secondary V13 or tritone sub on beats 3-4
        const candDom = makeChordObj(domRoot, isNextMinor ? '7b9' : '13', preferFlats);
        if (isChordMelodySafe(candDom, mel, 8, 16)) {
          out[i] = [[0, 8, curChord], [8, 16, candDom]];
        }
      }
    }

    // 2. GHIBLI MODAL INTERCHANGE: Bittersweet IV -> iv6 resolving to I
    if (
      style.harmonyColor === 'modal_quartal' &&
      henle >= 5 &&
      beatsPerBar === 4 &&
      spans.length === 1 &&
      curChord.rootPc === (tonicPc + 5) % 12 &&
      !curChord.quality.startsWith('m') &&
      nextRoot === tonicPc
    ) {
      const iv6 = makeChordObj(curChord.rootPc, 'm6', true);
      if (isChordMelodySafe(iv6, mel, 8, 16)) {
        out[i] = [[0, 8, curChord], [8, 16, iv6]];
      }
    }

    // 3. CHOPIN CHROMATIC PASSING HARMONY: Leading-tone dim7 into next root on beat 4
    if (
      style.harmonyColor === 'romantic_chromatic' &&
      henle >= 6 &&
      beatsPerBar === 4 &&
      spans.length === 1 &&
      curChord.rootPc !== nextRoot
    ) {
      const dimRoot = (nextRoot + 11) % 12;
      const candDim = makeChordObj(dimRoot, 'dim7', preferFlats);
      if (dimRoot !== curChord.rootPc && isChordMelodySafe(candDim, mel, 12, 16)) {
        out[i] = [[0, 12, curChord], [12, 16, candDim]];
      }
    }

    // 4. POP STEPWISE SLASH-BASS INVERSIONS: Smooth descending/ascending bass motion
    if (style.harmonyColor === 'pop_modern' && henle >= 5 && spans.length === 1 && curChord.bassPc === curChord.rootPc) {
      const thirdPc = (curChord.rootPc + (curChord.intervals.includes(3) ? 3 : 4)) % 12;
      const diffDirect = Math.min((nextRoot - curChord.rootPc + 12) % 12, (curChord.rootPc - nextRoot + 12) % 12);
      const diffThird = Math.min((nextRoot - thirdPc + 12) % 12, (thirdPc - nextRoot + 12) % 12);
      if (diffThird <= 2 && diffThird < diffDirect && i % 2 === 1) {
        out[i] = [[0, barTicks, { ...curChord, bassPc: thirdPc }]];
      }
    }
  }
  return out;
}

/** Build authentic Bill Evans rootless Type A (3-5-7-9) or Type B (7-9-3-5) jazz voicing */
function buildJazzRootlessVoicing(chord, low = 46, high = 64, maxNotes = 4, typeB = false) {
  const isMin = chord.quality.startsWith('m') && !chord.quality.startsWith('maj');
  const isDom = ['7', '9', '13', '7b9', '7#11', '7alt'].includes(chord.quality);
  const third = isMin ? 3 : 4;
  const sev = chord.quality.includes('maj') ? 11 : chord.quality === 'dim7' ? 9 : 10;
  const ninth = chord.quality === '7b9' || chord.quality === '7alt' ? 13 : 14;
  const fifthOr13 = isDom ? 21 : chord.quality === 'm7b5' || chord.quality === 'dim7' ? 6 : 7;
  const order = typeB ? [sev, ninth, third, fifthOr13] : [third, fifthOr13, sev, ninth];

  const baseOct = Math.floor((low + 2) / 12) * 12;
  const notes = [];
  let prev = low - 1;
  for (const iv of order.slice(0, maxNotes)) {
    let p = baseOct + ((chord.rootPc + iv) % 12);
    while (p <= prev) p += 12;
    while (p > high && p - 12 >= low) p -= 12;
    if (p >= low - 2 && p <= high + 2 && !notes.includes(p)) {
      notes.push(p);
      prev = p;
    }
  }
  return notes.sort((a, b) => a - b);
}

function classifySectionKind(sectionName, barIdx, nBars, energy) {
  const s = String(sectionName || '').toLowerCase();
  if (s.includes('intro')) return 'intro';
  if (s.includes('outro') || s.includes('coda') || s.includes('ending')) return 'outro';
  if (s.includes('chorus') || s.includes('climax') || s.includes('finale')) return 'chorus';
  if (s.includes('bridge') || s.includes('interlude') || s.includes('dev') || s.includes('solo') || s.includes('theme b')) return 'bridge';
  if (s.includes('verse') || s.includes('theme a') || s.includes('main')) return 'verse';
  if (barIdx < 4 && energy < 0.56) return 'intro';
  if (nBars >= 12 && barIdx >= nBars - 4 && energy < 0.58) return 'outro';
  if (energy >= 0.72) return 'chorus';
  if (nBars >= 16 && barIdx >= Math.floor(nBars * 0.55) && barIdx < Math.floor(nBars * 0.8)) return 'bridge';
  return 'verse';
}

function snapToScale(midi, scalePcs, minMidi = 28, maxMidi = 74) {
  const clamped = Math.max(minMidi, Math.min(maxMidi, Math.round(midi)));
  const pc = ((clamped % 12) + 12) % 12;
  if (scalePcs.includes(pc)) return clamped;
  for (let d = 1; d <= 2; d++) {
    const up = clamped + d;
    if (up <= maxMidi && scalePcs.includes(((up % 12) + 12) % 12)) return up;
    const dn = clamped - d;
    if (dn >= minMidi && scalePcs.includes(((dn % 12) + 12) % 12)) return dn;
  }
  return clamped;
}

/** Build a smooth stepwise bass or tenor walking line from `fromMidi` toward `toMidi` */
function buildStepwiseWalk(fromMidi, toMidi, count, scalePcs, chromatic = false, minMidi = 31, maxMidi = 60) {
  if (count <= 1) return [Math.max(minMidi, Math.min(maxMidi, fromMidi))];
  const out = [Math.max(minMidi, Math.min(maxMidi, fromMidi))];
  const target = Math.max(minMidi, Math.min(maxMidi, toMidi));
  const dir = target >= fromMidi ? 1 : -1;
  // Last note before target approaches by half-step (chromatic) or scale step
  const leadNote = chromatic
    ? Math.max(minMidi, Math.min(maxMidi, target - dir))
    : snapToScale(target - dir * 2, scalePcs, minMidi, maxMidi);

  for (let i = 1; i < count; i++) {
    if (i === count - 1) {
      out.push(leadNote);
    } else {
      const frac = i / count;
      const raw = Math.round(fromMidi + (target - fromMidi) * frac);
      let p = chromatic && i === count - 2 ? leadNote - dir : snapToScale(raw, scalePcs, minMidi, maxMidi);
      if (p === out[out.length - 1]) p = snapToScale(p + dir * 2, scalePcs, minMidi, maxMidi);
      out.push(Math.max(minMidi, Math.min(maxMidi, p)));
    }
  }
  return out;
}

function generateLhSegment(
  chord,
  nextChord,
  startTick,
  segTicks,
  beatsPerBar,
  style,
  henle,
  energy,
  maxSpan,
  isLastBar,
  barIdx,
  lhCtx = {}
) {
  const lh = [];
  const sectionKind = lhCtx.sectionKind || 'verse';
  const phrasePos = lhCtx.phrasePos ?? (barIdx % 4);
  const phraseIdx = Math.floor(barIdx / 4);
  const isCadenceBar = Boolean(lhCtx.isCadenceBar ?? (phrasePos === 3));
  const isPhraseStart = Boolean(lhCtx.isPhraseStart ?? (phrasePos === 0));
  const rhHoldBar = Boolean(lhCtx.rhHoldBar);
  const rhBusyBar = Boolean(lhCtx.rhBusyBar);
  const scalePcs = lhCtx.scalePcs || [0, 2, 4, 5, 7, 9, 11];
  const isChamber = Boolean(lhCtx.isChamber);

  const bass = bassMidi(chord.bassPc, henle >= 7 && (energy > 0.62 || sectionKind === 'chorus') ? 31 : 36, henle >= 7 ? 47 : 50);
  const nextBass = bassMidi(nextChord.bassPc, 34, 49);
  let fifth = bass + (((chord.rootPc + 7 - bass) % 12) + 12) % 12;
  if (fifth - bass < 5) fifth += 12;
  const thirdIv = (chord.quality.includes('m') && !chord.quality.includes('maj')) || chord.quality.includes('dim') ? 3 : 4;
  let tenth = bass + 12 + (((chord.rootPc + thirdIv - bass) % 12) + 12) % 12;
  if (tenth > 67) tenth -= 12;
  let ninth = bass + 12 + (((chord.rootPc + 2 - bass) % 12) + 12) % 12;
  if (ninth > 67) ninth -= 12;
  const sevIv = chord.quality.includes('maj') ? 11 : 10;
  let seventh = bass + (((chord.rootPc + sevIv - bass) % 12) + 12) % 12;
  if (seventh - bass < 8) seventh += 12;
  const octBass = bass + 12;
  const lowOct = bass >= 40 ? [bass - 12, bass] : [bass, octBass];
  const clampNote = (n, lo = 28, hi = 72) => Math.max(lo, Math.min(hi, n));

  // Final cadence chord (style-idiomatic!)
  if (isLastBar && segTicks >= 8) {
    if (style.id === 'jazz' && henle >= 4) {
      const rootless = buildJazzRootlessVoicing(chord, 47, 63, henle >= 7 ? 4 : 3, false);
      const { pitches, arpeggiate } = enforceHandSpan([bass, ...rootless.slice(0, 3)], maxSpan, false);
      lh.push({ start: startTick, dur: segTicks, pitches, arpeggiate: arpeggiate || henle >= 5 });
    } else {
      const fc = henle <= 2 ? [bass, fifth] : henle <= 5 ? [bass, fifth, octBass] : [bass, fifth, octBass, tenth];
      const { pitches, arpeggiate } = enforceHandSpan(fc, maxSpan, false);
      lh.push({ start: startTick, dur: segTicks, pitches, arpeggiate: arpeggiate || henle >= 5 });
    }
    return lh;
  }

  // ==========================================================================
  // TIER 1: HENLE 1-2 (Transparent Beginner / Elementary — gentle phrase variety)
  // ==========================================================================
  if (henle <= 2) {
    if (style.id === 'jazz') {
      const shell = enforceHandSpan(henle === 1 ? [bass] : [bass, seventh], Math.min(maxSpan, 11), false).pitches;
      if (henle === 2 && isCadenceBar && segTicks >= 12) {
        lh.push({ start: startTick, dur: 8, pitches: shell, arpeggiate: false });
        lh.push({ start: startTick + 8, dur: segTicks - 8, pitches: [fifth], arpeggiate: false });
      } else {
        lh.push({ start: startTick, dur: segTicks, pitches: shell, arpeggiate: false });
      }
    } else if (style.id === 'mozart' && henle === 2 && segTicks >= 8) {
      const seq = isCadenceBar ? [bass, fifth, fifth, bass] : [bass, fifth, octBass, fifth];
      for (let i = 0, t = startTick; t < startTick + segTicks; t += 4, i++) {
        lh.push({ start: t, dur: Math.min(4, startTick + segTicks - t), pitches: [seq[i % seq.length]], arpeggiate: false });
      }
    } else if (henle === 2 && isCadenceBar && segTicks >= 12) {
      lh.push({ start: startTick, dur: 8, pitches: enforceHandSpan([bass, fifth], Math.min(maxSpan, 10), false).pitches, arpeggiate: false });
      lh.push({ start: startTick + 8, dur: segTicks - 8, pitches: [octBass], arpeggiate: false });
    } else {
      const p = henle === 1 ? [bass] : enforceHandSpan([bass, fifth], Math.min(maxSpan, 10), false).pitches;
      lh.push({ start: startTick, dur: segTicks, pitches: p, arpeggiate: false });
    }
    return lh;
  }

  const pat = style.lhPattern;
  const fullBar = segTicks >= beatsPerBar * 4;

  // ==========================================================================
  // STYLE 1: STUDIO GHIBLI (Joe Hisaishi: Music-Box Roll, Waltz, Harp Arch, Tenor Counter-Line & Fantasia Sweeps)
  // ==========================================================================
  if (pat === 'sweeping_arpeggio') {
    const midDyad = enforceHandSpan(buildVoicingInRange(chord, 48, 61, 2), maxSpan, false).pitches;
    const midTriad = enforceHandSpan(buildVoicingInRange(chord, 48, 63, 3), maxSpan, false).pitches;

    if (henle <= 4) {
      // H3-4: Alternate lyrical waltz/broken add9, open music-box rolls (intro/outro), and cadence bass walks
      if ((sectionKind === 'intro' || sectionKind === 'outro') && isPhraseStart && segTicks >= 12) {
        const roll = enforceHandSpan([bass, fifth, tenth], maxSpan, false);
        lh.push({ start: startTick, dur: 8, pitches: roll.pitches, arpeggiate: true });
        lh.push({ start: startTick + 8, dur: segTicks - 8, pitches: [clampNote(ninth, 48, 65)], arpeggiate: false });
      } else if (isCadenceBar && fullBar) {
        const walk = buildStepwiseWalk(bass, nextBass, beatsPerBar, scalePcs, false, 34, 56);
        for (let bi = 0; bi < beatsPerBar; bi++) {
          lh.push({ start: startTick + bi * 4, dur: 4, pitches: [walk[bi]], arpeggiate: false });
        }
      } else if (beatsPerBar === 3 && segTicks === 12) {
        if (phrasePos % 2 === 1 && henle === 4) {
          // Flowing broken waltz arpeggio on odd bars for motion
          const seq = [bass, fifth, ninth, tenth, ninth, fifth];
          for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
            lh.push({ start: t, dur: 2, pitches: [clampNote(seq[i], 34, 66)], arpeggiate: false });
          }
        } else {
          lh.push({ start: startTick, dur: 4, pitches: [bass], arpeggiate: false });
          lh.push({ start: startTick + 4, dur: 4, pitches: midDyad, arpeggiate: false });
          lh.push({ start: startTick + 8, dur: 4, pitches: midDyad, arpeggiate: false });
        }
      } else {
        const seq = phrasePos === 2 ? [bass, fifth, tenth, ninth] : [bass, fifth, henle === 4 ? ninth : octBass, fifth];
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 4, i++) {
          lh.push({ start: t, dur: Math.min(4, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 34, 65)], arpeggiate: false });
        }
      }
      return lh;
    }

    if (henle <= 6) {
      // H5-6: 5 distinct Hisaishi textures across form & phrase!
      if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos !== 3 && fullBar) {
        // Texture A: Hushed rolled 10th music-box breath + floating bell chime
        const openRoll = enforceHandSpan([bass, fifth, tenth], maxSpan, false);
        if (beatsPerBar === 3) {
          lh.push({ start: startTick, dur: 4, pitches: openRoll.pitches, arpeggiate: true });
          lh.push({ start: startTick + 4, dur: 4, pitches: [clampNote(ninth, 48, 67)], arpeggiate: false });
          lh.push({ start: startTick + 8, dur: 4, pitches: midDyad, arpeggiate: false });
        } else {
          lh.push({ start: startTick, dur: 8, pitches: openRoll.pitches, arpeggiate: true });
          lh.push({ start: startTick + 8, dur: 4, pitches: [clampNote(fifth + 12, 52, 68)], arpeggiate: false });
          lh.push({ start: startTick + 12, dur: 4, pitches: [clampNote(tenth, 48, 67)], arpeggiate: false });
        }
      } else if (isCadenceBar && fullBar) {
        // Texture B: Expressive cello-like stepwise bass/tenor turnaround leading smoothly into next phrase!
        const walk = buildStepwiseWalk(octBass, nextBass + 12, beatsPerBar, scalePcs, false, 44, 64);
        lh.push({ start: startTick, dur: 4, pitches: enforceHandSpan([bass, fifth], maxSpan, false).pitches, arpeggiate: false });
        for (let t = startTick + 4, stepI = 0; t < startTick + segTicks; t += 2, stepI++) {
          const idx = Math.min(walk.length - 1, Math.floor(stepI / 2) + 1);
          const p = stepI % 2 === 0 ? walk[idx] : clampNote(walk[idx] - 7, 36, 58);
          lh.push({ start: t, dur: 2, pitches: [p], arpeggiate: false });
        }
      } else if (sectionKind === 'bridge' && phrasePos % 2 === 0 && fullBar) {
        // Texture C: Syncopated nostalgic ballad pulse (dotted-quarter + eighth + warm quartal chord)
        if (beatsPerBar === 3) {
          lh.push({ start: startTick, dur: 6, pitches: [bass], arpeggiate: false });
          lh.push({ start: startTick + 6, dur: 2, pitches: [clampNote(fifth, 40, 60)], arpeggiate: false });
          lh.push({ start: startTick + 8, dur: 4, pitches: midTriad, arpeggiate: false });
        } else {
          lh.push({ start: startTick, dur: 6, pitches: enforceHandSpan([bass, fifth], maxSpan, false).pitches, arpeggiate: false });
          lh.push({ start: startTick + 6, dur: 2, pitches: [clampNote(ninth, 48, 66)], arpeggiate: false });
          lh.push({ start: startTick + 8, dur: 4, pitches: midTriad, arpeggiate: false });
          lh.push({ start: startTick + 12, dur: 4, pitches: [clampNote(tenth, 48, 66)], arpeggiate: false });
        }
      } else if (sectionKind === 'chorus' && phrasePos === 0 && !isChamber && fullBar) {
        // Texture D: Soaring Chorus octave anchor + upper quartal bell chords
        lh.push({ start: startTick, dur: 4, pitches: enforceHandSpan(lowOct, maxSpan, false).pitches, arpeggiate: false });
        const wave = beatsPerBar === 3
          ? [fifth, ninth, tenth, fifth + 12]
          : [fifth, octBass, ninth, tenth, fifth + 12, tenth];
        for (let i = 0, t = startTick + 4; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: 2, pitches: [clampNote(wave[i % wave.length], 36, 68)], arpeggiate: false });
        }
      } else {
        // Texture E: Signature Hisaishi sweeping add9 harp wave (alternating arch vs soaring climb!)
        const soaring = (phrasePos === 2 || rhHoldBar) && !rhBusyBar;
        const seq = beatsPerBar === 3 && segTicks === 12
          ? (soaring ? [bass, fifth, octBass, ninth, tenth, fifth + 12] : [bass, fifth, ninth, tenth, fifth + 12, tenth])
          : (soaring
            ? [bass, fifth, octBass, ninth, tenth, fifth + 12, octBass + 12, tenth]
            : [bass, fifth, octBass, tenth, fifth + 12, tenth, ninth, fifth]);
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 33, 69)], arpeggiate: false });
        }
      }
      return lh;
    }

    // H7-9 Advanced / Concert Virtuoso Studio Ghibli (Joe Hisaishi Piano Stories / Concert Fantasia!)
    const octAnchor = enforceHandSpan(lowOct, maxSpan, false).pitches;
    const wideRoll = enforceHandSpan([bass, fifth, octBass, tenth], maxSpan, false);
    if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
      // Hushed dramatic concert opening: rolled deep 10th + delicate high harp reply (lets the piece build!)
      lh.push({ start: startTick, dur: 6, pitches: wideRoll.pitches, arpeggiate: true });
      const echo = [ninth, tenth, fifth + 12, tenth, ninth];
      for (let i = 0, t = startTick + 6; t < startTick + segTicks; t += 2, i++) {
        lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(echo[i % echo.length], 48, 70)], arpeggiate: false });
      }
    } else if (isCadenceBar && fullBar) {
      // Dramatic phrase-ending cello counter-melody or soaring pre-chorus 16th-note harp surge!
      if (sectionKind === 'chorus' || energy >= 0.68 || henle === 9) {
        // Rising 2.5-octave Hisaishi harp surge launching into next phrase
        lh.push({ start: startTick, dur: 2, pitches: octAnchor, arpeggiate: false });
        const surge = [fifth, octBass, ninth, tenth, fifth + 12, octBass + 12, ninth + 12, tenth + 12, fifth + 12, octBass + 12, tenth, ninth, fifth, clampNote(nextBass + 7, 36, 58)];
        for (let i = 0, t = startTick + 2; t < startTick + segTicks; t += 1, i++) {
          lh.push({ start: t, dur: 1, pitches: [clampNote(surge[i % surge.length], 30, 74)], arpeggiate: false });
        }
      } else {
        // Warm singing tenor/cello counter-line over deep bass anchor
        lh.push({ start: startTick, dur: 4, pitches: octAnchor, arpeggiate: false });
        const tenorWalk = buildStepwiseWalk(tenth, nextBass + 12, (segTicks - 4) / 2, scalePcs, false, 45, 65);
        for (let i = 0, t = startTick + 4; t < startTick + segTicks; t += 2, i++) {
          const p = tenorWalk[Math.min(tenorWalk.length - 1, i)];
          const pair = i % 2 === 0 ? enforceHandSpan([clampNote(p - 7, 36, 56), p], maxSpan, false).pitches : [p];
          lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: pair, arpeggiate: false });
        }
      }
    } else if (sectionKind === 'bridge' && phrasePos % 2 === 0 && fullBar) {
      // Contrasting Bridge: resonant orchestral octave + mid-register quartal chord chimes (breathing room!)
      if (beatsPerBar === 3) {
        lh.push({ start: startTick, dur: 4, pitches: octAnchor, arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 4, pitches: midTriad, arpeggiate: false });
        lh.push({ start: startTick + 8, dur: 2, pitches: [clampNote(fifth + 12, 50, 69)], arpeggiate: false });
        lh.push({ start: startTick + 10, dur: 2, pitches: [clampNote(tenth, 48, 67)], arpeggiate: false });
      } else {
        lh.push({ start: startTick, dur: 4, pitches: octAnchor, arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 2, pitches: [clampNote(fifth, 40, 60)], arpeggiate: false });
        lh.push({ start: startTick + 6, dur: 2, pitches: midTriad, arpeggiate: false });
        lh.push({ start: startTick + 8, dur: 4, pitches: enforceHandSpan([bass, tenth], maxSpan, false).pitches, arpeggiate: true });
        lh.push({ start: startTick + 12, dur: 4, pitches: midTriad, arpeggiate: false });
      }
    } else if (
      (henle === 9 && (sectionKind === 'chorus' || phrasePos >= 2 || rhHoldBar)) ||
      (henle === 8 && (sectionKind === 'chorus' || phrasePos === 2 || rhHoldBar) && !rhBusyBar) ||
      (henle === 7 && sectionKind === 'chorus' && phrasePos >= 1 && segTicks >= 8)
    ) {
      // Climactic 16th-note 2.5-octave Hisaishi Fantasia cascading wave (varied crest per bar!)
      lh.push({ start: startTick, dur: henle === 9 ? 1 : 2, pitches: octAnchor, arpeggiate: false });
      const archA = [fifth, octBass, ninth, tenth, fifth + 12, octBass + 12, ninth + 12, octBass + 12, fifth + 12, tenth, ninth, octBass, fifth, octBass, tenth];
      const archB = [fifth, tenth, octBass, fifth + 12, ninth + 12, fifth + 12, tenth, octBass, fifth, ninth, tenth, fifth + 12, octBass + 12, tenth, ninth];
      const seq = (barIdx + phraseIdx) % 2 === 0 ? archA : archB;
      const startOff = henle === 9 ? 1 : 2;
      for (let i = 0, t = startTick + startOff; t < startTick + segTicks; t += 1, i++) {
        lh.push({ start: t, dur: 1, pitches: [clampNote(seq[i % seq.length], 28, 74)], arpeggiate: false });
      }
    } else if (rhBusyBar && fullBar && henle <= 8) {
      // When RH has dense melody runs, LH anchors with spacious heroic octaves + rich 8th-note inner ripple
      lh.push({ start: startTick, dur: 4, pitches: octAnchor, arpeggiate: false });
      const seq = [fifth, octBass, tenth, fifth + 12, tenth, ninth];
      for (let i = 0, t = startTick + 4; t < startTick + segTicks; t += 2, i++) {
        lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 34, 70)], arpeggiate: false });
      }
    } else {
      // Wide sweeping 8th-note 2-octave harp wave with octave/tenth bass punctuation
      const seq = phrasePos % 2 === 0
        ? [octAnchor, [fifth], [octBass], [ninth], [tenth], [fifth + 12], [octBass + 12], [tenth]]
        : [[bass], [fifth], [tenth], [fifth + 12], [octBass + 12], [fifth + 12], [tenth], [ninth]];
      for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
        const ps = seq[i % seq.length].map((x) => clampNote(x, 28, 72));
        lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: ps, arpeggiate: false });
      }
    }
    return lh;
  }

  // ==========================================================================
  // STYLE 2: CHOPIN (Nocturne Broken-10ths, Thumb Tenor Duet, Waltz Lilt, Heroic Ballade & Chromatic Cascades)
  // ==========================================================================
  if (pat === 'nocturne_wide') {
    const deep = bassMidi(chord.bassPc, henle >= 7 ? 28 : 34, 44);
    const midC = enforceHandSpan(buildVoicingInRange(chord, 48, 62, henle >= 5 ? 3 : 2), maxSpan, false).pitches;
    let p5 = deep + (((chord.rootPc + 7 - deep) % 12) + 12) % 12;
    if (p5 - deep < 6) p5 += 12;
    const p8 = deep + 12;
    const p10 = deep + 12 + (((chord.rootPc + thirdIv - deep) % 12) + 12) % 12;
    const p12 = p5 + 12;
    const bOct = enforceHandSpan(deep <= 43 ? [deep, deep + 12] : [deep - 12, deep], maxSpan, false).pitches;
    const topPair = enforceHandSpan([p10, p12], maxSpan, false).pitches;

    if (henle <= 4) {
      if (isCadenceBar && fullBar) {
        // Chromatic / stepwise Romantic bass sigh leading into next chord
        const walk = buildStepwiseWalk(deep, nextBass, beatsPerBar, scalePcs, true, 32, 54);
        for (let bi = 0; bi < beatsPerBar; bi++) {
          lh.push({ start: startTick + bi * 4, dur: 4, pitches: [walk[bi]], arpeggiate: false });
        }
      } else if (beatsPerBar === 3 && segTicks === 12) {
        if (phrasePos === 2 && henle === 4) {
          // Flowing Nocturne broken bar for contrast
          const seq = [deep, p5, p8, p10, p8, p5];
          for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
            lh.push({ start: t, dur: 2, pitches: [clampNote(seq[i], 30, 65)], arpeggiate: false });
          }
        } else {
          lh.push({ start: startTick, dur: 4, pitches: [deep], arpeggiate: false });
          lh.push({ start: startTick + 4, dur: 4, pitches: midC, arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 8, dur: 4, pitches: midC, arpeggiate: false, staccato: true });
        }
      } else {
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 4, i++) {
          lh.push({
            start: t,
            dur: Math.min(4, startTick + segTicks - t),
            pitches: i % 2 === 0 ? [i === 0 ? deep : p5] : midC,
            arpeggiate: false,
          });
        }
      }
      return lh;
    }

    if (henle <= 6) {
      if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
        // Intimate Op. 9 No. 2 hushed bass + warm mid-chord + tender sigh
        lh.push({ start: startTick, dur: 4, pitches: [deep], arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 4, pitches: midC, arpeggiate: true });
        if (beatsPerBar === 3) {
          lh.push({ start: startTick + 8, dur: 4, pitches: topPair, arpeggiate: false });
        } else {
          lh.push({ start: startTick + 8, dur: 4, pitches: [clampNote(p5, 36, 56)], arpeggiate: false });
          lh.push({ start: startTick + 12, dur: 4, pitches: topPair, arpeggiate: false });
        }
      } else if ((isCadenceBar || rhHoldBar) && fullBar) {
        // Iconic Chopin "thumb tenor duet": deep bass anchor -> singing chromatic cello line in tenor register!
        lh.push({ start: startTick, dur: 4, pitches: [deep], arpeggiate: false });
        const tenorNotes = buildStepwiseWalk(clampNote(p10, 48, 63), clampNote(nextBass + 12, 46, 62), (segTicks - 4) / 2, scalePcs, true, 44, 64);
        for (let i = 0, t = startTick + 4; t < startTick + segTicks; t += 2, i++) {
          const tn = tenorNotes[Math.min(tenorNotes.length - 1, i)];
          lh.push({
            start: t,
            dur: Math.min(2, startTick + segTicks - t),
            pitches: i === 0 ? enforceHandSpan([clampNote(p5, 38, 56), tn], maxSpan, false).pitches : [tn],
            arpeggiate: false,
          });
        }
      } else if (sectionKind === 'bridge' && beatsPerBar === 3 && fullBar) {
        // Chopin Grande Valse Brillante / Mazurka contrast in 3/4 Bridge
        lh.push({ start: startTick, dur: 4, pitches: [deep], arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 4, pitches: midC, arpeggiate: false, staccato: true });
        lh.push({ start: startTick + 8, dur: 4, pitches: topPair, arpeggiate: false });
      } else if (sectionKind === 'chorus' && phrasePos % 2 === 0 && fullBar) {
        // Passionate Nocturne climax: wide bass octave leap -> lush mid chord -> chromatic inner motion
        lh.push({ start: startTick, dur: 2, pitches: bOct, arpeggiate: false });
        const seqP = [[p5], topPair, midC, [p8], [p10], [p12], [p10]];
        for (let i = 0, t = startTick + 2; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: 2, pitches: seqP[i % seqP.length].map((x) => clampNote(x, 28, 67)), arpeggiate: false });
        }
      } else {
        // Signature Op. 27 / Op. 9 wide broken-10th Nocturne undulations (alternating contour!)
        const waveA = henle === 6
          ? [[deep], [p5], [p10], topPair, [p8], [p10], [p12], [p10]]
          : [[deep], [p5], [p8], [p10], [p5], [p8], [p10], [p8]];
        const waveB = [[deep], [p8], [p10], [p12], [p10], midC, [p8], [p5]];
        const seqP = phrasePos % 2 === 0 ? waveA : waveB;
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
          const ps = seqP[i % seqP.length].map((x) => clampNote(x, 28, 67));
          lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: ps, arpeggiate: false });
        }
      }
      return lh;
    }

    // H7-9 Advanced / Concert Virtuoso Chopin (Ballade No. 1, Nocturne Op. 48 No. 1, Heroic Polonaise!)
    const heroOct = enforceHandSpan([Math.max(24, deep - 12), deep], maxSpan, false).pitches;
    if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
      // Op. 48 No. 1 Grave / Largo opening: solemn deep octave -> rolled Romantic chord -> tenor sigh
      lh.push({ start: startTick, dur: 4, pitches: bOct, arpeggiate: false });
      lh.push({ start: startTick + 4, dur: 4, pitches: midC, arpeggiate: true });
      const sighStart = clampNote(p10, 48, 64);
      const sighEnd = snapToScale(sighStart - 2, scalePcs, 44, 62);
      if (beatsPerBar === 3) {
        lh.push({ start: startTick + 8, dur: 2, pitches: [sighStart], arpeggiate: false });
        lh.push({ start: startTick + 10, dur: 2, pitches: [sighEnd], arpeggiate: false });
      } else {
        lh.push({ start: startTick + 8, dur: 4, pitches: [sighStart], arpeggiate: false });
        lh.push({ start: startTick + 12, dur: 4, pitches: [sighEnd], arpeggiate: false });
      }
    } else if (isCadenceBar && fullBar) {
      // Dramatic chromatic cello/bass cadenza lead-in (Op. 23 Ballade style)
      if (sectionKind === 'chorus' || henle === 9) {
        lh.push({ start: startTick, dur: 2, pitches: heroOct, arpeggiate: false });
        const runLen = segTicks - 2;
        const walk = buildStepwiseWalk(p5, nextBass + 12, Math.min(8, Math.floor(runLen / 2)), scalePcs, true, 36, 66);
        const sweep = [p5, p8, p10, p12, p10 + 12, p12, ...walk];
        for (let i = 0, t = startTick + 2; t < startTick + segTicks; t += 1, i++) {
          lh.push({ start: t, dur: 1, pitches: [clampNote(sweep[i % sweep.length], 26, 73)], arpeggiate: false });
        }
      } else {
        // Expressive Chopin thumb duet in tenor register over resonant bass octave!
        lh.push({ start: startTick, dur: 4, pitches: bOct, arpeggiate: false });
        const tenor = buildStepwiseWalk(clampNote(p12, 50, 65), clampNote(nextBass + 12, 46, 62), (segTicks - 4) / 2, scalePcs, true, 44, 66);
        for (let i = 0, t = startTick + 4; t < startTick + segTicks; t += 2, i++) {
          const tn = tenor[Math.min(tenor.length - 1, i)];
          lh.push({
            start: t,
            dur: Math.min(2, startTick + segTicks - t),
            pitches: i % 2 === 0 ? enforceHandSpan([clampNote(p8, 40, 56), tn], maxSpan, false).pitches : [tn],
            arpeggiate: false,
          });
        }
      }
    } else if ((sectionKind === 'chorus' || energy >= 0.7) && phrasePos % 2 === 0 && fullBar) {
      // Heroic Chopin Polonaise / Ballade octave-to-chord stride (dramatic contrast to 16th waves!)
      if (beatsPerBar === 3) {
        lh.push({ start: startTick, dur: 4, pitches: heroOct, arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 2, pitches: midC, arpeggiate: false });
        lh.push({ start: startTick + 6, dur: 2, pitches: [clampNote(p5, 34, 54)], arpeggiate: false });
        lh.push({ start: startTick + 8, dur: 4, pitches: enforceHandSpan([...midC.slice(0, 2), p12], maxSpan, false).pitches, arpeggiate: true });
      } else {
        lh.push({ start: startTick, dur: 4, pitches: heroOct, arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 4, pitches: midC, arpeggiate: false });
        lh.push({ start: startTick + 8, dur: 2, pitches: bOct, arpeggiate: false });
        lh.push({ start: startTick + 10, dur: 2, pitches: topPair, arpeggiate: false });
        lh.push({ start: startTick + 12, dur: 4, pitches: midC, arpeggiate: false });
      }
    } else if (
      (henle === 9 && (phrasePos >= 1 || sectionKind === 'chorus')) ||
      (henle === 8 && (phrasePos % 2 === 1 || sectionKind === 'chorus' || rhHoldBar) && segTicks >= 8) ||
      (henle === 7 && sectionKind === 'chorus' && phrasePos === 2 && segTicks >= 8)
    ) {
      // Sweeping Romantic 16th-note wide arpeggio cascade (Op. 10 / Op. 25 / Ballade!)
      lh.push({ start: startTick, dur: henle === 9 ? 1 : 2, pitches: henle === 9 ? heroOct : bOct, arpeggiate: false });
      const sweepA = [p5, p8, p10, p12, p8 + 12, p10 + 12, p8 + 12, p12, p10, p8, p5, p10, p12, p10, p8];
      const sweepB = [p5, p10, p8, p12, p10 + 12, p12, p10, p8, p5, p8, p10, p12, p10, p8, p5];
      const sweep = phrasePos % 2 === 0 ? sweepA : sweepB;
      const off = henle === 9 ? 1 : 2;
      for (let i = 0, t = startTick + off; t < startTick + segTicks; t += 1, i++) {
        lh.push({ start: t, dur: 1, pitches: [clampNote(sweep[i % sweep.length], 26, 74)], arpeggiate: false });
      }
    } else {
      // Lush Op. 48 wide 8th-note Nocturne broken-10ths with resonant inner chords
      const seqP = phrasePos % 2 === 0
        ? [bOct, [p5], [p10], topPair, [p8], midC, [p12], [p10]]
        : [bOct, [p8], midC, [p12], [p10], [p8], topPair, [p5]];
      for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
        const ps = seqP[i % seqP.length].map((x) => clampNote(x, 28, 69));
        lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: ps, arpeggiate: false });
      }
    }
    return lh;
  }

  // ==========================================================================
  // STYLE 3: JAZZ SOLO (Bill Evans Rootless Comping, Walking Bass, Modal Pedal, Stride 10ths & Bebop Turnarounds)
  // ==========================================================================
  if (pat === 'walking_shell' || pat === 'stride') {
    const typeB = (barIdx + phraseIdx) % 2 === 1;
    const rootless = enforceHandSpan(buildJazzRootlessVoicing(chord, 47, 64, henle >= 7 ? 4 : 3, typeB), maxSpan, false).pitches;
    const shell = enforceHandSpan([bass, seventh], Math.min(maxSpan, 11), false).pitches;
    const strideTen = enforceHandSpan([bass, tenth], maxSpan, false);

    if (henle <= 4) {
      // H3-4: Varied syncopated Jazz comping across the 4-bar phrase (no mechanical repeat!)
      if (segTicks === 16) {
        if (phrasePos === 0) {
          // Bar 1: Classic Charleston (1, 2-and, 4)
          lh.push({ start: startTick, dur: 6, pitches: shell, arpeggiate: false });
          lh.push({ start: startTick + 6, dur: 2, pitches: rootless.slice(0, 3), arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 12, dur: 4, pitches: rootless.slice(0, 3), arpeggiate: false, staccato: henle === 4 });
        } else if (phrasePos === 1) {
          // Bar 2: Syncopated anticipation push on beat 3-and
          lh.push({ start: startTick, dur: 8, pitches: shell, arpeggiate: false });
          lh.push({ start: startTick + 10, dur: 6, pitches: rootless.slice(0, 3), arpeggiate: false });
        } else if (phrasePos === 2) {
          // Bar 3: Two-feel swing bounce (1, 2-and, 3)
          lh.push({ start: startTick, dur: 6, pitches: [bass], arpeggiate: false });
          lh.push({ start: startTick + 6, dur: 2, pitches: rootless.slice(0, 3), arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 8, dur: 8, pitches: [clampNote(fifth, 36, 54)], arpeggiate: false });
        } else {
          // Bar 4: Simple chromatic turnaround into next bar's bass!
          const walk = buildStepwiseWalk(bass, nextBass, 4, scalePcs, true, 33, 54);
          walk.forEach((w, wi) => lh.push({ start: startTick + wi * 4, dur: 4, pitches: [w], arpeggiate: false }));
        }
      } else if (segTicks === 12) {
        if (phrasePos % 2 === 1) {
          lh.push({ start: startTick, dur: 4, pitches: [bass], arpeggiate: false });
          lh.push({ start: startTick + 4, dur: 4, pitches: rootless.slice(0, 3), arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 8, dur: 4, pitches: [clampNote(nextBass - 1, 33, 54)], arpeggiate: false });
        } else {
          lh.push({ start: startTick, dur: 6, pitches: shell, arpeggiate: false });
          lh.push({ start: startTick + 6, dur: 2, pitches: rootless.slice(0, 3), arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 8, dur: 4, pitches: [fifth], arpeggiate: false });
        }
      } else if (segTicks >= 8) {
        lh.push({ start: startTick, dur: 6, pitches: shell, arpeggiate: false });
        lh.push({ start: startTick + 6, dur: segTicks - 6, pitches: rootless.slice(0, 3), arpeggiate: false, staccato: true });
      } else {
        lh.push({ start: startTick, dur: segTicks, pitches: shell, arpeggiate: false });
      }
      return lh;
    }

    if (henle <= 6) {
      // H5-6: Mix Ballad Intro Spreads, Walking Bass + Chromatic Enclosures, Syncopated Bill Evans Comping, and Bridge Pedal Groove!
      const nBeats = Math.max(1, Math.floor(segTicks / 4));
      if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
        // Lush rubato rolled 10th + rootless voicing spread
        lh.push({ start: startTick, dur: 8, pitches: strideTen.pitches, arpeggiate: true });
        lh.push({ start: startTick + 8, dur: segTicks - 8, pitches: rootless, arpeggiate: true });
        return lh;
      }
      if (sectionKind === 'bridge' && segTicks === 16 && phrasePos % 2 === 0) {
        // Cool Latin/Modal Bridge groove (dotted-quarter bass + off-beat rootless punches)
        lh.push({ start: startTick, dur: 6, pitches: shell, arpeggiate: false });
        lh.push({ start: startTick + 6, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
        lh.push({ start: startTick + 8, dur: 4, pitches: [clampNote(fifth, 34, 52)], arpeggiate: false });
        lh.push({ start: startTick + 12, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
        lh.push({ start: startTick + 14, dur: 2, pitches: [clampNote(nextBass - 1, 33, 54)], arpeggiate: false });
        return lh;
      }

      const walk = [bass];
      if (nBeats >= 2) walk.push(closestChordTone(bass + (phraseIdx % 2 === 0 ? (thirdIv === 3 ? 3 : 4) : 7), chord, 34, 52));
      if (nBeats >= 3) walk.push(Math.abs(fifth - bass) <= 9 ? fifth : clampNote(bass + 7, 34, 54));
      if (nBeats >= 4) {
        const lastW = walk[walk.length - 1];
        const app = Math.abs(lastW - (nextBass - 1)) <= Math.abs(lastW - (nextBass + 1)) ? nextBass - 1 : nextBass + 1;
        walk.push(clampNote(app, 33, 54));
      }
      if (nBeats === 2) {
        const app = Math.abs(bass - (nextBass - 1)) <= Math.abs(bass - (nextBass + 1)) ? nextBass - 1 : nextBass + 1;
        walk[1] = clampNote(app, 33, 54);
      }

      if (henle === 6 && sectionKind === 'chorus' && phrasePos % 2 === 0 && segTicks >= 12) {
        // Chorus lift: Stride 10th on beat 1 + crisp rootless comping on beats 2/3/4
        lh.push({ start: startTick, dur: 4, pitches: strideTen.pitches, arpeggiate: strideTen.arpeggiate });
        lh.push({ start: startTick + 4, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
        lh.push({ start: startTick + 6, dur: 2, pitches: [walk[1] || fifth], arpeggiate: false });
        if (segTicks === 16) {
          lh.push({ start: startTick + 8, dur: 4, pitches: [walk[2] || fifth], arpeggiate: false });
          lh.push({ start: startTick + 12, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 14, dur: 2, pitches: [walk[3] || clampNote(nextBass - 1, 33, 54)], arpeggiate: false });
        } else {
          lh.push({ start: startTick + 8, dur: 4, pitches: rootless, arpeggiate: false, staccato: true });
        }
      } else if (henle === 6 && segTicks === 16 && phrasePos === 1) {
        // Syncopated walking + off-beat rootless stabs
        lh.push({ start: startTick, dur: 4, pitches: [walk[0]], arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 2, pitches: [walk[1]], arpeggiate: false });
        lh.push({ start: startTick + 6, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
        lh.push({ start: startTick + 8, dur: 4, pitches: [walk[2]], arpeggiate: false });
        lh.push({ start: startTick + 12, dur: 2, pitches: [walk[3]], arpeggiate: false });
        lh.push({ start: startTick + 14, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
      } else {
        for (let i = 0; i < nBeats; i++) {
          const t = startTick + i * 4;
          const dur = Math.min(4, startTick + segTicks - t);
          if (i === 0 && henle === 6) {
            lh.push({ start: t, dur, pitches: enforceHandSpan([walk[0], seventh], maxSpan, false).pitches, arpeggiate: false });
          } else {
            lh.push({ start: t, dur, pitches: [walk[i % walk.length]], arpeggiate: false });
          }
        }
      }
      return lh;
    }

    // H7-9 Advanced / Virtuoso Jazz (Oscar Peterson, Bill Evans, Art Tatum — 5 contrasting jazz textures!)
    if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
      // Bill Evans rubato ballad spread: deep rolled 10th -> lush rootless 9/13 chord -> subtle ghost-note pickup
      lh.push({ start: startTick, dur: 6, pitches: strideTen.pitches, arpeggiate: true });
      lh.push({ start: startTick + 6, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
      lh.push({ start: startTick + 8, dur: Math.max(4, segTicks - 10), pitches: rootless, arpeggiate: true });
      if (segTicks >= 16) {
        lh.push({ start: startTick + 14, dur: 2, pitches: [clampNote(nextBass - 1, 32, 54)], arpeggiate: false });
      }
      return lh;
    }

    if (sectionKind === 'bridge' && segTicks >= 12 && phrasePos < 3) {
      // Bridge contrast: Driving walking bass with chromatic enclosures + occasional Red Garland off-beat chord punches!
      const nBeats = Math.floor(segTicks / 4);
      const walk = buildStepwiseWalk(bass, nextBass, nBeats, scalePcs, true, 32, 54);
      for (let bi = 0; bi < nBeats; bi++) {
        const t = startTick + bi * 4;
        if (bi === 1 && phrasePos % 2 === 0) {
          lh.push({ start: t, dur: 2, pitches: [walk[bi]], arpeggiate: false });
          lh.push({ start: t + 2, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
        } else if (bi === nBeats - 1 && henle >= 8) {
          // Chromatic enclosure into next downbeat
          lh.push({ start: t, dur: 2, pitches: [clampNote(nextBass + 1, 32, 55)], arpeggiate: false });
          lh.push({ start: t + 2, dur: 2, pitches: [clampNote(nextBass - 1, 32, 55)], arpeggiate: false });
        } else {
          lh.push({ start: t, dur: 4, pitches: bi === 0 ? strideTen.pitches : [walk[bi]], arpeggiate: bi === 0 && strideTen.arpeggiate });
        }
      }
      return lh;
    }

    if (sectionKind === 'verse' && phrasePos % 2 === 1 && segTicks === 16 && henle <= 8) {
      // Verse bar 2/4 contrast: Bill Evans syncopated comping + walking bass dialogue (not non-stop stride!)
      const walk = buildStepwiseWalk(bass, nextBass, 4, scalePcs, true, 32, 54);
      lh.push({ start: startTick, dur: 4, pitches: [walk[0]], arpeggiate: false });
      lh.push({ start: startTick + 4, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
      lh.push({ start: startTick + 6, dur: 2, pitches: [walk[1]], arpeggiate: false });
      lh.push({ start: startTick + 8, dur: 2, pitches: [walk[2]], arpeggiate: false });
      lh.push({ start: startTick + 10, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
      lh.push({ start: startTick + 12, dur: 2, pitches: [walk[3]], arpeggiate: false });
      lh.push({ start: startTick + 14, dur: 2, pitches: [clampNote(nextBass - 1, 32, 55)], arpeggiate: false });
      return lh;
    }

    if (henle <= 8) {
      // H7-8: Oscar Peterson Stride 10ths + altered comping + walking/syncopated variety + bar-4 chromatic pickup!
      if (segTicks >= 8) {
        const nBeats = Math.floor(segTicks / 4);
        if (henle === 8 && phrasePos === 2 && segTicks === 16) {
          // Syncopated Red Garland locked-hand push + chromatic walk into bar 4
          const walk = buildStepwiseWalk(bass, nextBass, 4, scalePcs, true, 32, 54);
          lh.push({ start: startTick, dur: 6, pitches: strideTen.pitches, arpeggiate: strideTen.arpeggiate });
          lh.push({ start: startTick + 6, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 8, dur: 4, pitches: [walk[2]], arpeggiate: false });
          lh.push({ start: startTick + 12, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
          lh.push({ start: startTick + 14, dur: 2, pitches: [walk[3]], arpeggiate: false });
        } else {
          for (let bi = 0; bi < nBeats; bi++) {
            const t = startTick + bi * 4;
            if (bi % 2 === 0) {
              const bPitches = bi === 0 ? strideTen.pitches : [clampNote(fifth, 33, 52)];
              lh.push({ start: t, dur: 4, pitches: bPitches, arpeggiate: bi === 0 && strideTen.arpeggiate });
            } else if (bi === nBeats - 1 && (henle === 8 || isCadenceBar)) {
              const app = nextBass + (nextBass > bass ? -1 : 1);
              lh.push({ start: t, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
              lh.push({ start: t + 2, dur: 2, pitches: [clampNote(app, 32, 55)], arpeggiate: false });
            } else {
              lh.push({ start: t, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
              if (phrasePos === 2) {
                lh.push({ start: t + 2, dur: 2, pitches: [clampNote(fifth, 33, 52)], arpeggiate: false });
              } else {
                lh.push({ start: t + 2, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
              }
            }
          }
        }
      } else {
        lh.push({ start: startTick, dur: 2, pitches: [bass], arpeggiate: false });
        lh.push({ start: startTick + 2, dur: Math.max(1, segTicks - 2), pitches: rootless, arpeggiate: false, staccato: true });
      }
      return lh;
    }

    // H9 Virtuoso: Art Tatum / Oscar Peterson — alternating powerhouse Stride 10ths, walking-plus-comp bars, and 16th-note bebop runs on cadence bars!
    if (segTicks >= 8) {
      const nBeats = Math.floor(segTicks / 4);
      for (let bi = 0; bi < nBeats; bi++) {
        const t = startTick + bi * 4;
        if (bi === 0) {
          lh.push({ start: t, dur: 2, pitches: strideTen.pitches, arpeggiate: strideTen.arpeggiate });
          lh.push({ start: t + 2, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
        } else if (bi === nBeats - 1 && (isCadenceBar || sectionKind === 'chorus')) {
          // 16th-note bebop chromatic walk-up into next bar's root!
          const dir = nextBass >= bass ? 1 : -1;
          const run = [nextBass - 4 * dir, nextBass - 3 * dir, nextBass - 2 * dir, nextBass - dir];
          run.forEach((p, ri) => {
            lh.push({ start: t + ri, dur: 1, pitches: [clampNote(p, 30, 58)], arpeggiate: false });
          });
        } else if (bi % 2 === 1) {
          lh.push({ start: t, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
          lh.push({ start: t + 2, dur: 2, pitches: [clampNote(fifth, 32, 54)], arpeggiate: false });
        } else {
          lh.push({ start: t, dur: 2, pitches: [clampNote(closestChordTone(bass + 4, chord, 34, 52), 32, 54)], arpeggiate: false });
          lh.push({ start: t + 2, dur: 2, pitches: rootless, arpeggiate: false, staccato: true });
        }
      }
    } else {
      lh.push({ start: startTick, dur: 2, pitches: strideTen.pitches, arpeggiate: strideTen.arpeggiate });
      lh.push({ start: startTick + 2, dur: Math.max(1, segTicks - 2), pitches: rootless, arpeggiate: false, staccato: true });
    }
    return lh;
  }

  // ==========================================================================
  // STYLE 4: MOZART (Alberti Bass, K.331 Staccato Chordal Pulse, Broken Triad Waves, Murky Octaves & Scalar Cadences)
  // ==========================================================================
  if (pat === 'alberti_classical') {
    const triad = buildVoicingInRange(chord, 45, 60, 3, true);
    while (triad.length < 3) triad.push(triad[triad.length - 1] + 4);
    const [lo, mid, hi] = triad;
    const upperDyad = enforceHandSpan([mid, hi], maxSpan, false).pitches;

    if (henle <= 4) {
      if ((sectionKind === 'intro' || sectionKind === 'bridge') && phrasePos % 2 === 0 && fullBar) {
        // K.331 Classical staccato bass + light inner dyads for breathing contrast
        lh.push({ start: startTick, dur: 4, pitches: [lo], arpeggiate: false });
        for (let bi = 1; bi < beatsPerBar; bi++) {
          lh.push({ start: startTick + bi * 4, dur: 4, pitches: upperDyad, arpeggiate: false, staccato: true });
        }
      } else if (isCadenceBar && fullBar) {
        // Crisp Classical quarter-note cadential bass walk into next phrase
        const walk = buildStepwiseWalk(lo, nextBass + (lo - bass >= 10 ? 12 : 0), beatsPerBar, scalePcs, false, 40, 60);
        walk.forEach((p, bi) => lh.push({ start: startTick + bi * 4, dur: 4, pitches: [p], arpeggiate: false, staccato: bi > 0 }));
      } else {
        const seq = beatsPerBar === 3 && segTicks === 12
          ? (phrasePos === 2 ? [lo, mid, hi, lo + 12, hi, mid] : [lo, mid, hi, mid, hi, mid])
          : (phrasePos === 2 ? [lo, mid, hi, mid, lo, hi, mid, hi] : [lo, hi, mid, hi]);
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 36, 65)], arpeggiate: false });
        }
      }
      return lh;
    }

    if (henle <= 6) {
      if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
        // Graceful K.332 / K.331 Classical quarter-note bass + delicate staccato chords
        lh.push({ start: startTick, dur: 4, pitches: [bass], arpeggiate: false });
        for (let bi = 1; bi < beatsPerBar; bi++) {
          lh.push({ start: startTick + bi * 4, dur: 4, pitches: upperDyad, arpeggiate: false, staccato: true });
        }
      } else if (isCadenceBar && fullBar) {
        // Authentic Mozart 8th-note cadential scalar bass link leading into the next downbeat!
        const walk = buildStepwiseWalk(lo, nextBass + (lo - bass >= 10 ? 12 : 0), segTicks / 2, scalePcs, false, 38, 62);
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: 2, pitches: [walk[Math.min(walk.length - 1, i)]], arpeggiate: false });
        }
      } else if (sectionKind === 'chorus' || energy > 0.68) {
        // Sturm-und-Drang Murky broken octaves & lively Classical drive
        if (phrasePos === 0 && fullBar) {
          lh.push({ start: startTick, dur: 4, pitches: enforceHandSpan([bass, octBass], maxSpan, false).pitches, arpeggiate: false });
          for (let bi = 1; bi < beatsPerBar; bi++) {
            lh.push({ start: startTick + bi * 4, dur: 2, pitches: upperDyad, arpeggiate: false, staccato: true });
            lh.push({ start: startTick + bi * 4 + 2, dur: 2, pitches: [lo], arpeggiate: false, staccato: true });
          }
        } else {
          const seq = phrasePos % 2 === 0
            ? [bass, octBass, mid, hi, bass, octBass, hi, mid]
            : [bass, octBass, bass, octBass, mid, hi, mid, hi];
          for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
            lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 34, 65)], arpeggiate: false });
          }
        }
      } else if ((sectionKind === 'bridge' || phrasePos === 1) && fullBar) {
        // Trommelbass / light Classical off-beat dyad dialogue (prevents relentless Alberti!)
        const pedalPair = enforceHandSpan([lo, mid], maxSpan, false).pitches;
        if (phraseIdx % 2 === 0) {
          lh.push({ start: startTick, dur: 4, pitches: [bass], arpeggiate: false });
          for (let bi = 1; bi < beatsPerBar; bi++) {
            lh.push({ start: startTick + bi * 4, dur: 2, pitches: upperDyad, arpeggiate: false, staccato: true });
            lh.push({ start: startTick + bi * 4 + 2, dur: 2, pitches: [mid], arpeggiate: false, staccato: true });
          }
        } else {
          for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
            lh.push({ start: t, dur: 2, pitches: i % 4 === 0 ? [bass] : pedalPair, arpeggiate: false, staccato: i % 2 === 1 });
          }
        }
      } else {
        // Varied Alberti & rising broken-triad waves
        const seq = phrasePos === 2
          ? [lo, mid, hi, clampNote(lo + 12, 48, 66), hi, mid, hi, mid]
          : (beatsPerBar === 3 && segTicks === 12 ? [lo, mid, hi, mid, hi, mid] : [lo, hi, mid, hi]);
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 36, 66)], arpeggiate: false });
        }
      }
      return lh;
    }

    // H7-9 Advanced / Concert Virtuoso Mozart (Piano Sonata K.310 / Concerto K.466 — crisp contrast, never monotonous!)
    if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
      // Crisp Classical orchestral chords + staccato bass (before launching into 16th-note Alberti!)
      lh.push({ start: startTick, dur: 4, pitches: enforceHandSpan([bass, octBass], maxSpan, false).pitches, arpeggiate: false });
      for (let bi = 1; bi < beatsPerBar; bi++) {
        lh.push({ start: startTick + bi * 4, dur: 2, pitches: upperDyad, arpeggiate: false, staccato: true });
        lh.push({ start: startTick + bi * 4 + 2, dur: 2, pitches: [lo], arpeggiate: false, staccato: true });
      }
    } else if (isCadenceBar && fullBar) {
      // Mozart Piano Concerto 16th-note scalar cadential run into next phrase!
      const runStart = clampNote(lo, 40, 58);
      const runTarget = clampNote(nextBass + 12, 42, 60);
      if (henle >= 8) {
        lh.push({ start: startTick, dur: 4, pitches: enforceHandSpan([bass, octBass], maxSpan, false).pitches, arpeggiate: false });
        const run = buildStepwiseWalk(runStart, runTarget, segTicks - 4, scalePcs, false, 36, 64);
        for (let i = 0, t = startTick + 4; t < startTick + segTicks; t += 1, i++) {
          lh.push({ start: t, dur: 1, pitches: [run[Math.min(run.length - 1, i)]], arpeggiate: false });
        }
      } else {
        const walk = buildStepwiseWalk(runStart, runTarget, segTicks / 2, scalePcs, false, 36, 64);
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: 2, pitches: [walk[Math.min(walk.length - 1, i)]], arpeggiate: false });
        }
      }
    } else if (sectionKind === 'bridge' && phrasePos % 2 === 0 && fullBar) {
      // Classical Sturm-und-Drang syncopated octaves + staccato inner chords (dramatic breathing space!)
      for (let bi = 0; bi < beatsPerBar; bi++) {
        const t = startTick + bi * 4;
        lh.push({ start: t, dur: 2, pitches: bi === 0 ? [bass, octBass] : [lo], arpeggiate: false, staccato: bi > 0 });
        lh.push({ start: t + 2, dur: 2, pitches: upperDyad, arpeggiate: false, staccato: true });
      }
    } else if (sectionKind === 'chorus' || henle === 9) {
      // Concerto Finale 16th-note broken-octave & wide Alberti brilliance (alternating figure per bar!)
      const seq = phrasePos % 2 === 0
        ? [bass, octBass, mid, hi, bass, hi, octBass, mid]
        : [bass, mid, octBass, hi, octBass, mid, bass, hi];
      for (let i = 0, t = startTick; t < startTick + segTicks; t += 1, i++) {
        lh.push({ start: t, dur: 1, pitches: [clampNote(seq[i % seq.length], 33, 66)], arpeggiate: false });
      }
    } else if (rhBusyBar && henle === 7 && fullBar) {
      // When RH plays virtuosic Mozart 16th-note runs, LH switches to crisp 8th-note murky/Alberti so textures stay transparent!
      const seq = [bass, octBass, mid, hi, lo, hi, mid, hi];
      for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
        lh.push({ start: t, dur: 2, pitches: [clampNote(seq[i % seq.length], 34, 65)], arpeggiate: false });
      }
    } else {
      // Sonata-Allegro 16th-note Alberti alternating with rising broken-triad figures!
      const seq = phrasePos % 2 === 0 ? [lo, hi, mid, hi] : [lo, mid, hi, clampNote(lo + 12, 48, 66), hi, mid, hi, mid];
      for (let i = 0, t = startTick; t < startTick + segTicks; t += 1, i++) {
        lh.push({ start: t, dur: 1, pitches: [clampNote(seq[i % seq.length], 35, 66)], arpeggiate: false });
      }
    }
    return lh;
  }

  // ==========================================================================
  // STYLE 5: POP CONCERT (Ballad Breathing Chords, Syncopated Groove, 1-5-8-9-10 Waves, Octave Chorus & Animenz Cascades)
  // ==========================================================================
  const popOpen = enforceHandSpan([bass, fifth, octBass], maxSpan, false).pitches;
  const popMid = enforceHandSpan(buildVoicingInRange(chord, 47, 62, 3), maxSpan, false).pitches;

  if (henle <= 4) {
    if (isCadenceBar && fullBar) {
      // Stepwise pop bass transition leading into the next phrase
      const walk = buildStepwiseWalk(bass, nextBass, beatsPerBar, scalePcs, false, 33, 55);
      walk.forEach((p, bi) => lh.push({ start: startTick + bi * 4, dur: 4, pitches: [p], arpeggiate: false }));
    } else if (segTicks === 16) {
      if (phrasePos === 1 && henle === 4) {
        // Gentle broken ballad bar for contrast
        const seq = [bass, fifth, octBass, fifth, ninth, octBass, fifth, octBass];
        for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
          lh.push({ start: t, dur: 2, pitches: [clampNote(seq[i], 33, 66)], arpeggiate: false });
        }
      } else {
        // Syncopated pop dotted-quarter + eighth groove
        lh.push({ start: startTick, dur: 6, pitches: [bass, fifth], arpeggiate: false });
        lh.push({ start: startTick + 6, dur: 2, pitches: [octBass], arpeggiate: false });
        lh.push({ start: startTick + 8, dur: 8, pitches: henle === 4 ? popOpen : [bass, fifth], arpeggiate: false });
      }
    } else {
      lh.push({ start: startTick, dur: segTicks, pitches: [bass, fifth], arpeggiate: false });
    }
    return lh;
  }

  if (henle <= 6) {
    if ((sectionKind === 'intro' || sectionKind === 'outro' || energy < 0.42) && phrasePos < 3 && fullBar) {
      // Intimate modern ballad: warm sustained open 5th/octave with gentle syncopated breath on beat 4
      lh.push({ start: startTick, dur: Math.max(8, segTicks - 4), pitches: popOpen, arpeggiate: phrasePos === 0 });
      lh.push({ start: startTick + Math.max(8, segTicks - 4), dur: 4, pitches: [clampNote(fifth, 40, 60)], arpeggiate: false });
    } else if (isCadenceBar && fullBar) {
      // Pop pre-chorus / phrase-turnaround bass walk-up into next bar's root!
      lh.push({ start: startTick, dur: 4, pitches: [bass, fifth], arpeggiate: false });
      const walk = buildStepwiseWalk(octBass, nextBass + 12, (segTicks - 4) / 2, scalePcs, false, 40, 62);
      for (let i = 0, t = startTick + 4; t < startTick + segTicks; t += 2, i++) {
        lh.push({ start: t, dur: 2, pitches: [walk[Math.min(walk.length - 1, i)]], arpeggiate: false });
      }
    } else if (sectionKind === 'chorus' && fullBar) {
      // Anthemic driving Pop Chorus: rhythmic octave-anchored propulsion!
      const octHit = enforceHandSpan(lowOct, maxSpan, false).pitches;
      if (beatsPerBar === 4) {
        if (phrasePos % 2 === 0) {
          // Dotted-quarter powerhouse pop anthem groove
          lh.push({ start: startTick, dur: 6, pitches: octHit, arpeggiate: false });
          lh.push({ start: startTick + 6, dur: 2, pitches: [clampNote(fifth, 40, 60), clampNote(octBass, 44, 64)], arpeggiate: false });
          lh.push({ start: startTick + 8, dur: 4, pitches: octHit, arpeggiate: false });
          lh.push({ start: startTick + 12, dur: 2, pitches: [clampNote(fifth, 40, 60)], arpeggiate: false });
          lh.push({ start: startTick + 14, dur: 2, pitches: [clampNote(octBass, 44, 64)], arpeggiate: false });
        } else {
          const seq = [octHit, [fifth], [octBass], [tenth], [fifth + 12], [tenth], [octBass], [fifth]];
          for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
            lh.push({ start: t, dur: 2, pitches: seq[i % seq.length].map((x) => clampNote(x, 30, 68)), arpeggiate: false });
          }
        }
      } else {
        lh.push({ start: startTick, dur: 4, pitches: octHit, arpeggiate: false });
        lh.push({ start: startTick + 4, dur: 4, pitches: popMid, arpeggiate: false });
        lh.push({ start: startTick + 8, dur: 4, pitches: popMid, arpeggiate: false });
      }
    } else if (sectionKind === 'bridge' && phrasePos % 2 === 0 && segTicks === 16) {
      // Syncopated Pop Bridge groove
      lh.push({ start: startTick, dur: 6, pitches: popOpen, arpeggiate: false });
      lh.push({ start: startTick + 6, dur: 2, pitches: [clampNote(ninth, 46, 65)], arpeggiate: false });
      lh.push({ start: startTick + 8, dur: 4, pitches: popMid, arpeggiate: false });
      lh.push({ start: startTick + 12, dur: 4, pitches: [clampNote(fifth, 40, 60)], arpeggiate: false });
    } else {
      // Lyrical broken 1-5-8-9-10 ballad arpeggio (alternating contour!)
      const seq = phrasePos % 2 === 0
        ? [bass, fifth, octBass, fifth, tenth, fifth, octBass, fifth]
        : [bass, fifth, octBass, ninth, tenth, octBass, fifth, octBass];
      for (let i = 0, t = startTick; t < startTick + segTicks; t += 2, i++) {
        lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 31, 67)], arpeggiate: false });
      }
    }
    return lh;
  }

  // H7-9 Advanced / Concert Virtuoso Pop (Kyle Landry / Animenz Showpiece — cinematic arcs & varied propulsion!)
  const anchor = enforceHandSpan(lowOct, maxSpan, false).pitches;
  if ((sectionKind === 'intro' || sectionKind === 'outro') && phrasePos < 2 && fullBar) {
    // Cinematic hush before the storm: rolled wide 10th + tender high 8th-note bell echo
    const wide = enforceHandSpan([bass, fifth, octBass, tenth], maxSpan, false);
    lh.push({ start: startTick, dur: 6, pitches: wide.pitches, arpeggiate: true });
    const bell = [ninth, tenth, fifth + 12, tenth, ninth];
    for (let i = 0, t = startTick + 6; t < startTick + segTicks; t += 2, i++) {
      lh.push({ start: t, dur: Math.min(2, startTick + segTicks - t), pitches: [clampNote(bell[i % bell.length], 48, 70)], arpeggiate: false });
    }
  } else if (isCadenceBar && fullBar) {
    // Explosive Animenz pre-chorus rising 16th-note swell OR dramatic syncopated octave-walk turnaround!
    if (sectionKind === 'chorus' || energy >= 0.62 || henle === 9) {
      lh.push({ start: startTick, dur: 2, pitches: anchor, arpeggiate: false });
      const swell = [fifth, octBass, ninth, tenth, fifth + 12, octBass + 12, ninth + 12, tenth + 12, fifth + 12, octBass + 12, tenth, ninth, octBass, fifth];
      for (let i = 0, t = startTick + 2; t < startTick + segTicks; t += 1, i++) {
        lh.push({ start: t, dur: 1, pitches: [clampNote(swell[i % swell.length], 28, 74)], arpeggiate: false });
      }
    } else {
      // Rhythmic octave-bass walk-up leading powerfully into next phrase
      const walk = buildStepwiseWalk(bass, nextBass, beatsPerBar, scalePcs, false, 30, 50);
      for (let bi = 0; bi < beatsPerBar; bi++) {
        const t = startTick + bi * 4;
        const p = walk[bi];
        const oct = enforceHandSpan([p, p + 12], maxSpan, false).pitches;
        lh.push({ start: t, dur: 2, pitches: oct, arpeggiate: false });
        lh.push({ start: t + 2, dur: 2, pitches: [clampNote(p + 7, 38, 60)], arpeggiate: false });
      }
    }
  } else if ((sectionKind === 'chorus' || energy >= 0.68) && phrasePos === 0 && segTicks === 16) {
    // Powerhouse Pop/Anime Chorus stride-octave groove (thunderous contrast to 16th arpeggio bars!)
    lh.push({ start: startTick, dur: 2, pitches: anchor, arpeggiate: false });
    lh.push({ start: startTick + 2, dur: 2, pitches: popMid, arpeggiate: false });
    lh.push({ start: startTick + 4, dur: 2, pitches: [clampNote(fifth, 36, 56)], arpeggiate: false });
    lh.push({ start: startTick + 6, dur: 2, pitches: anchor, arpeggiate: false });
    lh.push({ start: startTick + 8, dur: 2, pitches: popMid, arpeggiate: false });
    lh.push({ start: startTick + 10, dur: 2, pitches: [clampNote(octBass, 40, 60)], arpeggiate: false });
    lh.push({ start: startTick + 12, dur: 2, pitches: anchor, arpeggiate: false });
    lh.push({ start: startTick + 14, dur: 2, pitches: popMid, arpeggiate: false });
  } else if (sectionKind === 'bridge' && phrasePos % 2 === 0 && fullBar) {
    // Expressive Bridge breathing: deep octave + syncopated mid chords + rising 8th fill
    lh.push({ start: startTick, dur: 6, pitches: anchor, arpeggiate: false });
    lh.push({ start: startTick + 6, dur: 2, pitches: popMid, arpeggiate: false });
    const tail = [fifth, octBass, tenth, fifth + 12];
    for (let i = 0, t = startTick + 8; t < startTick + segTicks; t += 2, i++) {
      lh.push({ start: t, dur: 2, pitches: [clampNote(tail[i % tail.length], 36, 68)], arpeggiate: false });
    }
  } else if (henle === 9) {
    // H9 Virtuoso: Explosive 16th-note 2-octave cascades anchored by octave bass hits (varied contours!)
    const seqA = [fifth, octBass, ninth, tenth, fifth + 12, octBass + 12, fifth + 12];
    const seqB = [fifth, tenth, octBass, fifth + 12, ninth + 12, fifth + 12, tenth];
    const seq = phrasePos % 2 === 0 ? seqA : seqB;
    for (let t = startTick; t < startTick + segTicks; t += 1) {
      const rel = t - startTick;
      if (rel === 0 || (rel === 8 && segTicks >= 12)) {
        lh.push({ start: t, dur: 1, pitches: anchor, arpeggiate: false });
      } else {
        lh.push({ start: t, dur: 1, pitches: [clampNote(seq[(rel - 1) % seq.length], 28, 72)], arpeggiate: false });
      }
    }
  } else {
    // H7-8: Alternate wide 8th-note sweeping concert waves and 16th-note climactic propulsion!
    lh.push({ start: startTick, dur: 2, pitches: anchor, arpeggiate: false });
    const use16 = (henle === 8 && (sectionKind === 'chorus' || phrasePos === 2 || rhHoldBar) && segTicks >= 8)
      || (henle === 7 && sectionKind === 'chorus' && phrasePos === 2 && segTicks >= 8);
    const step = use16 ? 1 : 2;
    const seq = phrasePos % 2 === 0
      ? [fifth, octBass, tenth, fifth + 12, octBass + 12, fifth + 12, tenth, octBass]
      : [fifth, ninth, octBass, fifth + 12, tenth, octBass + 12, fifth + 12, tenth];
    for (let i = 0, t = startTick + 2; t < startTick + segTicks; t += step, i++) {
      lh.push({ start: t, dur: Math.min(step, startTick + segTicks - t), pitches: [clampNote(seq[i % seq.length], 30, 71)], arpeggiate: false });
    }
  }
  return lh;
}

function arrangeRhMeasure(melodyNotes, chordSpans, barTicks, style, henle, energy, maxSpan, scalePcs, isLastBar) {
  const rhV1 = [];
  const rhV2 = [];
  const chordAt = (tick) => {
    for (const [s, e, ch] of chordSpans) {
      if (tick >= s && tick < e) return ch;
    }
    return chordSpans[0][2];
  };

  // Empty instrumental intro/interlude bars: render unmistakable style-specific concert figures!
  if (!melodyNotes || melodyNotes.length === 0) {
    for (const [s, e, ch] of chordSpans) {
      const seg = e - s;
      if (henle <= 2) {
        const { pitches } = enforceHandSpan(buildVoicingInRange(ch, 60, 72, 2), Math.min(maxSpan, 10), true);
        rhV1.push({ start: s, dur: seg, pitches, arpeggiate: false });
      } else if (style.id === 'ghibli' && seg >= 4) {
        // Shimmering Hisaishi upper-register celesta/bell arpeggio
        const bell = buildVoicingInRange(ch, 67, 84, henle >= 7 ? 4 : 3);
        const step = henle >= 8 ? 1 : henle >= 5 ? 2 : 4;
        for (let i = 0, t = s; t < e; t += step, i++) {
          rhV1.push({ start: t, dur: Math.min(step, e - t), pitches: [bell[i % bell.length]], arpeggiate: false });
        }
      } else if (style.id === 'jazz' && seg >= 4) {
        // Syncopated jazz comping chords + Henle 7+ swinging bebop scalar turnaround fill!
        const jVoicing = enforceHandSpan(buildJazzRootlessVoicing(ch, 58, 76, henle >= 6 ? 4 : 3, false), maxSpan, true).pitches;
        if (henle >= 7 && seg >= 8) {
          rhV1.push({ start: s, dur: 6, pitches: jVoicing, arpeggiate: true });
          const step = henle >= 9 ? 1 : 2;
          let p = jVoicing[jVoicing.length - 1] || 72;
          for (let t = s + 6; t < e; t += step) {
            p += 1;
            while (!scalePcs.includes(p % 12) && p < 84) p++;
            rhV1.push({ start: t, dur: Math.min(step, e - t), pitches: [Math.min(84, p)], arpeggiate: false });
          }
        } else {
          rhV1.push({ start: s, dur: Math.min(6, seg), pitches: jVoicing, arpeggiate: false });
          if (seg > 6) rhV1.push({ start: s + 6, dur: seg - 6, pitches: jVoicing, arpeggiate: false, staccato: true });
        }
      } else if (style.id === 'mozart' && seg >= 4) {
        // Sparkling Classical scale / broken-chord motif
        const triad = buildVoicingInRange(ch, 62, 79, 4);
        const step = henle >= 7 ? 1 : 2;
        for (let i = 0, t = s; t < e; t += step, i++) {
          rhV1.push({ start: t, dur: Math.min(step, e - t), pitches: [triad[i % triad.length]], arpeggiate: false, staccato: step === 2 && i % 2 === 1 });
        }
      } else if (style.id === 'chopin' && seg >= 8 && henle >= 6) {
        // Lyrical rolled Romantic chord blooming into delicate falling sigh
        const chNotes = enforceHandSpan(buildVoicingInRange(ch, 60, 79, 4), maxSpan, true).pitches;
        rhV1.push({ start: s, dur: seg, pitches: chNotes, arpeggiate: true });
      } else {
        const { pitches, arpeggiate } = enforceHandSpan(buildVoicingInRange(ch, 60, 76, henle >= 5 ? 3 : 2), maxSpan, true);
        rhV1.push({ start: s, dur: seg, pitches, arpeggiate: arpeggiate || style.id === 'chopin' });
      }
    }
    return { rhV1, rhV2 };
  }

  const sorted = [...melodyNotes].sort((a, b) => Number(a.start) - Number(b.start));
  const cleaned = [];
  let cursor = 0;
  for (const n of sorted) {
    const st = Math.max(cursor, Math.round(Number(n.start)));
    if (st >= barTicks) break;
    const dur = Math.min(Math.round(Number(n.dur)), barTicks - st);
    if (dur <= 0) continue;
    cleaned.push({ start: st, dur, midi: Math.round(Number(n.midi)) });
    cursor = st + dur;
  }

  cleaned.forEach((mn, idx) => {
    const { start: st, dur } = mn;
    const topP = mn.midi;
    const ch = chordAt(st);
    const isDownbeat = st === 0;
    const isStrong = st % 4 === 0;
    const isFirst = idx === 0;
    const isLast = idx === cleaned.length - 1;

    // 100% melody pitch & rhythm preservation: topP NEVER moves!
    let pitches = [topP];
    let arp = false;
    let staccato = false;

    // Henle 1-2: Pure single-note RH melody (zero RH chords — crystal-clear sight-reading!)
    if (henle >= 3) {
      const pool = buildVoicingInRange(ch, Math.max(54, topP - maxSpan), topP - 3, 4).filter(
        (h) => topP - h >= 3
      );

      if (style.id === 'ghibli') {
        if (henle >= 9 && topP >= 64 && (isStrong || dur >= 4)) {
          // H9: Full Hisaishi concert octave + lush quartal/add9 inner tones
          pitches = [topP - 12, ...pool.slice(-2), topP];
          arp = dur >= 6 && isStrong;
        } else if (henle >= 7 && topP >= 65 && (isStrong || (henle === 8 && dur >= 4))) {
          // H7-8: Concert octave melody with warm inner add9 harmony
          pitches = [topP - 12, ...(pool.length ? [pool[pool.length - 1]] : []), topP];
        } else if (henle >= 5 && (isStrong || dur >= 4) && pool.length) {
          // H5-6: Rich 3-note quartal/add9 RH harmonization
          pitches = henle === 6 || energy >= 0.58 ? [...pool.slice(-2), topP] : [pool[pool.length - 1], topP];
        } else if (henle >= 3 && (henle === 4 ? isStrong : isDownbeat) && pool.length) {
          // H3-4: Clean 2-note interval support
          pitches = [pool[pool.length - 1], topP];
        }
      } else if (style.id === 'chopin') {
        if (henle >= 9 && topP >= 64 && (isStrong || dur >= 4)) {
          // H9: Heroic Ballade octave + full Romantic inner voicing
          pitches = [topP - 12, ...pool.slice(-2), topP];
          arp = dur >= 4 && isStrong;
        } else if (henle >= 7 && topP >= 65 && (isStrong || dur >= 4)) {
          // H7-8: Cantabile octave melody + singing inner Voice 2 duet
          pitches = [topP - 12, ...(pool.length ? [pool[pool.length - 1]] : []), topP];
          arp = dur >= 6 && isStrong;
        } else if (henle >= 5 && isStrong && pool.length) {
          // H5-6: Expressive Chopin singing inner Voice 2 beneath sustained soprano
          if (dur >= 4 && pool.length >= 2) {
            const half = Math.floor(dur / 2);
            rhV2.push({ start: st, dur: half, pitches: [pool[pool.length - 1]], arpeggiate: false });
            rhV2.push({ start: st + half, dur: dur - half, pitches: [pool[pool.length - 2]], arpeggiate: false });
          } else {
            pitches = [pool[pool.length - 1], topP];
          }
        } else if (henle >= 3 && (henle === 4 ? isStrong : isDownbeat) && pool.length) {
          pitches = [pool[pool.length - 1], topP];
        }
      } else if (style.id === 'jazz') {
        // Authentic Jazz Drop-2 / Bill Evans Quartal / George Shearing "Locked-Hands" voicings!
        const jPool = buildVoicingInRange(ch, Math.max(52, topP - maxSpan), topP - 2, 5, false).filter(
          (h) => topP - h >= 2 && topP - h <= maxSpan
        );
        if (henle >= 9 && jPool.length >= 2) {
          // H9: George Shearing / Art Tatum "Locked-Hands" 4-note Drop-2 block chords on almost EVERY note!
          pitches = [topP - 12, ...jPool.slice(-2), topP];
          arp = dur >= 8;
        } else if (henle >= 7 && (isStrong || dur >= 2) && jPool.length) {
          // H7-8: Bill Evans / Red Garland lush 4-note rootless jazz block chords!
          const inner = jPool.slice(-3);
          pitches = [...inner, topP];
          arp = dur >= 6 && isStrong;
        } else if (henle >= 5 && (isStrong || dur >= 4) && jPool.length) {
          // H5-6: Crisp 3-note jazz color voicings (3rds, 7ths, 9ths, 13ths strictly under melody)
          pitches = [...jPool.slice(-2), topP];
          arp = dur >= 8 && henle === 6;
        } else if (henle >= 3 && (henle === 4 ? isStrong : isDownbeat) && jPool.length) {
          // H3-4: Clean 2-note jazz guide-tone (3rd/7th) under melody
          pitches = [jPool[jPool.length - 1], topP];
        }
        // Crisp jazz articulation on short off-beat 8th notes
        staccato = dur === 2 && st % 4 === 2 && henle >= 4;
      } else if (style.id === 'mozart') {
        // Pure Classical transparency: sweet parallel 3rds/6ths + crisp staccato, octaves only at H8-9 climaxes!
        const sweet = pool.filter((h) => [3, 4, 8, 9].includes(topP - h));
        if (henle >= 9 && topP >= 66 && isStrong) {
          pitches = [topP - 12, ...(sweet.length ? [sweet[sweet.length - 1]] : []), topP];
        } else if (henle >= 7 && (isStrong || dur >= 4) && sweet.length) {
          pitches = [sweet[sweet.length - 1], topP];
        } else if (henle >= 5 && isStrong && sweet.length) {
          pitches = [sweet[sweet.length - 1], topP];
        } else if (henle === 4 && isDownbeat && sweet.length) {
          pitches = [sweet[sweet.length - 1], topP];
        }
        staccato = dur <= 2 && !isFirst && idx % 2 === 1;
      } else if (style.id === 'pop') {
        if (henle >= 9 && topP >= 64 && (isStrong || dur >= 2)) {
          // H9 Animenz: Bold concert octaves with full inner chord tones!
          pitches = [topP - 12, ...pool.slice(-2), topP];
        } else if (henle >= 7 && topP >= 65 && (isStrong || dur >= 4)) {
          // H7-8 Kyle Landry: Driving octave-doubled concert melody!
          pitches = [topP - 12, ...(pool.length ? [pool[pool.length - 1]] : []), topP];
        } else if (henle >= 5 && (isStrong || (henle === 6 && dur >= 4)) && pool.length) {
          pitches = henle === 6 && energy >= 0.65 ? [...pool.slice(-2), topP] : [pool[pool.length - 1], topP];
        } else if (henle >= 3 && (henle === 4 ? isStrong : isDownbeat) && pool.length) {
          pitches = [pool[pool.length - 1], topP];
        }
      }

      // Style-idiomatic inner Voice 2 counter-motion beneath sustained melody notes (Henle 6-9)
      // Strictly below topP on clean beat/8th boundaries (never odd 16th rests!) so Voice 1 stays 100% faithful!
      if (
        henle >= 6 && dur >= 6 && st % 2 === 0 && !isLastBar &&
        pool.length >= 2 &&
        !rhV2.some((v) => v.start >= st && v.start < st + dur)
      ) {
        const offset = dur >= 8 ? 4 : 2;
        const innerStart = st + offset;
        const innerRem = dur - offset;
        if (style.id === 'jazz' && henle >= 7 && innerRem >= 2) {
          // Syncopated inner jazz comping echo in Voice 2 beneath held melody note
          const jInner = buildJazzRootlessVoicing(ch, Math.max(53, topP - 12), topP - 3, 2, true);
          if (jInner.length) {
            rhV2.push({ start: innerStart, dur: 2, pitches: jInner, arpeggiate: false, staccato: true });
          }
        } else if (['chopin', 'ghibli', 'mozart', 'pop'].includes(style.id) && innerRem >= 4) {
          const step = 2;
          let pi = pool.length - 1;
          for (let t = innerStart; t < st + dur; t += step) {
            rhV2.push({
              start: t,
              dur: Math.min(step, st + dur - t),
              pitches: [pool[pi % pool.length]],
              arpeggiate: false,
            });
            pi = pi > 0 ? pi - 1 : pool.length - 1;
          }
        }
      }
    }

    const enforced = enforceHandSpan(pitches, maxSpan, true);
    pitches = enforced.pitches;
    arp = arp || enforced.arpeggiate;

    rhV1.push({
      start: st,
      dur,
      pitches,
      arpeggiate: arp,
      slurStart: isFirst && cleaned.length > 1 && style.id !== 'jazz',
      slurEnd: isLast && cleaned.length > 1 && style.id !== 'jazz',
      staccato,
    });
  });

  return { rhV1, rhV2 };
}

const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);
const isBlackKey = (midi) => BLACK_KEY_PCS.has(((midi % 12) + 12) % 12);

// Adult-hand biomechanical interval table in semitones between finger pairs (f1 < f2) moving toward pinky (5).
// Calibrated for an adult pianist who comfortably reaches a 9th–10th.
// `chordMax`/`chordHardMax` enforce realistic simultaneous-chord spans (e.g. never 1-3 on a 6th or 2-3 on a P4),
// while `melMax`/`melHardMax` allow slightly freer wrist-rotated melodic/arpeggio motion.
const ADULT_PAIR_SPAN = {
  '1-2': { min: 1, ideal: 2.5, chordMax: 4, chordHardMax: 6, melMax: 7, melHardMax: 9 }, // Adult pivots 2<->1 cleanly up to a P5 (7) in arpeggios
  '1-3': { min: 2, ideal: 4.0, chordMax: 6, chordHardMax: 7, melMax: 8, melHardMax: 10 },
  '1-4': { min: 4, ideal: 6.5, chordMax: 10, chordHardMax: 12, melMax: 10, melHardMax: 12 }, // Adult spans 6ths/7ths & black-key octaves with 1-4
  '1-5': { min: 6, ideal: 9.0, chordMax: 12, chordHardMax: 15, melMax: 13, melHardMax: 16 }, // Adult effortlessly spans 5ths–9ths/10ths with 1-5
  '2-3': { min: 1, ideal: 2.0, chordMax: 3, chordHardMax: 4, melMax: 4, melHardMax: 5 },     // Never 2-3 on a P4 (5 semitones) inside a chord!
  '2-4': { min: 2, ideal: 3.5, chordMax: 5, chordHardMax: 6, melMax: 6, melHardMax: 7 },
  '2-5': { min: 5, ideal: 6.5, chordMax: 8, chordHardMax: 9, melMax: 9, melHardMax: 10 },    // Skipping 3 & 4 (2-5) only when >= P4 (5 semitones)
  '3-4': { min: 1, ideal: 1.5, chordMax: 2, chordHardMax: 3, melMax: 3, melHardMax: 4 },
  '3-5': { min: 2, ideal: 3.5, chordMax: 5, chordHardMax: 6, melMax: 5, melHardMax: 6 },
  '4-5': { min: 1, ideal: 1.8, chordMax: 3, chordHardMax: 4, melMax: 3, melHardMax: 4 },
};

const FINGER_COMBOS_RH = {
  2: [[1, 2], [1, 3], [1, 4], [1, 5], [2, 3], [2, 4], [2, 5], [3, 4], [3, 5], [4, 5]],
  3: [
    [1, 2, 3], [1, 2, 4], [1, 2, 5], [1, 3, 4], [1, 3, 5],
    [1, 4, 5], [2, 3, 4], [2, 3, 5], [2, 4, 5], [3, 4, 5],
  ],
  4: [[1, 2, 3, 4], [1, 2, 3, 5], [1, 2, 4, 5], [1, 3, 4, 5], [2, 3, 4, 5]],
  5: [[1, 2, 3, 4, 5]],
};

/** Evaluate internal biomechanical comfort of a candidate chord fingering for an adult hand */
function scoreChordCandidate(pitches, fingers, hand) {
  const n = pitches.length;
  const span = pitches[n - 1] - pitches[0];
  let cost = 0;

  // 1. Adjacent finger-pair biomechanics (using strict simultaneous-chord span bounds)
  for (let k = 0; k < n - 1; k++) {
    const fLo = Math.min(fingers[k], fingers[k + 1]);
    const fHi = Math.max(fingers[k], fingers[k + 1]);
    const d = pitches[k + 1] - pitches[k];
    const spec = ADULT_PAIR_SPAN[`${fLo}-${fHi}`];
    if (!spec) return Infinity;
    if (d > spec.chordHardMax) return Infinity;

    if (d > spec.chordMax) {
      cost += 2.6 * Math.pow(d - spec.chordMax, 1.4);
    } else if (d < spec.min) {
      cost += 3.8 * Math.pow(spec.min - d, 1.35);
    }
    cost += 0.24 * Math.abs(d - spec.ideal);

    // Adult ergonomics: never skip 2 middle fingers (e.g. 2-5 in 1-2-5, or 1-4 in 1-4-5) over a narrow interval
    if (n >= 3 && (fHi - fLo) >= 3) {
      if (d < 5) cost += 7.0;
      if (span < 7) cost += 9.0; // Strictly prevent 1-2-5 / 5-2-1 when chord is narrower than a P5!
    }
    // Avoid 1-5 on a narrow 2-note interval (< tritone/P5)
    if (n === 2 && fLo === 1 && fHi === 5 && d < 6) {
      cost += 6.5;
    }
  }

  // 2. Outer span biomechanics for 3+ note chords
  if (n >= 3) {
    const oLo = Math.min(fingers[0], fingers[n - 1]);
    const oHi = Math.max(fingers[0], fingers[n - 1]);
    const outerSpec = ADULT_PAIR_SPAN[`${oLo}-${oHi}`];
    if (!outerSpec || span > outerSpec.chordHardMax) return Infinity;
    if (span > outerSpec.chordMax) cost += 3.0 * (span - outerSpec.chordMax);
    if (span < outerSpec.min) cost += 4.5 * (outerSpec.min - span);
    cost += 0.16 * Math.abs(span - outerSpec.ideal);
  }

  // 3. Black-key geometry & adult chord conventions
  const anyWhite = pitches.some((p) => !isBlackKey(p));
  const allBlack = !anyWhite;
  for (let k = 0; k < n; k++) {
    const p = pitches[k];
    const f = fingers[k];
    if (isBlackKey(p)) {
      if (f === 1) {
        cost += span >= 8 || allBlack ? 0.55 : 2.6;
      } else if (f === 5) {
        cost += 0.7;
      }
    }
  }

  // 4. Adult octave conventions (1-4 preferred on black-key octaves; 1-5 preferred on white-key octaves)
  if (n === 2 && span >= 11) {
    const oLo = Math.min(fingers[0], fingers[1]);
    const oHi = Math.max(fingers[0], fingers[1]);
    if (oLo === 1 && oHi === 4) {
      if (isBlackKey(pitches[0]) && isBlackKey(pitches[1])) {
        cost -= 1.2;
      } else if (span === 12) {
        cost += 1.6;
      }
    } else if (oLo === 1 && oHi === 5) {
      if (!isBlackKey(pitches[0]) || !isBlackKey(pitches[1])) {
        cost -= 0.4;
      }
    }
  }

  // 5. Mild anatomical naturalness preferences
  const usesThumb = fingers.includes(1);
  if (!usesThumb && span >= 8) cost += 0.85;
  if (n === 3 && fingers.includes(3) && fingers.includes(4) && fingers.includes(5)) {
    cost += 0.8;
  }
  if (n === 2 && span <= 4) {
    const oLo = Math.min(fingers[0], fingers[1]);
    const oHi = Math.max(fingers[0], fingers[1]);
    if (oLo === 4 && oHi === 5) cost += 0.65;
  }

  if (span <= 6 && fingers.includes(5)) {
    const outerIsBlack = isBlackKey(hand === 'rh' ? pitches[n - 1] : pitches[0]);
    cost += outerIsBlack ? 0.5 : 0.25;
  }

  return cost;
}

/** Generate ranked adult-hand fingering candidates for a 1..5-note event */
function buildEventFingerCandidates(pitches, hand, ctx = {}) {
  const n = pitches.length;
  if (n === 0) return [];
  if (n === 1) {
    const p = pitches[0];
    return [1, 2, 3, 4, 5].map((f) => {
      let emit = 0;
      if (isBlackKey(p)) {
        if (f === 1) emit += 2.6;
        else if (f === 5) emit += 1.1;
      }
      if (hand === 'rh') {
        if (f === 4) emit += 0.1;
        if (f === 5) emit += 0.12;
      } else {
        if (f === 4) emit += 0.12;
        if (f === 1 && p < 48 && !ctx.isLhUpperPeak) emit += 1.4;
        // On an LH upper turnaround peak (reached by leaping UP >= P4 and dropping back DOWN >= P4),
        // an adult pianist naturally plays the peak note with thumb (1) on white keys!
        if (ctx.isLhUpperPeak && !isBlackKey(p)) {
          if (f === 1) emit -= 1.35;
          else if (f === 2) emit += 1.2;
          else if (f >= 3) emit += 2.0;
        }
        // On a low LH bass valley (root below surrounding notes by >= P4), anchor with pinky (5)
        if (ctx.isLhBassValley && f === 5) emit -= 0.45;
      }
      return {
        pitches,
        fingers: [f],
        repPitch: p,
        repFinger: f,
        emit,
      };
    });
  }

  const clampedN = Math.min(5, n);
  const rhCombos = FINGER_COMBOS_RH[clampedN] || [[1, 2, 3, 4, 5]];
  const repIdx = hand === 'rh' ? n - 1 : 0;

  const scored = [];
  for (const combo of rhCombos) {
    const baseFingers = hand === 'rh' ? combo : [...combo].reverse();
    const fingers = n === clampedN ? baseFingers : pitches.map((_, i) => baseFingers[Math.min(clampedN - 1, i)]);
    const emit = scoreChordCandidate(pitches.slice(0, clampedN), baseFingers, hand);
    if (Number.isFinite(emit)) {
      scored.push({
        pitches,
        fingers,
        repPitch: pitches[repIdx],
        repFinger: fingers[repIdx],
        emit,
      });
    }
  }

  if (scored.length === 0) {
    const fallback =
      hand === 'rh'
        ? (n === 2 ? [1, 5] : n === 3 ? [1, 2, 5] : [1, 2, 3, 5])
        : (n === 2 ? [5, 1] : n === 3 ? [5, 2, 1] : [5, 3, 2, 1]);
    return [{
      pitches,
      fingers: fallback.slice(0, n),
      repPitch: pitches[repIdx],
      repFinger: fallback[repIdx] || 5,
      emit: 2.0,
    }];
  }

  scored.sort((a, b) => a.emit - b.emit);
  return scored.slice(0, 6);
}

/** Adult-hand biomechanical transition cost from prevCand to curCand */
function fingeringTransitionCost(prevCand, curCand, hand, gapTicks, prevDur, barTicks, isNewBar = false, curCtx = {}) {
  const p1 = prevCand.repPitch;
  const f1 = prevCand.repFinger;
  const p2 = curCand.repPitch;
  const f2 = curCand.repFinger;

  // dirDelta > 0 means moving toward pinky (5): ascending in RH, descending in LH
  const dirDelta = hand === 'rh' ? (p2 - p1) : (p1 - p2);
  const absD = Math.abs(dirDelta);

  const prevSpan = prevCand.pitches[prevCand.pitches.length - 1] - prevCand.pitches[0];
  const curSpan = curCand.pitches[curCand.pitches.length - 1] - curCand.pitches[0];
  const bothOctaves = prevCand.pitches.length === 2 && curCand.pitches.length === 2 && prevSpan >= 11 && curSpan >= 11;

  // Common-tone anchor bonus when two adjacent chords keep the same inner/thumb key under the same finger
  let commonToneBonus = 0;
  if (gapTicks < 2 && prevCand.pitches.length >= 2 && curCand.pitches.length >= 2) {
    const innerP1 = hand === 'rh' ? prevCand.pitches[0] : prevCand.pitches[prevCand.pitches.length - 1];
    const innerF1 = hand === 'rh' ? prevCand.fingers[0] : prevCand.fingers[prevCand.fingers.length - 1];
    const innerP2 = hand === 'rh' ? curCand.pitches[0] : curCand.pitches[curCand.pitches.length - 1];
    const innerF2 = hand === 'rh' ? curCand.fingers[0] : curCand.fingers[curCand.fingers.length - 1];
    if (innerP1 === innerP2 && innerF1 === innerF2) {
      commonToneBonus = -1.1;
    }
  }

  // 1. Consecutive octaves: encourage adult legato 1-5 <-> 1-4 alternating on stepwise/black-key octaves
  if (bothOctaves && dirDelta !== 0) {
    if (f1 !== f2 && absD <= 3) return 0.7;
    if (f1 === 5 && f2 === 5) {
      if (absD <= 2 && (isBlackKey(p1) || isBlackKey(p2))) return 6.2;
      return absD <= 3 ? 3.8 : 2.6;
    }
    return 1.6;
  }

  // 2. Rest / breathing gap between events
  if (gapTicks >= 2) {
    if (gapTicks >= barTicks) {
      return f1 === 5 && f2 === 5 && p1 !== p2 && absD <= 4 ? 1.2 : 0.25;
    }
    let c = 0.45;
    if (p1 !== p2 && f1 === 5 && f2 === 5 && absD <= 7) c += 5.5;
    else if (p1 !== p2 && f1 === f2 && absD <= 4) c += 2.2;
    return c;
  }

  // 3. Repeated identical pitch (outer voice stays on the same key)
  if (dirDelta === 0) {
    const bothChords = prevCand.pitches.length >= 2 && curCand.pitches.length >= 2;
    if (bothChords) {
      const sameNotes =
        prevCand.pitches.length === curCand.pitches.length &&
        prevCand.pitches.every((v, idx) => v === curCand.pitches[idx]);
      if (sameNotes) return f1 === f2 ? 0.2 : 1.4;
      return (f1 === f2 ? 0.45 : 0.9) + commonToneBonus;
    }
    const fJump = Math.abs(f1 - f2);
    // Rapid 16th-note repetitions encourage adjacent finger alternation (e.g. 3->2, 4->3)
    if (prevDur <= 1) {
      if (f1 === f2) return f1 === 5 ? 2.4 : 1.25;
      if (fJump === 1) return 0.45;
      return 1.5 + (fJump - 2) * 1.2 + (f2 === 5 ? 1.4 : 0);
    }
    // 8th/quarter/longer repeated notes: keep same finger cleanly, or switch by 1 finger to prepare upcoming move
    // Never awkwardly jump 2->5 on a repeated inner note!
    if (f1 === f2) return f1 === 5 ? 0.75 : 0.25;
    let c = fJump === 1 ? 0.75 : fJump === 2 ? 1.85 : 4.2;
    if (f2 === 5) c += 1.6;
    return c;
  }

  // 4. SAME FINGER ON DIFFERENT PITCHES — strictly eliminate clunky consecutive 5 -> 5!
  if (f1 === f2) {
    // Natural LH barline bass reset after a sustained chord (>= half note) moving by >= 4th onto a new root
    if (hand === 'lh' && f1 === 5 && isNewBar && prevDur >= 4 && prevCand.pitches.length >= 2 && absD >= 5) {
      return 1.4;
    }
    if (f1 === 5) {
      return absD <= 8 ? 19.0 + (8 - absD) * 0.5 : 10.5;
    }
    // Idiomatic black->white thumb slide (e.g. Db -> C with 1 -> 1)
    if (f1 === 1 && absD <= 2 && isBlackKey(p1) && !isBlackKey(p2)) {
      return 2.6;
    }
    return absD <= 7 ? 12.5 : 5.2;
  }

  // 5. Large leap (absD >= 9): allow clean hand reposition onto an ergonomically natural landing finger
  if (absD >= 9) {
    if (dirDelta < 0 && f2 === 1 && (f1 === 2 || f1 === 3) && absD <= 10) {
      return 1.6 + (isBlackKey(p2) ? 2.2 : 0);
    }
    let c = 1.4;
    if (dirDelta > 0) {
      if (f2 === 1 && isBlackKey(p2)) c += 2.2;
      else if (f2 < 3) c += 0.9;
    } else {
      if (f2 === 5) c += 2.4;
      else if (f2 === 4) c += 0.6;
    }
    return c;
  }

  // 6. Normal monotonic movement toward pinky (dirDelta > 0, f2 > f1)
  if (dirDelta > 0 && f2 > f1) {
    const spec = ADULT_PAIR_SPAN[`${f1}-${f2}`];
    if (!spec) return 6.0;
    // Entering a wide multi-note chord across a barline resets the hand shape cleanly (no cramp against chord outer note)
    if (isNewBar && prevCand.pitches.length === 1 && curCand.pitches.length >= 2 && curSpan >= 7) {
      return 1.1;
    }
    let c = 0.25 + 0.14 * Math.abs(dirDelta - spec.ideal) + commonToneBonus;
    if (dirDelta < spec.min) c += 2.4 + 2.6 * (spec.min - dirDelta);
    else if (dirDelta > spec.melHardMax) c += 4.2 + 1.1 * (dirDelta - spec.melHardMax);
    else if (dirDelta > spec.melMax) c += 1.2 + 1.3 * (dirDelta - spec.melMax);
    if (f1 === 2 && f2 === 5 && dirDelta <= 4) c += 3.8;
    if (f1 === 1 && f2 === 5 && dirDelta <= 5) c += 3.5;
    return Math.max(0.1, c);
  }

  // 7. Normal monotonic movement toward thumb (dirDelta < 0, f2 < f1)
  if (dirDelta < 0 && f2 < f1) {
    const spec = ADULT_PAIR_SPAN[`${f2}-${f1}`];
    if (!spec) return 6.0;
    let c = 0.25 + 0.14 * Math.abs(absD - spec.ideal) + commonToneBonus;
    if (absD < spec.min) c += 2.4 + 2.6 * (spec.min - absD);
    else if (absD > spec.melHardMax) c += 4.2 + 1.1 * (absD - spec.melHardMax);
    else if (absD > spec.melMax) c += 1.0 + 1.1 * (absD - spec.melMax);
    if (f2 === 2 && f1 === 5 && absD <= 4) c += 3.8;
    if (f2 === 1 && f1 === 5 && absD <= 5) c += 3.5;
    // Encourage natural LH 5 -> 2 arpeggio foundation ONLY when ascending further past cur (not when cur is the top peak!)
    if (hand === 'lh' && f1 === 5 && f2 === 2 && absD >= 5 && absD <= 8 && !curCtx.isLhUpperPeak && curCtx.nextGoesHigher) {
      c -= 0.4;
    }
    return Math.max(0.1, c);
  }

  // 8. Moving toward pinky, crossing/resetting to a lower-numbered finger (dirDelta > 0, f2 < f1)
  if (dirDelta > 0) {
    if (f2 === 1 && f1 >= 2 && f1 <= 4) {
      let c = absD <= 2 ? 1.35 : absD <= 4 ? 1.85 + 0.55 * (absD - 2) : 3.6 + 0.9 * (absD - 4);
      if (f1 === 2 && absD <= 2) c += 0.35;
      if (isBlackKey(p2)) c += 4.0;
      if (isBlackKey(p1) && !isBlackKey(p2)) c -= 0.45;
      return c;
    }
    if (f1 === 5 && (f2 === 4 || f2 === 3) && absD <= 2) {
      const contrast = isBlackKey(p1) !== isBlackKey(p2);
      return contrast ? 2.2 : 3.8;
    }
    if (f1 === 4 && f2 === 3 && absD <= 2 && isBlackKey(p1) && !isBlackKey(p2)) {
      return 2.1;
    }
    let c = 5.4 + 0.55 * absD;
    if (f2 === 1 && isBlackKey(p2)) c += 3.0;
    return c;
  }

  // 9. Moving toward thumb, crossing/resetting to a higher-numbered finger (dirDelta < 0, f2 > f1)
  if (f1 === 1 && f2 >= 2 && f2 <= 4) {
    let c = absD <= 2 ? 1.35 : absD <= 4 ? 1.85 + 0.55 * (absD - 2) : 4.8 + 1.2 * (absD - 4);
    if (f2 === 2 && absD <= 2) c += 0.3;
    if (f2 === 2 && absD >= 4) c += 1.4;
    if (isBlackKey(p1)) c += 3.6;
    if (!isBlackKey(p1) && isBlackKey(p2)) c -= 0.45;
    return c;
  }
  if (f1 === 3 && f2 === 4 && absD <= 2 && isBlackKey(p1) && !isBlackKey(p2)) {
    return 2.2;
  }
  let c = 5.6 + 0.55 * absD;
  if (f2 === 5) c += 1.8;
  return c;
}

/**
 * Solve globally optimal adult-hand piano fingerings across all measures for one hand (rh or lh)
 * using multi-candidate Viterbi Dynamic Programming (jointly optimizing single notes AND chords),
 * then selectively retain Henle-style conservatory hints whenever finger motion is non-intuitive
 * (switches, crossings, contractions/extensions, leaps, phrase starts, and melodic turns).
 */
function annotateHandFingerings(arrangedMeasures, voiceKey, hand, barTicks) {
  const flat = [];
  arrangedMeasures.forEach((m, mIdx) => {
    const evs = [...(m[voiceKey] || [])].sort((a, b) => Number(a.start) - Number(b.start));
    evs.forEach((ev, evIdx) => {
      if (!ev.pitches?.length) return;
      const absStart = mIdx * barTicks + Math.round(Number(ev.start));
      const absEnd = absStart + Math.round(Number(ev.dur));
      flat.push({ mIdx, evIdx, ev, absStart, absEnd });
    });
  });
  if (!flat.length) return;

  const N = flat.length;
  // Pre-compute local melodic contour context (LH upper turnaround peaks, bass valleys, continuing ascents)
  const contexts = flat.map((item, i) => {
    const ps = item.ev.pitches;
    const repP = hand === 'rh' ? ps[ps.length - 1] : ps[0];
    const prevPs = i > 0 ? flat[i - 1].ev.pitches : null;
    const nextPs = i < N - 1 ? flat[i + 1].ev.pitches : null;
    const prevP = prevPs ? (hand === 'rh' ? prevPs[prevPs.length - 1] : prevPs[0]) : null;
    const nextP = nextPs ? (hand === 'rh' ? nextPs[nextPs.length - 1] : nextPs[0]) : null;

    const isLhUpperPeak =
      hand === 'lh' &&
      ps.length === 1 &&
      prevP !== null &&
      repP - prevP >= 5 &&
      (nextP === null || nextP < repP);
    const isLhBassValley =
      hand === 'lh' &&
      ps.length === 1 &&
      (prevP === null || prevP - repP >= 5) &&
      nextP !== null &&
      nextP - repP >= 5;
    const nextGoesHigher = nextP !== null && nextP > repP;
    const isMelodicTurn =
      prevP !== null &&
      nextP !== null &&
      ((repP > prevP && repP > nextP) || (repP < prevP && repP < nextP));

    return { isLhUpperPeak, isLhBassValley, nextGoesHigher, isMelodicTurn };
  });

  // Build multi-candidate adult fingerings for EVERY event (both single notes and chords)
  const cands = flat.map((item, i) => buildEventFingerCandidates(item.ev.pitches, hand, contexts[i]));

  // Viterbi DP forward pass
  const dp = cands.map((list) => new Float64Array(list.length).fill(1e9));
  const back = cands.map((list) => new Int32Array(list.length).fill(0));

  for (let c = 0; c < cands[0].length; c++) {
    let startBias = 0;
    if (cands[0][c].pitches.length === 1) {
      const f = cands[0][c].repFinger;
      if (hand === 'lh' && f === 5) startBias = -0.35;
      if (hand === 'rh' && (f === 2 || f === 3)) startBias = -0.2;
    }
    dp[0][c] = cands[0][c].emit + startBias;
  }

  for (let i = 1; i < N; i++) {
    const gapTicks = Math.max(0, flat[i].absStart - flat[i - 1].absEnd);
    const prevDur = Math.max(1, flat[i - 1].absEnd - flat[i - 1].absStart);
    const isNewBar = flat[i].mIdx !== flat[i - 1].mIdx;
    const prevList = cands[i - 1];
    const curList = cands[i];
    for (let c = 0; c < curList.length; c++) {
      let bestCost = 1e12;
      let bestPrev = 0;
      for (let p = 0; p < prevList.length; p++) {
        const tr = fingeringTransitionCost(
          prevList[p],
          curList[c],
          hand,
          gapTicks,
          prevDur,
          barTicks,
          isNewBar,
          contexts[i]
        );
        const total = dp[i - 1][p] + tr + curList[c].emit;
        if (total < bestCost) {
          bestCost = total;
          bestPrev = p;
        }
      }
      dp[i][c] = bestCost;
      back[i][c] = bestPrev;
    }
  }

  // Backtrack optimal global finger sequence
  const chosen = new Array(N);
  let bestLast = 0;
  for (let c = 1; c < dp[N - 1].length; c++) {
    if (dp[N - 1][c] < dp[N - 1][bestLast]) bestLast = c;
  }
  let curIdx = bestLast;
  for (let i = N - 1; i >= 0; i--) {
    chosen[i] = cands[i][curIdx];
    curIdx = back[i][curIdx];
  }

  // Conservatory Hint Thinning: show fingering whenever finger choice is non-intuitive or pianist needs an anchor
  let lastShownFingerPattern = '';
  let notesSinceLastHint = 99;
  for (let i = 0; i < N; i++) {
    const item = flat[i];
    const cur = chosen[i];
    const prev = i > 0 ? chosen[i - 1] : null;
    const gapTicks = i > 0 ? Math.max(0, item.absStart - flat[i - 1].absEnd) : 99;
    const isNewBar = i === 0 || flat[i - 1].mIdx !== item.mIdx;
    const isChord = item.ev.pitches.length >= 2;
    const fingerPattern = cur.fingers.join('-');

    let show = false;
    if (i === 0 || gapTicks >= 2) {
      show = true;
    } else if (isChord) {
      const isSectionStart = isNewBar && Boolean(arrangedMeasures[item.mIdx]?.rehearsalMark);
      const isBigChordLeap = prev ? Math.abs(cur.repPitch - prev.repPitch) >= 5 : true;
      show = fingerPattern !== lastShownFingerPattern || isSectionStart || (isNewBar && isBigChordLeap);
    } else if (prev) {
      const pitchDiff = cur.repPitch - prev.repPitch;
      const absP = Math.abs(pitchDiff);
      const dirDelta = hand === 'rh' ? pitchDiff : -pitchDiff;
      const fingerDelta = cur.repFinger - prev.repFinger;
      const absF = Math.abs(fingerDelta);

      // 1. Any finger substitution on a repeated note (e.g. A4(4) -> A4(3) before Bb4)
      const isRepeatedNoteSwitch = pitchDiff === 0 && cur.repFinger !== prev.repFinger;
      // 2. Any crossing or counter-directional finger shift (thumb-under, finger-over, 5->4, etc.)
      const isCrossing = (dirDelta > 0 && fingerDelta < 0) || (dirDelta < 0 && fingerDelta > 0);
      // 3. Same-finger shift on different pitches
      const isSameFingerShift = cur.repFinger === prev.repFinger && pitchDiff !== 0;
      // 4. Leap (>= P4)
      const isLeap = absP >= 5;
      // 5. Non-intuitive interval-to-finger mismatch (extension on a 3rd like 2->3, or skipping a finger on a step like 1->3)
      const isNonIntuitiveStep = (absP === 1 || absP === 2) && absF !== 1;
      const isNonIntuitiveThird = (absP === 3 || absP === 4) && absF !== 2;
      // 6. Leaving a chord onto a single note when the transition isn't a trivial 1-step-per-finger move
      const isPostChordShift =
        prev.pitches.length >= 2 &&
        !(pitchDiff === 0 && cur.repFinger === prev.repFinger) &&
        !((absP === 1 || absP === 2) && ((dirDelta > 0 && fingerDelta === 1) || (dirDelta < 0 && fingerDelta === -1)));
      // 7. New measure beat 1, OR orientation cue on a melodic peak/turn after >= 3 unmarked notes
      const isBeat1Bar = isNewBar && item.ev.start === 0;
      const isTurnaroundCue = notesSinceLastHint >= 3 && contexts[i].isMelodicTurn;
      const isLongRunCue = notesSinceLastHint >= 5 && (item.ev.start % 4 === 0 || absP > 0);

      if (
        isRepeatedNoteSwitch ||
        isCrossing ||
        isSameFingerShift ||
        isLeap ||
        isNonIntuitiveStep ||
        isNonIntuitiveThird ||
        isPostChordShift ||
        isTurnaroundCue ||
        isLongRunCue
      ) {
        show = true;
      } else if (isBeat1Bar) {
        show = item.ev.dur >= 2 || pitchDiff !== 0 || notesSinceLastHint >= 3;
      }
    }

    if (show) {
      item.ev.fingerings = cur.fingers;
      if (isChord) lastShownFingerPattern = fingerPattern;
      notesSinceLastHint = 0;
    } else {
      notesSinceLastHint++;
    }
  }
}

/**
 * Arrange the solo Violin part (Grades 1-9) from the extracted melody & chord spans.
 * Enforces authentic 4-string violin playability (>= G3 = 55), position-appropriate compass,
 * style-idiomatic phrasing/ornaments, and ergonomic double-stops / rolled chords at higher grades.
 */
function arrangeViolinMeasure(melodyNotes, chordSpans, barTicks, style, violinGrade, energy, scalePcs, isLastBar, barIdx) {
  const out = [];
  if (!melodyNotes || melodyNotes.length === 0) return out;

  const chordAt = (tick) => {
    for (const [s, e, ch] of chordSpans) {
      if (tick >= s && tick < e) return ch;
    }
    return chordSpans[0][2];
  };

  // Position-appropriate upper register ceiling by Violin Grade (1-9)
  const maxMidi =
    violinGrade <= 2 ? 79 :
    violinGrade <= 4 ? 84 :
    violinGrade <= 6 ? 88 :
    violinGrade <= 8 ? 91 : 93;
  const minMidi = 55; // Open G3 string (lowest pitch on violin)

  const sorted = [...melodyNotes].sort((a, b) => Number(a.start) - Number(b.start));
  const cleaned = [];
  let cursor = 0;
  for (const n of sorted) {
    const st = Math.max(cursor, Math.round(Number(n.start)));
    if (st >= barTicks) break;
    const dur = Math.min(Math.round(Number(n.dur)), barTicks - st);
    if (dur <= 0) continue;
    let p = Math.round(Number(n.midi));
    while (p < minMidi) p += 12;
    while (p > maxMidi) p -= 12;
    cleaned.push({ start: st, dur, midi: p });
    cursor = st + dur;
  }
  if (!cleaned.length) return out;

  // Higher Violin grades (5+) lift high-energy Chorus/climax passages up an octave onto the singing E string
  const liftChorusOctave =
    violinGrade >= 5 &&
    energy >= (violinGrade >= 7 ? 0.64 : 0.74) &&
    cleaned.every((n) => n.midi + 12 <= maxMidi && n.midi <= 77);
  if (liftChorusOctave) {
    cleaned.forEach((n) => { n.midi += 12; });
  }

  // Pick a playable lower harmony note on an adjacent lower violin string (double-stop)
  const pickViolinDoubleStop = (topP, ch) => {
    const allowedIntervals = topP >= 79 ? [3, 4, 8, 9, 12] : [3, 4, 5, 7, 8, 9, 12];
    const pool = buildVoicingInRange(ch, Math.max(minMidi, topP - 12), topP - 3, 5, style.id !== 'jazz');
    // Prefer singing 6ths (8, 9) and 3rds (3, 4), then resonant 5ths (7) / octaves (12)
    const prefOrder = style.id === 'jazz' ? [3, 4, 8, 9, 5, 7] : [8, 9, 3, 4, 7, 5, 12];
    for (const iv of prefOrder) {
      if (!allowedIntervals.includes(iv)) continue;
      const cand = topP - iv;
      if (cand >= minMidi && pool.includes(cand)) return cand;
    }
    for (const h of [...pool].reverse()) {
      const iv = topP - h;
      if (h >= minMidi && allowedIntervals.includes(iv)) return h;
    }
    return null;
  };

  // Pick a resonant 3-note rolled violin chord across adjacent strings for Grade 9 climaxes/cadences
  const pickViolinTripleStop = (topP, ch) => {
    const mid = pickViolinDoubleStop(topP, ch);
    if (mid === null || mid < minMidi + 5) return null;
    const lowPool = buildVoicingInRange(ch, Math.max(minMidi, mid - 9), mid - 5, 4, true);
    const low = lowPool.find((p) => p >= minMidi && mid - p >= 5 && mid - p <= 9 && topP - p <= 19);
    return low !== undefined ? [low, mid, topP] : null;
  };

  // Stepwise diatonic neighbor helper for ornaments & connecting runs
  const stepInScale = (midi, dir) => {
    let p = midi + dir;
    for (let k = 0; k < 3; k++) {
      if (scalePcs.includes(((p % 12) + 12) % 12)) return Math.max(minMidi, Math.min(maxMidi, p));
      p += dir;
    }
    return Math.max(minMidi, Math.min(maxMidi, midi + dir));
  };

  cleaned.forEach((mn, idx) => {
    const { start: st, dur } = mn;
    const topP = mn.midi;
    const ch = chordAt(st);
    const nextNote = idx + 1 < cleaned.length ? cleaned[idx + 1] : null;
    const isDownbeat = st === 0;
    const isStrong = st % 4 === 0;
    const isFirst = idx === 0;
    const isLast = idx === cleaned.length - 1;

    // Grade 7-9: Idiomatic violin ornaments / connecting 16th-note runs on long sustained notes (never alters main note onset!)
    const canOrnament =
      violinGrade >= 6 &&
      dur >= 6 &&
      !isLastBar &&
      st % 2 === 0 &&
      (violinGrade >= 8 || (violinGrade >= 6 && (idx % 2 === 0 || energy >= 0.55)));

    if (canOrnament) {
      const tailLen = violinGrade >= 8 && dur >= 8 ? 4 : 2;
      const holdDur = dur - tailLen;
      if (holdDur >= 4) {
        let mainPitches = [topP];
        let arp = false;
        if (violinGrade >= 9 && isDownbeat && energy >= 0.6) {
          const tri = pickViolinTripleStop(topP, ch);
          if (tri) { mainPitches = tri; arp = true; }
        } else if (violinGrade >= 6 && isStrong) {
          const ds = pickViolinDoubleStop(topP, ch);
          if (ds !== null) mainPitches = [ds, topP];
        }
        out.push({
          start: st,
          dur: holdDur,
          pitches: mainPitches,
          arpeggiate: arp,
          slurStart: false,
          slurEnd: false,
          staccato: false,
        });

        // Build idiomatic connecting turn / scale filigree toward nextNote
        const target = nextNote ? nextNote.midi : topP;
        const dir = target >= topP ? 1 : -1;
        if (tailLen === 2) {
          const n1 = style.id === 'jazz' ? Math.max(minMidi, topP - 1) : stepInScale(topP, dir);
          const n2 = nextNote ? stepInScale(target, -dir) : stepInScale(topP, -dir);
          out.push({ start: st + holdDur, dur: 1, pitches: [n1], arpeggiate: false, slurStart: false, slurEnd: false, staccato: false });
          out.push({ start: st + holdDur + 1, dur: 1, pitches: [n2], arpeggiate: false, slurStart: false, slurEnd: false, staccato: style.id === 'jazz' });
        } else {
          const p1 = stepInScale(topP, 1);
          const p2 = topP;
          const p3 = stepInScale(topP, -1);
          const p4 = nextNote ? stepInScale(target, target > topP ? -1 : 1) : topP;
          const run = style.id === 'mozart' ? [p1, p2, p3, p2] : [p1, p2, p3, p4];
          run.forEach((rp, ri) => {
            out.push({
              start: st + holdDur + ri,
              dur: 1,
              pitches: [Math.max(minMidi, Math.min(maxMidi, rp))],
              arpeggiate: false,
              slurStart: false,
              slurEnd: false,
              staccato: style.id === 'mozart' && ri >= 2,
            });
          });
        }
        return;
      }
    }

    // Standard violin note (with grade-appropriate double-stops & style articulation)
    let pitches = [topP];
    let arp = false;
    let staccato = false;

    if (violinGrade >= 9 && (isLastBar || (isDownbeat && energy >= 0.65)) && dur >= 4) {
      const tri = pickViolinTripleStop(topP, ch);
      if (tri) {
        pitches = tri;
        arp = true;
      } else {
        const ds = pickViolinDoubleStop(topP, ch);
        if (ds !== null) pitches = [ds, topP];
      }
    } else if (violinGrade >= 7 && (isStrong || (violinGrade >= 8 && dur >= 4) || isLastBar)) {
      const ds = pickViolinDoubleStop(topP, ch);
      if (ds !== null) pitches = [ds, topP];
    } else if (violinGrade >= 5 && ((isDownbeat && energy >= 0.62) || (isLastBar && dur >= 4))) {
      const ds = pickViolinDoubleStop(topP, ch);
      if (ds !== null) pitches = [ds, topP];
    }

    if (style.id === 'mozart') {
      staccato = dur <= 2 && !isFirst && idx % 2 === 1;
    } else if (style.id === 'jazz') {
      staccato = dur === 2 && st % 4 === 2 && violinGrade >= 3;
    } else if (style.id === 'pop' && violinGrade >= 5) {
      staccato = dur === 2 && st % 4 === 2 && (barIdx % 2 === 1);
    }

    out.push({
      start: st,
      dur,
      pitches,
      arpeggiate: arp,
      slurStart: false,
      slurEnd: false,
      staccato,
    });
  });

  // Apply one clean, balanced phrasing slur across the measure (non-jazz styles with 2+ notes)
  if (out.length > 1 && style.id !== 'jazz' && !out[0].staccato) {
    out[0].slurStart = true;
    out[out.length - 1].slurEnd = true;
  }

  return out;
}

/**
 * Arrange a true collaborative Piano Right-Hand accompaniment (Henle Grades 1-9) to support the Violin.
 * Keeps voicings warm and transparent in the companion register (C4-E5) without doubling the violin melody,
 * scaling from simple whole/half chords (Grade 1-2) to flowing style-idiomatic chamber textures (Grade 5-9).
 */
function arrangePianoAccompRhMeasure(melodyNotes, chordSpans, barTicks, style, pianoGrade, energy, maxSpan, scalePcs, isLastBar, barIdx) {
  const rhV1 = [];
  const rhV2 = [];

  const hasViolinMelody = Array.isArray(melodyNotes) && melodyNotes.length > 0;
  // Determine violin register floor in this bar so piano RH breathes cleanly beneath the violin
  const violinMin = hasViolinMelody
    ? Math.min(...melodyNotes.map((n) => Math.max(55, Math.round(Number(n.midi)))))
    : 72;
  const rhCeil = Math.max(69, Math.min(76, violinMin + 2));
  const rhFloor = 57; // A3

  for (const [s, e, ch] of chordSpans) {
    const seg = e - s;
    if (seg <= 0) continue;

    const baseVoicing =
      style.id === 'jazz'
        ? buildJazzRootlessVoicing(ch, rhFloor, rhCeil, pianoGrade >= 6 ? 4 : 3, false)
        : buildVoicingInRange(ch, rhFloor, rhCeil, pianoGrade >= 6 ? 4 : 3, true);
    const safeChord = enforceHandSpan(
      baseVoicing.length ? baseVoicing : [60, 64, 67],
      Math.min(maxSpan, pianoGrade <= 3 ? 10 : maxSpan),
      true
    );

    // Final cadence bar: warm sustained collaborative chord
    if (isLastBar) {
      rhV1.push({
        start: s,
        dur: seg,
        pitches: pianoGrade <= 2 ? safeChord.pitches.slice(0, 2) : safeChord.pitches,
        arpeggiate: pianoGrade >= 5 && (style.id === 'ghibli' || style.id === 'chopin' || safeChord.arpeggiate),
      });
      continue;
    }

    // Piano Grades 1-2: Clean, sight-readable sustained accompaniment chords (never competes with violin)
    if (pianoGrade <= 2) {
      const simpleP = safeChord.pitches.slice(0, pianoGrade === 1 ? 2 : 3);
      if (seg >= 8 && pianoGrade === 2) {
        const half = Math.floor(seg / 2);
        rhV1.push({ start: s, dur: half, pitches: simpleP, arpeggiate: false });
        rhV1.push({ start: s + half, dur: seg - half, pitches: simpleP, arpeggiate: false });
      } else {
        rhV1.push({ start: s, dur: seg, pitches: simpleP, arpeggiate: false });
      }
      continue;
    }

    // ========================================================================
    // STYLE-SPECIFIC COLLABORATIVE PIANO ACCOMPANIMENT (Grades 3-9)
    // ========================================================================
    if (style.id === 'ghibli') {
      const notes = buildVoicingInRange(ch, rhFloor, Math.min(79, rhCeil + 3), pianoGrade >= 7 ? 4 : 3, true);
      if (pianoGrade <= 4) {
        // Gentle Hisaishi quarter/half warm harp accompaniment
        const step = seg >= 8 ? 4 : seg;
        for (let t = s, i = 0; t < e; t += step, i++) {
          const d = Math.min(step, e - t);
          if (i === 0) {
            rhV1.push({ start: t, dur: d, pitches: safeChord.pitches.slice(0, 3), arpeggiate: pianoGrade === 4 && d >= 4 });
          } else {
            rhV1.push({ start: t, dur: d, pitches: [notes[i % notes.length]], arpeggiate: false });
          }
        }
      } else if (pianoGrade <= 6) {
        // Flowing 8th-note harp ripples handing off smoothly above LH
        const pat = notes.length >= 3 ? [notes[0], notes[1], notes[2], notes[1]] : [notes[0], notes[notes.length - 1]];
        for (let t = s, i = 0; t < e; t += 2, i++) {
          rhV1.push({ start: t, dur: Math.min(2, e - t), pitches: [pat[i % pat.length]], arpeggiate: false });
        }
      } else {
        // Grades 7-9: Shimmering 16th-note Hisaishi orchestral harp waves (Grade 8-9) or rich 8th+chord ripples (Grade 7)
        const step = pianoGrade >= 8 && (energy >= 0.45 || pianoGrade === 9) ? 1 : 2;
        const wave = notes.length >= 4
          ? [notes[0], notes[1], notes[2], notes[3], notes[2], notes[1]]
          : notes.length >= 3
            ? [notes[0], notes[1], notes[2], notes[1]]
            : notes;
        for (let t = s, i = 0; t < e; t += step, i++) {
          const isDown = t === s && pianoGrade >= 8;
          rhV1.push({
            start: t,
            dur: Math.min(step, e - t),
            pitches: isDown ? safeChord.pitches.slice(0, 3) : [wave[i % wave.length]],
            arpeggiate: false,
          });
        }
      }
    } else if (style.id === 'chopin') {
      // Romantic Nocturne / Waltz collaborative accompaniment
      const innerNotes = buildVoicingInRange(ch, rhFloor, rhCeil, 4, true);
      if (pianoGrade <= 4) {
        // Classic waltz/nocturne off-beat pulse chords (resting on beat 1 bass, entering softly on beats 2 & 3)
        if (seg >= 12) {
          rhV1.push({ start: s + 4, dur: 4, pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
          rhV1.push({ start: s + 8, dur: seg - 8, pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
        } else if (seg >= 8) {
          rhV1.push({ start: s, dur: 4, pitches: safeChord.pitches.slice(0, 2), arpeggiate: false });
          rhV1.push({ start: s + 4, dur: seg - 4, pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
        } else {
          rhV1.push({ start: s, dur: seg, pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
        }
      } else if (pianoGrade <= 6) {
        // Expressive Nocturne 8th-note inner wave with warm rolled chord downbeat
        rhV1.push({ start: s, dur: Math.min(4, seg), pitches: safeChord.pitches.slice(0, 3), arpeggiate: true });
        for (let t = s + 4, i = 0; t < e; t += 2, i++) {
          rhV1.push({ start: t, dur: Math.min(2, e - t), pitches: [innerNotes[i % innerNotes.length]], arpeggiate: false });
        }
      } else {
        // Grades 7-9: Concert Romantic chamber accompaniment (Brahms/Chopin sonata sweeping 16ths / rolled chords)
        const step = pianoGrade >= 8 ? 1 : 2;
        const pat = innerNotes.length >= 4
          ? [innerNotes[0], innerNotes[2], innerNotes[1], innerNotes[3], innerNotes[2], innerNotes[1]]
          : innerNotes;
        rhV1.push({ start: s, dur: Math.min(2, seg), pitches: safeChord.pitches, arpeggiate: true });
        for (let t = s + 2, i = 0; t < e; t += step, i++) {
          rhV1.push({ start: t, dur: Math.min(step, e - t), pitches: [pat[i % pat.length]], arpeggiate: false });
        }
      }
    } else if (style.id === 'jazz') {
      // Authentic Jazz Pianist Comping (Bill Evans / Red Garland syncopated rootless voicings!)
      const jChord = safeChord.pitches;
      if (pianoGrade <= 4) {
        // Clean Charleston comping: beat 1 dotted quarter + off-beat 8th
        if (seg >= 8) {
          rhV1.push({ start: s, dur: 6, pitches: jChord.slice(0, 3), arpeggiate: false });
          rhV1.push({ start: s + 6, dur: 2, pitches: jChord.slice(0, 3), arpeggiate: false, staccato: true });
          if (seg > 8) {
            rhV1.push({ start: s + 8, dur: seg - 8, pitches: jChord.slice(0, 3), arpeggiate: false });
          }
        } else {
          rhV1.push({ start: s, dur: seg, pitches: jChord.slice(0, 3), arpeggiate: false });
        }
      } else if (pianoGrade <= 6) {
        // Syncopated Red Garland / Bill Evans comping hits (beat 1, "and" of 2, beat 4 anticipation)
        if (seg >= 12) {
          rhV1.push({ start: s, dur: 4, pitches: jChord, arpeggiate: false });
          rhV1.push({ start: s + 6, dur: 2, pitches: jChord, arpeggiate: false, staccato: true });
          rhV1.push({ start: s + 10, dur: Math.min(2, e - (s + 10)), pitches: jChord, arpeggiate: false, staccato: true });
        } else if (seg >= 8) {
          rhV1.push({ start: s, dur: 4, pitches: jChord, arpeggiate: false });
          rhV1.push({ start: s + 6, dur: 2, pitches: jChord, arpeggiate: false, staccato: true });
        } else {
          rhV1.push({ start: s, dur: seg, pitches: jChord, arpeggiate: false });
        }
      } else {
        // Grades 7-9: Concert jazz accompaniment — syncopated 4-note comping + swinging scalar/arpeggio fills!
        rhV1.push({ start: s, dur: Math.min(4, seg), pitches: jChord, arpeggiate: pianoGrade >= 8 });
        if (seg >= 12) {
          rhV1.push({ start: s + 6, dur: 2, pitches: jChord, arpeggiate: false, staccato: true });
          if (!hasViolinMelody || barIdx % 2 === 1) {
            // Swinging 8th-note piano fill responding to the violin
            let fp = jChord[jChord.length - 1] || 70;
            for (let t = s + 8; t < e; t += 2) {
              fp += 1;
              while (!scalePcs.includes(fp % 12) && fp < 79) fp++;
              rhV1.push({ start: t, dur: Math.min(2, e - t), pitches: [Math.min(79, fp)], arpeggiate: false, staccato: t % 4 === 2 });
            }
          } else {
            rhV1.push({ start: s + 10, dur: 2, pitches: jChord, arpeggiate: false, staccato: true });
            if (e > s + 14) {
              rhV1.push({ start: s + 14, dur: e - (s + 14), pitches: jChord, arpeggiate: false, staccato: true });
            }
          }
        } else if (seg >= 8) {
          rhV1.push({ start: s + 6, dur: 2, pitches: jChord, arpeggiate: false, staccato: true });
        }
      }
    } else if (style.id === 'mozart') {
      // Transparent Mozart Violin Sonata collaborative piano part
      const triad = buildVoicingInRange(ch, rhFloor, rhCeil, 4, true);
      if (pianoGrade <= 4) {
        // Crisp classical off-beat accompaniment pulses (or quarter-note broken triads)
        const step = 4;
        for (let t = s, i = 0; t < e; t += step, i++) {
          rhV1.push({
            start: t,
            dur: Math.min(step, e - t),
            pitches: i === 0 ? safeChord.pitches.slice(0, 2) : safeChord.pitches.slice(0, 3),
            arpeggiate: false,
            staccato: i > 0,
          });
        }
      } else if (pianoGrade <= 6) {
        // Sparkling Classical 8th-note broken-chord murmuration
        const pat = triad.length >= 3 ? [triad[0], triad[2], triad[1], triad[2]] : triad;
        for (let t = s, i = 0; t < e; t += 2, i++) {
          rhV1.push({
            start: t,
            dur: Math.min(2, e - t),
            pitches: [pat[i % pat.length]],
            arpeggiate: false,
            staccato: i % 2 === 1 && pianoGrade === 5,
          });
        }
      } else {
        // Grades 7-9: Concert Mozart sonata 16th-note Alberti/broken-chord sparkle
        const step = pianoGrade >= 8 ? 1 : 2;
        const pat = triad.length >= 4
          ? [triad[0], triad[2], triad[1], triad[3], triad[2], triad[1]]
          : triad.length >= 3
            ? [triad[0], triad[2], triad[1], triad[2]]
            : triad;
        for (let t = s, i = 0; t < e; t += step, i++) {
          rhV1.push({ start: t, dur: Math.min(step, e - t), pitches: [pat[i % pat.length]], arpeggiate: false });
        }
      }
    } else {
      // STYLE 5: POP CONCERT collaborative piano accompaniment
      const popNotes = buildVoicingInRange(ch, rhFloor, rhCeil, 4, true);
      if (pianoGrade <= 4) {
        // Modern pop ballad pulsing chords (dotted quarter + eighth + half)
        if (seg >= 12) {
          rhV1.push({ start: s, dur: 6, pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
          rhV1.push({ start: s + 6, dur: 2, pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
          rhV1.push({ start: s + 8, dur: seg - 8, pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
        } else {
          const step = 4;
          for (let t = s; t < e; t += step) {
            rhV1.push({ start: t, dur: Math.min(step, e - t), pitches: safeChord.pitches.slice(0, 3), arpeggiate: false });
          }
        }
      } else if (pianoGrade <= 6) {
        // Flowing 8th-note ballad arpeggios in verse, pulsing rich chords in chorus
        if (energy >= 0.65) {
          for (let t = s; t < e; t += 4) {
            rhV1.push({ start: t, dur: Math.min(4, e - t), pitches: safeChord.pitches, arpeggiate: false });
          }
        } else {
          const pat = popNotes.length >= 3 ? [popNotes[0], popNotes[1], popNotes[2], popNotes[1]] : popNotes;
          for (let t = s, i = 0; t < e; t += 2, i++) {
            rhV1.push({ start: t, dur: Math.min(2, e - t), pitches: [pat[i % pat.length]], arpeggiate: false });
          }
        }
      } else {
        // Grades 7-9: Virtuoso cover accompaniment — sweeping 16th-note waves & rhythmic chord accents
        const step = pianoGrade >= 8 && (energy >= 0.5 || pianoGrade === 9) ? 1 : 2;
        const pat = popNotes.length >= 4
          ? [popNotes[0], popNotes[1], popNotes[2], popNotes[3], popNotes[2], popNotes[1]]
          : popNotes;
        for (let t = s, i = 0; t < e; t += step, i++) {
          const isAccent = (t - s) % 8 === 0;
          rhV1.push({
            start: t,
            dur: Math.min(step, e - t),
            pitches: isAccent ? safeChord.pitches : [pat[i % pat.length]],
            arpeggiate: false,
          });
        }
      }
    }
  }

  return { rhV1, rhV2 };
}

/**
 * Solve authentic Violin left-hand fingerings (0 = open string, 1..4 = fingers) using position-aware Viterbi DP.
 * Evaluates (string in {G,D,A,E}, position in {1,3,5,7,9}, finger in {0..4}) to minimize shifts & string crossings.
 */
function annotateViolinFingerings(arrangedMeasures, barTicks, violinGrade) {
  const OPEN_STRINGS = [55, 62, 69, 76]; // G3, D4, A4, E5
  const POS_OFFSETS = [0, 4, 7, 11, 14]; // 1st, 3rd, 5th, 7th, 9th position base semitones above open string

  const flat = [];
  arrangedMeasures.forEach((m, mIdx) => {
    const evs = [...(m.violin_v1 || [])].sort((a, b) => Number(a.start) - Number(b.start));
    evs.forEach((ev, evIdx) => {
      if (!ev.pitches?.length) return;
      const absStart = mIdx * barTicks + Math.round(Number(ev.start));
      const absEnd = absStart + Math.round(Number(ev.dur));
      flat.push({ mIdx, evIdx, ev, absStart, absEnd });
    });
  });
  if (!flat.length) return;

  const singleCandidates = (midi) => {
    const list = [];
    for (let s = 0; s < 4; s++) {
      const open = OPEN_STRINGS[s];
      const delta = midi - open;
      if (delta < 0) continue;
      // Open string (0)
      if (delta === 0) {
        // Grades 5+ slightly prefer 4th finger on D4/A4/E5 in lyrical passages for vibrato, while G3 (55) is always 0
        const openPen = s === 0 ? 0.0 : (violinGrade >= 5 ? 0.65 : 0.05);
        list.push({ str: s, pos: 0, finger: 0, emit: openPen });
        continue;
      }
      // Check standard hand positions (1st, 3rd, 5th, 7th, 9th)
      for (let pi = 0; pi < POS_OFFSETS.length; pi++) {
        const base = POS_OFFSETS[pi]; // Semitone offset of 1st-finger lowest point
        const rel = delta - base;
        // In a given violin position, fingers 1..4 cover roughly +1..+7 semitones above position base
        if (rel < 1 || rel > 7) continue;
        // Prefer staying on E string for high positions rather than very high G string
        if (pi >= 2 && s < 2) continue;
        const finger = rel <= 2 ? 1 : rel <= 4 ? 2 : rel <= 6 ? 3 : 4;
        const posCost = pi === 0 ? 0 : pi === 1 ? 0.55 : pi === 2 ? 1.25 : 2.1;
        const fCost = finger === 4 ? 0.25 : 0;
        list.push({ str: s, pos: pi, finger, emit: posCost + fCost });
      }
    }
    if (!list.length) {
      // Extreme high E-string fallback
      list.push({ str: 3, pos: 4, finger: 3, emit: 2.5 });
    }
    return list;
  };

  // Build candidate states for each violin event (single note or double/triple-stop)
  const cands = flat.map((item) => {
    const ps = item.ev.pitches;
    if (ps.length === 1) {
      return singleCandidates(ps[0]).map((c) => ({
        fingers: [c.finger],
        str: c.str,
        pos: c.pos,
        repPitch: ps[0],
        repFinger: c.finger,
        emit: c.emit,
      }));
    }
    // Double-stop / triple-stop: enumerate physically playable same-position fingerings across strictly ascending strings
    const multiCands = [];
    const evalNoteOnStringPos = (midi, s, pi) => {
      const delta = midi - OPEN_STRINGS[s];
      if (delta < 0) return null;
      if (delta === 0) return { finger: 0, emit: 0.05 };
      const rel = delta - POS_OFFSETS[pi];
      if (rel < 1 || rel > 7) return null;
      if (pi >= 2 && s < 2) return null;
      const finger = rel <= 2 ? 1 : rel <= 4 ? 2 : rel <= 6 ? 3 : 4;
      const posCost = pi === 0 ? 0 : pi === 1 ? 0.55 : pi === 2 ? 1.25 : 2.1;
      return { finger, emit: posCost + (finger === 4 ? 0.2 : 0) };
    };

    if (ps.length === 2) {
      const [pLow, pHigh] = ps;
      const interval = pHigh - pLow;
      for (let sLow = 0; sLow <= 2; sLow++) {
        const sHigh = sLow + 1; // Adjacent strings are required for simultaneous violin double-stops
        for (let pi = 0; pi < POS_OFFSETS.length; pi++) {
          const cLow = evalNoteOnStringPos(pLow, sLow, pi);
          const cHigh = evalNoteOnStringPos(pHigh, sHigh, pi);
          if (!cLow || !cHigh) continue;
          // Same non-open finger on two adjacent strings is ONLY playable for a perfect 5th (7 semitones)
          if (cLow.finger > 0 && cHigh.finger > 0 && cLow.finger === cHigh.finger && interval !== 7) {
            continue;
          }
          // For octaves (12 semitones), violinists always use 1 on lower string + 4 on upper string (or 0 + 3 on open string)
          const octBonus = interval === 12 && cLow.finger === 1 && cHigh.finger === 4 ? -0.4 : 0;
          multiCands.push({
            fingers: [cLow.finger, cHigh.finger],
            str: sHigh,
            pos: pi,
            repPitch: pHigh,
            repFinger: cHigh.finger,
            emit: (cLow.emit + cHigh.emit) * 0.6 + octBonus,
          });
        }
      }
    } else if (ps.length === 3) {
      const [p0, p1, p2] = ps;
      for (let s0 = 0; s0 <= 1; s0++) {
        for (let pi = 0; pi < POS_OFFSETS.length; pi++) {
          const c0 = evalNoteOnStringPos(p0, s0, pi);
          const c1 = evalNoteOnStringPos(p1, s0 + 1, pi);
          const c2 = evalNoteOnStringPos(p2, s0 + 2, pi);
          if (!c0 || !c1 || !c2) continue;
          if (c0.finger > 0 && c1.finger > 0 && c0.finger === c1.finger && p1 - p0 !== 7) continue;
          if (c1.finger > 0 && c2.finger > 0 && c1.finger === c2.finger && p2 - p1 !== 7) continue;
          if (c0.finger > 0 && c2.finger > 0 && c0.finger === c2.finger) continue;
          multiCands.push({
            fingers: [c0.finger, c1.finger, c2.finger],
            str: s0 + 2,
            pos: pi,
            repPitch: p2,
            repFinger: c2.finger,
            emit: (c0.emit + c1.emit + c2.emit) * 0.45,
          });
        }
      }
    }

    if (multiCands.length > 0) {
      return multiCands;
    }

    // Fallback: guarantee distinct non-zero fingers for non-5th stops
    const fallbackFingers = ps.length === 2
      ? (ps[1] - ps[0] === 7 ? [1, 1] : ps[1] - ps[0] >= 11 ? [1, 4] : ps[1] - ps[0] >= 8 ? [2, 1] : [3, 1])
      : [1, 2, 4];
    const topC = singleCandidates(ps[ps.length - 1]).sort((a, b) => a.emit - b.emit)[0];
    return [{
      fingers: fallbackFingers,
      str: topC ? topC.str : 3,
      pos: topC ? topC.pos : 0,
      repPitch: ps[ps.length - 1],
      repFinger: fallbackFingers[fallbackFingers.length - 1],
      emit: 0.9,
    }];
  });

  const N = flat.length;
  const dp = cands.map((list) => new Float64Array(list.length).fill(1e9));
  const back = cands.map((list) => new Int32Array(list.length).fill(0));
  for (let c = 0; c < cands[0].length; c++) dp[0][c] = cands[0][c].emit;

  for (let i = 1; i < N; i++) {
    const gapTicks = Math.max(0, flat[i].absStart - flat[i - 1].absEnd);
    const prevList = cands[i - 1];
    const curList = cands[i];
    for (let c = 0; c < curList.length; c++) {
      let bestCost = 1e12;
      let bestPrev = 0;
      for (let p = 0; p < prevList.length; p++) {
        const a = prevList[p];
        const b = curList[c];
        let tr = 0;
        if (gapTicks >= 2) {
          tr = a.pos === b.pos ? 0.1 : 0.45;
        } else {
          // Position shift cost (violinists avoid unnecessary shifts!)
          const posShift = Math.abs(b.pos - a.pos);
          if (posShift > 0 && a.repFinger !== 0 && b.repFinger !== 0) tr += 1.6 + posShift * 1.1;
          else if (posShift > 0) tr += 0.65; // Shifting during an open string is effortless!
          // String crossing cost
          const strCross = Math.abs(b.str - a.str);
          if (strCross === 1) tr += 0.35;
          else if (strCross >= 2) tr += 1.8 * strCross;
          // Same finger on two different pitches on same string (avoid clunky glissando unless shifting!)
          if (a.repPitch !== b.repPitch && a.repFinger === b.repFinger && a.repFinger > 0) {
            tr += a.pos === b.pos ? 4.5 : 1.4;
          }
        }
        const total = dp[i - 1][p] + tr + b.emit;
        if (total < bestCost) {
          bestCost = total;
          bestPrev = p;
        }
      }
      dp[i][c] = bestCost;
      back[i][c] = bestPrev;
    }
  }

  const chosen = new Array(N);
  let bestLast = 0;
  for (let c = 1; c < dp[N - 1].length; c++) {
    if (dp[N - 1][c] < dp[N - 1][bestLast]) bestLast = c;
  }
  let curIdx = bestLast;
  for (let i = N - 1; i >= 0; i--) {
    chosen[i] = cands[i][curIdx];
    curIdx = back[i][curIdx];
  }

  // Henle-style violin fingering hint thinning (phrase starts, position shifts, double-stops, leaps)
  let sinceHint = 99;
  for (let i = 0; i < N; i++) {
    const item = flat[i];
    const cur = chosen[i];
    const prev = i > 0 ? chosen[i - 1] : null;
    const gapTicks = i > 0 ? Math.max(0, item.absStart - flat[i - 1].absEnd) : 99;
    const isNewBar = i === 0 || flat[i - 1].mIdx !== item.mIdx;
    const isChord = item.ev.pitches.length >= 2;

    let show = false;
    if (i === 0 || gapTicks >= 2 || isChord) {
      show = true;
    } else if (prev) {
      const posChanged = cur.pos !== prev.pos && cur.repFinger !== 0;
      const isLeap = Math.abs(cur.repPitch - prev.repPitch) >= 5;
      const isSameFingerSlide = cur.repFinger === prev.repFinger && cur.repPitch !== prev.repPitch && cur.repFinger > 0;
      const isSectionStart = isNewBar && Boolean(arrangedMeasures[item.mIdx]?.rehearsalMark);
      if (posChanged || isLeap || isSameFingerSlide || isSectionStart || (sinceHint >= 5 && isNewBar)) {
        show = true;
      }
    }
    if (show) {
      item.ev.fingerings = cur.fingers;
      sinceHint = 0;
    } else {
      sinceHint++;
    }
  }
}

export function arrangeLeadSheet(leadSheet, options = {}) {
  const style = resolveStyle(options.styleId || 'ghibli', options.customStyle || null);
  const instrumentation = options.instrumentation === 'violin_piano' ? 'violin_piano' : 'piano';
  const henle = Math.max(1, Math.min(9, Math.round(Number(options.henleGrade || 6))));
  const violinGrade = Math.max(1, Math.min(9, Math.round(Number(options.violinGrade || 5))));
  const maxSpan = Math.max(10, Math.min(16, Math.round(Number(options.maxHandSpan || 14))));
  const usePedal = Boolean(options.pedalMarkings);
  const showChords = options.chordSymbols !== false;
  const showFingering = Boolean(options.fingeringHints);

  const keySig = leadSheet.keySignature || 'C major';
  const tempoBpm = Math.max(40, Math.min(200, Math.round(Number(leadSheet.tempoBpm || 96))));
  const beatsPerBar = Number(leadSheet.beatsPerBar || (String(leadSheet.timeSignature || '4/4').startsWith('3') ? 3 : 4));
  const ticksPerBeat = Number(leadSheet.ticksPerBeat || 4);
  const barTicks = beatsPerBar * ticksPerBeat;
  const scalePcs = getScalePcs(keySig, true);
  const rawMeasures = leadSheet.measures || [];
  const nBars = rawMeasures.length;

  const baseParsedBars = rawMeasures.map((bar) => {
    const energy = Number(bar.energy ?? 0.55);
    const chords = [...(bar.chords?.length ? bar.chords : [{ beat: 0, symbol: 'C' }])].sort(
      (a, b) => Number(a.beat || 0) - Number(b.beat || 0)
    );
    const spans = chords.map((cObj, ci) => {
      const st = Math.max(0, Math.min(barTicks - 1, Math.round(Number(cObj.beat || 0) * ticksPerBeat)));
      const en = ci + 1 < chords.length
        ? Math.max(st + 1, Math.min(barTicks, Math.round(Number(chords[ci + 1].beat || beatsPerBar) * ticksPerBeat)))
        : barTicks;
      return [st, en, enrichChordForStyle(parseChord(cObj.symbol, keySig), style, henle, energy)];
    });
    if (spans.length && spans[0][0] > 0) spans[0][0] = 0;
    return spans;
  });

  // Apply style-idiomatic reharmonization (Jazz ii-V & tritone subs, Ghibli IV->iv6, Chopin dim7, Pop slash bass)
  const parsedBars = reharmonizeParsedBars(baseParsedBars, rawMeasures, style, henle, keySig, beatsPerBar, barTicks);

  const arrangedMeasures = [];
  let prevSection = null;
  let sectionBarIdx = 0;
  let prevDyn = null;
  let prevEnergy = null;
  let lastDynEnergy = null;

  for (let i = 0; i < nBars; i++) {
    const bar = rawMeasures[i];
    const energy = Number(bar.energy ?? 0.55);
    const section = String(bar.section || 'Main');
    const nextSection = i + 1 < nBars ? String(rawMeasures[i + 1].section || 'Main') : section;
    const isLastBar = i === nBars - 1;
    const spans = parsedBars[i];
    const nextBarChord = i + 1 < nBars ? parsedBars[i + 1][0][2] : spans[spans.length - 1][2];

    const rehearsalMark = section !== prevSection ? section : null;
    if (rehearsalMark !== null) sectionBarIdx = 0;
    prevSection = section;

    const dyn = energy < 0.3 ? 'p' : energy < 0.48 ? 'mp' : energy < 0.68 ? 'mf' : energy < 0.85 ? 'f' : 'ff';
    const hairpin = prevEnergy !== null ? (energy - prevEnergy > 0.16 ? '<' : prevEnergy - energy > 0.16 ? '>' : null) : null;
    const significantShift = lastDynEnergy === null || Math.abs(energy - lastDynEnergy) >= 0.16;
    const emitDyn =
      i === 0 || (rehearsalMark !== null && dyn !== prevDyn) || (dyn !== prevDyn && significantShift)
        ? dyn
        : null;
    if (emitDyn) {
      prevDyn = emitDyn;
      lastDynEnergy = energy;
    }
    prevEnergy = energy;

    let violinV1 = [];
    let rhV1 = [];
    let rhV2 = [];

    if (instrumentation === 'violin_piano') {
      violinV1 = arrangeViolinMeasure(
        bar.melody || [], spans, barTicks, style, violinGrade, energy, scalePcs, isLastBar, i
      );
      const accomp = arrangePianoAccompRhMeasure(
        bar.melody || [], spans, barTicks, style, henle, energy, maxSpan, scalePcs, isLastBar, i
      );
      rhV1 = accomp.rhV1;
      rhV2 = accomp.rhV2;
    } else {
      const soloRh = arrangeRhMeasure(
        bar.melody || [], spans, barTicks, style, henle, energy, maxSpan, scalePcs, isLastBar
      );
      rhV1 = soloRh.rhV1;
      rhV2 = soloRh.rhV2;
    }

    const sectionKind = classifySectionKind(section, i, nBars, energy);
    const phrasePos = sectionBarIdx % 4;
    const isSectionEnd = nextSection !== section;
    const leadVoice = instrumentation === 'violin_piano' ? violinV1 : rhV1;
    const leadNoteCount = leadVoice.filter((e) => e.pitches?.length).length;
    const lhCtx = {
      sectionKind,
      phrasePos,
      isPhraseStart: phrasePos === 0,
      isCadenceBar: phrasePos === 3 || isSectionEnd,
      rhHoldBar: leadNoteCount <= 2,
      rhBusyBar: leadNoteCount >= beatsPerBar * 2,
      scalePcs,
      isChamber: instrumentation === 'violin_piano',
    };
    sectionBarIdx += 1;

    const lhV1 = [];
    spans.forEach(([st, en, ch], ci) => {
      const nxt = ci + 1 < spans.length ? spans[ci + 1][2] : nextBarChord;
      const seg = generateLhSegment(ch, nxt, st, en - st, beatsPerBar, style, henle, energy, maxSpan, isLastBar, i, lhCtx);
      if (usePedal && seg.length) {
        seg[0].pedal = 'on';
        seg[seg.length - 1].pedalOff = true;
      }
      lhV1.push(...seg);
    });

    arrangedMeasures.push({
      number: i + 1,
      section,
      rehearsalMark,
      dynamic: emitDyn,
      hairpin,
      energy,
      primaryChord: spans[0][2].symbol,
      chordEvents: spans.map(([st, en, ch]) => ({ start: st, dur: en - st, symbol: ch.symbol })),
      ...(instrumentation === 'violin_piano' ? { violin_v1: violinV1 } : {}),
      rh_v1: rhV1,
      rh_v2: rhV2,
      lh_v1: lhV1,
    });
  }

  // Merge adjacent single-bar melody slurs into smooth 2-bar phrasing arches when legato-continuous
  const melodySlurKey = instrumentation === 'violin_piano' ? 'violin_v1' : 'rh_v1';
  for (let i = 0; i < arrangedMeasures.length - 1; i += 2) {
    const m1 = arrangedMeasures[i];
    const m2 = arrangedMeasures[i + 1];
    const v1 = m1[melodySlurKey] || [];
    const v2 = m2[melodySlurKey] || [];
    if (m2.rehearsalMark || !v1.length || !v2.length) continue;
    const last1 = v1[v1.length - 1];
    const first2 = v2[0];
    const gapTicks = (barTicks - (last1.start + last1.dur)) + first2.start;
    if (gapTicks <= 2 && last1.slurEnd && first2.slurStart) {
      last1.slurEnd = false;
      first2.slurStart = false;
    }
  }

  // Optional biomechanical DP fingering hints (Violin 0-4 + Piano RH/LH 1-5)
  if (showFingering) {
    if (instrumentation === 'violin_piano') {
      annotateViolinFingerings(arrangedMeasures, barTicks, violinGrade);
    }
    annotateHandFingerings(arrangedMeasures, 'rh_v1', 'rh', barTicks);
    annotateHandFingerings(arrangedMeasures, 'lh_v1', 'lh', barTicks);
  }

  // Flatten WebAudio playback events (with authentic Jazz Swing timing when style.id === 'jazz'!)
  const playbackEvents = [];
  const secPerTick = (60 / tempoBpm) / ticksPerBeat;
  const isSwing = style.id === 'jazz';
  const dynVel = { pp: 0.42, p: 0.54, mp: 0.65, mf: 0.76, f: 0.88, ff: 0.96 };
  let curVel = 0.72;

  const trackSpecs =
    instrumentation === 'violin_piano'
      ? [
          ['violin', 'violin_v1', 0.96],
          ['rh', 'rh_v1', 0.74],
          ['rh', 'rh_v2', 0.64],
          ['lh', 'lh_v1', 0.84],
        ]
      : [
          ['rh', 'rh_v1', 1.0],
          ['rh', 'rh_v2', 0.76],
          ['lh', 'lh_v1', 0.88],
        ];

  arrangedMeasures.forEach((m, mIdx) => {
    if (m.dynamic && dynVel[m.dynamic]) curVel = dynVel[m.dynamic];
    const barOff = mIdx * barTicks;
    for (const [hand, key, scale] of trackSpecs) {
      for (const ev of m[key] || []) {
        if (!ev.pitches?.length) continue;
        const swingShift = isSwing && ev.start % 4 === 2 ? 0.58 * secPerTick : 0;
        const tStart = (barOff + ev.start) * secPerTick + swingShift;
        const durSec = Math.max(0.08, ev.dur * secPerTick * (ev.staccato ? 0.52 : 1.0) - (swingShift > 0 ? swingShift * 0.5 : 0));
        ev.pitches.forEach((midiP, pi) => {
          const roll = ev.arpeggiate ? pi * 0.028 : 0;
          playbackEvents.push({
            measure: m.number,
            hand,
            midi: midiP,
            time: Math.round((tStart + roll) * 10000) / 10000,
            duration: Math.round(Math.max(0.07, durSec - roll) * 10000) / 10000,
            velocity: Math.round(Math.min(1, curVel * scale * (ev.staccato && isSwing ? 1.06 : 1.0)) * 1000) / 1000,
          });
        });
      }
    }
  });
  playbackEvents.sort((a, b) => a.time - b.time || a.midi - b.midi);

  return {
    title: leadSheet.title || 'Untitled Piece',
    artist: leadSheet.artist || '',
    instrumentation,
    styleId: style.id,
    styleName: style.name,
    composerRef: style.composerRef,
    tempoLabel: style.id === 'jazz' && henle >= 7 ? 'Up-Tempo Swing (Swing 8ths)' : style.tempoLabel,
    henleGrade: henle,
    violinGrade: instrumentation === 'violin_piano' ? violinGrade : undefined,
    maxHandSpan: maxSpan,
    pedalMarkings: usePedal,
    chordSymbols: showChords,
    fingeringHints: showFingering,
    keySignature: keySig,
    tempoBpm,
    timeSignature: `${beatsPerBar}/4`,
    beatsPerBar,
    ticksPerBeat,
    totalDurationSec: Math.round(nBars * barTicks * secPerTick * 100) / 100,
    measures: arrangedMeasures,
    playbackEvents,
  };
}

function decomposeSpan(startTick, durTicks, barTicks) {
  const res = [];
  let cur = startTick;
  let rem = durTicks;
  const halfBar = barTicks === 16 ? 8 : barTicks;
  while (rem > 0) {
    let maxHere = rem;
    if (barTicks === 16 && cur < halfBar && cur + rem > halfBar && !(cur === 0 && (rem === 12 || rem === 16))) {
      maxHere = halfBar - cur;
    }
    let chosen = 1;
    if (cur % 2 === 1 && maxHere > 1) chosen = 1;
    else if (cur % 4 === 2 && ![2, 4, 6].includes(maxHere) && maxHere > 2) chosen = 2;
    else {
      for (const d of VALID_DUR_DESC) {
        if (d <= maxHere) {
          if ([3, 6, 12].includes(d) && cur % 2 !== 0) continue;
          if (d === 12 && cur !== 0) continue;
          if ((d === 8 || d === 6) && cur % 4 !== 0) continue;
          chosen = d;
          break;
        }
      }
    }
    res.push([cur, chosen]);
    cur += chosen;
    rem -= chosen;
  }
  return res;
}

function normalizeVoiceMeasure(events, barTicks) {
  const ordered = [...(events || [])].sort((a, b) => Number(a.start || 0) - Number(b.start || 0));
  const raw = [];
  let cursor = 0;
  for (const ev of ordered) {
    const st = Math.max(cursor, Math.round(Number(ev.start || 0)));
    if (st >= barTicks) break;
    if (st > cursor) raw.push({ start: cursor, dur: st - cursor, pitches: [], isRest: true });
    const dur = Math.min(Math.round(Number(ev.dur || 1)), barTicks - st);
    if (dur <= 0) continue;
    const pitches = [...new Set((ev.pitches || []).map((p) => Math.round(Number(p))))].sort((a, b) => a - b);
    raw.push({
      start: st,
      dur,
      pitches,
      isRest: pitches.length === 0,
      arpeggiate: Boolean(ev.arpeggiate),
      slurStart: Boolean(ev.slurStart),
      slurEnd: Boolean(ev.slurEnd),
      staccato: Boolean(ev.staccato),
      pedal: ev.pedal || null,
      pedalOff: Boolean(ev.pedalOff),
      fingerings: Array.isArray(ev.fingerings) ? ev.fingerings : null,
    });
    cursor = st + dur;
  }
  if (cursor < barTicks) raw.push({ start: cursor, dur: barTicks - cursor, pitches: [], isRest: true });

  const notated = [];
  for (const seg of raw) {
    const parts = decomposeSpan(seg.start, seg.dur, barTicks);
    parts.forEach(([pst, pdur], pi) => {
      const isFirst = pi === 0;
      const isLast = pi === parts.length - 1;
      notated.push({
        start: pst,
        dur: pdur,
        pitches: seg.pitches,
        isRest: seg.isRest,
        tieStart: !seg.isRest && !isLast,
        tieStop: !seg.isRest && !isFirst,
        arpeggiate: Boolean(seg.arpeggiate) && isFirst,
        slurStart: Boolean(seg.slurStart) && isFirst,
        slurEnd: Boolean(seg.slurEnd) && isLast,
        staccato: Boolean(seg.staccato) && isFirst && isLast,
        pedal: isFirst ? seg.pedal : null,
        pedalOff: Boolean(seg.pedalOff) && isLast,
        fingerings: isFirst ? seg.fingerings : null,
      });
    });
  }
  return notated;
}

const escXml = (s) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const escLy = (s) => String(s || '').replace(/\\/g, '').replace(/"/g, "'").replace(/\n/g, ' ').trim();

/**
 * Compute standard piano-engraving beam groups (<beam number="1"> and <beam number="2">)
 * per Elaine Gould's "Behind Bars" rules:
 *  - Only non-rest notes with dur <= 3 (16th, 8th, dotted 8th) are beamable.
 *  - In 4/4: pure 8th-note runs beam in half-bar groups of 4 ([0..8) and [8..16));
 *    half-bars containing 16th notes or dotted-8ths beam per beat ([0..4), [4..8), ...).
 *  - In 3/4: an unbroken bar of 6 pure 8th notes beams together across the bar (classic waltz/arpeggio);
 *    otherwise beams per quarter-note beat ([0..4), [4..8), [8..12)) — never 3+3 (which implies 6/8).
 *  - Secondary beams (level 2) connect adjacent 16th notes within the same beat and emit
 *    forward/backward hooks for single 16th notes paired with dotted-8th or 8th notes.
 */
function annotateMeasureBeams(tokens, beatsPerBar, ticksPerBeat) {
  const n = tokens.length;
  const beamMaps = Array.from({ length: n }, () => ({ b1: null, b2: null }));
  const barTicks = beatsPerBar * ticksPerBeat;

  // Determine the beam-group bucket ID for each token
  let bucketOf;
  if (beatsPerBar === 4) {
    const halfHasSub16 = [false, false];
    for (const tok of tokens) {
      if (!tok.isRest && (tok.dur === 1 || tok.dur === 3)) {
        halfHasSub16[tok.start < 8 ? 0 : 1] = true;
      }
    }
    bucketOf = (tok) => {
      const half = tok.start < 8 ? 0 : 1;
      if (halfHasSub16[half]) return Math.floor(tok.start / ticksPerBeat);
      return half === 0 ? 0 : 2;
    };
  } else if (beatsPerBar === 3) {
    const isPureSixEighths =
      n === 6 &&
      tokens.every((t, idx) => !t.isRest && t.dur === 2 && t.start === idx * 2) &&
      barTicks === 12;
    bucketOf = (tok) => (isPureSixEighths ? 0 : Math.floor(tok.start / ticksPerBeat));
  } else {
    bucketOf = (tok) => Math.floor(tok.start / ticksPerBeat);
  }

  // Partition consecutive beamable tokens that share the same bucket into primary groups
  const groups = [];
  let cur = [];
  let curBucket = null;
  for (let i = 0; i < n; i++) {
    const tok = tokens[i];
    const beamable = !tok.isRest && tok.dur <= 3;
    if (!beamable) {
      if (cur.length >= 2) groups.push(cur);
      cur = [];
      curBucket = null;
      continue;
    }
    const b = bucketOf(tok);
    if (cur.length > 0 && b !== curBucket) {
      if (cur.length >= 2) groups.push(cur);
      cur = [i];
      curBucket = b;
    } else {
      cur.push(i);
      curBucket = b;
    }
  }
  if (cur.length >= 2) groups.push(cur);

  // Assign level-1 (primary 8th) and level-2 (secondary 16th / hook) beam states
  for (const grp of groups) {
    for (let gi = 0; gi < grp.length; gi++) {
      const idx = grp[gi];
      beamMaps[idx].b1 = gi === 0 ? 'begin' : gi === grp.length - 1 ? 'end' : 'continue';
    }

    // Secondary beam (16th notes, dur === 1) within this primary group, respecting beat boundaries
    let gi = 0;
    while (gi < grp.length) {
      const idx = grp[gi];
      if (tokens[idx].dur !== 1) {
        gi++;
        continue;
      }
      const beat = Math.floor(tokens[idx].start / ticksPerBeat);
      let gj = gi;
      while (
        gj + 1 < grp.length &&
        tokens[grp[gj + 1]].dur === 1 &&
        Math.floor(tokens[grp[gj + 1]].start / ticksPerBeat) === beat
      ) {
        gj++;
      }
      if (gj > gi) {
        for (let k = gi; k <= gj; k++) {
          beamMaps[grp[k]].b2 = k === gi ? 'begin' : k === gj ? 'end' : 'continue';
        }
      } else {
        // Single 16th note inside a beam group -> fractional hook toward its beat partner
        const hasPrevInBeat =
          gi > 0 && Math.floor(tokens[grp[gi - 1]].start / ticksPerBeat) === beat;
        const hasNextInBeat =
          gi + 1 < grp.length && Math.floor(tokens[grp[gi + 1]].start / ticksPerBeat) === beat;
        if (hasPrevInBeat) beamMaps[idx].b2 = 'backward hook';
        else if (hasNextInBeat) beamMaps[idx].b2 = 'forward hook';
        else if (gi > 0) beamMaps[idx].b2 = 'backward hook';
        else beamMaps[idx].b2 = 'forward hook';
      }
      gi = gj + 1;
    }
  }

  return beamMaps;
}

/** Build valid MusicXML 4.0 <harmony> element placed cleanly above the treble staff */
function buildHarmonyXml(symbol, offsetTicks = 0) {
  const s = String(symbol || '').trim();
  if (!s || ['N', 'N.C.', 'NC'].includes(s.toUpperCase())) return '';
  let mainPart = s;
  let bassPart = '';
  if (s.includes('/')) {
    [mainPart, bassPart] = s.split('/', 2);
  }
  const m = mainPart.trim().match(/^([A-G])([#b]?)(.*)$/);
  if (!m) return '';
  const rootStep = m[1];
  const rootAlter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const rawSuffix = m[3].trim();

  let kindValue = 'major';
  if (rawSuffix === '' || rawSuffix === 'M' || rawSuffix === 'maj') kindValue = 'major';
  else if (rawSuffix === 'm' || rawSuffix === 'min') kindValue = 'minor';
  else if (rawSuffix === '7') kindValue = 'dominant';
  else if (rawSuffix === 'maj7' || rawSuffix === 'M7') kindValue = 'major-seventh';
  else if (rawSuffix === 'm7') kindValue = 'minor-seventh';
  else if (rawSuffix === 'm7b5') kindValue = 'half-diminished';
  else if (rawSuffix === 'dim7') kindValue = 'diminished-seventh';
  else if (rawSuffix === 'dim') kindValue = 'diminished';
  else if (rawSuffix === 'aug' || rawSuffix === '+') kindValue = 'augmented';
  else if (rawSuffix === 'sus4') kindValue = 'suspended-fourth';
  else if (rawSuffix === 'sus2') kindValue = 'suspended-second';
  else if (rawSuffix === 'maj9') kindValue = 'major-ninth';
  else if (rawSuffix === 'm9') kindValue = 'minor-ninth';
  else if (rawSuffix === '9') kindValue = 'dominant-ninth';
  else if (rawSuffix === '13') kindValue = 'dominant-13th';
  else if (rawSuffix === '6') kindValue = 'major-sixth';
  else if (rawSuffix === 'm6') kindValue = 'minor-sixth';
  else kindValue = rawSuffix.startsWith('m') && !rawSuffix.startsWith('maj') ? 'minor' : 'dominant';

  let bassXml = '';
  if (bassPart) {
    const bm = bassPart.trim().match(/^([A-G])([#b]?)/);
    if (bm) {
      const bAlt = bm[2] === '#' ? 1 : bm[2] === 'b' ? -1 : 0;
      bassXml = `<bass><bass-step>${bm[1]}</bass-step>${bAlt !== 0 ? `<bass-alter>${bAlt}</bass-alter>` : ''}</bass>`;
    }
  }
  const offsetXml = offsetTicks > 0 ? `<offset>${offsetTicks}</offset>` : '';
  return (
    `      <harmony placement="above" font-weight="bold">` +
    `<root><root-step>${rootStep}</root-step>${rootAlter !== 0 ? `<root-alter>${rootAlter}</root-alter>` : ''}</root>` +
    `<kind text="${escXml(rawSuffix)}">${kindValue}</kind>` +
    `${bassXml}${offsetXml}<staff>1</staff></harmony>`
  );
}

export function generateMusicXml(arr) {
  const isViolinPiano = arr.instrumentation === 'violin_piano';
  const title = escXml(arr.title);
  const artist = escXml(arr.artist || '');
  const styleName = escXml(arr.styleName);
  const tempoLabel = escXml(arr.tempoLabel);
  const barTicks = arr.beatsPerBar * arr.ticksPerBeat;
  const [fifths, , , lyMode] = getKeyMeta(arr.keySignature);
  const showChords = arr.chordSymbols !== false;
  const arrangerCredit = isViolinPiano
    ? `Violin (Grade ${arr.violinGrade || 5}) & Piano (Henle Grade ${arr.henleGrade}) - Style of ${styleName}`
    : `Arranged in the style of ${styleName} - Henle Grade ${arr.henleGrade}`;

  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    '  <work>',
    `    <work-title>${title}</work-title>`,
    '  </work>',
    '  <identification>',
    ...(artist ? [`    <creator type="composer">${artist}</creator>`] : []),
    `    <creator type="arranger">${arrangerCredit}</creator>`,
    '  </identification>',
    '  <part-list>',
    ...(isViolinPiano
      ? [
          '    <score-part id="P1"><part-name>Violin</part-name><part-abbreviation>Vln.</part-abbreviation></score-part>',
          '    <score-part id="P2"><part-name>Piano</part-name><part-abbreviation>Pno.</part-abbreviation></score-part>',
        ]
      : ['    <score-part id="P1"><part-name>Piano</part-name></score-part>']),
    '  </part-list>',
  ];

  const emitVoice = (
    tokens,
    voiceId,
    staffId,
    chSym,
    stemDir = null,
    emitPedal = false,
    chordEvents = null,
    isViolinPart = false
  ) => {
    const chordObj = parseChord(chSym, arr.keySignature);
    const beams = annotateMeasureBeams(tokens, arr.beatsPerBar, arr.ticksPerBeat);
    const pendingChords = Array.isArray(chordEvents) ? [...chordEvents].sort((a, b) => a.start - b.start) : [];
    let chCursor = 0;

    tokens.forEach((tok, ti) => {
      const tokStart = tok.start;
      const tokEnd = tok.start + tok.dur;
      const [, xmlType, dots] = DURATION_TABLE[tok.dur];

      // Emit any chord symbols that start at or inside this Voice 1 note/rest span
      while (chCursor < pendingChords.length && pendingChords[chCursor].start < tokEnd) {
        const ce = pendingChords[chCursor];
        const hXml = buildHarmonyXml(ce.symbol, Math.max(0, ce.start - tokStart));
        if (hXml) out.push(hXml);
        chCursor++;
      }

      if (emitPedal && tok.pedal === 'on') {
        out.push(`      <direction placement="below"><direction-type><pedal type="start" line="yes" sign="yes"/></direction-type><staff>${staffId}</staff></direction>`);
      }
      if (tok.isRest) {
        out.push(`      <note><rest/><duration>${tok.dur}</duration><voice>${voiceId}</voice><type>${xmlType}</type>${'<dot/>'.repeat(dots)}${isViolinPart ? '' : `<staff>${staffId}</staff>`}</note>`);
        return;
      }
      const bm = beams[ti];
      tok.pitches.forEach((midiP, pi) => {
        const sp = spellMidi(midiP, arr.keySignature, chordObj);
        out.push('      <note>');
        if (pi > 0) out.push('        <chord/>');
        out.push(`        <pitch><step>${sp.step}</step>${sp.alter !== 0 ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch>`);
        out.push(`        <duration>${tok.dur}</duration>`);
        if (tok.tieStop) out.push('        <tie type="stop"/>');
        if (tok.tieStart) out.push('        <tie type="start"/>');
        out.push(`        <voice>${voiceId}</voice><type>${xmlType}</type>${'<dot/>'.repeat(dots)}`);
        if (stemDir) out.push(`        <stem>${stemDir}</stem>`);
        if (!isViolinPart) out.push(`        <staff>${staffId}</staff>`);
        if (pi === 0) {
          if (bm.b1) out.push(`        <beam number="1">${bm.b1}</beam>`);
          if (bm.b2) out.push(`        <beam number="2">${bm.b2}</beam>`);
        }
        const chordFings =
          pi === 0 && arr.fingeringHints && Array.isArray(tok.fingerings) && tok.fingerings.length > 0
            ? (staffId === 1 ? tok.fingerings : [...tok.fingerings].reverse()).filter((f) =>
                isViolinPart ? f >= 0 && f <= 4 : f >= 1 && f <= 5
              )
            : [];
        const hasNot =
          tok.tieStart || tok.tieStop ||
          (pi === 0 && (tok.slurStart || tok.slurEnd || tok.staccato)) ||
          (tok.arpeggiate && tok.pitches.length > 1) ||
          chordFings.length > 0;
        if (hasNot) {
          out.push('        <notations>');
          if (tok.tieStop) out.push('          <tied type="stop"/>');
          if (tok.tieStart) out.push('          <tied type="start"/>');
          if (pi === 0 && tok.slurStart) out.push('          <slur type="start" number="1"/>');
          if (pi === 0 && tok.slurEnd) out.push('          <slur type="stop" number="1"/>');
          if (pi === 0 && tok.staccato) out.push('          <articulations><staccato/></articulations>');
          if (tok.arpeggiate && tok.pitches.length > 1) out.push('          <arpeggiate/>');
          if (chordFings.length > 0) {
            const place = staffId === 1 ? 'above' : 'below';
            const fTags = chordFings.map((f) => `<fingering placement="${place}">${f}</fingering>`).join('');
            out.push(`          <technical>${fTags}</technical>`);
          }
          out.push('        </notations>');
        }
        out.push('      </note>');
      });
      if (emitPedal && tok.pedalOff) {
        out.push(`      <direction placement="below"><direction-type><pedal type="stop" line="yes"/></direction-type><staff>${staffId}</staff></direction>`);
      }
    });
  };

  // Part 1: Solo Violin (when Violin & Piano mode is active)
  if (isViolinPiano) {
    out.push('  <part id="P1">');
    arr.measures.forEach((m, idx) => {
      out.push(`    <measure number="${m.number}">`);
      if (idx === 0) {
        out.push('      <attributes>');
        out.push(`        <divisions>${arr.ticksPerBeat}</divisions>`);
        out.push(`        <key><fifths>${fifths}</fifths><mode>${lyMode}</mode></key>`);
        out.push(`        <time><beats>${arr.beatsPerBar}</beats><beat-type>4</beat-type></time>`);
        out.push('        <clef><sign>G</sign><line>2</line></clef>');
        out.push('      </attributes>');
        out.push(
          `      <direction placement="above">` +
          `<direction-type><words font-style="italic" font-weight="bold">${tempoLabel}, M.M. = ${arr.tempoBpm}</words></direction-type>` +
          `<sound tempo="${arr.tempoBpm}"/></direction>`
        );
      }
      if (m.rehearsalMark && idx > 0) {
        out.push(`      <direction placement="above"><direction-type><rehearsal enclosure="rectangle" font-weight="bold">${escXml(m.rehearsalMark)}</rehearsal></direction-type></direction>`);
      }
      if (m.dynamic) {
        out.push(`      <direction placement="below"><direction-type><dynamics><${escXml(m.dynamic)}/></dynamics></direction-type></direction>`);
      }
      const wedgeType = m.hairpin === '<' ? 'crescendo' : m.hairpin === '>' ? 'diminuendo' : null;
      if (wedgeType) {
        out.push(`      <direction placement="below"><direction-type><wedge type="${wedgeType}"/></direction-type></direction>`);
      }
      const vlnTokens = normalizeVoiceMeasure(m.violin_v1 || [], barTicks);
      const measureChords = showChords
        ? (m.chordEvents?.length ? m.chordEvents : [{ start: 0, dur: barTicks, symbol: m.primaryChord }])
        : null;
      emitVoice(vlnTokens, 1, 1, m.primaryChord, null, false, measureChords, true);
      if (wedgeType) {
        out.push('      <direction placement="below"><direction-type><wedge type="stop"/></direction-type></direction>');
      }
      if (idx === arr.measures.length - 1) {
        out.push('      <barline location="right"><bar-style>light-heavy</bar-style></barline>');
      }
      out.push('    </measure>');
    });
    out.push('  </part>');
  }

  // Piano Part (P1 in Solo Piano mode, P2 in Violin & Piano mode)
  const pianoPartId = isViolinPiano ? 'P2' : 'P1';
  const softenDyn = { ff: 'f', f: 'mf', mf: 'mp', mp: 'p', p: 'pp', pp: 'pp' };
  out.push(`  <part id="${pianoPartId}">`);
  arr.measures.forEach((m, idx) => {
    out.push(`    <measure number="${m.number}">`);
    if (idx === 0) {
      out.push('      <attributes>');
      out.push(`        <divisions>${arr.ticksPerBeat}</divisions>`);
      out.push(`        <key><fifths>${fifths}</fifths><mode>${lyMode}</mode></key>`);
      out.push(`        <time><beats>${arr.beatsPerBar}</beats><beat-type>4</beat-type></time>`);
      out.push('        <staves>2</staves>');
      out.push('        <clef number="1"><sign>G</sign><line>2</line></clef>');
      out.push('        <clef number="2"><sign>F</sign><line>4</line></clef>');
      out.push('      </attributes>');
      if (!isViolinPiano) {
        out.push(
          `      <direction placement="above">` +
          `<direction-type><words font-style="italic" font-weight="bold">${tempoLabel}, M.M. = ${arr.tempoBpm}</words></direction-type>` +
          `<sound tempo="${arr.tempoBpm}"/></direction>`
        );
      }
    }
    if (!isViolinPiano && m.rehearsalMark && idx > 0) {
      out.push(`      <direction placement="above"><direction-type><rehearsal enclosure="rectangle" font-weight="bold">${escXml(m.rehearsalMark)}</rehearsal></direction-type></direction>`);
    }
    const pianoDyn = m.dynamic ? (isViolinPiano ? (softenDyn[m.dynamic] || m.dynamic) : m.dynamic) : null;
    if (pianoDyn) {
      out.push(`      <direction placement="below"><direction-type><dynamics><${escXml(pianoDyn)}/></dynamics></direction-type><staff>1</staff></direction>`);
    }
    const wedgeType = !isViolinPiano ? (m.hairpin === '<' ? 'crescendo' : m.hairpin === '>' ? 'diminuendo' : null) : null;
    if (wedgeType) {
      out.push(`      <direction placement="below"><direction-type><wedge type="${wedgeType}"/></direction-type><staff>1</staff></direction>`);
    }
    const v1 = normalizeVoiceMeasure(m.rh_v1, barTicks);
    const hasV2 = Boolean(m.rh_v2?.length);
    const measureChords = !isViolinPiano && showChords
      ? (m.chordEvents?.length ? m.chordEvents : [{ start: 0, dur: barTicks, symbol: m.primaryChord }])
      : null;
    emitVoice(v1, 1, 1, m.primaryChord, hasV2 ? 'up' : null, false, measureChords, false);
    if (wedgeType) {
      out.push('      <direction placement="below"><direction-type><wedge type="stop"/></direction-type><staff>1</staff></direction>');
    }
    if (hasV2) {
      out.push(`      <backup><duration>${barTicks}</duration></backup>`);
      emitVoice(normalizeVoiceMeasure(m.rh_v2, barTicks), 2, 1, m.primaryChord, 'down', false, null, false);
    }
    out.push(`      <backup><duration>${barTicks}</duration></backup>`);
    emitVoice(normalizeVoiceMeasure(m.lh_v1, barTicks), 5, 2, m.primaryChord, null, Boolean(arr.pedalMarkings), null, false);
    if (idx === arr.measures.length - 1) {
      out.push('      <barline location="right"><bar-style>light-heavy</bar-style></barline>');
    }
    out.push('    </measure>');
  });

  out.push('  </part>', '</score-partwise>');
  return out.join('\n');
}

export function generateLilypond(arr) {
  const isViolinPiano = arr.instrumentation === 'violin_piano';
  const barTicks = arr.beatsPerBar * arr.ticksPerBeat;
  const [, , lyTonic, lyMode] = getKeyMeta(arr.keySignature);
  const renderVoice = (tokens, chSym, dyn = null, hairpin = null, pedal = false) => {
    const chObj = parseChord(chSym, arr.keySignature);
    let dynDone = false;
    return tokens
      .map((tok, ti) => {
        const [lyDur] = DURATION_TABLE[tok.dur];
        if (tok.isRest) return `r${lyDur}`;
        const spelled = tok.pitches.map((p, pi) => {
          const baseP = spellMidi(p, arr.keySignature, chObj).ly;
          const f = arr.fingeringHints && Array.isArray(tok.fingerings) ? tok.fingerings[pi] : null;
          return f !== null && f !== undefined ? `${baseP}-${f}` : baseP;
        });
        const base = spelled.length === 1 ? `${spelled[0]}${lyDur}` : `<${spelled.join(' ')}>${lyDur}`;
        let suf = '';
        if (tok.arpeggiate && spelled.length > 1) suf += '\\arpeggio';
        if (tok.staccato) suf += '-.';
        if (tok.slurStart) suf += '(';
        if (tok.slurEnd) suf += ')';
        if (!dynDone && dyn) { suf += `\\${dyn}`; dynDone = true; }
        if (ti === 0 && (hairpin === '<' || hairpin === '>')) suf += `\\${hairpin}`;
        else if (ti === tokens.length - 1 && (hairpin === '<' || hairpin === '>')) suf += '\\!';
        if (pedal && tok.pedal === 'on') suf += '\\sustainOn';
        if (pedal && tok.pedalOff) suf += '\\sustainOff';
        if (tok.tieStart) suf += '~';
        return base + suf;
      })
      .join(' ');
  };

  const vlnLines = [];
  const rhLines = [];
  const lhLines = [];
  arr.measures.forEach((m, idx) => {
    const mark = m.rehearsalMark ? `\\mark \\markup { \\box \\bold \\small "${escLy(m.rehearsalMark)}" } ` : '';
    const v1 = normalizeVoiceMeasure(m.rh_v1, barTicks);
    const hasV2 = Boolean(m.rh_v2?.length);
    const end = idx === arr.measures.length - 1 ? '\\bar "|."' : '|';
    if (isViolinPiano) {
      const vlnBar = `${mark}${renderVoice(normalizeVoiceMeasure(m.violin_v1 || [], barTicks), m.primaryChord, m.dynamic, m.hairpin)}`;
      vlnLines.push(`  ${vlnBar} ${end} % m.${m.number}`);
    }
    const rhPrefix = isViolinPiano ? '' : mark;
    const rhDyn = isViolinPiano ? null : m.dynamic;
    const rhHairpin = isViolinPiano ? null : m.hairpin;
    const rhBar = hasV2
      ? `${rhPrefix}<< { \\voiceOne ${renderVoice(v1, m.primaryChord, rhDyn, rhHairpin)} } \\\\ { \\voiceTwo ${renderVoice(normalizeVoiceMeasure(m.rh_v2, barTicks), m.primaryChord)} } >> \\oneVoice`
      : `${rhPrefix}${renderVoice(v1, m.primaryChord, rhDyn, rhHairpin)}`;
    const lhBar = renderVoice(normalizeVoiceMeasure(m.lh_v1, barTicks), m.primaryChord, null, null, arr.pedalMarkings);
    rhLines.push(`  ${rhBar} ${end} % m.${m.number}`);
    lhLines.push(`  ${lhBar} ${end} % m.${m.number}`);
  });

  const subtitle = isViolinPiano
    ? `Violin (Grade ${arr.violinGrade || 5}) & Piano (Henle Grade ${arr.henleGrade}) - Style of ${escLy(arr.styleName)}`
    : `Arranged in the style of ${escLy(arr.styleName)} - Henle Grade ${arr.henleGrade}`;

  const violinBlock = isViolinPiano ? `violinPart = { \\global \\clef treble\n${vlnLines.join('\n')}\n}\n` : '';
  const scoreBlock = isViolinPiano
    ? `  <<\n    \\new Staff = "violin" \\with { instrumentName = "Violin" } { \\violinPart }\n    \\new PianoStaff \\with { instrumentName = "Piano" } << \\new Staff = "right" { \\rightHand } \\new Staff = "left" { \\leftHand } >>\n  >>`
    : `  \\new PianoStaff << \\new Staff = "right" { \\rightHand } \\new Staff = "left" { \\leftHand } >>`;

  return `\\version "2.24.0"
#(set-global-staff-size ${isViolinPiano ? '17.5' : '18.5'})
\\paper { #(set-paper-size "a4") top-margin = 16\\mm bottom-margin = 16\\mm left-margin = 16\\mm right-margin = 16\\mm ragged-last-bottom = ##f }
\\header {
  title = \\markup { \\fontsize #4 \\bold "${escLy(arr.title)}" }
  subtitle = \\markup { \\fontsize #0.5 \\italic "${subtitle}" }
  composer = "${escLy(arr.artist || (isViolinPiano ? 'Violin & Piano Chamber Edition' : 'Solo Piano Edition'))}"
  tagline = ##f
}
global = { \\key ${lyTonic} \\${lyMode} \\time ${arr.timeSignature} \\numericTimeSignature \\tempo "${escLy(arr.tempoLabel)}" 4 = ${arr.tempoBpm} }
${violinBlock}rightHand = { \\global \\clef treble\n${rhLines.join('\n')}\n}
leftHand = { \\global \\clef bass \\set Staff.pedalSustainStyle = #'bracket\n${lhLines.join('\n')}\n}
\\score {
${scoreBlock}
  \\layout { indent = 12\\mm }
}`;
}

// Singleton Verovio WASM module for instant vector PDF engraving
let verovioModulePromise = null;
async function getVerovioModule() {
  if (!verovioModulePromise) {
    verovioModulePromise = createVerovioModule();
  }
  return verovioModulePromise;
}

function unescXml(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .trim();
}

function extractXmlHeaderMeta(musicXml, fallbackTitle) {
  const titleM = musicXml.match(/<work-title>([\s\S]*?)<\/work-title>/i);
  const arrangerM = musicXml.match(/<creator[^>]*type=["']arranger["'][^>]*>([\s\S]*?)<\/creator>/i);
  const composerM = musicXml.match(/<creator[^>]*type=["']composer["'][^>]*>([\s\S]*?)<\/creator>/i);
  return {
    title: unescXml(titleM ? titleM[1] : fallbackTitle) || 'Opus Piano Score',
    subtitle: unescXml(arrangerM ? arrangerM[1] : 'Concert Solo Piano Edition').replace(/\u00b7/g, '-'),
    composer: unescXml(composerM ? composerM[1] : ''),
  };
}

/**
 * svg-to-pdfkit does not evaluate embedded <style> CSS rules (such as
 * `g.placeholder { visibility: hidden }` or `polyline, rect { stroke: currentColor }`)
 * nor does PDFKit load a Bravura TTF for SMuFL chord accidental text spans.
 * Inline those rules explicitly so pedal brackets, hairpins, rehearsal boxes,
 * fingering numerals, and chord symbols (# / b) render crisp with zero artifacts.
 */
function sanitizeVerovioSvgForPdf(svg) {
  return svg
    // Remove hidden milestone placeholder ellipses that otherwise draw black dots
    .replace(/<g[^>]*class="[^"]*\bplaceholder\b[^"]*"[^>]*>[\s\S]*?<\/g>/g, '')
    // Replace SMuFL Bravura chord-symbol accidental tspans with clean ASCII # / b for PDFKit WinAnsi font
    .replace(/<tspan[^>]*font-family="Bravura"[^>]*>[\uEA66\uE262]<\/tspan>/g, '<tspan font-size="315px">#</tspan>')
    .replace(/<tspan[^>]*font-family="Bravura"[^>]*>[\uEA64\uE260]<\/tspan>/g, '<tspan font-size="315px">b</tspan>')
    .replace(/<tspan[^>]*font-family="Bravura"[^>]*>[\uEA65\uE261]<\/tspan>/g, '')
    // Style chord symbol groups cleanly in compact bold Helvetica so multi-chord bars never crowd
    .replace(/<g([^>]*class="harm"[^>]*)>([\s\S]*?)<\/g>/g, (_m, attrs, inner) => {
      const scaled = inner.replace(/font-size="405px"/g, 'font-size="345px"');
      return `<g${attrs} font-family="Helvetica, Arial, sans-serif" font-weight="bold" fill="#2A2622">${scaled}</g>`;
    })
    // Style fingering numerals in crisp Henle-edition italic serif
    .replace(/<g([^>]*class="fing"[^>]*)>([\s\S]*?)<\/g>/g, (_m, attrs, inner) => {
      const scaled = inner.replace(/font-size="303px"/g, 'font-size="270px"');
      return `<g${attrs} font-family="Times, serif" font-style="italic" font-weight="normal" fill="#3D372E">${scaled}</g>`;
    })
    // Ensure <polyline>, <rect>, <line>, <polygon> without explicit stroke get crisp black stroke
    .replace(/<(polyline|rect|line|polygon)\b(?![^>]*\bstroke=)([^>]*?)(\/?)>/g, '<$1 stroke="#181715"$2$3>')
    // Ensure <path> elements with stroke-width but no explicit stroke attribute get crisp black stroke
    .replace(/<path\b(?![^>]*\bstroke=)(?=[^>]*\bstroke-width=)([^>]*?)(\/?)>/g, '<path stroke="#181715"$1$2>');
}

/**
 * Engrave MusicXML into a print-ready, infinite-DPI multi-page A4 Vector PDF
 * using Verovio's Bravura SMuFL concert engraving engine + PDFKit.
 */
export async function renderConcertPdf(musicXml, title = 'Opus Piano Score') {
  const VerovioModule = await getVerovioModule();
  const meta = extractXmlHeaderMeta(musicXml, title);
  const tk = new VerovioToolkit(VerovioModule);
  const isChamber = musicXml.includes('<part id="P2">');

  tk.setOptions({
    scale: isChamber ? 34 : 37,
    pageWidth: 2100,
    pageHeight: 2740,
    pageMarginTop: 55,
    pageMarginBottom: 60,
    pageMarginLeft: 105,
    pageMarginRight: 105,
    adjustPageHeight: false,
    breaks: 'auto',
    header: 'none',
    footer: 'none',
    font: 'Bravura',
    spacingSystem: isChamber ? 11 : 13,
    spacingStaff: isChamber ? 9 : 11,
    beamMaxSlope: 15,
    pedalStyle: 'line',
  });

  const ok = tk.loadData(musicXml);
  if (!ok) {
    throw new Error('Could not parse MusicXML notation for PDF engraving.');
  }

  const pageCount = tk.getPageCount();
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    autoFirstPage: false,
    info: {
      Title: meta.title,
      Author: meta.composer || 'Opus Piano Studio',
      Creator: 'Opus Piano Studio',
    },
  });

  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const finished = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  for (let p = 1; p <= pageCount; p++) {
    doc.addPage({ size: 'A4', margin: 0 });

    if (p === 1) {
      doc
        .font('Times-Bold')
        .fontSize(21)
        .fillColor('#181715')
        .text(meta.title, 42, 30, { width: 511, align: 'center' });
      doc
        .font('Times-Italic')
        .fontSize(10.5)
        .fillColor('#4E4A44')
        .text(meta.subtitle, 42, 56, { width: 511, align: 'center' });
      if (meta.composer) {
        doc
          .font('Times-Roman')
          .fontSize(10)
          .fillColor('#2C2A27')
          .text(meta.composer, 42, 72, { width: 511, align: 'right' });
      }
      doc
        .moveTo(42, 88)
        .lineTo(553, 88)
        .lineWidth(0.5)
        .strokeColor('#CFC9BE')
        .stroke();
    } else {
      doc
        .font('Times-Italic')
        .fontSize(9.5)
        .fillColor('#55514B')
        .text(meta.title, 42, 26, { width: 420, align: 'left' })
        .font('Times-Roman')
        .text(String(p), 470, 26, { width: 83, align: 'right' });
    }

    const svg = sanitizeVerovioSvgForPdf(tk.renderToSVG(p));
    const yOffset = p === 1 ? 90 : 44;
    const svgHeight = p === 1 ? 714 : 758;
    SVGtoPDF(doc, svg, 0, yOffset, {
      width: 595.28,
      height: svgHeight,
      assumePt: false,
      preserveAspectRatio: 'xMidYMin meet',
    });

    doc
      .font('Times-Italic')
      .fontSize(8.5)
      .fillColor('#6E6A63')
      .text('Opus Piano Studio - Concert Edition', 42, 814, { width: 320, align: 'left' })
      .text(`Page ${p} of ${pageCount}`, 430, 814, { width: 123, align: 'right' });
  }

  doc.end();
  return finished;
}

/** Three conservatory-grade built-in Studio Sketches */
export function getDemoLeadSheets() {
  const ghibliSpec = [
    ['Intro', 0.28, 'Gmaj7', [[0, 6, 71], [6, 2, 74], [8, 4, 78]]],
    ['Intro', 0.30, 'D/F#',  [[0, 8, 76], [8, 4, 74]]],
    ['Intro', 0.32, 'Em9',   [[0, 6, 71], [6, 2, 69], [8, 4, 67]]],
    ['Intro', 0.34, 'Cmaj7', [[0, 12, 69]]],
    ['Theme A', 0.48, 'Gadd9', [[0, 4, 71], [4, 4, 74], [8, 4, 79]]],
    ['Theme A', 0.52, 'D/F#',  [[0, 6, 78], [6, 2, 76], [8, 4, 74]]],
    ['Theme A', 0.50, 'Em7',   [[0, 4, 76], [4, 4, 71], [8, 4, 74]]],
    ['Theme A', 0.46, 'Bm7',   [[0, 8, 71], [8, 4, 69]]],
    ['Theme A', 0.54, 'Cmaj7', [[0, 4, 67], [4, 4, 71], [8, 4, 76]]],
    ['Theme A', 0.56, 'G/B',   [[0, 6, 74], [6, 2, 71], [8, 4, 67]]],
    ['Theme A', 0.52, 'Am9',   [[0, 4, 69], [4, 4, 71], [8, 4, 72]]],
    ['Theme A', 0.58, 'D7sus4',[[0, 8, 74], [8, 4, 72]]],
    ['Chorus', 0.78, 'Cmaj7',  [[0, 4, 76], [4, 4, 79], [8, 4, 83]]],
    ['Chorus', 0.84, 'D/C',    [[0, 6, 81], [6, 2, 79], [8, 4, 78]]],
    ['Chorus', 0.82, 'Bm7',    [[0, 4, 79], [4, 4, 78], [8, 4, 74]]],
    ['Chorus', 0.80, 'Em9',    [[0, 8, 76], [8, 4, 71]]],
    ['Chorus', 0.88, 'Am9',    [[0, 4, 72], [4, 4, 76], [8, 4, 79]]],
    ['Chorus', 0.92, 'D9',     [[0, 6, 78], [6, 2, 76], [8, 4, 74]]],
    ['Chorus', 0.86, 'Gmaj7',  [[0, 8, 79], [8, 4, 76]]],
    ['Chorus', 0.76, 'E7',     [[0, 8, 74], [8, 4, 71]]],
    ['Coda', 0.55, 'Am9',      [[0, 4, 72], [4, 4, 74], [8, 4, 76]]],
    ['Coda', 0.45, 'D7',       [[0, 6, 74], [6, 2, 72], [8, 4, 69]]],
    ['Coda', 0.35, 'Cmaj7',    [[0, 8, 71], [8, 4, 69]]],
    ['Coda', 0.25, 'Gadd9',    [[0, 12, 67]]],
  ];

  const nocturneSpec = [
    ['Verse', 0.36, [[0, 'Em']],    [[0, 6, 71], [6, 2, 72], [8, 4, 71], [12, 4, 67]]],
    ['Verse', 0.40, [[0, 'Am7']],   [[0, 6, 69], [6, 2, 71], [8, 8, 72]]],
    ['Verse', 0.44, [[0, 'D7']],    [[0, 4, 74], [4, 4, 72], [8, 4, 71], [12, 4, 69]]],
    ['Verse', 0.38, [[0, 'Gmaj7']], [[0, 12, 71], [12, 4, 67]]],
    ['Verse', 0.48, [[0, 'Cmaj7']], [[0, 6, 76], [6, 2, 74], [8, 4, 72], [12, 4, 71]]],
    ['Verse', 0.52, [[0, 'Am9']],   [[0, 6, 72], [6, 2, 71], [8, 8, 69]]],
    ['Verse', 0.56, [[0, 'F#m7b5'], [2, 'B7']], [[0, 4, 71], [4, 4, 69], [8, 4, 66], [12, 4, 63]]],
    ['Verse', 0.45, [[0, 'Em']],    [[0, 16, 64]]],
    ['Chorus', 0.78, [[0, 'Em'], [2, 'G/D']],     [[0, 4, 76], [4, 4, 79], [8, 6, 78], [14, 2, 76]]],
    ['Chorus', 0.85, [[0, 'Cmaj7'], [2, 'G/B']],  [[0, 4, 79], [4, 4, 76], [8, 8, 74]]],
    ['Chorus', 0.82, [[0, 'Am7'], [2, 'D7']],     [[0, 4, 72], [4, 4, 74], [8, 4, 76], [12, 4, 78]]],
    ['Chorus', 0.88, [[0, 'Gmaj7'], [2, 'B7']],   [[0, 8, 79], [8, 4, 78], [12, 4, 75]]],
    ['Chorus', 0.92, [[0, 'Em9']],                [[0, 6, 83], [6, 2, 81], [8, 4, 79], [12, 4, 76]]],
    ['Chorus', 0.84, [[0, 'Cmaj7'], [2, 'Am7']],  [[0, 4, 76], [4, 4, 74], [8, 4, 72], [12, 4, 69]]],
    ['Outro',  0.62, [[0, 'B7sus4'], [2, 'B7']],  [[0, 8, 71], [8, 4, 69], [12, 4, 66]]],
    ['Outro',  0.34, [[0, 'Em']],                 [[0, 16, 64]]],
  ];

  const jazzSpec = [
    ['Head A', 0.48, [[0, 'Fm9']],    [[2, 2, 72], [4, 4, 74], [8, 4, 75], [12, 4, 79]]],
    ['Head A', 0.52, [[0, 'Bb13']],   [[0, 6, 77], [6, 2, 75], [8, 8, 74]]],
    ['Head A', 0.50, [[0, 'Ebmaj9']], [[0, 4, 70], [4, 4, 72], [8, 4, 74], [12, 4, 77]]],
    ['Head A', 0.54, [[0, 'Abmaj7']], [[0, 10, 75], [10, 2, 74], [12, 4, 72]]],
    ['Head A', 0.58, [[0, 'Dm7b5']],  [[0, 4, 74], [4, 4, 72], [8, 4, 70], [12, 4, 68]]],
    ['Head A', 0.62, [[0, 'G7']],     [[0, 6, 71], [6, 2, 74], [8, 8, 72]]],
    ['Head A', 0.56, [[0, 'Cm9']],    [[0, 8, 70], [8, 4, 67], [12, 4, 70]]],
    ['Head A', 0.60, [[0, 'C7']],     [[0, 6, 72], [6, 2, 70], [8, 8, 69]]],
    ['Bridge', 0.72, [[0, 'Fm9']],    [[0, 4, 75], [4, 4, 77], [8, 4, 79], [12, 4, 80]]],
    ['Bridge', 0.78, [[0, 'Bb9']],    [[0, 6, 79], [6, 2, 77], [8, 8, 74]]],
    ['Bridge', 0.76, [[0, 'Ebmaj7'], [2, 'C7']],  [[0, 4, 75], [4, 4, 74], [8, 4, 72], [12, 4, 70]]],
    ['Bridge', 0.74, [[0, 'Fm7'], [2, 'Bb7']],    [[0, 4, 72], [4, 4, 75], [8, 4, 77], [12, 4, 74]]],
    ["Head A'", 0.84, [[0, 'Ebmaj9']],            [[0, 6, 79], [6, 2, 77], [8, 4, 75], [12, 4, 74]]],
    ["Head A'", 0.80, [[0, 'Abmaj7'], [2, 'G7']], [[0, 4, 72], [4, 4, 75], [8, 4, 74], [12, 4, 71]]],
    ["Head A'", 0.68, [[0, 'Fm9'], [2, 'Bb13']],  [[0, 4, 72], [4, 4, 74], [8, 4, 77], [12, 4, 75]]],
    ["Head A'", 0.45, [[0, 'Ebmaj9']],            [[0, 16, 75]]],
  ];

  return [
    {
      id: 'demo-ghibli-meadow',
      title: 'Wind Over the Meadow',
      artist: 'Studio Sketch (3/4 Waltz)',
      keySignature: 'G major',
      tempoBpm: 102,
      timeSignature: '3/4',
      beatsPerBar: 3,
      ticksPerBeat: 4,
      measures: ghibliSpec.map(([section, energy, ch, mel], idx) => ({
        number: idx + 1,
        section,
        energy,
        chords: [{ beat: 0, symbol: ch }],
        melody: mel.map(([start, dur, midi]) => ({ start, dur, midi })),
      })),
    },
    {
      id: 'demo-nocturne-twilight',
      title: 'Nocturne in Twilight',
      artist: 'Romantic Lyrical Theme (4/4)',
      keySignature: 'E minor',
      tempoBpm: 76,
      timeSignature: '4/4',
      beatsPerBar: 4,
      ticksPerBeat: 4,
      measures: nocturneSpec.map(([section, energy, chs, mel], idx) => ({
        number: idx + 1,
        section,
        energy,
        chords: chs.map(([beat, symbol]) => ({ beat, symbol })),
        melody: mel.map(([start, dur, midi]) => ({ start, dur, midi })),
      })),
    },
    {
      id: 'demo-jazz-autumn',
      title: 'Blue Autumn Cafe',
      artist: 'Jazz Standard Study (4/4)',
      keySignature: 'Eb major',
      tempoBpm: 112,
      timeSignature: '4/4',
      beatsPerBar: 4,
      ticksPerBeat: 4,
      measures: jazzSpec.map(([section, energy, chs, mel], idx) => ({
        number: idx + 1,
        section,
        energy,
        chords: chs.map(([beat, symbol]) => ({ beat, symbol })),
        melody: mel.map(([start, dur, midi]) => ({ start, dur, midi })),
      })),
    },
  ];
}
