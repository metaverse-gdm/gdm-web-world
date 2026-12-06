// @vitest-environment node

import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  configProblems, DEPLOY_FLAGS, describeFtpError, loadDeployConfig, nodeVersionProblem, parseFlags, readUnixCredential,
  resolveConnection, resolvePassword, unixCredentialFile,
} from './deploy-lib.mjs'
import { prepareDeploy } from './deploy-preflight.mjs'

describe('parseFlags', () => {
  it('reads known flags', () => {
    const f = parseFlags(['--dry', '--verbose'])
    expect(f).toMatchObject({ dry: true, verbose: true, full: false, prune: false, unknown: [] })
  })

  it('reports unknown options so a typo cannot start a real upload', () => {
    expect(parseFlags(['--dryrun', 'x']).unknown).toEqual(['--dryrun', 'x'])
  })

  it('keeps each deploy argument separate and rejects direct-upload options', () => {
    expect(parseFlags(['--dry', '--prune'], DEPLOY_FLAGS)).toMatchObject({ dry: true, prune: true, unknown: [] })
    expect(parseFlags(['--dry --prune', '--login', '--check'], DEPLOY_FLAGS).unknown)
      .toEqual(['--dry --prune', '--login', '--check'])
  })
})

describe('nodeVersionProblem', () => {
  it('accepts Node 22.12 and newer, including 24', () => {
    expect(nodeVersionProblem('22.22.1')).toBeNull()
    expect(nodeVersionProblem('24.0.0')).toBeNull()
    expect(nodeVersionProblem('22.12.0')).toBeNull()
  })

  it('rejects older Node with the needed version', () => {
    expect(nodeVersionProblem('20.19.0')).toMatch(/22\.12/)
    expect(nodeVersionProblem('22.11.0')).toMatch(/22\.12/)
  })
})

describe('configProblems', () => {
  const ok = { FTPS_HOST: 'h', FTPS_USER: 'u', FTPS_REMOTE_DIR: '/gdm/worlds' }

  it('accepts a complete configuration', () => {
    expect(configProblems(ok)).toEqual([])
  })

  it('lists every missing key at once and points to .env.example', () => {
    const [message] = configProblems({})
    expect(message).toContain('FTPS_HOST, FTPS_USER, FTPS_REMOTE_DIR')
    expect(message).toContain('.env.example')
  })

  it('says when .env itself is missing', () => {
    expect(configProblems({}, { dotenvExists: false })[0]).toContain('copy .env.example to .env')
  })

  it('requires FTPS_REMOTE_DIR so an upload never defaults to the server root', () => {
    expect(configProblems({ ...ok, FTPS_REMOTE_DIR: '' })[0]).toContain('FTPS_REMOTE_DIR')
    expect(configProblems({ ...ok, FTPS_REMOTE_DIR: 'worlds/..' })[0]).toContain('FTPS_REMOTE_DIR')
  })

  it('retains the legacy Windows default if the remote directory is unset', () => {
    expect(configProblems({ ...ok, FTPS_REMOTE_DIR: '' }, { requireRemoteDir: false })).toEqual([])
  })

  it('rejects malformed optional values', () => {
    expect(configProblems({ ...ok, FTPS_PORT: 'abc' })[0]).toContain('FTPS_PORT')
    expect(configProblems({ ...ok, FTPS_PORT: '65536' })[0]).toContain('FTPS_PORT')
    expect(configProblems({ ...ok, FTPS_SECURE: 'yes' })[0]).toContain('FTPS_SECURE')
    expect(configProblems({ ...ok, FTPS_CONCURRENCY: '0' })[0]).toContain('FTPS_CONCURRENCY')
  })
})

