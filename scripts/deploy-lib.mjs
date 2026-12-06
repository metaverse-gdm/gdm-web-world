// Pure helpers for `just deploy` (scripts/deploy-preflight.mjs, scripts/ftps-upload.mjs).
// Nothing here talks to the network, and no secret value is ever put in a message.
import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, resolve } from 'node:path'
// Older Node versions can load this module and report the minimum version before parsing .env.
import util from 'node:util'

const MIN_NODE = [22, 12]
export const DEPLOY_FLAGS = ['dry', 'verify', 'full', 'prune', 'verbose']
const UPLOAD_FLAGS = [...DEPLOY_FLAGS, 'login', 'build', 'check']

export function nodeVersionProblem(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number)
  if (major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1])) return null
  return `Node ${MIN_NODE.join('.')} or newer is required (this is ${version}); switch Node and try again`
}

// Unknown flags are rejected: a typo such as `--dryrun` must not turn into a real upload.
export function parseFlags(argv, allowed = UPLOAD_FLAGS) {
  const flags = Object.fromEntries(allowed.map(f => [f, false]))
  const unknown = []
  let help = false
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') help = true
    else if (arg.startsWith('--') && allowed.includes(arg.slice(2))) flags[arg.slice(2)] = true
    else unknown.push(arg)
  }
  return { ...flags, help, unknown }
}

export function loadDeployConfig(env = process.env, read = readFileSync) {
  let dotenv
  try {
    dotenv = read('.env', 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('could not read .env; check its file permissions', { cause: error })
  }
  const settings = util.parseEnv(dotenv ?? '')
  return {
    dotenv,
    dotenvPassword: settings.FTPS_PASSWORD,
    env: { ...settings, ...env, FTPS_PASSWORD: env.FTPS_PASSWORD || settings.FTPS_PASSWORD },
  }
}

const isSingleLinePassword = password => password &&
  ![...password].some(char => char !== '\t' && /\p{Cc}/u.test(char))

export function resolvePassword(env, readStored) {
  const password = env.FTPS_PASSWORD || readStored()
  if (!isSingleLinePassword(password)) {
    throw new Error('the FTPS password must be a single nonempty line; check FTPS_PASSWORD or run `just ftps-login` again')
  }
  return password
}

export function withoutFtpsPassword(env) {
  const sanitized = { ...env }
  delete sanitized.FTPS_PASSWORD
  return sanitized
}

const REQUIRED_KEYS = ['FTPS_HOST', 'FTPS_USER', 'FTPS_REMOTE_DIR']

// FTPS_REMOTE_DIR is required: when it was missing the upload used to go to the server root.
export function configProblems(env, { dotenvExists = true, requireRemoteDir = true } = {}) {
  const problems = []
  const missing = REQUIRED_KEYS.filter(k => (requireRemoteDir || k !== 'FTPS_REMOTE_DIR') && !env[k]?.trim())
  if (missing.length) {
    const where = dotenvExists ? 'in .env' : 'in .env (it does not exist yet: copy .env.example to .env)'
    problems.push(`missing ${missing.join(', ')}; set ${missing.length > 1 ? 'them' : 'it'} ${where}, see .env.example`)
  }
  if (requireRemoteDir && env.FTPS_REMOTE_DIR && posix.join('/', env.FTPS_REMOTE_DIR) === '/') {
    problems.push('FTPS_REMOTE_DIR must point to the worlds directory; see .env.example')
  }
  if (env.FTPS_PORT && (!/^\d+$/.test(env.FTPS_PORT) || Number(env.FTPS_PORT) < 1 || Number(env.FTPS_PORT) > 65535)) {
    problems.push('FTPS_PORT must be an integer from 1 to 65535; check .env')
  }
  if (env.FTPS_SECURE && !['true', 'false', 'implicit'].includes(env.FTPS_SECURE)) {
    problems.push('FTPS_SECURE must be true, implicit or false; check .env')
  }
  if (env.FTPS_CONCURRENCY && (!/^[1-9]\d*$/.test(env.FTPS_CONCURRENCY) || !Number.isSafeInteger(Number(env.FTPS_CONCURRENCY)))) {
    problems.push('FTPS_CONCURRENCY must be a positive integer; check .env')
  }
  return problems
}

export function resolveConnection(env) {
  return {
    host: env.FTPS_HOST,
    port: Number(env.FTPS_PORT || (env.FTPS_SECURE === 'implicit' ? 990 : 21)),
    user: env.FTPS_USER,
    secure: env.FTPS_SECURE === 'implicit' ? 'implicit' : env.FTPS_SECURE === 'false' ? false : true,
    secureOptions: { rejectUnauthorized: env.FTPS_ALLOW_SELF_SIGNED !== 'true' },
  }
}

export const unixCredentialFile = (env, home = homedir()) => resolve(env.FTPS_CRED_FILE ||
  join(env.XDG_CONFIG_HOME || join(home, '.config'), 'tik-choco', 'ftps.cred'))

// The shared plaintext format is one UTF-8 line. systemd-creds writes wrapped Base64.
function readPlaintextCredential(credFile) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(credFile))
  } catch {
    return null
  }
  const password = text.replace(/\r?\n$/, '')
  return isSingleLinePassword(password) ? password : null
}

