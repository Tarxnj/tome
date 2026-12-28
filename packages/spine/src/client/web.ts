import type { Static, TSchema } from "typebox";
import { parseJson } from "../json.ts";
import { readJsonSchema } from "../transport/schema.ts";
import { ObjectClient } from "../objects/reconnect.ts";
import { connectObjects } from "../objects/channel.ts";
import { socketChannel } from "../objects/socket.ts";
import { connectSocket } from "./index.ts";
import { locales } from "./languages.ts";

/** Validate the startup payload of the current page. */
export function readPageData<S extends TSchema>(
	schema: S,
	element: { textContent: string | null } | null = document.getElementById("app-data"),
): Static<S> {
	if (!element?.textContent) throw new Error("Missing application data.");
	return readJsonSchema(schema, parseJson(element.textContent));
}

/** Acquire one authenticated object connection while any view is mounted. Use fresh credentials on reconnect. */
export function webObjects(open: Parameters<typeof connectSocket>[0], options: { heartbeat?: boolean } = {}) {
	return new ObjectClient((connected, disconnected) =>
		connectSocket(
			open,
			{
				opened(socket) {
					connected(connectObjects(socketChannel(socket, options)));
				},
				// socketChannel is the sole frame decoder.
				message() {},
				disconnected,
			},
			options,
		),
	);
}

/** Match region and script before language. The first supported language is the default. */
export function preferredLanguage<const T extends string>(
	supported: readonly [T, ...T[]],
	requested: readonly string[] = navigator.languages,
): T {
	for (const tag of requested)
		for (const match of locales(tag)) {
			const value = supported.find((item) => item.toLowerCase() === match.toLowerCase());
			if (value) return value;
		}
	return supported[0];
}
export type ColorScheme = "light" | "dark";
type Preference = ColorScheme | "system";

export function preferredColorScheme(mode: Preference): ColorScheme {
	if (mode !== "system") return mode;
	return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Apply the initial choice now. The returned cleanup stops device changes after unmount. */
export function watchColorScheme(mode: Preference, apply: (scheme: ColorScheme) => void) {
	if (mode !== "system") {
		apply(mode);
		return () => {};
	}
	const media = window.matchMedia("(prefers-color-scheme: dark)");
	const update = () => apply(media.matches ? "dark" : "light");
	update();
	media.addEventListener("change", update);
	return () => media.removeEventListener("change", update);
}