describe('resolveConnection', () => {
  it('defaults to explicit TLS on port 21 with certificate checks', () => {
    expect(resolveConnection({ FTPS_HOST: 'h', FTPS_USER: 'u' })).toEqual({
      host: 'h', port: 21, user: 'u', secure: true, secureOptions: { rejectUnauthorized: true },
    })
  })

  it('uses port 990 for implicit TLS and honours overrides', () => {
    expect(resolveConnection({ FTPS_SECURE: 'implicit' })).toMatchObject({ port: 990, secure: 'implicit' })
    expect(resolveConnection({ FTPS_SECURE: 'false', FTPS_PORT: '2121', FTPS_ALLOW_SELF_SIGNED: 'true' }))
      .toMatchObject({ port: 2121, secure: false, secureOptions: { rejectUnauthorized: false } })
  })
})

describe('password sources', () => {
  const dotenv = () => 'FTPS_HOST=ftp.example.test\nFTPS_PASSWORD="dotenv-fixture"\n'

  it('prefers the environment over .env and the stored credential', () => {
    const stored = vi.fn(() => 'stored-fixture')
    const { env } = loadDeployConfig({ FTPS_PASSWORD: 'process-fixture' }, dotenv)
    expect(resolvePassword(env, stored)).toBe('process-fixture')
    expect(stored).not.toHaveBeenCalled()
  })

  it('uses .env before the stored credential when the process password is unset', () => {
    const stored = vi.fn(() => 'stored-fixture')
    const { env } = loadDeployConfig({ FTPS_PASSWORD: '' }, dotenv)
    expect(resolvePassword(env, stored)).toBe('dotenv-fixture')
    expect(stored).not.toHaveBeenCalled()
  })

  it('uses the stored credential when neither environment source provides a password', () => {
    const { env } = loadDeployConfig({}, () => 'FTPS_HOST=ftp.example.test')
    expect(resolvePassword(env, () => 'stored-fixture')).toBe('stored-fixture')
  })

  it('reports invalid passwords without displaying them', () => {
    expect(() => resolvePassword({ FTPS_PASSWORD: 'private-fixture\nmore' }, vi.fn())).toThrow('single nonempty line')
    expect(() => resolvePassword({ FTPS_PASSWORD: 'private-fixture\nmore' }, vi.fn())).not.toThrow('private-fixture')
  })
})

describe('unixCredentialFile', () => {
  it('prefers FTPS_CRED_FILE, then XDG_CONFIG_HOME, then ~/.config', () => {
    expect(unixCredentialFile({ FTPS_CRED_FILE: '/x/a.cred', XDG_CONFIG_HOME: '/c' }, '/home/u')).toBe('/x/a.cred')
    expect(unixCredentialFile({ XDG_CONFIG_HOME: '/c' }, '/home/u')).toBe('/c/tik-choco/ftps.cred')
    expect(unixCredentialFile({}, '/home/u')).toBe('/home/u/.config/tik-choco/ftps.cred')
  })
})

