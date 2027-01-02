import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ImportJobEvent from "@thomasfosterau/effect-biz/imports/ImportJobEvent";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
import * as EmployeeImporter from "@thomasfosterau/effect-biz/hr/EmployeeImporter";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContractImporter from "@thomasfosterau/effect-biz/hr/EmploymentContractImporter";
import * as TaxNumberEvent from "@thomasfosterau/effect-biz/hr/TaxNumberEvent";
import * as TaxNumberImporter from "@thomasfosterau/effect-biz/hr/TaxNumberImporter";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as PersonalRecordImporter from "@thomasfosterau/effect-biz/hr/PersonalRecordImporter";
import * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import * as PositionImporter from "@thomasfosterau/effect-biz/hr/PositionImporter";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import type * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as HashMap from "effect/HashMap";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { expect } from "vite-plus/test";
import * as Hr from "../../src/hr/Hr.ts";
import * as Imports from "../../src/imports/Imports.ts";
import { ImportsStores } from "../../src/imports/internal/stores.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import type { Database, On } from "../databases.ts";
import * as HrFixtures from "../hr/fixtures.ts";
import { takeEvents } from "../sales/fixtures.ts";
import { Vault } from "../vault.ts";
import { checked, Fates, imported, problemsOf } from "./fixtures.ts";

/** The importer of employees, whose changes meet the case's fate once they are made. */
const employeesWithFates = Effect.fnUntraced(function* () {
  const fates = yield* Fates;
  const importer = yield* EmployeeImporter.employees;

  const read: Importer.Importer["read"] = (cells, columns) =>
    Result.map(importer.read(cells, columns), (reading) => ({
      ...reading,
      update: (id, ids) =>
        Effect.tap(reading.update(id, ids), () =>
          Effect.flatMap(Ref.get(fates), (fate) => fate(cells["number"] ?? "")),
        ),
    }));
  return { ...importer, read };
});

/** The importer of tax numbers, whose rows meet the case's fate once they are saved. */
const taxNumbersWithFates = Effect.fnUntraced(function* () {
  const fates = yield* Fates;
  const importer = yield* TaxNumberImporter.taxNumbers({ scheme: "XX.TAX" });
  const meets = (cells: Importer.Cells) =>
    Effect.flatMap(Ref.get(fates), (fate) => fate(cells["employee"] ?? ""));

  const read: Importer.Importer["read"] = (cells, columns) =>
    Result.map(importer.read(cells, columns), (reading) => ({
      ...reading,
      create: (ids) => Effect.tap(reading.create(ids), () => meets(cells)),
    }));
  return { ...importer, read };
});

const layerEncryption = Layer.unwrap(
  Effect.map(Encryption.generateKey, (key) =>
    Encryption.layer({ current: "test", keys: { test: key } }),
  ),
);

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Layer.merge(Imports.layer, ImportsStores.layer).pipe(
    Layer.provideMerge(
      Importer.layer(
        Effect.all(
          [
            PartyImporter.parties,
            DepartmentImporter.departments,
            PositionImporter.positions,
            employeesWithFates(),
            EmploymentContractImporter.contracts,
            PersonalRecordImporter.personalRecords,
            taxNumbersWithFates(),
          ],
          { concurrency: 1 },
        ),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(Fates.layer, BlobStore.layerMemory, layerEncryption)),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([Foundation.module, PartyDirectory.module, Hr.module, Imports.module]),
        ),
      ).pipe(Layer.provideMerge(HrFixtures.servicesOn(database))),
    ),
  );

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const { inCompany, day } = HrFixtures;

const file = (...lines: ReadonlyArray<string>) => lines.join("\n");

const people = file(
  "id,givenName,familyName,email",
  "p1,Ana,Lim,ana@example.com",
  "p2,Ben,,",
  "p3,Cy,Roy,",
);
const departments = file("code,name", "sales,Sales", "ops,Operations");
const positions = file(
  "code,title,department,reportsTo,budget",
  "rep,Sales rep,sales,head,2.5",
  "head,Head of Sales,sales,,",
);
const staff = file(
  "number,person,startsOn,department,position,manager",
  "E2,p2,2024-03-01,,rep,E1",
  "E1,p1,2020-01-06,,head,",
  "E3,p3,2025-07-01,ops,,E1",
);
const contracts = file(
  "employee,startsOn,endsOn,employmentType,hoursPerWeek,monday,tuesday,payRate,payPer,currency,award,classification,noticeCount,noticeUnit",
  "E1,2023-07-01,,full-time,38,,,120000,year,AUD,,,4,week",
  "E2,2024-03-01,2027-06-30,part-time,15,7.5,7.5,31.25,hour,AUD,MA000004,Level 2,,",
);

