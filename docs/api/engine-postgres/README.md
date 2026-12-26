# `@tome/engine-postgres` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/engine-postgres/package.json).

Multi-host PostgreSQL durable execution engine and conversation store with FOR UPDATE SKIP LOCKED leases, LISTEN/NOTIFY wakeups, and durable cron schedules.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/engine-postgres` | 28 | [Reference](index.md) |
| `@tome/engine-postgres/store` | 6 | [Reference](store.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js",
		"default": "./dist/index.js"
	},
	"./store": {
		"source": "./src/store-entry.ts",
		"types": "./dist/store-entry.d.ts",
		"import": "./dist/store-entry.js",
		"default": "./dist/store-entry.js"
	}
}
```