// Order: FTPS_PASSWORD (environment or .env) is handled by the caller; this reads the shared credential file.
// systemd-creds is tried first; a file stored as plaintext (no systemd-creds when it was saved, or the encryption
// failed and `just ftps-login` fell back) is read as is. Errors say what to do next and never contain the secret.
export function readUnixCredential(credFile, { run = spawnSync, env = {} } = {}) {
  let info
  try {
    info = statSync(credFile, { throwIfNoEntry: false })
  } catch {
    throw new Error('could not access the FTPS credential file; check its permissions or run `just ftps-login` again')
  }
  if (!info) {
    throw new Error('no saved FTPS password; run `just ftps-login` once, or set FTPS_PASSWORD in the environment')
  }
  if (!info.isFile() || (info.mode & 0o077)) {
    throw new Error('the FTPS credential must be a private file (mode 600); run `just ftps-login` again')
  }

  const r = run('systemd-creds', ['decrypt', '--user', '--name=tc-ftps', credFile, '-'], {
    encoding: 'utf8', env: withoutFtpsPassword(env), stdio: ['ignore', 'pipe', 'ignore'],
  })
  if (!r.error && r.status === 0 && r.stdout) return r.stdout

  const plain = readPlaintextCredential(credFile)
  if (plain) return plain

  const reason = r.error?.code === 'ENOENT'
    ? 'systemd-creds is unavailable and the credential could not be read as plaintext'
    : 'systemd-creds decryption failed and the credential could not be read as plaintext'
  throw new Error(`${reason}; run \`just ftps-login\` again`)
}

// Turn basic-ftp / socket errors into "what happened, what to do".
export function describeFtpError(error) {
  const code = Number(error?.code) || error?.code
  const message = String(error?.message ?? error)
  if (code === 530 || /\b530\b/.test(message)) {
    return 'FTPS login was rejected; check FTPS_USER and FTPS_PASSWORD, or run `just ftps-login` again'
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'could not resolve the server; check FTPS_HOST and your network'
  if (code === 'ECONNREFUSED') return 'the server refused the connection; check FTPS_HOST, FTPS_PORT and FTPS_SECURE'
  if (code === 'ETIMEDOUT' || /timeout|timed out/i.test(message)) return 'timed out talking to the server; check your network, FTPS_PORT and FTPS_SECURE'
  if (code === 550 || code === 553) return 'the server rejected a file or directory operation; check FTPS_REMOTE_DIR and account permissions'
  if (/self[- ]signed|certificate|CERT_|altnames|hostname/i.test(`${code} ${message}`)) {
    return 'the TLS certificate was rejected; check FTPS_HOST and the server certificate'
  }
  if (/wrong version number|SSL routines|ssl3_/i.test(message)) {
    return 'the TLS handshake failed; check FTPS_SECURE (true = explicit TLS on port 21, implicit = port 990)'
  }
  return 'FTPS operation failed; check your connection and the account permissions'
}
