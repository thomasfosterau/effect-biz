/**
 * What a `SqlError` means to a caller: a database that cannot be reached, or
 * is refusing work for now, is `BizError.Unavailable`; anything else (bad
 * SQL, a missing table, a broken constraint) is a defect.
 *
 * @internal
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

/** What a driver's error may carry: a code, a message, and a cause with one. */
const Described = Schema.Struct({
  code: Schema.optional(Schema.Unknown),
  message: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Struct({ message: Schema.optional(Schema.String) })),
});

const causeOf = (error: SqlError.SqlError) =>
  Schema.decodeUnknownOption(Described)(error.reason.cause);

/** The message texts of a failure: the error's, its reason's, and its cause's, two levels deep. */
export const messagesOf = (error: SqlError.SqlError): ReadonlyArray<string> =>
  Option.match(causeOf(error), {
    onNone: () => [error.message],
    onSome: (cause) =>
      Array.getSomes([
        Option.some(error.message),
        Option.fromNullishOr(cause.message),
        Option.fromNullishOr(cause.cause?.message),
      ]),
  });

/**
 * SQLSTATE classes the Postgres client leaves unclassified: insufficient
 * resources (53, too many connections), operator intervention (57P, a
 * shutdown or start-up) and system errors (58).
 */
const outageState = /^(?:53|57P|58)/;

/**
 * D1's transient errors, which its client does not classify: Cloudflare
 * documents them by message only.
 */
const outageMessage =
  /Network connection lost|D1 DB is overloaded|D1 DB .*was reset|caused object to be reset|reset because its code was updated|disconnected from primary|transient issue on remote node/;

const isUnclassifiedOutage = (error: SqlError.SqlError): boolean =>
  Option.exists(causeOf(error), ({ code }) => outageState.test(String(code))) ||
  Array.some(messagesOf(error), (message) => outageMessage.test(message));

/** Whether the database could not be reached, or could not do the work for now. */
export const isOutage = (error: SqlError.SqlError): boolean =>
  error.isRetryable ||
  error.reason._tag === "AuthenticationError" ||
  (error.reason._tag === "UnknownError" && isUnclassifiedOutage(error));

/**
 * Whether the database gave the transaction up and certainly rolled it back,
 * so running the command again is safe: the victim of a deadlock, or a
 * serialisation failure.
 */
export const isRolledBack = (error: SqlError.SqlError): boolean =>
  error.reason._tag === "DeadlockError" || error.reason._tag === "SerializationError";

/**
 * Fails with `Unavailable` for an outage, and dies with the error otherwise.
 * `Unavailable` keeps no cause, so the outage's kind is logged; never the
 * driver's message, which can quote a row.
 */
export const raise = (error: SqlError.SqlError): Effect.Effect<never, BizError.Unavailable> =>
  isOutage(error)
    ? Effect.logWarning("Database unavailable").pipe(
        Effect.annotateLogs({ reason: error.reason._tag }),
        Effect.andThen(Effect.fail(new BizError.Unavailable({ service: "Database" }))),
      )
    : Effect.die(error);
