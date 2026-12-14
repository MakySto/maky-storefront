// Separate budgets for Next's page/fetch LRU and the public "use cache" LRU.
// See next.config.js for the sizing and the cost of evicting market pages.
export const CACHE_BYTES_PER_STORE = 256 * 1024 * 1024;
