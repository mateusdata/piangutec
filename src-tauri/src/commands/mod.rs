use crate::audio::AudioEngineManager;
use crate::contracts::{
    EngineParams, EngineSnapshot, EngineTelemetry, MidiConfig, MidiPortInfo, MidiTransportState,
    PresetData,
};
#[cfg(not(target_os = "android"))]
use crate::midi::list_midi_input_ports;
#[cfg(target_os = "android")]
fn list_midi_input_ports() -> Vec<MidiPortInfo> {
    Vec::new()
}
use crate::music_studio::{
    MusicPackageEntry, MusicPackageSummary, USER_DOCUMENTS_INSTRUMENTS_DIR,
    USER_DOCUMENTS_KEYBOARD_DIR, USER_DOCUMENTS_RHYTHMS_DIR,
};
use crate::style_library::{self, CleanupReport, DuplicateScan};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{Manager, State};

#[derive(Debug, Clone, serde::Serialize)]
pub struct ImportedFolderResult {
    pub folder_path: String,
    pub folder_name: String,
    pub entries: Vec<MusicPackageEntry>,
    pub summary: MusicPackageSummary,
}

fn folder_display_name(dir: &str) -> String {
    Path::new(dir)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(dir)
        .to_string()
}

#[tauri::command]
pub fn get_engine_snapshot(engine: State<Arc<AudioEngineManager>>) -> EngineSnapshot {
    engine.snapshot()
}

#[tauri::command]
pub fn get_telemetry(engine: State<Arc<AudioEngineManager>>) -> EngineTelemetry {
    engine.shared.telemetry.read().clone()
}

#[tauri::command]
pub fn note_on(engine: State<Arc<AudioEngineManager>>, note: u8, velocity: u8) {
    engine.note_on(note, velocity);
}

#[tauri::command]
pub fn note_off(engine: State<Arc<AudioEngineManager>>, note: u8) {
    engine.note_off(note);
}

#[tauri::command]
pub fn all_notes_off(engine: State<Arc<AudioEngineManager>>) {
    engine.all_notes_off();
}

#[tauri::command]
pub fn set_pedal(engine: State<Arc<AudioEngineManager>>, pedal: String, value: f32) {
    engine.set_pedal(&pedal, value);
}

#[tauri::command]
pub fn update_engine_params(engine: State<Arc<AudioEngineManager>>, params: EngineParams) {
    engine.set_params(params);
}

#[tauri::command]
pub fn select_instrument(
    engine: State<Arc<AudioEngineManager>>,
    instrument_id: String,
) -> Result<EngineSnapshot, String> {
    engine.select_instrument(&instrument_id)
}

#[tauri::command]
pub fn select_preset(
    engine: State<Arc<AudioEngineManager>>,
    preset_id: String,
) -> Result<EngineSnapshot, String> {
    engine.select_preset(&preset_id)
}

#[tauri::command]
pub fn morph_presets(
    engine: State<Arc<AudioEngineManager>>,
    preset_a_id: String,
    preset_b_id: String,
    t: f32,
) -> Result<EngineParams, String> {
    engine.morph_ab(&preset_a_id, &preset_b_id, t)
}

#[tauri::command]
pub fn save_user_preset_cmd(
    engine: State<Arc<AudioEngineManager>>,
    name: String,
    category: String,
) -> Result<PresetData, String> {
    engine.save_preset(&name, &category)
}

#[tauri::command]
pub async fn list_midi_devices() -> Result<Vec<MidiPortInfo>, String> {
    tauri::async_runtime::spawn_blocking(list_midi_input_ports)
        .await
        .map_err(|e| format!("Falha na enumeração MIDI: {e}"))
}

#[tauri::command]
pub async fn connect_midi_device(
    engine: State<'_, Arc<AudioEngineManager>>,
    port_name: String,
) -> Result<String, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.connect_midi(&port_name))
        .await
        .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub fn update_midi_config(engine: State<Arc<AudioEngineManager>>, config: MidiConfig) {
    engine.set_midi_config(config);
}

