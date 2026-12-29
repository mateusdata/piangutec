import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Mic,
  Minus,
  MoreVertical,
  Play,
  Plus,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { engineClient } from "../services/engineClient";
import { VirtualKeyboard } from "../components/VirtualKeyboard";
import {
  DEFAULT_VELOCITY_CURVE,
  MAX_VELOCITY_PERCENT,
  MAX_VELOCITY_SCALE,
  velocityCurveFor,
} from "../components/VelocitySettings";
import type {
  AudioRecordingResult,
  EngineSnapshot,
  EngineTelemetry,
  MidiConfig,
  MusicPackageSummary,
} from "../types/engine";
import "./android.css";

type AndroidMainTab = "principal" | "ritmos" | "config";

interface QuickChordDef {
  label: string;
  rootPc: number;
  quality: "Major" | "Minor" | "Min7" | "Dom7";
}

// Continuous flat chord sequence: Maiores -> Menores -> Menores 7ª -> Sustenidos -> Sustenidos 7ª
const ALL_CHORDS: QuickChordDef[] = [
  // Maiores
  { label: "C", rootPc: 0, quality: "Major" },
  { label: "D", rootPc: 2, quality: "Major" },
  { label: "E", rootPc: 4, quality: "Major" },
  { label: "F", rootPc: 5, quality: "Major" },
  { label: "G", rootPc: 7, quality: "Major" },
  { label: "A", rootPc: 9, quality: "Major" },
  { label: "B", rootPc: 11, quality: "Major" },
  // Menores
  { label: "Cm", rootPc: 0, quality: "Minor" },
  { label: "Dm", rootPc: 2, quality: "Minor" },
  { label: "Em", rootPc: 4, quality: "Minor" },
  { label: "Fm", rootPc: 5, quality: "Minor" },
  { label: "Gm", rootPc: 7, quality: "Minor" },
  { label: "Am", rootPc: 9, quality: "Minor" },
  { label: "Bm", rootPc: 11, quality: "Minor" },
  // Menores 7ª
  { label: "Cm7", rootPc: 0, quality: "Min7" },
  { label: "Dm7", rootPc: 2, quality: "Min7" },
  { label: "Em7", rootPc: 4, quality: "Min7" },
  { label: "Fm7", rootPc: 5, quality: "Min7" },
  { label: "Gm7", rootPc: 7, quality: "Min7" },
  { label: "Am7", rootPc: 9, quality: "Min7" },
  { label: "Bm7", rootPc: 11, quality: "Min7" },
  // Sustenidos (Maiores e Menores)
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
  // Sustenidos 7ª (Maiores 7 e Menores 7)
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
];

const EMPTY_NOTES: number[] = [];

const EMPTY_ARRANGER: MusicPackageSummary = {
  loaded: false,
  file_name: "",
  file_path: "",
  version: "",
  source_format: "music",
  instruments: [],
  styles: [],
  active_style_index: 0,
  active_section: "Variation 1",
  pending_section: null,
  rhythm_playing: false,
  sync_start: false,
  auto_fill: true,
  bpm: 120,
  tempo_locked: false,
  split_enabled: true,
  split_key: 54,
  chord_scan_lower: true,
  chord_scan_upper: false,
  upper1_instrument: 0,
  upper2_instrument: null,
  lower_instrument: null,
  upper_octave: 0,
  transpose: 0,
  detected_chord_root: 0,
  detected_chord_quality: "Major",
  detected_chord: "C",
  chord_mode: "fingered_3_7",
  track_volumes: [1, 1, 1, 1, 1, 1, 1, 1],
  track_instruments: [null, null, null, null, null, null, null, null],
  ots_presets: [],
  beat_position: 0,
};

const toVelPct = (y: number) =>
  Math.max(
    0,
    Math.min(MAX_VELOCITY_PERCENT, Math.round((y / MAX_VELOCITY_SCALE) * MAX_VELOCITY_PERCENT)),
  );

type AndroidBridge = {
  pickMusic?: () => void;
  getLastMusicPath?: () => string;
};

