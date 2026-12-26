# Code Mode in separate Workers

The session Worker owns a counter tool. The sandbox Worker runs JavaScript and calls back to that tool through Workers RPC. Its service binding keeps the VM in a separate Worker. The counter lives in memory; this example does not persist it.

Build the toolkit and install Wrangler in your development environment. From this directory, run both Workers locally:

```sh
npx wrangler dev -c session/wrangler.jsonc -c sandbox/wrangler.jsonc
```

Send a script:

```sh
curl -X POST http://localhost:8787 --data 'const value = await tools.count({ add: 2 }); text(value); return value;'
```

The result contains `value: 2` and one text output. Another request to the same running session adds to its counter. A GET request returns HTTP 405. The sandbox has no public route and returns HTTP 404 if reached directly.

For deployment, deploy `sandbox/wrangler.jsonc` first, then `session/wrangler.jsonc`. Change the Worker's name and the binding's `script_name` together. A binding to a class inside the session Worker can share its thread and does not provide the same separation.

The remote class caps VM memory at 32 MiB and interrupt polls at 100,000 by default. Subclass `CodemodeSandboxDurableObject` to change those limits. A client's timeout or cancellation settles its result before a computing remote VM necessarily stops; the remote stops at its next exchange or interrupt limit.

From the repository root, run the local workerd checks after building:

```sh
npm ci --ignore-scripts
npm run build
npm run test:workers
```

The test sends two requests through this cross-Worker binding and asserts counter results `2` and `4`, checks the HTTP 405/404 routes, reopens SQLite Durable Object data after a worker restart, and checks a Photon resize from 20 × 10 to 10 × 5. It needs no Cloudflare account. `npm run verify:packages` runs the same checks against the installed tarballs, including this packaged example.
