import { useLabels } from "@/lib/language";
import type { Label } from "@/languages/labels";
import { readExtensionViews, parseUiExtensionFile, readUiExtensions, type UiExtension } from "@tome/shared";
import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { requestJson } from "@/lib/http-client";

export type DisplayExtension = UiExtension & { key: string; source: "host" | "device"; enabled: boolean };
const storageKey = "tome.uiExtensions";
export const stateKey = (key: string) => `tome.uiState.${key}`;

const fileKey = (id: string) => `${storageKey}.file.${id}`;
const disabledKey = (id: string) => `${storageKey}.disabled.${id}`;

function loadDevice(): { installed: UiExtension[]; disabled: string[]; available: boolean; warning: Label | "" } {
	const installed: UiExtension[] = [];
	const disabled: string[] = [];
	let warning: Label | "" = "";
	try {
		const previous: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
		if (
			previous &&
			typeof previous === "object" &&
			"installed" in previous &&
			"disabled" in previous &&
			Array.isArray(previous.disabled)
		) {
			for (const ext of readUiExtensions(previous.installed)) {
				const key = fileKey(ext.id);
				if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(ext));
			}
			for (const key of previous.disabled) if (typeof key === "string") localStorage.setItem(disabledKey(key), "1");
			localStorage.removeItem(storageKey);
		}
	} catch {
		return {
			installed,
			disabled,
			available: false,
			warning: "Could not load plugin settings. Check this device’s browser storage.",
		};
	}
	try {
		for (const key of Object.keys(localStorage).sort()) {
			if (key.startsWith(fileKey(""))) {
				try {
					const [entry] = readUiExtensions([JSON.parse(localStorage.getItem(key) ?? "null")]);
					if (entry && fileKey(entry.id) === key) {
						installed.push(entry);
						continue;
					}
					warning = "A saved plugin is invalid.";
				} catch {
					warning = "A saved plugin could not be read.";
				}
			}
			if (key.startsWith(disabledKey(""))) disabled.push(key.slice(disabledKey("").length));
		}
	} catch {
		return {
			installed: [],
			disabled: [],
			available: false,
			warning: "Could not load plugins. Check this device’s browser storage.",
		};
	}
	return { installed, disabled, available: true, warning };
}

function useRegistry() {
	const t = useLabels();

	const host = useQuery({
		queryKey: ["extension-views"],
		queryFn: async ({ signal }) => readExtensionViews(await requestJson("/api/extension-views", { signal })),
		staleTime: Infinity,
	});
	const [device, setDevice] = useState(loadDevice);
	const [error, setError] = useState("");
	const entries = useMemo(() => {
		function items(extensions: UiExtension[], source: DisplayExtension["source"]): DisplayExtension[] {
			return extensions.map((extension) => {
				const key = `${source}/${extension.id}`;
				return { ...extension, key, source, enabled: device.available && !device.disabled.includes(key) };
			});
		}
		return [...items(host.data?.ui ?? [], "host"), ...items(device.installed, "device")];
	}, [host.data, device]);
	const panels = useMemo(() => entries.filter((e) => e.enabled && e.views.includes("panel")), [entries]);
	const workspaces = useMemo(
		() =>
			(host.data?.workspaces ?? []).map((view) => {
				const key = `workspace/${view.name}`;
				return { key, view, enabled: device.available && !device.disabled.includes(key) };
			}),
		[host.data?.workspaces, device],
	);

	useEffect(() => {
		function refresh(event: StorageEvent) {
			if (event.key === null || event.key.startsWith(storageKey)) setDevice(loadDevice());
		}
		window.addEventListener("storage", refresh);
		return () => window.removeEventListener("storage", refresh);
	}, []);

	function commit(action: () => void) {
		try {
			action();
			setError("");
		} catch {
			setError(t("Could not save the plugin. Check this device’s browser storage."));
		} finally {
			setDevice(loadDevice());
		}
	}
	async function install(source: File | string) {
		try {
			if (typeof source !== "string" && source.size > 1024 * 1024)
				throw new Error(t("Choose an HTML file up to 1 MiB."));
			const extension = parseUiExtensionFile(typeof source === "string" ? source : await source.text());
			const key = fileKey(extension.id);
			if (localStorage.getItem(key) !== null) throw new Error(t("This plugin is already installed on this device."));
			commit(() => {
				// A removed plugin can leave state behind if storage access was interrupted.
				localStorage.removeItem(stateKey(`device/${extension.id}`));
				localStorage.setItem(key, JSON.stringify(extension));
			});
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Could not read the plugin."));
		}
	}
	function toggle(entry: Pick<DisplayExtension, "key">, enabled: boolean) {
		const key = disabledKey(entry.key);
		commit(() => (enabled ? localStorage.removeItem(key) : localStorage.setItem(key, "1")));
	}
	function remove(entry: DisplayExtension) {
		if (entry.source !== "device") return;
		commit(() => {
			localStorage.removeItem(stateKey(entry.key));
			localStorage.removeItem(fileKey(entry.id));
			localStorage.removeItem(disabledKey(entry.key));
		});
	}
	return {
		entries,
		panels,
		workspaces,
		workspaceRevision: host.data?.revision,
		toolViews: device.available ? host.data?.tools : undefined,
		disabled: device.disabled,
		install,
		toggle,
		remove,
		error: error || (device.warning && t(device.warning)),
		loading: host.isPending,
		hostError: host.isError,
	};
}

const Extensions = createContext<ReturnType<typeof useRegistry> | null>(null);
export function UiExtensionsProvider({ children }: { children: ReactNode }) {
	const registry = useRegistry();
	return <Extensions.Provider value={registry}>{children}</Extensions.Provider>;
}

export function useUiExtensions() {
	const registry = useContext(Extensions);
	if (!registry) throw new Error("Missing UI extension provider");
	return registry;
}

// The plugin manager must remain accessible even if a workspace replacement fails.
export function useWorkspacePlugins(projectId: string | null, manager: boolean) {
	const { workspaces } = useUiExtensions();
	return useMemo(
		() =>
			manager
				? []
				: workspaces.filter(({ enabled, view }) => enabled && (!view.projectId || view.projectId === projectId)),
		[manager, projectId, workspaces],
	);
}
