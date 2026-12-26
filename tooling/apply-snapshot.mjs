// Replace a module's published files with a finished build and record its routes and source.
// node tooling/apply-snapshot.mjs <site id> <build folder> <project commit>
import assert from 'node:assert/strict'
import {cp, readFile, rename, rm, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {workspaceRoot} from './build.mjs'
import {inside, parseSitemap, readJSON, routeFile, validateRegistry, walkFiles} from './sites.mjs'

const redirectTarget = html => html.match(/<meta\s+http-equiv="refresh"\s+content="0;\s*url=([^"]+)"/i)?.[1]

export async function applySnapshot(root, id, build, commit) {
  assert(/^[a-f\d]{40}$/.test(commit), 'The project commit must be a full SHA')
  const path = join(root, 'registry/sites.json')
  const registry = await readJSON(path)
  const site = registry.sites.find(site => site.id === id)
  assert(site?.source, `The registry records no project source for ${id}`)
  await walkFiles(build)

  const local = route => join(build, routeFile(route).slice(site.publicPath.length))
  const maps = await Promise.all(site.sitemaps.map(async url => parseSitemap(await readFile(local(new URL(url).pathname), 'utf8'))))
  const pages = [...new Set(maps.flatMap(map => map.locations).map(url => new URL(url).pathname))].sort()
  for (const route of site.pages.filter(route => !pages.includes(route))) {
    const target = redirectTarget(await readFile(local(route), 'utf8').catch(() => ''))
    assert(target && pages.includes(new URL(target, registry.origin).pathname), `Removed page needs a redirect to a current page: ${route}`)
  }

  const summary = {added: pages.filter(route => !site.pages.includes(route)), redirected: site.pages.filter(route => !pages.includes(route))}
  Object.assign(site, {pages, source: {...site.source, commit}})
  validateRegistry(registry)
  const published = inside(root, site.sourceDir)
  await rm(published, {recursive: true})
  await cp(build, published, {recursive: true})
  await writeFile(path + '.new', JSON.stringify(registry, null, 2) + '\n')
  await rename(path + '.new', path)
  return summary
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [id, build, commit] = process.argv.slice(2)
  assert(id && build && commit, 'Usage: node tooling/apply-snapshot.mjs <site id> <build folder> <project commit>')
  const {added, redirected} = await applySnapshot(workspaceRoot, id, resolve(build), commit)
  console.log(`${id}: applied ${commit}`)
  for (const route of added) console.log(`  added ${route}`)
  for (const route of redirected) console.log(`  redirected ${route}`)
}
