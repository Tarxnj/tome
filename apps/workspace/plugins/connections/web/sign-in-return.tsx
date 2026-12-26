import { useLabels } from "@/lib/language";
import { mcpSignInCode } from "@tome/shared";
import { useId, useState } from "react";
import { Button, Input } from "@/components/ui/primitives";
import { CopyButton } from "@/components/copy-button";

// Send only the matching reply to our own host. Never navigate to a pasted address.
function callbackPath(request: URL, value: string) {
	const reply = URL.parse(value);
	const expected = URL.parse(request.searchParams.get("redirect_uri") ?? "");
	const state = request.searchParams.get("state");
	if (
		!state ||
		!reply ||
		reply.protocol !== "http:" ||
		reply.hostname !== "127.0.0.1" ||
		!["/app-sign-in-callback", "/google-workspace-callback"].includes(reply.pathname) ||
		reply.origin + reply.pathname !== expected?.href ||
		reply.username ||
		reply.password ||
		reply.href.includes("#")
	)
		return;
	const params = reply.searchParams;
	const code = mcpSignInCode(params);
	if (!code || params.get("state") !== state) return;
	const validated = new URLSearchParams({ state, code });
	const issuer = params.get("iss");
	if (issuer !== null) validated.set("iss", issuer);
	return `${reply.pathname}?${validated}`;
}

export function SignInReturn({ request }: { request: URL }) {
	const t = useLabels();

	const inputId = useId();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	return (
		<details
			onToggle={(event) => {
				if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
			}}
			className="basis-full min-w-0 text-xs leading-relaxed"
		>
			<summary className="w-fit cursor-pointer text-muted-foreground">{t("Browser couldn’t return?")}</summary>
			<div className="flex flex-wrap gap-2 items-center justify-between py-2">
				<p className="min-w-0 flex-1 basis-48">
					{t(
						"Open the sign-in link in your browser. If the final page can’t reach tome, paste its full address here. Keep both addresses private.",
					)}
				</p>
				<CopyButton compact text={request.href} label={t("Copy sign-in link")} />
			</div>
			<form
				className="flex flex-wrap gap-2 items-end"
				onSubmit={async (event) => {
					event.preventDefault();
					if (busy) return;
					const form = event.currentTarget;
					const path = callbackPath(request, String(new FormData(form).get("reply") ?? ""));
					form.reset();
					if (!path) {
						setError(t("Use the full return address from this sign-in attempt."));
						return;
					}
					setError("");
					setBusy(true);
					try {
						const result = await fetch(path, {
							credentials: "omit",
							redirect: "error",
							cache: "no-store",
							referrerPolicy: "no-referrer",
						});
						if (!result.ok) setError(t("This sign-in is no longer valid. Check Apps and start again."));
					} catch {
						setError(t("Couldn’t reach tome. Check your connection, then try again."));
					} finally {
						setBusy(false);
					}
				}}
			>
				<label htmlFor={inputId} className="flex min-w-0 flex-1 basis-44 flex-col gap-1">
					{t("Return address")}
					<Input
						id={inputId}
						name="reply"
						type="password"
						autoComplete="off"
						spellCheck={false}
						autoCapitalize="none"
						required
						disabled={busy}
						maxLength={16384}
						className="text-xs h-8"
					/>
				</label>
				<Button type="submit" size="sm" disabled={busy}>
					{busy ? t("Checking…") : t("Finish sign-in")}
				</Button>
			</form>
			{error && (
				<p role="alert" className="mt-2 text-destructive">
					{error}
				</p>
			)}
		</details>
	);
}
