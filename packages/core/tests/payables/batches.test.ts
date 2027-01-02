/** Unit: what a batch may pay, and what a payment does to what it pays. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Batches from "../../src/payables/internal/batches.ts";
import * as Rules from "../../src/payables/internal/rules.ts";
import * as Payable from "../../src/payables/Payable.ts";
import * as PayeeAccount from "../../src/payables/PayeeAccount.ts";
import * as Party from "../../src/party/Party.ts";
import * as Rate from "../../src/Rate.ts";
import * as ApprovalRequest from "../../src/workflow/ApprovalRequest.ts";
import { company, day, money, show } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const AUD = Currency.make("AUD");
const USD = Currency.make("USD");
const clay = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const kiln = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");
const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-0000000000${last}`;
const batchId = Payable.PaymentBatchId.make(idOf("b1"));
const paymentId = Payable.PaymentId.make(idOf("d1"));
const stamp = { at: audit.createdAt, by: "ana" };

/** A payable of 100 dollars, unless told otherwise. */
const payable = (last: string, fields: Partial<Parameters<typeof Rules.recorded>[0]> = {}) =>
  Effect.map(
    sampleOf(Payable.Payable),
    (sample) =>
      Rules.recorded({
        ...fieldsOf(sample),
        id: Payable.PayableId.make(idOf(last)),
        companyId: company,
        payeeId: clay,
        kind: "owed",
        currency: AUD,
        amount: money("100"),
        base: money("150"),
        date: day("2026-07-10"),
        ...fields,
      }).next,
  );

const account = (last: string, payeeId = clay) =>
  Effect.map(
    sampleOf(PayeeAccount.PayeeAccount),
    (sample) =>
      new PayeeAccount.PayeeAccount({
        ...fieldsOf(sample),
        id: PayeeAccount.PayeeAccountId.make(idOf(last)),
        payeeId,
        currency: AUD,
        status: "verified",
      }),
  );

const paying = (
  payables: Array.NonEmptyReadonlyArray<Payable.Payable>,
  accounts: ReadonlyArray<PayeeAccount.PayeeAccount>,
  {
    chosen = [],
    amount,
  }: { chosen?: ReadonlyArray<PayeeAccount.PayeeAccountId>; amount?: string } = {},
) =>
  Batches.paymentsOf(
    batchId,
    Array.map(payables, (each) => ({
      payable: each,
      amount: Option.map(Option.fromUndefinedOr(amount), (value) => money(value)),
    })),
    accounts,
    chosen,
    Array.map(payables, (_, index) => Payable.PaymentId.make(idOf(`d${index}`))),
  );

const refusal = (result: ReturnType<typeof paying>) =>
  Result.match(result, { onSuccess: () => "accepted", onFailure: ({ code }) => code });

const changesOf = (each: Payable.Payable) =>
  Effect.map(
    Effect.fromResult(Rules.entriesOf(each)),
    Array.map(({ key, on, amount }) => `${key.split(":")[0]} ${on} ${amount}`),
  );

const counterOf = ({ counter }: Rules.Moved) =>
  Option.map(counter, ({ kind, amount, date }) => `${kind} ${show(amount)} ${date}`);