#[tauri::command]
pub fn play_test_chord(engine: State<Arc<AudioEngineManager>>) {
    let notes = [48_u8, 60, 64, 67, 71];
    for (idx, n) in notes.iter().enumerate() {
        engine.note_on(*n, 74 + (idx as u8 * 4));
    }
}

#[tauri::command]
pub async fn export_demo_wav(
    engine: State<'_, Arc<AudioEngineManager>>,
    filename: Option<String>,
) -> Result<String, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let fname = filename.unwrap_or_else(|| "PiangoTech-demo.wav".to_string());
        let path = std::env::temp_dir().join(fname);
        engine.export_demo_wav(PathBuf::from(path))
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub fn play_demo_midi(engine: State<Arc<AudioEngineManager>>) -> MidiTransportState {
    engine.play_demo_midi()
}

#[tauri::command]
pub fn stop_midi_transport(engine: State<Arc<AudioEngineManager>>) -> MidiTransportState {
    engine.stop_midi_transport()
}

#[tauri::command]
pub fn toggle_midi_record(engine: State<Arc<AudioEngineManager>>) -> MidiTransportState {
    engine.toggle_midi_record()
}

#[tauri::command]
pub fn play_recorded_midi(engine: State<Arc<AudioEngineManager>>) -> MidiTransportState {
    engine.play_recorded_midi()
}

#[tauri::command]
pub fn set_midi_playback_speed(
    engine: State<Arc<AudioEngineManager>>,
    speed: f32,
) -> MidiTransportState {
    engine.set_midi_playback_speed(speed)
}

#[tauri::command]
pub fn arm_midi_cc_learn(
    engine: State<Arc<AudioEngineManager>>,
    param_path: Option<String>,
) -> Option<String> {
    engine.arm_midi_cc_learn(param_path)
}

#[tauri::command]
pub async fn list_music_packages(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Vec<MusicPackageEntry>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || Ok(engine.list_music_packages()))
        .await
        .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn load_music_package(
    engine: State<'_, Arc<AudioEngineManager>>,
    path: String,
) -> Result<MusicPackageSummary, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.load_music_package(&PathBuf::from(path)))
        .await
        .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn pick_music_package_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<MusicPackageSummary>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
    let default_dir = if std::path::Path::new(USER_DOCUMENTS_RHYTHMS_DIR).exists() {
        format!("{}/", USER_DOCUMENTS_RHYTHMS_DIR)
    } else {
        "/home/data/Documents/".to_string()
    };

    let output = std::process::Command::new("/usr/bin/zenity")
        .arg("--file-selection")
        .arg("--title=Selecionar Ritmo / Pacote .Music ou .STY")
        .arg(format!("--filename={}", default_dir))
        .arg("--file-filter=Ritmos (*.Music *.Template *.sty *.prs *.sst *.bcs) | *.Music *.music *.Template *.template *.sty *.STY *.prs *.PRS *.sst *.SST *.bcs *.BCS")
        .arg("--file-filter=PiangoTech (*.Music *.Template) | *.Music *.music *.Template *.template")
        .arg("--file-filter=Yamaha Style (*.sty *.prs *.sst *.bcs) | *.sty *.STY *.prs *.PRS *.sst *.SST *.bcs *.BCS")
        .arg("--file-filter=Todos os arquivos | *")
        .output()
        .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {}", e))?;

    if !output.status.success() {
        return Ok(None);
    }
    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if chosen.is_empty() {
        return Ok(None);
    }
    let summary = engine.load_music_package(&PathBuf::from(chosen))?;
    Ok(Some(summary))
    }).await.map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn pick_music_folder_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<ImportedFolderResult>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = if Path::new(USER_DOCUMENTS_RHYTHMS_DIR).exists() {
            format!("{}/", USER_DOCUMENTS_RHYTHMS_DIR)
        } else {
            "/home/data/Documents/".to_string()
        };

        let output = std::process::Command::new("/usr/bin/zenity")
            .arg("--file-selection")
            .arg("--directory")
            .arg("--title=Selecionar Pasta de Ritmos .Music")
            .arg(format!("--filename={}", default_dir))
            .output()
            .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {}", e))?;

        if !output.status.success() {
            return Ok(None);
        }
        let chosen_dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen_dir.is_empty() {
            return Ok(None);
        }
        let entries = crate::music_studio::list_music_folder_packages(Path::new(&chosen_dir));
        if entries.is_empty() {
            return Err(format!(
                "Nenhum arquivo .Music encontrado em '{}'",
                chosen_dir
            ));
        }
        let mut last_err = None;
        let mut loaded = None;
        for entry in &entries {
            match engine.load_music_package(&PathBuf::from(&entry.file_path)) {
                Ok(s) => {
                    loaded = Some(s);
                    break;
                }
                Err(e) => {
                    if last_err.is_none() {
                        last_err = Some(e);
                    }
                }
            }
        }
        let summary = loaded.ok_or_else(|| {
            last_err.unwrap_or_else(|| "Falha ao carregar os ritmos .Music da pasta".to_string())
        })?;
        Ok(Some(ImportedFolderResult {
            folder_name: folder_display_name(&chosen_dir),
            folder_path: chosen_dir,
            entries,
            summary,
        }))
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub fn get_arranger_state(engine: State<Arc<AudioEngineManager>>) -> MusicPackageSummary {
    engine.arranger_state()
}

