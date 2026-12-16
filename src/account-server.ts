#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerConfiguredAccountTools } from "./account/tools.js";

// Standalone entry point for installations without the QuickBooks OAuth client.
const server = new McpServer({ name: "Account reconciliation", version: "1.0.0" });
registerConfiguredAccountTools(server, "standalone");
await server.connect(new StdioServerTransport());
