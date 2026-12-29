use crate::audio::recorder::{
    generate_recording_filename_with_ext, AudioRecorder, AudioRecordingResult, AudioRecordingStatus,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex as StdMutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CameraDeviceInfo {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CameraPreviewStatus {
    pub active: bool,
    pub camera_available: bool,
    pub camera_name: Option<String>,
    pub selected_camera_id: Option<String>,
    pub cameras: Vec<CameraDeviceInfo>,
    pub preview_url: Option<String>,
    pub recording: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
struct DetectedCamera {
    input_format: String,
    input_device: String,
    display_name: String,
    preferred_size: Option<String>,
    preferred_v4l2_fmt: Option<String>,
}

struct FrameState {
    seq: u64,
    jpeg: Arc<Vec<u8>>,
}

struct FrameHub {
    state: StdMutex<FrameState>,
    cond: Condvar,
}

impl FrameHub {
    fn new() -> Self {
        Self {
            state: StdMutex::new(FrameState {
                seq: 0,
                jpeg: Arc::new(Vec::new()),
            }),
            cond: Condvar::new(),
        }
    }

    fn publish(&self, frame: Vec<u8>) {
        if let Ok(mut guard) = self.state.lock() {
            guard.seq = guard.seq.wrapping_add(1);
            guard.jpeg = Arc::new(frame);
            self.cond.notify_all();
        }
    }

    fn wait_next(&self, last_seq: u64, timeout: Duration) -> Option<(u64, Arc<Vec<u8>>)> {
        let mut guard = self.state.lock().ok()?;
        if guard.seq != last_seq && !guard.jpeg.is_empty() {
            return Some((guard.seq, Arc::clone(&guard.jpeg)));
        }
        let (g, _) = self.cond.wait_timeout(guard, timeout).ok()?;
        guard = g;
        if guard.seq != last_seq && !guard.jpeg.is_empty() {
            Some((guard.seq, Arc::clone(&guard.jpeg)))
        } else {
            None
        }
    }

    fn latest(&self) -> Option<(u64, Arc<Vec<u8>>)> {
        let guard = self.state.lock().ok()?;
        if !guard.jpeg.is_empty() {
            Some((guard.seq, Arc::clone(&guard.jpeg)))
        } else {
            None
        }
    }
}

struct FfmpegWorker {
    child: Child,
    stdin: Option<ChildStdin>,
    reader_stop: Arc<AtomicBool>,
    reader_handle: Option<JoinHandle<()>>,
}

impl FfmpegWorker {
    fn stop_gracefully(&mut self, wait_timeout: Duration) {
        self.reader_stop.store(true, Ordering::Release);
        if let Some(mut stdin) = self.stdin.take() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
        }
        let deadline = Instant::now() + wait_timeout;
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = self.child.kill();
                        let _ = self.child.wait();
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(30));
                }
                Err(_) => break,
            }
        }
        if let Some(handle) = self.reader_handle.take() {
            let _ = handle.join();
        }
    }

    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for FfmpegWorker {
    fn drop(&mut self) {
        self.stop_gracefully(Duration::from_millis(1200));
    }
}

struct ActiveVideoRecording {
    final_file_name: String,
    final_file_path: PathBuf,
    temp_video_path: PathBuf,
    temp_audio_path: PathBuf,
    ffmpeg_bin: PathBuf,
    camera_active: bool,
    camera_name: Option<String>,
    started_at: Instant,
    worker: FfmpegWorker,
}

struct VideoRecorderInner {
    preview_desired: bool,
    preview_worker: Option<FfmpegWorker>,
    recording: Option<ActiveVideoRecording>,
    camera_available: bool,
    camera_name: Option<String>,
    selected_camera_id: Option<String>,
    cameras: Vec<CameraDeviceInfo>,
    preview_port: Option<u16>,
    last_error: Option<String>,
}

pub struct VideoRecorder {
    frame_hub: Arc<FrameHub>,
    inner: Mutex<VideoRecorderInner>,
}

impl VideoRecorder {
    pub fn new() -> Self {
        Self {
            frame_hub: Arc::new(FrameHub::new()),
            inner: Mutex::new(VideoRecorderInner {
                preview_desired: false,
                preview_worker: None,
                recording: None,
                camera_available: false,
                camera_name: None,
                selected_camera_id: None,
                cameras: Vec::new(),
                preview_port: None,
                last_error: None,
            }),
        }
    }

    pub fn is_recording(&self) -> bool {
        self.inner.lock().recording.is_some()
    }

