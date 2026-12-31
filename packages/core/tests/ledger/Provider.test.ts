import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Layer from "effect/Layer";
import * as Testing from "../../src/ledger/Testing.ts";
import { asKim, asLee, host, inCompany } from "./fixtures.ts";
import { layerMappings, layerMemory } from "./provider.ts";

const providers = [
  { name: "that does everything", isLesser: false },
  { name: "that can do less", isLesser: true },
];

Array.forEach(providers, ({ name, isLesser }) =>
  layer(
    layerMappings.pipe(Layer.provideMerge(layerMemory({ isLesser })), Layer.provideMerge(host)),
    { buildPerTest: true },
  )(`The contract, on a provider ${name}`, (it) => {
    Array.forEach(Testing.contract({ denied: asLee, clerk: asKim }), (each) =>
      it.effect(each.name, () => inCompany(each.run)),
    );
    Array.forEach(Testing.mappingContract({ denied: asLee }), (each) =>
      it.effect(each.name, () => inCompany(each.run)),
    );
  }),
);
