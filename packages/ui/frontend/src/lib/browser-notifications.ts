const STORAGE_KEY = "miki.notifications.enabled"

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== "undefined" && typeof window.Notification !== "undefined"
}

export function getBrowserNotificationPermission(): NotificationPermission | "unsupported" {
  if (!isBrowserNotificationSupported()) return "unsupported"
  return window.Notification.permission
}

export function isBrowserNotificationEnabled(): boolean {
  if (!isBrowserNotificationSupported()) return false
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === "false") return false
    if (stored === "true") return window.Notification.permission === "granted"
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return window.Notification.permission === "granted"
}

export function setBrowserNotificationEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "true" : "false")
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (!isBrowserNotificationSupported()) return "unsupported"
  try {
    const permission = await window.Notification.requestPermission()
    setBrowserNotificationEnabled(permission === "granted")
    return permission
  } catch {
    return window.Notification.permission
  }
}

export function showBrowserNotification(input: {
  title: string
  body: string
  tag?: string
}): boolean {
  if (!isBrowserNotificationEnabled()) return false
  if (typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus()) {
    return false
  }
  try {
    const body = input.body.trim().slice(0, 240)
    const notification = new window.Notification(input.title, {
      body,
      ...(input.tag ? { tag: input.tag } : {}),
    })
    notification.onclick = () => {
      try { window.focus() } catch { /* ignore */ }
      notification.close()
    }
    return true
  } catch {
    return false
  }
}
