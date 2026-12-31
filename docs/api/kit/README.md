# `@tome/kit` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/kit/package.json).

Shared application state, context, data adapters, plugin host, browser client and workers.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/kit` | 10 | [Reference](index.md) |
| `@tome/kit/auth/node` | 21 | [Reference](auth/node.md) |
| `@tome/kit/backup/node` | 19 | [Reference](backup/node.md) |
| `@tome/kit/calls` | 6 | [Reference](calls.md) |
| `@tome/kit/client` | 18 | [Reference](client.md) |
| `@tome/kit/compression` | 3 | [Reference](compression.md) |
| `@tome/kit/context` | 14 | [Reference](context.md) |
| `@tome/kit/delta` | 6 | [Reference](delta.md) |
| `@tome/kit/diagnostics/node` | 3 | [Reference](diagnostics/node.md) |
| `@tome/kit/files` | 12 | [Reference](files.md) |
| `@tome/kit/host` | 10 | [Reference](host.md) |
| `@tome/kit/http` | 17 | [Reference](http.md) |
| `@tome/kit/http/fetch` | 5 | [Reference](http/fetch.md) |
| `@tome/kit/http/plugins` | 16 | [Reference](http/plugins.md) |
| `@tome/kit/http/webhooks` | 8 | [Reference](http/webhooks.md) |
| `@tome/kit/jobs` | 7 | [Reference](jobs.md) |
| `@tome/kit/json` | 12 | [Reference](json.md) |
| `@tome/kit/live` | 7 | [Reference](live.md) |
| `@tome/kit/messages` | 17 | [Reference](messages.md) |
| `@tome/kit/objects` | 59 | [Reference](objects.md) |
| `@tome/kit/observer` | 6 | [Reference](observer.md) |
| `@tome/kit/offline` | 7 | [Reference](offline.md) |
| `@tome/kit/output` | 22 | [Reference](output.md) |
| `@tome/kit/package.json` | Package metadata | [Reference](package.json.md) |
| `@tome/kit/permissions` | 23 | [Reference](permissions.md) |
| `@tome/kit/platform` | 8 | [Reference](platform.md) |
| `@tome/kit/plugins` | 15 | [Reference](plugins.md) |
| `@tome/kit/plugins/node` | 17 | [Reference](plugins/node.md) |
| `@tome/kit/policy` | 13 | [Reference](policy.md) |
| `@tome/kit/policy/node` | 2 | [Reference](policy/node.md) |
| `@tome/kit/protocol` | 11 | [Reference](protocol.md) |
| `@tome/kit/react` | 12 | [Reference](react.md) |
| `@tome/kit/references` | 6 | [Reference](references.md) |
| `@tome/kit/registries` | 12 | [Reference](registries.md) |
| `@tome/kit/resources` | 6 | [Reference](resources.md) |
| `@tome/kit/schema` | 3 | [Reference](schema.md) |
| `@tome/kit/sqlite` | 49 | [Reference](sqlite.md) |
| `@tome/kit/sqlite/cloudflare` | 3 | [Reference](sqlite/cloudflare.md) |
| `@tome/kit/sqlite/expo` | 2 | [Reference](sqlite/expo.md) |
| `@tome/kit/sqlite/jsonl/node` | 2 | [Reference](sqlite/jsonl/node.md) |
| `@tome/kit/sqlite/node` | 11 | [Reference](sqlite/node.md) |
| `@tome/kit/state` | 15 | [Reference](state.md) |
| `@tome/kit/sync` | 2 | [Reference](sync.md) |
| `@tome/kit/terminal` | 51 | [Reference](terminal.md) |
| `@tome/kit/testing` | 1 | [Reference](testing.md) |
| `@tome/kit/watch` | 6 | [Reference](watch.md) |
| `@tome/kit/web` | 15 | [Reference](web.md) |
| `@tome/kit/workers` | 10 | [Reference](workers.md) |

## Export conditions

The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.

```json
{
	"./policy": {
		"source": "./src/policy/index.ts",
		"types": "./dist/policy/index.d.ts",
		"import": "./dist/policy/index.js",
		"default": "./dist/policy/index.js"
	},
	"./policy/node": {
		"source": "./src/policy/node.ts",
		"types": "./dist/policy/node.d.ts",
		"import": "./dist/policy/node.js",
		"default": "./dist/policy/node.js"
	},
	"./jobs": {
		"source": "./src/jobs/index.ts",
		"types": "./dist/jobs/index.d.ts",
		"import": "./dist/jobs/index.js",
		"default": "./dist/jobs/index.js"
	},
	"./objects": {
		"source": "./src/objects/index.ts",
		"types": "./dist/objects/index.d.ts",
		"import": "./dist/objects/index.js",
		"default": "./dist/objects/index.js"
	},
	"./files": {
		"source": "./src/files/node.ts",
		"types": "./dist/files/node.d.ts",
		"import": "./dist/files/node.js",
		"default": "./dist/files/node.js"
	},
	"./references": {
		"source": "./src/transport/references.ts",
		"types": "./dist/transport/references.d.ts",
		"import": "./dist/transport/references.js",
		"default": "./dist/transport/references.js"
	},
	"./auth/node": {
		"source": "./src/auth/node.ts",
		"types": "./dist/auth/node.d.ts",
		"import": "./dist/auth/node.js",
		"default": "./dist/auth/node.js"
	},
	"./messages": {
		"source": "./src/client/messages.ts",
		"types": "./dist/client/messages.d.ts",
		"import": "./dist/client/messages.js",
		"default": "./dist/client/messages.js"
	},
	"./backup/node": {
		"source": "./src/backup/node.ts",
		"types": "./dist/backup/node.d.ts",
		"import": "./dist/backup/node.js",
		"default": "./dist/backup/node.js"
	},
	".": {
		"source": "./src/index.ts",
		"types": "./dist/index.d.ts",
		"import": "./dist/index.js",
		"default": "./dist/index.js"
	},
	"./package.json": "./package.json",
	"./plugins/node": {
		"source": "./src/host/modules.ts",
		"types": "./dist/host/modules.d.ts",
		"import": "./dist/host/modules.js",
		"default": "./dist/host/modules.js"
	},
	"./plugins": {
		"source": "./src/host/plugins.ts",
		"types": "./dist/host/plugins.d.ts",
		"import": "./dist/host/plugins.js",
		"default": "./dist/host/plugins.js"
	},
	"./host": {
		"source": "./src/host/node.ts",
		"types": "./dist/host/node.d.ts",
		"import": "./dist/host/node.js",
		"default": "./dist/host/node.js"
	},
	"./protocol": {
		"source": "./src/transport/protocol.ts",
		"types": "./dist/transport/protocol.d.ts",
		"import": "./dist/transport/protocol.js",
		"default": "./dist/transport/protocol.js"
	},
	"./web": {
		"source": "./src/client/web.ts",
		"types": "./dist/client/web.d.ts",
		"import": "./dist/client/web.js",
		"default": "./dist/client/web.js"
	},
	"./client": {
		"source": "./src/client/index.ts",
		"types": "./dist/client/index.d.ts",
		"import": "./dist/client/index.js",
		"default": "./dist/client/index.js"
	},
	"./sync": {
		"source": "./src/transport/sync.ts",
		"types": "./dist/transport/sync.d.ts",
		"import": "./dist/transport/sync.js",
		"default": "./dist/transport/sync.js"
	},
	"./permissions": {
		"source": "./src/host/permissions.ts",
		"types": "./dist/host/permissions.d.ts",
		"import": "./dist/host/permissions.js",
		"default": "./dist/host/permissions.js"
	},
	"./workers": {
		"source": "./src/host/workers.ts",
		"types": "./dist/host/workers.d.ts",
		"import": "./dist/host/workers.js",
		"default": "./dist/host/workers.js"
	},
	"./testing": {
		"source": "./src/testing.ts",
		"types": "./dist/testing.d.ts",
		"import": "./dist/testing.js",
		"default": "./dist/testing.js"
	},
	"./context": {
		"source": "./src/context/index.ts",
		"types": "./dist/context/index.d.ts",
		"import": "./dist/context/index.js",
		"default": "./dist/context/index.js"
	},
	"./json": {
		"source": "./src/json.ts",
		"types": "./dist/json.d.ts",
		"import": "./dist/json.js",
		"default": "./dist/json.js"
	},
	"./platform": {
		"source": "./src/platform.ts",
		"types": "./dist/platform.d.ts",
		"import": "./dist/platform.js",
		"default": "./dist/platform.js"
	},
	"./observer": {
		"source": "./src/state/observer.ts",
		"types": "./dist/state/observer.d.ts",
		"import": "./dist/state/observer.js",
		"default": "./dist/state/observer.js"
	},
	"./watch": {
		"source": "./src/state/watch.ts",
		"types": "./dist/state/watch.d.ts",
		"import": "./dist/state/watch.js",
		"default": "./dist/state/watch.js"
	},
	"./state": {
		"source": "./src/state/index.ts",
		"types": "./dist/state/index.d.ts",
		"import": "./dist/state/index.js",
		"default": "./dist/state/index.js"
	},
	"./output": {
		"source": "./src/output.ts",
		"types": "./dist/output.d.ts",
		"import": "./dist/output.js",
		"default": "./dist/output.js"
	},
	"./sqlite": {
		"source": "./src/sqlite/index.ts",
		"types": "./dist/sqlite/index.d.ts",
		"import": "./dist/sqlite/index.js",
		"default": "./dist/sqlite/index.js"
	},
	"./sqlite/node": {
		"source": "./src/sqlite/node.ts",
		"types": "./dist/sqlite/node.d.ts",
		"import": "./dist/sqlite/node.js",
		"default": "./dist/sqlite/node.js"
	},
	"./sqlite/cloudflare": {
		"source": "./src/sqlite/cloudflare.ts",
		"types": "./dist/sqlite/cloudflare.d.ts",
		"import": "./dist/sqlite/cloudflare.js",
		"default": "./dist/sqlite/cloudflare.js"
	},
	"./sqlite/expo": {
		"source": "./src/sqlite/expo.ts",
		"types": "./dist/sqlite/expo.d.ts",
		"import": "./dist/sqlite/expo.js",
		"default": "./dist/sqlite/expo.js"
	},
	"./sqlite/jsonl/node": {
		"source": "./src/sqlite/jsonl/node.ts",
		"types": "./dist/sqlite/jsonl/node.d.ts",
		"import": "./dist/sqlite/jsonl/node.js",
		"default": "./dist/sqlite/jsonl/node.js"
	},
	"./schema": {
		"source": "./src/transport/schema.ts",
		"types": "./dist/transport/schema.d.ts",
		"import": "./dist/transport/schema.js",
		"default": "./dist/transport/schema.js"
	},
	"./compression": {
		"source": "./src/http/compression.ts",
		"types": "./dist/http/compression.d.ts",
		"import": "./dist/http/compression.js",
		"default": "./dist/http/compression.js"
	},
	"./http/fetch": {
		"source": "./src/http/fetch.ts",
		"types": "./dist/http/fetch.d.ts",
		"import": "./dist/http/fetch.js",
		"default": "./dist/http/fetch.js"
	},
	"./http": {
		"source": "./src/http/index.ts",
		"types": "./dist/http/index.d.ts",
		"import": "./dist/http/index.js",
		"default": "./dist/http/index.js"
	},
	"./resources": {
		"source": "./src/transport/resources.ts",
		"types": "./dist/transport/resources.d.ts",
		"import": "./dist/transport/resources.js",
		"default": "./dist/transport/resources.js"
	},
	"./diagnostics/node": {
		"source": "./src/diagnostics/node.ts",
		"types": "./dist/diagnostics/node.d.ts",
		"import": "./dist/diagnostics/node.js",
		"default": "./dist/diagnostics/node.js"
	},
	"./calls": {
		"source": "./src/transport/calls.ts",
		"types": "./dist/transport/calls.d.ts",
		"import": "./dist/transport/calls.js",
		"default": "./dist/transport/calls.js"
	},
	"./delta": {
		"source": "./src/state/delta.ts",
		"types": "./dist/state/delta.d.ts",
		"import": "./dist/state/delta.js",
		"default": "./dist/state/delta.js"
	},
	"./live": {
		"source": "./src/transport/live.ts",
		"types": "./dist/transport/live.d.ts",
		"import": "./dist/transport/live.js",
		"default": "./dist/transport/live.js"
	},
	"./react": {
		"source": "./src/client/react.ts",
		"types": "./dist/client/react.d.ts",
		"import": "./dist/client/react.js",
		"default": "./dist/client/react.js"
	},
	"./offline": {
		"source": "./src/client/outbox.ts",
		"types": "./dist/client/outbox.d.ts",
		"import": "./dist/client/outbox.js",
		"default": "./dist/client/outbox.js"
	},
	"./terminal": {
		"source": "./src/client/terminal.ts",
		"types": "./dist/client/terminal.d.ts",
		"import": "./dist/client/terminal.js",
		"default": "./dist/client/terminal.js"
	},
	"./registries": {
		"source": "./src/host/registries.ts",
		"types": "./dist/host/registries.d.ts",
		"import": "./dist/host/registries.js",
		"default": "./dist/host/registries.js"
	},
	"./http/plugins": {
		"source": "./src/http/plugins.ts",
		"types": "./dist/http/plugins.d.ts",
		"import": "./dist/http/plugins.js",
		"default": "./dist/http/plugins.js"
	},
	"./http/webhooks": {
		"source": "./src/http/webhooks.ts",
		"types": "./dist/http/webhooks.d.ts",
		"import": "./dist/http/webhooks.js",
		"default": "./dist/http/webhooks.js"
	}
}
```