#[tauri::command]
pub fn set_arranger_section(
    engine: State<Arc<AudioEngineManager>>,
    section_name: String,
    immediate: bool,
) -> MusicPackageSummary {
    engine.set_arranger_section(&section_name, immediate)
}

#[tauri::command]
pub fn set_arranger_transport(
    engine: State<Arc<AudioEngineManager>>,
    playing: bool,
    sync_start: Option<bool>,
    bpm: Option<f32>,
    auto_fill: Option<bool>,
    tempo_locked: Option<bool>,
) -> MusicPackageSummary {
    engine.set_arranger_transport(playing, sync_start, bpm, auto_fill, tempo_locked)
}

#[tauri::command]
pub async fn set_audio_buffer_size(
    engine: State<'_, Arc<AudioEngineManager>>,
    buffer_size: u32,
) -> Result<EngineTelemetry, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.set_audio_buffer_size(buffer_size))
        .await
        .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub fn set_arranger_style(
    engine: State<Arc<AudioEngineManager>>,
    style_index: usize,
) -> MusicPackageSummary {
    engine.set_arranger_style(style_index)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn set_arranger_keyboard_voice(
    engine: State<Arc<AudioEngineManager>>,
    slot: String,
    instrument_index: Option<usize>,
    split_key: Option<u8>,
    split_enabled: Option<bool>,
    chord_scan_lower: Option<bool>,
    chord_scan_upper: Option<bool>,
    upper_octave: Option<i8>,
    transpose: Option<i8>,
    chord_mode: Option<String>,
) -> MusicPackageSummary {
    engine.set_arranger_voice(
        &slot,
        instrument_index,
        split_key,
        split_enabled,
        chord_scan_lower,
        chord_scan_upper,
        upper_octave,
        transpose,
        chord_mode.as_deref(),
    )
}

#[tauri::command]
pub fn set_arranger_chord(
    engine: State<Arc<AudioEngineManager>>,
    root_pc: u8,
    quality: String,
) -> MusicPackageSummary {
    engine.set_arranger_chord(root_pc, &quality)
}

#[tauri::command]
pub fn set_arranger_track_volume(
    engine: State<Arc<AudioEngineManager>>,
    track_index: usize,
    volume: f32,
) -> MusicPackageSummary {
    engine.set_arranger_track_volume(track_index, volume)
}

#[tauri::command]
pub async fn import_instrument_file(
    engine: State<'_, Arc<AudioEngineManager>>,
    path: String,
    assign_upper1: Option<bool>,
) -> Result<MusicPackageSummary, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        engine.import_instrument_file(&PathBuf::from(path), assign_upper1.unwrap_or(true))
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn pick_instrument_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
    assign_upper1: Option<bool>,
) -> Result<Option<MusicPackageSummary>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = if std::path::Path::new(USER_DOCUMENTS_INSTRUMENTS_DIR).exists() {
            format!("{}/", USER_DOCUMENTS_INSTRUMENTS_DIR)
        } else if std::path::Path::new(USER_DOCUMENTS_RHYTHMS_DIR).exists() {
            format!("{}/", USER_DOCUMENTS_RHYTHMS_DIR)
        } else {
            "/home/data/Documents/".to_string()
        };

        let output = std::process::Command::new("/usr/bin/zenity")
            .arg("--file-selection")
            .arg("--multiple")
            .arg("--separator=\n")
            .arg("--title=Selecionar Timbre (.Instrument)")
            .arg(format!("--filename={}", default_dir))
            .arg("--file-filter=PiangoTech Instrument (*.Instrument) | *.Instrument *.instrument")
            .arg("--file-filter=Todos os arquivos | *")
            .output()
            .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {}", e))?;

        if !output.status.success() {
            return Ok(None);
        }
        let raw = String::from_utf8_lossy(&output.stdout);
        let paths: Vec<String> = raw
            .lines()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if paths.is_empty() {
            return Ok(None);
        }

        let assign_last = assign_upper1.unwrap_or(true);
        let mut latest = None;
        for (idx, p) in paths.iter().enumerate() {
            let should_assign = assign_last && idx + 1 == paths.len();
            latest = Some(engine.import_instrument_file(&PathBuf::from(p), should_assign)?);
        }
        Ok(latest)
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

