import { defineConfig } from "vite-plus";

const coreBuild = { task: "build", from: "dependencies" as const };

export default defineConfig({
  run: {
    tasks: {
      // Serves the APIs and `/docs`, on a new SQLite database unless told otherwise.
      dev: { command: "node src/main.ts", dependsOn: [coreBuild], cache: false },
      // Puts the demo data in the database DATABASE_FILE or DATABASE_URL names.
      seed: { command: "node src/seedDatabase.ts", dependsOn: [coreBuild], cache: false },
      check: { command: "tsc -p tsconfig.check.json", dependsOn: [coreBuild], cache: false },
      "test:unit": {
        command: "vp test run tests/Host.test.ts",
        dependsOn: [coreBuild],
        cache: false,
      },
      "test:pg": {
        command: `sh -c ': "\${EFFECT_BIZ_PG_URL:?set it to a scratch Postgres database}"' && vp test run .postgres.test.ts`,
        dependsOn: [coreBuild],
        cache: false,
      },
    },
  },
  test: { include: ["tests/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
