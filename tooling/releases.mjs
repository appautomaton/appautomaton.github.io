// Released builds of a site. A build is a GitHub prerelease named <site id>-build-<run>.
// sites/<site id>/source.json chooses the one to publish: "newest", a release tag to
// hold that build, or "none" to hold the files committed in public/.
// node tooling/releases.mjs <site id>                   prints the chosen tag
// node tooling/releases.mjs <site id> --apply [tag]     puts that build in place of public/
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {applySnapshot} from './apply-snapshot.mjs'
import {workspaceRoot} from './build.mjs'
import {readJSON} from './sites.mjs'

const archive = 'snapshot.tar.gz'
// Only a workflow of this repository can create a release under this name.
const publisher = 'github-actions[bot]'

function run(command, args) {
  const result = spawnSync(command, args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']})
  if (result.status !== 0) throw result.error || new Error(`${command} ${args.slice(0, 2).join(' ')} failed`)
  return result.stdout
}
export const gh = (...args) => run('gh', args)

export function chooseRelease(id, choice, expected, call = gh) {
  if (choice === 'none') return
  const fields = '{tag: .tag_name, draft, published: .published_at, author: .author.login, assets: [.assets[] | {name, digest}]}'
  const releases = call('api', '--paginate', 'repos/{owner}/{repo}/releases?per_page=100', '--jq', `.[] | ${fields}`)
    .split('\n').filter(Boolean).map(line => JSON.parse(line))
    .filter(release => release.tag.startsWith(`${id}-build-`) && !release.draft && release.author === publisher)
    .sort((a, b) => b.published.localeCompare(a.published))
  const find = tag => releases.find(release => release.tag === tag) || assert.fail(`The release is not available: ${tag}`)
  if (choice !== 'newest') return find(choice)
  if (expected) find(expected)
  return releases[0]
}

export async function unpackRelease(release, folder, call = gh) {
  call('release', 'download', release.tag, '--pattern', archive, '--dir', folder)
  const file = join(folder, archive)
  const digest = 'sha256:' + createHash('sha256').update(await readFile(file)).digest('hex')
  assert.equal(digest, release.assets.find(asset => asset.name === archive)?.digest, `The download does not match the release: ${release.tag}`)
  run('tar', ['-xzf', file, '-C', folder])
}

export async function chosenRelease(id, expected) {
  const {release} = await readJSON(join(workspaceRoot, 'sites', id, 'source.json'))
  return chooseRelease(id, release, expected)
}

// Runs the task in a folder that holds the unpacked release and is removed afterwards.
export async function withFiles(release, task) {
  const folder = await mkdtemp(join(tmpdir(), 'release-'))
  try {
    await unpackRelease(release, folder)
    return await task(folder)
  } finally {
    await rm(folder, {recursive: true, force: true})
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [id, option, expected] = process.argv.slice(2)
  assert(id && [undefined, '--apply'].includes(option), 'Usage: node tooling/releases.mjs <site id> [--apply [tag that must be available]]')
  const release = await chosenRelease(id, expected)
  if (option && release) await withFiles(release, folder => applySnapshot(workspaceRoot, id, folder))
  console.log(option ? `${id}: ${release?.tag || 'committed files in public/'}` : release?.tag || '')
}
