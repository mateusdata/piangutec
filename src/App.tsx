import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { engineClient } from "./services/engineClient";
import { ArrangerTopbar, type StudioAppMode } from "./components/ArrangerTopbar";
import { LogsDialog, type StudioLogEntry } from "./components/LogsDialog";
import { resolveStyWarnings } from "./components/LcdPanel";
import { DEFAULT_VELOCITY_CURVE } from "./components/VelocitySettings";
import { NativeArrangerConsole } from "./components/NativeArrangerConsole";
import { RecordingToast } from "./components/RecordingToast";
import { CameraPreviewOverlay } from "./components/CameraPreviewOverlay";
import type {
  AudioDriverStatus,
  AudioRecordingResult,
  CameraPreviewStatus,
  EngineParams,
  EngineSnapshot,
  EngineTelemetry,
  MidiConfig,
  MidiPortInfo,
  ImportedFolderResult,
  MusicPackageEntry,
  MusicPackageSummary,
  RecordingMode,
} from "./types/engine";

const KEY_TO_SECTION: Record<string, string> = {
  F2: "Intro 1",
  F3: "Intro 2",
  F4: "Intro 3",
  F5: "Variation 1",
  F6: "Variation 2",
  F7: "Variation 3",
  F8: "Variation 4",
  F9: "Fill 1",
  F10: "Fill 2",
  F12: "Fill 4",
  "1": "Fill 1",
  "2": "Fill 2",
  "3": "Fill 3",
  "4": "Fill 4",
};

const CODE_TO_SECTION: Record<string, string> = {
  Digit1: "Fill 1",
  Digit2: "Fill 2",
  Digit3: "Fill 3",
  Digit4: "Fill 4",
  Numpad1: "Fill 1",
  Numpad2: "Fill 2",
  Numpad3: "Fill 3",
  Numpad4: "Fill 4",
};

const CTRL_KEY_TO_SECTION: Record<string, string> = {
  F9: "Break",
  F10: "Ending 1",
  F11: "Ending 2",
  F12: "Ending 3",
};

function createPreviewArrangerState(): MusicPackageSummary {
  return {
    loaded: true,
    file_name: "Josiran_Pisadinha_GR.Music",
    file_path: "preview://Josiran_Pisadinha_GR.Music",
    version: "1.4.4",
    source_format: "music",
    soundfont_name: "FluidR3_GM.sf2",
    instruments: [
      { index: 0, name: "Metronome / Internal FX", zone_count: 23, has_samples: true, is_drumkit: true },
      { index: 1, name: "Strings (Stereo)", zone_count: 7, has_samples: true, is_drumkit: false },
      { index: 2, name: "BTR JOSIRAN PISADINHA", zone_count: 33, has_samples: true, is_drumkit: true },
      { index: 3, name: "BAIXO SLAP (TM)22", zone_count: 17, has_samples: true, is_drumkit: false },
      { index: 4, name: "Gtr Vintange Pa50", zone_count: 18, has_samples: true, is_drumkit: false },
      { index: 7, name: "BANDONEON VA7 ST SOLO", zone_count: 12, has_samples: true, is_drumkit: false },
      { index: 8, name: "LEAD SUPER (TM)", zone_count: 3, has_samples: true, is_drumkit: false },
    ],
    styles: [
      {
        id: 1,
        name: "Josiran Pisadinha (GR)",
        category: "GABRIEL RODRIGUES GR",
        sections: [
          "Intro 1",
          "Intro 2",
          "Intro 3",
          "Variation 1",
          "Variation 2",
          "Variation 3",
          "Variation 4",
          "Fill 1",
          "Fill 2",
          "Fill 3",
          "Fill 4",
          "Ending 1",
          "Ending 2",
        ],
      },
    ],
    active_style_index: 0,
    active_section: "Variation 1",
    pending_section: null,
    upper1_instrument: 7,
    upper2_instrument: null,
    lower_instrument: null,
    split_key: 54,
    split_enabled: true,
    chord_scan_lower: true,
    chord_scan_upper: false,
    upper_octave: 0,
    transpose: 0,
    bpm: 85,
    tempo_locked: false,
    rhythm_playing: false,
    sync_start: true,
    auto_fill: true,
    detected_chord_root: 0,
    detected_chord_quality: "Major",
    detected_chord: "C",
    chord_mode: "fingered_3_7",
    track_volumes: [1, 1, 1, 1, 1, 1, 1, 1],
    track_instruments: [null, null, null, null, null, null, null, null],
    ots_presets: [],
    beat_position: 0,
  };
}

function createInitialTauriArrangerState(): MusicPackageSummary {
  return {
    loaded: false,
    file_name: "",
    file_path: "",
    version: "",
    source_format: "music",
    soundfont_name: null,
    instruments: [],
    styles: [],
    active_style_index: 0,
    active_section: "Variation 1",
    pending_section: null,
    upper1_instrument: 0,
    upper2_instrument: null,
    lower_instrument: null,
    split_key: 54,
    split_enabled: true,
    chord_scan_lower: true,
    chord_scan_upper: false,
    upper_octave: 0,
    transpose: 0,
    bpm: 120,
    tempo_locked: false,
    rhythm_playing: false,
    sync_start: true,
    auto_fill: true,
    detected_chord_root: 0,
    detected_chord_quality: "Major",
    detected_chord: "C",
    chord_mode: "fingered_3_7",
    track_volumes: [1, 1, 1, 1, 1, 1, 1, 1],
    track_instruments: [null, null, null, null, null, null, null, null],
    ots_presets: [],
    beat_position: 0,
  };
}

function createPreviewPackages(): MusicPackageEntry[] {
  return [
    {
      file_name: "Josiran_Pisadinha_GR.Music",
      file_path: "preview://Josiran_Pisadinha_GR.Music",
      size_mb: 23.4,
      version: "1.4.4",
      format: "music",
    },
    {
      file_name: "Arrasta_Pe_Forro_GR.Music",
      file_path: "preview://Arrasta_Pe_Forro_GR.Music",
      size_mb: 38.8,
      version: "1.4.4",
      format: "music",
    },
    {
      file_name: "Bonde_do_Brasil_TM.Music",
      file_path: "preview://Bonde_do_Brasil_TM.Music",
      size_mb: 72.5,
      version: "1.3.0",
      format: "music",
    },
  ];
}

function mergePackageEntry(
  prev: MusicPackageEntry[],
  summary: MusicPackageSummary,
  format: "music" | "sty" | "kontakt",
): MusicPackageEntry[] {
  if (!summary.file_path || prev.some((p) => p.file_path === summary.file_path)) {
    return prev;
  }
  return [
    {
      file_name: summary.file_name,
      file_path: summary.file_path,
      size_mb: 0,
      version: summary.version || (format === "sty" ? "STY" : format === "kontakt" ? "NKM/NKI" : ""),
      format,
    },
    ...prev,
  ];
}

interface ImportedFolderState {
  folderPath: string;
  folderName: string;
  packages: MusicPackageEntry[];
}

function importedFolderState(result: Pick<ImportedFolderResult, "folder_path" | "folder_name" | "entries">): ImportedFolderState {
  return { folderPath: result.folder_path, folderName: result.folder_name, packages: result.entries };
}

