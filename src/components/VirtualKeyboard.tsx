import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

interface VirtualKeyboardProps {
  activeNotes: number[];
  extendedRange: boolean;
  splitKey?: number;
  splitEnabled?: boolean;
  skinMode?: boolean;
  forceMobileMode?: boolean;
  oneHandChord?: boolean;
  onToggleOneHandChord?: () => void;
  onNoteOn: (note: number, velocity: number) => void;
  onNoteOff: (note: number) => void;
}

const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const BLACK_OFFSET_FACTOR: Record<number, number> = {
  1: -0.08,
  3: 0.08,
  6: -0.1,
  8: 0.0,
  10: 0.1,
};

const KEY_HINT_BY_MIDI: Record<number, string> = {
  36: "Z",
  38: "X",
  40: "C",
  41: "V",
  43: "B",
  45: "N",
  47: "M",
  60: "Q",
  62: "W",
  64: "E",
  65: "R",
  67: "T",
  69: "Y",
  71: "U",
  72: "I",
  74: "O",
  76: "P",
};

const COMPUTER_KEY_MAP: Record<string, number> = {
  z: 36,
  s: 37,
  x: 38,
  d: 39,
  c: 40,
  v: 41,
  g: 42,
  b: 43,
  h: 44,
  n: 45,
  j: 46,
  m: 47,
  q: 60,
  "2": 61,
  w: 62,
  "3": 63,
  e: 64,
  r: 65,
  "5": 66,
  t: 67,
  "6": 68,
  y: 69,
  "7": 70,
  u: 71,
  i: 72,
  "9": 73,
  o: 74,
  "0": 75,
  p: 76,
};