describe('readUnixCredential', () => {
  let dir, file
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ftps-cred-'))
    file = join(dir, 'ftps.cred')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const missingTool = () => ({ error: Object.assign(new Error('spawn'), { code: 'ENOENT' }), status: null })
  const failing = stderr => () => ({ status: 1, stdout: '', stderr })
  const decrypting = secret => () => ({ status: 0, stdout: secret })

  it('tells the user to run just ftps-login when there is no file', () => {
    expect(() => readUnixCredential(file, { run: missingTool })).toThrow(/just ftps-login/)
  })

  it('refuses a file that others can read', () => {
    writeFileSync(file, 'secret-pass\n', { mode: 0o644 })
    chmodSync(file, 0o644)
    expect(() => readUnixCredential(file, { run: decrypting('x') })).toThrow(/mode 600/)
  })

  it('returns the decrypted value when systemd-creds works', () => {
    writeFileSync(file, Buffer.from([0, 1, 2, 3]), { mode: 0o600 })
    expect(readUnixCredential(file, { run: decrypting('decrypted-pass') })).toBe('decrypted-pass')
  })

  it('reads a plaintext file when systemd-creds is not installed', () => {
    writeFileSync(file, 'plain-pass\n', { mode: 0o600 })
    expect(readUnixCredential(file, { run: missingTool })).toBe('plain-pass')
  })

  it('reads a plaintext file when systemd-creds fails on it', () => {
    writeFileSync(file, 'plain-pass\n', { mode: 0o600 })
    expect(readUnixCredential(file, { run: failing('not encrypted') })).toBe('plain-pass')
  })

  it('does not treat an undecryptable binary file as a password or echo tool output', () => {
    writeFileSync(file, Buffer.from([0x73, 0x63, 0, 0, 0xff, 0x10]), { mode: 0o600 })
    const read = () => readUnixCredential(file, { run: failing('private-tool-output') })
    expect(read).toThrow('just ftps-login')
    expect(read).not.toThrow('private-tool-output')
  })

  it('rejects wrapped encrypted data if the decryptor is missing', () => {
    const encoded = Buffer.alloc(128, 42).toString('base64').match(/.{1,76}/g).join('\n')
    writeFileSync(file, encoded + '\n', { mode: 0o600 })
    expect(() => readUnixCredential(file, { run: missingTool })).toThrow('systemd-creds is unavailable')
  })

  it('reads a UTF-8 password with tabs, spaces and a Windows line ending', () => {
    writeFileSync(file, ' タブ\t� \r\n', { mode: 0o600 })
    expect(readUnixCredential(file, { run: missingTool })).toBe(' タブ\t� ')
  })

  it('does not pass FTPS_PASSWORD to systemd-creds', () => {
    writeFileSync(file, 'plain-pass\n', { mode: 0o600 })
    let seen
    readUnixCredential(file, { env: { FTPS_PASSWORD: 'p', PATH: '/bin' }, run: (_c, _a, options) => { seen = options.env; return { status: 1 } } })
    expect(seen).toEqual({ PATH: '/bin' })
  })
})

