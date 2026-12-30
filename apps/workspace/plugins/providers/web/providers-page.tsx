import { useLanguage, type useLabels } from "@/lib/language";
import { CopyButton } from "@/components/copy-button";
import {
	isCompositionKey,
	type CatalogueConnection,
	type ModelCatalogue,
	type OAuthSessionState,
	type ProviderCatalogEntry,
} from "@tome/shared";
import { CheckmarkCircle01Icon, Delete02Icon, Key01Icon, Link01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { type Ref, useId, useCallback, useEffect, useRef, useState } from "react";
import { EndpointSetup, EditModels } from "./endpoint-form";
import { PromptCache } from "./prompt-cache";
import { ProviderMark } from "./brand-marks";
import { Badge, Button, Input, Modal, PageRows, PageSection } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { subscribeOAuthEvents } from "@/lib/server-events";

type ConnectionMode = "oauth" | "api-key" | "endpoint";

const refreshFailure = "Could not refresh sign-in. Return to this window to retry.";

function connectionDetails(account: CatalogueConnection, t: ReturnType<typeof useLabels>) {
	const chat = account.models.length;
	const image = account.specialists?.image;
	const classifier = account.specialists?.classifier;
	return [
		{ oauth: "OAuth", endpoint: t("Endpoint"), env: t("Environment"), plugin: t("Plugin"), "api-key": t("API key") }[
			account.login
		],
		chat && (chat === 1 ? t("1 chat model") : t("{count} chat models", { count: chat })),
		image && (image === 1 ? t("1 image model") : t("{count} image models", { count: image })),
		classifier && (classifier === 1 ? t("1 classifier") : t("{count} classifiers", { count: classifier })),
	]
		.filter(Boolean)
		.join(" · ");
}

function isPendingSignIn(session: OAuthSessionState | null): session is OAuthSessionState {
	return !!session && !["completed", "failed", "cancelled"].includes(session.status);
}

async function beginSignIn(provider: string, method: "api-key" | "oauth") {
	// Updates can beat the start response. Only that response identifies this window's sign-in.
	const early = new Map<string, OAuthSessionState>();
	const release = subscribeOAuthEvents((session) => {
		if (session.provider !== provider) return;
		const last = early.get(session.id);
		if (!last || last.revision < session.revision) early.set(session.id, session);
	});
	try {
		const session = await api.startProviderSignIn(provider, method);
		const latest = early.get(session.id);
		return latest && latest.revision > session.revision ? latest : session;
	} finally {
		release();
	}
}

function cancelSignIn(session: OAuthSessionState | null) {
	if (isPendingSignIn(session) && session.status !== "saving")
		void api.cancelOAuth(session.id).catch(() => console.warn("Could not cancel provider sign-in."));
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
	return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

export function ProvidersView({
	catalogue,
	providerCatalog,
	onConnected,
	searchRef,
}: {
	catalogue: ModelCatalogue;
	providerCatalog: readonly ProviderCatalogEntry[];
	onConnected?: () => void;
	searchRef?: Ref<HTMLInputElement>;
}) {
	const { t, catalogueText } = useLanguage();

	const queryClient = useQueryClient();
	const formId = useId();
	const [selected, setSelected] = useState<
		| {
				entry: ProviderCatalogEntry;
				mode: ConnectionMode;
		  }
		| { mode: "models"; connection: CatalogueConnection }
		| null
	>(null);
	const editing = selected?.mode === "models" ? selected.connection : null;
	const selectedEntry = selected?.mode === "models" ? null : (selected?.entry ?? null);
	const selectedMode = selected?.mode ?? null;
	const interactive = selectedMode === "oauth" || (selectedMode === "api-key" && selectedEntry?.interactiveKey);
	const [apiKey, setApiKey] = useState("");
	const [discovering, setDiscovering] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const [oauthSession, setOAuthSession] = useState<OAuthSessionState | null>(null);
	const [oauthCode, setOAuthCode] = useState("");
	const [listError, setListError] = useState<string | null>(null);
	const [checkingModels, setCheckingModels] = useState(false);
	const [search, setSearch] = useState("");
	const results = useRef<HTMLDivElement>(null);

	const completedSessionRef = useRef<string | null>(null);
	const activeModalTokenRef = useRef(0);
	const activeOAuthSessionRef = useRef<OAuthSessionState | null>(null);

	const chatReady =
		oauthSession?.status === "completed" &&
		catalogue.connections.some(
			(connection) => connection.id === oauthSession.provider && connection.ready && connection.models.length > 0,
		);
	useEffect(() => {
		if (!onConnected || !chatReady || completedSessionRef.current === oauthSession.id) return;
		completedSessionRef.current = oauthSession.id;
		onConnected();
	}, [onConnected, chatReady, oauthSession]);

	const receiveSession = useCallback(
		(session: OAuthSessionState, starting = false) => {
			const current = activeOAuthSessionRef.current;
			if (!starting && (current?.id !== session.id || current.revision >= session.revision)) return;
			activeOAuthSessionRef.current = session;
			if (current?.promptId !== session.promptId) setOAuthCode("");
			setError((err) => (err === refreshFailure ? null : err));
			setOAuthSession(session);
			if (session.status === "completed") void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
		},
		[queryClient],
	);

	useEffect(() => subscribeOAuthEvents(receiveSession), [receiveSession]);

	useEffect(() => {
		const onFocus = () => {
			const current = activeOAuthSessionRef.current;
			if (!isPendingSignIn(current)) return;
			void api
				.getOAuth(current.id)
				.then((fresh) => {
					if (activeOAuthSessionRef.current !== current || fresh.id !== current.id) return;
					setError((err) => (err === refreshFailure ? null : err));
					receiveSession(fresh);
				})
				.catch(() => {
					if (activeOAuthSessionRef.current === current) setError((err) => err ?? refreshFailure);
				});
		};
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [receiveSession]);

	useEffect(() => {
		return () => {
			activeModalTokenRef.current += 1;
			cancelSignIn(activeOAuthSessionRef.current);
			activeOAuthSessionRef.current = null;
		};
	}, []);

	const openProviderModal = (entry: ProviderCatalogEntry, mode: ConnectionMode) => {
		activeModalTokenRef.current += 1;
		const connection = entry.id === "custom-endpoint" ? { ...entry, id: `custom-${crypto.randomUUID()}` } : entry;
		setSelected({ entry: connection, mode });
		setSaving(false);
		setDiscovering(false);
		setError(null);
		setApiKey("");
		setOAuthCode("");
		activeOAuthSessionRef.current = null;
		setOAuthSession(null);
		if (mode === "oauth" || (mode === "api-key" && entry.interactiveKey))
			void startSignIn(entry.id, mode, activeModalTokenRef.current);
	};

	const closeModal = useCallback(() => {
		activeModalTokenRef.current += 1;
		cancelSignIn(activeOAuthSessionRef.current);
		setSelected(null);
		activeOAuthSessionRef.current = null;
		setOAuthSession(null);
		setOAuthCode("");
		setApiKey("");
		setError(null);
	}, []);

	useEffect(() => {
		if (!selected || selected.mode === "endpoint" || selected.mode === "models") return;
		const current = providerCatalog.find(({ id }) => id === selected.entry.id);
		if (
			!current ||
			current.name !== selected.entry.name ||
			!(selected.mode === "oauth" ? current.supportsOAuth : current.supportsApiKey)
		)
			closeModal();
	}, [providerCatalog, selected, closeModal]);

	const startSignIn = async (
		providerId: string,
		method: "api-key" | "oauth",
		token = ++activeModalTokenRef.current,
	) => {
		setSaving(false);
		activeOAuthSessionRef.current = null;
		setOAuthSession(null);
		setOAuthCode("");
		setError(null);
		try {
			const session = await beginSignIn(providerId, method);
			if (activeModalTokenRef.current !== token) {
				cancelSignIn(session);
				return;
			}
			receiveSession(session, true);
		} catch (err) {
			if (activeModalTokenRef.current !== token) return;
			setError(err instanceof Error ? err.message : String(err));
		}
	};

	async function runInModal<T>(
		setBusy: (busy: boolean) => void,
		request: () => Promise<T>,
		done: (result: T) => void,
		current: () => boolean = () => true,
	) {
		const token = activeModalTokenRef.current;
		setBusy(true);
		setError(null);
		try {
			const result = await request();
			if (activeModalTokenRef.current === token) done(result);
		} catch (err) {
			if (activeModalTokenRef.current === token && current())
				setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (activeModalTokenRef.current === token) setBusy(false);
		}
	}

	const optionalOAuthText = oauthSession?.promptType === "text" && oauthSession.promptOptional;
	const handleSubmitOAuthCode = (overrideValue?: string) => {
		const value = (overrideValue ?? oauthCode).trim();
		if (!oauthSession?.promptId || (!value && !optionalOAuthText)) return;
		const { id, promptId } = oauthSession;
		return runInModal(
			setSaving,
			() => api.submitOAuthCode(id, value, promptId),
			receiveSession,
			() => activeOAuthSessionRef.current?.promptId === promptId,
		);
	};

	async function updateConnection(save: () => Promise<ModelCatalogue>) {
		try {
			return await save();
		} finally {
			// A rejected edit can mean another window already changed the account.
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
		}
	}

	const saveConnection = (save: () => Promise<ModelCatalogue>) =>
		runInModal(
			setSaving,
			() => updateConnection(save),
			(next) => {
				if (!next.needsSetup) onConnected?.();
				closeModal();
			},
		);

	async function changeProvider(save: () => Promise<ModelCatalogue>) {
		setListError(null);
		try {
			await updateConnection(save);
		} catch (err) {
			setListError(err instanceof Error ? err.message : String(err));
		}
	}

	async function setAccountModels(enabled: boolean) {
		setCheckingModels(true);
		try {
			await changeProvider(() => api.setAccountModels(enabled));
		} finally {
			setCheckingModels(false);
		}
	}

	const handleSaveApiKey = () => {
		if (!selectedEntry || saving || !apiKey.trim()) return;
		return saveConnection(() => api.saveApiKey(selectedEntry.id, apiKey.trim()));
	};

	function saveFooter(requiredValue: string, label: string) {
		return (
			<>
				{error && (
					<p role="alert" className="wrap-anywhere text-xs text-destructive">
						{error}
					</p>
				)}
				<div className="flex flex-wrap justify-end gap-2">
					<Button disabled={saving} onClick={closeModal} variant="outline">
						{t("Cancel")}
					</Button>
					<Button disabled={saving || discovering || !requiredValue.trim()} type="submit">
						{label}
					</Button>
				</div>
			</>
		);
	}

	function reconnectButton(conn: CatalogueConnection) {
		if (!conn.error || conn.login !== "oauth") return null;
		const entry = providerCatalog.find((item) => item.id === conn.id);
		return entry?.supportsOAuth ? (
			<Button size="sm" variant="outline" onClick={() => openProviderModal(entry, "oauth")}>
				{t("Reconnect")}
			</Button>
		) : null;
	}

	function providerButton(entry: ProviderCatalogEntry, mode: ConnectionMode) {
		const connected = catalogue.connections.some((c) => c.id === entry.id && c.ready);
		return (
			<button
				className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-start transition-colors hover:border-ring/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
				key={entry.id}
				onClick={() => openProviderModal(entry, mode)}
				type="button"
			>
				<div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary/50">
					<ProviderMark label={entry.name} mark={entry.mark ?? entry.id} size={20} />
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">
						<span className="text-sm font-medium text-foreground">
							{catalogueText(mode === "oauth" ? (entry.oauthLabel ?? entry.name) : entry.name)}
						</span>
						{connected && <Badge variant="success">{t("Connected")}</Badge>}
					</div>
					<p className="mt-0.5 text-xs text-muted-foreground">
						{catalogueText(mode === "api-key" ? entry.keySummary : entry.summary)}
					</p>
				</div>
			</button>
		);
	}

	const words = search.toLowerCase().match(/\S+/g);
	function providerGroup(mode: ConnectionMode, entries: ProviderCatalogEntry[], title: string, description = "") {
		const matches = entries.filter((entry) => {
			if (!words) return true;
			const detail =
				mode === "oauth" ? (entry.oauthLabel ?? "") : mode === "api-key" ? entry.keySummary : entry.summary;
			const text = [
				entry.id,
				entry.name,
				catalogueText(entry.name),
				mode,
				mode === "endpoint" ? entry.defaultModel : title,
				detail,
				catalogueText(detail),
			]
				.join(" ")
				.toLowerCase();
			return words.every((word) => text.includes(word));
		});
		if (!matches.length) return null;
		return (
			<PageSection key={mode} title={title} description={description}>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					{matches.map((entry) => providerButton(entry, mode))}
				</div>
			</PageSection>
		);
	}

	const groups = [
		providerGroup(
			"oauth",
			providerCatalog.filter((p) => p.supportsOAuth),
			t("Sign in with your account"),
		),
		providerGroup(
			"api-key",
			providerCatalog.filter((p) => p.supportsApiKey),
			t("Bring your API key"),
			t("tome encrypts keys on the host."),
		),
		providerGroup(
			"endpoint",
			providerCatalog.filter((p) => p.supportsEndpoint),
			t("Local and custom endpoints"),
		),
	];
	const retrySignIn =
		oauthSession?.status === "failed" || oauthSession?.status === "cancelled" || (!oauthSession && Boolean(error));
	return (
		<div className="space-y-8">
			{listError && (
				<p role="alert" className="wrap-anywhere text-xs text-destructive">
					{listError}
				</p>
			)}
			{catalogue.connections.length > 0 && (
				<PageSection title={t("Connected providers")}>
					<PageRows>
						{catalogue.connections.map((conn) => (
							<fieldset
								aria-label={conn.label}
								className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3.5"
								key={conn.id}
							>
								<div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
									<div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/40">
										<ProviderMark label={conn.label} mark={conn.mark ?? conn.provider} size={20} />
									</div>
									<div className="min-w-0 wrap-anywhere">
										<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
											<span className="text-sm font-medium text-foreground">{conn.label}</span>
											{conn.isDefault && <Badge variant="success">{t("Default")}</Badge>}
											{conn.accountModels && <Badge variant="outline">{t("Account models")}</Badge>}
										</div>
										<div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
											<p className="text-balance">{connectionDetails(conn, t)}</p>
											{conn.defaultModel && <p>{conn.defaultModel}</p>}
											{conn.baseUrl && <p>{conn.baseUrl}</p>}
											{conn.error && (
												<p role="status" className="mt-1 text-warning">
													{conn.error}
												</p>
											)}
										</div>
										{conn.ready && conn.promptCache && (
											<PromptCache
												value={conn.promptCache}
												save={(options) => changeProvider(() => api.setPromptCache(conn.id, options))}
											/>
										)}
										{conn.id === "openrouter" && conn.ready && conn.login !== "env" && (
											<div className="mt-1 flex flex-wrap items-center gap-x-4">
												<Button
													size="sm"
													className="px-0"
													variant="link"
													disabled={checkingModels}
													onClick={() => setAccountModels(true)}
													title={t("Ask OpenRouter which installed chat models this account can use")}
												>
													<HugeiconsIcon icon={RefreshIcon} size={13} />
													{checkingModels
														? t("Checking…")
														: conn.accountModels
															? t("Refresh models")
															: t("Check models")}
												</Button>
												{conn.accountModels && (
													<Button
														size="sm"
														className="px-0 text-muted-foreground"
														variant="link"
														disabled={checkingModels}
														onClick={() => setAccountModels(false)}
														title={t("Use the full installed list without checking access")}
													>
														{t("Show all")}
													</Button>
												)}
											</div>
										)}
									</div>
								</div>
								<div className="flex flex-wrap items-center gap-2 empty:hidden">
									{reconnectButton(conn)}
									{conn.endpointVersion && (
										<Button
											size="sm"
											variant="outline"
											onClick={() => {
												setError(null);
												setSaving(false);
												setDiscovering(false);
												setSelected({ mode: "models", connection: conn });
											}}
										>
											{t("Edit models")}
										</Button>
									)}
									{conn.ready && conn.models.length > 0 && !conn.isDefault && (
										<Button
											onClick={() => changeProvider(() => api.setDefaultModel(conn.id, conn.defaultModel))}
											size="sm"
											variant="outline"
										>
											{t("Set default")}
										</Button>
									)}
									{conn.login !== "env" && (conn.login !== "plugin" || !conn.ready) && (
										<Button
											aria-label={t("Disconnect {name}", { name: conn.label })}
											onClick={() => changeProvider(() => api.removeConnection(conn.id))}
											size="sm"
											variant="ghost"
										>
											<HugeiconsIcon icon={Delete02Icon} size={14} />
											<span>{t("Disconnect")}</span>
										</Button>
									)}
								</div>
							</fieldset>
						))}
					</PageRows>
				</PageSection>
			)}
			<div className="space-y-3">
				<Input
					ref={searchRef}
					className="max-sm:h-11 max-sm:text-base"
					type="search"
					aria-label={t("Find a provider")}
					placeholder={t("Find a provider…")}
					value={search}
					onChange={(event) => setSearch(event.target.value)}
					onKeyDown={(event) => {
						if (isCompositionKey(event.nativeEvent)) return;
						if (event.key === "Escape" && search) {
							event.preventDefault();
							setSearch("");
						} else if (event.key === "Enter") {
							event.preventDefault();
							results.current?.querySelector("button")?.focus();
						}
					}}
				/>
				{!groups.some(Boolean) && (
					<p role="status" className="text-sm text-muted-foreground">
						{t("No providers found.")}
					</p>
				)}
			</div>
			<div ref={results} className="space-y-8 empty:hidden">
				{groups}
			</div>
			<Modal
				description={
					editing?.baseUrl ??
					catalogueText((selectedMode === "api-key" ? selectedEntry?.keySummary : selectedEntry?.summary) ?? "")
				}
				onOpenChange={(open) => {
					if (!open && oauthSession?.status !== "saving" && (!saving || interactive)) closeModal();
				}}
				open={selected !== null && !(onConnected && chatReady)}
				title={
					editing
						? t("Models for {name}", { name: editing.label })
						: selectedEntry
							? t("Connect {name}", { name: catalogueText(selectedEntry.name) })
							: ""
				}
			>
				{selectedEntry && interactive && (
					<div className="space-y-4">
						{oauthSession?.status === "saving" ? (
							<p role="status" className="text-sm text-muted-foreground">
								{t("Saving…")}
							</p>
						) : oauthSession?.status === "completed" ? (
							<div className="rounded-xl border border-success/30 bg-success/10 p-4 text-center space-y-2">
								<HugeiconsIcon className="mx-auto text-success" icon={CheckmarkCircle01Icon} size={28} />
								<div className="text-sm font-medium text-foreground">
									{t("Signed in to {name}", { name: selectedEntry.name })}
								</div>
								<p className="text-xs text-muted-foreground">
									{selectedMode === "api-key"
										? t("API key saved.")
										: t("Your sign-in details are encrypted and saved.")}
								</p>
								<Button className="mt-2" onClick={closeModal} size="sm">
									{t("Done")}
								</Button>
							</div>
						) : (
							<>
								{oauthSession?.status.startsWith("waiting_") && (
									<p className="text-xs text-muted-foreground">
										{t("Sign in by")}{" "}
										<time dateTime={oauthSession.expiresAt}>
											{new Date(oauthSession.expiresAt).toLocaleTimeString([], {
												hour: "numeric",
												minute: "2-digit",
											})}
										</time>
										.
									</p>
								)}
								{oauthSession?.userCode && (
									<div className="rounded-xl border border-border bg-secondary/50 p-4 text-center space-y-2">
										<div className="text-xs text-muted-foreground">
											{t("Enter this one-time code in your browser.")}
										</div>
										<div className="flex flex-wrap items-center justify-center gap-2">
											<code className="wrap-anywhere rounded-lg bg-card px-3 py-1.5 font-mono text-lg font-semibold tracking-wider text-foreground border border-border">
												{oauthSession.userCode}
											</code>
											<CopyButton
												key={oauthSession.id}
												text={oauthSession.userCode}
												label={t("Copy sign-in code")}
											/>
										</div>
									</div>
								)}

								{isSafeHttpUrl(oauthSession?.authUrl) ? (
									<div className="space-y-2.5">
										<ol className="list-decimal ps-5 space-y-1.5 text-xs text-muted-foreground">
											<li>{t("Open the sign-in page and follow your provider’s instructions.")}</li>
											<li>
												{oauthSession.userCode
													? t("Enter the one-time code shown above, then return to tome.")
													: t(
															"Return to tome when you finish. Only paste a code if your provider asks you to.",
														)}
											</li>
										</ol>
										<a
											className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
											href={oauthSession.authUrl}
											rel="noreferrer"
											target="_blank"
										>
											<HugeiconsIcon icon={Link01Icon} size={15} />
											<span>{t("Open {name} sign-in", { name: selectedEntry.name })}</span>
										</a>
									</div>
								) : !retrySignIn && (!oauthSession || oauthSession.status === "starting") ? (
									<div role="status" className="py-4 text-center text-xs text-muted-foreground">
										{t("Starting sign-in session…")}
									</div>
								) : null}

								{oauthSession?.status === "waiting_code" &&
									oauthSession.promptType === "select" &&
									oauthSession.promptOptions &&
									oauthSession.promptOptions.length > 0 && (
										<div className="space-y-2">
											<div className="text-xs font-medium text-foreground">
												{oauthSession.promptMessage || t("Choose a sign-in method")}
											</div>
											<div className="space-y-2">
												{oauthSession.promptOptions.map((opt) => (
													<button
														className="flex w-full flex-col rounded-xl border border-border bg-card px-3.5 py-2.5 text-start transition-colors hover:border-ring/60 hover:bg-accent/50 disabled:opacity-50 cursor-pointer"
														disabled={saving || !oauthSession.promptId}
														key={opt.id}
														onClick={() => void handleSubmitOAuthCode(opt.id)}
														type="button"
													>
														<span className="text-sm font-medium text-foreground">{opt.label}</span>
														{opt.description && (
															<span className="mt-0.5 text-xs text-muted-foreground">
																{opt.description}
															</span>
														)}
													</button>
												))}
											</div>
										</div>
									)}

								{oauthSession?.status === "waiting_code" && oauthSession.promptType !== "select" && (
									<form
										className="space-y-2 pt-2 border-t border-border"
										onSubmit={(event) => {
											event.preventDefault();
											if (!saving) void handleSubmitOAuthCode();
										}}
									>
										<label
											className="block text-xs font-medium text-foreground"
											htmlFor={`${formId}-oauth-code`}
										>
											{oauthSession.promptMessage || t("Paste authorization code or callback URL")}
										</label>
										<div className="flex gap-2">
											<Input
												id={`${formId}-oauth-code`}
												type={oauthSession.promptType === "secret" ? "password" : "text"}
												autoComplete={oauthSession.promptType === "manual_code" ? "one-time-code" : "off"}
												autoCapitalize="off"
												spellCheck={false}
												onChange={(e) => setOAuthCode(e.target.value)}
												placeholder={
													oauthSession.promptPlaceholder ??
													(oauthSession.promptType === "manual_code" ? t("Paste code or full URL…") : "")
												}
												value={oauthCode}
											/>
											<Button
												disabled={
													saving || !oauthSession.promptId || (!oauthCode.trim() && !optionalOAuthText)
												}
												type="submit"
											>
												{saving ? t("Verifying…") : t("Continue")}
											</Button>
										</div>
									</form>
								)}

								{oauthSession?.status === "cancelled" && !error && !oauthSession.error && (
									<p role="status" className="text-sm">
										{t("Sign-in was cancelled.")}
									</p>
								)}
								{(error || oauthSession?.error) && (
									<div
										role="alert"
										className="wrap-anywhere rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
									>
										{error === refreshFailure ? t(refreshFailure) : error || oauthSession?.error}
									</div>
								)}

								<div className="flex flex-wrap justify-end gap-2 pt-2">
									<Button onClick={closeModal} size="sm" variant="outline">
										{t("Cancel")}
									</Button>
									{retrySignIn && (
										<Button
											onClick={() =>
												void startSignIn(selectedEntry.id, selectedMode === "api-key" ? "api-key" : "oauth")
											}
											size="sm"
										>
											{t("Try again")}
										</Button>
									)}
								</div>
							</>
						)}
					</div>
				)}

				{selectedEntry && selectedMode === "api-key" && !interactive && (
					<form
						className="space-y-4"
						onSubmit={(e) => {
							e.preventDefault();
							void handleSaveApiKey();
						}}
					>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-api-key`}>
								{t("API key")}
							</label>
							<Input
								id={`${formId}-api-key`}
								autoFocus
								disabled={saving}
								onChange={(e) => setApiKey(e.target.value)}
								placeholder={selectedEntry.keyPlaceholder || t("Paste your API key…")}
								type="password"
								value={apiKey}
							/>
							{selectedEntry.keyUrl && (
								<a
									className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
									href={selectedEntry.keyUrl}
									rel="noreferrer"
									target="_blank"
								>
									<HugeiconsIcon icon={Key01Icon} size={12} />
									<span>{t("Get an API key from {name}", { name: selectedEntry.name })}</span>
								</a>
							)}
						</div>
						{saveFooter(apiKey, saving ? t("Saving…") : t("Save key"))}
					</form>
				)}

				{editing && <EditModels connection={editing} saving={saving} save={saveConnection} footer={saveFooter} />}
				{selectedEntry && selectedMode === "endpoint" && (
					<EndpointSetup
						entry={selectedEntry}
						saving={saving}
						save={saveConnection}
						footer={saveFooter}
						discovering={discovering}
						reset={() => {
							activeModalTokenRef.current++;
							setDiscovering(false);
							setError(null);
						}}
						discover={(url, key, format, done) =>
							runInModal(
								setDiscovering,
								() => api.discoverEndpoint(url, key || undefined, format),
								({ models }) => {
									done(models);
									if (!models.length)
										setError(
											t("No models were listed at /models. You can still type a model ID manually below."),
										);
								},
							)
						}
					/>
				)}
			</Modal>
		</div>
	);
}
