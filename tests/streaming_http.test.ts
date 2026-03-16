import { expect, test, describe, beforeAll, afterAll } from "vitest";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { startStreamableHTTPServer } from "../src/utils/streamable-http.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import http from "http";
import { pingSchema } from "../src/tools/ping.js";
import { findAvailablePort } from "./port-helper.js";
import type { ServerFactory } from "../src/server-factory.js";

describe("Streamable HTTP Server", () => {
  let httpServer: http.Server;
  let port: number;
  let url: string;

  beforeAll(async () => {
    port = await findAvailablePort(3001);
    url = `http://localhost:${port}/mcp`;

    // Create a server factory (new per-session pattern)
    const createServer: ServerFactory = () => {
      const server = new Server(
        { name: "test-stream-server", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler(ListToolsRequestSchema, async () => {
        return { tools: [pingSchema] };
      });
      return server;
    };

    process.env.PORT = port.toString();
    httpServer = startStreamableHTTPServer(createServer);
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      httpServer.close((err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  });

  test("should respond to readiness check", async () => {
    const readyUrl = `http://localhost:${port}/ready`;
    const response = await fetch(readyUrl, {
      method: "GET",
      headers: { accept: "application/json" },
    });

    expect(response.status).toBe(200);
    const responseJson = await response.json();
    expect(responseJson.status).toBe("ready");
  });

  test("should reject non-initialize requests without session", async () => {
    const listToolsRequest = {
      jsonrpc: "2.0" as const,
      method: "tools/list" as const,
      params: {},
      id: 2,
    };
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(listToolsRequest),
    });
    // Without a session, non-initialize requests should be rejected
    expect(response.status).toBe(400);
  });

  test("should handle a full MCP session lifecycle", async () => {
    // Step 1: Send initialize request to create a session
    const initRequest = {
      jsonrpc: "2.0" as const,
      method: "initialize" as const,
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      },
      id: 1,
    };

    const initResponse = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(initRequest),
    });
    expect(initResponse.status).toBe(200);

    // Extract session ID from response header
    const sessionId = initResponse.headers.get("mcp-session-id");
    expect(sessionId).toBeDefined();

    // Parse the initialize response
    const initResponseText = await initResponse.text();
    const initDataLine = initResponseText
      .split("\n")
      .find((line) => line.startsWith("data:"));
    expect(initDataLine).toBeDefined();

    // Step 2: Send tools/list using the session
    const listToolsRequest = {
      jsonrpc: "2.0" as const,
      method: "tools/list" as const,
      params: {},
      id: 2,
    };

    const toolsResponse = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-session-id": sessionId!,
      },
      body: JSON.stringify(listToolsRequest),
    });
    expect(toolsResponse.status).toBe(200);

    const toolsResponseText = await toolsResponse.text();
    const toolsDataLine = toolsResponseText
      .split("\n")
      .find((line) => line.startsWith("data:"));
    expect(toolsDataLine).toBeDefined();

    const toolsResponseJson = JSON.parse(toolsDataLine!.replace(/^data: /, ""));
    expect(toolsResponseJson.jsonrpc).toBe("2.0");
    expect(toolsResponseJson.result).toBeDefined();
    expect(Array.isArray(toolsResponseJson.result.tools)).toBe(true);
    expect(toolsResponseJson.result.tools[0].name).toBe("ping");
  });
});
