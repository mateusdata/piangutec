//! Portable real-time & offline audio engine shared between Desktop (Tauri) and Web (Wasm/AudioWorklet).
//!
//! Zero dependency on `tauri`, `cpal`, `midir`, `std::thread`, or `std::time::Instant`.
//! All timing for MIDI playback and recording uses the deterministic audio sample clock.

use crate::contracts::{
    EngineParams, EngineSnapshot, EngineTelemetry, InstrumentModel, MidiCcMapping, MidiConfig,
    MidiTransportState, NoteEditOffset, PedalState, PresetData,
};
use crate::effects::EffectsChain;
use crate::instruments::build_factory_instruments;
use crate::kontakt::build_kontakt_package_from_memory;
use crate::midi::{
    apply_transpose_and_range, apply_velocity_curve_with_gain, compute_microtonal_channel_offset,
    evaluate_cc_mapping, generate_demo_midi_sequence, parse_midi_message, MidiEngineEvent,
};
use crate::music_studio::{
    build_sty_package_from_bytes, parse_instrument_bytes, parse_music_bytes,
    rebuild_package_with_soundfont_bytes, LoadedInstrument, LoadedMusicPackage,
    MusicPackageSummary, MusicStudioArrangerEngine,
};
use crate::presets::{build_factory_presets, morph_engine_params};
use crate::synthesis::{PianoSynthEngine, MAX_POLYPHONY};
use std::collections::HashMap;
use std::io::Cursor;
use std::sync::Arc;

pub fn apply_pedal_value(pedals: &mut PedalState, pedal: &str, value: f32) {
    let clamped = if value.is_finite() {
        value.clamp(0.0, 1.0)
    } else {
        0.0
    };
    match pedal {
        "sustain" => pedals.sustain = clamped,
        "soft" => pedals.soft = clamped,
        "sostenuto" => pedals.sostenuto = clamped,
        "harmonic" => pedals.harmonic = clamped,
        "celeste" => pedals.celeste = clamped,
        "buff_stop" | "buff" => pedals.buff_stop = clamped,
        "rattle" => pedals.rattle = clamped,
        "super_sostenuto" => pedals.super_sostenuto = clamped >= 0.5,
        "reversed_sustain" => pedals.reversed_sustain = clamped >= 0.5,
        _ => {}
    }
}

pub fn default_cc_range(param_path: &str) -> (f32, f32) {
    match param_path {
        "volume_db" => (-48.0, 6.0),
        "morphing" => (0.0, 1.0),
        "reverb.mix" => (0.0, 1.0),
        "dynamics_db" => (10.0, 80.0),
        "diapason_hz" => (415.0, 466.0),
        "stereo_width" => (0.0, 1.0),
        _ => (0.0, 1.0),
    }
}

pub fn apply_cc_param(params: &mut EngineParams, path: &str, val: f32) -> bool {
    if !val.is_finite() {
        return false;
    }
    match path {
        "volume_db" => {
            params.volume_db = val.clamp(-60.0, 12.0);
            true
        }
        "morphing" => {
            params.morphing = val.clamp(0.0, 1.0);
            true
        }
        "reverb.mix" => {
            params.reverb.mix = val.clamp(0.0, 1.0);
            true
        }
        "dynamics_db" => {
            params.dynamics_db = val.clamp(5.0, 100.0);
            true
        }
        "diapason_hz" => {
            params.tuning.diapason_hz = val.clamp(380.0, 500.0);
            true
        }
        "stereo_width" => {
            params.output.stereo_width = val.clamp(0.0, 1.0);
            true
        }
        _ => false,
    }
}

pub fn resolve_virtual_note_velocity(raw_velocity: u8, curve: &[[f32; 2]]) -> (u8, f32) {
    if raw_velocity == 0 {
        return (0, 1.0);
    }
    const HISTORICAL_DEFAULT: [[f32; 2]; 5] = [
        [0.0, 0.0],
        [0.25, 0.22],
        [0.5, 0.5],
        [0.75, 0.78],
        [1.0, 1.0],
    ];
    const SENSITIVE_DEFAULT: [[f32; 2]; 5] = [
        [0.0, 0.0],
        [0.25, 0.45],
        [0.5, 0.75],
        [0.75, 0.92],
        [1.0, 1.0],
    ];
    if curve == HISTORICAL_DEFAULT || curve == SENSITIVE_DEFAULT {
        (raw_velocity.min(127), 1.0)
    } else {
        apply_velocity_curve_with_gain(raw_velocity, curve)
    }
}

