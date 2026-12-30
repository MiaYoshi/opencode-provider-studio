import { expect, test } from "bun:test"
import { nextVersion } from "../scripts/release.mjs"

test("release only for conventional changes and choose the largest bump across a push", () => {
  const bump = (...messages) => nextVersion("1.2.3", messages)
  expect(bump()).toBeUndefined()
  expect(
    bump("docs: new guide", "ci: check", "chore(release): v1.2.3", "Merge pull request #12\n\nfeat: ignored"),
  ).toBeUndefined()
  expect(bump("fix: 修复保存", "perf(web): faster", "test: coverage")).toBe("1.2.4")
  expect(bump("feat(tui): 新增快捷键", "fix: one more")).toBe("1.3.0")
  expect(bump("refactor(core)!: drop old schema", "feat: templates")).toBe("2.0.0")
  expect(bump("fix: change API\n\nBREAKING CHANGE: removed v1")).toBe("2.0.0")
  expect(bump("feat: change API\n\nBREAKING-CHANGE: removed v1")).toBe("2.0.0")
  expect(nextVersion("0.0.1", ["fix(package): include MIT license"])).toBe("0.0.2")
})
