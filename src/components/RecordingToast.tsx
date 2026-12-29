import { useEffect, useRef, useState } from "react";
import { Download, FolderOpen, Mic, MicOff, Play, Square, Video, VideoOff, X } from "lucide-react";
import type { AudioRecordingResult } from "../types/engine";
import { triggerBrowserDownload } from "../services/webAudioRecorder";

export interface RecordingToastProps {
  result: AudioRecordingResult | null;
  isDesktop: boolean;
  onClose: () => void;
  onRevealFolder: (path: string) => void;
  onOpenFile: (path: string) => void;
}

function formatDuration(secs: number): string {
  const total = Math.max(0, Math.round(secs));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function RecordingToast({
  result,
  isDesktop,
  onClose,
  onRevealFolder,
  onOpenFile,
}: RecordingToastProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setPlaying(false);
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
  }, [result]);

  if (!result) return null;

  const isVideo = result.mode === "video" || result.file_name.toLowerCase().endsWith(".mp4");
  const sizeText = formatSize(result.size_bytes);
  const metaParts = [
    formatDuration(result.duration_secs),
    `${(result.sample_rate / 1000).toFixed(result.sample_rate % 1000 === 0 ? 0 : 1)} kHz`,
    sizeText,
  ].filter(Boolean);

  const handleToggleWebPlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      el.currentTime = 0;
      setPlaying(false);
    } else {
      void el
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  };

  return (
    <div
      className="rec-toast"
      role="dialog"
      aria-label="Gravação concluída"
    >
      <div className="rec-toast-header">
        <span className="rec-toast-title">{isVideo ? "Vídeo MP4 salvo" : "Gravação salva"}</span>
        <button
          type="button"
          className="rec-toast-close"
          aria-label="Fechar aviso de gravação"
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </div>

      <div className="rec-toast-file" title={result.file_path ?? result.file_name}>
        {result.file_name}
      </div>

      <div className="rec-toast-meta">
        <span>{metaParts.join(" • ")}</span>
        <div className="rec-toast-badges">
          {isVideo && (
            <span
              className={`rec-toast-mic ${result.camera_active ? "on" : "off"}`}
              title={
                result.camera_active
                  ? `Câmera: ${result.camera_name ?? "Câmera padrão"}`
                  : "Gravado com tela escura (sem câmera)"
              }
            >
              {result.camera_active ? <Video size={11} /> : <VideoOff size={11} />}
              {result.camera_active ? "Cam" : "Tela escura"}
            </span>
          )}
          <span
            className={`rec-toast-mic ${result.mic_active ? "on" : "off"}`}
            title={
              result.mic_active
                ? `Áudio interno + ${result.mic_name ?? "Microfone"}`
                : "Somente áudio interno (microfone indisponível)"
            }
          >
            {result.mic_active ? <Mic size={11} /> : <MicOff size={11} />}
            {result.mic_active ? "Mic" : "Sem mic"}
          </span>
        </div>
      </div>

      <div className="rec-toast-actions">
        {isDesktop && result.file_path ? (
          <>
            <button
              type="button"
              className="btn btn-xs rec-toast-btn-primary"
              onClick={() => onOpenFile(result.file_path!)}
            >
              <Play size={11} />
              <span>Reproduzir</span>
            </button>
            <button
              type="button"
              className="btn btn-xs rec-toast-btn"
              onClick={() => onRevealFolder(result.file_path!)}
            >
              <FolderOpen size={11} />
              <span>Abrir na pasta</span>
            </button>
          </>
        ) : (
          <>
            {result.download_url && (
              <>
                <audio
                  ref={audioRef}
                  src={result.download_url}
                  onEnded={() => setPlaying(false)}
                />
                <button
                  type="button"
                  className="btn btn-xs rec-toast-btn-primary"
                  onClick={handleToggleWebPlay}
                >
                  {playing ? <Square size={11} /> : <Play size={11} />}
                  <span>{playing ? "Parar" : "Reproduzir"}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-xs rec-toast-btn"
                  onClick={() => triggerBrowserDownload(result.download_url!, result.file_name)}
                >
                  <Download size={11} />
                  <span>Baixar</span>
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
