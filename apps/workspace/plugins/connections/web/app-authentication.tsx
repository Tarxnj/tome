import { useLabels } from "@/lib/language";
import {
	mcpEndpointProblem,
	isGitHubApp,
	googleAppScope,
	type McpAuthentication,
	type McpServerConfig,
} from "@tome/shared";
import { isPairedDevice } from "@/lib/session-token";
import { type ReactNode, useId, useState, useEffect, useRef } from "react";
import { SignInReturn } from "./sign-in-return";
import { CopyButton } from "@/components/copy-button";
import { Button, Input, Textarea, Modal, buttonVariants } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";

const field = "flex flex-col gap-1.5 text-xs font-medium";

export function McpForm({
	saving,
	save,
	children,
}: {
	saving: boolean;
	save: () => Promise<void>;
	children: ReactNode;
}) {
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				void save();
			}}
		>
			<fieldset className="min-w-0 space-y-4" disabled={saving}>
				{children}
			</fieldset>
		</form>
	);
}

export function AppAuthentication({
	value,
	onChange,
	tokenUrl,
	clientFields,
}: {
	value: McpAuthentication;
	onChange: (value: McpAuthentication) => void;
	tokenUrl?: string;
	clientFields?: ReactNode;
}) {
	const t = useLabels();

	const id = useId();
	const [showClient, setShowClient] = useState(value.method === "browser" && !!value.clientId);
	return (
		<div className="space-y-3">
			<label className={field} htmlFor={id}>
				<span>{t("Connection method")}</span>
				<select
					id={id}
					className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm"
					value={value.method}
					onChange={(e) => {
						switch (e.target.value) {
							case "token":
								onChange({ method: "token", bearerToken: "" });
								break;
							case "browser":
								onChange({ method: "browser" });
								break;
							default:
								onChange({ method: "automatic" });
						}
					}}
				>
					<option value="automatic">{t("Automatic")}</option>
					<option value="browser">{t("Browser sign-in")}</option>
					<option value="token">{t("Access token")}</option>
				</select>
			</label>
			{value.method === "automatic" ? (
				<p className="text-xs leading-relaxed text-muted-foreground">
					{t("If this app needs permission, you’ll get a link to sign in with your browser.")}
				</p>
			) : value.method === "browser" ? (
				(clientFields ?? (
					<details className="text-xs" open={showClient} onToggle={(e) => setShowClient(e.currentTarget.open)}>
						<summary className="w-fit cursor-pointer font-medium text-muted-foreground">
							{t("Use a registered client ID")}
						</summary>
						<label className={`${field} mt-3`} htmlFor={`${id}-client`}>
							<span>{t("Public client ID")}</span>
							<Input
								id={`${id}-client`}
								autoComplete="off"
								value={value.clientId ?? ""}
								onChange={(event) =>
									onChange({
										method: "browser",
										...(event.target.value.trim() && { clientId: event.target.value.trim() }),
									})
								}
							/>
						</label>
						<p className="mt-1.5 wrap-anywhere text-muted-foreground">
							{isPairedDevice() ? (
								t("Register the return address shown on the host computer.")
							) : (
								<>
									{t("Register the return address")} <code>{callbackUrl()}</code> {t("on this computer.")}
								</>
							)}{" "}
							{t("Keep the client secret out of this field.")}
						</p>
					</details>
				))
			) : (
				<>
					<label className={field} htmlFor={`${id}-token`}>
						<span>{t("Access token")}</span>
						<Input
							id={`${id}-token`}
							type="password"
							autoComplete="off"
							required
							value={value.bearerToken}
							onChange={(event) => onChange({ method: "token", bearerToken: event.target.value })}
						/>
					</label>
					{tokenUrl && (
						<a
							className="text-xs font-medium underline underline-offset-4"
							target="_blank"
							rel="noreferrer"
							href={tokenUrl}
						>
							{t("Get a token from GitHub")}
						</a>
					)}
				</>
			)}
		</div>
	);
}

function callbackUrl(google = false) {
	return `http://127.0.0.1:${window.location.port || "80"}/${google ? "google-workspace" : "app-sign-in"}-callback`;
}

