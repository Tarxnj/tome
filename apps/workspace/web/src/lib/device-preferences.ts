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
	function persist(key: string, value: string | null) {
		try {
			if (value === null) storage().removeItem(key);
			else storage().setItem(key, value);
			fallback.delete(key);
			return true;
		} catch {
			fallback.set(key, value);
			return false;
		}
	}
	function write(key: string, value: string | null) {
		persist(key, value);
	}
	return { read, write, persist };
}

export const {
	read: readPreference,
	write: writePreference,
	persist: persistPreference,
} = preferences(() => localStorage);
const tabPreferences = preferences(() => sessionStorage);
export const tabStorage = { read: tabPreferences.read, write: tabPreferences.write };
export const languagePreference = "tome.language";
export const draftKey = (channelId: string) => `tome.draft.${channelId}`;
