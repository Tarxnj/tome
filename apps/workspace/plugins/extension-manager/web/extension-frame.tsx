import { widgetBridge, widgetOwnerBridge, type WidgetStorage } from "../../attachments/web/widget-bridge";
import { useLabels } from "@/lib/language";
import { defaultPalette, readableAccent } from "../../appearance/web/theme-colors";
import { maxWidgetStateBytes, type TranscriptToolCall, type UiView } from "@tome/shared";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { type DisplayExtension, stateKey } from "./ui-extensions";
import { useTheme } from "../../appearance/web/theme";

const maxDeviceStateChars = 16_384;
type FrameView = UiView | "card" | "session";
type FrameProps = {
	entry: Pick<DisplayExtension, "key" | "html" | "name">;
	fill?: boolean;
	onOfferDraft?: (value: unknown) => void;
	onWidgetPort?: (port: MessagePort) => void;
} & (
	| { view: UiView; calls?: never; storage?: WidgetStorage }
	| { view: "card" | "session"; calls: readonly TranscriptToolCall[]; storage?: never }
);
function readState(key: string): unknown {
	try {
		return JSON.parse(localStorage.getItem(stateKey(key)) ?? "{}");
	} catch {
		return {};
	}
}
function writeState(key: string, json: unknown) {
	if (typeof json !== "string" || json.length > maxDeviceStateChars) return false;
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
	initial?: string,
	draft = false,
	live = false,
	review = false,
) {
	const limit = initial === undefined ? maxDeviceStateChars : maxWidgetStateBytes;
	const state: unknown = tools ? {} : initial === undefined ? readState(key) : JSON.parse(initial);
	const calls = tools?.map((tool) => ({ status: tool.status, value: tool.details?.view ?? null }));
	const context = JSON.stringify({ view, theme, accent, state, calls }).replaceAll("<", "\\u003c");
	return `<!doctype html>
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
 <meta name="referrer" content="no-referrer">
 <style>body{display:flow-root;margin:0;font:15px/1.5 system-ui,sans-serif;color:light-dark(#202333,#e5e8f2);overflow-wrap:anywhere}*{box-sizing:border-box}input,button,select,textarea{font:inherit;accent-color:var(--accent)}button{cursor:pointer}</style>
 <body><script>
 window.tome = JSON.parse(${JSON.stringify(context)});
 ${draft ? 'tome.offerDraft = text => { if (typeof text !== "string" || !text.trim() || text.length > 2000) throw new Error("Use 1–2000 characters of plain text."); parent.postMessage({type:"tome.offerDraft",text},"*"); };' : ""}
 ${initial === undefined ? "" : 'for (const name of ["error","unhandledrejection"]) addEventListener(name,()=>parent.postMessage({type:"tome.error"},"*"));'}
 if (tome.view !== "panel" && tome.view !== "session") {
   new ResizeObserver(([entry]) => {
     parent.postMessage({type:"tome.layout",height:entry.target.offsetHeight}, "*");
   }).observe(document.body);
 }
 function appearance({theme,accent}) {
   tome.theme=theme;
   tome.accent=accent;
   document.documentElement.style.colorScheme=theme;
   document.documentElement.style.setProperty("--accent",accent);
 }
 appearance(tome);
 addEventListener("message", event => {
   if (event.source !== parent || event.data?.type !== "tome.appearance") return;
   appearance(event.data);
 });
 if (!tome.calls) {
   let saved = JSON.stringify(tome.state);
   const writes = [];
   let flushChanges;
   ${live ? widgetBridge : ""}
   ${review ? widgetOwnerBridge : ""}
   tome.save = value => {
     try {
       const json = JSON.stringify(value);
       if (typeof json !== "string" || ${initial === undefined ? "json.length" : "new TextEncoder().encode(json).length"} > ${limit}) throw new Error("Use at most ${limit} ${initial === undefined ? "characters" : "bytes"} of JSON.");
       const { port1, port2 } = new MessageChannel();
       const write = { json };
       const result = new Promise(resolve => write.finish = resolve);
       port1.onmessage = ({ data }) => {
         port1.close();
         write.ok = data;
         while (writes[0]?.ok !== undefined) {
           const result = writes.shift();
           if (result.ok) saved = result.json;
           else if (!writes.length) tome.state = JSON.parse(saved);
           result.finish(result.ok);
         }
         flushChanges?.();
       };
       parent.postMessage({ type: "tome.save", json }, "*", [port2]);
       writes.push(write);
       tome.state = value;
       return result;
     } catch (error) {
       parent.postMessage({ type: "tome.save" }, "*");
       throw error;
     }
   };
 }
 </script>${html}`;
}

