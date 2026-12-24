import * as Arr from "effect/Array";
import * as Testing from "@thomasfosterau/effect-biz/ledger/Testing";
import { asLee } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

/** What any provider of a ledger is tested with. */
export const contractSuite = <E>(storage: Storage<E>): void =>
  suite("The contract", storage, (test) =>
    Arr.forEach(Testing.contract({ denied: asLee }), ({ name, run }) => test(name, () => run)),
  );