describe("what a batch pays", () => {
  it.effect("is one payment a payee, less their credits", () =>
    Effect.gen(function* () {
      const paid = yield* Effect.fromResult(
        paying(
          [
            yield* payable("01"),
            yield* payable("02", { payeeId: kiln, amount: money("7") }),
            yield* payable("03", { kind: "credit", amount: money("30") }),
          ],
          [yield* account("e1"), yield* account("e2", kiln)],
        ),
      );
      expect([
        show(paid.total),
        ...Array.map(paid.payments, ({ amount, items }) => `${show(amount)} ${items.length}`),
      ]).toEqual(["77 AUD", "70 AUD 2", "7 AUD 1"]);
    }),
  );

  it.effect("is refused where a payee would be paid nothing, or something that isn't owed", () =>
    Effect.gen(function* () {
      const owed = yield* payable("01");
      const into = [yield* account("e1")];
      const credit = yield* payable("02", { kind: "credit" });
      const dollars = yield* payable("03", { currency: USD, amount: money("1", USD) });
      expect([
        refusal(paying([owed, credit], into)),
        refusal(paying([owed, owed], into)),
        refusal(paying([owed, dollars], into)),
        refusal(paying([Rules.held(owed, Option.none(), stamp).next], into)),
        refusal(paying([owed], into, { amount: "100.01" })),
        refusal(paying([owed], into, { amount: "0" })),
        refusal(paying([owed], into, { amount: "0.001" })),
        refusal(paying([owed], into, { amount: "100" })),
      ]).toEqual([
        "payables.nothing-to-pay",
        "payables.paid-twice",
        "payables.mixed-currencies",
        "payables.not-payable",
        "payables.wrong-amount",
        "payables.wrong-amount",
        "core.money-scale",
        "accepted",
      ]);
    }),
  );

  it.effect("is never in two batches at once", () =>
    Effect.gen(function* () {
      const owed = yield* payable("01");
      const into = [yield* account("e1")];
      const other = Payable.PaymentBatchId.make(idOf("b2"));
      const taken = (by: Payable.PaymentBatchId) =>
        Rules.taken(owed, { batchId: by, amount: owed.amount }).next;
      expect(taken(other).status).toBe("paying");
      expect(refusal(paying([taken(other)], into))).toBe("payables.not-payable");
      expect(refusal(paying([taken(batchId)], into))).toBe("accepted");
      // Only the batch that has it lets it go.
      expect(Rules.given(taken(other), batchId).next.status).toBe("paying");
      expect(Rules.given(taken(other), other).next.status).toBe("open");
    }),
  );

  it.effect("goes into the one account a payee has, or the one that is chosen", () =>
    Effect.gen(function* () {
      const owed = yield* payable("01");
      const [first, second] = [yield* account("e1"), yield* account("e2")];
      const others = yield* account("e3", kiln);
      expect(refusal(paying([owed], [others]))).toBe("payables.no-account");
      expect(refusal(paying([owed], [first, second]))).toBe("payables.no-account");
      const { payments } = yield* Effect.fromResult(
        paying([owed], [first, second], { chosen: [second.id] }),
      );
      expect(Array.map(payments, ({ accountId }) => accountId)).toEqual([second.id]);
    }),
  );
});

describe("what a module says is owed", () => {
  it("is so much of one currency, and as much of the company's own", () => {
    const check = (amounts: Array.NonEmptyReadonlyArray<string>, base: string, currency = AUD) =>
      Result.match(
        Rules.checkOwed(
          Array.map(amounts, (amount) => money(amount, currency)),
          money(base),
          AUD,
        ),
        { onSuccess: () => "accepted", onFailure: ({ code }) => code },
      );
    const mixed = Rules.checkOwed([money("1"), money("1", USD)], money("2"), AUD);
    expect([
      check(["30", "20"], "50"),
      check(["30", "20"], "75", USD),
      check(["30", "20"], "75"),
      check(["30", "0"], "30"),
      check(["30", "-20"], "10"),
      check(["0.001"], "0.001"),
      Result.isFailure(mixed),
      Result.isFailure(Rules.checkOwed([money("1", USD)], money("1", USD), AUD)),
    ]).toEqual([
      "accepted",
      "accepted",
      "payables.wrong-base",
      "payables.wrong-amount",
      "payables.wrong-amount",
      "core.money-scale",
      true,
      true,
    ]);
  });
});

