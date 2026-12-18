// Notifications in macOS's Notification Center through the UserNotifications framework (UNUserNotificationCenter).
//
// The notification plugin posts through NSUserNotificationCenter, which current macOS no longer registers apps with:
// Tessera never appeared in System Settings → Notifications and no banner ever showed, though the sound played. This
// module asks for permission once (the macOS prompt), shows a banner even while Tessera is in front (the delegate's
// `willPresent` answers banner + list), and a click on a banner focuses the pane it came from (the
// `os-notification-activated` event carries the pane id). It needs a real app bundle; a bare `cargo run` binary has
// no bundle identifier, so there the commands answer "unsupported" and the front end uses the plugin.
//
// Other platforms answer "unsupported" too: Windows toasts go through the plugin, which works there.

use serde::Serialize;

/// Where macOS notifications stand for Tessera. Other platforms only ever answer `Unsupported`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum OsNotificationPermission {
    Granted,
    Denied,
    /// Not asked yet.
    Default,
    /// Not available here: use the plugin.
    Unsupported,
}

/// The event a click on a Notification Center banner sends, with the pane id.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const ACTIVATED_EVENT: &str = "os-notification-activated";

#[cfg(target_os = "macos")]
mod mac {
    use super::{ACTIVATED_EVENT, OsNotificationPermission};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{AllocAnyThread, DefinedClass, define_class, msg_send};
    use objc2_foundation::{NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
        UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::{AppHandle, Emitter};

    /// Request identifiers are `tessera:<counter>:<pane id>`; a click reads the pane id back.
    const PREFIX: &str = "tessera:";
    static COUNTER: AtomicU64 = AtomicU64::new(0);

    pub struct Ivars {
        app: AppHandle,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "TesseraNotificationDelegate"]
        #[ivars = Ivars]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// Show the banner even while Tessera is the active app (the default is to file it silently).
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                handler.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List,));
            }

            /// A click on the banner: tell the window which pane it was about.
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                handler: &block2::DynBlock<dyn Fn()>,
            ) {
                let identifier = response.notification().request().identifier().to_string();
                if let Some(pane) = pane_of(&identifier) {
                    let _ = self.ivars().app.emit(ACTIVATED_EVENT, pane);
                }
                handler.call(());
            }
        }
    );

    impl Delegate {
        fn new(app: AppHandle) -> Retained<Self> {
            let this = Self::alloc().set_ivars(Ivars { app });
            // SAFETY: NSObject's `init` on a freshly allocated instance.
            unsafe { msg_send![super(this), init] }
        }
    }

    fn pane_of(identifier: &str) -> Option<String> {
        let rest = identifier.strip_prefix(PREFIX)?;
        let (_, pane) = rest.split_once(':')?;
        (!pane.is_empty()).then(|| pane.to_owned())
    }

    /// The framework throws without an app bundle (a bare binary), so it is used only inside `Tessera.app`.
    fn available() -> bool {
        NSBundle::mainBundle().bundleIdentifier().is_some()
    }

    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        available().then(UNUserNotificationCenter::currentNotificationCenter)
    }

    /// Sets the delegate (banners while in front, clicks). Call once at start.
    pub fn install(app: &AppHandle) {
        let Some(center) = center() else { return };
        let delegate = Delegate::new(app.clone());
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The center keeps only a weak reference: the delegate lives as long as the app.
        std::mem::forget(delegate);
    }

    pub fn permission() -> OsNotificationPermission {
        let Some(center) = center() else {
            return OsNotificationPermission::Unsupported;
        };
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: the framework passes a valid settings object for the duration of the call.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let _ = tx.send(status);
        });
        center.getNotificationSettingsWithCompletionHandler(&block);
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(status) if status == UNAuthorizationStatus::Denied => OsNotificationPermission::Denied,
            Ok(status) if status == UNAuthorizationStatus::NotDetermined => OsNotificationPermission::Default,
            Ok(_) => OsNotificationPermission::Granted,
            Err(_) => OsNotificationPermission::Default,
        }
    }

    /// Asks macOS (its prompt shows the first time only). Waits up to 2 minutes for the user's answer.
    pub fn request() -> OsNotificationPermission {
        let Some(center) = center() else {
            return OsNotificationPermission::Unsupported;
        };
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            if !error.is_null() {
                // SAFETY: a non-null error is a valid NSError for the duration of the call.
                let message = unsafe { &*error }.localizedDescription().to_string();
                tracing::warn!(%message, "macOS notification permission request failed");
            }
            let _ = tx.send(granted.as_bool());
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge,
            &block,
        );
        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(true) => OsNotificationPermission::Granted,
            Ok(false) => OsNotificationPermission::Denied,
            Err(_) => OsNotificationPermission::Default,
        }
    }

    /// Posts a banner. Silent: Tessera plays its own chosen sound, so the banner adds none.
    pub fn show(title: &str, body: &str, pane_id: &str) -> bool {
        let Some(center) = center() else { return false };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        // One thread per pane: Notification Center groups a pane's banners.
        if !pane_id.is_empty() {
            content.setThreadIdentifier(&NSString::from_str(pane_id));
        }
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let identifier = NSString::from_str(&format!("{PREFIX}{n}:{pane_id}"));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&identifier, &content, None);
        let done = RcBlock::new(|error: *mut NSError| {
            if !error.is_null() {
                // SAFETY: a non-null error is a valid NSError for the duration of the call.
                let message = unsafe { &*error }.localizedDescription().to_string();
                tracing::warn!(%message, "macOS notification could not be posted");
            }
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&done));
        true
    }

    #[cfg(test)]
    mod tests {
        use super::pane_of;

        #[test]
        fn a_request_identifier_gives_back_its_pane() {
            assert_eq!(pane_of("tessera:3:pane-7").as_deref(), Some("pane-7"));
            assert_eq!(pane_of("tessera:3:"), None);
            assert_eq!(pane_of("other:3:pane"), None);
        }
    }
}

/// Sets up banners while Tessera is in front and clicks on banners (macOS).
pub fn install(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    mac::install(app);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Whether Tessera may post to Notification Center.
#[tauri::command]
#[specta::specta]
pub async fn os_notification_permission() -> OsNotificationPermission {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(mac::permission)
        .await
        .unwrap_or(OsNotificationPermission::Default);
    #[cfg(not(target_os = "macos"))]
    OsNotificationPermission::Unsupported
}

/// Asks for permission (macOS shows its prompt the first time).
#[tauri::command]
#[specta::specta]
pub async fn os_notification_request() -> OsNotificationPermission {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(mac::request)
        .await
        .unwrap_or(OsNotificationPermission::Default);
    #[cfg(not(target_os = "macos"))]
    OsNotificationPermission::Unsupported
}

/// Posts a banner to Notification Center. False when not available here (use the plugin).
#[tauri::command]
#[specta::specta]
pub fn os_notification_show(title: String, body: String, pane_id: String) -> bool {
    #[cfg(target_os = "macos")]
    return mac::show(&title, &body, &pane_id);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, body, pane_id);
        false
    }
}
