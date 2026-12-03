import { hit } from './harness.mjs';
const me = await hit('GET', '/me');
const pid = me.body?.id;
console.log('internal profile id:', pid, '| plan:', me.body?.plan);
const r = await fetch('http://localhost:8790/v1/billing/revenuecat/webhook', {
  method: 'POST',
  headers: { Authorization: 'Bearer local-revenuecat-secret', 'Content-Type': 'application/json' },
  body: JSON.stringify({ event: { id: `evt_${Date.now()}`, type: 'INITIAL_PURCHASE', app_user_id: pid, product_id: 'choply_team_monthly' } }),
});
console.log('webhook:', r.status, await r.text());
const ent = await hit('GET', '/billing/entitlements');
console.log('plan after webhook:', ent.body?.plan, '| source:', ent.body?.source);
console.log('partnerMinutesPerMonth:', ent.body?.entitlements?.partnerMinutesPerMonth);
