// IndexedDB 持久层：学员 / 车型 / 赛道配置 / 圈速记录 / 元信息
import type { LapRecord, Student, TrackConfig, Vehicle } from './types';

const DB_NAME = 'kart-line-analyzer';
const DB_VERSION = 1;
export const STORES = {
  students: 'students',
  vehicles: 'vehicles',
  trackConfigs: 'trackConfigs',
  laps: 'laps',
  meta: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.students)) db.createObjectStore(STORES.students, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.vehicles)) db.createObjectStore(STORES.vehicles, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.trackConfigs)) db.createObjectStore(STORES.trackConfigs, { keyPath: 'trackId' });
      if (!db.objectStoreNames.contains(STORES.laps)) {
        const store = db.createObjectStore(STORES.laps, { keyPath: 'id' });
        store.createIndex('by-student', 'studentId');
        store.createIndex('by-track', 'trackId');
        store.createIndex('by-student-track', ['studentId', 'trackId']);
      }
      if (!db.objectStoreNames.contains(STORES.meta)) db.createObjectStore(STORES.meta, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export async function idbGetAll<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function idbGet<T>(store: string, id: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>);
}

export async function idbPut<T>(store: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value as any));
}

export async function idbBulkPut<T>(store: string, values: T[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v as any);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function idbDelete(store: string, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
}

export async function idbClear(store: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.clear());
}

export async function idbGetMeta<T>(key: string): Promise<T | undefined> {
  const row = await idbGet<{ key: string; value: T }>(STORES.meta, key);
  return row?.value;
}

export async function idbSetMeta(key: string, value: unknown): Promise<void> {
  await idbPut(STORES.meta, { key, value });
}

export interface DbData {
  students: Student[];
  vehicles: Vehicle[];
  trackConfigs: TrackConfig[];
  laps: LapRecord[];
}

/** 读取全部业务数据 */
export async function loadDbData(): Promise<DbData> {
  const [students, vehicles, trackConfigs, laps] = await Promise.all([
    idbGetAll<Student>(STORES.students),
    idbGetAll<Vehicle>(STORES.vehicles),
    idbGetAll<TrackConfig>(STORES.trackConfigs),
    idbGetAll<LapRecord>(STORES.laps),
  ]);
  return { students, vehicles, trackConfigs, laps };
}

export async function isSeeded(): Promise<boolean> {
  return (await idbGetMeta<number>('seed-version')) === 1;
}

/** 首次种子写入（车型 / 学员 / 圈速 / 赛道配置 + 版本标记） */
export async function writeSeedData(data: DbData): Promise<void> {
  await idbBulkPut(STORES.vehicles, data.vehicles);
  await idbBulkPut(STORES.students, data.students);
  await idbBulkPut(STORES.laps, data.laps);
  await idbBulkPut(STORES.trackConfigs, data.trackConfigs);
  await idbSetMeta('seed-version', 1);
}

/** 重置全部数据（设置页/调试用） */
export async function resetAllData(): Promise<void> {
  await Promise.all([
    idbClear(STORES.students),
    idbClear(STORES.vehicles),
    idbClear(STORES.trackConfigs),
    idbClear(STORES.laps),
    idbClear(STORES.meta),
  ]);
}
