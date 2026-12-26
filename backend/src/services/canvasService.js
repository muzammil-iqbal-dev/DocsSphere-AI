const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Document = require('../models/Document');
const { sampleDocumentText } = require('./semanticMetadataService');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');

const Graph = mongoose.model('CanvasGraph', new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  profiles: { type: Object, default: {} },
  pairs: { type: Object, default: {} },
  nodes: { type: Array, default: [] },
  edges: { type: Array, default: [] },
  preferences: { type: Object, default: {} },
}, { minimize: false, optimisticConcurrency: true }));

const stop = new Set(('the and for are was with this that what where who how from have has had can will their they you your each which into its these those when there also more than not use used using such about some other one two any all may between through first following below based example examples type types define definition introduction introductory understanding overview basic lesson notes chapter page section question questions exercise exercises practice tutorial assignment task tasks lab report class student name submitted university department semester course date instructor teacher document file pdf source code output cell cells run setup install upload activity original additional general unknown datafile record extracted information answer answers given write solution then should would could been being only part number different').split(' '));
const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const stem = s => /(?:xes|ches|shes|sses)$/.test(s) ? s.slice(0,-2) : s.length > 4 && s.endsWith('ies') ? s.slice(0,-3)+'y'
  : s.length > 3 && /[^siu]s$/.test(s) ? s.slice(0,-1) : s;
