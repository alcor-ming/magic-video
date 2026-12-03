import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';

const source = await fs.readFile(new URL('../.studio/runtime/cues.js', import.meta.url), 'utf8');
const calls = [];
const location = new URL('http://localhost/api/projects/fixture/preview?revision=1');
const document = {baseURI: 'http://localhost/api/projects/fixture/preview/'};
const context = {window: {}, URL, location, document, fetch: async (url, options) => {
  calls.push({url: url.href, options});
  return {ok: true, json: async () => ({schema_version: 1, text: 'a',
    characters: [{char: 'a', aligned: true, start: 0, end: 1}]})};
}};
vm.runInNewContext(source, context);
const cues = context.window.HarnessCues;
assert.equal((await cues.load()).find('a'), 0);
assert.equal(calls[0].url, document.baseURI + 'runtime/cues.json');
assert.equal(calls[0].options.redirect, 'error');
await cues.load('/fixed/cues.json');
assert.equal(calls[1].url, 'http://localhost/fixed/cues.json');
await assert.rejects(cues.load('https://external.invalid/cues.json'), /cues_require_local_url/);
document.baseURI = 'https://external.invalid/';
await assert.rejects(cues.load(), /cues_require_local_url/);
assert.equal(calls.length, 2, 'cross-origin cues must not be fetched');
console.log('cues baseURI and same-origin guards passed');

// Same fixture and queries as tests/test_explainer_cues.py; Python is the reference.
const python = process.env.PYTHON || 'python3';
const reference = JSON.parse(execFileSync(python, ['-c', `
import json, sys
sys.path[:0] = ['tests', '.studio']
import explainer, test_explainer_cues as shared
cues, sections = shared.anchor_fixture()
cues['beat_grid'] = {'schema_version': 1, 'audio_sha256': 'a' * 64, 'beats_per_bar': 4, 'first_downbeat': 1, 'times': [0, .5, 1, 1.5, 2, 2.5]}
legacy = {'sections': [{k: v for k, v in item.items() if not k.startswith('char_')} for item in sections], 'characters': cues['characters']}
cases = [(query, sections) for query, _ in shared.ANCHOR_CASES]
cases += [({'anchor': 'P002', 'token': '好'}, legacy), ({'anchor': 'P002'}, legacy), ({'anchor': 'P003'}, legacy),
          ({'anchor': 'P001'}, None), ({'anchor': 'P001'}, sections + [sections[0]]), ({'bar': 2, 'beat': 1}, sections)]
results = []
for query, given in cases:
    try:
        results.append(['ok', explainer.find_cue(cues, query, given)])
    except explainer.ExplainerError as error:
        results.append(['error', str(error)])
overlap = []
for query, _ in shared.OVERLAP_CASES:
    try:
        overlap.append([query, ['ok', explainer.find_cue(shared.overlap_fixture(), query)]])
    except explainer.ExplainerError as error:
        overlap.append([query, ['error', str(error)]])
print(json.dumps({'cues': cues, 'cases': cases, 'results': results,
                  'overlap': {'cues': shared.overlap_fixture(), 'cases': overlap}}, ensure_ascii=False))
`], {cwd: new URL('..', import.meta.url), encoding: 'utf8'}));
assert.ok(reference.cases.length >= 16, 'shared anchor fixture loaded');
for (const [index, [query, sections]] of reference.cases.entries()) {
  let actual;
  try { actual = ['ok', cues.from(reference.cues, sections ?? undefined).find(query)]; }
  catch (error) { actual = ['error', error.message]; }
  assert.deepEqual(actual, reference.results[index], `cue query ${JSON.stringify(query)} with ${sections ? 'sections' : 'no sections'}`);
}
for (const [query, expected] of reference.overlap.cases) {
  let actual;
  try { actual = ['ok', cues.from(reference.overlap.cues).find(query)]; }
  catch (error) { actual = ['error', error.message]; }
  assert.deepEqual(actual, expected, `overlapping alignment ${JSON.stringify(query)}`);
}
console.log(`cues anchor/within/beat parity with Python passed (${reference.cases.length + reference.overlap.cases.length} queries)`);

// load() fetches section maps only when asked, through the same same-origin guard.
calls.length = 0;
document.baseURI = 'http://localhost/api/projects/fixture/preview/';
context.fetch = async url => {
  calls.push(url.href);
  return {ok: true, json: async () => url.pathname.endsWith('section_map.json')
    ? {sections: [{anchor: 'P001', start: 0, end: 1, char_start: 0, char_end: 1}]}
    : {schema_version: 1, text: 'a', characters: [{char: 'a', aligned: true, start: 0, end: 1}]}};
};
vm.runInNewContext(source, context);
const loaded = await context.window.HarnessCues.load('runtime/cues.json', {sectionsUrl: 'runtime/section_map.json'});
assert.equal(loaded.find({anchor: 'P001', edge: 'end'}), 1);
assert.deepEqual(calls, [document.baseURI + 'runtime/cues.json', document.baseURI + 'runtime/section_map.json']);
await assert.rejects(context.window.HarnessCues.load('runtime/cues.json', {sectionsUrl: 'https://external.invalid/s.json'}), /cues_require_local_url/);
const bare = await context.window.HarnessCues.load();
assert.throws(() => bare.find({anchor: 'P001'}), /anchor_requires_section_map/);
console.log('cues section map loading passed');
