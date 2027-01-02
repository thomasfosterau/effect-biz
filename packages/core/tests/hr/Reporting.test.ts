/** Unit: the one rule of who reports to whom. */
import { describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import { expect } from "vite-plus/test";
import * as Department from "../../src/hr/Department.ts";
import * as Employee from "../../src/hr/Employee.ts";
import * as Position from "../../src/hr/Position.ts";
import * as Reporting from "../../src/hr/Reporting.ts";

const uuid = (kind: number, name: string) =>
  `0190a6e4-1c2d-7abc-8def-${kind.toString(16).padStart(4, "0")}${Array.fromIterable(name)
    .map((letter) => letter.charCodeAt(0).toString(16))
    .join("")
    .padStart(8, "0")}`;
const employee = (name: string) => Employee.EmployeeId.make(uuid(1, name));
const department = (name: string) => Department.DepartmentId.make(uuid(2, name));
const position = (name: string) => Position.PositionId.make(uuid(3, name));

interface Place {
  readonly in?: string;
  readonly holds?: string;
  readonly under?: string;
}

const person = (name: string, place: Place = {}) => ({
  name,
  id: employee(name),
  departmentId: Option.map(Option.fromUndefinedOr(place.in), department),
  positionId: Option.map(Option.fromUndefinedOr(place.holds), position),
  managerId: Option.map(Option.fromUndefinedOr(place.under), employee),
});

const part = (name: string, head?: string, parent?: string) => ({
  id: department(name),
  headId: Option.map(Option.fromUndefinedOr(head), employee),
  parentId: Option.map(Option.fromUndefinedOr(parent), department),
});

const job = (name: string, above?: string) => ({
  id: position(name),
  reportsToId: Option.map(Option.fromUndefinedOr(above), position),
});

const names = Array.map(Struct.get<{ readonly name: string }, "name">("name"));

/** Who everybody above somebody is, in a small business with a few changes. */
const above = (people: Parameters<typeof names>[0] & ReadonlyArray<ReturnType<typeof person>>) => {
  const lookup = Reporting.lookupIn({
    employees: people,
    departments: [
      part("all", "ceo"),
      part("sale", "ana", "all"),
      part("shop", "kim", "sale"),
      part("self", "ceo", "sel2"),
      part("sel2", "ana"),
    ],
    positions: [job("boss"), job("lead", "boss"), job("sell", "lead"), job("free")],
  });
  return (name: string) =>
    Effect.flatMap(
      Effect.fromOption(Array.findFirst(people, (each) => each.name === name)),
      (self) => Reporting.managersOf(lookup, self),
    ).pipe(Effect.map(names), Effect.orDie);
};

const ceo = person("ceo", { in: "all" });
const ana = person("ana", { in: "sale" });
const kim = person("kim", { in: "shop" });

describe("who reports to whom", () => {
  it.effect("is the head of their department, and a head answers to the one above", () =>
    Effect.gen(function* () {
      const of = above([ceo, ana, kim, person("lee", { in: "shop" })]);
      expect(yield* of("lee")).toEqual(["kim", "ana", "ceo"]);
      expect(yield* of("kim")).toEqual(["ana", "ceo"]);
      expect(yield* of("ceo")).toEqual([]);
    }),
  );

  it.effect("follows somebody to another department", () =>
    Effect.gen(function* () {
      const of = above([ceo, ana, kim, person("lee", { in: "sale" })]);
      expect(yield* of("lee")).toEqual(["ana", "ceo"]);
    }),
  );

  it.effect("passes over a head, a manager or a holder who has left", () =>
    Effect.gen(function* () {
      const lee = person("lee", { in: "shop", holds: "sell", under: "gone" });
      expect(yield* above([ceo, ana, lee])("lee")).toEqual(["ana", "ceo"]);
    }),
  );

  it.effect("is whoever holds the position above, before any head", () =>
    Effect.gen(function* () {
      const lee = person("lee", { in: "shop", holds: "sell" });
      const mia = person("mia", { holds: "lead" });
      const zed = person("zed", { holds: "boss" });
      expect(yield* above([ceo, ana, kim, mia, zed, lee])("lee")).toEqual(["mia", "zed"]);
      // The position above is vacant.
      expect(yield* above([ceo, ana, kim, zed, lee])("lee")).toEqual(["zed"]);
      // It does not say which of two is meant.
      const two = [mia, person("max", { holds: "lead" })];
      expect(yield* above([ceo, ana, kim, ...two, lee])("lee")).toEqual(["kim", "ana", "ceo"]);
    }),
  );

  it.effect("is first of all whoever they were told to report to", () =>
    Effect.gen(function* () {
      const lee = person("lee", { in: "shop", holds: "sell", under: "ceo" });
      const mia = person("mia", { holds: "lead" });
      expect(yield* above([ceo, ana, kim, mia, lee])("lee")).toEqual(["ceo"]);
    }),
  );

  it.effect("ends where two answer to each other", () =>
    Effect.gen(function* () {
      const boss = person("ceo", { in: "sel2" });
      const head = person("ana", { in: "self" });
      const of = above([boss, head, person("lee", { in: "self" })]);
      expect(yield* of("lee")).toEqual(["ceo", "ana"]);
    }),
  );

  it.effect("counts as a report only whoever answers to them directly", () =>
    Effect.gen(function* () {
      const people = [ceo, ana, kim, person("lee", { in: "shop", under: "ana" })];
      const lookup = Reporting.lookupIn({
        employees: people,
        departments: [part("all", "ceo"), part("sale", "ana", "all"), part("shop", "kim", "sale")],
        positions: [],
      });
      expect(names(yield* Reporting.reportsIn(lookup, people, ana.id))).toEqual(["kim", "lee"]);
    }),
  );
});
