// Uploads dist/ over FTPS, sending only files whose content changed since the last upload.
// State lives on the server (.deploy-manifest.json: path -> sha1), so any machine can deploy.
// Adapted from tc-game/scripts/ftps-upload.mjs for GDM World (built with base '/worlds/' — set VITE_BASE_PATH to match FTPS_REMOTE_DIR's public URL path).
// Entry files (*.html) go last so an old page never points at missing assets/ chunks.
// The password is kept out of the repo: DPAPI-encrypted for the current Windows user in %APPDATA%/tc-linkai/ftps.cred,
// shared with tc-linkai because both deploy to the same account (override with FTPS_CRED_FILE).
// `--login` stores it, moving a plaintext FTPS_PASSWORD out of .env if present. FTPS_PASSWORD in the environment still wins.
// Linux/macOS use a shared credential file (systemd-creds when available, mode 600).
// --build runs `npm run build` first.
// --check validates the settings and the stored password without connecting (nothing is sent).
// Usage: node scripts/ftps-upload.mjs [--login] [--build] [--dry] [--verify] [--full] [--prune] [--verbose] [--check]
import { execFile, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync,
} from 'node:fs'
import { dirname, join, posix, relative, sep } from 'node:path'
import { Readable, Writable } from 'node:stream'
import {
  configProblems, DEPLOY_FLAGS, describeFtpError, loadDeployConfig, nodeVersionProblem, parseFlags,
  readUnixCredential, resolveConnection, resolvePassword, unixCredentialFile, withoutFtpsPassword,
} from './deploy-lib.mjs'
import { prepareDeploy } from './deploy-preflight.mjs'

// Write diagnostics and previews before exiting, including when output is redirected.
const log = line => writeSync(1, line + '\n')
const warn = line => writeSync(2, line + '\n')
const die = (...lines) => { lines.forEach(warn); process.exit(1) }
const argv = process.argv.slice(2)
const deploy = argv[0] === '--deploy'
const parsed = deploy ? parseFlags(argv.slice(1), DEPLOY_FLAGS) : parseFlags(argv)
const deploymentUsage = 'Usage: just deploy [--dry] [--verify] [--full] [--prune] [--verbose]'
if (parsed.unknown.length) die('unknown option', deploy ? deploymentUsage : 'see --help')
if (parsed.help) {
  if (deploy) {
    log(deploymentUsage)
    log('--dry builds and reads the FTPS server state to preview file changes without merging or uploading.')
  } else {
    log('Usage: node scripts/ftps-upload.mjs [--login] [--build] [--dry] [--verify] [--full] [--prune] [--verbose] [--check]')
    log('--login stores the password locally. --dry compares with the server and requires credentials.')
    log('--check validates the settings and password without connecting.')
  }
  process.exit(0)
}
const nodeProblem = nodeVersionProblem()
if (nodeProblem) die(nodeProblem)
const { build, dry, verify, full, prune, verbose, check } = parsed
let config, beforeUpload
try {
  if (deploy) beforeUpload = prepareDeploy({ dry })
  config = loadDeployConfig()
} catch (error) {
  die(error.message)
}
const { dotenv, dotenvPassword, env } = config
const isWin = process.platform === 'win32'

// Read a hidden line from a terminal or the full stream from a pipe.
async function askHidden() {
  const { stdin, stdout } = process
  stdin.setEncoding('utf8')
  if (!stdin.isTTY) {
    let secret = ''
    for await (const chunk of stdin) secret += chunk
    return secret.replace(/\r?\n$/, '')
  }

  return new Promise(resolve => {
    const chars = []
    const done = () => {
      stdin.setRawMode(false)
      stdin.pause()
      stdin.off('data', onData)
      stdout.write('\n')
    }
    const onData = chunk => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          done()
          resolve(chars.join(''))
          return
        }
        if (char === '\u0003') {
          done()
          process.exit(130)
        }
        if (char === '\u007f' || char === '\b') chars.pop()
        else chars.push(char)
      }
    }
    stdin.setRawMode(true)
    stdin.on('data', onData)
    stdout.write('FTPS password: ')
    stdin.resume()
  })
}

function encryptUnixCredential(pendingFile, secret) {
  return new Promise(resolve => {
    let inputError
    const args = ['encrypt', '--user', '--name=tc-ftps', '-', pendingFile]
    const child = execFile('systemd-creds', args, { env: withoutFtpsPassword(env) }, error => {
      resolve(error || inputError)
    })
    child.stdin.on('error', error => { inputError = error })
    child.stdin.end(secret)
  })
}