/// Complete portable studio runtime owning physical piano synth, effects chain,
/// PiangoTech / NKM/NKI / Yamaha .STY arranger, MIDI router/recorder/player,
/// presets, and offline WAV exporter.
pub struct PortableAudioEngine {
    pub sample_rate: f32,
    pub synth: PianoSynthEngine,
    pub arranger: MusicStudioArrangerEngine,
    pub fx: EffectsChain,
    pub params: EngineParams,
    pub pedals: PedalState,
    pub midi_config: MidiConfig,
    pub active_instrument: InstrumentModel,
    pub active_preset_id: String,
    pub preset_b_id: Option<String>,
    pub instruments: Vec<InstrumentModel>,
    pub presets: Vec<PresetData>,
    pub active_music_package: Option<Arc<LoadedMusicPackage>>,
    pub active_soundfont: Option<(String, Vec<u8>)>,
    pub active_sty_sources: Option<Vec<(String, Vec<u8>)>>,
    pub user_imported_instruments: Vec<LoadedInstrument>,
    pub telemetry: EngineTelemetry,
    pub sample_clock: u64,
    pub recorded_events: Vec<(u64, MidiEngineEvent)>,
    record_start_sample: Option<u64>,
    playback_queue: Vec<(u64, MidiEngineEvent)>,
    playback_cursor: usize,
    playback_start_sample: u64,
    pub active_midi_notes: [bool; 128],
    scratch_l: Vec<f32>,
    scratch_r: Vec<f32>,
}