fn default_sty_dialog_dir() -> String {
    if Path::new(USER_DOCUMENTS_KEYBOARD_DIR).exists() {
        format!("{}/", USER_DOCUMENTS_KEYBOARD_DIR)
    } else if Path::new(USER_DOCUMENTS_RHYTHMS_DIR).exists() {
        format!("{}/", USER_DOCUMENTS_RHYTHMS_DIR)
    } else {
        "/home/data/Documents/".to_string()
    }
}

#[tauri::command]
pub async fn load_sty_files(
    engine: State<'_, Arc<AudioEngineManager>>,
    paths: Vec<String>,
) -> Result<MusicPackageSummary, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let path_bufs: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        engine.load_sty_files(&path_bufs)
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn pick_sty_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<MusicPackageSummary>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
    let default_dir = default_sty_dialog_dir();
    let output = std::process::Command::new("/usr/bin/zenity")
        .arg("--file-selection")
        .arg("--multiple")
        .arg("--separator=\n")
        .arg("--title=Selecionar Ritmos Yamaha (.STY)")
        .arg(format!("--filename={}", default_dir))
        .arg("--file-filter=Yamaha Style (*.sty *.STY *.prs *.sst *.bcs) | *.sty *.STY *.prs *.PRS *.sst *.SST *.bcs *.BCS")
        .arg("--file-filter=Todos os arquivos | *")
        .output()
        .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {}", e))?;

    if !output.status.success() {
        return Ok(None);
    }
    let raw = String::from_utf8_lossy(&output.stdout);
    let paths: Vec<PathBuf> = raw
        .lines()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .collect();
    if paths.is_empty() {
        return Ok(None);
    }
    Ok(Some(engine.load_sty_files(&paths)?))
    }).await.map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn pick_sty_folder_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<ImportedFolderResult>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = default_sty_dialog_dir();
        let output = std::process::Command::new("/usr/bin/zenity")
            .arg("--file-selection")
            .arg("--directory")
            .arg("--title=Selecionar Pasta de Ritmos .STY")
            .arg(format!("--filename={}", default_dir))
            .output()
            .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {}", e))?;

        if !output.status.success() {
            return Ok(None);
        }
        let chosen_dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen_dir.is_empty() {
            return Ok(None);
        }
        let collected = style_library::collect_style_files(&[PathBuf::from(&chosen_dir)])?;
        let mut paths = style_library::deduplicate_style_paths(&collected)?;
        paths.sort_by(|a, b| {
            let an = a
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_lowercase();
            let bn = b
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_lowercase();
            an.cmp(&bn).then_with(|| a.cmp(b))
        });
        paths.truncate(200);
        if paths.is_empty() {
            return Err(format!(
                "Nenhum arquivo .STY/.PRS/.SST/.BCS encontrado em '{}'",
                chosen_dir
            ));
        }
        let summary = engine.load_sty_files(&paths)?;
        let folder_name = folder_display_name(&chosen_dir);
        let entries = vec![MusicPackageEntry {
            file_name: summary.file_name.clone(),
            file_path: summary.file_path.clone(),
            size_mb: 0.0,
            version: if summary.version.is_empty() {
                "STY".to_string()
            } else {
                summary.version.clone()
            },
            format: "sty".to_string(),
        }];
        Ok(Some(ImportedFolderResult {
            folder_path: chosen_dir,
            folder_name,
            entries,
            summary,
        }))
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn load_soundfont_file(
    engine: State<'_, Arc<AudioEngineManager>>,
    path: String,
) -> Result<MusicPackageSummary, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.load_soundfont_file(&PathBuf::from(path)))
        .await
        .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn pick_soundfont_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<MusicPackageSummary>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = if Path::new("/usr/share/sounds/sf2").exists() {
            "/usr/share/sounds/sf2/".to_string()
        } else {
            "/home/data/Documents/".to_string()
        };

        let output = std::process::Command::new("/usr/bin/zenity")
            .arg("--file-selection")
            .arg("--title=Selecionar SoundFont (.SF2)")
            .arg(format!("--filename={}", default_dir))
            .arg("--file-filter=SoundFont 2 (*.sf2 *.SF2) | *.sf2 *.SF2")
            .arg("--file-filter=Todos os arquivos | *")
            .output()
            .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {}", e))?;

        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        Ok(Some(engine.load_soundfont_file(&PathBuf::from(chosen))?))
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub fn set_arranger_track_instrument(
    engine: State<Arc<AudioEngineManager>>,
    track_index: usize,
    instrument_index: Option<usize>,
) -> MusicPackageSummary {
    engine.set_arranger_track_instrument(track_index, instrument_index)
}

