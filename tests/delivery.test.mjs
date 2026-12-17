import "./harness/register.mjs";
import { makeChecker } from "./harness/check.mjs";

const { check, done } = makeChecker();
const { deliveryFor, DEFAULT_ORDERING_RULES: R } = await import("../lib/orderRules.ts");

check("free delivery starts at 2 200", R.free_delivery_from === 2200);
check("below the threshold: 250 on the right bank, 300 on the left bank, 250 elsewhere", deliveryFor(1500, R, "right") === 250 && deliveryFor(1500, R, "left") === 300 && deliveryFor(1500, R, "other") === 250);
check("no zone chosen yet → the base fee", deliveryFor(1500, R) === 250 && deliveryFor(1500, R, "") === 250);
check("2 199 still pays, 2 200 is free — on either bank", deliveryFor(2199, R, "left") === 300 && deliveryFor(2199, R, "right") === 250 && deliveryFor(2200, R, "left") === 0 && deliveryFor(2200, R, "right") === 0);
check("2 000 is no longer enough", deliveryFor(2000, R, "right") === 250);

process.exit(done() ? 0 : 1);
