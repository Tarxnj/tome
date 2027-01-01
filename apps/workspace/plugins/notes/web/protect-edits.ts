// Saving can outlive a panel. Keep the tab protected until every editor and draft is safe.
const unsaved = new Set<string>();
function warn(event: BeforeUnloadEvent) {
	event.preventDefault();
}
export function protect(key: string, pending: boolean) {
	if (pending) unsaved.add(key);
	else unsaved.delete(key);
	if (unsaved.size) window.addEventListener("beforeunload", warn);
	else window.removeEventListener("beforeunload", warn);
}