#[tauri::command]
pub fn apply_arranger_ots(
    engine: State<Arc<AudioEngineManager>>,
    ots_index: usize,
) -> MusicPackageSummary {
    engine.apply_arranger_ots(ots_index)
}

#[tauri::command]
pub async fn reset_arranger_instruments(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<MusicPackageSummary, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.reset_arranger_instruments())
        .await
        .map_err(|e| format!("Falha ao resetar instrumentos: {e}"))
}

#[tauri::command]
pub async fn save_current_configuration(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<(), String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.save_current_configuration())
        .await
        .map_err(|e| format!("Falha ao salvar: {e}"))?
}

#[tauri::command]
pub async fn clear_saved_configuration(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<(), String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.clear_saved_configuration())
        .await
        .map_err(|e| format!("Falha ao remover configuração: {e}"))?
}

#[tauri::command]
pub async fn scan_style_duplicates() -> Result<DuplicateScan, String> {
    tauri::async_runtime::spawn_blocking(|| {
        style_library::scan_keyboard_duplicates(Path::new(USER_DOCUMENTS_KEYBOARD_DIR))
    })
    .await
    .map_err(|e| format!("Falha ao analisar duplicados: {e}"))?
}

fn style_quarantine_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
        .ok_or_else(|| "Diretório de dados do usuário indisponível".to_string())?;
    Ok(base.join("piano-tect-tauri/style-quarantine"))
}

#[tauri::command]
pub async fn cleanup_style_duplicates(scan: DuplicateScan) -> Result<CleanupReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        style_library::quarantine_keyboard_duplicates(&scan, true, &style_quarantine_dir()?)
    })
    .await
    .map_err(|e| format!("Falha na limpeza: {e}"))?
}

#[tauri::command]
pub async fn restore_style_duplicates(manifest_path: String) -> Result<CleanupReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let manifest = std::fs::canonicalize(&manifest_path).map_err(|e| e.to_string())?;
        let root = std::fs::canonicalize(style_quarantine_dir()?).map_err(|e| e.to_string())?;
        if !manifest.starts_with(&root) {
            return Err("Manifesto fora da quarentena do aplicativo".to_string());
        }
        style_library::restore_quarantine(&manifest)
    })
    .await
    .map_err(|e| format!("Falha na recuperação: {e}"))?
}

#[tauri::command]
pub fn show_main_window(window: tauri::WebviewWindow) {
    #[cfg(not(target_os = "android"))]
    {
        let _ = window.show();
        let _ = window.maximize();
        let _ = window.set_focus();
    }
    #[cfg(target_os = "android")]
    {
        let _ = window;
    }
}

