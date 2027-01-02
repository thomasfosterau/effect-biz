/** What other modules read of a party, asking for no permission. */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { PartyStores } from "./stores.js";

type Parties = PartyStores["Service"]["parties"];

/**
 * The party with this id, or the one it ended up merged into, however many
 * merges ago: the id a module stores, and moves its own data to on
 * `party.merged`.
 */
export const survivorOf = (
  parties: Pick<Parties, "get">,
  id: Party.PartyId,
): Effect.Effect<Party.Party, BizError.NotFound | BizError.Unavailable, Tenancy.TenantContext> =>
  Effect.flatMap(parties.get(id), (party) =>
    Option.match(party.mergedInto, {
      onNone: () => Effect.succeed(party),
      onSome: (next) => survivorOf(parties, next),
    }),
  );

/** The parties merged into this one, however many merges ago. */
const mergedInto = (
  parties: Pick<Parties, "find">,
  id: Party.PartyId,
): Effect.Effect<
  ReadonlyArray<Party.PartyId>,
  BizError.Unavailable | BizError.ValidationError,
  Tenancy.TenantContext
> =>
  Effect.gen(function* () {
    const found = yield* everyPage((request) =>
      parties.find({ mergedInto: id, archived: "include" }, request),
    );
    const ids = Array.map(found, (party) => party.id);
    const earlier = yield* Effect.forEach(ids, (each) => mergedInto(parties, each), {
      concurrency: 1,
    });

    return Array.appendAll(ids, Array.flatten(earlier));
  });

/** The survivor of a party's merges, and every party merged into it. */
export const mergedWith = (parties: Pick<Parties, "find" | "get">) =>
  Effect.fnUntraced(function* (partyId: Party.PartyId) {
    const { id } = yield* survivorOf(parties, partyId);

    return Array.prepend(yield* mergedInto(parties, id), id);
  });
