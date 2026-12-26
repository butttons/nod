import { fetchVapidPublicKey, registerPushSubscription } from './api';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function getPushStatus(): Promise<'unsupported' | 'unavailable' | 'prompt' | 'granted' | 'denied'> {
  if (!isPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const key = await fetchVapidPublicKey();
  if (!key) return 'unavailable';
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  if (reg) {
    const existing = await reg.pushManager.getSubscription();
    if (existing) return 'granted';
  }
  return Notification.permission === 'granted' ? 'prompt' : 'prompt';
}

export async function enablePushNotifications(): Promise<boolean> {
  if (!isPushSupported()) return false;
  const vapidKey = await fetchVapidPublicKey();
  if (!vapidKey) return false;

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return false;

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    });
  }
  await registerPushSubscription(sub.toJSON());
  return true;
}
