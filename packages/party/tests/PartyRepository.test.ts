import { layer } from "@effect/vitest";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Testing from "@thomasfosterau/effect-biz/testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import * as Party from "../src/Party.ts";
import * as PartyRepository from "../src/PartyRepository.ts";
import { makeParty } from "./fixtures.ts";

const cases = Testing.repositoryContract({
  repository: Effect.service(PartyRepository.PartyRepository),
  make: makeParty(),
  change: (party) =>
    new Party.Party({ ...Struct.omit(party, ["displayName"]), displayName: "Renamed" }),
});

layer(Layer.merge(PartyRepository.layerMemory, Id.layerSequential), { buildPerTest: true })(
  "the repository contract over PartyRepository.layerMemory",
  (it) => {
    Arr.forEach(cases, (contractCase) => it.effect(contractCase.name, () => contractCase.run));
  },
);
