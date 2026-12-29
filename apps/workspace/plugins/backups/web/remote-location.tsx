import { useId } from "react";
import { useLabels } from "@/lib/language";
import { Input } from "@/components/ui/primitives";
import type { RemoteBackupConnection } from "@tome/shared";
import { useMachineList } from "../../execution/web/machine-list";

export function emptyLocation(kind = "webdav"): RemoteBackupConnection {
	return kind === "ssh"
		? { destination: { kind: "ssh", machine: "", directory: "" } }
		: { destination: { kind: "webdav", url: "", username: "" }, password: "" };
}
export function complete(connection: RemoteBackupConnection) {
	return "password" in connection
		? !!(
				connection.destination.username.trim() &&
				connection.destination.url.startsWith("https://") &&
				connection.password
			)
		: !!(connection.destination.machine && connection.destination.directory.trim());
}

interface Fields {
	location: RemoteBackupConnection;
	update: (next: RemoteBackupConnection) => void;
}
export function RemoteLocation({ location, update }: Fields) {
	const id = useId();
	const t = useLabels();
	const machines = useMachineList(location.destination.kind === "ssh");
	const style = "grid gap-1.5 font-medium";
	if ("password" in location) {
		const { destination } = location;
		return (
			<>
				<label htmlFor={`${id}-url`} className={style}>
					{t("WebDAV folder URL")}
					<Input
						id={`${id}-url`}
						type="url"
						placeholder="https://…"
						autoComplete="off"
						value={destination.url}
						onChange={(e) => update({ ...location, destination: { ...destination, url: e.target.value.trim() } })}
					/>
				</label>
				<div className="grid gap-3 @lg:grid-cols-2">
					<label htmlFor={`${id}-username`} className={style}>
						{t("WebDAV username")}
						<Input
							id={`${id}-username`}
							autoComplete="off"
							value={destination.username}
							onChange={(e) =>
								update({ ...location, destination: { ...destination, username: e.target.value } })
							}
						/>
					</label>
					<label htmlFor={`${id}-password`} className={style}>
						{t("WebDAV password")}
						<Input
							id={`${id}-password`}
							type="password"
							autoComplete="off"
							value={location.password}
							onChange={(e) => update({ ...location, password: e.target.value })}
						/>
					</label>
				</div>
			</>
		);
	}
	const { destination } = location;
	return (
		<>
			<label className={style}>
				{t("Backup machine")}
				<select
					className={selectStyle}
					value={destination.machine}
					onChange={(e) => update({ destination: { ...destination, machine: e.target.value } })}
				>
					<option value="">{t("Select an SSH machine")}</option>
					{machines.data?.machines.map((machine) => (
						<option key={machine}>{machine}</option>
					))}
				</select>
			</label>
			{!machines.data?.machines.length && (
				<p className="text-muted-foreground">{t("Configure an SSH machine on this computer first.")}</p>
			)}
			<label htmlFor={`${id}-folder`} className={style}>
				{t("Remote folder")}
				<Input
					id={`${id}-folder`}
					autoComplete="off"
					value={destination.directory}
					onChange={(e) => update({ destination: { ...destination, directory: e.target.value } })}
				/>
			</label>
		</>
	);
}

const selectStyle = "w-full rounded-md border border-border bg-background p-2 text-sm";
export function LocationKind({
	allowLocal,
	kind,
	change,
}: {
	allowLocal?: boolean;
	kind: string;
	change: (kind: string) => void;
}) {
	const t = useLabels();
	return (
		<label className="grid gap-1.5 font-medium">
			{allowLocal ? t("Backup source") : t("Remote destination")}
			<select className={selectStyle} value={kind} onChange={(e) => change(e.target.value)}>
				{allowLocal && <option value="folder">{t("Local folder")}</option>}
				<option value="webdav">{t("Cloud folder (WebDAV)")}</option>
				<option value="ssh">{t("SSH machine")}</option>
			</select>
		</label>
	);
}
