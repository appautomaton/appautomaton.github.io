import manifest from '../site/artwork.json' with {type:'json'};
import {createHash} from 'node:crypto';

// Six projects lead the wall with a poster of their own. Every other project gets a
// public model drawn in one of the media. A new project takes a spare model and the
// medium that is used least, and keeps both.
export const artworkManifest=manifest;
export const models=new Map(manifest.models.map(model=>[model.key,model]));
export const media=new Map(manifest.media.map(medium=>[medium.key,medium]));
const score=(repo,key)=>createHash('sha256').update(repo+'\0'+key).digest().readUInt32BE(0);

export function assignArtwork(projects,registry={entries:[]}){
 const prior=new Map(registry.entries.map(row=>[row.repoId,row]));
 const leads=new Map(manifest.leads.map(lead=>[lead.repo,lead]));
 const assigned=new Map(),used=new Map([...models.keys(),...media.keys()].map(key=>[key,0]));
 const give=(repo,object,medium)=>{
  if(!models.has(object)||!media.has(medium))throw new Error(`Unknown artwork for ${repo}: ${object}, ${medium}`);
  for(const key of [object,medium])used.set(key,used.get(key)+1);
  assigned.set(repo,{key:object,medium});
 };
 for(const {repo,repoId} of projects){
  const saved=prior.get(repoId);
  if(leads.has(repo))assigned.set(repo,{key:leads.get(repo).poster,lead:true});
  else if(manifest.assignments[repo])give(repo,manifest.assignments[repo].object,manifest.assignments[repo].medium);
  // Artwork that is no longer in the collection is replaced like that of a new project.
  else if(models.has(saved?.artwork)&&media.has(saved?.medium))give(repo,saved.artwork,saved.medium);
 }
 const spare=(keys,repo)=>[...keys].sort((a,b)=>used.get(a)-used.get(b)||score(repo,b)-score(repo,a)||a.localeCompare(b))[0];
 for(const {repo} of [...projects].sort((a,b)=>(a.catalogOrder??Infinity)-(b.catalogOrder??Infinity)||a.repo.localeCompare(b.repo)))
  if(!assigned.has(repo))give(repo,spare(models.keys(),repo),spare(media.keys(),repo));
 return assigned;
}

// The wall below the leads has four columns. Pale, bright and deep posters take turns, so
// that no two of a kind touch, and a few double ones fill the last row.
export function arrange(posters){
 const rest={bright:[],pale:[],deep:[]},order=[];
 for(const poster of posters)rest[media.get(poster.artwork.medium).tone].push(poster);
 while(order.length<posters.length){
  const near=[order.at(-1),order.at(-4)].map(poster=>poster&&media.get(poster.artwork.medium).tone);
  const tones=Object.keys(rest).filter(tone=>rest[tone].length).sort((a,b)=>near.includes(a)-near.includes(b)||rest[b].length-rest[a].length);
  order.push(rest[tones[0]].shift());
 }
 // Every row holds four singles, or a double and two singles. The double stands left, then right.
 const rows=()=>(order.length-next+doubles)/4,wide=new Set();
 let doubles=(4-order.length%4)%4,next=0;
 if(doubles<2&&doubles+4<=rows()+1)doubles+=4;
 for(let row=0;next<order.length;row++){
  if(doubles&&(row%2===0||doubles>=rows())){wide.add(order[next+(row%4<2?0:2)]);next+=3;doubles--}
  else next+=4;
 }
 return order.map(poster=>({...poster,wide:wide.has(poster)}));
}
