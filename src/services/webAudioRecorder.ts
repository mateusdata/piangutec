import type {
  AudioRecordingResult,
  AudioRecordingStatus,
  CameraDeviceInfo,
  CameraPreviewStatus,
} from "../types/engine";

function softLimit(x: number): number {
  const abs = Math.abs(x);
  if (abs <= 0.95) return x;
  return Math.sign(x) * (0.95 + 0.05 * Math.tanh((abs - 0.95) / 0.05));
}

function generateRecordingFilename(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `PiangoTech_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(
    d.getHours(),
  )}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.wav`;
}

export function encodeStereoWav16(
  leftChunks: Float32Array[],
  rightChunks: Float32Array[],
  sampleRate: number,
): Blob {
  let totalFrames = 0;
  for (let i = 0; i < leftChunks.length; i++) {
    totalFrames += leftChunks[i].length;
  }

  const numChannels = 2;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const dataByteLength = totalFrames * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let c = 0; c < leftChunks.length; c++) {
    const lChunk = leftChunks[c];
    const rChunk = rightChunks[c];
    for (let i = 0; i < lChunk.length; i++) {
      const l = Math.max(-1, Math.min(1, softLimit(lChunk[i])));
      const r = Math.max(-1, Math.min(1, softLimit(rChunk[i])));
      view.setInt16(offset, Math.round(l * 32767), true);
      view.setInt16(offset + 2, Math.round(r * 32767), true);
      offset += 4;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export function triggerBrowserDownload(url: string, fileName: string): void {
  if (typeof document === "undefined") return;
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
  }, 200);
}

/**
 * High-quality lossless stereo WAV recorder for the Web runtime.
 * Taps directly from the AudioWorkletNode output (zero external interference)
 * and mixes the default system microphone without routing the mic to speakers.
 */
export class WebAudioRecorder {
  private recording = false;
  private fileName: string | null = null;
  private sampleRate = 48000;
  private startedAt = 0;
  private micActive = false;
  private micName: string | null = null;

  private leftChunks: Float32Array[] = [];
  private rightChunks: Float32Array[] = [];
  private totalFrames = 0;

  private mixGain: GainNode | null = null;
  private silentGain: GainNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private sourceNode: AudioNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private lastDownloadUrl: string | null = null;

  getStatus(): AudioRecordingStatus {
    return {
      recording: this.recording,
      elapsed_secs: this.recording
        ? this.totalFrames > 0
          ? this.totalFrames / this.sampleRate
          : (performance.now() - this.startedAt) / 1000
        : 0,
      sample_rate: this.sampleRate,
      mic_active: this.micActive,
      mic_name: this.micName,
      file_name: this.fileName,
    };
  }

  async start(ctx: AudioContext, engineSourceNode: AudioNode): Promise<AudioRecordingStatus> {
    if (this.recording) {
      throw new Error("Gravação já está em andamento.");
    }
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    this.sampleRate = ctx.sampleRate || 48000;
    this.fileName = generateRecordingFilename();
    this.leftChunks = [];
    this.rightChunks = [];
    this.totalFrames = 0;
    this.micActive = false;
    this.micName = null;
    this.sourceNode = engineSourceNode;

    // Mix bus: engine loopback + optional mic. Never routed to audible output.
    const mixGain = ctx.createGain();
    mixGain.gain.value = 1.0;
    engineSourceNode.connect(mixGain);
    this.mixGain = mixGain;

    // Request default system microphone (best studio quality, gracefully optional)
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
        this.micStream = stream;
        const track = stream.getAudioTracks()[0];
        this.micName = track?.label || "Microfone padrão";
        this.micActive = true;

        const micSource = ctx.createMediaStreamSource(stream);
        micSource.connect(mixGain);
        this.micSource = micSource;
      } catch {
        // Microphone denied or unavailable: record internal loopback cleanly
        this.micActive = false;
        this.micName = null;
      }
    }

    // ScriptProcessorNode captures lossless stereo Float32 PCM in all browsers
    // without requiring extra cross-origin/CSP worklet files.
    const processor = ctx.createScriptProcessor(4096, 2, 2);
    processor.onaudioprocess = (ev: AudioProcessingEvent) => {
      if (!this.recording) return;
      const inL = ev.inputBuffer.getChannelData(0);
      const inR =
        ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : inL;
      this.leftChunks.push(new Float32Array(inL));
      this.rightChunks.push(new Float32Array(inR));
      this.totalFrames += inL.length;
    };

    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    mixGain.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.processorNode = processor;
    this.silentGain = silentGain;
    this.startedAt = performance.now();
    this.recording = true;

    return this.getStatus();
  }

  async stop(): Promise<AudioRecordingResult> {
    if (!this.recording) {
      throw new Error("Nenhuma gravação ativa no momento.");
    }
    this.recording = false;

    // Disconnect recording tap without disturbing engineSourceNode -> ctx.destination
    try {
      if (this.sourceNode && this.mixGain) {
        this.sourceNode.disconnect(this.mixGain);
      }
    } catch {
      // Ignore if already disconnected
    }
    try {
      this.micSource?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.mixGain?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.processorNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.silentGain?.disconnect();
    } catch {
      // ignore
    }
    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
    }

    this.sourceNode = null;
    this.micSource = null;
    this.micStream = null;
    this.mixGain = null;
    this.processorNode = null;
    this.silentGain = null;

    const blob = encodeStereoWav16(this.leftChunks, this.rightChunks, this.sampleRate);
    const durationSecs = this.totalFrames / this.sampleRate;
    const fileName = this.fileName || generateRecordingFilename();
    const micActive = this.micActive;
    const micName = this.micName;

    this.leftChunks = [];
    this.rightChunks = [];
    this.totalFrames = 0;
    this.fileName = null;

    if (this.lastDownloadUrl) {
      URL.revokeObjectURL(this.lastDownloadUrl);
    }
    const downloadUrl = URL.createObjectURL(blob);
    this.lastDownloadUrl = downloadUrl;

    // Auto-download immediately in Web mode as requested
    triggerBrowserDownload(downloadUrl, fileName);

    return {
      file_name: fileName,
      file_path: null,
      download_url: downloadUrl,
      duration_secs: durationSecs,
      sample_rate: this.sampleRate,
      mic_active: micActive,
      mic_name: micName,
      size_bytes: blob.size,
      mode: "audio",
      camera_active: false,
      camera_name: null,
    };
  }
}

