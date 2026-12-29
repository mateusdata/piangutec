pub mod audio;
pub mod commands;
pub mod global_shortcuts;
pub use music_studio_core::{
    contracts, effects, instruments, kontakt, midi, music_studio, presets, soundfont,
    style_library, synthesis, yamaha_sty,
};

use audio::AudioEngineManager;
use global_shortcuts::GlobalShortcutsManager;
use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let engine = Arc::new(AudioEngineManager::start());
    let global_shortcuts = Arc::new(GlobalShortcutsManager::new());

    tauri::Builder::default()
        .manage(engine)
        .manage(global_shortcuts)
        .setup(|app| {
            app.state::<Arc<AudioEngineManager>>()
                .inner()
                .initialize_background();
            #[cfg(not(target_os = "android"))]
            if let Some(win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = win.set_icon(icon);
                }
                // Safety fallback: if WebKitGTK fails to invoke show_main_window, reveal after 1.5s.
                let fallback_win = win.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    if !fallback_win.is_visible().unwrap_or(true) {
                        let _ = fallback_win.show();
                        let _ = fallback_win.maximize();
                        let _ = fallback_win.set_focus();
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_engine_snapshot,
            commands::get_telemetry,
            commands::note_on,
            commands::note_off,
            commands::all_notes_off,
            commands::set_pedal,
            commands::update_engine_params,
            commands::select_instrument,
            commands::select_preset,
            commands::morph_presets,
            commands::save_user_preset_cmd,
            commands::list_midi_devices,
            commands::connect_midi_device,
            commands::update_midi_config,
            commands::play_test_chord,
            commands::export_demo_wav,
            commands::play_demo_midi,
            commands::stop_midi_transport,
            commands::toggle_midi_record,
            commands::play_recorded_midi,
            commands::set_midi_playback_speed,
            commands::arm_midi_cc_learn,
            commands::list_music_packages,
            commands::load_music_package,
            commands::pick_music_package_dialog,
            commands::pick_music_folder_dialog,
            commands::import_instrument_file,
            commands::pick_instrument_dialog,
            commands::get_arranger_state,
            commands::set_arranger_section,
            commands::set_arranger_transport,
            commands::set_arranger_style,
            commands::set_arranger_keyboard_voice,
            commands::set_arranger_chord,
            commands::set_arranger_track_volume,
            commands::set_arranger_track_instrument,
            commands::apply_arranger_ots,
            commands::load_sty_files,
            commands::pick_sty_dialog,
            commands::pick_sty_folder_dialog,
            commands::load_soundfont_file,
            commands::pick_soundfont_dialog,
            commands::set_audio_buffer_size,
            commands::reset_arranger_instruments,
            commands::save_current_configuration,
            commands::clear_saved_configuration,
            commands::scan_style_duplicates,
            commands::cleanup_style_duplicates,
            commands::restore_style_duplicates,
            commands::show_main_window,
            commands::toggle_fullscreen,
            commands::exit_application,
            commands::get_audio_driver_status,
            commands::set_audio_driver,
            commands::list_kontakt_packages,
            commands::load_kontakt_package,
            commands::pick_kontakt_dialog,
            commands::pick_kontakt_folder_dialog,
            commands::start_audio_recording,
            commands::stop_audio_recording,
            commands::get_audio_recording_status,
            commands::start_video_recording,
            commands::stop_video_recording,
            commands::start_camera_preview,
            commands::stop_camera_preview,
            commands::get_camera_preview_status,
            commands::list_camera_devices,
            commands::select_camera_device,
            commands::get_global_shortcuts_status,
            commands::set_global_shortcuts_enabled,
            commands::reveal_recording_in_folder,
            commands::open_recording_file,
            commands::import_package_bytes,
            commands::load_last_imported_music,
            commands::list_imported_packages,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PiangoTech application");
}
