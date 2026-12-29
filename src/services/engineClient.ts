import { invoke } from "@tauri-apps/api/core";
import type {
  AudioDriverStatus,
  AudioRecordingResult,
  AudioRecordingStatus,
  CameraDeviceInfo,
  CameraPreviewStatus,
  CleanupReport,
  DuplicateScan,
  EngineParams,
  EngineSnapshot,
  EngineTelemetry,
  GlobalShortcutsStatus,
  ImportedFolderResult,
  MidiConfig,
  MidiPortInfo,
  MidiTransportState,
  MusicPackageEntry,
  MusicPackageSummary,
  PresetData,
} from "../types/engine";
import { WebEngineAdapter } from "./webEngineAdapter";
import type { WebFolderMode } from "./webStorage";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function isWebAudioRuntime(): boolean {
  if (isTauriRuntime() || typeof window === "undefined") return false;
  const hasAudioCtx =
    typeof window.AudioContext === "function" ||
    typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext ===
      "function";
  const hasWorklet = typeof window.AudioWorkletNode === "function";
  return hasAudioCtx && hasWorklet;
}

let webAdapterSingleton: WebEngineAdapter | null = null;
function getWebAdapter(): WebEngineAdapter {
  if (!webAdapterSingleton) {
    webAdapterSingleton = new WebEngineAdapter();
  }
  return webAdapterSingleton;
}

