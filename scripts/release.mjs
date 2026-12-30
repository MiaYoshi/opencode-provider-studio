import { appendFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

export function releaseVersion(ref) {
  const match = /^refs\/tags\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(ref)
  if (!match || !match[1].split(".").every((part) => Number.isSafeInteger(Number(part)))) {
    throw Error("Expected a stable release tag such as v1.2.3")
  }
  return match[1]
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = releaseVersion(process.env.GITHUB_REF)
  console.log(`Release opencode-provider-studio@${version}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`)
}
