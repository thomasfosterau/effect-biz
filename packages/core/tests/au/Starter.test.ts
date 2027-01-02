/** Unit: what an Australian company starts with, in a ledger in memory and with stand-ins for its tax. */
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import { describe, expect } from "vite-plus/test";
import * as BizError from "../../src/BizError.ts";
import * as ChartOfAccounts from "../../src/au/ChartOfAccounts.ts";
import * as GstCodes from "../../src/au/GstCodes.ts";
import * as Starter from "../../src/au/Starter.ts";
import * as Authorization from "../../src/Authorization.ts";
import * as BillLedgerLink from "../../src/bills/LedgerLink.ts";
import * as InventoryLedgerLink from "../../src/inventory/LedgerLink.ts";
import * as ExchangeAccounts from "../../src/ledger/ExchangeAccounts.ts";
import * as WorkOrderLedgerLink from "../../src/manufacturing/LedgerLink.ts";
import * as PaymentLedgerLink from "../../src/payables/LedgerLink.ts";
import * as ReceiptLedgerLink from "../../src/receivables/LedgerLink.ts";
import * as InvoiceLedgerLink from "../../src/invoicing/LedgerLink.ts";
import type * as AccountMapping from "../../src/ledger/AccountMapping.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as Page from "../../src/Page.ts";
import * as Settings from "../../src/tax/Settings.ts";
import * as TaxAccounts from "../../src/tax/TaxAccounts.ts";
import * as TaxCode from "../../src/tax/TaxCode.ts";
import * as TaxCodes from "../../src/tax/TaxCodes.ts";
import * as TaxSettings from "../../src/tax/TaxSettings.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { audit } from "../fixtures.ts";
import { host, inCompany, newAccount } from "../ledger/fixtures.ts";
import { layerMappings, layerMemory } from "../ledger/provider.ts";
import { settingsOf } from "../tax/fixtures.ts";

const codes = Ref.makeUnsafe<ReadonlyArray<TaxCode.TaxCode>>([]);
const configured = Ref.makeUnsafe(Option.none<Settings.Settings>());

const tax = Layer.mergeAll(
  Layer.mock(TaxCodes.TaxCodes)({
    find: () => Effect.map(Ref.get(codes), (items) => ({ items, nextCursor: Option.none() })),
    create: ({ rates = [], ...input }) =>
      Effect.gen(function* () {
        const { length } = yield* Ref.get(codes);
        const made = new TaxCode.TaxCode({
          ...input,
          id: TaxCode.TaxCodeId.make(
            `0190a6e4-1c2d-7abc-8def-0000000001${String(length).padStart(2, "0")}`,
          ),
          companyId: yield* Tenancy.currentCompany,
          rates,
          audit,
        });
        yield* Effect.fromResult(TaxCode.checkRates(made));
        yield* Ref.update(codes, Array.append(made));

        return made;
      }),
  }),
  Layer.mock(TaxSettings.TaxSettings)({
    get: Ref.get(configured),
    configure: ({ rules = [] }) =>
      Effect.gen(function* () {
        yield* Effect.fromResult(Settings.checkRules(rules, yield* Ref.get(codes)));
        const next = settingsOf({ rules });
        yield* Ref.set(configured, Option.some(next));

        return next;
      }),
  }),
);

const services = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(Layer.mergeAll(tax, Authorization.layerPermissive, host)),
  Layer.provideMerge(
    Layer.effectDiscard(Effect.andThen(Ref.set(codes, []), Ref.set(configured, Option.none()))),
  ),
);

/** What is set up, by what changes if something is made twice. */
const counted = Effect.fnUntraced(function* () {
  const { items } = yield* Accounts.Accounts.use(({ find }) =>
    find({ archived: "include" }, { limit: Page.maxLimit }),
  );
  const { rules } = yield* AccountMappings.AccountMappings.use(({ mapping }) => mapping);

  return [items.length, rules.length, (yield* Ref.get(codes)).length];
});

