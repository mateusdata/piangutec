import wasmUrl from "../wasm-pkg/music_studio_wasm_bg.wasm?url";
import workletUrl from "../audio/musicStudioWorklet.ts?worker&url";
import type {
  AudioRecordingResult,
  AudioRecordingStatus,
  CameraDeviceInfo,
  CameraPreviewStatus,
  CleanupReport,
  DuplicateScan,
  EngineParams,
  EngineSnapshot,
  EngineTelemetry,
  ImportedFolderResult,
  MidiConfig,
  MidiPortInfo,
  MidiTransportState,
  MusicPackageEntry,
  MusicPackageSummary,
  PresetData,
} from "../types/engine";
import { WebAudioRecorder, WebVideoRecorder } from "./webAudioRecorder";
import {
  discoverKontaktBundlesInFiles,
  extractRootFolderName,
  getRelativePath,
  packBinaryFiles,
  packBrowserFilesStreaming,
  pickBrowserDirectory,
  pickBrowserFiles,
  triggerWavDownload,
} from "./webFilePickers";
import { WebMidiController } from "./webMidi";
import {
  clearWebConfiguration,
  deleteWebFolders,
  getWebAsset,
  loadWebConfiguration,
  loadWebFolders,
  putWebAsset,
  readWebFolderFiles,
  saveWebConfiguration,
  saveWebFolder,
  sha256HexBrowser,
  updateWebFolderActivePath,
  type LoadedWebFolderRecord,
  type PersistedWebEntry,
  type SavedWebFolder,
  type StoredWebEntry,
  type WebFolderMode,
} from "./webStorage";

const WEB_BUFFER_KEY = "piangutec.web-audio-buffer";
const WEB_MIDI_PORT_KEY = "piangutec.web-midi-port";
const DEFAULT_WEB_BUFFER_SIZE = 512;
const WEB_BUFFER_SIZES = [256, DEFAULT_WEB_BUFFER_SIZE, 1024];

interface RuntimeWebFolder {
  mode: WebFolderMode;
  folder_path: string;
  folder_name: string;
  entries: SavedWebFolder["entries"];
  files?: StoredWebEntry[];
  persistedItems?: PersistedWebEntry[];
  activePath: string;
  soundfontRef?: string;
  savedAt: number;
}

function toRuntimeWebFolder(record: LoadedWebFolderRecord): RuntimeWebFolder {
  if (record.schemaVersion === 2) {
    return {
      mode: record.mode,
      folder_path: record.folder_path,
      folder_name: record.folder_name,
      entries: record.entries,
      persistedItems: record.items,
      activePath: record.activePath,
      soundfontRef: record.soundfontRef,
      savedAt: record.savedAt,
    };
  }
  return {
    mode: record.mode,
    folder_path: record.folder_path,
    folder_name: record.folder_name,
    entries: record.entries,
    files: record.files,
    activePath: record.activePath,
    soundfontRef: record.soundfontRef,
    savedAt: record.savedAt,
  };
}

function folderFilePaths(folder: RuntimeWebFolder | undefined): string[] {
  if (!folder) return [];
  if (folder.files) return folder.files.map((f) => f.filePath);
  if (folder.persistedItems) return folder.persistedItems.map((item) => item.filePath);
  return folder.entries.map((entry) => entry.file_path);
}

function readWebBufferSize(): number {
  try {
    const size = Number(window.localStorage.getItem(WEB_BUFFER_KEY));
    if (WEB_BUFFER_SIZES.includes(size)) return size;
  } catch {
    // Storage may be unavailable in a restricted browser context.
  }
  return DEFAULT_WEB_BUFFER_SIZE;
}

