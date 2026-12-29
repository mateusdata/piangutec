use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::SampleFormat;
use hound::{SampleFormat as WavSampleFormat, WavSpec, WavWriter};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const LOOPBACK_RING_CAPACITY: usize = 1 << 18; // 262,144 f32 (~2.73s stereo @ 48kHz)
const MIC_RING_CAPACITY: usize = 1 << 17; // 131,072 f32 (~2.73s mono @ 48kHz)

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioRecordingStatus {
    pub recording: bool,
    pub elapsed_secs: f64,
    pub sample_rate: u32,
    pub mic_active: bool,
    pub mic_name: Option<String>,
    pub file_name: Option<String>,
    pub mode: String,
    pub camera_active: bool,
    pub camera_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioRecordingResult {
    pub file_name: String,
    pub file_path: String,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub mic_active: bool,
    pub mic_name: Option<String>,
    pub size_bytes: u64,
    pub mode: String,
    pub camera_active: bool,
    pub camera_name: Option<String>,
}

/// Lock-free single-producer single-consumer ring buffer for f32 audio samples.
/// Safe to write from the real-time audio callback without blocking or allocating.
pub struct FloatRingBuffer {
    buf: Box<[AtomicU32]>,
    mask: usize,
    head: AtomicUsize,
    tail: AtomicUsize,
}

impl FloatRingBuffer {
    pub fn new(power_of_two_capacity: usize) -> Self {
        assert!(power_of_two_capacity.is_power_of_two());
        let mut vec = Vec::with_capacity(power_of_two_capacity);
        for _ in 0..power_of_two_capacity {
            vec.push(AtomicU32::new(0));
        }
        Self {
            buf: vec.into_boxed_slice(),
            mask: power_of_two_capacity - 1,
            head: AtomicUsize::new(0),
            tail: AtomicUsize::new(0),
        }
    }

    #[inline]
    pub fn len(&self) -> usize {
        let tail = self.tail.load(Ordering::Acquire);
        let head = self.head.load(Ordering::Acquire);
        tail.wrapping_sub(head)
    }

    pub fn clear(&self) {
        let tail = self.tail.load(Ordering::Acquire);
        self.head.store(tail, Ordering::Release);
    }

    #[inline]
    pub fn push_sample(&self, sample: f32) -> bool {
        let tail = self.tail.load(Ordering::Relaxed);
        let head = self.head.load(Ordering::Acquire);
        if tail.wrapping_sub(head) >= self.buf.len() {
            return false;
        }
        self.buf[tail & self.mask].store(sample.to_bits(), Ordering::Relaxed);
        self.tail.store(tail.wrapping_add(1), Ordering::Release);
        true
    }

    #[inline]
    pub fn push_stereo(&self, l: f32, r: f32) -> bool {
        let tail = self.tail.load(Ordering::Relaxed);
        let head = self.head.load(Ordering::Acquire);
        if tail.wrapping_sub(head) + 2 > self.buf.len() {
            return false;
        }
        self.buf[tail & self.mask].store(l.to_bits(), Ordering::Relaxed);
        self.buf[tail.wrapping_add(1) & self.mask].store(r.to_bits(), Ordering::Relaxed);
        self.tail.store(tail.wrapping_add(2), Ordering::Release);
        true
    }

    #[inline]
    pub fn pop_sample(&self) -> Option<f32> {
        let head = self.head.load(Ordering::Relaxed);
        let tail = self.tail.load(Ordering::Acquire);
        if head == tail {
            return None;
        }
        let bits = self.buf[head & self.mask].load(Ordering::Relaxed);
        self.head.store(head.wrapping_add(1), Ordering::Release);
        Some(f32::from_bits(bits))
    }

    #[inline]
    pub fn pop_stereo(&self) -> Option<(f32, f32)> {
        let head = self.head.load(Ordering::Relaxed);
        let tail = self.tail.load(Ordering::Acquire);
        if tail.wrapping_sub(head) < 2 {
            return None;
        }
        let l = f32::from_bits(self.buf[head & self.mask].load(Ordering::Relaxed));
        let r = f32::from_bits(self.buf[head.wrapping_add(1) & self.mask].load(Ordering::Relaxed));
        self.head.store(head.wrapping_add(2), Ordering::Release);
        Some((l, r))
    }
}

#[inline]
fn soft_limit(x: f32) -> f32 {
    if x.abs() <= 0.95 {
        x
    } else {
        x.signum() * (0.95 + 0.05 * ((x.abs() - 0.95) / 0.05).tanh())
    }
}

#[inline]
fn float_to_i16(x: f32) -> i16 {
    let clamped = soft_limit(x).clamp(-1.0, 1.0);
    (clamped * 32767.0).round() as i16
}

struct ActiveRecordingSession {
    file_name: String,
    file_path: PathBuf,
    sample_rate: u32,
    mic_active: bool,
    mic_name: Option<String>,
    started_at: Instant,
    frames_written: Arc<AtomicU64>,
    writer_stop: Arc<AtomicBool>,
    writer_handle: Option<JoinHandle<Result<u64, String>>>,
    mic_stop_tx: Option<mpsc::Sender<()>>,
    mic_handle: Option<JoinHandle<()>>,
}

pub struct AudioRecorder {
    recording_active: AtomicBool,
    loopback_ring: Arc<FloatRingBuffer>,
    mic_ring: Arc<FloatRingBuffer>,
    session: Mutex<Option<ActiveRecordingSession>>,
}

impl AudioRecorder {
    pub fn new() -> Self {
        Self {
            recording_active: AtomicBool::new(false),
            loopback_ring: Arc::new(FloatRingBuffer::new(LOOPBACK_RING_CAPACITY)),
            mic_ring: Arc::new(FloatRingBuffer::new(MIC_RING_CAPACITY)),
            session: Mutex::new(None),
        }
    }

    #[inline]
    pub fn is_recording(&self) -> bool {
        self.recording_active.load(Ordering::Relaxed)
    }

    #[inline]
    pub fn push_loopback_stereo(&self, l: f32, r: f32) {
        let _ = self.loopback_ring.push_stereo(l, r);
    }

    pub fn status(&self) -> AudioRecordingStatus {
        let guard = self.session.lock();
        if let Some(sess) = guard.as_ref() {
            let frames = sess.frames_written.load(Ordering::Relaxed);
            let elapsed_secs = if frames > 0 && sess.sample_rate > 0 {
                frames as f64 / sess.sample_rate as f64
            } else {
                sess.started_at.elapsed().as_secs_f64()
            };
            AudioRecordingStatus {
                recording: true,
                elapsed_secs,
                sample_rate: sess.sample_rate,
                mic_active: sess.mic_active,
                mic_name: sess.mic_name.clone(),
                file_name: Some(sess.file_name.clone()),
                mode: "audio".to_string(),
                camera_active: false,
                camera_name: None,
            }
        } else {
            AudioRecordingStatus {
                recording: false,
                elapsed_secs: 0.0,
                sample_rate: 48000,
                mic_active: false,
                mic_name: None,
                file_name: None,
                mode: "audio".to_string(),
                camera_active: false,
                camera_name: None,
            }
        }
    }

    pub fn start(
        &self,
        output_dir: PathBuf,
        engine_sample_rate: u32,
    ) -> Result<AudioRecordingStatus, String> {
        std::fs::create_dir_all(&output_dir)
            .map_err(|e| format!("Não foi possível preparar pasta de destino: {e}"))?;
        let file_name = generate_recording_filename_with_ext("wav");
        let file_path = output_dir.join(&file_name);
        self.start_to_path(file_path, engine_sample_rate)
    }

    pub fn start_to_path(
        &self,
        file_path: PathBuf,
        engine_sample_rate: u32,
    ) -> Result<AudioRecordingStatus, String> {
        let mut guard = self.session.lock();
        if guard.is_some() {
            return Err("Gravação já está em andamento.".to_string());
        }

        let sample_rate = engine_sample_rate.max(8000);
        if let Some(parent) = file_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Não foi possível preparar pasta de destino: {e}"))?;
        }

        let file_name = file_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| generate_recording_filename_with_ext("wav"));

        let spec = WavSpec {
            channels: 2,
            sample_rate,
            bits_per_sample: 16,
            sample_format: WavSampleFormat::Int,
        };
        let file = File::create(&file_path)
            .map_err(|e| format!("Não foi possível criar arquivo de gravação: {e}"))?;
        let wav_writer = WavWriter::new(BufWriter::new(file), spec)
            .map_err(|e| format!("Falha ao inicializar gravador WAV: {e}"))?;

        self.loopback_ring.clear();
        self.mic_ring.clear();

        // Start default system microphone capture on a dedicated thread so cpal::Stream stays thread-local.
        let (mic_init_tx, mic_init_rx) = mpsc::channel::<Result<(u32, String), String>>();
        let (mic_stop_tx, mic_stop_rx) = mpsc::channel::<()>();
        let mic_ring_for_thread = Arc::clone(&self.mic_ring);
        let mic_handle = std::thread::Builder::new()
            .name("piangutec-mic-capture".to_string())
            .spawn(move || {
                run_default_mic_capture(mic_ring_for_thread, mic_init_tx, mic_stop_rx);
            })
            .ok();

        let (mic_active, mic_sr, mic_name) = match mic_init_rx
            .recv_timeout(Duration::from_millis(1200))
        {
            Ok(Ok((sr, name))) => (true, sr, Some(name)),
            _ => (false, sample_rate, None),
        };

        let frames_written = Arc::new(AtomicU64::new(0));
        let writer_stop = Arc::new(AtomicBool::new(false));
        let loopback_for_writer = Arc::clone(&self.loopback_ring);
        let mic_for_writer = Arc::clone(&self.mic_ring);
        let frames_for_writer = Arc::clone(&frames_written);
        let stop_for_writer = Arc::clone(&writer_stop);

        // Enable real-time loopback tap right before spawning writer thread.
        self.recording_active.store(true, Ordering::Release);

        let writer_handle = std::thread::Builder::new()
            .name("piangutec-wav-writer".to_string())
            .spawn(move || {
                run_wav_writer_loop(
                    wav_writer,
                    loopback_for_writer,
                    mic_for_writer,
                    sample_rate,
                    mic_active,
                    mic_sr,
                    frames_for_writer,
                    stop_for_writer,
                )
            })
            .map_err(|e| {
                self.recording_active.store(false, Ordering::Release);
                let _ = mic_stop_tx.send(());
                format!("Falha ao iniciar thread de gravação: {e}")
            })?;

        let status = AudioRecordingStatus {
            recording: true,
            elapsed_secs: 0.0,
            sample_rate,
            mic_active,
            mic_name: mic_name.clone(),
            file_name: Some(file_name.clone()),
            mode: "audio".to_string(),
            camera_active: false,
            camera_name: None,
        };

        *guard = Some(ActiveRecordingSession {
            file_name,
            file_path,
            sample_rate,
            mic_active,
            mic_name,
            started_at: Instant::now(),
            frames_written,
            writer_stop,
            writer_handle: Some(writer_handle),
            mic_stop_tx: Some(mic_stop_tx),
            mic_handle,
        });

        Ok(status)
    }

    pub fn stop(&self) -> Result<AudioRecordingResult, String> {
        // Stop feeding the real-time loopback ring first.
        self.recording_active.store(false, Ordering::Release);

        let mut session = {
            let mut guard = self.session.lock();
            guard
                .take()
                .ok_or_else(|| "Nenhuma gravação ativa no momento.".to_string())?
        };

        if let Some(tx) = session.mic_stop_tx.take() {
            let _ = tx.send(());
        }
        session.writer_stop.store(true, Ordering::Release);

        if let Some(mic_handle) = session.mic_handle.take() {
            let _ = mic_handle.join();
        }

        let total_frames = if let Some(writer_handle) = session.writer_handle.take() {
            match writer_handle.join() {
                Ok(Ok(frames)) => frames,
                Ok(Err(e)) => return Err(e),
                Err(_) => return Err("Thread de gravação encerrou inesperadamente.".to_string()),
            }
        } else {
            session.frames_written.load(Ordering::Relaxed)
        };

        let size_bytes = std::fs::metadata(&session.file_path)
            .map(|m| m.len())
            .unwrap_or(0);
        let duration_secs = if session.sample_rate > 0 {
            total_frames as f64 / session.sample_rate as f64
        } else {
            session.started_at.elapsed().as_secs_f64()
        };

        Ok(AudioRecordingResult {
            file_name: session.file_name,
            file_path: session.file_path.to_string_lossy().to_string(),
            duration_secs,
            sample_rate: session.sample_rate,
            mic_active: session.mic_active,
            mic_name: session.mic_name,
            size_bytes,
            mode: "audio".to_string(),
            camera_active: false,
            camera_name: None,
        })
    }
}

