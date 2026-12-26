import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, readFile, readdir, realpath, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {applySnapshot} from './apply-snapshot.mjs'
import {workspaceRoot} from './build.mjs'
import {readJSON, routeFile} from './sites.mjs'

const origin = 'https://appautomaton.com'
const commit = 'a'.repeat(40)
const mapXML = routes => `<?xml version="1.0"?><urlset>${routes.map(route => `<url><loc>${origin}${route}</loc></url>`).join('')}</urlset>`
const moved = target => `<!doctype html><meta http-equiv="refresh" content="0; url=${target}"><h1>Moved</h1>`

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'snapshot-')))
  t.after(() => rm(root, {recursive: true, force: true}))
  const write = async (path, text) => { await mkdir(dirname(join(root, path)), {recursive: true}); await writeFile(join(root, path), text) }
  const publisher = 'appautomaton/appautomaton.github.io'
  await write('registry/sites.json', JSON.stringify({version: 1, phase: 'modular-production', origin, sites: [
    {id: 'home', publicPath: '/', currentPublisher: publisher, publication: 'central', sourceDir: 'sites/home', outputDir: '.', build: {kind: 'static'}, pages: ['/'], sitemaps: [origin + '/sitemap.xml']},
    {id: 'docs', publicPath: '/docs/', currentPublisher: publisher, publication: 'central', sourceDir: 'sites/docs/public', outputDir: '.', build: {kind: 'static'},
      source: {repository: 'appautomaton/docs', commit: 'b'.repeat(40)}, pages: ['/docs/', '/docs/plan/'], sitemaps: [origin + '/docs/sitemap-0.xml']}
  ]}))
  await write('sites/docs/public/index.html', 'published')
  await write('sites/docs/public/old-asset.js', '')
  await write('snapshot/source.json', JSON.stringify({repository: 'appautomaton/docs', commit}))
  await write('snapshot/public/index.html', 'new')
  await write('snapshot/public/guide/index.html', 'guide')
  await write('snapshot/public/sitemap-0.xml', mapXML(['/docs/', '/docs/guide/']))
  const before = await readFile(join(root, 'registry/sites.json'), 'utf8')
  const unchanged = async () => {
    assert.equal(await readFile(join(root, 'registry/sites.json'), 'utf8'), before)
    assert.deepEqual((await readdir(join(root, 'sites/docs/public'))).sort(), ['index.html', 'old-asset.js'])
  }
  return {root, write, unchanged, apply: () => applySnapshot(root, 'docs', join(root, 'snapshot'))}
}

test('a build replaces the published files and records its routes and commit', async t => {
  const {root, write, apply} = await fixture(t)
  await write('snapshot/public/plan/index.html', moved('/docs/guide/'))
  const homeBefore = (await readJSON(join(root, 'registry/sites.json'))).sites[0]
  assert.deepEqual(await apply(), {commit, added: ['/docs/guide/'], redirected: ['/docs/plan/']})
  assert.deepEqual((await readdir(join(root, 'sites/docs/public'))).sort(), ['guide', 'index.html', 'plan', 'sitemap-0.xml'])
  assert.deepEqual(await readdir(join(root, '.build')), [])
  const [home, site] = (await readJSON(join(root, 'registry/sites.json'))).sites
  assert.deepEqual(home, homeBefore)
  assert.deepEqual(site.pages, ['/docs/', '/docs/guide/'])
  assert.deepEqual(site.source, {repository: 'appautomaton/docs', commit})
  await rm(join(root, 'snapshot/public/plan'), {recursive: true})
  await assert.rejects(apply(), /needs a redirect.*\/docs\/plan\//, 'a later build keeps the redirect')
})

test('a removed page without a working redirect leaves the published files alone', async t => {
  const {write, unchanged, apply} = await fixture(t)
  await assert.rejects(apply(), /needs a redirect.*\/docs\/plan\//)
  await write('snapshot/public/plan/index.html', moved('/docs/elsewhere/'))
  await assert.rejects(apply(), /needs a redirect/)
  await write('snapshot/public/plan/index.html', moved('https://elsewhere.example/docs/guide/'))
  await assert.rejects(apply(), /leaves the origin/)
  await unchanged()
})

test('a page that came and went between releases keeps its redirect on every fresh checkout', async t => {
  const {root, write} = await fixture(t)
  const committed = await readFile(join(root, 'registry/sites.json'), 'utf8')
  const release = async (name, routes, redirects) => {
    await write(`${name}/source.json`, JSON.stringify({repository: 'appautomaton/docs', commit}))
    await write(`${name}/public/sitemap-0.xml`, mapXML(routes))
    for (const route of routes) await write(name + '/public' + routeFile(route).slice('/docs'.length), 'page')
    for (const [route, target] of Object.entries(redirects)) await write(name + '/public' + routeFile(route).slice('/docs'.length), moved(target))
  }
  // Each refresh starts from the committed registry and knows only the release before it.
  const refresh = async (previous, next) => {
    await write('registry/sites.json', committed)
    if (previous) await applySnapshot(root, 'docs', join(root, previous))
    return applySnapshot(root, 'docs', join(root, next))
  }
  const plan = {'/docs/plan/': '/docs/'}, guide = {'/docs/guide/': '/docs/'}
  await release('first', ['/docs/', '/docs/guide/'], plan)
  await refresh('', 'first')
  await release('unannounced', ['/docs/'], plan)
  await assert.rejects(refresh('first', 'unannounced'), /needs a redirect.*\/docs\/guide\//)
  await release('second', ['/docs/'], {...plan, ...guide})
  assert.deepEqual((await refresh('first', 'second')).redirected, ['/docs/guide/', '/docs/plan/'])
  await release('third', ['/docs/', '/docs/new/'], {...plan, ...guide})
  await refresh('second', 'third')
  await release('forgetful', ['/docs/', '/docs/new/'], plan)
  await assert.rejects(refresh('third', 'forgetful'), /needs a redirect.*\/docs\/guide\//)
  await release('returned', ['/docs/', '/docs/guide/'], {...plan, '/docs/new/': '/docs/'})
  assert.deepEqual((await refresh('third', 'returned')).redirected, ['/docs/new/', '/docs/plan/'])
})

test('a snapshot from another repository or without a full commit is refused', async t => {
  const {write, unchanged, apply} = await fixture(t)
  await write('snapshot/public/plan/index.html', moved('/docs/guide/'))
  await write('snapshot/source.json', JSON.stringify({repository: 'someone/docs', commit}))
  await assert.rejects(apply(), /another repository/)
  await write('snapshot/source.json', JSON.stringify({repository: 'appautomaton/docs', commit: 'main'}))
  await assert.rejects(apply(), /full SHA/)
  await unchanged()
})

test('the MLX Atomistic template redirects its retired roadmap address', async () => {
  const site = (await readJSON(join(workspaceRoot, 'registry/sites.json'))).sites.find(site => site.id === 'mlx-atomistic')
  const route = '/mlx-atomistic/dft/dft-roadmap/', target = '/mlx-atomistic/dft/dft-production-core/'
  const html = await readFile(join(workspaceRoot, 'sites/mlx-atomistic/site/public', routeFile(route).slice(site.publicPath.length)), 'utf8')
  assert(html.includes(`<meta http-equiv="refresh" content="0; url=${target}">`))
  assert(html.includes(`<link rel="canonical" href="${origin}${target}">`))
  assert(html.includes(`<a href="${target}">`))
  assert(site.pages.includes(target))
})
