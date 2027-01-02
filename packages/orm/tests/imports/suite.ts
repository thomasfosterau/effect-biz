import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
import * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import type { On } from "../databases.ts";
import {
  checked,
  departments,
  Fates,
  fileOf,
  imported,
  inCompany,
  problemsOf,
  servicesOn,
  start,
} from "./fixtures.ts";

const three = fileOf("field,Field,sales", "sales,Sales,", "ops,Operations,");

const unavailable = new BizError.Unavailable({ service: "Database" });

/** Every rule of stored imports, on one database. */
export const importsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`imports, ${name}`, (it) => {
    it.effect("saves nothing in a dry run, and says what is wrong with which row", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* imported(fileOf("legal,Legal,"), { source: "another" });
        const job = yield* checked(
          fileOf("sales,Sales,", "LEGAL,Law,", ",Nameless,", "ops,,", "field,Field,nowhere"),
        );
        expect([job.status, job.done, job.counts]).toEqual([
          "checked",
          5,
          { created: 1, updated: 0, skipped: 0, failed: 4 },
        ]);
        expect(yield* problemsOf(job.id)).toEqual([
          [3, "", "imports.already-exists"],
          [4, "", "imports.no-key"],
          [4, "code", "imports.invalid-value"],
          [5, "name", "imports.invalid-value"],
          [6, "parent", "imports.unknown-reference"],
        ]);
        expect(yield* departments()).toEqual([["legal", "Legal", ""]]);

        const jobs = yield* ImportJobs.ImportJobs;
        const refused = yield* Effect.flip(jobs.commit(job.id));
        expect(refused).toMatchObject({ code: "imports.rows-failed" });
        const done = yield* jobs.commit(job.id, { skipFailed: true });
        expect([done.status, done.counts.created, done.counts.failed]).toEqual(["completed", 1, 4]);
        expect(yield* departments()).toEqual([
          ["legal", "Legal", ""],
          ["sales", "Sales", ""],
        ]);
      }).pipe(inCompany),
    );

    it.effect("changes nothing when a file is run again, and only what changed in another", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        expect((yield* imported(three)).counts.created).toBe(3);
        const before = yield* departments();
        expect(before).toEqual([
          ["field", "Field", "sales"],
          ["ops", "Operations", ""],
          ["sales", "Sales", ""],
        ]);
        expect((yield* imported(three)).counts).toEqual({
          created: 0,
          updated: 0,
          skipped: 3,
          failed: 0,
        });
        expect(yield* departments()).toEqual(before);

        const changed = fileOf("sales,Selling,", "ops,Operations,sales", "shop,Shop,field");
        const left = yield* imported(changed, { onChange: "skip" });
        expect(left.counts).toEqual({ created: 1, updated: 0, skipped: 2, failed: 0 });
        const done = yield* imported(changed);
        expect(done.counts).toEqual({ created: 0, updated: 2, skipped: 1, failed: 0 });
        expect(yield* departments()).toEqual([
          ["field", "Field", "sales"],
          ["ops", "Operations", "sales"],
          ["sales", "Selling", ""],
          ["shop", "Shop", "field"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("goes on from where it was stopped, and saves every row once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const jobs = yield* ImportJobs.ImportJobs;
        const { id } = yield* checked(three);
        // It stops after the department itself was saved, but before the commit.
        yield* Fates.set((code) => (code === "ops" ? Effect.fail(unavailable) : Effect.void));
        expect((yield* Effect.flip(jobs.commit(id)))._tag).toBe("Unavailable");
        const stopped = yield* jobs.get(id);
        expect([stopped.status, stopped.done]).toEqual(["committing", 1]);
        expect(yield* departments()).toEqual([["sales", "Sales", ""]]);

        yield* Fates.set((code) => (code === "ops" ? Effect.interrupt : Effect.void));
        yield* Effect.exit(jobs.commit(id));
        expect((yield* jobs.get(id)).done).toBe(1);

        yield* Fates.set(() => Effect.void);
        const more = yield* jobs.commit(id, { rows: 1 });
        expect([more.status, more.done]).toEqual(["committing", 2]);
        const done = yield* jobs.commit(id);
        expect([done.status, done.counts.created]).toEqual(["completed", 3]);
        expect(yield* departments()).toHaveLength(3);
        expect((yield* jobs.commit(id)).audit.version).toBe(done.audit.version);
      }).pipe(inCompany),
    );

    it.effect("saves every row once when two go on with it together", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const jobs = yield* ImportJobs.ImportJobs;
        const codes = Array.makeBy(6, (place) => `d${place}`);
        const { id } = yield* checked(fileOf(...Array.map(codes, (code) => `${code},${code},`)));
        yield* Effect.all([Effect.exit(jobs.commit(id)), Effect.exit(jobs.commit(id))], {
          concurrency: 2,
        }).pipe(TestClock.withLive);
        const done = yield* jobs.commit(id);
        expect([done.status, done.counts]).toEqual([
          "completed",
          { created: 6, updated: 0, skipped: 0, failed: 0 },
        ]);
        expect(Array.map(yield* departments(), ([code]) => code)).toEqual(codes);
      }).pipe(inCompany),
    );

    it.effect("gives up on a row that keeps being in the way, and goes on with the others", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const conflict = new BizError.ConcurrencyConflict({
          entity: "Department",
          id: "ops",
          expected: 1,
          actual: 2,
        });
        const { id } = yield* checked(three);
        yield* Fates.set((code) => (code === "ops" ? Effect.fail(conflict) : Effect.void));
        const done = yield* ImportJobs.ImportJobs.use((jobs) => jobs.commit(id));
        expect([done.status, done.counts.created, done.counts.failed]).toEqual(["completed", 2, 1]);
        expect(yield* problemsOf(id)).toEqual([[4, "", "imports.conflict"]]);
      }).pipe(inCompany),
    );

    it.effect("stops at a row that the caller may not save, unless it is to be skipped", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const jobs = yield* ImportJobs.ImportJobs;
        const { id } = yield* checked(three);
        yield* Fates.set((code) =>
          code === "ops"
            ? Effect.fail(
                new BizError.Forbidden({ action: "department:create", resource: "Department" }),
              )
            : Effect.void,
        );
        expect((yield* Effect.flip(jobs.commit(id)))._tag).toBe("Forbidden");
        expect((yield* jobs.get(id)).done).toBe(1);
        const done = yield* jobs.commit(id, { skipFailed: true });
        expect([done.status, done.counts.created, done.counts.failed]).toEqual(["completed", 2, 1]);
      }).pipe(inCompany),
    );

    it.effect("checks in parts, and from the first row again when asked to", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const jobs = yield* ImportJobs.ImportJobs;
        const { id } = yield* start(fileOf("sales,Sales,", "ops,Operations,", "shop,Shop,legal"));
        expect((yield* Effect.flip(jobs.commit(id)))._tag).toBe("InvalidTransition");
        const part = yield* jobs.check(id, { rows: 2 });
        expect([part.status, part.done]).toEqual(["checking", 2]);
        expect((yield* jobs.check(id)).counts.failed).toBe(1);

        yield* imported(fileOf("legal,Legal,"));
        const again = yield* jobs.check(id);
        expect([again.status, again.pass, again.counts.failed]).toEqual(["checked", 2, 0]);
        expect(yield* problemsOf(id)).toEqual([]);
      }).pipe(inCompany),
    );

    it.effect("takes no choice for an importer that looks for no matches", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const jobs = yield* ImportJobs.ImportJobs;
        const { id } = yield* checked(three);
        const choices = [{ line: 2, choice: { _tag: "Add" } }] as const;
        const refused = yield* Effect.flip(jobs.choose(id, { choices }));
        expect(refused).toMatchObject({ code: "imports.no-matches" });
        expect((yield* jobs.get(id)).status).toBe("checked");
      }).pipe(inCompany),
    );

    it.effect("keeps one company's records apart from another's", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* inCompany(imported(three));
        const { counts } = yield* inCompany(imported(three));
        expect(counts.created).toBe(3);
        const references = yield* ImportReferences.ImportReferences;
        const { items } = yield* references.find({ eq: { source: "old", key: "ops" } });
        expect(Array.dedupe(Array.map(items, ({ scopeId }) => scopeId)).length).toBe(2);
        expect(Array.dedupe(Array.map(items, ({ entityId }) => entityId)).length).toBe(2);
        expect(items[0]).not.toHaveProperty("digest");
      }).pipe(inCompany),
    );

    it.effect("keeps a mapping, and reads a file by it", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const mappings = yield* ImportMappings.ImportMappings;
        const given = { name: "Old", importer: "hr.departments" };
        const unknown = yield* Effect.flip(
          mappings.create({ ...given, columns: { head: "Boss" } }),
        );
        expect(unknown).toMatchObject({ issues: [{ path: ["columns", "head"] }] });
        const { id } = yield* mappings.create({
          ...given,
          columns: { code: "Team", name: "Called" },
        });
        const file = "Called;Team;Notes\nSales;sales;Loud\n";
        const input = { mappingId: id, delimiter: ";" } as const;
        yield* imported(file, input);
        expect(yield* departments()).toEqual([["sales", "Sales", ""]]);

        const both = yield* Effect.flip(start(file, { ...input, columns: { code: "Team" } }));
        expect(both).toMatchObject({ issues: [{ path: ["columns"] }] });
        yield* mappings.archive(id);
        const archived = yield* Effect.flip(start(file, input));
        expect(archived).toMatchObject({ issues: [{ path: ["mappingId"] }] });
      }).pipe(inCompany),
    );

    it.effect("deletes the file once the import is over, and keeps what was saved", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const jobs = yield* ImportJobs.ImportJobs;
        const blobs = yield* BlobStore.BlobStore;
        const tenantId = yield* Tenancy.currentTenant;
        const isKept = (id: string) => Effect.map(blobs.get(`${tenantId}/${id}`), Option.isSome);
        const { id } = yield* checked(three);
        yield* jobs.commit(id, { rows: 1 });
        expect(yield* isKept(id)).toBe(true);
        expect((yield* jobs.cancel(id)).status).toBe("cancelled");
        expect(yield* isKept(id)).toBe(false);
        expect((yield* Effect.flip(jobs.commit(id)))._tag).toBe("InvalidTransition");
        expect(yield* departments()).toHaveLength(1);

        const done = yield* imported(three);
        expect(done.counts).toEqual({ created: 2, updated: 0, skipped: 1, failed: 0 });
        expect(yield* isKept(done.id)).toBe(false);
        expect((yield* Effect.flip(jobs.cancel(done.id)))._tag).toBe("InvalidTransition");
      }).pipe(inCompany),
    );
  });
