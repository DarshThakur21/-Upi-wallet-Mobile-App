import type { SQLiteDatabase } from 'expo-sqlite';

export function openDatabaseAsync(_name: string): Promise<SQLiteDatabase> {
  return Promise.reject(new Error('Offline QR storage is available on Android and iOS.'));
}
