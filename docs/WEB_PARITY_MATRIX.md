# Web vs Desktop Feature & IPC Parity Matrix

> Reference baseline: commit `0125f87` (Linux x86-64 Tauri desktop)  
> Web runtime: `crates/music-studio-core` + `crates/music-studio-wasm` (Wasm32) + `src/audio/musicStudioWorklet.ts` (Web Audio `AudioWorklet`)

| Operation / Capability | Desktop (Tauri) | Web (Wasm + AudioWorklet) | Verification / Evidence | Browser Notes & Alternatives |
| --- | --- | --- | --- | --- |
| Physical Piano Synth + 10 FX + 10 Reverbs | `APPROVED` (CPAL) | `SUPPORTED` (AudioWorklet Wasm) | `engine::tests`, `tests/unit/wasm_parity.test.ts` (44.1/48 kHz, 128 vs 512 parity `< 1e-4`) | AudioContext unlocks on first user gesture (`pointerdown`/`keydown`). |
| PiangoTech `.Music` single file import | `APPROVED` (zenity + `parse_music_file`) | `SUPPORTED` (`<input type="file">` + `parse_music_bytes`) | `WasmStudioEngine::load_music_package_bytes` | Local user files stay on-device; invalid files report explicit error. |
| PiangoTech `.Music` temporary folder import (`Pasta .Music` + `×` clear) | `APPROVED` | `SUPPORTED` (`webkitdirectory`) | `WebEngineAdapter::pickMusicFolderDialog` | Temporary per session; clearing or reloading restores default state. |
| Yamaha `.STY` single / multi / folder import | `APPROVED` (auto system SF2) | `SUPPORTED` (`build_sty_package_from_bytes`) | `WasmStudioEngine::load_sty_files_packed` | Browser cannot read `/usr/share/sounds/sf2/`; user imports a local `.sf2` in Mixer first (explicit error if missing). |
| SoundFont `.SF2` import & swap | `APPROVED` (`SoundFontBank::open`) | `SUPPORTED` (`SoundFontBank::from_bytes` + IndexedDB cache) | `WasmStudioEngine::load_soundfont_bytes` | Cached in IndexedDB when quota permits; quota errors fall back to RAM-only session. |
| Standalone `.Instrument` import | `APPROVED` | `SUPPORTED` (`parse_instrument_bytes`) | `WasmStudioEngine::import_instrument_bytes` | Supports multi-file selection. |
| Modo NKM/NKI (`Importar um NKM/NKI` & `Importar múltiplos NKM/NKI`) | `APPROVED` (`build_nkm/nki_package`) | `SUPPORTED` (`webkitdirectory` + `build_nkm/nki_package_from_memory`) | `discoverNKM/NKIBundlesInFiles` + `WasmStudioEngine::load_nkm/nki_package_packed` | Preserves `webkitRelativePath` to pair `.nkm`/`.nki` with `.ncw`/`.wav` and companion `.STY`. |
| Arranger transport, sections, BPM, Tempo Lock, Sync Start, Auto Fill, Chords, Split, Upper/Lower, OTS, Mixer, Reset | `APPROVED` | `SUPPORTED` (same `MusicStudioArrangerEngine`) | Shared `PortableAudioEngine` in `crates/music-studio-core/src/engine.rs` | Identical Rust arranger implementation. |
| Presets (310 factory), 62 Instruments, A/B Morphing, Save User Preset | `APPROVED` | `SUPPORTED` | `tests/unit/wasm_parity.test.ts` | User presets persist in IndexedDB via `Salvar configuração atual`. |
| Save / Restore / Clear Configuration | `APPROVED` (atomic JSON on disk) | `SUPPORTED` (versioned IndexedDB + SHA-256 asset validation) | `src/services/webStorage.ts` | Handles `QuotaExceededError` and missing/changed assets cleanly. |
| MIDI Input Devices, Velocity Curve, Transpose, 16ch Microtonal, Pedals, Pitch Bend, CC Learn | `APPROVED` (`midir`) | `SUPPORTED` (Web MIDI API + shared `parse_midi_message`) | `src/services/webMidi.ts`, `tests/unit/wasm_parity.test.ts` | Web MIDI requires HTTPS/localhost and Chromium-based browser; Firefox/Safari fall back gracefully to Virtual + PC keyboard. |
| MIDI Demo Playback, Recording & Speed Control | `APPROVED` | `SUPPORTED` (sample-clock scheduler in Wasm) | `PortableAudioEngine` | Deterministic sample-accurate scheduling without worker threads. |
| Offline WAV Export | `APPROVED` (disk file) | `SUPPORTED` (32-bit float RIFF/WAVE `Blob` download) | `WasmStudioEngine::export_demo_wav_bytes` + `tests/unit/wasm_parity.test.ts` | Identical Rust synth + FX + `hound` encoder. |
| Audio Buffer Size Selector | `APPROVED` (strict 256/512/1024) | `LIMITED` (observed 128-frame AudioWorklet quantum) | `ArrangerTopbar.tsx` shows `128 buf (Web)` disabled with tooltip | Browser Web Audio API fixes AudioWorklet render quantum to 128 frames. |
| Keyboard Shortcuts (`F1`–`F12`, `Ctrl+F9`–`F12`) | `APPROVED` | `SUPPORTED` (with browser caveat) | `App.tsx` + `StudioComponents.test.tsx` | Browsers may reserve `F11`/`F12`/`Ctrl+F*`; all actions remain clickable in the UI. |
| Duplicate Style Scan & Quarantine | `APPROVED` (filesystem quarantine) | `LIMITED` (read-only session library report) | `WebEngineAdapter::scanStyleDuplicates` | Browsers cannot delete/move arbitrary host files; use desktop app for host disk cleanup. |
| Window Reveal (`showMainWindow`) | `APPROVED` (WebKitGTK) | `N/A` (no-op) | `WebEngineAdapter::showMainWindow` | Browser DOM is immediately visible. |