const tokens = s => norm(s).split(' ').filter(t => t.length > 2 && !stop.has(t) && /^\p{L}+$/u.test(t));
const key = s => tokens(s).map(stem).join(' ');
const title = s => s.replace(/^\p{L}/u, c => c.toUpperCase());
const hash = s => crypto.createHash('sha256').update(s).digest('hex').slice(0,24);
const overlap = (a,b) => a.filter(x => b.includes(x));
function content(d) {
  const raw = d.text || '';
  if (!/\.ipynb$/i.test(d.originalName) && !/^\s*\{[\s\S]*?"cells"\s*:/.test(raw.slice(0,3000))) return raw;
  try {
    return JSON.parse(raw).cells.filter(c => c.cell_type === 'markdown')
      .map(c => Array.isArray(c.source) ? c.source.join('') : c.source).join('\n');
  } catch { return ''; }
}
function describe(d) {
  const source=content(d);
  const body=sampleDocumentText(source,60000).replace(/\[Representative section \d+\]/g,'');
  const heading=body.trim().match(/^#{0,3}\s*([\p{L} ]{4,48})\s*(?:[:|–—]| - )\s*[^\n]+/u);
  const subject=norm(d.subjectArea);
  const inferred=heading && tokens(heading[1]).length>=2 ? norm(heading[1]) : '';
  const subjectWords=new Set(tokens(subject||inferred).map(stem));
  const counts = new Map(), labels = new Map();
  const words = tokens(body);
  for (const w of words) {
    const k = stem(w);
    counts.set(k, (counts.get(k)||0)+1);
    if (!labels.has(k) || w.endsWith('s')) labels.set(k,w);
  }
  const lead = new Set(tokens(body.slice(0,140)).map(stem));
  const ranked = [...counts.keys()].sort((a,b) => (counts.get(b)+2*lead.has(b))-(counts.get(a)+2*lead.has(a)));
  
  const valid = s => s && s !== key(subject) && s.split(' ').every(w => counts.has(w));
  const tags = [...new Set((d.topics||[]).map(key).filter(t=>valid(t)&&!subjectWords.has(t)))].slice(0,8);
  const concepts = [...new Set((d.concepts||[]).map(key).filter(valid))].slice(0,12);
  const anchors = ranked.filter(w => !subjectWords.has(w) && valid(w) && (counts.get(w)>=2 || (words.length<65 && lead.has(w)))).slice(0,10);
  const keywords = ranked.slice(0,24);
  return { subject: ['general','unknown','other','none'].includes(subject)?'':subject,
    inferred, tags, concepts, anchors, keywords, labels: Object.fromEntries(keywords.map(k=>[k,labels.get(k)])),
    practice: /\b(exercises?|practice|quiz|questions?)\b/i.test(body.slice(0,500)),
    excerpt: body.slice(0,200).trim(), input: sampleDocumentText(body,4500) };
}
function cosine(a,b) {
  if (!a.length || a.length!==b.length) return 0;
  let dot=0,x=0,y=0;
  for(let i=0;i<a.length;i++){dot+=a[i]*b[i];x+=a[i]**2;y+=b[i]**2;}
  return Math.min(1,Math.max(0,dot/Math.sqrt(x*y)||0));
}
function compare(a,b) {
  if(a.subject && b.subject && a.subject!==b.subject) return null;
  const score=cosine(a.vector,b.vector);
  const shared=overlap(a.tags,b.tags);
  const concepts=overlap(a.concepts,b.concepts);
  const common=overlap(a.anchors,b.anchors).filter(w=> !tokens(a.subject+' '+b.subject).map(stem).includes(w));
  const semantic=a.deep && b.deep && score>=0.86;
  if (!shared.length && a.tags.length && b.tags.length && (!semantic || !concepts.length)) return null;
  const focal=common.find(w=>a.anchors.indexOf(w)<3 && b.anchors.indexOf(w)<3);
  const phrase=common.length>=2 && score>=0.45 && !!focal;
  const focused=focal && a.anchors[0]===focal && b.anchors[0]===focal;
  let topics=shared.slice(0,3);
  if(!topics.length && concepts.length>=2 && score>=0.4) topics=concepts.slice(0,1);
  if(!topics.length && (focused || phrase)) topics=[focal||common[0]];
  if(!topics.length && semantic && (!a.tags.length || !b.tags.length || concepts.length)) topics=[concepts[0]||common[0]||a.tags[0]||a.anchors[0]].filter(Boolean);
  if(!topics.length) return null;
  return {topics, score, reason: shared.length?'Same Topic':semantic?'Similar Content':'Related Concept',
    evidence:[...new Set([...topics,...concepts,...common])].slice(0,4)};
}
function assemble(profiles,pairs,prefs) {
  const nodes=new Map(),edges=[], groups=new Map(), hidden=new Set();
  const add=(id,label,kind)=>nodes.set(id,{id,label:prefs.names?.[id]||label,kind});
  const manual=prefs.links||{};
  for(const [pair,value] of Object.entries(manual)){
    const [a,b]=pair.split(':');
    if(!profiles[a]||!profiles[b])continue;
    if(value===false)hidden.add(pair);
    else {add(a,'','doc');add(b,'','doc');edges.push({a,b,reason:'Manual connection',evidence:[]});}
  }
  for(const [pair,match] of Object.entries(pairs)){
    if(hidden.has(pair)||manual[pair])continue;
    const ids=pair.split(':');
    for(const topic of match.topics){
      if(!groups.has(topic))groups.set(topic,new Map());
      const members=groups.get(topic);
      for(const id of ids){
        if([...members.keys()].some(other=>hidden.has([id,other].sort().join(':'))))continue;
        if(!members.has(id)||members.get(id).score<match.score)members.set(id,match);
      }
    }
  }
  const parents=new Map();
  for(const [topic,members] of groups){
    if(members.size<2)continue;
    const ids=[...members.keys()], docs=ids.map(id=>profiles[id]);
    const label=topic.split(' ').map(w=>docs.map(p=>p.labels[w]||w).sort((a,b)=>b.length-a.length)[0]).join(' ');
    const t='t'+hash(topic);
    add(t,title(label),'topic');
    const subject=docs[0].subject;
    const context=docs[0].anchors.find(w=>w!==topic && !groups.has(w) && docs.every(p=>p.anchors.includes(w)));
    const heading=docs[0].inferred;
    const parent=subject && docs.every(p=>p.subject===subject)?subject:
      heading && docs.every(p=>p.inferred===heading)?heading:context;
    if(parent && key(parent)!==topic){
      if(!parents.has(parent))parents.set(parent,[]);
      parents.get(parent).push(t);
    }
    for(const [id,m] of members){
      add(id,'','doc');
      edges.push({a:t,b:id,score:m.score,reason:profiles[id].practice?'Practice Material':m.reason,evidence:m.evidence});
    }
  }
  for(const [label,children] of parents){
    if(children.length<2 && !Object.values(profiles).some(p=>p.subject===label))continue;
    const a='p'+hash(label);add(a,title(label),'parent');
    for(const b of children)edges.push({a,b,reason:'Subtopic',evidence:[label]});
  }
  return {nodes:[...nodes.values()],edges};
}

async function update(graph,docs,provider) {
  const model=provider.getModelInfo(), profiles={}, pairs={}, changed=new Set(), pending=[];
  for(const d of docs){
    const id=String(d._id);
    const version=hash(JSON.stringify([4,model.model,d.text,d.subjectArea,d.topics,d.concepts,d.originalName]));
    if(graph.profiles[id]?.version===version){profiles[id]=graph.profiles[id];continue;}
    const p=describe(d);
    changed.add(id);
    profiles[id]={...p,version,deep:model.provider==='gemini',vector:[]};
    if(p.input.trim())pending.push(id);
  }
  for(let i=0;i<pending.length;i+=12){
    const ids=pending.slice(i,i+12);
    const vectors=await provider.embedDocuments(ids.map(id=>profiles[id].input));
    ids.forEach((id,k)=>{
      profiles[id].vector=vectors[k].map(x=>Math.round(x*10000)/10000);
      delete profiles[id].input;
    });
  }
  for(const [pair,match] of Object.entries(graph.pairs)){
    if(pair.split(':').every(id=>profiles[id]&&!changed.has(id)))pairs[pair]=match;
  }
  for(const id of changed)for(const other of Object.keys(profiles)){
    if(id===other || (changed.has(other)&&other<id))continue;
    const [a,b]=[id,other].sort();
    const match=compare(profiles[a],profiles[b]);
    if(match)pairs[a+':'+b]=match;
  }
  if(changed.size || Object.keys(graph.profiles).length!==docs.length){
    graph.profiles=profiles;graph.pairs=pairs;
    Object.assign(graph,assemble(profiles,pairs,graph.preferences));
    return true;
  }
  return false;
}
function customize(g,body) {
  const {action,id,target,value}=body;
  const ids=new Set(g.nodes.map(n=>n.id));
  const p=structuredClone(g.preferences);
  if(action==='reset')p.positions={};
  else if(action==='move' && ids.has(id) && Array.isArray(value) && value.length===2 && value.every(x=>Number.isFinite(x)&&x>=0&&x<100000)){
    (p.positions??={})[id]=value;
  } else if(action==='rename'&&ids.has(id)&&!Object.hasOwn(g.profiles,id)&&typeof value==='string'&&value.trim()&&value.length<=64){
    (p.names??={})[id]=value.trim();
  } else if(action==='link' && typeof id==='string'&&typeof target==='string'&&id!==target&&Object.hasOwn(g.profiles,id)&&Object.hasOwn(g.profiles,target)&&typeof value==='boolean'){
    (p.links??={})[[id,target].sort().join(':')]=value;
  } else return false;
  g.preferences=p;
  Object.assign(g,assemble(g.profiles,g.pairs,p));
  return true;
}
const queues=new Map();
async function handle(req,res){
  const userId=req.user.id;
  const task=(queues.get(userId)||Promise.resolve()).catch(()=>{}).then(async()=>{
    const docs=await Document.find({userId,deleted:false,hidden:false,status:'Ready'})
      .select('text originalName topics concepts subjectArea').sort({_id:1}).lean();
    const g=await Graph.findById(userId)||new Graph({_id:userId});
    const dirty=await update(g,docs,getEmbeddingProvider());
    if(req.method==='PATCH'&&!customize(g,req.body||{}))return res.status(400).json({message:'Invalid graph change.'});
    if(dirty||g.isNew||req.method==='PATCH')await g.save();
    const details={};
    for(const [id,p] of Object.entries(g.profiles))details[id]={keywords:p.keywords.slice(0,7).map(k=>p.labels[k]),excerpt:p.excerpt};
    const positions={};
    for(const n of g.nodes)if(g.preferences.positions?.[n.id])positions[n.id]=g.preferences.positions[n.id];
    res.set('Cache-Control','no-store').json({nodes:g.nodes,edges:g.edges,details,positions});
  });
  queues.set(userId,task);
  try{await task;}catch(err){
    console.error('[Canvas]',err.name,err.code);
    res.status(503).json({message:'Could not update the graph. Check the embedding provider and retry.'});
  }finally{if(queues.get(userId)===task)queues.delete(userId);}
}
module.exports={handle,Graph,update,customize,compare,describe,assemble};

