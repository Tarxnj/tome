# `@tome/agent` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/agent/package.json).

General-purpose TypeScript AI agent framework with a pluggable durable execution engine.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/agent` | 372 | [Reference](index.md) |
| `@tome/agent/activities` | 9 | [Reference](activities.md) |
| `@tome/agent/cli` | 1 | [Reference](cli.md) |
| `@tome/agent/conformance` | 4 | [Reference](conformance.md) |
| `@tome/agent/documents` | 27 | [Reference](documents.md) |
| `@tome/agent/engine` | 67 | [Reference](engine.md) |
| `@tome/agent/hot-reload/node` | 4 | [Reference](hot-reload/node.md) |
| `@tome/agent/package.json` | Package metadata | [Reference](package.json.md) |
| `@tome/agent/prompts` | 7 | [Reference](prompts.md) |
| `@tome/agent/store` | 43 | [Reference](store.md) |
| `@tome/agent/store/records` | 56 | [Reference](store/records.md) |
| `@tome/agent/store/sqlite/node` | 1 | [Reference](store/sqlite/node.md) |
| `@tome/agent/stream` | 2 | [Reference](stream.md) |
| `@tome/agent/subagents` | 27 | [Reference](subagents.md) |
| `@tome/agent/workflows` | 27 | [Reference](workflows.md) |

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
	"./engine": {
		"source": "./src/engine/index.ts",
		"types": "./dist/engine/index.d.ts",
		"import": "./dist/engine/index.js",
		"default": "./dist/engine/index.js"
	},
	"./workflows": {
		"source": "./src/workflows/index.ts",
		"types": "./dist/workflows/index.d.ts",
		"import": "./dist/workflows/index.js",
		"default": "./dist/workflows/index.js"
	},
	"./activities": {
		"source": "./src/activities/index.ts",
		"types": "./dist/activities/index.d.ts",
		"import": "./dist/activities/index.js",
		"default": "./dist/activities/index.js"
	},
	"./store": {
		"source": "./src/store/index.ts",
		"types": "./dist/store/index.d.ts",
		"import": "./dist/store/index.js",
		"default": "./dist/store/index.js"
	},
	"./store/records": {
		"source": "./src/store/submission-admission.ts",
		"types": "./dist/store/submission-admission.d.ts",
		"import": "./dist/store/submission-admission.js",
		"default": "./dist/store/submission-admission.js"
	},
	"./documents": {
		"source": "./src/documents/index.ts",
		"types": "./dist/documents/index.d.ts",
		"import": "./dist/documents/index.js",
		"default": "./dist/documents/index.js"
	},
	"./store/sqlite/node": {
		"source": "./src/store/sqlite/node.ts",
		"types": "./dist/store/sqlite/node.d.ts",
		"import": "./dist/store/sqlite/node.js",
		"default": "./dist/store/sqlite/node.js"
	},
	"./stream": {
		"source": "./src/stream/index.ts",
		"types": "./dist/stream/index.d.ts",
		"import": "./dist/stream/index.js",
		"default": "./dist/stream/index.js"
	},
	"./conformance": {
		"source": "./src/conformance/index.ts",
		"types": "./dist/conformance/index.d.ts",
		"import": "./dist/conformance/index.js",
		"default": "./dist/conformance/index.js"
	},
	"./subagents": {
		"source": "./src/subagents/index.ts",
		"types": "./dist/subagents/index.d.ts",
		"import": "./dist/subagents/index.js",
		"default": "./dist/subagents/index.js"
	},
	"./hot-reload/node": {
		"source": "./src/extensions/watch-node.ts",
		"types": "./dist/extensions/watch-node.d.ts",
		"import": "./dist/extensions/watch-node.js",
		"default": "./dist/extensions/watch-node.js"
	},
	"./package.json": "./package.json",
	"./prompts": {
		"source": "./src/prompts.ts",
		"types": "./dist/prompts.d.ts",
		"import": "./dist/prompts.js",
		"default": "./dist/prompts.js"
	},
	"./cli": {
		"source": "./src/cli.ts",
		"types": "./dist/cli.d.ts",
		"import": "./dist/cli.js",
		"default": "./dist/cli.js"
	}
}
```
