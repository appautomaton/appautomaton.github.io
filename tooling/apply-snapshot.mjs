// Replace one module's published files with a finished build and record its routes and source.
// The snapshot folder holds the build in public/ and its project commit in source.json.
// node tooling/apply-snapshot.mjs <site id> <snapshot folder>
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {promote, workspaceRoot} from './build.mjs'
import {inside, parseSitemap, readJSON, routeFile, validateRegistry, walkFiles} from './sites.mjs'

const redirectTarget = html => html.match(/<meta\s+http-equiv="refresh"\s+content="0;\s*url=([^"]+)"/i)?.[1]

export async function applySnapshot(root, id, snapshot) {
  const build = join(snapshot, 'public')
  const source = await readJSON(join(snapshot, 'source.json'))
  const {repository, commit} = source
  const path = join(root, 'registry/sites.json')
  const registry = await readJSON(path)
  const site = registry.sites.find(site => site.id === id)
  assert(site?.source, `The registry records no project source for ${id}`)
  assert.equal(repository, site.source.repository, `The snapshot was built from another repository: ${id}`)
  assert(/^[a-f\d]{40}$/.test(commit), 'The project commit must be a full SHA')
  await walkFiles(build)

  const routeOf = (address, from = site.publicPath) => {
    const url = new URL(address, registry.origin + from)
    return url.origin === registry.origin ? url.pathname : assert.fail(`Address leaves the origin: ${address}`)
  }
  const local = route => join(build, routeFile(route).slice(site.publicPath.length))
  const maps = await Promise.all(site.sitemaps.map(async url => parseSitemap(await readFile(local(routeOf(url)), 'utf8'))))
  const pages = [...new Set(maps.flatMap(map => map.locations).map(url => routeOf(url)))].sort()
  // Every address that ever moved needs its redirect. The list travels with the snapshot,
  // because the committed registry never sees pages that came and went between releases.
  const known = new Set([...site.pages, ...(site.moved || []), ...(source.moved || [])])
  const moved = [...known].filter(route => !pages.includes(route)).sort()
  for (const route of moved) {
    const target = redirectTarget(await readFile(local(route), 'utf8').catch(() => ''))
    assert(target && pages.includes(routeOf(target, route)), `Removed page needs a redirect to a current page: ${route}`)
  }

  const summary = {added: pages.filter(route => !site.pages.includes(route)), redirected: moved}
  Object.assign(site, {pages, moved, source: {repository, commit}})
  validateRegistry(registry)

  const scratch = join(root, '.build', randomUUID())
  try {
    await mkdir(scratch, {recursive: true})
    await cp(build, join(scratch, 'public'), {recursive: true})
    await writeFile(join(scratch, 'sites.json'), JSON.stringify(registry, null, 2) + '\n')
    await promote([[join(scratch, 'public'), inside(root, site.sourceDir)], [join(scratch, 'sites.json'), path]], scratch)
  } finally {
    await rm(scratch, {recursive: true, force: true})
  }
  await writeFile(join(snapshot, 'source.json'), JSON.stringify({...source, moved}, null, 2) + '\n')
  return {commit, ...summary}
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [id, snapshot] = process.argv.slice(2)
  assert(id && snapshot, 'Usage: node tooling/apply-snapshot.mjs <site id> <snapshot folder>')
  const {commit, added, redirected} = await applySnapshot(workspaceRoot, id, resolve(snapshot))
  console.log(`${id}: applied ${commit}`)
  for (const route of added) console.log(`  added ${route}`)
  for (const route of redirected) console.log(`  redirected ${route}`)
}
