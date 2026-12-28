import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PianoPlayer } from '../audio/pianoSynth';
import type { ArrangementData } from '../types';

declare global {
  interface Window {
    verovio?: {
      module?: {
        onRuntimeInitialized?: () => void;
      };
      toolkit?: new () => {
        setOptions: (opts: Record<string, unknown>) => void;
        loadData: (data: string) => boolean;
        getPageCount: () => number;
        renderToSVG: (page: number) => string;
        renderToTimemap?: (opts?: Record<string, unknown>) => unknown;
      };
    };
  }
}

interface VerovioTimemapEntry {
  qstamp?: number;
  tstamp?: number;
  measureOn?: string;
  on?: string[];
  restsOn?: string[];
}

interface MeasureGeometry {
  pageIdx: number;
  measureNumber: number;
  el: SVGGElement;
  pageMarginEl: SVGGElement;
  x0: number;
  x1: number;
  noteStartX: number;
  noteEndX: number;
  beatAnchors: Array<{ frac: number; x: number }>;
  staffTopY: number;
  staffBottomY: number;
}

interface PageOverlayNodes {
  pageMarginEl: SVGGElement;
  hoverRect: SVGRectElement;
  activeRect: SVGRectElement;
  playheadLine: SVGLineElement;
  playheadCap: SVGPolygonElement;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

let verovioScriptPromise: Promise<void> | null = null;
let verovioReady = false;

function isVerovioToolkitReady(): boolean {
  if (!window.verovio?.toolkit) return false;
  try {
    const tk = new window.verovio.toolkit();
    // Verify WASM exports are bound (prevents "getToolkitFunction is not a function" race)
    tk.getPageCount();
    return true;
  } catch {
    return false;
  }
}

function loadVerovioWasm(): Promise<void> {
  if (verovioReady || isVerovioToolkitReady()) {
    verovioReady = true;
    return Promise.resolve();
  }
  if (verovioScriptPromise) return verovioScriptPromise;

  verovioScriptPromise = new Promise((resolve, reject) => {
    const waitUntilReady = () => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        verovioReady = true;
        resolve();
      };

      if (isVerovioToolkitReady()) {
        finish();
        return;
      }

      if (window.verovio?.module) {
        const prev = window.verovio.module.onRuntimeInitialized;
        window.verovio.module.onRuntimeInitialized = () => {
          prev?.();
          if (isVerovioToolkitReady()) finish();
        };
      }

      let attempts = 0;
      const poll = () => {
        if (settled) return;
        if (isVerovioToolkitReady()) {
          finish();
          return;
        }
        attempts++;
        if (attempts > 150) {
          verovioScriptPromise = null;
          reject(new Error('Score engraving engine timed out while initializing.'));
          return;
        }
        window.setTimeout(poll, 100);
      };
      poll();
    };

    const existing = document.querySelector<HTMLScriptElement>('script[src*="verovio-toolkit-wasm.js"]');
    if (existing) {
      waitUntilReady();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://www.verovio.org/javascript/latest/verovio-toolkit-wasm.js';
    script.async = true;
    script.onload = waitUntilReady;
    script.onerror = () => {
      verovioScriptPromise = null;
      reject(new Error('Could not load score engraving renderer.'));
    };
    document.head.appendChild(script);
  });

  return verovioScriptPromise;
}

/**
 * Replace Verovio's Bravura SMuFL chord-accidental text spans with standard Unicode ♯ / ♭
 * so chord symbols always render crisply in every browser without requiring a local Bravura TTF.
 */
function sanitizeBrowserSvg(svg: string): string {
  return svg
    .replace(/<tspan[^>]*font-family="Bravura"[^>]*>[\uEA66\uE262]<\/tspan>/g, '<tspan font-size="330px">\u266F</tspan>')
    .replace(/<tspan[^>]*font-family="Bravura"[^>]*>[\uEA64\uE260]<\/tspan>/g, '<tspan font-size="330px">\u266D</tspan>')
    .replace(/<tspan[^>]*font-family="Bravura"[^>]*>[\uEA65\uE261]<\/tspan>/g, '')
    .replace(/<g([^>]*class="harm"[^>]*)>([\s\S]*?)<\/g>/g, (_m, attrs, inner) => {
      const scaled = inner.replace(/font-size="405px"/g, 'font-size="355px"');
      return `<g${attrs}>${scaled}</g>`;
    });
}

interface VerovioLayoutConfig {
  pageWidth: number;
  pageHeight: number;
  effectiveScale: number;
  pageMarginLeft: number;
  pageMarginRight: number;
  pageMarginTop: number;
  pageMarginBottom: number;
  spacingSystem: number;
  spacingStaff: number;
}