#[tauri::command]
pub fn toggle_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    #[cfg(not(target_os = "android"))]
    {
        let current = window.is_fullscreen().map_err(|e| e.to_string())?;
        let next = !current;
        window.set_fullscreen(next).map_err(|e| e.to_string())?;
        Ok(next)
    }
    #[cfg(target_os = "android")]
    {
        let _ = window;
        Ok(false)
    }
}

#[tauri::command]
pub fn exit_application(
    app: tauri::AppHandle,
    engine: State<'_, Arc<AudioEngineManager>>,
    global_shortcuts: State<'_, Arc<crate::global_shortcuts::GlobalShortcutsManager>>,
) {
    global_shortcuts.stop();
    let _ = engine.stop_audio_recording();
    let _ = engine.stop_camera_preview();
    let _ = engine.set_arranger_transport(false, None, None, None, None);
    engine.all_notes_off();
    app.exit(0);
}

#[tauri::command]
pub fn get_audio_driver_status(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> crate::audio::AudioDriverStatus {
    engine.get_audio_driver_status()
}

#[tauri::command]
pub fn set_audio_driver(
    engine: State<'_, Arc<AudioEngineManager>>,
    driver: String,
    device_name: Option<String>,
) -> Result<crate::audio::AudioDriverStatus, String> {
    engine.set_audio_driver(driver, device_name)
}

#[tauri::command]
pub async fn list_kontakt_packages() -> Vec<MusicPackageEntry> {
    tauri::async_runtime::spawn_blocking(crate::kontakt::list_kontakt_packages)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn load_kontakt_package(
    engine: State<'_, Arc<AudioEngineManager>>,
    path: String,
) -> Result<MusicPackageSummary, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        engine.load_kontakt_package(&PathBuf::from(path))
    })
    .await
    .map_err(|e| format!("Falha ao carregar kit (.nkm / .nki): {e}"))?
}

fn default_kontakt_dialog_dir() -> String {
    if Path::new(crate::kontakt::USER_DOWNLOADS_KONTAKT_DIR).exists() {
        format!("{}/", crate::kontakt::USER_DOWNLOADS_KONTAKT_DIR)
    } else if Path::new(crate::kontakt::USER_DOCUMENTS_KONTAKT_DIR).exists() {
        format!("{}/", crate::kontakt::USER_DOCUMENTS_KONTAKT_DIR)
    } else {
        "/home/data/Downloads/".to_string()
    }
}

fn load_first_valid_kontakt(
    engine: &AudioEngineManager,
    entries: &[MusicPackageEntry],
) -> Result<MusicPackageSummary, String> {
    let mut first_err = None;
    for entry in entries {
        match engine.load_kontakt_package(&PathBuf::from(&entry.file_path)) {
            Ok(summary) => return Ok(summary),
            Err(err) => {
                if first_err.is_none() {
                    first_err = Some(err);
                }
            }
        }
    }
    Err(first_err.unwrap_or_else(|| "Falha ao carregar kits da pasta".to_string()))
}

