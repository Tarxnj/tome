/** A successful write or an existing index must have a corresponding record. */
export function requireStored<T>(record: T | undefined, kind: string): T {
	if (record === undefined) throw new Error(`Missing ${kind} in conversation store`);
	return record;
}
