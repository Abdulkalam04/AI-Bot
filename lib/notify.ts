/** System notifications for task reminders. Everything degrades to "not shown" (the app also shows a toast). */

export type NotifyPermission = NotificationPermission | "unsupported";

export function notificationPermission(): NotifyPermission {
  return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";
}

/** Must be called from a user gesture (a tap on the bell). */
export async function requestNotificationPermission(): Promise<NotifyPermission> {
  const current = notificationPermission();
  if (current !== "default") return current;
  try {
    return await Notification.requestPermission();
  } catch {
    return notificationPermission();
  }
}

/**
 * Shows a system notification. Prefers the service worker (required on Android Chrome, where
 * `new Notification()` throws), and falls back to the page-level constructor on desktop.
 */
export async function showSystemNotification(title: string, options: { body: string; tag: string }): Promise<boolean> {
  if (notificationPermission() !== "granted") return false;
  const full = { ...options, icon: "/icon-192.png", badge: "/icon-192.png" };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.showNotification(title, full);
      return true;
    }
  } catch {
    // fall through
  }
  try {
    new Notification(title, full);
    return true;
  } catch {
    return false;
  }
}