export function AndroidApp() {
  const [arranger, setArranger] = useState<MusicPackageSummary>(EMPTY_ARRANGER);
  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [midiConfig, setMidiConfig] = useState<MidiConfig>({
    selected_port: null,
    channel: 0,
    microtonal_multichannel: false,
    transpose: 0,
    key_range_mode: "Full88",
    velocity_curve: velocityCurveFor("fixed", [50, 50, 50], 50),
    cc_mappings: [],
  });
  const [telemetry, setTelemetry] = useState<EngineTelemetry | null>(null);
  const [masterVolumeDb, setMasterVolumeDb] = useState<number>(-4.0);

  const [activeTab, setActiveTab] = useState<AndroidMainTab>("principal");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [voiceQuery, setVoiceQuery] = useState("");

  const [isRecording, setIsRecording] = useState(false);
  const [recElapsed, setRecElapsed] = useState(0);
  const [recMicActive, setRecMicActive] = useState(false);
  const [recResult, setRecResult] = useState<AudioRecordingResult | null>(null);
  const recStartedRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rhythmPlayingRef = useRef<boolean>(false);

  useEffect(() => {
    rhythmPlayingRef.current = arranger.rhythm_playing;
  }, [arranger.rhythm_playing]);

  const showNotice = useCallback((msg: string) => {
    setStatusBanner(msg);
    window.setTimeout(() => {
      setStatusBanner((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Bootstrap native Rust engine & auto-restore last imported .Music from Kotlin filesDir/imports
  useEffect(() => {
    let alive = true;
    const init = async () => {
      try {
        const [snap, currentArr] = await Promise.all([
          engineClient.getSnapshot(),
          engineClient.getArrangerState(),
        ]);
        if (!alive) return;
        setSnapshot(snap);

        // Default Android velocity curve to Fixa (50%) if still on desktop default
        const isDesktopDefault =
          JSON.stringify(snap.midi_config.velocity_curve) ===
          JSON.stringify(DEFAULT_VELOCITY_CURVE);
        if (isDesktopDefault) {
          const fixedCfg: MidiConfig = {
            ...snap.midi_config,
            velocity_curve: velocityCurveFor("fixed", [50, 50, 50], 50),
          };
          setMidiConfig(fixedCfg);
          void engineClient.updateMidiConfig(fixedCfg).catch(() => {});
        } else {
          setMidiConfig(snap.midi_config);
        }

        setMasterVolumeDb(snap.params.volume_db);
        setArranger(currentArr);

        if (!currentArr.loaded) {
          const bridge = (window as unknown as { AndroidFilePicker?: AndroidBridge })
            .AndroidFilePicker;
          const kotlinSavedPath = bridge?.getLastMusicPath?.() || "";
          if (kotlinSavedPath) {
            setImporting(true);
            try {
              const restored = await engineClient.loadMusicPackage(kotlinSavedPath);
              if (alive) {
                setArranger(restored);
              }
            } finally {
              if (alive) setImporting(false);
            }
          } else {
            const restored = await engineClient.loadLastImportedMusic();
            if (alive && restored) {
              setArranger(restored);
            }
          }
        }
      } catch (err) {
        if (alive) showNotice(`Erro ao iniciar: ${String(err)}`);
      }
    };
    void init();

    const pollId = window.setInterval(() => {
      void engineClient
        .getTelemetry()
        .then((t) => {
          if (alive) setTelemetry(t);
        })
        .catch(() => {});
    }, 500);

    return () => {
      alive = false;
      window.clearInterval(pollId);
    };
  }, [showNotice]);

  useEffect(() => {
    if (!isRecording) return;
    const id = window.setInterval(() => {
      setRecElapsed(Math.max(0, (performance.now() - recStartedRef.current) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Derived velocity curve state
  const velCurve = midiConfig.velocity_curve;
  const isVelDefault = JSON.stringify(velCurve) === JSON.stringify(DEFAULT_VELOCITY_CURVE);
  const isVelFixed = velCurve.length === 2 && velCurve[0][1] === velCurve[1][1];
  const velMode: "default" | "fixed" | "custom" = isVelDefault
    ? "default"
    : isVelFixed
      ? "fixed"
      : "custom";
  const velFixedPct = isVelFixed ? toVelPct(velCurve[0][1]) : 50;
  const velCustomNodes: [number, number, number] =
    velMode === "custom" && velCurve.length === 3
      ? [toVelPct(velCurve[0][1]), toVelPct(velCurve[1][1]), toVelPct(velCurve[2][1])]
      : [30, 60, 90];
  const [lastFixedPct, setLastFixedPct] = useState<number>(velFixedPct);
  const [lastCustomNodes, setLastCustomNodes] =
    useState<[number, number, number]>(velCustomNodes);

  const applyVelocityCurve = useCallback((curve: [number, number][]) => {
    setMidiConfig((prev) => {
      const next = { ...prev, velocity_curve: curve };
      void engineClient.updateMidiConfig(next).catch(() => {});
      return next;
    });
  }, []);

  const handleVelocityMode = useCallback(
    (nextMode: "default" | "fixed" | "custom") => {
      if (nextMode === "custom") {
        const nodes = velMode === "custom" ? velCustomNodes : lastCustomNodes;
        setLastCustomNodes(nodes);
        applyVelocityCurve(velocityCurveFor("custom", nodes, lastFixedPct));
        return;
      }
      const pct = nextMode === "fixed" ? (isVelFixed ? velFixedPct : lastFixedPct) : 50;
      applyVelocityCurve(velocityCurveFor(nextMode, lastCustomNodes, pct));
    },
    [isVelFixed, velMode, velFixedPct, velCustomNodes, lastFixedPct, lastCustomNodes, applyVelocityCurve],
  );

  const handleVelocityFixed = useCallback(
    (pct: number) => {
      const clamped = Math.max(0, Math.min(MAX_VELOCITY_PERCENT, Math.round(pct)));
      setLastFixedPct(clamped);
      applyVelocityCurve(velocityCurveFor("fixed", lastCustomNodes, clamped));
    },
    [lastCustomNodes, applyVelocityCurve],
  );

  const handleVelocityCustomNode = useCallback(
    (idx: 0 | 1 | 2, pct: number) => {
      const clamped = Math.max(0, Math.min(MAX_VELOCITY_PERCENT, Math.round(pct)));
      const base = velMode === "custom" ? velCustomNodes : lastCustomNodes;
      const next: [number, number, number] = [base[0], base[1], base[2]];
      next[idx] = clamped;
      setLastCustomNodes(next);
      applyVelocityCurve(velocityCurveFor("custom", next, lastFixedPct));
    },
    [velMode, velCustomNodes, lastCustomNodes, lastFixedPct, applyVelocityCurve],
  );

  const hasRhythm = arranger.loaded && arranger.styles.length > 0;
  const activeStyle = arranger.styles[arranger.active_style_index] ?? arranger.styles[0] ?? null;
  const availableSections = useMemo(
    () => new Set(activeStyle?.sections ?? []),
    [activeStyle],
  );
  const playableInstruments = useMemo(
    () => arranger.instruments.filter((i) => i.has_samples || i.zone_count > 0),
    [arranger.instruments],
  );
  const filteredInstruments = useMemo(() => {
    const q = voiceQuery.trim().toLowerCase();
    if (!q) return playableInstruments;
    return playableInstruments.filter((inst) => inst.name.toLowerCase().includes(q));
  }, [playableInstruments, voiceQuery]);

  const activeUpper1 = useMemo(
    () => playableInstruments.find((i) => i.index === arranger.upper1_instrument) ?? playableInstruments[0] ?? null,
    [playableInstruments, arranger.upper1_instrument],
  );

  const handleSelectUpper1 = useCallback(async (instIndex: number) => {
    const next = await engineClient.setArrangerKeyboardVoice("upper1", instIndex, null, null);
    setArranger(next);
  }, []);

  const handleStepUpper1 = useCallback(
    (delta: -1 | 1) => {
      if (playableInstruments.length <= 1) return;
      const curPos = playableInstruments.findIndex((i) => i.index === arranger.upper1_instrument);
      const base = curPos >= 0 ? curPos : 0;
      const nextInst =
        playableInstruments[(base + delta + playableInstruments.length) % playableInstruments.length];
      if (nextInst) {
        void handleSelectUpper1(nextInst.index);
      }
    },
    [playableInstruments, arranger.upper1_instrument, handleSelectUpper1],
  );

  const handleSelectStyle = useCallback(async (idx: number) => {
    const wasPlaying = rhythmPlayingRef.current;
    let next = await engineClient.setArrangerStyle(idx);
    if (wasPlaying && !next.rhythm_playing && next.styles.length > 0) {
      next = await engineClient.setArrangerTransport(true, null, null, null, null);
    } else if (!wasPlaying && next.rhythm_playing) {
      next = await engineClient.setArrangerTransport(false, null, null, null, null);
    }
    setArranger(next);
  }, []);

  const handleStepStyle = useCallback(
    (delta: -1 | 1) => {
      if (arranger.styles.length <= 1) return;
      const nextIdx =
        (arranger.active_style_index + delta + arranger.styles.length) % arranger.styles.length;
      void handleSelectStyle(nextIdx);
    },
    [arranger.styles.length, arranger.active_style_index, handleSelectStyle],
  );

  // Native Kotlin SAF picker callbacks (streams 130+ MB .Music in 64KB chunks with zero OOM!)
  useEffect(() => {
    const w = window as unknown as {
      __onAndroidMusicPicked?: (path: string, name: string) => void;
      __onAndroidMusicError?: (msg: string) => void;
      __onAndroidMusicCancelled?: () => void;
    };
    w.__onAndroidMusicPicked = (path: string, name: string) => {
      setImporting(true);
      showNotice(`Carregando ${name}...`);
      void engineClient
        .loadMusicPackage(path)
        .then((summary) => {
          setArranger(summary);
          showNotice(`Carregado: ${summary.file_name} (${summary.styles.length} ritmo(s))`);
        })
        .catch((err) => {
          showNotice(`Erro ao carregar: ${String(err)}`);
        })
        .finally(() => {
          setImporting(false);
        });
    };
    w.__onAndroidMusicError = (msg: string) => {
      setImporting(false);
      showNotice(msg);
    };
    w.__onAndroidMusicCancelled = () => {
      setImporting(false);
    };
    return () => {
      delete w.__onAndroidMusicPicked;
      delete w.__onAndroidMusicError;
      delete w.__onAndroidMusicCancelled;
    };
  }, [showNotice]);

  const handleOpenMusicPicker = useCallback(() => {
    const bridge = (window as unknown as { AndroidFilePicker?: AndroidBridge }).AndroidFilePicker;
    if (bridge?.pickMusic) {
      setImporting(true);
      bridge.pickMusic();
      return;
    }
    fileInputRef.current?.click();
  }, []);

  const handleFilePicked = useCallback(
    async (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;
      if (!file.name.toLowerCase().endsWith(".music")) {
        showNotice("Selecione um arquivo .Music.");
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      setImporting(true);
      showNotice(`Importando ${file.name}...`);
      try {
        const buf = await file.arrayBuffer();
        const summary = await engineClient.importPackageBytes(file.name, new Uint8Array(buf));
        setArranger(summary);
        showNotice(`Carregado: ${summary.file_name} (${summary.styles.length} ritmo(s))`);
      } catch (err) {
        showNotice(`Erro ao importar: ${String(err)}`);
      } finally {
        setImporting(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [showNotice],
  );

  const handleTogglePlay = useCallback(async () => {
    if (!hasRhythm) return;
    const next = await engineClient.setArrangerTransport(
      !arranger.rhythm_playing,
      null,
      null,
      null,
      null,
    );
    setArranger(next);
  }, [hasRhythm, arranger.rhythm_playing]);

  const handleSection = useCallback(
    async (name: string) => {
      if (!hasRhythm) return;
      const next = await engineClient.setArrangerSection(name, false);
      setArranger(next);
    },
    [hasRhythm],
  );

  const handleChord = useCallback(
    async (rootPc: number, quality: string) => {
      if (!hasRhythm) return;
      let next = await engineClient.setArrangerChord(rootPc, quality);
      if (next.sync_start && !next.rhythm_playing && next.styles.length > 0) {
        next = await engineClient.setArrangerTransport(true, null, null, null, null);
      }
      setArranger(next);
    },
    [hasRhythm],
  );

  const handleToggleScanUpper = useCallback(async () => {
    const next = await engineClient.setArrangerKeyboardVoice(
      "split",
      null,
      null,
      null,
      null,
      !arranger.chord_scan_upper,
    );
    setArranger(next);
  }, [arranger.chord_scan_upper]);

  const handleToggleOneHandChord = useCallback(async () => {
    const nextMode = arranger.chord_mode === "single_finger" ? "fingered_3_7" : "single_finger";
    const next = await engineClient.setArrangerKeyboardVoice(
      "split",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      nextMode,
    );
    setArranger(next);
  }, [arranger.chord_mode]);

  const handleVolumeChange = useCallback(
    (nextDb: number) => {
      const clamped = Math.max(-36, Math.min(6, Math.round(nextDb * 2) / 2));
      setMasterVolumeDb(clamped);
      if (snapshot) {
        const nextParams = { ...snapshot.params, volume_db: clamped };
        setSnapshot({ ...snapshot, params: nextParams });
        void engineClient.updateParams(nextParams).catch(() => {});
      }
    },
    [snapshot],
  );

  const handleBpmChange = useCallback(
    async (bpm: number) => {
      const clamped = Math.max(40, Math.min(240, Math.round(bpm)));
      const next = await engineClient.setArrangerTransport(
        arranger.rhythm_playing,
        null,
        clamped,
        null,
        null,
      );
      setArranger(next);
    },
    [arranger.rhythm_playing],
  );

  const handleToggleRecording = useCallback(async () => {
    try {
      if (!isRecording) {
        setRecResult(null);
        const st = await engineClient.startAudioRecording();
        recStartedRef.current = performance.now();
        setRecElapsed(0);
        setRecMicActive(st.mic_active);
        setIsRecording(true);
      } else {
        const res = await engineClient.stopAudioRecording();
        setIsRecording(false);
        setRecElapsed(0);
        setRecMicActive(false);
        setRecResult(res);
        showNotice(`Gravação salva: ${res.file_name}`);
      }
    } catch (err) {
      showNotice(`Erro na gravação: ${String(err)}`);
    }
  }, [isRecording, showNotice]);

  // Direct fire-and-forget callbacks so VirtualKeyboard stays memoized with zero lag
  const handleNoteOn = useCallback((note: number, vel: number) => {
    void engineClient.noteOn(note, vel).catch(() => {});
  }, []);

  const handleNoteOff = useCallback((note: number) => {
    void engineClient.noteOff(note).catch(() => {});
  }, []);

  const headerTitle = activeStyle?.name || arranger.file_name || "PiangoTech";

  const renderVelocityControls = () => (
    <div className="and-vel-box">
      <div className="and-vel-row">
        <span className="and-drawer-label">Curva de Velocidade</span>
        <select
          aria-label="Modo da curva de velocidade"
          className="and-select and-select-sm"
          value={velMode}
          onChange={(e) => handleVelocityMode(e.target.value as "default" | "fixed" | "custom")}
        >
          <option value="default">Padrão</option>
          <option value="fixed">Fixa</option>
          <option value="custom">Personalizada</option>
        </select>
      </div>
      {velMode === "fixed" && (
        <div className="and-inline-ctrl">
          <input
            type="range"
            min={0}
            max={MAX_VELOCITY_PERCENT}
            step={1}
            value={velFixedPct}
            aria-label="Velocidade fixa"
            onChange={(e) => handleVelocityFixed(Number(e.target.value))}
          />
          <span className="and-vel-pct">{velFixedPct}%</span>
        </div>
      )}
      {velMode === "custom" && (
        <div className="and-vel-custom-grid">
          {(
            [
              ["Lo", 0],
              ["Mid", 1],
              ["Hi", 2],
            ] as const
          ).map(([lbl, idx]) => (
            <label key={lbl} className="and-vel-node">
              <span>
                {lbl} <strong>{velCustomNodes[idx]}%</strong>
              </span>
              <input
                type="range"
                min={0}
                max={MAX_VELOCITY_PERCENT}
                step={1}
                value={velCustomNodes[idx]}
                onChange={(e) => handleVelocityCustomNode(idx, Number(e.target.value))}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="and-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept=".Music,.music,*/*"
        style={{ display: "none" }}
        onChange={(e) => {
          void handleFilePicked(e.target.files);
        }}
      />

      {/* COMPACT FULLSCREEN HEADER */}
      <header className="and-topbar">
        <div className="and-topbar-left">
          <span className="and-brand">PT</span>
          <span className="and-title" title={headerTitle}>
            {headerTitle}
          </span>
          <span className="and-badge-chord">{arranger.detected_chord || "C"}</span>
          <div className="and-bpm-inline">
            <button
              type="button"
              className="and-bpm-step"
              aria-label="Diminuir BPM"
              onClick={() => {
                void handleBpmChange(arranger.bpm - 2);
              }}
            >
              <Minus size={10} />
            </button>
            <span className="and-badge-bpm">{Math.round(arranger.bpm)}</span>
            <button
              type="button"
              className="and-bpm-step"
              aria-label="Aumentar BPM"
              onClick={() => {
                void handleBpmChange(arranger.bpm + 2);
              }}
            >
              <Plus size={10} />
            </button>
          </div>
        </div>

        {/* MAIN TABS IN HEADER */}
        <nav className="and-main-tabs" aria-label="Abas principais">
          <button
            type="button"
            className={`and-tab-btn${activeTab === "principal" ? " active" : ""}`}
            onClick={() => setActiveTab("principal")}
          >
            Principal
          </button>
          <button
            type="button"
            className={`and-tab-btn${activeTab === "ritmos" ? " active" : ""}`}
            onClick={() => setActiveTab("ritmos")}
          >
            Ritmos / Timbres
          </button>
          <button
            type="button"
            className={`and-tab-btn${activeTab === "config" ? " active" : ""}`}
            onClick={() => setActiveTab("config")}
          >
            Config
          </button>
        </nav>

        <div className="and-topbar-right">
          <button
            type="button"
            className="and-btn and-btn-import"
            disabled={importing}
            onClick={handleOpenMusicPicker}
          >
            <FolderOpen size={12} />
            <span>{importing ? "..." : ".Music"}</span>
          </button>

          <button
            type="button"
            className={`and-btn and-btn-rec${isRecording ? " recording" : ""}`}
            onClick={() => {
              void handleToggleRecording();
            }}
          >
            <span className="and-rec-dot" />
            <span>
              {isRecording
                ? `${String(Math.floor(recElapsed / 60)).padStart(2, "0")}:${String(
                    Math.floor(recElapsed % 60),
                  ).padStart(2, "0")}`
                : "REC"}
            </span>
            {isRecording && recMicActive && <Mic size={10} />}
          </button>

          <button
            type="button"
            className="and-btn and-btn-icon"
            aria-label="Abrir opções"
            onClick={() => setDrawerOpen(true)}
          >
            <MoreVertical size={15} />
          </button>
        </div>
      </header>

      {/* MIDDLE AREA — CLEAN TABBED WORKSPACE */}
      <section className="and-middle">
        {activeTab === "principal" && (
          <>
            {/* ESSENTIAL STYLE CONTROLS + QUICK UPPER 1 STEPPER */}
            <div className="and-style-strip">
              <button
                type="button"
                disabled={!hasRhythm}
                className={`and-sc-btn and-sc-play${
                  hasRhythm && arranger.rhythm_playing ? " active" : ""
                }`}
                onClick={() => {
                  void handleTogglePlay();
                }}
              >
                {hasRhythm && arranger.rhythm_playing ? <Square size={11} /> : <Play size={11} />}
                <span>{hasRhythm && arranger.rhythm_playing ? "STOP" : "PLAY"}</span>
              </button>

              <button
                type="button"
                className={`and-sc-btn${arranger.chord_scan_upper ? " active" : ""}`}
                onClick={() => {
                  void handleToggleScanUpper();
                }}
              >
                Scan Up
              </button>

              <span className="and-sc-sep" />

              {["Intro 1", "Intro 2", "Intro 3"].map((sec, i) => (
                <button
                  key={sec}
                  type="button"
                  disabled={!hasRhythm || !availableSections.has(sec)}
                  className={`and-sc-btn${
                    hasRhythm && arranger.active_section === sec ? " active" : ""
                  }`}
                  onClick={() => {
                    void handleSection(sec);
                  }}
                >
                  I{i + 1}
                </button>
              ))}

              <span className="and-sc-sep" />

              {["Variation 1", "Variation 2", "Variation 3", "Variation 4"].map((sec, i) => (
                <button
                  key={sec}
                  type="button"
                  disabled={!hasRhythm || !availableSections.has(sec)}
                  className={`and-sc-btn${
                    hasRhythm && arranger.active_section === sec ? " active" : ""
                  }`}
                  onClick={() => {
                    void handleSection(sec);
                  }}
                >
                  V{i + 1}
                </button>
              ))}

              {playableInstruments.length > 0 && (
                <div className="and-upper1-inline">
                  <button
                    type="button"
                    className="and-btn and-btn-icon"
                    aria-label="Timbre anterior"
                    onClick={() => handleStepUpper1(-1)}
                  >
                    <ChevronLeft size={13} />
                  </button>
                  <button
                    type="button"
                    className="and-upper1-name"
                    title={activeUpper1?.name ?? "Upper 1"}
                    onClick={() => setActiveTab("ritmos")}
                  >
                    {activeUpper1?.name ?? "Upper 1"}
                  </button>
                  <button
                    type="button"
                    className="and-btn and-btn-next-voice"
                    aria-label="Próximo timbre Upper 1"
                    onClick={() => handleStepUpper1(1)}
                  >
                    <span>Próx.</span>
                    <ChevronRight size={13} />
                  </button>
                </div>
              )}
            </div>

            {/* COMPACT FLAT CHORDS GRID — NO TABS, NO HEADER LABEL, ALL SIDE-BY-SIDE */}
            <div className="and-chords-flat" aria-label="Acordes">
              {ALL_CHORDS.map((ch) => {
                const isActive =
                  hasRhythm &&
                  arranger.detected_chord_root === ch.rootPc &&
                  arranger.detected_chord_quality.toLowerCase() === ch.quality.toLowerCase();
                return (
                  <button
                    key={ch.label}
                    type="button"
                    disabled={!hasRhythm}
                    className={`and-chord-btn${isActive ? " active" : ""}`}
                    onClick={() => {
                      void handleChord(ch.rootPc, ch.quality);
                    }}
                  >
                    {ch.label}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {activeTab === "ritmos" && (
          <div className="and-ritmos-split">
            {/* LEFT: RHYTHMS INSIDE .MUSIC */}
            <div className="and-ritmos-pane">
              <div className="and-ritmos-head">
                <span className="and-ritmos-file">
                  {arranger.loaded
                    ? `Ritmos (${arranger.styles.length}) — ${arranger.file_name}`
                    : "Nenhum .Music importado"}
                </span>
                {arranger.styles.length > 1 && (
                  <div className="and-ritmos-actions">
                    <button
                      type="button"
                      className="and-btn and-btn-icon"
                      aria-label="Ritmo anterior"
                      onClick={() => handleStepStyle(-1)}
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      type="button"
                      className="and-btn and-btn-next-voice"
                      aria-label="Próximo ritmo"
                      onClick={() => handleStepStyle(1)}
                    >
                      <span>Próx.</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>
                )}
              </div>

              {arranger.styles.length === 0 ? (
                <div className="and-empty-state">
                  <span>Toque em <strong>.Music</strong> no topo para importar.</span>
                </div>
              ) : (
                <div className="and-styles-grid">
                  {arranger.styles.map((st, idx) => (
                    <button
                      key={`${st.name}-${idx}`}
                      type="button"
                      className={`and-style-chip${idx === arranger.active_style_index ? " active" : ""}`}
                      onClick={() => {
                        void handleSelectStyle(idx);
                      }}
                    >
                      {st.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* RIGHT: UPPER 1 VOICE SEARCH + NEXT/PREV */}
            <div className="and-ritmos-pane">
              <div className="and-ritmos-head">
                <span className="and-ritmos-file">Upper 1 — Pesquisar Timbre</span>
                {playableInstruments.length > 1 && (
                  <div className="and-ritmos-actions">
                    <button
                      type="button"
                      className="and-btn and-btn-icon"
                      aria-label="Timbre anterior"
                      onClick={() => handleStepUpper1(-1)}
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      type="button"
                      className="and-btn and-btn-next-voice"
                      aria-label="Próximo timbre"
                      onClick={() => handleStepUpper1(1)}
                    >
                      <span>Próx.</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>
                )}
              </div>
              <input
                type="search"
                className="and-search-input"
                placeholder="Pesquisar timbre (ex: Acordeon, Sanfona, Guitarra)..."
                value={voiceQuery}
                onChange={(e) => setVoiceQuery(e.target.value)}
              />
              <div className="and-styles-grid">
                {filteredInstruments.length === 0 ? (
                  <span className="and-drawer-hint">Nenhum timbre encontrado.</span>
                ) : (
                  filteredInstruments.map((inst) => (
                    <button
                      key={inst.index}
                      type="button"
                      className={`and-style-chip${
                        inst.index === arranger.upper1_instrument ? " active" : ""
                      }`}
                      onClick={() => {
                        void handleSelectUpper1(inst.index);
                      }}
                    >
                      {inst.name}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === "config" && (
          <div className="and-config-tab">
            <div className="and-config-col">
              <div className="and-drawer-section">
                <label className="and-drawer-label">
                  <Volume2 size={12} /> Volume ({masterVolumeDb.toFixed(1)} dB)
                </label>
                <div className="and-inline-ctrl">
                  <button
                    type="button"
                    className="and-btn and-btn-icon"
                    onClick={() => handleVolumeChange(masterVolumeDb - 2)}
                  >
                    <Minus size={11} />
                  </button>
                  <input
                    type="range"
                    min={-36}
                    max={6}
                    step={0.5}
                    value={masterVolumeDb}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  />
                  <button
                    type="button"
                    className="and-btn and-btn-icon"
                    onClick={() => handleVolumeChange(masterVolumeDb + 2)}
                  >
                    <Plus size={11} />
                  </button>
                </div>
              </div>

              <div className="and-drawer-section">
                <label className="and-drawer-label">Tempo ({Math.round(arranger.bpm)} BPM)</label>
                <div className="and-inline-ctrl">
                  <button
                    type="button"
                    className="and-btn and-btn-icon"
                    onClick={() => {
                      void handleBpmChange(arranger.bpm - 2);
                    }}
                  >
                    <Minus size={11} />
                  </button>
                  <input
                    type="range"
                    min={40}
                    max={240}
                    step={1}
                    value={Math.round(arranger.bpm)}
                    onChange={(e) => {
                      void handleBpmChange(Number(e.target.value));
                    }}
                  />
                  <button
                    type="button"
                    className="and-btn and-btn-icon"
                    onClick={() => {
                      void handleBpmChange(arranger.bpm + 2);
                    }}
                  >
                    <Plus size={11} />
                  </button>
                </div>
              </div>
            </div>

            <div className="and-config-col">
              {renderVelocityControls()}
              <div className="and-engine-stat">
                <span>{telemetry?.audio_backend || "Android Oboe"}</span>
                <span>
                  {telemetry?.audio_active && telemetry.sample_rate > 0
                    ? `${telemetry.sample_rate} Hz • ${(
                        (telemetry.buffer_size / telemetry.sample_rate) *
                        1000
                      ).toFixed(1)} ms`
                    : telemetry?.audio_error || "Inicializando..."}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* BOTTOM: COMPACT ZERO-LAG MULTI-TOUCH + GLISSANDO KEYBOARD */}
      <section className="and-keyboard-bed">
        <VirtualKeyboard
          activeNotes={EMPTY_NOTES}
          extendedRange={false}
          splitKey={arranger.split_key}
          splitEnabled={arranger.split_enabled}
          skinMode={true}
          forceMobileMode={true}
          oneHandChord={arranger.chord_mode === "single_finger"}
          onToggleOneHandChord={() => {
            void handleToggleOneHandChord();
          }}
          onNoteOn={handleNoteOn}
          onNoteOff={handleNoteOff}
        />
      </section>

      {/* NON-INTRUSIVE BOTTOM-LEFT TOAST */}
      {statusBanner && <div className="and-toast">{statusBanner}</div>}
      {recResult && (
        <div className="and-toast">
          <span>Salvo: {recResult.file_name}</span>
          <button type="button" className="and-toast-x" onClick={() => setRecResult(null)}>
            <X size={12} />
          </button>
        </div>
      )}

      {/* SIDE DRAWER (⋮) WITH VELOCITY, VOLUME & .MUSIC IMPORT */}
      {drawerOpen && (
        <>
          <div className="and-drawer-backdrop" onClick={() => setDrawerOpen(false)} />
          <aside className="and-drawer" aria-label="Opções do PiangoTech">
            <div className="and-drawer-header">
              <span>PiangoTech</span>
              <button
                type="button"
                className="and-btn and-btn-icon"
                aria-label="Fechar menu"
                onClick={() => setDrawerOpen(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="and-drawer-section">
              <label className="and-drawer-label">
                <Volume2 size={12} /> Volume Master ({masterVolumeDb.toFixed(1)} dB)
              </label>
              <div className="and-inline-ctrl">
                <button
                  type="button"
                  className="and-btn and-btn-icon"
                  onClick={() => handleVolumeChange(masterVolumeDb - 2)}
                >
                  <Minus size={11} />
                </button>
                <input
                  type="range"
                  min={-36}
                  max={6}
                  step={0.5}
                  value={masterVolumeDb}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                />
                <button
                  type="button"
                  className="and-btn and-btn-icon"
                  onClick={() => handleVolumeChange(masterVolumeDb + 2)}
                >
                  <Plus size={11} />
                </button>
              </div>
            </div>

            {renderVelocityControls()}

            <div className="and-drawer-section">
              <div className="and-drawer-row-head">
                <span className="and-drawer-label">Pacote .Music</span>
                <button
                  type="button"
                  className="and-btn and-btn-import"
                  onClick={() => {
                    setDrawerOpen(false);
                    handleOpenMusicPicker();
                  }}
                >
                  <FolderOpen size={12} /> Importar .Music
                </button>
              </div>
              <p className="and-drawer-hint">
                {arranger.loaded
                  ? `Ativo: ${arranger.file_name} (${arranger.styles.length} ritmo(s)). Salvo automaticamente para o próximo início.`
                  : "Nenhum arquivo .Music salvo ainda."}
              </p>
            </div>

            <div className="and-drawer-footer">
              <span>{telemetry?.audio_backend || "Android Oboe"}</span>
              <span>
                {telemetry?.audio_active && telemetry.sample_rate > 0
                  ? `${telemetry.sample_rate} Hz • ${(
                      (telemetry.buffer_size / telemetry.sample_rate) *
                      1000
                    ).toFixed(1)} ms`
                  : telemetry?.audio_error || "Inicializando..."}
              </span>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}

export default AndroidApp;
