import { packageConfig } from "../../vite.package.ts";

export default packageConfig({
  url: import.meta.url,
  coverage: { statements: 92, branches: 79, functions: 89, lines: 92 },
});
