import { describe, expect, it } from "vitest";
import { bumpVersion, type ReleasePart } from "../../../scripts/release.ts";

describe("release version bumping", () => {
  it("bumps major minor and patch versions through the release entrypoint", () => {
    expect(bumpVersion("0.1.0", "major")).toBe("1.0.0");
    expect(bumpVersion("0.1.0", "minor")).toBe("0.2.0");
    expect(bumpVersion("0.1.0", "patch")).toBe("0.1.1");
    expect(bumpVersion("0.0.0", "minor")).toBe("0.1.0");
  });

  it("rejects versions and release parts that are not plain semver release input", () => {
    expect(() => bumpVersion("1.2", "patch")).toThrow("plain semver");
    expect(() => bumpVersion("1.2.3-rc.1", "patch")).toThrow("plain semver");
    expect(() => bumpVersion("1.2.3", "next" as ReleasePart)).toThrow("major, minor or patch");
  });
});
