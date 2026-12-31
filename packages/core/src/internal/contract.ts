/** What every contract suite is written with. */

import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";

/** Raised when an implementation breaks a rule of a contract. */
export class ContractFailure extends Schema.TaggedError<
  ContractFailure,
  { readonly brand: unique symbol }
>()("ContractFailure", {
  /** The case that failed. */
  case: Schema.String,
  /** The rule it broke, and how. */
  reason: Schema.String,
}) {
  /** A message built from the case and the reason. */
  override get message(): string {
    return `${this.case}: ${this.reason}`;
  }
}

/** One case of the contract: a name for the test runner and the effect that checks it. */
export interface Case<R> {
  /** What the case checks. */
  readonly name: string;
  /** Succeeds when the implementation keeps the rule; fails with a {@link ContractFailure}. */
  readonly run: Effect.Effect<void, ContractFailure, R>;
}

/** A broken rule, before the case's name is known. */
export class Unmet extends Schema.TaggedError<Unmet, { readonly brand: unique symbol }>()("Unmet", {
  reason: Schema.String,
}) {}

export const ensure = (condition: boolean, reason: string): Effect.Effect<void, Unmet> =>
  condition ? Effect.void : Effect.fail(new Unmet({ reason }));

/** Succeeds with the error when `self` fails with the tag `tag`; anything else is {@link Unmet}. */
export const failsWith = <A, E extends { readonly _tag: string }, R, const T extends E["_tag"]>(
  self: Effect.Effect<A, E, R>,
  tag: T,
  rule: string,
): Effect.Effect<Extract<E, { readonly _tag: T }>, Unmet, R> =>
  Effect.matchEffect(self, {
    onSuccess: () => Effect.fail(new Unmet({ reason: `${rule}: it succeeded` })),
    onFailure: (error) =>
      isTag(error, tag)
        ? Effect.succeed(error)
        : Effect.fail(new Unmet({ reason: `${rule}: it failed with ${error._tag}` })),
  });

const isTag = <E extends { readonly _tag: string }, const T extends string>(
  error: E,
  tag: T,
): error is Extract<E, { readonly _tag: T }> => Predicate.isTagged(error, tag);

/** What a case body may fail with: a broken rule, or an error it did not expect. */
export type Failure = Unmet | BizError.BizError;

/** The case's failure: its own rule broken, or an error it did not expect. */
export const failureOf = (name: string, error: Failure): ContractFailure =>
  new ContractFailure({
    case: name,
    reason: Schema.is(Unmet)(error) ? error.reason : `unexpected ${error._tag}: ${error.message}`,
  });
