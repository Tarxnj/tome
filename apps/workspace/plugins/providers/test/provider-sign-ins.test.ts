import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderSignIns } from "../server/sign-ins.js";

describe("provider sign-in", () => {
	const emit = vi.fn();
	let signIns: ProviderSignIns;
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-10T10:00:00Z"));
		emit.mockClear();
		signIns = new ProviderSignIns(emit);
	});
	afterEach(() => {
		signIns.close();
		vi.useRealTimers();
	});

	it("declines a late manual prompt after its request has already been cancelled", async () => {
		const session = signIns.start("account", async (interaction) => {
			await interaction.prompt({ type: "manual_code", message: "Enter code", signal: AbortSignal.abort() });
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(signIns.getOAuthSession(session.id)).toMatchObject({
			status: "failed",
			error: "Sign-in cancelled",
			promptType: null,
		});
	});

	it.each(["completed", "failed"])(
		"reports an admitted credential write as %s even after cancel or shutdown",
		async (outcome) => {
			const gate = Promise.withResolvers<void>();
			const session = signIns.start("account", async (interaction) => {
				interaction.notify({ type: "auth_url", url: "https://example.org/login" });
				interaction.onCredentialCommit?.();
				await gate.promise;
				if (outcome === "failed") throw new Error("Write failed");
			});
			signIns.cancelOAuth(session.id);
			expect(signIns.getOAuthSession(session.id)).toMatchObject({ status: "saving", authUrl: null });
			expect(() => signIns.start("account", async () => {})).toThrow(/saving/i);
			await vi.advanceTimersByTimeAsync(300_001);
			expect(signIns.getOAuthSession(session.id)?.status).toBe("saving");
			let closed = false;
			const closing = Promise.resolve(signIns.close()).then(() => {
				closed = true;
			});
			await vi.advanceTimersByTimeAsync(0);
			expect(closed).toBe(false);
			gate.resolve();
			await closing;
			expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ status: outcome }));
			expect(vi.getTimerCount()).toBe(0);
		},
	);

	it("accepts one manual answer, clears sensitive fields and retires the completed session", async () => {
		const answer = vi.fn();
		const session = signIns.start("account", async (interaction) => {
			interaction.notify({ type: "info", message: "Continue", links: [{ url: "https://example.org/login" }] });
			const pending = interaction.prompt({ type: "manual_code", message: "Enter code", placeholder: "code" });
			interaction.notify({ type: "auth_url", url: "https://example.org/verify" });
			answer(await pending);
		});
		expect(session).toMatchObject({
			status: "waiting_code",
			promptPlaceholder: "code",
			authUrl: "https://example.org/verify",
		});
		expect(() => signIns.submitOAuthCode(session.id, "  ", session.promptId)).toThrow(/empty/);
		expect(signIns.submitOAuthCode(session.id, " abc ", session.promptId)).toMatchObject({
			status: "waiting_browser",
			promptMessage: null,
		});
		expect(() => signIns.submitOAuthCode(session.id, "second", session.promptId)).toThrow(/not waiting/);
		await vi.advanceTimersByTimeAsync(0);
		expect(answer).toHaveBeenCalledWith("abc");
		expect(signIns.getOAuthSession(session.id)).toMatchObject({
			status: "completed",
			authUrl: null,
			promptType: null,
			userCode: null,
		});
		signIns.cancelOAuth(session.id);
		expect(signIns.getOAuthSession(session.id)?.status).toBe("completed");
		await vi.advanceTimersByTimeAsync(60_000);
		expect(signIns.getOAuthSession(session.id)).toBeUndefined();
		expect(() => signIns.submitOAuthCode(session.id, "abc", session.promptId)).toThrow(/not found/);
	});

	it.each([2, 600])("honors the provider's device-code lifetime of %s seconds", async (seconds) => {
		const session = signIns.start("device", async ({ notify, signal }) => {
			notify({
				type: "device_code",
				userCode: "sample-code",
				verificationUri: "https://example.org/verify",
				expiresInSeconds: seconds,
			});
			await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
		});
		expect(Date.parse(session.expiresAt)).toBe(Date.now() + seconds * 1000);
		await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
		expect(signIns.getOAuthSession(session.id)?.status).toBe("waiting_device");
		await vi.advanceTimersByTimeAsync(1);
		expect(signIns.getOAuthSession(session.id)).toMatchObject({
			status: "failed",
			userCode: null,
			verificationUrl: null,
			error: expect.stringMatching(/device code expired/i),
		});
	});

	it("supersedes a flow for the same provider and preserves an independent provider", async () => {
		const login = async (interaction: import("@tome/ai").AuthInteraction) => {
			await interaction.prompt({
				type: "select",
				message: "Choose account",
				options: [{ id: "work", label: "Work" }],
			});
		};
		const first = signIns.start("alpha", login);
		const other = signIns.start("beta", login);
		const second = signIns.start("alpha", login);
		expect(signIns.getOAuthSession(first.id)?.status).toBe("cancelled");
		expect(signIns.getOAuthSession(other.id)?.promptOptions?.[0]?.id).toBe("work");
		expect(() => signIns.submitOAuthCode(other.id, "wrong", other.promptId)).toThrow(/option/i);
		expect(() => signIns.submitOAuthCode(other.id, "", other.promptId)).toThrow(/empty/i);
		expect(signIns.getOAuthSession(other.id)?.status).toBe("waiting_code");
		signIns.cancelOAuthForProvider("alpha");
		expect(signIns.getOAuthSession(second.id)?.status).toBe("cancelled");
		await vi.advanceTimersByTimeAsync(300_000);
		expect(emit.mock.calls.some(([event]) => event.id === other.id && event.status === "failed")).toBe(true);
	});

	it("withdraws the manual prompt when the browser callback wins", async () => {
		const callback = new AbortController();
		const session = signIns.start("browser", async ({ prompt }) => {
			await prompt({ type: "manual_code", message: "Optional", signal: callback.signal }).catch(() => {});
		});
		callback.abort();
		expect(signIns.getOAuthSession(session.id)).toMatchObject({ status: "waiting_browser", promptType: null });
		expect(() => signIns.submitOAuthCode(session.id, "unused", session.promptId)).toThrow(/not waiting/);
		await vi.advanceTimersByTimeAsync(0);
		expect(signIns.getOAuthSession(session.id)?.status).toBe("completed");
	});

	it("reports a provider failure and clears the device code", async () => {
		const session = signIns.start("failed", async ({ notify }) => {
			notify({ type: "device_code", userCode: "sample", verificationUri: "https://example.org/verify" });
			throw new Error("Provider cancelled this request");
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(signIns.getOAuthSession(session.id)).toMatchObject({
			status: "failed",
			userCode: null,
			authUrl: null,
			error: "Provider cancelled this request",
		});
	});

	it("accepts a blank optional text answer while keeping the following authorization code required", async () => {
		const answers: string[] = [];
		const session = signIns.start("optional-text", async ({ prompt }) => {
			answers.push(await prompt({ type: "text", message: "Organization, if any", optional: true }));
			answers.push(await prompt({ type: "manual_code", message: "Authorization code" }));
		});
		expect(() => signIns.submitOAuthCode(session.id, "  ", session.promptId)).not.toThrow();
		await vi.advanceTimersByTimeAsync(0);
		const next = signIns.getOAuthSession(session.id);
		if (!next) throw new Error("Missing authorization-code question");
		expect(next).toMatchObject({ promptType: "manual_code", promptOptional: false });
		expect(() => signIns.submitOAuthCode(session.id, "  ", next.promptId)).toThrow(/empty/);
		signIns.submitOAuthCode(session.id, "verified", next.promptId);
		await vi.advanceTimersByTimeAsync(0);
		expect(answers).toEqual(["", "verified"]);
	});

	it("binds an answer to its question across consecutive prompts of the same type", async () => {
		const answers: string[] = [];
		const session = signIns.start("questions", async ({ prompt }) => {
			answers.push(await prompt({ type: "text", message: "Account" }));
			answers.push(await prompt({ type: "text", message: "Organization" }));
		});
		signIns.submitOAuthCode(session.id, "first", session.promptId);
		await vi.advanceTimersByTimeAsync(0);
		const next = signIns.getOAuthSession(session.id);
		if (!next) throw new Error("Missing organization question");
		expect(() => signIns.submitOAuthCode(session.id, "first", session.promptId)).toThrow(/question.*changed/i);
		expect(signIns.getOAuthSession(session.id)).toBe(next);
		expect(answers).toEqual(["first"]);
		signIns.submitOAuthCode(session.id, "second", next.promptId);
		await vi.advanceTimersByTimeAsync(0);
		expect(answers).toEqual(["first", "second"]);
	});

	it("keeps a question's identity when its authorization link changes", async () => {
		const answer = vi.fn();
		let update: (() => void) | undefined;
		const session = signIns.start("link", async ({ prompt, notify }) => {
			update = () => notify({ type: "auth_url", url: "https://example.test/continue" });
			answer(await prompt({ type: "manual_code", message: "Return address" }));
		});
		expect(session.promptId).toEqual(expect.any(String));
		if (!update) throw new Error("Missing authorization-link update");
		update();
		const next = signIns.getOAuthSession(session.id);
		if (!next) throw new Error("Missing return-address question");
		expect(next.revision).toBeGreaterThan(session.revision);
		expect(next.promptId).toBe(session.promptId);
		signIns.submitOAuthCode(session.id, "callback", session.promptId);
		await vi.advanceTimersByTimeAsync(0);
		expect(answer).toHaveBeenCalledWith("callback");
	});

	it.each(["text", "secret", "manual_code"] as const)("requires an answer to an ordinary %s prompt", async (type) => {
		const answer = vi.fn();
		const session = signIns.start("required", async ({ prompt }) => {
			answer(await prompt({ type, message: "Required input" }));
		});
		expect(session.promptOptional).toBe(false);
		expect(() => signIns.submitOAuthCode(session.id, "  ", session.promptId)).toThrow(/empty/);
		expect(answer).not.toHaveBeenCalled();
		signIns.submitOAuthCode(session.id, "value", session.promptId);
		await vi.advanceTimersByTimeAsync(0);
		expect(answer).toHaveBeenCalledWith("value");
	});
});
