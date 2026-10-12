// Write-path E2E across every domain the API writes as the authenticated user.
import { hit, ok, entitled, report } from './harness.mjs';
const rows = [];
const add = (name, r, fn = entitled) => rows.push({ name, status: r.status, raw: r.raw, ok: fn(r) });

const rec = await hit('POST', '/recipes', { title:'Dal Tadka', servings:2,
  ingredients:[{name:'dal',quantity:200,unit:'g'},{name:'turmeric',quantity:1,unit:'tsp'}],
  steps:[{position:1,text:'Cook the dal'},{position:2,text:'Temper and serve',timerMinutes:2}],
  source:{type:'manual'} });
add('POST /recipes', rec);
const RID = rec.body?.data?.id ?? rec.body?.id;

add('PATCH /recipes/:id', await hit('PATCH', `/recipes/${RID}`, { title:'Dal Tadka v2' }));
const col = await hit('POST','/recipes/collections',{name:'Weeknights'});
const CID = col.body?.id ?? col.body?.data?.id;
add('POST /recipes/collections', col);
if (CID) add('POST /recipes/collections/:id/recipes', await hit('POST',`/recipes/collections/${CID}/recipes`,{recipeIds:[RID]}));
add('POST /recipes/:id/scale (FR-10.2)', await hit('POST',`/recipes/${RID}/scale`,{servings:7}));
add('POST /recipes/:id/predict-servings (FR-10.1)', await hit('POST',`/recipes/${RID}/predict-servings`,{}));
add('POST /recipes/:id/share-links (F6.1)', await hit('POST',`/recipes/${RID}/share-links`,{permission:'view'}));
add('GET /recipes/:id/versions (F4.6)', await hit('GET',`/recipes/${RID}/versions`));

const pan = await hit('POST','/pantry/items',{ name:'dal', quantity:{value:200,unit:'g'},
  quality:'fresh', location:'pantry', mfgDate:'2026-10-01', expiryDate:'2026-12-01',
  brand:'Tata', purchasePriceInr:80, lowStockThreshold:50 });
add('POST /pantry/items (FR-8.1 full field set)', pan);
const PID = pan.body?.data?.[0]?.id;
if (PID) add('PATCH /pantry/items/:id', await hit('PATCH',`/pantry/items/${PID}`,{quality:'use_soon',location:'fridge'}));
for (const v of ['in_stock','missing','run_out','expired','expiring']) add(`GET /pantry/items?view=${v} (FR-8.2)`, await hit('GET',`/pantry/items?view=${v}`));
if (PID) add('POST /pantry/consume (FR-8.4 ledger)', await hit('POST','/pantry/consume',{items:[{pantryItemId:PID,quantity:{value:20,unit:'g'}}]}));

const ce = await hit('POST','/calendar/entries',{ recipeId:RID, date:'2026-10-09', slot:'lunch', servings:2 });
add('POST /calendar/entries (FR-5.1 + reminders FR-5.2)', ce);
const EID = ce.body?.data?.id ?? ce.body?.id;
if (EID) {
  add('PATCH /calendar/entries/:id (FR-5.5 serving rescale)', await hit('PATCH',`/calendar/entries/${EID}`,{servings:6}));
  add('GET /calendar/entries/:id/inventory-check (FR-5.3)', await hit('GET',`/calendar/entries/${EID}/inventory-check`));
  add('POST /calendar/entries/:id/cooked (FR-5.4)', await hit('POST',`/calendar/entries/${EID}/cooked`,{}));
}
add('POST /calendar/entries recurring (FR-5.1 NEW)', await hit('POST','/calendar/entries',{recipeId:RID,date:'2026-10-10',slot:'dinner',servings:2,recurrence:{rule:'FREQ=WEEKLY;BYDAY=SA'}}));

