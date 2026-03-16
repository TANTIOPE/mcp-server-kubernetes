import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import http from "http";
import { createAuthMiddleware, isAuthEnabled } from "./auth.js";
import type { ServerFactory } from "../server-factory.js";

/**
 * Start a Streamable HTTP server with per-session Server instances.
 *
 * Each new MCP session (identified by an `initialize` request) gets its own
 * Server + Transport pair, avoiding the single-transport limitation of
 * Protocol.connect(). Subsequent requests reuse the session via the
 * `mcp-session-id` header.
 *
 * Pattern adapted from datadog-mcp-server.
 */
export function startStreamableHTTPServer(
  createServer: ServerFactory,
): http.Server {
  const app = express();
  app.use(express.json());

  const authMiddleware = createAuthMiddleware();

  // Session map: sessionId → transport (server is connected via transport.onclose lifecycle)
  const sessions: Record<string, StreamableHTTPServerTransport> = {};

  const enableDnsRebindingProtection =
    process.env.DNS_REBINDING_PROTECTION === "true";
  const allowedHosts = process.env.DNS_REBINDING_ALLOWED_HOST
    ? [process.env.DNS_REBINDING_ALLOWED_HOST]
    : ["127.0.0.1"];

  app.post(
    "/mcp",
    authMiddleware,
    async (req: express.Request, res: express.Response) => {
      const sessionId = req.headers["mcp-session-id"] as string | undefined;

      try {
        let transport: StreamableHTTPServerTransport;

        if (sessionId && sessions[sessionId]) {
          // Reuse existing session
          transport = sessions[sessionId];
        } else if (!sessionId && isInitializeRequest(req.body)) {
          // New session — create dedicated server + transport pair
          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
              sessions[id] = transport;
              console.log(`[MCP] Session initialized: ${id}`);
            },
            enableDnsRebindingProtection,
            allowedHosts,
          });

          transport.onclose = () => {
            if (transport.sessionId) {
              delete sessions[transport.sessionId];
              console.log(`[MCP] Session closed: ${transport.sessionId}`);
            }
          };

          const server = createServer();
          await server.connect(transport);
        } else {
          res.status(400).json({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: "Invalid session. Send an initialize request first.",
            },
            id: null,
          });
          return;
        }

        await transport.handleRequest(req, res, req.body);
      } catch (error) {
        console.error("Error handling MCP request:", error);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          });
        }
      }
    },
  );

  // GET /mcp — SSE notifications for existing sessions
  app.get(
    "/mcp",
    authMiddleware,
    async (req: express.Request, res: express.Response) => {
      const sessionId = req.headers["mcp-session-id"] as string;
      const transport = sessions[sessionId];
      if (transport) {
        await transport.handleRequest(req, res);
      } else {
        res.status(400).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Invalid session." },
          id: null,
        });
      }
    },
  );

  // DELETE /mcp — session termination
  app.delete(
    "/mcp",
    authMiddleware,
    async (req: express.Request, res: express.Response) => {
      const sessionId = req.headers["mcp-session-id"] as string;
      const transport = sessions[sessionId];
      if (transport) {
        await transport.handleRequest(req, res);
      } else {
        res.status(400).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Invalid session." },
          id: null,
        });
      }
    },
  );

  app.get("/health", async (_req: express.Request, res: express.Response) => {
    res.json({ status: "ok" });
  });

  app.get("/ready", async (_req: express.Request, res: express.Response) => {
    try {
      res.json({
        status: "ready",
        activeSessions: Object.keys(sessions).length,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error("Readiness check failed:", error);
      res.status(503).json({
        status: "not ready",
        reason: "Server initialization incomplete",
        timestamp: new Date().toISOString(),
      });
    }
  });

  let port = 3000;
  try {
    port = parseInt(process.env.PORT || "3000", 10);
  } catch {
    console.error(
      "Invalid PORT environment variable, using default port 3000.",
    );
  }

  const host = process.env.HOST || "localhost";
  const httpServer = app.listen(port, host, () => {
    console.log(
      `mcp-kubernetes-server is listening on port ${port}\nUse the following url to connect to the server:\nhttp://${host}:${port}/mcp`,
    );
    if (isAuthEnabled()) {
      console.log(
        "Authentication enabled: X-MCP-AUTH header required for all MCP requests",
      );
    }
  });
  return httpServer;
}