fn run_default_mic_capture(
    mic_ring: Arc<FloatRingBuffer>,
    init_tx: mpsc::Sender<Result<(u32, String), String>>,
    stop_rx: mpsc::Receiver<()>,
) {
    let host = cpal::default_host();
    let Some(device) = host.default_input_device() else {
        let _ = init_tx.send(Err("Nenhum microfone padrão encontrado.".to_string()));
        return;
    };
    let device_name = device
        .name()
        .unwrap_or_else(|_| "Microfone padrão".to_string());
    let supported = match device.default_input_config() {
        Ok(cfg) => cfg,
        Err(e) => {
            let _ = init_tx.send(Err(format!("Falha ao configurar microfone: {e}")));
            return;
        }
    };

    let sample_rate = supported.sample_rate().0;
    let channels = supported.channels().max(1) as usize;
    let sample_format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();

    let err_fn = |_err: cpal::StreamError| {};
    let ring = Arc::clone(&mic_ring);

    let stream_res = match sample_format {
        SampleFormat::F32 => device.build_input_stream(
            &config,
            move |data: &[f32], _| {
                for frame in data.chunks(channels) {
                    let sum: f32 = frame.iter().copied().sum();
                    let mono = sum / frame.len().max(1) as f32;
                    let _ = ring.push_sample(mono);
                }
            },
            err_fn,
            None,
        ),
        SampleFormat::I16 => device.build_input_stream(
            &config,
            move |data: &[i16], _| {
                for frame in data.chunks(channels) {
                    let sum: f32 = frame.iter().map(|&s| s as f32 / 32768.0).sum();
                    let mono = sum / frame.len().max(1) as f32;
                    let _ = ring.push_sample(mono);
                }
            },
            err_fn,
            None,
        ),
        SampleFormat::U16 => device.build_input_stream(
            &config,
            move |data: &[u16], _| {
                for frame in data.chunks(channels) {
                    let sum: f32 = frame
                        .iter()
                        .map(|&s| (s as f32 / 32768.0) - 1.0)
                        .sum();
                    let mono = sum / frame.len().max(1) as f32;
                    let _ = ring.push_sample(mono);
                }
            },
            err_fn,
            None,
        ),
        other => {
            let _ = init_tx.send(Err(format!("Formato de microfone não suportado: {other:?}")));
            return;
        }
    };

    let stream = match stream_res {
        Ok(s) => s,
        Err(e) => {
            let _ = init_tx.send(Err(format!("Falha ao abrir microfone: {e}")));
            return;
        }
    };

    if let Err(e) = stream.play() {
        let _ = init_tx.send(Err(format!("Falha ao iniciar captura do microfone: {e}")));
        return;
    }

    let _ = init_tx.send(Ok((sample_rate, device_name)));
    let _ = stop_rx.recv();
    drop(stream);
}

