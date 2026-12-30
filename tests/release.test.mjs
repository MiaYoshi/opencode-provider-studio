import { expect, test } from "bun:test"
import { releaseVersion } from "../scripts/release.mjs"

test("the pushed tag supplies the exact npm version", () => {
  expect(releaseVersion("refs/tags/v0.0.2")).toBe("0.0.2")
  expect(releaseVersion("refs/tags/v12.30.456")).toBe("12.30.456")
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
    expect(() => releaseVersion(ref)).toThrow()
  }
})