export function ChangeSignIn({
	app,
	onClose,
	onSaved,
}: {
	app: McpServerConfig;
	onClose: () => void;
	onSaved: (app: McpServerConfig) => void;
}) {
	const t = useLabels();

	const fieldId = useId();
	const google = !!googleAppScope(app.url);
	const provider = google ? "Google" : isGitHubApp(app.url) ? "GitHub" : undefined;
	const [clientId, setClientId] = useState("");
	const [clientSecret, setClientSecret] = useState("");
	const [value, setValue] = useState<McpAuthentication>(
		!google && app.usesAccessToken ? { method: "token", bearerToken: "" } : { method: "browser" },
	);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const required = app.clientSetup === "required";
	const addressIssue = app.url && mcpEndpointProblem(new URL(app.url), value.method !== "automatic");
	const blocked =
		value.method === "token"
			? !value.bearerToken.trim()
			: value.method === "browser" && (required || !!clientSecret.trim()) && !clientId.trim();
	async function save() {
		if (busy || blocked || addressIssue) return;
		setError("");
		setBusy(true);
		try {
			onSaved(
				await api.changeAppAuthentication(
					app.id,
					value.method === "browser" && clientId.trim()
						? {
								method: "registration",
								client: {
									clientId: clientId.trim(),
									...(clientSecret.trim() && { clientSecret: clientSecret.trim() }),
								},
							}
						: value,
				),
			);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
			setBusy(false);
		}
	}
	const fields = provider && (
		<div className="space-y-3">
			<p className="text-xs leading-relaxed text-muted-foreground">
				<a
					href={
						google
							? "https://console.cloud.google.com/auth/overview/personal?apis=ws%2Cwsmcp%2Ctasksmcp&clientType=web&isAgent=true"
							: "https://github.com/settings/developers"
					}
					target="_blank"
					rel="noreferrer"
					className="font-medium text-foreground underline underline-offset-4"
				>
					{t("Register a {provider} client", { provider })}
				</a>{" "}
				{google ? t("for an AI agent with this callback address.") : t("with this callback address.")}
			</p>
			<div className="flex items-center gap-2 rounded-md bg-muted py-1 pl-2 pr-1">
				<code className="min-w-0 flex-1 select-all wrap-anywhere text-xs">{callbackUrl(google)}</code>
				<CopyButton text={callbackUrl(google)} label={t("Copy callback address")} compact />
			</div>
			<label className={field} htmlFor={`${fieldId}-identifier`}>
				<span>{t("Client ID")}</span>
				<Textarea
					id={`${fieldId}-identifier`}
					className="min-h-0 resize-none wrap-anywhere font-mono text-xs"
					rows={2}
					value={clientId}
					autoCapitalize="none"
					autoComplete="off"
					maxLength={1024}
					spellCheck={false}
					onChange={(event) => setClientId(event.target.value)}
				/>
			</label>
			<label className={field} htmlFor={`${fieldId}-secret`}>
				<span>{t("Client secret")}</span>
				<Input
					id={`${fieldId}-secret`}
					value={clientSecret}
					autoComplete="new-password"
					maxLength={4096}
					type="password"
					placeholder={t("If issued by the provider")}
					onChange={(event) => setClientSecret(event.target.value)}
				/>
			</label>
			<p className="text-xs leading-relaxed text-muted-foreground">
				{required
					? t("tome encrypts this registration on this computer for this app.")
					: t("Leave both fields blank to use the host’s settings and clear any saved registration.")}
			</p>
		</div>
	);
	return (
		<Modal
			open
			title={required ? t("Set up {name} sign-in", { name: provider ?? app.name }) : t("Change sign-in")}
			onOpenChange={(open) => {
				if (!open && !busy) onClose();
			}}
		>
			<McpForm saving={busy} save={save}>
				<p className="text-sm wrap-anywhere">
					{app.name} <span className="block text-xs text-muted-foreground">{app.url}</span>
				</p>
				{google ? (
					fields
				) : (
					<AppAuthentication
						value={value}
						clientFields={fields}
						onChange={(next) => {
							setValue(next);
							setClientId("");
							setClientSecret("");
						}}
					/>
				)}
				{!required && (
					<p className="text-xs text-muted-foreground">
						{t(
							"Saving keeps workspace access, cancels pending tool requests and clears saved approvals for this app.",
						)}
					</p>
				)}
				{(addressIssue || error) && (
					<p role="alert" className="text-xs text-destructive">
						{addressIssue || error}
					</p>
				)}
				<div className="flex flex-wrap justify-end gap-2">
					<Button variant="outline" onClick={onClose}>
						{t("Cancel")}
					</Button>
					<Button type="submit" disabled={blocked || !!addressIssue}>
						{busy ? t("Saving…") : t("Save and connect")}
					</Button>
				</div>
			</McpForm>
		</Modal>
	);
}

