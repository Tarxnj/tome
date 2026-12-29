let pending: Promise<ServiceWorkerRegistration> | undefined;

/** Push and disconnected startup use one registration. A failed install can be retried. */
export function registerPhone() {
	if (pending) return pending;
	let timer: ReturnType<typeof setTimeout>;
	pending = Promise.race([
		navigator.serviceWorker.register("/phone-worker.js", { updateViaCache: "none" }).then((registration) => {
			registration.active?.postMessage("check-shell");
			return navigator.serviceWorker.ready;
		}),
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("Phone worker unavailable.")), 15_000);
		}),
	]).finally(() => {
		clearTimeout(timer);
		pending = undefined;
	});
	return pending;
}
