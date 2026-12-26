import assert from 'node:assert/strict'
import {access,readFile} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {catalog,ORIGIN,unitCount} from '../src/data/catalog.ts'
import {assignArtwork} from './artwork.mjs'
import {servedFrom} from './catalog-policy.mjs'
import {validateState} from './catalog-state.mjs'
import {escapeHTML as e} from './interface.mjs'

const read=path=>readFile('dist/'+path,'utf8')
const all=(text,pattern)=>[...text.matchAll(pattern)]
const [html,colophon]=await Promise.all([read('index.html'),read('colophon.html')])
const projects=catalog.flatMap(group=>group.items)

assert.equal(ORIGIN,'https://appautomaton.com','Unexpected publication origin')
assert.equal(all(html,/<h1\b/g).length,1,'Expected one main heading')
assert(html.includes('<meta name="robots" content="index, follow, max-image-preview:large">'),'Production must permit indexing and following')
assert(html.includes('<link rel="canonical" href="https://appautomaton.com/">'),'Wrong homepage canonical')
assert(!/fonts\.googleapis|fonts\.gstatic/.test(html),'Google Fonts are not allowed')
assert(html.includes('href="https://appautomaton.renocrypt.com/"'),'Missing the related field guide')
assert(colophon.includes('https://polyhaven.com/license'),'Missing model license provenance')

// Every project has one poster on the wall and one entry in the catalog below it.
const posters=all(html,/<article class="(?:lead|poster)[\s\S]*?<\/article>/g).map(match=>match[0])
const entries=new Map(all(html,/<li id="project-([^"]+)">[\s\S]*?<\/li>/g).map(match=>[match[1],match[0]]))
assert.equal(posters.length,unitCount,'The wall omitted a project')
assert.equal(entries.size,unitCount,'The catalog omitted a project')
for(const p of projects){
 const entry=entries.get(e(p.repo)),link=`href="${e(p.site??p.source)}"`
 assert(entry?.includes(link)&&entry.includes(`href="${e(p.source)}"`),`Missing a link in the catalog: ${p.repo}`)
 assert(posters.some(poster=>poster.includes(link)&&poster.includes(`>${e(p.repo)}<`)),`Missing a poster: ${p.repo}`)
}
for(const text of [...posters,...entries.values()]){
 assert(!/^<\w+[^>]*\bhidden(?:\s|=|>)/.test(text),'Project content must be visible before JavaScript')
 const links=all(text,/<a\b[^>]*href="([^"]+)"/g).map(match=>match[1])
 assert.equal(links.length,new Set(links).size,'A project repeats links to the same destination')
 assert(!/\brel\s*=\s*["'][^"']*\b(nofollow|ugc|sponsored)\b/i.test(text),'Project links must follow normally')
}
for(const [,label] of all(html,/<a\b[^>]*>([\s\S]*?)<\/a>/gi))assert(label.replace(/<svg\b[\s\S]*?<\/svg>/gi,'').replace(/<[^>]*>/g,'').trim(),'Every link needs text')

const graph=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])
const list=graph['@graph'].find(node=>node['@type']==='ItemList')
assert.equal(list.numberOfItems,unitCount)
assert.equal(list.itemListElement.length,unitCount)
for(const name of ['twitter:title','twitter:description','twitter:image','twitter:image:alt'])assert(html.includes(`name="${name}"`),'Missing social card field: '+name)
const ids=all(html,/\bid="([^"]+)"/g).map(match=>match[1])
assert.equal(ids.length,new Set(ids).size,'Duplicate HTML IDs')

// Everything the page asks for from this host is there, and so are all the pictures.
const folder=html.match(/data-posters="([^"]+)"/)[1]
const wanted=[...html.matchAll(/(?:href|src)="(assets\/[^"#?]+)"/g)].map(match=>match[1])
wanted.push('assets/fonts/UncutSans-Regular.woff2','assets/fonts/UncutSans-Medium.woff2','assets/fonts/UncutSans-LICENSE.txt',folder+'media.js')
for(const [,lead] of all(html,/data-lead="([^"]+)"/g))wanted.push(`${folder}${lead}.js`,`${folder}${lead}.day.webp`,`${folder}${lead}.night.webp`)
for(const [img] of all(html,/<img\b[^>]*>/g))assert(/\balt="[^"]{12,}"/.test(img),'A poster needs a description: '+img)
for(const [,art] of all(html,/data-art="([^"]+)"/g))wanted.push(`${folder}objects/${JSON.parse(art.replaceAll('&quot;','"')).object}.bin.gz`)
await Promise.all(wanted.map(path=>access('dist/'+path)))
await assert.rejects(access(`dist/${folder}view.html`),'A tool for making posters must not be published')

const [sitemap,robots]=await Promise.all([read('sitemap.xml'),read('robots.txt')])
for(const url of [ORIGIN+'/',...projects.map(p=>p.site).filter(url=>servedFrom(ORIGIN,url)),ORIGIN+'/colophon.html'])assert(sitemap.includes(`<loc>${e(url)}</loc>`),`Sitemap omitted ${url}`)
for(const url of [ORIGIN+'/sitemap.xml',...projects.map(p=>p.sitemap).filter(Boolean)])assert(robots.includes(`Sitemap: ${url}`),`robots.txt omitted ${url}`)
assert(!/^Disallow:\s*\/$/m.test(robots),'Production blocks crawling')

for(const [file,budget] of [['app.js',6*1024],['style.css',6*1024]]){
 const size=gzipSync(await readFile('site/assets/'+file)).length
 assert(size<=budget,`${file} exceeds its compressed delivery budget: ${size}/${budget}`)
 console.log(`${file}: ${size} bytes gzip, budget ${budget}`)
}
const share=html.match(/property="og:image" content="https:\/\/appautomaton\.com\/([^"]+)"/)[1]
assert((await readFile('dist/'+share)).length<4e5,'The share image is too heavy')
const touch=await readFile('dist/apple-touch-icon.png')
assert.deepEqual([touch.readUInt32BE(16),touch.readUInt32BE(20)],[180,180],'Wrong size of the touch icon')

const registry=validateState(JSON.parse(await read('catalog-state.json')))
const saved=new Map(registry.entries.map(row=>[row.repoId,row]))
const artwork=assignArtwork(projects,registry)
assert.equal(new Set(projects.map(p=>p.repoId)).size,projects.length,'The catalog repeats a repository identity')
for(const project of projects){
 const entry=saved.get(project.repoId),{key,medium}=artwork.get(project.repo)
 assert(entry&&entry.repo===project.repo,`Missing durable identity: ${project.repo}`)
 assert.equal(entry.order,project.catalogOrder,'Snapshot and registry order differ')
 assert.deepEqual([entry.artwork,entry.medium],[key,medium],`The saved artwork differs from the page: ${project.repo}`)
}
console.log(`verified ${unitCount} projects with their posters, links and discovery files`)
