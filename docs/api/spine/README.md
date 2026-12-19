# `@tome/spine` API

[All packages](../README.md)

Version: `0.0.1`. [Package manifest](../../../packages/spine/package.json).

Reusable plugin host, client, event delivery, permissions and worker coordination.

## Entrypoints

| Import | Named exports | Reference |
| --- | --- | --- |
| `@tome/spine` | 5 | [Reference](index.md) |
| `@tome/spine/client` | 4 | [Reference](client.md) |
| `@tome/spine/host` | 6 | [Reference](host.md) |
| `@tome/spine/package.json` | Package metadata | [Reference](package.json.md) |
| `@tome/spine/permissions` | 8 | [Reference](permissions.md) |
| `@tome/spine/plugins` | 8 | [Reference](plugins.md) |
| `@tome/spine/protocol` | 5 | [Reference](protocol.md) |
| `@tome/spine/sync` | 2 | [Reference](sync.md) |
| `@tome/spine/testing` | 1 | [Reference](testing.md) |
| `@tome/spine/workers` | 4 | [Reference](workers.md) |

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
	"./package.json": "./package.json",
	"./plugins": {
		"source": "./src/plugins.ts",
		"types": "./dist/plugins.d.ts",
		"import": "./dist/plugins.js",
		"default": "./dist/plugins.js"
	},
	"./host": {
		"source": "./src/host.ts",
		"types": "./dist/host.d.ts",
		"import": "./dist/host.js",
		"default": "./dist/host.js"
	},
	"./protocol": {
		"source": "./src/protocol.ts",
		"types": "./dist/protocol.d.ts",
		"import": "./dist/protocol.js",
		"default": "./dist/protocol.js"
	},
	"./client": {
		"source": "./src/client.ts",
		"types": "./dist/client.d.ts",
		"import": "./dist/client.js",
		"default": "./dist/client.js"
	},
	"./sync": {
		"source": "./src/sync.ts",
		"types": "./dist/sync.d.ts",
		"import": "./dist/sync.js",
		"default": "./dist/sync.js"
	},
	"./permissions": {
		"source": "./src/permissions.ts",
		"types": "./dist/permissions.d.ts",
		"import": "./dist/permissions.js",
		"default": "./dist/permissions.js"
	},
	"./workers": {
		"source": "./src/workers.ts",
		"types": "./dist/workers.d.ts",
		"import": "./dist/workers.js",
		"default": "./dist/workers.js"
	},
	"./testing": {
		"source": "./src/testing.ts",
		"types": "./dist/testing.d.ts",
		"import": "./dist/testing.js",
		"default": "./dist/testing.js"
	}
}
```
