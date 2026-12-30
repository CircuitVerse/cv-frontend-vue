import { describe, expect, it } from "vitest";
import { validateCanonicalJson } from "../src/data/validate";

// Other fields are missing on purpose: only timePeriod errors matter here
function timePeriodErrors(timePeriod: number): string[] {
  const { errors } = validateCanonicalJson({ projectMetadata: { timePeriod } });
  return errors.filter((error) => error.startsWith("/projectMetadata/timePeriod "));
}

describe("canonical timePeriod validation", () => {
  it.each([49, 2147483648])("rejects %d", (value) => {
    expect(timePeriodErrors(value)).toHaveLength(1);
  });

  it.each([50, 2147483647])("accepts %d", (value) => {
    expect(timePeriodErrors(value)).toEqual([]);
  });
});