function computeVerovioLayout(containerWidth: number, baseScale: number, isChamber = false): VerovioLayoutConfig {
  if (containerWidth < 540) {
    // Phone portrait: narrow pageWidth (~960-1180) so 2 spacious measures fill 100% of screen width
    // Keep generous left margin (68) so the grand-staff curly brace and rehearsal marks never clip
    const pageWidth = Math.round(Math.max(920, Math.min(1180, containerWidth * 2.68)));
    return {
      pageWidth,
      pageHeight: 2450,
      effectiveScale: Math.max(32, Math.min(60, baseScale + (isChamber ? 3 : 6))),
      pageMarginLeft: isChamber ? 74 : 68,
      pageMarginRight: 28,
      pageMarginTop: 20,
      pageMarginBottom: 18,
      spacingSystem: isChamber ? 10 : 12,
      spacingStaff: isChamber ? 8 : 10,
    };
  }
  if (containerWidth < 680) {
    // Phone landscape / compact tablet: ~3 measures per system
    const pageWidth = Math.round(Math.max(1320, Math.min(1620, containerWidth * 2.35)));
    return {
      pageWidth,
      pageHeight: 2750,
      effectiveScale: Math.max(31, Math.min(58, baseScale + (isChamber ? -1 : 2))),
      pageMarginLeft: isChamber ? 66 : 60,
      pageMarginRight: 36,
      pageMarginTop: 26,
      pageMarginBottom: 22,
      spacingSystem: isChamber ? 10 : 12,
      spacingStaff: isChamber ? 8 : 10,
    };
  }
  // Desktop print-like A4 proportions
  return {
    pageWidth: 2100,
    pageHeight: 2970,
    effectiveScale: isChamber ? Math.max(30, baseScale - 4) : baseScale,
    pageMarginLeft: isChamber ? 56 : 50,
    pageMarginRight: 50,
    pageMarginTop: 40,
    pageMarginBottom: 40,
    spacingSystem: isChamber ? 11 : 14,
    spacingStaff: isChamber ? 9 : 11,
  };
}

interface ScoreViewerProps {
  arrangement: ArrangementData | null;
  musicXml: string;
  lilypondSource: string;
  isArranging: boolean;
  isExportingPdf: boolean;
  onDownloadPdf: () => void;
}

