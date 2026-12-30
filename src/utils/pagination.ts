import { headerTotal, totalFields, validTotal } from "./pagination-headers.js";

export const paginationOption = {
  includePaginationMetadata: {
    type: "boolean",
    default: false,
    description: "Return one JSON object with items, page, pageSize, total (if known), hasMore and nextPage.",
  },
};

export function v2PaginationProperties(defaultSize = 50) {
  return {
    ...paginationOption,
    page: {
      type: "number",
      description: "Page number (1-indexed, default: 1)",
    },
    pageSize: {
      type: "number",
      description: `Number of items per page (default: ${defaultSize})`,
    },
  };
}

type Pagination = {
  page: number;
  pageSize: number;
  total?: number;
  hasMore: boolean;
  nextPage: number | null;
};

export type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  _meta?: { pagination: Pagination };
};

type PageParams = { page?: number; pageSize?: number };

// Leave omitted parameters alone so each SDK endpoint keeps its own defaults.
export function pageParams({ page, pageSize }: PageParams, defaultSize = 50) {
  return { page, pageSize: pageSize ?? (page === undefined ? undefined : defaultSize) };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readPagination(body: Record<string, unknown>, items: unknown[], params: PageParams, fallbackTotal?: number): Pagination {
  const sources = [body.Pagination, body.pagination, body.Meta, body.meta, body].filter(isObject);
  function field(...keys: string[]) {
    for (const source of sources) {
      for (const key of keys) {
        if (source[key] !== undefined) return source[key];
      }
    }
  }

  const current = field("CurrentPage", "currentPage", "Page", "page");
  const size = field("PageSize", "pageSize");
  const page = typeof current === "number" && current > 0 ? current : params.page ?? 1;
  const pageSize = typeof size === "number" && size > 0 ? size : params.pageSize ?? 50;
  const total = validTotal(field(...totalFields)) ?? fallbackTotal;
  const more = field("HasMoreRows", "hasMoreRows", "HasMore", "hasMore", "HasNextPage", "hasNextPage");
  const next = field("NextPage", "nextPage");
  const pages = field("TotalPages", "totalPages");

  let hasMore: boolean;
  if (typeof more === "boolean") hasMore = more;
  else if (next === null || typeof next === "number") hasMore = next !== null && next > page;
  else if (typeof pages === "number") hasMore = page < pages;
  else if (total !== undefined) hasMore = page * pageSize < total;
  else hasMore = items.length === pageSize;

  return {
    page,
    pageSize,
    ...(total === undefined ? {} : { total }),
    hasMore,
    nextPage: hasMore ? page + 1 : null,
  };
}

function json(value: unknown) {
  return { type: "text" as const, text: JSON.stringify(value, null, 2) };
}

// A missing params object denotes an uncapped v1 call. An empty object denotes
// a paginated endpoint using its defaults.
export function listResult(response: unknown, args: Record<string, unknown>, params?: PageParams): ToolResult {
  const envelope = args.includePaginationMetadata === true;
  if (!params && !envelope) return { content: [json(response)] };

  const body = isObject(response) ? response : {};
  const items = [response, body.Data, body.data, body.Items, body.items, body.Results, body.results]
    .find(Array.isArray);
  // Preserve an unexpected upstream payload instead of reporting an empty list.
  if (!items) return { content: [json(response)] };

  const pagination = params
    ? readPagination(body, items, params, headerTotal(response))
    : { page: 1, pageSize: items.length, total: items.length, hasMore: false, nextPage: null };
  const metadata = { pagination };
  return {
    content: envelope ? [json({ items, ...pagination })] : [json(response), json(metadata)],
    _meta: metadata,
  };
}
