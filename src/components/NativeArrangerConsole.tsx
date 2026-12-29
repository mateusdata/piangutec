import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Lock,
  Play,
  Power,
  Sliders,
  Square,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  DEFAULT_VELOCITY_CURVE,
  MAX_VELOCITY_PERCENT,
  MAX_VELOCITY_SCALE,
  velocityCurveFor,
} from "./VelocitySettings";
import { SearchableSelect } from "./SearchableSelect";
import { VirtualKeyboard } from "./VirtualKeyboard";
import type { MidiConfig, MusicPackageSummary } from "../types/engine";

export interface NativeArrangerConsoleProps {
  arranger: MusicPackageSummary;
  midiConfig: MidiConfig;
  masterVolumeDb: number;
  peakL?: number;
  peakR?: number;
  sustainOn: boolean;
  activeNotes: number[];
  canStepStyle: boolean;
  velocitySettingsReady: boolean;
  styleControlHidden: boolean;
  originalBpm: number;
  onToggleStyleControl: () => void;
  onResetTempo: () => void;
  onStopPlayback: () => void;
  onExitApp: () => void;
  onVelocityCurveChange: (curve: [number, number][]) => void;
  onTogglePlay: () => void;
  onSectionClick: (sectionName: string) => void;
  onTransportFlag: (field: "sync_start" | "auto_fill", val: boolean) => void;
  onBpmChange: (bpmVal: number) => void;
  onTempoLockToggle: () => void;
  onMasterVolumeChange: (nextDb: number) => void;
  onTrackVolumeChange: (slot: number, vol: number) => void;
  onVoiceChange: (
    slot: "upper1" | "upper2" | "lower" | "split",
    instIdx: number | null,
    splitKey?: number | null,
    splitEnabled?: boolean | null,
    chordScanLower?: boolean | null,
    chordScanUpper?: boolean | null,
    upperOctave?: number | null,
    transpose?: number | null,
    chordMode?: string | null,
  ) => void;
  onApplyOts: (otsIndex: number) => void;
  onChordSelect?: (rootPc: number, quality: string) => void;
  onToggleSustain: () => void;
  onPanic: () => void;
  onPrevStyle: () => void;
  onNextStyle: () => void;
  onPickInstrumentDialog: () => void;
  onPickSoundfontDialog: () => void;
  onOpenVelocitySettings: () => void;
  onNoteOn: (note: number, vel: number) => void;
  onNoteOff: (note: number) => void;
}

type DialMode = "tempo" | "octave" | "transpose";

interface QuickChordDef {
  label: string;
  rootPc: number;
  quality: "Major" | "Minor" | "Min7" | "Dom7";
}

const QUICK_CHORD_GROUPS: { title: string; chords: QuickChordDef[] }[] = [
  {
    title: "Maiores",
    chords: [
      { label: "C", rootPc: 0, quality: "Major" },
      { label: "D", rootPc: 2, quality: "Major" },
      { label: "E", rootPc: 4, quality: "Major" },
      { label: "F", rootPc: 5, quality: "Major" },
      { label: "G", rootPc: 7, quality: "Major" },
      { label: "A", rootPc: 9, quality: "Major" },
      { label: "B", rootPc: 11, quality: "Major" },
    ],
  },
  {
    title: "Menores",
    chords: [
      { label: "Cm", rootPc: 0, quality: "Minor" },
      { label: "Dm", rootPc: 2, quality: "Minor" },
      { label: "Em", rootPc: 4, quality: "Minor" },
      { label: "Fm", rootPc: 5, quality: "Minor" },
      { label: "Gm", rootPc: 7, quality: "Minor" },
      { label: "Am", rootPc: 9, quality: "Minor" },
      { label: "Bm", rootPc: 11, quality: "Minor" },
    ],
  },
  {
    title: "Menores 7ª",
    chords: [
      { label: "Cm7", rootPc: 0, quality: "Min7" },
      { label: "Dm7", rootPc: 2, quality: "Min7" },
      { label: "Em7", rootPc: 4, quality: "Min7" },
      { label: "Fm7", rootPc: 5, quality: "Min7" },
      { label: "Gm7", rootPc: 7, quality: "Min7" },
      { label: "Am7", rootPc: 9, quality: "Min7" },
      { label: "Bm7", rootPc: 11, quality: "Min7" },
    ],
  },
  {
    title: "Sustenidos",
    chords: [
      { label: "C#", rootPc: 1, quality: "Major" },
      { label: "D#", rootPc: 3, quality: "Major" },
      { label: "F#", rootPc: 6, quality: "Major" },
      { label: "G#", rootPc: 8, quality: "Major" },
      { label: "A#", rootPc: 10, quality: "Major" },
      { label: "C#m", rootPc: 1, quality: "Minor" },
      { label: "D#m", rootPc: 3, quality: "Minor" },
      { label: "F#m", rootPc: 6, quality: "Minor" },
      { label: "G#m", rootPc: 8, quality: "Minor" },
      { label: "A#m", rootPc: 10, quality: "Minor" },
    ],
  },
  {
    title: "Sustenidos 7ª",
    chords: [
      { label: "C#7", rootPc: 1, quality: "Dom7" },
      { label: "D#7", rootPc: 3, quality: "Dom7" },
      { label: "F#7", rootPc: 6, quality: "Dom7" },
      { label: "G#7", rootPc: 8, quality: "Dom7" },
      { label: "A#7", rootPc: 10, quality: "Dom7" },
      { label: "C#m7", rootPc: 1, quality: "Min7" },
      { label: "D#m7", rootPc: 3, quality: "Min7" },
      { label: "F#m7", rootPc: 6, quality: "Min7" },
      { label: "G#m7", rootPc: 8, quality: "Min7" },
      { label: "A#m7", rootPc: 10, quality: "Min7" },
    ],
  },
];
type LcdTab = "main" | "voices" | "mixer";
type LeftWingMode = "speaker" | "sliders";

