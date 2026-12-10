export function acceptsCiNode(version: string, expectedMajor: number): boolean {
  const [majorText, minorText] = version.split('.')
  const major = Number(majorText)
  const minor = Number(minorText)
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(expectedMajor)) {
    return false
  }
  if (major !== expectedMajor) {
    return false
  }
  if (major === 22 && minor < 13) {
    return false
  }
  return true
}

function main(): void {
  const versionFlag = process.argv.indexOf('--version')
  if (versionFlag !== -1) {
    const version = process.argv[versionFlag + 1] ?? ''
    const expected = Number(process.argv[versionFlag + 2])
    process.stdout.write(acceptsCiNode(version, expected) ? 'true\n' : 'false\n')
    return
  }
  const expected = Number(process.env.EXPECTED_NODE_MAJOR)
  if (!acceptsCiNode(process.versions.node, expected)) {
    console.error(`expected Node ${process.env.EXPECTED_NODE_MAJOR ?? ''}, got ${process.versions.node}`)
    process.exit(1)
  }
}

main()
