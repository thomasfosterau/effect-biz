import { packageConfig } from "../../vite.package.ts";

export default packageConfig({
  url: import.meta.url,
  coverage: { statements: 90, branches: 85, functions: 90, lines: 90 },
});
