// Regression checks for expanded vocabulary. No network or credentials needed.
const assert = require('node:assert/strict');
const {ITEM_WORDS, ACTION_WORDS, STOCK_PHRASES} = require('./words.js');
const {quickUnderstand, quickAsk} = require('./quick.js');
const {AGENT_INSTRUCTIONS, AGENT_SCHEMA, ASK_INSTRUCTIONS, ASK_SCHEMA} = require('./prompts.js');
const items = [
  {itemId:'bread',name:'Bread',nameSi:'පාන්',qty:10,unit:'loaf',price:150,inStock:true},
  {itemId:'coconut',name:'Coconut',nameSi:'පොල්',qty:20,unit:'piece',price:100,inStock:true},
  {itemId:'rice',name:'Rice',nameSi:'හාල්',qty:10,unit:'kg',price:200,inStock:true},
  {itemId:'dhal',name:'Dhal',qty:10,unit:'kg',price:250,inStock:true},
  {itemId:'milk',name:'Milk powder',qty:10,unit:'pack',price:1200,inStock:true},
  {itemId:'salt',name:'Salt',qty:10,unit:'kg',price:100,inStock:true},
  {itemId:'onions',name:'Onions',qty:10,unit:'kg',price:250,inStock:true}
];
const acts = (s, list=items) => quickUnderstand(s,list,['Sunil aiya'])?.actions ?? null;
const addition = (s,name,unit,qty) => {
  const a = acts(s); assert.equal(a?.length,1); assert.equal(a[0].type,'add_item');
  assert.equal(a[0].name,name); assert.equal(a[0].unit,unit); assert.equal(a[0].qty,qty); assert.equal(a[0].price,null);
};
const tests = [
 ['unique normalized aliases',()=>{const seen=new Map(); for(const [name,words] of Object.entries(ITEM_WORDS)) for(const alias of [name,...words]) {const k=alias.normalize('NFC').toLowerCase().trim(); assert.ok(!seen.has(k)||seen.get(k)===name,`${k}: ${seen.get(k)} / ${name}`);seen.set(k,name);}}],
 ['compact Singlish coconut oil',()=>addition('polthel 10 bottles awa','Coconut oil','bottle',10)],
 ['Sinhala coconut oil',()=>addition('පොල්තෙල් 10 bottles ආවා','Coconut oil','bottle',10)],
 ['Tamil coconut oil',()=>addition('தேங்காய் எண்ணெய் 10 bottles வந்துச்சு','Coconut oil','bottle',10)],
 ['wheat flour not bread',()=>addition('paan piti 5 kg awa','Wheat flour','kg',5)],
 ['rice flour not rice',()=>addition('haal piti 2.5 kg awa','Rice flour','kg',2.5)],
 ['red dhal not generic dhal',()=>addition('rathu parippu 5 kg awa','Red dhal','kg',5)],
 ['samba rice not generic rice',()=>addition('samba haal 5 kg awa','Samba rice','kg',5)],
 ['fresh milk not milk powder',()=>addition('elakiri 3 bottles awa','Fresh milk','bottle',3)],
 ['Tamil milk powder alias',()=>assert.deepEqual(acts('பால் மாவு 3 வந்துச்சு'),[{type:'add_qty',itemId:'milk',qty:3}])],
 ['Tamil garlic',()=>addition('பூண்டு 2 kg வந்துச்சு','Garlic','kg',2)],
 ['Sinhala ginger',()=>addition('ඉඟුරු 2 kg ආවා','Ginger','kg',2)],
 ['Sinhala turmeric',()=>addition('කහ කුඩු 2 packs ආවා','Turmeric powder','pack',2)],
 ['Tamil toothpaste',()=>addition('பற்பசை 2 pieces வந்துச்சு','Toothpaste','piece',2)],
 ['out of stock phrase',()=>assert.deepEqual(acts('bread out of stock'),[{type:'set_stock',itemId:'bread',inStock:false}])],
 ['Sinhala debt alias',()=>assert.deepEqual(acts('Sunil aiya 50 ණය'),[{type:'add_credit',customer:'Sunil aiya',amount:50}])],
 ['ambiguous rotti goes to fallback',()=>assert.equal(acts('rotti 5 awa'),null)],
 ['sent is not repayment',()=>assert.equal(acts('Sunil aiya 500 ewwa'),null)],
 ['low stock is not out',()=>assert.equal(acts('paan stock adui'),null)],
 ['public product identity',()=>assert.equal(quickAsk('polthel thiyenawada?',items)?.itemName,'Coconut oil')],
 ['prompt module and schemas load',()=>{assert.ok(AGENT_INSTRUCTIONS.includes('polthel'));assert.ok(ASK_INSTRUCTIONS.includes('polthel'));assert.equal(AGENT_SCHEMA.properties.actions.items.properties.type.enum.length,8);assert.ok(ASK_SCHEMA.properties.status);assert.ok(ACTION_WORDS.out.length);assert.ok(STOCK_PHRASES.length);}]
];
let pass=0;
for(const [name,fn] of tests){try{fn();console.log('PASS',name);pass++;}catch(e){console.error('FAIL',name,e.message);}}
console.log(`${pass}/${tests.length} passed`);
if(pass!==tests.length)process.exitCode=1;
