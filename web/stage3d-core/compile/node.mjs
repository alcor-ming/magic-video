import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inflateSync } from 'node:zlib'
import { withModules } from '../../../distribution/runtime/recipe.mjs'
import { preparePaper } from './prepare.mjs'
import { packPaper } from './wire.mjs'

export function preparePaperBundle(plan, bundle) {
  return withModules(async modules => {
    const THREE = await import(pathToFileURL(join(modules,'three/build/three.module.js')))
    const result = await preparePaper(THREE,plan,bundle,{
      inflate:(bytes,maxOutputLength) => inflateSync(bytes,{maxOutputLength}),
      decode:str => Buffer.from(str,'base64')
    })
    return packPaper(result, bytes => Buffer.from(bytes.buffer).toString('base64'))
  })
}
