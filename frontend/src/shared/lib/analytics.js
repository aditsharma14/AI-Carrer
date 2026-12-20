// Privacy-first analytics, OFF by default. The operator opts in at build time with VITE_ANALYTICS_SRC (the https URL of a cookie-less
// analytics script, for example a self-hosted Plausible or Umami) and optionally VITE_ANALYTICS_DOMAIN. Nothing is loaded when the source
// is unset, when the browser sends Do Not Track, or when the source is not https. The privacy page says the same.
const MARK = 'data-analytics';

export function startAnalytics({
  src = import.meta.env.VITE_ANALYTICS_SRC || '',
  domain = import.meta.env.VITE_ANALYTICS_DOMAIN || '',
  doNotTrack = typeof navigator !== 'undefined'
    ? navigator.doNotTrack || /** @type {any} */ (window).doNotTrack || ''
    : '',
} = {}) {
  if (!src) return false;
  if (doNotTrack === '1' || doNotTrack === 'yes') return false;
  let url;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (document.head.querySelector(`script[${MARK}]`)) return false;

  const tag = document.createElement('script');
  tag.defer = true;
  tag.src = url.href;
  tag.setAttribute(MARK, '');
  if (domain) tag.setAttribute('data-domain', domain);
  document.head.appendChild(tag);
  return true;
}
