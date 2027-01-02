/** Unit: who may say that a payee's account is right, and what it is after. */
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Inspectable from "effect/Inspectable";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { expect } from "vite-plus/test";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Accounts from "../../src/payables/internal/accounts.ts";
import * as PayablesSettings from "../../src/payables/PayablesSettings.ts";
import * as PayeeAccount from "../../src/payables/PayeeAccount.ts";
import * as Identifier from "../../src/Identifier.ts";
import { audit } from "../fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

it.effect("shows only how a new account's number ends, and has nobody's word for it yet", () =>
  Effect.gen(function* () {
    const sample = yield* sampleOf(PayeeAccount.PayeeAccount);
    const input = PayeeAccount.AddInput.make({
      payeeId: sample.payeeId,
      currency: sample.currency,
      details: Redacted.make({
        holder: "Clay Supplies",
        account: new Identifier.Identifier({ scheme: "TEST", value: "XX00123456789012" }),
      }),
    });
    const { next, events } = Accounts.added(input, { ...fieldsOf(sample), audit });
    expect([next.status, next.ending]).toEqual(["unverified", "9012"]);
    expect(Inspectable.toStringUnknown([next, events])).not.toMatch(/XX00|Clay/);
    expect(Redacted.value(Accounts.detailsOf(input)).bank).toEqual(Option.none());
  }),
);

it.effect("lets whoever entered an account verify it only where the host allows it", () =>
  Effect.gen(function* () {
    const account = new PayeeAccount.PayeeAccount({
      ...fieldsOf(yield* sampleOf(PayeeAccount.PayeeAccount)),
      audit,
    });
    const verifiedBy = (by: string, settings: PayablesSettings.Settings) =>
      Result.isSuccess(Accounts.verified(account, { at: audit.createdAt, by }, settings));
    const usual = yield* PayablesSettings.PayablesSettings;
    expect([
      verifiedBy(audit.createdBy, usual),
      verifiedBy("somebody else", usual),
      verifiedBy(audit.createdBy, { allowsOwnVerification: true }),
    ]).toEqual([false, true, true]);
  }),
);

it.effect("is never paid into again once it is retired, though it was verified", () =>
  Effect.gen(function* () {
    const account = new PayeeAccount.PayeeAccount({
      ...fieldsOf(yield* sampleOf(PayeeAccount.PayeeAccount)),
      verified: Option.none(),
      retired: Option.none(),
      audit,
    });
    const stamp = { at: audit.createdAt, by: "somebody else" };
    const usual = yield* PayablesSettings.PayablesSettings;
    const { next } = yield* Effect.fromResult(Accounts.verified(account, stamp, usual));
    expect([next.status, Accounts.retired(next, stamp).next.status]).toEqual([
      "verified",
      "retired",
    ]);
  }),
);
