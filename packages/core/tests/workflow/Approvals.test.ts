import { it } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import * as ApprovalPolicy from "../../src/workflow/ApprovalPolicy.ts";
import { aud, managerStep, storesMemory, user } from "./approvalFixtures.ts";
import { approvalsSuite } from "./approvalsSuite.ts";
import * as Sql from "./sql.ts";

approvalsSuite({ name: "in memory", stores: storesMemory });

const sqlite = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));
approvalsSuite({ name: "on SQLite", stores: Sql.approvalStores(sqlite) });

const batch = SqlUnitOfWork.layerBatch().pipe(
  Layer.provideMerge(Testing.layerBatch),
  Layer.provideMerge(Testing.layerSqlite),
);
approvalsSuite({ name: "on D1's batch commit", stores: Sql.approvalStores(batch) });

const currency = Currency.make("AUD");

describe("ruleFor", () => {
  const fits = (when: ApprovalPolicy.Conditions, attributes: ApprovalPolicy.Attributes) =>
    Option.isSome(ApprovalPolicy.ruleFor([{ name: "rule", when, steps: [] }], attributes));
  const range = {
    amount: { currency, from: Decimal.make("100"), below: Decimal.make("500") },
  };

  it.each([
    ["99.99", false],
    ["100", true],
    ["499.99", true],
    ["500", false],
    ["-250", true],
    ["-5000", false],
  ])("has bounds that %s is inside: %s", (amount, expected) => {
    expect(fits(range, { amount: aud(amount) })).toBe(expected);
  });

  it("never fits an amount in another currency, or a document without one", () => {
    const usd = Money.make(Decimal.make("250"), Currency.make("USD"));
    expect([fits(range, { amount: usd }), fits(range, {})]).toEqual([false, false]);
  });

  it("wants every condition, and one value of each list", () => {
    const when: ApprovalPolicy.Conditions = {
      costCentres: ["CC1"],
      requesterRoles: ["buyer", "lead"],
      categories: ["it"],
    };
    const fitting = { costCentre: "CC1", requesterRoles: ["lead"], categories: ["it", "food"] };
    expect(fits(when, fitting)).toBe(true);
    expect(fits(when, { ...fitting, costCentre: "CC2" })).toBe(false);
    expect(fits(when, { ...fitting, requesterRoles: [] })).toBe(false);
    expect(fits(when, { ...fitting, categories: ["food"] })).toBe(false);
  });
});

describe("a policy's rules", () => {
  const isRules = Schema.is(ApprovalPolicy.Rules);

  it("refuse what could never be right", () => {
    const rule = { name: "all", steps: [managerStep] };
    const kim = user("kim");
    expect(isRules([rule])).toBe(true);
    expect(isRules([])).toBe(false);
    expect(isRules([rule, rule])).toBe(false);
    const bound = Decimal.make("5");
    expect(isRules([{ ...rule, when: { amount: { currency, from: bound, below: bound } } }])).toBe(
      false,
    );
    const twice = { kind: "accounts", mode: "any", accounts: [kim, { ...kim }] };
    expect(isRules([{ ...rule, steps: [{ name: "Twice", approvers: twice }] }])).toBe(false);
  });
});