    fn ensure_preview_server(&self, inner: &mut VideoRecorderInner) -> Option<u16> {
        if let Some(port) = inner.preview_port {
            return Some(port);
        }
        let listener = TcpListener::bind("127.0.0.1:0").ok()?;
        let port = listener.local_addr().ok()?.port();
        let hub = Arc::clone(&self.frame_hub);
        std::thread::Builder::new()
            .name("piangotech-mjpeg-server".to_string())
            .spawn(move || {
                for stream in listener.incoming().flatten() {
                    let hub_clone = Arc::clone(&hub);
                    let _ = std::thread::Builder::new()
                        .name("piangotech-mjpeg-client".to_string())
                        .spawn(move || {
                            handle_mjpeg_client(stream, hub_clone);
                        });
                }
            })
            .ok()?;
        inner.preview_port = Some(port);
        Some(port)
    }

    fn preview_url_for(port: Option<u16>, camera_available: bool) -> Option<String> {
        if !camera_available {
            return None;
        }
        port.map(|p| format!("http://127.0.0.1:{p}/preview.mjpeg"))
    }

    pub fn preview_status(&self) -> CameraPreviewStatus {
        let mut inner = self.inner.lock();
        if let Some(worker) = inner.preview_worker.as_mut() {
            if !worker.is_alive() {
                inner.preview_worker = None;
                if inner.recording.is_none() {
                    inner.camera_available = false;
                }
            }
        }
        let recording = inner.recording.is_some();
        let camera_available = if let Some(rec) = inner.recording.as_ref() {
            rec.camera_active
        } else {
            inner.camera_available && inner.preview_worker.is_some()
        };
        let camera_name = if let Some(rec) = inner.recording.as_ref() {
            rec.camera_name.clone()
        } else {
            inner.camera_name.clone()
        };
        CameraPreviewStatus {
            active: inner.preview_desired || recording,
            camera_available,
            camera_name,
            selected_camera_id: inner.selected_camera_id.clone(),
            cameras: inner.cameras.clone(),
            preview_url: Self::preview_url_for(inner.preview_port, camera_available),
            recording,
            error: inner.last_error.clone(),
        }
    }

    pub fn list_cameras(&self) -> Vec<CameraDeviceInfo> {
        let Some(ffmpeg_bin) = find_ffmpeg_binary() else {
            return Vec::new();
        };
        let detected = detect_all_cameras(&ffmpeg_bin);
        let infos: Vec<CameraDeviceInfo> = detected
            .into_iter()
            .map(|c| CameraDeviceInfo {
                id: c.input_device,
                name: c.display_name,
            })
            .collect();
        self.inner.lock().cameras = infos.clone();
        infos
    }

    pub fn select_camera(&self, camera_id: Option<String>) -> CameraPreviewStatus {
        {
            let mut inner = self.inner.lock();
            if inner.recording.is_some() {
                return CameraPreviewStatus {
                    active: true,
                    camera_available: inner.camera_available,
                    camera_name: inner.camera_name.clone(),
                    selected_camera_id: inner.selected_camera_id.clone(),
                    cameras: inner.cameras.clone(),
                    preview_url: Self::preview_url_for(inner.preview_port, inner.camera_available),
                    recording: true,
                    error: None,
                };
            }
            inner.selected_camera_id = camera_id.filter(|s| !s.trim().is_empty());
            if let Some(mut worker) = inner.preview_worker.take() {
                worker.stop_gracefully(Duration::from_millis(1200));
                std::thread::sleep(Duration::from_millis(100));
            }
            inner.camera_available = false;
            inner.camera_name = None;
        }
        self.start_preview()
    }

