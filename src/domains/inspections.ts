/**
 * Inspections domain tools for Liongard MCP Server
 *
 * Inspections cover inspectors (inspection types) and launchpoints
 * (configured inspection instances) in Liongard.
 */

import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getClient, type LiongardCredentials } from "../utils/client.js";
import type { ToolResult } from "../utils/pagination.js";
import { listV1, v1PaginationProperties } from "../utils/v1-pagination.js";

/**
 * Inspection domain tool definitions
 */
export const inspectionTools: Tool[] = [
  {
    name: "liongard_inspections_inspectors",
    description:
      "List available inspectors (inspection types) in Liongard. Pages start at 1. Supplying page alone requests 50 records. Omit page and pageSize to return all records. Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage.",
    inputSchema: {
      type: "object",
      properties: v1PaginationProperties,
    },
  },
  {
    name: "liongard_inspections_launchpoints",
    description:
      "List launchpoints (configured inspection instances) in Liongard. Pages start at 1. Supplying page alone requests 50 records. Omit page and pageSize to return all records. Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage.",
    inputSchema: {
      type: "object",
      properties: v1PaginationProperties,
    },
  },
  {
    name: "liongard_inspections_create_launchpoint",
    description:
      "Create a new launchpoint (configured inspection instance). Requires an inspector ID, environment ID, and a name.",
    inputSchema: {
      type: "object",
      properties: {
        Name: {
          type: "string",
          description: "Name for the launchpoint",
        },
        InspectorID: {
          type: "number",
          description: "The inspector type ID",
        },
        EnvironmentID: {
          type: "number",
          description: "The environment ID to associate with",
        },
        AgentID: {
          type: "number",
          description: "Optional agent ID to run the inspection on",
        },
        Schedule: {
          type: "string",
          description: "Optional schedule expression",
        },
      },
      required: ["Name", "InspectorID", "EnvironmentID"],
    },
  },
  {
    name: "liongard_inspections_run",
    description:
      "Trigger an immediate inspection run for a specific launchpoint. The inspection will execute as soon as possible.",
    inputSchema: {
      type: "object",
      properties: {
        launchpointId: {
          type: "number",
          description: "The launchpoint ID to run",
        },
      },
      required: ["launchpointId"],
    },
  },
];

/**
 * Handle inspection domain tool calls
 */
export async function handleInspectionTool(
  name: string,
  args: Record<string, unknown>,
  credentials?: LiongardCredentials
): Promise<ToolResult> {
  const client = await getClient(credentials);

  switch (name) {
    case "liongard_inspections_inspectors": {
      return listV1(args, (params) => client.inspectors.list(params));
    }

    case "liongard_inspections_launchpoints": {
      return listV1(args, (params) => client.launchpoints.list(params));
    }

    case "liongard_inspections_create_launchpoint": {
      const params = args as {
        Name: string;
        InspectorID: number;
        EnvironmentID: number;
        AgentID?: number;
        Schedule?: string;
      };
      const launchpoint = await client.launchpoints.create(params);
      return {
        content: [
          { type: "text", text: JSON.stringify(launchpoint, null, 2) },
        ],
      };
    }

    case "liongard_inspections_run": {
      const { launchpointId } = args as { launchpointId: number };
      await client.launchpoints.runNow(launchpointId);
      return {
        content: [
          {
            type: "text",
            text: `Inspection run triggered for launchpoint ${launchpointId}.`,
          },
        ],
      };
    }

    default:
      return {
        content: [
          { type: "text", text: `Unknown inspection tool: ${name}` },
        ],
        isError: true,
      };
  }
}
