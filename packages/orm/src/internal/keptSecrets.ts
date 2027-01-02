/** How a command keeps a secret in the host's `SecretStore`, and its reference in a record. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

const isUnavailable = Schema.is(BizError.Unavailable);

/** Whether a commit that failed may still have been applied. */
const mayHaveCommitted = <E>(exit: Exit.Exit<unknown, E>): boolean =>
  Option.exists(Exit.findErrorOption(exit), isUnavailable);

/** What keeps secrets of one kind: `"A tax number"`, for the log. */
export const keptSecrets = (
  kind: string,
  secrets: SecretStore.SecretStore["Service"],
  ids: Id.IdGenerator["Service"],
) => ({
  /** Stores a value under a new reference, and then commits the reference. */
  keep: Effect.fnUntraced(function* <A, E, R>(
    value: Redacted.Redacted,
    commit: (reference: SecretStore.SecretRef) => Effect.Effect<A, E, R>,
  ) {
    const reference = yield* Effect.provideService(SecretStore.newRef, Id.IdGenerator, ids);
    const discard = Effect.ignore(secrets.delete(reference));
    // Uninterruptible from the end of `put` to the end of the commit, so that neither is left alone.
    return yield* Effect.uninterruptibleMask((restore) =>
      restore(secrets.put(reference, value)).pipe(
        Effect.onError(() => discard),
        Effect.andThen(
          Effect.onExit(commit(reference), (exit) =>
            Exit.isSuccess(exit)
              ? Effect.void
              : mayHaveCommitted(exit)
                ? Effect.logWarning(`${kind} is in the secret store, and may be on no record`, {
                    reference,
                  })
                : discard,
          ),
        ),
      ),
    );
  }),
  /** Deletes what records no longer name. The host is told of what is left. */
  drop: (references: ReadonlyArray<SecretStore.SecretRef>) =>
    Effect.forEach(
      references,
      (reference) =>
        Effect.catchTag(secrets.delete(reference), "Unavailable", () =>
          Effect.logWarning(`${kind} that was replaced is still in the secret store`, {
            reference,
          }),
        ),
      { concurrency: 1, discard: true },
    ),
});
