// REST connector: reads a JSON list from an HTTP source and hands the rows to the same pipeline as CSV. The transport is INJECTED
// (`transport(url, { headers, signal }) -> { status, json() }`): production wiring must pass the SSRF-guarded client, and tests pass
// a fake, so this file makes no network call of its own. Pagination: follows `next` links up to maxPages, and refuses a next link
// to another origin.
/**
 * @param {{ transport: any, url: any, headers?: any, itemsPath?: any, nextPath?: any, maxPages?: any, maxItems?: any, timeoutMs?: any }} param0
 */
async function readRest({ transport, url, headers = {}, itemsPath = 'items', nextPath = 'next', maxPages = 20, maxItems = 10_000, timeoutMs = 10_000 }) {
  const origin = new URL(url).origin;
  const pick = (/** @type {any} */ obj, /** @type {string} */ p) => p.split('.').reduce((/** @type {{ [x: string]: any; } | null} */ o, /** @type {string | number} */ k) => (o == null ? undefined : o[k]), obj);
  const items = [];
  let next = url;
  for (let page = 0; next && page < maxPages; page += 1) {
    if (new URL(next).origin !== origin) throw new Error(`page ${page + 1} links to another origin (${new URL(next).origin}); refused`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try { res = await transport(next, { headers, signal: controller.signal }); } finally { clearTimeout(timer); }
    if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`source answered ${res.status}`), { retryable: true });
    if (res.status >= 400) throw Object.assign(new Error(`source answered ${res.status}`), { retryable: false });
    const body = await res.json();
    const batch = pick(body, itemsPath);
    if (!Array.isArray(batch)) throw new Error(`the source answer has no list at "${itemsPath}"`);
    items.push(...batch);
    if (items.length > maxItems) throw new Error(`the source returned more than ${maxItems} items`);
    next = pick(body, nextPath) || null;
  }
  const header = [...new Set(items.flatMap((i) => Object.keys(i)))];
  return { header, rows: items.map((item, i) => ({ line: i + 1, values: Object.fromEntries(header.map((h) => [h, item[h] == null ? '' : typeof item[h] === 'object' ? JSON.stringify(item[h]) : String(item[h])])), extraCells: 0 })) };
}

module.exports = { readRest };
