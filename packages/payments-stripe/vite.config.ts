import { packageConfig } from "../../vite.package.ts";

// `rootReadme`: the root README's quick start imports the core and this
// package, so its blocks run in this package's docgen task.
export default packageConfig({
  url: import.meta.url,
  rootReadme: true,
  coverage: { statements: 94, branches: 88, functions: 90, lines: 94 },
});
