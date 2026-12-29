import assert from "node:assert/strict";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";
import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";

export async function checkInputHandlers({ page, server }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const { install, enable } = workspaceModules(page);
	const visit = (path) => visitPage(page, server.url + path);
	const field = page.getByLabel("Message", { exact: true });
	const option = (name) => page.getByRole("option", { name });
	const file = page.locator('[data-slot="message-input"] input[type=file]');
	const remove = (name) => page.getByRole("button", { name: `Remove ${name}`, exact: true });
	await visit("/settings/extensions");
	await install(
		"notes",
		`export default ()=>({inputHandlers:[
 {kind:"suggest",trigger:"#",async suggest({query,channelId,signal}){
   if(query==="hold")return new Promise(resolve=>{
     document.body.dataset.hold="pending";
     signal.addEventListener("abort",()=>{
       document.body.dataset.hold="aborted";
       resolve([{title:"Obsolete",text:"old result"}]);
     });
   });
   if(query==="bad")throw Error("No items");
   return [null,{title:"Draft "+query,text:query==="slash"?"/help":(channelId?"Chat":"Home")+" note",detail:"Notes"}];
 }},
 {kind:"file",extensions:["note"],async prepare({file,channelId,signal}){
   if(file.name==="pending.note")return new Promise(resolve=>{
    document.body.dataset.converting="true";
    signal.addEventListener("abort",()=>{
     document.body.dataset.converting="false";
     resolve(new File(["obsolete"],"late.txt"));
    });
   });
   if(file.name==="large.note")return new File([new Uint8Array(20*1024*1024+1)],"big.txt");
   if(file.name==="empty.note")throw Error("Select a note with text.");
   if(file.name==="invalid.note")return "wrong";
   return new File([await file.text()],channelId?"chat.txt":"home.txt",{type:"text/plain"});
 }}
]})`,
	);
	await install(
		"tags",
		`export default ()=>({inputHandlers:[
 {kind:"suggest",trigger:"#",suggest:({query})=>[{title:"Tag "+query,text:"topic"}]},
 {kind:"file",extensions:["note"],prepare:()=>{throw Error("Second converter ran")}}
]})`,
	);
	await install(
		"reserved",
		`export default ()=>({inputHandlers:[{kind:"suggest",trigger:"/",suggest(){return []}}]})`,
	);
	await visit("/");
	await page.getByText(/Could not load controls from .*reserved.mjs/).waitFor({ timeout: 5000 });
	await visit("/settings/extensions");
	await enable("reserved").uncheck();
	await visit("/");
	await field.fill("Use #a");
	await option(/Draft a/).waitFor({ timeout: 3300 });
	await option(/Tag a/).waitFor();
	await option(/Draft a/).click();
	assert.equal(await field.inputValue(), "Use Home note");
	await field.fill("#hold");
	await page.locator("body[data-hold=pending]").waitFor();
	await field.fill("#new");
	await option(/Draft new/).waitFor();
	await page.locator("body[data-hold=aborted]").waitFor();
	assert.equal(await option(/Obsolete/).count(), 0);
	await field.press("Escape");
	assert.equal(await field.inputValue(), "#new");
	await option(/Tag new/).waitFor({ state: "hidden" });
	await field.fill("#bad");
	await option(/Tag bad/).waitFor();
	await field.press("Tab");
	assert.equal(await field.inputValue(), "topic");
	await field.fill("#slash");
	await option(/Draft slash/).click();
	assert.equal(await field.inputValue(), "/help");
	assert.equal(await option(/Commands and skills/).count(), 0);
	await field.fill("");
	await file.setInputFiles({ name: "empty.note", mimeType: "text/plain", buffer: Buffer.from("") });
	await page.getByText("Select a note with text.", { exact: true }).waitFor();
	await file.setInputFiles({ name: "invalid.note", mimeType: "text/plain", buffer: Buffer.from("x") });
	await page.getByText("Upload failed", { exact: true }).waitFor();
	const uploads = [];
	page.on("request", (req) => {
		if (req.method() === "POST" && req.url().endsWith("/api/attachments")) uploads.push(req.url());
	});
	await file.setInputFiles({ name: "large.note", mimeType: "text/plain", buffer: Buffer.from("convert") });
	await page.getByText("Choose a nonempty file up to 20 MiB.", { exact: true }).waitFor({ timeout: 4000 });
	assert.equal(uploads.length, 0);
	await file.setInputFiles({ name: "first.NOTE", mimeType: "text/plain", buffer: Buffer.from("first") });
	await remove("home.txt").click();
	await page.setViewportSize({ width: 370, height: 760 });
	await visit(`/channel/${chat.id}`);
	await field.fill("📄 #a");
	await option(/Draft a/).waitFor();
	await option(/Tag a/).waitFor();
	if ((await option(/Draft a/).getAttribute("aria-selected")) !== "true") await field.press("ArrowDown");
	assert.equal(await option(/Draft a/).getAttribute("aria-selected"), "true");
	await field.press("Enter");
	assert.equal(await field.inputValue(), "📄 Chat note");
	await file.setInputFiles([
		{ name: "second.note", mimeType: "text/plain", buffer: Buffer.from("second") },
		{ name: "plain.md", mimeType: "text/markdown", buffer: Buffer.from("unchanged") },
	]);
	await remove("chat.txt").click();
	await remove("plain.md").click();
	await field.fill("/help");
	await option(/Commands and skills/).waitFor();
	await field.fill("");
	await file.setInputFiles({ name: "pending.note", mimeType: "text/plain", buffer: Buffer.from("last") });
	await page.locator("body[data-converting=true]").waitFor();
	const other = await page.context().newPage();
	try {
		await visitPage(other, `${server.url}/settings/extensions`);
		await workspaceModules(other).enable("notes").uncheck();
		await page.locator("body[data-converting=false]").waitFor();
		await page.getByRole("button", { name: "Attach files", exact: true, disabled: false }).waitFor();
		assert.equal(await remove("late.txt").count(), 0);
		await collectPage(other);
	} finally {
		await other.close();
	}
	await field.fill("#after");
	await option(/Tag after/).waitFor();
	assert.equal(await option(/Draft after/).count(), 0);
	await field.press("Enter");
	assert.equal(await field.inputValue(), "topic");
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