describe("a payable that is paid", () => {
  const settle = (
    each: Payable.Payable,
    amount: string,
    { id = paymentId, on = day("2026-07-20") } = {},
  ) =>
    Effect.map(Effect.fromResult(Rules.baseOf(each, money(amount))), (base) =>
      Rules.settled(each, { batchId, paymentId: id, amount: money(amount), base, on }),
    );
  const second = Payable.PaymentId.make(idOf("d2"));
  const back = { paymentId, amount: money("100"), base: money("150") };

  it.effect("owes what is left, and all of it again when the payment comes back", () =>
    Effect.gen(function* () {
      const { next: part } = yield* settle(yield* payable("01"), "40");
      expect([part.status, show(part.outstanding)]).toEqual(["open", "60 AUD"]);
      const { next: whole } = yield* settle(part, "60", { id: second, on: day("2026-07-01") });
      expect([whole.status, show(whole.outstanding)]).toEqual(["settled", "0 AUD"]);

      const returned = Rules.reopened(whole, back, day("2026-07-25")).next;
      expect([returned.status, show(returned.outstanding)]).toEqual(["open", "40 AUD"]);
      expect(yield* changesOf(returned)).toEqual([
        "recorded 2026-07-10 10000",
        "paid 2026-07-20 -4000",
        "returned 2026-07-25 4000",
        // Never from before it was owed.
        "paid 2026-07-10 -6000",
      ]);
      const unknown = { ...back, paymentId: Payable.PaymentId.make(idOf("d9")) };
      expect(Rules.reopened(whole, unknown, day("2026-07-25")).events).toEqual([]);
    }),
  );

  it.effect("leaves nothing of its base amount, however it is split and whatever comes back", () =>
    Effect.gen(function* () {
      const basesOf = ({ settlements }: Payable.Payable) =>
        Array.map(Payable.settlementsOf({ settlements }), ({ base }) => show(base));
      const thirds = { amount: money("3"), base: money("0.10") };
      const { next: one } = yield* settle(yield* payable("01", thirds), "1");
      const { next: two } = yield* settle(one, "1", { id: second });
      const returned = Rules.reopened(two, back, day("2026-07-25")).next;
      const third = Payable.PaymentId.make(idOf("d3"));
      const { next: whole } = yield* settle(returned, "2", { id: third });
      expect([basesOf(two), basesOf(whole)]).toEqual([
        ["0.03 AUD", "0.04 AUD"],
        ["0.04 AUD", "0.06 AUD"],
      ]);
    }),
  );

  it.effect("leaves the payee in credit when its document is taken back", () =>
    Effect.gen(function* () {
      const { next: part } = yield* settle(yield* payable("01"), "40");
      const voided = Rules.cancelled(part, day("2026-07-22"), stamp);
      expect(counterOf(voided)).toEqual(Option.some("credit 40 AUD 2026-07-22"));
      expect(yield* changesOf(voided.next)).toEqual([
        "recorded 2026-07-10 10000",
        "paid 2026-07-20 -4000",
        "cancelled 2026-07-22 -6000",
      ]);
      const counter = yield* Effect.fromOption(voided.counter);
      const { next } = Rules.countering(voided.next, counter, {
        id: Payable.PayableId.make(idOf("09")),
        instalment: 1,
        audit,
      });
      expect([next.entityKind, next.entityId, show(next.base)]).toEqual([
        "Payable",
        part.id,
        "60 AUD",
      ]);

      const unpaid = Rules.cancelled(yield* payable("01"), day("2026-07-12"), stamp);
      expect(counterOf(unpaid)).toEqual(Option.none());
      // The bank pays it all the same, and then the money comes back.
      expect(counterOf(yield* settle(unpaid.next, "100"))).toEqual(
        Option.some("credit 100 AUD 2026-07-20"),
      );
      expect(counterOf(Rules.reopened(unpaid.next, back, day("2026-07-01")))).toEqual(
        Option.some("owed 100 AUD 2026-07-10"),
      );
    }),
  );
});

