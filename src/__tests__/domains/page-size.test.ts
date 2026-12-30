import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMcpServer } from "../../mcp-server.js";
import { handleAgentTool } from "../../domains/agents.js";
import { handleDetectionTool } from "../../domains/detections.js";
import { handleEnvironmentTool } from "../../domains/environments.js";
import { handleInspectionTool } from "../../domains/inspections.js";
import { handleInventoryTool } from "../../domains/inventory.js";
import { handleMetricTool } from "../../domains/metrics.js";
import { handleSystemTool } from "../../domains/systems.js";
import { handleTimelineTool } from "../../domains/timeline.js";

const credentials = { instance: "example", apiKey: "test" };
const handlers = {
  liongard_agents_list: handleAgentTool,
  liongard_detections_list: handleDetectionTool,
  liongard_environments_list: handleEnvironmentTool,
  liongard_inspections_inspectors: handleInspectionTool,
  liongard_inspections_launchpoints: handleInspectionTool,
  liongard_inventory_devices: handleInventoryTool,
  liongard_inventory_identities: handleInventoryTool,
  liongard_metrics_evaluate: handleMetricTool,
  liongard_metrics_evaluate_systems: handleMetricTool,
  liongard_systems_list: handleSystemTool,
  liongard_timeline_list: handleTimelineTool,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("covers every registered tool exposing pageSize and documents the limit", async () => {
  const server = createMcpServer(credentials);
  const client = new Client({ name: "pagination-test", version: "1" });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(remote);
    await client.connect(local);
    const { tools } = await client.listTools();
    const paginated = tools.filter(tool => tool.inputSchema.properties?.pageSize);
    expect(paginated.map(tool => tool.name).sort()).toEqual(Object.keys(handlers).sort());
    const rule = /pageSize must be a positive integer\. The tool accepts positive integers above 2000 and requests 2000 items instead\./;
    for (const tool of paginated) {
      const schema = tool.inputSchema.properties?.pageSize;
      expect(tool.description).toMatch(rule);
      expect(schema).toMatchObject({ type: "integer", minimum: 1, description: expect.stringMatching(rule) });
      expect(schema).not.toHaveProperty("maximum");
    }
  } finally {
    await client.close();
    await server.close();
  }
});

describe.each(Object.entries(handlers))("%s pageSize", (name, handle) => {
  const required = name.startsWith("liongard_inventory") ? { environment: 1 } : {};

  it.each([0, -1, 1.5, 2000.5, "2", null, NaN, Infinity, -Infinity, true, {}, [2]])(
    "rejects %j before a request",
    async (pageSize) => {
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      const result = await handle(name, { ...required, pageSize }, credentials);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(/pageSize must be a positive integer/);
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([[1, 1], [2000, 2000], [2001, 2000], [Number.MAX_VALUE, 2000]])(
    "uses %s as %s on the wire and in metadata",
    async (pageSize, expected) => {
      const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
        Response.json({
          Data: [],
          Pagination: {
            TotalRows: expected + 1,
            // Also exercise an upstream size that conflicts with the clamped request.
            ...(pageSize === 2001 ? { PageSize: pageSize } : {}),
          },
        })
      );
      vi.stubGlobal("fetch", fetch);
      const result = await handle(name, { ...required, pageSize, includePaginationMetadata: true }, credentials);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0];
      if (init.body) {
        expect(JSON.parse(String(init.body)).Pagination.PageSize).toBe(expected);
      } else {
        expect(new URL(url).searchParams.get("pageSize")).toBe(String(expected));
      }
      const metadata = { pageSize: expected, hasMore: true, nextPage: 2 };
      expect(result._meta?.pagination).toMatchObject(metadata);
      expect(JSON.parse(result.content[0].text)).toMatchObject(metadata);
    }
  );
});

it("keeps all returned rows for Timeline and counts unpaginated systems without a cap", async () => {
  const rows = Array.from({ length: 2001 }, (_, ID) => ({ ID }));
  vi.stubGlobal("fetch", async () => Response.json(rows));
  const args = { includePaginationMetadata: true };
  const timeline = await handleTimelineTool("liongard_timeline_list", { ...args, pageSize: 3000 }, credentials);
  expect(JSON.parse(timeline.content[0].text)).toMatchObject({ items: rows, pageSize: 2000 });

  const systems = await handleSystemTool("liongard_systems_list", args, credentials);
  expect(JSON.parse(systems.content[0].text)).toMatchObject({ items: rows, pageSize: 2001, total: 2001 });
});

it.each([{}, { pageSize: undefined }])("sends PageSize 25 over HTTP and reports it in detections metadata with %j", async (args) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ Data: [] }));
  vi.stubGlobal("fetch", fetch);
  const result = await handleDetectionTool("liongard_detections_list", args, credentials);
  expect(JSON.parse(String(fetch.mock.calls[0][1].body)).Pagination.PageSize).toBe(25);
  expect(result._meta?.pagination.pageSize).toBe(25);
});

it("preserves upstream fields while reporting the capped size separately", async () => {
  const response = { Data: [], Pagination: { PageSize: 3000 } };
  vi.stubGlobal("fetch", async () => Response.json(response));
  const result = await handleAgentTool("liongard_agents_list", { pageSize: 3000 }, credentials);
  expect(JSON.parse(result.content[0].text)).toEqual(response);
  expect(JSON.parse(result.content[1].text).pagination.pageSize).toBe(2000);
  expect(result._meta?.pagination.pageSize).toBe(2000);
});
