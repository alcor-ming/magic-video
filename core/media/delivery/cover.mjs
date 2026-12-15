import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { browserRecipe, checkBrowser } from '../../../distribution/runtime/recipe.mjs'

const { out, title, seed, browser } = JSON.parse(readFileSync(0, 'utf8'))
const recipe = browserRecipe()
checkBrowser(recipe)
if (recipe.version !== browser) throw Error('browser mismatch')
const safe = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
const html = join(out, 'title.html')
writeFileSync(html, `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
<style>
body{margin:0;background:radial-gradient(circle at 77% 43%,#ffd697 0 17%,#ef925b 17% 21%,transparent 21%),
linear-gradient(135deg,#241b36,#5c2335 63%,#${seed.slice(0, 6)});color:#fff1cd}
main{margin:84px;border:3px solid #ffd697;height:906px;display:flex;align-items:center}
h1{border-left:16px solid #ee7750;margin-left:100px;padding:0 55px;max-width:890px;
font:800 ${Math.min(142, Math.floor(815/Math.sqrt(title.length)))}px/1.26 "PingFang SC","Microsoft YaHei",sans-serif;
overflow-wrap:anywhere}
</style><main><h1>${safe}</h1></main>`, { flag: 'wx' })
execFileSync(recipe.path, [...recipe.flags, '--no-first-run', '--disable-background-networking',
  '--disable-component-update', '--force-color-profile=srgb', '--window-size=1920,1080',
  '--user-data-dir=' + join(out, 'profile'), '--screenshot=' + join(out, 'cover.png'),
  pathToFileURL(html).href], { timeout: 30000, stdio: 'pipe' })
