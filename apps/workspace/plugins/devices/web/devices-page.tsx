import { useLayout } from "../../workspace/web/layout";
import { useLanguage } from "@/lib/language";
import {
	DeviceSettingsSchema,
	PairingPassSchema,
	type BootstrapData,
	type A2aPeerConfig,
	type PairedDevice,
	type PairingPass,
	type TailscaleAction,
	type SignOutAction,
} from "@tome/shared";
import { Type } from "typebox";
import { TailscalePanel } from "./tailscale-panel";
import { TunnelPanel } from "./tunnel-panel";
import { WorkspaceOwnersPanel } from "./workspace-owners";
import { MachineMap } from "./machine-map";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SmartPhone01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { SignOutLinks } from "./sign-out-links";
import { PairPhone } from "./pair-phone";
import { BackgroundSettings } from "../../installation/web/background-settings";
import { Fold } from "@/components/ui/settings-rows";
import { ProgramCheck } from "./connection-setup";
import { Badge, Button, PageRows, PageSection, Modal } from "@/components/ui/primitives";
import { requestJson, requestData } from "@/lib/http-client";
import { registerPhone } from "@/lib/phone-worker";
import { isPairedDevice } from "@/lib/session-token";
import { WorkspaceOutlet } from "@/extensions/workspace-parts";

const NotificationSettingsSchema = Type.Object({
	publicKey: Type.String(),
	subscribed: Type.Boolean(),
	owner: Type.Optional(Type.String()),
});