export const engineClient = {
  isTauri: isTauriRuntime,
  isWebRuntime: isWebAudioRuntime,
  hasLiveBackend(): boolean {
    return this.isTauri() || this.isWebRuntime();
  },

  async getSnapshot(): Promise<EngineSnapshot> {
    if (this.isTauri()) return invoke<EngineSnapshot>("get_engine_snapshot");
    return getWebAdapter().getSnapshot();
  },

  async getTelemetry(): Promise<EngineTelemetry> {
    if (this.isTauri()) return invoke<EngineTelemetry>("get_telemetry");
    return getWebAdapter().getTelemetry();
  },

  async noteOn(note: number, velocity: number): Promise<void> {
    if (this.isTauri()) return invoke("note_on", { note, velocity });
    return getWebAdapter().noteOn(note, velocity);
  },

  async noteOff(note: number): Promise<void> {
    if (this.isTauri()) return invoke("note_off", { note });
    return getWebAdapter().noteOff(note);
  },

  async allNotesOff(): Promise<void> {
    if (this.isTauri()) return invoke("all_notes_off");
    return getWebAdapter().allNotesOff();
  },

  async setPedal(pedal: string, value: number): Promise<void> {
    if (this.isTauri()) return invoke("set_pedal", { pedal, value });
    return getWebAdapter().setPedal(pedal, value);
  },

  async updateParams(params: EngineParams): Promise<void> {
    if (this.isTauri()) return invoke("update_engine_params", { params });
    return getWebAdapter().updateParams(params);
  },

  async selectInstrument(instrumentId: string): Promise<EngineSnapshot> {
    if (this.isTauri()) return invoke<EngineSnapshot>("select_instrument", { instrumentId });
    return getWebAdapter().selectInstrument(instrumentId);
  },

  async selectPreset(presetId: string): Promise<EngineSnapshot> {
    if (this.isTauri()) return invoke<EngineSnapshot>("select_preset", { presetId });
    return getWebAdapter().selectPreset(presetId);
  },

  async morphPresets(presetAId: string, presetBId: string, t: number): Promise<EngineParams> {
    if (this.isTauri()) return invoke<EngineParams>("morph_presets", { presetAId, presetBId, t });
    return getWebAdapter().morphPresets(presetAId, presetBId, t);
  },

  async saveUserPreset(name: string, category: string): Promise<PresetData> {
    if (this.isTauri()) return invoke<PresetData>("save_user_preset_cmd", { name, category });
    return getWebAdapter().saveUserPreset(name, category);
  },

  async listMidiDevices(): Promise<MidiPortInfo[]> {
    if (this.isTauri()) return invoke<MidiPortInfo[]>("list_midi_devices");
    return getWebAdapter().listMidiDevices();
  },

  async connectMidiDevice(portName: string): Promise<string> {
    if (this.isTauri()) return invoke<string>("connect_midi_device", { portName });
    return getWebAdapter().connectMidiDevice(portName);
  },

  async updateMidiConfig(config: MidiConfig): Promise<void> {
    if (this.isTauri()) return invoke("update_midi_config", { config });
    return getWebAdapter().updateMidiConfig(config);
  },

  async playTestChord(): Promise<void> {
    if (this.isTauri()) return invoke("play_test_chord");
    return getWebAdapter().playTestChord();
  },

  async exportDemoWav(filename?: string): Promise<string> {
    if (this.isTauri()) return invoke<string>("export_demo_wav", { filename: filename ?? null });
    return getWebAdapter().exportDemoWav(filename);
  },

  async playDemoMidi(): Promise<MidiTransportState> {
    if (this.isTauri()) return invoke<MidiTransportState>("play_demo_midi");
    return getWebAdapter().playDemoMidi();
  },

  async stopMidiTransport(): Promise<MidiTransportState> {
    if (this.isTauri()) return invoke<MidiTransportState>("stop_midi_transport");
    return getWebAdapter().stopMidiTransport();
  },

  async toggleMidiRecord(): Promise<MidiTransportState> {
    if (this.isTauri()) return invoke<MidiTransportState>("toggle_midi_record");
    return getWebAdapter().toggleMidiRecord();
  },

  async playRecordedMidi(): Promise<MidiTransportState> {
    if (this.isTauri()) return invoke<MidiTransportState>("play_recorded_midi");
    return getWebAdapter().playRecordedMidi();
  },

  async setMidiPlaybackSpeed(speed: number): Promise<MidiTransportState> {
    if (this.isTauri()) return invoke<MidiTransportState>("set_midi_playback_speed", { speed });
    return getWebAdapter().setMidiPlaybackSpeed(speed);
  },

  async armMidiCcLearn(paramPath: string | null): Promise<string | null> {
    if (this.isTauri()) return invoke<string | null>("arm_midi_cc_learn", { paramPath });
    return getWebAdapter().armMidiCcLearn(paramPath);
  },

  async listMusicPackages(): Promise<MusicPackageEntry[]> {
    if (this.isTauri()) return invoke<MusicPackageEntry[]>("list_music_packages");
    return getWebAdapter().listMusicPackages();
  },

  async loadMusicPackage(path: string): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("load_music_package", { path });
    return getWebAdapter().loadMusicPackage(path);
  },

  async pickMusicPackageDialog(): Promise<MusicPackageSummary | null> {
    if (this.isTauri()) return invoke<MusicPackageSummary | null>("pick_music_package_dialog");
    return getWebAdapter().pickMusicPackageDialog();
  },

  restoreWebImportedFolders() {
    return getWebAdapter().restoreImportedFolders();
  },

  clearWebImportedFolders(mode?: WebFolderMode) {
    return getWebAdapter().clearImportedFolders(mode);
  },

  unloadWebArrangerPackage() {
    return getWebAdapter().unloadArrangerPackage();
  },

  async pickMusicFolderDialog(): Promise<ImportedFolderResult | null> {
    if (this.isTauri()) return invoke<ImportedFolderResult | null>("pick_music_folder_dialog");
    return getWebAdapter().pickMusicFolderDialog();
  },

  async listKontaktPackages(): Promise<MusicPackageEntry[]> {
    if (this.isTauri()) return invoke<MusicPackageEntry[]>("list_kontakt_packages");
    return getWebAdapter().listKontaktPackages();
  },

  async loadKontaktPackage(path: string): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("load_kontakt_package", { path });
    return getWebAdapter().loadKontaktPackage(path);
  },

  async pickKontaktDialog(): Promise<ImportedFolderResult | null> {
    if (this.isTauri()) return invoke<ImportedFolderResult | null>("pick_kontakt_dialog");
    return getWebAdapter().pickKontaktDialog();
  },

  async pickKontaktFolderDialog(): Promise<ImportedFolderResult | null> {
    if (this.isTauri()) return invoke<ImportedFolderResult | null>("pick_kontakt_folder_dialog");
    return getWebAdapter().pickKontaktFolderDialog();
  },

  async resetArrangerInstruments(): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("reset_arranger_instruments");
    return getWebAdapter().resetArrangerInstruments();
  },

  async saveCurrentConfiguration(): Promise<void> {
    if (this.isTauri()) return invoke("save_current_configuration");
    return getWebAdapter().saveCurrentConfiguration();
  },

  async clearSavedConfiguration(): Promise<void> {
    if (this.isTauri()) return invoke("clear_saved_configuration");
    return getWebAdapter().clearSavedConfiguration();
  },

  async scanStyleDuplicates(): Promise<DuplicateScan> {
    if (this.isTauri()) return invoke<DuplicateScan>("scan_style_duplicates");
    return getWebAdapter().scanStyleDuplicates();
  },

  async cleanupStyleDuplicates(scan: DuplicateScan): Promise<CleanupReport> {
    if (this.isTauri()) return invoke<CleanupReport>("cleanup_style_duplicates", { scan });
    return getWebAdapter().cleanupStyleDuplicates(scan);
  },

  async restoreStyleDuplicates(manifestPath: string): Promise<CleanupReport> {
    if (this.isTauri()) return invoke<CleanupReport>("restore_style_duplicates", { manifestPath });
    return getWebAdapter().restoreStyleDuplicates(manifestPath);
  },

  async getArrangerState(): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("get_arranger_state");
    return getWebAdapter().getArrangerState();
  },

  async setArrangerSection(sectionName: string, immediate: boolean): Promise<MusicPackageSummary> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("set_arranger_section", { sectionName, immediate });
    }
    return getWebAdapter().setArrangerSection(sectionName, immediate);
  },

  async setArrangerTransport(
    playing: boolean,
    syncStart: boolean | null,
    bpm: number | null,
    autoFill: boolean | null,
    tempoLocked: boolean | null = null,
  ): Promise<MusicPackageSummary> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("set_arranger_transport", {
        playing,
        syncStart,
        bpm,
        autoFill,
        tempoLocked,
      });
    }
    return getWebAdapter().setArrangerTransport(playing, syncStart, bpm, autoFill, tempoLocked);
  },

  async setAudioBufferSize(bufferSize: number): Promise<EngineTelemetry> {
    if (this.isTauri()) return invoke<EngineTelemetry>("set_audio_buffer_size", { bufferSize });
    return getWebAdapter().setAudioBufferSize(bufferSize);
  },

  async importInstrumentFile(
    path: string,
    assignUpper1 = true,
  ): Promise<MusicPackageSummary> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("import_instrument_file", { path, assignUpper1 });
    }
    return getWebAdapter().importInstrumentFile(path, assignUpper1);
  },

  async pickInstrumentDialog(assignUpper1 = true): Promise<MusicPackageSummary | null> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary | null>("pick_instrument_dialog", { assignUpper1 });
    }
    return getWebAdapter().pickInstrumentDialog(assignUpper1);
  },

  async setArrangerStyle(styleIndex: number): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("set_arranger_style", { styleIndex });
    return getWebAdapter().setArrangerStyle(styleIndex);
  },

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
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("set_arranger_keyboard_voice", {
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
    }
    return getWebAdapter().setArrangerKeyboardVoice(
      slot,
      instrumentIndex,
      splitKey,
      splitEnabled,
      chordScanLower,
      chordScanUpper,
      upperOctave,
      transpose,
      chordMode,
    );
  },

  async setArrangerChord(rootPc: number, quality: string): Promise<MusicPackageSummary> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("set_arranger_chord", { rootPc, quality });
    }
    return getWebAdapter().setArrangerChord(rootPc, quality);
  },

  async setArrangerTrackVolume(trackIndex: number, volume: number): Promise<MusicPackageSummary> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("set_arranger_track_volume", { trackIndex, volume });
    }
    return getWebAdapter().setArrangerTrackVolume(trackIndex, volume);
  },

  async loadStyFiles(paths: string[]): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("load_sty_files", { paths });
    return getWebAdapter().loadStyFiles(paths);
  },

  async pickStyDialog(): Promise<MusicPackageSummary | null> {
    if (this.isTauri()) return invoke<MusicPackageSummary | null>("pick_sty_dialog");
    return getWebAdapter().pickStyDialog();
  },

  async pickStyFolderDialog(): Promise<ImportedFolderResult | null> {
    if (this.isTauri()) return invoke<ImportedFolderResult | null>("pick_sty_folder_dialog");
    return getWebAdapter().pickStyFolderDialog();
  },

  async loadSoundfontFile(path: string): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("load_soundfont_file", { path });
    return getWebAdapter().loadSoundfontFile(path);
  },

  async pickSoundfontDialog(): Promise<MusicPackageSummary | null> {
    if (this.isTauri()) return invoke<MusicPackageSummary | null>("pick_soundfont_dialog");
    return getWebAdapter().pickSoundfontDialog();
  },

  async setArrangerTrackInstrument(
    trackIndex: number,
    instrumentIndex: number | null,
  ): Promise<MusicPackageSummary> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("set_arranger_track_instrument", {
        trackIndex,
        instrumentIndex,
      });
    }
    return getWebAdapter().setArrangerTrackInstrument(trackIndex, instrumentIndex);
  },

  async applyArrangerOts(otsIndex: number): Promise<MusicPackageSummary> {
    if (this.isTauri()) return invoke<MusicPackageSummary>("apply_arranger_ots", { otsIndex });
    return getWebAdapter().applyArrangerOts(otsIndex);
  },

  async showMainWindow(): Promise<void> {
    if (this.isTauri()) return invoke<void>("show_main_window");
    return getWebAdapter().showMainWindow();
  },

  async toggleFullscreen(): Promise<boolean> {
    if (this.isTauri()) {
      return invoke<boolean>("toggle_fullscreen");
    }
    if (typeof document !== "undefined") {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return false;
      }
      await document.documentElement.requestFullscreen();
      return true;
    }
    return false;
  },

  async exitApplication(): Promise<void> {
    if (this.isTauri()) {
      return invoke<void>("exit_application");
    }
    if (typeof window !== "undefined") {
      window.close();
    }
  },

  async getAudioDriverStatus(): Promise<AudioDriverStatus> {
    if (this.isTauri()) {
      return invoke<AudioDriverStatus>("get_audio_driver_status");
    }
    return {
      supported: false,
      active_driver: "default",
      active_device: null,
      asio_devices: [],
    };
  },

  async setAudioDriver(
    driver: string,
    deviceName?: string | null,
  ): Promise<AudioDriverStatus> {
    if (this.isTauri()) {
      return invoke<AudioDriverStatus>("set_audio_driver", {
        driver,
        deviceName: deviceName ?? null,
      });
    }
    return {
      supported: false,
      active_driver: "default",
      active_device: null,
      asio_devices: [],
    };
  },

  async startAudioRecording(): Promise<AudioRecordingStatus> {
    if (this.isTauri()) {
      return invoke<AudioRecordingStatus>("start_audio_recording");
    }
    return getWebAdapter().startAudioRecording();
  },

  async stopAudioRecording(): Promise<AudioRecordingResult> {
    if (this.isTauri()) {
      return invoke<AudioRecordingResult>("stop_audio_recording");
    }
    return getWebAdapter().stopAudioRecording();
  },

  async getAudioRecordingStatus(): Promise<AudioRecordingStatus> {
    if (this.isTauri()) {
      return invoke<AudioRecordingStatus>("get_audio_recording_status");
    }
    return getWebAdapter().getAudioRecordingStatus();
  },

  async startVideoRecording(): Promise<AudioRecordingStatus> {
    if (this.isTauri()) {
      return invoke<AudioRecordingStatus>("start_video_recording");
    }
    return getWebAdapter().startVideoRecording();
  },

  async stopVideoRecording(): Promise<AudioRecordingResult> {
    if (this.isTauri()) {
      return invoke<AudioRecordingResult>("stop_video_recording");
    }
    return getWebAdapter().stopVideoRecording();
  },

  async startCameraPreview(): Promise<CameraPreviewStatus> {
    if (this.isTauri()) {
      return invoke<CameraPreviewStatus>("start_camera_preview");
    }
    return getWebAdapter().startCameraPreview();
  },

  async stopCameraPreview(): Promise<CameraPreviewStatus> {
    if (this.isTauri()) {
      return invoke<CameraPreviewStatus>("stop_camera_preview");
    }
    return getWebAdapter().stopCameraPreview();
  },

  async getCameraPreviewStatus(): Promise<CameraPreviewStatus> {
    if (this.isTauri()) {
      return invoke<CameraPreviewStatus>("get_camera_preview_status");
    }
    return getWebAdapter().getCameraPreviewStatus();
  },

  async listCameraDevices(): Promise<CameraDeviceInfo[]> {
    if (this.isTauri()) {
      return invoke<CameraDeviceInfo[]>("list_camera_devices");
    }
    return getWebAdapter().listCameraDevices();
  },

  async selectCameraDevice(cameraId: string | null): Promise<CameraPreviewStatus> {
    if (this.isTauri()) {
      return invoke<CameraPreviewStatus>("select_camera_device", { cameraId });
    }
    return getWebAdapter().selectCameraDevice(cameraId);
  },

  async getGlobalShortcutsStatus(): Promise<GlobalShortcutsStatus> {
    if (this.isTauri()) {
      return invoke<GlobalShortcutsStatus>("get_global_shortcuts_status");
    }
    return {
      enabled: false,
      supported: false,
      backend: "web",
      note: null,
    };
  },

  async setGlobalShortcutsEnabled(enabled: boolean): Promise<GlobalShortcutsStatus> {
    if (this.isTauri()) {
      return invoke<GlobalShortcutsStatus>("set_global_shortcuts_enabled", { enabled });
    }
    return {
      enabled: false,
      supported: false,
      backend: "web",
      note: "Atalhos globais disponíveis apenas no aplicativo Desktop.",
    };
  },

  getWebCameraStream(): MediaStream | null {
    if (this.isTauri()) return null;
    return getWebAdapter().getWebCameraStream();
  },

  async revealRecordingInFolder(path: string): Promise<void> {
    if (this.isTauri()) {
      return invoke<void>("reveal_recording_in_folder", { path });
    }
  },

  async openRecordingFile(path: string): Promise<void> {
    if (this.isTauri()) {
      return invoke<void>("open_recording_file", { path });
    }
  },

  async importPackageBytes(fileName: string, bytes: Uint8Array): Promise<MusicPackageSummary> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary>("import_package_bytes", bytes, {
        headers: { "x-file-name": encodeURIComponent(fileName) },
      });
    }
    throw new Error("importPackageBytes só é usado no app nativo.");
  },

  async loadLastImportedMusic(): Promise<MusicPackageSummary | null> {
    if (this.isTauri()) {
      return invoke<MusicPackageSummary | null>("load_last_imported_music");
    }
    return null;
  },

  async listImportedPackages(): Promise<MusicPackageEntry[]> {
    if (this.isTauri()) {
      return invoke<MusicPackageEntry[]>("list_imported_packages");
    }
    return [];
  },
};
