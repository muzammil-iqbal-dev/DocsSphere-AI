process.env.NODE_ENV='test';
const test=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const {Graph,update,customize,handle}=require('../src/services/canvasService');
const {getEmbeddingProvider}=require('../src/providers/embeddingProvider');
const provider=getEmbeddingProvider();
const lesson=(id,text,extra={})=>({_id:id,originalName:id+'.pdf',text,...extra});
const docs=[
 lesson('a','Nouns name a person, place or thing. A noun identifies people.'),
 lesson('b','Noun types include proper nouns, concrete nouns and collective nouns.'),
 lesson('c','Practice questions on nouns. Underline each noun in these sentences.'),
 lesson('d',JSON.stringify({cells:[{cell_type:'markdown',source:['Computer vision: detect objects with bounding boxes.']}],metadata:{name:'noun nouns'}}),{originalName:'Asmal-CV-Lab12-Task.ipynb'}),
];
test('three distinct sources share a topic, notebook stays outside, only new input is embedded',async()=>{
 const g=new Graph();
 let count=0;
 const p={getModelInfo:()=>provider.getModelInfo(),embedDocuments:t=>{count+=t.length;return provider.embedDocuments(t);}};
 await update(g,docs.slice(0,2),p);
 await update(g,docs,p);
 assert.equal(count,4);
 assert.deepEqual(g.nodes.filter(n=>n.kind==='topic').map(n=>n.label),['Nouns']);
 assert.deepEqual(g.edges.map(e=>e.b).sort(),['a','b','c']);
 assert.equal(g.edges.find(e=>e.b==='c').reason,'Practice Material');
 await update(g,[docs[0],docs[1],lesson('c','Volcanic eruptions release magma and ash.')],p);
 assert.equal(count,5);
 assert.deepEqual(g.edges.map(e=>e.b).sort(),['a','b']);
});
test('conflicting lesson topics cannot be bridged by a template',async()=>{
 const g=new Graph();
 await update(g,['trees','sorting'].map(id=>lesson(id,'Programming course example college student template exercise '+id,{subjectArea:'Programming',topics:[id]})),provider);
 assert.equal(g.edges.length,0);
});
test('parent and multi-topic memberships, preferences and manual overrides survive serialization',async()=>{
 const g=new Graph();
 const lessons=['photosynthesis','respiration','photosynthesis respiration'].map((s,i)=>lesson(String(i),s,{subjectArea:'Biology',topics:s.split(' ')}));
 await update(g,lessons,provider);
 assert.equal(g.nodes.filter(n=>n.kind==='parent').length,1);
 assert.equal(g.edges.filter(e=>e.b==='2').length,2);
 const id=g.nodes.find(n=>n.kind==='topic').id;
 assert.ok(customize(g,{action:'rename',id,value:'New title'}));
 assert.ok(customize(g,{action:'move',id,value:[70,120]}));
 assert.equal(customize(g,{action:'link',id:'0',target:'foreign',value:true}),false);
 assert.ok(customize(g,{action:'link',id:'0',target:'1',value:true}));
 const saved=Graph.hydrate(JSON.parse(JSON.stringify(g)));
 assert.equal(saved.nodes.find(n=>n.id===id).label,'New title');
 assert.deepEqual(saved.preferences.positions[id],[70,120]);
 assert.ok(saved.edges.some(e=>e.reason==='Manual connection'));
 customize(saved,{action:'link',id:'0',target:'1',value:false});
 assert.ok(!saved.edges.some(e=>e.reason==='Manual connection'));
});
test('private Mongo graph persists after reconnect and follows hide/delete/restore', {skip:!process.env.CANVAS_TEST_DB},async()=>{
 const dbName='canvas_test_'+new mongoose.Types.ObjectId();
 const connect=()=>mongoose.connect(process.env.MONGODB_URI,{dbName,autoIndex:false});
 await connect();
 try{
 const D=require('../src/models/Document');
 const owner=new mongoose.Types.ObjectId(),other=new mongoose.Types.ObjectId();
 const records=docs.slice(0,3).map(d=>({...d,_id:new mongoose.Types.ObjectId(),userId:owner,status:'Ready',hidden:false,deleted:false}));
 await D.collection.insertMany([...records,{...records[0],_id:new mongoose.Types.ObjectId(),userId:other}]);
 async function call(method='GET',body={},id=owner){
 let response,status=200;
 await handle({method,user:{id:String(id)},body},{set(){return this;},status(n){status=n;return this;},json(value){response=value;}});
 return {response,status};
 }
 const {response}=await call();
 assert.equal(response.edges.length,3);
 const t=response.nodes.find(n=>n.kind==='topic').id;
 assert.equal((await call('PATCH',{action:'rename',id:t,value:'Grammar class'})).status,200);
 await mongoose.disconnect();await connect();
 assert.ok((await call()).response.nodes.some(n=>n.label==='Grammar class'));
 assert.equal((await call('GET',{},other)).response.edges.length,0);
 for(const flag of ['deleted','hidden']){
 await D.updateOne({_id:records[0]._id},{[flag]:true});
 assert.equal((await call()).response.edges.length,2);
 await D.updateOne({_id:records[0]._id},{[flag]:false});
 assert.equal((await call()).response.edges.length,3);
 }
 }finally{if(mongoose.connection.name===dbName)await mongoose.connection.dropDatabase();await mongoose.disconnect();}
});
test('shared course headings yield a parent without merging different lessons',async()=>{
 const g=new Graph();
 await update(g,[
 lesson('a','English Grammar: nouns name people and objects. Nouns identify places.'),
 lesson('b','English Grammar: noun types include common nouns and proper nouns.'),
 lesson('c','English Grammar: verbs describe action. Verbs change tense.'),
 lesson('d','English Grammar: practice verbs. Identify a verb in each sentence.')
 ],provider);
 assert.deepEqual(g.nodes.filter(n=>n.kind==='topic').map(n=>n.label).sort(),['Nouns','Verbs']);
 assert.equal(g.nodes.filter(n=>n.kind==='parent').length,1);
 assert.equal(g.edges.filter(e=>e.reason==='Subtopic').length,2);
});
test('semantic provider can join paraphrases without literal overlap',async()=>{
 const g=new Graph();
 const semantic={getModelInfo:()=>({provider:'gemini',model:'test'}),embedDocuments:async()=>[[1,0],[.98,.02]]};
 await update(g,[lesson('a','Photosynthesis converts sunlight into sugars'),lesson('b','Plants capture solar energy to produce glucose')],semantic);
 assert.equal(g.edges.length,2);
 assert.equal(g.edges[0].reason,'Similar Content');
});
