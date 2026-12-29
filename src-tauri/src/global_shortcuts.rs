use crate::audio::AudioEngineManager;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalShortcutsStatus {
    pub enabled: bool,
    pub supported: bool,
    pub backend: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Copy)]
enum ShortcutAction {
    TogglePlay,
    Section(&'static str),
}

struct ActiveListener {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

pub struct GlobalShortcutsManager {
    active: Mutex<Option<ActiveListener>>,
}

impl GlobalShortcutsManager {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }

    pub fn status(&self) -> GlobalShortcutsStatus {
        let enabled = self.active.lock().is_some();
        build_status(enabled)
    }

    pub fn set_enabled(
        &self,
        enabled: bool,
        app: AppHandle,
        engine: Arc<AudioEngineManager>,
    ) -> Result<GlobalShortcutsStatus, String> {
        let mut guard = self.active.lock();
        if !enabled {
            if let Some(mut listener) = guard.take() {
                listener.stop.store(true, Ordering::Release);
                if let Some(handle) = listener.handle.take() {
                    let _ = handle.join();
                }
            }
            return Ok(build_status(false));
        }

        if guard.is_some() {
            return Ok(build_status(true));
        }

        let stop = Arc::new(AtomicBool::new(false));
        let handle = start_platform_listener(Arc::clone(&stop), app, engine)?;
        *guard = Some(ActiveListener {
            stop,
            handle: Some(handle),
        });
        Ok(build_status(true))
    }

