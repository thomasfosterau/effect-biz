import * as Array from "effect/Array";
import * as Testing from "@thomasfosterau/effect-biz/ledger/Testing";
import { asKim, asLee } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

/** What any provider of a ledger is tested with. */
export const contractSuite = <E>(storage: Storage<E>): void =>
  suite("The contract", storage, (test) => {
    Array.forEach(Testing.contract({ denied: asLee, clerk: asKim }), ({ name, run }) =>
      test(name, () => run),
    );
    Array.forEach(Testing.mappingContract({ denied: asLee }), ({ name, run }) =>
      test(name, () => run),
    );
  });
