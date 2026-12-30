export const v1PaginationProperties = {
  page: {
    type: "integer",
    minimum: 1,
    description: "Page number, starting at 1. Omit to start at the first record.",
  },
  pageSize: {
    type: "number",
    description: "Items per page. No fixed default. Omit both page and pageSize for all records.",
  },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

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
  for (const key of ["Pagination", "pagination", "Meta", "meta"]) {
    const metadata = response[key];
    if (isObject(metadata)) result[key] = oneBasedPages(metadata);
  }
  return result;
}

export async function listV1(
  args: Record<string, unknown>,
  list: (params: { page?: number; pageSize?: number }) => Promise<unknown>,
  // The timeline client always sends pagination, even with no arguments.
  defaultPageSize?: number
) {
  const { page, pageSize = defaultPageSize } = args;
  if (
    page !== undefined &&
    (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1)
  ) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: "page must be an integer greater than or equal to 1." }],
    };
  }

  const paginated = page !== undefined || pageSize !== undefined;
  const response = await list({
    page: paginated ? (page ?? 1) - 1 : undefined,
    pageSize: pageSize as number | undefined,
  });
  return {
    content: [{ type: "text" as const, text: JSON.stringify(normalizeResponse(response), null, 2) }],
  };
}
