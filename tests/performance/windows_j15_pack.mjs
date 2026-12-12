import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { browserRecipe, withModules } from '../../distribution/runtime/recipe.mjs'
import { bundleStage } from '../../web/stage3d-core/render/bundle.mjs'
import { root, slice } from '../stage3d/slice.mjs'
import { admit } from '../stage3d/export_checkpoint1.mjs'
import { semantics } from '../stage3d/semantics.mjs'

const sources = [
  'LICENSE','distribution/runtime/recipe.mjs','web/build/bundle.mjs','web/host/cdp.mjs','web/host/gpu.mjs',
  'web/stage3d-core/evaluate/frame.mjs','web/stage3d-core/inspect/channels.mjs','web/stage3d-core/render/bundle.mjs',
  'web/stage3d-core/compile/paper.mjs','web/stage3d-core/compile/coverage.mjs','web/stage3d-core/camera/optics.mjs',
  'packs/public/examples/lantern-contract/lantern-cutaway.mjs','packs/public/examples/lantern-slice/show.yaml',
  'packs/public/examples/lantern-slice/alignment.yaml','tests/host/png.mjs','tests/stage3d/export_checkpoint1.mjs',
  'tests/stage3d/photometry.mjs','tests/stage3d/slice.mjs','tests/stage3d/review.mjs','tests/stage3d/sheet.mjs',
  'tests/stage3d/semantics.mjs','tests/performance/delivery.mjs','tests/performance/full_j6_benchmark.mjs'
]
const data = ['plan.json','profile.json','slice.mjs','paper.json','j4.mjs','j4-paper.json','run-j15.cmd',
  'run-j15.mjs','THREE-LICENSE','README.txt']

export function validatePack(directory) {
  for (const path of [...sources,...data]) {
    const file = statSync(join(directory,path))
    assert.ok(file.isFile() && file.size > 0,path)
  }
  const names = new Set()
  for (const entry of readdirSync(directory,{ recursive:true,withFileTypes:true })) {
    assert.ok(!entry.isSymbolicLink() && !/[<>:"/\\|?*]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(entry.name))
    const name = join(entry.parentPath,entry.name).toLowerCase()
    assert.ok(!names.has(name))
    names.add(name)
  }
  const read = path => JSON.parse(readFileSync(join(directory,path)))
  const profile = read('profile.json')
  assert.equal(profile.status,'DEFERRED_WINDOWS')
  assert.equal(profile.target,'win32-x64')
  assert.ok(profile.flags.includes('--use-angle=d3d11'))
  assert.equal(profile.backend,'d3d11')
  semantics(read('plan.json'))
  assert.equal(read('paper.json').attachment.thickness,.004)
  admit(join(directory,'packs/public'))
  return profile
}

export async function pack(directory, build, review) {
  const { art,image } = admit()
  const cutout = await bundleStage(join(root,'tests/stage3d/stage.mjs'),image,art)
  const assets = 'packs/public/assets/lantern'
  const copy = (source,path) => {
    const target = join(directory,path)
    mkdirSync(dirname(target),{ recursive:true })
    copyFileSync(source,target)
  }
  for (const path of sources) copy(join(root,path),path)
  for (const name of readdirSync(join(root,assets))) copy(join(root,assets,name),join(assets,name))
  await withModules(async modules => copy(join(modules,'three/LICENSE'),'THREE-LICENSE'))
  const { version,backend,flags,target } = browserRecipe('win32-x64','chrome')
  const reference = review && Object.fromEntries(Object.entries(review.story).map(([frame,entry]) =>
    [frame,{ anchors:entry.anchors, projection:entry.projection, caption:entry.caption, surface:entry.surface }]))
  const profile = { status:'DEFERRED_WINDOWS', version, backend, flags, target, three:'0.187.0', quality:build.quality,
    source:'platform-neutral ESM, verified single Three graph', macReference:reference ?? null }
  const write = (name,value) => writeFileSync(join(directory,name),value)
  write('plan.json',JSON.stringify(build.plan,null,2))
  write('profile.json',JSON.stringify(profile,null,2))
  write('slice.mjs',build.code)
  write('paper.json',JSON.stringify(build.paper))
  write('j4.mjs',cutout.code)
  write('j4-paper.json',JSON.stringify(cutout.paper))
  copy(join(import.meta.dirname,'run-j15.mjs'),'run-j15.mjs')
  write('run-j15.cmd','@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\nnode run-j15.mjs\r\nexit /b %errorlevel%\r\n')
  write('README.txt',[
    'DEFERRED_WINDOWS. Native Windows x64 physical GPU and ANGLE / D3D11 required.',
    `Use Node 24.14.0 on PATH and chrome-headless-shell ${version} preinstalled offline at`,
    `%USERPROFILE%\\.t3\\tools\\chrome-headless-shell\\win64\\${version}\\chrome-headless-shell.exe`,
    'Run run-j15.cmd from this unpacked folder. No Python, npm, downloads, Mac binaries or network services.',
    'The portable browser inputs are self-contained JavaScript and RGBA fixtures. Only a native run produces evidence.',
    'Exit 2 = unsupported platform, 1 = missing runtime, software GPU or failed check, 0 = local checks passed.',
    'Keep results/ for independent Windows review. Same-machine pixel identity remains mandatory.'
  ].join('\r\n'))
  validatePack(directory)
  return { path:directory, status:profile.status, version,backend,flags,target }
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw Error('expected offline package directory')
  console.log(await pack(resolve(process.argv[2]),await slice()))
}
