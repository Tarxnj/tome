import { useLanguage, type useLabels } from "@/lib/language";
import { CopyButton } from "@/components/copy-button";
import type { CatalogueConnection, ModelCatalogue, OAuthSessionState, ProviderCatalogEntry } from "@tome/shared";
import { CheckmarkCircle01Icon, Delete02Icon, Key01Icon, Link01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { type Ref, useId, useCallback, useEffect, useRef, useState } from "react";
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
		{ oauth: "OAuth", endpoint: t("Endpoint"), env: t("Environment"), "api-key": t("API key") }[account.login],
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

async function beginSignIn(provider: string) {
	// Updates can beat the start response. Only that response identifies this window's sign-in.
	const early = new Map<string, OAuthSessionState>();
	const release = subscribeOAuthEvents((session) => {
		if (session.provider !== provider) return;
		const last = early.get(session.id);
		if (!last || last.revision < session.revision) early.set(session.id, session);
	});
	try {
		const session = await api.startOAuth(provider);
		const latest = early.get(session.id);
		return latest && latest.revision > session.revision ? latest : session;
	} finally {
		release();
	}
}

function cancelSignIn(session: OAuthSessionState | null) {
	if (isPendingSignIn(session))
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
	const [selected, setSelected] = useState<{
		entry: ProviderCatalogEntry;
		mode: ConnectionMode;
	} | null>(null);
	const selectedEntry = selected?.entry ?? null;
	const selectedMode = selected?.mode ?? null;
	const [apiKey, setApiKey] = useState("");
	const [endpointName, setEndpointName] = useState("");
	const [endpointUrl, setEndpointUrl] = useState("");
	const [chosenModel, setChosenModel] = useState<string>();
	const [endpointKey, setEndpointKey] = useState("");
	const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
	const endpointModel = chosenModel ?? discoveredModels[0] ?? selectedEntry?.defaultModel ?? "";
	const [discovering, setDiscovering] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const [oauthSession, setOAuthSession] = useState<OAuthSessionState | null>(null);
	const [oauthCode, setOAuthCode] = useState("");
	const [listError, setListError] = useState<string | null>(null);
	const [checkingModels, setCheckingModels] = useState(false);
	const [search, setSearch] = useState("");
	const results = useRef<HTMLDivElement>(null);

	const onConnectedRef = useRef(onConnected);
	onConnectedRef.current = onConnected;
	const completedSessionRef = useRef<string | null>(null);
	const activeModalTokenRef = useRef(0);
	const activeOAuthSessionRef = useRef<OAuthSessionState | null>(null);

	const notifyConnectedOnce = useCallback(
		(sessionId: string) => {
			if (completedSessionRef.current === sessionId) return;
			completedSessionRef.current = sessionId;
			void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			onConnectedRef.current?.();
		},
		[queryClient],
	);

	const receiveSession = useCallback(
		(session: OAuthSessionState, starting = false) => {
			const current = activeOAuthSessionRef.current;
			if (!starting && (current?.id !== session.id || current.revision >= session.revision)) return;
			activeOAuthSessionRef.current = session;
			if (current?.promptType !== session.promptType) setOAuthCode("");
			setError((err) => (err === refreshFailure ? null : err));
			setOAuthSession(session);
			if (session.status === "completed") notifyConnectedOnce(session.id);
		},
		[notifyConnectedOnce],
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
		setDiscoveredModels([]);
		setEndpointName(entry.name);
		setEndpointUrl(entry.endpointPreset?.baseUrl ?? "");
		setChosenModel(undefined);
		setEndpointKey("");
		if (mode === "oauth") void startOAuthFlow(entry.id, activeModalTokenRef.current);
	};

	const closeModal = () => {
		activeModalTokenRef.current += 1;
		cancelSignIn(activeOAuthSessionRef.current);
		setSelected(null);
		activeOAuthSessionRef.current = null;
		setOAuthSession(null);
		setError(null);
	};

	const startOAuthFlow = async (providerId: string, token = ++activeModalTokenRef.current) => {
		setSaving(false);
		activeOAuthSessionRef.current = null;
		setOAuthSession(null);
		setOAuthCode("");
		setError(null);
		try {
			const session = await beginSignIn(providerId);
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
	) {
		const token = activeModalTokenRef.current;
		setBusy(true);
		setError(null);
		try {
			const result = await request();
			if (activeModalTokenRef.current === token) done(result);
		} catch (err) {
			if (activeModalTokenRef.current === token) setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (activeModalTokenRef.current === token) setBusy(false);
		}
	}

	const handleSubmitOAuthCode = (overrideValue?: string) => {
		const value = (overrideValue ?? oauthCode).trim();
		if (!oauthSession || !value) return;
		return runInModal(setSaving, () => api.submitOAuthCode(oauthSession.id, value), receiveSession);
	};

	async function updateConnection(save: () => Promise<ModelCatalogue>) {
		const next = await save();
		await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
		return next;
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

	const resetDiscovery = () => {
		activeModalTokenRef.current++;
		setDiscovering(false);
		setDiscoveredModels([]);
		setError(null);
	};

	const handleDiscoverEndpoint = () => {
		if (!endpointUrl.trim()) return;
		return runInModal(
			setDiscovering,
			() => api.discoverEndpoint(endpointUrl.trim(), endpointKey.trim() || undefined),
			({ models }) => {
				setDiscoveredModels(models);
				setChosenModel((current) => (current?.trim() ? current : undefined));
				if (models.length === 0) {
					setError(t("No models were listed at /models. You can still type a model ID manually below."));
				}
			},
		);
	};

	const handleSaveEndpoint = () => {
		if (!selectedEntry || saving || discovering || !endpointUrl.trim()) return;
		return saveConnection(() =>
			api.saveEndpoint({
				id: selectedEntry.id,
				name: endpointName.trim() || selectedEntry.name,
				baseUrl: endpointUrl.trim(),
				...(endpointKey.trim() && { apiKey: endpointKey.trim() }),
				defaultModel: endpointModel.trim() || discoveredModels[0] || "",
				...(discoveredModels.length > 0 && { models: discoveredModels }),
			}),
		);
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
		return entry ? (
			<Button size="sm" variant="outline" onClick={() => openProviderModal(entry, "oauth")}>
				{t("Reconnect")}
			</Button>
		) : null;
	}

	function providerButton(entry: ProviderCatalogEntry, mode: ConnectionMode) {
		const connected = catalogue.connections.some((c) => c.id === entry.id && c.ready);
		return (
			<button
				className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-ring/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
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
									{conn.ready && conn.models.length > 0 && !conn.isDefault && (
										<Button
											onClick={() => changeProvider(() => api.setDefaultModel(conn.id, conn.defaultModel))}
											size="sm"
											variant="outline"
										>
											{t("Set default")}
										</Button>
									)}
									{conn.login !== "env" && (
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
						if (event.nativeEvent.isComposing) return;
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
				description={catalogueText(
					(selectedMode === "api-key" ? selectedEntry?.keySummary : selectedEntry?.summary) ?? "",
				)}
				onOpenChange={(open) => {
					if (!open && (!saving || selectedMode === "oauth")) closeModal();
				}}
				open={selectedEntry !== null && !(onConnected && oauthSession?.status === "completed")}
				title={selectedEntry ? t("Connect {name}", { name: catalogueText(selectedEntry.name) }) : ""}
			>
				{selectedEntry && selectedMode === "oauth" && (
					<div className="space-y-4">
						{oauthSession?.status === "completed" ? (
							<div className="rounded-xl border border-success/30 bg-success/10 p-4 text-center space-y-2">
								<HugeiconsIcon className="mx-auto text-success" icon={CheckmarkCircle01Icon} size={28} />
								<div className="text-sm font-medium text-foreground">
									{t("Signed in to")} {selectedEntry.name}
								</div>
								<p className="text-xs text-muted-foreground">
									{t("Your encrypted tokens are saved and models are ready in the picker.")}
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
										<ol className="list-decimal pl-5 space-y-1.5 text-xs text-muted-foreground">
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
											<span>
												{t("Open")} {selectedEntry.name} {t("sign-in")}
											</span>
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
														className="flex w-full flex-col rounded-xl border border-border bg-card px-3.5 py-2.5 text-left transition-colors hover:border-ring/60 hover:bg-accent/50 disabled:opacity-50 cursor-pointer"
														disabled={saving}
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
												autoComplete="one-time-code"
												autoCapitalize="off"
												spellCheck={false}
												onChange={(e) => setOAuthCode(e.target.value)}
												placeholder={oauthSession.promptPlaceholder || t("Paste code or full URL…")}
												value={oauthCode}
											/>
											<Button disabled={saving || !oauthCode.trim()} type="submit">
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
										<Button onClick={() => void startOAuthFlow(selectedEntry.id)} size="sm">
											{t("Try again")}
										</Button>
									)}
								</div>
							</>
						)}
					</div>
				)}

				{selectedEntry && selectedMode === "api-key" && (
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
									<span>
										{t("Get an API key from")} {selectedEntry.name}
									</span>
								</a>
							)}
						</div>
						{saveFooter(apiKey, saving ? t("Saving…") : t("Save key"))}
					</form>
				)}

				{selectedEntry && selectedMode === "endpoint" && (
					<form
						className="space-y-4"
						onSubmit={(e) => {
							e.preventDefault();
							void handleSaveEndpoint();
						}}
					>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-name`}>
								{t("Name")}
							</label>
							<Input
								id={`${formId}-name`}
								disabled={saving}
								onChange={(e) => setEndpointName(e.target.value)}
								value={endpointName}
							/>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-base-url`}>
								{t("Base URL")}
							</label>
							<div className="flex flex-wrap justify-end gap-2">
								<Input
									className="flex-[1_1_14rem]"
									id={`${formId}-base-url`}
									disabled={saving}
									onChange={(e) => {
										resetDiscovery();
										setEndpointUrl(e.target.value);
										setEndpointKey("");
									}}
									placeholder="http://127.0.0.1:11434/v1"
									value={endpointUrl}
								/>
								<Button
									disabled={discovering || saving || !endpointUrl.trim()}
									onClick={() => void handleDiscoverEndpoint()}
									variant="outline"
								>
									<HugeiconsIcon icon={RefreshIcon} size={14} />
									<span>{discovering ? t("Checking…") : t("Discover")}</span>
								</Button>
							</div>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-default-model-id`}>
								{t("Default model ID")}
							</label>
							<Input
								id={`${formId}-default-model-id`}
								disabled={saving}
								onChange={(e) => setChosenModel(e.target.value)}
								placeholder={t("e.g. llama3.2, qwen2.5-coder, deepseek-r1")}
								value={endpointModel}
							/>
							{discoveredModels.length > 0 && (
								<div className="flex flex-wrap gap-1.5 pt-1">
									{discoveredModels.slice(0, 10).map((m) => (
										<button
											aria-pressed={endpointModel === m}
											className="min-h-7 wrap-anywhere rounded-md border border-border bg-secondary px-2 py-0.5 text-left text-xs text-foreground hover:border-ring aria-pressed:border-foreground cursor-pointer pointer-coarse:min-h-11"
											key={m}
											disabled={saving}
											onClick={() => setChosenModel(m)}
											type="button"
										>
											{m}
										</button>
									))}
								</div>
							)}
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-api-key-optional`}>
								{t("API key (optional)")}
							</label>
							<Input
								id={`${formId}-api-key-optional`}
								disabled={saving}
								onChange={(e) => {
									resetDiscovery();
									setEndpointKey(e.target.value);
								}}
								placeholder={t("Leave blank for local Ollama / LM Studio")}
								type="password"
								value={endpointKey}
							/>
						</div>
						{saveFooter(endpointUrl, saving ? t("Connecting…") : t("Save endpoint"))}
					</form>
				)}
			</Modal>
		</div>
	);
}
