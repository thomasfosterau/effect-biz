import { postgres } from "./databases.ts";
import { reportsSuite } from "./reportsSuite.ts";

reportsSuite(postgres);
