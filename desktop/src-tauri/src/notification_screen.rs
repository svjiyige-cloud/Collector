// Tray windows keep receiving events while a laptop is closed. Check power
// independently of window focus, idle time and the WebView visibility state.
#[tauri::command]
pub async fn notification_screen_on() -> bool {
    #[cfg(target_os = "macos")]
    {
        return tauri::async_runtime::spawn_blocking(mac_screen_on)
            .await
            .unwrap_or(false);
    }
    #[cfg(target_os = "windows")]
    {
        return windows::screen_on();
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    true
}

#[cfg(target_os = "macos")]
fn mac_screen_on() -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> u32;
        fn CGDisplayIsAsleep(display: u32) -> u32;
    }

    // AppleClamshellState still reflects the physical lid with sleep disabled
    // or an external monitor attached. Desktops have no such property.
    let lid_closed = std::process::Command::new("/usr/sbin/ioreg")
        .args(["-r", "-d1", "-n", "IOPMrootDomain"])
        .output()
        .is_ok_and(|out| {
            String::from_utf8_lossy(&out.stdout)
                .lines()
                .any(|line| line.trim() == r#""AppleClamshellState" = Yes"#)
        });
    let display = unsafe { CGMainDisplayID() };
    !lid_closed && display != 0 && unsafe { CGDisplayIsAsleep(display) == 0 }
}

#[cfg(target_os = "windows")]
pub mod windows {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows_sys::Win32::System::{
        Power::{
            PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS,
            POWERBROADCAST_SETTING,
        },
        SystemServices::{GUID_CONSOLE_DISPLAY_STATE, GUID_LIDSWITCH_STATE_CHANGE},
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DEVICE_NOTIFY_CALLBACK, PBT_POWERSETTINGCHANGE,
    };

    static LID_OPEN: AtomicBool = AtomicBool::new(true);
    static DISPLAY_ON: AtomicBool = AtomicBool::new(true);

    pub fn screen_on() -> bool {
        LID_OPEN.load(Ordering::Relaxed) && DISPLAY_ON.load(Ordering::Relaxed)
    }

    unsafe extern "system" fn changed(
        context: *const c_void,
        kind: u32,
        data: *const c_void,
    ) -> u32 {
        if kind == PBT_POWERSETTINGCHANGE && !data.is_null() {
            let setting = &*data.cast::<POWERBROADCAST_SETTING>();
            if setting.DataLength >= 4 {
                // Off/closed = 0. A dim display (2) is still lit.
                (*context.cast::<AtomicBool>()).store(setting.Data[0] != 0, Ordering::Relaxed);
            }
        }
        0
    }

    // Process-lifetime registrations. Windows sends the current value on registration.
    pub fn watch() {
        for (guid, state) in [
            (GUID_CONSOLE_DISPLAY_STATE, &DISPLAY_ON),
            (GUID_LIDSWITCH_STATE_CHANGE, &LID_OPEN),
        ] {
            let mut recipient = DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
                Callback: Some(changed),
                Context: std::ptr::from_ref(state).cast_mut().cast(),
            };
            let mut handle = std::ptr::null_mut();
            unsafe {
                PowerSettingRegisterNotification(
                    &guid,
                    DEVICE_NOTIFY_CALLBACK,
                    std::ptr::from_mut(&mut recipient).cast(),
                    &mut handle,
                );
            }
        }
    }
}
