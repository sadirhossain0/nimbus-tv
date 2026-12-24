/** What the web app keeps in the browser, in memory (instead of idb-keyval). */
export const kept = new Map<string, unknown>();
export const createStore = (db: string, name: string) => `${db}/${name}/`;
export const get = async (k: string, s = "") => structuredClone(kept.get(s + k));
export const set = async (k: string, v: unknown, s = "") => void kept.set(s + k, structuredClone(v));
export const del = async (k: string, s = "") => void kept.delete(s + k);
export const keys = async () => [...kept.keys()];
export const entries = async () => [...kept.entries()];
export const clear = async () => kept.clear();
export const getMany = async (ks: string[], s = "") => ks.map((k) => kept.get(s + k));
export const setMany = async (es: [string, unknown][], s = "") => es.forEach(([k, v]) => kept.set(s + k, v));
export const delMany = async (ks: string[], s = "") => ks.forEach((k) => kept.delete(s + k));
export const update = async (k: string, f: (v: unknown) => unknown, s = "") => void kept.set(s + k, f(kept.get(s + k)));
export const promisifyRequest = async (r: unknown) => r;