async function saveUnixCredential(credFile, secret) {
  const dir = dirname(credFile)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!env.FTPS_CRED_FILE) chmodSync(dir, 0o700)

  // Replace the old credential only after the new one is ready.
  const pendingDir = mkdtempSync(join(dir, '.ftps-'))
  try {
    const encrypted = join(pendingDir, 'encrypted')
    const error = await encryptUnixCredential(encrypted, secret)
    const plaintext = Boolean(error)
    const pendingFile = plaintext ? join(pendingDir, 'plaintext') : encrypted
    if (plaintext) {
      // Without systemd-creds (or when it fails, e.g. no user credential key) fall back to a mode 600 plaintext file.
      const why = error.code === 'ENOENT' ? 'systemd-creds is not installed' : 'systemd-creds encryption failed'
      writeFileSync(pendingFile, secret + '\n', { mode: 0o600 })
      warn(`${why}; storing the password as plaintext with mode 600`)
    }
    chmodSync(pendingFile, 0o600)
    renameSync(pendingFile, credFile)
    return plaintext ? 'plaintext, mode 600' : 'systemd-creds, mode 600'
  } finally {
    rmSync(pendingDir, { recursive: true, force: true })
  }
}

function removeDotenvPassword() {
  if (dotenvPassword === undefined) return
  // Match complete assignments so quoted multiline values are removed in full.
  const assignments = /^[ \t]*(?:export[ \t]+)?([^ \t\r\n=#]+)[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'|`[^`]*`|[^\r\n]*)[^\r\n]*(?:\r?\n|$)/gm
  try {
    writeFileSync('.env', dotenv.replace(assignments, (entry, key) => key === 'FTPS_PASSWORD' ? '' : entry))
  } catch {
    die('the password was saved, but .env could not be updated; remove FTPS_PASSWORD from .env after checking its permissions')
  }
}

const credFile = isWin ? env.FTPS_CRED_FILE || join(env.APPDATA || '', 'tc-linkai', 'ftps.cred') : unixCredentialFile(env)
const ps = (script, input, interactive = false) => spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', "$ErrorActionPreference = 'Stop'; [Console]::InputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8; " + script],
  {
    env: { ...withoutFtpsPassword(env), TC_CRED: credFile }, input, encoding: 'utf8',
    stdio: interactive ? ['inherit', 'inherit', 'ignore'] : ['pipe', 'pipe', 'ignore'],
  })
const SAVE = "$d = Split-Path $env:TC_CRED; New-Item -ItemType Directory -Force $d | Out-Null; $s | ConvertFrom-SecureString | Set-Content -Encoding ascii $env:TC_CRED"

if (parsed.login) {
  let storage = 'Windows DPAPI'
  if (!isWin) {
    const input = dotenvPassword || await askHidden().catch(() => die('could not read the password; retry `just ftps-login` in a terminal'))
    let secret
    try {
      secret = resolvePassword({}, () => input)
    } catch (error) {
      die(error.message)
    }
    try {
      storage = await saveUnixCredential(credFile, secret)
    } catch {
      die('could not save the FTPS password; check the credential directory permissions and run `just ftps-login` again')
    }
  } else {
    const r = dotenvPassword
      ? ps(`$s = ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force; ${SAVE}`, dotenvPassword)
      : ps(`$s = Read-Host -AsSecureString 'FTPS password'; ${SAVE}`, undefined, true)
    if (r.status !== 0) die('could not save the FTPS password; check PowerShell and the credential directory permissions, then retry `just ftps-login`')
  }
  removeDotenvPassword()
  log(`FTPS password saved (${storage})${dotenvPassword !== undefined ? '; FTPS_PASSWORD removed from .env' : ''}`)
  process.exit(0)
}

function readStoredPassword() {
  if (!isWin) return readUnixCredential(credFile, { env })
  if (!existsSync(credFile)) {
    throw new Error('no saved FTPS password; run `just ftps-login`, or set FTPS_PASSWORD in the environment')
  }
  const r = ps('[Net.NetworkCredential]::new("", ((Get-Content -Raw $env:TC_CRED).Trim() | ConvertTo-SecureString)).Password')
  if (r.status !== 0 || !r.stdout) throw new Error('could not decrypt the FTPS password; run `just ftps-login` again')
  return r.stdout.replace(/\r?\n$/, '')
}
const problems = configProblems(env, { dotenvExists: dotenv !== undefined, requireRemoteDir: !isWin })
if (problems.length) die(...problems)
if (dotenvPassword) warn('FTPS_PASSWORD is plaintext in .env; run `just ftps-login` to move it out')
let password
try {
  password = resolvePassword(env, readStoredPassword)
} catch (error) {
  die(error.message)
}
if (check) {
  log('FTPS settings and password found')
  process.exit(0)
}
const { Client } = await import('basic-ftp').catch(() => die('could not load basic-ftp; run `npm ci` with the supported Node.js version and retry'))
const conn = { ...resolveConnection(env), password }
const root = posix.join('/', env.FTPS_REMOTE_DIR || '/')
const localDir = env.FTPS_LOCAL_DIR || 'dist'
if (build || deploy) {
  const options = { stdio: 'inherit', env: withoutFtpsPassword(env), shell: isWin }
  const result = spawnSync('npm', ['run', 'build'], options)
  if (result.error?.code === 'ENOENT') die('npm was not found; install npm or add it to PATH')
  if (result.status !== 0) die('`npm run build` failed; fix the build errors above and retry')
}
const concurrency = Math.max(1, Number(env.FTPS_CONCURRENCY || 1))
const MANIFEST = '.deploy-manifest.json'
const isEntry = p => /\.html$/.test(p)

if (!existsSync(join(localDir, 'index.html'))) die('index.html was not found in the build output; run the build and check FTPS_LOCAL_DIR')

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : [])
const local = {}
try {
  for (const f of walk(localDir)) {
    local[relative(localDir, f).split(sep).join('/')] = createHash('sha1').update(readFileSync(f)).digest('hex')
  }
} catch {
  die('could not read the build output; check FTPS_LOCAL_DIR and build again')
}
try {
  beforeUpload?.()
} catch (error) {
  die(error.message)
}