describe.skipIf(process.platform === 'win32')('Unix login and offline check', () => {
  const cli = resolve('scripts', 'ftps-upload.mjs')

  it.each([
    [false, 'systemd-creds is not installed'],
    [true, 'systemd-creds encryption failed'],
  ])('stores and reads a private fallback credential with a failing or missing encryptor (%s)', (installStub, message) => {
    const dir = mkdtempSync(join(tmpdir(), 'ftps-login-'))
    const credential = join(dir, 'saved.cred')
    const env = { FTPS_CRED_FILE: credential, PATH: dir }
    const invoke = arg => spawnSync(process.execPath, [cli, arg], { cwd: dir, env, encoding: 'utf8' })
    try {
      if (installStub) {
        writeFileSync(join(dir, 'systemd-creds'), '#!/bin/sh\nprintf "%s\\n" "private-tool-output" >&2\nexit 1\n', { mode: 0o700 })
      }
      writeFileSync(join(dir, '.env'), [
        'FTPS_HOST=fixture.example.test',
        'FTPS_USER=fixture-account',
        'FTPS_REMOTE_DIR=/gdm/worlds',
        'export FTPS_PASSWORD="private-fixture"',
        '',
      ].join('\n'), { mode: 0o600 })
      const login = invoke('--login')
      expect(login.status).toBe(0)
      expect(login.stderr).toContain(message)
      expect(login.stdout).toContain('FTPS_PASSWORD removed from .env')
      expect(login.stdout + login.stderr).not.toContain('private-')
      expect(statSync(credential).mode & 0o777).toBe(0o600)

      const check = invoke('--check')
      expect(check.status).toBe(0)
      expect(check.stdout).toContain('FTPS settings and password found')
      expect(check.stdout + check.stderr).not.toMatch(/private-|plaintext in .env/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Unix deploy branch preflight', () => {
  function scenario({ branch = 'refs/heads/develop', dirty = '', counts = '0\t0', status = 0, fetch = 0, revisions = [] } = {}) {
    const result = (stdout = '', status = 0) => ({ status, stdout })
    const run = vi.fn((command, [action]) => {
      if (command === 'guru') return result()
      switch (action) {
        case 'symbolic-ref': return result(branch)
        case 'status': return result(dirty, status)
        case 'rev-parse': return result(revisions.shift() ?? 'test-revision')
        case 'fetch': return result('', fetch)
        case 'rev-list': return result(counts)
        default: throw new Error('unexpected command')
      }
    })
    const guruAvailable = vi.fn(() => true)
    return { run, guruAvailable, options: { run, guruAvailable, env: { FTPS_PASSWORD: 'process-fixture' } } }
  }

  it('requires a clean develop before running any remote operation', () => {
    for (const state of [{ branch: 'refs/heads/main' }, { dirty: 'modified-file' }, { status: 1 }]) {
      const { run, options } = scenario(state)
      expect(() => prepareDeploy(options)).toThrow()
      expect(run.mock.calls.map(([, [action]]) => action)).not.toContain('fetch')
    }
  })

  it('uses only local Git checks and skips the merge for --dry', () => {
    const { run, options, guruAvailable } = scenario()
    prepareDeploy({ ...options, dry: true })()
    expect(guruAvailable).not.toHaveBeenCalled()
    expect(run.mock.calls.map(([, [action]]) => action)).toEqual(['symbolic-ref', 'status', 'rev-parse'])
  })

  it('requires an executable guru on PATH before a regular deploy', () => {
    const { options, guruAvailable } = scenario()
    guruAvailable.mockReturnValue(false)
    expect(() => prepareDeploy(options)).toThrow('not found on PATH')
  })

  it.each([
    [{ counts: '0\t2' }, 'git pull --ff-only origin develop'],
    [{ counts: '1\t1' }, 'has diverged'],
    [{ counts: '' }, 'could not compare'],
    [{ fetch: 1 }, 'could not fetch origin/develop'],
    [{ revisions: ['built-revision', 'new-revision'] }, 'develop changed during the build'],
  ])('stops before merge when the branch check fails (%o)', (state, message) => {
    const { run, options } = scenario(state)
    expect(prepareDeploy(options)).toThrow(message)
    expect(run.mock.calls.map(([command]) => command)).not.toContain('guru')
  })

  it('fetches the remote branch and checks ancestry before merging an ahead develop', () => {
    const { run, options } = scenario({ counts: '3\t0' })
    prepareDeploy(options)()
    const calls = run.mock.calls.map(([cmd, args]) => [cmd, ...args])
    expect(calls).toContainEqual(['git', 'fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/develop:refs/remotes/origin/develop'])
    expect(calls.slice(-5)).toEqual([
      ['git', 'rev-list', '--left-right', '--count', 'test-revision...refs/remotes/origin/develop'],
      ['guru', 'merge', 'main'],
      ['git', 'symbolic-ref', '--quiet', 'HEAD'],
      ['git', 'status', '--porcelain', '--untracked-files=normal'],
      ['git', 'rev-parse', '--verify', 'HEAD'],
    ])
    for (const [, , invocation] of run.mock.calls) expect(invocation.env).not.toHaveProperty('FTPS_PASSWORD')
  })

  it('stops after the merge if develop no longer matches the build', () => {
    const { options } = scenario({ revisions: ['built-revision', 'built-revision', 'new-revision'] })
    expect(prepareDeploy(options)).toThrow('develop changed during the merge')
  })
})

describe('describeFtpError', () => {
  it('points to ftps-login when the login is rejected', () => {
    expect(describeFtpError({ code: 530, message: '530 Login incorrect' })).toContain('just ftps-login')
  })

  it('explains DNS, refused, timeout and certificate failures', () => {
    expect(describeFtpError({ code: 'ENOTFOUND' })).toContain('FTPS_HOST')
    expect(describeFtpError({ code: 'ECONNREFUSED' })).toContain('FTPS_PORT')
    expect(describeFtpError(new Error('Timeout (control socket)'))).toContain('timed out')
    expect(describeFtpError(Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })))
      .toContain('server certificate')
  })

  it('keeps raw FTP replies out of messages', () => {
    const message = describeFtpError(new Error('private-server-reply'))
    expect(message).toContain('check your connection')
    expect(message).not.toContain('private-server-reply')
  })
})
