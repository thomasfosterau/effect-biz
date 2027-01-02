/** What reads and writes the rows of a company's ledger. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Period from "@thomasfosterau/effect-biz/ledger/Period";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import * as Revision from "@thomasfosterau/effect-biz/Revision";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type { BooksRow } from "./tables.js";

/** The revision of a row: its version. */
export const revisionOf = ({ audit }: Pick<Audit.Audited, "audit">): Revision.Revision =>
  Revision.Revision.make(`${audit.version}`);

/** What the keys of the journals that close a year begin with, and of those that take one back. */
export const closingKeys = { closes: "ledger/closes/", reopens: "ledger/reopens/" };

/** What a company has closed, from its row. */
export const booksOf = (row: BooksRow): Period.Books =>
  new Period.Books({
    ...Struct.omit(row, ["id", "audit"]),
    revision: Option.some(revisionOf(row)),
  });

/**
 * Reads a row of a company, at the revision given, if any. An id that is not
 * one of this store's, or is another company's, is `NotFound`.
 */
export const loader =
  <A extends Audit.Audited & { readonly companyId: Tenancy.CompanyId }, K extends string, R>(
    entity: string,
    {
      get,
    }: { readonly get: (id: K) => Effect.Effect<A, BizError.NotFound | BizError.Unavailable, R> },
    isOwn: (id: K) => boolean,
  ) =>
  (
    companyId: Tenancy.CompanyId,
    id: K,
    revision?: Revision.Revision,
  ): Effect.Effect<A, BizError.NotFound | BizError.ConcurrencyConflict | BizError.Unavailable, R> =>
    Effect.gen(function* () {
      const missing = new BizError.NotFound({ entity, id });
      if (!isOwn(id)) return yield* missing;
      const row = yield* get(id);
      if (row.companyId !== companyId) return yield* missing;

      const actual = revisionOf(row);
      return revision === undefined || revision === actual
        ? row
        : yield* new BizError.ConcurrencyConflict({ entity, id, expected: revision, actual });
    });

/** The order that a query of the ledger asks for, as one of its rows. */
export const sortOf = <A>(sort: ReadonlyArray<Query.Sort<A>> = []) =>
  Array.map(sort, ({ field, direction = "asc" }) => ({ field, direction }));
