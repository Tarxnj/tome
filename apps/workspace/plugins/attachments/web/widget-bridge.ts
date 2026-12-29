import { maxWidgetExportChars, maxWidgetPresenceBytes } from "@tome/shared";

export type WidgetStorage = {
	initial: string;
	save: (json: string) => Promise<boolean>;
	live?: (port: MessagePort) => void;
};

export const widgetOwnerBridge = `
   {
     const { port1, port2 } = new MessageChannel();
     const methods = new Map();
     let download;
     let generation = 0;
     const errors = [];
     function note(message) {
       if (errors.length === 4) errors.shift();
       errors.push(message.slice(0,160));
     }
     addEventListener("error", event => {
       if (event instanceof ErrorEvent) note("Line " + event.lineno + ": " + event.message);
       else note("Failed to load " + (event.target?.localName || "resource"));
     }, true);
     addEventListener("unhandledrejection", () => note("Unhandled promise rejection"));
     addEventListener("securitypolicyviolation", event => note("Blocked by " + event.effectiveDirective));
     tome.offerDownload = (name, data) => {
       if (download || typeof name !== "string" || name.length > 69) return Promise.resolve(false);
       const offer = {kind:"download",name};
       if (data instanceof Blob) offer.blob = data;
       else {
         try { offer.json = JSON.stringify(data); } catch { return Promise.resolve(false); }
         if (!offer.json || offer.json.length > ${maxWidgetExportChars}) return Promise.resolve(false);
       }
       return new Promise(resolve => {
         try {
           port1.postMessage(offer);
           download = resolve;
         } catch { resolve(false); }
       });
     };
     const publish = () => port1.postMessage({kind:"actions",generation:++generation,actions:Array.from(methods.values(),m=>m.action)});
     tome.registerAction = (name, {input,output}, run) => {
       const types = ["string","number","boolean","null"];
       if (typeof name !== "string" || !/^[a-z][a-z0-9_]{0,47}$/.test(name) || !types.includes(input) ||
         !types.includes(output) || typeof run !== "function" || methods.has(name) || methods.size >= 8)
         throw new Error("Use up to eight distinct, typed widget actions.");
       const handler = {action:{name,input,output},run};
       methods.set(name,handler);
       publish();
       return () => {
         if (methods.get(name)!==handler) return;
         methods.delete(name);
         publish();
       };
     };
     port1.onmessage = async ({data}) => {
       if (data.kind === "display") {
         port1.postMessage({kind:"display",id:data.id,info:{width:innerWidth,height:innerHeight,visible:!document.hidden,errors}});
       } else if (data.kind === "download") {
         download?.(data.ok);
         download = undefined;
       } else if (data.kind === "run") {
         try {
           const handler = methods.get(data.name);
           if (!handler || data.generation !== generation) throw new Error("Widget actions changed.");
           const value = await handler.run(data.value);
           if ((value === null ? "null" : typeof value) !== handler.action.output ||
             typeof value === "string" && value.length > 2048) throw new Error("Unexpected result.");
           port1.postMessage({kind:"result",id:data.id,value});
         } catch {
           port1.postMessage({kind:"failed",id:data.id});
         }
       }
     };
     parent.postMessage({type:"tome.widget.owner"}, "*", [port2]);
   }`;

export const widgetBridge = `
   {
     const { port1, port2 } = new MessageChannel();
     const watches = new Set();
     let current, value = {}, cursor, pending, timer;
     const publish = () => {
       timer = undefined;
       port1.postMessage({ ...value, cursor });
     };
     function schedule() { timer ??= setTimeout(publish, 50); }
     tome.setPresence = ({ data, selection } = {}) => {
       const json = JSON.stringify(data);
       if ((json && new TextEncoder().encode(json).length > ${maxWidgetPresenceBytes}) || (selection !== undefined && (typeof selection !== "string" || selection.length > 128)))
         throw new Error("Use up to ${maxWidgetPresenceBytes} bytes for presence and 128 characters for selection.");
       value = { selection, json };
       schedule();
     };
     function update() {
       if (!pending || writes.length) return;
       const { json, revision, self, people } = pending;
       pending = undefined;
       if (json !== undefined) {
         saved = json;
         tome.state = JSON.parse(saved);
       }
       current = { revision, state: tome.state, self, people };
       for (const fn of watches) fn(current);
     }
     tome.watch = fn => {
       if (typeof fn !== "function") throw new Error("Pass a function to watch.");
       watches.add(fn);
       if (current) fn(current);
       return () => watches.delete(fn);
     };
     port1.onmessage = ({data}) => {
       if (pending?.revision === data.revision && data.json === undefined) data.json = pending.json;
       pending = data;
       update();
     };
     flushChanges = update;
     parent.postMessage({type:"tome.live"}, "*", [port2]);
     const ratio = (n,total) => Math.max(0,Math.min(1,n/Math.max(1,total)));
     addEventListener("pointermove",e=>{
       cursor = {x: ratio(e.clientX,innerWidth),y:ratio(e.clientY,innerHeight)};
       schedule();
     },true);
     function clearCursor() { if (cursor) { cursor = undefined; schedule(); } }
     addEventListener("pointerout",e=>{ if (!e.relatedTarget) clearCursor(); },true);
     addEventListener("blur",clearCursor);
   }`;
