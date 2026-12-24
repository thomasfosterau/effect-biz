import { packageConfig } from "../../vite.package.ts";

export default packageConfig({
  url: import.meta.url,
  coverage: { statements: 94, branches: 80, functions: 95, lines: 94 },
});