export function DevicesPage({ peers }: { peers: A2aPeerConfig[] }) {
	const { t, locale } = useLanguage();

	const paired = isPairedDevice();
	const qc = useQueryClient();
	const background = qc.getQueryData<BootstrapData>(["bootstrap"])?.backgroundHost;
	const { administration } = useLayout();
	const [requested, requestAdministration] = useState<string | null>(null);
	const [check, setCheck] = useState(false);
	const [before, remember] = useState<string[] | null>(null);
	const [code, setCode] = useState<PairingPass | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [phoneError, setPhoneError] = useState<{ target: "pairing" | "connection"; message: string } | null>(null);
	const [guestError, setGuestError] = useState("");
	const settings = useQuery({
		queryKey: ["devices"],
		queryFn: () => requestData(DeviceSettingsSchema, "/api/devices"),
		enabled: !paired,
		refetchInterval: ({ state: { data } }) => {
			if (data?.tailscale?.status === "connecting") return 1000;
			if (data?.pairingExpiresAt || data?.devices.some((device) => device.pending)) return 1500;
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
	let status = active ? t("Phone access on") : null;
	if (relay !== undefined) status = relay ? t("Tunnel connected") : t("Connecting to tunnel…");
	if (settings.data?.tunnel?.status === "invitation") status = t("Setup needed");
	if (settings.data?.tunnel?.addressInUse) status = t("Tunnel address in use");
	if (settings.data?.temporary) status = active ? t("Temporary phone link") : t("Phone link closed");
	if (settings.data?.tailscale?.status === "connected") status = t("Tailscale connected");
	if (paired) status = t("Paired");
	const expires = settings.data?.pairingExpiresAt;
	const currentCode = active && !settings.error && expires && code?.expiresAt === expires ? code : null;
	const devices = settings.data?.devices ?? [];
	const waiting = devices.filter((device) => device.pending);
	const confirmed = devices.filter((device) => !device.pending);
	const selected = confirmed.find(({ id, administration }) => id === requested && !administration);
	const joined = active && before && !expires && confirmed.find((device) => !before.includes(device.id));
	async function updateCode(action: "code" | "link" | "cancel") {
		if (action === "cancel") {
			if (!expires) return;
			await requestJson(`/api/devices/pair?expiresAt=${encodeURIComponent(expires)}`, { method: "DELETE" });
			setCode(null);
			remember(null);
		} else {
			remember(settings.data?.devices.map((device) => device.id) ?? []);
			const path = action === "link" ? "/api/devices/pair?method=link" : "/api/devices/pair";
			setCode(await requestData(PairingPassSchema, path, { method: "POST" }));
		}
		await settings.refetch({ throwOnError: true });
	}
	async function act(fn: () => Promise<void>, report: (message: string) => void = setError) {
		setBusy(true);
		setError("");
		setPhoneError(null);
		setGuestError("");
		try {
			await fn();
			return true;
		} catch (cause) {
			report(cause instanceof Error ? cause.message : t("The device could not be updated."));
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
			throw new Error(t("Couldn’t reach your host. Check that it’s awake and both devices are connected."));
		});
		qc.setQueryData(["device-session"], data);
		setCheck(true);
	}
	async function setPush(on: boolean) {
		if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
			throw new Error(t("On iPhone, add tome to your Home Screen and open it there to turn on notifications."));
		if (on && (await Notification.requestPermission()) !== "granted")
			throw new Error(t("Allow notifications in your browser or device settings."));
		const registration = await registerPhone().catch(() => {
			throw new Error(t("The phone service could not start. Check your connection and browser permissions."));
		});
		let current = await registration.pushManager.getSubscription();
		if (on) {
			const key = notifications.data?.publicKey;
			if (!key) throw new Error(t("The host notification key is unavailable."));
			const applicationServerKey = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
				c.charCodeAt(0),
			);
			if (current) {
				const saved = current.options.applicationServerKey;
				const bytes = saved && new Uint8Array(saved);
				if (
					bytes?.length !== applicationServerKey.length ||
					bytes.some((value, i) => value !== applicationServerKey[i])
				) {
					await current.unsubscribe();
					current = null;
				}
			}
			const sub =
				current ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }));
			await requestJson("/api/device-session/notifications", { method: "POST", body: JSON.stringify(sub.toJSON()) });
		} else {
			await requestJson("/api/device-session/notifications", { method: "DELETE" });
			await current?.unsubscribe();
		}
		await qc.invalidateQueries({ queryKey: ["device-session"] });
	}
	async function refreshAccess() {
		await Promise.all([
			settings.refetch({ throwOnError: true }),
			qc.invalidateQueries({ queryKey: ["bootstrap"] }),
			qc.invalidateQueries({ queryKey: ["sharing"] }),
		]);
	}
	const toggleGuestLinks = () =>
		act(async () => {
			await requestJson("/api/devices/guest-links", { method: settings.data?.guestLinks ? "DELETE" : "POST" });
			await refreshAccess();
		}, setGuestError);
	const changeTailscale = (action: TailscaleAction) =>
		act(
			async () => {
				await requestJson("/api/devices/tailscale", { method: "POST", body: JSON.stringify(action) });
				await refreshAccess();
			},
			"sharing" in action ? setGuestError : (message) => setPhoneError({ target: "connection", message }),
		);
	async function changeAccess(id: string, administration: boolean) {
		requestAdministration(null);
		await act(async () => {
			await requestJson(`/api/devices/${id}`, { method: "PATCH", body: JSON.stringify({ administration }) });
			await settings.refetch({ throwOnError: true });
		});
	}

	const links = settings.data?.signOutLinks ?? [];
	const changeLinks = (body: SignOutAction) =>
		act(async () => {
			try {
				await requestJson("/api/devices/sign-outs", { method: "POST", body: JSON.stringify(body) });
			} finally {
				await qc.invalidateQueries({ queryKey: ["devices"] });
			}
		});
	function deviceRow(device: PairedDevice) {
		const related = links.filter((row) => row.session === device.id && row.state !== "ending");
		const linked = related.some((row) => row.state !== "offered");
		const canLink = !!settings.data?.tunnel?.machines;
		return (
			<div key={device.id} className="flex flex-wrap items-center gap-3 p-4">
				<HugeiconsIcon icon={SmartPhone01Icon} size={20} className="shrink-0 text-muted-foreground" />
				<div className="min-w-32 flex-1 break-words">
					<span className="text-sm font-medium">{device.name}</span>
					<p className="text-xs text-muted-foreground">
						{device.pending ? (
							new Date(device.createdAt).toLocaleString(locale)
						) : (
							<>
								{t("Paired {date}", { date: new Date(device.createdAt).toLocaleDateString(locale) })} ·{" "}
								{t(device.notifications ? "Notifications on" : "Notifications off")}
								{device.administration && <> · {t("Workspace administrator")}</>}
							</>
						)}
					</p>
				</div>
				{!device.pending && (
					<Button
						disabled={busy}
						variant="ghost"
						size="sm"
						onClick={() =>
							device.administration ? void changeAccess(device.id, false) : requestAdministration(device.id)
						}
					>
						{device.administration ? t("Remove administration") : t("Grant administration…")}
					</Button>
				)}
				<Button
					disabled={busy}
					variant="outline"
					size="sm"
					onClick={() =>
						void act(async () => {
							if (linked && !window.confirm(t("Unpair this device on all linked computers?"))) return;
							await requestJson(`/api/devices/${device.id}`, { method: "DELETE" });
							await qc.invalidateQueries({ queryKey: ["devices"] });
						})
					}
				>
					{linked ? t("Revoke on linked computers") : t("Revoke")}
				</Button>
				{!device.pending && (canLink || related.length > 0) && (
					<SignOutLinks
						key={related.filter((row) => row.state === "linked").length}
						device={device.id}
						links={related}
						enabled={canLink}
						busy={busy}
						submit={changeLinks}
					/>
				)}
			</div>
		);
	}
	const network = settings.data?.tailscale;
	const phoneHeading = settings.data?.origin
		? {
				title: t("Pair a phone"),
				description: settings.data.temporary
					? t(
							"Test link only. Verify your email, then pair. Restarting changes the address. A paired phone has full access.",
						)
					: t("Pair only your own phone. It can use your chats, edit files and run tools."),
			}
		: { title: t("Phone access") };
	const firstSetup = network?.status === "off";
	const connection = network && (
		<TailscalePanel key={network.status} settings={network} busy={busy} change={changeTailscale} />
	);
	return (
		<div className="space-y-6">
			<div className="flex items-center justify-between gap-2">
				<h1 className="text-2xl font-semibold tracking-tight">{t("Devices")}</h1>
				{status && (
					<Badge aria-live="polite" variant={active ? "success" : "secondary"}>
						{status}
					</Badge>
				)}
			</div>
			{selected && !paired && (
				<Modal
					title={t("Allow {name} to manage the workspace?", { name: selected.name })}
					open
					onOpenChange={(open) => {
						if (!open) requestAdministration(null);
					}}
					maxWidth="max-w-md"
				>
					<p className="text-sm">
						{t(
							"This device can manage Git, SSH machines, backup schedules, automations, reports, Discord and diagnostics. It can reload managed settings. Grant access only to a device you control.",
						)}
					</p>
					<p className="mt-3 text-sm text-muted-foreground">
						{t("Removing administration keeps the device paired. It can still use chats, files and tools.")}
					</p>
					<div className="mt-5 flex flex-wrap justify-end gap-2">
						<Button variant="outline" onClick={() => requestAdministration(null)}>
							{t("Cancel")}
						</Button>
						<Button disabled={busy} onClick={() => void changeAccess(selected.id, true)}>
							{t("Allow administration")}
						</Button>
					</div>
				</Modal>
			)}
			{paired ? (
				<>
					<PageSection
						title={notifications.data?.owner ?? t("This device")}
						description={t("Your chats and files stay on the host. Keep it running to use tome here.")}
					>
						<PageRows>
							<div className="space-y-3 p-4">
								<p className="text-sm text-muted-foreground">
									{administration && (
										<span role="status" className="mb-2 block font-medium text-foreground">
											{t("Workspace administrator")}
										</span>
									)}
									{t("To test access away from home, turn off Wi-Fi and use cellular data.")}
								</p>
								<Button disabled={busy} onClick={() => void act(checkConnection)}>
									{t("Check connection")}
								</Button>
								{check && !notifications.error && (
									<p role="status" className="text-sm">
										{t("Connected to your host.")}
									</p>
								)}
							</div>
							<div className="space-y-3 p-4">
								<p className="text-sm text-muted-foreground">
									{t("Get a notification when an agent needs your approval.")}
								</p>
								<Button
									disabled={busy || !notifications.data}
									variant="outline"
									onClick={() => void act(() => setPush(!notifications.data?.subscribed))}
								>
									{notifications.data?.subscribed ? t("Turn off notifications") : t("Turn on notifications")}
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
									{t("Unpair this device")}
								</Button>
							</div>
						</PageRows>
					</PageSection>
					{administration && <MachineMap devices={0} peers={peers} />}
				</>
			) : (
				settings.data && (
					<>
						{waiting.length > 0 && (
							<div role="status">
								<PageSection
									title={t("Waiting for device")}
									description={t(
										"Reopen tome on the phone within five minutes. If it still asks for a code, revoke the waiting device and get a new code.",
									)}
								>
									<PageRows>{waiting.map(deviceRow)}</PageRows>
								</PageSection>
							</div>
						)}
						{settings.data.tunnel && (
							<TunnelPanel
								settings={settings.data.tunnel}
								refresh={async () => {
									await settings.refetch();
								}}
							/>
						)}
						{relay !== false && (
							<PageSection {...phoneHeading}>
								<PageRows>
									{joined && (
										<div role="status" className="px-5 pt-4 text-sm">
											<span className="font-medium">{t("Phone paired")}</span> · {joined.name}
											{t(
												". Turn off Wi-Fi on your phone and use Check connection in Devices to test cellular access.",
											)}
										</div>
									)}
									{settings.data.temporary && !settings.data.origin && (
										<p role="status" className="p-4 text-sm text-muted-foreground">
											{t("The test link has closed. Restart the host for a new address.")}
										</p>
									)}
									{settings.data.origin && (
										<PairPhone
											origin={settings.data.origin}
											code={currentCode}
											expires={expires ?? null}
											busy={busy}
											links={!settings.data.temporary}
											update={(action) =>
												void act(
													() => updateCode(action),
													(message) => setPhoneError({ target: "pairing", message }),
												)
											}
										/>
									)}
									{phoneError?.target === "pairing" && (
										<p role="alert" className="p-4 text-sm text-destructive">
											{phoneError.message}
										</p>
									)}
									{firstSetup ? <ProgramCheck program="tailscale">{connection}</ProgramCheck> : connection}
									{phoneError?.target === "connection" && (
										<p role="alert" className="p-4 text-sm text-destructive">
											{phoneError.message}
										</p>
									)}
								</PageRows>
							</PageSection>
						)}
						<PageSection
							title={t("Guests")}
							description={t(
								"Invite people from Share in a chat. They can join in a browser without pairing a device.",
							)}
						>
							<PageRows>
								{network?.status === "connected" ? (
									<div className="flex flex-wrap items-center justify-between gap-3 p-4">
										<div className="min-w-0 flex-1 basis-60">
											<p className="text-sm font-medium">{t("Private invitations")}</p>
											<p className="mt-1 text-sm text-muted-foreground">
												{t(
													"Guests need access to your Tailscale address. Pausing keeps existing invitations for later.",
												)}
											</p>
										</div>
										<Button
											size="sm"
											variant="outline"
											disabled={busy}
											onClick={() => void changeTailscale({ sharing: !network.sharing })}
										>
											{network.sharing ? t("Pause guest access") : t("Enable invitations")}
										</Button>
									</div>
								) : (
									settings.data.origin &&
									!settings.data.temporary && (
										<p className="p-4 text-sm text-muted-foreground">
											{settings.data.privateSharing ? (
												t("Private invitations are enabled. Guests need access to your host address.")
											) : (
												<>
													{t("To enable private invitations, restart the host with")}{" "}
													<code>TOME_SHARING=1</code>.
												</>
											)}
										</p>
									)
								)}
								<Fold
									label={t("Temporary guest links")}
									defaultOpen={!!settings.data.guestLinks}
									icon={UserGroupIcon}
									value={settings.data.guestLinks ? t("On") : t("Off")}
								>
									<div className="space-y-3 py-3 text-sm">
										{settings.data.guestLinks ? (
											<>
												<p className="text-muted-foreground">
													{t(
														"Choose Share → Invite people in a chat. Stopping guest links removes temporary guests and closes their links.",
													)}
												</p>
												<Button variant="outline" disabled={busy} onClick={() => void toggleGuestLinks()}>
													{t("Stop guest links")}
												</Button>
											</>
										) : (
											<>
												<p className="text-muted-foreground">
													{t(
														"For demos outside your private network. Cloudflare can read shared traffic. Phone pairing stays private.",
													)}
												</p>
												<ProgramCheck program="cloudflared">
													<Button
														variant="outline"
														disabled={busy}
														onClick={() => void toggleGuestLinks()}
													>
														{t("Start guest links")}
													</Button>
												</ProgramCheck>
											</>
										)}
									</div>
								</Fold>
							</PageRows>
							{guestError && (
								<p role="alert" className="text-sm text-destructive">
									{guestError}
								</p>
							)}
						</PageSection>
						{background ? (
							<BackgroundSettings mode={background} pairing />
						) : (
							<p className="text-xs text-muted-foreground">
								{t("Keep this computer awake, online and running tome to use it from your phone.")}
							</p>
						)}
						{!settings.data.temporary && (
							<PageRows>
								<Fold label={t("Workspace owners")} icon={UserGroupIcon}>
									<WorkspaceOwnersPanel />
								</Fold>
							</PageRows>
						)}
						<MachineMap
							devices={confirmed.length}
							peers={peers}
							network={settings.data.tunnel?.machines ?? false}
						/>
						{links.some((row) => row.state === "ending") && (
							<div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" role="status">
								<span>
									{t("Sign-out pending on {machine}", {
										machine: [
											...new Set(links.filter((row) => row.state === "ending").map((row) => row.address)),
										].join(", "),
									})}
								</span>
								<Button
									variant="outline"
									size="sm"
									disabled={busy}
									onClick={() => void changeLinks({ action: "retry" })}
								>
									{t("Try again")}
								</Button>
							</div>
						)}
						{confirmed.length > 0 && (
							<PageSection title={t("Paired devices")}>
								<PageRows>{confirmed.map(deviceRow)}</PageRows>
							</PageSection>
						)}
						<div className="flex flex-wrap gap-2 empty:hidden">
							<WorkspaceOutlet
								slot="DeviceAccess"
								value={{
									connected: active,
									pairing: Boolean(expires),
									pairedDevices: confirmed.length,
									pendingDevices: waiting.length,
									guestAccess: Boolean(settings.data.privateSharing || settings.data.guestLinks),
								}}
							/>
						</div>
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
