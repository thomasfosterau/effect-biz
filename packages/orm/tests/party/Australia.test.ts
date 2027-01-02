/** Integration: a tax file number goes through the parties' commands without reaching an error or an event. */
import { layer } from "@effect/vitest";
import * as Australia from "@thomasfosterau/effect-biz/au/Australia";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import { expect } from "vite-plus/test";
import { as, person, takeEvents } from "../../../core/tests/party/fixtures.ts";
import { sqlite } from "../databases.ts";
import { servicesOn } from "./stores.ts";

const services = servicesOn(sqlite.database, Authorization.layerPermissive, [Australia.locale]);

layer(services)("a tax file number given to a party", (it) => {
  const withTaxNumber = (value: string) =>
    Effect.flatMap(Parties.Parties, (parties) =>
      parties.create({
        details: person("Ana", "Example"),
        identifiers: [new Identifier.Identifier({ scheme: "AU.TFN", value })],
      }),
    ).pipe(as("ana"));

  it.effect("is in no error and no event", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(Effect.sandbox(withTaxNumber("123 456 789")));
      const shown = [Cause.pretty(refused), Formatter.format(refused)].join();
      expect(shown).toContain("Not a valid AU.TFN");
      expect(shown).not.toMatch(/123\s?456/);

      const party = yield* withTaxNumber("123 456 782");
      expect(party.identifiers[0]?.value).toBe("123456782");
      const taken = yield* Effect.flip(withTaxNumber("123456782"));
      const events = yield* as("ana")(takeEvents());
      expect(events.length).toBeGreaterThan(0);
      expect(Formatter.format([taken, events])).not.toContain("123456782");
    }),
  );
});
