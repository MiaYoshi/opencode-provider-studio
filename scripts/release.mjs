import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

export function nextVersion(previous, messages) {
  if (!/^\d+\.\d+\.\d+$/.test(previous)) throw Error(`Invalid release version: ${previous}`)
  let level = 0
  for (const message of messages) {
    const header = /^([a-z]+)(?:\([^()\r\n]+\))?(!)?:[ \t]+\S/.exec(message)
    if (!header) continue
    if (header[2] || /^BREAKING[ -]CHANGE:[ \t]+\S/m.test(message)) level = 3
    else if (header[1] === "feat") level = Math.max(level, 2)
    else if (["fix", "perf"].includes(header[1])) level = Math.max(level, 1)
  }
  if (!level) return
  const parts = previous.split(".").map(Number)
  parts[3 - level]++
  return parts.fill(0, 4 - level).join(".")
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trimEnd()

export function planRelease() {
  // 0.0.1 was published locally before the first release tag existed.
  const initial = "07a5a8a5a9bd37a22ae6a5b99007f116b2597970"
  const latest = git("tag", "--merged", "origin/main", "--sort=-version:refname", "--list", "v*")
    .split("\n")
    .find((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
  const base = latest ?? initial
  const head = git("rev-parse", "HEAD")
  if (git("merge-base", base, head) !== git("rev-list", "-1", base)) {
    console.log("Skipping an older run: the published version is already ahead of this commit.")
    return
  }
  const messages = git("log", "--format=%B", "-z", `${base}..${head}`).split("\0")
  return nextVersion(latest?.slice(1) ?? "0.0.1", messages)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = planRelease()
  console.log(version ? `Release opencode-provider-studio@${version}` : "No release needed")
  if (version && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`)
}
