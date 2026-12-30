/**
 * Agents domain tools for Liongard MCP Server
 *
 * Agents are the software components installed on-premise that
 * facilitate inspections and data collection in Liongard.
 */

import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getClient, type LiongardCredentials } from "../utils/client.js";
import { listResult, v2PaginationProperties, pageParams, type ToolResult } from "../utils/pagination.js";

/**
 * Agent domain tool definitions
 */
export const agentTools: Tool[] = [
  {
    name: "liongard_agents_list",
    description:
      "List agents in Liongard with pagination. Agents are installed on-premise to facilitate inspections and data collection. Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage.",
    inputSchema: {
      type: "object",
      properties: {
        ...v2PaginationProperties(),
      },
    },
  },
  {
    name: "liongard_agents_delete",
    description:
      "⚠ DESTRUCTIVE — IRREVERSIBLE. Permanently deletes an agent from Liongard and removes " +
      "all associated monitoring data and configurations. This action cannot be undone. " +
      "Confirm with the user before invoking.",
    annotations: {
      title: "Delete agent (irreversible)",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "number",
          description: "The unique agent ID to delete",
        },
      },
      required: ["id"],
    },
  },
];

/**
 * Handle agent domain tool calls
 */
export async function handleAgentTool(
  name: string,
  args: Record<string, unknown>,
  credentials?: LiongardCredentials
): Promise<ToolResult> {
  const client = await getClient(credentials);

  switch (name) {
    case "liongard_agents_list": {
      const params = args as { page?: number; pageSize?: number };
      const pagination = pageParams(params);
      const response = await client.agents.list(pagination);
      return listResult(response, args, pagination);
    }

    case "liongard_agents_delete": {
      const { id } = args as { id: number };
      await client.agents.delete(id);
      return {
        content: [
          { type: "text", text: `Successfully deleted agent ${id}.` },
        ],
      };
    }

    default:
      return {
        content: [{ type: "text", text: `Unknown agent tool: ${name}` }],
        isError: true,
      };
  }
}
