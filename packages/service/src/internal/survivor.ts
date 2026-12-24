import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import type * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** The party with this id, or the one it ended up merged into, however many merges ago. */
export const survivorOf = (
  parties: PartyRepository.PartyRepository["Service"],
  id: Party.PartyId,
): Effect.Effect<Party.Party, BizError.NotFound | BizError.Unavailable, Tenancy.TenantContext> =>
  Effect.flatMap(parties.get(id), (party) =>
    Option.match(party.mergedInto, {
      onNone: () => Effect.succeed(party),
      onSome: (next) => survivorOf(parties, next),
    }),
  );
