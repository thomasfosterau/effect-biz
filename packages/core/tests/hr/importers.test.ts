import { describe, expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmployeeImporter from "@thomasfosterau/effect-biz/hr/EmployeeImporter";
import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as EmploymentContractImporter from "@thomasfosterau/effect-biz/hr/EmploymentContractImporter";
import * as PersonalRecord from "@thomasfosterau/effect-biz/hr/PersonalRecord";
import * as PersonalRecordImporter from "@thomasfosterau/effect-biz/hr/PersonalRecordImporter";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import * as TaxNumberImporter from "@thomasfosterau/effect-biz/hr/TaxNumberImporter";
import * as PositionImporter from "@thomasfosterau/effect-biz/hr/PositionImporter";
import type * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import { fieldsOf } from "../../src/internal/copying.ts";
import { as, day, decimal, money } from "../catalogue/fixtures.ts";
import { implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";
import { services } from "./fixtures.ts";

const host = Layer.effect(
  Parties.Parties,
  Effect.map(implementationOf<Parties.Service>("Parties"), Parties.Parties.of),
).pipe(Layer.provideMerge(services));

const uuid = (last: number) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
const [id, person, manager, department, position] = [
  uuid(1),
  uuid(2),
  uuid(3),
  uuid(4),
  uuid(5),
] as const;

/** An encryption that is never asked: the importer only carries it. */
const encryption = Encryption.Encryption.of({
  currentKey: Effect.succeed("none"),
  encrypt: () => Effect.die("It encrypted"),
  decrypt: () => Effect.die("It decrypted"),
});

/** What a row that names an employee alone comes to. */
const ids = { employee: id };

/** Reads a row of a file that has a column for each cell given, empty ones too. */
const read = (importer: Importer.Importer, cells: Importer.Cells) =>
  importer.read(
    Record.filter(cells, (cell) => cell !== ""),
    Record.keys(cells),
  );

/** The fields that are wrong with a row. */
const wrongWith = (importer: Importer.Importer, cells: Importer.Cells) =>
  Result.match(read(importer, cells), {
    onSuccess: (): ReadonlyArray<string> => [],
    onFailure: Array.map(({ field }) => Option.getOrElse(field, () => "")),
  });

/** What the services are asked when a row is saved, where each answers with `answer`. */
const saved = Effect.fnUntraced(function* (
  importer: Importer.Importer,
  cells: Importer.Cells,
  {
    ids: named = {},
    answer,
    isNew = false,
  }: { readonly ids?: Importer.Cells; readonly answer: unknown; readonly isNew?: boolean },
) {
  const standIn = yield* StandIn;
  yield* Ref.set(standIn.asked, []);
  yield* Ref.set(standIn.answer, answer);
  const reading = yield* Effect.fromResult(read(importer, cells));
  yield* (isNew ? Effect.asVoid(reading.create(named)) : reading.update(id, named)).pipe(as("ana"));

  return { asked: yield* Ref.get(standIn.asked), given: yield* Ref.get(standIn.given) };
});

layer(host)("importers of people", (it) => {
  describe("employees", () => {
    const row = { number: "E1", person: "p1", startsOn: "2026-01-05" };
    const stored = Effect.map(
      sampleOf(Employee.Employee),
      (sample) =>
        new Employee.Employee({ ...fieldsOf(sample), partyId: Party.PartyId.make(person) }),
    );

    it.effect("hires somebody where the file has them", () =>
      Effect.gen(function* () {
        const importer = yield* EmployeeImporter.employees;
        const { asked, given } = yield* saved(
          importer,
          { ...row, workLocation: "Sydney", position: "rep", manager: "E2", department: "" },
          { ids: { person, position, manager }, answer: yield* stored, isNew: true },
        );
        expect(asked).toEqual(["Employees.hire"]);
        // The department is left for the position to say.
        expect(given).toEqual([
          {
            partyId: person,
            number: "E1",
            startsOn: "2026-01-05",
            workLocation: "Sydney",
            positionId: Option.some(position),
            managerId: Option.some(manager),
          },
        ]);
      }),
    );

    it.effect("moves somebody only where the file says where they are", () =>
      Effect.gen(function* () {
        const importer = yield* EmployeeImporter.employees;
        const answer = yield* stored;
        const still = yield* saved(importer, row, { ids: { person }, answer });
        expect(still.asked).toEqual(["Employees.get", "Employees.update"]);

        const moved = yield* saved(
          importer,
          { ...row, department: "", manager: "" },
          { ids: { person }, answer },
        );
        expect(moved.asked.at(-1)).toBe("Employees.assign");
        expect(moved.given[1]).toEqual({ departmentId: Option.none(), managerId: Option.none() });
      }),
    );

    it.effect("knows a person by the party that theirs was merged into", () =>
      Effect.gen(function* () {
        const importer = yield* EmployeeImporter.employees;
        const answer = new Employee.Employee({
          ...fieldsOf(yield* stored),
          id: Employee.EmployeeId.make(person),
        });
        // The stand-in gives the survivor, whose id is the employee's party.
        const merged = yield* saved(importer, row, { ids: { person: manager }, answer });
        expect(merged.asked).toEqual(["Employees.get", "Parties.get", "Employees.update"]);

        const other = yield* Effect.flip(
          saved(importer, row, { ids: { person: manager }, answer: yield* stored }),
        );
        expect(other).toMatchObject({ code: "hr.employee-person-fixed" });
      }),
    );
  });

  describe("departments and positions", () => {
    it.effect("leaves what the file has no column for, and empties what it says is empty", () =>
      Effect.gen(function* () {
        const departments = yield* DepartmentImporter.departments;
        const positions = yield* PositionImporter.positions;
        const changes = Effect.fnUntraced(function* (
          importer: Importer.Importer,
          cells: Importer.Cells,
          named: Importer.Cells = {},
        ) {
          return (yield* saved(importer, cells, { ids: named, answer: { id } })).given[1];
        });
        expect(yield* changes(departments, { code: "a", name: "A" })).toEqual({ name: "A" });
        expect(yield* changes(departments, { code: "a", name: "A", parent: "" })).toEqual({
          name: "A",
          parentId: Option.none(),
        });
        expect(yield* changes(positions, { code: "a", title: "A" })).toEqual({ title: "A" });
        expect(
          yield* changes(
            positions,
            { code: "a", title: "A", budget: "1.5", department: "d", reportsTo: "" },
            { department },
          ),
        ).toEqual({
          title: "A",
          budget: decimal("1.5"),
          departmentId: Option.some(department),
          reportsToId: Option.none(),
        });
        const made = yield* saved(
          positions,
          { code: "a", title: "A", budget: "1.5" },
          { ids: { reportsTo: position }, answer: { id }, isNew: true },
        );
        expect(made.given).toEqual([{ title: "A", budget: decimal("1.5"), reportsToId: position }]);
      }),
    );
  });

  describe("contracts", () => {
    const row = {
      employee: "E1",
      startsOn: "2026-01-05",
      employmentType: "part-time",
      hoursPerWeek: "15",
      payRate: "31.25",
      payPer: "hour",
      currency: "AUD",
    };
    const terms: Omit<EmploymentContract.Terms, "region"> = {
      employmentType: "part-time",
      hours: {
        perWeek: decimal("15"),
        pattern: Option.some({
          firstWeek: day("2026-01-05"),
          weeks: [{ monday: decimal("7.5"), friday: decimal("7.5") }],
        }),
      },
      pay: {
        per: "hour",
        rate: money("31.25"),
        award: Option.some({ award: "MA000004", classification: "Level 2" }),
      },
      payCalendar: Option.none(),
      leaveProfile: Option.some("standard"),
      retirementFund: Option.none(),
      probationEndsOn: Option.none(),
      notice: Option.some({ count: 2, unit: "week" }),
    };
    const stored = (endsOn: EmploymentContract.EmploymentContract["endsOn"]) =>
      Effect.map(
        sampleOf(EmploymentContract.EmploymentContract),
        (sample) =>
          new EmploymentContract.EmploymentContract({
            ...fieldsOf(sample),
            startsOn: day("2026-01-05"),
            endsOn,
            terms: { ...terms, region: Option.none() },
            variations: [],
          }),
      );

    it.effect("starts a contract on what the row says", () =>
      Effect.gen(function* () {
        const importer = yield* EmploymentContractImporter.contracts;
        const { given } = yield* saved(
          importer,
          {
            ...row,
            endsOn: "2026-12-31",
            monday: "7.5",
            friday: "7.5",
            award: "MA000004",
            classification: "Level 2",
            leaveProfile: "standard",
            noticeCount: "2",
            noticeUnit: "week",
          },
          { ids, answer: { id }, isNew: true },
        );
        expect(given).toEqual([
          { employeeId: id, startsOn: "2026-01-05", endsOn: "2026-12-31", terms },
        ]);
      }),
    );

    it.effect("keeps the days, the award and the rest that a file says nothing of", () =>
      Effect.gen(function* () {
        const importer = yield* EmploymentContractImporter.contracts;
        const answer = yield* stored(Option.none());
        const raised = yield* saved(importer, { ...row, payRate: "33" }, { ids, answer });
        expect(raised.asked).toEqual(["EmploymentContracts.get", "EmploymentContracts.vary"]);
        expect(raised.given[1]).toEqual({
          effectiveFrom: "2026-01-05",
          changes: {
            employmentType: "part-time",
            hours: terms.hours,
            pay: { ...terms.pay, rate: money("33") },
          },
        });

        // The days of another number of hours are not known.
        const longer = yield* saved(importer, { ...row, hoursPerWeek: "20" }, { ids, answer });
        expect(longer.given[1]).toMatchObject({
          changes: { hours: { perWeek: decimal("20"), pattern: Option.none() } },
        });
      }),
    );

    it.effect("ends and reopens a contract only where the file has last days", () =>
      Effect.gen(function* () {
        const importer = yield* EmploymentContractImporter.contracts;
        const answer = yield* stored(Option.some(day("2026-06-30")));
        const last = (cells: Importer.Cells) =>
          Effect.map(saved(importer, { ...row, ...cells }, { ids, answer }), ({ asked }) =>
            asked.at(-1),
          );
        expect(yield* last({})).toBe("EmploymentContracts.vary");
        expect(yield* last({ endsOn: "2026-07-31" })).toBe("EmploymentContracts.end");
        expect(yield* last({ endsOn: "" })).toBe("EmploymentContracts.reopen");
      }),
    );

    it.effect("refuses terms that do not fit together, at the column to put right", () =>
      Effect.gen(function* () {
        const importer = yield* EmploymentContractImporter.contracts;
        const wrong = (cells: Importer.Cells) => wrongWith(importer, { ...row, ...cells });
        expect(wrong({})).toEqual([]);
        expect(wrong({ monday: "7.5" })).toEqual(["hoursPerWeek"]);
        expect(wrong({ award: "MA000004", noticeCount: "2" })).toEqual([
          "classification",
          "noticeCount",
        ]);
        expect(wrong({ endsOn: "2025-12-31" })).toEqual(["endsOn"]);
        expect(wrong({ payRate: "-1", noticeCount: "0.5" })).toEqual(["payRate", "noticeCount"]);
      }),
    );
  });

  describe("personal records", () => {
    it.effect("puts the file's contact before the others, in place of one of the same name", () =>
      Effect.gen(function* () {
        const importer = yield* PersonalRecordImporter.personalRecords;
        const stored = new PersonalRecord.PersonalRecord({
          ...fieldsOf(yield* sampleOf(PersonalRecord.PersonalRecord)),
          emergencyContacts: [
            { name: "Di", phone: "1" },
            { name: "Lee", phone: "2" },
          ],
        });
        const { given } = yield* saved(
          importer,
          {
            employee: "E1",
            dateOfBirth: "",
            contactName: "Lee",
            contactPhone: "3",
            contactRelationship: "Partner",
            contactEmail: "lee@example.com",
          },
          { ids, answer: Option.some(stored) },
        );
        expect(given[1]).toEqual({
          emergencyContacts: [
            { name: "Lee", phone: "3", relationship: "Partner", email: "lee@example.com" },
            { name: "Di", phone: "1" },
          ],
        });
        expect(wrongWith(importer, { employee: "E1", contactPhone: "3" })).toEqual(["contactName"]);
        expect(wrongWith(importer, { employee: "E1", contactName: "Lee" })).toEqual([
          "contactPhone",
        ]);

        const born = yield* saved(
          importer,
          { employee: "E1", dateOfBirth: "1990-02-03" },
          { ids, answer: Option.none(), isNew: true },
        );
        expect(born.given[1]).toEqual({ dateOfBirth: Option.some("1990-02-03") });
      }),
    );
  });

  describe("parties", () => {
    it.effect("tells an organisation from a person by the names it has", () =>
      Effect.gen(function* () {
        const importer = yield* PartyImporter.parties;
        const made = (cells: Importer.Cells) =>
          Effect.map(
            saved(importer, { id: "1", ...cells }, { answer: { id }, isNew: true }),
            ({ given }) => given[0],
          );
        expect(yield* made({ legalName: "Acme Pty Ltd", phone: "02 5550 1234" })).toEqual({
          details: new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] }),
          contactMechanisms: [{ kind: "phone", value: "02 5550 1234" }],
        });
        expect(
          yield* made({ kind: "person", legalName: "Acme", givenName: "Jo", familyName: "Roy" }),
        ).toEqual({
          details: new Party.Person({
            givenName: "Jo",
            familyName: Option.some("Roy"),
            preferredName: Option.none(),
          }),
          contactMechanisms: [],
        });
        expect(wrongWith(importer, { id: "1" })).toEqual(["givenName"]);
        expect(wrongWith(importer, { id: "1", kind: "organisation" })).toEqual(["legalName"]);
        expect(wrongWith(importer, { id: "1", givenName: "Jo", email: "jo" })).toEqual(["email"]);
      }),
    );

    it.effect("keeps trading names, and adds only the ways of reaching it that are new", () =>
      Effect.gen(function* () {
        const importer = yield* PartyImporter.parties;
        const answer = new Party.Party({
          ...fieldsOf(yield* sampleOf(Party.Party)),
          details: new Party.Organisation({ legalName: "Acme", tradingNames: ["Ace"] }),
          contactMechanisms: [
            new Party.ContactMechanism({
              id: Party.ContactMechanismId.make(id),
              kind: "phone",
              value: "1",
              purpose: Option.none(),
              isPreferred: true,
            }),
          ],
        });
        const row = { id: "1", legalName: "Acme Ltd", phone: "1" };
        const named = yield* saved(importer, row, { answer });
        expect(named.asked).toEqual(["Parties.get", "Parties.update"]);
        expect(named.given[1]).toEqual({
          details: new Party.Organisation({ legalName: "Acme Ltd", tradingNames: ["Ace"] }),
        });
        const reached = yield* saved(importer, { ...row, email: "hi@example.com" }, { answer });
        expect(reached.asked.at(-1)).toBe("Parties.addContactMechanism");
        expect(reached.given[1]).toEqual({
          kind: "email",
          value: "hi@example.com",
          makePreferred: true,
        });
      }),
    );
  });

  describe("tax numbers", () => {
    it.effect("sets and checks the number that the row has, in its scheme or the host's", () =>
      Effect.gen(function* () {
        const standIn = yield* StandIn;
        const importer = yield* TaxNumberImporter.taxNumbers({ scheme: "XX.TAX" });
        const row = { employee: "E1", value: "123" };
        const first = yield* saved(importer, row, { ids, answer: {}, isNew: true });
        expect(first.asked).toEqual(["TaxNumbers.set"]);
        expect(first.given[1]).toMatchObject({ scheme: "XX.TAX" });
        const other = yield* saved(importer, { ...row, scheme: "XX.OLD" }, { ids, answer: {} });
        expect(other.asked).toEqual(["TaxNumbers.set"]);
        expect(other.given[1]).toMatchObject({ scheme: "XX.OLD" });

        yield* Ref.set(standIn.asked, []);
        const reading = yield* Effect.fromResult(read(importer, row));
        const check = yield* Effect.fromOption(reading.check);
        yield* check(ids).pipe(as("ana"));
        expect(yield* Ref.get(standIn.asked)).toEqual(["TaxNumbers.check"]);
        expect((yield* Effect.flip(check(ids).pipe(as("lee"))))._tag).toBe("Forbidden");
      }).pipe(Effect.provideService(Encryption.Encryption, encryption)),
    );
  });
});
