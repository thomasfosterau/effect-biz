import { postgres } from "../databases.ts";
import { stockReportsSuite } from "./stockReportsSuite.ts";

stockReportsSuite(postgres);
