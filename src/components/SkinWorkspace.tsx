import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Lock,
  Play,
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
import type { LoadedSkinBundle, SkinControlDef, SkinHeader } from "../skins/skinTypes";
import type { MidiConfig, MusicPackageSummary } from "../types/engine";
import { SearchableSelect } from "./SearchableSelect";
import { VirtualKeyboard } from "./VirtualKeyboard";

export interface SkinWorkspaceProps {
  skin: LoadedSkinBundle;
  arranger: MusicPackageSummary;
  midiConfig: MidiConfig;
  masterVolumeDb: number;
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
type LcdTab = "main" | "voices" | "mixer";

const TRACK_LABELS = ["Drum", "Perc", "Bass", "Acc 1", "Acc 2", "Acc 3", "Acc 4", "Acc 5"];
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${octave}`;
}

const DISABLED_CONTROL_LABELS: Record<number, string> = {
  11: "DNC (não implementado)",
  12: "After Touch (não implementado)",
  40: "Set (não implementado)",
  42: "Record (não implementado)",
  43: "Metronome (não implementado)",
  44: "MIDI (não implementado)",
  45: "Mic (não implementado)",
  46: "Mic FX (não implementado)",
  50: "Keyboard Sounds On/Off (não implementado)",
  53: "Keyboard Sounds Select (não implementado)",
  60: "Joystick (não implementado)",
  61: "Ribbon (não implementado)",
  80: "Mode (não implementado)",
  81: "Menu (não implementado)",
  83: "Power (não implementado)",
  85: "Effect (não implementado)",
  96: "Pad (não implementado)",
  120: "Shortcut Bank (não implementado)",
  121: "Shortcut (não implementado)",
  138: "My Setting (não implementado)",
  139: "Style to Kbd Set (não implementado)",
  141: "Quarter Tone / Scale (não implementado)",
  150: "FX Volume (não implementado)",
  160: "Fade In/Out (não implementado)",
  176: "Balance (não implementado)",
  177: "Mic Volume (não implementado)",
  180: "Slider Mode (não implementado)",
  195: "X-Fader (não implementado)",
  196: "Player 1 Select (não implementado)",
  197: "Player 1 (não implementado)",
  198: "Player 2 Select (não implementado)",
  199: "Player 2 (não implementado)",
};

const CHORD_MODES = [
  { value: "fingered_3_7", label: "Fingered (3-7)" },
  { value: "fingered", label: "Fingered" },
  { value: "one_finger", label: "One Finger" },
  { value: "full_keyboard", label: "Full Keyboard" },
];

export function SkinWorkspace({
  skin,
  arranger,
  midiConfig,
  masterVolumeDb,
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
  onToggleSustain,
  onPanic,
  onPrevStyle,
  onNextStyle,
  onPickInstrumentDialog,
  onPickSoundfontDialog,
  onOpenVelocitySettings,
  onNoteOn,
  onNoteOff,
}: SkinWorkspaceProps) {
  const [activePartIndex, setActivePartIndex] = useState<number>(0);
  const [dialMode, setDialMode] = useState<DialMode>("tempo");
  const [lcdTab, setLcdTab] = useState<LcdTab>("main");
  const [activeOtsIndex, setActiveOtsIndex] = useState<number | null>(null);
  const [dialAngle, setDialAngle] = useState<number>(0);

  // Derived velocity curve state (matches VelocitySettings.tsx exactly)
  const velCurve = midiConfig.velocity_curve;
  const isVelDefault = JSON.stringify(velCurve) === JSON.stringify(DEFAULT_VELOCITY_CURVE);
  const isVelFixed = velCurve.length === 2 && velCurve[0][1] === velCurve[1][1];
  const velMode: "default" | "fixed" | "custom" = isVelDefault
    ? "default"
    : isVelFixed
      ? "fixed"
      : "custom";
  const velFixedPct = isVelFixed
    ? Math.max(0, Math.min(MAX_VELOCITY_PERCENT, Math.round((velCurve[0][1] / MAX_VELOCITY_SCALE) * MAX_VELOCITY_PERCENT)))
    : 50;
  const [lastFixedPct, setLastFixedPct] = useState<number>(velFixedPct);

  const handleInlineVelocityMode = useCallback(
    (nextMode: "default" | "fixed" | "custom") => {
      if (nextMode === "custom") {
        onOpenVelocitySettings();
        return;
      }
      const pct = nextMode === "fixed" ? (isVelFixed ? velFixedPct : lastFixedPct) : 50;
      onVelocityCurveChange(velocityCurveFor(nextMode, [50, 50, 50], pct));
    },
    [isVelFixed, velFixedPct, lastFixedPct, onOpenVelocitySettings, onVelocityCurveChange],
  );

  const handleInlineFixedSlider = useCallback(
    (pct: number) => {
      const clamped = Math.max(0, Math.min(MAX_VELOCITY_PERCENT, Math.round(pct)));
      setLastFixedPct(clamped);
      onVelocityCurveChange(velocityCurveFor("fixed", [50, 50, 50], clamped));
    },
    [onVelocityCurveChange],
  );

  // Remember non-zero track volumes for mute/unmute toggles
  const savedTrackVolsRef = useRef<number[]>([1, 1, 1, 1, 1, 1, 1, 1]);
  const [imgNaturalSize, setImgNaturalSize] = useState<{ w: number; h: number } | null>(null);

  const activePart = skin.parts[activePartIndex] ?? skin.parts[0];
  const canCollapseStyleControl = activePart.header.lowerH > 0;
  const isStyleControlCollapsed = styleControlHidden && canCollapseStyleControl;
  const cropRatio = canCollapseStyleControl
    ? activePart.header.upperH / activePart.header.totalH
    : 1;
  const visibleControls = useMemo(
    () =>
      isStyleControlCollapsed
        ? activePart.controls.filter((c) => c.y1 < activePart.header.upperH)
        : activePart.controls,
    [activePart.controls, activePart.header.upperH, isStyleControlCollapsed],
  );
  const hasEmbeddedKeyboard = useMemo(
    () => activePart.controls.some((c) => c.id === 35),
    [activePart],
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
      if (next) {
        onVoiceChange("upper1", next.index);
      }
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

  const isDrumMuted = (arranger.track_volumes[0] ?? 1) <= 0.01 && (arranger.track_volumes[1] ?? 1) <= 0.01;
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

  const startCumulativeDrag = useCallback(
    (
      event: React.PointerEvent,
      onTotalDelta: (totalDeltaPx: number) => void,
    ) => {
      event.preventDefault();
      const target = event.currentTarget as HTMLElement;
      target.setPointerCapture?.(event.pointerId);
      const startX = event.clientX;
      const startY = event.clientY;

      const onMove = (e: PointerEvent) => {
        // Dragging UP or RIGHT increases value; DOWN or LEFT decreases value
        const totalDelta = (startY - e.clientY) + (e.clientX - startX) * 0.65;
        onTotalDelta(totalDelta);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [],
  );

  const renderLed = (
    control: SkinControlDef,
    header: SkinHeader,
    state: "off" | "active" | "pending",
  ) => {
    if (!header.ledEnabled || state === "off") return null;
    const led = control.led ?? header.defaultLed;
    const colors = control.colors ?? header.colors;
    const color = state === "pending" ? colors.secondary : colors.primary;

    return (
      <span
        className={`skin-led ${state === "pending" ? "skin-led-pending" : "skin-led-active"}`}
        style={{
          left: `${led.xPct}%`,
          top: `${led.yPct}%`,
          width: `${Math.max(10, led.wPct)}%`,
          height: `${Math.max(6, led.hPct)}%`,
          backgroundColor: color,
          boxShadow: `0 0 8px 2px ${color}`,
        }}
        aria-hidden="true"
      />
    );
  };

  const renderLcdContent = () => {
    const activeBeat = arranger.rhythm_playing ? (arranger.beat_position % 4) : -1;
    const styleName = activeStyle?.name || arranger.file_name || "Nenhum ritmo carregado";

    return (
      <div className="skin-lcd" role="region" aria-label="Visor LCD do Arranjador">
        {/* Top bar */}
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
              title={arranger.tempo_locked ? "Tempo travado (clique para destravar)" : "Travar tempo"}
            >
              {arranger.tempo_locked ? <Lock size={10} /> : <Unlock size={10} />}
              <span>{arranger.bpm}</span>
            </button>
          </div>
        </div>

        {/* Status / Beat + LCD Tabs */}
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

        {/* LCD Body */}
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
                    value={arranger.upper2_instrument === null ? "" : String(arranger.upper2_instrument)}
                    onChange={(val) => onVoiceChange("upper2", val === "" ? null : Number(val))}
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
                    value={arranger.lower_instrument === null ? "" : String(arranger.lower_instrument)}
                    onChange={(val) => onVoiceChange("lower", val === "" ? null : Number(val))}
                    searchPlaceholder="Pesquisar Lower..."
                    options={optionalVoiceOptions}
                  />
                </div>
              </div>

              <div className="skin-lcd-quick-row">
                <div className="skin-lcd-split-group" title="Ponto de divisão (linha vermelha do teclado)">
                  <button
                    type="button"
                    className={`skin-lcd-chip ${arranger.split_enabled ? "active" : ""}`}
                    onClick={() => onVoiceChange("split", null, null, !arranger.split_enabled)}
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
                      onVoiceChange("split", null, null, null, null, null, Math.max(-2, arranger.upper_octave - 1))
                    }
                  >
                    -
                  </button>
                  <span className="skin-lcd-inline-val">
                    {arranger.upper_octave > 0 ? `+${arranger.upper_octave}` : arranger.upper_octave}
                  </span>
                  <button
                    type="button"
                    className="skin-lcd-mini-btn"
                    onClick={() =>
                      onVoiceChange("split", null, null, null, null, null, Math.min(2, arranger.upper_octave + 1))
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
                      onVoiceChange("split", null, null, null, null, null, null, Math.max(-12, arranger.transpose - 1))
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
                      onVoiceChange("split", null, null, null, null, null, null, Math.min(12, arranger.transpose + 1))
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

              <div className="skin-lcd-vel-row">
                <span className="skin-lcd-label">VEL</span>
                <select
                  aria-label="Modo da curva de velocidade"
                  className="skin-lcd-select skin-lcd-vel-select"
                  disabled={!velocitySettingsReady}
                  value={velMode}
                  onChange={(e) =>
                    handleInlineVelocityMode(e.target.value as "default" | "fixed" | "custom")
                  }
                >
                  <option value="default">Padrão</option>
                  <option value="fixed">Fixa</option>
                  <option value="custom">Personalizada</option>
                </select>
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
                <button
                  type="button"
                  className="skin-lcd-chip"
                  disabled={!velocitySettingsReady}
                  onClick={onOpenVelocitySettings}
                  title="Abrir editor completo da curva de velocidade"
                >
                  Curva
                </button>
              </div>

              {arranger.ots_presets && arranger.ots_presets.length > 0 && (
                <div className="skin-lcd-ots-row">
                  {arranger.ots_presets.slice(0, 4).map((ots) => (
                    <button
                      key={ots.index}
                      type="button"
                      className={`skin-lcd-ots-btn ${activeOtsIndex === ots.index ? "active" : ""}`}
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
                      onVoiceChange("split", null, null, null, null, null, null, null, e.target.value)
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
                  disabled={!velocitySettingsReady}
                  onClick={onOpenVelocitySettings}
                >
                  Editor de Curva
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
                <button type="button" className="skin-lcd-chip" onClick={onPickSoundfontDialog}>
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
    );
  };

  const renderControl = (ctrl: SkinControlDef, ctrlIdx: number) => {
    const { gridW, totalH } = activePart.header;
    const baseStyle: React.CSSProperties = {
      left: `${(ctrl.x1 / gridW) * 100}%`,
      top: `${(ctrl.y1 / totalH) * 100}%`,
      width: `${((ctrl.x2 - ctrl.x1) / gridW) * 100}%`,
      height: `${((ctrl.y2 - ctrl.y1) / totalH) * 100}%`,
    };

    // 1. LCD Screen (31)
    if (ctrl.id === 31) {
      return (
        <div key={`lcd-${ctrlIdx}`} className="skin-control-lcd" style={baseStyle}>
          {renderLcdContent()}
        </div>
      );
    }

    // 2. Embedded Piano Keyboard (35) — for skins like Default.Skin that include keys inside the image
    if (ctrl.id === 35) {
      return (
        <div key={`kbd-${ctrlIdx}`} className="skin-control-kbd" style={baseStyle}>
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
      );
    }

    // 3. Master Volume Knob (175)
    if (ctrl.id === 175) {
      const norm = Math.max(0, Math.min(1, (masterVolumeDb + 36) / 42));
      const angle = -135 + norm * 270;
      return (
        <div
          key={`knob-vol-${ctrlIdx}`}
          className="skin-control skin-knob"
          style={baseStyle}
          role="slider"
          tabIndex={0}
          aria-label="Master Volume"
          aria-valuemin={-36}
          aria-valuemax={6}
          aria-valuenow={masterVolumeDb}
          title={`Master Volume: ${masterVolumeDb.toFixed(1)} dB (arraste para cima/baixo ou gire a roda do mouse)`}
          onWheel={(e) => {
            e.preventDefault();
            onMasterVolumeChange(masterVolumeDb + (e.deltaY < 0 ? 1.5 : -1.5));
          }}
          onPointerDown={(e) => {
            const startDb = masterVolumeDb;
            let lastApplied = startDb;
            startCumulativeDrag(e, (totalDelta) => {
              const nextDb = Math.max(-36, Math.min(6, Math.round((startDb + totalDelta * 0.28) * 2) / 2));
              if (nextDb !== lastApplied) {
                lastApplied = nextDb;
                onMasterVolumeChange(nextDb);
              }
            });
          }}
        >
          <div className="skin-knob-rotator" style={{ transform: `rotate(${angle}deg)` }}>
            <span className="skin-knob-pointer" />
          </div>
        </div>
      );
    }

    // 4. Data Dial / Value Wheel (179) — BPM (default), Octave, or Transpose
    if (ctrl.id === 179) {
      const dialValueLabel =
        dialMode === "tempo"
          ? `BPM: ${arranger.bpm}`
          : dialMode === "octave"
            ? `Octave: ${arranger.upper_octave}`
            : `Transpose: ${arranger.transpose}`;
      return (
        <div
          key={`dial-${ctrlIdx}`}
          className="skin-control skin-dial"
          style={baseStyle}
          role="slider"
          tabIndex={0}
          aria-label={`Data Dial (${dialMode})`}
          title={`Data Dial (${dialValueLabel}) — arraste ou use a roda do mouse`}
          onWheel={(e) => {
            e.preventDefault();
            stepDial(e.deltaY < 0 ? 1 : -1);
          }}
          onPointerDown={(e) => {
            const startVal =
              dialMode === "tempo"
                ? arranger.bpm
                : dialMode === "octave"
                  ? arranger.upper_octave
                  : arranger.transpose;
            const startAng = dialAngle;
            const pxPerStep = dialMode === "tempo" ? 5 : 22;
            let lastStep = 0;

            startCumulativeDrag(e, (totalDelta) => {
              const step = Math.round(totalDelta / pxPerStep);
              if (step === lastStep) return;
              lastStep = step;
              setDialAngle(startAng + step * 14);
              if (dialMode === "tempo") {
                onBpmChange(Math.max(40, Math.min(240, startVal + step)));
              } else if (dialMode === "octave") {
                const nextOct = Math.max(-2, Math.min(2, startVal + step));
                onVoiceChange("split", null, null, null, null, null, nextOct, null);
              } else {
                const nextTr = Math.max(-12, Math.min(12, startVal + step));
                onVoiceChange("split", null, null, null, null, null, null, nextTr);
              }
            });
          }}
        >
          <div className="skin-knob-rotator" style={{ transform: `rotate(${dialAngle}deg)` }}>
            <span className="skin-dial-dimple" />
          </div>
        </div>
      );
    }

    // 5. Vertical Mixer Faders (182..189 -> track slots 0..7)
    if (ctrl.id >= 182 && ctrl.id <= 189) {
      const slot = ctrl.id - 182;
      const vol = Math.max(0, Math.min(1, arranger.track_volumes[slot] ?? 1));
      const label = TRACK_LABELS[slot] ?? `Track ${slot + 1}`;
      return (
        <div
          key={`fader-${ctrl.id}-${ctrlIdx}`}
          className="skin-control skin-fader-v"
          style={baseStyle}
          role="slider"
          tabIndex={0}
          aria-label={`Fader ${label}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(vol * 100)}
          title={`${label}: ${Math.round(vol * 100)}%`}
          onPointerDown={(e) => {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const updateFromClientY = (clientY: number) => {
              const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
              onTrackVolumeChange(slot, Math.round(ratio * 50) / 50);
            };
            updateFromClientY(e.clientY);
            const onMove = (ev: PointerEvent) => updateFromClientY(ev.clientY);
            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          }}
        >
          <div
            className="skin-fader-thumb-v"
            style={{ bottom: `${vol * 78}%` }}
          >
            {skin.assets.sliderV ? (
              <img src={skin.assets.sliderV} alt="" className="skin-fader-img" draggable={false} />
            ) : (
              <span className="skin-fader-fallback" />
            )}
          </div>
        </div>
      );
    }

    // 6. Button / Multi-button grid
    const totalCells = Math.max(1, ctrl.count);
    const cols = Math.max(1, ctrl.cols);
    const rows = Math.max(1, ctrl.rows);

    return (
      <div
        key={`grp-${ctrl.id}-${ctrlIdx}`}
        className="skin-control-group"
        style={{
          ...baseStyle,
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
          gridTemplateRows: `repeat(${rows}, 1fr)`,
        }}
      >
        {Array.from({ length: totalCells }, (_, i) => {
          const itemIndex = ctrl.startIndex + i; // 1-based item index
          const cellSpec = resolveButtonSpec(ctrl, itemIndex, i);

          return (
            <button
              key={`${ctrl.id}-${itemIndex}`}
              type="button"
              disabled={cellSpec.disabled}
              aria-label={cellSpec.label}
              aria-pressed={cellSpec.ledState === "active" ? true : undefined}
              aria-keyshortcuts={cellSpec.shortcut}
              title={cellSpec.title}
              className={`skin-btn ${cellSpec.disabled ? "skin-btn-disabled" : "skin-btn-active-ctrl"}`}
              onClick={cellSpec.disabled ? undefined : cellSpec.onClick}
            >
              {renderLed(ctrl, activePart.header, cellSpec.ledState)}
              {cellSpec.shortcut && (
                <span className="skin-shortcut-badge" aria-hidden="true">
                  {cellSpec.shortcut}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const resolveButtonSpec = (
    ctrl: SkinControlDef,
    itemIndex: number,
    cellIndex: number,
  ): {
    label: string;
    title: string;
    disabled: boolean;
    ledState: "off" | "active" | "pending";
    shortcut?: string;
    onClick?: () => void;
  } => {
    const sectionSpec = (secName: string, shortcut?: string) => {
      const exists = !arranger.loaded || availableSections.has(secName);
      const isActive = arranger.active_section === secName;
      const isPending = arranger.pending_section === secName;
      const isEnding = secName.startsWith("Ending");
      const labelTitle = shortcut ? `${secName} (${shortcut})` : secName;
      return {
        label: secName,
        title: !exists
          ? `${secName} (indisponível neste ritmo)`
          : isEnding && (isActive || isPending)
            ? `${labelTitle} — clique novamente para cancelar finalização`
            : labelTitle,
        disabled: !exists,
        ledState: (isPending ? "pending" : isActive ? "active" : "off") as
          | "off"
          | "active"
          | "pending",
        shortcut,
        onClick: () => onSectionClick(secName),
      };
    };

    switch (ctrl.id) {
      case 70: // START / STOP (F1)
        return {
          label: "Start / Stop",
          title: arranger.rhythm_playing ? "Parar ritmo (F1)" : "Iniciar ritmo (F1)",
          disabled: false,
          ledState: arranger.rhythm_playing ? "active" : "off",
          shortcut: "F1",
          onClick: onTogglePlay,
        };

      case 56: {
        // On 2-button Yamaha layout (SX900), left (cell 0) is SYNC STOP (unimplemented), right (cell 1) is SYNC START.
        // On single-button layout (Default.Skin), startIndex === 1 is SYNC START, startIndex === 2 is SYNC STOP.
        const isSyncStart = ctrl.count === 2 ? cellIndex === 1 : itemIndex === 1;
        if (isSyncStart) {
          return {
            label: "Sync Start",
            title: "Sync Start",
            disabled: false,
            ledState: arranger.sync_start ? "active" : "off",
            onClick: () => onTransportFlag("sync_start", !arranger.sync_start),
          };
        }
        return {
          label: "Sync Stop",
          title: "Sync Stop (não implementado)",
          disabled: true,
          ledState: "off",
        };
      }

      case 91: {
        // INTRO I (F2), II (F3), III (F4)
        const introShortcuts: Record<number, string> = { 1: "F2", 2: "F3", 3: "F4" };
        return sectionSpec(`Intro ${itemIndex}`, introShortcuts[itemIndex]);
      }

      case 92: {
        // VARIATION A (F5), B (F6), C, D
        const varShortcuts: Record<number, string> = { 1: "F5", 2: "F6" };
        return sectionSpec(`Variation ${itemIndex}`, varShortcuts[itemIndex]);
      }

      case 93: // FILL A, B, C, D
        return sectionSpec(`Fill ${itemIndex}`);

      case 94: // BREAK
        return sectionSpec("Break");

      case 95: // ENDING I, II, III
        return sectionSpec(`Ending ${itemIndex}`);

      case 75: // AUTO FILL
        return {
          label: "Auto Fill",
          title: "Auto Fill",
          disabled: false,
          ledState: arranger.auto_fill ? "active" : "off",
          onClick: () => onTransportFlag("auto_fill", !arranger.auto_fill),
        };

      case 161: // ACMP
        return {
          label: "ACMP",
          title: "ACMP / Split do acompanhamento",
          disabled: false,
          ledState: arranger.split_enabled ? "active" : "off",
          onClick: () => onVoiceChange("split", null, null, !arranger.split_enabled),
        };

      case 51: // SPLIT / MIX
        return {
          label: "Split / Mix",
          title: "Ativar / desativar Split",
          disabled: false,
          ledState: arranger.split_enabled ? "active" : "off",
          onClick: () => onVoiceChange("split", null, null, !arranger.split_enabled),
        };

      case 55: // CHORD SCAN: LOWER (1) / UPPER (2)
        if (itemIndex === 1) {
          return {
            label: "Chord Scan Lower",
            title: "Chord Scan Lower",
            disabled: false,
            ledState: arranger.chord_scan_lower ? "active" : "off",
            onClick: () =>
              onVoiceChange("split", null, null, null, !arranger.chord_scan_lower, null),
          };
        }
        return {
          label: "Chord Scan Upper",
          title: "Chord Scan Upper",
          disabled: false,
          ledState: arranger.chord_scan_upper ? "active" : "off",
          onClick: () =>
            onVoiceChange("split", null, null, null, null, !arranger.chord_scan_upper),
        };

      case 41: // PEDAL (Sustain)
        return {
          label: "Pedal Sustain",
          title: "Pedal Sustain",
          disabled: false,
          ledState: sustainOn ? "active" : "off",
          onClick: onToggleSustain,
        };

      case 133: {
        // KEYBOARD SET / OTS 1..4
        const otsIdx = itemIndex - 1;
        const preset = (arranger.ots_presets ?? []).find((p) => p.index === otsIdx);
        return {
          label: `Keyboard Set ${itemIndex}`,
          title: preset ? `OTS ${itemIndex}: ${preset.name}` : `Keyboard Set ${itemIndex} (sem preset OTS)`,
          disabled: !preset,
          ledState: activeOtsIndex === otsIdx && preset ? "active" : "off",
          onClick: () => {
            setActiveOtsIndex(otsIdx);
            onApplyOts(otsIdx);
          },
        };
      }

      case 174: // LOCK (Tempo Lock)
        return {
          label: "Tempo Lock",
          title: "Travar / destravar Tempo",
          disabled: false,
          ledState: arranger.tempo_locked ? "active" : "off",
          onClick: onTempoLockToggle,
        };

      case 170: {
        // TEMPO (1), OCTAVE (2), TRANSPOSE (3) — selects Data Dial target
        const modeMap: Record<number, { mode: DialMode; label: string }> = {
          1: { mode: "tempo", label: "Tempo (Data Dial)" },
          2: { mode: "octave", label: "Octave (Data Dial)" },
          3: { mode: "transpose", label: "Transpose (Data Dial)" },
        };
        const spec = modeMap[itemIndex] ?? { mode: "tempo" as DialMode, label: "Tempo" };
        return {
          label: spec.label,
          title: `${spec.label} — selecione e gire o Data Dial`,
          disabled: false,
          ledState: dialMode === spec.mode ? "active" : "off",
          onClick: () => setDialMode(spec.mode),
        };
      }

      case 20: // TAB — toggle Style Control visibility
        return {
          label: "TAB (Ocultar/Mostrar Style Control)",
          title: styleControlHidden
            ? "Mostrar Style Control (TAB)"
            : "Ocultar Style Control e expandir teclado (TAB)",
          disabled: !canCollapseStyleControl,
          ledState: styleControlHidden ? "active" : "off",
          onClick: onToggleStyleControl,
        };

      case 97: // STOP (next to TAB) — stop accompaniment only
        return {
          label: "Stop",
          title: "Parar acompanhamento",
          disabled: false,
          ledState: "off",
          onClick: onStopPlayback,
        };

      case 82: // EXIT — close application cleanly
        return {
          label: "Exit",
          title: "Encerrar Piangutec",
          disabled: false,
          ledState: "off",
          onClick: onExitApp,
        };

      case 163: // RESET TAP TEMPO — exclusively restores original BPM of loaded rhythm
        return {
          label: "Reset Tempo",
          title: `Restaurar BPM original do ritmo (${originalBpm} BPM)`,
          disabled: false,
          ledState: "off",
          onClick: onResetTempo,
        };

      case 200: // MAIN (Part 0)
        return {
          label: "Main Panel",
          title: "Painel Principal (Main)",
          disabled: false,
          ledState: activePartIndex === 0 ? "active" : "off",
          onClick: () => setActivePartIndex(0),
        };

      case 201: {
        // SLIDER / PART N
        const targetPart = skin.parts[itemIndex] ? itemIndex : skin.partIndices.find((p) => p > 0);
        const exists = targetPart !== undefined && Boolean(skin.parts[targetPart]);
        return {
          label: `Painel ${targetPart ?? itemIndex}`,
          title: exists ? "Alternar para painel de Sliders / Mixer" : "Painel não disponível nesta skin",
          disabled: !exists,
          ledState: exists && activePartIndex === targetPart ? "active" : "off",
          onClick: () => {
            if (targetPart !== undefined) setActivePartIndex(targetPart);
          },
        };
      }

      case 165: // CHORD MUTE
        return {
          label: "Chord Mute",
          title: "Mutar/desmutar acompanhamento (Bass + Acc)",
          disabled: false,
          ledState: isChordMuted ? "active" : "off",
          onClick: handleToggleChordMute,
        };

      case 166: // DRUM MUTE
        return {
          label: "Drum Mute",
          title: "Mutar/desmutar bateria (Drum + Perc)",
          disabled: false,
          ledState: isDrumMuted ? "active" : "off",
          onClick: handleToggleDrumMute,
        };

      case 84: // SETTING
        return {
          label: "Setting",
          title: "Configurações de Velocity / MIDI",
          disabled: !velocitySettingsReady,
          ledState: "off",
          onClick: onOpenVelocitySettings,
        };

      case 140: // Tempo - / + (on skins like Default.Skin)
        return {
          label: cellIndex === 0 ? "Tempo -" : "Tempo +",
          title: cellIndex === 0 ? "Diminuir BPM" : "Aumentar BPM",
          disabled: false,
          ledState: "off",
          onClick: () => onBpmChange(arranger.bpm + (cellIndex === 0 ? -1 : 1)),
        };

      case 172: // Upper Octave - / +
        return {
          label: cellIndex === 0 ? "Octave -" : "Octave +",
          title: cellIndex === 0 ? "Oitava -1" : "Oitava +1",
          disabled: false,
          ledState: "off",
          onClick: () =>
            onVoiceChange(
              "split",
              null,
              null,
              null,
              null,
              null,
              Math.max(-2, Math.min(2, arranger.upper_octave + (cellIndex === 0 ? -1 : 1))),
            ),
        };

      case 173: // Transpose - / +
        return {
          label: cellIndex === 0 ? "Transpose -" : "Transpose +",
          title: cellIndex === 0 ? "Transpose -1" : "Transpose +1",
          disabled: false,
          ledState: "off",
          onClick: () =>
            onVoiceChange(
              "split",
              null,
              null,
              null,
              null,
              null,
              null,
              Math.max(-12, Math.min(12, arranger.transpose + (cellIndex === 0 ? -1 : 1))),
            ),
        };

      default: {
        // Track mute buttons 62..69 -> slots 0..7
        if (ctrl.id >= 62 && ctrl.id <= 69) {
          const slot = ctrl.id - 62;
          const vol = arranger.track_volumes[slot] ?? 1;
          const lbl = TRACK_LABELS[slot] ?? `Track ${slot + 1}`;
          return {
            label: `${lbl} On/Off`,
            title: `${lbl}: ${vol > 0.01 ? "Ativo (clique para mutar)" : "Mutado (clique para ativar)"}`,
            disabled: false,
            ledState: vol > 0.01 ? "active" : "off",
            onClick: () => handleToggleTrackMute(slot),
          };
        }

        const disabledTitle =
          DISABLED_CONTROL_LABELS[ctrl.id] ?? `Controle ${ctrl.id} (não implementado)`;
        return {
          label: disabledTitle,
          title: disabledTitle,
          disabled: true,
          ledState: "off",
        };
      }
    }
  };

  const collapsedStageStyle: React.CSSProperties | undefined = isStyleControlCollapsed
    ? ({
        "--skin-crop-ratio": String(cropRatio),
        aspectRatio: imgNaturalSize
          ? `${imgNaturalSize.w} / ${imgNaturalSize.h * cropRatio}`
          : `${activePart.header.gridW} / ${activePart.header.upperH}`,
        maxHeight: "48vh",
      } as React.CSSProperties)
    : undefined;

  return (
    <div className="skin-workspace">
      <div className="skin-stage-wrap">
        <div
          className={`skin-stage ${isStyleControlCollapsed ? "skin-stage-collapsed" : ""}`}
          style={collapsedStageStyle}
        >
          <img
            src={activePart.backgroundUrl}
            alt={`Skin ${skin.name}`}
            className="skin-bg-img"
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setImgNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
              }
            }}
          />
          <div className="skin-overlay">
            {visibleControls.map((ctrl, idx) => renderControl(ctrl, idx))}
          </div>
        </div>
      </div>

      {!hasEmbeddedKeyboard && (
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
      )}
    </div>
  );
}
