/** What `PaymentTerms` does, over its table. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as PaymentTermEvent from "@thomasfosterau/effect-biz/payment-terms/PaymentTermEvent";
import type * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import {
  everyPage,
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

/** What `PaymentTerms` calls. */
export const paymentTerms = Effect.fnUntraced(function* () {
  const repository = yield* Repository.make({
    table: (yield* tables).terms,
    entity: Entity.make(PaymentTerm.ENTITY, PaymentTerm.PaymentTerm),
    filterable: { code: "text", name: "text" },
    searchable: ["code", "name"],
  });
  const { transact, insert, change, generate, ...common } = lifecycle(yield* lifecycleTools, {
    entity: PaymentTerm.ENTITY,
    repository,
    events: PaymentTermEvent,
    payload: PaymentTermEvent.payloadOf,
  });

  /** The terms of a code, whatever its case: a tenant has few, so all are read. */
  const coded = (code: PaymentTerm.Code) =>
    Effect.map(
      everyPage((request) => repository.find({ archived: "include" }, request)),
      Array.findFirst((each) => String.toLowerCase(each.code) === String.toLowerCase(code)),
    );

  const implementation: PaymentTerms.Implementation = {
    ...common,
    named: (code) =>
      Effect.flatMap(coded(code), (found) =>
        Effect.fromOption(
          found,
          () =>
            new BizError.BusinessRuleViolation({
              code: "payment-terms.unknown-code",
              reason: `There are no payment terms ${code}`,
              details: Option.some({ code }),
            }),
        ),
      ),
    create: Effect.fnUntraced(function* ({ earlyPayment, ...input }) {
      const id = yield* generate(PaymentTerm.PaymentTermId);
      const audit = yield* Audit.created;
      const next = new PaymentTerm.PaymentTerm({
        id,
        ...input,
        earlyPayment: Option.fromUndefinedOr(earlyPayment),
        audit,
      });
      return yield* transact(
        Effect.gen(function* () {
          const taken = yield* coded(input.code);
          yield* refuseIf(
            Option.isSome(taken),
            () => new BizError.AlreadyExists({ entity: PaymentTerm.ENTITY, key: input.code }),
          );
          return yield* insert(next);
        }),
      );
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(new PaymentTerm.PaymentTerm(patched(current, input))),
      ),
  };
  return implementation;
});
