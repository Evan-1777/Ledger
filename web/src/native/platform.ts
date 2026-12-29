import { Capacitor } from '@capacitor/core';
import { isMyGoPlatform } from './mygo';

export { isMyGoPlatform };

export function isCapacitorPlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativePlatform(): boolean {
  return isMyGoPlatform() || isCapacitorPlatform();
}
