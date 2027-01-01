# @tome/tables

Store typed application rows alongside conversations in tome. A support app can record a ticket, write the first transcript entry and admit its supervising task in one transaction. A failed transaction rolls back all three.

```ts
import { MemoryConversationStore } from "@tome/agent/store";
import { defineTable } from "@tome/tables";
import { Type } from "typebox";

const tickets = defineTable(
	"support.tickets",
	Type.Object({
		title: Type.String(),
		conversationId: Type.Integer(),
	}),
);
const store = new MemoryConversationStore();
try {
	await store.transaction(async (tx) => {
		const chat = await tx.store.createConversation();
		await tickets.put(tx.store, "42", { title: "Invoice question", conversationId: chat.id });
		await tx.store.appendEntries(chat.id, [{ kind: "support.opened", data: { ticket: "42" } }]);
	});
	console.log(await tickets.get(store, "42"));
} finally {
	await store.close();
}
```

Choose a stable, application-qualified table name without surrounding whitespace. Use nonempty Unicode text without NUL for names and keys. The schema validates JSON on writes and reads. `get` returns the value or `undefined`. `list` returns current rows in ascending Unicode code point order by key, with each row’s commit sequence. `delete` returns whether a live row existed. Use `tx.store` for every operation that belongs in the same commit. Use `store.observationSource(read => tickets.list(read))` to build a committed view on stores that support observation.

Memory, SQLite and PostgreSQL conversation stores supply the document operations used by tables. Browser SQLite uses the same representation. A complete SQLite backup includes rows, task history, transcript entries and their original identifiers. Use `backupNodeSqliteDatabase` from `@tome/kit/sqlite/node` or `tome-store backup` on a Node host. The transcript JSON/JSONL export has a narrower scope.

[Task ownership and application tables](../../docs/task-owned-conversations.md) · [Runnable support ticket example](../../examples/task-owned-conversation.ts) · [API reference](../../docs/api/tables/index.md)

## Read a live page across tables

Define one query plan for the caller. Filter both sides of a join before selecting the visible columns. Carry the same filters and ordering into each subsequent request.

```ts
import { createQueryProjection } from "@tome/tables";

const openTickets = tickets
	.query()
	.where("title", { op: "startsWith", value: "Invoice" })
	.innerJoin(
		owners.query(),
		({ key }) => key,
		({ value }) => value.ticketId,
	)
	.select(({ value }) => ({ title: value.left.title, owner: value.right.name }))
	.orderBy(({ value }) => value.title);

const page = createQueryProjection(store, {
	query: openTickets,
	page: { limit: 20 },
	authorize: async (read) => (await rights.get(read, userId))?.canRead === true,
});
const view = page.live();
const stop = view.subscribe(() => render(view.getSnapshot()));
// Call stop() when the screen closes.
```

Here `owners` stores a string ticket ID and a name. `rights` stores a boolean per user. The host supplies the authenticated user ID and decides which rows, keys and sort values may leave the process. The authorization callback must return true in the same committed snapshot as the read. Denied reads clear the mounted data. Recheck grants when paging.

- Chain `where` to require every condition. Use a top-level field name for a stored value or a function for a computed value. Use `eq`, `ne`, `in`, `notIn`, `isNull` or `isNotNull`. Strings and numbers also support ordered comparisons. Strings support `contains`, `startsWith` and `endsWith`. Text and ordered comparisons skip missing or null values.
- `innerJoin` omits unmatched rows. `leftJoin` supplies a null right side. A null key on either side never matches. Duplicate keys yield one row per pair. Omit the last selector when the left side stores the right row’s key. For example, `orders.query().innerJoin(customers.query(), row => row.value.customerId)` looks up each customer by ID.
- Each join or `select` starts a new ordering. Call `orderBy` on the result. Use `thenBy` for a second sort key. Ascending order puts null first, then booleans (false before true), numbers and strings in Unicode code point order. Row identity breaks ties. A missing named sort field counts as null. Pass the returned `next` cursor as `after` for another page. Changing the criteria requires a fresh first page.
- Request 1 to 1,000 results. For an unfiltered page in row key order, use `tickets.query().page(store, { limit: 20 })`. The built-in stores fetch the requested rows and one extra live row to decide whether a next page exists. SQLite and PostgreSQL use indexed keys. Memory sorts the matching keys and copies only the page.
- Prefer named fields for a large collection. For example, `orders.query().where("status", { op: "eq", value: "paid" }).orderBy("total", "desc").thenBy("date")` lets a built-in store return a bounded page. The current stores apply scalar equality, membership, null checks, text and range filters before returning rows. They also batch right-hand row IDs for keyed joins. SQLite and PostgreSQL can sort by up to eight named fields and combine up to 32 filters in one read. Each field keeps its own direction. A filter or sort can still scan rows inside the database.
- Other operations use the portable reader. Filter both sources before a join. Selectors, custom join keys, longer orderings, unsupported field names and older stores can require loading whole collections. PostgreSQL also falls back for JSON escapes it cannot safely decode. The default `maxRows` is 100,000 per materialized relation, including intermediate joins and the extra row used to detect another page. This bound governs rows returned to the query, not database work.

For a custom document store, opt into `selectionVersion: 2` only when `selectPage` honors every `filters[].op`, `thenBy` and `after.thenValues` it accepts. Return `undefined` to decline an entire request. Readers without this flag continue to receive only key lookups, scalar membership filters and single-field ordering. [Field and cursor tests](test/field-query.test.ts)

Use `page.read()` for a single result. Call `view.refresh()` after changing application inputs such as sorting. A local write triggers a fresh read. Stores with an observation cursor check its position every 200 ms by default so other writers become visible without rerunning an unchanged query. Set `pollIntervalMs` explicitly to recheck external grants too. See the [query tests](test/query.test.ts).
