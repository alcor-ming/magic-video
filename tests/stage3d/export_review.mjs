import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { slice } from './slice.mjs'
import { semantics } from './semantics.mjs'
import { reviewSlice } from './review.mjs'
import { pack } from '../performance/windows_j15_pack.mjs'

if (process.argv.length !== 3) throw Error('expected review directory')
const directory = resolve(process.argv[2])
const build = await slice()
semantics(build.plan)
const report = await reviewSlice(build,directory)
report.windows = await pack(join(directory,'windows-j15'),build,report)
const benchmark = join(directory,'j6-full.json')
if (existsSync(benchmark)) {
  const data = JSON.parse(readFileSync(benchmark))
  if (data.plan !== report.plan || JSON.stringify(data.quality) !== JSON.stringify(report.quality)) {
    throw Error('incompatible benchmark')
  }
  report.benchmark = data
}
writeFileSync(join(directory,'review-report.json'),JSON.stringify(report,null,2) + '\n')
console.log({ directory, deltaE00:report.deltaE00, sweep:[report.sweep[39].p10,report.sweep[39].p90],
  aov:report.aov, cold:report.cold, repeat:report.repeat, windows:report.windows })
