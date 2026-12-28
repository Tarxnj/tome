import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const source = `
import { DurableObject,WorkflowEntrypoint } from "cloudflare:workers";
import { CloudflareWorkflowsEngine, createCloudflareWorkflowHandler, DurableObjectSqliteDatabase, openCloudflareOwnership } from "@tome/engine-cloudflare";
export class Owners extends DurableObject {
  ready=openCloudflareOwnership(new DurableObjectSqliteDatabase(this.ctx.storage));
  async record(key){
    const next=(await this.ctx.storage.get(key)??0)+1;
    await this.ctx.storage.put(key,next);
    return next;
  }
  async reached(){return await this.ctx.storage.get("passes")??0}
  async listTasks(){return (await this.ready).listTasks()}
  async openActivity(...args){return (await this.ready).openActivity(...args)}
  async reserveActivityChild(...args){return (await this.ready).reserveActivityChild(...args)}
  async forgetActivityChildren(...args){await (await this.ready).forgetActivityChildren(...args)}
  async launches(){return await this.ctx.storage.get("launches")??0}
  async reserve(id,params,settledOwner){return (await this.ready).reserve(id,params,settledOwner)}
  async started(id){await (await this.ready).started(id)}
  async accepting(id){return (await this.ready).accepting(id)}
  async seal(id,phase){
    const ownership=await this.ready;
    const children=await ownership.seal(id,phase);
    if(phase==="terminating"){
      const tasks=await ownership.listTasks();
      await this.ctx.storage.put("closing:"+id,tasks.some(t=>t.runId===id && t.closing));
    }
    return children;
  }
  async visibility(id){
    const tasks=await (await this.ready).listTasks();
    return {whileClosing:await this.ctx.storage.get("closing:"+id),active:tasks.some(t=>t.runId===id)};
  }
}
function definitions(env) {
 const log=env.OWNERS.getByName("trace");
 return {workflows:[{name:"hold",async run(wf){
  if(wf.runId==="recover")return wf.step("dispatch","dispatch",null,{retry:{maxAttempts:2}});
  if(wf.runId.startsWith("worker-"))return wf.step("launch","launch",wf.runId);
  if(wf.runId==="replay"){
   try {
    await wf.step("work","measure",null,{retry:{maxAttempts:1}});
    throw new Error("A handled failure executed again");
   } catch(error){
    if (!error.message.includes("finite")) throw error;
   }
   // Count handler passes independently of step replay.
   await log.record("passes");
  }
  await wf.waitForSignal("go",[{signal:"release",key:"k"}]);
  return wf.runId;
 }}],activities:{
  async measure(){return await log.record("attempts")===1 ? NaN : 42},
  async dispatch(_,ctx){
   const child=await ctx.startChild("same-key",{runId:"worker-"+ctx.attempt,workflow:"hold",input:null});
   if(await log.record("tries")===1)throw new Error("Retry after the worker starts");
   return {attempt:ctx.attempt,id:child.runId,result:await child.result()};
  },
  async launch(id){await log.record("launches");return id}
 }};
}
const config=env=>({binding:env.JOBS,ownership:env.OWNERS.getByName("check")});
export class Hold extends WorkflowEntrypoint {
 async run(event,step){return createCloudflareWorkflowHandler({...definitions(this.env),...config(this.env),activityChildReceipts:true,childPollIntervalMs:100})(event,step)}
}
export default {
 async fetch(request,env){
  const client=new CloudflareWorkflowsEngine(config(env));
  client.register(definitions(env));
  const [_,action,runId,owner]=new URL(request.url).pathname.split("/");
  const start={runId,workflow:"hold",input:null};
  if(action==="start")return Response.json(owner?await client.startRunForOwner(owner,start):await client.startRun(start));
  if(action==="tasks"){
    const tasks=await client.taskGraphSource().read({});
    return Response.json(tasks.value.nodes.map(node=>node.runId).sort());
  }
  if(action==="status")return Response.json({canOwn:await client.canOwnConversation(runId),state:await client.getRun(runId)});
  if(action==="visibility")return Response.json(await env.OWNERS.getByName("check").visibility(runId));
  if(action==="launches")return Response.json(await env.OWNERS.getByName("trace").launches());
  if(action==="passes")return Response.json(await env.OWNERS.getByName("trace").reached());
  if(action==="pause"||action==="resume"){
    await (await env.JOBS.get(runId))[action]();
    return Response.json(true);
  }
  if(action==="release")return Response.json(await client.sendSignal({runId,signal:"release",key:"k",payload:true}));
  if(action==="cancel")return Response.json(await client.cancelRun(runId));
  throw Error("Invalid test request")
 }
}`;
export async function testManagedWorkflows(consumer) {
	const bundle = await build({
		stdin: { contents: source, resolveDir: consumer },
		bundle: true,
		format: "esm",
		write: false,
		platform: "browser",
		external: ["cloudflare:*", "node:*"],
		target: "es2022",
	});
	const mf = new Miniflare({
		enableDevRegistry: false,
		telemetry: { enabled: false },
		workers: [
			{
				config: {
					name: "jobs",
					compatibilityDate: "2026-04-22",
					compatibilityFlags: ["nodejs_compat"],
					manifest: {
						mainModule: "workflow.mjs",
						modules: { "workflow.mjs": { type: "esm", contents: bundle.outputFiles[0].text } },
					},
					env: {
						OWNERS: { type: "durable-object", worker: "jobs", exportName: "Owners" },
						JOBS: { type: "workflow", worker: "jobs", name: "hold", exportName: "Hold" },
					},
					exports: { Owners: { type: "durable-object", storage: "sqlite" } },
				},
			},
		],
	});
	async function request(path) {
		const response = await mf.dispatchFetch(`http://check/${path}`);
		if (!response.ok) throw new Error((await response.text()).slice(0, 450));
		return response.json();
	}
	async function until(id, check) {
		for (let i = 0; i < 100; i++) {
			const result = await request(`status/${id}`);
			if (await check(result)) return result;
			if (result.state.status === "failed") throw new Error(JSON.stringify(result.state));
			await sleep(80);
		}
		throw Error(`Timeout ${id}${JSON.stringify(await request(`status/${id}`))}`);
	}
	try {
		assert.equal((await request("start/recover")).created, true);
		const recovered = await until("recover", (s) => s.state.status === "completed");
		assert.deepEqual(recovered.state.value, {
			attempt: 2,
			id: "worker-1",
			result: { status: "completed", value: "worker-1" },
		});
		assert.equal(await request("launches"), 1);
		assert.equal((await request("start/parent")).created, true);
		assert.equal((await request("start/turn/parent")).created, true);
		assert.equal((await request("start/turn/parent")).created, false);
		assert.deepEqual(await request("tasks"), ["parent", "turn"]);
		assert.equal(await request("release/parent"), "delivered");
		const pending = await until("parent", (s) => !s.canOwn);
		assert.equal(pending.state.status, "running");
		assert.equal(await request("release/turn"), "delivered");
		const parent = await until("parent", (s) => s.state.status === "completed");
		assert.equal(parent.state.value, "parent");
		assert.equal((await request("start/turn/parent")).created, false);
		await request("start/replay");
		await request("start/early/replay");
		await until("replay", async () => (await request("passes")) >= 1);
		await request("pause/replay");
		const pausedPasses = await request("passes");
		await request("resume/replay");
		await until("replay", async () => (await request("passes")) > pausedPasses);
		assert.equal((await request("status/early")).state.status, "running");
		assert.equal((await request("status/replay")).canOwn, true);
		assert.equal((await request("start/late/replay")).created, true);
		for (const id of ["early", "late", "replay"]) await request(`release/${id}`);
		await until("replay", (s) => s.state.status === "completed");

		assert.equal((await request("start/next/parent")).created, true);
		await request("start/nested/next");
		assert.equal(await request("cancel/next"), "cancelled");
		await until("nested", (s) => s.state.status === "cancelled");
		assert.deepEqual(await request("visibility/nested"), { whileClosing: true, active: false });
		console.log(
			"workerd managed workflows passed child retry receipts, durable ownership, duplicate dispatch before and after settlement, drain, pause, replay and cancellation visibility",
		);
	} finally {
		await mf.dispose();
	}
}
