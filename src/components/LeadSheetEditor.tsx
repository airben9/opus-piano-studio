import React, { useState } from 'react';
import { Check, Edit3, RefreshCw } from 'lucide-react';
import type { LeadSheet } from '../types';

const COMMON_KEYS = [
  'C major', 'G major', 'D major', 'A major', 'E major', 'F major',
  'Bb major', 'Eb major', 'Ab major', 'Db major',
  'A minor', 'E minor', 'B minor', 'F# minor', 'D minor', 'G minor', 'C minor', 'F minor',
];

interface LeadSheetEditorProps {
  leadSheet: LeadSheet;
  onUpdateLeadSheet: (updated: LeadSheet) => void;
  isArranging: boolean;
}

export const LeadSheetEditor: React.FC<LeadSheetEditorProps> = ({
  leadSheet,
  onUpdateLeadSheet,
  isArranging,
}) => {
  const [draft, setDraft] = useState<LeadSheet>(leadSheet);
  const [dirty, setDirty] = useState(false);

  React.useEffect(() => {
    setDraft(leadSheet);
    setDirty(false);
  }, [leadSheet]);

  const handleChordChange = (barIdx: number, chordIdx: number, newSymbol: string) => {
    const nextMeasures = draft.measures.map((m, i) => {
      if (i !== barIdx) return m;
      const nextChords = m.chords.map((c, ci) =>
        ci === chordIdx ? { ...c, symbol: newSymbol } : c
      );
      return { ...m, chords: nextChords };
    });
    setDraft({ ...draft, measures: nextMeasures });
    setDirty(true);
  };

  const handleSectionChange = (barIdx: number, newSec: string) => {
    const nextMeasures = draft.measures.map((m, i) =>
      i === barIdx ? { ...m, section: newSec } : m
    );
    setDraft({ ...draft, measures: nextMeasures });
    setDirty(true);
  };

  const handleApply = () => {
    onUpdateLeadSheet(draft);
    setDirty(false);
  };

  return (
    <div className="leadsheet-panel">
      <div className="leadsheet-header">
        <div>
          <h3 className="panel-heading">
            <Edit3 size={15} /> Extracted Lead Sheet &amp; Harmony Map
          </h3>
          <p className="muted-caption">
            Refine any detected chord symbol, key signature, or tempo before re-engraving the arrangement.
          </p>
        </div>

        <button
          id="btn-apply-leadsheet"
          className={dirty ? 'btn-gold-export' : 'btn-subtle'}
          onClick={handleApply}
          disabled={!dirty || isArranging}
        >
          {isArranging ? <RefreshCw size={14} className="spin" /> : <Check size={14} />}
          <span>{dirty ? 'Apply & Re-Arrange' : 'Synced with Score'}</span>
        </button>
      </div>

      <div className="leadsheet-meta-row">
        <label className="field-compact">
          <span>Title</span>
          <input
            type="text"
            value={draft.title}
            maxLength={140}
            onChange={(e) => {
              setDraft({ ...draft, title: e.target.value });
              setDirty(true);
            }}
          />
        </label>

        <label className="field-compact">
          <span>Key Signature</span>
          <select
            value={draft.keySignature}
            onChange={(e) => {
              setDraft({ ...draft, keySignature: e.target.value });
              setDirty(true);
            }}
          >
            {COMMON_KEYS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>

        <label className="field-compact">
          <span>Tempo (BPM)</span>
          <input
            type="number"
            min={44}
            max={200}
            value={draft.tempoBpm}
            onChange={(e) => {
              setDraft({ ...draft, tempoBpm: Math.max(44, Math.min(200, Number(e.target.value) || 96)) });
              setDirty(true);
            }}
          />
        </label>

        <div className="field-compact">
          <span>Meter</span>
          <div className="static-pill">{draft.timeSignature}</div>
        </div>
      </div>

      <div className="measures-grid">
        {draft.measures.map((m, idx) => (
          <div key={m.number} className="measure-card">
            <div className="measure-card-top">
              <span className="measure-num">m.{m.number}</span>
              <input
                className="section-tag-input"
                value={m.section}
                maxLength={24}
                onChange={(e) => handleSectionChange(idx, e.target.value)}
                aria-label={`Section for measure ${m.number}`}
              />
            </div>

            <div className="measure-chords-row">
              {m.chords.map((ch, ci) => (
                <input
                  key={ci}
                  className="chord-input"
                  value={ch.symbol}
                  maxLength={14}
                  onChange={(e) => handleChordChange(idx, ci, e.target.value)}
                  aria-label={`Chord ${ci + 1} in measure ${m.number}`}
                />
              ))}
            </div>

            <div className="energy-bar-track" title={`Dynamic energy: ${Math.round(m.energy * 100)}%`}>
              <div className="energy-bar-fill" style={{ width: `${Math.round(m.energy * 100)}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
