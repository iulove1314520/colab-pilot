#!/usr/bin/env node
/**
 * Post-build bundle hygiene gate.
 * Verifies frontend/dist/ contains built JS assets and zero references to
 * retired mock engine modules or test fixtures.
 */
import fs from 'node:fs'
import path from 'node:path'

const DIST_DIR = path.resolve(process.cwd(), 'dist')
const FORBIDDEN_TOKENS = [
  'mockEngine',
  'mockData',
  'apiFetchMock',
  'test/fixtures',
  'VITE_USE_MOCK',
  'IS_MOCK_MODE',
]

function collectFiles(dir) {
  const results = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectFiles(full))
    } else if (/\.(js|mjs|html)$/i.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

if (!fs.existsSync(DIST_DIR)) {
  console.error(`Bundle hygiene check failed: ${DIST_DIR} does not exist. Run "npm run build" first.`)
  process.exit(1)
}

const files = collectFiles(DIST_DIR)
const jsFiles = files.filter((f) => /\.(js|mjs)$/i.test(f))
if (jsFiles.length === 0) {
  console.error(`Bundle hygiene check failed: no JS bundle files found in ${DIST_DIR}.`)
  process.exit(1)
}

const violations = []
for (const file of files) {
  const rel = path.relative(DIST_DIR, file).replace(/\\/g, '/')
  const content = fs.readFileSync(file, 'utf8')
  for (const token of FORBIDDEN_TOKENS) {
    if (content.includes(token)) {
      violations.push(`${rel} contains forbidden token "${token}"`)
    }
  }
}

if (violations.length > 0) {
  console.error('Bundle hygiene check failed:')
  for (const v of violations) {
    console.error(`  - ${v}`)
  }
  process.exit(1)
}

console.log(`Bundle hygiene check passed (${files.length} files scanned in dist/).`)