const chat = await hit('POST','/ai/chats',{title:'test chat'});
add('POST /ai/chats', chat);
const CID2 = chat.body?.id ?? chat.body?.data?.id;
if (CID2) add('GET /ai/chats/:id/messages (FR-2.4)', await hit('GET',`/ai/chats/${CID2}/messages`));

add('POST /memories (FR-11.1)', await hit('POST','/memories',{category:'preference',text:'no cilantro'}));
add('GET /memories (FR-11.1)', await hit('GET','/memories'));
add('POST /memories/recall (FR-11.2)', await hit('POST','/memories/recall',{query:'that spinach dish with paneer'}));
add('POST /memories/wipe (FR-11.4 NEW)', await hit('POST','/memories/wipe',{confirm:true}));

// Unique per run: channels.slug is UNIQUE, so a fixed name makes every run after
// the first collide and skip the whole community block.
const CHAN = `E2E Channel ${Date.now().toString(36)}`;
const ch = await hit('POST','/channels',{name:CHAN,description:'test',visibility:'public'});
add('POST /channels (F12.2)', ch);
const CH = ch.body?.id ?? ch.body?.data?.id;
if (CH) {
  add('POST /channels/:id/join', await hit('POST',`/channels/${CH}/join`,{}));
  const p = await hit('POST',`/channels/${CH}/posts`,{kind:'text',text:'my dal recipe'});
  add('POST /channels/:id/posts (FR-12.1)', p);
  const POSTID = p.body?.id ?? p.body?.data?.id;
  if (POSTID) {
    add('POST /posts/:id/like', await hit('POST',`/posts/${POSTID}/like`,{}));
    // The route reads `text`, not `body` — POST /posts/:id/comments
    add('POST /posts/:id/comments', await hit('POST',`/posts/${POSTID}/comments`,{text:'tasty'}));
    add('POST /reports (FR-12.4)', await hit('POST','/reports',{targetType:'post',targetId:POSTID,reason:'spam'}));
  }
  // add-to-library (FR-12.3) copies the post's structured recipe, so it needs a
  // post that actually references one. A plain text post correctly 404s with
  // "Post has no structured recipe", which is not the path we want to assert.
  const rp = await hit('POST',`/channels/${CH}/posts`,{kind:'recipe',recipeId:RID,text:'dal tadka'});
  add('POST /channels/:id/posts (recipe-backed)', rp);
  const RPOSTID = rp.body?.id ?? rp.body?.data?.id;
  if (RPOSTID) {
    add('POST /posts/:id/add-to-library (FR-12.3)', await hit('POST',`/posts/${RPOSTID}/add-to-library`,{}));
  }
}
add('PATCH /me/settings (FR-9.1/9.4 + RLS FIX)', await hit('PATCH','/me/settings',{units:'metric',uiLocale:'ta',memoryToggles:{preferences:true}}));
add('PATCH /me (profile)', await hit('PATCH','/me',{displayName:'Chef Test'}));
add('PATCH /me/autobuy', await hit('PATCH','/me/autobuy',{enabled:false,maxTxnInr:2000}));
add('GET /usage', await hit('GET','/usage'));
add('GET /billing/entitlements (FR-9)', await hit('GET','/billing/entitlements'));
add('GET /billing/plans (public)', await hit('GET','/billing/plans'));
add('GET /agents (FR-4)', await hit('GET','/agents'));
// createAgentRunSchema types `input` as z.record(z.unknown()) — an object, not a string.
add('POST /agents/shopping/runs (FR-4.2)', await hit('POST','/agents/shopping/runs',{input:{query:'what am I missing for dal tadka'}}));
add('GET /workspaces (FR-7)', await hit('GET','/workspaces'));
add('GET /inbox (FR-7.3)', await hit('GET','/inbox'));
add('GET /shopping/cart-drafts', await hit('POST','/shopping/cart-drafts',{recipeIds:[RID],provider:'zepto'}));

report(rows, 'WRITE-PATH E2E (all domains, real RLS)');
