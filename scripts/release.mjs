import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

export function nextVersion(previous, message) {
  const title = message.split(/\r?\n/, 1)[0]
  if (!title.startsWith("release:")) return
  if (!/^\d+\.\d+\.\d+$/.test(previous)) throw Error(`Invalid release version: ${previous}`)
  const [major, minor, patch] = previous.split(".").map(Number)
  const target = title.slice("release:".length).trim().split(/\s+/, 1)[0]
  if (target === "major") return `${major + 1}.0.0`
  if (target === "minor") return `${major}.${minor + 1}.0`
  if (/^v?\d/.test(target)) {
    const version = target.replace(/^v/, "")
    if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version))
      throw Error(`Invalid version: ${target}`)
    const parts = version.split(".").map(Number)
    const diff = parts[0] - major || parts[1] - minor || parts[2] - patch
    if (!parts.every(Number.isSafeInteger) || diff <= 0)
      throw Error(`Expected a newer version than ${previous}`)
    return version
  }
  return `${major}.${minor}.${patch + 1}`
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trimEnd()

export function planRelease() {
  const message = git("log", "-1", "--format=%B", "HEAD")
  if (!message.startsWith("release:")) return
  const latest = git("tag", "--merged", "origin/main", "--sort=-version:refname", "--list", "v*")
    .split("\n")
    .find((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
  const head = git("rev-parse", "HEAD")
  if (latest) {
    const published = git("rev-list", "-1", latest)
    if (head === published || git("merge-base", published, head) !== published) return
  }
  // 0.0.1 was published locally before the first release tag existed.
  return nextVersion(latest?.slice(1) ?? "0.0.1", message)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = planRelease()
  console.log(version ? `Release opencode-provider-studio@${version}` : "No release needed")
  if (version && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`)
}