export const ScoreViewer: React.FC<ScoreViewerProps> = ({
  arrangement,
  musicXml,
  lilypondSource,
  isArranging,
  isExportingPdf,
  onDownloadPdf,
}) => {
  const playerRef = useRef<PianoPlayer | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sheetStackRef = useRef<HTMLDivElement | null>(null);
  const measureBoxesRef = useRef<MeasureGeometry[]>([]);
  const pageOverlaysRef = useRef<PageOverlayNodes[]>([]);
  const timemapRef = useRef<VerovioTimemapEntry[]>([]);
  const scoreSecRef = useRef<number>(0);
  const lastUiSyncMsRef = useRef<number>(0);
  const lastScrolledMeasureRef = useRef<number>(-1);
  const isPlayingRef = useRef<boolean>(false);

  const [svgs, setSvgs] = useState<string[]>([]);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderingScore, setRenderingScore] = useState(false);
  const [scale, setScale] = useState(42);
  const [layoutWidth, setLayoutWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [musicStandMode, setMusicStandMode] = useState(false);
  const [showLilypondCode, setShowLilypondCode] = useState(false);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeMeasure, setActiveMeasure] = useState(1);
  const [scoreSec, setScoreSec] = useState(0);
  const [elapsedDisplaySec, setElapsedDisplaySec] = useState(0);
  const [tempoScale, setTempoScale] = useState(1.0);
  const [muteRh, setMuteRh] = useState(false);
  const [muteLh, setMuteLh] = useState(false);
  const [muteViolin, setMuteViolin] = useState(false);

  useEffect(() => {
    playerRef.current = new PianoPlayer();
    return () => {
      playerRef.current?.stop();
    };
  }, []);

  // Measure live score canvas width so Verovio reflows cleanly for phone vs tablet vs desktop
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timer: number | null = null;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? 0;
      // Ignore hidden tabs (width 0)
      if (w < 120) return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setLayoutWidth((prev) => {
          const prevCfg = computeVerovioLayout(prev, 42);
          const nextCfg = computeVerovioLayout(w, 42);
          if (Math.abs(prevCfg.pageWidth - nextCfg.pageWidth) >= 30) {
            return Math.round(w);
          }
          return prev;
        });
      }, 150);
    });
    ro.observe(el);
    return () => {
      if (timer) window.clearTimeout(timer);
      ro.disconnect();
    };
  }, []);

  /** Hide all active playhead visuals across every page */
  const clearPlayheadVisual = useCallback(() => {
    for (const ov of pageOverlaysRef.current) {
      ov.activeRect.setAttribute('visibility', 'hidden');
      ov.playheadLine.setAttribute('visibility', 'hidden');
      ov.playheadCap.setAttribute('visibility', 'hidden');
    }
    lastScrolledMeasureRef.current = -1;
  }, []);

  /** Piecewise-linear lookup from measure-local beat fraction [0..1] to exact SVG x-coordinate */
  const interpolateMeasureX = (box: MeasureGeometry, beatFrac: number): number => {
    const clamped = Math.max(0, Math.min(1, beatFrac));
    const anchors = box.beatAnchors;
    if (anchors.length < 2) {
      return box.noteStartX + clamped * Math.max(60, box.noteEndX - box.noteStartX);
    }
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (clamped <= b.frac || i === anchors.length - 2) {
        const span = Math.max(1e-5, b.frac - a.frac);
        const t = Math.max(0, Math.min(1, (clamped - a.frac) / span));
        return a.x + t * (b.x - a.x);
      }
    }
    return box.noteEndX;
  };

  /** Inverse lookup from clicked SVG x-coordinate to measure-local beat fraction [0..1) */
  const invertMeasureXToFrac = (box: MeasureGeometry, svgX: number): number => {
    const anchors = box.beatAnchors;
    if (anchors.length < 2) {
      const span = Math.max(60, box.noteEndX - box.noteStartX);
      return svgX <= box.noteStartX ? 0 : Math.max(0, Math.min(0.999, (svgX - box.noteStartX) / span));
    }
    if (svgX <= anchors[0].x) return 0;
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (svgX <= b.x || i === anchors.length - 2) {
        const span = Math.max(1e-5, b.x - a.x);
        const t = Math.max(0, Math.min(1, (svgX - a.x) / span));
        return Math.max(0, Math.min(0.999, a.frac + t * (b.frac - a.frac)));
      }
    }
    return 0.999;
  };

  /** Directly position the SVG measure highlight & vertical gold playhead at 60fps without React re-renders */
  const updatePlayheadVisual = useCallback(
    (curScoreSec: number, visible: boolean, autoScroll = true) => {
      if (!visible || !arrangement || !measureBoxesRef.current.length) {
        clearPlayheadVisual();
        return;
      }
      const boxes = measureBoxesRef.current;
      const barDurSec = (arrangement.beatsPerBar * 60) / arrangement.tempoBpm;
      if (barDurSec <= 0) return;

      const rawIdx = Math.floor(curScoreSec / barDurSec);
      const mIdx = Math.max(0, Math.min(boxes.length - 1, rawIdx));
      const beatFrac = Math.max(0, Math.min(1, (curScoreSec - mIdx * barDurSec) / barDurSec));
      const box = boxes[mIdx];
      const x = interpolateMeasureX(box, beatFrac);

      pageOverlaysRef.current.forEach((ov, pIdx) => {
        if (pIdx === box.pageIdx) {
          ov.activeRect.setAttribute('x', String(box.x0));
          ov.activeRect.setAttribute('y', String(box.staffTopY));
          ov.activeRect.setAttribute('width', String(Math.max(10, box.x1 - box.x0)));
          ov.activeRect.setAttribute('height', String(Math.max(10, box.staffBottomY - box.staffTopY)));
          ov.activeRect.setAttribute('visibility', 'visible');

          const topY = box.staffTopY - 80;
          const botY = box.staffBottomY + 80;
          ov.playheadLine.setAttribute('x1', String(x));
          ov.playheadLine.setAttribute('y1', String(topY));
          ov.playheadLine.setAttribute('x2', String(x));
          ov.playheadLine.setAttribute('y2', String(botY));
          ov.playheadLine.setAttribute('visibility', 'visible');

          // Small sleek brass caret right above the playhead line
          const cap = `${x},${topY + 110} ${x - 85},${topY - 25} ${x + 85},${topY - 25}`;
          ov.playheadCap.setAttribute('points', cap);
          ov.playheadCap.setAttribute('visibility', 'visible');
        } else {
          ov.activeRect.setAttribute('visibility', 'hidden');
          ov.playheadLine.setAttribute('visibility', 'hidden');
          ov.playheadCap.setAttribute('visibility', 'hidden');
        }
      });

      // Gently auto-scroll into view when entering a measure outside the comfortable middle band
      if (autoScroll && lastScrolledMeasureRef.current !== box.measureNumber) {
        lastScrolledMeasureRef.current = box.measureNumber;
        const scroller = scrollContainerRef.current;
        if (scroller) {
          const sRect = scroller.getBoundingClientRect();
          const mRect = box.el.getBoundingClientRect();
          if (mRect.top < sRect.top + 36 || mRect.bottom > sRect.bottom - 36) {
            box.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
      }
    },
    [arrangement, clearPlayheadVisual]
  );

  /** Start (or seek & start) playback from an unscaled score timestamp in seconds */
  const startPlaybackFrom = useCallback(
    (offsetSec: number, overrideTempoScale?: number) => {
      if (!arrangement || !playerRef.current) return;
      const activeScale = overrideTempoScale ?? tempoScale;
      const clamped = Math.max(0, Math.min(Math.max(0, arrangement.totalDurationSec - 0.05), offsetSec));
      const barDurSec = (arrangement.beatsPerBar * 60) / arrangement.tempoBpm;
      const startMeasure = Math.max(1, Math.min(arrangement.measures.length, Math.floor(clamped / barDurSec) + 1));

      scoreSecRef.current = clamped;
      lastUiSyncMsRef.current = performance.now();
      setScoreSec(clamped);
      setActiveMeasure(startMeasure);
      setElapsedDisplaySec(clamped / activeScale);
      setIsPlaying(true);
      isPlayingRef.current = true;
      updatePlayheadVisual(clamped, true, false);

      playerRef.current.setHandMute(muteRh, muteLh, muteViolin);
      playerRef.current.setTempoScale(activeScale);
      playerRef.current.play(
        arrangement.playbackEvents,
        arrangement.totalDurationSec,
        (measure, curScoreSec, displaySec, playing) => {
          scoreSecRef.current = curScoreSec;
          isPlayingRef.current = playing;
          if (playing) {
            updatePlayheadVisual(curScoreSec, true, true);
            // Throttle React toolbar state updates (~12 Hz) while SVG playhead runs at full 60fps
            const now = performance.now();
            if (now - lastUiSyncMsRef.current >= 80) {
              lastUiSyncMsRef.current = now;
              setActiveMeasure(measure);
              setScoreSec(curScoreSec);
              setElapsedDisplaySec(displaySec);
            }
          } else {
            clearPlayheadVisual();
            setActiveMeasure(measure);
            setScoreSec(curScoreSec);
            setElapsedDisplaySec(displaySec);
            setIsPlaying(false);
          }
        },
        clamped
      );
    },
    [arrangement, tempoScale, muteRh, muteLh, muteViolin, updatePlayheadVisual, clearPlayheadVisual]
  );

  // Stop playback when arrangement / MusicXML changes
  useEffect(() => {
    playerRef.current?.pause();
    isPlayingRef.current = false;
    scoreSecRef.current = 0;
    setIsPlaying(false);
    setActiveMeasure(1);
    setScoreSec(0);
    setElapsedDisplaySec(0);
    clearPlayheadVisual();
  }, [musicXml, clearPlayheadVisual]);

  useEffect(() => {
    playerRef.current?.setHandMute(muteRh, muteLh, muteViolin);
  }, [muteRh, muteLh, muteViolin]);

  useEffect(() => {
    playerRef.current?.setTempoScale(tempoScale);
  }, [tempoScale]);

  // Render MusicXML to crisp vector SVG sheets with Verovio WASM
  useEffect(() => {
    if (!musicXml) {
      setSvgs([]);
      timemapRef.current = [];
      return;
    }
    let cancelled = false;
    setRenderingScore(true);
    setRenderError(null);

    const isChamber = musicXml.includes('<part id="P2">');
    const layout = computeVerovioLayout(layoutWidth, scale, isChamber);

    loadVerovioWasm()
      .then(() => {
        if (cancelled || !window.verovio?.toolkit) return;
        const tk = new window.verovio.toolkit();
        tk.setOptions({
          scale: layout.effectiveScale,
          pageWidth: layout.pageWidth,
          pageHeight: layout.pageHeight,
          pageMarginLeft: layout.pageMarginLeft,
          pageMarginRight: layout.pageMarginRight,
          pageMarginTop: layout.pageMarginTop,
          pageMarginBottom: layout.pageMarginBottom,
          adjustPageHeight: true,
          breaks: 'auto',
          footer: 'none',
          header: 'auto',
          font: 'Bravura',
          spacingSystem: layout.spacingSystem,
          spacingStaff: layout.spacingStaff,
          beamMaxSlope: 15,
          pedalStyle: 'line',
        });
        const ok = tk.loadData(musicXml);
        if (!ok) {
          setRenderError('Score preview could not parse notation; print PDF export remains available.');
          setSvgs([]);
          timemapRef.current = [];
          return;
        }
        const pageCount = tk.getPageCount();
        const pages: string[] = [];
        for (let p = 1; p <= pageCount; p++) {
          pages.push(sanitizeBrowserSvg(tk.renderToSVG(p)));
        }
        let parsedTimemap: VerovioTimemapEntry[] = [];
        if (typeof tk.renderToTimemap === 'function') {
          try {
            const rawTm = tk.renderToTimemap({ includeMeasures: true, includeRests: true });
            const arrTm = typeof rawTm === 'string' ? JSON.parse(rawTm) : rawTm;
            if (Array.isArray(arrTm)) parsedTimemap = arrTm as VerovioTimemapEntry[];
          } catch {
            parsedTimemap = [];
          }
        }
        if (!cancelled) {
          timemapRef.current = parsedTimemap;
          setSvgs(pages);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : 'Preview unavailable');
        }
      })
      .finally(() => {
        if (!cancelled) setRenderingScore(false);
      });

    return () => {
      cancelled = true;
    };
  }, [musicXml, scale, layoutWidth]);

  // Index measure geometry and attach SVG playhead & hover overlays whenever SVG pages mount
  useEffect(() => {
    const stack = sheetStackRef.current;
    if (!stack || !svgs.length || showLilypondCode) {
      measureBoxesRef.current = [];
      pageOverlaysRef.current = [];
      return;
    }

    const beatsPerBar = arrangement?.beatsPerBar || 4;
    const timemap = timemapRef.current;
    // Map each Verovio note/rest SVG element id -> its exact musical qstamp (quarter-note offset from bar 1 beat 1)
    const idToQstamp = new Map<string, number>();
    for (const entry of timemap) {
      if (typeof entry.qstamp !== 'number') continue;
      if (Array.isArray(entry.on)) {
        for (const id of entry.on) {
          if (!idToQstamp.has(id)) idToQstamp.set(id, entry.qstamp);
        }
      }
      if (Array.isArray(entry.restsOn)) {
        for (const id of entry.restsOn) {
          if (!idToQstamp.has(id)) idToQstamp.set(id, entry.qstamp);
        }
      }
    }

    const boxes: MeasureGeometry[] = [];
    const overlays: PageOverlayNodes[] = [];
    let globalMeasureNum = 1;

    const pageNodes = stack.querySelectorAll<HTMLElement>('.page-paper');
    pageNodes.forEach((pagePaper, pageIdx) => {
      const pageMarginEl = pagePaper.querySelector<SVGGElement>('g.page-margin');
      if (!pageMarginEl) return;

      // Remove stale overlay if re-indexing
      pageMarginEl.querySelectorAll('g.opus-playhead-layer, g.opus-highlight-underlay').forEach((n) => n.remove());

      // Underlay group (behind staff lines/notes) for soft warm measure highlights
      const underlay = document.createElementNS(SVG_NS, 'g');
      underlay.setAttribute('class', 'opus-highlight-underlay');
      const hoverRect = document.createElementNS(SVG_NS, 'rect');
      hoverRect.setAttribute('class', 'opus-hover-highlight');
      hoverRect.setAttribute('rx', '55');
      hoverRect.setAttribute('ry', '55');
      hoverRect.setAttribute('visibility', 'hidden');
      const activeRect = document.createElementNS(SVG_NS, 'rect');
      activeRect.setAttribute('class', 'opus-measure-highlight');
      activeRect.setAttribute('rx', '55');
      activeRect.setAttribute('ry', '55');
      activeRect.setAttribute('visibility', 'hidden');
      underlay.appendChild(hoverRect);
      underlay.appendChild(activeRect);
      pageMarginEl.insertBefore(underlay, pageMarginEl.firstChild);

      // Foreground overlay group (on top of staves) for crisp vertical playhead line + caret
      const overlay = document.createElementNS(SVG_NS, 'g');
      overlay.setAttribute('class', 'opus-playhead-layer');
      const playheadLine = document.createElementNS(SVG_NS, 'line');
      playheadLine.setAttribute('class', 'opus-playhead-line');
      playheadLine.setAttribute('visibility', 'hidden');
      const playheadCap = document.createElementNS(SVG_NS, 'polygon');
      playheadCap.setAttribute('class', 'opus-playhead-cap');
      playheadCap.setAttribute('visibility', 'hidden');
      overlay.appendChild(playheadLine);
      overlay.appendChild(playheadCap);
      pageMarginEl.appendChild(overlay);

      overlays.push({ pageMarginEl, hoverRect, activeRect, playheadLine, playheadCap });

      const measureEls = pageMarginEl.querySelectorAll<SVGGElement>('g.measure');
      measureEls.forEach((mEl) => {
        try {
          // Compute exact single-bar bounds strictly from horizontal staff-line <path> elements inside <g class="staff">.
          // Using mEl.getBBox() directly is bloated by cross-bar slurs, ties, hairpins, and tempo text extending into adjacent bars!
          let lineMinX = Infinity;
          let lineMaxX = -Infinity;
          let lineMinY = Infinity;
          let lineMaxY = -Infinity;

          const staffLines = mEl.querySelectorAll<SVGPathElement>(':scope > g.staff > path');
          staffLines.forEach((pEl) => {
            const d = pEl.getAttribute('d') || '';
            const match = d.match(/M\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+L\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/i);
            if (match) {
              const px0 = Number(match[1]);
              const py0 = Number(match[2]);
              const px1 = Number(match[3]);
              const py1 = Number(match[4]);
              if (Math.abs(py1 - py0) <= 5 && Math.abs(px1 - px0) >= 80) {
                lineMinX = Math.min(lineMinX, px0, px1);
                lineMaxX = Math.max(lineMaxX, px0, px1);
                lineMinY = Math.min(lineMinY, py0, py1);
                lineMaxY = Math.max(lineMaxY, py0, py1);
              }
            }
          });

          const mBox = mEl.getBBox();
          const x0 = Number.isFinite(lineMinX) ? lineMinX : mBox.x;
          const x1 = Number.isFinite(lineMaxX) && lineMaxX > x0 + 40 ? lineMaxX : mBox.x + mBox.width;
          const staffTopY = Number.isFinite(lineMinY) ? lineMinY : mBox.y;
          const staffBottomY = Number.isFinite(lineMaxY) ? lineMaxY : mBox.y + mBox.height;

          // Collect rendered note/rest positions strictly inside [x0, x1] and anchor them to Verovio's timemap qstamps
          const mStartQ = (globalMeasureNum - 1) * beatsPerBar;
          const fracXs = new Map<number, number[]>();
          let minNoteX = Infinity;

          mEl.querySelectorAll<SVGGElement>('g.note, g.rest, g.mRest').forEach((nEl) => {
            const nb = nEl.getBBox();
            if (nb.width <= 0) return;
            const cx = nb.x + Math.min(nb.width * 0.35, 90);
            if (cx < x0 - 20 || cx > x1 + 20) return;
            if (nb.x < minNoteX) minNoteX = nb.x;

            const q = nEl.id ? idToQstamp.get(nEl.id) : undefined;
            if (typeof q === 'number') {
              const frac = (q - mStartQ) / beatsPerBar;
              if (frac >= -0.005 && frac < 0.995) {
                const key = Math.round(Math.max(0, frac) * 1000) / 1000;
                const list = fracXs.get(key) || [];
                list.push(Math.max(x0 + 20, Math.min(x1 - 20, cx)));
                fracXs.set(key, list);
              }
            }
          });

          const noteStartX = Number.isFinite(minNoteX)
            ? Math.max(x0 + 30, Math.min(x1 - 80, minNoteX - 30))
            : Math.min(x1 - 80, x0 + 110);
          const noteEndX = Math.max(noteStartX + 60, x1 - 35);

          // Build strictly monotonic piecewise-linear (beatFrac -> x) anchor table for this measure
          const rawAnchors: Array<{ frac: number; x: number }> = [];
          const sortedFracs = Array.from(fracXs.keys()).sort((a, b) => a - b);
          for (const f of sortedFracs) {
            const xs = fracXs.get(f)!;
            xs.sort((a, b) => a - b);
            const medX = xs[Math.floor(xs.length / 2)];
            rawAnchors.push({ frac: f, x: medX });
          }

          const beatAnchors: Array<{ frac: number; x: number }> = [];
          if (rawAnchors.length > 0) {
            if (rawAnchors[0].frac > 0.01) {
              beatAnchors.push({ frac: 0, x: noteStartX });
            }
            for (const a of rawAnchors) {
              const prev = beatAnchors[beatAnchors.length - 1];
              if (!prev || (a.frac > prev.frac + 0.002 && a.x >= prev.x - 10)) {
                beatAnchors.push({ frac: a.frac, x: prev ? Math.max(prev.x, a.x) : a.x });
              }
            }
            const last = beatAnchors[beatAnchors.length - 1];
            beatAnchors.push({ frac: 1, x: Math.max(last ? last.x + 20 : noteEndX, noteEndX) });
          } else {
            beatAnchors.push({ frac: 0, x: noteStartX }, { frac: 1, x: noteEndX });
          }

          mEl.setAttribute('data-measure-number', String(globalMeasureNum));
          boxes.push({
            pageIdx,
            measureNumber: globalMeasureNum,
            el: mEl,
            pageMarginEl,
            x0,
            x1,
            noteStartX,
            noteEndX,
            beatAnchors,
            staffTopY: staffTopY - 220,
            staffBottomY: staffBottomY + 220,
          });
          globalMeasureNum++;
        } catch {
          // Ignore unmeasurable hidden elements
        }
      });
    });

    measureBoxesRef.current = boxes;
    pageOverlaysRef.current = overlays;

    // Restore visual playhead if paused mid-song or zoomed while playing
    if (scoreSecRef.current > 0 || isPlayingRef.current) {
      updatePlayheadVisual(scoreSecRef.current, true, false);
    }
  }, [svgs, showLilypondCode, arrangement?.beatsPerBar, updatePlayheadVisual]);

  /** Map a mouse event on a page to the clicked measure box and SVG point in page-margin coordinates */
  const hitTestScorePage = (pageIdx: number, e: React.MouseEvent<HTMLDivElement>) => {
    const ov = pageOverlaysRef.current[pageIdx];
    if (!ov) return null;
    const ctm = ov.pageMarginEl.getScreenCTM();
    if (!ctm) return null;
    const inv = ctm.inverse();
    const svgX = e.clientX * inv.a + e.clientY * inv.c + inv.e;
    const svgY = e.clientX * inv.b + e.clientY * inv.d + inv.f;

    const pageBoxes = measureBoxesRef.current.filter((b) => b.pageIdx === pageIdx);
    // Exact single-bar hit test (no horizontal overlap across barlines!)
    for (const box of pageBoxes) {
      if (
        svgX >= box.x0 &&
        svgX <= box.x1 &&
        svgY >= box.staffTopY - 360 &&
        svgY <= box.staffBottomY + 260
      ) {
        return { box, svgX, svgY };
      }
    }
    return null;
  };

  const handlePageMouseMove = (pageIdx: number, e: React.MouseEvent<HTMLDivElement>) => {
    const ov = pageOverlaysRef.current[pageIdx];
    if (!ov) return;
    const hit = hitTestScorePage(pageIdx, e);
    if (!hit) {
      ov.hoverRect.setAttribute('visibility', 'hidden');
      return;
    }
    const { box } = hit;
    ov.hoverRect.setAttribute('x', String(box.x0));
    ov.hoverRect.setAttribute('y', String(box.staffTopY));
    ov.hoverRect.setAttribute('width', String(Math.max(10, box.x1 - box.x0)));
    ov.hoverRect.setAttribute('height', String(Math.max(10, box.staffBottomY - box.staffTopY)));
    ov.hoverRect.setAttribute('visibility', 'visible');
  };

  const handlePageMouseLeave = (pageIdx: number) => {
    const ov = pageOverlaysRef.current[pageIdx];
    if (ov) ov.hoverRect.setAttribute('visibility', 'hidden');
  };

  const handlePageClick = (pageIdx: number, e: React.MouseEvent<HTMLDivElement>) => {
    if (!arrangement) return;
    const hit = hitTestScorePage(pageIdx, e);
    if (!hit) return;

    const { box, svgX } = hit;
    const beatsPerBar = arrangement.beatsPerBar || 4;
    const barDurSec = (beatsPerBar * 60) / arrangement.tempoBpm;
    const rawFrac = invertMeasureXToFrac(box, svgX);
    // Snap cleanly to the clicked beat inside the measure
    const beatIdx = Math.floor(rawFrac * beatsPerBar);
    const targetScoreSec = (box.measureNumber - 1 + beatIdx / beatsPerBar) * barDurSec;
    startPlaybackFrom(targetScoreSec);
  };

  const handleTimelineSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!arrangement) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const barDurSec = (arrangement.beatsPerBar * 60) / arrangement.tempoBpm;
    const beatDurSec = barDurSec / arrangement.beatsPerBar;
    const rawSec = frac * arrangement.totalDurationSec;
    const snappedSec = Math.floor(rawSec / beatDurSec) * beatDurSec;
    startPlaybackFrom(snappedSec);
  };

  const handleTogglePlay = () => {
    if (!arrangement || !playerRef.current) return;
    if (isPlaying) {
      playerRef.current.pause();
      isPlayingRef.current = false;
      setIsPlaying(false);
      // Keep playhead visibly frozen at paused position so user can resume from here
      updatePlayheadVisual(scoreSecRef.current, true, false);
      return;
    }
    const resumeFrom = scoreSecRef.current >= arrangement.totalDurationSec - 0.1 ? 0 : scoreSecRef.current;
    startPlaybackFrom(resumeFrom);
  };

  const handleStop = () => {
    playerRef.current?.stop();
    isPlayingRef.current = false;
    scoreSecRef.current = 0;
    setIsPlaying(false);
    setActiveMeasure(1);
    setScoreSec(0);
    setElapsedDisplaySec(0);
    clearPlayheadVisual();
  };

  const handleTempoSliderChange = (nextScale: number) => {
    setTempoScale(nextScale);
    if (isPlayingRef.current) {
      startPlaybackFrom(scoreSecRef.current, nextScale);
    } else {
      setElapsedDisplaySec(scoreSecRef.current / nextScale);
    }
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const totalScaled = arrangement ? arrangement.totalDurationSec / tempoScale : 0;
  const progressPct =
    arrangement && arrangement.totalDurationSec > 0
      ? Math.max(0, Math.min(100, (scoreSec / arrangement.totalDurationSec) * 100))
      : 0;

  return (
    <section className={`score-stage ${musicStandMode ? 'music-stand-fullscreen' : ''}`}>
      {/* Sticky Transport & Engraving Bar */}
      <div className={`score-toolbar ${mobileControlsOpen ? 'controls-expanded' : ''}`}>
        <div className="transport-group">
          <button
            id="btn-play-pause"
            className="btn-icon-primary"
            onClick={handleTogglePlay}
            disabled={!arrangement || isArranging}
            title={
              isPlaying
                ? 'Pause playback'
                : scoreSec > 0
                  ? 'Resume from current position'
                  : arrangement?.instrumentation === 'violin_piano'
                    ? 'Audition Violin & Piano arrangement'
                    : 'Audition arrangement on Concert Grand'
            }
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
            <span>{isPlaying ? 'Pause' : scoreSec > 0 ? 'Resume' : 'Listen'}</span>
          </button>

          <button
            id="btn-stop"
            className="btn-icon-ghost"
            onClick={handleStop}
            disabled={!isPlaying && scoreSec === 0}
            title="Stop and return to measure 1"
          >
            <Square size={14} />
          </button>

          <div className="transport-readout">
            <span className="mono-badge">m. {activeMeasure}/{arrangement?.measures.length || 0}</span>
            <span className="time-readout">
              {formatTime(elapsedDisplaySec)} / {formatTime(totalScaled)}
            </span>
          </div>
        </div>

        {/* Practice Controls: Tempo & Independent Parts/Hands (inline on desktop, toggleable drawer on mobile) */}
        <div className="practice-group">
          <label className="tempo-control" title="Practice playback speed">
            <span>{Math.round(tempoScale * 100)}%</span>
            <input
              type="range"
              min={0.6}
              max={1.25}
              step={0.05}
              value={tempoScale}
              onChange={(e) => handleTempoSliderChange(Number(e.target.value))}
            />
          </label>

          {arrangement?.instrumentation === 'violin_piano' && (
            <button
              id="btn-mute-violin"
              className={`hand-toggle ${muteViolin ? 'muted' : ''}`}
              onClick={() => setMuteViolin((v) => !v)}
              title="Toggle Violin audio (mute to play along on violin)"
            >
              {muteViolin ? <VolumeX size={13} /> : <Volume2 size={13} />}
              <span>Vln</span>
            </button>
          )}

          <button
            className={`hand-toggle ${muteRh ? 'muted' : ''}`}
            onClick={() => setMuteRh((v) => !v)}
            title="Toggle Piano Right Hand audio for single-hand practice"
          >
            {muteRh ? <VolumeX size={13} /> : <Volume2 size={13} />}
            <span>RH</span>
          </button>

          <button
            className={`hand-toggle ${muteLh ? 'muted' : ''}`}
            onClick={() => setMuteLh((v) => !v)}
            title="Toggle Piano Left Hand audio for single-hand practice"
          >
            {muteLh ? <VolumeX size={13} /> : <Volume2 size={13} />}
            <span>LH</span>
          </button>

          <div className="mobile-drawer-zoom">
            <button
              className="btn-icon-ghost"
              onClick={() => setScale((s) => Math.max(30, s - 4))}
              title="Zoom out score"
            >
              <ZoomOut size={15} />
            </button>
            <button
              className="btn-icon-ghost"
              onClick={() => setScale((s) => Math.min(58, s + 4))}
              title="Zoom in score"
            >
              <ZoomIn size={15} />
            </button>
            <button
              className={`btn-icon-ghost ${showLilypondCode ? 'active' : ''}`}
              onClick={() => setShowLilypondCode((v) => !v)}
              title="Inspect engraving source"
            >
              <FileText size={15} />
            </button>
          </div>
        </div>

        {/* Engraving Zoom, Music Stand & PDF Download */}
        <div className="export-group">
          <button
            className={`btn-icon-ghost mobile-controls-toggle ${mobileControlsOpen ? 'active' : ''}`}
            onClick={() => setMobileControlsOpen((v) => !v)}
            title="Practice tempo, hands & zoom controls"
            aria-expanded={mobileControlsOpen}
          >
            <SlidersHorizontal size={15} />
          </button>

          <div className="zoom-controls">
            <button
              className="btn-icon-ghost desktop-only-tool"
              onClick={() => setScale((s) => Math.max(30, s - 4))}
              title="Zoom out score"
            >
              <ZoomOut size={15} />
            </button>
            <button
              className="btn-icon-ghost desktop-only-tool"
              onClick={() => setScale((s) => Math.min(58, s + 4))}
              title="Zoom in score"
            >
              <ZoomIn size={15} />
            </button>
            <button
              className="btn-icon-ghost"
              onClick={() => setMusicStandMode((v) => !v)}
              title={musicStandMode ? 'Exit Music Stand view' : 'Full-screen Music Stand view'}
            >
              {musicStandMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button
              className={`btn-icon-ghost desktop-only-tool ${showLilypondCode ? 'active' : ''}`}
              onClick={() => setShowLilypondCode((v) => !v)}
              title="Inspect engraving source"
            >
              <FileText size={15} />
            </button>
          </div>

          <button
            id="btn-download-pdf"
            className="btn-gold-export"
            onClick={onDownloadPdf}
            disabled={!lilypondSource || isExportingPdf || isArranging}
          >
            <Download size={15} />
            <span className="label-desktop">{isExportingPdf ? 'Engraving PDF…' : 'Download Print PDF'}</span>
            <span className="label-mobile">{isExportingPdf ? 'PDF…' : 'PDF'}</span>
          </button>
        </div>
      </div>

      {/* Interactive Timeline Progress Scrubber */}
      {arrangement && (
        <div
          className="score-progress-bar"
          role="slider"
          aria-label="Playback progress — click anywhere to seek"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progressPct)}
          title="Click anywhere on this bar or directly on the sheet music to play from there"
          onClick={handleTimelineSeek}
        >
          <div className="score-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
      )}

      {/* Engraved Sheet Paper */}
      <div ref={scrollContainerRef} className="score-canvas-scroll">
        {isArranging || renderingScore ? (
          <div className="score-loading-state">
            <div className="engraving-spinner" />
            <p className="serif-title">Engraving Concert Score…</p>
            <p className="muted-caption">
              Balancing voice leading, hand spans, dynamic swells, and plate spacing.
            </p>
          </div>
        ) : showLilypondCode ? (
          <div className="lilypond-inspector">
            <div className="inspector-header">
              <span>Engraving Plate Source (LilyPond 2.24)</span>
              <button className="btn-subtle" onClick={() => setShowLilypondCode(false)}>
                Return to Sheet View
              </button>
            </div>
            <pre className="code-block">{lilypondSource}</pre>
          </div>
        ) : svgs.length > 0 ? (
          <div ref={sheetStackRef} className="sheet-pages-stack">
            <p className="score-seek-hint">
              Tip: Click any measure or beat directly on the sheet music to play from there.
            </p>
            {svgs.map((svg, idx) => (
              <article key={idx} className="engraved-page">
                <div
                  className="page-paper interactive-score-paper"
                  onMouseMove={(e) => handlePageMouseMove(idx, e)}
                  onMouseLeave={() => handlePageMouseLeave(idx)}
                  onClick={(e) => handlePageClick(idx, e)}
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
                <footer className="page-folio">
                  <span>
                    {arrangement?.title} — {arrangement?.styleName} (
                    {arrangement?.instrumentation === 'violin_piano'
                      ? `Violin Grade ${arrangement.violinGrade ?? 5} · Piano Henle ${arrangement.henleGrade}`
                      : `Henle Grade ${arrangement?.henleGrade}`}
                    )
                  </span>
                  <span>Page {idx + 1} of {svgs.length}</span>
                </footer>
              </article>
            ))}
          </div>
        ) : (
          <div className="score-loading-state">
            <p className="serif-title">{renderError || 'Select or upload a piece to engrave'}</p>
            {lilypondSource && (
              <button className="btn-gold-export" onClick={onDownloadPdf}>
                <Download size={15} /> Download Engraved PDF Directly
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