describe("a batch", () => {
  const newDraft = Effect.fnUntraced(function* () {
    const owed = yield* payable("01");
    const into = yield* account("e1");
    const paid = yield* Effect.fromResult(paying([owed], [into]));
    const { next } = Batches.created({
      ...paid,
      id: batchId,
      companyId: company,
      number: "PAY-1",
      payOn: day("2026-07-20"),
      audit,
    });
    const { next: taken } = Rules.taken(owed, { batchId, amount: owed.amount });

    return { batch: next, needs: { payables: [taken], accounts: [into] }, owed };
  });

  it.effect("is refused once what it pays, or where, isn't right any more", () =>
    Effect.gen(function* () {
      const { batch, needs, owed } = yield* newDraft();
      const { payables, accounts } = needs;
      const isRight = (changed: Partial<Batches.Needs>) =>
        Result.isSuccess(Batches.checked(batch, { ...needs, ...changed }));
      const retired = Array.map(
        accounts,
        (each) => new PayeeAccount.PayeeAccount({ ...fieldsOf(each), status: "retired" }),
      );
      const held = Array.map(payables, (each) => Rules.held(each, Option.none(), stamp).next);
      expect([
        isRight({}),
        isRight({ payables: [] }),
        isRight({ payables: [owed] }),
        isRight({ payables: held }),
        isRight({ accounts: retired }),
        isRight({ accounts: [yield* account("e1", kiln)] }),
      ]).toEqual([true, false, false, false, false, false]);
    }),
  );

  it.effect("tells the bank who is paid, where and for what, and remembers its first export", () =>
    Effect.gen(function* () {
      const payables = [
        yield* payable("01", { reference: "INV-1" }),
        yield* payable("02", { payeeId: kiln, reference: "K-9" }),
        yield* payable("03", { reference: "INV-3" }),
      ] as const;
      const { next: batch } = Batches.created({
        ...(yield* Effect.fromResult(
          paying(payables, [yield* account("e1"), yield* account("e2", kiln)]),
        )),
        id: batchId,
        companyId: company,
        number: "PAY-1",
        payOn: day("2026-07-20"),
        audit,
      });
      const details = yield* sampleOf(PayeeAccount.Details);
      const payees = Array.map(batch.payments, ({ payeeId }) => ({ ...details, holder: payeeId }));
      const file = Batches.fileOf(batch, payees);
      expect(
        Array.map(file.payments, ({ payee, amount, references }) => [
          payee.holder,
          show(amount),
          references,
        ]),
      ).toEqual([
        [clay, "200 AUD", ["INV-1", "INV-3"]],
        [kiln, "100 AUD", ["K-9"]],
      ]);

      const { next: first } = Batches.exported(batch, stamp);
      const { next: again } = Batches.exported(first, { ...stamp, by: "ben" });
      expect(Option.map(again.exported, ({ by }) => by)).toEqual(Option.some("ana"));
    }),
  );

  it.effect("takes only the decision that it waits for", () =>
    Effect.gen(function* () {
      const { batch } = yield* newDraft();
      const requestId = ApprovalRequest.RequestId.make(idOf("f1"));
      const other = ApprovalRequest.RequestId.make(idOf("f2"));
      const waiting = Batches.submitted(batch, { ...stamp, requestId }).next;
      const ruled = (outcome: Batches.Verdict["outcome"], id = requestId) =>
        Batches.ruled(waiting, { requestId: id, outcome }, stamp).next.status;
      expect([
        waiting.status,
        ruled("approved", other),
        ruled("approved"),
        ruled("rejected"),
        ruled("withdrawn"),
      ]).toEqual(["submitted", "submitted", "approved", "draft", "draft"]);
    }),
  );

  it.effect("costs what all of its payments come to at the rate that it was paid at", () =>
    Effect.gen(function* () {
      const dollar = { currency: USD, amount: money("0.05", USD), base: money("0.07") };
      const payables = [
        yield* payable("01", dollar),
        yield* payable("02", { ...dollar, payeeId: kiln }),
      ] as const;
      const accounts = [yield* account("e1"), yield* account("e2", kiln)];
      const { next } = Batches.created({
        ...(yield* Effect.fromResult(paying(payables, accounts))),
        id: batchId,
        companyId: company,
        number: "PAY-1",
        payOn: day("2026-07-20"),
        audit,
      });
      const input = { rate: new Rate.Rate({ value: Decimal.make("1.5") }) };
      const rate = yield* Effect.flatMap(
        Effect.fromResult(Batches.rateOf(next, input, AUD)),
        Effect.fromOption,
      );
      const { next: paid } = yield* Effect.fromResult(
        Batches.completed(next, input, { payables, rate }, stamp),
      );
      const shown = Option.match({ onNone: () => "nothing", onSome: show });
      // Each alone would be 0.08, and the bank took 0.15 for both.
      expect(
        Array.map(paid.payments, ({ base, items }) => [
          shown(base),
          ...Array.map(items, (item) => shown(item.base)),
        ]),
      ).toEqual([
        ["0.08 AUD", "0.07 AUD"],
        ["0.07 AUD", "0.07 AUD"],
      ]);
      expect(Result.isFailure(Batches.rateOf(next, input, USD))).toBe(true);
    }),
  );

  it.effect("names a payment that it has, and that was made, to say what came of it", () =>
    Effect.gen(function* () {
      const { batch, needs } = yield* newDraft();
      const { id } = Array.headNonEmpty(batch.payments);
      const same = { from: AUD, to: AUD, on: batch.payOn };
      const at = { ...needs, rate: yield* Effect.fromResult(ExchangeRate.answer([], same)) };
      const unknown = { paymentId: Payable.PaymentId.make(idOf("d9")) };
      const codeOf = <A>(result: Result.Result<A, { readonly code: string }>) =>
        Result.match(result, { onSuccess: () => "accepted", onFailure: ({ code }) => code });
      expect(codeOf(Batches.completed(batch, { rejected: [unknown] }, at, stamp))).toBe(
        "payables.unknown-payment",
      );
      expect(codeOf(Batches.returned(batch, unknown, day("2026-07-21")))).toBe(
        "payables.unknown-payment",
      );
      const { next } = yield* Effect.fromResult(
        Batches.completed(batch, { rejected: [{ paymentId: id, reason: "Closed" }] }, at, stamp),
      );
      expect(codeOf(Batches.returned(next, { paymentId: id }, day("2026-07-21")))).toBe(
        "payables.payment-not-paid",
      );

      const { next: made } = yield* Effect.fromResult(Batches.completed(batch, {}, at, stamp));
      const back = Batches.returned(made, { paymentId: id }, day("2026-07-21"));
      const { decision } = yield* Effect.fromResult(back);
      expect(
        Array.map(decision.next.payments, ({ outcome, on }) => [outcome, Option.getOrNull(on)]),
      ).toEqual([["returned", "2026-07-21"]]);
      // It comes back once.
      expect(codeOf(Batches.returned(decision.next, { paymentId: id }, day("2026-07-22")))).toBe(
        "payables.payment-not-paid",
      );
    }),
  );
});
