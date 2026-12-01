const assert = require('node:assert/strict');
const { quickUnderstand, quickAsk, slug } = require('./quick.js');
const items = [
  {itemId:'bread',name:'Bread',nameSi:'පාන්',qty:10,unit:'loaf',price:150,inStock:true},
  {itemId:'eggs',name:'Eggs',nameSi:'බිත්තර',qty:30,unit:'piece',price:50,inStock:true},
  {itemId:'sugar',name:'Sugar',nameSi:'සීනි',qty:15,unit:'kg',price:295,inStock:true},
  {itemId:'coconut',name:'Coconut',nameSi:'පොල්',qty:20,unit:'piece',price:100,inStock:true}
];
const customers = ['Sunil aiya','Nimal mama'];
const acts = (s, list=items, names=customers) => quickUnderstand(s,list,names)?.actions ?? null;
const one = (s, expected, list=items) => assert.deepEqual(acts(s,list),[expected]);
const tests = [
 ['existing stock addition',()=>one('bithtara 30k awa',{type:'add_qty',itemId:'eggs',qty:30})],
 ['Sinhala',()=>one('බිත්තර 20ක් ආවා',{type:'add_qty',itemId:'eggs',qty:20})],
 ['Tamil',()=>one('முட்டை 24 வந்துச்சு',{type:'add_qty',itemId:'eggs',qty:24})],
 ['out of stock',()=>one('pan iwarai',{type:'set_stock',itemId:'bread',inStock:false})],
 ['known deduction',()=>one('pan 5k wikununa',{type:'remove_qty',itemId:'bread',qty:5})],
 ['insufficient stock',()=>assert.equal(acts('pan 50k wikununa'),null)],
 ['unknown stock',()=>assert.equal(acts('pan 5k wikununa',items.map(i=>({...i,qty:undefined}))),null)],
 ['decimal price',()=>one('sini 125.50 karanna',{type:'set_price',itemId:'sugar',price:125.5})],
 ['decimal debt',()=>one('sunil aiyata 250.50 naya',{type:'add_credit',customer:'Sunil aiya',amount:250.5})],
 ['repayment',()=>one('nimal mama 250k gewwa',{type:'add_payment',customer:'Nimal mama',amount:250})],
 ['unknown credit customer',()=>assert.equal(acts('kamal 50 naya'),null)],
 ['unknown repayment',()=>assert.equal(acts('kamal 50 gewwa'),null)],
 ['negative quantity',()=>assert.equal(acts('bithtara -20 awa'),null)],
 ['zero addition',()=>assert.equal(acts('bithtara 0 awa'),null)],
 ['fractional kg',()=>one('sini 2.5 kg awa',{type:'add_qty',itemId:'sugar',qty:2.5})],
 ['incompatible unit',()=>assert.equal(acts('sini 5 packs awa'),null)],
 ['fractional pieces',()=>assert.equal(acts('bithtara 2.5 awa'),null)],
 ['longer new product',()=>one('pol thel 10 bottles awa',{type:'add_item',name:'Coconut oil',nameSi:'පොල් තෙල්',unit:'bottle',qty:10,price:null,inStock:true})],
 ['new product missing unit',()=>assert.equal(acts('pol thel 10k awa'),null)],
 ['no product substitution',()=>assert.equal(acts('pol thel iwarai'),null)],
 ['variant unclear',()=>assert.equal(acts('sini 5 awa',[{itemId:'s1',name:'Sugar 1kg',qty:5,unit:'pack'}]),null)],
 ['duplicate product names',()=>assert.equal(acts('sini 5 awa',[...items,{...items[2],itemId:'s2'}]),null)],
 ['two product mentions',()=>assert.equal(acts('pan bithtara 5 awa'),null)],
 ['same product repeated',()=>assert.equal(acts('pan 6 wikununa, pan 6 wikununa'),null)],
 ['damaged stock',()=>assert.equal(acts('biththara 20k awa habai 5k kadila'),null)],
 ['negated command',()=>assert.equal(acts('pan 5 wikununa epa'),null)],
 ['question is not a write',()=>assert.equal(acts('pan iwarai?'),null)],
 ['unknown modifier',()=>assert.equal(acts('sini brown 5 awa'),null)],
 ['multiple different items',()=>assert.equal(acts('pan iwarai, bithtara 30 awa').length,2)],
 ['public lookup',()=>assert.equal(quickAsk('do you have bread',items).status,'in_stock')],
 ['public unknown variant',()=>assert.equal(quickAsk('do you have brown bread',items),null)],
 ['public multi-product question',()=>assert.equal(quickAsk('do you have bread and eggs',items),null)],
 ['slug preserved',()=>assert.equal(slug('Sunil aiya'),'sunil-aiya')]
];
let pass=0;
for(const [name,fn] of tests){try{fn(); console.log('PASS',name);pass++;}catch(e){console.error('FAIL',name,e.message);}}
console.log(`${pass}/${tests.length} passed`);
if(pass!==tests.length) process.exitCode=1;
