import { isDemoId, isRealId } from "./catalog-modes.js";

export const savedKey = "culturia.saved-events.v1";
export const realSavedKey = "culturia.saved-events.real.v1";

export function parseSavedEvents(raw, accepts = isDemoId) {
  if (raw === null) return [];
  const data = JSON.parse(raw);
  if (data?.version !== 1 || Object.keys(data).length !== 2 || !Array.isArray(data.ids)
      || !data.ids.every(accepts)
      || new Set(data.ids).size !== data.ids.length) {
    throw new TypeError("Formato de guardados incompatible");
  }
  return data.ids;
}

export function positionOf(ids, id) {
  const index = ids.indexOf(id);
  return { index, before: ids[index - 1], after: ids[index + 1] };
}

export function applySavedOperations(base, operations) {
  const ids = [...base];
  for (const { id, action, position } of operations) {
    const index = ids.indexOf(id);
    if (action === "remove") {
      if (index >= 0) ids.splice(index, 1);
    } else if (index === -1) {
      if (action === "save") {
        ids.push(id);
      } else {
        const after = ids.indexOf(position.after);
        const before = ids.indexOf(position.before);
        const insertion = after >= 0 ? after : before >= 0 ? before + 1 : position.index;
        ids.splice(insertion, 0, id);
      }
    }
  }
  return ids;
}

export function createSavedEvents(getStorage = () => window.localStorage, mode = "demo") {
  const key = mode === "real" ? realSavedKey : savedKey;
  const accepts = mode === "real" ? isRealId : isDemoId;
  let base = [];
  let phase = "ready";
  const pending = new Map();

  function synchronize() {
    const recovering = phase !== "ready";
    let storage;
    let raw;
    try {
      storage = getStorage();
      raw = storage.getItem(key);
    } catch {
      phase = "read";
      return;
    }
    try {
      base = parseSavedEvents(raw, accepts);
    } catch {
      phase = "invalid";
      return;
    }
    phase = "ready";
    if (!pending.size) return;

    const ids = applySavedOperations(base, pending.values());
    try {
      if (recovering || ids.length !== base.length || ids.some((id, index) => id !== base[index])) {
        storage.setItem(key, JSON.stringify({ version: 1, ids }));
      }
    } catch {
      phase = "write";
      return;
    }
    base = ids;
    pending.clear();
  }

  function snapshot() {
    return {
      ids: applySavedOperations(base, pending.values()),
      phase,
      pending: [...pending.values()],
    };
  }

  function change(action, id, position) {
    if (!accepts(id)) throw new TypeError("ID de evento inválido");
    // Volver a insertar conserva el orden de la última intención de cada ID.
    pending.delete(id);
    pending.set(id, { action, id, position });
    synchronize();
    return snapshot();
  }

  synchronize();
  return {
    snapshot,
    save: (id) => change("save", id),
    remove: (id) => change("remove", id),
    restore: (id, position) => change("restore", id, position),
    retry() {
      synchronize();
      return snapshot();
    },
  };
}