    pub fn start_preview(&self) -> CameraPreviewStatus {
        let mut inner = self.inner.lock();
        inner.preview_desired = true;
        inner.last_error = None;

        // If already recording video, reuse its active preview feed seamlessly.
        if let Some((camera_active, camera_name)) = inner
            .recording
            .as_ref()
            .map(|rec| (rec.camera_active, rec.camera_name.clone()))
        {
            let port = self.ensure_preview_server(&mut inner);
            return CameraPreviewStatus {
                active: true,
                camera_available: camera_active,
                camera_name,
                selected_camera_id: inner.selected_camera_id.clone(),
                cameras: inner.cameras.clone(),
                preview_url: Self::preview_url_for(port, camera_active),
                recording: true,
                error: None,
            };
        }

        // If preview is already alive, keep it running.
        if let Some(worker) = inner.preview_worker.as_mut() {
            if worker.is_alive() && inner.camera_available {
                let port = self.ensure_preview_server(&mut inner);
                return CameraPreviewStatus {
                    active: true,
                    camera_available: true,
                    camera_name: inner.camera_name.clone(),
                    selected_camera_id: inner.selected_camera_id.clone(),
                    cameras: inner.cameras.clone(),
                    preview_url: Self::preview_url_for(port, true),
                    recording: false,
                    error: None,
                };
            }
        }
        inner.preview_worker = None;

        let Some(ffmpeg_bin) = find_ffmpeg_binary() else {
            inner.camera_available = false;
            inner.camera_name = None;
            inner.cameras.clear();
            inner.last_error = Some(ffmpeg_missing_message());
            return CameraPreviewStatus {
                active: true,
                camera_available: false,
                camera_name: None,
                selected_camera_id: inner.selected_camera_id.clone(),
                cameras: Vec::new(),
                preview_url: None,
                recording: false,
                error: inner.last_error.clone(),
            };
        };

        let port = self.ensure_preview_server(&mut inner);
        let all_cams = detect_all_cameras(&ffmpeg_bin);
        inner.cameras = all_cams
            .iter()
            .map(|c| CameraDeviceInfo {
                id: c.input_device.clone(),
                name: c.display_name.clone(),
            })
            .collect();

        if inner.selected_camera_id.as_deref() == Some("none") {
            inner.camera_available = false;
            inner.camera_name = None;
            return CameraPreviewStatus {
                active: true,
                camera_available: false,
                camera_name: None,
                selected_camera_id: inner.selected_camera_id.clone(),
                cameras: inner.cameras.clone(),
                preview_url: None,
                recording: false,
                error: None,
            };
        }

        let selected_cam = pick_camera(&all_cams, inner.selected_camera_id.as_deref());
        let Some(cam) = selected_cam else {
            inner.camera_available = false;
            inner.camera_name = None;
            return CameraPreviewStatus {
                active: true,
                camera_available: false,
                camera_name: None,
                selected_camera_id: inner.selected_camera_id.clone(),
                cameras: inner.cameras.clone(),
                preview_url: None,
                recording: false,
                error: None,
            };
        };

        match spawn_preview_only_ffmpeg(&ffmpeg_bin, &cam, Arc::clone(&self.frame_hub)) {
            Ok((worker, first_frame_rx)) => {
                // Wait briefly for first JPEG frame to confirm the camera actually streams
                let got_frame = first_frame_rx
                    .recv_timeout(Duration::from_millis(2500))
                    .is_ok();
                if got_frame {
                    inner.camera_available = true;
                    inner.camera_name = Some(cam.display_name.clone());
                    inner.preview_worker = Some(worker);
                    CameraPreviewStatus {
                        active: true,
                        camera_available: true,
                        camera_name: Some(cam.display_name),
                        selected_camera_id: inner.selected_camera_id.clone(),
                        cameras: inner.cameras.clone(),
                        preview_url: Self::preview_url_for(port, true),
                        recording: false,
                        error: None,
                    }
                } else {
                    drop(worker);
                    inner.camera_available = false;
                    inner.camera_name = None;
                    CameraPreviewStatus {
                        active: true,
                        camera_available: false,
                        camera_name: None,
                        selected_camera_id: inner.selected_camera_id.clone(),
                        cameras: inner.cameras.clone(),
                        preview_url: None,
                        recording: false,
                        error: None,
                    }
                }
            }
            Err(_) => {
                inner.camera_available = false;
                inner.camera_name = None;
                CameraPreviewStatus {
                    active: true,
                    camera_available: false,
                    camera_name: None,
                    selected_camera_id: inner.selected_camera_id.clone(),
                    cameras: inner.cameras.clone(),
                    preview_url: None,
                    recording: false,
                    error: None,
                }
            }
        }
    }

    pub fn stop_preview(&self) -> CameraPreviewStatus {
        let mut inner = self.inner.lock();
        inner.preview_desired = false;
        if inner.recording.is_none() {
            if let Some(mut worker) = inner.preview_worker.take() {
                worker.stop_gracefully(Duration::from_millis(1200));
            }
            inner.camera_available = false;
            inner.camera_name = None;
        }
        CameraPreviewStatus {
            active: inner.recording.is_some(),
            camera_available: inner.camera_available,
            camera_name: inner.camera_name.clone(),
            selected_camera_id: inner.selected_camera_id.clone(),
            cameras: inner.cameras.clone(),
            preview_url: Self::preview_url_for(inner.preview_port, inner.camera_available),
            recording: inner.recording.is_some(),
            error: None,
        }
    }

