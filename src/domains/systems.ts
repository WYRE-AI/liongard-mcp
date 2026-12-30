/**
 * Systems domain tools for Liongard MCP Server
 *
 * Systems represent the infrastructure components discovered
 * and tracked by Liongard inspections.
 */

import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getClient, type LiongardCredentials } from "../utils/client.js";
import type { ToolResult } from "../utils/pagination.js";
import { listV1, v1PaginationProperties } from "../utils/v1-pagination.js";

/**
 * System domain tool definitions
 */
export const systemTools: Tool[] = [
  {
    name: "liongard_systems_list",
    description:
      "List systems in Liongard. Pages start at 1. Supplying page alone requests 50 records. Omit page and pageSize to return all records. Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage.",
    inputSchema: {
      type: "object",
      properties: v1PaginationProperties,
    },
  },
  {
    name: "liongard_systems_get",
    description:
      "Get detailed information about a specific system by its ID. Returns full system profile.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "number",
          description: "The unique system ID",
        },
      },
      required: ["id"],
    },
  },
];

/**
 * Handle system domain tool calls
 */
export async function handleSystemTool(
  name: string,
  args: Record<string, unknown>,
  credentials?: LiongardCredentials
): Promise<ToolResult> {
  const client = await getClient(credentials);

  switch (name) {
    case "liongard_systems_list": {
      return listV1(args, (params) => client.systems.list(params));
    }

    case "liongard_systems_get": {
      const { id } = args as { id: number };
      const system = await client.systems.get(id);
      return {
        content: [{ type: "text", text: JSON.stringify(system, null, 2) }],
      };
    }

    default:
      return {
        content: [{ type: "text", text: `Unknown system tool: ${name}` }],
        isError: true,
      };
  }
}
