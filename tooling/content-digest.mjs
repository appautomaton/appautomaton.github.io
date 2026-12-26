// Print one digest for every file in a folder, by name and content.
// node tooling/content-digest.mjs <folder>
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {fileHashes} from './sites.mjs'

export const contentDigest = async folder =>
  createHash('sha256').update(JSON.stringify(await fileHashes(folder))).digest('hex')

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  assert(process.argv[2], 'Usage: node tooling/content-digest.mjs <folder>')
  console.log(await contentDigest(resolve(process.argv[2])))
}
