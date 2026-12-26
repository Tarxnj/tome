import { useLabels } from "@/lib/language";
import { defaultPalette, readableAccent } from "../../appearance/web/theme-colors";
import type { TranscriptToolCall, UiView } from "@tome/shared";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { type DisplayExtension, stateKey } from "./ui-extensions";
import { useTheme } from "../../appearance/web/theme";

const maxState = 16_384;

type FrameView = UiView | "card" | "session";
type FrameProps = { entry: Pick<DisplayExtension, "key" | "html" | "name"> } & (
	| { view: UiView; calls?: never }
	| { view: "card" | "session"; calls: readonly TranscriptToolCall[] }
);
function readState(key: string): unknown {
	try {
		return JSON.parse(localStorage.getItem(stateKey(key)) ?? "{}");
	} catch {
		return {};
	}
}
function writeState(key: string, json: unknown) {
	if (typeof json !== "string" || json.length > maxState) return false;
	try {
		JSON.parse(json);
		localStorage.setItem(stateKey(key), json);
		return true;
	} catch {
		return false;
	}
}
function frameDocument(
	view: FrameView,
	key: string,
	html: string,
	theme: string,
	accent: string,
	tools?: readonly TranscriptToolCall[],
) {
	const state = tools ? {} : readState(key);
	const calls = tools?.map((tool) => ({ status: tool.status, value: tool.details?.view ?? null }));
	const context = JSON.stringify({ view, theme, accent, state, calls }).replaceAll("<", "\\u003c");
	return `<!doctype html>
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
 <meta name="referrer" content="no-referrer">
 <style>body{display:flow-root;margin:0;font:15px/1.5 system-ui,sans-serif;color:light-dark(#202333,#e5e8f2);overflow-wrap:anywhere}*{box-sizing:border-box}input,button,select,textarea{font:inherit;accent-color:var(--accent)}button{cursor:pointer}</style>
 <body><script>
 window.tome = JSON.parse(${JSON.stringify(context)});
 if (tome.view !== "panel" && tome.view !== "session") {
   new ResizeObserver(([entry]) => {
     parent.postMessage({type:"tome.layout",height:entry.target.offsetHeight}, "*");
   }).observe(document.body);
 }
 document.documentElement.style.colorScheme=tome.theme;
 document.documentElement.style.setProperty("--accent",tome.accent);
 if (!tome.calls) {
   let saved = JSON.stringify(tome.state);
   const writes = [];
   tome.save = value => {
     try {
       const json = JSON.stringify(value);
       if (typeof json !== "string" || json.length > ${maxState}) throw new Error("Use at most ${maxState} characters of JSON.");
       const { port1, port2 } = new MessageChannel();
       const write = { json };
       port1.onmessage = ({ data }) => {
         port1.close();
         write.ok = data;
         while (writes[0]?.ok !== undefined) {
           const result = writes.shift();
           if (result.ok) saved = result.json;
           else if (!writes.length) tome.state = JSON.parse(saved);
         }
       };
       parent.postMessage({ type: "tome.save", json }, "*", [port2]);
       writes.push(write);
       tome.state = value;
     } catch (error) {
       parent.postMessage({ type: "tome.save" }, "*");
       throw error;
     }
   };
 }
 </script>${html}`;
}

export function ExtensionFrame({ entry, view, calls }: FrameProps) {
	const t = useLabels();

	const fullHeight = view === "panel" || view === "session";
	const readOnly = calls !== undefined;
	const ref = useRef<HTMLIFrameElement>(null);
	const { resolvedTheme, palette, preview } = useTheme();
	const accent = readableAccent(
		(preview?.palette ?? palette ?? defaultPalette)[resolvedTheme],
		resolvedTheme === "dark",
	);
	const [error, setError] = useState(false);
	const srcDoc = useMemo(
		() => frameDocument(view, entry.key, entry.html, resolvedTheme, accent, calls),
		[entry.key, entry.html, view, resolvedTheme, accent, calls],
	);
	useLayoutEffect(() => {
		function onMessage(event: MessageEvent<unknown>) {
			if (event.origin !== "null" || event.source !== ref.current?.contentWindow) return;
			const data = event.data;
			if (!data || typeof data !== "object" || !("type" in data)) return;
			if (data.type === "tome.layout") {
				const frame = ref.current;
				if (!frame || fullHeight) return;
				if (!("height" in data) || typeof data.height !== "number" || !Number.isFinite(data.height)) return;
				frame.height = String(Math.max(48, Math.min(320, data.height)));
				return;
			}
			if (readOnly || data.type !== "tome.save") return;
			const saved = writeState(entry.key, "json" in data ? data.json : undefined);
			setError(!saved);
			event.ports[0]?.postMessage(saved);
		}
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [entry.key, fullHeight, readOnly]);
	return (
		<>
			<iframe
				key={srcDoc}
				ref={ref}
				title={`${entry.name} ${view}`}
				sandbox="allow-scripts"
				referrerPolicy="no-referrer"
				srcDoc={srcDoc}
				height={fullHeight ? undefined : 48}
				className={fullHeight ? "w-full flex-1 min-h-0 border-0" : "block w-full border-0"}
			/>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{t("Could not save changes for")} {entry.name} {t("on this device.")}
				</p>
			)}
		</>
	);
}