    pub fn recording_status(&self, audio_recorder: &AudioRecorder) -> AudioRecordingStatus {
        let inner = self.inner.lock();
        if let Some(rec) = inner.recording.as_ref() {
            let audio_st = audio_recorder.status();
            AudioRecordingStatus {
                recording: true,
                elapsed_secs: if audio_st.recording && audio_st.elapsed_secs > 0.0 {
                    audio_st.elapsed_secs
                } else {
                    rec.started_at.elapsed().as_secs_f64()
                },
                sample_rate: audio_st.sample_rate,
                mic_active: audio_st.mic_active,
                mic_name: audio_st.mic_name,
                file_name: Some(rec.final_file_name.clone()),
                mode: "video".to_string(),
                camera_active: rec.camera_active,
                camera_name: rec.camera_name.clone(),
            }
        } else {
            audio_recorder.status()
        }
    }

    pub fn start_recording(
        &self,
        output_dir: PathBuf,
        audio_recorder: &AudioRecorder,
        engine_sample_rate: u32,
    ) -> Result<AudioRecordingStatus, String> {
        let mut inner = self.inner.lock();
        if inner.recording.is_some() || audio_recorder.is_recording() {
            return Err("Gravação já está em andamento.".to_string());
        }

        let ffmpeg_bin = find_ffmpeg_binary().ok_or_else(ffmpeg_missing_message)?;
        std::fs::create_dir_all(&output_dir)
            .map_err(|e| format!("Não foi possível preparar pasta de destino: {e}"))?;

        // Release standalone preview process so the single recording FFmpeg owns the camera cleanly.
        if let Some(mut preview_worker) = inner.preview_worker.take() {
            preview_worker.stop_gracefully(Duration::from_millis(1500));
            // Give V4L2 / DirectShow a brief moment to release device handle.
            std::thread::sleep(Duration::from_millis(120));
        }

        let _ = self.ensure_preview_server(&mut inner);

        let final_file_name = generate_recording_filename_with_ext("mp4");
        let final_file_path = output_dir.join(&final_file_name);
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let temp_dir = std::env::temp_dir();
        let temp_video_path = temp_dir.join(format!("piangotech_vid_{stamp}.mkv"));
        let temp_audio_path = temp_dir.join(format!("piangotech_aud_{stamp}.wav"));

        let all_cams = detect_all_cameras(&ffmpeg_bin);
        inner.cameras = all_cams
            .iter()
            .map(|c| CameraDeviceInfo {
                id: c.input_device.clone(),
                name: c.display_name.clone(),
            })
            .collect();
        let detected_cam = if inner.selected_camera_id.as_deref() == Some("none") {
            None
        } else {
            pick_camera(&all_cams, inner.selected_camera_id.as_deref())
        };
        let (worker, camera_active, camera_name) = if let Some(cam) = detected_cam {
            match spawn_camera_record_ffmpeg(
                &ffmpeg_bin,
                &cam,
                &temp_video_path,
                Arc::clone(&self.frame_hub),
            ) {
                Ok((mut worker, first_frame_rx)) => {
                    let got_frame = first_frame_rx
                        .recv_timeout(Duration::from_millis(2500))
                        .is_ok();
                    if got_frame && worker.is_alive() {
                        (worker, true, Some(cam.display_name))
                    } else {
                        worker.stop_gracefully(Duration::from_millis(1000));
                        let _ = std::fs::remove_file(&temp_video_path);
                        let dark_worker = spawn_dark_screen_record_ffmpeg(&ffmpeg_bin, &temp_video_path)?;
                        (dark_worker, false, None)
                    }
                }
                Err(_) => {
                    let dark_worker = spawn_dark_screen_record_ffmpeg(&ffmpeg_bin, &temp_video_path)?;
                    (dark_worker, false, None)
                }
            }
        } else {
            let dark_worker = spawn_dark_screen_record_ffmpeg(&ffmpeg_bin, &temp_video_path)?;
            (dark_worker, false, None)
        };

        // Start audio recording (engine loopback + default mic) right as video begins.
        let audio_status = match audio_recorder.start_to_path(temp_audio_path.clone(), engine_sample_rate) {
            Ok(st) => st,
            Err(err) => {
                drop(worker);
                let _ = std::fs::remove_file(&temp_video_path);
                let _ = std::fs::remove_file(&temp_audio_path);
                return Err(err);
            }
        };

        inner.camera_available = camera_active;
        inner.camera_name = camera_name.clone();
        inner.recording = Some(ActiveVideoRecording {
            final_file_name: final_file_name.clone(),
            final_file_path,
            temp_video_path,
            temp_audio_path,
            ffmpeg_bin,
            camera_active,
            camera_name: camera_name.clone(),
            started_at: Instant::now(),
            worker,
        });

        Ok(AudioRecordingStatus {
            recording: true,
            elapsed_secs: 0.0,
            sample_rate: audio_status.sample_rate,
            mic_active: audio_status.mic_active,
            mic_name: audio_status.mic_name,
            file_name: Some(final_file_name),
            mode: "video".to_string(),
            camera_active,
            camera_name,
        })
    }

