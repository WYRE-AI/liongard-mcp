import { afterEach, expect, it, vi } from "vitest";
import { handleAgentTool } from "../../domains/agents.js";
import { handleSystemTool } from "../../domains/systems.js";
import { resetClient } from "../../utils/client.js";

const credentials = { instance: "example", apiKey: "test" };
const args = { pageSize: 2, includePaginationMetadata: true };

afterEach(() => {
  vi.restoreAllMocks();
  resetClient();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ["X-Total-Count", "3"],
  ["x-total", "3"],
  ["X-Total-Rows", "3"],
  ["X-Pagination", '{"TotalRows":3,"extra":"private"}'],
  ["X-Pagination", '{"totalCount":"3"}'],
])("reads %s on a bare array without exposing headers", async (name, value) => {
  const fetch = vi.fn(async () => Response.json([], {
    headers: { [name]: value, Link: '<https://example.org/private>; rel="next"', "X-Other": "private" },
  }));
  vi.stubGlobal("fetch", fetch);
  const result = await handleSystemTool("liongard_systems_list", args, credentials);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(result.content[0].text)).toEqual({
    items: [], page: 1, pageSize: 2, total: 3, hasMore: true, nextPage: 2,
  });
  expect(JSON.stringify(result)).not.toContain("private");
});

it("preserves the header count through v1 normalization on the cached client", async () => {
  vi.stubEnv("LIONGARD_INSTANCE", credentials.instance);
  vi.stubEnv("LIONGARD_API_KEY", credentials.apiKey);
  vi.stubGlobal("fetch", async () => Response.json(
    { Data: [], Pagination: { Page: 1 } }, { headers: { "X-Total": "4" } }
  ));
  const result = await handleSystemTool("liongard_systems_list", { page: 2, pageSize: 2 });
  expect(JSON.parse(result.content[0].text)).toEqual({ Data: [], Pagination: { Page: 2 } });
  expect(result._meta?.pagination).toEqual({ page: 2, pageSize: 2, total: 4, hasMore: false, nextPage: null });
});

it("prefers a body total of zero over a header", async () => {
  vi.stubGlobal("fetch", async () => Response.json(
    { Data: [], Pagination: { TotalRows: 0 } }, { headers: { "X-Total-Count": "10" } }
  ));
  const result = await handleAgentTool("liongard_agents_list", args, credentials);
  expect(result._meta?.pagination).toMatchObject({ total: 0, hasMore: false, nextPage: null });
});

it("skips invalid counts and accepts zero from a later header", async () => {
  vi.stubGlobal("fetch", async () => Response.json(
    { Data: [], Total: -1 },
    { headers: { "X-Total-Count": "unknown", "X-Total-Rows": "0" } }
  ));
  const result = await handleAgentTool("liongard_agents_list", args, credentials);
  expect(result._meta?.pagination).toMatchObject({ total: 0, hasMore: false });
});

it.each(["{", "null", '{"total":false}', '{"total":"1e3"}', '{"total":9007199254740992}'])(
  "ignores malformed counts and falls back to page length for %s",
  async (pagination) => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => Response.json([1, 2], {
      headers: { "X-Total-Count": "-2", "X-Total": "2.5", "X-Total-Rows": "2abc", "X-Pagination": pagination },
    }));
    const result = await handleAgentTool("liongard_agents_list", args, credentials);
    expect(result.isError).not.toBe(true);
    expect(result._meta?.pagination).toEqual({ page: 1, pageSize: 2, hasMore: true, nextPage: 2 });
    expect(diagnostic.mock.calls).toEqual(
      pagination === "{" ? [["Ignoring invalid JSON in X-Pagination header."]] : []
    );
  }
);

it("isolates concurrent tenants even when their response bodies look identical", async () => {
  const fetch = vi.fn(async (url: string) => Response.json({ Data: [1, 2] }, {
    headers: { "X-Total": new URL(url).hostname.startsWith("first.") ? "2" : "9" },
  }));
  vi.stubGlobal("fetch", fetch);
  const [first, second] = await Promise.all(["first", "second"].map(instance =>
    handleAgentTool("liongard_agents_list", args, { instance, apiKey: instance })
  ));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(first._meta?.pagination).toMatchObject({ total: 2, hasMore: false });
  expect(second._meta?.pagination).toMatchObject({ total: 9, hasMore: true });
});
