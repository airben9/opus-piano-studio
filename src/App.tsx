import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  BookOpen,
  Edit3,
  Library,
  LogIn,
  LogOut,
  Music,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  OperationType,
  auth,
  db,
  getStandaloneUrl,
  handleFirestoreError,
  isEmbeddedPreview,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import { encodeAudioFileToWavBuffer } from './audio/mirEngine';
import { ImportModal } from './components/ImportModal';
import { LeadSheetEditor } from './components/LeadSheetEditor';
import { ScoreViewer } from './components/ScoreViewer';
import { StyleAtelier } from './components/StyleAtelier';
import type {
  ArrangementData,
  BillingGuardState,
  BuiltinStyle,
  CustomStyleDoc,
  InstrumentationMode,
  LeadSheet,
  ScoreDocument,
} from './types';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authNotice, setAuthNotice] = useState<{ message: string; showStandaloneLink?: boolean } | null>(null);

  // Catalog & persisted library
  const [builtinStyles, setBuiltinStyles] = useState<BuiltinStyle[]>([]);
  const [demos, setDemos] = useState<LeadSheet[]>([]);
  const [savedScores, setSavedScores] = useState<ScoreDocument[]>([]);
  const [customStyles, setCustomStyles] = useState<CustomStyleDoc[]>([]);
  const [billingGuard, setBillingGuard] = useState<BillingGuardState | null>(null);

  // Active working piece state
  const [activeScoreId, setActiveScoreId] = useState<string | null>(null);
  const [sourceType, setSourceType] = useState<'upload' | 'youtube' | 'spotify' | 'demo'>('demo');
  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [leadSheet, setLeadSheet] = useState<LeadSheet | null>(null);
  const [arrangement, setArrangement] = useState<ArrangementData | null>(null);
  const [musicXml, setMusicXml] = useState<string>('');
  const [lilypondSource, setLilypondSource] = useState<string>('');

  // Arrangement controls (default: Studio Ghibli #1 priority, Henle Grade 6 for advanced amateur pianist)
  const [instrumentation, setInstrumentation] = useState<InstrumentationMode>('piano');
  const [styleId, setStyleId] = useState<string>('ghibli');
  const [henleGrade, setHenleGrade] = useState<number>(6);
  const [violinGrade, setViolinGrade] = useState<number>(5);
  const [maxHandSpan, setMaxHandSpan] = useState<number>(14);
  const [pedalMarkings, setPedalMarkings] = useState<boolean>(false);
  const [chordSymbols, setChordSymbols] = useState<boolean>(true);
  const [fingeringHints, setFingeringHints] = useState<boolean>(false);

  // UI view & loading flags
  const [centerTab, setCenterTab] = useState<'score' | 'leadsheet'>('score');
  const [mobilePane, setMobilePane] = useState<'score' | 'style' | 'library' | 'leadsheet'>('score');
  const [importOpen, setImportOpen] = useState(false);
  const [isArranging, setIsArranging] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeStatus, setTranscribeStatus] = useState('');
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setStatusToast(msg);
    window.setTimeout(() => setStatusToast((cur) => (cur === msg ? null : cur)), 3600);
  };

  // Arrange a lead sheet on the backend
  const runArrange = useCallback(
    async (
      ls: LeadSheet,
      targetStyleId: string,
      grade: number,
      span: number,
      pedal: boolean,
      customStylesList: CustomStyleDoc[],
      showChords = true,
      showFingering = false,
      targetInstrumentation: InstrumentationMode = 'piano',
      targetViolinGrade = 5
    ) => {
      setIsArranging(true);
      setErrorBanner(null);
      try {
        const customObj = customStylesList.find((c) => c.id === targetStyleId) || null;
        const resp = await fetch('/api/arrange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            leadSheet: ls,
            styleId: targetStyleId,
            henleGrade: grade,
            violinGrade: targetViolinGrade,
            instrumentation: targetInstrumentation,
            maxHandSpan: span,
            pedalMarkings: pedal,
            chordSymbols: showChords,
            fingeringHints: showFingering,
            customStyle: customObj,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || 'Could not arrange score.');
        }
        setArrangement(data.arrangement);
        setMusicXml(data.musicXml);
        setLilypondSource(data.lilypondSource);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Arrangement failed.');
      } finally {
        setIsArranging(false);
      }
    },
    []
  );

  // Load built-in styles, demo sketches, and billing guard status on mount
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch('/api/catalog').then((r) => r.json()),
      fetch('/api/billing-guard').then((r) => r.json()).catch(() => null),
    ])
      .then(([catalog, guard]) => {
        if (cancelled) return;
        setBuiltinStyles(catalog.styles || []);
        const demoList: LeadSheet[] = catalog.demos || [];
        setDemos(demoList);
        if (guard) setBillingGuard(guard);
        if (demoList.length > 0) {
          const initialDemo = demoList[0];
          setLeadSheet(initialDemo);
          setSourceType('demo');
          void runArrange(initialDemo, 'ghibli', 6, 14, false, [], true, false, 'piano', 5);
        }
      })
      .catch((err) => {
        if (!cancelled) setErrorBanner(err instanceof Error ? err.message : 'Failed to load studio catalog.');
      });
    return () => {
      cancelled = true;
    };
  }, [runArrange]);

  // Firebase Auth & scoped Firestore realtime listeners
  useEffect(() => {
    let unsubScores: (() => void) | null = null;
    let unsubStyles: (() => void) | null = null;
    let unsubGuard: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubScores?.();
      unsubStyles?.();
      unsubGuard?.();
      unsubScores = null;
      unsubStyles = null;
      unsubGuard = null;

      setUser(currentUser);
      if (!currentUser) {
        setSavedScores([]);
        setCustomStyles([]);
        return;
      }

      setAuthNotice(null);

      // Personal scores library (filtered by ownerId == user.uid matching firestore.rules)
      const scoresQ = query(collection(db, 'scores'), where('ownerId', '==', currentUser.uid));
      unsubScores = onSnapshot(
        scoresQ,
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<ScoreDocument, 'id'>) }))
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
          setSavedScores(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'scores');
          } catch (e) {
            setErrorBanner(e instanceof Error ? e.message : 'Permission error loading library.');
          }
        }
      );

      // Personal custom styles
      const stylesQ = query(collection(db, 'customStyles'), where('ownerId', '==', currentUser.uid));
      unsubStyles = onSnapshot(
        stylesQ,
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CustomStyleDoc, 'id'>) }));
          setCustomStyles(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'customStyles');
          } catch (e) {
            setErrorBanner(e instanceof Error ? e.message : 'Permission error loading styles.');
          }
        }
      );

      // Live billing guard status doc
      unsubGuard = onSnapshot(
        doc(db, 'systemState', 'billingGuard'),
        (snap) => {
          if (snap.exists()) {
            setBillingGuard(snap.data() as BillingGuardState);
          }
        },
        () => {
          // Non-fatal if doc not yet initialized
        }
      );
    });

    return () => {
      unsubAuth();
      unsubScores?.();
      unsubStyles?.();
      unsubGuard?.();
    };
  }, []);

  // Re-arrange automatically whenever instrumentation/style/difficulty/ergonomics change on an active lead sheet
  const handleChangeInstrumentation = (mode: InstrumentationMode) => {
    setInstrumentation(mode);
    if (leadSheet) {
      void runArrange(leadSheet, styleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, fingeringHints, mode, violinGrade);
    }
  };

  const handleSelectStyle = (newStyleId: string) => {
    setStyleId(newStyleId);
    if (leadSheet) {
      void runArrange(leadSheet, newStyleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, fingeringHints, instrumentation, violinGrade);
    }
  };

  const handleChangeHenle = (grade: number) => {
    setHenleGrade(grade);
    if (leadSheet) {
      void runArrange(leadSheet, styleId, grade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, fingeringHints, instrumentation, violinGrade);
    }
  };

  const handleChangeViolinGrade = (vGrade: number) => {
    setViolinGrade(vGrade);
    if (leadSheet) {
      void runArrange(leadSheet, styleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, fingeringHints, instrumentation, vGrade);
    }
  };

  const handleChangeHandSpan = (span: number) => {
    setMaxHandSpan(span);
    if (leadSheet) {
      void runArrange(leadSheet, styleId, henleGrade, span, pedalMarkings, customStyles, chordSymbols, fingeringHints, instrumentation, violinGrade);
    }
  };

  const handleChangeChordSymbols = (show: boolean) => {
    setChordSymbols(show);
    if (leadSheet) {
      void runArrange(leadSheet, styleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, show, fingeringHints, instrumentation, violinGrade);
    }
  };

  const handleChangeFingeringHints = (show: boolean) => {
    setFingeringHints(show);
    if (leadSheet) {
      void runArrange(leadSheet, styleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, show, instrumentation, violinGrade);
    }
  };

  const ensureSignedIn = async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    if (isEmbeddedPreview()) {
      setAuthNotice({
        message: 'Google Sign-In requires a standalone browser window.',
        showStandaloneLink: true,
      });
      return null;
    }
    const res = await signInWithGoogle();
    if (res.errorMessage) {
      setAuthNotice({ message: res.errorMessage, showStandaloneLink: res.needsStandaloneTab });
      return null;
    }
    return res.user;
  };

  // Save current score to Firestore
  const handleSaveScore = async () => {
    if (!leadSheet || !arrangement || !musicXml || !lilypondSource) return;
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;

    setIsSaving(true);
    setErrorBanner(null);
    const now = new Date().toISOString();
    const displayStyleName =
      arrangement.instrumentation === 'violin_piano'
        ? `${arrangement.styleName} · Vln G${arrangement.violinGrade ?? violinGrade} & Pno`
        : arrangement.styleName;
    const rawLeadSheetJson = JSON.stringify(leadSheet);
    const rawArrangementJson = JSON.stringify(arrangement);
    const needsCompactStorage =
      rawArrangementJson.length > 290000 ||
      musicXml.length > 290000 ||
      lilypondSource.length > 190000;

    const storedArrangementJson = needsCompactStorage
      ? JSON.stringify({
          title: arrangement.title,
          artist: arrangement.artist,
          styleId: arrangement.styleId,
          styleName: arrangement.styleName,
          instrumentation: arrangement.instrumentation || instrumentation,
          henleGrade: arrangement.henleGrade,
          violinGrade: arrangement.violinGrade ?? violinGrade,
          chordSymbols: arrangement.chordSymbols !== false,
          fingeringHints: Boolean(arrangement.fingeringHints),
          compactReconstruct: true,
        })
      : rawArrangementJson;

    const payload: Omit<ScoreDocument, 'id'> = {
      ownerId: currentUser.uid,
      title: leadSheet.title.slice(0, 180),
      artist: (leadSheet.artist || '').slice(0, 140),
      sourceType,
      sourceUrl: sourceUrl.slice(0, 500),
      styleId,
      styleName: displayStyleName.slice(0, 80),
      henleGrade,
      maxHandSpan,
      pedalMarkings,
      keySignature: leadSheet.keySignature,
      tempoBpm: leadSheet.tempoBpm,
      timeSignature: leadSheet.timeSignature,
      measureCount: Math.min(256, leadSheet.measures.length),
      leadSheetJson: rawLeadSheetJson,
      arrangementJson: storedArrangementJson,
      musicXml: needsCompactStorage ? '__REARRANGE__' : musicXml,
      lilypondSource: needsCompactStorage ? '__REARRANGE__' : lilypondSource,
      createdAt: now,
      updatedAt: now,
    };

    try {
      if (activeScoreId) {
        const existing = savedScores.find((s) => s.id === activeScoreId);
        await setDoc(doc(db, 'scores', activeScoreId), {
          ...payload,
          createdAt: existing?.createdAt || now,
        });
        showToast('Score updated in your repertoire.');
      } else {
        const ref = await addDoc(collection(db, 'scores'), payload);
        setActiveScoreId(ref.id);
        showToast('Saved to your personal repertoire.');
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, activeScoreId ? `scores/${activeScoreId}` : 'scores');
      } catch (e) {
        setErrorBanner(e instanceof Error ? e.message : 'Could not save score.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadSavedScore = (sc: ScoreDocument) => {
    try {
      const ls = JSON.parse(sc.leadSheetJson) as LeadSheet;
      const arr = JSON.parse(sc.arrangementJson) as ArrangementData & { compactReconstruct?: boolean };
      const nextInstr: InstrumentationMode = arr.instrumentation === 'violin_piano' ? 'violin_piano' : 'piano';
      const nextVlnGrade = typeof arr.violinGrade === 'number' ? arr.violinGrade : violinGrade;
      const nextHandSpan = sc.maxHandSpan || 14;
      const nextPedal = Boolean(sc.pedalMarkings);
      const nextChords = arr.chordSymbols !== false;
      const nextFingering = Boolean(arr.fingeringHints);

      setActiveScoreId(sc.id);
      setSourceType(sc.sourceType);
      setSourceUrl(sc.sourceUrl || '');
      setLeadSheet(ls);
      setInstrumentation(nextInstr);
      setStyleId(sc.styleId);
      setHenleGrade(sc.henleGrade);
      setViolinGrade(nextVlnGrade);
      setMaxHandSpan(nextHandSpan);
      setPedalMarkings(nextPedal);
      setChordSymbols(nextChords);
      setFingeringHints(nextFingering);
      setCenterTab('score');
      setMobilePane('score');

      if (sc.musicXml === '__REARRANGE__' || arr.compactReconstruct) {
        void runArrange(
          ls,
          sc.styleId,
          sc.henleGrade,
          nextHandSpan,
          nextPedal,
          customStyles,
          nextChords,
          nextFingering,
          nextInstr,
          nextVlnGrade
        );
      } else {
        setArrangement(arr);
        setMusicXml(sc.musicXml);
        setLilypondSource(sc.lilypondSource);
      }
    } catch {
      setErrorBanner('Could not parse saved score data.');
    }
  };

  const handleDeleteScore = async (scoreId: string) => {
    try {
      await deleteDoc(doc(db, 'scores', scoreId));
      if (activeScoreId === scoreId) {
        setActiveScoreId(null);
      }
      showToast('Score removed from repertoire.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `scores/${scoreId}`);
      } catch (e) {
        setErrorBanner(e instanceof Error ? e.message : 'Delete failed.');
      }
    }
  };

  const handleCreateCustomStyle = async (draft: Omit<CustomStyleDoc, 'id' | 'ownerId' | 'createdAt'>) => {
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;
    try {
      const docData = {
        ...draft,
        ownerId: currentUser.uid,
        createdAt: new Date().toISOString(),
      };
      const ref = await addDoc(collection(db, 'customStyles'), docData);
      const created: CustomStyleDoc = { id: ref.id, ...docData };
      const nextList = [...customStyles, created];
      setStyleId(ref.id);
      showToast(`Custom style "${draft.name}" added.`);
      if (leadSheet) {
        void runArrange(leadSheet, ref.id, henleGrade, maxHandSpan, pedalMarkings, nextList, chordSymbols, fingeringHints, instrumentation, violinGrade);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'customStyles');
      } catch (e) {
        setErrorBanner(e instanceof Error ? e.message : 'Could not save custom style.');
      }
    }
  };

  const handleDeleteCustomStyle = async (targetId: string) => {
    try {
      await deleteDoc(doc(db, 'customStyles', targetId));
      if (styleId === targetId) {
        handleSelectStyle('ghibli');
      }
      showToast('Custom style removed.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `customStyles/${targetId}`);
      } catch (e) {
        setErrorBanner(e instanceof Error ? e.message : 'Could not delete style.');
      }
    }
  };

  const handleUploadAudio = async (file: File, title: string, artist: string) => {
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;

    setIsTranscribing(true);
    setImportError(null);
    setTranscribeStatus('Decoding audio at studio fidelity…');

    try {
      const cleanTitle = (title || file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')).trim() || 'Untitled Piece';
      const cleanArtist = (artist || 'Original Recording').trim();
      const { wavBuffer, durationSec } = await encodeAudioFileToWavBuffer(file, 360);

      setTranscribeStatus(
        durationSec > 120
          ? 'Separating vocals & instruments, tracking full-song melody & chords (~1–3 min)…'
          : 'Separating vocals & instruments, tracking melody, beats & chords (15–45s)…'
      );
      const idToken = await currentUser.getIdToken();
      const customObj = customStyles.find((c) => c.id === styleId) || null;
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${idToken}`,
        'X-Opus-Title': encodeURIComponent(cleanTitle.slice(0, 140)),
        'X-Opus-Artist': encodeURIComponent(cleanArtist.slice(0, 120)),
        'X-Opus-Instrumentation': instrumentation,
        'X-Opus-Style-Id': styleId,
        'X-Opus-Henle': String(henleGrade),
        'X-Opus-Violin-Grade': String(violinGrade),
        'X-Opus-Span': String(maxHandSpan),
        'X-Opus-Pedal': String(pedalMarkings),
        'X-Opus-Chords': String(chordSymbols),
        'X-Opus-Fingering': String(fingeringHints),
        'X-Opus-Max-Bars': '220',
      };
      if (customObj) {
        const bytes = new TextEncoder().encode(JSON.stringify(customObj));
        let bin = '';
        bytes.forEach((b) => { bin += String.fromCharCode(b); });
        headers['X-Opus-Custom-Style'] = btoa(bin);
      }

      const resp = await fetch('/api/transcribe-neural', {
        method: 'POST',
        headers,
        body: wavBuffer,
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Audio transcription failed.');
      }

      const extracted = data.leadSheet as LeadSheet;
      setActiveScoreId(null);
      setSourceType('upload');
      setSourceUrl('');
      setLeadSheet(extracted);
      setArrangement(data.arrangement);
      setMusicXml(data.musicXml);
      setLilypondSource(data.lilypondSource);
      setImportOpen(false);
      setCenterTab('score');
      setMobilePane('score');
      showToast(`Transcribed "${extracted.title}" (${extracted.keySignature}, ${extracted.tempoBpm} BPM).`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Audio transcription failed.');
    } finally {
      setIsTranscribing(false);
      setTranscribeStatus('');
    }
  };

  const handleDownloadPdf = async () => {
    if (!musicXml || !arrangement) return;
    setIsExportingPdf(true);
    setErrorBanner(null);
    try {
      const levelSuffix =
        arrangement.instrumentation === 'violin_piano'
          ? `ViolinG${arrangement.violinGrade ?? violinGrade}_PianoH${arrangement.henleGrade}`
          : `Henle${arrangement.henleGrade}`;
      const resp = await fetch('/api/engrave-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          musicXml,
          title: `${arrangement.title}_${arrangement.styleName}_${levelSuffix}`,
        }),
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || 'PDF engraving failed.');
      }
      const blob = await resp.blob();
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `${arrangement.title.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${arrangement.styleId}_${levelSuffix}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(dlUrl);
      showToast('Print-ready concert PDF downloaded.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleResumeBillingGuard = async () => {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/billing-guard/resume', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Resume failed');
      setBillingGuard(data);
      showToast('Monthly budget guard resumed.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not resume.');
    }
  };

  return (
    <div className="studio-shell">
      {/* Top Conservatory Masthead */}
      <header className="studio-header">
        <div className="brand-mark">
          <div className="brand-emblem" aria-hidden="true">
            <Music size={18} />
          </div>
          <div>
            <h1 className="brand-title">Opus Piano Studio</h1>
            <span className="brand-sub">Concert Arrangement &amp; Engraving Atelier</span>
          </div>
        </div>

        <nav className="center-switcher" aria-label="Workspace view">
          <button
            className={centerTab === 'score' ? 'active' : ''}
            onClick={() => {
              setCenterTab('score');
              setMobilePane('score');
            }}
          >
            <BookOpen size={14} /> Concert Score
          </button>
          <button
            className={centerTab === 'leadsheet' ? 'active' : ''}
            onClick={() => {
              setCenterTab('leadsheet');
              setMobilePane('leadsheet');
            }}
            disabled={!leadSheet}
          >
            <Edit3 size={14} /> Lead Sheet ({leadSheet?.measures.length || 0} bars)
          </button>
        </nav>

        <div className="header-actions">
          <button
            id="btn-open-import"
            className="btn-primary-dark"
            onClick={() => {
              setImportError(null);
              setImportOpen(true);
            }}
          >
            <Plus size={15} />
            <span className="label-desktop">Import Song</span>
            <span className="label-mobile">Import</span>
          </button>

          <button
            id="btn-save-score"
            className="btn-subtle"
            onClick={() => void handleSaveScore()}
            disabled={!arrangement || isSaving}
            title="Save arrangement to your repertoire"
          >
            <Save size={14} />
            <span className="label-desktop">{isSaving ? 'Saving…' : activeScoreId ? 'Update' : 'Save'}</span>
          </button>

          {user ? (
            <div className="user-pill">
              <span className="user-name">{user.displayName || user.email}</span>
              <button className="btn-icon-ghost" onClick={() => void signOutUser()} title="Sign out">
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <button
              id="btn-google-signin"
              className="btn-subtle"
              onClick={() => void ensureSignedIn()}
              title="Sign in with Google"
            >
              <LogIn size={14} />
              <span className="label-desktop">Sign in with Google</span>
              <span className="label-mobile">Sign in</span>
            </button>
          )}
        </div>
      </header>

      {/* Budget Cap Warning / Pause Banner */}
      {billingGuard && (billingGuard.paused || billingGuard.warning) && (
        <div className={`alert-banner ${billingGuard.paused ? 'error' : 'warning'}`} role="alert">
          <AlertTriangle size={16} />
          <span>{billingGuard.message}</span>
          {billingGuard.paused && user && (
            <button className="btn-subtle" onClick={() => void handleResumeBillingGuard()}>
              Resume Processing
            </button>
          )}
        </div>
      )}

      {authNotice && (
        <div className="alert-banner warning" role="alert">
          <span>{authNotice.message}</span>
          {authNotice.showStandaloneLink && (
            <a
              className="btn-subtle"
              href={getStandaloneUrl()}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open in Browser to Sign In
            </a>
          )}
        </div>
      )}

      {errorBanner && (
        <div className="alert-banner error" role="alert">
          <span>{errorBanner}</span>
          <button className="btn-icon-ghost" onClick={() => setErrorBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Three-Pane Atelier Workspace (desktop) / Full-Viewport Single-Pane Tabs (mobile) */}
      <main className={`studio-workspace mobile-pane-${mobilePane}`}>
        {/* Left Pane: Repertoire Library & Quick Sketches */}
        <aside className="repertoire-sidebar">
          <div className="sidebar-block">
            <span className="eyebrow">Your Repertoire</span>
            {!user ? (
              <div className="empty-library">
                <p>Sign in with Google to transcribe your own audio files and build your permanent piano repertoire.</p>
                <button className="btn-subtle full-width" onClick={() => void ensureSignedIn()}>
                  <LogIn size={13} /> Sign in with Google
                </button>
              </div>
            ) : savedScores.length === 0 ? (
              <p className="muted-caption">No saved arrangements yet. Import a song or click Save to keep your scores here.</p>
            ) : (
              <ul className="repertoire-list">
                {savedScores.map((sc) => (
                  <li key={sc.id} className={activeScoreId === sc.id ? 'active' : ''}>
                    <button className="rep-item-btn" onClick={() => handleLoadSavedScore(sc)}>
                      <strong>{sc.title}</strong>
                      <span>
                        {sc.styleName} · Henle {sc.henleGrade}
                      </span>
                      <small>
                        {sc.keySignature} · {sc.tempoBpm} BPM
                      </small>
                    </button>
                    <button
                      className="btn-delete-rep"
                      onClick={() => void handleDeleteScore(sc.id)}
                      title="Remove score"
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="sidebar-block">
            <span className="eyebrow">Studio Sketches</span>
            <ul className="repertoire-list">
              {demos.map((d) => (
                <li key={d.id || d.title} className={!activeScoreId && leadSheet?.title === d.title ? 'active' : ''}>
                  <button
                    className="rep-item-btn"
                    onClick={() => {
                      setActiveScoreId(null);
                      setSourceType('demo');
                      setSourceUrl('');
                      setLeadSheet(d);
                      setCenterTab('score');
                      setMobilePane('score');
                      void runArrange(d, styleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, fingeringHints, instrumentation, violinGrade);
                    }}
                  >
                    <strong>{d.title}</strong>
                    <span>{d.artist}</span>
                    <small>
                      {d.keySignature} · {d.timeSignature}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        {/* Center Pane: Concert Score Engraving OR Editable Lead Sheet */}
        <div className="center-stage">
          {centerTab === 'score' || !leadSheet ? (
            <ScoreViewer
              arrangement={arrangement}
              musicXml={musicXml}
              lilypondSource={lilypondSource}
              isArranging={isArranging}
              isExportingPdf={isExportingPdf}
              onDownloadPdf={() => void handleDownloadPdf()}
            />
          ) : (
            <LeadSheetEditor
              leadSheet={leadSheet}
              isArranging={isArranging}
              onUpdateLeadSheet={(updated) => {
                setLeadSheet(updated);
                void runArrange(updated, styleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, fingeringHints, instrumentation, violinGrade);
              }}
            />
          )}
        </div>

        {/* Right Pane: Style Atelier, Instrumentation & Difficulty Levels */}
        <StyleAtelier
          builtinStyles={builtinStyles}
          customStyles={customStyles}
          instrumentation={instrumentation}
          selectedStyleId={styleId}
          henleGrade={henleGrade}
          violinGrade={violinGrade}
          maxHandSpan={maxHandSpan}
          chordSymbols={chordSymbols}
          fingeringHints={fingeringHints}
          onChangeInstrumentation={handleChangeInstrumentation}
          onSelectStyle={handleSelectStyle}
          onChangeHenle={handleChangeHenle}
          onChangeViolinGrade={handleChangeViolinGrade}
          onChangeHandSpan={handleChangeHandSpan}
          onChangeChordSymbols={handleChangeChordSymbols}
          onChangeFingeringHints={handleChangeFingeringHints}
          onCreateCustomStyle={handleCreateCustomStyle}
          onDeleteCustomStyle={handleDeleteCustomStyle}
        />
      </main>

      {/* Mobile & Compact-Tablet Bottom Navigation Bar */}
      <nav className="mobile-bottom-nav" aria-label="Mobile workspace navigation">
        <button
          id="mobile-tab-score"
          className={mobilePane === 'score' ? 'active' : ''}
          onClick={() => {
            setCenterTab('score');
            setMobilePane('score');
          }}
        >
          <BookOpen size={18} />
          <span>Score</span>
        </button>

        <button
          id="mobile-tab-style"
          className={mobilePane === 'style' ? 'active' : ''}
          onClick={() => setMobilePane('style')}
        >
          <span className="mobile-tab-icon-wrap">
            <SlidersHorizontal size={18} />
            <em className="mobile-tab-badge">
              {instrumentation === 'violin_piano' ? `V${violinGrade}·P${henleGrade}` : `H${henleGrade}`}
            </em>
          </span>
          <span>Style</span>
        </button>

        <button
          id="mobile-tab-library"
          className={mobilePane === 'library' ? 'active' : ''}
          onClick={() => setMobilePane('library')}
        >
          <Library size={18} />
          <span>Library</span>
        </button>

        <button
          id="mobile-tab-leadsheet"
          className={mobilePane === 'leadsheet' ? 'active' : ''}
          onClick={() => {
            setCenterTab('leadsheet');
            setMobilePane('leadsheet');
          }}
          disabled={!leadSheet}
        >
          <Edit3 size={18} />
          <span>Chords</span>
        </button>
      </nav>

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        demos={demos}
        isTranscribing={isTranscribing}
        transcribeStatus={transcribeStatus}
        errorMessage={importError}
        onUploadAudio={handleUploadAudio}
        onSelectDemo={(demo) => {
          setActiveScoreId(null);
          setSourceType('demo');
          setSourceUrl('');
          setLeadSheet(demo);
          setCenterTab('score');
          setMobilePane('score');
          void runArrange(demo, styleId, henleGrade, maxHandSpan, pedalMarkings, customStyles, chordSymbols, fingeringHints, instrumentation, violinGrade);
        }}
      />

      {statusToast && (
        <div className="toast-pill" role="status">
          {statusToast}
        </div>
      )}
    </div>
  );
}
