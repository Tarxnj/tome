import { CopyButton } from "@/components/copy-button";
import { RemoteTask } from "../../a2a/web/remote-task";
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

export function AppsPage({
	apps,
	a2aPeers,
	agents,
}: {
	agents: Agent[];
	apps: McpServerConfig[];
	a2aPeers: A2aPeerConfig[];
}) {
	const queryClient = useQueryClient();
	const [activeTab, setActiveTab] = useState<"mcp" | "a2a">("mcp");
	const [signIn, setSignIn] = useState<{ id: string; url: string } | null>(null);
	const [openMcp, setOpenMcp] = useState(false);
	const [saving, setSaving] = useState(false);
	const [reconnecting, setReconnecting] = useState<string | null>(null);
	const [changingAccess, setChangingAccess] = useState<string | null>(null);

	const [openA2a, setOpenA2a] = useState(false);
	const [peerName, setPeerName] = useState("");
	const [peerUrl, setPeerUrl] = useState("");
	const [peerToken, setPeerToken] = useState("");
	const [peerError, setPeerError] = useState<string | null>(null);
	const [refreshingPeer, setRefreshingPeer] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const formId = useId();

	const agentCardUrl = `${window.location.origin}/.well-known/agent-card.json`;

	const closePeerDialog = () => {
		setOpenA2a(false);
		setPeerName("");
		setPeerUrl("");
		setPeerToken("");
		setPeerError(null);
	};

	const handleAddPeer = async () => {
		setSaving(true);
		setPeerError(null);
		try {
			await api.createA2aPeer({
				name: peerName.trim(),
				url: peerUrl.trim(),
				...(peerToken.trim() && { authToken: peerToken.trim() }),
			});
			await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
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
				activeTab === "mcp" ? (
					<Button onClick={() => setOpenMcp(true)}>
						<HugeiconsIcon icon={Add01Icon} size={15} />
						<span>Connect app</span>
					</Button>
				) : (
					<Button onClick={() => setOpenA2a(true)}>
						<HugeiconsIcon icon={Add01Icon} size={15} />
						<span>Connect A2A agent</span>
					</Button>
				)
			}
			description="Connect an app to tome or a project, or share work with a remote agent."
			title="Apps & A2A"
		>
			<div className="inline-flex rounded-lg border border-border bg-secondary/40 p-1">
				<button
					className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
						activeTab === "mcp"
							? "bg-card text-foreground shadow-2xs"
							: "text-muted-foreground hover:text-foreground"
					}`}
					onClick={() => setActiveTab("mcp")}
					type="button"
				>
					<HugeiconsIcon icon={Plug01Icon} size={13} />
					<span>MCP apps ({apps.length})</span>
				</button>
				<button
					className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
						activeTab === "a2a"
							? "bg-card text-foreground shadow-2xs"
							: "text-muted-foreground hover:text-foreground"
					}`}
					onClick={() => setActiveTab("a2a")}
					type="button"
				>
					<HugeiconsIcon icon={Globe02Icon} size={13} />
					<span>A2A Agents ({a2aPeers.length})</span>
				</button>
			</div>

			{actionError && (
				<div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive">
					{actionError}
				</div>
			)}

			{activeTab === "mcp" ? (
				<PageSection>
					{apps.length === 0 ? (
						<PageEmpty
							description="Select Connect app to find a service or add an MCP server."
							icon={<HugeiconsIcon icon={Plug01Icon} size={28} />}
							title="No apps connected yet"
						/>
					) : (
						<PageRows>
							{apps.map((app) => (
								<div className="p-4 space-y-2.5" key={app.id}>
									<div className="flex flex-wrap items-center justify-between gap-3">
										<div className="min-w-0">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-sm font-medium text-foreground">{app.name}</span>
												<Badge variant="outline">
													{app.transport === "stdio" ? "Local stdio" : "HTTP"}
												</Badge>
												<Badge
													variant={
														app.status === "connected"
															? "success"
															: app.status === "error"
																? "destructive"
																: "secondary"
													}
												>
													{(app.googleSignIn || app.browserSignIn) &&
													app.enabled &&
													app.status === "disconnected"
														? "Sign-in required"
														: app.status}
												</Badge>
											</div>
											<div className="mt-0.5 break-all font-mono text-xs text-muted-foreground">
												{app.transport === "stdio"
													? `${app.command ?? ""} ${app.args.join(" ")}`.trim()
													: app.url}
											</div>
										</div>

										<div className="flex flex-wrap items-center gap-2">
											<Switch
												ariaLabel={`Enable ${app.name}`}
												checked={app.enabled}
												onCheckedChange={async (enabled) => {
													setActionError(null);
													try {
														await api.updateApp(app.id, { enabled });
														void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
													} catch (err) {
														setActionError(err instanceof Error ? err.message : String(err));
													}
												}}
											/>
											{(app.googleSignIn || app.browserSignIn) &&
												app.enabled &&
												app.status !== "connected" &&
												(signIn?.id === app.id ? (
													<a
														className="rounded-md border border-border px-3 py-2 text-xs font-medium"
														target="_blank"
														rel="noreferrer"
														href={signIn.url}
														onClick={() => setSignIn(null)}
													>
														Continue to {app.googleSignIn ? "Google" : app.name}
													</a>
												) : (
													<Button
														size="sm"
														variant="outline"
														onClick={async () => {
															setActionError(null);
															try {
																const login = await api.appSignIn(app);
																setSignIn({ id: app.id, url: login.url });
															} catch (error) {
																setActionError(error instanceof Error ? error.message : String(error));
															}
														}}
													>
														Sign in to {app.googleSignIn ? "Google" : app.name}
													</Button>
												))}
											<Button
												disabled={reconnecting === app.id}
												onClick={async () => {
													setReconnecting(app.id);
													setActionError(null);
													try {
														await api.reconnectApp(app.id);
														await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
													} catch (err) {
														setActionError(err instanceof Error ? err.message : String(err));
													} finally {
														setReconnecting(null);
													}
												}}
												size="sm"
												variant="outline"
											>
												<HugeiconsIcon icon={RefreshIcon} size={13} />
												<span>{reconnecting === app.id ? "Connecting…" : "Reconnect"}</span>
											</Button>
											<Button
												aria-label={`Remove ${app.name}`}
												onClick={async () => {
													setActionError(null);
													try {
														await api.deleteApp(app.id);
														void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
													} catch (err) {
														setActionError(err instanceof Error ? err.message : String(err));
													}
												}}
												size="icon-sm"
												variant="ghost"
											>
												<HugeiconsIcon icon={Delete02Icon} size={14} />
											</Button>
										</div>
									</div>

									{app.googleSignIn && (
										<p className="text-xs text-muted-foreground">
											{app.gmailCompose ? "Access: read, draft and send" : "Access: read only"}
										</p>
									)}
									{app.lastError && (
										<p className="break-words text-xs text-muted-foreground">{app.lastError}</p>
									)}
									<details className="text-xs">
										<summary className="w-fit cursor-pointer font-medium">
											Workspace access ·{" "}
											{app.agentIds.length
												? agents
														.filter((agent) => app.agentIds.includes(agent.id))
														.map((agent) => agent.name)
														.join(", ") || "Selected workspaces"
												: "All profiles and projects"}
										</summary>
										<div className="mt-2">
											<AppWorkspaceAccess
												agents={agents}
												ids={app.agentIds}
												disabled={changingAccess === app.id}
												onChange={async (agentIds) => {
													setChangingAccess(app.id);
													setActionError(null);
													try {
														await api.updateApp(app.id, { agentIds });
														await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
													} catch (err) {
														setActionError(err instanceof Error ? err.message : String(err));
													} finally {
														setChangingAccess(null);
													}
												}}
											/>
										</div>
									</details>

									{app.tools.length > 0 && (
										<details className="text-xs">
											<summary className="w-fit cursor-pointer font-medium">
												{app.tools.length} available {app.tools.length === 1 ? "tool" : "tools"}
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
								</div>
							))}
						</PageRows>
					)}
				</PageSection>
			) : (
				<div className="space-y-6">
					<PageCard className="p-4 space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div>
								<div className="text-sm font-medium text-foreground">This workspace’s A2A endpoint</div>
								<div className="text-xs text-muted-foreground">
									Shares enabled agents over A2A 1.0 JSON-RPC (
									<code className="font-mono text-[11px]">SendMessage</code>,{" "}
									<code className="font-mono text-[11px]">GetTask</code>,{" "}
									<code className="font-mono text-[11px]">CancelTask</code>).
								</div>
							</div>
							<CopyButton text={agentCardUrl} label="Copy Agent Card URL" />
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
										<span>Connect an A2A agent</span>
									</Button>
								}
								description="Connect a trusted agent to send tasks from a conversation."
								icon={<HugeiconsIcon icon={Globe02Icon} size={28} />}
								title="No remote A2A agents connected"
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
													<Badge
														variant={
															peer.status === "connected"
																? "success"
																: peer.status === "error"
																	? "destructive"
																	: "secondary"
														}
													>
														{peer.status}
													</Badge>
												</div>
												<div className="mt-0.5 break-all font-mono text-xs text-muted-foreground">
													{peer.url}
												</div>
												{peer.description && (
													<p className="mt-1 text-xs text-muted-foreground">{peer.description}</p>
												)}
											</div>

											<div className="flex flex-wrap items-center gap-2">
												{peer.enabled && peer.status === "connected" && <RemoteTask peer={peer} />}
												<Switch
													ariaLabel={`Enable ${peer.name}`}
													checked={peer.enabled}
													onCheckedChange={async (enabled) => {
														setActionError(null);
														try {
															await api.updateA2aPeer(peer.id, { enabled });
															void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
														} catch (err) {
															setActionError(err instanceof Error ? err.message : String(err));
														}
													}}
												/>
												<Button
													disabled={refreshingPeer === peer.id}
													onClick={async () => {
														setRefreshingPeer(peer.id);
														setActionError(null);
														try {
															await api.refreshA2aPeer(peer.id);
															await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
														} catch (err) {
															setActionError(err instanceof Error ? err.message : String(err));
														} finally {
															setRefreshingPeer(null);
														}
													}}
													size="sm"
													variant="outline"
												>
													<HugeiconsIcon icon={RefreshIcon} size={13} />
													<span>{refreshingPeer === peer.id ? "Checking…" : "Refresh"}</span>
												</Button>
												<Button
													aria-label={`Remove ${peer.name}`}
													onClick={async () => {
														setActionError(null);
														try {
															await api.deleteA2aPeer(peer.id);
															void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
														} catch (err) {
															setActionError(err instanceof Error ? err.message : String(err));
														}
													}}
													size="icon-sm"
													variant="ghost"
												>
													<HugeiconsIcon icon={Delete02Icon} size={14} />
												</Button>
											</div>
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

			{openMcp && (
				<ConnectAppDialog
					agents={agents}
					onClose={() => setOpenMcp(false)}
					onCreated={async (app) => {
						setOpenMcp(false);
						setActionError(null);
						await queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
						if (app.googleSignIn || app.browserSignIn) {
							try {
								const login = await api.appSignIn(app);
								setSignIn({ id: app.id, url: login.url });
							} catch (err) {
								setActionError(err instanceof Error ? err.message : String(err));
							}
						}
					}}
				/>
			)}

			<Modal
				description="Enter the base URL of a remote agent. The app checks its agent card and selects a compatible JSON-RPC endpoint."
				onOpenChange={(open) => {
					if (!open) closePeerDialog();
				}}
				open={openA2a}
				title="Connect an A2A agent"
			>
				<form
					className="space-y-4"
					onSubmit={(e) => {
						e.preventDefault();
						void handleAddPeer();
					}}
				>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-a2a-name`}>
							Agent name
						</label>
						<Input
							autoFocus
							id={`${formId}-a2a-name`}
							onChange={(e) => setPeerName(e.target.value)}
							placeholder="e.g. Deploy Agent"
							value={peerName}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-a2a-url`}>
							Base URL or Agent Card URL
						</label>
						<Input
							id={`${formId}-a2a-url`}
							onChange={(e) => setPeerUrl(e.target.value)}
							placeholder="http://127.0.0.1:4190 or https://agent.example.com"
							value={peerUrl}
						/>
					</div>
					<div className="space-y-1.5">
						<label className="text-xs font-medium text-foreground" htmlFor={`${formId}-a2a-token`}>
							Bearer token (optional)
						</label>
						<Input
							id={`${formId}-a2a-token`}
							onChange={(e) => setPeerToken(e.target.value)}
							placeholder="Encrypted at rest with AES-256-GCM"
							type="password"
							value={peerToken}
						/>
					</div>
					{peerError && <p className="text-xs text-destructive">{peerError}</p>}
					<div className="flex justify-end gap-2">
						<Button onClick={closePeerDialog} type="button" variant="outline">
							Cancel
						</Button>
						<Button disabled={saving || !peerName.trim() || !peerUrl.trim()} type="submit">
							{saving ? "Connecting…" : "Connect agent"}
						</Button>
					</div>
				</form>
			</Modal>
		</PageShell>
	);
}