    pub fn stop_recording(
        &self,
        audio_recorder: &AudioRecorder,
    ) -> Result<AudioRecordingResult, String> {
        let mut active = {
            let mut inner = self.inner.lock();
            inner
                .recording
                .take()
                .ok_or_else(|| "Nenhuma gravação de vídeo ativa no momento.".to_string())?
        };

        // Stop audio first so WAV is flushed cleanly, then finalize video stream.
        let audio_res = audio_recorder.stop();
        active.worker.stop_gracefully(Duration::from_secs(6));

        let audio_info = match audio_res {
            Ok(info) => info,
            Err(err) => {
                let _ = std::fs::remove_file(&active.temp_video_path);
                let _ = std::fs::remove_file(&active.temp_audio_path);
                return Err(err);
            }
        };

        let mux_res = mux_video_and_audio_to_mp4(
            &active.ffmpeg_bin,
            &active.temp_video_path,
            &active.temp_audio_path,
            &active.final_file_path,
        );

        let _ = std::fs::remove_file(&active.temp_video_path);
        let _ = std::fs::remove_file(&active.temp_audio_path);

        mux_res?;

        let size_bytes = std::fs::metadata(&active.final_file_path)
            .map(|m| m.len())
            .unwrap_or(0);

        // If preview is still desired, restart lightweight preview after camera release.
        let should_restart_preview = self.inner.lock().preview_desired;
        if should_restart_preview {
            std::thread::sleep(Duration::from_millis(120));
            let _ = self.start_preview();
        }

        Ok(AudioRecordingResult {
            file_name: active.final_file_name,
            file_path: active.final_file_path.to_string_lossy().to_string(),
            duration_secs: audio_info.duration_secs.max(active.started_at.elapsed().as_secs_f64().min(audio_info.duration_secs + 0.5)),
            sample_rate: audio_info.sample_rate,
            mic_active: audio_info.mic_active,
            mic_name: audio_info.mic_name,
            size_bytes,
            mode: "video".to_string(),
            camera_active: active.camera_active,
            camera_name: active.camera_name,
        })
    }
}

#[allow(unused_mut)]
fn new_ffmpeg_command(bin: &Path) -> Command {
    let mut cmd = Command::new(bin);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn ffmpeg_missing_message() -> String {
    #[cfg(target_os = "windows")]
    {
        "FFmpeg não encontrado para gravar vídeo MP4. Instale com 'winget install Gyan.FFmpeg' ou coloque ffmpeg.exe na pasta do aplicativo.".to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        "FFmpeg não encontrado para gravar vídeo MP4. Instale o pacote 'ffmpeg' no sistema (ex.: sudo apt install ffmpeg).".to_string()
    }
}

pub fn find_ffmpeg_binary() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    let exe_name = "ffmpeg.exe";
    #[cfg(not(target_os = "windows"))]
    let exe_name = "ffmpeg";

    candidates.push(PathBuf::from(exe_name));

    if let Ok(cur_exe) = std::env::current_exe() {
        if let Some(dir) = cur_exe.parent() {
            candidates.push(dir.join(exe_name));
            candidates.push(dir.join("bin").join(exe_name));
        }
    }

    #[cfg(target_os = "windows")]
    {
        candidates.push(PathBuf::from(r"C:\ffmpeg\bin\ffmpeg.exe"));
        candidates.push(PathBuf::from(r"C:\Program Files\ffmpeg\bin\ffmpeg.exe"));
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local_app)
                    .join("Microsoft")
                    .join("WinGet")
                    .join("Links")
                    .join("ffmpeg.exe"),
            );
        }
    }

    for candidate in candidates {
        let ok = new_ffmpeg_command(&candidate)
            .arg("-version")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            return Some(candidate);
        }
    }
    None
}

fn pick_camera(cams: &[DetectedCamera], selected_id: Option<&str>) -> Option<DetectedCamera> {
    if let Some(id) = selected_id {
        if let Some(found) = cams.iter().find(|c| c.input_device == id) {
            return Some(found.clone());
        }
    }
    cams.first().cloned()
}

