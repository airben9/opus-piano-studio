import compression from 'compression';
import express from 'express';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { OAuth2Client } from 'google-auth-library';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUILTIN_STYLES,
  arrangeLeadSheet,
  generateLilypond,
  generateMusicXml,
  getDemoLeadSheets,
  renderConcertPdf,
} from './lib/musicEngine.js';
import { transcribeWavNeural } from './lib/neuralMir.js';

const oidcClient = new OAuth2Client();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
);

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const OWNER_EMAIL = (process.env.OWNER_EMAIL || '').toLowerCase();
const BUDGET_CURRENCY = 'HKD';
const BUDGET_AMOUNT_DEFAULT = 780;

// Initialize Firebase Admin SDK with named Firestore Enterprise database
let adminApp = getApps()[0];
if (!adminApp) {
  try {
    adminApp = initializeApp({
      credential: applicationDefault(),
      projectId: firebaseConfig.projectId,
    });
  } catch {
    adminApp = initializeApp({ projectId: firebaseConfig.projectId });
  }
}

const adminAuth = getAuth(adminApp);
const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.use(compression());
app.use(express.json({ limit: '6mb' }));

/** Verify Firebase ID Token via Admin SDK */
async function verifyBearerToken(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;
  try {
    return await adminAuth.verifyIdToken(idToken);
  } catch {
    return null;
  }
}

/** Read current monthly budget guard status from Firestore */
async function getBillingGuardState() {
  const fallback = {
    paused: false,
    warning: false,
    costAmount: 0,
    budgetAmount: BUDGET_AMOUNT_DEFAULT,
    currency: BUDGET_CURRENCY,
    percentUsed: 0,
    message: 'Monthly spending guard active (780 HKD ≈ $100 USD cap).',
    updatedAt: new Date().toISOString(),
  };
  try {
    const snap = await adminDb.collection('systemState').doc('billingGuard').get();
    if (!snap.exists) {
      await adminDb.collection('systemState').doc('billingGuard').set(fallback, { merge: true }).catch(() => {});
      return fallback;
    }
    return { ...fallback, ...snap.data() };
  } catch {
    return fallback;
  }
}

async function ensureNotBudgetPaused(res) {
  const guard = await getBillingGuardState();
  if (guard.paused) {
    res.status(503).json({
      error: guard.message || 'Processing paused because the monthly $100 USD budget threshold was reached.',
      billingPaused: true,
      guard,
    });
    return false;
  }
  return true;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'opus-piano-studio' });
});

app.get('/api/catalog', (_req, res) => {
  res.json({
    styles: BUILTIN_STYLES,
    demos: getDemoLeadSheets(),
  });
});

app.get('/api/billing-guard', async (_req, res) => {
  const guard = await getBillingGuardState();
  res.json(guard);
});

/**
 * Pub/Sub Push Webhook for Google Cloud Billing Budget alerts.
 * Verifies Google-signed OIDC Bearer JWT from Pub/Sub push service account (fails closed).
 */
app.post('/api/webhooks/budget', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Pub/Sub OIDC token.' });
      return;
    }
    const jwt = authHeader.slice(7).trim();
    const expectedSa = (
      process.env.PUBSUB_PUSH_SA ||
      `${firebaseConfig.projectNumber}-compute@developer.gserviceaccount.com`
    ).toLowerCase();
    const ticket = await oidcClient.verifyIdToken({ idToken: jwt });
    const claims = ticket.getPayload();
    if (!claims || claims.email_verified !== true || (claims.email || '').toLowerCase() !== expectedSa) {
      res.status(403).json({ error: 'Unauthorized Pub/Sub push identity.' });
      return;
    }

    const msgData = req.body?.message?.data;
    if (!msgData) {
      res.status(400).json({ error: 'Missing Pub/Sub message.data' });
      return;
    }

    const decoded = JSON.parse(Buffer.from(msgData, 'base64').toString('utf8'));
    const costAmount = Number(decoded.costAmount || 0);
    const budgetAmount = Number(decoded.budgetAmount || BUDGET_AMOUNT_DEFAULT);
    const currency = String(decoded.currencyCode || BUDGET_CURRENCY);
    const alertThreshold = Number(decoded.alertThresholdExceeded || 0);
    const forecastThreshold = Number(decoded.forecastThresholdExceeded || 0);
    const percentUsed = budgetAmount > 0 ? Math.round((costAmount / budgetAmount) * 1000) / 10 : 0;

    const shouldPause = costAmount >= budgetAmount || alertThreshold >= 1.0;
    const isWarning = shouldPause || alertThreshold >= 0.5 || forecastThreshold >= 1.0 || percentUsed >= 50;

    let message = `Monthly spend: ${costAmount.toFixed(2)} / ${budgetAmount.toFixed(0)} ${currency} (${percentUsed}%).`;
    if (shouldPause) {
      message = `Monthly budget limit reached (${costAmount.toFixed(2)} / ${budgetAmount.toFixed(0)} ${currency}). New arrangements and PDF engravings are automatically paused.`;
    } else if (forecastThreshold >= 1.0) {
      message = `Forecasted monthly spend may exceed ${budgetAmount.toFixed(0)} ${currency} (~$100 USD). Current spend: ${costAmount.toFixed(2)} ${currency}.`;
    }

    await adminDb.collection('systemState').doc('billingGuard').set(
      {
        paused: shouldPause,
        warning: isWarning,
        costAmount,
        budgetAmount,
        currency,
        percentUsed,
        message,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    res.status(200).json({ ok: true, paused: shouldPause, percentUsed });
  } catch (err) {
    console.error('Budget webhook error:', err);
    res.status(403).json({ error: 'Invalid or unauthorized budget alert request.' });
  }
});