const TRACK_LABELS = ["Drum", "Perc", "Bass", "Acc 1", "Acc 2", "Acc 3", "Acc 4", "Acc 5"];
const SLIDER_TOP_SLOTS = [
  { slot: 4, top: "LOWER", sub: "ACC. 2" },
  { slot: 5, top: "UPPER 3", sub: "ACC. 3" },
  { slot: 6, top: "UPPER 2", sub: "ACC. 4" },
  { slot: 7, top: "UPPER 1", sub: "ACC. 5" },
];
const SLIDER_BOT_SLOTS = [
  { slot: 0, top: "PAD 1", sub: "DRUM" },
  { slot: 1, top: "PAD 2", sub: "PERC." },
  { slot: 2, top: "PAD 3", sub: "BASS" },
  { slot: 3, top: "PAD 4", sub: "ACC. 1" },
];

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${octave}`;
}

const CHORD_MODES = [
  { value: "fingered_3_7", label: "Fingered (3-7)" },
  { value: "fingered", label: "Fingered" },
  { value: "one_finger", label: "One Finger" },
  { value: "full_keyboard", label: "Full Keyboard" },
];

function SpeakerGrille({ side, pulse = 0 }: { side: "left" | "right"; pulse?: number }) {
  const clamped = Math.max(0, Math.min(1, pulse));
  return (
    <div
      className={`hw-speaker hw-speaker-${side} ${clamped > 0.03 ? "is-pulsing" : ""}`}
      style={{ "--spk-pulse": clamped.toFixed(3) } as React.CSSProperties}
      aria-label={`Caixa de som ${side}`}
    >
      <div className="hw-speaker-ring" />
      <div className="hw-speaker-cone" />
      <div className="hw-speaker-dustcap" />
      <div className="hw-speaker-mesh" />
      <div className="hw-speaker-vignette" />
    </div>
  );
}

export function NativeArrangerConsole({
  arranger,
  midiConfig,
  masterVolumeDb,
  peakL = 0,
  peakR = 0,
  sustainOn,
  activeNotes,
  canStepStyle,
  velocitySettingsReady,
  styleControlHidden,
  originalBpm,
  onToggleStyleControl,
  onResetTempo,
  onStopPlayback,
  onExitApp,
  onVelocityCurveChange,
  onTogglePlay,
  onSectionClick,
  onTransportFlag,
  onBpmChange,
  onTempoLockToggle,
  onMasterVolumeChange,
  onTrackVolumeChange,
  onVoiceChange,
  onApplyOts,
  onChordSelect,
  onToggleSustain,
  onPanic,
  onPrevStyle,
  onNextStyle,
  onPickInstrumentDialog,
  onPickSoundfontDialog,
  onOpenVelocitySettings: _onOpenVelocitySettings,
  onNoteOn,
  onNoteOff,
}: NativeArrangerConsoleProps) {
  const [leftWingMode, setLeftWingMode] = useState<LeftWingMode>("speaker");
  const [dialMode, setDialMode] = useState<DialMode>("tempo");
  const [lcdTab, setLcdTab] = useState<LcdTab>("main");
  const [activeOtsIndex, setActiveOtsIndex] = useState<number | null>(null);
  const [dialAngle, setDialAngle] = useState<number>(0);
  const [handsFreeOpen, setHandsFreeOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    if ("__TAURI_INTERNALS__" in window) return false;
    return window.innerWidth <= 960 || window.innerHeight <= 540;
  });

  const savedTrackVolsRef = useRef<number[]>([1, 1, 1, 1, 1, 1, 1, 1]);

  // Derived velocity curve state
  const velCurve = midiConfig.velocity_curve;
  const isVelDefault = JSON.stringify(velCurve) === JSON.stringify(DEFAULT_VELOCITY_CURVE);
  const isVelFixed = velCurve.length === 2 && velCurve[0][1] === velCurve[1][1];
  const velMode: "default" | "fixed" | "custom" = isVelDefault
    ? "default"
    : isVelFixed
      ? "fixed"
      : "custom";
  const toVelPct = (y: number) =>
    Math.max(
      0,
      Math.min(MAX_VELOCITY_PERCENT, Math.round((y / MAX_VELOCITY_SCALE) * MAX_VELOCITY_PERCENT)),
    );
  const velFixedPct = isVelFixed ? toVelPct(velCurve[0][1]) : 50;
  const velCustomNodes: [number, number, number] =
    velMode === "custom" && velCurve.length === 3
      ? [toVelPct(velCurve[0][1]), toVelPct(velCurve[1][1]), toVelPct(velCurve[2][1])]
      : [30, 60, 90];
  const [lastFixedPct, setLastFixedPct] = useState<number>(velFixedPct);
  const [lastCustomNodes, setLastCustomNodes] =
    useState<[number, number, number]>(velCustomNodes);

  const handleInlineVelocityMode = useCallback(
    (nextMode: "default" | "fixed" | "custom") => {
      if (nextMode === "custom") {
        const nodes = velMode === "custom" ? velCustomNodes : lastCustomNodes;
        setLastCustomNodes(nodes);
        onVelocityCurveChange(velocityCurveFor("custom", nodes, lastFixedPct));
        return;
      }
      const pct = nextMode === "fixed" ? (isVelFixed ? velFixedPct : lastFixedPct) : 50;
      onVelocityCurveChange(velocityCurveFor(nextMode, lastCustomNodes, pct));
    },
    [
      isVelFixed,
      velMode,
      velFixedPct,
      velCustomNodes,
      lastFixedPct,
      lastCustomNodes,
      onVelocityCurveChange,
    ],
  );

  const handleInlineFixedSlider = useCallback(
    (pct: number) => {
      const clamped = Math.max(0, Math.min(MAX_VELOCITY_PERCENT, Math.round(pct)));
      setLastFixedPct(clamped);
      onVelocityCurveChange(velocityCurveFor("fixed", lastCustomNodes, clamped));
    },
    [lastCustomNodes, onVelocityCurveChange],
  );

  const handleInlineCustomNode = useCallback(
    (index: 0 | 1 | 2, pct: number) => {
      const clamped = Math.max(0, Math.min(MAX_VELOCITY_PERCENT, Math.round(pct)));
      const base = velMode === "custom" ? velCustomNodes : lastCustomNodes;
      const next: [number, number, number] = [base[0], base[1], base[2]];
      next[index] = clamped;
      setLastCustomNodes(next);
      onVelocityCurveChange(velocityCurveFor("custom", next, lastFixedPct));
    },
    [velMode, velCustomNodes, lastCustomNodes, lastFixedPct, onVelocityCurveChange],
  );

  const activeStyle = arranger.styles[arranger.active_style_index] ?? arranger.styles[0] ?? null;
  const availableSections = useMemo(
    () => new Set(activeStyle?.sections ?? []),
    [activeStyle],
  );

  const playableInstruments = useMemo(
    () => arranger.instruments.filter((inst) => inst.has_samples || inst.zone_count > 0),
    [arranger.instruments],
  );
  const melodicInstruments = useMemo(
    () => playableInstruments.filter((inst) => !inst.is_drumkit),
    [playableInstruments],
  );
  const voiceChoices = melodicInstruments.length > 0 ? melodicInstruments : playableInstruments;

  const upper1Options = useMemo(
    () =>
      voiceChoices.map((inst) => ({
        value: String(inst.index),
        label: inst.name,
        sublabel: inst.is_drumkit ? "Kit" : `#${inst.index}`,
      })),
    [voiceChoices],
  );
  const optionalVoiceOptions = useMemo(
    () => [{ value: "", label: "— Off —" }, ...upper1Options],
    [upper1Options],
  );

  const stepUpper1 = useCallback(
    (delta: -1 | 1) => {
      if (voiceChoices.length <= 1) return;
      const curIdx = voiceChoices.findIndex((i) => i.index === arranger.upper1_instrument);
      const base = curIdx >= 0 ? curIdx : 0;
      const next = voiceChoices[(base + delta + voiceChoices.length) % voiceChoices.length];
      if (next) onVoiceChange("upper1", next.index);
    },
    [voiceChoices, arranger.upper1_instrument, onVoiceChange],
  );

  const handleToggleTrackMute = useCallback(
    (slot: number) => {
      const cur = arranger.track_volumes[slot] ?? 1;
      if (cur > 0.01) {
        savedTrackVolsRef.current[slot] = cur;
        onTrackVolumeChange(slot, 0);
      } else {
        onTrackVolumeChange(slot, savedTrackVolsRef.current[slot] || 1);
      }
    },
    [arranger.track_volumes, onTrackVolumeChange],
  );

  const isDrumMuted =
    (arranger.track_volumes[0] ?? 1) <= 0.01 && (arranger.track_volumes[1] ?? 1) <= 0.01;
  const isChordMuted = [2, 3, 4, 5, 6, 7].every((s) => (arranger.track_volumes[s] ?? 1) <= 0.01);

  const handleToggleDrumMute = useCallback(() => {
    for (const slot of [0, 1]) {
      const cur = arranger.track_volumes[slot] ?? 1;
      if (!isDrumMuted) {
        if (cur > 0.01) savedTrackVolsRef.current[slot] = cur;
        onTrackVolumeChange(slot, 0);
      } else {
        onTrackVolumeChange(slot, savedTrackVolsRef.current[slot] || 1);
      }
    }
  }, [arranger.track_volumes, isDrumMuted, onTrackVolumeChange]);

  const handleToggleChordMute = useCallback(() => {
    for (const slot of [2, 3, 4, 5, 6, 7]) {
      const cur = arranger.track_volumes[slot] ?? 1;
      if (!isChordMuted) {
        if (cur > 0.01) savedTrackVolsRef.current[slot] = cur;
        onTrackVolumeChange(slot, 0);
      } else {
        onTrackVolumeChange(slot, savedTrackVolsRef.current[slot] || 1);
      }
    }
  }, [arranger.track_volumes, isChordMuted, onTrackVolumeChange]);

  const stepDial = useCallback(
    (delta: number) => {
      if (delta === 0) return;
      setDialAngle((prev) => prev + delta * 18);
      if (dialMode === "tempo") {
        onBpmChange(arranger.bpm + delta);
      } else if (dialMode === "octave") {
        const nextOct = Math.max(-2, Math.min(2, arranger.upper_octave + delta));
        if (nextOct !== arranger.upper_octave) {
          onVoiceChange("split", null, null, null, null, null, nextOct, null);
        }
      } else if (dialMode === "transpose") {
        const nextTr = Math.max(-12, Math.min(12, arranger.transpose + delta));
        if (nextTr !== arranger.transpose) {
          onVoiceChange("split", null, null, null, null, null, null, nextTr);
        }
      }
    },
    [dialMode, arranger.bpm, arranger.upper_octave, arranger.transpose, onBpmChange, onVoiceChange],
  );

  const startKnobDrag = useCallback(
    (event: React.PointerEvent, onStepDeltaPx: (deltaPx: number) => void) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      event.preventDefault();
      const target = event.currentTarget as HTMLElement;
      const pointerId = event.pointerId;
      try {
        target.setPointerCapture?.(pointerId);
      } catch {
        // ignore if unsupported
      }
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = "grabbing";

      let lastX = event.clientX;
      let lastY = event.clientY;

      const onMove = (e: PointerEvent) => {
        const dx = e.clientX - lastX;
        const dy = lastY - e.clientY; // up = positive, down = negative
        lastX = e.clientX;
        lastY = e.clientY;
        if (dx === 0 && dy === 0) return;
        // Dominant axis avoids diagonal cancellation (e.g. moving right while drifting slightly down)
        const deltaPx = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        onStepDeltaPx(deltaPx);
      };
      const cleanup = () => {
        document.body.style.cursor = prevCursor;
        try {
          if (target.hasPointerCapture?.(pointerId)) {
            target.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", cleanup);
        window.removeEventListener("pointercancel", cleanup);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", cleanup);
      window.addEventListener("pointercancel", cleanup);
    },
    [],
  );

  const sectionState = (secName: string) => {
    const exists = !arranger.loaded || availableSections.has(secName);
    const active = arranger.active_section === secName;
    const pending = arranger.pending_section === secName;
    return { exists, active, pending };
  };

  const volNorm = Math.max(0, Math.min(1, (masterVolumeDb + 36) / 42));
  const volAngle = -135 + volNorm * 270;

  const activeBeat = arranger.rhythm_playing ? arranger.beat_position % 4 : -1;
  const styleName = activeStyle?.name || arranger.file_name || "Nenhum ritmo carregado";

  const renderHardwareSliderBank = (
    items: { slot: number; top: string; sub: string }[],
  ) => (
    <div className="hw-slider-row">
      {items.map(({ slot, top, sub }) => {
        const vol = Math.max(0, Math.min(1, arranger.track_volumes[slot] ?? 1));
        const isOn = vol > 0.01;
        return (
          <div key={slot} className="hw-slider-channel">
            <div className="hw-slider-ch-label">
              <span>{top}</span>
              <span>{sub}</span>
            </div>
            <button
              type="button"
              className={`hw-btn hw-btn-xs ${isOn ? "is-lit" : ""}`}
              aria-label={`${TRACK_LABELS[slot]} On/Off`}
              onClick={() => handleToggleTrackMute(slot)}
            >
              <span className={`hw-led ${isOn ? "on" : ""}`} />
            </button>
            <div
              className="hw-fader-track"
              role="slider"
              tabIndex={0}
              aria-label={`Fader ${TRACK_LABELS[slot]}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(vol * 100)}
              onPointerDown={(e) => {
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const update = (clientY: number) => {
                  const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
                  onTrackVolumeChange(slot, Math.round(ratio * 50) / 50);
                };
                update(e.clientY);
                const onMove = (ev: PointerEvent) => update(ev.clientY);
                const onUp = () => {
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
              }}
            >
              <div className="hw-fader-groove" />
              <div className="hw-fader-cap" style={{ bottom: `${vol * 78}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="hw-console-root" data-testid="native-arranger-console">
      {/* UPPER CHASSIS: Left Speaker/Sliders | Center Panel | Right Speaker */}
      <div className="hw-upper-chassis">
        <div className="hw-wing hw-wing-left">
          {leftWingMode === "speaker" ? (
            <SpeakerGrille side="left" pulse={peakL} />
          ) : (
            <div className="hw-sliders-panel" aria-label="Painel de Sliders">
              {renderHardwareSliderBank(SLIDER_TOP_SLOTS)}
              {renderHardwareSliderBank(SLIDER_BOT_SLOTS)}
            </div>
          )}
        </div>

        <div className="hw-center-chassis">
          {/* LEFT CONTROLS COLUMN */}
          <div className="hw-col-left">
            <div className="hw-left-top-row">
              <div className="hw-ctrl-cell">
                <span className="hw-lbl hw-lbl-icon">
                  <Power size={10} />
                </span>
                <button type="button" className="hw-power-btn" disabled title="Power (não implementado)" />
              </div>
              <div className="hw-ctrl-cell hw-ctrl-cell-end">
                <span className="hw-lbl">AFTER<br />TOUCH</span>
                <button type="button" className="hw-btn hw-btn-sm" disabled title="After Touch (não implementado)" />
              </div>
            </div>

            <div className="hw-left-vol-dnc">
              <div className="hw-vol-block">
                <span className="hw-lbl">MASTER VOLUME</span>
                <div
                  className="hw-knob hw-knob-lg"
                  role="slider"
                  tabIndex={0}
                  aria-label="Master Volume"
                  aria-valuemin={-36}
                  aria-valuemax={6}
                  aria-valuenow={masterVolumeDb}
                  title={`Master Volume: ${masterVolumeDb.toFixed(1)} dB`}
                  onWheel={(e) => {
                    e.preventDefault();
                    onMasterVolumeChange(masterVolumeDb + (e.deltaY < 0 ? 1.5 : -1.5));
                  }}
                  onPointerDown={(e) => {
                    let exactDb = masterVolumeDb;
                    let lastApplied = Math.round(exactDb * 2) / 2;
                    startKnobDrag(e, (deltaPx) => {
                      exactDb = Math.max(-36, Math.min(6, exactDb + deltaPx * 0.18));
                      const quantized = Math.round(exactDb * 2) / 2;
                      if (quantized !== lastApplied) {
                        lastApplied = quantized;
                        onMasterVolumeChange(quantized);
                      }
                    });
                  }}
                >
                  <div className="hw-knob-face" style={{ transform: `rotate(${volAngle}deg)` }}>
                    <span className="hw-knob-needle" />
                  </div>
                </div>
                <div className="hw-minmax-row">
                  <span>MIN</span>
                  <span>MAX</span>
                </div>
              </div>

              <div className="hw-dnc-fade-col">
                <div className="hw-group-heading">
                  <span>DNC</span>
                </div>
                <div className="hw-grid-3">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="hw-ctrl-cell">
                      <span className="hw-lbl-num">{n}</span>
                      <button type="button" className="hw-btn hw-btn-xs" disabled title={`DNC ${n} (não implementado)`} />
                    </div>
                  ))}
                </div>
                <div className="hw-grid-2 hw-mt-sm">
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">FADE<br />IN/OUT</span>
                    <button type="button" className="hw-btn" disabled title="Fade In/Out (não implementado)" />
                  </div>
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">Q.T.</span>
                    <button type="button" className="hw-btn" disabled title="Q.T. (não implementado)" />
                  </div>
                </div>
              </div>
            </div>

            <div className="hw-grid-4">
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">AUTO<br />FILL</span>
                <button
                  type="button"
                  aria-label="Auto Fill"
                  aria-pressed={arranger.auto_fill}
                  className={`hw-btn ${arranger.auto_fill ? "is-lit" : ""}`}
                  onClick={() => onTransportFlag("auto_fill", !arranger.auto_fill)}
                >
                  <span className={`hw-led ${arranger.auto_fill ? "on" : ""}`} />
                </button>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">SPLIT<br />/MIX</span>
                <button
                  type="button"
                  aria-label="Split / Mix"
                  aria-pressed={arranger.split_enabled}
                  className={`hw-btn ${arranger.split_enabled ? "is-lit" : ""}`}
                  onClick={() => onVoiceChange("split", null, null, !arranger.split_enabled)}
                >
                  <span className={`hw-led ${arranger.split_enabled ? "on" : ""}`} />
                </button>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">SET</span>
                <button type="button" className="hw-btn" disabled title="Set (não implementado)" />
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">EFFECT</span>
                <button type="button" className="hw-btn" disabled title="Effect (não implementado)" />
              </div>
            </div>

            <div className="hw-group-heading">
              <span>PAD</span>
            </div>
            <div className="hw-grid-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="hw-ctrl-cell">
                  <span className="hw-lbl-num">{n}</span>
                  <button type="button" className="hw-btn" disabled title={`Pad ${n} (não implementado)`} />
                </div>
              ))}
            </div>

            <div className="hw-left-bottom-row">
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">BALANCE</span>
                <div className="hw-knob hw-knob-sm is-disabled" title="Balance (não implementado)">
                  <div className="hw-knob-face" />
                </div>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">MIC VOLUME</span>
                <div className="hw-knob hw-knob-sm is-disabled" title="Mic Volume (não implementado)">
                  <div className="hw-knob-face" />
                </div>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">TAB</span>
                <button
                  type="button"
                  aria-label="TAB (Ocultar/Mostrar Style Control)"
                  aria-pressed={styleControlHidden}
                  className={`hw-btn ${styleControlHidden ? "is-lit" : ""}`}
                  title={
                    styleControlHidden
                      ? "Mostrar Style Control (TAB)"
                      : "Ocultar Style Control e expandir teclado (TAB)"
                  }
                  onClick={onToggleStyleControl}
                >
                  <span className={`hw-led ${styleControlHidden ? "on" : ""}`} />
                </button>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">STOP</span>
                <button
                  type="button"
                  aria-label="Stop"
                  className="hw-btn"
                  title="Parar acompanhamento"
                  onClick={onStopPlayback}
                />
              </div>
            </div>
          </div>

          {/* CENTER LCD COLUMN */}
          <div className="hw-col-center">
            <div className="hw-yamaha-brand" aria-label="PiangoTech">
              <span>PIANGOTECH</span>
            </div>

            <div className="hw-lcd-bezel">
              <div className="skin-lcd" role="region" aria-label="Visor LCD do Arranjador">
                <div className="skin-lcd-header">
                  <div className="skin-lcd-style-row">
                    <button
                      type="button"
                      className="skin-lcd-step-btn"
                      disabled={!canStepStyle}
                      onClick={onPrevStyle}
                      title="Ritmo anterior"
                    >
                      <ChevronLeft size={12} />
                    </button>
                    <div className="skin-lcd-style-info" title={styleName}>
                      <span className="skin-lcd-style-name">{styleName}</span>
                      <span className="skin-lcd-style-sub">
                        {activeStyle?.category || arranger.source_format?.toUpperCase() || "READY"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="skin-lcd-step-btn"
                      disabled={!canStepStyle}
                      onClick={onNextStyle}
                      title="Próximo ritmo"
                    >
                      <ChevronRight size={12} />
                    </button>
                  </div>

                  <div className="skin-lcd-right-badges">
                    <span className="skin-lcd-chord" title="Acorde detectado">
                      {arranger.detected_chord || "—"}
                    </span>
                    <button
                      type="button"
                      className={`skin-lcd-bpm-btn ${arranger.tempo_locked ? "is-locked" : ""}`}
                      onClick={onTempoLockToggle}
                      title={
                        arranger.tempo_locked
                          ? "Tempo travado (clique para destravar)"
                          : "Travar tempo"
                      }
                    >
                      {arranger.tempo_locked ? <Lock size={10} /> : <Unlock size={10} />}
                      <span>{arranger.bpm}</span>
                    </button>
                  </div>
                </div>

                <div className="skin-lcd-subbar">
                  <div className="skin-lcd-beats" aria-label="Compassos">
                    {[0, 1, 2, 3].map((b) => (
                      <span
                        key={b}
                        className={`skin-lcd-beat-dot ${b === 0 ? "is-downbeat" : ""} ${
                          activeBeat === b ? "is-lit" : ""
                        }`}
                      />
                    ))}
                    <span className="skin-lcd-section-badge">
                      {arranger.pending_section
                        ? `${arranger.active_section} → ${arranger.pending_section}`
                        : arranger.active_section}
                    </span>
                  </div>

                  <div className="skin-lcd-tabs" role="tablist">
                    {(["main", "voices", "mixer"] as LcdTab[]).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={lcdTab === tab}
                        className={`skin-lcd-tab ${lcdTab === tab ? "active" : ""}`}
                        onClick={() => setLcdTab(tab)}
                      >
                        {tab === "main" ? "MAIN" : tab === "voices" ? "AJUSTES" : "MIXER"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="skin-lcd-body">
                  {lcdTab === "main" && (
                    <div className="skin-lcd-main-grid">
                      <div className="skin-lcd-voice-card">
                        <div className="skin-lcd-voice-card-head">
                          <span className="skin-lcd-label">UPPER 1 (PESQUISAR TIMBRE)</span>
                          <button
                            type="button"
                            className="skin-lcd-chip skin-lcd-import-inst-btn"
                            onClick={onPickInstrumentDialog}
                            title="Importar timbre .Instrument para Upper 1"
                          >
                            <FolderOpen size={10} /> + .Instrument
                          </button>
                        </div>
                        <div className="skin-lcd-voice-picker">
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            onClick={() => stepUpper1(-1)}
                            title="Timbre anterior"
                          >
                            <ChevronLeft size={11} />
                          </button>
                          <SearchableSelect
                            ariaLabel="Upper 1 Voice"
                            className="skin-lcd-searchable"
                            usePortal
                            value={String(arranger.upper1_instrument)}
                            onChange={(val) => onVoiceChange("upper1", Number(val))}
                            searchPlaceholder="Pesquisar timbre Upper 1..."
                            options={upper1Options}
                          />
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            onClick={() => stepUpper1(1)}
                            title="Próximo timbre"
                          >
                            <ChevronRight size={11} />
                          </button>
                        </div>
                      </div>

                      <div className="skin-lcd-pair-row">
                        <div className="skin-lcd-mini-field">
                          <span className="skin-lcd-label">UPPER 2</span>
                          <SearchableSelect
                            ariaLabel="Upper 2 Voice"
                            className="skin-lcd-searchable"
                            usePortal
                            value={
                              arranger.upper2_instrument === null
                                ? ""
                                : String(arranger.upper2_instrument)
                            }
                            onChange={(val) =>
                              onVoiceChange("upper2", val === "" ? null : Number(val))
                            }
                            searchPlaceholder="Pesquisar Upper 2..."
                            options={optionalVoiceOptions}
                          />
                        </div>
                        <div className="skin-lcd-mini-field">
                          <span className="skin-lcd-label">LOWER</span>
                          <SearchableSelect
                            ariaLabel="Lower Voice"
                            className="skin-lcd-searchable"
                            usePortal
                            value={
                              arranger.lower_instrument === null
                                ? ""
                                : String(arranger.lower_instrument)
                            }
                            onChange={(val) =>
                              onVoiceChange("lower", val === "" ? null : Number(val))
                            }
                            searchPlaceholder="Pesquisar Lower..."
                            options={optionalVoiceOptions}
                          />
                        </div>
                      </div>

                      <div className="skin-lcd-quick-row">
                        <div
                          className="skin-lcd-split-group"
                          title="Ponto de divisão (linha vermelha do teclado)"
                        >
                          <button
                            type="button"
                            className={`skin-lcd-chip ${arranger.split_enabled ? "active" : ""}`}
                            onClick={() =>
                              onVoiceChange("split", null, null, !arranger.split_enabled)
                            }
                          >
                            Split
                          </button>
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            disabled={!arranger.split_enabled || arranger.split_key <= 36}
                            onClick={() =>
                              onVoiceChange("split", null, Math.max(36, arranger.split_key - 1))
                            }
                            title="Mover linha vermelha para a esquerda"
                          >
                            <ChevronLeft size={10} />
                          </button>
                          <span className="skin-lcd-split-note">
                            {midiToNoteName(arranger.split_key)}
                          </span>
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            disabled={!arranger.split_enabled || arranger.split_key >= 84}
                            onClick={() =>
                              onVoiceChange("split", null, Math.min(84, arranger.split_key + 1))
                            }
                            title="Mover linha vermelha para a direita"
                          >
                            <ChevronRight size={10} />
                          </button>
                        </div>

                        <div className="skin-lcd-inline-step" title="Oitava do Upper">
                          <span className="skin-lcd-inline-tag">Oct</span>
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            onClick={() =>
                              onVoiceChange(
                                "split",
                                null,
                                null,
                                null,
                                null,
                                null,
                                Math.max(-2, arranger.upper_octave - 1),
                              )
                            }
                          >
                            -
                          </button>
                          <span className="skin-lcd-inline-val">
                            {arranger.upper_octave > 0
                              ? `+${arranger.upper_octave}`
                              : arranger.upper_octave}
                          </span>
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            onClick={() =>
                              onVoiceChange(
                                "split",
                                null,
                                null,
                                null,
                                null,
                                null,
                                Math.min(2, arranger.upper_octave + 1),
                              )
                            }
                          >
                            +
                          </button>
                        </div>

                        <div className="skin-lcd-inline-step" title="Transpose">
                          <span className="skin-lcd-inline-tag">Tr</span>
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            onClick={() =>
                              onVoiceChange(
                                "split",
                                null,
                                null,
                                null,
                                null,
                                null,
                                null,
                                Math.max(-12, arranger.transpose - 1),
                              )
                            }
                          >
                            -
                          </button>
                          <span className="skin-lcd-inline-val">
                            {arranger.transpose > 0 ? `+${arranger.transpose}` : arranger.transpose}
                          </span>
                          <button
                            type="button"
                            className="skin-lcd-mini-btn"
                            onClick={() =>
                              onVoiceChange(
                                "split",
                                null,
                                null,
                                null,
                                null,
                                null,
                                null,
                                Math.min(12, arranger.transpose + 1),
                              )
                            }
                          >
                            +
                          </button>
                        </div>

                        <button
                          type="button"
                          className="skin-lcd-chip"
                          onClick={onPanic}
                          title="Parar todas as notas (All Notes Off)"
                        >
                          Panic
                        </button>
                      </div>

                      <div className="skin-lcd-vel-wrap">
                        <div className="skin-lcd-vel-row">
                          <span className="skin-lcd-label">VEL</span>
                          <select
                            aria-label="Modo da curva de velocidade"
                            className="skin-lcd-select skin-lcd-vel-select"
                            disabled={!velocitySettingsReady}
                            value={velMode}
                            onChange={(e) =>
                              handleInlineVelocityMode(
                                e.target.value as "default" | "fixed" | "custom",
                              )
                            }
                          >
                            <option value="default">Padrão</option>
                            <option value="fixed">Fixa</option>
                            <option value="custom">Personalizada</option>
                          </select>
                          {velMode === "default" && (
                            <span className="skin-lcd-vel-hint">Dinâmica MIDI</span>
                          )}
                          {velMode === "fixed" && (
                            <>
                              <input
                                type="range"
                                min={0}
                                max={MAX_VELOCITY_PERCENT}
                                step={1}
                                value={velFixedPct}
                                aria-label="Velocidade fixa"
                                className="skin-lcd-vel-slider"
                                disabled={!velocitySettingsReady}
                                onChange={(e) => handleInlineFixedSlider(Number(e.target.value))}
                              />
                              <span className="skin-lcd-vel-pct">{velFixedPct}%</span>
                            </>
                          )}
                        </div>
                        {velMode === "custom" && (
                          <div className="skin-lcd-vel-custom-grid" aria-label="Curva personalizada">
                            {(
                              [
                                ["Lo", "Lo — toque suave", 0],
                                ["Mid", "Mid — toque médio", 1],
                                ["Hi", "Hi — toque forte", 2],
                              ] as const
                            ).map(([shortLabel, ariaLabel, idx]) => (
                              <label key={shortLabel} className="skin-lcd-vel-node">
                                <span className="skin-lcd-vel-node-head">
                                  <span>{shortLabel}</span>
                                  <span>{velCustomNodes[idx]}%</span>
                                </span>
                                <input
                                  type="range"
                                  min={0}
                                  max={MAX_VELOCITY_PERCENT}
                                  step={1}
                                  value={velCustomNodes[idx]}
                                  aria-label={ariaLabel}
                                  className="skin-lcd-vel-slider"
                                  disabled={!velocitySettingsReady}
                                  onChange={(e) =>
                                    handleInlineCustomNode(idx, Number(e.target.value))
                                  }
                                />
                              </label>
                            ))}
                          </div>
                        )}
                      </div>

                      {onChordSelect && (
                        <div className="skin-lcd-handsfree-wrap">
                          <button
                            type="button"
                            className={`skin-lcd-handsfree-toggle ${handsFreeOpen ? "open" : ""}`}
                            aria-expanded={handsFreeOpen}
                            onClick={() => setHandsFreeOpen((prev) => !prev)}
                          >
                            <span>{handsFreeOpen ? "▾" : "▸"} Tocar sem as mãos</span>
                            <span className="skin-lcd-handsfree-chord">
                              {arranger.detected_chord || "C"}
                            </span>
                          </button>
                          {handsFreeOpen && (
                            <div className="skin-lcd-handsfree-panel" aria-label="Acordes rápidos">
                              {QUICK_CHORD_GROUPS.map((group) => (
                                <div key={group.title} className="skin-lcd-chord-group">
                                  <span className="skin-lcd-chord-group-lbl">{group.title}</span>
                                  <div className="skin-lcd-chord-grid">
                                    {group.chords.map((ch) => {
                                      const isActive =
                                        arranger.detected_chord_root === ch.rootPc &&
                                        arranger.detected_chord_quality.toLowerCase() ===
                                          ch.quality.toLowerCase();
                                      return (
                                        <button
                                          key={ch.label}
                                          type="button"
                                          className={`skin-lcd-chord-btn ${isActive ? "active" : ""}`}
                                          aria-pressed={isActive}
                                          onClick={() => onChordSelect(ch.rootPc, ch.quality)}
                                        >
                                          {ch.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {arranger.ots_presets && arranger.ots_presets.length > 0 && (
                        <div className="skin-lcd-ots-row">
                          {arranger.ots_presets.slice(0, 4).map((ots) => (
                            <button
                              key={ots.index}
                              type="button"
                              className={`skin-lcd-ots-btn ${
                                activeOtsIndex === ots.index ? "active" : ""
                              }`}
                              onClick={() => {
                                setActiveOtsIndex(ots.index);
                                onApplyOts(ots.index);
                              }}
                              title={ots.name}
                            >
                              OTS {ots.index + 1}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {lcdTab === "voices" && (
                    <div className="skin-lcd-voices-tab">
                      <div className="skin-lcd-pair-row">
                        <div className="skin-lcd-mini-field">
                          <span className="skin-lcd-label">PONTO DE SPLIT</span>
                          <select
                            className="skin-lcd-select"
                            value={String(arranger.split_key)}
                            onChange={(e) => onVoiceChange("split", null, Number(e.target.value))}
                          >
                            {Array.from({ length: 37 }, (_, i) => 36 + i).map((midi) => (
                              <option key={midi} value={midi}>
                                {midiToNoteName(midi)} ({midi})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="skin-lcd-mini-field">
                          <span className="skin-lcd-label">MODO DE ACORDE</span>
                          <select
                            className="skin-lcd-select"
                            value={arranger.chord_mode || "fingered_3_7"}
                            onChange={(e) =>
                              onVoiceChange(
                                "split",
                                null,
                                null,
                                null,
                                null,
                                null,
                                null,
                                null,
                                e.target.value,
                              )
                            }
                          >
                            {CHORD_MODES.map((cm) => (
                              <option key={cm.value} value={cm.value}>
                                {cm.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="skin-lcd-quick-row">
                        <button
                          type="button"
                          className={`skin-lcd-chip ${sustainOn ? "active" : ""}`}
                          onClick={onToggleSustain}
                        >
                          Sustain {sustainOn ? "ON" : "OFF"}
                        </button>
                        <button
                          type="button"
                          className="skin-lcd-chip"
                          onClick={() => onVoiceChange("split", null, null, null, null, null, 0, 0)}
                          title="Zerar Octave e Transpose"
                        >
                          Zerar Oct/Tr
                        </button>
                        <button type="button" className="skin-lcd-chip" onClick={onTogglePlay}>
                          {arranger.rhythm_playing ? <Square size={9} /> : <Play size={9} />}
                          {arranger.rhythm_playing ? "Stop" : "Play"}
                        </button>
                      </div>
                    </div>
                  )}

                  {lcdTab === "mixer" && (
                    <div className="skin-lcd-mixer-tab">
                      <div className="skin-lcd-mixer-bars">
                        {TRACK_LABELS.map((label, slot) => {
                          const vol = arranger.track_volumes[slot] ?? 1;
                          return (
                            <div key={label} className="skin-lcd-mixer-col">
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.02}
                                value={vol}
                                aria-label={`Volume ${label}`}
                                className="skin-lcd-fader-input"
                                onChange={(e) => onTrackVolumeChange(slot, Number(e.target.value))}
                              />
                              <button
                                type="button"
                                className={`skin-lcd-mute-tag ${vol <= 0.01 ? "muted" : ""}`}
                                onClick={() => handleToggleTrackMute(slot)}
                                title={`Mutar/desmutar ${label}`}
                              >
                                {label}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      <div className="skin-lcd-quick-row">
                        <button
                          type="button"
                          className="skin-lcd-chip"
                          onClick={onPickSoundfontDialog}
                        >
                          <Sliders size={10} /> SF2: {arranger.soundfont_name || "Carregar"}
                        </button>
                        <button
                          type="button"
                          className="skin-lcd-chip"
                          onClick={() => onMasterVolumeChange(masterVolumeDb - 2)}
                        >
                          <VolumeX size={10} />
                        </button>
                        <span className="skin-lcd-chip-static">
                          {masterVolumeDb.toFixed(1)} dB
                        </span>
                        <button
                          type="button"
                          className="skin-lcd-chip"
                          onClick={() => onMasterVolumeChange(masterVolumeDb + 2)}
                        >
                          <Volume2 size={10} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* BELOW LCD: RESET TAP TEMPO | KEYBOARD SET 1-4 | STYLE TO KBD SET */}
            <div className="hw-below-lcd">
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">RESET<br />TAP TEMPO</span>
                <button
                  type="button"
                  aria-label="Reset Tempo"
                  className="hw-btn"
                  title={`Restaurar BPM original do ritmo (${originalBpm} BPM)`}
                  onClick={onResetTempo}
                />
              </div>

              <div className="hw-kbdset-group">
                <div className="hw-group-heading">
                  <span>KEYBOARD SET</span>
                </div>
                <div className="hw-grid-4">
                  {[0, 1, 2, 3].map((otsIdx) => {
                    const preset = (arranger.ots_presets ?? []).find((p) => p.index === otsIdx);
                    const isLit = activeOtsIndex === otsIdx && Boolean(preset);
                    return (
                      <div key={otsIdx} className="hw-ctrl-cell">
                        <span className="hw-lbl-num">{otsIdx + 1}</span>
                        <button
                          type="button"
                          aria-label={`Keyboard Set ${otsIdx + 1}`}
                          disabled={!preset}
                          className={`hw-btn ${isLit ? "is-lit" : ""}`}
                          title={preset ? `OTS ${otsIdx + 1}: ${preset.name}` : `Keyboard Set ${otsIdx + 1} (sem preset OTS)`}
                          onClick={() => {
                            setActiveOtsIndex(otsIdx);
                            onApplyOts(otsIdx);
                          }}
                        >
                          <span className={`hw-led ${isLit ? "on" : ""}`} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="hw-ctrl-cell">
                <span className="hw-lbl">STYLE TO<br />KBD SET</span>
                <button type="button" className="hw-btn" disabled title="Style to Kbd Set (não implementado)" />
              </div>
            </div>
          </div>

          {/* RIGHT CONTROLS COLUMN */}
          <div className="hw-col-right">
            <div className="hw-right-top-band">
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">SLIDER<br />MODE</span>
                <button type="button" className="hw-btn hw-btn-xs" disabled title="Slider Mode (não implementado)" />
              </div>
            </div>

            <div className="hw-right-main-grid">
              {/* DATA DIAL + EXIT / MENU */}
              <div className="hw-dial-zone">
                <span className="hw-lbl hw-dial-label">
                  {dialMode === "tempo"
                    ? "TEMPO"
                    : dialMode === "octave"
                      ? "OCTAVE"
                      : "TRANSPOSE"}
                </span>
                <div
                  className="hw-dial"
                  role="slider"
                  tabIndex={0}
                  aria-label={`Data Dial (${dialMode})`}
                  title={`Data Dial (${dialMode.toUpperCase()}): gire com a roda do mouse ou arraste`}
                  onWheel={(e) => {
                    e.preventDefault();
                    stepDial(e.deltaY < 0 ? 1 : -1);
                  }}
                  onPointerDown={(e) => {
                    const minVal = dialMode === "tempo" ? 40 : dialMode === "octave" ? -2 : -12;
                    const maxVal = dialMode === "tempo" ? 240 : dialMode === "octave" ? 2 : 12;
                    const pxPerUnit = dialMode === "tempo" ? 4 : dialMode === "octave" ? 24 : 18;
                    let exactVal =
                      dialMode === "tempo"
                        ? arranger.bpm
                        : dialMode === "octave"
                          ? arranger.upper_octave
                          : arranger.transpose;
                    let lastApplied = Math.round(exactVal);

                    startKnobDrag(e, (deltaPx) => {
                      exactVal = Math.max(minVal, Math.min(maxVal, exactVal + deltaPx / pxPerUnit));
                      const nextInt = Math.round(exactVal);
                      if (nextInt === lastApplied) return;
                      const diff = nextInt - lastApplied;
                      lastApplied = nextInt;
                      setDialAngle((prev) => prev + diff * 12);
                      if (dialMode === "tempo") {
                        onBpmChange(nextInt);
                      } else if (dialMode === "octave") {
                        onVoiceChange("split", null, null, null, null, null, nextInt, null);
                      } else {
                        onVoiceChange("split", null, null, null, null, null, null, nextInt);
                      }
                    });
                  }}
                >
                  <div className="hw-dial-rotator" style={{ transform: `rotate(${dialAngle}deg)` }}>
                    <span className="hw-dial-dimple" />
                  </div>
                </div>

                <div className="hw-exit-menu-row">
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl hw-lbl-md">EXIT</span>
                    <button
                      type="button"
                      aria-label="Exit"
                      className="hw-btn"
                      title="Encerrar PiangoTech"
                      onClick={onExitApp}
                    />
                  </div>
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl hw-lbl-md">MENU</span>
                    <button
                      type="button"
                      className="hw-menu-round-btn"
                      disabled
                      title="Menu (não implementado)"
                    />
                  </div>
                </div>
              </div>

              {/* MAIN / SLIDER / CHORD MUTE / DRUM MUTE / SETTING / PEDAL */}
              <div className="hw-right-btn-stack">
                <div className="hw-grid-2">
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">MAIN</span>
                    <button
                      type="button"
                      aria-label="Main Panel"
                      aria-pressed={leftWingMode === "speaker"}
                      className={`hw-btn hw-btn-sm ${leftWingMode === "speaker" ? "is-lit" : ""}`}
                      onClick={() => setLeftWingMode("speaker")}
                    >
                      <span className={`hw-led ${leftWingMode === "speaker" ? "on" : ""}`} />
                    </button>
                  </div>
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">SLIDER</span>
                    <button
                      type="button"
                      aria-label="Slider Panel"
                      aria-pressed={leftWingMode === "sliders"}
                      className={`hw-btn hw-btn-sm ${leftWingMode === "sliders" ? "is-lit" : ""}`}
                      onClick={() => setLeftWingMode("sliders")}
                    >
                      <span className={`hw-led ${leftWingMode === "sliders" ? "on" : ""}`} />
                    </button>
                  </div>
                </div>

                <div className="hw-grid-2">
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">CHORD<br />MUTE</span>
                    <button
                      type="button"
                      aria-label="Chord Mute"
                      aria-pressed={isChordMuted}
                      className={`hw-btn hw-btn-sm ${isChordMuted ? "is-lit" : ""}`}
                      onClick={handleToggleChordMute}
                    >
                      <span className={`hw-led ${isChordMuted ? "on" : ""}`} />
                    </button>
                  </div>
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">DRUM<br />MUTE</span>
                    <button
                      type="button"
                      aria-label="Drum Mute"
                      aria-pressed={isDrumMuted}
                      className={`hw-btn hw-btn-sm ${isDrumMuted ? "is-lit" : ""}`}
                      onClick={handleToggleDrumMute}
                    >
                      <span className={`hw-led ${isDrumMuted ? "on" : ""}`} />
                    </button>
                  </div>
                </div>

                <div className="hw-grid-2">
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">SETTING</span>
                    <button
                      type="button"
                      aria-label="Setting"
                      disabled={!velocitySettingsReady}
                      className="hw-btn hw-btn-sm"
                      title="Abrir Ajustes no visor"
                      onClick={() => setLcdTab("voices")}
                    />
                  </div>
                  <div className="hw-ctrl-cell">
                    <span className="hw-lbl">PEDAL</span>
                    <button
                      type="button"
                      aria-label="Pedal Sustain"
                      aria-pressed={sustainOn}
                      className={`hw-btn hw-btn-sm ${sustainOn ? "is-lit" : ""}`}
                      onClick={onToggleSustain}
                    >
                      <span className={`hw-led ${sustainOn ? "on" : ""}`} />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* LOCK / TEMPO / OCTAVE / TRANSPOSE */}
            <div className="hw-grid-4 hw-right-bottom-row">
              <div className="hw-ctrl-cell">
                <span className="hw-lbl hw-lbl-icon">
                  <Lock size={9} />
                </span>
                <button
                  type="button"
                  aria-label="Tempo Lock"
                  aria-pressed={arranger.tempo_locked}
                  className={`hw-btn hw-btn-sm ${arranger.tempo_locked ? "is-lit" : ""}`}
                  onClick={onTempoLockToggle}
                >
                  <span className={`hw-led ${arranger.tempo_locked ? "on" : ""}`} />
                </button>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">TEMPO</span>
                <button
                  type="button"
                  aria-label="Tempo (Data Dial)"
                  aria-pressed={dialMode === "tempo"}
                  className={`hw-btn hw-btn-sm ${dialMode === "tempo" ? "is-lit" : ""}`}
                  onClick={() => setDialMode("tempo")}
                >
                  <span className={`hw-led ${dialMode === "tempo" ? "on" : ""}`} />
                </button>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">OCTAVE</span>
                <button
                  type="button"
                  aria-label="Octave (Data Dial)"
                  aria-pressed={dialMode === "octave"}
                  className={`hw-btn hw-btn-sm ${dialMode === "octave" ? "is-lit" : ""}`}
                  onClick={() => setDialMode("octave")}
                >
                  <span className={`hw-led ${dialMode === "octave" ? "on" : ""}`} />
                </button>
              </div>
              <div className="hw-ctrl-cell">
                <span className="hw-lbl">TRANSPOSE</span>
                <button
                  type="button"
                  aria-label="Transpose (Data Dial)"
                  aria-pressed={dialMode === "transpose"}
                  className={`hw-btn hw-btn-sm ${dialMode === "transpose" ? "is-lit" : ""}`}
                  onClick={() => setDialMode("transpose")}
                >
                  <span className={`hw-led ${dialMode === "transpose" ? "on" : ""}`} />
                </button>
              </div>
            </div>

            <div className="hw-model-badge" aria-label="PT-SX900">
              <span className="hw-model-psr">PT-</span>
              <span className="hw-model-sx">SX</span>
              <span className="hw-model-900">900</span>
            </div>
          </div>
        </div>

        <div className="hw-wing hw-wing-right">
          <SpeakerGrille side="right" pulse={peakR} />
        </div>
      </div>

      {/* LOWER STYLE CONTROL STRIP (completely removed from DOM when TAB hides it) */}
      {!styleControlHidden && (
        <div className="hw-style-strip" data-testid="style-control-strip">
          {/* Joystick housing */}
          <div className="hw-joystick-well" title="Joystick (não implementado)">
            <div className="hw-joystick-slot" />
          </div>

          <div className="hw-style-strip-inner">
            {/* ACMP */}
            <div className="hw-sc-col">
              <span className="hw-sc-lbl">ACMP</span>
              <button
                type="button"
                aria-label="ACMP"
                aria-pressed={arranger.split_enabled}
                className={`hw-tall-btn ${arranger.split_enabled ? "is-lit" : ""}`}
                onClick={() => onVoiceChange("split", null, null, !arranger.split_enabled)}
              >
                <span className={`hw-led-bar ${arranger.split_enabled ? "on" : ""}`} />
              </button>
            </div>

            {/* LEFT STYLE CONTROL GROUP */}
            <div className="hw-sc-section">
              <div className="hw-sc-section-title">
                <span>STYLE CONTROL</span>
              </div>
              <div className="hw-sc-groups">
                {/* INTRO I II III */}
                <div className="hw-sc-group">
                  <span className="hw-sc-lbl">INTRO</span>
                  <div className="hw-sc-btn-row">
                    {[
                      { num: 1, roman: "I", key: "F2" },
                      { num: 2, roman: "II", key: "F3" },
                      { num: 3, roman: "III", key: "F4" },
                    ].map(({ num, roman, key }) => {
                      const sec = `Intro ${num}`;
                      const st = sectionState(sec);
                      return (
                        <button
                          key={sec}
                          type="button"
                          disabled={!st.exists}
                          aria-label={sec}
                          aria-keyshortcuts={key}
                          className={`hw-tall-btn ${st.active ? "is-lit" : ""} ${st.pending ? "is-pending" : ""}`}
                          title={st.exists ? `${sec} (${key})` : `${sec} (indisponível neste ritmo)`}
                          onClick={() => onSectionClick(sec)}
                        >
                          <span className={`hw-led-bar ${st.pending ? "pending" : st.active ? "on" : ""}`} />
                          <span className="hw-tall-glyph">{roman}</span>
                          <span className="hw-sc-kbd">{key}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* VARIATION A B C D */}
                <div className="hw-sc-group">
                  <span className="hw-sc-lbl">VARIATION</span>
                  <div className="hw-sc-btn-row">
                    {[
                      { num: 1, letter: "A", key: "F5" },
                      { num: 2, letter: "B", key: "F6" },
                      { num: 3, letter: "C", key: undefined },
                      { num: 4, letter: "D", key: undefined },
                    ].map(({ num, letter, key }) => {
                      const sec = `Variation ${num}`;
                      const st = sectionState(sec);
                      return (
                        <button
                          key={sec}
                          type="button"
                          disabled={!st.exists}
                          aria-label={sec}
                          aria-keyshortcuts={key}
                          className={`hw-tall-btn ${st.active ? "is-lit" : ""} ${st.pending ? "is-pending" : ""}`}
                          title={
                            st.exists
                              ? key
                                ? `${sec} (${key})`
                                : sec
                              : `${sec} (indisponível neste ritmo)`
                          }
                          onClick={() => onSectionClick(sec)}
                        >
                          <span className={`hw-led-bar ${st.pending ? "pending" : st.active ? "on" : ""}`} />
                          <span className="hw-tall-glyph">{letter}</span>
                          {key && <span className="hw-sc-kbd">{key}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* BREAK */}
                <div className="hw-sc-group">
                  <span className="hw-sc-lbl">BREAK</span>
                  <div className="hw-sc-btn-row">
                    {(() => {
                      const st = sectionState("Break");
                      return (
                        <button
                          type="button"
                          disabled={!st.exists}
                          aria-label="Break"
                          className={`hw-tall-btn ${st.active ? "is-lit" : ""} ${st.pending ? "is-pending" : ""}`}
                          title={st.exists ? "Break" : "Break (indisponível neste ritmo)"}
                          onClick={() => onSectionClick("Break")}
                        >
                          <span className={`hw-led-bar ${st.pending ? "pending" : st.active ? "on" : ""}`} />
                          <span className="hw-tall-glyph">//</span>
                        </button>
                      );
                    })()}
                  </div>
                </div>

                {/* SYNC STOP / SYNC START */}
                <div className="hw-sc-group">
                  <div className="hw-sc-btn-row hw-sc-sync-row">
                    <div className="hw-sc-mini-col">
                      <span className="hw-sc-lbl">SYNC<br />STOP</span>
                      <button
                        type="button"
                        disabled
                        aria-label="Sync Stop"
                        className="hw-tall-btn hw-tall-btn-light"
                        title="Sync Stop (não implementado)"
                      />
                    </div>
                    <div className="hw-sc-mini-col">
                      <span className="hw-sc-lbl">SYNC<br />START</span>
                      <button
                        type="button"
                        aria-label="Sync Start"
                        aria-pressed={arranger.sync_start}
                        className={`hw-tall-btn hw-tall-btn-light ${arranger.sync_start ? "is-lit" : ""}`}
                        onClick={() => onTransportFlag("sync_start", !arranger.sync_start)}
                      >
                        <span className={`hw-led-bar ${arranger.sync_start ? "on" : ""}`} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* START / STOP */}
                <div className="hw-sc-group">
                  <span className="hw-sc-lbl">START/STOP</span>
                  <div className="hw-sc-btn-row">
                    <button
                      type="button"
                      aria-label="Start / Stop"
                      aria-keyshortcuts="F1"
                      aria-pressed={arranger.rhythm_playing}
                      className={`hw-tall-btn hw-tall-btn-light hw-tall-btn-start ${
                        arranger.rhythm_playing ? "is-lit" : ""
                      }`}
                      title={arranger.rhythm_playing ? "Parar ritmo (F1)" : "Iniciar ritmo (F1)"}
                      onClick={onTogglePlay}
                    >
                      <span className={`hw-led-bar ${arranger.rhythm_playing ? "on" : ""}`} />
                      <span className="hw-tall-glyph hw-tall-glyph-play">▶/■</span>
                      <span className="hw-sc-kbd">F1</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* CHORD SCAN */}
            <div className="hw-sc-group">
              <span className="hw-sc-lbl">CHORD SCAN</span>
              <div className="hw-sc-btn-row">
                <div className="hw-sc-mini-col">
                  <span className="hw-sc-sublbl">LOWER</span>
                  <button
                    type="button"
                    aria-label="Chord Scan Lower"
                    aria-pressed={arranger.chord_scan_lower}
                    className={`hw-tall-btn hw-tall-btn-narrow ${arranger.chord_scan_lower ? "is-lit" : ""}`}
                    onClick={() =>
                      onVoiceChange("split", null, null, null, !arranger.chord_scan_lower, null)
                    }
                  >
                    <span className={`hw-led-bar ${arranger.chord_scan_lower ? "on" : ""}`} />
                  </button>
                </div>
                <div className="hw-sc-mini-col">
                  <span className="hw-sc-sublbl">UPPER</span>
                  <button
                    type="button"
                    aria-label="Chord Scan Upper"
                    aria-pressed={arranger.chord_scan_upper}
                    className={`hw-tall-btn hw-tall-btn-narrow ${arranger.chord_scan_upper ? "is-lit" : ""}`}
                    onClick={() =>
                      onVoiceChange("split", null, null, null, null, !arranger.chord_scan_upper)
                    }
                  >
                    <span className={`hw-led-bar ${arranger.chord_scan_upper ? "on" : ""}`} />
                  </button>
                </div>
              </div>
            </div>

            {/* MIC / MIDI */}
            <div className="hw-sc-group">
              <span className="hw-sc-lbl">&nbsp;</span>
              <div className="hw-sc-btn-row">
                <div className="hw-sc-mini-col">
                  <span className="hw-sc-sublbl">MIC</span>
                  <button type="button" disabled className="hw-tall-btn hw-tall-btn-narrow" title="Mic (não implementado)" />
                </div>
                <div className="hw-sc-mini-col">
                  <span className="hw-sc-sublbl">MIDI</span>
                  <button type="button" disabled className="hw-tall-btn hw-tall-btn-narrow" title="MIDI (não implementado)" />
                </div>
              </div>
            </div>

            {/* RIGHT STYLE CONTROL GROUP: FILL A-D | ENDING I-III */}
            <div className="hw-sc-section">
              <div className="hw-sc-section-title">
                <span>STYLE CONTROL</span>
              </div>
              <div className="hw-sc-groups">
                <div className="hw-sc-group">
                  <span className="hw-sc-lbl">FILL</span>
                  <div className="hw-sc-btn-row">
                    {[
                      { num: 1, letter: "A", key: "1" },
                      { num: 2, letter: "B", key: "2" },
                      { num: 3, letter: "C", key: "3" },
                      { num: 4, letter: "D", key: "4" },
                    ].map(({ num, letter, key }) => {
                      const sec = `Fill ${num}`;
                      const st = sectionState(sec);
                      return (
                        <button
                          key={sec}
                          type="button"
                          disabled={!st.exists}
                          aria-label={sec}
                          aria-keyshortcuts={key}
                          className={`hw-tall-btn ${st.active ? "is-lit" : ""} ${st.pending ? "is-pending" : ""}`}
                          title={st.exists ? `${sec} (${key})` : `${sec} (indisponível neste ritmo)`}
                          onClick={() => onSectionClick(sec)}
                        >
                          <span className={`hw-led-bar ${st.pending ? "pending" : st.active ? "on" : ""}`} />
                          <span className="hw-tall-glyph">{letter}</span>
                          <span className="hw-sc-kbd">{key}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="hw-sc-group">
                  <span className="hw-sc-lbl">ENDING</span>
                  <div className="hw-sc-btn-row">
                    {[
                      { num: 1, roman: "I" },
                      { num: 2, roman: "II" },
                      { num: 3, roman: "III" },
                    ].map(({ num, roman }) => {
                      const sec = `Ending ${num}`;
                      const st = sectionState(sec);
                      return (
                        <button
                          key={sec}
                          type="button"
                          disabled={!st.exists}
                          aria-label={sec}
                          className={`hw-tall-btn ${st.active ? "is-lit" : ""} ${st.pending ? "is-pending" : ""}`}
                          title={
                            !st.exists
                              ? `${sec} (indisponível neste ritmo)`
                              : st.active || st.pending
                                ? `${sec} — clique novamente para cancelar finalização`
                                : sec
                          }
                          onClick={() => onSectionClick(sec)}
                        >
                          <span className={`hw-led-bar ${st.pending ? "pending" : st.active ? "on" : ""}`} />
                          <span className="hw-tall-glyph">{roman}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PIANO KEYBOARD (identically styled, expands when Style Control is hidden via TAB) */}
      <div className="skin-keyboard-dock">
        <VirtualKeyboard
          activeNotes={activeNotes}
          extendedRange={false}
          splitKey={arranger.split_key}
          splitEnabled={arranger.split_enabled}
          skinMode
          onNoteOn={onNoteOn}
          onNoteOff={onNoteOff}
        />
      </div>
    </div>
  );
}
