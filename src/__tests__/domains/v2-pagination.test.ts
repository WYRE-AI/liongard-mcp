import { afterEach, describe, expect, it, vi } from "vitest";
import { handleAgentTool } from "../../domains/agents.js";
import { handleDetectionTool } from "../../domains/detections.js";
import { handleEnvironmentTool } from "../../domains/environments.js";
import { handleInventoryTool } from "../../domains/inventory.js";
import { handleMetricTool } from "../../domains/metrics.js";

const credentials = { instance: "example", apiKey: "test" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  ["liongard_agents_list", handleAgentTool, 50],
  ["liongard_detections_list", handleDetectionTool, 25],
  ["liongard_environments_list", handleEnvironmentTool, 50],
  ["liongard_inventory_devices", handleInventoryTool, 50],
  ["liongard_inventory_identities", handleInventoryTool, 50],
  ["liongard_metrics_evaluate", handleMetricTool, 50],
  ["liongard_metrics_evaluate_systems", handleMetricTool, 50],
] as const)("%s", (name, handle, defaultSize) => {
  const required = name.startsWith("liongard_inventory") ? { environment: 1 } : {};
  it.each([
    [{ page: 2 }, 2, defaultSize],
    [{ page: 3, pageSize: 7 }, 3, 7],
    [{ pageSize: 9 }, 1, 9],
    [{}, 1, defaultSize],
  ] as const)("uses one-based v2 pagination for %j", async (args, page, pageSize) => {
    const items = [{ ID: 1 }];
    const total = page * pageSize;
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ Data: items, Pagination: { TotalRows: total } })
    );
    vi.stubGlobal("fetch", fetch);
    const result = await handle(name, { ...required, ...args, includePaginationMetadata: true }, credentials);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(new URL(url).pathname).toMatch(/^\/api\/v2\//);
    if (name === "liongard_environments_list") {
      const expected = {
        ...("page" in args ? { page: String(page) } : {}),
        pageSize: String(pageSize),
      };
      expect(Object.fromEntries(new URL(url).searchParams)).toEqual(expected);
    } else {
      const body = JSON.parse(String(init.body));
      expect(body.Pagination).toEqual({ Page: page, PageSize: pageSize });
      expect(body).not.toHaveProperty("includePaginationMetadata");
    }
    expect(result.content).toHaveLength(1);
    expect(JSON.parse(result.content[0].text)).toEqual({
      items, page, pageSize, total, hasMore: false, nextPage: null,
    });
  });

  it("retains legacy JSON and exposes only metadata alongside it", async () => {
    const body = {
      Data: [{ ID: 1 }],
      Pagination: { PageSize: 8, CurrentPage: 2, TotalRows: 20, HasMoreRows: false },
    };
    vi.stubGlobal("fetch", async () => Response.json(body));
    const result = await handle(name, { ...required, page: 2 }, credentials);
    expect(JSON.parse(result.content[0].text)).toEqual(body);
    const metadata = { pagination: { page: 2, pageSize: 8, total: 20, hasMore: false, nextPage: null } };
    expect(JSON.parse(result.content[1].text)).toEqual(metadata);
    expect(result._meta).toEqual(metadata);
  });
});

it.each([
  [{ data: [], meta: { total: 101 } }, { total: 101, hasMore: true, nextPage: 3 }],
  [{ items: [], pagination: { totalRows: 0 } }, { total: 0, hasMore: false, nextPage: null }],
  [{ Data: [], Pagination: { TotalPages: 3 } }, { hasMore: true, nextPage: 3 }],
  [{ Data: [], Pagination: { HasMoreRows: true } }, { hasMore: true, nextPage: 3 }],
  [[{ ID: 1 }], { hasMore: false, nextPage: null }],
])("reads continuation from %j", async (body, expected) => {
  vi.stubGlobal("fetch", async () => Response.json(body));
  const result = await handleAgentTool("liongard_agents_list", { page: 2 }, credentials);
  expect(result._meta?.pagination).toEqual({ page: 2, pageSize: 50, ...expected });
});
