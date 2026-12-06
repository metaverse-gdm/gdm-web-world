import { spawnSync } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { withoutFtpsPassword } from './deploy-lib.mjs'

function hasGuru(path) {
  return path?.split(delimiter).some(dir => {
    const file = join(dir, 'guru')
    try {
      accessSync(file, constants.X_OK)
      return statSync(file).isFile()
    } catch {
      return false
    }
  })
}

function cleanDevelop(git) {
  const branch = git('symbolic-ref', '--quiet', 'HEAD')
  if (branch.error?.code === 'ENOENT') throw new Error('Git was not found; install it or add it to PATH')
  if (branch.status !== 0 || branch.stdout.trim() !== 'refs/heads/develop') {
    throw new Error('run deploy from the develop branch of this repository; use `git switch develop`')
  }
  const status = git('status', '--porcelain', '--untracked-files=normal')
  if (status.status !== 0) throw new Error('could not check the working tree; run `git status` to diagnose it')
  if (status.stdout.trim()) throw new Error('the working tree is not clean; review `git status` and commit your changes first')
  const revision = git('rev-parse', '--verify', 'HEAD')
  if (revision.status !== 0) throw new Error('could not resolve develop; check `git status` before retrying')
  return revision.stdout.trim()
}

export function prepareDeploy({ dry, run = spawnSync, env = process.env, guruAvailable = hasGuru }) {
  const childEnv = withoutFtpsPassword(env)
  const git = (...args) => run('git', args, { encoding: 'utf8', env: childEnv, stdio: ['ignore', 'pipe', 'ignore'] })
  const revision = cleanDevelop(git)
  if (dry) return () => {}
  if (!guruAvailable(env.PATH)) {
    throw new Error('`guru` was not found on PATH or is not executable; install it or add its directory to PATH')
  }

  return () => {
    const tracking = 'refs/remotes/origin/develop'
    const fetch = git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/develop:${tracking}`)
    if (fetch.status !== 0) {
      throw new Error('could not fetch origin/develop; check that origin has a develop branch and verify network access before retrying')
    }
    if (cleanDevelop(git) !== revision) {
      throw new Error('develop changed during the build; review its latest changes and run deploy again')
    }
    const counts = git('rev-list', '--left-right', '--count', `${revision}...${tracking}`)
    if (counts.status !== 0 || !/^\d+\s+\d+$/.test(counts.stdout.trim())) {
      throw new Error('could not compare develop with origin/develop; check the local Git history before retrying')
    }
    const [ahead, behind] = counts.stdout.trim().split(/\s+/).map(Number)
    if (behind && ahead) {
      throw new Error('develop has diverged from origin/develop; integrate the remote changes before running deploy again')
    }
    if (behind) {
      throw new Error('develop is behind origin/develop; run `git pull --ff-only origin develop` and retry')
    }
    const merged = run('guru', ['merge', 'main'], { stdio: 'inherit', env: childEnv })
    if (merged.status !== 0) {
      throw new Error('`guru merge main` failed; review its output and `git status` before retrying')
    }
    if (cleanDevelop(git) !== revision) {
      throw new Error('develop changed during the merge; review its latest changes and run deploy again')
    }
  }
}
