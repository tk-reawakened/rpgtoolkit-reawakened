// Plain-data fixtures that must remain invalid because each value is not
// JSON (G1.2, AD-7). `contracts.types.ts` includes this file in the test
// typecheck, and each directive requires its value to remain rejected.
import type { AssertPlainData, PlainData } from "../../../src/index.ts";

// @ts-expect-error a function is not plain data
export type FnIsNotPlainData = AssertPlainData<() => number>;

// @ts-expect-error undefined is not plain data
export type UndefinedIsNotPlainData = AssertPlainData<undefined>;

// @ts-expect-error Map is not plain data
export type MapIsNotPlainData = AssertPlainData<Map<string, number>>;

class Holder {
  value = 1;
  read(): number {
    return this.value;
  }
}

// @ts-expect-error class instances are not plain data
export type ClassIsNotPlainData = AssertPlainData<Holder>;

// @ts-expect-error a function value is not plain data
export const functionValue: PlainData = () => 1;
