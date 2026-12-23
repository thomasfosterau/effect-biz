import { storesMemory } from "./fixtures.ts";
import { repositorySuite } from "./repositorySuite.ts";

repositorySuite({ name: "in memory", stores: storesMemory });