    pub fn stop(&self) {
        let mut guard = self.active.lock();
        if let Some(mut listener) = guard.take() {
            listener.stop.store(true, Ordering::Release);
            if let Some(handle) = listener.handle.take() {
                let _ = handle.join();
            }
        }
    }
}

fn dispatch_shortcut_action(
    action: ShortcutAction,
    app: &AppHandle,
    engine: &Arc<AudioEngineManager>,
) {
    let summary = match action {
        ShortcutAction::TogglePlay => {
            let current = engine.arranger_state();
            if !current.loaded {
                return;
            }
            engine.set_arranger_transport(!current.rhythm_playing, None, None, None, None)
        }
        ShortcutAction::Section(section_name) => {
            let current = engine.arranger_state();
            if !current.loaded {
                return;
            }
            let style = current
                .styles
                .get(current.active_style_index)
                .or_else(|| current.styles.first());
            if let Some(st) = style {
                if !st.sections.iter().any(|s| s == section_name) {
                    return;
                }
            }
            let immediate = !current.rhythm_playing;
            engine.set_arranger_section(section_name, immediate)
        }
    };
    let _ = app.emit("studio:global-shortcut-summary", &summary);
}

#[cfg(target_os = "linux")]
fn build_status(enabled: bool) -> GlobalShortcutsStatus {
    let is_wayland = std::env::var("XDG_SESSION_TYPE")
        .map(|v| v.eq_ignore_ascii_case("wayland"))
        .unwrap_or(false);
    GlobalShortcutsStatus {
        enabled,
        supported: true,
        backend: if is_wayland {
            "X11/XWayland".to_string()
        } else {
            "X11".to_string()
        },
        note: if is_wayland {
            Some(
                "Sessão Wayland detectada: atalhos globais funcionam em X11/XWayland; janelas nativas Wayland podem bloquear teclas globais."
                    .to_string(),
            )
        } else {
            None
        },
    }
}

#[cfg(target_os = "windows")]
fn build_status(enabled: bool) -> GlobalShortcutsStatus {
    GlobalShortcutsStatus {
        enabled,
        supported: true,
        backend: "Windows RegisterHotKey".to_string(),
        note: None,
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn build_status(_enabled: bool) -> GlobalShortcutsStatus {
    GlobalShortcutsStatus {
        enabled: false,
        supported: false,
        backend: "unsupported".to_string(),
        note: Some("Atalhos globais disponíveis apenas no Linux e Windows.".to_string()),
    }
}

#[cfg(target_os = "linux")]
unsafe extern "C" fn ignore_x11_error(
    _display: *mut x11::xlib::Display,
    _event: *mut x11::xlib::XErrorEvent,
) -> std::os::raw::c_int {
    0
}

#[cfg(target_os = "linux")]
fn start_platform_listener(
    stop: Arc<AtomicBool>,
    app: AppHandle,
    engine: Arc<AudioEngineManager>,
) -> Result<JoinHandle<()>, String> {
    use std::ptr;
    use std::sync::mpsc;
    use std::time::Duration;
    use x11::keysym;
    use x11::xlib;

    let (init_tx, init_rx) = mpsc::channel::<Result<(), String>>();
    let handle = std::thread::Builder::new()
        .name("piangotech-global-shortcuts-x11".to_string())
        .spawn(move || unsafe {
            let display = xlib::XOpenDisplay(ptr::null());
            if display.is_null() {
                let _ = init_tx.send(Err(
                    "Não foi possível conectar ao servidor X11 para atalhos globais.".to_string(),
                ));
                return;
            }
            xlib::XSetErrorHandler(Some(ignore_x11_error));
            let root = xlib::XDefaultRootWindow(display);

            let specs: &[(u32, u32, ShortcutAction)] = &[
                (keysym::XK_F1, 0, ShortcutAction::TogglePlay),
                (keysym::XK_F2, 0, ShortcutAction::Section("Intro 1")),
                (keysym::XK_F3, 0, ShortcutAction::Section("Intro 2")),
                (keysym::XK_F4, 0, ShortcutAction::Section("Intro 3")),
                (keysym::XK_F5, 0, ShortcutAction::Section("Variation 1")),
                (keysym::XK_F6, 0, ShortcutAction::Section("Variation 2")),
                (keysym::XK_F7, 0, ShortcutAction::Section("Variation 3")),
                (keysym::XK_F8, 0, ShortcutAction::Section("Variation 4")),
                (keysym::XK_F9, 0, ShortcutAction::Section("Fill 1")),
                (keysym::XK_F10, 0, ShortcutAction::Section("Fill 2")),
                (keysym::XK_F12, 0, ShortcutAction::Section("Fill 4")),
                (keysym::XK_1, 0, ShortcutAction::Section("Fill 1")),
                (keysym::XK_2, 0, ShortcutAction::Section("Fill 2")),
                (keysym::XK_3, 0, ShortcutAction::Section("Fill 3")),
                (keysym::XK_4, 0, ShortcutAction::Section("Fill 4")),
                (keysym::XK_KP_1, 0, ShortcutAction::Section("Fill 1")),
                (keysym::XK_KP_2, 0, ShortcutAction::Section("Fill 2")),
                (keysym::XK_KP_3, 0, ShortcutAction::Section("Fill 3")),
                (keysym::XK_KP_4, 0, ShortcutAction::Section("Fill 4")),
                (keysym::XK_F9, xlib::ControlMask, ShortcutAction::Section("Break")),
                (keysym::XK_F10, xlib::ControlMask, ShortcutAction::Section("Ending 1")),
                (keysym::XK_F11, xlib::ControlMask, ShortcutAction::Section("Ending 2")),
                (keysym::XK_F12, xlib::ControlMask, ShortcutAction::Section("Ending 3")),
            ];

            let ignore_masks: [u32; 4] = [
                0,
                xlib::LockMask,
                xlib::Mod2Mask,
                xlib::LockMask | xlib::Mod2Mask,
            ];

            let mut grabbed: Vec<(i32, u32, ShortcutAction)> = Vec::new();
            for &(sym, base_mod, action) in specs {
                let code = xlib::XKeysymToKeycode(display, sym as u64) as i32;
                if code == 0 {
                    continue;
                }
                for &extra in &ignore_masks {
                    xlib::XGrabKey(
                        display,
                        code,
                        base_mod | extra,
                        root,
                        0,
                        xlib::GrabModeAsync,
                        xlib::GrabModeAsync,
                    );
                }
                grabbed.push((code, base_mod, action));
            }
            xlib::XSync(display, 0);
            let _ = init_tx.send(Ok(()));

            let relevant_mask = xlib::ControlMask | xlib::ShiftMask | xlib::Mod1Mask | xlib::Mod4Mask;
            let mut ev: xlib::XEvent = std::mem::zeroed();
            while !stop.load(Ordering::Acquire) {
                while xlib::XPending(display) > 0 {
                    xlib::XNextEvent(display, &mut ev);
                    if ev.get_type() == xlib::KeyPress {
                        let key_ev = ev.key;
                        let code = key_ev.keycode as i32;
                        let state = key_ev.state & relevant_mask;
                        if let Some(&(_, _, action)) = grabbed
                            .iter()
                            .find(|&&(c, m, _)| c == code && m == state)
                        {
                            dispatch_shortcut_action(action, &app, &engine);
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(12));
            }

            for &(code, base_mod, _) in &grabbed {
                for &extra in &ignore_masks {
                    xlib::XUngrabKey(display, code, base_mod | extra, root);
                }
            }
            xlib::XSync(display, 0);
            xlib::XCloseDisplay(display);
        })
        .map_err(|e| format!("Falha ao iniciar thread de atalhos globais: {e}"))?;

    match init_rx.recv_timeout(Duration::from_secs(2)) {
        Ok(Ok(())) => Ok(handle),
        Ok(Err(e)) => Err(e),
        Err(_) => Err("Tempo esgotado ao inicializar atalhos globais X11.".to_string()),
    }
}

#[cfg(target_os = "windows")]
fn start_platform_listener(
    stop: Arc<AtomicBool>,
    app: AppHandle,
    engine: Arc<AudioEngineManager>,
) -> Result<JoinHandle<()>, String> {
    use std::ptr;
    use std::sync::mpsc;
    use std::time::Duration;

    #[repr(C)]
    struct POINT {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    struct MSG {
        hwnd: isize,
        message: u32,
        wparam: usize,
        lparam: isize,
        time: u32,
        pt: POINT,
    }

    extern "system" {
        fn RegisterHotKey(hwnd: isize, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: isize, id: i32) -> i32;
        fn PeekMessageW(
            lp_msg: *mut MSG,
            hwnd: isize,
            msg_filter_min: u32,
            msg_filter_max: u32,
            remove_msg: u32,
        ) -> i32;
    }

    const WM_HOTKEY: u32 = 0x0312;
    const PM_REMOVE: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_NOREPEAT: u32 = 0x4000;

    let (init_tx, init_rx) = mpsc::channel::<Result<(), String>>();
    let handle = std::thread::Builder::new()
        .name("piangotech-global-shortcuts-win32".to_string())
        .spawn(move || unsafe {
            let specs: &[(i32, u32, u32, ShortcutAction)] = &[
                (1, MOD_NOREPEAT, 0x70, ShortcutAction::TogglePlay), // F1
                (2, MOD_NOREPEAT, 0x71, ShortcutAction::Section("Intro 1")),
                (3, MOD_NOREPEAT, 0x72, ShortcutAction::Section("Intro 2")),
                (4, MOD_NOREPEAT, 0x73, ShortcutAction::Section("Intro 3")),
                (5, MOD_NOREPEAT, 0x74, ShortcutAction::Section("Variation 1")),
                (6, MOD_NOREPEAT, 0x75, ShortcutAction::Section("Variation 2")),
                (7, MOD_NOREPEAT, 0x76, ShortcutAction::Section("Variation 3")),
                (8, MOD_NOREPEAT, 0x77, ShortcutAction::Section("Variation 4")),
                (9, MOD_NOREPEAT, 0x78, ShortcutAction::Section("Fill 1")),
                (10, MOD_NOREPEAT, 0x79, ShortcutAction::Section("Fill 2")),
                (11, MOD_NOREPEAT, 0x7B, ShortcutAction::Section("Fill 4")),
                (12, MOD_NOREPEAT, 0x31, ShortcutAction::Section("Fill 1")), // 1
                (13, MOD_NOREPEAT, 0x32, ShortcutAction::Section("Fill 2")), // 2
                (14, MOD_NOREPEAT, 0x33, ShortcutAction::Section("Fill 3")), // 3
                (15, MOD_NOREPEAT, 0x34, ShortcutAction::Section("Fill 4")), // 4
                (16, MOD_NOREPEAT, 0x61, ShortcutAction::Section("Fill 1")), // Numpad 1
                (17, MOD_NOREPEAT, 0x62, ShortcutAction::Section("Fill 2")), // Numpad 2
                (18, MOD_NOREPEAT, 0x63, ShortcutAction::Section("Fill 3")), // Numpad 3
                (19, MOD_NOREPEAT, 0x64, ShortcutAction::Section("Fill 4")), // Numpad 4
                (20, MOD_CONTROL | MOD_NOREPEAT, 0x78, ShortcutAction::Section("Break")),
                (21, MOD_CONTROL | MOD_NOREPEAT, 0x79, ShortcutAction::Section("Ending 1")),
                (22, MOD_CONTROL | MOD_NOREPEAT, 0x7A, ShortcutAction::Section("Ending 2")),
                (23, MOD_CONTROL | MOD_NOREPEAT, 0x7B, ShortcutAction::Section("Ending 3")),
            ];

            let mut registered: Vec<(i32, ShortcutAction)> = Vec::new();
            for &(id, mods, vk, action) in specs {
                if RegisterHotKey(0, id, mods, vk) != 0 {
                    registered.push((id, action));
                }
            }
            let _ = init_tx.send(Ok(()));

            let mut msg: MSG = std::mem::zeroed();
            while !stop.load(Ordering::Acquire) {
                while PeekMessageW(&mut msg as *mut MSG, 0, 0, 0, PM_REMOVE) != 0 {
                    if msg.message == WM_HOTKEY {
                        let id = msg.wparam as i32;
                        if let Some(&(_, action)) = registered.iter().find(|&&(rid, _)| rid == id) {
                            dispatch_shortcut_action(action, &app, &engine);
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(12));
            }

            for &(id, _) in &registered {
                let _ = UnregisterHotKey(0, id);
            }
            let _ = ptr::null::<u8>();
        })
        .map_err(|e| format!("Falha ao iniciar thread de atalhos globais Windows: {e}"))?;

    match init_rx.recv_timeout(Duration::from_secs(2)) {
        Ok(Ok(())) => Ok(handle),
        Ok(Err(e)) => Err(e),
        Err(_) => Err("Tempo esgotado ao inicializar atalhos globais Windows.".to_string()),
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn start_platform_listener(
    _stop: Arc<AtomicBool>,
    _app: AppHandle,
    _engine: Arc<AudioEngineManager>,
) -> Result<JoinHandle<()>, String> {
    Err("Atalhos globais disponíveis apenas no Linux e Windows.".to_string())
}
