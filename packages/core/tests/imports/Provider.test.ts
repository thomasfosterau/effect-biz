/** Unit: both surfaces ask the same of the services, whatever provider is beneath them. */
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as ImportJob from "../../src/imports/ImportJob.ts";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, StandIn } from "../provider.fixtures.ts";
import { clients, host, HostApi, rpcs, signIn } from "./fixtures.ts";

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(host, { buildPerTest: true })("imports over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "imports.importer.list": "ImportJobs.importers",
          "imports.job.cancel": "ImportJobs.cancel",
          "imports.job.check": "ImportJobs.check",
          "imports.job.choose": "ImportJobs.choose",
          "imports.job.commit": "ImportJobs.commit",
          "imports.job.get": "ImportJobs.get",
          "imports.job.list": "ImportJobs.find",
          "imports.job.problems": "ImportJobs.problems",
          "imports.job.start": "ImportJobs.start",
          "imports.mapping.archive": "ImportMappings.archive",
          "imports.mapping.create": "ImportMappings.create",
          "imports.mapping.get": "ImportMappings.get",
          "imports.mapping.list": "ImportMappings.find",
          "imports.mapping.restore": "ImportMappings.restore",
          "imports.mapping.update": "ImportMappings.update",
          "imports.reference.list": "ImportReferences.find",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn("lee");
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("refuses too many rows at once before it asks", () =>
    Effect.gen(function* () {
      const { asked } = yield* StandIn;
      const jobs = yield* ImportJobs.ImportJobs;
      const id = ImportJob.ImportJobId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
      const rows = ImportJob.maxRows + 1;
      expect((yield* Effect.flip(jobs.check(id, { rows })))._tag).toBe("ValidationError");
      expect((yield* Effect.flip(jobs.commit(id, { rows })))._tag).toBe("ValidationError");
      expect(yield* Ref.get(asked)).toEqual([]);
    }).pipe(as("ana")),
  );
});
