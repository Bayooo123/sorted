/** Internal shape every paginated service method returns — Swagger-facing endpoints wrap this in their own named *PageResponseDto, matching this codebase's one-response-DTO-per-endpoint convention rather than a generic. */
export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

/** Slices an already-fetched, already-sorted array into one page. For the lists this is used on (one user's own history/tranches, or the whole accounts table for the admin audit) a full in-memory fetch is already what the existing code did — this only adds the slicing and the page metadata, not a new query shape. */
export function paginate<T>(all: T[], page: number, limit: number): Paginated<T> {
  const start = (page - 1) * limit;
  const items = all.slice(start, start + limit);
  return { items, page, limit, total: all.length, hasMore: start + items.length < all.length };
}
