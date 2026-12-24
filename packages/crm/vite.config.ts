import { packageConfig } from "../../vite.package.ts";

export default packageConfig({
  url: import.meta.url,
  coverage: { statements: 94, branches: 85, functions: 92, lines: 94 },
});
