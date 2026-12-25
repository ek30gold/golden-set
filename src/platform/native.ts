import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Preferences } from '@capacitor/preferences';
import { App } from '@capacitor/app';

export const isNative = Capacitor.isNativePlatform();

let hapticsOn = true;
export const setHaptics = (on: boolean) => (hapticsOn = on);

export type Buzz = 'light' | 'medium' | 'heavy' | 'success' | 'error';

export function buzz(kind: Buzz): void {
  if (!hapticsOn) return;
  if (!isNative) {
    // Safari has no vibration API; Android browsers do.
    navigator.vibrate?.({ light: 8, medium: 16, heavy: 30, success: 22, error: 40 }[kind]);
    return;
  }
  const done =
    kind === 'success' || kind === 'error'
      ? Haptics.notification({ type: kind === 'success' ? NotificationType.Success : NotificationType.Error })
      : Haptics.impact({ style: { light: ImpactStyle.Light, medium: ImpactStyle.Medium, heavy: ImpactStyle.Heavy }[kind] });
  // iPads have no haptic engine; that is not worth interrupting play for.
  done.catch(() => undefined);
}

/**
 * Progress lives in localStorage for instant reads. In the iOS app it is also
 * mirrored to native preferences, because the system may clear web storage.
 */
export async function loadText(key: string): Promise<string | null> {
  if (isNative) {
    const { value } = await Preferences.get({ key });
    if (value !== null) return value;
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Private browsing with storage blocked: play without saving.
  }
}

export function saveText(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Storage is full or blocked; the native copy below still holds in the app. */
  }
  if (isNative) Preferences.set({ key, value }).catch((e) => console.warn('Could not save progress', e));
}

/** Fires when the app or tab is hidden, so play can pause. */
export function onBackground(fn: () => void): void {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) fn();
  });
  if (isNative) App.addListener('appStateChange', ({ isActive }) => !isActive && fn());
}
