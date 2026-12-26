import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync} from 'node:fs'
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {contentDigest} from './content-digest.mjs'
import {chooseRelease, unpackRelease} from './releases.mjs'
import {selectCommit} from './select-commit.mjs'

const repository = 'appautomaton/docs'
const sha = letter => letter.repeat(40)
const run = (letter, changes) => ({head_sha: sha(letter), head_branch: 'main', event: 'push', conclusion: 'success', ...changes})

// A project whose main branch holds the commits a to e in that order.
function project(runs, main = 'abcde') {
  const calls = []
  const call = path => {
    calls.push(path)
    if (path.includes('/runs?')) {
      const wanted = new URLSearchParams(path.split('?')[1]).get('head_sha')
      return runs.filter(item => !wanted || item.head_sha === wanted)
    }
    const [base, head] = path.split('/compare/')[1].split('...').map(name => main.indexOf(name === 'main' ? main.at(-1) : name[0]))
    return {status: base < 0 || head < 0 ? 'diverged' : base === head ? 'identical' : head > base ? 'ahead' : 'behind'}
  }
  return {calls, select: options => selectCommit({repository, previous: sha('b'), ...options}, call)}
}

test('a refresh takes the newest tested commit that is still on the main branch', () => {
  const {calls, select} = project([run('f'), run('d'), run('c')])
  assert.equal(select({refresh: true}), sha('d'))
  assert.match(calls[0], /\/ci\.yml\/runs\?branch=main&event=push&status=success&/)
})

test('manual, pull request, branch and failed runs never supply a commit', () => {
  const others = [run('e', {event: 'workflow_dispatch'}), run('e', {event: 'pull_request'}), run('e', {head_branch: 'feature'}), run('e', {conclusion: 'failure'})]
  assert.equal(project([...others, run('c')]).select({refresh: true}), sha('c'))
  assert.throws(() => project(others).select({refresh: true}), /passed its tests/)
})

test('a refresh never goes back to an older commit', () => {
  const {select} = project([run('a')])
  assert.equal(select({refresh: true}), sha('b'))
  assert.throws(() => select({refresh: true, requested: sha('a')}), /older than the published one/)
  assert.throws(() => project([run('c')], 'acde').select({refresh: true}), /not in the history/)
})

test('a template change needs a build even when the project commit is the same', async t => {
  const {select} = project([run('b')])
  assert.equal(select({refresh: true}), sha('b'))
  assert.equal(select({refresh: true, requested: sha('b')}), sha('b'))
  const site = await mkdtemp(join(tmpdir(), 'template-'))
  t.after(() => rm(site, {recursive: true, force: true}))
  await mkdir(join(site, 'src'))
  await writeFile(join(site, 'src/guide.md'), 'guide')
  await writeFile(join(site, 'src/style.css'), 'a {}')
  const published = await contentDigest(site)
  await writeFile(join(site, 'src/style.css'), 'a {}')
  assert.equal(await contentDigest(site), published, 'the same content needs no build')
  await writeFile(join(site, 'src/style.css'), 'b {}')
  assert.notEqual(await contentDigest(site), published)
})

test('a requested commit meets the same conditions', () => {
  const {select} = project([run('d'), run('c')])
  assert.equal(select({refresh: true, requested: sha('c')}), sha('c'))
  assert.throws(() => select({refresh: true, requested: sha('e')}), /passed its tests/)
  for (const requested of ['main', 'c'.repeat(7), '$(id)']) assert.throws(() => select({requested}), /full SHA/)
})

test('a preview reads any commit on the main branch and needs no test record', () => {
  const {calls, select} = project([])
  assert.equal(select({}), sha('b'))
  assert.equal(select({requested: sha('a')}), sha('a'))
  assert.throws(() => select({requested: sha('f')}), /not on the main branch/)
  assert(!calls.some(path => path.includes('/runs?')))
})

const bot = 'github-actions[bot]'
const release = (tag, day, changes) => ({tag, draft: false, published: `2026-12-0${day}T03:00:00Z`, author: bot, assets: [], ...changes})
const listed = releases => () => releases.map(item => JSON.stringify(item) + '\n').join('')

test('the newest release is the one that this repository published last for this site', () => {
  const list = listed([
    release('docs-build-9-1', 2), release('docs-build-8-2', 4), release('docs-extra-build-1-1', 5), release('v1.0.0', 6),
    release('docs-build-10-1', 7, {author: 'someone'}), release('docs-build-11-1', 8, {draft: true, published: null})
  ])
  assert.equal(chooseRelease('docs', 'newest', '', list).tag, 'docs-build-8-2')
  assert.equal(chooseRelease('docs', 'newest', 'docs-build-9-1', list).tag, 'docs-build-8-2')
  assert.throws(() => chooseRelease('docs', 'newest', 'docs-build-12-1', list), /not available/)
  assert.equal(chooseRelease('other', 'newest', '', list), undefined)
})

test('a held release or the committed files win over a newer release', () => {
  const list = listed([release('docs-build-2-1', 4), release('docs-build-1-1', 2), release('docs-build-3-1', 5, {author: 'someone'})])
  assert.equal(chooseRelease('docs', 'docs-build-1-1', 'docs-build-2-1', list).tag, 'docs-build-1-1')
  assert.equal(chooseRelease('docs', 'none', '', () => assert.fail('nothing to look up')), undefined)
  for (const choice of ['docs-build-3-1', 'docs-build-9-1', undefined]) assert.throws(() => chooseRelease('docs', choice, '', list), /not available/)
})

test('a release unpacks into the folder that the snapshot tool reads, and only with its own digest', async t => {
  const root = await mkdtemp(join(tmpdir(), 'release-'))
  t.after(() => rm(root, {recursive: true, force: true}))
  await mkdir(join(root, 'build/public'), {recursive: true})
  await writeFile(join(root, 'build/public/index.html'), 'page')
  await writeFile(join(root, 'build/source.json'), '{}')
  const file = join(root, 'snapshot.tar.gz')
  assert.equal(spawnSync('tar', ['-czf', file, '-C', join(root, 'build'), 'source.json', 'public']).status, 0)
  const digest = 'sha256:' + createHash('sha256').update(await readFile(file)).digest('hex')
  const download = (...args) => {
    assert.deepEqual(args.slice(0, 3), ['release', 'download', 'docs-build-1-1'])
    copyFileSync(file, join(args.at(-1), 'snapshot.tar.gz'))
  }
  for (const [name, assets] of [['good', [{name: 'snapshot.tar.gz', digest}]], ['changed', [{name: 'snapshot.tar.gz', digest: 'sha256:0'}]], ['missing', []]]) {
    const folder = join(root, name)
    await mkdir(folder)
    const unpack = unpackRelease(release('docs-build-1-1', 1, {assets}), folder, download)
    if (name === 'good') await unpack
    else await assert.rejects(unpack, /does not match the release/)
    assert.equal((await readdir(folder)).includes('public'), name === 'good')
  }
  assert.equal(await readFile(join(root, 'good/public/index.html'), 'utf8'), 'page')
})