const run = (importer: string, content: string, input: Partial<ImportJob.StartInput> = {}) =>
  Effect.map(imported(content, { importer, ...input }), ({ counts }) => counts);

const counted = (counts: Partial<ImportJob.Counts>) => ({
  created: 0,
  updated: 0,
  skipped: 0,
  failed: 0,
  ...counts,
});

/** Brings in everybody, and where they are. */
const settled = Effect.fnUntraced(function* () {
  yield* run("party.parties", people);
  yield* run("hr.departments", departments);
  yield* run("hr.positions", positions);
  return yield* run("hr.employees", staff);
});

/** The current company's employees, by number. */
const employees = Effect.fnUntraced(function* () {
  const { items } = yield* Employees.Employees.use((service) =>
    service.find({ sort: [{ field: "startsOn" }] }),
  );

  const numberOf = (id: string) =>
    Option.match(
      Array.findFirst(items, (each) => each.id === id),
      { onNone: () => "?", onSome: ({ number }): string => number },
    );
  return Array.map(items, (each) => ({
    ...Struct.pick(each, ["id", "number", "partyId", "departmentId", "startsOn", "workLocation"]),
    under: Option.match(each.managerId, { onNone: () => "", onSome: numberOf }),
  }));
});

const employee = Effect.fnUntraced(function* (number: string) {
  return yield* Effect.orDie(
    Effect.fromOption(Array.findFirst(yield* employees(), (each) => each.number === number)),
  );
});

const termsOf = Effect.fnUntraced(function* (number: string, on: string) {
  const { id } = yield* employee(number);
  const terms = yield* EmploymentContracts.EmploymentContracts.use((service) =>
    service.asOf(id, day(on)),
  );
  return yield* Effect.orDie(Effect.fromOption(terms));
});

const taxNumbers = (...lines: ReadonlyArray<string>) => file("employee,value,scheme", ...lines);

/** What the store of secrets holds. */
const secrets = Vault.use(({ held }) =>
  Effect.map(Ref.get(held), (all) =>
    Array.sort(Array.map(HashMap.toValues(all), Redacted.value), Order.String),
  ),
);

/** What is kept of an import's file. */
const keptFile = Effect.fnUntraced(function* (id: ImportJob.ImportJobId) {
  const key = `${yield* Tenancy.currentTenant}/${id}`;
  const stored = yield* BlobStore.BlobStore.use((blobs) => blobs.get(key));

  return { key, text: Option.map(stored, (bytes) => new TextDecoder().decode(bytes)) };
});