#[allow(clippy::too_many_arguments)]
fn run_wav_writer_loop(
    mut writer: WavWriter<BufWriter<File>>,
    loopback_ring: Arc<FloatRingBuffer>,
    mic_ring: Arc<FloatRingBuffer>,
    engine_sr: u32,
    mic_active: bool,
    mic_sr: u32,
    frames_written: Arc<AtomicU64>,
    stop_flag: Arc<AtomicBool>,
) -> Result<u64, String> {
    let ratio = if mic_active && engine_sr > 0 {
        mic_sr as f64 / engine_sr as f64
    } else {
        1.0
    };
    let max_mic_drift = ((mic_sr as usize) / 6).max(4096); // ~160ms cap to keep mic aligned
    let mut mic_phase: f64 = 0.0;
    let mut prev_mic: f32 = 0.0;
    let mut curr_mic: f32 = 0.0;
    let mut total_frames: u64 = 0;

    loop {
        let mut drained = false;
        while let Some((l, r)) = loopback_ring.pop_stereo() {
            drained = true;
            let mic_sample = if mic_active {
                // Trim excess drift if mic clock runs faster than output clock
                while mic_ring.len() > max_mic_drift {
                    let _ = mic_ring.pop_sample();
                }
                mic_phase += ratio;
                while mic_phase >= 1.0 {
                    prev_mic = curr_mic;
                    curr_mic = mic_ring.pop_sample().unwrap_or(curr_mic * 0.96);
                    mic_phase -= 1.0;
                }
                prev_mic + (curr_mic - prev_mic) * mic_phase as f32
            } else {
                0.0
            };

            let out_l = float_to_i16(l + mic_sample);
            let out_r = float_to_i16(r + mic_sample);
            writer
                .write_sample(out_l)
                .map_err(|e| format!("Erro ao gravar áudio: {e}"))?;
            writer
                .write_sample(out_r)
                .map_err(|e| format!("Erro ao gravar áudio: {e}"))?;
            total_frames += 1;
        }

        frames_written.store(total_frames, Ordering::Relaxed);

        if stop_flag.load(Ordering::Acquire) {
            if !drained {
                break;
            }
        } else if !drained {
            std::thread::sleep(Duration::from_millis(8));
        }
    }

    writer
        .finalize()
        .map_err(|e| format!("Erro ao finalizar arquivo WAV: {e}"))?;
    Ok(total_frames)
}

