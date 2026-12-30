import { afterEach, describe, expect, it, vi } from "vitest";
import { handleInspectionTool, inspectionTools } from "../../domains/inspections.js";
import { handleSystemTool, systemTools } from "../../domains/systems.js";
import { handleTimelineTool, timelineTools } from "../../domains/timeline.js";

// Exercise the locked client's query serialization without making network calls.
const credentials = { instance: "example", apiKey: "test" };
function mockResponse(body: unknown) {
  const fetch = vi.fn(async (_url: string) => Response.json(body));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  ["liongard_inspections_launchpoints", handleInspectionTool, "launchpoints"],
  ["liongard_inspections_inspectors", handleInspectionTool, "inspectors"],
  ["liongard_systems_list", handleSystemTool, "systems"],
  ["liongard_timeline_list", handleTimelineTool, "timeline"],
] as const)("%s", (name, handle, path) => {
  it("advertises integer pages starting at one", () => {
    const tool = [...inspectionTools, ...systemTools, ...timelineTools].find(t => t.name === name);
    expect(tool?.inputSchema.properties?.page).toMatchObject({ type: "integer", minimum: 1 });
  });

  it.each([0, -1, 1.5, NaN, Infinity, "2", "invalid", null, true])(
    "rejects page %s before sending a request",
    async (page) => {
      const fetch = mockResponse([]);
      const result = await handle(name, { page }, credentials);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(/page/i);
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    [{ page: 1, pageSize: 100 }, "0"],
    [{ page: 3, pageSize: 100 }, "2"],
    [{ pageSize: 100 }, "0"],
  ] as const)("translates %j on the wire", async (args, upstream) => {
    const fetch = mockResponse([]);
    await handle(name, args, credentials);
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.pathname).toBe(`/api/v1/${path}/`);
    expect(url.searchParams.get("page")).toBe(upstream);
    expect(url.searchParams.get("pageSize")).toBe("100");
  });

  it("preserves omitted defaults and every returned row", async () => {
    const rows = Array.from({ length: 820 }, (_, i) => ({ ID: i + 1 }));
    const fetch = mockResponse(rows);
    const result = await handle(name, {}, credentials);
    expect(fetch).toHaveBeenCalledTimes(1);
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.search).toBe(path === "timeline" ? "?page=0&pageSize=50" : "");
    expect(JSON.parse(result.content[0].text)).toEqual(rows);
    if (path === "timeline") {
      expect(result._meta?.pagination.pageSize).toBe(50);
    } else {
      expect(result).toEqual({ content: [{ type: "text", text: JSON.stringify(rows, null, 2) }] });
      const all = await handle(name, { includePaginationMetadata: true }, credentials);
      expect(new URL(fetch.mock.calls[1][0]).search).toBe("");
      expect(JSON.parse(all.content[0].text)).toEqual({
        items: rows, page: 1, pageSize: rows.length, total: rows.length, hasMore: false, nextPage: null,
      });
    }
  });

  it("sends the default size and infers continuation without a total", async () => {
    const rows = Array.from({ length: 50 }, (_, ID) => ({ ID }));
    const fetch = mockResponse(rows);
    const args = { page: 2, includePaginationMetadata: true };
    const result = await handle(name, args, credentials);
    expect(new URL(fetch.mock.calls[0][0]).search).toBe("?page=1&pageSize=50");
    expect(result.content).toHaveLength(1);
    expect(JSON.parse(result.content[0].text)).toEqual({
      items: rows, page: 2, pageSize: 50, hasMore: true, nextPage: 3,
    });
  });

  it("keeps totals, flags and data while translating wrapped page references", async () => {
    const Data = [{ ID: 1, Page: 0 }, { ID: 2 }];
    const Pagination = {
      CurrentPage: 0, NextPage: 1, TotalRows: 820, TotalPages: 410, HasMoreRows: true, PageSize: 2,
    };
    mockResponse({ Data, Pagination });
    const result = await handle(name, { page: 1, pageSize: 2 }, credentials);
    expect(JSON.parse(result.content[1].text)).toEqual({
      pagination: { page: 1, pageSize: 2, total: 820, hasMore: true, nextPage: 2 },
    });
    expect(JSON.parse(result.content[0].text)).toEqual({
      Data,
      Pagination: { ...Pagination, CurrentPage: 1, NextPage: 2 },
    });
  });

  it("uses a body total to stop on an exactly full final page", async () => {
    const items = [{ ID: 3 }, { ID: 4 }];
    mockResponse({ items, Meta: { TotalCount: 4, Page: 1 } });
    const result = await handle(name, {
      page: 2, pageSize: 2, includePaginationMetadata: true,
    }, credentials);
    expect(JSON.parse(result.content[0].text)).toEqual({
      items, page: 2, pageSize: 2, total: 4, hasMore: false, nextPage: null,
    });
  });

  it("keeps the final page hint and translates lowercase metadata", async () => {
    const fetch = mockResponse({ data: [], meta: { page: 2, nextPage: null, totalPages: 3 } });
    const result = await handle(name, { page: 3 }, credentials);
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("pageSize")).toBe("50");
    expect(JSON.parse(result.content[0].text)).toEqual({
      data: [], meta: { page: 3, nextPage: null, totalPages: 3 },
    });
  });
});
