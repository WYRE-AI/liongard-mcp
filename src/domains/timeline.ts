/**
 * Timeline domain tools for Liongard MCP Server
 *
 * Timeline provides a chronological view of inspection events,
 * changes, and activities across the Liongard platform.
 */

import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getClient, type LiongardCredentials } from "../utils/client.js";
import type { ToolResult } from "../utils/pagination.js";
import { listV1, v1PaginationProperties } from "../utils/v1-pagination.js";

/**
 * Timeline domain tool definitions
 */
export const timelineTools: Tool[] = [
  {
    name: "liongard_timeline_list",
    description:
      "List timeline entries in Liongard via GET /api/v1/timeline. Returns a plain array of inspection events and configuration changes. Pages start at 1 and the client requests 50 entries by default. The endpoint may ignore pagination. Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage.",
    inputSchema: {
      type: "object",
      properties: {
        ...v1PaginationProperties,
        pageSize: {
          type: "number",
          description: "Items per page requested by the client (default: 50).",
        },
      },
    },
  },
];

/**
 * Handle timeline domain tool calls
 */
export async function handleTimelineTool(
  name: string,
  args: Record<string, unknown>,
  credentials?: LiongardCredentials
): Promise<ToolResult> {
  const client = await getClient(credentials);

  switch (name) {
    case "liongard_timeline_list": {
      try {
        return await listV1(args, (params) => client.timeline.list(params), 50);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error listing timeline entries: ${message}` }],
          isError: true,
        };
      }
    }

    default:
      return {
        content: [
          { type: "text", text: `Unknown timeline tool: ${name}` },
        ],
        isError: true,
      };
  }
}
