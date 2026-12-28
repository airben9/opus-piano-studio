import React, { useState } from 'react';
import { Music, Plus, Sliders, Sparkles, Trash2, X } from 'lucide-react';
import type { BuiltinStyle, CustomStyleDoc, InstrumentationMode } from '../types';

const HENLE_LABELS: Record<number, { tier: string; desc: string }> = {
  1: { tier: 'Beginner', desc: 'Single-note melody, open bass foundation' },
  2: { tier: 'Elementary', desc: 'Simple chordal accompaniment, narrow span' },
  3: { tier: 'Early Intermediate', desc: 'Flowing broken chords, light right-hand harmony' },
  4: { tier: 'Intermediate', desc: 'Idiomatic patterns, warm inner harmony' },
  5: { tier: 'Upper-Intermediate', desc: 'Full style voicings, expressive phrasing & arpeggios' },
  6: { tier: 'Advanced-Intermediate', desc: 'Multi-voice polyphony, sweeping left hand' },
  7: { tier: 'Advanced', desc: 'Rich concert texture, octaves & melodic filigree' },
  8: { tier: 'Early Virtuoso', desc: 'Intricate 16th-note waves, dense romantic/jazz voicings' },
  9: { tier: 'Concert Virtuoso', desc: 'Full recital transcription with dramatic bravura range' },
};

const VIOLIN_LABELS: Record<number, { tier: string; desc: string }> = {
  1: { tier: 'Beginner (1st Pos.)', desc: 'Pure cantabile melody strictly in comfortable 1st position' },
  2: { tier: 'Elementary (1st Pos.)', desc: 'Singing phrasing with clean bow slurs in 1st position' },
  3: { tier: 'Early Intermediate', desc: 'Expressive dynamics with gentle shifts up to 3rd position' },
  4: { tier: 'Intermediate', desc: 'Lyrical 1st–3rd position contour and expressive bowings' },
  5: { tier: 'Upper-Intermediate', desc: '3rd–5th position chorus climax lift & subtle double-stops' },
  6: { tier: 'Advanced-Intermediate', desc: 'Expressive turns, lyric ornaments & resonant double-stops' },
  7: { tier: 'Advanced', desc: 'High E-string cantabile, melodic fills & rich double-stops' },
  8: { tier: 'Early Virtuoso', desc: 'Brilliant 16th-note flourishes, high positions & double-stops' },
  9: { tier: 'Concert Virtuoso', desc: 'Recital cadenza runs, double stops & rolled triple stops' },
};

const PIANO_ACCOMP_LABELS: Record<number, { tier: string; desc: string }> = {
  1: { tier: 'Beginner Accomp.', desc: 'Steady bass roots & simple whole/half companion chords' },
  2: { tier: 'Elementary Accomp.', desc: 'Light chordal pulses supporting the solo violin' },
  3: { tier: 'Early Intermediate', desc: 'Flowing broken chords in supportive middle register' },
  4: { tier: 'Intermediate', desc: 'Idiomatic style patterns balanced underneath the violin' },
  5: { tier: 'Upper-Intermediate', desc: 'Lush collaborative voicings, arpeggios & harmonic motion' },
  6: { tier: 'Advanced-Intermediate', desc: 'Active chamber dialogue with expressive inner motion' },
  7: { tier: 'Advanced', desc: 'Rich concert accompaniment, countermelodic fills & wide bass' },
  8: { tier: 'Early Virtuoso', desc: 'Intricate 16th-note ripples & dense romantic/jazz voicings' },
  9: { tier: 'Concert Virtuoso', desc: 'Sonata-grade collaborative piano part with bravura sweep' },
};

interface StyleAtelierProps {
  builtinStyles: BuiltinStyle[];
  customStyles: CustomStyleDoc[];
  instrumentation: InstrumentationMode;
  selectedStyleId: string;
  henleGrade: number;
  violinGrade: number;
  maxHandSpan: number;
  chordSymbols: boolean;
  fingeringHints: boolean;
  onChangeInstrumentation: (mode: InstrumentationMode) => void;
  onSelectStyle: (styleId: string) => void;
  onChangeHenle: (grade: number) => void;
  onChangeViolinGrade: (grade: number) => void;
  onChangeHandSpan: (span: number) => void;
  onChangeChordSymbols: (show: boolean) => void;
  onChangeFingeringHints: (show: boolean) => void;
  onCreateCustomStyle: (draft: Omit<CustomStyleDoc, 'id' | 'ownerId' | 'createdAt'>) => Promise<void>;
  onDeleteCustomStyle: (styleId: string) => Promise<void>;
}

