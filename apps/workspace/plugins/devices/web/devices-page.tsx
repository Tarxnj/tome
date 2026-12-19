import { DeviceSettingsSchema, PairingCodeSchema } from "@tome/shared";
import { Type } from "typebox";
import { TailscalePanel } from "./tailscale-panel";
import { TunnelPanel } from "./tunnel-panel";
import { MachineMap } from "./machine-map";
import type { BootstrapData, A2aPeerConfig, PairingCode } from "@tome/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { PairPhone } from "./pair-phone";
import { BackgroundSettings } from "../../installation/web/background-settings";
import { CopyButton } from "@/components/copy-button";
import { Badge, Button, PageRows, PageSection } from "@/components/ui/primitives";
import { requestJson, requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";

const phoneExample = "TOME_PHONE_EMAIL=you@example.org tome";

const NotificationSettingsSchema = Type.Object({ publicKey: Type.String(), subscribed: Type.Boolean() });

export function DevicesPage({ peers }: { peers: A2aPeerConfig[] }) {
	const paired = isPairedDevice();
	const qc = useQueryClient();
	const background = qc.getQueryData<BootstrapData>(["bootstrap"])?.backgroundHost;
	const [check, setCheck] = useState(false);
	const [before, remember] = useState<string[] | null>(null);
	const [code, setCode] = useState<PairingCode | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const settings = useQuery({
		queryKey: ["devices"],
		queryFn: () => requestData(DeviceSettingsSchema, "/api/devices"),
		enabled: !paired,
		refetchInterval: ({ state: { data } }) => {
			if (data?.tailscale?.status === "connecting") return 1000;
			if (data?.pairingExpiresAt) return 1500;
			if (data?.guestLinks || data?.temporary || (data?.tailscale && data.tailscale.status !== "off")) return 5000;
			if (data?.tunnel?.status === "connecting") return 1000;
			return data?.tunnel && data.tunnel.status !== "invitation" ? 5000 : false;
		},
	});
	const notifications = useQuery({
		queryKey: ["device-session"],
		queryFn: () => requestData(NotificationSettingsSchema, "/api/device-session"),
		enabled: paired,
	});
	const relay = settings.data?.relayConnected;
	const active = paired || (relay ?? Boolean(settings.data?.origin));
	let status = active ? "Phone access on" : "Phone access off";
	if (relay !== undefined) status = relay ? "Tunnel connected" : "Connecting to tunnel…";
	if (settings.data?.tunnel?.status === "invitation") status = "Setup needed";
	if (settings.data?.temporary) status = active ? "Temporary phone link" : "Phone link closed";
	if (settings.data?.tailscale?.status === "connected") status = "Tailscale connected";
	if (paired) status = "Paired";
	const expires = settings.data?.pairingExpiresAt;
	const currentCode = active && !settings.error && expires && code?.expiresAt === expires ? code : null;
	const joined = active && before && !expires && settings.data?.devices.find((device) => !before.includes(device.id));
	async function updateCode(cancel?: string) {
		if (cancel) {
			await requestJson(`/api/devices/pair?expiresAt=${encodeURIComponent(cancel)}`, { method: "DELETE" });
			setCode(null);
			remember(null);
		} else {
			remember(settings.data?.devices.map((device) => device.id) ?? []);
			setCode(await requestData(PairingCodeSchema, "/api/devices/pair", { method: "POST" }));
		}
		await settings.refetch({ throwOnError: true });
	}
	async function act(fn: () => Promise<void>) {
		setBusy(true);
		setError("");
		try {
			await fn();
			return true;
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The device could not be updated.");
			return false;
		} finally {
			setBusy(false);
		}
	}
	async function checkConnection() {
		setCheck(false);
		const data = await requestData(NotificationSettingsSchema, "/api/device-session", {
			cache: "no-store",
			signal: AbortSignal.timeout(7000),
		}).catch(() => {
			throw new Error("Couldn’t reach your host. Check that it’s awake and both devices are connected.");
		});
		qc.setQueryData(["device-session"], data);
		setCheck(true);
	}
	async function setPush(on: boolean) {
		if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
			throw new Error("On iPhone, add tome to your Home Screen and open it there to turn on notifications.");
		if (on && (await Notification.requestPermission()) !== "granted")
			throw new Error("Allow notifications in your browser or device settings.");
		await navigator.serviceWorker.register("/phone-worker.js");
		const registration = await navigator.serviceWorker.ready;
		const current = await registration.pushManager.getSubscription();
		if (on) {
			const key = notifications.data?.publicKey;
			if (!key) throw new Error("The host notification key is unavailable.");
			const applicationServerKey = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
				c.charCodeAt(0),
			);
			const sub =
				current ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }));
			await requestJson("/api/device-session/notifications", { method: "POST", body: JSON.stringify(sub.toJSON()) });
		} else {
			await requestJson("/api/device-session/notifications", { method: "DELETE" });
			await current?.unsubscribe();
		}
		await qc.invalidateQueries({ queryKey: ["device-session"] });
	}
	const connection = settings.data?.tailscale && (
		<TailscalePanel
			key={settings.data.tailscale.status}
			settings={settings.data.tailscale}
			busy={busy}
			change={(action) =>
				act(async () => {
					await requestJson("/api/devices/tailscale", {
						method: "POST",
						body: JSON.stringify(action),
					});
					await Promise.all([
						settings.refetch({ throwOnError: true }),
						qc.invalidateQueries({ queryKey: ["bootstrap"] }),
					]);
				})
			}
		/>
	);
	return (
		<div className="space-y-6">
			<div className="flex items-center justify-between gap-2">
				<h1 className="text-2xl font-semibold tracking-tight">Devices</h1>
				{(paired || settings.data) && (
					<Badge aria-live="polite" variant={active ? "success" : "secondary"}>
						{status}
					</Badge>
				)}
			</div>
			{paired ? (
				<PageSection
					title="This device"
					description="Your chats and files stay on the host. Keep it running to use tome here."
				>
					<PageRows>
						<div className="space-y-3 p-4">
							<p className="text-sm text-muted-foreground">
								To test access away from home, turn off Wi-Fi and use cellular data.
							</p>
							<Button disabled={busy} onClick={() => void act(checkConnection)}>
								Check connection
							</Button>
							{check && !notifications.error && (
								<p role="status" className="text-sm">
									Connected to your host.
								</p>
							)}
						</div>
						<div className="space-y-3 p-4">
							<p className="text-sm text-muted-foreground">
								Get a notification when an agent needs your approval.
							</p>
							<Button
								disabled={busy || !notifications.data}
								variant="outline"
								onClick={() => void act(() => setPush(!notifications.data?.subscribed))}
							>
								{notifications.data?.subscribed ? "Turn off notifications" : "Turn on notifications"}
							</Button>
						</div>
						<div className="p-2">
							<Button
								disabled={busy}
								variant="ghost"
								onClick={() =>
									void act(async () => {
										await requestJson("/api/device-session", { method: "DELETE" });
										window.location.replace("/");
									})
								}
							>
								Unpair this device
							</Button>
						</div>
					</PageRows>
				</PageSection>
			) : (
				settings.data && (
					<>
						{settings.data.tunnel && (
							<TunnelPanel
								settings={settings.data.tunnel}
								refresh={async () => {
									await settings.refetch();
								}}
							/>
						)}
						{relay !== false && (
							<PageSection
								title={settings.data.origin ? "Pair a phone" : "Set up phone access"}
								description={
									settings.data.temporary
										? "Test link only. Verify your email, then pair. Restarting changes the address. A paired phone has full access."
										: settings.data.origin
											? "Only pair a phone you own. It can use your chats, edit files and run tools."
											: "Your computer runs the agent. Your phone can use the same chats, files and tools."
								}
							>
								<PageRows>
									{joined && (
										<div role="status" className="px-5 pt-4 text-sm">
											<span className="font-medium">Phone paired</span> · {joined.name}. Turn off Wi-Fi on
											your phone and use Check connection in Devices to test cellular access.
										</div>
									)}
									{settings.data.origin && (
										<PairPhone
											origin={settings.data.origin}
											code={currentCode}
											expires={expires ?? null}
											busy={busy}
											update={(cancel) => void act(() => updateCode(cancel))}
										/>
									)}
									{connection}
									{!settings.data.origin && (
										<details className="px-5 py-4 text-sm">
											<summary className="cursor-pointer text-muted-foreground hover:text-foreground">
												Other ways to connect
											</summary>
											<div className="flex items-start gap-3 p-5">
												<HugeiconsIcon
													icon={SmartPhone01Icon}
													size={22}
													className="shrink-0 text-muted-foreground"
												/>
												<div className="space-y-1">
													<p className="text-sm font-medium">Connect without Tailscale</p>
													<div className="break-words text-sm text-muted-foreground">
														{settings.data.temporary
															? "The test link has closed. Restart the host for a new address."
															: "Choose a secure address your phone can reach."}
														<details className="mt-3">
															<summary className="cursor-pointer text-foreground">
																Use an existing private address
															</summary>
															<p className="mt-2">
																Forward HTTPS and WebSockets to the phone listener at{" "}
																<code>127.0.0.1:4189</code>. Keep the desktop port private.
															</p>
															<p className="mt-2">
																Set <code>TOME_PHONE_ORIGIN</code> to the protected HTTPS address,
																restart tome and return here to scan the QR code.
															</p>
														</details>
														<details className="mt-3">
															<summary className="cursor-pointer text-foreground">
																Set up tome Tunnel
															</summary>
															<ol className="mt-2 list-decimal space-y-2 pl-4">
																<li>
																	Ask your gateway operator for the workspace address, gateway address
																	and a one-time invitation.
																</li>
																<li>
																	On this host, set <code>TOME_PHONE_ORIGIN</code> and{" "}
																	<code>TOME_RELAY_GATEWAY</code>. Set <code>TOME_PHONE_CERT</code> and{" "}
																	<code>TOME_PHONE_KEY</code> to the workspace certificate and key
																	paths.
																</li>
																<li>
																	Restart tome and return here to enter the invitation. Keep the
																	private key on this computer.
																</li>
															</ol>
														</details>
														<details className="mt-3">
															<summary className="cursor-pointer text-foreground">
																Try a temporary phone link
															</summary>
															<p className="mt-2">
																Use only test data. Cloudflare can read traffic. Install cloudflared
																2026.9.2 or newer on this computer. Stop the host and restart it in a
																terminal, replacing the example email with yours.
															</p>
															<div className="my-2 flex items-center gap-2">
																<code className="min-w-0 break-all text-xs">{phoneExample}</code>
																<CopyButton text={phoneExample} label="Copy example command" compact />
															</div>
															<p>
																Return here to scan the QR code. Verify your email on the phone, then
																choose Get pairing code on this computer. Stopping the host closes the
																link.
															</p>
														</details>
													</div>
												</div>
											</div>
										</details>
									)}
								</PageRows>
							</PageSection>
						)}
						<details
							className="rounded-xl border border-border p-4 text-sm"
							open={settings.data.guestLinks || undefined}
						>
							<summary className="cursor-pointer font-medium">
								Temporary guest links{settings.data.guestLinks ? " · On" : ""}
							</summary>
							<p className="my-3 text-muted-foreground">
								{settings.data.guestLinks
									? "In a chat, choose Share → Invite people. Stopping removes temporary guests and closes their links."
									: "Let guests join in a browser without a VPN. For demos only. Install cloudflared on this computer first. Cloudflare can read shared traffic. Your desktop and phone pairing stay private."}
							</p>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() =>
									void act(async () => {
										await requestJson("/api/devices/guest-links", {
											method: settings.data?.guestLinks ? "DELETE" : "POST",
										});
										await Promise.all([
											settings.refetch({ throwOnError: true }),
											qc.invalidateQueries({ queryKey: ["bootstrap"] }),
											qc.invalidateQueries({ queryKey: ["sharing"] }),
										]);
									})
								}
							>
								{settings.data.guestLinks ? "Stop guest links" : "Start guest links"}
							</Button>
						</details>
						{background ? (
							<BackgroundSettings mode={background} pairing />
						) : (
							<p className="text-xs text-muted-foreground">
								Keep this computer awake, online and running tome to use it from your phone.
							</p>
						)}
						<MachineMap
							devices={settings.data.devices.length}
							peers={peers}
							network={settings.data.tunnel?.machines ?? false}
						/>
						{settings.data.devices.length > 0 && (
							<PageSection title="Paired devices">
								<PageRows>
									{settings.data.devices.map((device) => (
										<div key={device.id} className="flex items-center gap-3 p-4">
											<HugeiconsIcon
												icon={SmartPhone01Icon}
												size={20}
												className="shrink-0 text-muted-foreground"
											/>
											<div className="min-w-0 flex-1 break-words">
												<span className="text-sm font-medium">{device.name}</span>
												<p className="text-xs text-muted-foreground">
													Paired {new Date(device.createdAt).toLocaleDateString()} · Notifications{" "}
													{device.notifications ? "on" : "off"}
												</p>
											</div>
											<Button
												disabled={busy}
												variant="outline"
												size="sm"
												onClick={() =>
													void act(async () => {
														await requestJson(`/api/devices/${device.id}`, { method: "DELETE" });
														await qc.invalidateQueries({ queryKey: ["devices"] });
													})
												}
											>
												Revoke
											</Button>
										</div>
									))}
								</PageRows>
							</PageSection>
						)}
					</>
				)
			)}
			{(error || settings.error || notifications.error) && (
				<p role="alert" className="text-sm text-destructive">
					{error || settings.error?.message || notifications.error?.message}
				</p>
			)}
		</div>
	);
}
