import {
	DurableObject,
	WorkerEntrypoint,
	WorkflowEntrypoint,
	type WorkflowEvent,
	type WorkflowStep,
} from "cloudflare:workers";
import { CodemodeSandboxDurableObject } from "@tome/codemode/cloudflare";
import { createDurableObjectAlarmScheduler, DurableObjectSqliteDatabase } from "@tome/spine/sqlite/cloudflare";
import {
	CloudflareWorkflowsEngine,
	createCloudflareWorkflowHandler,
	type CloudflareWorkflowPayload,
} from "@tome/engine-cloudflare";
import { createPhotonImages, fitImages, imageLimits } from "@tome/images";
import { createCloudflarePhotonImages } from "@tome/images/cloudflare";
import { HttpMcpTransport, InMemoryMcpTransport, McpClient } from "@tome/mcp/client";

export class Sandbox extends CodemodeSandboxDurableObject {}

export class AlarmHost extends DurableObject {
	async schedule(): Promise<void> {
		const db = new DurableObjectSqliteDatabase(this.ctx.storage);
		const onWake = createDurableObjectAlarmScheduler(this.ctx.storage);
		await onWake({ active: false });
		await db.close();
	}
}

const workflowHandler = createCloudflareWorkflowHandler({
	workflows: [
		{
			name: "echo",
			async run(wf, input: { text: string }) {
				return wf.step("echo", "echo", input.text);
			},
		},
	],
	activities: {
		echo: async (text: string) => text,
	},
});

export class TomeWorkerWorkflow extends WorkflowEntrypoint<
	{ TOME_WORKFLOW: Workflow<CloudflareWorkflowPayload> },
	CloudflareWorkflowPayload
> {
	override async run(event: WorkflowEvent<CloudflareWorkflowPayload>, step: WorkflowStep) {
		return workflowHandler(event, step, { binding: this.env.TOME_WORKFLOW });
	}
}

export default class ImageWorker extends WorkerEntrypoint<{
	photon: WebAssembly.Module;
	TOME_WORKFLOW: Workflow<CloudflareWorkflowPayload>;
}> {
	override async fetch(): Promise<Response> {
		const engine = new CloudflareWorkflowsEngine({ binding: this.env.TOME_WORKFLOW });
		await engine.close();
		const processor = createPhotonImages(this.env.photon);
		const result = await fitImages([], imageLimits(undefined), processor);
		return Response.json(result);
	}
}

export const bundledProcessor = createCloudflarePhotonImages();
void [HttpMcpTransport, InMemoryMcpTransport, McpClient];
