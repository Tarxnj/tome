import { expectPresent } from "../../../../test/expect-present.ts";
import { createDocuments, defineDocument, openDeferredDocument } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { Type } from "typebox";
import { crashWorker } from "../../../../test/fixtures/worker-crash.ts";
const store = await openNodeSqliteStore(expectPresent(process.argv[2]));
const docs = createDocuments(store);
const address = { conversationId: (await store.createConversation()).id };
const state = defineDocument({
	name: "decision",
	scope: "conversation",
	schema: Type.String(),
	initial: () => "pending",
});
const decision = await docs.create(state, address);
const progress = await docs.create(
	defineDocument({ ...state, name: "progress", history: "latest", forkPolicy: "initial" }),
	address,
);
const draft = await openDeferredDocument(store, progress, { withinMs: Infinity });
draft.write("checkpoint");
await draft.commitWith((tx) => tx.documents.write(decision, "approved"));
draft.write("transient");
await docs.write(decision, "finished");
crashWorker();
