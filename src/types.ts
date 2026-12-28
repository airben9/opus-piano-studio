export interface LeadSheetChord {
  beat: number;
  symbol: string;
}

export interface LeadSheetMelodyNote {
  start: number;
  dur: number;
  midi: number;
}

export interface LeadSheetMeasure {
  number: number;
  section: string;
  energy: number;
  chords: LeadSheetChord[];
  melody: LeadSheetMelodyNote[];
}

export interface LeadSheet {
  id?: string;
  title: string;
  artist: string;
  keySignature: string;
  tempoBpm: number;
  timeSignature: string;
  beatsPerBar: number;
  ticksPerBeat: number;
  measures: LeadSheetMeasure[];
}

export type InstrumentationMode = 'piano' | 'violin_piano';

export interface PlaybackEvent {
  measure: number;
  hand: 'rh' | 'lh' | 'violin';
  midi: number;
  time: number;
  duration: number;
  velocity: number;
}

export interface ArrangementData {
  title: string;
  artist: string;
  instrumentation?: InstrumentationMode;
  styleId: string;
  styleName: string;
  composerRef: string;
  tempoLabel: string;
  henleGrade: number;
  violinGrade?: number;
  maxHandSpan: number;
  pedalMarkings: boolean;
  chordSymbols?: boolean;
  fingeringHints?: boolean;
  keySignature: string;
  tempoBpm: number;
  timeSignature: string;
  beatsPerBar: number;
  ticksPerBeat: number;
  totalDurationSec: number;
  measures: Array<{
    number: number;
    section: string;
    rehearsalMark?: string | null;
    dynamic?: string | null;
    primaryChord: string;
    chordEvents?: Array<{ start: number; dur: number; symbol: string }>;
  }>;
  playbackEvents: PlaybackEvent[];
}

export interface BuiltinStyle {
  id: string;
  name: string;
  composerRef: string;
  subtitle: string;
  harmonyColor: string;
  lhPattern: string;
  ornamentation: number;
  rubatoFeel: number;
  tempoLabel: string;
  defaultPedal: boolean;
  accentColor: string;
  builtin?: boolean;
}

export interface CustomStyleDoc {
  id: string;
  ownerId: string;
  name: string;
  subtitle: string;
  baseStyle: 'ghibli' | 'chopin' | 'jazz' | 'mozart' | 'pop';
  harmonyColor: 'modal_quartal' | 'romantic_chromatic' | 'jazz_extended' | 'classical_diatonic' | 'pop_modern';
  lhPattern: 'sweeping_arpeggio' | 'nocturne_wide' | 'alberti_classical' | 'walking_shell' | 'stride' | 'rhythmic_ballad';
  ornamentation: number;
  rubatoFeel: number;
  tempoLabel: string;
  createdAt: string;
}

export interface ScoreDocument {
  id: string;
  ownerId: string;
  title: string;
  artist: string;
  sourceType: 'upload' | 'youtube' | 'spotify' | 'demo';
  sourceUrl?: string;
  styleId: string;
  styleName: string;
  henleGrade: number;
  maxHandSpan: number;
  pedalMarkings: boolean;
  keySignature: string;
  tempoBpm: number;
  timeSignature: string;
  measureCount: number;
  leadSheetJson: string;
  arrangementJson: string;
  musicXml: string;
  lilypondSource: string;
  createdAt: string;
  updatedAt: string;
}

export interface BillingGuardState {
  paused: boolean;
  warning: boolean;
  costAmount: number;
  budgetAmount: number;
  currency: string;
  percentUsed: number;
  message: string;
  updatedAt: string;
}