#[tauri::command]
pub async fn pick_kontakt_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<ImportedFolderResult>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = default_kontakt_dialog_dir();
        let output = std::process::Command::new("/usr/bin/zenity")
            .arg("--file-selection")
            .arg("--directory")
            .arg("--title=Importar um Kit (.nkm / .nki) — Selecionar Pasta")
            .arg(format!("--filename={default_dir}"))
            .output()
            .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {e}"))?;

        if !output.status.success() {
            return Ok(None);
        }
        let chosen_dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen_dir.is_empty() {
            return Ok(None);
        }
        let entries = crate::kontakt::list_single_kontakt_folder_packages(Path::new(&chosen_dir));
        if entries.is_empty() {
            return Err(format!(
                "Nenhum kit (.nkm / .nki) encontrado em '{}'",
                chosen_dir
            ));
        }
        let summary = load_first_valid_kontakt(&engine, &entries)?;
        Ok(Some(ImportedFolderResult {
            folder_name: folder_display_name(&chosen_dir),
            folder_path: chosen_dir,
            entries,
            summary,
        }))
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn pick_kontakt_folder_dialog(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<ImportedFolderResult>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = default_kontakt_dialog_dir();
        let output = std::process::Command::new("/usr/bin/zenity")
            .arg("--file-selection")
            .arg("--directory")
            .arg("--title=Importar Múltiplos Kits (.nkm / .nki) — Pasta Principal")
            .arg(format!("--filename={default_dir}"))
            .output()
            .map_err(|e| format!("Falha ao abrir explorador de arquivos (zenity): {e}"))?;

        if !output.status.success() {
            return Ok(None);
        }
        let chosen_dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen_dir.is_empty() {
            return Ok(None);
        }
        let entries = crate::kontakt::list_single_kontakt_folder_packages(Path::new(&chosen_dir));
        if entries.is_empty() {
            return Err(format!(
                "Nenhum kit (.nkm / .nki) encontrado em '{}'",
                chosen_dir
            ));
        }
        let summary = load_first_valid_kontakt(&engine, &entries)?;
        Ok(Some(ImportedFolderResult {
            folder_name: folder_display_name(&chosen_dir),
            folder_path: chosen_dir,
            entries,
            summary,
        }))
    })
    .await
    .map_err(|e| format!("Falha na tarefa: {e}"))?
}

#[tauri::command]
pub async fn start_audio_recording(
    app: tauri::AppHandle,
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<crate::audio::AudioRecordingStatus, String> {
    let downloads_dir = app
        .path()
        .download_dir()
        .unwrap_or_else(|_| crate::audio::recorder::fallback_downloads_dir());
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.start_audio_recording(downloads_dir))
        .await
        .map_err(|e| format!("Falha ao iniciar gravação: {e}"))?
}

#[tauri::command]
pub async fn stop_audio_recording(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<crate::audio::AudioRecordingResult, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.stop_audio_recording())
        .await
        .map_err(|e| format!("Falha ao finalizar gravação: {e}"))?
}

#[tauri::command]
pub fn get_audio_recording_status(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> crate::audio::AudioRecordingStatus {
    engine.get_audio_recording_status()
}

#[tauri::command]
pub async fn start_video_recording(
    app: tauri::AppHandle,
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<crate::audio::AudioRecordingStatus, String> {
    let downloads_dir = app
        .path()
        .download_dir()
        .unwrap_or_else(|_| crate::audio::recorder::fallback_downloads_dir());
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.start_video_recording(downloads_dir))
        .await
        .map_err(|e| format!("Falha ao iniciar gravação de vídeo: {e}"))?
}

#[tauri::command]
pub async fn stop_video_recording(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<crate::audio::AudioRecordingResult, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.stop_video_recording())
        .await
        .map_err(|e| format!("Falha ao finalizar gravação de vídeo: {e}"))?
}

#[tauri::command]
pub async fn start_camera_preview(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<crate::audio::CameraPreviewStatus, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.start_camera_preview())
        .await
        .map_err(|e| format!("Falha ao iniciar preview da câmera: {e}"))
}

#[tauri::command]
pub async fn stop_camera_preview(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<crate::audio::CameraPreviewStatus, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.stop_camera_preview())
        .await
        .map_err(|e| format!("Falha ao parar preview da câmera: {e}"))
}

#[tauri::command]
pub fn get_camera_preview_status(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> crate::audio::CameraPreviewStatus {
    engine.get_camera_preview_status()
}

#[tauri::command]
pub async fn list_camera_devices(
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Vec<crate::audio::CameraDeviceInfo>, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.list_camera_devices())
        .await
        .map_err(|e| format!("Falha ao listar câmeras: {e}"))
}

#[tauri::command]
pub async fn select_camera_device(
    engine: State<'_, Arc<AudioEngineManager>>,
    camera_id: Option<String>,
) -> Result<crate::audio::CameraPreviewStatus, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.select_camera_device(camera_id))
        .await
        .map_err(|e| format!("Falha ao selecionar câmera: {e}"))
}

#[tauri::command]
pub fn get_global_shortcuts_status(
    global_shortcuts: State<'_, Arc<crate::global_shortcuts::GlobalShortcutsManager>>,
) -> crate::global_shortcuts::GlobalShortcutsStatus {
    global_shortcuts.status()
}

