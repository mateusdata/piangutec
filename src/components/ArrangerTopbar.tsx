import { useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Disc,
  FileMusic,
  FolderOpen,
  Mic,
  Minus,
  MoreVertical,
  Plus,
  Settings2,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { SearchableSelect } from "./SearchableSelect";
import type {
  AudioDriverStatus,
  EngineTelemetry,
  MidiPortInfo,
  MusicPackageEntry,
  MusicStyleSummary,
  RecordingMode,
} from "../types/engine";

export type LibraryFormatFilter = "all" | "music" | "sty";
export type StudioAppMode = "music_studio" | "kontakt";

export interface ArrangerTopbarProps {
  appMode: StudioAppMode;
  onSwitchMode: (mode: StudioAppMode) => void;
  packages: MusicPackageEntry[];
  kontaktPackages: MusicPackageEntry[];
  activePackagePath: string;
  styles: MusicStyleSummary[];
  activeStyleIndex: number;
  midiPorts: MidiPortInfo[];
  selectedMidiPort: string;
  masterVolumeDb: number;
  bufferSize: number;
  telemetry: EngineTelemetry | null;
  onLoadPackage: (filePath: string) => void;
  onLoadKontaktPackage: (filePath: string) => void;
  onSelectStyle: (styleIndex: number) => void;
  onPickMusicDialog: () => void;
  onPickMusicFolderDialog: () => void;
  onPickStyDialog: () => void;
  onPickStyFolderDialog: () => void;
  onPickKontaktDialog: () => void;
  onPickKontaktFolderDialog: () => void;
  importedFolderName?: string | null;
  importedFolderPath?: string | null;
  onClearImportedFolder: () => void;
  onMidiConnect: (portName: string) => void;
  onExportWav: () => void;
  onOpenLogs: () => void;
  onVelocitySettings?: () => void;
  velocitySettingsReady?: boolean;
  onResetInstruments: () => void;
  onSaveConfiguration: () => void;
  onClearConfiguration: () => void;
  toolsBusy: boolean;
  bufferBusy: boolean;
  onMasterVolumeChange: (nextDb: number) => void;
  onBufferSizeChange: (nextSize: number) => void;
  audioDriverStatus?: AudioDriverStatus | null;
  audioDriverBusy?: boolean;
  onAudioDriverChange?: (driver: string, deviceName?: string | null) => void;
  isRecording?: boolean;
  recordingBusy?: boolean;
  recordingElapsedSecs?: number;
  recordingMicActive?: boolean;
  recordingMode?: RecordingMode;
  onRecordingModeChange?: (mode: RecordingMode) => void;
  onToggleRecording?: () => void;
  globalShortcutsSupported?: boolean;
  globalShortcutsEnabled?: boolean;
  globalShortcutsBusy?: boolean;
  onToggleGlobalShortcuts?: (enabled: boolean) => void;
}

const FORMAT_FILTER_OPTIONS: { id: LibraryFormatFilter; label: string }[] = [
  { id: "music", label: ".Music" },
  { id: "sty", label: ".STY" },
  { id: "all", label: "Todos" },
];

function getPackageFormat(pkg: MusicPackageEntry): "music" | "sty" {
  if (pkg.format) {
    return pkg.format.toLowerCase().includes("sty") ? "sty" : "music";
  }
  return pkg.file_name.toLowerCase().endsWith(".sty") ? "sty" : "music";
}

function formatPackageSublabel(pkg: MusicPackageEntry): string {
  const isSty = getPackageFormat(pkg) === "sty";
  const sizeStr =
    pkg.size_mb > 0
      ? pkg.size_mb < 0.1
        ? `${Math.max(1, Math.round(pkg.size_mb * 1024))} KB`
        : `${pkg.size_mb.toFixed(1)} MB`
      : "";

  if (isSty) {
    return sizeStr ? `[STY] • ${sizeStr}` : "[STY]";
  }
  const versionTag = pkg.version ? `[Music v${pkg.version}]` : "[Music]";
  return sizeStr ? `${versionTag} • ${sizeStr}` : versionTag;
}

/**
 * Compact single-line arranger header with library format filters, package/style
 * selectors, .Music / .STY import triggers, MIDI/WAV controls, and audio telemetry.
 */
export function ArrangerTopbar({
  appMode,
  onSwitchMode,
  packages,
  kontaktPackages,
  activePackagePath,
  styles,
  activeStyleIndex,
  midiPorts,
  selectedMidiPort,
  masterVolumeDb,
  bufferSize,
  telemetry,
  onLoadPackage,
  onLoadKontaktPackage,
  onSelectStyle,
  onPickMusicDialog,
  onPickMusicFolderDialog,
  onPickStyDialog,
  onPickStyFolderDialog,
  onPickKontaktDialog,
  onPickKontaktFolderDialog,
  importedFolderName,
  importedFolderPath,
  onClearImportedFolder,
  onMidiConnect,
  onExportWav,
  onOpenLogs,
  onResetInstruments,
  onSaveConfiguration,
  onClearConfiguration,
  toolsBusy,
  bufferBusy,
  onMasterVolumeChange,
  onBufferSizeChange,
  audioDriverStatus,
  audioDriverBusy = false,
  onAudioDriverChange,
  isRecording = false,
  recordingBusy = false,
  recordingElapsedSecs = 0,
  recordingMicActive = false,
  recordingMode = "audio",
  onRecordingModeChange,
  onToggleRecording,
  globalShortcutsSupported = false,
  globalShortcutsEnabled = false,
  globalShortcutsBusy = false,
  onToggleGlobalShortcuts,
}: ArrangerTopbarProps) {
  const webBuffer = telemetry?.web_audio_buffer;
  const observedWebBuffer = telemetry?.buffer_size || 128;
  const [formatFilter, setFormatFilter] = useState<LibraryFormatFilter>("music");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isKontaktMode = appMode === "kontakt";

  const packageOptions = useMemo(() => {
    if (isKontaktMode) {
      return kontaktPackages.map((pkg) => {
        const parts = pkg.file_path.split(/[\\/]/).filter(Boolean);
        const parentFolder = parts.length >= 2 ? parts[parts.length - 2] : "";
        return {
          value: pkg.file_path,
          label: pkg.file_name,
          sublabel: parentFolder || (pkg.version ? `[${pkg.version}]` : "[NKM/NKI]"),
          searchText: pkg.file_path,
        };
      });
    }
    return packages
      .filter(
        (pkg) =>
          Boolean(importedFolderName) ||
          formatFilter === "all" ||
          getPackageFormat(pkg) === formatFilter,
      )
      .map((pkg) => ({
        value: pkg.file_path,
        label: pkg.file_name,
        sublabel: formatPackageSublabel(pkg),
        searchText: pkg.file_path,
      }));
  }, [isKontaktMode, kontaktPackages, packages, formatFilter, importedFolderName]);

  const styleOptions = useMemo(
    () =>
      styles.map((st, idx) => ({
        value: String(idx),
        label: st.name,
        sublabel: st.category,
      })),
    [styles],
  );

  const canStepRhythm = styles.length > 1 || packageOptions.length > 1;

  const handleStepRhythm = (delta: -1 | 1) => {
    if (!canStepRhythm) return;

    if (styles.length > 1) {
      const nextStyleIdx = activeStyleIndex + delta;
      if (nextStyleIdx >= 0 && nextStyleIdx < styles.length) {
        onSelectStyle(nextStyleIdx);
        return;
      }
      if (packageOptions.length <= 1) {
        onSelectStyle((nextStyleIdx + styles.length) % styles.length);
        return;
      }
    }

    if (packageOptions.length > 1) {
      const currentPkgIdx = packageOptions.findIndex(
        (opt) => opt.value === activePackagePath,
      );
      const baseIdx = currentPkgIdx >= 0 ? currentPkgIdx : 0;
      const nextPkg =
        packageOptions[(baseIdx + delta + packageOptions.length) % packageOptions.length];
      if (nextPkg) {
        if (isKontaktMode) {
          onLoadKontaktPackage(nextPkg.value);
        } else {
          onLoadPackage(nextPkg.value);
        }
      }
    }
  };

  const peakPct = Math.min(
    100,
    Math.round(Math.max(telemetry?.peak_l ?? 0, telemetry?.peak_r ?? 0) * 100),
  );

  const activeStyleLabel =
    styles[activeStyleIndex]?.name ||
    packageOptions.find((opt) => opt.value === activePackagePath)?.label ||
    "PiangoTech";

  return (
    <header className={`topbar${mobileMenuOpen ? " mobile-drawer-open" : ""}`}>
      <div className="mobile-topbar-bar">
        <div className="mobile-topbar-left">
          <div className="brand-badge" title="PiangoTech" aria-label="PiangoTech">
            PT
          </div>
          <span className="mobile-topbar-title" title={activeStyleLabel}>
            {activeStyleLabel}
          </span>
        </div>
        <div className="mobile-topbar-right">
          {canStepRhythm && (
            <div className="mobile-topbar-step">
              <button
                type="button"
                className="btn btn-icon-step"
                aria-label="Ritmo anterior (mobile)"
                onClick={() => handleStepRhythm(-1)}
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="btn btn-icon-step"
                aria-label="Próximo ritmo (mobile)"
                onClick={() => handleStepRhythm(1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
          {onToggleRecording && (
            <button
              type="button"
              className={`meter-pill rec-pill-btn${isRecording ? " recording" : ""}`}
              disabled={recordingBusy}
              aria-label={isRecording ? "Parar gravação" : "Iniciar gravação"}
              onClick={onToggleRecording}
            >
              <span className="rec-dot" aria-hidden="true" />
              <span className="rec-label">
                {isRecording
                  ? `${String(Math.floor(recordingElapsedSecs / 60)).padStart(2, "0")}:${String(
                      Math.floor(recordingElapsedSecs % 60),
                    ).padStart(2, "0")}`
                  : "REC"}
              </span>
            </button>
          )}
          <button
            type="button"
            className="btn mobile-menu-trigger"
            aria-label="Abrir menu de opções"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            <MoreVertical size={16} />
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div
          className="mobile-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <div className={`topbar-controls-host${mobileMenuOpen ? " open" : ""}`}>
        <div className="mobile-drawer-header">
          <span>Opções — PiangoTech</span>
          <button
            type="button"
            className="btn btn-xs mobile-drawer-close"
            aria-label="Fechar menu"
            onClick={() => setMobileMenuOpen(false)}
          >
            <X size={15} />
          </button>
        </div>
        <div className="topbar-start-group">
        <div className="brand-badge" title="PiangoTech" aria-label="PiangoTech">
          PT
        </div>

        <details
          className="tools-menu tools-menu-left file-menu"
          onToggle={(e) => {
            if (e.currentTarget.open) {
              window.dispatchEvent(
                new CustomEvent("studio:menu-open", { detail: e.currentTarget }),
              );
            }
          }}
        >
          <summary className="btn" aria-label="Arquivo">
            <FolderOpen size={13} /> Arquivo
          </summary>
          <div className="tools-menu-content">
            {isKontaktMode ? (
              <>
                <button
                  type="button"
                  className="btn btn-kontakt"
                  aria-label="Importar um kit"
                  onClick={onPickKontaktDialog}
                  title="Importar pasta de um kit (.nkm / .nki)"
                >
                  <FolderOpen size={13} /> Importar um kit
                </button>
                <button
                  type="button"
                  className="btn btn-kontakt"
                  aria-label="Importar múltiplos kits"
                  onClick={onPickKontaktFolderDialog}
                  title="Importar pasta contendo várias pastas de kits (.nkm / .nki)"
                >
                  <FolderOpen size={13} /> Importar múltiplos kits
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onPickMusicDialog}
                  title="Abrir pasta do Linux para importar .Music"
                >
                  <FileMusic size={13} /> Importar .Music
                </button>

                <button
                  type="button"
                  className="btn btn-primary"
                  aria-label="Pasta .Music"
                  onClick={onPickMusicFolderDialog}
                  title="Carregar pasta inteira de ritmos .Music (temporário)"
                >
                  <FolderOpen size={13} /> Pasta .Music
                </button>

                <button
                  type="button"
                  className="btn btn-sty"
                  aria-label="Importar .STY"
                  onClick={() => {
                    setFormatFilter("all");
                    onPickStyDialog();
                  }}
                  title="Importar um ou mais arquivos .STY (Yamaha)"
                >
                  <FileMusic size={13} /> Importar .STY
                </button>

                <button
                  type="button"
                  className="btn btn-sty"
                  aria-label="Pasta .STY"
                  onClick={() => {
                    setFormatFilter("all");
                    onPickStyFolderDialog();
                  }}
                  title="Carregar pasta inteira de ritmos .STY (temporário)"
                >
                  <FolderOpen size={13} /> Pasta .STY
                </button>
              </>
            )}
            {importedFolderName && (
              <>
                <div className="tools-menu-divider" />
                <button
                  type="button"
                  className="btn"
                  onClick={onClearImportedFolder}
                  title="Limpar pasta importada e voltar para a pasta mapeada"
                >
                  <X size={13} /> Limpar pasta
                </button>
              </>
            )}
          </div>
        </details>

        <details
          className="tools-menu tools-menu-left"
          onToggle={(e) => {
            if (e.currentTarget.open) {
              window.dispatchEvent(
                new CustomEvent("studio:menu-open", { detail: e.currentTarget }),
              );
            }
          }}
        >
          <summary className="btn" aria-label="Ferramentas">
            <Settings2 size={14} /> Opções
          </summary>
          <div className="tools-menu-content">
            <div className="tools-menu-section">
              <label className="tools-menu-label" htmlFor="midi-input-select">
                Controlador MIDI
              </label>
              <select
                id="midi-input-select"
                aria-label="MIDI Input"
                className="studio-select studio-select-sm tools-menu-select"
                value={selectedMidiPort}
                onChange={(e) => onMidiConnect(e.target.value)}
              >
                <option value="">-- MIDI In --</option>
                {midiPorts.map((p) => (
                  <option key={p.index} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            {audioDriverStatus?.supported && onAudioDriverChange && (
              <>
                <div className="tools-menu-divider" />
                <div className="tools-menu-section">
                  <label className="tools-menu-label" htmlFor="windows-audio-driver-select">
                    Driver de Áudio (Windows)
                  </label>
                  <select
                    id="windows-audio-driver-select"
                    aria-label="Driver de Áudio Windows"
                    className="studio-select studio-select-sm tools-menu-select"
                    disabled={audioDriverBusy}
                    value={audioDriverStatus.active_driver}
                    onChange={(e) =>
                      onAudioDriverChange(
                        e.target.value,
                        e.target.value === "asio" ? audioDriverStatus.active_device : null,
                      )
                    }
                  >
                    <option value="default">Windows Padrão (WASAPI)</option>
                    <option value="asio">ASIO (Baixa Latência)</option>
                  </select>
                  {audioDriverStatus.active_driver === "asio" &&
                    audioDriverStatus.asio_devices.length > 0 && (
                      <select
                        aria-label="Dispositivo ASIO"
                        className="studio-select studio-select-sm tools-menu-select"
                        disabled={audioDriverBusy}
                        value={audioDriverStatus.active_device ?? ""}
                        onChange={(e) => onAudioDriverChange("asio", e.target.value || null)}
                      >
                        <option value="">-- ASIO Padrão --</option>
                        {audioDriverStatus.asio_devices.map((dev) => (
                          <option key={dev} value={dev}>
                            {dev}
                          </option>
                        ))}
                      </select>
                    )}
                </div>
              </>
            )}
            {globalShortcutsSupported && onToggleGlobalShortcuts && (
              <>
                <div className="tools-menu-divider" />
                <label
                  className="tools-menu-checkbox"
                  title="Permite usar F1–F12 e 1–4 mesmo quando outra janela estiver em foco (desativado por padrão)"
                >
                  <input
                    type="checkbox"
                    checked={globalShortcutsEnabled}
                    disabled={globalShortcutsBusy}
                    onChange={(e) => onToggleGlobalShortcuts(e.target.checked)}
                  />
                  <span>Atalhos globais (fora da janela)</span>
                </label>
              </>
            )}
            <div className="tools-menu-divider" />
            <button type="button" className="btn" onClick={onOpenLogs}>Logs</button>
            <button type="button" className="btn" disabled={toolsBusy} onClick={onResetInstruments}>Resetar timbres</button>
            <button type="button" className="btn" disabled={toolsBusy} onClick={onSaveConfiguration}>Salvar configuração atual</button>
            <button type="button" className="btn" disabled={toolsBusy} onClick={onClearConfiguration}>Remover configuração salva</button>
            <button type="button" className="btn" onClick={onExportWav}><Disc size={13} /> Exportar WAV</button>
          </div>
        </details>
      </div>

      <div className="selector-row">
        <div
          className="mode-switch-pills"
          role="group"
          aria-label="Modo de reprodução"
        >
          <button
            type="button"
            aria-pressed={!isKontaktMode}
            className={`mode-switch-pill ${!isKontaktMode ? "active" : ""}`}
            onClick={() => onSwitchMode("music_studio")}
            title="Modo padrão Music Studio (.Music / .STY)"
          >
            Music Studio
          </button>
          <button
            type="button"
            aria-pressed={isKontaktMode}
            className={`mode-switch-pill mode-switch-kontakt ${isKontaktMode ? "active" : ""}`}
            onClick={() => onSwitchMode("kontakt")}
            title="Modo Kontakt 8 (.nkm / .nki + .STY)"
          >
            Modo Kontakt
          </button>
        </div>

        {!isKontaktMode && !importedFolderName && (
          <div
            className="format-filter-pills"
            role="group"
            aria-label="Filtro de formato da biblioteca"
          >
            {FORMAT_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={formatFilter === opt.id}
                className={`format-filter-pill ${formatFilter === opt.id ? "active" : ""}`}
                onClick={() => setFormatFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {importedFolderName && (
          <div
            className={`imported-folder-chip ${isKontaktMode ? "imported-folder-chip-kontakt" : ""}`}
            title={`Pasta importada: ${importedFolderPath ?? importedFolderName}`}
          >
            <FolderOpen size={12} />
            <span className="imported-folder-name">{importedFolderName}</span>
            <button
              type="button"
              className="imported-folder-clear-btn"
              aria-label="Fechar pasta importada"
              title="Limpar pasta importada e voltar para a pasta mapeada"
              onClick={onClearImportedFolder}
            >
              <X size={12} />
            </button>
          </div>
        )}

        <SearchableSelect
          ariaLabel={isKontaktMode ? "Kit Package Selector" : "Music Package Selector"}
          value={activePackagePath}
          onChange={isKontaktMode ? onLoadKontaktPackage : onLoadPackage}
          searchPlaceholder={
            isKontaktMode ? "Pesquisar kit (.nkm / .nki)..." : "Pesquisar pacote .Music..."
          }
          options={packageOptions}
        />

        <SearchableSelect
          ariaLabel="Style Selector"
          value={String(activeStyleIndex)}
          onChange={(val) => {
            const idx = Number(val);
            if (Number.isFinite(idx)) {
              onSelectStyle(idx);
            }
          }}
          searchPlaceholder="Pesquisar ritmo..."
          options={styleOptions}
        />

        <div className="rhythm-step-group" role="group" aria-label="Navegação de ritmos">
          <button
            type="button"
            className="btn btn-icon-step"
            aria-label="Ritmo anterior"
            title="Ritmo anterior"
            disabled={!canStepRhythm}
            onClick={() => handleStepRhythm(-1)}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="btn btn-icon-step btn-next-rhythm"
            aria-label="Próximo ritmo"
            title="Ir para o próximo ritmo/estilo"
            disabled={!canStepRhythm}
            onClick={() => handleStepRhythm(1)}
          >
            <span>Próx.</span>
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      <div className="telemetry-strip">
        {onToggleRecording && (
          <div className="rec-control-group" role="group" aria-label="Controles de gravação">
            {onRecordingModeChange && (
              <select
                aria-label="Formato de gravação"
                className="studio-select studio-select-sm rec-mode-select"
                disabled={isRecording || recordingBusy}
                value={recordingMode}
                onChange={(e) => onRecordingModeChange(e.target.value as RecordingMode)}
                title="Escolher entre gravação somente Áudio ou Vídeo MP4 com câmera"
              >
                <option value="audio">Áudio</option>
                <option value="video">MP4</option>
              </select>
            )}
            <button
              type="button"
              className={`meter-pill rec-pill-btn${isRecording ? " recording" : ""}`}
              disabled={recordingBusy}
              aria-label={isRecording ? "Parar gravação" : "Iniciar gravação"}
              aria-pressed={isRecording}
              title={
                isRecording
                  ? `Parar gravação (Alt+R)${recordingMicActive ? " • Áudio + Mic" : " • Somente áudio interno"}`
                  : recordingMode === "video"
                    ? "Gravar vídeo MP4 (câmera padrão + áudio interno + microfone) (Alt+R)"
                    : "Gravar áudio interno + microfone (Alt+R)"
              }
              onClick={onToggleRecording}
            >
              <span className="rec-dot" aria-hidden="true" />
              {recordingMode === "video" && (
                <Video size={11} className="rec-cam-icon" aria-hidden="true" />
              )}
              <span className="rec-label">
                {isRecording
                  ? `${String(Math.floor(recordingElapsedSecs / 60)).padStart(2, "0")}:${String(
                      Math.floor(recordingElapsedSecs % 60),
                    ).padStart(2, "0")}`
                  : "REC"}
              </span>
              {isRecording && recordingMicActive && (
                <Mic size={11} className="rec-mic-icon" aria-hidden="true" />
              )}
            </button>
          </div>
        )}

        <div className="meter-pill volume-pill" role="group" aria-label="Master Volume Controls">
          <Volume2 size={13} color="#60a5fa" />
          <button
            type="button"
            className="btn btn-xs"
            aria-label="Diminuir Volume"
            onClick={() => onMasterVolumeChange(masterVolumeDb - 1.5)}
            title="Diminuir Volume Master"
          >
            <Minus size={11} />
          </button>
          <span className="vol-readout-pill">
            {masterVolumeDb > 0 ? `+${masterVolumeDb.toFixed(1)}` : masterVolumeDb.toFixed(1)} dB
          </span>
          <button
            type="button"
            className="btn btn-xs"
            aria-label="Aumentar Volume"
            onClick={() => onMasterVolumeChange(masterVolumeDb + 1.5)}
            title="Aumentar Volume Master"
          >
            <Plus size={11} />
          </button>
          <div className="vu-bar-wrap">
            <div className="vu-bar-fill" style={{ width: `${peakPct}%` }} />
          </div>
        </div>

        <div className="meter-pill latency-pill">
          <select
            aria-label="Audio Buffer Size"
            className="studio-select studio-select-sm latency-select"
            disabled={bufferBusy || webBuffer?.selectable === false}
            value={String(webBuffer?.selectable === false ? observedWebBuffer : bufferSize)}
            onChange={(e) => onBufferSizeChange(Number(e.target.value))}
            title={webBuffer
              ? webBuffer.selectable
                ? `Bloco de renderização web em amostras. Em uso: ${observedWebBuffer}. Mudanças são aplicadas ao recarregar.`
                : "Este navegador usa o tamanho de bloco padrão do Web Audio."
              : "Buffer estrito em frames: sem dobrar, arredondar ou tentar outro tamanho. Se rejeitado, a saída fica parada com erro nos Logs."
            }
          >
            {webBuffer?.selectable === false ? (
              <option value={observedWebBuffer}>{observedWebBuffer} buf (Web)</option>
            ) : (
              <>
                <option value="256">256 buf</option>
                <option value="512">512 buf</option>
                <option value="1024">1024 buf</option>
              </>
            )}
          </select>
          {webBuffer?.pending_reload && (
            <button type="button" className="btn btn-xs" onClick={() => window.location.reload()}>
              Aplicar ao recarregar
            </button>
          )}
          <span className="latency-readout" title={`Duração do callback observado: ${telemetry?.buffer_size ?? 0} frames ÷ ${telemetry?.sample_rate ?? 0} Hz × 1000. Não mede latência total tecla → som. Detalhes em Opções → Logs.`}>
            {telemetry?.audio_active && telemetry.buffer_size > 0 && telemetry.sample_rate > 0 ? `${(telemetry.buffer_size / telemetry.sample_rate * 1000).toFixed(1)} ms` : "— ms"}
          </span>
        </div>
      </div>
      </div>
    </header>
  );
}
