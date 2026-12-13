import { setTimeout as delay } from 'node:timers/promises'
import { withDraft } from './session.mjs'

const [devRoot, directory, work, variant, python, ...frames] = process.argv.slice(2)
const watch = frames.at(-1) === '--watch'
if (watch) frames.pop()
try {
  await withDraft({ devRoot, directory, work, variant, python }, async session => {
    const images = []
    for (const n of frames) {
      const result = await session.seek(Number(n))
      if (watch) console.log(JSON.stringify(result))
      else images.push(result)
    }
    if (!watch) {
      const { draft, deliveryEligible, watermark, mode } = images[0]
      console.log(JSON.stringify({ draft, deliveryEligible, watermark, mode, images }))
    }
    let running = watch
    const stop = () => { running = false }
    if (watch) process.once('SIGINT', stop)
    while (running) {
      await delay(50)
      if (session.changed()) console.log(JSON.stringify(await session.seek()))
    }
  })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