function readStoredMidiPort(): string | null {
  try {
    const value = window.localStorage.getItem(WEB_MIDI_PORT_KEY);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeStoredMidiPort(portName: string | null): void {
  try {
    if (portName && portName.trim().length > 0) {
      window.localStorage.setItem(WEB_MIDI_PORT_KEY, portName);
    } else {
      window.localStorage.removeItem(WEB_MIDI_PORT_KEY);
    }
  } catch {
    // Storage may be unavailable in a restricted browser context.
  }
}

type WebAudioContext = AudioContext & { readonly renderQuantumSize?: number };

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

interface RestoredWebFolders {
  folders: Pick<SavedWebFolder, "mode" | "folder_name" | "folder_path" | "entries">[];
  activeMode?: WebFolderMode;
  summary?: MusicPackageSummary;
  error?: string;
}

export class WebEngineAdapter {
  private ctx: WebAudioContext | null = null;
  private requestedBufferSize = readWebBufferSize();
  private readonly initialBufferSize = this.requestedBufferSize;
  private node: AudioWorkletNode | null = null;
  private initPromise: Promise<void> | null = null;
  private fatalInitError: Error | null = null;
  private rpcSeq = 1;
  private pending = new Map<number, PendingRpc>();

  private cachedSnapshot: EngineSnapshot | null = null;
  private cachedTelemetry: EngineTelemetry | null = null;
  private cachedArranger: MusicPackageSummary | null = null;

  private midi: WebMidiController;
  private midiConnected = false;
  private midiPortName: string | null = null;

  private musicLibrary = new Map<string, StoredWebEntry>();
  private importedFolders = new Map<WebFolderMode, RuntimeWebFolder>();
  private audioRecorder = new WebAudioRecorder();
  private videoRecorder = new WebVideoRecorder();
  private configurationRestore: Promise<void> | null = null;
  private folderRestore: Promise<RestoredWebFolders> | null = null;
  private folderQueue = Promise.resolve();
  private activePackageRef: string | null = null;
  private activeSoundfontRef: string | null = null;
  private gestureAttached = false;

  constructor() {
    this.midi = new WebMidiController(
      (bytes) => {
        if (this.node) {
          if (this.ctx?.state !== "running") {
            this.resumeAudio().catch(() => {});
          }
          if (bytes.length <= 3) {
            this.node.port.postMessage({
              type: "midi_short",
              status: bytes[0] ?? 0,
              d1: bytes[1] ?? 0,
              d2: bytes[2] ?? 0,
            });
          } else {
            const copy = new Uint8Array(bytes);
            this.node.port.postMessage({ type: "midi_bytes", bytes: copy }, [copy.buffer]);
          }
        } else {
          this.resumeAudio().catch(() => {});
        }
      },
      (connected, portName) => {
        this.midiConnected = connected;
        this.midiPortName = portName;
      },
    );
    const savedPort = readStoredMidiPort();
    if (savedPort) {
      void this.midi.restorePort(savedPort);
    }
  }

  private attachUnlockGesture(): void {
    if (this.gestureAttached || typeof window === "undefined") return;
    this.gestureAttached = true;
    const unlock = () => {
      this.resumeAudio().catch(() => {});
      if (!this.midiConnected) {
        const savedPort = readStoredMidiPort();
        if (savedPort) {
          void this.midi.restorePort(savedPort);
        }
      }
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
  }

  async resumeAudio(): Promise<void> {
    if (!this.ctx) {
      await this.ensureReady();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch {
        // Browsers may reject resume() outside a direct user gesture; will retry on next gesture.
      }
    }
  }

  private async ensureReady(): Promise<void> {
    if (this.node) return;
    if (this.fatalInitError) throw this.fatalInitError;
    if (this.initPromise) return this.initPromise;

    this.attachUnlockGesture();

    this.initPromise = (async () => {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) {
        throw new Error("Web Audio API indisponível neste navegador.");
      }

      // The render block and the output latency are independent AudioContext options.
      const options = { latencyHint: 0, renderSizeHint: this.initialBufferSize };
      const ctx = this.ctx ?? new AudioCtxCtor(options);
      this.ctx = ctx;
      if (!ctx.audioWorklet) {
        throw new Error("AudioWorklet indisponível (verifique se está em HTTPS ou localhost).");
      }

      const [wasmResp] = await Promise.all([
        fetch(wasmUrl),
        ctx.audioWorklet.addModule(workletUrl),
      ]);
      if (!wasmResp.ok) {
        throw new Error(`Falha ao baixar motor Wasm (${wasmResp.status}).`);
      }
      const wasmBytes = await wasmResp.arrayBuffer();

      const node = new AudioWorkletNode(ctx, "music-studio-processor", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      node.connect(ctx.destination);

      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          reject(new Error("Tempo limite excedido ao inicializar motor Wasm no AudioWorklet."));
        }, 15000);

        node.port.onmessage = (event: MessageEvent) => {
          const msg = event.data;
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "ready") {
            window.clearTimeout(timeout);
            this.cachedSnapshot = msg.snapshot as EngineSnapshot;
            this.cachedTelemetry = msg.telemetry as EngineTelemetry;
            this.cachedArranger = msg.arranger as MusicPackageSummary;
            resolve();
          } else if (msg.type === "init_error") {
            window.clearTimeout(timeout);
            reject(new Error(String(msg.error)));
          } else if (msg.type === "note_state") {
            if (this.cachedTelemetry) {
              this.cachedTelemetry = {
                ...this.cachedTelemetry,
                active_notes: Array.isArray(msg.active_notes) ? (msg.active_notes as number[]) : [],
              };
            }
          } else if (msg.type === "meters") {
            if (this.cachedTelemetry) {
              this.cachedTelemetry = {
                ...this.cachedTelemetry,
                peak_l: msg.peak_l,
                peak_r: msg.peak_r,
                rms_l: msg.rms_l,
                rms_r: msg.rms_r,
                active_voices: msg.active_voices,
                active_notes: Array.isArray(msg.active_notes)
                  ? (msg.active_notes as number[])
                  : this.cachedTelemetry.active_notes,
                buffer_size: msg.buffer_size,
                sample_rate: msg.sample_rate,
                latency_ms: msg.latency_ms,
              };
            }
            if (msg.arranger) {
              this.cachedArranger = msg.arranger as MusicPackageSummary;
            }
          } else if (msg.type === "telemetry") {
            this.cachedTelemetry = msg.telemetry as EngineTelemetry;
            this.cachedArranger = msg.arranger as MusicPackageSummary;
          } else if (msg.type === "rpc_result") {
            const req = this.pending.get(msg.id);
            if (req) {
              this.pending.delete(msg.id);
              if (msg.error) {
                req.reject(new Error(String(msg.error)));
              } else {
                req.resolve(msg.result);
              }
            }
          }
        };

        node.port.postMessage(
          { type: "init", wasmBytes, sampleRate: ctx.sampleRate },
          [wasmBytes],
        );
      });

      this.ctx = ctx;
      this.node = node;

      // Best-effort restore of saved IndexedDB configuration without blocking first frame.
      this.configurationRestore = this.restoreSavedConfiguration();
    })().catch((err) => {
      this.fatalInitError = err instanceof Error ? err : new Error(String(err));
      this.initPromise = null;
      throw this.fatalInitError;
    });

    return this.initPromise;
  }

  private async restoreSavedConfiguration(): Promise<void> {
    try {
      const saved = await loadWebConfiguration();
      const storedMidiPort = readStoredMidiPort();
      const preferredMidiPort = storedMidiPort ?? saved?.midi_config.selected_port ?? null;
      if (preferredMidiPort) {
        void this.midi.restorePort(preferredMidiPort);
      }
      if (!saved) {
        if (preferredMidiPort) {
          const { midi_config } = await this.getSnapshot();
          await this.updateMidiConfig({ ...midi_config, selected_port: preferredMidiPort });
        }
        return;
      }
      await this.updateParams(saved.params);
      await this.updateMidiConfig({
        ...saved.midi_config,
        selected_port: preferredMidiPort,
      });
      if (saved.active_soundfont_ref) {
        const sf = await getWebAsset(saved.active_soundfont_ref);
        if (sf) {
          const actualHash = await sha256HexBrowser(sf.bytes);
          if (actualHash === sf.sha256) {
            const copy = sf.bytes.slice(0);
            await this.rpc<MusicPackageSummary>(
              "load_soundfont_bytes",
              { fileName: sf.name, bytes: copy },
              [copy],
            );
            this.activeSoundfontRef = sf.id;
          }
        }
      }
      if (saved.active_package_ref) {
        const pkgAsset = await getWebAsset(saved.active_package_ref);
        if (pkgAsset && pkgAsset.kind === "music") {
          const actualHash = await sha256HexBrowser(pkgAsset.bytes);
          if (actualHash === pkgAsset.sha256) {
            this.musicLibrary.set(pkgAsset.id, {
              kind: "music",
              fileName: pkgAsset.name,
              filePath: pkgAsset.id,
              bytes: pkgAsset.bytes,
            });
            const copy = pkgAsset.bytes.slice(0);
            await this.rpc<MusicPackageSummary>(
              "load_music_package_bytes",
              { fileName: pkgAsset.name, filePath: pkgAsset.id, bytes: copy },
              [copy],
            );
            this.activePackageRef = pkgAsset.id;
            if (saved.arranger?.loaded) {
              await this.rpc<MusicPackageSummary>("restore_arranger_state", {
                summary: saved.arranger,
              });
            }
          }
        }
      }
    } catch {
      // Non-fatal: corrupted or missing saved config should never block web startup.
    }
  }

  private async rpc<T>(
    method: string,
    args?: Record<string, unknown>,
    transfer?: Transferable[],
  ): Promise<T> {
    await this.ensureReady();
    const node = this.node;
    if (!node) {
      throw new Error("AudioWorkletNode não disponível.");
    }
    const id = this.rpcSeq++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      if (transfer && transfer.length > 0) {
        node.port.postMessage({ type: "rpc", id, method, args }, transfer);
      } else {
        node.port.postMessage({ type: "rpc", id, method, args });
      }
    });
  }

  async getSnapshot(): Promise<EngineSnapshot> {
    if (this.cachedSnapshot && !this.node) return this.cachedSnapshot;
    const snap = await this.rpc<EngineSnapshot>("get_engine_snapshot");
    this.cachedSnapshot = snap;
    return snap;
  }

  async getTelemetry(): Promise<EngineTelemetry> {
    await this.ensureReady();
    const base = this.cachedTelemetry ?? (await this.rpc<EngineTelemetry>("get_telemetry"));
    const running = this.ctx?.state === "running";
    const renderQuantum = this.ctx?.renderQuantumSize;
    const canSelectBuffer = typeof renderQuantum === "number";
    const outputLatencyMs =
      this.ctx && typeof this.ctx.outputLatency === "number" && this.ctx.outputLatency > 0
        ? this.ctx.outputLatency * 1000
        : undefined;
    return {
      ...base,
      buffer_size: renderQuantum || base.buffer_size,
      requested_buffer_size: canSelectBuffer ? this.requestedBufferSize : undefined,
      web_audio_buffer: {
        selectable: canSelectBuffer,
        pending_reload: canSelectBuffer && this.requestedBufferSize !== this.initialBufferSize,
      },
      audio_active: running,
      audio_backend: running
        ? "WebAudio AudioWorklet (Wasm)"
        : "WebAudio (clique ou toque uma tecla para ativar)",
      midi_connected: this.midiConnected,
      midi_port_name: this.midiPortName,
      output_latency_ms: outputLatencyMs,
    };
  }

  async noteOn(note: number, velocity: number): Promise<void> {
    if (this.node && this.ctx?.state === "running") {
      this.node.port.postMessage({ type: "note_on", note, velocity });
      return;
    }
    await this.resumeAudio();
    this.node?.port.postMessage({ type: "note_on", note, velocity });
  }

  async noteOff(note: number): Promise<void> {
    if (this.node) {
      this.node.port.postMessage({ type: "note_off", note });
      return;
    }
    await this.ensureReady();
    (this.node as AudioWorkletNode | null)?.port.postMessage({ type: "note_off", note });
  }

  async allNotesOff(): Promise<void> {
    if (this.node) {
      this.node.port.postMessage({ type: "all_notes_off" });
      return;
    }
    await this.ensureReady();
    (this.node as AudioWorkletNode | null)?.port.postMessage({ type: "all_notes_off" });
  }

  async setPedal(pedal: string, value: number): Promise<void> {
    if (this.node && this.ctx?.state === "running") {
      this.node.port.postMessage({ type: "set_pedal", pedal, value });
      return;
    }
    await this.resumeAudio();
    this.node?.port.postMessage({ type: "set_pedal", pedal, value });
  }

  async updateParams(params: EngineParams): Promise<void> {
    await this.rpc<void>("update_engine_params", { params });
  }

  async selectInstrument(instrumentId: string): Promise<EngineSnapshot> {
    await this.resumeAudio();
    const snap = await this.rpc<EngineSnapshot>("select_instrument", { instrumentId });
    this.cachedSnapshot = snap;
    return snap;
  }

  async selectPreset(presetId: string): Promise<EngineSnapshot> {
    await this.resumeAudio();
    const snap = await this.rpc<EngineSnapshot>("select_preset", { presetId });
    this.cachedSnapshot = snap;
    return snap;
  }

  async morphPresets(presetAId: string, presetBId: string, t: number): Promise<EngineParams> {
    return this.rpc<EngineParams>("morph_presets", { presetAId, presetBId, t });
  }

  async saveUserPreset(name: string, category: string): Promise<PresetData> {
    return this.rpc<PresetData>("save_user_preset_cmd", { name, category });
  }

  async listMidiDevices(): Promise<MidiPortInfo[]> {
    const ports = await this.midi.listDevices();
    if (!this.midiConnected) {
      const savedPort = readStoredMidiPort();
      if (savedPort) {
        void this.midi.restorePort(savedPort);
      }
    }
    return ports;
  }

  async connectMidiDevice(portName: string): Promise<string> {
    await this.resumeAudio();
    await this.ensureReady();
    await this.configurationRestore;
    const selected = await this.midi.connect(portName);
    writeStoredMidiPort(selected || null);
    const { midi_config } = await this.getSnapshot();
    await this.updateMidiConfig({ ...midi_config, selected_port: selected || null });
    return selected;
  }

  async updateMidiConfig(config: MidiConfig): Promise<void> {
    await this.rpc<void>("update_midi_config", { config });
  }

  async playTestChord(): Promise<void> {
    await this.resumeAudio();
    await this.rpc<void>("play_test_chord");
  }

  async exportDemoWav(filename?: string): Promise<string> {
    await this.ensureReady();
    const sr = this.ctx?.sampleRate ?? 48000;
    const buffer = await this.rpc<ArrayBuffer>("export_demo_wav_bytes", { sampleRate: sr });
    const outName = filename || "PiangoTech-demo.wav";
    triggerWavDownload(buffer, outName);
    return outName;
  }

  async playDemoMidi(): Promise<MidiTransportState> {
    await this.resumeAudio();
    return this.rpc<MidiTransportState>("play_demo_midi");
  }

  async stopMidiTransport(): Promise<MidiTransportState> {
    return this.rpc<MidiTransportState>("stop_midi_transport");
  }

  async toggleMidiRecord(): Promise<MidiTransportState> {
    await this.resumeAudio();
    return this.rpc<MidiTransportState>("toggle_midi_record");
  }

  async playRecordedMidi(): Promise<MidiTransportState> {
    await this.resumeAudio();
    return this.rpc<MidiTransportState>("play_recorded_midi");
  }

  async setMidiPlaybackSpeed(speed: number): Promise<MidiTransportState> {
    return this.rpc<MidiTransportState>("set_midi_playback_speed", { speed });
  }

  async armMidiCcLearn(paramPath: string | null): Promise<string | null> {
    return this.rpc<string | null>("arm_midi_cc_learn", { paramPath });
  }

  async listMusicPackages(): Promise<MusicPackageEntry[]> {
    await this.ensureReady();
    await this.configurationRestore;
    const out: MusicPackageEntry[] = [];
    const musicFolderPaths = new Set(folderFilePaths(this.importedFolders.get("music_studio")));
    for (const entry of this.musicLibrary.values()) {
      if (musicFolderPaths.has(entry.filePath)) continue;
      out.push({
        file_name: entry.fileName,
        file_path: entry.filePath,
        size_mb:
          entry.kind === "music" && entry.file
            ? entry.file.size / (1024 * 1024)
            : entry.kind === "music" && entry.bytes
              ? entry.bytes.byteLength / (1024 * 1024)
              : 0,
        version: entry.kind === "sty" ? "STY" : "Web",
        format: entry.kind === "sty" ? "sty" : "music",
      });
    }
    return out;
  }

  private async hydratePersistedEntry(item: PersistedWebEntry): Promise<StoredWebEntry> {
    if (item.kind === "music") {
      const files = await readWebFolderFiles([item.fileKey]);
      const file = files.get(item.fileKey);
      if (!file) {
        throw new Error(`Arquivo '${item.fileName}' não encontrado no armazenamento do navegador.`);
      }
      return { kind: "music", fileName: item.fileName, filePath: item.filePath, file };
    }
    if (item.kind === "sty") {
      const keys = item.fileRefs.map((ref) => ref.key);
      const files = await readWebFolderFiles(keys);
      const resolved = item.fileRefs
        .map((ref) => files.get(ref.key))
        .filter((f): f is File => Boolean(f));
      if (resolved.length === 0) {
        throw new Error(`Arquivos .STY de '${item.fileName}' não encontrados no armazenamento do navegador.`);
      }
      return { kind: "sty", fileName: item.fileName, filePath: item.filePath, files: resolved };
    }
    const keys = [
      item.nkmRef.key,
      ...item.sampleRefs.map((ref) => ref.key),
      ...item.styleRefs.map((ref) => ref.key),
    ];
    const files = await readWebFolderFiles(keys);
    const nkmFile = files.get(item.nkmRef.key);
    if (!nkmFile) {
      throw new Error(`Kit '${item.fileName}' não encontrado no armazenamento do navegador.`);
    }
    const sampleFiles = item.sampleRefs
      .map((ref) => files.get(ref.key))
      .filter((f): f is File => Boolean(f));
    const styleFiles = item.styleRefs
      .map((ref) => files.get(ref.key))
      .filter((f): f is File => Boolean(f));
    return {
      kind: "kontakt",
      fileName: item.fileName,
      filePath: item.filePath,
      bundle: {
        nkmFile,
        nkmRelPath: item.nkmRelPath,
        folderDir: item.folderDir,
        sampleFiles,
        styleFiles,
      },
    };
  }

  private async resolveFolderEntry(folder: RuntimeWebFolder | undefined, path: string): Promise<StoredWebEntry | null> {
    if (!folder) return null;
    const inMemory = folder.files?.find((file) => file.filePath === path);
    if (inMemory) return inMemory;
    const persisted = folder.persistedItems?.find((item) => item.filePath === path);
    if (persisted) return this.hydratePersistedEntry(persisted);
    return null;
  }

  async loadMusicPackage(path: string): Promise<MusicPackageSummary> {
    await this.restoreImportedFolders().catch(() => {});
    const folder = this.importedFolders.get("music_studio");
    const fromFolder = await this.resolveFolderEntry(folder, path);
    const stored = fromFolder ?? this.musicLibrary.get(path);
    if (!stored) {
      throw new Error(`Pacote '${path}' não está carregado na sessão web. Importe-o novamente.`);
    }
    await this.resumeAudio();
    if (stored.kind === "sty" && fromFolder) {
      await this.restoreFolderSoundfont(folder?.soundfontRef);
    }
    const summary = await this.loadStoredPackage(stored);
    if (fromFolder && folder) {
      folder.activePath = path;
      folder.savedAt = Date.now();
      void updateWebFolderActivePath("music_studio", path).catch(() => {});
    }
    return summary;
  }

  private async loadStoredPackage(stored: StoredWebEntry): Promise<MusicPackageSummary> {
    let summary: MusicPackageSummary;
    if (stored.kind === "music") {
      const bytes = stored.bytes?.slice(0) ?? await stored.file!.arrayBuffer();
      summary = await this.rpc<MusicPackageSummary>(
        "load_music_package_bytes",
        { fileName: stored.fileName, filePath: stored.filePath, bytes },
        [bytes],
      );
    } else if (stored.kind === "kontakt") {
      summary = await this.loadKontaktBundle(stored);
    } else {
      summary = await this.loadStyFileObjects(stored.files);
    }
    this.activePackageRef = stored.filePath;
    this.cachedArranger = summary;
    return summary;
  }

  restoreImportedFolders(): Promise<RestoredWebFolders> {
    this.folderRestore ??= this.restoreWebFolders();
    return this.folderRestore;
  }

  private async restoreWebFolders(): Promise<RestoredWebFolders> {
    const rawSaved = await loadWebFolders();
    const saved = rawSaved.map(toRuntimeWebFolder);
    saved.sort((a, b) => b.savedAt - a.savedAt);
    for (const folder of saved) this.importedFolders.set(folder.mode, folder);
    const folders = saved.map(({ mode, folder_name, folder_path, entries }) => ({
      mode, folder_name, folder_path, entries,
    }));
    const active = saved[0];
    if (!active) return { folders };
    try {
      await this.ensureReady();
      await this.configurationRestore;
      await this.restoreFolderSoundfont(active.soundfontRef);
      const summary = await this.loadRuntimeFolderPackage(active, active.activePath);
      return { folders, activeMode: active.mode, summary };
    } catch (err) {
      return { folders, activeMode: active.mode, error: String(err) };
    }
  }

  private async restoreFolderSoundfont(ref: string | undefined): Promise<void> {
    if (ref && !this.activeSoundfontRef) await this.loadSoundfontFile(ref);
  }

  private async loadRuntimeFolderPackage(folder: RuntimeWebFolder, activePath?: string) {
    if (folder.files) {
      return this.loadFolderPackage(folder.files, activePath);
    }
    const items = folder.persistedItems ?? [];
    const preferred = items.find((item) => item.filePath === activePath);
    const candidates = preferred ? [preferred, ...items.filter((item) => item !== preferred)] : items;
    let firstError: unknown;
    for (const item of candidates) {
      try {
        const stored = await this.hydratePersistedEntry(item);
        return await this.loadStoredPackage(stored);
      } catch (err) {
        firstError ??= err;
      }
    }
    throw firstError ?? new Error("Nenhum ritmo pôde ser carregado da pasta.");
  }

  private async loadFolderPackage(files: StoredWebEntry[], activePath?: string) {
    const preferred = files.find((file) => file.filePath === activePath);
    const candidates = preferred ? [preferred, ...files.filter((file) => file !== preferred)] : files;
    let firstError: unknown;
    for (const file of candidates) {
      try {
        return await this.loadStoredPackage(file);
      } catch (err) {
        firstError ??= err;
      }
    }
    throw firstError ?? new Error("Nenhum ritmo pôde ser carregado da pasta.");
  }

  private changeImportedFolders<T>(action: () => Promise<T>): Promise<T> {
    const change = this.folderQueue.then(async () => {
      await this.restoreImportedFolders().catch(() => {});
      return action();
    });
    this.folderQueue = change.then(() => {}, () => {});
    return change;
  }

  private importFolder(
    folder: Omit<SavedWebFolder, "activePath" | "savedAt">,
  ): Promise<ImportedFolderResult> {
    return this.changeImportedFolders(async () => {
      await this.resumeAudio();
      const summary = await this.loadFolderPackage(folder.files);
      const saved: SavedWebFolder = {
        ...folder,
        activePath: this.activePackageRef!,
        savedAt: Date.now(),
      };
      if (saved.files[0].kind === "sty") saved.soundfontRef = this.activeSoundfontRef ?? undefined;
      let persistence_error: string | undefined;
      try {
        await saveWebFolder(saved);
      } catch (err) {
        persistence_error = String(err);
      }
      this.importedFolders.set(saved.mode, toRuntimeWebFolder(saved));
      return {
        folder_path: saved.folder_path,
        folder_name: saved.folder_name,
        entries: saved.entries,
        summary,
        persistence_error,
      };
    });
  }

  async clearImportedFolders(mode?: WebFolderMode): Promise<MusicPackageSummary | null> {
    return this.changeImportedFolders(async () => {
      const cleared = mode ? [this.importedFolders.get(mode)] : [...this.importedFolders.values()];
      const paths = new Set(cleared.flatMap((folder) => folderFilePaths(folder)));
      for (const path of paths) this.musicLibrary.delete(path);
      if (mode) this.importedFolders.delete(mode);
      else this.importedFolders.clear();

      const shouldUnload =
        !this.activePackageRef ||
        paths.has(this.activePackageRef) ||
        (mode === "kontakt" && this.activePackageRef.startsWith("web://kontakt/")) ||
        (mode === "music_studio" && !this.activePackageRef.startsWith("web://kontakt/"));

      const summary = shouldUnload && this.node ? await this.unloadArrangerPackage() : null;

      await deleteWebFolders(mode, paths);
      return summary;
    });
  }

  async unloadArrangerPackage(): Promise<MusicPackageSummary> {
    const summary = await this.rpc<MusicPackageSummary>("unload_arranger_package");
    this.activePackageRef = null;
    this.cachedArranger = summary;
    return summary;
  }

  async pickMusicPackageDialog(): Promise<MusicPackageSummary | null> {
    const files = await pickBrowserFiles(".music,.Music,.template,.Template,.sty,.STY,.prs,.sst,.bcs", false);
    if (!files || files.length === 0) return null;
    await this.resumeAudio();
    const file = files[0];
    if (/\.(sty|prs|sst|bcs)$/i.test(file.name)) {
      const ref = `web://sty/${file.name}`;
      this.musicLibrary.set(ref, { kind: "sty", fileName: file.name, filePath: ref, files: [file] });
      return this.loadStoredPackage(this.musicLibrary.get(ref)!);
    }
    const bytes = await file.arrayBuffer();
    const ref = `web://music/${file.name}`;
    this.musicLibrary.set(ref, { kind: "music", fileName: file.name, filePath: ref, file, bytes: bytes.slice(0) });
    const transfer = bytes.slice(0);
    const summary = await this.rpc<MusicPackageSummary>(
      "load_music_package_bytes",
      { fileName: file.name, filePath: ref, bytes: transfer },
      [transfer],
    );
    this.activePackageRef = ref;
    this.cachedArranger = summary;
    return summary;
  }

  async pickMusicFolderDialog(): Promise<ImportedFolderResult | null> {
    const files = await pickBrowserDirectory();
    if (!files || files.length === 0) return null;

    const musicFiles = files
      .filter((f) => !f.name.startsWith("._") && /\.(music|template)$/i.test(f.name))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    if (musicFiles.length === 0) {
      throw new Error("Nenhum arquivo .Music encontrado na pasta selecionada.");
    }

    const folderName = extractRootFolderName(musicFiles, "Pasta .Music");
    const storedFiles = musicFiles.map((file) => ({
      kind: "music" as const,
      fileName: file.name,
      filePath: `web://music-folder/${getRelativePath(file)}`,
      file,
    }));
    return this.importFolder({
      mode: "music_studio",
      folder_path: `web://folder/${folderName}`,
      folder_name: folderName,
      files: storedFiles,
      entries: storedFiles.map(({ fileName, filePath, file }) => ({
        file_name: fileName,
        file_path: filePath,
        size_mb: file.size / (1024 * 1024),
        version: "Music",
        format: "music",
      })),
    });
  }

  async listKontaktPackages(): Promise<MusicPackageEntry[]> {
    return [];
  }

  async loadKontaktPackage(path: string): Promise<MusicPackageSummary> {
    await this.restoreImportedFolders().catch(() => {});
    const folder = this.importedFolders.get("kontakt");
    const stored = await this.resolveFolderEntry(folder, path);
    if (!stored || stored.kind !== "kontakt") {
      throw new Error(`Kit NKM/NKI '${path}' não está disponível na sessão web.`);
    }
    await this.resumeAudio();
    const summary = await this.loadStoredPackage(stored);
    if (folder) {
      folder.activePath = path;
      folder.savedAt = Date.now();
      void updateWebFolderActivePath("kontakt", path).catch(() => {});
    }
    return summary;
  }

  private async loadKontaktBundle(stored: Extract<StoredWebEntry, { kind: "kontakt" }>) {
    const { bundle } = stored;
    const nkmBuf = await bundle.nkmFile.arrayBuffer();
    const packedSamples = await packBrowserFilesStreaming(bundle.sampleFiles);
    const packedStyles = await packBrowserFilesStreaming(bundle.styleFiles);

    return this.rpc<MusicPackageSummary>(
      "load_kontakt_package_packed",
      {
        nkmName: bundle.nkmFile.name,
        nkmPath: stored.filePath,
        nkmBytes: nkmBuf,
        samplesMetaJson: packedSamples.metaJson,
        samplesPacked: packedSamples.packedBytes,
        stylesMetaJson: packedStyles.metaJson,
        stylesPacked: packedStyles.packedBytes,
      },
      [nkmBuf, packedSamples.packedBytes, packedStyles.packedBytes],
    );
  }

  private async importKontaktFromDirectory(): Promise<ImportedFolderResult | null> {
    const files = await pickBrowserDirectory();
    if (!files || files.length === 0) return null;

    const bundles = discoverKontaktBundlesInFiles(files);
    if (bundles.length === 0) {
      throw new Error("Nenhum kit (.nkm / .nki) encontrado na pasta selecionada.");
    }

    const folderName = extractRootFolderName(files, "Pasta de kits");
    const storedFiles = bundles.map((bundle) => ({
      kind: "kontakt" as const,
      fileName: bundle.nkmFile.name,
      filePath: `web://kontakt/${bundle.nkmRelPath}`,
      bundle,
    }));
    return this.importFolder({
      mode: "kontakt",
      folder_path: `web://kontakt-folder/${folderName}`,
      folder_name: folderName,
      files: storedFiles,
      entries: storedFiles.map(({ fileName, filePath, bundle }) => ({
        file_name: fileName,
        file_path: filePath,
        size_mb: bundle.nkmFile.size / (1024 * 1024),
        version: bundle.styleFiles.length > 0 ? "NKM + STY" : "NKM/NKI",
        format: "kontakt",
      })),
    });
  }

  async pickKontaktDialog(): Promise<ImportedFolderResult | null> {
    return this.importKontaktFromDirectory();
  }

  async pickKontaktFolderDialog(): Promise<ImportedFolderResult | null> {
    return this.importKontaktFromDirectory();
  }

  private async loadStyFileObjects(files: File[]): Promise<MusicPackageSummary> {
    const items = await Promise.all(
      files.map(async (f) => ({ name: f.name, bytes: await f.arrayBuffer() })),
    );
    const packed = packBinaryFiles(items);
    const summary = await this.rpc<MusicPackageSummary>(
      "load_sty_files_packed",
      { metaJson: packed.metaJson, packedBytes: packed.packedBytes },
      [packed.packedBytes],
    );
    this.cachedArranger = summary;
    return summary;
  }

  async loadStyFiles(paths: string[]): Promise<MusicPackageSummary> {
    if (paths.length === 0) throw new Error("Nenhum arquivo .STY especificado.");
    return this.loadMusicPackage(paths[0]);
  }

  async pickStyDialog(): Promise<MusicPackageSummary | null> {
    const files = await pickBrowserFiles(".sty,.STY,.prs,.PRS,.sst,.SST,.bcs,.BCS", true);
    if (!files || files.length === 0) return null;
    await this.resumeAudio();
    const summary = await this.loadStyFileObjects(files);
    const ref = summary.file_path || `web://sty/${files[0].name}`;
    this.musicLibrary.set(ref, { kind: "sty", fileName: summary.file_name, filePath: ref, files });
    this.activePackageRef = ref;
    return summary;
  }

  async pickStyFolderDialog(): Promise<ImportedFolderResult | null> {
    const files = await pickBrowserDirectory();
    if (!files || files.length === 0) return null;

    const styFiles = files
      .filter((f) => !f.name.startsWith("._") && /\.(sty|prs|sst|bcs)$/i.test(f.name))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
      .slice(0, 200);
    if (styFiles.length === 0) {
      throw new Error("Nenhum arquivo .STY/.PRS/.SST/.BCS encontrado na pasta selecionada.");
    }
    const folderName = extractRootFolderName(styFiles, "Pasta .STY");
    const ref = `web://sty-folder/${folderName}`;
    return this.importFolder({
      mode: "music_studio",
      folder_path: ref,
      folder_name: folderName,
      files: [{ kind: "sty", fileName: folderName, filePath: ref, files: styFiles }],
      entries: [{
        file_name: folderName,
        file_path: ref,
        size_mb: styFiles.reduce((total, file) => total + file.size, 0) / (1024 * 1024),
        version: "STY",
        format: "sty",
      }],
    });
  }

  async loadSoundfontFile(path: string): Promise<MusicPackageSummary> {
    const stored = await getWebAsset(path);
    if (!stored) {
      throw new Error(`SoundFont '${path}' não encontrado no armazenamento do navegador.`);
    }
    const copy = stored.bytes.slice(0);
    const summary = await this.rpc<MusicPackageSummary>(
      "load_soundfont_bytes",
      { fileName: stored.name, bytes: copy },
      [copy],
    );
    this.activeSoundfontRef = stored.id;
    this.cachedArranger = summary;
    return summary;
  }

  async pickSoundfontDialog(): Promise<MusicPackageSummary | null> {
    const files = await pickBrowserFiles(".sf2,.SF2", false);
    if (!files || files.length === 0) return null;
    await this.resumeAudio();
    const file = files[0];
    const bytes = await file.arrayBuffer();
    const ref = `web://sf2/${file.name}`;
    try {
      const sha256 = await sha256HexBrowser(bytes);
      await putWebAsset({
        id: ref,
        name: file.name,
        kind: "sf2",
        sha256,
        size: bytes.byteLength,
        bytes: bytes.slice(0),
        saved_at: new Date().toISOString(),
      });
    } catch {
      // IndexedDB quota failure should not block loading the SF2 in RAM for this session.
    }
    const transfer = bytes.slice(0);
    const summary = await this.rpc<MusicPackageSummary>(
      "load_soundfont_bytes",
      { fileName: file.name, bytes: transfer },
      [transfer],
    );
    this.activeSoundfontRef = ref;
    this.cachedArranger = summary;
    return summary;
  }

  async importInstrumentFile(_path: string, _assignUpper1 = true): Promise<MusicPackageSummary> {
    throw new Error("Na web, use o botão + .Instrument para selecionar o arquivo local.");
  }

  async pickInstrumentDialog(assignUpper1 = true): Promise<MusicPackageSummary | null> {
    const files = await pickBrowserFiles(".instrument,.Instrument", true);
    if (!files || files.length === 0) return null;
    await this.resumeAudio();
    let latest: MusicPackageSummary | null = null;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const bytes = await f.arrayBuffer();
      const shouldAssign = assignUpper1 && i === files.length - 1;
      latest = await this.rpc<MusicPackageSummary>(
        "import_instrument_bytes",
        { fileName: f.name, bytes, assignUpper1: shouldAssign },
        [bytes],
      );
    }
    if (latest) this.cachedArranger = latest;
    return latest;
  }

  async getArrangerState(): Promise<MusicPackageSummary> {
    await this.ensureReady();
    if (this.cachedArranger) return this.cachedArranger;
    const state = await this.rpc<MusicPackageSummary>("get_arranger_state");
    this.cachedArranger = state;
    return state;
  }

  async setArrangerSection(sectionName: string, immediate: boolean): Promise<MusicPackageSummary> {
    await this.resumeAudio();
    const state = await this.rpc<MusicPackageSummary>("set_arranger_section", {
      sectionName,
      immediate,
    });
    this.cachedArranger = state;
    return state;
  }

  async setArrangerTransport(
    playing: boolean,
    syncStart: boolean | null,
    bpm: number | null,
    autoFill: boolean | null,
    tempoLocked: boolean | null = null,
  ): Promise<MusicPackageSummary> {
    await this.resumeAudio();
    const state = await this.rpc<MusicPackageSummary>("set_arranger_transport", {
      playing,
      syncStart,
      bpm,
      autoFill,
      tempoLocked,
    });
    this.cachedArranger = state;
    return state;
  }

  async setArrangerStyle(styleIndex: number): Promise<MusicPackageSummary> {
    await this.resumeAudio();
    const state = await this.rpc<MusicPackageSummary>("set_arranger_style", { styleIndex });
    this.cachedArranger = state;
    return state;
  }

  async setArrangerKeyboardVoice(
    slot: "upper1" | "upper2" | "lower" | "split",
    instrumentIndex: number | null,
    splitKey: number | null,
    splitEnabled: boolean | null,
    chordScanLower: boolean | null = null,
    chordScanUpper: boolean | null = null,
    upperOctave: number | null = null,
    transpose: number | null = null,
    chordMode: string | null = null,
  ): Promise<MusicPackageSummary> {
    const state = await this.rpc<MusicPackageSummary>("set_arranger_keyboard_voice", {
      slot,
      instrumentIndex,
      splitKey,
      splitEnabled,
      chordScanLower,
      chordScanUpper,
      upperOctave,
      transpose,
      chordMode,
    });
    this.cachedArranger = state;
    return state;
  }

  async setArrangerChord(rootPc: number, quality: string): Promise<MusicPackageSummary> {
    await this.resumeAudio();
    const state = await this.rpc<MusicPackageSummary>("set_arranger_chord", { rootPc, quality });
    this.cachedArranger = state;
    return state;
  }

  async setArrangerTrackVolume(trackIndex: number, volume: number): Promise<MusicPackageSummary> {
    const state = await this.rpc<MusicPackageSummary>("set_arranger_track_volume", {
      trackIndex,
      volume,
    });
    this.cachedArranger = state;
    return state;
  }

  async setArrangerTrackInstrument(
    trackIndex: number,
    instrumentIndex: number | null,
  ): Promise<MusicPackageSummary> {
    const state = await this.rpc<MusicPackageSummary>("set_arranger_track_instrument", {
      trackIndex,
      instrumentIndex,
    });
    this.cachedArranger = state;
    return state;
  }

  async applyArrangerOts(otsIndex: number): Promise<MusicPackageSummary> {
    const state = await this.rpc<MusicPackageSummary>("apply_arranger_ots", { otsIndex });
    this.cachedArranger = state;
    return state;
  }

  async resetArrangerInstruments(): Promise<MusicPackageSummary> {
    const state = await this.rpc<MusicPackageSummary>("reset_arranger_instruments");
    this.cachedArranger = state;
    return state;
  }

  async setAudioBufferSize(bufferSize: number): Promise<EngineTelemetry> {
    if (!WEB_BUFFER_SIZES.includes(bufferSize)) {
      throw new Error("Selecione 256, 512 ou 1024 amostras.");
    }
    const telemetry = await this.getTelemetry();
    if (!telemetry.web_audio_buffer?.selectable) {
      throw new Error("Este navegador escolhe o tamanho do bloco automaticamente.");
    }
    window.localStorage.setItem(WEB_BUFFER_KEY, String(bufferSize));
    this.requestedBufferSize = bufferSize;
    return this.getTelemetry();
  }

  async saveCurrentConfiguration(): Promise<void> {
    const snap = await this.getSnapshot();
    const arranger = await this.getArrangerState();
    let activePackageRef: string | null = null;
    if (this.activePackageRef) {
      const stored = this.musicLibrary.get(this.activePackageRef);
      if (stored && stored.kind === "music") {
        const bytes = stored.bytes ? stored.bytes.slice(0) : await stored.file!.arrayBuffer();
        const sha256 = await sha256HexBrowser(bytes);
        await putWebAsset({
          id: stored.filePath,
          name: stored.fileName,
          kind: "music",
          sha256,
          size: bytes.byteLength,
          bytes,
          saved_at: new Date().toISOString(),
        });
        activePackageRef = stored.filePath;
      }
    }
    await saveWebConfiguration({
      version: 1,
      saved_at: new Date().toISOString(),
      params: snap.params,
      instrument_id: snap.active_instrument_id,
      preset_id: snap.active_preset_id,
      preset_b_id: snap.preset_b_id,
      midi_config: snap.midi_config,
      arranger: {
        ...arranger,
        rhythm_playing: false,
        pending_section: null,
        beat_position: 0,
      },
      active_package_ref: activePackageRef,
      active_soundfont_ref: this.activeSoundfontRef,
      user_presets: snap.presets.filter((p) => !p.is_factory),
    });
  }

  async clearSavedConfiguration(): Promise<void> {
    await clearWebConfiguration();
  }

  async scanStyleDuplicates(): Promise<DuplicateScan> {
    return {
      root: "web://library",
      groups: [],
      scanned_files: this.musicLibrary.size,
      redundant_files: 0,
      reclaimable_bytes: 0,
    };
  }

  async cleanupStyleDuplicates(_scan: DuplicateScan): Promise<CleanupReport> {
    return {
      manifest_path: "",
      moved_files: 0,
      restored_files: 0,
      quarantined_bytes: 0,
      status: "unchanged",
      errors: [],
    };
  }

  async restoreStyleDuplicates(_manifestPath: string): Promise<CleanupReport> {
    return {
      manifest_path: "",
      moved_files: 0,
      restored_files: 0,
      quarantined_bytes: 0,
      status: "unchanged",
      errors: [],
    };
  }

  async showMainWindow(): Promise<void> {
    // No-op on web; DOM is already visible.
  }

  async startAudioRecording(): Promise<AudioRecordingStatus> {
    await this.ensureReady();
    if (!this.ctx || !this.node) {
      throw new Error("Motor de áudio Web não inicializado.");
    }
    return this.audioRecorder.start(this.ctx, this.node);
  }

  async stopAudioRecording(): Promise<AudioRecordingResult> {
    return this.audioRecorder.stop();
  }

  getAudioRecordingStatus(): AudioRecordingStatus {
    return this.audioRecorder.getStatus();
  }

  async startVideoRecording(): Promise<AudioRecordingStatus> {
    await this.ensureReady();
    if (!this.ctx || !this.node) {
      throw new Error("Motor de áudio Web não inicializado.");
    }
    return this.videoRecorder.start(this.ctx, this.node);
  }

  async stopVideoRecording(): Promise<AudioRecordingResult> {
    return this.videoRecorder.stop();
  }

  async startCameraPreview(): Promise<CameraPreviewStatus> {
    return this.videoRecorder.startPreview();
  }

  async stopCameraPreview(): Promise<CameraPreviewStatus> {
    return this.videoRecorder.stopPreview();
  }

  getCameraPreviewStatus(): CameraPreviewStatus {
    return this.videoRecorder.getPreviewStatus();
  }

  async listCameraDevices(): Promise<CameraDeviceInfo[]> {
    return this.videoRecorder.listCameras();
  }

  async selectCameraDevice(cameraId: string | null): Promise<CameraPreviewStatus> {
    return this.videoRecorder.selectCamera(cameraId);
  }

  getWebCameraStream(): MediaStream | null {
    return this.videoRecorder.getCameraStream();
  }
}
