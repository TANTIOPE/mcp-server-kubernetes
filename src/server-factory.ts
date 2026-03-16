import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import type { KubernetesManager } from "./types.js";
import { serverConfig } from "./config/server-config.js";
import { getResourceHandlers } from "./resources/handlers.js";
import { registerPromptHandlers } from "./prompts/index.js";
import { withTelemetry } from "./middleware/telemetry-middleware.js";

// Tool schemas
import {
  installHelmChart,
  installHelmChartSchema,
  upgradeHelmChart,
  upgradeHelmChartSchema,
  uninstallHelmChart,
  uninstallHelmChartSchema,
} from "./tools/helm-operations.js";
import {
  nodeManagement,
  nodeManagementSchema,
} from "./tools/node-management.js";
import {
  explainResource,
  explainResourceSchema,
  listApiResources,
  listApiResourcesSchema,
} from "./tools/kubectl-operations.js";
import { execInPod, execInPodSchema } from "./tools/exec_in_pod.js";
import { cleanupSchema } from "./config/cleanup-config.js";
import {
  startPortForward,
  PortForwardSchema,
  stopPortForward,
  StopPortForwardSchema,
} from "./tools/port_forward.js";
import { kubectlScale, kubectlScaleSchema } from "./tools/kubectl-scale.js";
import {
  kubectlContext,
  kubectlContextSchema,
} from "./tools/kubectl-context.js";
import { kubectlGet, kubectlGetSchema } from "./tools/kubectl-get.js";
import {
  kubectlDescribe,
  kubectlDescribeSchema,
} from "./tools/kubectl-describe.js";
import { kubectlApply, kubectlApplySchema } from "./tools/kubectl-apply.js";
import { kubectlDelete, kubectlDeleteSchema } from "./tools/kubectl-delete.js";
import { kubectlCreate, kubectlCreateSchema } from "./tools/kubectl-create.js";
import { kubectlLogs, kubectlLogsSchema } from "./tools/kubectl-logs.js";
import {
  kubectlGeneric,
  kubectlGenericSchema,
} from "./tools/kubectl-generic.js";
import { kubectlPatch, kubectlPatchSchema } from "./tools/kubectl-patch.js";
import {
  kubectlRollout,
  kubectlRolloutSchema,
} from "./tools/kubectl-rollout.js";
import { ping, pingSchema } from "./tools/ping.js";

export type ServerFactory = () => Server;

// Tool filtering config — read once at module load
const allowOnlyReadonlyTools = process.env.ALLOW_ONLY_READONLY_TOOLS === "true";
const allowedToolsEnv = process.env.ALLOWED_TOOLS;
const nonDestructiveTools =
  process.env.ALLOW_ONLY_NON_DESTRUCTIVE_TOOLS === "true";

const readonlyTools = [
  kubectlGetSchema,
  kubectlDescribeSchema,
  kubectlLogsSchema,
  kubectlContextSchema,
  explainResourceSchema,
  listApiResourcesSchema,
  pingSchema,
];

export const destructiveTools = [
  kubectlDeleteSchema,
  uninstallHelmChartSchema,
  cleanupSchema,
  kubectlGenericSchema,
  nodeManagementSchema,
];

export const allTools = [
  cleanupSchema,
  kubectlGetSchema,
  kubectlDescribeSchema,
  kubectlApplySchema,
  kubectlDeleteSchema,
  kubectlCreateSchema,
  kubectlLogsSchema,
  kubectlScaleSchema,
  kubectlPatchSchema,
  kubectlRolloutSchema,
  kubectlContextSchema,
  explainResourceSchema,
  installHelmChartSchema,
  upgradeHelmChartSchema,
  uninstallHelmChartSchema,
  nodeManagementSchema,
  PortForwardSchema,
  StopPortForwardSchema,
  execInPodSchema,
  listApiResourcesSchema,
  kubectlGenericSchema,
  pingSchema,
];

function getFilteredTools(): readonly (typeof allTools)[number][] {
  if (allowedToolsEnv) {
    const allowedToolNames = allowedToolsEnv.split(",").map((t) => t.trim());
    return allTools.filter((tool) => allowedToolNames.includes(tool.name));
  }
  if (allowOnlyReadonlyTools) {
    return readonlyTools;
  }
  if (nonDestructiveTools) {
    return allTools.filter(
      (tool) => !destructiveTools.some((dt) => dt.name === tool.name),
    );
  }
  return allTools;
}

/**
 * Register all request handlers on a Server instance.
 * Called once per server instance (once for stdio, once per session for HTTP/SSE).
 */
