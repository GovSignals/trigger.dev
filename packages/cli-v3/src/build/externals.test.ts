import { describe, expect, it } from "vitest";
import { alwaysExternal } from "@trigger.dev/core/v3/build";
import { forcedExternalRegexSource } from "./externals.js";

describe("forcedExternalRegexSource", () => {
  it.each([
    ["import-in-the-middle", "^import\\-in\\-the\\-middle$"],
    ["header-generator", "^header\\-generator$"],
    ["@prisma/client", "^@prisma\\/client$"],
    ["foo.bar", "^foo\\.bar$"],
  ])("matches minimatch makeRe output for %s", (name, expected) => {
    expect(forcedExternalRegexSource(name)).toBe(expected);
  });

  it("matches only the exact package name", () => {
    for (const name of alwaysExternal) {
      const filter = new RegExp(`^${name}$|${forcedExternalRegexSource(name)}`);
      expect(filter.test(name)).toBe(true);
      expect(filter.test(`${name}/sub`)).toBe(false);
      expect(filter.test(`x${name}`)).toBe(false);
    }
  });
});
