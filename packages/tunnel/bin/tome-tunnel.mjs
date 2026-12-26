#!/usr/bin/env node
import { relayCommand } from "../dist/cli.js";

relayCommand(process.argv.slice(2)).catch((error) => {
	console.error(error instanceof Error ? error.message : "Tunnel command failed.");
	process.exitCode = 1;
});
