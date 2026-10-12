// FR-3 Cooking Partner: session create → task compilation → complete →
// substitution replan → timer → end → summary → rating.
import { hit, ok, entitled, report } from './harness.mjs';

const rows = [];
const add = (name, r, okFn = ok) => rows.push({ name, status: r.status, raw: r.raw, ok: okFn(r) });

const rec = await hit('POST', '/recipes', {
  title: 'Palak Paneer', description: 'Spinach curry with paneer', servings: 4,
  ingredients: [
    { name: 'palak spinach', quantity: 300, unit: 'g' },
    { name: 'paneer', quantity: 200, unit: 'g' },
    { name: 'cream', quantity: 50, unit: 'ml' },
    { name: 'garlic', quantity: 10, unit: 'g' },
  ],
  steps: [
    { position: 1, text: 'Blend the spinach until smooth' },
    { position: 2, text: 'Fry the paneer cubes until golden' },
    { position: 3, text: 'Simmer the gravy for 8 minutes', timerMinutes: 8 },
  ],
  source: { type: 'manual' },
});
add('POST /recipes', rec);
const RID = rec.body?.data?.id ?? rec.body?.id;

const ses = await hit('POST', '/partner/sessions', { recipeId: RID, servings: 4, language: 'en', camera: false });
add('POST /partner/sessions  (FR-3.1)', ses);
const SID = ses.body?.sessionId ?? ses.body?.data?.id ?? ses.body?.id;
console.log('   minutesRemaining:', ses.body?.minutesRemaining);
console.log('   inline compiled tasks:', (ses.body?.tasks ?? []).length);
for (const t of ses.body?.tasks ?? []) console.log(`     ${t.position}. [${t.kind}/${t.status}] ${String(t.label).slice(0,58)} deps=${JSON.stringify(t.dependsOn)}`);

if (SID) {
  const tasks = await hit('GET', `/partner/sessions/${SID}/tasks`);
  const list = tasks.body?.data ?? tasks.body?.tasks ?? [];
  add('GET /tasks (FR-3.7 compiled DAG)', tasks);
  console.log(`   compiled ${list.length} tasks`);
  for (const t of list) console.log(`     ${t.taskOrder}. [${t.kind}/${t.status}] ${String(t.label).slice(0, 62)}`);
  const kinds = [...new Set(list.map((t) => t.kind))];
  console.log(`   task kinds present: ${kinds.join(', ')}`);
  rows.push({ name: '   → task compiler produced >=3 distinct kinds (DAG)', status: 200, raw: kinds.join(','), ok: kinds.length >= 3 });

  const first = list.find((t) => t.status !== 'completed');
  if (first) add('PATCH /tasks/:order  (mark complete, FR-3.7)', await hit('PATCH', `/partner/sessions/${SID}/tasks/${first.taskOrder}`, { status: 'done' }));

  const sub = await hit('POST', `/partner/sessions/${SID}/replan`, { fromIngredient: 'cream', toIngredient: 'cashew paste' });
  add('POST /replan  (FR-3.5 substitution)', sub);
  console.log('   announced:', (sub.body?.announced ?? sub.body?.data?.announced ?? '').slice(0, 100));

  add('POST /timers  (FR-3.8 named timer)', await hit('POST', `/partner/sessions/${SID}/timers`, { label: 'simmer', durationSec: 60 }));
  add('POST /messages  (type-instead-of-speak, FR-3.2)', await hit('POST', `/partner/sessions/${SID}/messages`, { text: 'how much salt?' }), entitled);
  add('PATCH /resume-token  (FR-3.10)', await hit('PATCH', `/partner/sessions/${SID}/resume-token`, { token: 'test-resume-handle-123456' }));
  add('GET /sessions/:id  (detail)', await hit('GET', `/partner/sessions/${SID}`));
  add('GET /partner/minutes-balance  (FR-9.3 minutes)', await hit('GET', '/partner/minutes-balance'));

  const end = await hit('POST', `/partner/sessions/${SID}/end`, { reason: 'user' });
  add('POST /end  (FR-3.9 + summary FR-3.11)', end);
  const sum = end.body?.summary ?? end.body?.data?.summary;
  console.log('   summary:', JSON.stringify(sum ?? {}).slice(0, 190));
  console.log('   disclaimer:', String(end.body?.disclaimer ?? '').slice(0, 80));
  add('   → summary card carries cooked title + task counts', { status: 200, raw: String(sum?.cookedTitle), ok: !!sum && sum.tasksTotal > 0 });
  add('   → FR-3.13 disclaimer present', { status: 200, raw: String(end.body?.disclaimer).slice(0,60), ok: !!end.body?.disclaimer });

  const rate = await hit('PATCH', `/partner/sessions/${SID}/rating`, { rating: 5 });
  add('PATCH /rating  (FR-3.11 NEW)', rate);
}

report(rows, 'COOKING PARTNER (F3) END-TO-END');
