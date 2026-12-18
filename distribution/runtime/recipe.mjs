import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const web = resolve(import.meta.dirname, '../../web')
const platform = `${process.platform}-${process.arch}`
const chromeVersion = '158.0.8127.88'
const targets = {
  'darwin-arm64': ['mac-arm64', 'metal', 'chrome-headless-shell'],
  'win32-x64': ['win64', 'd3d11', 'chrome-headless-shell.exe']
}

export function browserRecipe(target = platform, root = join(homedir(), '.t3/tools/chrome-headless-shell')) {
  const spec = targets[target]
  if (!spec) throw Error(`chrome-headless-shell ${chromeVersion}: unsupported ${target}`)
  const [folder, backend, executable] = spec
  const path = join(root, folder, chromeVersion, executable)
  return { path, target, version: chromeVersion, backend,
    flags: ['--use-gl=angle', `--use-angle=${backend}`, '--enable-webgl', '--ignore-gpu-blocklist'] }
}

export function checkBrowser(recipe) {
  const { path, version, target } = recipe
  const component = `chrome-headless-shell ${target} ${version} at ${path}`
  if (!existsSync(path)) throw Error(`missing ${component}`)
  const actual = execFileSync(path, ['--version'], { encoding: 'utf8', timeout: 5000 }).trim()
  if (actual.split(/\s+/).at(-1) !== version) throw Error(`expected ${component}, found ${actual}`)
}

const manifest = path => JSON.parse(readFileSync(path, 'utf8'))

export async function withModules(run) {
  const lock = manifest(join(web, 'package-lock.json')).packages
  const binary = `@esbuild/${platform}`
  const packages = ['three', 'gsap', 'esbuild', binary]
  const description = packages.map(name => `${name}@${lock[`node_modules/${name}`]?.version}`).join(', ')
  let modules = process.env.MAGIC_VIDEO_R_NODE_MODULES || join(web, 'node_modules')
  let temp
  try {
    if (!process.env.MAGIC_VIDEO_R_NODE_MODULES && !existsSync(modules)) {
      temp = mkdtempSync(join(tmpdir(), 'magic-r-'))
      for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(web, name), join(temp, name))
      try {
        execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
          ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--include=dev', '--include=optional'],
          { cwd: temp, timeout: 30000, stdio: 'pipe', shell: process.platform === 'win32' })
      } catch (error) {
        throw Error(`offline R ${platform} requires ${description}: ${error.message}`)
      }
      modules = join(temp, 'node_modules')
    }
    for (const name of packages) {
      const path = join(modules, name, 'package.json')
      const expected = lock[`node_modules/${name}`].version
      if (!existsSync(path) || manifest(path).version !== expected || manifest(path).name !== name) {
        throw Error(`R ${platform} requires ${name}@${expected} at ${path}`)
      }
    }
    return await run(realpathSync(modules))
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true })
  }
}
