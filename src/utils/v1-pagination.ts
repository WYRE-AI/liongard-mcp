import { copyHeaderTotal } from "./pagination-headers.js";
import { isObject, listResult, pageParams, pageSizeProperty, paginationOption } from "./pagination.js";

/**
 * Shared input schema for v1 list tools' optional one-based `page` and
 * `pageSize` (items per page) parameters.
 */
export const v1PaginationProperties = {
  ...paginationOption,
  page: {
    type: "integer",
    minimum: 1,
    description: "Page number, starting at 1. Omit to start at the first record.",
  },
  pageSize: pageSizeProperty(
    "Items per page. Defaults to 50 when page is supplied. Omit both page and pageSize for all records."
  ),
};

// Translate only page references, leaving counts, flags and record fields intact.
function oneBasedPages(metadata: Record<string, unknown>) {
  const result = { ...metadata };
  for (const key of Object.keys(result)) {
    const value = result[key];
    if (
      /^(current|next|previous|prev)?page$/i.test(key) &&
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0
    ) {
      result[key] = value + 1;
    }
  }
  return result;
}

function normalizeResponse(response: unknown) {
  // The documented v1 response is a bare array, without a total or next page.
  if (!isObject(response)) return response;

  const result = oneBasedPages(response);
  copyHeaderTotal(response, result);
  for (const key of ["Pagination", "pagination", "Meta", "meta"]) {
    const metadata = response[key];
    if (isObject(metadata)) result[key] = oneBasedPages(metadata);
  }
  return result;
}

/**
 * Calls a v1 list endpoint with the caller's one-based page converted to a
 * zero-based page. A page size without a page selects upstream page 0.
 * If both arguments are omitted and no default applies, pagination stays unset.
 *
 * @param args - Tool arguments containing optional `page` and `pageSize`.
 * @param list - Upstream list method that receives the translated parameters.
 * @param defaultPageSize - Size to use when `pageSize` is omitted. Supplying
 *   this default enables pagination even when the caller omits both arguments.
 * @returns A tool result with JSON text. Page references in response metadata
 *   are one-based, while records, counts, and flags remain unchanged. If a
 *   supplied page or page size is invalid, returns an `isError` result
 *   without calling `list`.
 */
export async function listV1(
  args: Record<string, unknown>,
  list: (params: { page?: number; pageSize?: number }) => Promise<unknown>,
  // The timeline client always sends pagination, even with no arguments.
  defaultPageSize?: number
) {
  const { page } = args;
  if (
    page !== undefined &&
    (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1)
  ) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: "page must be an integer greater than or equal to 1." }],
    };
  }

  const params = pageParams(args, defaultPageSize);
  if ("content" in params) return params;
  const { pageSize } = params;
  const paginated = page !== undefined || pageSize !== undefined;
  const response = await list({
    page: paginated ? (page ?? 1) - 1 : undefined,
    pageSize,
  });
  return listResult(
    normalizeResponse(response),
    args,
    paginated ? { page: page ?? 1, pageSize } : undefined
  );
}
