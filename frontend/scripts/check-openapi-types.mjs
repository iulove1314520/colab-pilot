import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const frontendRoot = path.resolve(__dirname, '..')
const specPath = path.resolve(frontendRoot, '../contracts/openapi.json')
const generatedPath = path.resolve(frontendRoot, 'src/types/openapi.generated.ts')

if (!fs.existsSync(generatedPath)) {
  console.error(
    `Missing generated OpenAPI types at ${path.relative(frontendRoot, generatedPath)}. Run "npm run openapi:gen".`,
  )
  process.exit(1)
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'colab-pilot-openapi-'))
const tmpOutput = path.join(tmpDir, 'openapi.generated.ts')

try {
  const binName = process.platform === 'win32' ? 'openapi-typescript.cmd' : 'openapi-typescript'
  const binPath = path.resolve(frontendRoot, 'node_modules/.bin', binName)
  execFileSync(binPath, [specPath, '-o', tmpOutput], {
    cwd: frontendRoot,
    stdio: 'pipe',
  })

  const expected = fs.readFileSync(tmpOutput, 'utf8').replace(/\r\n/g, '\n')
  const actual = fs.readFileSync(generatedPath, 'utf8').replace(/\r\n/g, '\n')

  if (actual !== expected) {
    console.error(
      'OpenAPI generated types are out of date with contracts/openapi.json.\n' +
        'Run "npm run openapi:gen" in frontend/ and commit the updated src/types/openapi.generated.ts.',
    )
    process.exit(1)
  }

  console.log('OpenAPI generated types are up to date with contracts/openapi.json.')
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
