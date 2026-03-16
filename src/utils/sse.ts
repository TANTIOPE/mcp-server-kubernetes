import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import express from "express";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { createAuthMiddleware, isAuthEnabled } from "./auth.js";
import type { ServerFactory } from "../server-factory.js";

/**
 * Start an SSE server with per-connection Server instances.
 *
 * Each SSE connection gets its own Server + Transport pair, avoiding the
 * single-transport limitation of Protocol.connect() and preventing the
 * unbounded transport array leak from the original implementation.
 *
 * Pattern adapted from datadog-mcp-server.
 */
export function startSSEServer(createServer: ServerFactory): void {
  const app = express();

  const authMiddleware = createAuthMiddleware();

  // Session map: sessionId → { server, transport }
  const sessions = new Map<
    string,
    { server: Server; transport: SSEServerTransport }
  >();

  app.get("/sse", authMiddleware, async (req, res) => {
    const transport = new SSEServerTransport("/messages", res);
    const server = createServer();

    sessions.set(transport.sessionId, { server, transport });
    console.log(
      `[MCP] SSE session created: ${transport.sessionId} (active: ${sessions.size})`,
    );

    res.on("close", () => {
      console.log(
        `[MCP] SSE session closed: ${transport.sessionId} (active: ${sessions.size - 1})`,
      );
      sessions.delete(transport.sessionId);
      transport.close();
      server.close();
    });

    await server.connect(transport);
  });

  app.post("/messages", authMiddleware, (req, res) => {
    const sessionId = req.query.sessionId as string;
    const session = sessions.get(sessionId);

    if (session) {
      session.transport.handlePostMessage(req, res);
    } else {
      res
        .status(404)
        .send("Not found. Must pass valid sessionId as query param.");
    }
  });

  app.get("/health", async (_req: express.Request, res: express.Response) => {
    res.json({ status: "ok" });
  });

  app.get("/ready", async (_req: express.Request, res: express.Response) => {
    try {
      res.json({
        status: "ready",
        activeSessions: sessions.size,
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
  app.listen(port, host, () => {
    console.log(
      `mcp-kubernetes-server is listening on port ${port}\nUse the following url to connect to the server:\nhttp://${host}:${port}/sse`,
    );
    if (isAuthEnabled()) {
      console.log(
        "Authentication enabled: X-MCP-AUTH header required for all MCP requests",
      );
    }
  });
}
