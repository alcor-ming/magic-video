#!/bin/sh
set -eu
# One physical GPU, one browser at a time. Keep mh-check's nonempty file requirement.
node - tests/performance/*.test.mjs <<'JS'
const { resolve } = require('node:path')
const { run } = require('node:test')
const { spec } = require('node:test/reporters')
const files = process.argv.slice(2)
const missing = new Set(files.map(file => resolve(file)))
const events = run({ files, concurrency: 1 })
events.on('test:fail', () => { process.exitCode = 1 })
events.on('test:summary', ({ file, counts }) => {
  if (file && counts.topLevel) missing.delete(resolve(file))
})
events.on('end', () => {
  if (missing.size) {
    console.error('mh-check: no Node tests in ' + [...missing].join(', '))
    process.exitCode = 1
  }
})
events.compose(spec).pipe(process.stdout)
JS