#[cfg(target_os = "linux")]
fn detect_all_cameras(ffmpeg_bin: &Path) -> Vec<DetectedCamera> {
    let mut indices: Vec<u32> = Vec::new();
    if let Ok(entries) = std::fs::read_dir("/dev") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(rest) = name.strip_prefix("video") {
                if let Ok(idx) = rest.parse::<u32>() {
                    indices.push(idx);
                }
            }
        }
    }
    indices.sort_unstable();

    let mut found = Vec::new();
    for idx in indices {
        let dev_path = format!("/dev/video{idx}");
        let output = match new_ffmpeg_command(ffmpeg_bin)
            .args(["-hide_banner", "-f", "v4l2", "-list_formats", "all", "-i", &dev_path])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output()
        {
            Ok(out) => out,
            Err(_) => continue,
        };
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.contains("Not a video capture device")
            || stderr.contains("No such device")
            || stderr.contains("Permission denied")
            || stderr.contains("Device or resource busy")
        {
            continue;
        }
        // Note: ffmpeg -list_formats always prints "Error opening input file ..." after listing formats!
        // Valid capture devices output at least one "Compressed:" or "Raw" line.
        if !stderr.contains("Compressed:") && !stderr.contains("Raw") {
            continue;
        }

        let sys_name = std::fs::read_to_string(format!("/sys/class/video4linux/video{idx}/name"))
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| dev_path.clone());

        let (preferred_v4l2_fmt, preferred_size) = parse_best_v4l2_mode(&stderr);
        found.push(DetectedCamera {
            input_format: "v4l2".to_string(),
            input_device: dev_path,
            display_name: sys_name,
            preferred_size,
            preferred_v4l2_fmt,
        });
    }
    found
}

#[cfg(target_os = "linux")]
fn parse_best_v4l2_mode(stderr: &str) -> (Option<String>, Option<String>) {
    // Prefer MJPEG for high resolutions (720p/1080p @ 30fps on USB cams);
    // for virtual cameras (e.g. Iriun v4l2loopback) that don't advertise MJPEG sizes,
    // leave None so V4L2 uses the device's native active resolution automatically.
    let mut best_mjpeg: Option<(u32, u32)> = None;
    let mut best_raw: Option<(u32, u32)> = None;

    for line in stderr.lines() {
        let is_mjpeg = line.contains("mjpeg") || line.contains("Motion-JPEG");
        let is_raw = line.contains("Raw");
        if !is_mjpeg && !is_raw {
            continue;
        }
        for token in line.split_whitespace() {
            let clean = token.trim_matches(|c: char| !c.is_ascii_digit() && c != 'x');
            if let Some((w_str, h_str)) = clean.split_once('x') {
                if let (Ok(w), Ok(h)) = (w_str.parse::<u32>(), h_str.parse::<u32>()) {
                    if w >= 320 && h >= 240 && w <= 1920 && h <= 1080 {
                        let target = if is_mjpeg { &mut best_mjpeg } else { &mut best_raw };
                        let better = match *target {
                            Some((bw, bh)) => w * h > bw * bh,
                            None => true,
                        };
                        if better {
                            *target = Some((w, h));
                        }
                    }
                }
            }
        }
    }

    if let Some((w, h)) = best_mjpeg {
        return (Some("mjpeg".to_string()), Some(format!("{w}x{h}")));
    }
    if let Some((w, h)) = best_raw {
        return (None, Some(format!("{w}x{h}")));
    }
    (None, None)
}

