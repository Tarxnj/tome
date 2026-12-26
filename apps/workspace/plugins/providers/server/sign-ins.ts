import { randomUUID } from "node:crypto";
import type { AuthInteraction } from "@tome/ai";
import type { OAuthSessionState } from "@tome/shared";

interface ActiveOAuthFlow {
	session: OAuthSessionState;
	controller: AbortController;
	timer: ReturnType<typeof setTimeout>;
	submit?: (value: string) => void;
}

const DEFAULT_TTL_MS = 5 * 60_000;
const clearPrompt = { promptType: null, promptMessage: null, promptPlaceholder: null, promptOptions: null };

export class ProviderSignIns {
	readonly #flows = new Map<string, ActiveOAuthFlow>();
	readonly #byProvider = new Map<string, string>();

	constructor(readonly emit?: (session: OAuthSessionState) => void) {}

	start(provider: string, login: (interaction: AuthInteraction) => Promise<void>): OAuthSessionState {
		this.cancelOAuthForProvider(provider);
		const id = `oauth-${randomUUID()}`;
		const controller = new AbortController();
		const flow: ActiveOAuthFlow = {
			session: {
				revision: 0,
				id,
				provider,
				status: "starting",
				authUrl: null,
				userCode: null,
				verificationUrl: null,
				...clearPrompt,
				error: null,
				createdAt: new Date().toISOString(),
				expiresAt: new Date(Date.now() + DEFAULT_TTL_MS).toISOString(),
			},
			controller,
			timer: setTimeout(() => this.#finish(flow, "failed", "Sign-in expired. Start a new sign-in."), DEFAULT_TTL_MS),
		};
		this.#flows.set(id, flow);
		this.#byProvider.set(provider, id);
		this.emit?.(flow.session);
		const update = (patch: Partial<OAuthSessionState>) => {
			if (this.#byProvider.get(provider) !== id) return;
			flow.session = { ...flow.session, ...patch, revision: flow.session.revision + 1 };
			this.emit?.(flow.session);
		};

		const interaction: AuthInteraction = {
			signal: controller.signal,
			notify: (event) => {
				if (this.#byProvider.get(provider) !== id) return;
				if (event.type === "auth_url") {
					update({ status: flow.submit ? "waiting_code" : "waiting_browser", authUrl: event.url });
				} else if (event.type === "device_code") {
					const seconds = event.expiresInSeconds;
					let expiresAt = flow.session.expiresAt;
					if (seconds !== undefined && Number.isFinite(seconds) && seconds >= 0) {
						const duration = Math.min(seconds * 1000, 2_147_483_647);
						clearTimeout(flow.timer);
						flow.timer = setTimeout(
							() => this.#finish(flow, "failed", "The device code expired. Start a new sign-in."),
							duration,
						);
						expiresAt = new Date(Date.now() + duration).toISOString();
					}
					update({
						status: "waiting_device",
						authUrl: event.verificationUri,
						verificationUrl: event.verificationUri,
						userCode: event.userCode,
						expiresAt,
					});
				} else if (event.type === "info" && event.links?.[0]?.url && !flow.session.authUrl) {
					update({ authUrl: event.links[0].url });
				}
			},
			prompt: (prompt) => {
				const signal = prompt.signal ? AbortSignal.any([controller.signal, prompt.signal]) : controller.signal;
				return new Promise<string>((resolve, reject) => {
					if (signal.aborted || this.#byProvider.get(provider) !== id) {
						reject(new Error("Sign-in cancelled"));
						return;
					}
					const onAbort = () => {
						delete flow.submit;
						update({ ...clearPrompt, status: "waiting_browser" });
						reject(new Error("Sign-in cancelled"));
					};
					signal.addEventListener("abort", onAbort, { once: true });
					flow.submit = (value) => {
						signal.removeEventListener("abort", onAbort);
						delete flow.submit;
						update({ ...clearPrompt, status: "waiting_browser" });
						resolve(value);
					};
					update({
						status: "waiting_code",
						promptType: prompt.type,
						promptMessage: prompt.message,
						promptPlaceholder: "placeholder" in prompt ? (prompt.placeholder ?? null) : null,
						promptOptions: prompt.type === "select" ? [...prompt.options] : null,
					});
				});
			},
		};
		void (async () => {
			try {
				await login(interaction);
				this.#finish(flow, "completed");
			} catch (error) {
				this.#finish(flow, "failed", error instanceof Error ? error.message : String(error));
			}
		})();
		return flow.session;
	}

	#finish(flow: ActiveOAuthFlow, status: "failed" | "cancelled" | "completed", error: string | null = null) {
		const { provider, id } = flow.session;
		if (this.#byProvider.get(provider) !== id) return;
		this.#byProvider.delete(provider);
		clearTimeout(flow.timer);
		if (status !== "completed") flow.controller.abort();
		delete flow.submit;
		flow.session = {
			...flow.session,
			revision: flow.session.revision + 1,
			...clearPrompt,
			status,
			error,
			authUrl: null,
			verificationUrl: null,
			userCode: null,
		};
		flow.timer = setTimeout(() => this.#flows.delete(id), 60_000);
		flow.timer.unref();
		this.emit?.(flow.session);
	}

	submitOAuthCode(id: string, code: string): OAuthSessionState {
		const flow = this.#flows.get(id);
		if (!flow) throw new Error("Sign-in session not found or already finished.");
		if (!flow.submit) throw new Error("This sign-in flow is not waiting for input.");
		const answer = code.trim();
		if (!answer) throw new Error("Input cannot be empty.");
		if (flow.session.promptType === "select" && !flow.session.promptOptions?.some(({ id }) => id === answer))
			throw new Error("Choose one of the available sign-in options.");
		flow.submit(answer);
		return flow.session;
	}

	getOAuthSession(id: string): OAuthSessionState | undefined {
		return this.#flows.get(id)?.session;
	}

	cancelOAuth(id: string): void {
		const flow = this.#flows.get(id);
		if (flow) this.#finish(flow, "cancelled");
	}

	cancelOAuthForProvider(provider: string): void {
		const id = this.#byProvider.get(provider);
		if (id) this.cancelOAuth(id);
	}

	close(): void {
		for (const flow of this.#flows.values()) {
			this.#finish(flow, "cancelled");
			clearTimeout(flow.timer);
		}
		this.#flows.clear();
	}
}
