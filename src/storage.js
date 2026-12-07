(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisStorage = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const DB_NAME = "computantis-pdf-gpc";
  const DB_VERSION = 1;
  const STORE = "workspace";

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(new Error("IndexedDB není v tomto prohlížeči dostupné.")); return; }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Lokální úložiště nelze otevřít."));
    });
  }

  async function transact(mode, action) {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const store = transaction.objectStore(STORE);
        let result;
        try { result = action(store); } catch (error) { transaction.abort(); reject(error); return; }
        transaction.oncomplete = () => resolve(result?.result);
        transaction.onabort = transaction.onerror = () => reject(transaction.error || result?.error || new Error("Operace lokálního úložiště selhala."));
      });
    } finally { db.close(); }
  }

  async function save(snapshot) {
    const payload = { ...snapshot, format: "computantis-workspace", version: 3, savedAt: new Date().toISOString() };
    await transact("readwrite", (store) => store.put(payload, "active"));
    return payload.savedAt;
  }

  async function load() {
    const value = await transact("readonly", (store) => store.get("active"));
    if (!value) return null;
    if (value.format !== "computantis-workspace" || !Array.isArray(value.statements) || !Array.isArray(value.files)) throw new Error("Uložený pracovní prostor je poškozený nebo nepodporovaný.");
    return value;
  }

  async function clear() { await transact("readwrite", (store) => store.delete("active")); }

  async function estimate() {
    if (!navigator.storage?.estimate) return null;
    return navigator.storage.estimate();
  }

  function storageErrorMessage(error) {
    if (error?.name === "QuotaExceededError" || /quota|space|disk/i.test(error?.message || "")) return "V lokálním úložišti není dostatek místa. Vytvořte zálohu a odstraňte nepotřebné dokumenty.";
    return `Pracovní prostor se nepodařilo uložit: ${error?.message || error}`;
  }

  return { save, load, clear, estimate, storageErrorMessage };
});