/** Bringing a business's people in, on one database. */
export const peopleSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`imports of people, ${name}`, (it) => {
    it.effect("brings in people, where they are and whom they report to, once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        expect(yield* settled()).toEqual(counted({ created: 3 }));
        const found = yield* employees();
        expect(Array.map(found, ({ number, under }) => [number, under])).toEqual([
          ["E1", ""],
          ["E2", "E1"],
          ["E3", "E1"],
        ]);
        // Without a department of their own, they are in their position's.
        expect(found[0]?.departmentId).toEqual(found[1]?.departmentId);
        expect(found[2]?.departmentId).not.toEqual(found[1]?.departmentId);
        const parties = yield* Parties.Parties;
        const { displayName, roles } = yield* parties.get(
          Party.PartyId.make(found[0]?.partyId ?? ""),
        );
        expect([displayName, roles]).toEqual(["Ana Lim", ["employee"]]);

        expect(yield* settled()).toEqual(counted({ skipped: 3 }));
        expect(yield* run("party.parties", people)).toEqual(counted({ skipped: 3 }));
      }).pipe(inCompany),
    );

    it.effect("refuses a reporting line with a loop in the dry run, naming the rows", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const looped = yield* checked(
          file(
            "number,person,startsOn,manager",
            "E7,p1,2026-01-01,E8",
            "E8,p2,2026-01-01,E9",
            "E9,p3,2026-01-01,E7",
          ),
          { importer: "hr.employees" },
        );
        expect(yield* problemsOf(looped.id)).toEqual([
          [2, "", "imports.circular-reference"],
          [3, "", "imports.circular-reference"],
          [4, "", "imports.circular-reference"],
        ]);

        // The other half of this loop is stored, and not in the file.
        const closed = yield* checked(
          file("number,person,startsOn,manager", "E1,p1,2020-01-06,E2"),
          { importer: "hr.employees" },
        );
        expect(yield* problemsOf(closed.id)).toEqual([[2, "", "hr.manager-cycle"]]);
      }).pipe(inCompany),
    );

    it.effect("changes what a file says of an employee, and nothing that it does not", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const before = yield* employee("E2");
        const service = yield* Employees.Employees;
        yield* service.update(before.id, { workLocation: Option.some("Sydney") });

        const moved = file(
          "number,person,startsOn,department,position,manager",
          "E2,p2,2024-02-01,ops,rep,E3",
          "E3,p3,2025-07-01,ops,,",
        );
        expect(yield* run("hr.employees", moved)).toEqual(counted({ updated: 2 }));
        const after = yield* employee("E2");
        expect([after.startsOn, after.under, after.workLocation]).toEqual([
          "2024-02-01",
          "E3",
          Option.some("Sydney"),
        ]);
        expect(after.departmentId).not.toEqual(before.departmentId);
        expect((yield* employee("E3")).under).toBe("");

        // A file without a column leaves what it would have said.
        const starts = file("number,person,startsOn", "E2,p2,2024-04-01");
        expect(yield* run("hr.employees", starts)).toEqual(counted({ updated: 1 }));
        const last = yield* employee("E2");
        expect([last.startsOn, last.under]).toEqual(["2024-04-01", "E3"]);

        const other = yield* checked(file("number,person,startsOn", "E2,p1,2024-04-01"), {
          importer: "hr.employees",
        });
        expect(yield* problemsOf(other.id)).toEqual([[2, "", "hr.employee-person-fixed"]]);
      }).pipe(inCompany),
    );

    it.effect("finishes a change that was stopped between its commits, and counts it once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const jobs = yield* ImportJobs.ImportJobs;
        const { id } = yield* checked(
          file("number,person,startsOn,manager", "E2,p2,2024-02-01,E3", "E3,p3,2025-08-01,"),
          { importer: "hr.employees" },
        );
        // E2 is changed, and the import does not get to say so.
        yield* Fates.set((number) =>
          number === "E2"
            ? Effect.fail(new BizError.Unavailable({ service: "Database" }))
            : Effect.void,
        );
        expect((yield* Effect.flip(jobs.commit(id)))._tag).toBe("Unavailable");
        expect((yield* employee("E2")).under).toBe("E3");
        expect((yield* jobs.get(id)).done).toBe(1);

        yield* Fates.set(() => Effect.void);
        const service = yield* Employees.Employees;
        const before = yield* service.get((yield* employee("E2")).id);
        const done = yield* jobs.commit(id);
        expect([done.status, done.counts]).toEqual(["completed", counted({ updated: 2 })]);
        expect(yield* service.get(before.id)).toEqual(before);
      }).pipe(inCompany),
    );

    it.effect("starts contracts on the day they took effect, and puts their terms right", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const importer = "hr.employment-contracts";
        expect(yield* run(importer, contracts)).toEqual(counted({ created: 2 }));
        expect(yield* run(importer, contracts)).toEqual(counted({ skipped: 2 }));
        expect(yield* termsOf("E1", "2023-07-01")).toMatchObject({
          employmentType: "full-time",
          pay: { per: "year" },
          notice: Option.some({ count: 4, unit: "week" }),
        });
        const ben = yield* termsOf("E2", "2024-03-01");
        expect(BigDecimal.format(ben.pay.rate.amount)).toBe("31.25");
        expect(ben.pay.award).toEqual(
          Option.some({ award: "MA000004", classification: "Level 2" }),
        );

        const raised = file(
          "employee,startsOn,endsOn,employmentType,hoursPerWeek,payRate,payPer,currency",
          "E2,2024-03-01,,part-time,15,33,hour,AUD",
        );
        expect(yield* run(importer, raised)).toEqual(counted({ updated: 1 }));
        // It goes on past its old last day, with the days and the award that the file leaves out.
        const now = yield* termsOf("E2", "2028-01-01");
        expect(BigDecimal.format(now.pay.rate.amount)).toBe("33");
        expect([now.hours, now.pay.award]).toEqual([ben.hours, ben.pay.award]);

        const wrong = yield* checked(
          file(
            "employee,startsOn,employmentType,hoursPerWeek,friday,payRate,payPer,currency,award",
            "E3,2025-07-01,casual,20,8,30,hour,AUD,",
            "E3,2025-08-01,casual,0,,-30,hour,AUD,",
            "E3,2025-09-01,casual,0,,30,hour,AUD,Retail",
            "E3,2020-01-01,casual,0,,30,hour,AUD,",
            "E9,2025-07-01,casual,0,,30,hour,AUD,",
          ),
          { importer },
        );
        expect(yield* problemsOf(wrong.id)).toEqual([
          [2, "hoursPerWeek", "imports.invalid-value"],
          [3, "payRate", "imports.invalid-value"],
          [4, "classification", "imports.invalid-value"],
          [5, "", "hr.contract-outside-employment"],
          [6, "employee", "imports.unknown-reference"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("keeps the contacts that somebody has beside the one in the file", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const { id } = yield* employee("E1");
        const records = yield* PersonalRecords.PersonalRecords;
        yield* records.set(id, { emergencyContacts: [{ name: "Di", phone: "1" }] });
        const importer = "hr.personal-records";
        const header = "employee,dateOfBirth,contactName,contactPhone";
        yield* run(importer, file(header, "E1,1990-02-03,Lee,2"));
        yield* run(importer, file(header, "E1,,Lee,3"));
        const record = yield* Effect.orDie(Effect.flatMap(records.get(id), Effect.fromOption));
        expect(record.dateOfBirth).toEqual(Option.some("1990-02-03"));
        expect(record.emergencyContacts).toEqual([
          { name: "Lee", phone: "3" },
          { name: "Di", phone: "1" },
        ]);

        const half = yield* checked(file(header, "E1,,Lee,"), { importer });
        expect(yield* problemsOf(half.id)).toEqual([[2, "contactPhone", "imports.invalid-value"]]);
      }).pipe(inCompany),
    );

    it.effect("gives a party its new names, and a new address beside the old one", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const importer = "party.parties";
        yield* run(
          importer,
          file(
            "id,legalName,givenName,familyName,email",
            "p1,,Ana,Lim,ana@example.com",
            "o1,Acme Pty Ltd,,,hello@example.com",
          ),
        );
        const changed = yield* run(
          importer,
          file("id,givenName,email", "p1,Anna,anna@example.com"),
        );
        expect(changed).toEqual(counted({ updated: 1 }));
        const { items } = yield* Parties.Parties.use((service) =>
          service.find({ sort: [{ field: "displayName" }] }),
        );
        expect(Array.map(items, ({ displayName }) => displayName)).toEqual([
          "Acme Pty Ltd",
          "Anna Lim",
        ]);
        expect(
          Array.map(items[1]?.contactMechanisms ?? [], ({ value, isPreferred }) => [
            value,
            isPreferred,
          ]),
        ).toEqual([
          ["ana@example.com", false],
          ["anna@example.com", true],
        ]);
        const unnamed = yield* checked(
          file("id,kind,givenName,email", "x,organisation,Jo,", "y,,,", "z,,Jo,nowhere"),
          { importer },
        );
        expect(yield* problemsOf(unnamed.id)).toEqual([
          [2, "legalName", "imports.invalid-value"],
          [3, "givenName", "imports.invalid-value"],
          [4, "email", "imports.invalid-value"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("keeps tax numbers in the store of secrets, and nowhere else", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const jobs = yield* ImportJobs.ImportJobs;
        const importer = "hr.tax-numbers";
        const { id, counts } = yield* checked(
          taxNumbers("E1,123456782,", "E2,876543210,XX.OTHER", "E3, ,", "E9,555555555,"),
          { importer },
        );
        // The dry run asked, and kept nothing.
        expect(counts).toEqual(counted({ created: 2, failed: 2 }));
        expect(yield* secrets).toEqual([]);
        const waiting = yield* keptFile(id);
        expect(Option.exists(waiting.text, (text) => text.includes("ciphertext"))).toBe(true);

        const job = yield* jobs.commit(id, { skipFailed: true });
        expect(job.status).toBe("completed");
        expect(yield* secrets).toEqual(["123456782", "876543210"]);
        expect((yield* keptFile(id)).text).toEqual(Option.none());

        const problems = yield* jobs.problems(id);
        expect(yield* problemsOf(id)).toEqual([
          [4, "value", "imports.invalid-value"],
          [5, "employee", "imports.unknown-reference"],
        ]);
        const { items: references } = yield* ImportsStores.use((stores) =>
          stores.references.find({ eq: { importer } }),
        );
        expect(references).toHaveLength(2);
        const events = yield* takeEvents({ ...ImportJobEvent, ...TaxNumberEvent });
        const said = encodeJson([waiting, job, problems, references, events]);
        const numbers = ["123456782", "876543210", "555555555"];
        expect(Array.filter(numbers, (each) => said.includes(each))).toEqual([]);

        // Nothing tells whether a number changed, so each is put again, in place of the last.
        const again = yield* run(importer, taxNumbers("E1,111111111,", "E2,876543210,XX.OTHER"));
        expect(again).toEqual(counted({ updated: 2 }));
        expect(yield* secrets).toEqual(["111111111", "876543210"]);
        const { items: now } = yield* ImportsStores.use((stores) =>
          stores.references.find({ eq: { importer } }),
        );
        const digests = Array.map(({ digest }: { readonly digest: string }) => digest);
        expect(digests(now)).toEqual(digests(references));
      }).pipe(inCompany),
    );

    it.effect("finishes an import that was stopped after a tax number was kept", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const jobs = yield* ImportJobs.ImportJobs;
        const importer = "hr.tax-numbers";
        const { id } = yield* checked(taxNumbers("E1,123456782,", "E2,876543210,"), { importer });
        yield* Fates.set((number) =>
          number === "E2"
            ? Effect.fail(new BizError.Unavailable({ service: "Database" }))
            : Effect.void,
        );
        expect((yield* Effect.flip(jobs.commit(id)))._tag).toBe("Unavailable");
        expect((yield* jobs.get(id)).done).toBe(1);

        yield* Fates.set(() => Effect.void);
        expect((yield* jobs.commit(id)).counts).toEqual(counted({ created: 2 }));
        expect(yield* secrets).toEqual(["123456782", "876543210"]);
      }).pipe(inCompany),
    );

    it.effect("reads no file of tax numbers that was put in place of another's", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* settled();
        const importer = "hr.tax-numbers";
        const jobs = yield* ImportJobs.ImportJobs;
        const blobs = yield* BlobStore.BlobStore;
        const [one, other] = [
          yield* checked(taxNumbers("E1,123456782,"), { importer }),
          yield* checked(taxNumbers("E1,876543210,"), { importer }),
        ];
        const swap = Effect.fnUntraced(function* (text: string) {
          const content = new TextEncoder().encode(text);
          yield* blobs.put((yield* keptFile(one.id)).key, {
            content,
            contentType: "text/csv",
            size: content.byteLength,
            checksum: "",
          });
          return yield* Effect.flip(jobs.commit(one.id));
        });
        const moved = Option.getOrElse((yield* keptFile(other.id)).text, () => "");
        const plain = taxNumbers("E1,876543210,");
        expect([yield* swap(moved), yield* swap(plain)]).toMatchObject([
          { code: "imports.file-unreadable" },
          { code: "imports.file-unreadable" },
        ]);
        expect(yield* secrets).toEqual([]);
        expect((yield* jobs.cancel(one.id)).status).toBe("cancelled");
      }).pipe(inCompany),
    );
  });
