import { CopyButton } from "@/components/copy-button";
import type { ModelCatalogue, OAuthSessionState, ProviderCatalogEntry } from "@tome/shared";
import { CheckmarkCircle01Icon, Delete02Icon, Key01Icon, Link01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useCallback, useEffect, useRef, useState } from "react";
import { ProviderMark } from "./brand-marks";
import { Badge, Button, Input, Modal, PageRows, PageSection } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { subscribeOAuthEvents } from "@/lib/server-events";

const refreshFailure = "Could not refresh sign-in. Return to this window to retry.";

function isPendingSignIn(session: OAuthSessionState | null): session is OAuthSessionState {
	return !!session && !["completed", "failed", "cancelled"].includes(session.status);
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
}: {
	catalogue: ModelCatalogue;
	providerCatalog: readonly ProviderCatalogEntry[];
	onConnected?: () => void;
}) {
	const queryClient = useQueryClient();
	const formId = useId();
	const [selected, setSelected] = useState<{
		entry: ProviderCatalogEntry;
		mode: "oauth" | "api-key" | "endpoint";
	} | null>(null);
	const selectedEntry = selected?.entry ?? null;
	const selectedMode = selected?.mode ?? null;
	const [apiKey, setApiKey] = useState("");
	const [endpointName, setEndpointName] = useState("");
	const [endpointUrl, setEndpointUrl] = useState("");
	const [endpointModel, setEndpointModel] = useState("");
	const [endpointKey, setEndpointKey] = useState("");
	const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
	const [discovering, setDiscovering] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const [oauthSession, setOAuthSession] = useState<OAuthSessionState | null>(null);
	const [oauthCode, setOAuthCode] = useState("");
	const [listError, setListError] = useState<string | null>(null);
	const [search, setSearch] = useState("");

	const onConnectedRef = useRef(onConnected);
	onConnectedRef.current = onConnected;
	const completedSessionRef = useRef<string | null>(null);
	const activeModalTokenRef = useRef(0);
	const activeOAuthProviderRef = useRef<string | null>(null);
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
			if (activeOAuthProviderRef.current !== session.provider) return;
			const current = activeOAuthSessionRef.current;
			if (current && (current.id === session.id ? current.revision >= session.revision : !starting)) return;
			activeOAuthSessionRef.current = session;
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
			activeOAuthProviderRef.current = null;
			cancelSignIn(activeOAuthSessionRef.current);
			activeOAuthSessionRef.current = null;
		};
	}, []);

	const openProviderModal = (entry: ProviderCatalogEntry, mode: "oauth" | "api-key" | "endpoint") => {
		activeModalTokenRef.current += 1;
		setSelected({ entry, mode });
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
		setEndpointModel(entry.defaultModel ?? "");
		setEndpointKey("");
		if (mode === "oauth") {
			activeOAuthProviderRef.current = entry.id;
			void startOAuthFlow(entry.id, activeModalTokenRef.current);
		} else {
			activeOAuthProviderRef.current = null;
		}
	};

	const closeModal = () => {
		activeModalTokenRef.current += 1;
		activeOAuthProviderRef.current = null;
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
			const session = await api.startOAuth(providerId);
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

	const handleSubmitOAuthCode = async (overrideValue?: string) => {
		const value = (overrideValue ?? oauthCode).trim();
		if (!oauthSession || !value) return;
		const token = activeModalTokenRef.current;
		setSaving(true);
		setError(null);
		try {
			const updated = await api.submitOAuthCode(oauthSession.id, value);
			if (activeModalTokenRef.current !== token) return;
			receiveSession(updated);
			setOAuthCode("");
		} catch (err) {
			if (activeModalTokenRef.current === token) setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (activeModalTokenRef.current === token) setSaving(false);
		}
	};

	const saveConnection = async (save: () => Promise<unknown>) => {
		const token = activeModalTokenRef.current;
		setSaving(true);
		setError(null);
		try {
			await save();
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
			if (activeModalTokenRef.current !== token) return;
			onConnected?.();
			closeModal();
		} catch (err) {
			if (activeModalTokenRef.current === token) setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (activeModalTokenRef.current === token) setSaving(false);
		}
	};

	const handleSaveApiKey = () => {
		if (!selectedEntry || !apiKey.trim()) return;
		return saveConnection(() => api.saveApiKey(selectedEntry.id, apiKey.trim()));
	};

	const resetDiscovery = () => {
		activeModalTokenRef.current++;
		setDiscovering(false);
		setDiscoveredModels([]);
		setError(null);
	};

	const handleDiscoverEndpoint = async () => {
		if (!endpointUrl.trim()) return;
		const token = activeModalTokenRef.current;
		setDiscovering(true);
		setError(null);
		try {
			const res = await api.discoverEndpoint(endpointUrl.trim(), endpointKey.trim() || undefined);
			if (activeModalTokenRef.current !== token) return;
			setDiscoveredModels(res.models);
			setEndpointModel((current) => (current.trim() ? current : (res.models[0] ?? "")));
			if (res.models.length === 0) {
				setError("No models were listed at /models. You can still type a model ID manually below.");
			}
		} catch (err) {
			if (activeModalTokenRef.current === token) setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (activeModalTokenRef.current === token) setDiscovering(false);
		}
	};

	const handleSaveEndpoint = () => {
		if (!selectedEntry || !endpointUrl.trim()) return;
		const rawSlug = endpointName
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, "");
		const id =
			selectedEntry.id === "custom-endpoint"
				? rawSlug
					? `custom-${rawSlug.slice(0, 40)}`
					: `custom-endpoint-${Date.now().toString(36)}`
				: selectedEntry.id;
		return saveConnection(() =>
			api.saveEndpoint({
				id,
				name: endpointName.trim() || selectedEntry.name,
				baseUrl: endpointUrl.trim(),
				...(endpointKey.trim() && { apiKey: endpointKey.trim() }),
				defaultModel: endpointModel.trim() || discoveredModels[0] || "",
				...(discoveredModels.length > 0 && { models: discoveredModels }),
			}),
		);
	};

	function providerButton(entry: ProviderCatalogEntry, mode: "oauth" | "api-key" | "endpoint") {
		const connected = catalogue.connections.some((c) => c.id === entry.id && c.ready);
		return (
			<button
				className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-left transition-all hover:border-ring/50 hover:shadow-xs cursor-pointer"
				key={entry.id}
				onClick={() => openProviderModal(entry, mode)}
				type="button"
			>
				<div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary/50">
					<ProviderMark label={entry.name} mark={entry.mark ?? entry.id} size={20} />
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2">
						<span className="text-sm font-medium text-foreground">
							{mode === "oauth" ? (entry.oauthLabel ?? entry.name) : entry.name}
						</span>
						{connected && <Badge variant="success">Connected</Badge>}
					</div>
					<p className="mt-0.5 text-xs text-muted-foreground">
						{mode === "api-key" ? entry.keySummary : entry.summary}
					</p>
				</div>
			</button>
		);
	}

	const query = search.trim().toLowerCase();
	const providers = providerCatalog.filter((p) =>
		[p.name, p.oauthLabel, p.id].some((field) => field?.toLowerCase().includes(query)),
	);
	const oauthProviders = providers.filter((p) => p.supportsOAuth);
	const apiKeyProviders = providers.filter((p) => p.supportsApiKey);
	const endpointProviders = providers.filter((p) => p.supportsEndpoint);

	return (
		<div className="space-y-8">
			{listError && <p className="text-xs text-destructive">{listError}</p>}
			{catalogue.connections.length > 0 && (
				<PageSection title="Connected providers">
					<PageRows>
						{catalogue.connections.map((conn) => (
							<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5" key={conn.id}>
								<div className="flex min-w-0 items-center gap-3">
									<div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/40">
										<ProviderMark label={conn.label} mark={conn.mark ?? conn.provider} size={20} />
									</div>
									<div className="min-w-0">
										<div className="flex items-center gap-2">
											<span className="text-sm font-medium text-foreground">{conn.label}</span>
											{conn.isDefault && <Badge variant="success">Default</Badge>}
											<Badge variant="outline">
												{conn.login === "oauth"
													? "OAuth"
													: conn.login === "endpoint"
														? "Endpoint"
														: conn.login === "env"
															? "Environment"
															: "API key"}
											</Badge>
										</div>
										<div className="mt-0.5 text-xs text-muted-foreground">
											{conn.models.length} {conn.models.length === 1 ? "model" : "models"}
											{conn.defaultModel ? ` · Default: ${conn.defaultModel}` : ""}
											{conn.baseUrl ? ` · ${conn.baseUrl}` : ""}
											{conn.error && (
												<p role="status" className="mt-1 text-warning">
													{conn.error}
												</p>
											)}
										</div>
									</div>
								</div>

								<div className="flex items-center gap-2">
									{conn.error &&
										conn.login === "oauth" &&
										providerCatalog.some((entry) => entry.id === conn.id) && (
											<Button
												size="sm"
												variant="outline"
												onClick={() => {
													const entry = providerCatalog.find((item) => item.id === conn.id);
													if (entry) openProviderModal(entry, "oauth");
												}}
											>
												Reconnect
											</Button>
										)}
									{conn.ready && !conn.isDefault && (
										<Button
											onClick={async () => {
												setListError(null);
												try {
													await api.setDefaultModel(conn.id, conn.defaultModel);
													void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
												} catch (err) {
													setListError(err instanceof Error ? err.message : String(err));
												}
											}}
											size="sm"
											variant="outline"
										>
											Set default
										</Button>
									)}
									{conn.login !== "env" && (
										<Button
											aria-label={`Disconnect ${conn.label}`}
											onClick={async () => {
												setListError(null);
												try {
													await api.removeConnection(conn.id);
													void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
												} catch (err) {
													setListError(err instanceof Error ? err.message : String(err));
												}
											}}
											size="sm"
											variant="ghost"
										>
											<HugeiconsIcon icon={Delete02Icon} size={14} />
											<span>Disconnect</span>
										</Button>
									)}
								</div>
							</div>
						))}
					</PageRows>
				</PageSection>
			)}
			<div className="space-y-3">
				<Input
					type="search"
					aria-label="Find a provider"
					placeholder="Find a provider…"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
				/>
				{providers.length === 0 && (
					<p role="status" className="text-sm text-muted-foreground">
						No providers found.
					</p>
				)}
			</div>
			{oauthProviders.length > 0 && (
				<PageSection title="Sign in with your account">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{oauthProviders.map((entry) => providerButton(entry, "oauth"))}
					</div>
				</PageSection>
			)}
			{apiKeyProviders.length > 0 && (
				<PageSection description="tome encrypts keys on the host." title="Bring your API key">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{apiKeyProviders.map((entry) => providerButton(entry, "api-key"))}
					</div>
				</PageSection>
			)}
			{endpointProviders.length > 0 && (
				<PageSection title="Local and custom endpoints">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{endpointProviders.map((entry) => providerButton(entry, "endpoint"))}
					</div>
				</PageSection>
			)}
			<Modal
				description={(selectedMode === "api-key" ? selectedEntry?.keySummary : selectedEntry?.summary) ?? ""}
				onOpenChange={(open) => {
					if (!open) closeModal();
				}}
				open={selectedEntry !== null}
				title={selectedEntry ? `Connect ${selectedEntry.name}` : ""}
			>
				{selectedEntry && selectedMode === "oauth" && (
					<div className="space-y-4">
						{oauthSession?.status === "completed" ? (
							<div className="rounded-xl border border-success/30 bg-success/10 p-4 text-center space-y-2">
								<HugeiconsIcon className="mx-auto text-success" icon={CheckmarkCircle01Icon} size={28} />
								<div className="text-sm font-medium text-foreground">Signed in to {selectedEntry.name}</div>
								<p className="text-xs text-muted-foreground">
									Your encrypted tokens are saved and models are ready in the picker.
								</p>
								<Button className="mt-2" onClick={closeModal} size="sm">
									Done
								</Button>
							</div>
						) : (
							<>
								{oauthSession?.status.startsWith("waiting_") && (
									<p className="text-xs text-muted-foreground">
										Sign in by{" "}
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
											Enter this one-time code in your browser.
										</div>
										<div className="flex items-center justify-center gap-2">
											<code className="rounded-lg bg-card px-3 py-1.5 font-mono text-lg font-semibold tracking-wider text-foreground border border-border">
												{oauthSession.userCode}
											</code>
											<CopyButton
												key={oauthSession.id}
												text={oauthSession.userCode}
												label="Copy sign-in code"
											/>
										</div>
									</div>
								)}

								{isSafeHttpUrl(oauthSession?.authUrl) ? (
									<div className="space-y-2.5">
										<ol className="list-decimal pl-5 space-y-1.5 text-xs text-muted-foreground">
											<li>Open the sign-in page and follow your provider’s instructions.</li>
											<li>
												{oauthSession.userCode
													? "Enter the one-time code shown above, then return to tome."
													: "Return to tome when you finish. Only paste a code if your provider asks you to."}
											</li>
										</ol>
										<a
											className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
											href={oauthSession.authUrl}
											rel="noreferrer"
											target="_blank"
										>
											<HugeiconsIcon icon={Link01Icon} size={15} />
											<span>Open {selectedEntry.name} sign-in</span>
										</a>
									</div>
								) : oauthSession?.status === "waiting_code" &&
									oauthSession.promptType === "select" &&
									oauthSession.promptOptions &&
									oauthSession.promptOptions.length > 0 ? null : oauthSession?.status !== "failed" ? (
									<div className="py-4 text-center text-xs text-muted-foreground">
										Starting sign-in session…
									</div>
								) : null}

								{oauthSession?.status === "waiting_code" &&
									oauthSession.promptType === "select" &&
									oauthSession.promptOptions &&
									oauthSession.promptOptions.length > 0 && (
										<div className="space-y-2">
											<div className="text-xs font-medium text-foreground">
												{oauthSession.promptMessage || "Choose a sign-in method"}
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
									<div className="space-y-2 pt-2 border-t border-border">
										<label
											className="block text-xs font-medium text-foreground"
											htmlFor={`${formId}-oauth-code`}
										>
											{oauthSession.promptMessage || "Paste authorization code or callback URL"}
										</label>
										<div className="flex gap-2">
											<Input
												id={`${formId}-oauth-code`}
												onChange={(e) => setOAuthCode(e.target.value)}
												placeholder={oauthSession.promptPlaceholder || "Paste code or full URL…"}
												value={oauthCode}
											/>
											<Button
												disabled={saving || !oauthCode.trim()}
												onClick={() => void handleSubmitOAuthCode()}
											>
												{saving ? "Verifying…" : "Continue"}
											</Button>
										</div>
									</div>
								)}

								{(error || oauthSession?.error) && (
									<div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
										{error || oauthSession?.error}
									</div>
								)}

								<div className="flex justify-end gap-2 pt-2">
									<Button onClick={closeModal} size="sm" variant="outline">
										Cancel
									</Button>
									{oauthSession?.status === "failed" && (
										<Button onClick={() => void startOAuthFlow(selectedEntry.id)} size="sm">
											Try again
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
								API key
							</label>
							<Input
								id={`${formId}-api-key`}
								autoFocus
								onChange={(e) => setApiKey(e.target.value)}
								placeholder={selectedEntry.keyPlaceholder || "Paste your API key…"}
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
									<span>Get an API key from {selectedEntry.name}</span>
								</a>
							)}
						</div>
						{error && <p className="text-xs text-destructive">{error}</p>}
						<div className="flex justify-end gap-2">
							<Button onClick={closeModal} variant="outline">
								Cancel
							</Button>
							<Button disabled={saving || !apiKey.trim()} type="submit">
								{saving ? "Saving…" : "Save key"}
							</Button>
						</div>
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
								Name
							</label>
							<Input
								id={`${formId}-name`}
								onChange={(e) => setEndpointName(e.target.value)}
								value={endpointName}
							/>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-base-url`}>
								Base URL
							</label>
							<div className="flex gap-2">
								<Input
									id={`${formId}-base-url`}
									disabled={saving}
									onChange={(e) => {
										resetDiscovery();
										setEndpointUrl(e.target.value);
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
									<span>{discovering ? "Checking…" : "Discover"}</span>
								</Button>
							</div>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-default-model-id`}>
								Default model ID
							</label>
							<Input
								id={`${formId}-default-model-id`}
								onChange={(e) => setEndpointModel(e.target.value)}
								placeholder="e.g. llama3.2, qwen2.5-coder, deepseek-r1"
								value={endpointModel}
							/>
							{discoveredModels.length > 0 && (
								<div className="flex flex-wrap gap-1.5 pt-1">
									{discoveredModels.slice(0, 10).map((m) => (
										<button
											className="rounded-md border border-border bg-secondary px-2 py-0.5 text-[11px] text-foreground hover:border-ring cursor-pointer"
											key={m}
											onClick={() => setEndpointModel(m)}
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
								API key (optional)
							</label>
							<Input
								id={`${formId}-api-key-optional`}
								disabled={saving}
								onChange={(e) => {
									resetDiscovery();
									setEndpointKey(e.target.value);
								}}
								placeholder="Leave blank for local Ollama / LM Studio"
								type="password"
								value={endpointKey}
							/>
						</div>
						{error && <p className="text-xs text-destructive">{error}</p>}
						<div className="flex justify-end gap-2">
							<Button onClick={closeModal} variant="outline">
								Cancel
							</Button>
							<Button disabled={saving || !endpointUrl.trim()} type="submit">
								{saving ? "Connecting…" : "Save endpoint"}
							</Button>
						</div>
					</form>
				)}
			</Modal>
		</div>
	);
}
