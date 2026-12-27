import React, { useState } from 'react';
import { Plus, Sliders, Sparkles, Trash2, X } from 'lucide-react';
import type { BuiltinStyle, CustomStyleDoc } from '../types';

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

interface StyleAtelierProps {
  builtinStyles: BuiltinStyle[];
  customStyles: CustomStyleDoc[];
  selectedStyleId: string;
  henleGrade: number;
  maxHandSpan: number;
  pedalMarkings: boolean;
  chordSymbols: boolean;
  fingeringHints: boolean;
  onSelectStyle: (styleId: string) => void;
  onChangeHenle: (grade: number) => void;
  onChangeHandSpan: (span: number) => void;
  onChangePedal: (pedal: boolean) => void;
  onChangeChordSymbols: (show: boolean) => void;
  onChangeFingeringHints: (show: boolean) => void;
  onCreateCustomStyle: (draft: Omit<CustomStyleDoc, 'id' | 'ownerId' | 'createdAt'>) => Promise<void>;
  onDeleteCustomStyle: (styleId: string) => Promise<void>;
}

export const StyleAtelier: React.FC<StyleAtelierProps> = ({
  builtinStyles,
  customStyles,
  selectedStyleId,
  henleGrade,
  maxHandSpan,
  pedalMarkings,
  chordSymbols,
  fingeringHints,
  onSelectStyle,
  onChangeHenle,
  onChangeHandSpan,
  onChangePedal,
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

  const henleMeta = HENLE_LABELS[henleGrade] || HENLE_LABELS[6];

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

      {/* Henle Verlag 1-9 Difficulty Calibration */}
      <div className="atelier-section">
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
      </div>

      {/* Pianist Ergonomics & Urtext Options */}
      <div className="atelier-section">
        <span className="eyebrow">Pianist Ergonomics</span>

        <div className="ergo-row">
          <span className="ergo-label">Max Unrolled Hand Span</span>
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
          <span>Piano Fingering Hints</span>
          <input
            id="toggle-fingering-hints"
            type="checkbox"
            checked={fingeringHints}
            onChange={(e) => onChangeFingeringHints(e.target.checked)}
          />
        </label>

        <label className="toggle-row">
          <span>Sustain Pedal Markings</span>
          <input
            type="checkbox"
            checked={pedalMarkings}
            onChange={(e) => onChangePedal(e.target.checked)}
          />
        </label>
        <p className="muted-caption">
          Clean concert edition layout: optical spacing, multi-voice grand staff, wide chords auto-rolled, optional ergonomic fingering.
        </p>
      </div>
    </aside>
  );
};
