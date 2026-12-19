// A failed preference write must outlive a view remount without changing how extension installs are saved.
const session = new Map<string, string | null>();

export function readPreference(key: string): string | null {
	if (session.has(key)) return session.get(key) ?? null;
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

export function writePreference(key: string, value: string | null) {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
		session.delete(key);
	} catch {
		session.set(key, value);
	}
}
