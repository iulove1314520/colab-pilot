import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.resolve(__dirname, '..')
const repoRoot = path.resolve(frontendDir, '..')
const backendDir = path.join(repoRoot, 'backend')

function resolvePython() {
  if (process.env.PILOT_PYTHON) return process.env.PILOT_PYTHON
  const candidates =
    process.platform === 'win32'
      ? [path.join(repoRoot, '.venv', 'Scripts', 'python.exe'), 'py', 'python']
      : [path.join(repoRoot, '.venv', 'bin', 'python'), 'python3', 'python']
  for (const candidate of candidates) {
    if (!path.isAbsolute(candidate) || fs.existsSync(candidate)) {
      return candidate
    }
  }
  return 'python3'
}

const token = process.env.PILOT_TOKEN || crypto.randomBytes(32).toString('hex')
const origin = process.env.PILOT_ORIGIN || 'http://localhost:5173'
const pythonBin = resolvePython()
const viteBin = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js')

console.log('\n=== Colab Pilot Local Mock Dev ===')
console.log(`Backend : http://127.0.0.1:8000 (PILOT_PROVIDER=mock)`)
console.log(`Frontend: ${origin}`)
console.log(`Operator Token: ${token}`)
console.log('==================================\n')

const backend = spawn(
  pythonBin,
  [
    '-m',
    'uvicorn',
    'main:create_app',
    '--factory',
    '--app-dir',
    backendDir,
    '--host',
    '127.0.0.1',
    '--port',
    '8000',
    '--no-access-log',
  ],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      PILOT_PROVIDER: 'mock',
      PILOT_ORIGIN: origin,
      PILOT_TOKEN: token,
    },
  },
)

const vite = spawn(process.execPath, [viteBin], {
  cwd: frontendDir,
  stdio: 'inherit',
  env: process.env,
})

let shuttingDown = false
function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of [vite, backend]) {
    if (!child.killed) {
      child.kill('SIGTERM')
    }
  }
  process.exit(code)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

backend.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev:mock] Backend exited with code ${code ?? 0}`)
    shutdown(code ?? 1)
  }
})

vite.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev:mock] Vite exited with code ${code ?? 0}`)
    shutdown(code ?? 1)
  }
})
