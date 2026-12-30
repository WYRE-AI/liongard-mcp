/**
 * Metrics domain tools for Liongard MCP Server
 *
 * Metrics provide quantitative measurements and evaluations
 * across environments and systems in Liongard.
 */

import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getClient, type LiongardCredentials } from "../utils/client.js";
import { listResult, v2PaginationProperties, type ToolResult } from "../utils/pagination.js";

/**
 * Metric domain tool definitions
 */
export const metricTools: Tool[] = [
  {
    name: "liongard_metrics_list",
    description:
      "List all available metrics in Liongard. Returns metric definitions including name, type, and status.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "liongard_metrics_evaluate",
    description:
      "Evaluate metrics across all systems. Optionally filter by specific metric IDs and environment IDs. Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage.",
    inputSchema: {
      type: "object",
      properties: {
        MetricIDs: {
          type: "array",
          items: { type: "number" },
          description: "Optional array of metric IDs to evaluate",
        },
        EnvironmentIDs: {
          type: "array",
          items: { type: "number" },
          description: "Optional array of environment IDs to filter by",
        },
        ...v2PaginationProperties(),
      },
    },
  },
  {
    name: "liongard_metrics_evaluate_systems",
    description:
      "Evaluate metrics grouped per system. Optionally filter by specific metric IDs and environment IDs. Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage.",
    inputSchema: {
      type: "object",
      properties: {
        MetricIDs: {
          type: "array",
          items: { type: "number" },
          description: "Optional array of metric IDs to evaluate",
        },
        EnvironmentIDs: {
          type: "array",
          items: { type: "number" },
          description: "Optional array of environment IDs to filter by",
        },
        ...v2PaginationProperties(),
      },
    },
  },
];

/**
 * Handle metric domain tool calls
 */
export async function handleMetricTool(
  name: string,
  args: Record<string, unknown>,
  credentials?: LiongardCredentials
): Promise<ToolResult> {
  const client = await getClient(credentials);

  switch (name) {
    case "liongard_metrics_list": {
      const metrics = await client.metrics.list();
      return {
        content: [{ type: "text", text: JSON.stringify(metrics, null, 2) }],
      };
    }

    case "liongard_metrics_evaluate": {
      const params = args as {
        MetricIDs?: number[];
        EnvironmentIDs?: number[];
        page?: number;
        pageSize?: number;
      };
      const pagination = { page: params.page ?? 1, pageSize: params.pageSize ?? 50 };
      const response = await client.metrics.evaluate({
        MetricIDs: params.MetricIDs,
        EnvironmentIDs: params.EnvironmentIDs,
        Pagination: {
          Page: pagination.page,
          PageSize: pagination.pageSize,
        },
      });
      return listResult(response, args, pagination);
    }

    case "liongard_metrics_evaluate_systems": {
      const params = args as {
        MetricIDs?: number[];
        EnvironmentIDs?: number[];
        page?: number;
        pageSize?: number;
      };
      const pagination = { page: params.page ?? 1, pageSize: params.pageSize ?? 50 };
      const response = await client.metrics.evaluateSystems({
        MetricIDs: params.MetricIDs,
        EnvironmentIDs: params.EnvironmentIDs,
        Pagination: {
          Page: pagination.page,
          PageSize: pagination.pageSize,
        },
      });
      return listResult(response, args, pagination);
    }

    default:
      return {
        content: [{ type: "text", text: `Unknown metric tool: ${name}` }],
        isError: true,
      };
  }
}
