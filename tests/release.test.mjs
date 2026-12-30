import { expect, test } from "bun:test"
import { nextVersion } from "../scripts/release.mjs"

test("only a literal release: prefix on the head commit title can publish", () => {
  for (const message of [
    "",
    "fix: bug",
    "perf(web): fast",
    "feat!: new API",
    "docs: release: 1.2.4",
    "ci: test\n\nrelease: major",
    "chore(release): v1.2.3",
    "Release: patch",
    " release: minor",
    "release(web): test",
  ]) {
    expect(nextVersion("1.2.3", message)).toBeUndefined()
  }
})

test("release: defaults to a patch or accepts a version or explicit bump", () => {
  const bump = (title) => nextVersion("1.2.3", title)
  expect(bump("release:")).toBe("1.2.4")
  expect(bump("release: 修复保存")).toBe("1.2.4")
  expect(bump("release: minor")).toBe("1.3.0")
  expect(bump("release: major")).toBe("2.0.0")
  expect(bump("release: v1.5.0")).toBe("1.5.0")
  expect(nextVersion("0.0.1", "release: 0.0.2")).toBe("0.0.2")
  for (const version of ["1.2.3", "1.2.1", "v1.02.4", "1.3", "1.2.4-beta"]) {
    expect(() => bump(`release: ${version}`)).toThrow()
  }
})
