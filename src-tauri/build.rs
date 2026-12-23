fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        // oboe-sys links c++_static; link c++abi too so __cxa_pure_virtual resolves on Android.
        println!("cargo:rustc-link-arg=-lc++abi");
    }
    tauri_build::build()
}
