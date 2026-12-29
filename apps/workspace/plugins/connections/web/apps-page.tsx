import { useLanguage } from "@/lib/language";
import { CopyButton } from "@/components/copy-button";
import { RemoteTask } from "../../a2a/web/remote-task";
import { ChangeSignIn, useAppSignIn } from "./app-authentication";
import { ConnectAppDialog } from "./connect-app-dialog";
import { AppWorkspaceAccess } from "./workspace-access";
import type { A2aPeerConfig, Agent, McpServerConfig } from "@tome/shared";
import { Add01Icon, Delete02Icon, Globe02Icon, Plug01Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
	Badge,
	Button,
	Input,
	Modal,
	PageCard,
	PageEmpty,
	PageRows,
	PageSection,
	PageShell,
	Switch,
} from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";

function statusVariant(status: McpServerConfig["status"]) {
	return status === "connected" ? "success" : status === "error" ? "destructive" : "secondary";
}

export function AppsPage({
	apps,
	a2aPeers,
	agents,
}: {
	agents: Agent[];
	apps: McpServerConfig[];
	a2aPeers: A2aPeerConfig[];
}) {
	const { t, locale } = useLanguage();

	const queryClient = useQueryClient();
	const [activeTab, setActiveTab] = useState<"mcp" | "a2a">("mcp");
	const [editing, setEditing] = useState<McpServerConfig>();
	const [openMcp, setOpenMcp] = useState<"add" | McpServerConfig>();
	const [saving, setSaving] = useState(false);
	const [pending, setPending] = useState<string[]>([]);
	const [openA2a, setOpenA2a] = useState(false);
	const [peerName, setPeerName] = useState("");
	const [peerUrl, setPeerUrl] = useState("");
	const [peerToken, setPeerToken] = useState("");
	const [peerError, setPeerError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const login = useAppSignIn(apps, () => setActionError(null));
	const formId = useId();

	const refresh = () => queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
	const agentCardUrl = `${window.location.origin}/.well-known/agent-card.json`;

	async function update(key: string, request: () => Promise<unknown>) {
		if (pending.includes(key)) return;
		setPending((current) => [...current, key]);
		setActionError(null);
		try {
			await request();
			await refresh();
		} catch (error) {
			setActionError(error instanceof Error ? error.message : String(error));
		} finally {
			setPending((current) => current.filter((entry) => entry !== key));
		}
	}

	async function connected(app: McpServerConfig, offerLogin = true) {
		setOpenMcp(undefined);
		setEditing(undefined);
		setActionError(null);
		await refresh();
		if (!offerLogin || !app.enabled || !app.signInRequired || login.paired) return;
		if (app.clientSetup === "required") setEditing(app);
		else await login.start(app);
	}

	function tab(id: typeof activeTab) {
		return (
			<button
				aria-pressed={activeTab === id}
				className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
					activeTab === id ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
				}`}
				onClick={() => setActiveTab(id)}
				type="button"
			>
				<HugeiconsIcon icon={id === "mcp" ? Plug01Icon : Globe02Icon} size={13} />
				{id === "mcp" ? (
					<span>
						{t("MCP apps (")}
						{apps.length})
					</span>
				) : (
					<span>
						{t("A2A Agents (")}
						{a2aPeers.length})
					</span>
				)}
			</button>
		);
	}

	function connectionActions(item: McpServerConfig | A2aPeerConfig) {
		const isApp = "transport" in item;
		const { id, name, enabled } = item;
		const key = `${isApp ? "mcp" : "a2a"}:${id}`;
		const refreshing = pending.includes(`refresh:${key}`);
		return (
			<div className="flex min-w-0 flex-wrap items-center gap-2">
				{!isApp && enabled && item.status === "connected" && <RemoteTask peer={item} />}
				<Switch
					ariaLabel={t("Enable {name}", { name: name })}
					checked={enabled}
					disabled={pending.includes(`toggle:${key}`)}
					onCheckedChange={(enabled) =>
						update(`toggle:${key}`, () =>
							isApp ? api.updateApp(id, { enabled }) : api.updateA2aPeer(id, { enabled }),
						)
					}
				/>
				{isApp && enabled && item.signInRequired && !login.paired && login.active !== id && (
					<Button
						size="sm"
						className="max-w-full h-auto min-h-8 whitespace-normal wrap-anywhere text-center"
						disabled={login.preparing === id}
						onClick={() => (item.clientSetup === "required" ? setEditing(item) : login.start(item))}
					>
						{login.preparing === id
							? t("Preparing sign-in…")
							: item.clientSetup === "required"
								? t("Set up sign-in")
								: t("Sign in to {name}", { name: item.googleSignIn ? "Google" : item.name })}
					</Button>
				)}
				<Button
					disabled={refreshing || item.status === "connecting" || (isApp && (!enabled || item.reenterAddress))}
					onClick={() => update(`refresh:${key}`, () => (isApp ? api.reconnectApp(id) : api.refreshA2aPeer(id)))}
					size="sm"
					variant="outline"
				>
					<HugeiconsIcon icon={RefreshIcon} size={13} />
					<span>
						{isApp
							? refreshing
								? t("Connecting…")
								: t("Reconnect")
							: refreshing
								? t("Checking…")
								: t("Refresh")}
					</span>
				</Button>
				<Button
					aria-label={t("Remove {name}", { name: name })}
					disabled={pending.includes(`remove:${key}`)}
					onClick={() => update(`remove:${key}`, () => (isApp ? api.deleteApp(id) : api.deleteA2aPeer(id)))}
					size="icon-sm"
					variant="ghost"
				>
					<HugeiconsIcon icon={Delete02Icon} size={14} />
				</Button>
			</div>
		);
	}

	const closePeerDialog = () => {
		setOpenA2a(false);
		setPeerName("");
		setPeerUrl("");
		setPeerToken("");
		setPeerError(null);
	};

	const handleAddPeer = async () => {
		if (saving) return;
		setSaving(true);
		setPeerError(null);
		try {
			await api.createA2aPeer({
				name: peerName.trim(),
				url: peerUrl.trim(),
				...(peerToken.trim() && { authToken: peerToken.trim() }),
			});
			await refresh();
			closePeerDialog();
		} catch (err) {
			setPeerError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	return (
		<PageShell
			action={
				<Button onClick={() => (activeTab === "mcp" ? setOpenMcp("add") : setOpenA2a(true))}>
					<HugeiconsIcon icon={Add01Icon} size={15} />
					<span>{activeTab === "mcp" ? t("Connect app") : t("Connect A2A agent")}</span>
				</Button>
			}
			description={t("Connect an app to tome or a project, or share work with a remote agent.")}
			title={t("Apps & A2A")}
		>
			<div className="inline-flex rounded-lg border border-border bg-secondary/40 p-1">
				{tab("mcp")}
				{tab("a2a")}
			</div>

			{actionError && (
				<div
					role="alert"
					className="wrap-anywhere rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive"
				>
					{actionError}
				</div>
			)}

			{activeTab === "mcp" ? (
				<PageSection>
					{apps.length === 0 ? (
						<PageEmpty
							description={t("Select Connect app to find a service or add an MCP server.")}
							icon={<HugeiconsIcon icon={Plug01Icon} size={28} />}
							title={t("No apps connected yet")}
						/>
					) : (
						<PageRows>
							{apps.map((app) => (
								<fieldset aria-label={app.name} className="min-w-0 p-4 space-y-2.5" key={app.id}>
									<div className="flex flex-wrap items-center justify-between gap-3">
										<div className="min-w-0">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-sm font-medium text-foreground wrap-anywhere">
													{app.name}
												</span>
												<Badge variant="outline">
													{app.transport === "stdio" ? t("Local stdio") : "HTTP"}
												</Badge>
												<Badge variant={app.signInRequired ? "secondary" : statusVariant(app.status)}>
													{app.signInRequired ? t("Sign-in required") : t(app.status)}
												</Badge>
											</div>
											<div className="mt-0.5 break-all font-mono text-xs text-muted-foreground">
												{app.transport === "stdio"
													? `${app.command ?? ""} ${app.args.join(" ")}`.trim()
													: app.url}
											</div>
											{app.transport === "stdio" && app.cwd && (
												<div className="mt-0.5 break-all text-xs text-muted-foreground">
													{t("Working folder")} <code>{app.cwd}</code>
												</div>
											)}
										</div>

										{connectionActions(app)}
									</div>

									{login.status(app)}
									{app.context && (
										<p className="text-xs text-muted-foreground">
											{t("Use")} <code>/context</code> {t("in a private chat to add")}{" "}
											{app.context.resources && app.context.prompts
												? t("resources or prompts")
												: app.context.resources
													? t("resources")
													: t("prompts")}
											.
										</p>
									)}
									{app.googleSignIn && (
										<p className="text-xs text-muted-foreground">
											{app.gmailCompose ? t("Access: read, draft and send") : t("Access: read only")}
										</p>
									)}
									{app.lastError && !app.signInRequired && (
										<p className="break-words text-xs text-muted-foreground">
											{app.lastError}
											{app.retryAt && (
												<>
													{" "}
													{t("Retrying at")}{" "}
													<time dateTime={app.retryAt}>
														{new Date(app.retryAt).toLocaleTimeString(locale)}
													</time>
													.
												</>
											)}
										</p>
									)}
									{!login.paired && (
										<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
											<button
												type="button"
												className="cursor-pointer font-medium underline-offset-4 hover:underline"
												onClick={() => setOpenMcp(app)}
											>
												{t("Edit connection")}
											</button>
											{app.transport === "http" &&
												!app.reenterAddress &&
												app.enabled &&
												app.clientSetup !== "required" && (
													<button
														type="button"
														className="cursor-pointer font-medium underline-offset-4 hover:underline"
														onClick={() => setEditing(app)}
													>
														{t("Change sign-in")}
													</button>
												)}
											{app.enabled && app.signedIn && (
												<button
													type="button"
													disabled={pending.includes(`logout:${app.id}`)}
													className="cursor-pointer font-medium underline-offset-4 hover:underline"
													onClick={() => update(`logout:${app.id}`, () => api.signOutApp(app.id))}
												>
													{t("Sign out")}
												</button>
											)}
										</div>
									)}
									<details className="text-xs">
										<summary className="w-fit cursor-pointer font-medium">
											{t("Workspace access ·")}{" "}
											{app.agentIds.length
												? agents
														.filter((agent) => app.agentIds.includes(agent.id))
														.map((agent) => agent.name)
														.join(", ") || t("Selected workspaces")
												: t("All profiles and projects")}
										</summary>
										<div className="mt-2">
											<AppWorkspaceAccess
												agents={agents}
												ids={app.agentIds}
												disabled={pending.includes(`access:${app.id}`)}
												onChange={(agentIds) =>
													update(`access:${app.id}`, () => api.updateApp(app.id, { agentIds }))
												}
											/>
										</div>
									</details>

									{app.tools.length > 0 && (
										<details className="text-xs">
											<summary className="w-fit cursor-pointer font-medium">
												{app.tools.length === 1
													? t("1 available tool")
													: t("{count} available tools", { count: app.tools.length })}
											</summary>
											<div className="mt-2 flex flex-wrap gap-1.5">
												{app.tools.map((t) => (
													<Badge key={t.name} variant="secondary">
														{t.name}
													</Badge>
												))}
											</div>
										</details>
									)}
								</fieldset>
							))}
						</PageRows>
					)}
				</PageSection>
			) : (
				<div className="space-y-6">
					<PageCard className="p-4 space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div>
								<div className="text-sm font-medium text-foreground">{t("This workspace’s A2A endpoint")}</div>
								<div className="text-xs text-muted-foreground">
									{t("Shares enabled agents over A2A 1.0 JSON-RPC (")}
									<code className="font-mono text-[11px]">SendMessage</code>,{" "}
									<code className="font-mono text-[11px]">GetTask</code>,{" "}
									<code className="font-mono text-[11px]">CancelTask</code>).
								</div>
							</div>
							<CopyButton text={agentCardUrl} label={t("Copy Agent Card URL")} />
						</div>
						<div className="rounded-lg bg-secondary/50 px-3 py-2 font-mono text-xs text-foreground break-all">
							{agentCardUrl}
						</div>
					</PageCard>

					<PageSection>
						{a2aPeers.length === 0 ? (
							<PageEmpty
								action={
									<Button onClick={() => setOpenA2a(true)} size="sm">
										<HugeiconsIcon icon={Add01Icon} size={14} />
										<span>{t("Connect an A2A agent")}</span>
									</Button>
								}
								description={t("Connect a trusted agent to send tasks from a conversation.")}
								icon={<HugeiconsIcon icon={Globe02Icon} size={28} />}
								title={t("No remote A2A agents connected")}
							/>
						) : (
							<PageRows>
								{a2aPeers.map((peer) => (
									<div className="p-4 space-y-2.5" key={peer.id}>
										<div className="flex flex-wrap items-center justify-between gap-3">
											<div className="min-w-0">
												<div className="flex flex-wrap items-center gap-2">
													<span className="text-sm font-medium text-foreground">{peer.name}</span>
													<Badge variant="outline">{peer.slug}</Badge>
													<Badge variant={statusVariant(peer.status)}>{t(peer.status)}</Badge>
												</div>
												<div className="mt-0.5 break-all font-mono text-xs text-muted-foreground">
													{peer.url}
												</div>
												{peer.description && (
													<p className="mt-1 text-xs text-muted-foreground">{peer.description}</p>
												)}
											</div>

											{connectionActions(peer)}
										</div>

										{peer.lastError && <p className="text-xs text-destructive">{peer.lastError}</p>}

										{peer.skills.length > 0 && (
											<div className="flex flex-wrap gap-1.5">
												{peer.skills.map((s) => (
													<Badge key={s.id} variant="secondary">
														{s.name}
													</Badge>
												))}
											</div>
										)}
									</div>
								))}
							</PageRows>
						)}
					</PageSection>
				</div>
			)}

			{editing && <ChangeSignIn app={editing} onClose={() => setEditing(undefined)} onSaved={connected} />}
			{openMcp && (
				<ConnectAppDialog
					agents={agents}
					existing={openMcp === "add" ? undefined : openMcp}
					onClose={() => setOpenMcp(undefined)}
					onCreated={connected}
				/>
			)}

			<Modal
				description={t(
					"Enter the base URL of a remote agent. The app checks its agent card and selects a compatible JSON-RPC endpoint.",
				)}
				onOpenChange={(open) => {
					if (!open && !saving) closePeerDialog();
				}}
				open={openA2a}
				title={t("Connect an A2A agent")}
			>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void handleAddPeer();
					}}
				>
					<fieldset className="space-y-4" disabled={saving}>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-a2a-name`}>
								{t("Agent name")}
							</label>
							<Input
								autoFocus
								id={`${formId}-a2a-name`}
								onChange={(e) => setPeerName(e.target.value)}
								placeholder={t("e.g. Deploy Agent")}
								value={peerName}
							/>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-a2a-url`}>
								{t("Base URL or Agent Card URL")}
							</label>
							<Input
								id={`${formId}-a2a-url`}
								onChange={(e) => {
									setPeerUrl(e.target.value);
									setPeerToken("");
								}}
								placeholder={t("http://127.0.0.1:4190 or https://agent.example.com")}
								value={peerUrl}
							/>
						</div>
						<div className="space-y-1.5">
							<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-a2a-token`}>
								{t("Bearer token (optional)")}
							</label>
							<Input
								id={`${formId}-a2a-token`}
								onChange={(e) => setPeerToken(e.target.value)}
								placeholder={t("Encrypted at rest with AES-256-GCM")}
								type="password"
								value={peerToken}
							/>
						</div>
						{peerError && (
							<p role="alert" className="text-xs text-destructive">
								{peerError}
							</p>
						)}
						<div className="flex justify-end gap-2">
							<Button onClick={closePeerDialog} type="button" variant="outline">
								{t("Cancel")}
							</Button>
							<Button disabled={!peerName.trim() || !peerUrl.trim()} type="submit">
								{saving ? t("Connecting…") : t("Connect agent")}
							</Button>
						</div>
					</fieldset>
				</form>
			</Modal>
		</PageShell>
	);
}