const redact = text => text.replaceAll(password, '[redacted]')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const connect = async () => {
  for (let attempt = 0; ; attempt++) {
    const c = new Client(60_000)
    c.ftp.verbose = verbose
    c.ftp.log = message => {
      if (!verbose || message.startsWith('> USER ') || message.startsWith('> PASS ')) return
      // Server responses can echo authentication data. Log only their numeric reply code.
      log(message.startsWith('<') ? message.match(/^< \d{3}/)?.[0] || '< FTP reply' : redact(message))
    }
    try { await c.access(conn); return c } catch (e) {
      c.close()
      if (attempt >= 4 || Number(e.code) === 530) throw e
      await sleep(3000 * (attempt + 1))
    }
  }
}
const remote = p => posix.join(root, p)

async function readManifest(c) {
  const chunks = []
  try {
    await c.downloadTo(new Writable({ write(b, _, cb) { chunks.push(b); cb() } }), remote(MANIFEST))
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch (e) {
    if (e.code === 550 || /550|not found|no such/i.test(String(e.message))) return null
    throw e
  }
}

// First run without a manifest: treat remote files of the same size as already uploaded.
async function sizesFromListing(c, dir = '', out = {}) {
  let list
  try { list = await c.list(remote(dir)) } catch { return out }
  for (const f of list) {
    const p = dir ? `${dir}/${f.name}` : f.name
    if (f.isDirectory) await sizesFromListing(c, p, out)
    else if (f.isFile) out[p] = f.size
  }
  return out
}

const t0 = Date.now()
let main, old
try {
  main = await connect()
  old = await readManifest(main)
} catch (e) {
  main?.close()
  die(`could not read the server state: ${describeFtpError(e)} (nothing was uploaded)`)
}
let toUpload
if (full) {
  toUpload = Object.keys(local)
} else if (old) {
  // --verify also re-sends files missing or resized on the server (e.g. after edits made outside this script).
  const sizes = verify ? await sizesFromListing(main) : null
  toUpload = Object.keys(local).filter(p => old.files?.[p] !== local[p] || (sizes && sizes[p] !== statSync(join(localDir, p)).size))
} else {
  log(`no ${MANIFEST} on server; comparing by file size (first run)`)
  const sizes = await sizesFromListing(main)
  toUpload = Object.keys(local).filter(p => isEntry(p) || sizes[p] !== statSync(join(localDir, p)).size)
  const skip = new Set(Object.keys(local).filter(p => !toUpload.includes(p)))
  old = { files: Object.fromEntries([...skip].map(p => [p, local[p]])) }
}
old ??= { files: {} }
const stale = Object.keys(old.files ?? {}).filter(p => !(p in local))
const bytes = toUpload.reduce((n, p) => n + statSync(join(localDir, p)).size, 0)
const mb = n => (n / 1048576).toFixed(1)
log(redact(`${Object.keys(local).length} files, ${toUpload.length} changed (${mb(bytes)} MB), ${stale.length} stale${prune ? ' (pruning)' : ''} -> ${conn.host}${root}`))
if (dry) {
  for (const p of toUpload) log(`  + ${redact(p)}`)
  if (prune) for (const p of stale) log(`  - ${redact(p)}`)
  main.close()
  process.exit(0)
}
main.close()

const done = { ...old.files }
let n = 0
// Some shared hosts reset data sockets on rapid transfers; basic-ftp can surface that as a stray socket error.
const pause = Number(env.FTPS_PAUSE_MS ?? 300)
process.on('uncaughtException', e => {
  if (e.code !== 'ECONNRESET') die(describeFtpError(e))
  if (verbose) warn('  (stray socket reset)')
})
const landed = (c, p, size) => c.size(remote(p)).then(s => s === size, () => false)

async function uploadAll(paths, width = concurrency) {
  const queue = [...paths], failed = []
  const worker = async (c) => {
    const made = new Set()
    for (let p; (p = queue.shift()) !== undefined;) {
      const dir = posix.dirname(remote(p))
      for (let attempt = 0; ; attempt++) {
        const ok = async () => { done[p] = local[p]; log(`  [${++n}/${toUpload.length}] ${redact(p)}`); await sleep(pause) }
        try {
          if (!made.has(dir)) { await c.ensureDir(dir); made.add(dir) }
          await c.uploadFrom(join(localDir, p), remote(p))
          await ok()
          break
        } catch (e) {
          // The host often resets the connection after the file has fully arrived: check its size before retrying.
          try { c.close(); c = await connect(); made.clear() } catch {}
          if (await landed(c, p, statSync(join(localDir, p)).size)) { await ok(); break }
          if (attempt >= 4) { failed.push(p); warn(`  ! ${redact(p)}: ${describeFtpError(e)}`); break }
          if (verbose) warn(`  ~ ${redact(p)}: ${describeFtpError(e)}, retrying`)
          await sleep(3000 * 2 ** attempt)
        }
      }
    }
    c.close()
  }
  const clients = await Promise.all(Array.from({ length: Math.min(width, paths.length) }, connect))
  await Promise.all(clients.map(worker))
  return failed
}

async function uploadPhase(paths) {
  const failed = await uploadAll(paths)
  if (!failed.length || concurrency === 1) return failed
  log(`retrying ${failed.length} on one connection`)
  await sleep(5000)
  return uploadAll(failed, 1)
}

async function publish() {
  const failed = await uploadPhase(toUpload.filter(p => !isEntry(p)))
  if (!failed.length) failed.push(...await uploadPhase(toUpload.filter(isEntry)))
  else warn('skipping entry files because some assets failed')

  let fin = await connect()
  try {
    if (prune && !failed.length) for (const p of stale) {
      try { await fin.remove(remote(p), true); delete done[p]; log(`  - ${redact(p)}`) } catch (e) {
        warn(`  ! remove ${redact(p)}: ${describeFtpError(e)}`)
      }
    }
    const body = Buffer.from(JSON.stringify({ updated: new Date().toISOString(), files: done }))
    for (let attempt = 0; ; attempt++) {
      try { await fin.uploadFrom(Readable.from([body]), remote(MANIFEST)); break } catch (e) {
        fin.close(); fin = await connect()
        if (await landed(fin, MANIFEST, body.length)) break
        if (attempt >= 4) { warn(`  ! ${MANIFEST}: ${describeFtpError(e)}`); failed.push(MANIFEST); break }
        await sleep(3000 * 2 ** attempt)
      }
    }
  } finally {
    fin.close()
  }
  return failed
}

try {
  const failed = await publish()
  log(`${failed.length ? `${failed.length} failed` : 'done'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  process.exit(failed.length ? 1 : 0)
} catch (e) {
  die(`upload did not finish: ${describeFtpError(e)}; rerun deploy after addressing the error`)
}