function noteLabel(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

export type MobileKeyboardMode = "simple" | "half" | "dual" | "full";

interface KeyRowLayout {
  whiteKeys: number[];
  blackKeys: { midi: number; leftPct: number }[];
  splitDividerLeftPct: number | null;
  firstUpperWhite: number;
}

function buildKeyRowLayout(
  rangeMin: number,
  rangeMax: number,
  splitKey: number,
  splitEnabled: boolean,
): KeyRowLayout {
  const whites: number[] = [];
  const blacks: { midi: number; leftPct: number }[] = [];
  for (let m = rangeMin; m <= rangeMax; m++) {
    if (!BLACK_SEMITONES.has(m % 12)) {
      whites.push(m);
    }
  }
  const totalWhites = whites.length;
  let whiteIdx = 0;
  for (let m = rangeMin; m <= rangeMax; m++) {
    if (!BLACK_SEMITONES.has(m % 12)) {
      whiteIdx++;
    } else {
      const offsetUnits = BLACK_OFFSET_FACTOR[m % 12] ?? 0;
      const leftPct = ((whiteIdx + offsetUnits) / totalWhites) * 100;
      blacks.push({ midi: m, leftPct });
    }
  }
  const upperWhitesStart = whites.findIndex((m) => m > splitKey);
  const hasSplitInRow =
    splitEnabled && rangeMin <= splitKey && splitKey < rangeMax && upperWhitesStart > 0;
  const splitPct = hasSplitInRow ? (upperWhitesStart / totalWhites) * 100 : null;
  const upperWhiteMidi = hasSplitInRow ? whites[upperWhitesStart] : -1;
  return {
    whiteKeys: whites,
    blackKeys: blacks,
    splitDividerLeftPct: splitPct,
    firstUpperWhite: upperWhiteMidi,
  };
}

function detectMobileWebViewport(): boolean {
  if (typeof window === "undefined") return false;
  if ("__TAURI_INTERNALS__" in window) return false;
  return window.innerWidth <= 960 || window.innerHeight <= 540;
}

export const VirtualKeyboard: React.FC<VirtualKeyboardProps> = ({
  activeNotes,
  extendedRange,
  splitKey = 54,
  splitEnabled = false,
  skinMode = false,
  forceMobileMode = false,
  oneHandChord = false,
  onToggleOneHandChord,
  onNoteOn,
  onNoteOff,
}) => {
  const [pressedLocal, setPressedLocal] = useState<Set<number>>(new Set());
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    () => forceMobileMode || detectMobileWebViewport(),
  );
  const isMobileWeb = forceMobileMode || isMobileViewport;
  const [mobileMode, setMobileMode] = useState<MobileKeyboardMode>("half");
  const [mobileOctaveShift, setMobileOctaveShift] = useState<number>(0);

  useEffect(() => {
    if (forceMobileMode || typeof window === "undefined" || "__TAURI_INTERNALS__" in window) return;
    const onResize = () => setIsMobileViewport(detectMobileWebViewport());
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);

  const activeSet = useMemo(() => {
    const merged = new Set(activeNotes);
    pressedLocal.forEach((n) => merged.add(n));
    return merged;
  }, [activeNotes, pressedLocal]);

  // 61-key arranger keyboard (C2=36..C7=96, Piangutec octaves 3..8), or 105 extended
  const minNote = extendedRange ? 12 : 36;
  const maxNote = extendedRange ? 116 : 96;

  const keyRows = useMemo<KeyRowLayout[]>(() => {
    if (!isMobileWeb || mobileMode === "full") {
      return [buildKeyRowLayout(minNote, maxNote, splitKey, splitEnabled)];
    }
    if (mobileMode === "dual") {
      // Upper row: C4 (60) .. C6 (84), Lower row: C2 (36) .. B3 (59)
      const shift = Math.max(-1, Math.min(1, mobileOctaveShift)) * 12;
      const upperMin = Math.max(24, Math.min(72, 60 + shift));
      const upperMax = Math.min(96, upperMin + 24);
      const lowerMin = Math.max(24, upperMin - 24);
      const lowerMax = upperMin - 1;
      return [
        buildKeyRowLayout(upperMin, upperMax, splitKey, splitEnabled),
        buildKeyRowLayout(lowerMin, lowerMax, splitKey, splitEnabled),
      ];
    }
    if (mobileMode === "simple") {
      // "simple" (Simples) mode: 1 full octave C..C (8 white keys, 5 black keys), max responsive key width
      const base = Math.max(36, Math.min(84, 60 + mobileOctaveShift * 12));
      return [buildKeyRowLayout(base, base + 12, splitKey, false)];
    }
    // "half" (Solo) mode: hides everything at/below the red split line and shows pure solo keys forward
    const soloBase = Math.max(48, Math.min(72, 60 + mobileOctaveShift * 12));
    const soloMax = Math.min(96, soloBase + 31); // ~2.5 octaves (19 white keys) pure solo range
    return [buildKeyRowLayout(soloBase, soloMax, splitKey, false)];
  }, [isMobileWeb, mobileMode, mobileOctaveShift, minNote, maxNote, splitKey, splitEnabled]);

  const triggerDown = useCallback(
    (midi: number, velocity: number) => {
      // Fire native audio immediately BEFORE React schedules a visual re-render
      onNoteOn(midi, velocity);
      setPressedLocal((prev) => {
        if (prev.has(midi)) return prev;
        const next = new Set(prev);
        next.add(midi);
        return next;
      });
    },
    [onNoteOn],
  );

  const triggerUp = useCallback(
    (midi: number) => {
      onNoteOff(midi);
      setPressedLocal((prev) => {
        if (!prev.has(midi)) return prev;
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
    },
    [onNoteOff],
  );

  // Mouse glissando (click-and-drag across keys) — mouse only, never affects MIDI/keyboard
  const isMouseDraggingRef = useRef(false);
  const activeDragMidiRef = useRef<number | null>(null);

  useEffect(() => {
    const endMouseDrag = () => {
      if (!isMouseDraggingRef.current) return;
      isMouseDraggingRef.current = false;
      const prevMidi = activeDragMidiRef.current;
      activeDragMidiRef.current = null;
      if (prevMidi !== null) {
        triggerUp(prevMidi);
      }
    };
    window.addEventListener("mouseup", endMouseDrag);
    window.addEventListener("blur", endMouseDrag);
    return () => {
      window.removeEventListener("mouseup", endMouseDrag);
      window.removeEventListener("blur", endMouseDrag);
    };
  }, [triggerUp]);

  const handleKeyMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, midi: number, vel: number) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      isMouseDraggingRef.current = true;
      if (activeDragMidiRef.current !== null && activeDragMidiRef.current !== midi) {
        triggerUp(activeDragMidiRef.current);
      }
      activeDragMidiRef.current = midi;
      triggerDown(midi, vel);
    },
    [triggerDown, triggerUp],
  );

  const handleKeyMouseEnter = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, midi: number, vel: number) => {
      if (!isMouseDraggingRef.current || (e.buttons & 1) === 0) return;
      if (activeDragMidiRef.current === midi) return;
      if (activeDragMidiRef.current !== null) {
        triggerUp(activeDragMidiRef.current);
      }
      activeDragMidiRef.current = midi;
      triggerDown(midi, vel);
    },
    [triggerDown, triggerUp],
  );

  const handleKeyMouseUp = useCallback(
    (midi: number) => {
      isMouseDraggingRef.current = false;
      if (activeDragMidiRef.current === midi) {
        activeDragMidiRef.current = null;
      }
      triggerUp(midi);
    },
    [triggerUp],
  );

  const handleKeyMouseLeave = useCallback(
    (midi: number) => {
      if (isMouseDraggingRef.current) return;
      if (pressedLocal.has(midi)) triggerUp(midi);
    },
    [pressedLocal, triggerUp],
  );

  const heldComputerKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA"
        || (e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      const midi = COMPUTER_KEY_MAP[k];
      if (midi !== undefined && !heldComputerKeys.current.has(k)) {
        heldComputerKeys.current.add(k);
        triggerDown(midi, 88);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const midi = COMPUTER_KEY_MAP[k];
      if (midi !== undefined && heldComputerKeys.current.has(k)) {
        heldComputerKeys.current.delete(k);
        triggerUp(midi);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [triggerDown, triggerUp]);

  // Fast zero-re-render touch hit-testing & DOM highlight (O(1) math, zero elementFromPoint!)
  // Minimum touch gate ensures ultra-quick finger taps ("triscar") never send NoteOff inside
  // the same audio buffer as NoteOn, so every light tap sounds clearly while long holds
  // release immediately on lift.
  const MIN_TOUCH_TAP_MS = 85;
  const MIN_TOUCH_SLIDE_MS = 50;
  const activeTouchesRef = useRef<Map<number, number>>(new Map());
  const touchDownAtRef = useRef<Map<number, number>>(new Map());
  const pendingOffTimersRef = useRef<Map<number, number>>(new Map());
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const rowRectsRef = useRef<(DOMRect | null)[]>([]);
  const keyElsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const refreshRowRects = useCallback(() => {
    rowRectsRef.current = rowRefs.current.map((el) => el?.getBoundingClientRect() ?? null);
  }, []);

  useEffect(() => {
    refreshRowRects();
    const onResize = () => refreshRowRects();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      for (const timer of pendingOffTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      pendingOffTimersRef.current.clear();
    };
  }, [refreshRowRects, keyRows]);

  const setKeyDomActive = useCallback((midi: number, active: boolean) => {
    const el = keyElsRef.current.get(midi);
    if (el) {
      el.classList.toggle("active", active);
    }
  }, []);

  const touchNoteOn = useCallback(
    (midi: number) => {
      const pendingTimer = pendingOffTimersRef.current.get(midi);
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        pendingOffTimersRef.current.delete(midi);
        // Clean re-trigger when tapping the same key rapidly
        onNoteOff(midi);
      }
      touchDownAtRef.current.set(midi, performance.now());
      onNoteOn(midi, 100);
      setKeyDomActive(midi, true);
    },
    [onNoteOn, onNoteOff, setKeyDomActive],
  );

  const touchNoteOffIfUnused = useCallback(
    (midi: number, minGateMs: number) => {
      for (const heldMidi of activeTouchesRef.current.values()) {
        if (heldMidi === midi) return;
      }
      const downAt = touchDownAtRef.current.get(midi) ?? 0;
      const elapsed = performance.now() - downAt;
      const remaining = minGateMs - elapsed;

      if (remaining > 4) {
        // Keep visual press brief (~45ms) while guaranteeing audio voice survives the buffer
        const existing = pendingOffTimersRef.current.get(midi);
        if (existing !== undefined) window.clearTimeout(existing);
        const timerId = window.setTimeout(() => {
          pendingOffTimersRef.current.delete(midi);
          // Re-check that another finger didn't re-press this key
          for (const heldMidi of activeTouchesRef.current.values()) {
            if (heldMidi === midi) return;
          }
          onNoteOff(midi);
          setKeyDomActive(midi, false);
        }, Math.ceil(remaining));
        pendingOffTimersRef.current.set(midi, timerId);
      } else {
        onNoteOff(midi);
        setKeyDomActive(midi, false);
      }
    },
    [onNoteOff, setKeyDomActive],
  );

  const midiFromMath = useCallback(
    (rowIdx: number, clientX: number, clientY: number): number | null => {
      const row = keyRows[rowIdx];
      if (!row || row.whiteKeys.length === 0) return null;
      let rect = rowRectsRef.current[rowIdx];
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        rect = rowRefs.current[rowIdx]?.getBoundingClientRect() ?? null;
        rowRectsRef.current[rowIdx] = rect;
      }
      if (!rect || rect.width <= 0 || rect.height <= 0) return null;
      const relX = (clientX - rect.left) / rect.width;
      const relY = (clientY - rect.top) / rect.height;
      if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return null;

      // Upper 60% of the keybed checks black keys first (O(1) math, zero layout flush)
      if (relY <= 0.6) {
        const halfBlack = (0.64 / row.whiteKeys.length) * 0.54;
        const pct = relX * 100;
        const halfPct = halfBlack * 100;
        for (let i = 0; i < row.blackKeys.length; i++) {
          const bk = row.blackKeys[i];
          if (pct >= bk.leftPct - halfPct && pct <= bk.leftPct + halfPct) {
            return bk.midi;
          }
        }
      }
      const whiteIdx = Math.min(
        row.whiteKeys.length - 1,
        Math.max(0, Math.floor(relX * row.whiteKeys.length)),
      );
      return row.whiteKeys[whiteIdx] ?? null;
    },
    [keyRows],
  );

  const makeTrackTouchStart = useCallback(
    (rowIdx: number) => (e: React.TouchEvent<HTMLDivElement>) => {
      e.preventDefault();
      // Refresh cached rect once per touchstart burst if needed
      if (!rowRectsRef.current[rowIdx]) {
        refreshRowRects();
      }
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const midi = midiFromMath(rowIdx, t.clientX, t.clientY);
        if (midi === null) continue;
        const prev = activeTouchesRef.current.get(t.identifier);
        if (prev !== undefined && prev !== midi) {
          activeTouchesRef.current.delete(t.identifier);
          touchNoteOffIfUnused(prev, MIN_TOUCH_SLIDE_MS);
        }
        activeTouchesRef.current.set(t.identifier, midi);
        touchNoteOn(midi);
      }
    },
    [midiFromMath, refreshRowRects, touchNoteOffIfUnused, touchNoteOn],
  );

  const makeTrackTouchMove = useCallback(
    (rowIdx: number) => (e: React.TouchEvent<HTMLDivElement>) => {
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const nextMidi = midiFromMath(rowIdx, t.clientX, t.clientY);
        const prevMidi = activeTouchesRef.current.get(t.identifier);
        if (nextMidi === prevMidi) continue;
        if (prevMidi !== undefined) {
          activeTouchesRef.current.delete(t.identifier);
          touchNoteOffIfUnused(prevMidi, MIN_TOUCH_SLIDE_MS);
        }
        if (nextMidi !== null) {
          activeTouchesRef.current.set(t.identifier, nextMidi);
          touchNoteOn(nextMidi);
        }
      }
    },
    [midiFromMath, touchNoteOffIfUnused, touchNoteOn],
  );

  const handleTrackTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const prevMidi = activeTouchesRef.current.get(t.identifier);
        if (prevMidi !== undefined) {
          activeTouchesRef.current.delete(t.identifier);
          touchNoteOffIfUnused(prevMidi, MIN_TOUCH_TAP_MS);
        }
      }
    },
    [touchNoteOffIfUnused],
  );

  const computeVelocity = (e: React.MouseEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = Math.max(0.15, Math.min(1, (e.clientY - rect.top) / rect.height));
    return Math.round(28 + relY * 96);
  };

  const renderKeyRow = (row: KeyRowLayout, rowIdx: number) => (
    <div
      key={rowIdx}
      ref={(el) => {
        rowRefs.current[rowIdx] = el;
      }}
      className={`piano-keys-track${isMobileWeb && mobileMode === "dual" ? " piano-keys-track-dual" : ""}`}
      style={
        skinMode && !(isMobileWeb && mobileMode === "full")
          ? undefined
          : { minWidth: `${row.whiteKeys.length * (isMobileWeb ? 26 : 34)}px` }
      }
      onTouchStart={makeTrackTouchStart(rowIdx)}
      onTouchMove={makeTrackTouchMove(rowIdx)}
      onTouchEnd={handleTrackTouchEnd}
      onTouchCancel={handleTrackTouchEnd}
    >
      {row.whiteKeys.map((midi) => {
        const isC = midi % 12 === 0;
        const letter = NOTE_NAMES[midi % 12];
        const displayOctave = Math.floor(midi / 12); // Piangutec numbers C2 as 3..C7 as 8
        const octClass = `key-oct-${Math.min(8, Math.max(1, displayOctave))}`;
        const shortcutHint = KEY_HINT_BY_MIDI[midi];
        const isActive = activeSet.has(midi);
        const isLeftSplit =
          splitEnabled &&
          !(isMobileWeb && (mobileMode === "half" || mobileMode === "simple")) &&
          midi <= splitKey;
        const isSplitEdge =
          splitEnabled &&
          !(isMobileWeb && (mobileMode === "half" || mobileMode === "simple")) &&
          midi === row.firstUpperWhite;
        return (
          <div
            key={midi}
            ref={(el) => {
              if (el) keyElsRef.current.set(midi, el);
              else keyElsRef.current.delete(midi);
            }}
            data-midi={midi}
            role="button"
            aria-label={`Key ${noteLabel(midi)}`}
            className={`white-key ${isActive ? "active" : ""} ${
              isLeftSplit ? "split-chord-zone" : ""
            } ${isSplitEdge ? "split-point-edge" : ""}`}
            onMouseDown={(e) => handleKeyMouseDown(e, midi, computeVelocity(e))}
            onMouseEnter={(e) => handleKeyMouseEnter(e, midi, computeVelocity(e))}
            onMouseUp={() => handleKeyMouseUp(midi)}
            onMouseLeave={() => handleKeyMouseLeave(midi)}
          >
            {shortcutHint && <span className="key-shortcut-hint">{shortcutHint}</span>}
            {isC && <span className={`key-oct-num ${octClass}`}>{displayOctave}</span>}
            <span className={`key-note-letter ${octClass}`}>{letter}</span>
          </div>
        );
      })}

      {row.splitDividerLeftPct !== null && (
        <div
          data-testid="split-divider-line"
          className="split-divider-line"
          style={{ left: `${row.splitDividerLeftPct}%` }}
          title={`Split Divider (${noteLabel(splitKey)})`}
        />
      )}

      {row.blackKeys.map(({ midi, leftPct }) => {
        const isActive = activeSet.has(midi);
        const isLeftSplit =
          splitEnabled &&
          !(isMobileWeb && (mobileMode === "half" || mobileMode === "simple")) &&
          midi <= splitKey;
        return (
          <div
            key={midi}
            ref={(el) => {
              if (el) keyElsRef.current.set(midi, el);
              else keyElsRef.current.delete(midi);
            }}
            data-midi={midi}
            role="button"
            aria-label={`Key ${noteLabel(midi)}`}
            className={`black-key ${isActive ? "active" : ""} ${
              isLeftSplit ? "split-chord-zone" : ""
            }`}
            style={{
              left: `${leftPct}%`,
              width: `calc((100% / ${row.whiteKeys.length}) * 0.64)`,
            }}
            onMouseDown={(e) => handleKeyMouseDown(e, midi, computeVelocity(e))}
            onMouseEnter={(e) => handleKeyMouseEnter(e, midi, computeVelocity(e))}
            onMouseUp={() => handleKeyMouseUp(midi)}
            onMouseLeave={() => handleKeyMouseLeave(midi)}
          />
        );
      })}
    </div>
  );

  return (
    <div
      className={`piano-keys-scroll ${skinMode ? "piano-keys-music-studio" : ""}${
        isMobileWeb ? ` piano-keys-mobile piano-keys-mobile-${mobileMode}` : ""
      }`}
      data-testid="virtual-keyboard"
    >
      {isMobileWeb && (
        <div className="mobile-kbd-toolbar" role="group" aria-label="Modo do teclado móvel">
          <div className="mobile-kbd-modes">
            <button
              type="button"
              className={`mobile-kbd-btn${mobileMode === "simple" ? " active" : ""}`}
              onClick={() => setMobileMode("simple")}
            >
              Simples
            </button>
            <button
              type="button"
              className={`mobile-kbd-btn${mobileMode === "half" ? " active" : ""}`}
              onClick={() => setMobileMode("half")}
            >
              Metade
            </button>
            <button
              type="button"
              className={`mobile-kbd-btn${mobileMode === "dual" ? " active" : ""}`}
              onClick={() => setMobileMode("dual")}
            >
              2 Linhas
            </button>
            <button
              type="button"
              className={`mobile-kbd-btn${mobileMode === "full" ? " active" : ""}`}
              onClick={() => setMobileMode("full")}
            >
              Completo
            </button>
            {mobileMode !== "half" && mobileMode !== "simple" && onToggleOneHandChord && (
              <button
                type="button"
                className={`mobile-kbd-btn${oneHandChord ? " active" : ""}`}
                onClick={onToggleOneHandChord}
              >
                Acorde 1 mão
              </button>
            )}
          </div>
          {mobileMode !== "full" && (
            <div className="mobile-kbd-oct">
              <button
                type="button"
                className="mobile-kbd-btn"
                aria-label="Oitava anterior"
                onClick={() => setMobileOctaveShift((prev) => Math.max(-1, prev - 1))}
              >
                −8ª
              </button>
              <button
                type="button"
                className="mobile-kbd-btn"
                aria-label="Oitava seguinte"
                onClick={() => setMobileOctaveShift((prev) => Math.min(1, prev + 1))}
              >
                +8ª
              </button>
            </div>
          )}
        </div>
      )}
      <div className={`piano-keys-rows${keyRows.length > 1 ? " is-dual" : ""}`}>
        {keyRows.map((row, idx) => renderKeyRow(row, idx))}
      </div>
    </div>
  );
};
