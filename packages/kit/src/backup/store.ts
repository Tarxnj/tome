/** Opaque encrypted objects in a dedicated backup folder. Keys never contain slashes. */
export interface ReplicaObjectStore {
	/** Return immediate object names. Ignore objects outside this backup format. */
	list(signal?: AbortSignal): Promise<readonly string[]>;
	/** Return undefined only for a missing object. Enforce maxBytes before buffering its body. */
	read(name: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array | undefined>;
	/** Atomically create a complete object without replacing one. Return false if it already exists. */
	create(name: string, body: Uint8Array, signal?: AbortSignal): Promise<boolean>;
	/** Atomically copy a complete object without replacing one. Optional server-side optimization. */
	copy?(from: string, to: string, signal?: AbortSignal): Promise<boolean>;
	/** Remove one object. Removing a missing object succeeds. */
	remove(name: string, signal?: AbortSignal): Promise<void>;
}

export function replicaObjectName(name: string) {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(name)) throw new Error("Invalid backup object name");
	return name;
}