export function App() {
  const [appMode, setAppMode] = useState<StudioAppMode>("music_studio");
  const [packages, setPackages] = useState<MusicPackageEntry[]>(() =>
    engineClient.hasLiveBackend() ? [] : createPreviewPackages(),
  );
  const [importedMusicFolder, setImportedMusicFolder] = useState<ImportedFolderState | null>(null);
  const [kontaktPackages, setKontaktPackages] = useState<MusicPackageEntry[]>(() =>
    engineClient.hasLiveBackend()
      ? []
      : [
          {
            file_name: "FORRO BOYS.nkm",
            file_path: "preview://FORRO BOYS.nkm",
            size_mb: 0.1,
            version: "NKM + STY",
            format: "kontakt",
          },
        ],
  );
  const [importedKontaktFolder, setImportedKontaktFolder] = useState<ImportedFolderState | null>(
    null,
  );
  const lastMusicPackagePath = useRef<string>("");
  const [arranger, setArranger] = useState<MusicPackageSummary>(() =>
    engineClient.hasLiveBackend()
      ? createInitialTauriArrangerState()
      : createPreviewArrangerState(),
  );

  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<EngineTelemetry | null>(null);
  const [midiPorts, setMidiPorts] = useState<MidiPortInfo[]>([]);
  const [selectedMidiPort, setSelectedMidiPort] = useState<string>("");
  const [midiConfig, setMidiConfig] = useState<MidiConfig>({
    selected_port: null, channel: 0, microtonal_multichannel: false, transpose: 0,
    key_range_mode: "Full88", velocity_curve: DEFAULT_VELOCITY_CURVE.map(([x, y]) => [x, y]), cc_mappings: [],
  });
  const midiConfigRef = useRef(midiConfig);
  const midiWriteQueue = useRef<Promise<void>>(Promise.resolve());
  const [midiConfigReady, setMidiConfigReady] = useState(() => !engineClient.hasLiveBackend());
  const [sustainOn, setSustainOn] = useState(false);
  const [masterVolumeDb, setMasterVolumeDb] = useState<number>(-4.0);
  const [bufferSize, setBufferSize] = useState<number>(512);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<StudioLogEntry[]>([]);
  const logSequence = useRef(0);
  const appendLog = useCallback((message: string, source = "Aplicativo") => {
    if (!message.trim()) return;
    const entry: StudioLogEntry = {
      id: ++logSequence.current, time: new Date().toLocaleTimeString(), source, message,
      level: /erro|falha|invalid|disconnected|failed/i.test(message) ? "error" : "info",
    };
    setLogs((current) => [...current.slice(-199), entry]);
  }, []);
  const setStatusMsg = useCallback((message: string) => appendLog(message), [appendLog]);

  const [bufferBusy, setBufferBusy] = useState(false);
  const bufferPending = useRef(false);
  const bufferRevision = useRef(0);
  const [audioDriverStatus, setAudioDriverStatus] = useState<AudioDriverStatus | null>(null);
  const [audioDriverBusy, setAudioDriverBusy] = useState(false);
  const arrangerRevision = useRef(0);
  const paramsEdited = useRef(false);
  const midiEdited = useRef(false);
  const [toolsBusy, setToolsBusy] = useState(false);
  const toolsPending = useRef(false);
  const [styleControlHidden, setStyleControlHidden] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const recordingBusyRef = useRef(false);
  const [recordingElapsedSecs, setRecordingElapsedSecs] = useState(0);
  const [recordingMicActive, setRecordingMicActive] = useState(false);
  const [recordingMode, setRecordingMode] = useState<RecordingMode>("audio");
  const [cameraPreview, setCameraPreview] = useState<CameraPreviewStatus | null>(null);
  const [cameraPreviewLoading, setCameraPreviewLoading] = useState(false);
  const [cameraStreamNonce, setCameraStreamNonce] = useState(0);
  const [recordingResult, setRecordingResult] = useState<AudioRecordingResult | null>(null);
  const recordingStartedAtRef = useRef<number>(0);
  const [globalShortcutsSupported, setGlobalShortcutsSupported] = useState(false);
  const [globalShortcutsEnabled, setGlobalShortcutsEnabled] = useState(false);
  const [globalShortcutsBusy, setGlobalShortcutsBusy] = useState(false);

  useEffect(() => {
    if (!engineClient.isTauri()) return;
    let active = true;
    void engineClient
      .getGlobalShortcutsStatus()
      .then((st) => {
        if (!active) return;
        setGlobalShortcutsSupported(st.supported);
        setGlobalShortcutsEnabled(st.enabled);
      })
      .catch(() => {});

    let unlisten: (() => void) | null = null;
    void listen<MusicPackageSummary>("studio:global-shortcut-summary", (event) => {
      if (!active || !event.payload) return;
      arrangerRevision.current++;
      setArranger(event.payload);
    }).then((fn) => {
      if (!active) fn();
      else unlisten = fn;
    });

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, []);

  const handleToggleGlobalShortcuts = useCallback(
    async (enabled: boolean) => {
      setGlobalShortcutsBusy(true);
      try {
        const st = await engineClient.setGlobalShortcutsEnabled(enabled);
        setGlobalShortcutsEnabled(st.enabled);
        if (st.enabled) {
          appendLog(
            st.note
              ? `Atalhos globais ativados (${st.backend}). ${st.note}`
              : `Atalhos globais ativados (${st.backend}): F1–F12 e 1–4 funcionam mesmo fora da janela.`,
            "Opções",
          );
        } else {
          appendLog("Atalhos globais desativados.", "Opções");
        }
      } catch (error) {
        setGlobalShortcutsEnabled(false);
        setStatusMsg(`Erro ao configurar atalhos globais: ${String(error)}`);
      } finally {
        setGlobalShortcutsBusy(false);
      }
    },
    [appendLog, setStatusMsg],
  );

  const handleSelectCamera = useCallback(
    async (cameraId: string | null) => {
      if (isRecording) return;
      setCameraPreviewLoading(true);
      try {
        const st = await engineClient.selectCameraDevice(cameraId);
        setCameraPreview(st);
        setCameraStreamNonce((n) => n + 1);
        if (st.camera_available) {
          appendLog(`Câmera selecionada: ${st.camera_name ?? "Câmera padrão"}.`, "Gravação");
        } else if (cameraId === "none") {
          appendLog("Modo tela escura selecionado para gravação MP4.", "Gravação");
        } else {
          appendLog("Nenhuma câmera ativa detectada no momento.", "Gravação");
        }
      } catch (error) {
        setStatusMsg(`Erro ao trocar câmera: ${String(error)}`);
      } finally {
        setCameraPreviewLoading(false);
      }
    },
    [appendLog, isRecording, setStatusMsg],
  );

  const handleRefreshCameras = useCallback(async () => {
    if (isRecording) return;
    setCameraPreviewLoading(true);
    try {
      const currentId = cameraPreview?.selected_camera_id ?? null;
      const st = await engineClient.selectCameraDevice(currentId);
      setCameraPreview(st);
      setCameraStreamNonce((n) => n + 1);
    } catch (error) {
      setStatusMsg(`Erro ao atualizar câmeras: ${String(error)}`);
    } finally {
      setCameraPreviewLoading(false);
    }
  }, [cameraPreview?.selected_camera_id, isRecording, setStatusMsg]);

  useEffect(() => {
    return () => {
      void engineClient.stopCameraPreview().catch(() => {});
    };
  }, []);

  const handleRecordingModeChange = useCallback(
    async (nextMode: RecordingMode) => {
      if (isRecording || recordingBusyRef.current) return;
      setRecordingMode(nextMode);
      if (nextMode === "video") {
        setCameraPreviewLoading(true);
        try {
          const st = await engineClient.startCameraPreview();
          setCameraPreview(st);
          setCameraStreamNonce((n) => n + 1);
          if (st.error) {
            appendLog(st.error, "Gravação");
          } else if (st.camera_available) {
            appendLog(
              `Câmera conectada para prévia: ${st.camera_name ?? "Câmera padrão"}.`,
              "Gravação",
            );
          } else {
            appendLog(
              "Nenhuma câmera ativa detectada; o vídeo MP4 será gravado com tela escura.",
              "Gravação",
            );
          }
        } catch (error) {
          setCameraPreview({
            active: true,
            camera_available: false,
            camera_name: null,
            preview_url: null,
            recording: false,
            error: String(error),
          });
        } finally {
          setCameraPreviewLoading(false);
        }
      } else {
        setCameraPreview(null);
        setCameraPreviewLoading(false);
        try {
          await engineClient.stopCameraPreview();
        } catch {
          // ignore
        }
      }
    },
    [appendLog, isRecording],
  );

  useEffect(() => {
    if (!isRecording) return;
    const id = window.setInterval(() => {
      const elapsed = Math.max(0, (performance.now() - recordingStartedAtRef.current) / 1000);
      setRecordingElapsedSecs(elapsed);
    }, 250);
    return () => window.clearInterval(id);
  }, [isRecording]);

  const handleToggleRecording = useCallback(async () => {
    if (recordingBusyRef.current) return;
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Gravação requer motor de áudio ativo.");
      return;
    }
    recordingBusyRef.current = true;
    setRecordingBusy(true);
    try {
      if (!isRecording) {
        setRecordingResult(null);
        const st =
          recordingMode === "video"
            ? await engineClient.startVideoRecording()
            : await engineClient.startAudioRecording();
        recordingStartedAtRef.current = performance.now();
        setRecordingElapsedSecs(0);
        setRecordingMicActive(st.mic_active);
        setIsRecording(true);
        if (recordingMode === "video") {
          const previewSt = await engineClient.getCameraPreviewStatus().catch(() => null);
          if (previewSt) {
            setCameraPreview(previewSt);
            setCameraStreamNonce((n) => n + 1);
          }
          const camDesc = st.camera_active
            ? `câmera ${st.camera_name ?? "padrão"}`
            : "tela escura (sem câmera)";
          const micDesc = st.mic_active
            ? `áudio interno + ${st.mic_name ?? "microfone padrão"}`
            : "somente áudio interno";
          appendLog(`Gravação de vídeo MP4 iniciada (${camDesc}; ${micDesc}).`, "Gravação");
        } else {
          appendLog(
            st.mic_active
              ? `Gravação iniciada (áudio interno + ${st.mic_name ?? "microfone padrão"}).`
              : "Gravação iniciada (somente áudio interno; microfone indisponível).",
            "Gravação",
          );
        }
      } else {
        const res =
          recordingMode === "video"
            ? await engineClient.stopVideoRecording()
            : await engineClient.stopAudioRecording();
        setIsRecording(false);
        setRecordingElapsedSecs(0);
        setRecordingMicActive(false);
        setRecordingResult(res);
        if (recordingMode === "video") {
          const previewSt = await engineClient.getCameraPreviewStatus().catch(() => null);
          if (previewSt) {
            setCameraPreview(previewSt);
            setCameraStreamNonce((n) => n + 1);
          }
        }
        appendLog(
          res.file_path
            ? `Gravação salva em ${res.file_path}`
            : `Gravação baixada: ${res.file_name}`,
          "Gravação",
        );
      }
    } catch (error) {
      setStatusMsg(`Erro na gravação: ${String(error)}`);
    } finally {
      recordingBusyRef.current = false;
      setRecordingBusy(false);
    }
  }, [appendLog, isRecording, recordingMode, setStatusMsg]);

  // Track original BPM per loaded rhythm/style (never overwritten by manual BPM edits)
  const originalBpmStyleKeyRef = useRef<string>("");
  const [originalBpm, setOriginalBpm] = useState<number>(arranger.bpm);
  const lastMainVariationRef = useRef<string>("Variation 1");
  const rhythmPlayingRef = useRef<boolean>(arranger.rhythm_playing);

  useEffect(() => {
    rhythmPlayingRef.current = arranger.rhythm_playing;
  }, [arranger.rhythm_playing]);

  useEffect(() => {
    if (arranger.active_section.startsWith("Variation")) {
      lastMainVariationRef.current = arranger.active_section;
    }
  }, [arranger.active_section]);

  useEffect(() => {
    const key = `${arranger.file_path}::${arranger.active_style_index}`;
    if (key !== originalBpmStyleKeyRef.current) {
      originalBpmStyleKeyRef.current = key;
      if (Number.isFinite(arranger.bpm) && arranger.bpm >= 40) {
        setOriginalBpm(Math.round(arranger.bpm));
      }
    }
  }, [arranger.file_path, arranger.active_style_index, arranger.bpm]);

  useEffect(() => {
    if (!engineClient.hasLiveBackend()) return;
    let alive = true;
    let telemetryPending = false;
    let arrangerPending = false;
    let snapshotPending = false;
    const startupError = (label: string, err: unknown) => {
      if (alive) setStatusMsg(`Erro ao inicializar ${label}: ${String(err)}`);
    };
    // Library discovery must never block transport, audio, MIDI, or the first frame.
    engineClient.listMusicPackages().then((pkgs) => {
      if (alive) setPackages((current) => [
        ...current, ...pkgs.filter((pkg) => !current.some((p) => p.file_path === pkg.file_path)),
      ]);
    }).catch((err) => startupError("biblioteca", err));
    if (engineClient.isTauri()) {
      engineClient.getAudioDriverStatus().then((status) => {
        if (alive) setAudioDriverStatus(status);
      }).catch(() => {});
    }
    if (engineClient.isWebRuntime()) {
      engineClient.restoreWebImportedFolders().then(({ folders, activeMode, summary, error }) => {
        if (!alive) return;
        for (const folder of folders) {
          const setFolder = folder.mode === "kontakt" ? setImportedKontaktFolder : setImportedMusicFolder;
          setFolder(importedFolderState(folder));
        }
        if (activeMode) setAppMode(activeMode);
        if (summary) {
          arrangerRevision.current++;
          setArranger(summary);
        }
        if (error) startupError("ritmos da pasta importada", error);
      }).catch((err) => startupError("pastas importadas", err));
    }
    const refreshSnapshot = () => {
      if (snapshotPending) return;
      snapshotPending = true;
      engineClient.getSnapshot().then((snap) => {
        if (!alive) return;
        setSnapshot((current) => paramsEdited.current && current ? current : snap);
        if (!paramsEdited.current) setMasterVolumeDb(snap.params.volume_db);
        if (!midiEdited.current) {
          midiConfigRef.current = snap.midi_config;
          setMidiConfig(snap.midi_config);
          setSelectedMidiPort(snap.midi_config.selected_port ?? "");
        }
        setMidiConfigReady(true);
      }).catch((err) => startupError("configuração", err))
        .finally(() => { snapshotPending = false; });
    };
    const refreshTelemetry = () => {
      if (telemetryPending || bufferPending.current) return;
      telemetryPending = true;
      const revision = bufferRevision.current;
      engineClient.getTelemetry().then((t) => {
        if (!alive || revision !== bufferRevision.current) return;
        setTelemetry(t);
        if (t.requested_buffer_size !== undefined) setBufferSize(t.requested_buffer_size);
        if (!midiEdited.current && t.midi_connected && t.midi_port_name) {
          setSelectedMidiPort((prev) => (prev === t.midi_port_name ? prev : t.midi_port_name!));
        }
      }).catch((err) => startupError("áudio", err))
        .finally(() => { telemetryPending = false; });
    };
    const refreshArranger = () => {
      if (arrangerPending) return;
      arrangerPending = true;
      const revision = arrangerRevision.current;
      engineClient.getArrangerState().then((s) => {
        if (alive && revision === arrangerRevision.current) setArranger(s);
      }).catch((err) => startupError("arranjador", err))
        .finally(() => { arrangerPending = false; });
    };
    const refreshMidi = () => engineClient.listMidiDevices().then((ports) => {
      if (alive) setMidiPorts(ports);
    }).catch((err) => startupError("MIDI", err));
    refreshSnapshot();
    refreshTelemetry();
    refreshArranger();
    refreshMidi();
    const revealTimer = window.setTimeout(() => {
      engineClient.showMainWindow().catch(() => {});
    }, 30);
    const interval = setInterval(() => { refreshTelemetry(); refreshArranger(); }, 100);
    // Background configuration/bootstrap can finish after the initial queries.
    const bootstrapPoll = setInterval(() => { refreshMidi(); refreshSnapshot(); }, 2500);
    return () => {
      alive = false;
      window.clearTimeout(revealTimer);
      clearInterval(interval);
      clearInterval(bootstrapPoll);
    };
  }, []);

  useEffect(() => {
    const closeDetailsMenus = (except?: EventTarget | null) => {
      document.querySelectorAll<HTMLDetailsElement>("details.tools-menu[open]").forEach((el) => {
        if (el !== except) {
          el.open = false;
        }
      });
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      document.querySelectorAll<HTMLDetailsElement>("details.tools-menu[open]").forEach((el) => {
        if (!target || !el.contains(target)) {
          el.open = false;
        }
      });
    };

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const actionButton = target.closest("details.tools-menu[open] button");
      if (actionButton) {
        const details = actionButton.closest<HTMLDetailsElement>("details.tools-menu");
        if (details) {
          details.open = false;
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeDetailsMenus();
      }
    };

    const handleMenuOpen = (e: Event) => {
      const source = (e as CustomEvent<HTMLElement | null>).detail;
      closeDetailsMenus(source);
    };

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("click", handleClick);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("studio:menu-open", handleMenuOpen);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("click", handleClick);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("studio:menu-open", handleMenuOpen);
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("studio:menu-open", { detail: null }));
  }, [appMode]);

  useEffect(() => {
    if (telemetry?.audio_error) appendLog(telemetry.audio_error, "Áudio");
  }, [telemetry?.audio_error, appendLog]);
  useEffect(() => {
    if (telemetry?.configuration_error) appendLog(telemetry.configuration_error, "Configuração");
  }, [telemetry?.configuration_error, appendLog]);
  const importDiagnostics = [...resolveStyWarnings(arranger), arranger.sty_diagnostics_summary].filter(Boolean).join("\n");
  useEffect(() => {
    if (importDiagnostics) appendLog(`${arranger.file_name}\n${importDiagnostics}`, "Importação");
  }, [arranger.file_path, importDiagnostics, appendLog]);

  const updateParams = useCallback(
    (mutator: (draft: EngineParams) => void) => {
      paramsEdited.current = true;
      if (!snapshot) return;
      const next: EngineParams = structuredClone(snapshot.params);
      mutator(next);
      setSnapshot({ ...snapshot, params: next });
      if (engineClient.hasLiveBackend()) {
        engineClient.updateParams(next).catch(() => {});
      }
    },
    [snapshot],
  );

  const handleLoadPackage = useCallback(async (filePath: string, autoPlayOnSwitch?: boolean) => {
    if (!filePath) return;
    const shouldPlay = autoPlayOnSwitch ?? rhythmPlayingRef.current;
    arrangerRevision.current++;
    if (!engineClient.hasLiveBackend()) {
      const name = filePath.split("/").pop() ?? filePath;
      const lower = name.toLowerCase();
      const isSty =
        lower.endsWith(".sty") ||
        lower.endsWith(".prs") ||
        lower.endsWith(".sst") ||
        lower.endsWith(".bcs");
      setArranger((prev) => ({
        ...prev,
        file_name: name,
        file_path: filePath,
        source_format: isSty ? "sty" : "music",
        rhythm_playing: shouldPlay,
      }));
      setStatusMsg(`Preview selecionado: ${name}`);
      return;
    }
    setStatusMsg("Importando pacote...");
    try {
      let nextState = await engineClient.loadMusicPackage(filePath);
      if (shouldPlay && !nextState.rhythm_playing && nextState.styles.length > 0) {
        nextState = await engineClient.setArrangerTransport(true, null, null, null, null);
      } else if (!shouldPlay && nextState.rhythm_playing) {
        nextState = await engineClient.setArrangerTransport(false, null, null, null, null);
      }
      arrangerRevision.current++;
      if (!importedMusicFolder) {
        lastMusicPackagePath.current = nextState.file_path;
      }
      setArranger(nextState);
      setStatusMsg(
        `Carregado ${nextState.file_name}: ${nextState.instruments.length} timbres e ${nextState.styles.length} estilo(s)`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao carregar pacote: ${String(err)}`);
    }
  }, [importedMusicFolder]);

  const handleLoadKontaktPackage = useCallback(async (filePath: string, autoPlayOnSwitch?: boolean) => {
    if (!filePath) return;
    const shouldPlay = autoPlayOnSwitch ?? rhythmPlayingRef.current;
    arrangerRevision.current++;
    if (!engineClient.hasLiveBackend()) {
      const name = filePath.split("/").pop() ?? filePath;
      setArranger((prev) => ({
        ...prev,
        file_name: name,
        file_path: filePath,
        source_format: "kontakt",
        rhythm_playing: shouldPlay,
      }));
      setStatusMsg(`Kit (preview): ${name}`);
      return;
    }
    setStatusMsg("Carregando kit (.nkm / .ncw + .STY)...");
    try {
      let nextState = await engineClient.loadKontaktPackage(filePath);
      if (shouldPlay && !nextState.rhythm_playing && nextState.styles.length > 0) {
        nextState = await engineClient.setArrangerTransport(true, null, null, null, null);
      } else if (!shouldPlay && nextState.rhythm_playing) {
        nextState = await engineClient.setArrangerTransport(false, null, null, null, null);
      }
      arrangerRevision.current++;
      setArranger(nextState);
      if (!importedKontaktFolder) {
        setKontaktPackages((prev) => mergePackageEntry(prev, nextState, "kontakt"));
      }
      setStatusMsg(
        `Kit carregado: ${nextState.file_name} (${nextState.instruments.length} timbres, ${nextState.styles.length} ritmo(s))`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao carregar kit: ${String(err)}`);
    }
  }, [importedKontaktFolder]);

  const handlePickKontaktDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador disponível no PiangoTech");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Selecionando pasta de um kit (.nkm / .nki)...");
    try {
      const result = await engineClient.pickKontaktDialog();
      if (!result) {
        setStatusMsg("Importação cancelada.");
        return;
      }
      arrangerRevision.current++;
      setAppMode("kontakt");
      setImportedKontaktFolder(importedFolderState(result));
      setArranger(result.summary);
      setStatusMsg(
        result.persistence_error
          ? `Kit carregado: ${result.summary.file_name} (aviso ao salvar no navegador: ${result.persistence_error})`
          : `Kit carregado: ${result.summary.file_name} (${result.summary.instruments.length} timbres, ${result.summary.styles.length} ritmo(s))`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao importar pasta: ${String(err)}`);
    }
  }, []);

  const handlePickKontaktFolderDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador de pasta disponível no PiangoTech");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Selecionando pasta de kits (.nkm / .nki)...");
    try {
      const result = await engineClient.pickKontaktFolderDialog();
      if (!result) {
        setStatusMsg("Seleção de pasta cancelada.");
        return;
      }
      arrangerRevision.current++;
      setAppMode("kontakt");
      setImportedKontaktFolder(importedFolderState(result));
      setArranger(result.summary);
      setStatusMsg(
        result.persistence_error
          ? `Pasta carregada: ${result.folder_name} (${result.entries.length} kit(s)) — aviso ao salvar no navegador: ${result.persistence_error}`
          : `Pasta carregada: ${result.folder_name} (${result.entries.length} kit(s))`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao carregar pasta: ${String(err)}`);
    }
  }, []);

  const handleSwitchMode = useCallback(
    async (nextMode: StudioAppMode) => {
      if (nextMode === appMode) return;
      const unloadWebPackage = async () => {
        if (!engineClient.isWebRuntime()) return;
        const summary = await engineClient.unloadWebArrangerPackage();
        arrangerRevision.current++;
        setArranger(summary);
      };
      if (nextMode === "kontakt") {
        if (arranger.file_path && arranger.source_format !== "kontakt" && !importedMusicFolder) {
          lastMusicPackagePath.current = arranger.file_path;
        }
        setAppMode("kontakt");
        if (importedKontaktFolder && importedKontaktFolder.packages.length > 0) {
          await handleLoadKontaktPackage(importedKontaktFolder.packages[0].file_path, false);
          return;
        }
        if (!engineClient.hasLiveBackend()) {
          const first = kontaktPackages[0];
          if (first) {
            setArranger((prev) => ({
              ...prev,
              file_name: first.file_name,
              file_path: first.file_path,
              source_format: "kontakt",
            }));
          }
          return;
        }
        setStatusMsg("Carregando kits (.nkm / .nki)...");
        try {
          const list = await engineClient.listKontaktPackages();
          setKontaktPackages(list);
          if (list.length > 0) {
            await handleLoadKontaktPackage(list[0].file_path, false);
          } else {
            await unloadWebPackage();
            setStatusMsg("Nenhum kit encontrado. Clique em 'Importar um kit'.");
          }
        } catch (err) {
          setStatusMsg(`Falha ao listar kits: ${String(err)}`);
        }
      } else {
        setAppMode("music_studio");
        const restorePath =
          importedMusicFolder?.packages[0]?.file_path ||
          lastMusicPackagePath.current ||
          packages[0]?.file_path;
        if (restorePath) {
          await handleLoadPackage(restorePath, false);
        } else {
          try {
            await unloadWebPackage();
          } catch (err) {
            setStatusMsg(`Falha ao voltar ao Music Studio: ${String(err)}`);
          }
        }
      }
    },
    [
      appMode,
      arranger.file_path,
      arranger.source_format,
      importedKontaktFolder,
      importedMusicFolder,
      kontaktPackages,
      packages,
      handleLoadKontaktPackage,
      handleLoadPackage,
    ],
  );

  const handlePickFileDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador nativo disponível no aplicativo desktop Tauri");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Abrindo explorador de arquivos...");
    try {
      const nextState = await engineClient.pickMusicPackageDialog();
      if (!nextState) {
        setStatusMsg("Importação cancelada.");
        return;
      }
      arrangerRevision.current++;
      setArranger(nextState);
      if (!importedMusicFolder) {
        setPackages((prev) => mergePackageEntry(prev, nextState, "music"));
      }
      setStatusMsg(
        `Carregado ${nextState.file_name}: ${nextState.instruments.length} timbres e ${nextState.styles.length} estilo(s)`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao abrir arquivo .Music: ${String(err)}`);
    }
  }, [importedMusicFolder]);

  const handlePickMusicFolderDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador de pasta .Music disponível no aplicativo desktop Tauri");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Selecionando pasta de ritmos .Music...");
    try {
      const result = await engineClient.pickMusicFolderDialog();
      if (!result) {
        setStatusMsg("Seleção de pasta .Music cancelada.");
        return;
      }
      arrangerRevision.current++;
      setImportedMusicFolder(importedFolderState(result));
      setArranger(result.summary);
      setStatusMsg(
        result.persistence_error
          ? `Pasta .Music carregada: ${result.folder_name} (${result.entries.length} ritmo(s)) — aviso ao salvar no navegador: ${result.persistence_error}`
          : `Pasta .Music carregada: ${result.folder_name} (${result.entries.length} ritmo(s))`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao carregar pasta .Music: ${String(err)}`);
    }
  }, []);

  const handlePickStyDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador de ritmos .STY disponível no aplicativo desktop Tauri");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Selecionando arquivo(s) .STY...");
    try {
      const nextState = await engineClient.pickStyDialog();
      if (!nextState) {
        setStatusMsg("Importação .STY cancelada.");
        return;
      }
      arrangerRevision.current++;
      setArranger(nextState);
      if (!importedMusicFolder) {
        setPackages((prev) => mergePackageEntry(prev, nextState, "sty"));
      }
      const sfInfo = nextState.soundfont_name ? ` • SF2: ${nextState.soundfont_name}` : "";
      setStatusMsg(
        `Carregado ${nextState.file_name}: ${nextState.styles.length} estilo(s) .STY${sfInfo}`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao abrir arquivo .STY: ${String(err)}`);
    }
  }, [importedMusicFolder]);

  const handlePickStyFolderDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador de pasta .STY disponível no aplicativo desktop Tauri");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Selecionando pasta de ritmos .STY...");
    try {
      const result = await engineClient.pickStyFolderDialog();
      if (!result) {
        setStatusMsg("Seleção de pasta .STY cancelada.");
        return;
      }
      arrangerRevision.current++;
      setImportedMusicFolder(importedFolderState(result));
      if (result.persistence_error) setStatusMsg(`Falha ao manter a pasta após fechar o navegador: ${result.persistence_error}`);
      setArranger(result.summary);
      const sfInfo = result.summary.soundfont_name ? ` • SF2: ${result.summary.soundfont_name}` : "";
      setStatusMsg(
        `Pasta .STY carregada: ${result.folder_name} (${result.summary.styles.length} ritmo(s))${sfInfo}`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao carregar pasta .STY: ${String(err)}`);
    }
  }, []);

  const handlePickSoundfontDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador de SoundFont .SF2 disponível no aplicativo desktop Tauri");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Selecionando SoundFont (.sf2)...");
    try {
      const nextState = await engineClient.pickSoundfontDialog();
      if (!nextState) {
        setStatusMsg("Seleção de SoundFont cancelada.");
        return;
      }
      arrangerRevision.current++;
      setArranger(nextState);
      setStatusMsg(
        `SoundFont carregado: ${nextState.soundfont_name ?? "SF2"} (${nextState.instruments.length} timbres)`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao carregar SoundFont .SF2: ${String(err)}`);
    }
  }, []);

  const handlePickInstrumentDialog = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Importador de timbres .Instrument disponível no aplicativo desktop Tauri");
      return;
    }
    arrangerRevision.current++;
    setStatusMsg("Selecionando timbre (.Instrument)...");
    try {
      const nextState = await engineClient.pickInstrumentDialog(true);
      if (!nextState) {
        setStatusMsg("Importação de timbre cancelada.");
        return;
      }
      arrangerRevision.current++;
      setArranger(nextState);
      const activeInst = nextState.instruments.find(
        (i) => i.index === nextState.upper1_instrument,
      );
      setStatusMsg(
        `Timbre importado em Upper 1: ${activeInst?.name ?? "Instrument"} (${nextState.instruments.length} timbres no pacote)`,
      );
    } catch (err) {
      setStatusMsg(`Falha ao importar timbre .Instrument: ${String(err)}`);
    }
  }, []);

  const handleMasterVolumeChange = useCallback(
    (nextDb: number) => {
      const clamped = Math.max(-36, Math.min(6, Math.round(nextDb * 2) / 2));
      setMasterVolumeDb(clamped);
      updateParams((d) => {
        d.volume_db = clamped;
      });
    },
    [updateParams],
  );

  const handleAudioDriverChange = useCallback(
    async (driver: string, deviceName?: string | null) => {
      if (!engineClient.isTauri() || audioDriverBusy) return;
      setAudioDriverBusy(true);
      try {
        const next = await engineClient.setAudioDriver(driver, deviceName ?? null);
        setAudioDriverStatus(next);
        setStatusMsg(
          next.active_driver === "asio"
            ? `Driver ASIO ativado${next.active_device ? `: ${next.active_device}` : ""}.`
            : "Driver padrão do Windows (WASAPI) ativado.",
        );
      } catch (err) {
        setStatusMsg(`Falha ao alternar driver de áudio: ${String(err)}`);
        setLogsOpen(true);
      } finally {
        setAudioDriverBusy(false);
      }
    },
    [audioDriverBusy, setStatusMsg],
  );

  const handleBufferSizeChange = useCallback(async (nextSize: number) => {
    if (bufferPending.current || ![256, 512, 1024].includes(nextSize)) return;
    if (!engineClient.hasLiveBackend()) {
      setBufferSize(nextSize);
      return;
    }
    const isWeb = engineClient.isWebRuntime();
    if (!isWeb) setBufferSize(nextSize);
    bufferPending.current = true;
    bufferRevision.current++;
    setBufferBusy(true);
    try {
      const nextTelemetry = await engineClient.setAudioBufferSize(nextSize);
      setTelemetry(nextTelemetry);
      setBufferSize(nextTelemetry.requested_buffer_size ?? nextSize);
      if (isWeb) {
        if (nextTelemetry.web_audio_buffer?.pending_reload) {
          setStatusMsg(`Bloco de ${nextSize} amostras selecionado. Use “Aplicar ao recarregar” para mudar o áudio.`);
        }
        return;
      }
      setStatusMsg(`Buffer estrito aceito pelo backend: ${nextSize} frames. Sem tamanho alternativo; o callback observado e a estimativa de saída são mostrados separadamente.`);

    } catch (err) {
      if (isWeb) {
        setStatusMsg(`Falha ao salvar a escolha de buffer: ${String(err)}`);
        setLogsOpen(true);
        return;
      }
      setTelemetry((current) => current ? { ...current, requested_buffer_size: nextSize, buffer_size: 0, latency_ms: 0, output_latency_ms: null, audio_active: false } : current);
      setStatusMsg(`Falha ao configurar buffer estrito ${nextSize}: ${String(err)}. Nenhum buffer alternativo foi solicitado.`);
      setLogsOpen(true);
    } finally {
      bufferPending.current = false;
      setBufferBusy(false);
    }
  }, []);

  const handleTempoLockToggle = useCallback(async () => {
    const nextLocked = !arranger.tempo_locked;
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => ({ ...prev, tempo_locked: nextLocked }));
      return;
    }
    const nextState = await engineClient.setArrangerTransport(
      arranger.rhythm_playing,
      null,
      null,
      null,
      nextLocked,
    );
    arrangerRevision.current++;
    setArranger(nextState);
  }, [arranger.rhythm_playing, arranger.tempo_locked]);

  const handleSelectStyle = useCallback(async (idx: number) => {
    if (!Number.isFinite(idx)) return;
    const wasPlaying = rhythmPlayingRef.current;
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => ({ ...prev, active_style_index: idx }));
      return;
    }
    let nextState = await engineClient.setArrangerStyle(idx);
    if (wasPlaying && !nextState.rhythm_playing && nextState.styles.length > 0) {
      nextState = await engineClient.setArrangerTransport(true, null, null, null, null);
    } else if (!wasPlaying && nextState.rhythm_playing) {
      nextState = await engineClient.setArrangerTransport(false, null, null, null, null);
    }
    arrangerRevision.current++;
    setArranger(nextState);
  }, []);

  const handleSectionClick = useCallback(async (sectionName: string) => {
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => {
        if (sectionName.startsWith("Variation")) {
          lastMainVariationRef.current = sectionName;
        }
        if (
          sectionName.startsWith("Ending") &&
          (prev.active_section === sectionName || prev.pending_section === sectionName)
        ) {
          return {
            ...prev,
            active_section: lastMainVariationRef.current,
            pending_section: null,
          };
        }
        return { ...prev, active_section: sectionName, pending_section: null };
      });
      return;
    }
    const nextState = await engineClient.setArrangerSection(sectionName, false);
    arrangerRevision.current++;
    setArranger(nextState);
  }, []);

  const handleTogglePlay = useCallback(async () => {
    const nextPlay = !arranger.rhythm_playing;
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => ({
        ...prev,
        rhythm_playing: nextPlay,
        pending_section: nextPlay ? prev.pending_section : null,
        active_section: prev.active_section.startsWith("Ending")
          ? lastMainVariationRef.current
          : prev.active_section,
      }));
      return;
    }
    const nextState = await engineClient.setArrangerTransport(nextPlay, null, null, null);
    arrangerRevision.current++;
    setArranger(nextState);
  }, [arranger.rhythm_playing]);

  const handleStopPlayback = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => ({
        ...prev,
        rhythm_playing: false,
        pending_section: null,
        active_section: prev.active_section.startsWith("Ending")
          ? lastMainVariationRef.current
          : prev.active_section,
      }));
      return;
    }
    if (!arranger.rhythm_playing && !arranger.pending_section && !arranger.active_section.startsWith("Ending")) {
      return;
    }
    const nextState = await engineClient.setArrangerTransport(false, null, null, null);
    await engineClient.allNotesOff().catch(() => {});
    arrangerRevision.current++;
    setArranger(nextState);
  }, [arranger.rhythm_playing, arranger.pending_section, arranger.active_section]);

  const handleExitApp = useCallback(async () => {
    try {
      await engineClient.exitApplication();
    } catch (err) {
      setStatusMsg(`Erro ao encerrar o aplicativo: ${String(err)}`);
    }
  }, [setStatusMsg]);

  const handleTransportFlag = useCallback(
    async (field: "sync_start" | "auto_fill", val: boolean) => {
      if (!engineClient.hasLiveBackend()) {
        setArranger((prev) => ({ ...prev, [field]: val }));
        return;
      }
      const nextState = await engineClient.setArrangerTransport(
        arranger.rhythm_playing,
        field === "sync_start" ? val : null,
        null,
        field === "auto_fill" ? val : null,
      );
      arrangerRevision.current++;
      setArranger(nextState);
    },
    [arranger.rhythm_playing],
  );

  const handleBpmChange = useCallback(
    async (bpmVal: number) => {
      const clamped = Math.max(40, Math.min(240, Math.round(bpmVal)));
      if (!engineClient.hasLiveBackend()) {
        setArranger((prev) => ({ ...prev, bpm: clamped }));
        return;
      }
      const nextState = await engineClient.setArrangerTransport(
        arranger.rhythm_playing,
        null,
        clamped,
        null,
      );
      arrangerRevision.current++;
      setArranger(nextState);
    },
    [arranger.rhythm_playing],
  );

  const handleVoiceChange = useCallback(
    async (
      slot: "upper1" | "upper2" | "lower" | "split",
      instIdx: number | null,
      splitKey: number | null = null,
      splitEnabled: boolean | null = null,
      chordScanLower: boolean | null = null,
      chordScanUpper: boolean | null = null,
      upperOctave: number | null = null,
      transpose: number | null = null,
      chordMode?: string | null,
    ) => {
      if (!engineClient.hasLiveBackend()) {
        setArranger((prev) => ({
          ...prev,
          upper1_instrument: slot === "upper1" && instIdx !== null ? instIdx : prev.upper1_instrument,
          upper2_instrument: slot === "upper2" ? instIdx : prev.upper2_instrument,
          lower_instrument: slot === "lower" ? instIdx : prev.lower_instrument,
          split_key: splitKey ?? prev.split_key,
          split_enabled: splitEnabled ?? prev.split_enabled,
          chord_scan_lower: chordScanLower ?? prev.chord_scan_lower,
          chord_scan_upper: chordScanUpper ?? prev.chord_scan_upper,
          upper_octave: upperOctave ?? prev.upper_octave,
          transpose: transpose ?? prev.transpose,
          chord_mode: chordMode ?? prev.chord_mode,
        }));
        return;
      }
      const nextState =
        chordMode !== undefined
          ? await engineClient.setArrangerKeyboardVoice(
              slot,
              instIdx,
              splitKey,
              splitEnabled,
              chordScanLower,
              chordScanUpper,
              upperOctave,
              transpose,
              chordMode,
            )
          : await engineClient.setArrangerKeyboardVoice(
              slot,
              instIdx,
              splitKey,
              splitEnabled,
              chordScanLower,
              chordScanUpper,
              upperOctave,
              transpose,
            );
      arrangerRevision.current++;
      setArranger(nextState);
    },
    [],
  );

  const handleTrackVolume = useCallback(async (slot: number, vol: number) => {
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => {
        const nextVols = [...prev.track_volumes];
        nextVols[slot] = vol;
        return { ...prev, track_volumes: nextVols };
      });
      return;
    }
    const nextState = await engineClient.setArrangerTrackVolume(slot, vol);
    arrangerRevision.current++;
    setArranger(nextState);
  }, []);

  const handleChordSelect = useCallback(async (rootPc: number, quality: string) => {
    const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const suffix =
      quality === "Minor"
        ? "m"
        : quality === "Min7"
          ? "m7"
          : quality === "Dom7"
            ? "7"
            : "";
    const label = `${NOTE_NAMES[((rootPc % 12) + 12) % 12]}${suffix}`;
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => ({
        ...prev,
        detected_chord_root: rootPc,
        detected_chord_quality: quality,
        detected_chord: label,
        rhythm_playing: prev.sync_start ? true : prev.rhythm_playing,
      }));
      return;
    }
    let nextState = await engineClient.setArrangerChord(rootPc, quality);
    if (nextState.sync_start && !nextState.rhythm_playing && nextState.styles.length > 0) {
      nextState = await engineClient.setArrangerTransport(true, null, null, null, null);
    }
    arrangerRevision.current++;
    setArranger(nextState);
  }, []);

  const handleApplyOts = useCallback(async (otsIndex: number) => {
    if (!engineClient.hasLiveBackend()) {
      setArranger((prev) => {
        const preset = (prev.ots_presets ?? []).find((p) => p.index === otsIndex);
        if (!preset) return prev;
        return {
          ...prev,
          upper1_instrument: preset.upper1_instrument,
          upper2_instrument: preset.upper2_instrument,
          lower_instrument: preset.lower_instrument,
        };
      });
      return;
    }
    try {
      const nextState = await engineClient.applyArrangerOts(otsIndex);
      arrangerRevision.current++;
      setArranger(nextState);
      const applied = (nextState.ots_presets ?? []).find((p) => p.index === otsIndex);
      if (applied) {
        setStatusMsg(`OTS aplicado: ${applied.name}`);
      }
    } catch (err) {
      setStatusMsg(`Falha ao aplicar OTS: ${String(err)}`);
    }
  }, []);

  const commitMidiConfig = useCallback((next: MidiConfig) => {
    midiEdited.current = true;
    midiConfigRef.current = next;
    setMidiConfig(next);
    setSnapshot((current) => current ? { ...current, midi_config: next } : current);
  }, []);

  const handleVelocityCurve = useCallback((curve: [number, number][]) => {
    const previous = midiConfigRef.current;
    const next = { ...previous, velocity_curve: curve };
    commitMidiConfig(next);
    if (!engineClient.hasLiveBackend()) return;
    // Serialize full-config writes with port connection, so neither can restore stale fields.
    midiWriteQueue.current = midiWriteQueue.current.then(() => engineClient.updateMidiConfig(next)).catch((err) => {
      if (midiConfigRef.current === next) commitMidiConfig(previous);
      setStatusMsg(`Erro ao ajustar curva de velocidade: ${String(err)}`);
    });
  }, [commitMidiConfig]);

  const handleMidiConnect = useCallback((portName: string) => {
    const previous = midiConfigRef.current;
    const next = { ...previous, selected_port: portName || null };
    commitMidiConfig(next);
    setSelectedMidiPort(portName);
    if (!engineClient.hasLiveBackend()) return;
    midiWriteQueue.current = midiWriteQueue.current.then(async () => {
      if (portName) {
        const msg = await engineClient.connectMidiDevice(portName);
        setStatusMsg(`MIDI conectado: ${msg}`);
      } else if (engineClient.isWebRuntime()) {
        await engineClient.connectMidiDevice("");
      } else {
        await engineClient.updateMidiConfig(next);
      }
    }).catch((err) => {
      if (midiConfigRef.current === next) {
        commitMidiConfig(previous);
        setSelectedMidiPort(previous.selected_port ?? "");
      }
      setStatusMsg(`Erro MIDI: ${String(err)}`);
    });
  }, [commitMidiConfig]);

  const handleToggleSustain = () => {
    const next = !sustainOn;
    setSustainOn(next);
    if (engineClient.hasLiveBackend()) {
      engineClient.setPedal("sustain", next ? 1.0 : 0.0).catch(() => {});
    }
  };

  const handlePanic = () => {
    if (engineClient.hasLiveBackend()) {
      engineClient.allNotesOff().catch(() => {});
    }
  };

  const handleExportWav = useCallback(async () => {
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Exportação WAV disponível no app Tauri");
      return;
    }
    try {
      const outPath = await engineClient.exportDemoWav();
      setStatusMsg(`WAV exportado em ${outPath}`);
    } catch (err) {
      setStatusMsg(`Erro ao exportar WAV: ${String(err)}`);
    }
  }, []);

  const runTool = useCallback(async (action: () => Promise<void>) => {
    if (toolsPending.current) return;
    if (!engineClient.hasLiveBackend()) {
      setStatusMsg("Ferramentas disponíveis no aplicativo desktop Tauri");
      return;
    }
    toolsPending.current = true;
    setToolsBusy(true);
    try { await action(); }
    catch (err) { setStatusMsg(`Falha na ferramenta: ${String(err)}`); }
    finally { toolsPending.current = false; setToolsBusy(false); }
  }, []);

  const handleResetInstruments = () => runTool(async () => {
    arrangerRevision.current++;
    const next = await engineClient.resetArrangerInstruments();
    arrangerRevision.current++;
    setArranger(next);
    setStatusMsg("Timbres restaurados aos padrões do pacote.");
  });
  const handleSaveConfiguration = () => runTool(async () => {
    await midiWriteQueue.current;
    await engineClient.saveCurrentConfiguration();
    setStatusMsg("Configuração atual salva.");
  });
  const restoreMappedLibraryForMode = useCallback(
    async (mode: StudioAppMode) => {
      if (mode === "kontakt") {
        let list = kontaktPackages;
        if (list.length === 0 && engineClient.hasLiveBackend()) {
          list = await engineClient.listKontaktPackages();
          setKontaktPackages(list);
        }
        if (list.length > 0) {
          await handleLoadKontaktPackage(list[0].file_path, false);
        }
      } else {
        const list = engineClient.isWebRuntime() ? await engineClient.listMusicPackages() : packages;
        const mappedMatch = list.find((p) => p.file_path === lastMusicPackagePath.current);
        const restorePath = mappedMatch?.file_path || list[0]?.file_path;
        if (restorePath) {
          await handleLoadPackage(restorePath, false);
        }
      }
    },
    [kontaktPackages, packages, handleLoadKontaktPackage, handleLoadPackage],
  );

  const handleClearImportedFolder = useCallback(async () => {
    const isKontakt = appMode === "kontakt";
    if (!(isKontakt ? importedKontaktFolder : importedMusicFolder)) return;
    if (isKontakt) setImportedKontaktFolder(null);
    else setImportedMusicFolder(null);
    try {
      if (engineClient.isWebRuntime()) {
        const summary = await engineClient.clearWebImportedFolders(appMode);
        if (summary) {
          arrangerRevision.current++;
          setArranger(summary);
        }
      }
      await restoreMappedLibraryForMode(appMode);
      setStatusMsg(isKontakt
        ? "Pasta limpa. Biblioteca mapeada restaurada."
        : "Pasta importada limpa. Biblioteca mapeada restaurada.");
    } catch (err) {
      setStatusMsg(`Falha ao limpar pasta importada: ${String(err)}`);
    }
  }, [appMode, importedKontaktFolder, importedMusicFolder, restoreMappedLibraryForMode, setStatusMsg]);

  const handleClearConfiguration = () => {
    const hadImportedFolder = Boolean(importedMusicFolder || importedKontaktFolder);
    const confirmMsg = hadImportedFolder
      ? "Remover a configuração salva e limpar a pasta importada atual?"
      : "Remover somente a configuração salva? Os ajustes em uso não serão alterados.";
    if (!window.confirm(confirmMsg)) return;
    void runTool(async () => {
      await engineClient.clearSavedConfiguration();
      const shouldRestoreCurrentMode =
        appMode === "kontakt" ? Boolean(importedKontaktFolder) : Boolean(importedMusicFolder);
      if (engineClient.isWebRuntime() && hadImportedFolder) {
        const summary = await engineClient.clearWebImportedFolders();
        if (summary) {
          arrangerRevision.current++;
          setArranger(summary);
        }
      }
      setImportedMusicFolder(null);
      setImportedKontaktFolder(null);
      if (shouldRestoreCurrentMode) {
        await restoreMappedLibraryForMode(appMode);
        setStatusMsg("Configuração salva removida e pasta importada limpa.");
      } else {
        setStatusMsg("Configuração salva removida. Ajustes em uso preservados.");
      }
    });
  };

  const activeStyle = arranger.styles[arranger.active_style_index] ?? arranger.styles[0] ?? null;
  const availableSections = useMemo(
    () => new Set(activeStyle?.sections ?? []),
    [activeStyle],
  );

  const displayedMusicPackages = importedMusicFolder ? importedMusicFolder.packages : packages;
  const displayedKontaktPackages = importedKontaktFolder
    ? importedKontaktFolder.packages
    : kontaktPackages;
  const activeImportedFolder = appMode === "kontakt" ? importedKontaktFolder : importedMusicFolder;
  const activePackageList =
    appMode === "kontakt" ? displayedKontaktPackages : displayedMusicPackages;
  const canStepStyle = arranger.styles.length > 1 || activePackageList.length > 1;

  const handleStepStyle = useCallback(
    (delta: -1 | 1) => {
      if (arranger.styles.length > 1) {
        const nextIdx = arranger.active_style_index + delta;
        if (nextIdx >= 0 && nextIdx < arranger.styles.length) {
          void handleSelectStyle(nextIdx);
          return;
        }
        if (activePackageList.length <= 1) {
          void handleSelectStyle((nextIdx + arranger.styles.length) % arranger.styles.length);
          return;
        }
      }

      if (activePackageList.length > 1) {
        const currentIdx = activePackageList.findIndex(
          (pkg) => pkg.file_path === arranger.file_path,
        );
        const baseIdx = currentIdx >= 0 ? currentIdx : 0;
        const nextPkg =
          activePackageList[(baseIdx + delta + activePackageList.length) % activePackageList.length];
        if (nextPkg) {
          if (appMode === "kontakt") {
            void handleLoadKontaktPackage(nextPkg.file_path);
          } else {
            void handleLoadPackage(nextPkg.file_path);
          }
        }
      }
    },
    [
      arranger.styles.length,
      arranger.active_style_index,
      arranger.file_path,
      activePackageList,
      appMode,
      handleSelectStyle,
      handleLoadKontaktPackage,
      handleLoadPackage,
    ],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.metaKey || event.shiftKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          (target.tagName === "INPUT" &&
            !["button", "checkbox", "radio", "range"].includes(
              (target as HTMLInputElement).type,
            )))
      ) {
        return;
      }

      const key = event.key;
      if (event.altKey && !event.ctrlKey && !event.metaKey && (key === "r" || key === "R")) {
        event.preventDefault();
        void handleToggleRecording();
        return;
      }

      if (!event.ctrlKey && key === "F11") {
        event.preventDefault();
        void engineClient.toggleFullscreen().catch(() => {});
        return;
      }

      if (!event.ctrlKey && key === "Tab") {
        if (target && (target.tagName === "SELECT" || target.closest?.('[role="dialog"]'))) {
          return;
        }
        event.preventDefault();
        setStyleControlHidden((prev) => !prev);
        return;
      }

      if (!event.ctrlKey && key === "F1") {
        event.preventDefault();
        void handleTogglePlay();
        return;
      }

      if (event.repeat || event.altKey || event.metaKey) {
        return;
      }

      const targetSection = event.ctrlKey
        ? CTRL_KEY_TO_SECTION[key]
        : KEY_TO_SECTION[key] ?? (!event.shiftKey ? CODE_TO_SECTION[event.code] : undefined);
      if (!targetSection) {
        return;
      }

      event.preventDefault();
      if (arranger.loaded && !availableSections.has(targetSection)) {
        return;
      }
      void handleSectionClick(targetSection);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [arranger.loaded, availableSections, handleSectionClick, handleTogglePlay, handleToggleRecording]);

  return (
    <div className="studio-shell">
      <ArrangerTopbar
        appMode={appMode}
        onSwitchMode={handleSwitchMode}
        packages={displayedMusicPackages}
        kontaktPackages={displayedKontaktPackages}
        activePackagePath={arranger.file_path}
        styles={arranger.styles}
        activeStyleIndex={arranger.active_style_index}
        midiPorts={midiPorts}
        selectedMidiPort={selectedMidiPort}
        masterVolumeDb={masterVolumeDb}
        bufferSize={bufferSize}
        telemetry={telemetry}
        onLoadPackage={handleLoadPackage}
        onLoadKontaktPackage={handleLoadKontaktPackage}
        onSelectStyle={handleSelectStyle}
        onPickMusicDialog={handlePickFileDialog}
        onPickMusicFolderDialog={handlePickMusicFolderDialog}
        onPickStyDialog={handlePickStyDialog}
        onPickStyFolderDialog={handlePickStyFolderDialog}
        onPickKontaktDialog={handlePickKontaktDialog}
        onPickKontaktFolderDialog={handlePickKontaktFolderDialog}
        importedFolderName={activeImportedFolder?.folderName ?? null}
        importedFolderPath={activeImportedFolder?.folderPath ?? null}
        onClearImportedFolder={handleClearImportedFolder}
        onMidiConnect={handleMidiConnect}
        onOpenLogs={() => setLogsOpen(true)}
        onExportWav={handleExportWav}
        onResetInstruments={handleResetInstruments}
        onSaveConfiguration={handleSaveConfiguration}
        onClearConfiguration={handleClearConfiguration}
        toolsBusy={toolsBusy}
        bufferBusy={bufferBusy}
        onMasterVolumeChange={handleMasterVolumeChange}
        onBufferSizeChange={handleBufferSizeChange}
        audioDriverStatus={audioDriverStatus}
        audioDriverBusy={audioDriverBusy}
        onAudioDriverChange={(driver, dev) => {
          void handleAudioDriverChange(driver, dev);
        }}
        isRecording={isRecording}
        recordingBusy={recordingBusy}
        recordingElapsedSecs={recordingElapsedSecs}
        recordingMicActive={recordingMicActive}
        recordingMode={recordingMode}
        onRecordingModeChange={(mode) => {
          void handleRecordingModeChange(mode);
        }}
        onToggleRecording={() => {
          void handleToggleRecording();
        }}
        globalShortcutsSupported={globalShortcutsSupported}
        globalShortcutsEnabled={globalShortcutsEnabled}
        globalShortcutsBusy={globalShortcutsBusy}
        onToggleGlobalShortcuts={(enabled) => {
          void handleToggleGlobalShortcuts(enabled);
        }}
      />

      {logsOpen && <LogsDialog entries={logs} telemetry={telemetry} onClear={() => setLogs([])} onClose={() => setLogsOpen(false)} />}

      <main className="arranger-workspace arranger-workspace-skin">
        <NativeArrangerConsole
          arranger={arranger}
          midiConfig={midiConfig}
          masterVolumeDb={masterVolumeDb}
          peakL={telemetry?.peak_l ?? 0}
          peakR={telemetry?.peak_r ?? 0}
          sustainOn={sustainOn}
          activeNotes={telemetry?.active_notes ?? []}
          canStepStyle={canStepStyle}
          velocitySettingsReady={midiConfigReady}
          styleControlHidden={styleControlHidden}
          originalBpm={originalBpm}
          onToggleStyleControl={() => setStyleControlHidden((prev) => !prev)}
          onResetTempo={() => {
            void handleBpmChange(originalBpm);
          }}
          onStopPlayback={() => {
            void handleStopPlayback();
          }}
          onExitApp={() => {
            void handleExitApp();
          }}
          onVelocityCurveChange={handleVelocityCurve}
          onTogglePlay={() => {
            void handleTogglePlay();
          }}
          onSectionClick={(sec) => {
            void handleSectionClick(sec);
          }}
          onTransportFlag={(field, val) => {
            void handleTransportFlag(field, val);
          }}
          onBpmChange={(bpmVal) => {
            void handleBpmChange(bpmVal);
          }}
          onTempoLockToggle={() => {
            void handleTempoLockToggle();
          }}
          onMasterVolumeChange={handleMasterVolumeChange}
          onTrackVolumeChange={(slot, vol) => {
            void handleTrackVolume(slot, vol);
          }}
          onVoiceChange={(
            slot,
            instIdx,
            splitKey,
            splitEnabled,
            chordScanLower,
            chordScanUpper,
            upperOctave,
            transpose,
            chordMode,
          ) => {
            void handleVoiceChange(
              slot,
              instIdx,
              splitKey ?? null,
              splitEnabled ?? null,
              chordScanLower ?? null,
              chordScanUpper ?? null,
              upperOctave ?? null,
              transpose ?? null,
              chordMode,
            );
          }}
          onApplyOts={(otsIdx) => {
            void handleApplyOts(otsIdx);
          }}
          onChordSelect={(rootPc, quality) => {
            void handleChordSelect(rootPc, quality);
          }}
          onToggleSustain={handleToggleSustain}
          onPanic={handlePanic}
          onPrevStyle={() => handleStepStyle(-1)}
          onNextStyle={() => handleStepStyle(1)}
          onPickInstrumentDialog={() => {
            void handlePickInstrumentDialog();
          }}
          onPickSoundfontDialog={() => {
            void handlePickSoundfontDialog();
          }}
          onOpenVelocitySettings={() => {}}
          onNoteOn={(note, vel) => {
            if (engineClient.hasLiveBackend()) {
              engineClient.noteOn(note, vel).catch(() => {});
            }
          }}
          onNoteOff={(note) => {
            if (engineClient.hasLiveBackend()) {
              engineClient.noteOff(note).catch(() => {});
            }
          }}
        />
      </main>

      <CameraPreviewOverlay
        visible={recordingMode === "video"}
        status={cameraPreview}
        loading={cameraPreviewLoading}
        isRecording={isRecording && recordingMode === "video"}
        webStream={engineClient.getWebCameraStream()}
        streamNonce={cameraStreamNonce}
        onSelectCamera={(camId) => {
          void handleSelectCamera(camId);
        }}
        onRefreshCameras={() => {
          void handleRefreshCameras();
        }}
      />

      <RecordingToast
        result={recordingResult}
        isDesktop={engineClient.isTauri()}
        onClose={() => setRecordingResult(null)}
        onRevealFolder={(path) => {
          void engineClient.revealRecordingInFolder(path).catch((err) => {
            setStatusMsg(`Erro ao abrir pasta: ${String(err)}`);
          });
        }}
        onOpenFile={(path) => {
          void engineClient.openRecordingFile(path).catch((err) => {
            setStatusMsg(`Erro ao reproduzir gravação: ${String(err)}`);
          });
        }}
      />

      <footer className="keyboard-dock keyboard-dock-compact">
        <div className="app-build-version" aria-label="Versão de compilação">
          <span>
            PiangoTech v{typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.1.1"}
          </span>
          <span className="app-build-sep">•</span>
          <span>
            build {typeof __BUILD_COMMIT__ !== "undefined" ? __BUILD_COMMIT__ : "local"}
          </span>
          <span className="app-build-sep">•</span>
          <span>{engineClient.isTauri() ? "Desktop" : "Web"}</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
