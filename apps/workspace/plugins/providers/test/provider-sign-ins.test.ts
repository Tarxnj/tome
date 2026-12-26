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
		expect(() => signIns.submitOAuthCode(session.id, "  ")).toThrow(/empty/);
		expect(signIns.submitOAuthCode(session.id, " abc ")).toMatchObject({
			status: "waiting_browser",
			promptMessage: null,
		});
		expect(() => signIns.submitOAuthCode(session.id, "second")).toThrow(/not waiting/);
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
		expect(() => signIns.submitOAuthCode(session.id, "abc")).toThrow(/not found/);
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
		expect(() => signIns.submitOAuthCode(other.id, "wrong")).toThrow(/option/i);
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
		expect(() => signIns.submitOAuthCode(session.id, "unused")).toThrow(/not waiting/);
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
});
