# Opus Piano Studio

**Opus Piano Studio** is a cloud-hosted Progressive Web App (PWA) that transcribes uploaded or recorded songs into publication-grade concert piano arrangements across multiple classical and modern styles, with Henle-calibrated difficulty scaling, interactive sheet music playback, and print-ready A4 vector PDF export.

## Features

- **Neural Audio-to-Lead-Sheet Transcription (`lib/neuralMir.js`):**
  - Vocal / instrument separation (`Kim_Vocal_2` ONNX MDX-Net), neural pitch tracking (`FCPE`), onset/note tracking (`Basic Pitch` ONNX), beat tracking, and bass-weighted HMM chord recognition.
  - Supports **MP3, WAV, M4A, FLAC, OGG** uploads as well as in-browser **Record Audio** (lossless stereo desktop browser tab capture for YouTube Music / Spotify tabs, or raw music microphone capture).
- **Multi-Style Concert Piano Arranger (`lib/musicEngine.js`):**
  - 5 built-in arrangement idioms — **Studio Ghibli**, **Chopin**, **Jazz Solo**, **Mozart**, and **Pop Concert** — plus user-defined custom styles.
  - **Henle Grades 1–9** difficulty calibration with ergonomic hand-span limits.
  - Optional **Chord Symbols**, adult-hand **Piano Fingering Hints** (multi-candidate chord + legato Viterbi DP), and **Sustain Pedal Markings**.
- **Interactive Sheet Music & Print Engraving (`src/components/ScoreViewer.tsx`):**
  - Live Verovio WASM engraving with mobile-adaptive reflow on phones and full A4 vector PDF export (`POST /api/engrave-pdf`).
  - Built-in piano audition with independent RH/LH hand mute, practice tempo slider, 60fps SVG playhead cursor, and tap-any-measure seek/playback.
- **Repertoire & Lead Sheet Editor (`src/components/LeadSheetEditor.tsx`):**
  - Editable chord symbols, key signature, tempo, and rehearsal sections.
  - Optional Google Sign-In + Firestore personal repertoire storage and monthly budget-guard webhook support.

## Local Development

```bash
npm install
npm run build
PORT=8080 node server.js
```

For Vite hot-reload during frontend development:

```bash
npm run dev
```

### Environment Variables

- `PORT` — HTTP port (defaults to `8080`).
- `OWNER_EMAIL` — Email address authorized to resume the optional monthly billing guard via `/api/billing-guard/resume`.
- Neural vocal separation (`Kim_Vocal_2.onnx`) and pitch tracking (`fcpe.onnx`) models are downloaded on demand and cached at runtime; `models/basic_pitch.onnx` is bundled in the repository.

## Project Structure

- `server.js` — Express server, transcription & arrangement APIs, PDF engraving endpoint, and budget-guard webhook.
- `lib/neuralMir.js` — Stage 1 neural audio separation, pitch/beat tracking, and chord extraction.
- `lib/musicEngine.js` — Stage 2 & 3 piano arranger, adult-hand fingering DP, beaming, MusicXML/LilyPond generator, and PDF engraving.
- `src/` — React + TypeScript + Vite PWA frontend (`ScoreViewer`, `StyleAtelier`, `LeadSheetEditor`, `ImportModal`, `audioRecorder`, `pianoSynth`).
- `firestore.rules` — Firestore security rules for per-user repertoire and custom styles.
