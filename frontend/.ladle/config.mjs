// The component workshop (Phase 5c): every shared component in every state, in light and dark, with the accessibility add-on (axe).
//   npm run workshop        develop (http://localhost:61000)
//   npm run workshop:build  static build into build/workshop (CI builds it so a broken story fails the pull request)
export default {
  stories: 'src/**/*.stories.{js,jsx}',
  outDir: 'build/workshop',
  addons: {
    theme: { enabled: true, defaultState: 'light' },
    a11y: { enabled: true },
    width: { enabled: true },
    rtl: { enabled: false },
    ladle: { enabled: false },
  },
};
