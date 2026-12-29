import { useEffect, useRef, useState } from "react";
import { Maximize2, RefreshCw, Video, VideoOff, X } from "lucide-react";
import type { CameraPreviewStatus } from "../types/engine";

export interface CameraPreviewOverlayProps {
  visible: boolean;
  status: CameraPreviewStatus | null;
  loading?: boolean;
  isRecording: boolean;
  webStream?: MediaStream | null;
  streamNonce?: number;
  onSelectCamera?: (cameraId: string | null) => void;
  onRefreshCameras?: () => void;
}

export function CameraPreviewOverlay({
  visible,
  status,
  loading = false,
  isRecording,
  webStream = null,
  streamNonce = 0,
  onSelectCamera,
  onRefreshCameras,
}: CameraPreviewOverlayProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const miniVideoRef = useRef<HTMLVideoElement | null>(null);
  const modalVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!visible) {
      setModalOpen(false);
    }
  }, [visible]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  useEffect(() => {
    if (miniVideoRef.current && webStream) {
      miniVideoRef.current.srcObject = webStream;
    }
  }, [webStream, visible]);

  useEffect(() => {
    if (modalVideoRef.current && webStream && modalOpen) {
      modalVideoRef.current.srcObject = webStream;
    }
  }, [webStream, modalOpen]);

  if (!visible) return null;

  const hasCamera = Boolean(status?.camera_available);
  const cameras = status?.cameras ?? [];
  const selectedCameraValue = status?.selected_camera_id ?? "";
  const mjpegUrl =
    hasCamera && status?.preview_url
      ? `${status.preview_url}?t=${streamNonce}`
      : null;
  const cameraLabel = status?.camera_name || "Câmera padrão";

  return (
    <>
      <button
        type="button"
        className={`cam-pip-widget${isRecording ? " recording" : ""}${!hasCamera ? " dark-fallback" : ""}`}
        onClick={() => setModalOpen(true)}
        aria-label="Ampliar visualização da câmera"
        title={
          hasCamera
            ? `${cameraLabel} — clique para ampliar (não interfere na gravação)`
            : "Sem câmera detectada — gravando tela escura (clique para ampliar)"
        }
      >
        {loading && !hasCamera ? (
          <div className="cam-pip-placeholder">
            <Video size={16} />
            <span>Iniciando câmera...</span>
          </div>
        ) : hasCamera && mjpegUrl ? (
          <img
            className="cam-pip-media"
            src={mjpegUrl}
            alt="Prévia da câmera ao vivo"
            draggable={false}
          />
        ) : hasCamera && webStream ? (
          <video
            ref={miniVideoRef}
            className="cam-pip-media"
            autoPlay
            muted
            playsInline
          />
        ) : (
          <div className="cam-pip-placeholder">
            <VideoOff size={16} />
            <span>Sem câmera • Tela escura</span>
          </div>
        )}

        {isRecording && (
          <span className="cam-pip-rec-badge" aria-hidden="true">
            <span className="rec-dot" />
            REC
          </span>
        )}

        <span className="cam-pip-expand-hint" aria-hidden="true">
          <Maximize2 size={11} />
        </span>
      </button>

      {modalOpen && (
        <div
          className="cam-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Visualização ampliada da câmera"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="cam-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cam-modal-header">
              <div className="cam-modal-title-group">
                {hasCamera ? <Video size={14} /> : <VideoOff size={14} />}
                <span className="cam-modal-title">
                  {hasCamera ? cameraLabel : "Sem câmera — Tela escura"}
                </span>
                {isRecording && (
                  <span className="cam-modal-rec-pill">
                    <span className="rec-dot" />
                    Gravando MP4
                  </span>
                )}
              </div>
              <div className="cam-modal-controls">
                {onSelectCamera && (
                  <select
                    aria-label="Entrada de câmera"
                    className="studio-select studio-select-sm cam-modal-select"
                    disabled={isRecording || loading}
                    value={selectedCameraValue}
                    onChange={(e) => onSelectCamera(e.target.value || null)}
                    title={
                      isRecording
                        ? "Não é possível trocar a câmera durante a gravação"
                        : "Selecionar entrada de câmera"
                    }
                  >
                    <option value="">Automática (padrão)</option>
                    {cameras.map((cam) => (
                      <option key={cam.id} value={cam.id}>
                        {cam.name}
                      </option>
                    ))}
                    <option value="none">Sem câmera (tela escura)</option>
                  </select>
                )}
                {onRefreshCameras && (
                  <button
                    type="button"
                    className="cam-modal-refresh"
                    disabled={isRecording || loading}
                    aria-label="Atualizar lista de câmeras"
                    title="Procurar câmeras novamente"
                    onClick={onRefreshCameras}
                  >
                    <RefreshCw size={13} className={loading ? "spin" : ""} />
                  </button>
                )}
                <button
                  type="button"
                  className="cam-modal-close"
                  aria-label="Fechar visualização ampliada"
                  onClick={() => setModalOpen(false)}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="cam-modal-stage">
              {hasCamera && mjpegUrl ? (
                <img
                  className="cam-modal-media"
                  src={`${status!.preview_url}?t=${streamNonce}&m=1`}
                  alt="Câmera ao vivo ampliada"
                  draggable={false}
                />
              ) : hasCamera && webStream ? (
                <video
                  ref={modalVideoRef}
                  className="cam-modal-media"
                  autoPlay
                  muted
                  playsInline
                />
              ) : (
                <div className="cam-modal-dark-stage">
                  <VideoOff size={36} />
                  <p>Nenhuma câmera ativa detectada</p>
                  <span>A gravação de vídeo MP4 funciona normalmente com tela escura e áudio completo.</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