#[cfg(target_os = "windows")]
fn detect_all_cameras(ffmpeg_bin: &Path) -> Vec<DetectedCamera> {
    let Ok(output) = new_ffmpeg_command(ffmpeg_bin)
        .args(["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
    else {
        return Vec::new();
    };
    let stderr = String::from_utf8_lossy(&output.stderr);
    let mut in_video_section = false;
    let mut found = Vec::new();

    for line in stderr.lines() {
        if line.contains("DirectShow video devices") {
            in_video_section = true;
            continue;
        }
        if line.contains("DirectShow audio devices") {
            in_video_section = false;
            continue;
        }
        if line.contains("Alternative name") {
            continue;
        }

        let is_modern_video = line.contains("(video)");
        if is_modern_video || in_video_section {
            if let Some(first_q) = line.find('"') {
                let rest = &line[first_q + 1..];
                if let Some(end_q) = rest.find('"') {
                    let name = rest[..end_q].trim().to_string();
                    if !name.is_empty() && !found.iter().any(|c: &DetectedCamera| c.display_name == name) {
                        found.push(DetectedCamera {
                            input_format: "dshow".to_string(),
                            input_device: format!("video={name}"),
                            display_name: name,
                            preferred_size: None,
                            preferred_v4l2_fmt: None,
                        });
                    }
                }
            }
        }
    }
    found
}

#[cfg(target_os = "macos")]
fn detect_all_cameras(_ffmpeg_bin: &Path) -> Vec<DetectedCamera> {
    vec![DetectedCamera {
        input_format: "avfoundation".to_string(),
        input_device: "0".to_string(),
        display_name: "Câmera padrão".to_string(),
        preferred_size: None,
        preferred_v4l2_fmt: None,
    }]
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
fn detect_all_cameras(_ffmpeg_bin: &Path) -> Vec<DetectedCamera> {
    Vec::new()
}

fn push_camera_input_args(cmd: &mut Command, cam: &DetectedCamera) {
    cmd.args(["-f", &cam.input_format]);
    if cam.input_format == "dshow" {
        cmd.args(["-rtbufsize", "256M"]);
    }
    if let Some(fmt) = &cam.preferred_v4l2_fmt {
        cmd.args(["-input_format", fmt]);
    }
    if let Some(size) = &cam.preferred_size {
        cmd.args(["-video_size", size]);
    }
    cmd.args(["-i", &cam.input_device]);
}

fn spawn_preview_only_ffmpeg(
    ffmpeg_bin: &Path,
    cam: &DetectedCamera,
    frame_hub: Arc<FrameHub>,
) -> Result<(FfmpegWorker, mpsc::Receiver<()>), String> {
    let mut cmd = new_ffmpeg_command(ffmpeg_bin);
    cmd.args(["-hide_banner", "-loglevel", "error"]);
    push_camera_input_args(&mut cmd, cam);
    cmd.args([
        "-an",
        "-vf",
        "scale=640:-2",
        "-r",
        "24",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "5",
        "pipe:1",
    ]);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Falha ao iniciar preview da câmera: {e}"))?;
    let stdin = child.stdin.take();
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Falha ao capturar stdout do preview.".to_string())?;

    let reader_stop = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&reader_stop);
    let (first_tx, first_rx) = mpsc::channel();
    let reader_handle = std::thread::Builder::new()
        .name("piangotech-cam-preview-reader".to_string())
        .spawn(move || {
            pump_mjpeg_stdout(stdout, frame_hub, stop_clone, Some(first_tx));
        })
        .ok();

    Ok((
        FfmpegWorker {
            child,
            stdin,
            reader_stop,
            reader_handle,
        },
        first_rx,
    ))
}

fn spawn_camera_record_ffmpeg(
    ffmpeg_bin: &Path,
    cam: &DetectedCamera,
    temp_video_path: &Path,
    frame_hub: Arc<FrameHub>,
) -> Result<(FfmpegWorker, mpsc::Receiver<()>), String> {
    let mut cmd = new_ffmpeg_command(ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error"]);
    push_camera_input_args(&mut cmd, cam);
    // Output 1: high-quality H.264 Matroska intermediate (native camera resolution, CRF 16)
    cmd.args([
        "-map",
        "0:v:0",
        "-an",
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "16",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "matroska",
    ]);
    cmd.arg(temp_video_path);

    // Output 2: live MJPEG preview to stdout (non-interfering)
    cmd.args([
        "-map",
        "0:v:0",
        "-an",
        "-vf",
        "scale=640:-2",
        "-r",
        "24",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "6",
        "pipe:1",
    ]);

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Falha ao iniciar gravação de vídeo da câmera: {e}"))?;
    let stdin = child.stdin.take();
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Falha ao abrir pipe de preview da gravação.".to_string())?;

    let reader_stop = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&reader_stop);
    let (first_tx, first_rx) = mpsc::channel();
    let reader_handle = std::thread::Builder::new()
        .name("piangotech-cam-rec-reader".to_string())
        .spawn(move || {
            pump_mjpeg_stdout(stdout, frame_hub, stop_clone, Some(first_tx));
        })
        .ok();

    Ok((
        FfmpegWorker {
            child,
            stdin,
            reader_stop,
            reader_handle,
        },
        first_rx,
    ))
}

fn spawn_dark_screen_record_ffmpeg(
    ffmpeg_bin: &Path,
    temp_video_path: &Path,
) -> Result<FfmpegWorker, String> {
    let mut cmd = new_ffmpeg_command(ffmpeg_bin);
    cmd.args([
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-re",
        "-i",
        "color=c=black:s=1280x720:r=30",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "matroska",
    ]);
    cmd.arg(temp_video_path);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Falha ao iniciar gravação de tela escura: {e}"))?;
    let stdin = child.stdin.take();
    Ok(FfmpegWorker {
        child,
        stdin,
        reader_stop: Arc::new(AtomicBool::new(false)),
        reader_handle: None,
    })
}

fn mux_video_and_audio_to_mp4(
    ffmpeg_bin: &Path,
    temp_video_path: &Path,
    temp_audio_path: &Path,
    final_mp4_path: &Path,
) -> Result<(), String> {
    let output = new_ffmpeg_command(ffmpeg_bin)
        .args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(temp_video_path)
        .arg("-i")
        .arg(temp_audio_path)
        .args([
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "320k",
            "-shortest",
            "-movflags",
            "+faststart",
        ])
        .arg(final_mp4_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Falha ao executar FFmpeg para finalizar MP4: {e}"))?;

    if !output.status.success() {
        let err_txt = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err_txt.is_empty() {
            "FFmpeg falhou ao finalizar o arquivo MP4.".to_string()
        } else {
            format!("Falha ao finalizar MP4: {err_txt}")
        });
    }
    Ok(())
}

fn pump_mjpeg_stdout(
    mut stdout: impl Read,
    frame_hub: Arc<FrameHub>,
    stop: Arc<AtomicBool>,
    mut first_frame_tx: Option<mpsc::Sender<()>>,
) {
    let mut read_buf = [0u8; 16384];
    let mut accum: Vec<u8> = Vec::with_capacity(131072);

    while !stop.load(Ordering::Acquire) {
        let n = match stdout.read(&mut read_buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => break,
        };
        accum.extend_from_slice(&read_buf[..n]);

        loop {
            let Some(soi) = find_marker(&accum, 0xFF, 0xD8, 0) else {
                if accum.len() > 2 {
                    let keep = accum[accum.len() - 1];
                    accum.clear();
                    accum.push(keep);
                }
                break;
            };
            if soi > 0 {
                accum.drain(0..soi);
            }
            let Some(eoi) = find_marker(&accum, 0xFF, 0xD9, 2) else {
                if accum.len() > 2 * 1024 * 1024 {
                    accum.clear();
                }
                break;
            };
            let frame_end = eoi + 2;
            let frame = accum[..frame_end].to_vec();
            accum.drain(0..frame_end);

            frame_hub.publish(frame);
            if let Some(tx) = first_frame_tx.take() {
                let _ = tx.send(());
            }
        }
    }
}

#[inline]
fn find_marker(buf: &[u8], b0: u8, b1: u8, start: usize) -> Option<usize> {
    if buf.len() < start + 2 {
        return None;
    }
    for i in start..(buf.len() - 1) {
        if buf[i] == b0 && buf[i + 1] == b1 {
            return Some(i);
        }
    }
    None
}

fn handle_mjpeg_client(mut stream: TcpStream, hub: Arc<FrameHub>) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

    let mut req_buf = [0u8; 1024];
    let _ = stream.read(&mut req_buf);

    let header = concat!(
        "HTTP/1.1 200 OK\r\n",
        "Content-Type: multipart/x-mixed-replace; boundary=frame\r\n",
        "Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n",
        "Pragma: no-cache\r\n",
        "Access-Control-Allow-Origin: *\r\n",
        "Connection: close\r\n\r\n"
    );
    if stream.write_all(header.as_bytes()).is_err() {
        return;
    }

    let mut last_seq = 0u64;
    if let Some((seq, jpeg)) = hub.latest() {
        last_seq = seq;
        if write_mjpeg_part(&mut stream, &jpeg).is_err() {
            return;
        }
    }

    let mut idle_ticks = 0u32;
    loop {
        if let Some((seq, jpeg)) = hub.wait_next(last_seq, Duration::from_millis(600)) {
            idle_ticks = 0;
            last_seq = seq;
            if write_mjpeg_part(&mut stream, &jpeg).is_err() {
                break;
            }
        } else {
            idle_ticks += 1;
            if idle_ticks > 100 {
                break;
            }
        }
    }
}

fn write_mjpeg_part(stream: &mut TcpStream, jpeg: &[u8]) -> std::io::Result<()> {
    let part_hdr = format!(
        "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n",
        jpeg.len()
    );
    stream.write_all(part_hdr.as_bytes())?;
    stream.write_all(jpeg)?;
    stream.write_all(b"\r\n")?;
    stream.flush()
}