pub fn generate_recording_filename_with_ext(ext: &str) -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let (year, month, day, hour, minute, second) = unix_secs_to_utc_calendar(secs);
    format!("PiangoTech_{year:04}-{month:02}-{day:02}_{hour:02}-{minute:02}-{second:02}.{ext}")
}

/// Howard Hinnant's civil-from-days algorithm (UTC).
fn unix_secs_to_utc_calendar(secs: u64) -> (i32, u32, u32, u32, u32, u32) {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hour = (rem / 3600) as u32;
    let minute = ((rem % 3600) / 60) as u32;
    let second = (rem % 60) as u32;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let year = (y + if m <= 2 { 1 } else { 0 }) as i32;
    (year, m, d, hour, minute, second)
}

pub fn fallback_downloads_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            return PathBuf::from(profile).join("Downloads");
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join("Downloads");
        }
    }
    std::env::temp_dir()
}

pub fn reveal_in_file_manager(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err("Arquivo não encontrado no disco.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", path.display()))
            .spawn()
            .map_err(|e| format!("Não foi possível abrir o Explorer: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Não foi possível abrir o Finder: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = path.parent().unwrap_or(path);
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Não foi possível abrir o gerenciador de arquivos: {e}"))?;
        Ok(())
    }
}

pub fn open_with_default_app(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err("Arquivo não encontrado no disco.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Não foi possível abrir o áudio: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Não foi possível abrir o áudio: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Não foi possível abrir o áudio: {e}"))?;
        Ok(())
    }
}