function generateVideoFilename(ext: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `PiangoTech_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(
    d.getHours(),
  )}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.${ext}`;
}

export class WebVideoRecorder {
  private previewActive = false;
  private cameraStream: MediaStream | null = null;
  private cameraName: string | null = null;
  private selectedCameraId: string | null = null;
  private cameras: CameraDeviceInfo[] = [];
  private recording = false;
  private startedAt = 0;
  private sampleRate = 48000;
  private micActive = false;
  private micName: string | null = null;
  private fileName: string | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private micStream: MediaStream | null = null;
  private darkTimer: number | null = null;
  private darkStream: MediaStream | null = null;
  private sourceNode: AudioNode | null = null;
  private mixGain: GainNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private lastDownloadUrl: string | null = null;

  getCameraStream(): MediaStream | null {
    return this.cameraStream;
  }

  getPreviewStatus(): CameraPreviewStatus {
    return {
      active: this.previewActive || this.recording,
      camera_available: Boolean(this.cameraStream),
      camera_name: this.cameraName,
      selected_camera_id: this.selectedCameraId,
      cameras: this.cameras,
      preview_url: null,
      recording: this.recording,
      error: null,
    };
  }

  async listCameras(): Promise<CameraDeviceInfo[]> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.cameras = devices
        .filter((d) => d.kind === "videoinput")
        .map((d, i) => ({
          id: d.deviceId,
          name: d.label || `Câmera ${i + 1}`,
        }));
      return this.cameras;
    } catch {
      return [];
    }
  }

  async selectCamera(cameraId: string | null): Promise<CameraPreviewStatus> {
    if (this.recording) return this.getPreviewStatus();
    this.selectedCameraId = cameraId && cameraId.trim() ? cameraId : null;
    if (this.cameraStream) {
      for (const track of this.cameraStream.getTracks()) {
        track.stop();
      }
      this.cameraStream = null;
      this.cameraName = null;
    }
    return this.startPreview();
  }

  async startPreview(): Promise<CameraPreviewStatus> {
    this.previewActive = true;
    if (this.selectedCameraId === "none") {
      await this.listCameras();
      return this.getPreviewStatus();
    }
    if (!this.cameraStream && typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      try {
        const videoConstraint: MediaTrackConstraints = {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        };
        if (this.selectedCameraId) {
          videoConstraint.deviceId = { exact: this.selectedCameraId };
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: false,
        });
        this.cameraStream = stream;
        const track = stream.getVideoTracks()[0];
        this.cameraName = track?.label || "Câmera padrão";
      } catch {
        this.cameraStream = null;
        this.cameraName = null;
      }
    }
    await this.listCameras();
    return this.getPreviewStatus();
  }

  stopPreview(): CameraPreviewStatus {
    this.previewActive = false;
    if (!this.recording && this.cameraStream) {
      for (const track of this.cameraStream.getTracks()) {
        track.stop();
      }
      this.cameraStream = null;
      this.cameraName = null;
    }
    return this.getPreviewStatus();
  }

  async start(ctx: AudioContext, engineSourceNode: AudioNode): Promise<AudioRecordingStatus> {
    if (this.recording) {
      throw new Error("Gravação já está em andamento.");
    }
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    await this.startPreview();

    this.sampleRate = ctx.sampleRate || 48000;
    this.micActive = false;
    this.micName = null;
    this.chunks = [];
    this.sourceNode = engineSourceNode;

    const mixGain = ctx.createGain();
    mixGain.gain.value = 1.0;
    engineSourceNode.connect(mixGain);
    this.mixGain = mixGain;

    const dest = ctx.createMediaStreamDestination();
    mixGain.connect(dest);

    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        this.micStream = mic;
        this.micName = mic.getAudioTracks()[0]?.label || "Microfone padrão";
        this.micActive = true;
        const micSrc = ctx.createMediaStreamSource(mic);
        micSrc.connect(mixGain);
        this.micSource = micSrc;
      } catch {
        this.micActive = false;
        this.micName = null;
      }
    }

    let videoTrack: MediaStreamTrack | null = this.cameraStream?.getVideoTracks()[0] ?? null;
    if (!videoTrack && typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const g = canvas.getContext("2d");
      const drawBlack = () => {
        if (g) {
          g.fillStyle = "#000000";
          g.fillRect(0, 0, canvas.width, canvas.height);
        }
      };
      drawBlack();
      this.darkTimer = window.setInterval(drawBlack, 200);
      this.darkStream = canvas.captureStream(30);
      videoTrack = this.darkStream.getVideoTracks()[0] ?? null;
    }

    const combined = new MediaStream();
    if (videoTrack) combined.addTrack(videoTrack);
    for (const at of dest.stream.getAudioTracks()) {
      combined.addTrack(at);
    }

    const candidates = [
      { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" },
      { mime: "video/mp4", ext: "mp4" },
      { mime: "video/webm;codecs=vp9,opus", ext: "webm" },
      { mime: "video/webm", ext: "webm" },
    ];
    let chosen = { mime: "", ext: "mp4" };
    if (typeof MediaRecorder !== "undefined") {
      for (const c of candidates) {
        if (MediaRecorder.isTypeSupported(c.mime)) {
          chosen = c;
          break;
        }
      }
    }

    this.fileName = generateVideoFilename(chosen.ext);
    const recorder = new MediaRecorder(
      combined,
      chosen.mime
        ? { mimeType: chosen.mime, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 320_000 }
        : { videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 320_000 },
    );
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };
    recorder.start(250);
    this.mediaRecorder = recorder;
    this.startedAt = performance.now();
    this.recording = true;

    return {
      recording: true,
      elapsed_secs: 0,
      sample_rate: this.sampleRate,
      mic_active: this.micActive,
      mic_name: this.micName,
      file_name: this.fileName,
      mode: "video",
      camera_active: Boolean(this.cameraStream),
      camera_name: this.cameraName,
    };
  }

  async stop(): Promise<AudioRecordingResult> {
    if (!this.recording || !this.mediaRecorder) {
      throw new Error("Nenhuma gravação de vídeo ativa no momento.");
    }
    this.recording = false;
    const rec = this.mediaRecorder;
    await new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
      try {
        rec.stop();
      } catch {
        resolve();
      }
    });

    try {
      if (this.sourceNode && this.mixGain) this.sourceNode.disconnect(this.mixGain);
    } catch {
      // ignore
    }
    try {
      this.micSource?.disconnect();
      this.mixGain?.disconnect();
    } catch {
      // ignore
    }
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) t.stop();
    }
    if (this.darkTimer !== null) {
      window.clearInterval(this.darkTimer);
      this.darkTimer = null;
    }
    if (this.darkStream) {
      for (const t of this.darkStream.getTracks()) t.stop();
      this.darkStream = null;
    }
    this.micStream = null;
    this.sourceNode = null;
    this.mixGain = null;
    this.micSource = null;
    this.mediaRecorder = null;

    const blob = new Blob(this.chunks, { type: rec.mimeType || "video/mp4" });
    this.chunks = [];
    const durationSecs = (performance.now() - this.startedAt) / 1000;
    const fileName = this.fileName || generateVideoFilename("mp4");
    this.fileName = null;

    if (this.lastDownloadUrl) {
      URL.revokeObjectURL(this.lastDownloadUrl);
    }
    const downloadUrl = URL.createObjectURL(blob);
    this.lastDownloadUrl = downloadUrl;
    triggerBrowserDownload(downloadUrl, fileName);

    const cameraActive = Boolean(this.cameraStream);
    const cameraName = this.cameraName;
    if (!this.previewActive) {
      this.stopPreview();
    }

    return {
      file_name: fileName,
      file_path: null,
      download_url: downloadUrl,
      duration_secs: durationSecs,
      sample_rate: this.sampleRate,
      mic_active: this.micActive,
      mic_name: this.micName,
      size_bytes: blob.size,
      mode: "video",
      camera_active: cameraActive,
      camera_name: cameraName,
    };
  }
}
