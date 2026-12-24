import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import { guard, services } from "./postgres.ts";
import { suites } from "./suite.ts";

suites({ name: "Postgres", database: services, buildPerTest: false, guard });

layer(services)("an outage on Postgres", (it) => {
  it.effect("a session the server ends mid-commit is Unavailable", (ctx) =>
    Effect.gen(function* () {
      yield* guard(ctx);
      const sql = yield* SqlClient.SqlClient;
      const committer = yield* SqlUnitOfWork.Committer;
      const failure = yield* Effect.flip(
        committer.commit([
          SqlUnitOfWork.unguarded(sql`SELECT pg_terminate_backend(pg_backend_pid())`),
          SqlUnitOfWork.unguarded(sql`SELECT 1`),
        ]),
      );
      expect(failure).toEqual(new BizError.Unavailable({ service: "Database" }));
    }),
  );
});