#[tauri::command]
pub fn set_global_shortcuts_enabled(
    app: tauri::AppHandle,
    engine: State<'_, Arc<AudioEngineManager>>,
    global_shortcuts: State<'_, Arc<crate::global_shortcuts::GlobalShortcutsManager>>,
    enabled: bool,
) -> Result<crate::global_shortcuts::GlobalShortcutsStatus, String> {
    global_shortcuts.set_enabled(enabled, app, Arc::clone(engine.inner()))
}

#[tauri::command]
pub fn reveal_recording_in_folder(path: String) -> Result<(), String> {
    crate::audio::recorder::reveal_in_file_manager(Path::new(&path))
}

#[tauri::command]
pub fn open_recording_file(path: String) -> Result<(), String> {
    crate::audio::recorder::open_with_default_app(Path::new(&path))
}

#[tauri::command]
pub async fn import_package_bytes(
    app: tauri::AppHandle,
    engine: State<'_, Arc<AudioEngineManager>>,
    request: tauri::ipc::Request<'_>,
) -> Result<MusicPackageSummary, String> {
    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => data.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Envio binário esperado para importar .Music.".to_string());
        }
    };
    let header_name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("import.Music");
    let decoded_name = percent_decode_header(header_name);
    let safe_name = Path::new(&decoded_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("import.Music")
        .to_string();
    if !safe_name.to_ascii_lowercase().ends_with(".music") {
        return Err("No Android, importe apenas arquivos .Music por enquanto.".to_string());
    }

    let base_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("piangutec"));
    let imports_dir = base_dir.join("imports");
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&imports_dir)
            .map_err(|e| format!("Falha ao criar pasta de importação: {e}"))?;
        // Replace any previously saved .Music so only the latest imported pack persists across restarts.
        if let Ok(entries) = std::fs::read_dir(&imports_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("music"))
                        .unwrap_or(false)
                {
                    let _ = std::fs::remove_file(p);
                }
            }
        }
        let dest = imports_dir.join(&safe_name);
        std::fs::write(&dest, &raw_bytes)
            .map_err(|e| format!("Falha ao salvar arquivo importado: {e}"))?;
        engine.load_music_package(&dest)
    })
    .await
    .map_err(|e| format!("Falha na importação: {e}"))?
}

#[tauri::command]
pub async fn load_last_imported_music(
    app: tauri::AppHandle,
    engine: State<'_, Arc<AudioEngineManager>>,
) -> Result<Option<MusicPackageSummary>, String> {
    let base_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("piangutec"));
    let imports_dir = base_dir.join("imports");
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(read_dir) = std::fs::read_dir(&imports_dir) else {
            return Ok(None);
        };
        let mut latest: Option<(std::time::SystemTime, PathBuf)> = None;
        for entry in read_dir.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let is_music = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("music"))
                .unwrap_or(false);
            if !is_music {
                continue;
            }
            let modified = entry
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
            if latest.as_ref().map(|(t, _)| modified > *t).unwrap_or(true) {
                latest = Some((modified, path));
            }
        }
        if let Some((_, path)) = latest {
            engine.load_music_package(&path).map(Some)
        } else {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("Falha ao restaurar último ritmo: {e}"))?
}

fn percent_decode_header(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
pub async fn list_imported_packages(app: tauri::AppHandle) -> Vec<MusicPackageEntry> {
    let base_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("piangutec"));
    let imports_dir = base_dir.join("imports");
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(read_dir) = std::fs::read_dir(&imports_dir) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for entry in read_dir.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !name.to_ascii_lowercase().ends_with(".music") {
                continue;
            }
            let size_mb = entry
                .metadata()
                .map(|m| (m.len() as f32) / (1024.0 * 1024.0))
                .unwrap_or(0.0);
            out.push(MusicPackageEntry {
                file_name: name.to_string(),
                file_path: path.to_string_lossy().to_string(),
                size_mb,
                version: String::new(),
                format: "music".to_string(),
            });
        }
        out.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        out
    })
    .await
    .unwrap_or_default()
}