impl PortableAudioEngine {
    pub fn new(sample_rate: f32) -> Self {
        let sr = if sample_rate.is_finite() && sample_rate >= 8000.0 {
            sample_rate
        } else {
            48_000.0
        };
        let instruments = build_factory_instruments();
        let presets = build_factory_presets(&instruments);
        let active_instrument = instruments[0].clone();
        let active_preset_id = presets
            .first()
            .map(|p| p.id.clone())
            .unwrap_or_else(|| "default".to_string());
        let params = active_instrument.default_params.clone();

        let telemetry = EngineTelemetry {
            sample_rate: sr as u32,
            buffer_size: 128,
            requested_buffer_size: 128,
            audio_error: None,
            configuration_error: None,
            latency_ms: (128.0 / sr) * 1000.0,
            output_latency_ms: None,
            active_voices: 0,
            max_polyphony: MAX_POLYPHONY,
            cpu_load_pct: 0.0,
            peak_l: 0.0,
            peak_r: 0.0,
            rms_l: 0.0,
            rms_r: 0.0,
            audio_backend: "WebAudio AudioWorklet (Wasm)".to_string(),
            audio_active: true,
            midi_connected: false,
            midi_port_name: None,
            last_midi_note: None,
            last_midi_velocity: None,
            active_notes: Vec::new(),
            pedals: PedalState::default(),
            midi_transport: MidiTransportState::default(),
            midi_learn_target: None,
        };

        let mut arranger = MusicStudioArrangerEngine::new(sr);
        arranger.set_master_gain_db(params.volume_db);

        Self {
            sample_rate: sr,
            synth: PianoSynthEngine::new(sr),
            arranger,
            fx: EffectsChain::new(sr),
            params,
            pedals: PedalState::default(),
            midi_config: MidiConfig::default(),
            active_instrument,
            active_preset_id,
            preset_b_id: None,
            instruments,
            presets,
            active_music_package: None,
            active_soundfont: None,
            active_sty_sources: None,
            user_imported_instruments: Vec::new(),
            telemetry,
            sample_clock: 0,
            recorded_events: Vec::new(),
            record_start_sample: None,
            playback_queue: Vec::new(),
            playback_cursor: 0,
            playback_start_sample: 0,
            active_midi_notes: [false; 128],
            scratch_l: vec![0.0; 1024],
            scratch_r: vec![0.0; 1024],
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: f32) {
        if !sample_rate.is_finite() || sample_rate < 8000.0 {
            return;
        }
        if (self.sample_rate - sample_rate).abs() > 1.0 {
            self.sample_rate = sample_rate;
            self.synth.set_sample_rate(sample_rate);
            self.fx.set_sample_rate(sample_rate);
            let prev_pkg = self.active_music_package.clone();
            let prev_summary = self.arranger.summary();
            let mut next_arr = MusicStudioArrangerEngine::new(sample_rate);
            next_arr.set_master_gain_db(self.params.volume_db);
            if let Some(pkg) = prev_pkg {
                next_arr.load_package(pkg);
            }
            self.arranger = next_arr;
            if prev_summary.loaded {
                self.restore_arranger_state(&prev_summary);
            }
            self.telemetry.sample_rate = sample_rate as u32;
        }
    }

    pub fn note_on(&mut self, note: u8, raw_velocity: u8) {
        if raw_velocity == 0 {
            self.note_off(note);
            return;
        }
        let (vel, gain) = resolve_virtual_note_velocity(raw_velocity, &self.midi_config.velocity_curve);
        self.trigger_note_on(note, vel, gain);
    }

    fn trigger_note_on(&mut self, note: u8, velocity: u8, velocity_gain: f32) {
        let n = note.min(127);
        self.active_midi_notes[n as usize] = true;
        if self.arranger.has_loaded_package() {
            self.arranger.note_on_with_gain(n, velocity, velocity_gain);
        } else {
            self.synth.note_on_with_gain(
                n,
                velocity,
                velocity_gain,
                &self.params,
                &self.active_instrument,
                &self.pedals,
            );
        }
    }

    pub fn note_off(&mut self, note: u8) {
        let n = note.min(127);
        self.active_midi_notes[n as usize] = false;
        if self.arranger.has_loaded_package() {
            self.arranger.note_off(n, self.pedals.sustain >= 0.5);
        } else {
            self.synth.note_off(n, &self.params, &self.pedals);
        }
    }

    pub fn all_notes_off(&mut self) {
        self.active_midi_notes = [false; 128];
        self.arranger.all_notes_off();
        self.synth.all_notes_off();
    }

    pub fn set_pedal(&mut self, pedal: &str, value: f32) {
        let prev = self.pedals.clone();
        apply_pedal_value(&mut self.pedals, pedal, value);
        if prev.sustain >= 0.5 && self.pedals.sustain < 0.5 {
            self.arranger.release_unsustained();
        }
        self.synth.update_pedals(&self.pedals, &prev, &self.params);
        self.telemetry.pedals = self.pedals.clone();
    }

    pub fn set_params(&mut self, params: EngineParams) {
        self.arranger.set_master_gain_db(params.volume_db);
        self.params = params;
    }

    pub fn set_midi_config(&mut self, config: MidiConfig) {
        self.midi_config = config;
    }

    pub fn select_instrument(&mut self, instrument_id: &str) -> Result<EngineSnapshot, String> {
        let found = self
            .instruments
            .iter()
            .find(|i| i.id == instrument_id)
            .cloned()
            .ok_or_else(|| format!("Instrument '{}' not found", instrument_id))?;
        self.active_instrument = found.clone();
        self.params = found.default_params.clone();
        if let Some(p) = self.presets.iter().find(|p| p.instrument_id == found.id) {
            self.active_preset_id = p.id.clone();
            self.params = p.params.clone();
        }
        Ok(self.snapshot())
    }

    pub fn select_preset(&mut self, preset_id: &str) -> Result<EngineSnapshot, String> {
        let preset = self
            .presets
            .iter()
            .find(|p| p.id == preset_id)
            .cloned()
            .ok_or_else(|| format!("Preset '{}' not found", preset_id))?;
        if let Some(inst) = self
            .instruments
            .iter()
            .find(|i| i.id == preset.instrument_id)
            .cloned()
        {
            self.active_instrument = inst;
        }
        self.active_preset_id = preset.id.clone();
        self.params = preset.params.clone();
        Ok(self.snapshot())
    }

    pub fn morph_ab(
        &mut self,
        preset_a_id: &str,
        preset_b_id: &str,
        t: f32,
    ) -> Result<EngineParams, String> {
        let a = self
            .presets
            .iter()
            .find(|p| p.id == preset_a_id)
            .ok_or_else(|| format!("Preset A '{}' not found", preset_a_id))?;
        let b = self
            .presets
            .iter()
            .find(|p| p.id == preset_b_id)
            .ok_or_else(|| format!("Preset B '{}' not found", preset_b_id))?;
        let morphed = morph_engine_params(&a.params, &b.params, t);
        self.preset_b_id = Some(preset_b_id.to_string());
        self.params = morphed.clone();
        Ok(morphed)
    }

    pub fn save_preset(&mut self, name: &str, category: &str) -> Result<PresetData, String> {
        let clean_name = name.trim();
        if clean_name.is_empty() {
            return Err("Preset name cannot be empty".to_string());
        }
        let slug: String = clean_name
            .to_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        let preset = PresetData {
            id: format!("user_{}_{}", self.active_instrument.id, slug),
            name: clean_name.to_string(),
            instrument_id: self.active_instrument.id.clone(),
            category: if category.trim().is_empty() {
                "User".to_string()
            } else {
                category.trim().to_string()
            },
            description: "User preset".to_string(),
            params: self.params.clone(),
            is_factory: false,
        };
        self.presets.retain(|p| p.id != preset.id);
        self.presets.push(preset.clone());
        self.active_preset_id = preset.id.clone();
        Ok(preset)
    }

    pub fn process_midi_bytes(&mut self, bytes: &[u8]) {
        if let Some(ev) = parse_midi_message(bytes) {
            if self.telemetry.midi_transport.is_recording {
                let start = self.record_start_sample.unwrap_or(self.sample_clock);
                let elapsed_samples = self.sample_clock.saturating_sub(start);
                let elapsed_ms = ((elapsed_samples as f64 / self.sample_rate as f64) * 1000.0) as u64;
                self.recorded_events.push((elapsed_ms, ev.clone()));
                self.telemetry.midi_transport.recorded_events_count = self.recorded_events.len();
            }
            self.dispatch_midi_event(&ev, true);
        }
    }

    pub fn dispatch_midi_event(&mut self, ev: &MidiEngineEvent, allow_cc_learn: bool) {
        let cfg = self.midi_config.clone();
        match ev {
            MidiEngineEvent::NoteOn {
                note,
                velocity,
                channel,
            } => {
                if cfg.channel != 0 && cfg.channel != *channel && !cfg.microtonal_multichannel {
                    return;
                }
                let (raw_note, channel_delta) = if cfg.microtonal_multichannel {
                    let offset = compute_microtonal_channel_offset(*note, *channel, cfg.channel);
                    let delta = (offset - (*note & 0x7F) as i32) / 128;
                    (offset.rem_euclid(128) as u8, delta)
                } else {
                    (*note, 0)
                };
                if let Some(mapped_note) = apply_transpose_and_range(raw_note, &cfg) {
                    if cfg.microtonal_multichannel && channel_delta != 0 {
                        let entry = self
                            .params
                            .note_edit
                            .entry(mapped_note)
                            .or_insert_with(NoteEditOffset::default);
                        entry.detune_cents = (channel_delta as f32) * (100.0 / 16.0);
                    }
                    let (mapped_vel, velocity_gain) =
                        apply_velocity_curve_with_gain(*velocity, &cfg.velocity_curve);
                    self.telemetry.last_midi_note = Some(mapped_note);
                    self.telemetry.last_midi_velocity = Some(mapped_vel);
                    self.trigger_note_on(mapped_note, mapped_vel, velocity_gain);
                }
            }
            MidiEngineEvent::NoteOff { note, channel } => {
                if cfg.channel != 0 && cfg.channel != *channel && !cfg.microtonal_multichannel {
                    return;
                }
                let raw_note = if cfg.microtonal_multichannel {
                    compute_microtonal_channel_offset(*note, *channel, cfg.channel)
                        .rem_euclid(128) as u8
                } else {
                    *note
                };
                if let Some(mapped_note) = apply_transpose_and_range(raw_note, &cfg) {
                    self.note_off(mapped_note);
                }
            }
            MidiEngineEvent::ControlChange { cc, value, .. } => {
                if allow_cc_learn {
                    if let Some(param_path) = self.telemetry.midi_learn_target.take() {
                        let (min, max) = default_cc_range(&param_path);
                        self.midi_config
                            .cc_mappings
                            .retain(|m| m.param_path != param_path);
                        self.midi_config.cc_mappings.push(MidiCcMapping {
                            cc: *cc,
                            param_path,
                            min,
                            max,
                        });
                    }
                }
                let norm = (*value as f32 / 127.0).clamp(0.0, 1.0);
                match *cc {
                    64 => self.set_pedal("sustain", norm),
                    66 => self.set_pedal("sostenuto", norm),
                    67 => self.set_pedal("soft", norm),
                    69 => self.set_pedal("harmonic", norm),
                    120 | 123 => self.all_notes_off(),
                    _ => {
                        let mapped = evaluate_cc_mapping(*cc, *value, &self.midi_config.cc_mappings);
                        for (path, val) in mapped {
                            apply_cc_param(&mut self.params, &path, val);
                        }
                    }
                }
            }
            MidiEngineEvent::PitchBend { value_14bit, .. } => {
                let norm = ((*value_14bit as f32 - 8192.0) / 8192.0).clamp(-1.0, 1.0);
                let base_diapason = 440.0;
                self.params.tuning.diapason_hz =
                    (base_diapason * 2.0_f32.powf((norm * 2.0) / 12.0)).clamp(380.0, 500.0);
            }
            MidiEngineEvent::Aftertouch { .. } | MidiEngineEvent::ProgramChange { .. } => {}
        }
    }

    pub fn unload_arranger_package(&mut self) -> MusicPackageSummary {
        self.arranger.unload_package();
        self.active_music_package = None;
        self.active_sty_sources = None;
        self.arranger_state()
    }

    pub fn load_music_package_bytes(
        &mut self,
        file_name: &str,
        file_path: &str,
        bytes: &[u8],
    ) -> Result<MusicPackageSummary, String> {
        let mut pkg = parse_music_bytes(file_name, file_path, bytes)?;
        self.apply_user_imported_instruments(&mut pkg);
        self.active_sty_sources = None;
        self.install_loaded_package(pkg)
    }

    pub fn load_sty_files_bytes(
        &mut self,
        files: Vec<(String, Vec<u8>)>,
    ) -> Result<MusicPackageSummary, String> {
        let (sf_name, sf_bytes) = self.active_soundfont.clone().ok_or_else(|| {
            "Nenhum SoundFont (.sf2) carregado no navegador. Importe um arquivo .SF2 no Mixer antes de carregar .STY."
                .to_string()
        })?;
        let mut pkg = build_sty_package_from_bytes(&files, &sf_name, sf_bytes)?;
        self.apply_user_imported_instruments(&mut pkg);
        self.active_sty_sources = Some(files);
        self.install_loaded_package(pkg)
    }

    pub fn load_kontakt_package_bytes(
        &mut self,
        nkm_name: &str,
        nkm_path: &str,
        nkm_bytes: &[u8],
        companion_samples: &HashMap<String, Vec<u8>>,
        companion_styles: &[(String, Vec<u8>)],
    ) -> Result<MusicPackageSummary, String> {
        let mut pkg = build_kontakt_package_from_memory(
            nkm_name,
            nkm_path,
            nkm_bytes,
            companion_samples,
            companion_styles,
        )?;
        self.apply_user_imported_instruments(&mut pkg);
        self.active_sty_sources = None;
        self.install_loaded_package(pkg)
    }

    pub fn load_soundfont_bytes(
        &mut self,
        file_name: &str,
        bytes: Vec<u8>,
    ) -> Result<MusicPackageSummary, String> {
        // Validate SF2 before storing
        let _ = crate::soundfont::SoundFontBank::from_bytes(file_name, bytes.clone())?;
        self.active_soundfont = Some((file_name.to_string(), bytes.clone()));

        if let Some(sty_files) = self.active_sty_sources.clone() {
            let mut pkg = build_sty_package_from_bytes(&sty_files, file_name, bytes)?;
            self.apply_user_imported_instruments(&mut pkg);
            return self.install_loaded_package(pkg);
        }

        if let Some(current_pkg) = self.active_music_package.clone() {
            let mut rebuilt =
                rebuild_package_with_soundfont_bytes(&current_pkg, file_name, bytes)?;
            self.apply_user_imported_instruments(&mut rebuilt);
            return self.install_loaded_package(rebuilt);
        }

        Ok(self.arranger_state())
    }

    pub fn import_instrument_bytes(
        &mut self,
        file_name: &str,
        bytes: &[u8],
        assign_upper1: bool,
    ) -> Result<MusicPackageSummary, String> {
        let next_idx = self
            .active_music_package
            .as_ref()
            .map(|p| p.instruments.len())
            .unwrap_or(0);
        let inst = parse_instrument_bytes(file_name, bytes, next_idx)?;
        self.user_imported_instruments.push(inst.clone());
        self.arranger.add_imported_instrument(inst, assign_upper1);
        Ok(self.arranger_state())
    }

    fn apply_user_imported_instruments(&self, pkg: &mut LoadedMusicPackage) {
        for user_inst in &self.user_imported_instruments {
            let mut cloned = user_inst.clone();
            cloned.index = pkg.instruments.len();
            pkg.instruments.push(cloned);
        }
    }

    fn install_loaded_package(
        &mut self,
        pkg: LoadedMusicPackage,
    ) -> Result<MusicPackageSummary, String> {
        let arc = Arc::new(pkg);
        self.arranger.load_package(Arc::clone(&arc));
        self.active_music_package = Some(arc);
        Ok(self.arranger_state())
    }

    pub fn set_arranger_section(
        &mut self,
        section_name: &str,
        immediate: bool,
    ) -> MusicPackageSummary {
        self.arranger.set_section(section_name, immediate);
        self.arranger_state()
    }

    pub fn set_arranger_transport(
        &mut self,
        playing: bool,
        sync_start: Option<bool>,
        bpm: Option<f32>,
        auto_fill: Option<bool>,
        tempo_locked: Option<bool>,
    ) -> MusicPackageSummary {
        if let Some(af) = auto_fill {
            self.arranger.set_auto_fill(af);
        }
        if let Some(tl) = tempo_locked {
            self.arranger.set_tempo_locked(tl);
        }
        self.arranger.set_transport(playing, sync_start, bpm);
        self.arranger_state()
    }

    pub fn set_arranger_style(&mut self, style_index: usize) -> MusicPackageSummary {
        self.arranger.set_style(style_index);
        self.arranger_state()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_arranger_voice(
        &mut self,
        slot: &str,
        instrument_index: Option<usize>,
        split_key: Option<u8>,
        split_enabled: Option<bool>,
        chord_scan_lower: Option<bool>,
        chord_scan_upper: Option<bool>,
        upper_octave: Option<i8>,
        transpose: Option<i8>,
        chord_mode: Option<&str>,
    ) -> MusicPackageSummary {
        self.arranger.set_keyboard_voice(
            slot,
            instrument_index,
            split_key,
            split_enabled,
            chord_scan_lower,
            chord_scan_upper,
            upper_octave,
            transpose,
            chord_mode,
        );
        self.arranger_state()
    }

    pub fn set_arranger_chord(&mut self, root_pc: u8, quality: &str) -> MusicPackageSummary {
        self.arranger.set_chord(root_pc, quality);
        self.arranger_state()
    }

    pub fn set_arranger_track_volume(
        &mut self,
        track_index: usize,
        volume: f32,
    ) -> MusicPackageSummary {
        self.arranger.set_track_volume(track_index, volume);
        self.arranger_state()
    }

    pub fn set_arranger_track_instrument(
        &mut self,
        track_index: usize,
        instrument_index: Option<usize>,
    ) -> MusicPackageSummary {
        self.arranger
            .set_track_instrument(track_index, instrument_index);
        self.arranger_state()
    }

    pub fn apply_arranger_ots(&mut self, ots_index: usize) -> MusicPackageSummary {
        self.arranger.apply_ots(ots_index);
        self.arranger_state()
    }

    pub fn reset_arranger_instruments(&mut self) -> MusicPackageSummary {
        self.arranger.reset_instruments();
        self.arranger_state()
    }

    pub fn restore_arranger_state(&mut self, state: &MusicPackageSummary) {
        self.arranger.set_transport(false, Some(false), None);
        self.arranger.set_style(state.active_style_index);
        self.arranger.set_section(&state.active_section, true);
        self.arranger.set_auto_fill(state.auto_fill);
        self.arranger.set_tempo_locked(state.tempo_locked);
        self.arranger
            .set_transport(false, Some(state.sync_start), Some(state.bpm));
        for (slot, index) in [
            ("upper1", Some(state.upper1_instrument)),
            ("upper2", state.upper2_instrument),
            ("lower", state.lower_instrument),
        ] {
            self.arranger.set_keyboard_voice(
                slot,
                index,
                Some(state.split_key),
                Some(state.split_enabled),
                Some(state.chord_scan_lower),
                Some(state.chord_scan_upper),
                Some(state.upper_octave),
                Some(state.transpose),
                Some(&state.chord_mode),
            );
        }
        for slot in 0..8 {
            self.arranger
                .set_track_volume(slot, state.track_volumes[slot]);
            self.arranger
                .set_track_instrument(slot, state.track_instruments[slot]);
        }
        self.arranger.all_notes_off();
    }

    pub fn play_demo_midi(&mut self) -> MidiTransportState {
        let seq = generate_demo_midi_sequence();
        self.start_midi_playback(seq, "Demo Performance".to_string())
    }

    pub fn play_recorded_midi(&mut self) -> MidiTransportState {
        if self.recorded_events.is_empty() {
            return self.telemetry.midi_transport.clone();
        }
        let seq = self.recorded_events.clone();
        self.start_midi_playback(seq, "Recorded Performance".to_string())
    }

    fn start_midi_playback(
        &mut self,
        seq: Vec<(u64, MidiEngineEvent)>,
        name: String,
    ) -> MidiTransportState {
        self.all_notes_off();
        self.playback_queue = seq;
        self.playback_cursor = 0;
        self.playback_start_sample = self.sample_clock;
        self.telemetry.midi_transport.is_playing = !self.playback_queue.is_empty();
        self.telemetry.midi_transport.current_track_name = Some(name);
        self.telemetry.midi_transport.clone()
    }

    pub fn stop_midi_transport(&mut self) -> MidiTransportState {
        self.playback_queue.clear();
        self.playback_cursor = 0;
        self.telemetry.midi_transport.is_playing = false;
        self.telemetry.midi_transport.is_recording = false;
        self.record_start_sample = None;
        self.all_notes_off();
        self.telemetry.midi_transport.clone()
    }

    pub fn toggle_midi_record(&mut self) -> MidiTransportState {
        let next = !self.telemetry.midi_transport.is_recording;
        self.telemetry.midi_transport.is_recording = next;
        if next {
            self.recorded_events.clear();
            self.record_start_sample = Some(self.sample_clock);
            self.telemetry.midi_transport.recorded_events_count = 0;
        } else {
            self.record_start_sample = None;
        }
        self.telemetry.midi_transport.clone()
    }

    pub fn set_midi_playback_speed(&mut self, speed: f32) -> MidiTransportState {
        self.telemetry.midi_transport.playback_speed = speed.clamp(0.25, 2.0);
        self.telemetry.midi_transport.clone()
    }

    pub fn arm_midi_cc_learn(&mut self, param_path: Option<String>) -> Option<String> {
        self.telemetry.midi_learn_target = param_path.clone();
        param_path
    }

    /// Renders a stereo block of `out_l.len().min(out_r.len())` frames with zero heap allocations
    /// in the steady state, using the exact same DSP paths as the desktop CPAL callback.
    pub fn render_block(&mut self, out_l: &mut [f32], out_r: &mut [f32]) {
        let frames = out_l.len().min(out_r.len());
        if frames == 0 {
            return;
        }

        // 1. Advance scheduled MIDI playback events using the deterministic sample clock.
        if self.telemetry.midi_transport.is_playing && !self.playback_queue.is_empty() {
            let speed = self.telemetry.midi_transport.playback_speed.max(0.25) as f64;
            let block_end_sample = self.sample_clock + frames as u64;
            let elapsed_ms =
                ((block_end_sample.saturating_sub(self.playback_start_sample)) as f64
                    / self.sample_rate as f64)
                    * 1000.0
                    * speed;
            while self.playback_cursor < self.playback_queue.len() {
                let (ev_ms, _) = &self.playback_queue[self.playback_cursor];
                if (*ev_ms as f64) <= elapsed_ms {
                    let ev = self.playback_queue[self.playback_cursor].1.clone();
                    self.playback_cursor += 1;
                    self.dispatch_midi_event(&ev, false);
                } else {
                    break;
                }
            }
            if self.playback_cursor >= self.playback_queue.len() {
                self.telemetry.midi_transport.is_playing = false;
                self.playback_queue.clear();
                self.playback_cursor = 0;
            }
        }

        // 2. Render active DSP engine (Arranger when package loaded, else Physical Piano + FX).
        if self.scratch_l.len() < frames {
            self.scratch_l.resize(frames, 0.0);
            self.scratch_r.resize(frames, 0.0);
        }
        let buf_l = &mut self.scratch_l[..frames];
        let buf_r = &mut self.scratch_r[..frames];

        if self.arranger.has_loaded_package() {
            self.arranger.set_master_gain_db(self.params.volume_db);
            self.arranger.process_block(buf_l, buf_r);
        } else {
            self.synth
                .process_block(buf_l, buf_r, &self.params, &self.pedals);
            self.fx.process_block(buf_l, buf_r, &self.params);
        }

        // 3. Copy to output and compute metering.
        let mut peak_l = 0.0_f32;
        let mut peak_r = 0.0_f32;
        let mut sum_sq_l = 0.0_f32;
        let mut sum_sq_r = 0.0_f32;
        for i in 0..frames {
            let l = if buf_l[i].is_finite() { buf_l[i] } else { 0.0 };
            let r = if buf_r[i].is_finite() { buf_r[i] } else { 0.0 };
            out_l[i] = l;
            out_r[i] = r;
            peak_l = peak_l.max(l.abs());
            peak_r = peak_r.max(r.abs());
            sum_sq_l += l * l;
            sum_sq_r += r * r;
        }

        self.sample_clock = self.sample_clock.saturating_add(frames as u64);
        self.telemetry.peak_l = peak_l;
        self.telemetry.peak_r = peak_r;
        self.telemetry.rms_l = (sum_sq_l / frames as f32).sqrt();
        self.telemetry.rms_r = (sum_sq_r / frames as f32).sqrt();
        self.telemetry.buffer_size = frames;
        self.telemetry.sample_rate = self.sample_rate as u32;
        self.telemetry.latency_ms = (frames as f32 / self.sample_rate) * 1000.0;
        self.telemetry.active_voices = if self.arranger.has_loaded_package() {
            self.arranger.active_notes().len()
        } else {
            self.synth.active_voice_count()
        };
        self.telemetry.pedals = self.pedals.clone();
    }

    pub fn active_notes_vec(&self) -> Vec<u8> {
        let mut out = Vec::new();
        for (idx, &on) in self.active_midi_notes.iter().enumerate() {
            if on {
                out.push(idx as u8);
            }
        }
        out
    }

    pub fn telemetry(&mut self) -> EngineTelemetry {
        self.telemetry.active_notes = self.active_notes_vec();
        self.telemetry.clone()
    }

    pub fn snapshot(&self) -> EngineSnapshot {
        EngineSnapshot {
            active_instrument_id: self.active_instrument.id.clone(),
            active_preset_id: self.active_preset_id.clone(),
            preset_b_id: self.preset_b_id.clone(),
            params: self.params.clone(),
            midi_config: self.midi_config.clone(),
            instruments: self.instruments.clone(),
            presets: self.presets.clone(),
        }
    }

    pub fn arranger_state(&self) -> MusicPackageSummary {
        self.arranger.summary()
    }

    /// Exports a deterministic stereo 32-bit float WAV buffer using the exact synthesis + effects pipeline.
    pub fn export_demo_wav_bytes(&self, sample_rate: u32) -> Result<Vec<u8>, String> {
        let sr = sample_rate.max(8000);
        let mut synth = PianoSynthEngine::new(sr as f32);
        let mut fx = EffectsChain::new(sr as f32);
        let params = self.params.clone();
        let inst = self.active_instrument.clone();
        let pedals = PedalState {
            sustain: 0.75,
            ..PedalState::default()
        };

        let chord: [u8; 5] = [48, 60, 64, 67, 72];
        let total_frames = (sr as usize) * 3;
        let block = 256;
        let mut buf_l = vec![0.0_f32; block];
        let mut buf_r = vec![0.0_f32; block];

        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: sr,
            bits_per_sample: 32,
            sample_format: hound::SampleFormat::Float,
        };
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = hound::WavWriter::new(&mut cursor, spec)
                .map_err(|e| format!("Failed to initialize WAV writer: {e}"))?;

            let mut rendered = 0;
            while rendered < total_frames {
                for (i, &note) in chord.iter().enumerate() {
                    let trigger_at = i * (sr as usize / 10);
                    if rendered <= trigger_at && trigger_at < rendered + block {
                        synth.note_on(note, 86, &params, &inst, &pedals);
                    }
                }
                let n = block.min(total_frames - rendered);
                synth.process_block(&mut buf_l[..n], &mut buf_r[..n], &params, &pedals);
                fx.process_block(&mut buf_l[..n], &mut buf_r[..n], &params);
                for i in 0..n {
                    writer
                        .write_sample(buf_l[i])
                        .map_err(|e| format!("WAV write L failed: {e}"))?;
                    writer
                        .write_sample(buf_r[i])
                        .map_err(|e| format!("WAV write R failed: {e}"))?;
                }
                rendered += n;
            }
            writer
                .finalize()
                .map_err(|e| format!("WAV finalize failed: {e}"))?;
        }
        Ok(cursor.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_engine_renders_physical_piano_and_exports_wav() {
        let mut eng = PortableAudioEngine::new(48_000.0);
        eng.note_on(60, 96);
        let mut out_l = vec![0.0_f32; 512];
        let mut out_r = vec![0.0_f32; 512];
        eng.render_block(&mut out_l, &mut out_r);
        let peak = out_l
            .iter()
            .chain(out_r.iter())
            .fold(0.0_f32, |acc, &s| acc.max(s.abs()));
        assert!(peak > 0.001, "expected audible piano output, got peak={peak}");
        assert!(out_l.iter().all(|s| s.is_finite()));
        assert!(out_r.iter().all(|s| s.is_finite()));

        let wav = eng.export_demo_wav_bytes(44_100).expect("export wav bytes");
        assert!(wav.len() > 44);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
    }

    #[test]
    fn portable_engine_block_partition_parity_44100_and_48000() {
        for &sr in &[44_100.0_f32, 48_000.0_f32] {
            let mut eng_128 = PortableAudioEngine::new(sr);
            let mut eng_512 = PortableAudioEngine::new(sr);
            eng_128.note_on(64, 90);
            eng_512.note_on(64, 90);

            let total = 2048;
            let mut l128 = vec![0.0_f32; total];
            let mut r128 = vec![0.0_f32; total];
            for off in (0..total).step_by(128) {
                eng_128.render_block(&mut l128[off..off + 128], &mut r128[off..off + 128]);
            }

            let mut l512 = vec![0.0_f32; total];
            let mut r512 = vec![0.0_f32; total];
            for off in (0..total).step_by(512) {
                eng_512.render_block(&mut l512[off..off + 512], &mut r512[off..off + 512]);
            }

            let max_diff = l128
                .iter()
                .zip(l512.iter())
                .chain(r128.iter().zip(r512.iter()))
                .fold(0.0_f32, |acc, (&a, &b)| acc.max((a - b).abs()));
            assert!(
                max_diff < 1e-4,
                "block partition mismatch at {sr} Hz: max_diff={max_diff}"
            );
        }
    }

    #[test]
    fn portable_engine_midi_bytes_cc_learn_and_pedals() {
        let mut eng = PortableAudioEngine::new(48_000.0);
        eng.arm_midi_cc_learn(Some("reverb.mix".to_string()));
        // CC 74 value 127 -> learns CC 74 -> reverb.mix = 1.0
        eng.process_midi_bytes(&[0xB0, 74, 127]);
        assert!(eng.telemetry.midi_learn_target.is_none());
        assert!((eng.params.reverb.mix - 1.0).abs() < 1e-3);
        // Sustain CC 64
        eng.process_midi_bytes(&[0xB0, 64, 127]);
        assert!((eng.pedals.sustain - 1.0).abs() < 1e-3);
    }
}
