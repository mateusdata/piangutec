import type { StoredSkinMeta, StoredSkinRecord } from "./skinTypes";
import { DEFAULT_SKIN_ID } from "./skinParser";

const DB_NAME = "piangutec-skins-v1";
const STORE_NAME = "skins";
const ACTIVE_SKIN_KEY = "piangutec.activeSkinId";

function openSkinDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponível neste ambiente."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Falha ao abrir banco de skins."));
  });
}

export function getSavedActiveSkinId(): string {
  try {
    return localStorage.getItem(ACTIVE_SKIN_KEY) || DEFAULT_SKIN_ID;
  } catch {
    return DEFAULT_SKIN_ID;
  }
}

export function setSavedActiveSkinId(skinId: string): void {
  try {
    localStorage.setItem(ACTIVE_SKIN_KEY, skinId);
  } catch {
    // Ignore storage quota errors
  }
}

export async function listStoredSkins(): Promise<StoredSkinMeta[]> {
  try {
    const db = await openSkinDb();
    return await new Promise<StoredSkinMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredSkinRecord[]) || [];
        resolve(
          rows
            .map(({ id, name, createdAt }) => ({ id, name, createdAt }))
            .sort((a, b) => b.createdAt - a.createdAt),
        );
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getStoredSkin(id: string): Promise<StoredSkinRecord | null> {
  const db = await openSkinDb();
  return await new Promise<StoredSkinRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => resolve((req.result as StoredSkinRecord) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveStoredSkin(record: StoredSkinRecord): Promise<void> {
  const db = await openSkinDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteStoredSkin(id: string): Promise<void> {
  const db = await openSkinDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
