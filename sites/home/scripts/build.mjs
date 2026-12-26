import {createHash} from 'node:crypto'
import {cp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {catalog,ORIGIN,unitCount} from '../src/data/catalog.ts'
import {servedFrom} from './catalog-policy.mjs'
import {renderLlms} from './discovery-files.mjs'
import {arrange,artworkManifest,assignArtwork,media,models} from './artwork.mjs'
import {escapeHTML as e,editorial,icon,logo} from './interface.mjs'

const ROOT=join(dirname(fileURLToPath(import.meta.url)),'..')
const OUT=join(ROOT,'dist'),ASSETS=join(ROOT,'site/assets'),POSTERS=join(ASSETS,'posters')
const fingerprint=(...parts)=>{const hash=createHash('sha256');for(const part of parts)hash.update(part);return hash.digest('hex').slice(0,12)}
// dist is generated output only. It never contains repository-owned project sites.
await rm(OUT,{recursive:true,force:true})
await mkdir(join(OUT,'assets'),{recursive:true})

async function publish(name,extension){
 const bytes=await readFile(join(ASSETS,`${name}.${extension}`))
 const file=`${name}.${fingerprint(bytes)}.${extension}`
 await writeFile(join(OUT,'assets',file),bytes)
 return {bytes,url:'assets/'+file}
}
const [style,script,social,touch]=await Promise.all([['style','css'],['app','js'],['social','jpg'],['touch-icon','png']].map(file=>publish(...file)))
await writeFile(join(OUT,'apple-touch-icon.png'),touch.bytes)
await cp(join(ASSETS,'fonts'),join(OUT,'assets/fonts'),{recursive:true})
await cp(join(ASSETS,'mark.svg'),join(OUT,'assets/mark.svg'))
await cp(join(ASSETS,'mark.svg'),join(OUT,'favicon.svg'))

const rootUrl=ORIGIN+'/',fieldGuide='https://appautomaton.renocrypt.com/'
const registry=JSON.parse(await readFile(join(ROOT,'src/data/catalog-state.json'),'utf8'))
const groups=catalog.map(group=>({...group,items:group.items.map(p=>({...p,description:editorial(p.description),line:editorial(p.line),group:group.key,groupName:group.label}))}))
const projects=groups.flatMap(group=>group.items)
const artwork=assignArtwork(projects,registry)

// Only the posters on the page are published. One hash in the name of their folder covers
// all of them, so they can load each other by plain relative names.
const leads=artworkManifest.leads.flatMap(lead=>{const project=projects.find(p=>p.repo===lead.repo);return project?[{...project,...lead}]:[]})
const others=arrange(projects.filter(p=>!artwork.get(p.repo).lead).map(p=>({...p,artwork:artwork.get(p.repo)})))
const files=(await readdir(POSTERS)).filter(name=>name==='media.js'||leads.some(lead=>name.startsWith(lead.poster+'.')&&!name.includes('.make.')))
files.push(...new Set(others.map(p=>`objects/${p.artwork.key}.bin.gz`)))
const posters=await Promise.all(files.sort().map(async name=>[name,await readFile(join(POSTERS,name))]))
const folder=`assets/posters.${fingerprint(...posters.flat())}/`
await mkdir(join(OUT,folder,'objects'),{recursive:true})
for(const [name,bytes] of posters)await writeFile(join(OUT,folder,name),bytes)
for(const lead of leads)lead.type=(await import(join(POSTERS,lead.poster+'.js'))).type
// Fontshare numbers an italic one above its upright, so 401 is the italic of 400.
const italic=type=>type.weight%100===1
const weights=Map.groupBy(leads.map(lead=>lead.type),type=>type.family.toLowerCase().replaceAll(' ','-'))
const faces=[...weights].map(([family,types])=>family+'@'+[...new Set(types.map(type=>type.weight))].sort().join(','))
const fonts='https://api.fontshare.com/v2/css?'+faces.map((face,i)=>`f%5B${i}%5D=${face}`).join('&')+'&display=swap'

const title='App Automaton. Open tools for coding agents and local AI'
const statement='An open workshop. We give coding agents new skills and teach Macs to speak, see and simulate.'
const description=`${unitCount} open projects for coding agents, local AI on Apple silicon and creative work. Speech, vision, molecules, music, documents and more.`
const picture='A wall of posters, one for each App Automaton project.'
const pictured=p=>{const lead=leads.find(lead=>lead.repo===p.repo);return lead?{image:`${rootUrl}${folder}${lead.poster}.day.webp`}:{}}
const graph={'@context':'https://schema.org','@graph':[
 {'@type':'WebSite','@id':rootUrl+'#website',url:rootUrl,name:'App Automaton',description,publisher:{'@id':rootUrl+'#org'}},
 {'@type':'Organization','@id':rootUrl+'#org',name:'App Automaton',url:rootUrl,logo:rootUrl+'assets/mark.svg',parentOrganization:{'@type':'Organization',name:'AppCubic',url:'https://www.appcubic.com/'},sameAs:['https://github.com/appautomaton','https://huggingface.co/appautomaton']},
 {'@type':'CollectionPage','@id':rootUrl+'#page',url:rootUrl,name:title,description,isPartOf:{'@id':rootUrl+'#website'},mainEntity:{'@id':rootUrl+'#catalog'},relatedLink:fieldGuide,primaryImageOfPage:{'@type':'ImageObject',url:rootUrl+social.url,width:1200,height:630,caption:picture}},
 {'@type':'ItemList','@id':rootUrl+'#catalog',name:'The App Automaton project catalog',numberOfItems:projects.length,itemListElement:projects.map((p,i)=>({'@type':'ListItem',position:i+1,item:{'@type':'SoftwareSourceCode','@id':(p.site??p.source)+'#project',name:p.repo,...(p.alsoKnownAs.length?{alternateName:p.alsoKnownAs}:{}),description:p.description,url:p.site??p.source,codeRepository:p.source,...pictured(p),isPartOf:{'@id':rootUrl+'#website'}}}))},
]}

const head=(title,desc,canonical=rootUrl)=>`<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(title)}</title>
<meta name="description" content="${e(desc)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="${e(canonical)}">
<meta name="theme-color" content="#ffffff">
<meta property="og:type" content="website">
<meta property="og:site_name" content="App Automaton">
<meta property="og:title" content="${e(title)}">
<meta property="og:description" content="${e(desc)}">
<meta property="og:url" content="${e(canonical)}">
<meta property="og:image" content="${rootUrl}${social.url}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${picture}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${e(title)}">
<meta name="twitter:description" content="${e(desc)}">
<meta name="twitter:image" content="${rootUrl}${social.url}">
<meta name="twitter:image:alt" content="${picture}">
<link rel="icon" href="assets/mark.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${touch.url}" sizes="180x180">
<link rel="preload" href="assets/fonts/UncutSans-Regular.woff2" as="font" type="font/woff2" crossorigin>
<script>(()=>{const r=document.documentElement;let t,m;try{t=localStorage.getItem('aa-mode');m=localStorage.getItem('aa-motion')}catch{}r.dataset.theme=t==='light'?'day':t==='dark'?'night':matchMedia('(prefers-color-scheme: dark)').matches?'night':'day';r.dataset.motion=m==='off'||matchMedia('(prefers-reduced-motion: reduce)').matches?'off':'on'
// A poster grows into the page of its project and shrinks back on the way home. This stands here
// because a page that opens fresh is shown before its modules run.
const carry=(e,url)=>{const v=e.viewTransition;if(!v)return;const a=r.dataset.motion==='on'&&url&&[...document.links].find(a=>url.startsWith(a.href)&&a.querySelector('canvas')),f=a&&(a.querySelector('.art')??a),b=f&&f.getBoundingClientRect();if(!b||b.bottom<0||b.top>innerHeight)return v.skipTransition();f.style.viewTransitionName='poster';v.finished.finally(()=>{f.style.viewTransitionName=''})}
addEventListener('pageswap',e=>carry(e,e.activation?.entry.url));addEventListener('pagereveal',e=>carry(e,window.navigation?.activation?.from?.url))
// Readers whose browser is set to Chinese go straight to the Chinese edition, unless they chose English.
if(/^zh\\b/i.test(navigator.language))addEventListener('DOMContentLoaded',()=>{let l='en';try{l=localStorage.getItem('aa-language')}catch{}if(l!=='en')for(const a of document.querySelectorAll('[data-chinese]'))a.href+='zh/'})})()</script>
<link rel="stylesheet" href="${style.url}">`

const destination=p=>e(p.site??p.source)
const link=p=>`href="${destination(p)}"${p.site&&p.chinese?' data-chinese':''}`
const name=p=>e(p.repo)
const lead=p=>`<article class="lead" style="--ground:${p.ground[0]};--ground-night:${p.ground[1]};--ink:${p.type.ink.day};--ink-night:${p.type.ink.night};--family:'${p.type.family}';--weight:${p.type.weight-italic(p.type)};${italic(p.type)?'--style:italic;':''}--size:${p.type.size};--spacing:${p.type.spacing}">
<a ${link(p)}><picture><source srcset="${folder}${p.poster}.night.webp" media="(prefers-color-scheme: dark)"><img src="${folder}${p.poster}.day.webp" alt="${e(p.alt)}" width="960" height="626"></picture><canvas data-lead="${p.poster}" aria-hidden="true"></canvas><h2>${name(p)}</h2><p>${e(p.line)}</p></a>
</article>`
const poster=p=>{
 const {turn,zoom,shift}=models.get(p.artwork.key),[day,night]=media.get(p.artwork.medium).ground
 return `<article class="poster${p.wide?' wide':''}" style="--ground:${day};--ground-night:${night}">
<a ${link(p)}><span class="art"><canvas data-art="${e(JSON.stringify({object:p.artwork.key,medium:p.artwork.medium,turn,zoom,shift}))}" aria-hidden="true"></canvas></span><h3>${name(p)}</h3><p>${e(p.line)}</p></a>
</article>`
}
const entry=p=>`<li id="project-${e(p.repo)}"><h4><a ${link(p)}>${name(p)}</a></h4>${p.site?`<a class="source" href="${e(p.source)}">Source<span class="sr-only"> of ${e(p.repo)}</span></a>`:''}<p>${e(p.description)}</p></li>`
const page=(attributes,top,body)=>`<!doctype html>
<html lang="en" data-theme="day">
<head>
${top}
</head>
<body${attributes}>
${body}
</body>
</html>
`

await writeFile(join(OUT,'index.html'),page(` data-posters="${folder}"`,`${head(title,description)}
<link rel="preconnect" href="https://cdn.fontshare.com" crossorigin>
<link rel="stylesheet" href="${e(fonts)}">
${leads.map(p=>`<link rel="modulepreload" href="${folder}${p.poster}.js">`).join('\n')}
<script type="application/ld+json">${JSON.stringify(graph).replaceAll('<','\\u003c')}</script>
<script type="module" src="${script.url}"></script>`,`<a class="skip" href="#projects">Skip to the projects</a>
<header class="top" id="top">
<a class="brand" href="./">${logo()}<span>App Automaton</span></a>
<h1>${statement}</h1>
<nav aria-label="Main">
<a href="#catalog">All projects</a>
<a href="https://github.com/appautomaton">GitHub</a>
<button class="theme" type="button" hidden aria-label="Use dark colours">${icon('sun','sun')}${icon('moon','moon')}</button>
<button class="motion" type="button" hidden aria-label="Motion" aria-pressed="true">${icon('pause','pause')}${icon('play','play')}</button>
</nav>
</header>
<main>
<section class="leads" id="projects" aria-label="${leads.length} projects to begin with">
${leads.map(lead).join('\n')}
</section>
<section class="more" aria-labelledby="more-title">
<h2 id="more-title">${others.length} more</h2>
<div class="posters">
${others.map(poster).join('\n')}
</div>
</section>
<section class="catalog" id="catalog" aria-labelledby="catalog-title">
<h2 id="catalog-title">All ${unitCount} projects</h2>
${groups.map(group=>`<section class="shelf" id="shelf-${group.key}" aria-labelledby="shelf-title-${group.key}">
<div><h3 id="shelf-title-${group.key}">${e(group.label)}</h3><p>${e(group.blurb)}</p></div>
<ul>
${group.items.map(entry).join('\n')}
</ul>
</section>`).join('\n')}
</section>
</main>
<footer>
<p>App Automaton is the open workshop of <a href="https://www.appcubic.com/appautomaton/">AppCubic</a>. The code is public, and every project has its own documentation and terms.</p>
<ul>
<li><a href="https://github.com/appautomaton">GitHub</a></li>
<li><a href="https://huggingface.co/appautomaton">Models on Hugging Face</a></li>
<li><a href="${fieldGuide}">Field guide by RenoCrypt</a></li>
<li><a href="https://www.renocrypt.com/">Research and writing</a></li>
</ul>
<ul>
<li><a href="colophon.html">Art and type</a></li>
<li><a href="llms.txt">Text edition</a></li>
<li><a href="catalog.json">Catalog as JSON</a></li>
</ul>
</footer>`))

const hasSite=projects.filter(p=>p.site)
const sitemapUrls=[rootUrl,...hasSite.map(p=>p.site).filter(url=>servedFrom(ORIGIN,url)),rootUrl+'colophon.html']
await writeFile(join(OUT,'sitemap.xml'),`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapUrls.map(url=>{const p=projects.find(p=>p.site===url);return `<url><loc>${e(url)}</loc>${p?.lastmod?`<lastmod>${p.lastmod}</lastmod>`:''}</url>`}).join('')}</urlset>\n`)
const sitemaps=[...new Set([rootUrl+'sitemap.xml',...projects.map(p=>p.sitemap).filter(Boolean)])].sort()
await writeFile(join(OUT,'robots.txt'),`User-agent: *\nAllow: /\n\n${sitemaps.map(url=>'Sitemap: '+url).join('\n')}\n`)
await writeFile(join(OUT,'llms.txt'),renderLlms(catalog,ORIGIN).replace('- [RenoCrypt]',`- [RenoCrypt field guide](${fieldGuide}): another way to explore the project websites.\n- [RenoCrypt]`))
await writeFile(join(OUT,'catalog.json'),JSON.stringify({organization:'appautomaton',url:rootUrl,catalogStateVersion:1,projects},null,2)+'\n')
await writeFile(join(OUT,'catalog-state.json'),JSON.stringify(registry,null,2)+'\n')

const shown=[...leads.filter(p=>p.model),...others.map(p=>({...p,model:models.get(p.artwork.key)}))].map(({repo,model})=>({project:repo,model})).sort((a,b)=>a.model.title.localeCompare(b.model.title))
await writeFile(join(OUT,'colophon.html'),page(' class="plain"',head('Art and type of the App Automaton website','How the posters on the App Automaton homepage are made, and whose models and typefaces they use.',rootUrl+'colophon.html'),`<main>
<a class="brand" href="./">${logo()}<span>App Automaton</span></a>
<h1>Art and type</h1>
<p>Every project has a poster of its own. The browser draws them, and draws again only while one of them moves.</p>
<h2>Six posters from the work itself</h2>
<p>The first six are made for their projects from something the project produced, such as a simulated protein, a recorded conversation or a finished song.</p>
<h2>Public models</h2>
<p>The other posters draw a model from <a href="https://polyhaven.com/models">Poly Haven</a> in one of ${media.size} media written for this page. The models are free for any use under <a href="https://polyhaven.com/license">CC0</a>. We thank the artists.</p>
<ul class="credits">
${shown.map(({project,model})=>`<li><a href="${e(model.url)}">${e(model.title)}</a> by ${e(model.authors.join(', '))}, on the poster of ${e(project)}</li>`).join('\n')}
</ul>
<h2>Type</h2>
<p>The page is set in Uncut Sans by Kasper Nordkvist, under the <a href="assets/fonts/UncutSans-LICENSE.txt">SIL Open Font License</a>. The names on the six posters are set in ${[...new Set(leads.map(p=>p.type.family))].join(', ').replace(/, ([^,]+)$/,' and $1')} from <a href="https://www.fontshare.com/">Fontshare</a>.</p>
<h2>How the page stays current</h2>
<p>The projects come from the public GitHub organization. The page is built again every other day. A new project with a website gets its place and its poster by itself.</p>
<p><a href="https://github.com/appautomaton/appautomaton.github.io">Source of this website</a></p>
</main>`))
await writeFile(join(OUT,'404.html'),page(' class="plain"',`<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found, App Automaton</title>
<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="/${style.url}">`,`<main>
<a class="brand" href="${rootUrl}">${logo()}<span>App Automaton</span></a>
<h1>This page does not exist</h1>
<p>It may have moved. <a href="${rootUrl}">See all projects</a></p>
</main>`))
await writeFile(join(OUT,'.nojekyll'),'')
console.log(`rendered dist/index.html with ${leads.length} lead posters and ${others.length} others`)
console.log(`wrote dist/llms.txt with ${projects.length} projects`)
console.log(`wrote dist/sitemap.xml with ${sitemapUrls.length} URLs`)
console.log(`wrote dist/robots.txt declaring ${sitemaps.length} sitemaps`)
