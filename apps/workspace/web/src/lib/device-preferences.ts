// Keep a failed write for the lifetime of this page. A later successful save
// returns the key to its original storage scope.
function preferences(storage: () => Storage) {
	const fallback = new Map<string, string | null>();
	function read(key: string): string | null {
		if (fallback.has(key)) return fallback.get(key) ?? null;
		try {
			return storage().getItem(key);
		} catch {
			return null;
		}
	}
	function persist(key: string, value: string | null, storagePolicy?: "required") {
		try {
			if (value === null) storage().removeItem(key);
			else storage().setItem(key, value);
			fallback.delete(key);
			return true;
		} catch (error) {
			if (storagePolicy === "required") throw error;
			fallback.set(key, value);
			return false;
		}
	}
	function write(key: string, value: string | null) {
		persist(key, value);
	}
	return { read, write, persist };
}

const local = preferences(() => localStorage);
export const readPreference = local.read;
type EditListener = (key: string, previous: string | null) => void;
const edits = new Set<EditListener>();
export function onPreferenceEdit(listener: EditListener) {
	edits.add(listener);
	return () => {
		edits.delete(listener);
	};
}
export function persistPreference(key: string, value: string | null, storagePolicy?: "required") {
	const previous = readPreference(key);
	const written = local.persist(key, value, storagePolicy);
	if (previous !== value) for (const listener of edits) listener(key, previous);
	return written;
}
export function writePreference(key: string, value: string | null) {
	persistPreference(key, value);
}
export function receivePreference(key: string, value: string | null) {
	if (readPreference(key) === value) return;
	local.persist(key, value);
	window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
}
const tabPreferences = preferences(() => sessionStorage);
export const tabStorage = { read: tabPreferences.read, write: tabPreferences.write };
export const projectViewPrefix = "tome.project.view.";
export const shortcutPrefix = "tome.shortcuts.v1.";
export const languagePreference = "tome.language";
export const draftKey = (channelId: string) => `tome.draft.${channelId}`;
