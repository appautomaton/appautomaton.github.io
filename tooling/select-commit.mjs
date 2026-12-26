// Choose the project commit that a build reads, and print it as workflow outputs.
// An empty commit means that nothing should be built.
// MODE=preview|refresh REQUESTED=<sha or empty> node tooling/select-commit.mjs <site id>
import assert from 'node:assert/strict'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {workspaceRoot} from './build.mjs'
import {chosenRelease, gh, withFiles} from './releases.mjs'
import {readJSON} from './sites.mjs'

const api = (path, filter) => JSON.parse(gh('api', path, '--jq', filter))

export function selectCommit({repository, previous, requested = '', refresh = false}, call = api) {
  assert(/^appautomaton\/[\w.-]+$/.test(repository), `Unexpected project repository: ${repository}`)
  assert(!requested || /^[a-f\d]{40}$/.test(requested), 'The project commit must be a full SHA')
  const compare = (base, head) => call(`repos/${repository}/compare/${base}...${head}`, '{status}').status
  // GitHub also serves commits from forks under this repository's name, so a full
  // SHA alone does not prove that the project merged it.
  const onMain = commit => ['identical', 'behind'].includes(compare('main', commit))

  if (!refresh) {
    const commit = requested || previous
    assert(onMain(commit), `The commit is not on the main branch of ${repository}: ${commit}`)
    return commit
  }

  const query = new URLSearchParams({branch: 'main', event: 'push', status: 'success', per_page: '30', ...(requested && {head_sha: requested})})
  const commit = call(`repos/${repository}/actions/workflows/ci.yml/runs?${query}`, '[.workflow_runs[] | {head_sha, head_branch, event, conclusion}]')
    .filter(run => run.head_branch === 'main' && run.event === 'push' && run.conclusion === 'success')
    .map(run => run.head_sha).find(onMain)
  assert(commit, `No commit on the main branch of ${repository} passed its tests: ${requested || 'last 30 runs'}`)

  // Keep the published commit when nothing newer passed. The template may still have changed.
  const order = compare(previous, commit)
  assert(order !== 'diverged', `The published commit is not in the history of ${commit}: ${previous}`)
  assert(order !== 'behind' || !requested, `The commit is older than the published one: ${requested}`)
  return order === 'behind' ? previous : commit
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [id] = process.argv.slice(2)
  const {MODE: mode, REQUESTED: requested, GITHUB_EVENT_NAME: event} = process.env
  assert(id && ['preview', 'refresh'].includes(mode), 'Usage: MODE=preview|refresh node tooling/select-commit.mjs <site id>')
  const first = await readJSON(join(workspaceRoot, 'sites', id, 'source.json'))
  const release = await chosenRelease(id)
  const published = release ? await withFiles(release, folder => readJSON(join(folder, 'source.json'))) : first
  // While a build is held, the schedule leaves the site alone. A refresh by hand still
  // releases a build, which waits until source.json says "newest" again.
  const held = first.release !== 'newest'
  if (held) console.error(`::notice::source.json holds "${first.release}". A new build is not published.`)
  const commit = held && event === 'schedule' ? '' : selectCommit({repository: first.repository, previous: published.commit, requested, refresh: mode === 'refresh'})
  const outputs = {repository: first.repository, commit, published: release?.tag || '', content: published.content || '', held: held || ''}
  for (const [name, value] of Object.entries(outputs)) console.log(`${name}=${value}`)
}
