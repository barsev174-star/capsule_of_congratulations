const DEFAULT = {recipient:'', sender:'', title:'', theme:'evening', section:'design'};
export const emptyDraft = () => ({...DEFAULT});
export const fieldNames = ['recipient', 'sender', 'title'];
export const maxLength = 50;
export const limitText = value => Array.from(value).slice(0, maxLength).join('');
const draftKey = id => `draft:${id}`;
const retentionMs = 90 * 24 * 60 * 60 * 1000;
const freshDraft = () => ({ id: crypto.randomUUID(), settings: {}, photo: null, letters: null, updatedAt: Date.now() });
const toSnapshot = ({ id, settings, photo, letters }) => ({ id, draft: { ...DEFAULT, ...settings }, photo, letters });

export function draftDatabase() {
  let opened, activeId;
  function database() {
    opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('slovesto-personal-gifts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('snow-globe');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Черновик открыт в другой вкладке.'));
    }).catch(error => { opened = undefined; throw error; });
    return opened;
  }
  async function operation(mode, run) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('snow-globe', mode);
      const result = run(tx.objectStore('snow-globe'));
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error);
    });
  }
  function remember(store, entry) {
    store.put(entry, draftKey(entry.id));
    store.put(entry.id, 'active-draft');
  }

  const load = (selectedId) => operation('readwrite', store => {
    const active = store.get('active-draft');
    let result;
    active.onsuccess = () => {
      const read = store.get(draftKey(selectedId ?? active.result ?? ''));
      read.onsuccess = () => {
        const available = read.result && read.result.updatedAt >= Date.now() - retentionMs;
        if (available) {
          result = read.result;
          store.put(result.id, 'active-draft');
          return;
        }
        if (selectedId) return;
        const fields = store.get('settings');
        const photo = store.get('photo');
        const letters = store.get('letters');
        letters.onsuccess = () => {
          result = { ...freshDraft(), settings: fields.result ?? {}, photo: photo.result ?? null, letters: letters.result ?? null };
          remember(store, result);
          for (const key of ['settings', 'photo', 'letters']) store.delete(key);
        };
      };
    };
    return () => result;
  }).then(entry => {
    if (!entry) throw new Error('Срок хранения черновика истёк.');
    activeId = entry.id;
    return toSnapshot(entry);
  });

  const write = (key, value) => {
    const id = activeId;
    return operation('readwrite', store => {
      const request = store.get(draftKey(id));
      let saved = false;
      request.onsuccess = () => {
        if (!request.result || request.result.updatedAt < Date.now() - retentionMs) return;
        store.put({ ...request.result, [key]: value, updatedAt: Date.now() }, draftKey(id));
        saved = true;
      };
      return () => saved;
    }).then(saved => {
      if (!saved) throw new Error('Откройте сохранённый черновик или создайте новый.');
    });
  };

  return {
    load,
    write,
    writePhoto: (photo, rightsAcceptance = null) => write('photo', photo && {
      ...photo, rightsAcceptance: rightsAcceptance ?? photo.rightsAcceptance ?? null,
    }),
    async create() {
      const entry = freshDraft();
      await operation('readwrite', store => {
        remember(store, entry);
        return () => undefined;
      });
      activeId = entry.id;
      return toSnapshot(entry);
    },
    serverCache: (token, value) => operation(value ? 'readwrite' : 'readonly', store => {
      const request = value ? store.put(value, `server:${token}`) : store.get(`server:${token}`);
      return () => request.result;
    }),
    markMigrated: (id) => operation('readwrite', store => {
      const request = store.get(draftKey(id));
      request.onsuccess = () => { if (request.result) store.put({...request.result,migrated:true},draftKey(id)); };
      return () => undefined;
    }),
    isMigrated: (id) => operation('readonly', store => {
      const request = store.get(draftKey(id));
      return () => Boolean(request.result?.migrated);
    }),
    list: (includeActive = false) => operation('readwrite', store => {
      const range = IDBKeyRange.bound('draft:', 'draft:~');
      const request = store.getAll(range);
      const entries = [];
      request.onsuccess = () => {
        const earliest = Date.now() - retentionMs;
        for (const entry of request.result) {
          if (entry.updatedAt < earliest) store.delete(draftKey(entry.id));
          else if (includeActive || entry.id !== activeId) entries.push(entry);
        }
      };
      return () => entries.sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, settings, updatedAt, migrated }) => ({
        id, label: settings.title?.trim() || settings.recipient?.trim() || 'Без названия', updatedAt, migrated,
      }));
    }),
  };
}
