// Sets <html data-theme> before the first paint so a dark-mode visitor never sees a white flash. Same rules as src/shared/theme/theme.js
// (stored 'light' or 'dark' wins, anything else follows the system). A separate file because the page's CSP allows no inline script.
(function () {
  var stored;
  try {
    stored = window.localStorage.getItem('theme');
  } catch {
    // storage blocked: follow the system
  }
  var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  var theme = stored === 'light' || stored === 'dark' ? stored : dark ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;
})();