export function useAppSignIn(apps: readonly McpServerConfig[], clearError: () => void) {
	const t = useLabels();

	const [signIn, setSignIn] = useState<{ id: string; url: string; opened: boolean }>();
	const [preparing, setPreparing] = useState<string>();
	const [problem, setProblem] = useState<{ id: string; message: string }>();
	const sequence = useRef(0);
	const paired = isPairedDevice();
	useEffect(() => {
		const id = signIn?.id ?? problem?.id;
		if (id && !apps.some((app) => app.id === id && app.enabled && app.signInRequired)) {
			setSignIn(undefined);
			setProblem(undefined);
		}
	}, [apps, signIn, problem]);
	const loginUrl = signIn?.url;
	useEffect(() => {
		if (!loginUrl) return;
		const timer = window.setTimeout(() => setSignIn(undefined), 600000);
		return () => window.clearTimeout(timer);
	}, [loginUrl]);

	async function start(app: McpServerConfig) {
		if (paired) return;
		const request = ++sequence.current;
		setSignIn(undefined);
		setPreparing(app.id);
		clearError();
		setProblem(undefined);
		try {
			const { url } = await api.appSignIn(app);
			if (request === sequence.current) setSignIn({ id: app.id, url, opened: false });
		} catch (error) {
			if (request === sequence.current)
				setProblem({ id: app.id, message: error instanceof Error ? error.message : String(error) });
		} finally {
			if (request === sequence.current) setPreparing(undefined);
		}
	}
	async function cancel() {
		const id = preparing ?? signIn?.id;
		if (!id) return true;
		const request = ++sequence.current;
		clearError();
		setProblem(undefined);
		try {
			await api.cancelAppSignIn(id);
			if (request !== sequence.current) return false;
			setSignIn(undefined);
			return true;
		} catch (error) {
			if (request === sequence.current)
				setProblem({ id, message: error instanceof Error ? error.message : String(error) });
			return false;
		} finally {
			if (request === sequence.current) setPreparing(undefined);
		}
	}
	function status(app: McpServerConfig) {
		if (app.status === "connected" && !app.tools.length && !app.context)
			return (
				<p role="status" className="text-xs text-muted-foreground">
					{t("This app currently offers no tools, prompts or resources.")}
				</p>
			);
		if (!app.enabled || !app.signInRequired) return null;
		if (paired)
			return <p className="text-xs text-muted-foreground">{t("Sign in from Apps on the host computer.")}</p>;
		if (preparing === app.id)
			return (
				<Button size="sm" variant="ghost" onClick={cancel}>
					{t("Cancel sign-in")}
				</Button>
			);
		if (problem?.id !== app.id && signIn?.id !== app.id) return null;
		return (
			<>
				{problem?.id === app.id && (
					<p role="alert" className="text-xs text-destructive leading-relaxed wrap-anywhere">
						{problem.message}
					</p>
				)}
				{signIn?.id === app.id && (
					<SignInLink
						name={app.googleSignIn ? "Google" : app.name}
						url={signIn.url}
						opened={signIn.opened}
						onOpen={() => setSignIn({ ...signIn, opened: true })}
						onCancel={cancel}
					/>
				)}
			</>
		);
	}
	return { start, cancel, status, preparing, paired, active: signIn?.id };
}

function SignInLink({
	name,
	url,
	opened,
	onOpen,
	onCancel,
}: {
	name: string;
	url: string;
	opened: boolean;
	onOpen: () => void;
	onCancel: () => void;
}) {
	const t = useLabels();

	const destination = new URL(url);
	const scope = destination.searchParams.get("scope");
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-foreground/40 py-1 pl-3">
			<div className="min-w-0 flex-1 basis-48 text-xs leading-relaxed">
				<p role="status" className="font-medium">
					{opened ? t("Finish signing in with your browser") : t("Ready to sign in")}
				</p>
				<p className="wrap-anywhere text-muted-foreground">{destination.host}</p>
				{scope && (
					<details>
						<summary className="w-fit cursor-pointer">{t("Requested access")}</summary>
						<p className="wrap-anywhere font-mono text-muted-foreground">{scope}</p>
					</details>
				)}
			</div>
			<div className="flex min-w-0 flex-wrap items-center gap-2">
				<Button size="sm" variant="ghost" onClick={onCancel}>
					{t("Cancel sign-in")}
				</Button>
				<a
					className={buttonVariants({
						size: "sm",
						className: "max-w-full h-auto min-h-8 whitespace-normal wrap-anywhere text-center",
					})}
					target="_blank"
					rel="noreferrer"
					href={url}
					onClick={onOpen}
				>
					{opened ? t("Open again") : t("Continue to {name}", { name })}
				</a>
			</div>
			{opened && <SignInReturn key={url} request={destination} />}
		</div>
	);
}