export function ExtensionFrame(props: FrameProps) {
	const { resolvedTheme, palette, preview } = useTheme();
	const accent = readableAccent(
		(preview?.palette ?? palette ?? defaultPalette)[resolvedTheme],
		resolvedTheme === "dark",
	);
	return <SandboxFrame {...props} resolvedTheme={resolvedTheme} accent={accent} />;
}

export function SandboxFrame({
	entry,
	view,
	calls,
	storage,
	fill,
	onOfferDraft,
	onWidgetPort,
	resolvedTheme,
	accent,
	guest = false,
}: FrameProps & { resolvedTheme: string; accent: string; guest?: boolean }) {
	const t = useLabels();
	const fullHeight = fill || view === "panel" || view === "session";
	const readOnly = calls !== undefined;
	const ref = useRef<HTMLIFrameElement>(null);
	const [error, setError] = useState(false);
	const [failed, setFailed] = useState(false);
	const [initial] = useState({ theme: resolvedTheme, accent });
	const [draftAllowed] = useState(!!onOfferDraft);
	const savedState = storage?.initial;
	const allowDraft = draftAllowed && view === "widget" && !!storage;
	const live = view === "widget" && !!storage?.live;
	const review = !guest && view === "widget" && !!storage && !!onWidgetPort;
	const srcDoc = useMemo(
		() =>
			frameDocument(
				view,
				entry.key,
				entry.html,
				initial.theme,
				initial.accent,
				calls,
				savedState,
				allowDraft,
				live,
				review,
			),
		[entry.key, entry.html, view, initial, calls, savedState, allowDraft, live, review],
	);
	const updateAppearance = () =>
		ref.current?.contentWindow?.postMessage({ type: "tome.appearance", theme: resolvedTheme, accent }, "*");
	useLayoutEffect(updateAppearance, [resolvedTheme, accent]);
	useLayoutEffect(() => {
		function onMessage(event: MessageEvent<unknown>) {
			if (event.origin !== "null" || event.source !== ref.current?.contentWindow) return;
			const data = event.data;
			if (!data || typeof data !== "object" || !("type" in data)) return;
			if (guest && data.type === "tome.widget.ready") {
				event.ports[0]?.postMessage(srcDoc);
				event.ports[0]?.close();
				return;
			}
			if (data.type === "tome.live") {
				if (view === "widget" && event.ports[0]) storage?.live?.(event.ports[0]);
				return;
			}
			if (data.type === "tome.widget.owner") {
				if (review && event.ports[0]) onWidgetPort?.(event.ports[0]);
				return;
			}
			if (data.type === "tome.offerDraft") {
				if (storage && view === "widget" && onOfferDraft) onOfferDraft("text" in data ? data.text : undefined);
				return;
			}
			if (data.type === "tome.layout") {
				const frame = ref.current;
				if (!frame || fullHeight) return;
				if (!("height" in data) || typeof data.height !== "number" || !Number.isFinite(data.height)) return;
				frame.height = String(Math.max(48, Math.min(320, data.height)));
				return;
			}
			if (storage && data.type === "tome.error") {
				setFailed(true);
				return;
			}
			if (readOnly || data.type !== "tome.save") return;
			const json = "json" in data ? data.json : undefined;
			const reply = event.ports[0];
			if (storage && typeof json === "string" && json.length <= maxWidgetStateBytes && reply) {
				void storage.save(json).then(
					(ok) => reply.postMessage(ok),
					() => reply.postMessage(false),
				);
				return;
			}
			const saved = !storage && writeState(entry.key, json);
			setError(!saved);
			reply?.postMessage(saved);
		}
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [entry.key, fullHeight, readOnly, storage, view, onOfferDraft, guest, srcDoc, review, onWidgetPort]);
	return (
		<>
			<iframe
				key={srcDoc}
				ref={ref}
				onLoad={updateAppearance}
				title={`${entry.name} ${view}`}
				sandbox="allow-scripts"
				referrerPolicy="no-referrer"
				{...(guest ? { src: "/assets/widget.html" } : { srcDoc })}
				height={fullHeight ? undefined : 48}
				className={fullHeight ? "w-full flex-1 min-h-0 border-0" : "block w-full border-0"}
			/>
			{failed && (
				<p className="text-sm text-destructive" role="alert">
					{t("The widget reported a script error.")}
				</p>
			)}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{storage
						? t("The widget sent invalid state.")
						: t("Could not save changes for {name} on this device.", { name: entry.name })}
				</p>
			)}
		</>
	);
}
