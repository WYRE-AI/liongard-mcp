import { headerTotal, totalFields, validTotal } from "./pagination-headers.js";

const maxPageSize = 2000;
const pageSizeRule =
  `pageSize must be a positive integer. The tool accepts positive integers above ${maxPageSize} and requests ${maxPageSize} items instead.`;

/** Shared response options and pageSize rule for paginated tool descriptions. */
export const paginationDescription =
  `Set includePaginationMetadata to true for a single object with top-level fields items, page, pageSize, total (when known), hasMore, and nextPage. ${pageSizeRule}`;

/** Builds a pageSize schema that accepts oversized integers for clamping. */
export function pageSizeProperty(description: string) {
  return { type: "integer", minimum: 1, description: `${description} ${pageSizeRule}` };
}

/** Tool schema for the single-object response option, disabled by default. */
export const paginationOption = {
  includePaginationMetadata: {
    type: "boolean",
    default: false,
    description: "Return one JSON object with items, page, pageSize, total (if known), hasMore and nextPage.",
  },
};

/** Returns v2 tool schema properties for metadata, page (default 1), and page size (default 50). */
export function v2PaginationProperties(defaultSize = 50) {
  return {
    ...paginationOption,
    page: {
      type: "number",
      description: "Page number (1-indexed, default: 1)",
    },
    pageSize: pageSizeProperty(`Number of items per page (default: ${defaultSize}).`),
  };
}

type Pagination = {
  page: number;
  pageSize: number;
  total?: number;
  hasMore: boolean;
  nextPage: number | null;
};

/** MCP text content with an optional error flag and optional pagination details in _meta. */
export type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  _meta?: { pagination: Pagination };
};

type PageParams = { page?: number; pageSize?: number };

/**
 * Validates an explicit pageSize as a positive integer and caps it at 2000.
 * @param args Tool arguments. An undefined pageSize counts as omitted.
 * @param fallbackSize Size to use when omitted. Defaults to 50 if page is set
 *   and undefined otherwise. Detections passes 25 when page is set and
 *   leaves the SDK to apply its default of 25 when both are omitted.
 * @returns The page and effective pageSize for the SDK, or an isError tool
 *   result if the supplied pageSize is invalid.
 */
export function pageParams(
  args: Record<string, unknown>,
  fallbackSize = args.page === undefined ? undefined : 50
): PageParams | ToolResult {
  const page = args.page as number | undefined;
  const { pageSize } = args;
  if (pageSize === undefined) return { page, pageSize: fallbackSize };
  if (typeof pageSize !== "number" || !Number.isInteger(pageSize) || pageSize < 1) {
    return {
      isError: true,
      content: [{ type: "text", text: "pageSize must be a positive integer." }],
    };
  }
  return { page, pageSize: Math.min(pageSize, maxPageSize) };
}

/** Narrows a value to a non-null, non-array object. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readPagination(
  body: Record<string, unknown>,
  items: unknown[],
  params: PageParams,
  requestedSize: unknown,
  fallbackTotal?: number
): Pagination {
  const sources = [body.Pagination, body.pagination, body.Meta, body.meta, body].filter(isObject);
  function field(...keys: string[]) {
    for (const source of sources) {
      for (const key of keys) {
        if (source[key] !== undefined) return source[key];
      }
    }
  }

  const current = field("CurrentPage", "currentPage", "Page", "page");
  // Keep a clamped request consistent even if the response reports a different size.
  const size = typeof requestedSize === "number" && requestedSize > maxPageSize
    ? params.pageSize
    : field("PageSize", "pageSize");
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

/**
 * Omitted params mean an uncapped v1 list, returned unchanged by default.
 * Passing {} enables pagination with fallback values of page 1 and page size 50.
 * Paginated results include the original JSON and a separate pagination text item.
 * With includePaginationMetadata, one text item contains items and top-level page
 * fields. Uncapped lists then count as a single complete page.
 * Both pagination formats also set _meta.pagination. Unrecognized payloads pass through unchanged.
 */
export function listResult(response: unknown, args: Record<string, unknown>, params?: PageParams): ToolResult {
  const envelope = args.includePaginationMetadata === true;
  if (!params && !envelope) return { content: [json(response)] };

  const body = isObject(response) ? response : {};
  const items = [response, body.Data, body.data, body.Items, body.items, body.Results, body.results]
    .find(Array.isArray);
  // Preserve an unexpected upstream payload instead of reporting an empty list.
  if (!items) return { content: [json(response)] };

  const pagination = params
    ? readPagination(body, items, params, args.pageSize, headerTotal(response))
    : { page: 1, pageSize: items.length, total: items.length, hasMore: false, nextPage: null };
  const metadata = { pagination };
  return {
    content: envelope ? [json({ items, ...pagination })] : [json(response), json(metadata)],
    _meta: metadata,
  };
}