export const StyleAtelier: React.FC<StyleAtelierProps> = ({
  builtinStyles,
  customStyles,
  instrumentation,
  selectedStyleId,
  henleGrade,
  violinGrade,
  maxHandSpan,
  chordSymbols,
  fingeringHints,
  onChangeInstrumentation,
  onSelectStyle,
  onChangeHenle,
  onChangeViolinGrade,
  onChangeHandSpan,
  onChangeChordSymbols,
  onChangeFingeringHints,
  onCreateCustomStyle,
  onDeleteCustomStyle,
}) => {
  const [showCreator, setShowCreator] = useState(false);
  const [savingStyle, setSavingStyle] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [newBase, setNewBase] = useState<CustomStyleDoc['baseStyle']>('ghibli');
  const [newHarmony, setNewHarmony] = useState<CustomStyleDoc['harmonyColor']>('modal_quartal');
  const [newLh, setNewLh] = useState<CustomStyleDoc['lhPattern']>('sweeping_arpeggio');
  const [newOrn, setNewOrn] = useState(0.65);
  const [newTempoLabel, setNewTempoLabel] = useState('Andante con espressione');

  const isViolinPiano = instrumentation === 'violin_piano';
  const henleMeta = (isViolinPiano ? PIANO_ACCOMP_LABELS[henleGrade] : HENLE_LABELS[henleGrade]) || HENLE_LABELS[6];
  const violinMeta = VIOLIN_LABELS[violinGrade] || VIOLIN_LABELS[5];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSavingStyle(true);
    try {
      await onCreateCustomStyle({
        name: newName.trim(),
        subtitle: newSubtitle.trim() || `Custom arrangement built on ${newBase} idiom`,
        baseStyle: newBase,
        harmonyColor: newHarmony,
        lhPattern: newLh,
        ornamentation: newOrn,
        rubatoFeel: 0.7,
        tempoLabel: newTempoLabel.trim() || 'Moderato espressivo',
      });
      setNewName('');
      setNewSubtitle('');
      setShowCreator(false);
    } finally {
      setSavingStyle(false);
    }
  };

  return (
    <aside className="atelier-panel">
      {/* Instrumentation Mode: Solo Piano vs Violin & Piano Accompaniment */}
      <div className="atelier-section">
        <div className="section-label-row">
          <span className="eyebrow">
            <Music size={12} /> Instrumentation
          </span>
          {isViolinPiano && <span className="henle-badge">Chamber Duo</span>}
        </div>

        <div className="segmented-control instrumentation-switch" role="group" aria-label="Instrumentation">
          <button
            id="mode-piano"
            type="button"
            className={!isViolinPiano ? 'active' : ''}
            onClick={() => onChangeInstrumentation('piano')}
          >
            Solo Piano
          </button>
          <button
            id="mode-violin-piano"
            type="button"
            className={isViolinPiano ? 'active' : ''}
            onClick={() => onChangeInstrumentation('violin_piano')}
          >
            Violin &amp; Piano
          </button>
        </div>

        {isViolinPiano && (
          <p className="muted-caption">
            Solo violin carries the lead melody; piano plays an independent collaborative accompaniment.
          </p>
        )}
      </div>

      {/* Independent Difficulty Calibration */}
      <div className="atelier-section">
        {isViolinPiano ? (
          <div className="dual-level-group">
            <div className="level-block">
              <div className="section-label-row">
                <span className="eyebrow">
                  <Sliders size={12} /> Violin Level
                </span>
                <span className="henle-badge">Grade {violinGrade}</span>
              </div>

              <input
                id="slider-violin-grade"
                className="henle-slider"
                type="range"
                min={1}
                max={9}
                step={1}
                value={violinGrade}
                onChange={(e) => onChangeViolinGrade(Number(e.target.value))}
              />
              <div className="henle-ticks">
                <span>1</span>
                <span>3</span>
                <span>5</span>
                <span>7</span>
                <span>9</span>
              </div>
              <div className="henle-readout">
                <strong>{violinMeta.tier}</strong>
                <span>{violinMeta.desc}</span>
              </div>
            </div>

            <div className="level-block">
              <div className="section-label-row">
                <span className="eyebrow">
                  <Sliders size={12} /> Piano Accompaniment
                </span>
                <span className="henle-badge">Henle {henleGrade}</span>
              </div>

              <input
                id="slider-henle-grade"
                className="henle-slider"
                type="range"
                min={1}
                max={9}
                step={1}
                value={henleGrade}
                onChange={(e) => onChangeHenle(Number(e.target.value))}
              />
              <div className="henle-ticks">
                <span>1</span>
                <span>3</span>
                <span>5</span>
                <span>7</span>
                <span>9</span>
              </div>
              <div className="henle-readout">
                <strong>{henleMeta.tier}</strong>
                <span>{henleMeta.desc}</span>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="section-label-row">
              <span className="eyebrow">
                <Sliders size={12} /> Difficulty (Henle Scale)
              </span>
              <span className="henle-badge">Grade {henleGrade}</span>
            </div>

            <input
              id="slider-henle-grade"
              className="henle-slider"
              type="range"
              min={1}
              max={9}
              step={1}
              value={henleGrade}
              onChange={(e) => onChangeHenle(Number(e.target.value))}
            />
            <div className="henle-ticks">
              <span>1</span>
              <span>3</span>
              <span>5</span>
              <span>7</span>
              <span>9</span>
            </div>
            <div className="henle-readout">
              <strong>{henleMeta.tier}</strong>
              <span>{henleMeta.desc}</span>
            </div>
          </>
        )}
      </div>

      {/* Arrangement Style */}
      <div className="atelier-section">
        <div className="section-label-row">
          <span className="eyebrow">Arrangement Style</span>
          <button
            id="btn-new-custom-style"
            className="btn-link-accent"
            onClick={() => setShowCreator((v) => !v)}
          >
            <Plus size={13} /> Add Style
          </button>
        </div>

        {/* Built-in styles in exact priority order: Ghibli -> Chopin -> Jazz -> Mozart -> Pop */}
        <div className="style-list">
          {builtinStyles.map((st) => {
            const active = selectedStyleId === st.id;
            return (
              <button
                key={st.id}
                id={`style-${st.id}`}
                className={`style-card ${active ? 'selected' : ''}`}
                onClick={() => onSelectStyle(st.id)}
              >
                <div className="style-card-head">
                  <span className="style-swatch" style={{ backgroundColor: st.accentColor }} />
                  <span className="style-title">{st.name}</span>
                  <span className="style-ref">{st.composerRef}</span>
                </div>
                <p className="style-desc">{st.subtitle}</p>
              </button>
            );
          })}

          {customStyles.map((cs) => {
            const active = selectedStyleId === cs.id;
            return (
              <div key={cs.id} className={`style-card custom ${active ? 'selected' : ''}`}>
                <button className="style-card-select" onClick={() => onSelectStyle(cs.id)}>
                  <div className="style-card-head">
                    <Sparkles size={12} className="gold-icon" />
                    <span className="style-title">{cs.name}</span>
                    <span className="style-ref">Custom</span>
                  </div>
                  <p className="style-desc">{cs.subtitle}</p>
                </button>
                <button
                  className="btn-delete-style"
                  onClick={() => void onDeleteCustomStyle(cs.id)}
                  title="Delete custom style"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })}
        </div>

        {showCreator && (
          <form className="custom-style-form" onSubmit={handleCreate}>
            <div className="form-header">
              <span>New Custom Style</span>
              <button type="button" className="btn-icon-ghost" onClick={() => setShowCreator(false)}>
                <X size={14} />
              </button>
            </div>
            <input
              type="text"
              placeholder="Style name (e.g. Debussy Impressionist)"
              value={newName}
              maxLength={60}
              required
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              type="text"
              placeholder="Short description"
              value={newSubtitle}
              maxLength={120}
              onChange={(e) => setNewSubtitle(e.target.value)}
            />
            <div className="form-two-col">
              <label>
                <span>Base Idiom</span>
                <select value={newBase} onChange={(e) => setNewBase(e.target.value as CustomStyleDoc['baseStyle'])}>
                  <option value="ghibli">Studio Ghibli</option>
                  <option value="chopin">Chopin</option>
                  <option value="jazz">Jazz Solo</option>
                  <option value="mozart">Mozart</option>
                  <option value="pop">Pop Concert</option>
                </select>
              </label>
              <label>
                <span>Harmony Color</span>
                <select
                  value={newHarmony}
                  onChange={(e) => setNewHarmony(e.target.value as CustomStyleDoc['harmonyColor'])}
                >
                  <option value="modal_quartal">Quartal / add9</option>
                  <option value="romantic_chromatic">Romantic Chromatic</option>
                  <option value="jazz_extended">Jazz 9th / 13th</option>
                  <option value="classical_diatonic">Classical Diatonic</option>
                  <option value="pop_modern">Modern Pop</option>
                </select>
              </label>
            </div>
            <label>
              <span>Left-Hand Pattern</span>
              <select value={newLh} onChange={(e) => setNewLh(e.target.value as CustomStyleDoc['lhPattern'])}>
                <option value="sweeping_arpeggio">Sweeping Arpeggio</option>
                <option value="nocturne_wide">Wide Nocturne / Waltz</option>
                <option value="walking_shell">Jazz Walking / Shell</option>
                <option value="stride">Jazz Stride</option>
                <option value="alberti_classical">Classical Alberti Bass</option>
                <option value="rhythmic_ballad">Rhythmic Ballad / Octaves</option>
              </select>
            </label>
            <label>
              <span>Tempo Marking</span>
              <input
                type="text"
                value={newTempoLabel}
                maxLength={60}
                onChange={(e) => setNewTempoLabel(e.target.value)}
              />
            </label>
            <label>
              <span>Ornamentation ({Math.round(newOrn * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={newOrn}
                onChange={(e) => setNewOrn(Number(e.target.value))}
              />
            </label>
            <button type="submit" className="btn-gold-export full-width" disabled={savingStyle}>
              {savingStyle ? 'Saving…' : 'Save & Apply Style'}
            </button>
          </form>
        )}
      </div>

      {/* Pianist Ergonomics & Urtext Options */}
      <div className="atelier-section">
        <span className="eyebrow">{isViolinPiano ? 'Score & Ergonomics' : 'Pianist Ergonomics'}</span>

        <div className="ergo-row">
          <span className="ergo-label">Max Piano Hand Span</span>
          <div className="segmented-control">
            {[
              { span: 12, label: '8th' },
              { span: 14, label: '9th' },
              { span: 16, label: '10th' },
            ].map((opt) => (
              <button
                key={opt.span}
                className={maxHandSpan === opt.span ? 'active' : ''}
                onClick={() => onChangeHandSpan(opt.span)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <label className="toggle-row">
          <span>Chord Symbols Above Staff</span>
          <input
            id="toggle-chord-symbols"
            type="checkbox"
            checked={chordSymbols}
            onChange={(e) => onChangeChordSymbols(e.target.checked)}
          />
        </label>

        <label className="toggle-row">
          <span>{isViolinPiano ? 'Violin & Piano Fingering' : 'Piano Fingering Hints'}</span>
          <input
            id="toggle-fingering-hints"
            type="checkbox"
            checked={fingeringHints}
            onChange={(e) => onChangeFingeringHints(e.target.checked)}
          />
        </label>
        <p className="muted-caption">
          {isViolinPiano
            ? 'Chamber edition layout: solo violin treble staff above piano grand staff, optional violin (0–4) & piano (1–5) fingering.'
            : 'Clean concert edition layout: optical spacing, multi-voice grand staff, wide chords auto-rolled, optional ergonomic fingering.'}
        </p>
      </div>
    </aside>
  );
};
