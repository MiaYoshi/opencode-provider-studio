import { appendFileSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

export function releaseVersion(ref, packageVersion) {
  const match = /^refs\/tags\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(ref)
  if (!match || !match[1].split(".").every((part) => Number.isSafeInteger(Number(part)))) {
    throw Error("Expected a stable release tag such as v1.2.3")
  }
  if (match[1] !== packageVersion) {
    throw Error(`Release tag v${match[1]} does not match package.json version ${packageVersion}`)
  }
  return packageVersion
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  const version = releaseVersion(process.env.GITHUB_REF, pkg.version)
  console.log(`Release opencode-provider-studio@${version}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`)
}
