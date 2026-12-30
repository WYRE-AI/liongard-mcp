// The SDK returns only the parsed body. Keep the count tied to that exact
// object, without retaining headers or adding fields to the public payload.
const totals = new WeakMap<object, number>();

/** Total-count keys recognized in response bodies and X-Pagination JSON, in lookup order. */
export const totalFields = [
  "TotalRows", "totalRows", "TotalCount", "totalCount", "Total", "total", "TotalItems", "totalItems",
];

/**
 * Returns a nonnegative safe integer or undefined. Accepts numbers and strings
 * containing only decimal digits after trimming surrounding whitespace.
 */
export function validTotal(value: unknown): number | undefined {
  const count = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

function parseTotal(headers: Headers) {
  for (const name of ["X-Total-Count", "X-Total", "X-Total-Rows"]) {
    const count = validTotal(headers.get(name));
    if (count !== undefined) return count;
  }

  const raw = headers.get("X-Pagination");
  if (!raw) return;
  let pagination: unknown;
  try {
    pagination = JSON.parse(raw);
  } catch {
    console.error("Ignoring invalid JSON in X-Pagination header.");
    return;
  }
  if (!pagination || typeof pagination !== "object" || Array.isArray(pagination)) return;
  for (const key of totalFields) {
    const count = validTotal((pagination as Record<string, unknown>)[key]);
    if (count !== undefined) return count;
  }
}

type HttpClient = {
  handleResponse?: (response: Response, ...args: unknown[]) => Promise<unknown>;
};

/**
 * Wraps the SDK's optional private httpClient.handleResponse hook to associate
 * header totals with successful response bodies. Does nothing if the hook is absent.
 */
export function capturePaginationHeaders(client: unknown) {
  const http = (client as { httpClient?: HttpClient })?.httpClient;
  const original = http?.handleResponse;
  if (!http || typeof original !== "function") return;

  http.handleResponse = async function (response, ...args) {
    const body = await original.call(this, response, ...args);
    if (response.ok && body !== null && typeof body === "object" && typeof response.headers?.get === "function") {
      const total = parseTotal(response.headers);
      if (total !== undefined) totals.set(body, total);
    }
    return body;
  };
}

/** Returns the total associated with this exact body object, or undefined for untracked values. */
export function headerTotal(body: unknown) {
  return body !== null && typeof body === "object" ? totals.get(body) : undefined;
}

/**
 * Copies a known total from the exact tracked source object to the target.
 * Use this when normalization creates a new object, since clones do not inherit totals.
 */
export function copyHeaderTotal(source: object, target: object) {
  const total = totals.get(source);
  if (total !== undefined) totals.set(target, total);
}