/** Owner-only route to resume processing after reviewing a budget pause */
app.post('/api/billing-guard/resume', async (req, res) => {
  const user = await verifyBearerToken(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!OWNER_EMAIL || user.email_verified !== true || (user.email || '').toLowerCase() !== OWNER_EMAIL) {
    res.status(403).json({ error: 'Only the verified studio owner may resume billing guard.' });
    return;
  }
  await adminDb.collection('systemState').doc('billingGuard').set(
    {
      paused: false,
      warning: false,
      message: 'Processing manually resumed by owner.',
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );
  const guard = await getBillingGuardState();
  res.json(guard);
});

/** Resolve Spotify or YouTube track metadata via official oEmbed endpoints */
app.post('/api/resolve-link', async (req, res) => {
  try {
    const user = await verifyBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in with Google to import tracks from links.' });
      return;
    }
    if (!(await ensureNotBudgetPaused(res))) return;

    const { sourceType, sourceUrl } = req.body || {};
    const url = String(sourceUrl || '').trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      res.status(400).json({ error: 'Please enter a valid YouTube or Spotify URL.' });
      return;
    }

    const endpoint =
      sourceType === 'spotify'
        ? `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`
        : `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;

    const resp = await fetch(endpoint, { headers: { 'User-Agent': 'OpusPianoStudio/1.0' } });
    if (!resp.ok) {
      res.status(422).json({ error: 'Could not read track metadata from that link. Please check the URL or upload an MP3 directly.' });
      return;
    }
    const data = await resp.json();
    let title = String(data.title || 'Untitled Track');
    let artist = String(data.author_name || '');
    const m = title.match(/^(.*?)\s*-\s*song(?:\s+and\s+lyrics)?\s+by\s+(.*)$/i);
    if (m) {
      title = m[1].trim();
      artist = m[2].trim();
    }

    res.json({
      title: title.slice(0, 140),
      artist: (artist || 'Original Recording').slice(0, 120),
      thumbnail: data.thumbnail_url || '',
      note:
        sourceType === 'spotify'
          ? 'Track metadata resolved from Spotify! Because Spotify streams are DRM-protected, drop your MP3/WAV file below to transcribe the exact audio with title & artist pre-filled.'
          : 'Track metadata resolved from YouTube! Drop your MP3/WAV audio file below to run full-fidelity harmonic & melody transcription with title & artist pre-filled.',
    });
  } catch (err) {
    res.status(422).json({ error: err.message || 'Could not resolve link metadata.' });
  }
});

/** Stage 2 + 3: Arrange Lead Sheet into chosen Style + Henle Grade -> MusicXML + LilyPond */
app.post('/api/arrange', async (req, res) => {
  try {
    if (!(await ensureNotBudgetPaused(res))) return;

    const {
      leadSheet,
      styleId,
      instrumentation,
      henleGrade,
      violinGrade,
      maxHandSpan,
      pedalMarkings,
      chordSymbols,
      fingeringHints,
      customStyle,
    } = req.body || {};
    if (!leadSheet || !Array.isArray(leadSheet.measures) || leadSheet.measures.length === 0) {
      res.status(400).json({ error: 'A valid lead sheet with measures is required.' });
      return;
    }

    const arrangement = arrangeLeadSheet(leadSheet, {
      styleId: String(styleId || 'ghibli'),
      instrumentation: instrumentation === 'violin_piano' ? 'violin_piano' : 'piano',
      henleGrade: Math.max(1, Math.min(9, Number(henleGrade || 6))),
      violinGrade: Math.max(1, Math.min(9, Number(violinGrade || 5))),
      maxHandSpan: Math.max(10, Math.min(16, Number(maxHandSpan || 14))),
      pedalMarkings: Boolean(pedalMarkings),
      chordSymbols: chordSymbols !== false,
      fingeringHints: Boolean(fingeringHints),
      customStyle: customStyle || null,
    });
    const musicXml = generateMusicXml(arrangement);
    const lilypondSource = generateLilypond(arrangement);

    res.json({ arrangement, musicXml, lilypondSource });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Arrangement failed.' });
  }
});

/** Stage 1 + 2 + 3: Full Neural Transcription (MDX-Net + FCPE + Basic Pitch) -> Arrangement + MusicXML */
app.post(
  '/api/transcribe-neural',
  express.raw({ type: 'application/octet-stream', limit: '30mb' }),
  async (req, res) => {
    try {
      const user = await verifyBearerToken(req);
      if (!user) {
        res.status(401).json({ error: 'Please sign in with Google to transcribe audio files.' });
        return;
      }
      if (!(await ensureNotBudgetPaused(res))) return;

      if (!Buffer.isBuffer(req.body) || req.body.length < 44) {
        res.status(400).json({ error: 'Valid WAV audio data is required for transcription.' });
        return;
      }

      const safeDecode = (val, fallback = '') => {
        if (!val) return fallback;
        try {
          return decodeURIComponent(String(val));
        } catch {
          return String(val);
        }
      };

      const title = safeDecode(req.headers['x-opus-title'] || req.query.title, 'Untitled Piece').slice(0, 140);
      const artist = safeDecode(req.headers['x-opus-artist'] || req.query.artist, 'Original Recording').slice(0, 120);
      const styleId = String(req.headers['x-opus-style-id'] || req.query.styleId || 'ghibli');
      const instrumentation = String(req.headers['x-opus-instrumentation'] || req.query.instrumentation || 'piano') === 'violin_piano'
        ? 'violin_piano'
        : 'piano';
      const henleGrade = Math.max(1, Math.min(9, Number(req.headers['x-opus-henle'] || req.query.henleGrade || 6)));
      const violinGrade = Math.max(1, Math.min(9, Number(req.headers['x-opus-violin-grade'] || req.query.violinGrade || 5)));
      const maxHandSpan = Math.max(10, Math.min(16, Number(req.headers['x-opus-span'] || req.query.maxHandSpan || 14)));
      const pedalMarkings = String(req.headers['x-opus-pedal'] ?? req.query.pedalMarkings ?? 'false') === 'true';
      const chordSymbols = String(req.headers['x-opus-chords'] ?? req.query.chordSymbols ?? 'true') !== 'false';
      const fingeringHints = String(req.headers['x-opus-fingering'] ?? req.query.fingeringHints ?? 'false') === 'true';
      const maxBars = Math.max(8, Math.min(240, Number(req.headers['x-opus-max-bars'] || req.query.maxBars || 220)));

      let customStyle = null;
      const customHeader = req.headers['x-opus-custom-style'];
      if (typeof customHeader === 'string' && customHeader.length > 0 && customHeader.length < 4000) {
        try {
          customStyle = JSON.parse(Buffer.from(customHeader, 'base64').toString('utf8'));
        } catch {
          customStyle = null;
        }
      }

      const { leadSheet, diagnostics } = await transcribeWavNeural(req.body, {
        title,
        artist,
        maxBars,
      });

      const arrangement = arrangeLeadSheet(leadSheet, {
        styleId,
        instrumentation,
        henleGrade,
        violinGrade,
        maxHandSpan,
        pedalMarkings,
        chordSymbols,
        fingeringHints,
        customStyle,
      });
      const musicXml = generateMusicXml(arrangement);
      const lilypondSource = generateLilypond(arrangement);

      res.json({ leadSheet, arrangement, musicXml, lilypondSource, diagnostics });
    } catch (err) {
      console.error('Neural transcription error:', err);
      res.status(500).json({ error: err.message || 'Neural audio transcription failed.' });
    }
  }
);

/** Stage 3: Engrave crisp multi-page A4 Vector PDF with Verovio Bravura SMuFL engine */
app.post('/api/engrave-pdf', async (req, res) => {
  try {
    if (!(await ensureNotBudgetPaused(res))) return;

    const { musicXml, title } = req.body || {};
    if (!musicXml || typeof musicXml !== 'string' || musicXml.length > 2500000) {
      res.status(400).json({ error: 'Valid MusicXML score data is required for PDF engraving.' });
      return;
    }

    const pdfBuf = await renderConcertPdf(musicXml, String(title || 'Opus Piano Score'));
    const safeName =
      String(title || 'opus-piano-score')
        .replace(/[^a-zA-Z0-9 _-]+/g, '')
        .trim()
        .replace(/\s+/g, '_') || 'opus-piano-score';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    console.error('PDF engraving error:', err);
    res.status(500).json({ error: err.message || 'PDF engraving failed.' });
  }
});

// Serve built PWA frontend from ./dist
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { maxAge: '1h' }));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const httpServer = app.listen(PORT, HOST, () => {
  console.log(`Opus Piano Studio listening on http://localhost:${PORT}`);
});
// Allow up to 10 minutes for full-song (up to 6:00) CPU neural transcription
httpServer.requestTimeout = 600_000;
httpServer.headersTimeout = 610_000;
