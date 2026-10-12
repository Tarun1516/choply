import { hit } from './harness.mjs';
const rec = await hit('POST', '/recipes', { title:'Shape Probe', servings:2, ingredients:[{name:'x',quantity:1,unit:'g'}], steps:[{position:1,text:'y'}], source:{type:'manual'} });
const RID = rec.body?.data?.id ?? rec.body?.id;
const ses = await hit('POST', '/partner/sessions', { recipeId: RID, servings: 2, language: 'en', camera: false });
console.log('session create status:', ses.status);
console.log('body keys:', Object.keys(ses.body ?? {}));
console.log(JSON.stringify(ses.body).slice(0, 700));
