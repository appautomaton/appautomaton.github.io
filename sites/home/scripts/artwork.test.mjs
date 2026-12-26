import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from '../src/data/catalog.ts';
import {arrange,artworkManifest,assignArtwork,media,models} from './artwork.mjs';
const projects=catalog.flatMap(group=>group.items);
const others=projects.filter(p=>!artworkManifest.leads.some(lead=>lead.repo===p.repo));
const pair=artwork=>artwork.key+'/'+artwork.medium;

test('every project gets a poster that no other project has',()=>{
 const assigned=assignArtwork(projects);
 assert.equal(assigned.size,projects.length);
 assert.equal(new Set([...assigned.values()].map(a=>a.key)).size,projects.length);
 assert.equal([...assigned.values()].filter(a=>a.lead).length,artworkManifest.leads.length);
 for(const model of models.values()){
  assert.equal(model.license,'CC0-1.0');
  assert(model.url.startsWith('https://polyhaven.com/a/'));
  assert(model.authors.length&&model.alt.length>8);
 }
});
test('a new project takes spare artwork, keeps it, and changes nothing else',()=>{
 const before=assignArtwork(projects),added=[{repo:'new-agent',repoId:1},{repo:'new-model',repoId:2}];
 const after=assignArtwork([...projects,...added]);
 for(const p of projects)assert.deepEqual(after.get(p.repo),before.get(p.repo));
 assert.equal(new Set([...after.values()].map(a=>a.key)).size,projects.length+2);
 assert.deepEqual([...assignArtwork([...projects,...added].reverse())].sort(),[...after].sort());
 const entries=added.map(p=>({repoId:p.repoId,artwork:after.get(p.repo).key,medium:after.get(p.repo).medium}));
 const later=assignArtwork([{repo:'another',repoId:3},...added,...projects],{entries});
 for(const p of added)assert.deepEqual(later.get(p.repo),after.get(p.repo));
});
test('artwork that left the collection is replaced',()=>{
 const [artwork]=assignArtwork([{repo:'old',repoId:9}],{entries:[{repoId:9,artwork:'aperture'}]}).values();
 assert(models.has(artwork.key)&&media.has(artwork.medium));
});
test('a catalog larger than the collection repeats models in other media',()=>{
 const many=Array.from({length:models.size*2},(_,i)=>({repo:'future-'+i,repoId:i+1}));
 const result=[...assignArtwork(many).values()];
 assert.equal(new Set(result.map(a=>a.key)).size,models.size);
 assert(new Set(result.map(pair)).size>many.length*.9);
});
test('the wall has no gaps for any number of projects',()=>{
 const pool=[...models.keys()].flatMap(key=>[...media.keys()].map(medium=>({artwork:{key,medium}})));
 for(let count=1;count<=60;count++){
  const wall=arrange(pool.slice(0,count));
  assert.equal(wall.length,count);
  if(count<9)continue;
  assert.equal((count+wall.filter(p=>p.wide).length)%4,0,`${count} projects leave a gap`);
  for(let at=0,column=0;at<wall.length;at++){
   const span=wall[at].wide?2:1;
   assert(column+span<=4,`${count} projects break a row`);
   column=(column+span)%4;
  }
 }
 const wall=arrange(others.map(p=>({repo:p.repo,artwork:assignArtwork(projects).get(p.repo)})));
 for(let i=1;i<wall.length;i++)assert.notEqual(media.get(wall[i].artwork.medium).tone,media.get(wall[i-1].artwork.medium).tone);
});
