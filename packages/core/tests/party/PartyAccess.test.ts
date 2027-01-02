import { it } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as BizError from "../../src/BizError.ts";
import * as Id from "../../src/Id.ts";
import * as Party from "../../src/party/Party.ts";
import * as PartyAccess from "../../src/party/PartyAccess.ts";
import { as, newParty, person, withFields } from "./fixtures.ts";

const linked = Auth.Entity.ref("User", "u1");
const stranger = Auth.Entity.ref("User", "u2");
const partyId = (last: number) => Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`);
const valueOf = (id: string) => Auth.Entity.entityValue(Auth.Entity.ref("Party", id));

const relationship = (kind: Party.RelationshipKind, last: number, role?: string) =>
  new Party.Relationship({
    kind,
    partyId: partyId(last),
    role: Option.fromUndefinedOr(role),
    title: Option.none(),
  });

describe("the resolver of accounts", () => {
  it.effect("adds to the host's own entity the person and the organisations they speak for", () =>
    Effect.gen(function* () {
      const sam = withFields(yield* newParty(), {
        details: person("Sam", "Lee"),
        relationships: [
          relationship("contact-of", 2, PartyAccess.MANAGER),
          relationship("contact-of", 3),
          relationship("parent-of", 4),
        ],
      });
      const own = Auth.Entity.entity(linked, {
        attributes: { plan: "pro" },
        parents: [Auth.Entity.ref("Role", "member")],
      });
      const plain = Auth.Entity.entity(stranger, { attributes: { plan: "free" } });
      const linkedParty: PartyAccess.LinkedParty = ({ id }) =>
        Effect.succeed(id === "u1" ? Option.some(sam) : Option.none());

      const added = {
        party: valueOf(sam.id),
        contactOf: [valueOf(partyId(2)), valueOf(partyId(3))],
        managerOf: [valueOf(partyId(2))],
      };
      const base = Auth.Authorizer.memoryEntityResolver([own, plain]);
      expect(yield* PartyAccess.resolver(linkedParty, base).resolve([linked, stranger])).toEqual([
        { ...own, attributes: { plan: "pro", ...added } },
        plain,
      ]);
      // Without a resolver of the host's own, only what is linked is known.
      expect(yield* PartyAccess.resolver(linkedParty).resolve([linked, stranger])).toEqual([
        Auth.Entity.entity(linked, { attributes: added }),
      ]);
    }).pipe(Effect.provideService(Id.IdGenerator, { next: Effect.succeed(partyId(1)) }), as("ana")),
  );

  it.effect(
    "fails, so the decision is refused, without a tenant or when parties can't be read",
    () =>
      Effect.gen(function* () {
        const nobody = PartyAccess.resolver(() => Effect.succeedNone);
        expect(yield* Effect.flip(nobody.resolve([linked]))).toMatchObject({ _tag: "AuthError" });
        const broken = PartyAccess.resolver(() =>
          Effect.fail(new BizError.NotFound({ entity: "Party", id: "x" })),
        );
        expect(yield* Effect.flip(broken.resolve([linked]).pipe(as("ana")))).toMatchObject({
          _tag: "AuthError",
        });
      }),
  );
});
