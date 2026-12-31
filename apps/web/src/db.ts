export interface QueuedSighting {
  clientUuid: string;
  photoBlob: Blob;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  lat: number;
  lng: number;
  habitat: string;
  notes: string;
  observedAt: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface CachedSpecies {
  id: string;
  scientific_name: string;
  common_name: string;
  local_name_bn: string;
  taxon_group: string;
  conservation_status: string;
}

const DB_NAME = "gm-field-offline";
const STORE_QUEUE = "queue";
const STORE_SPECIES = "species";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: "clientUuid" });
      }
      if (!db.objectStoreNames.contains(STORE_SPECIES)) {
        db.createObjectStore(STORE_SPECIES, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOffline(item: QueuedSighting): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, "readwrite");
    tx.objectStore(STORE_QUEUE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listOfflineQueue(): Promise<QueuedSighting[]> {
  const db = await openDb();
  const rows = await new Promise<QueuedSighting[]>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, "readonly");
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => resolve(req.result as QueuedSighting[]);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function removeOffline(clientUuid: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, "readwrite");
    tx.objectStore(STORE_QUEUE).delete(clientUuid);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function saveCachedSpecies(items: CachedSpecies[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SPECIES, "readwrite");
    const store = tx.objectStore(STORE_SPECIES);
    store.clear();
    for (const s of items) store.put(s);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listCachedSpecies(): Promise<CachedSpecies[]> {
  const db = await openDb();
  const rows = await new Promise<CachedSpecies[]>((resolve, reject) => {
    const tx = db.transaction(STORE_SPECIES, "readonly");
    const req = tx.objectStore(STORE_SPECIES).getAll();
    req.onsuccess = () => resolve(req.result as CachedSpecies[]);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows.sort((a, b) => a.common_name.localeCompare(b.common_name));
}
