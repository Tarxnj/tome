import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const source = `
import { DurableObject,WorkflowEntrypoint } from "cloudflare:workers";
import { CloudflareWorkflowsEngine, createCloudflareWorkflowHandler, DurableObjectSqliteDatabase, openCloudflareOwnership } from "@tome/engine-cloudflare";
export class Owners extends DurableObject {
  ready=openCloudflareOwnership(new DurableObjectSqliteDatabase(this.ctx.storage));
  async reserve(id,params){return (await this.ready).reserve(id,params)}
  async started(id){await (await this.ready).started(id)}
  async accepting(id){return (await this.ready).accepting(id)}
  async seal(id){return (await this.ready).seal(id)}
}
const definitions={workflows:[{name:"hold",async run(wf){
 await wf.waitForSignal("go",[{signal:"release",key:"k"}]);
 return wf.runId;
}}],activities:{}};
const config=env=>({binding:env.JOBS,ownership:env.OWNERS.getByName("check")});
export class Hold extends WorkflowEntrypoint {
 async run(event,step){return createCloudflareWorkflowHandler({...definitions,...config(this.env),childPollIntervalMs:100})(event,step)}
}
export default {
 async fetch(request,env){
  const client=new CloudflareWorkflowsEngine(config(env));
  client.register(definitions);
  const [_,action,runId,owner]=new URL(request.url).pathname.split("/");
  const start={runId,workflow:"hold",input:null};
  if(action==="start")return Response.json(owner?await client.startRunForOwner(owner,start):await client.startRun(start));
  if(action==="status")return Response.json({canOwn:await client.canOwnConversation(runId),state:await client.getRun(runId)});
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
			if (check(result)) return result;
			if (result.state.status === "failed") throw new Error(JSON.stringify(result.state));
			await sleep(80);
		}
		throw Error(`Timeout ${id}${JSON.stringify(await request(`status/${id}`))}`);
	}
	try {
		assert.equal((await request("start/parent")).created, true);
		assert.equal((await request("start/turn/parent")).created, true);
		assert.equal((await request("start/turn/parent")).created, false);
		assert.equal(await request("release/parent"), "delivered");
		const pending = await until("parent", (s) => !s.canOwn);
		assert.equal(pending.state.status, "running");
		assert.equal(await request("release/turn"), "delivered");
		const parent = await until("parent", (s) => s.state.status === "completed");
		assert.equal(parent.state.value, "parent");
		assert.equal((await request("start/next/parent")).created, true);
		await request("start/nested/next");
		assert.equal(await request("cancel/next"), "cancelled");
		await until("nested", (s) => s.state.status === "cancelled");
		console.log(
			"workerd managed workflows passed durable ownership, duplicate dispatch, drain, independent reopening and cancellation",
		);
	} finally {
		await mf.dispose();
	}
}
