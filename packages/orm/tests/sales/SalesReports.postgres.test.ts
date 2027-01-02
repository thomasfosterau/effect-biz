import { postgres } from "../databases.ts";
import { salesReportsSuite } from "./salesReportsSuite.ts";

salesReportsSuite(postgres);