layer(services, { buildPerTest: true })("starting a company", (it) => {
  it.effect("gives it accounts, a mapping and GST codes, once", () =>
    Effect.gen(function* () {
      yield* Starter.setUp;
      const all = [
        ChartOfAccounts.accounts.length,
        ChartOfAccounts.rules.length,
        Record.size(GstCodes.codes),
      ];
      expect(yield* counted()).toEqual(all);
      const before = yield* Ref.get(configured);
      yield* Starter.setUp;
      expect(yield* counted()).toEqual(all);
      expect(yield* Ref.get(configured)).toBe(before);
    }).pipe(inCompany),
  );

  it.effect("does without groups and parts of a cash flow where the ledger keeps none", () =>
    Effect.gen(function* () {
      const accounts = yield* Accounts.Accounts;
      const unsupported = new BizError.Unsupported({ service: "Accounts", feature: "this" });
      yield* Effect.provideService(Starter.setUpAccounts, Accounts.Accounts, {
        ...accounts,
        create: (input) =>
          input.isGroup === true || input.cashFlow !== undefined
            ? Effect.fail(unsupported)
            : accounts.create(input),
      });
      const leaves = Array.filter(ChartOfAccounts.accounts, ({ isGroup = false }) => !isGroup);
      expect((yield* counted()).slice(0, 2)).toEqual([leaves.length, ChartOfAccounts.rules.length]);
    }).pipe(inCompany),
  );

  it.effect("keeps what the company chose, and adds the rest", () =>
    Effect.gen(function* () {
      const own = yield* newAccount("9-1000", "income");
      const mappings = yield* AccountMappings.AccountMappings;
      const { revenue } = InvoiceLedgerLink.purposes;
      yield* mappings.set({ rules: [{ purpose: revenue, accountId: own.id }] });
      yield* Starter.setUpAccounts;
      const { accountId } = yield* mappings.resolve({ purpose: revenue });
      expect(accountId).toBe(own.id);
      const forServices = yield* mappings.resolve({
        purpose: revenue,
        facts: { productCategory: "services" },
      });
      expect(forServices.accountId).not.toBe(own.id);
    }).pipe(inCompany),
  );

  it.effect("makes nothing when a code is for something else", () =>
    Effect.gen(function* () {
      yield* newAccount("2-1310", "income");
      const [before] = yield* counted();
      const accounts = yield* Effect.flip(Starter.setUpAccounts);
      const taxCodes = yield* TaxCodes.TaxCodes;
      yield* taxCodes.create({ code: "export", name: "Mine", use: "purchases", kind: "exempt" });
      const gst = yield* Effect.flip(Starter.setUpTax);
      expect([accounts, gst]).toMatchObject([
        { code: "au.code-in-use" },
        { code: "au.code-in-use" },
      ]);
      expect(yield* counted()).toEqual([before, 0, 1]);
    }).pipe(inCompany),
  );
});

describe("the mapping", () => {
  // The chart writes the purposes out, so that it need not load the modules.
  it("has an account of a right kind for all that a module posts", () => {
    const needs: ReadonlyArray<AccountMapping.Need> = [
      ...TaxAccounts.needs,
      ...InvoiceLedgerLink.needs,
      ...BillLedgerLink.needs,
      ...InventoryLedgerLink.needs,
      ...ExchangeAccounts.needs,
      ...PaymentLedgerLink.needs,
      ...ReceiptLedgerLink.needs,
      ...WorkOrderLedgerLink.needs,
    ];
    const kindsOf = (purpose: string) =>
      Array.flatMap(ChartOfAccounts.rules, (rule) =>
        rule.purpose === purpose
          ? Array.flatMap(ChartOfAccounts.accounts, ({ code, kind, isGroup }) =>
              code === rule.account && isGroup !== true ? [kind] : [],
            )
          : [],
      );
    const wrong = Array.filter(needs, ({ purpose, kinds }) => {
      const given = kindsOf(purpose);
      return (
        !Array.isReadonlyArrayNonEmpty(given) ||
        Array.some(given, (kind) => !Array.contains(kinds, kind))
      );
    });
    expect(wrong).toEqual([]);
    const purposes = Array.map(needs, ({ purpose }) => purpose);
    expect(
      Array.filter(ChartOfAccounts.rules, ({ purpose }) => !Array.contains(purposes, purpose)),
    ).toEqual([]);
  });
});

describe("the code of a line", () => {
  const ids = Record.map(GstCodes.codes, ({ code }) => code);
  type Of = Pick<Settings.Rule, "use" | "treatment" | "category">;
  const codeOf = ({ use, treatment, category }: Of) =>
    Option.map(
      Settings.codeFor(
        Array.map(GstCodes.rules, ({ code, ...rule }) => ({
          ...rule,
          taxCodeId: TaxCode.TaxCodeId.make(
            `0190a6e4-1c2d-7abc-8def-${String(Record.keys(ids).indexOf(code)).padStart(12, "0")}`,
          ),
        })),
        {
          use,
          treatment: Option.fromUndefinedOr(treatment),
          category: Option.fromUndefinedOr(category),
        },
      ),
      (id) => Record.values(ids)[Number(id.slice(-12))],
    );

  it.each<readonly [string, Of]>([
    ["GST", { use: "sales", category: "standard" }],
    ["GST-FREE", { use: "sales", category: "gst-free" }],
    ["EXPORT", { use: "sales", treatment: "export", category: "gst-free" }],
    ["GST-FREE", { use: "sales", treatment: "export", category: "service" }],
    ["INPUT-TAXED", { use: "sales", treatment: "export", category: "input-taxed" }],
    ["GST-PAID", { use: "purchases" }],
    ["NO-GST-PAID-CAPITAL", { use: "purchases", treatment: "not-registered", category: "capital" }],
    ["NO-GST-PAID", { use: "purchases", treatment: "not-registered", category: "gst-free" }],
  ])("is %s for %o", (expected, line) => {
    expect(codeOf(line)).toEqual(Option.some(expected));
  });
});
