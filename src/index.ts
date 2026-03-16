#!/usr/bin/env node

// Initialize OpenTelemetry before any other imports
// This must be done first to ensure proper instrumentation
import {
  initializeTelemetry,
  getTelemetryConfigSummary,
} from "./config/telemetry-config.js";
const telemetrySdk = initializeTelemetry();

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { KubernetesManager } from "./types.js";
import { serverConfig } from "./config/server-config.js";
import {
  createServer,
  createServerFactory,
  allTools,
  destructiveTools,
} from "./server-factory.js";
import { startSSEServer } from "./utils/sse.js";
import { startStreamableHTTPServer } from "./utils/streamable-http.js";

// Re-export for test compatibility
export { allTools, destructiveTools };

// Shared KubernetesManager — stateless kubectl wrapper, safe to share across sessions
const k8sManager = new KubernetesManager();

// Start the server with the appropriate transport
if (process.env.ENABLE_UNSAFE_SSE_TRANSPORT) {
  startSSEServer(createServerFactory(k8sManager));
  console.log(`SSE server started`);
} else if (process.env.ENABLE_UNSAFE_STREAMABLE_HTTP_TRANSPORT) {
  startStreamableHTTPServer(createServerFactory(k8sManager));
  console.log(`Streamable HTTP server started`);
} else {
  // Stdio: single server instance, single transport
  const server = createServer(k8sManager);
  const transport = new StdioServerTransport();

  console.error(
    `Starting Kubernetes MCP server v${serverConfig.version}, handling commands...`,
  );
  console.error(getTelemetryConfigSummary());

  server.connect(transport);

  ["SIGINT", "SIGTERM"].forEach((signal) => {
    process.on(signal, async () => {
      console.log(`Received ${signal}, shutting down...`);
      await server.close();
      process.exit(0);
    });
  });
}
