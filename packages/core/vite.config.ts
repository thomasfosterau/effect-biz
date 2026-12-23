import { packageConfig } from "../../vite.package.ts";

export default packageConfig({
  url: import.meta.url,
  coverage: { statements: 96, branches: 90, functions: 95, lines: 96 },
});
