/** What reads and writes the rows of a company's ledger. */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Revision from "@thomasfosterau/effect-biz/Revision";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";

/** The revision of a row: its version. */
export const revisionOf = ({ audit }: Pick<Audit.Audited, "audit">): Revision.Revision =>
  Revision.Revision.make(`${audit.version}`);

/**
 * Reads a row of a company, at the revision given, if any. An id that is not
 * one of this store's, or is another company's, is `NotFound`.
 */
export const loader =
  <A extends Audit.Audited & { readonly companyId: Tenancy.CompanyId }, K extends string>(
    entity: string,
    { get }: Pick<Repository.Port<A, K>, "get">,
    isOwn: (id: K) => boolean,
  ) =>
  (
    companyId: Tenancy.CompanyId,
    id: K,
    revision?: Revision.Revision,
  ): Effect.Effect<
    A,
    BizError.NotFound | BizError.ConcurrencyConflict | BizError.Unavailable,
    Tenancy.TenantContext
  > =>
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
  Arr.map(sort, ({ field, direction = "asc" }) => ({ field, direction }));