function registerHandlers(server: Server, k8sManager: KubernetesManager): void {
  // Resource handlers
  const resourceHandlers = getResourceHandlers(k8sManager);
  server.setRequestHandler(
    ListResourcesRequestSchema,
    resourceHandlers.listResources,
  );
  server.setRequestHandler(
    ReadResourceRequestSchema,
    resourceHandlers.readResource,
  );

  // Prompt handlers
  registerPromptHandlers(server, k8sManager);

  // Tool list handler
  const filteredTools = getFilteredTools();
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: filteredTools,
  }));

  // Tool call handler
  server.setRequestHandler(
    CallToolRequestSchema,
    withTelemetry(
      async (request: {
        params: {
          name: string;
          _meta?: Record<string, unknown>;
          arguments?: Record<string, unknown>;
        };
        method: string;
      }) => {
        try {
          const { name, arguments: input = {} } = request.params;

          if (name === "kubectl_context") {
            return await kubectlContext(
              k8sManager,
              input as Parameters<typeof kubectlContext>[1],
            );
          }
          if (name === "kubectl_get") {
            return await kubectlGet(
              k8sManager,
              input as Parameters<typeof kubectlGet>[1],
            );
          }
          if (name === "kubectl_describe") {
            return await kubectlDescribe(
              k8sManager,
              input as Parameters<typeof kubectlDescribe>[1],
            );
          }
          if (name === "kubectl_apply") {
            return await kubectlApply(
              k8sManager,
              input as Parameters<typeof kubectlApply>[1],
            );
          }
          if (name === "kubectl_delete") {
            return await kubectlDelete(
              k8sManager,
              input as Parameters<typeof kubectlDelete>[1],
            );
          }
          if (name === "kubectl_create") {
            return await kubectlCreate(
              k8sManager,
              input as Parameters<typeof kubectlCreate>[1],
            );
          }
          if (name === "kubectl_logs") {
            return await kubectlLogs(
              k8sManager,
              input as Parameters<typeof kubectlLogs>[1],
            );
          }
          if (name === "kubectl_patch") {
            return await kubectlPatch(
              k8sManager,
              input as Parameters<typeof kubectlPatch>[1],
            );
          }
          if (name === "kubectl_rollout") {
            return await kubectlRollout(
              k8sManager,
              input as Parameters<typeof kubectlRollout>[1],
            );
          }
          if (name === "kubectl_generic") {
            return await kubectlGeneric(
              k8sManager,
              input as Parameters<typeof kubectlGeneric>[1],
            );
          }
          if (name === "kubectl_events") {
            return await kubectlGet(k8sManager, {
              resourceType: "events",
              namespace: (input as { namespace?: string }).namespace,
              fieldSelector: (input as { fieldSelector?: string })
                .fieldSelector,
              labelSelector: (input as { labelSelector?: string })
                .labelSelector,
              sortBy: (input as { sortBy?: string }).sortBy,
              output: (input as { output?: string }).output,
              context: (input as { context?: string }).context,
            });
          }

          switch (name) {
            case "cleanup": {
              await k8sManager.cleanup();
              return {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({ success: true }, null, 2),
                  },
                ],
              };
            }
            case "explain_resource": {
              return await explainResource(
                input as {
                  context?: string;
                  resource: string;
                  apiVersion?: string;
                  recursive?: boolean;
                  output?: "plaintext" | "plaintext-openapiv2";
                },
              );
            }
            case "install_helm_chart": {
              return await installHelmChart(
                input as {
                  name: string;
                  chart: string;
                  repo: string;
                  namespace: string;
                  values?: Record<string, unknown>;
                  context?: string;
                },
              );
            }
            case "uninstall_helm_chart": {
              return await uninstallHelmChart(
                input as { name: string; namespace: string; context?: string },
              );
            }
            case "upgrade_helm_chart": {
              return await upgradeHelmChart(
                input as {
                  name: string;
                  chart: string;
                  repo: string;
                  namespace: string;
                  values?: Record<string, unknown>;
                  context?: string;
                },
              );
            }
            case "node_management": {
              return await nodeManagement(
                input as {
                  operation: "cordon" | "drain" | "uncordon";
                  nodeName?: string;
                  force?: boolean;
                  gracePeriod?: number;
                  deleteLocalData?: boolean;
                  ignoreDaemonsets?: boolean;
                  timeout?: string;
                  dryRun?: boolean;
                  confirmDrain?: boolean;
                },
              );
            }
            case "list_api_resources": {
              return await listApiResources(
                input as {
                  apiGroup?: string;
                  namespaced?: boolean;
                  verbs?: string[];
                  output?: "wide" | "name" | "no-headers";
                  context?: string;
                },
              );
            }
            case "port_forward": {
              return await startPortForward(
                k8sManager,
                input as {
                  resourceType: string;
                  resourceName: string;
                  localPort: number;
                  targetPort: number;
                  context?: string;
                },
              );
            }
            case "stop_port_forward": {
              return await stopPortForward(k8sManager, input as { id: string });
            }
            case "kubectl_scale": {
              return await kubectlScale(
                k8sManager,
                input as {
                  name: string;
                  namespace?: string;
                  replicas: number;
                  resourceType?: string;
                  context?: string;
                },
              );
            }
            case "ping": {
              return await ping();
            }
            case "exec_in_pod": {
              return await execInPod(
                k8sManager,
                input as {
                  name: string;
                  namespace?: string;
                  command: string[];
                  container?: string;
                  timeout?: number;
                  context?: string;
                },
              );
            }
            default:
              throw new McpError(
                ErrorCode.InvalidRequest,
                `Unknown tool: ${name}`,
              );
          }
        } catch (error: unknown) {
          if (error instanceof McpError) throw error;
          throw new McpError(
            ErrorCode.InternalError,
            `Tool execution failed: ${error}`,
          );
        }
      },
    ),
  );
}

/**
 * Create a single Server instance (for stdio transport).
 */
export function createServer(k8sManager: KubernetesManager): Server {
  const server = new Server(
    { name: serverConfig.name, version: serverConfig.version },
    {
      ...serverConfig,
      capabilities: { prompts: {}, ...serverConfig.capabilities },
    },
  );
  registerHandlers(server, k8sManager);
  return server;
}

/**
 * Create a factory that produces a new Server per call.
 * Required for HTTP/SSE transport: Protocol.connect() supports a single
 * transport, so concurrent sessions each need their own Server instance.
 *
 * KubernetesManager is shared across all instances (stateless kubectl wrapper).
 */
export function createServerFactory(
  k8sManager: KubernetesManager,
): ServerFactory {
  return () => {
    const server = new Server(
      { name: serverConfig.name, version: serverConfig.version },
      {
        ...serverConfig,
        capabilities: { prompts: {}, ...serverConfig.capabilities },
      },
    );
    registerHandlers(server, k8sManager);
    return server;
  };
}
