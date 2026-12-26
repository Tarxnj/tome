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
	function write(key: string, value: string | null) {
		try {
			if (value === null) storage().removeItem(key);
			else storage().setItem(key, value);
			fallback.delete(key);
		} catch {
			fallback.set(key, value);
		}
	}
	return { read, write };
}

export const { read: readPreference, write: writePreference } = preferences(() => localStorage);
export const tabStorage = preferences(() => sessionStorage);
export const draftKey = (channelId: string) => `tome.draft.${channelId}`;
