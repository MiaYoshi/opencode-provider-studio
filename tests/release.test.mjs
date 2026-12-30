import { expect, test } from "bun:test"
import { releaseVersion } from "../scripts/release.mjs"

test("accept stable tags that exactly match package.json", () => {
  expect(releaseVersion("refs/tags/v0.0.2", "0.0.2")).toBe("0.0.2")
  expect(releaseVersion("refs/tags/v12.30.456", "12.30.456")).toBe("12.30.456")
})

test("stop publication on a mismatched or missing package version", () => {
  for (const version of ["1.2.2", "1.2.4", "v1.2.3", "1.2.3-beta.1", "1.2.3+build", undefined]) {
    expect(() => releaseVersion("refs/tags/v1.2.3", version)).toThrow("does not match package.json")
  }
})

test("reject branch refs, commit messages, prereleases and malformed tags", () => {
  for (const ref of [
    undefined,
    "refs/heads/main",
    "refs/heads/v1.2.3",
    "refs/pull/2/merge",
    "release: 1.2.3",
    "refs/tags/1.2.3",
    "refs/tags/v1.2",
    "refs/tags/v1.02.3",
    "refs/tags/v1.2.3-beta.1",
    "refs/tags/v1.2.3+build",
    "refs/tags/v1.2.9007199254740992",
  ]) {
    expect(() => releaseVersion(ref, "1.2.3")).toThrow("Expected a stable release tag")
  }
})
