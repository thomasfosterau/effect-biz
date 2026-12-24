import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      // Type-checks the emitted declarations, every `exports` entry included
      // (src/subpaths.ts), under `bundler` and `nodenext` resolution, then asserts that no Stripe
      // entry loads the optional `stripe` SDK at runtime (src/sdkOptional.ts),
      // that no declaration but the webhook verifier's names it
      // (src/declarationsFreeOfSdk.ts), and that only the Stripe resource
      // modules' declarations reach Distilled's generated operations
      // (src/distilledDeclarations.ts). Depends on every package's build so
      // `vp run check` at the root always exercises fresh `dist/` output.
      check: {
        command:
          "node src/subpaths.ts && tsc -p tsconfig.json && tsc -p tsconfig.nodenext.json && node src/sdkOptional.ts && node src/declarationsFreeOfSdk.ts && node src/distilledDeclarations.ts",
        dependsOn: [
          "@thomasfosterau/effect-biz#build",
          "@thomasfosterau/effect-biz-catalogue#build",
          "@thomasfosterau/effect-biz-crm#build",
          "@thomasfosterau/effect-biz-payments-stripe#build",
          "@thomasfosterau/effect-biz-party#build",
          "@thomasfosterau/effect-biz-service#build",
          "@thomasfosterau/effect-biz-sql#build",
          "@thomasfosterau/effect-biz-workflow#build",
        ],
        cache: {
          input: [
            { auto: true },
            "!node_modules/**",
            // Written by the task itself, from the manifests and sources.
            "!src/generated/**",
            { pattern: "packages/*/package.json", base: "workspace" as const },
            { pattern: "packages/*/src/**", base: "workspace" as const },
            { pattern: "packages/*/dist/**", base: "workspace" as const },
          ],
          output: [],
        },
      },
    },
  },
});
