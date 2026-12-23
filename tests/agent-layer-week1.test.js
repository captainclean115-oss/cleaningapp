// Agent Layer Week 1: the locked rules, as code.
//   * shadow / approval / off / live dispositions
//   * outbound customer messages never execute without Tom (Phase 1)
//   * STOP list blocks outbound before it is even queued
//   * key/alarm/gate codes are blocked from any agent action
//   * canonical 2-hour arrival window (scheduled -60 / +60)
//   * agent-to-agent call graph: nobody calls Claire, depth capped
//   * migration 138 encodes the same rules in the database
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
let fails = 0;
function check(name, ok) { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) fails++; }

(async () => {
  const p = await import(path.join(root, 'supabase/functions/penta-agents/policy.ts'));
  const d = (o) => p.decideDisposition(Object.assign({ agent: 'client', capability: 'draft_reply', mode: 'shadow', texts: ['hi'] }, o));

  check('shadow mode only logs', d({}).status === 'shadow_logged');
  check('missing config defaults to shadow', d({ mode: undefined }).status === 'shadow_logged');
  check('approval mode queues for Tom', d({ mode: 'approval' }).status === 'pending_approval');
  check('off mode blocks', d({ mode: 'off' }).status === 'blocked');
  check('live without executor still waits for Tom', d({ mode: 'live' }).status === 'pending_approval');
  check('live with executor is approved', d({ mode: 'live', hasExecutor: true }).status === 'approved');
  check('outbound sms never auto-executes even if config says live',
    d({ capability: 'outbound_sms', mode: 'live', hasExecutor: true }).status === 'pending_approval');
  check('STOP-listed recipient blocked', d({ capability: 'outbound_sms', mode: 'approval', suppressed: true }).status === 'blocked');
  check('STOP block wins over shadow', d({ capability: 'outbound_sms', mode: 'shadow', suppressed: true }).status === 'blocked');
  check('capability outside agent blocked', d({ agent: 'sales', capability: 'card_run' }).status === 'blocked');
  check('alarm code in text blocked', d({ texts: ['Alarm code is 4512, key under mat'] }).status === 'blocked');
  check('lockbox code blocked', d({ texts: ['{"note":"lockbox 2291"}'] }).status === 'blocked');
  check('"has a key/alarm note" allowed', d({ texts: ['Client has a key/alarm note; team B1 at 10:00'] }).status === 'shadow_logged');
  check('phone numbers are not codes', !p.containsSecretCode('Call 508-559-8062 about the 10:30 visit'));

  check('arrival window 10:30 -> 9:30 AM - 11:30 AM', p.arrivalWindow('10:30') === '9:30 AM - 11:30 AM');
  check('arrival window 12:00 -> 11 AM - 1 PM', p.arrivalWindow('12:00') === '11 AM - 1 PM');
  check('arrival window bad input', p.arrivalWindow('soon') === null);

  check('Claire can call scheduling', p.canCall('claire', 'scheduling', 0));
  check('nobody can call Claire', !p.canCall('client', 'claire', 0) && !p.canCall('sales', 'claire', 0) && !p.canCall('scheduling', 'claire', 0));
  check('sales hands off to scheduling', p.canCall('sales', 'scheduling', 1));
  check('call depth capped', !p.canCall('client', 'scheduling', 2));

  const S = p.mergeSettings({});
  const at = (iso) => p.isQuietForClients(new Date(iso), S);
  check('quiet at 11 PM Eastern', at('2026-12-11T04:00:00Z'));
  check('quiet at 8 AM Eastern (before 9 AM client rule)', at('2026-12-11T13:00:00Z'));
  check('open at 10 AM Eastern', !at('2026-12-11T15:00:00Z'));
  check('settings merge keeps defaults', p.mergeSettings({ timezone: 'America/Chicago' }).arrival_window_before_min === 60);

  const mig = fs.readFileSync(path.join(root, 'migrations/138_agent_layer_foundation.sql'), 'utf8');
  check('db: no live outbound CHECK', /business_agent_config_no_live_outbound[\s\S]{0,120}outbound_sms','outbound_email'\) AND mode = 'live'/.test(mig));
  check('db: password lives in Vault', /vault\.create_secret\(p_password/.test(mig) && !/password\s+text/.test(mig.split('CREATE TABLE public.business_maidscore_integrations')[1].split(');')[0]));
  check('db: one failed login blocks retries', /blocked_until_reset = true/.test(mig) && /blocked_after_failure/.test(mig));
  check('db: audit never stores secret handle', /v_new - 'vault_secret_id'/.test(mig));
  check('db: agent reads never select key_code/gate_code',
    !/key_code|gate_code/.test(mig.split('CREATE OR REPLACE FUNCTION public.agent_day_schedule')[1].split('-- Shadow-mode daily report')[0].replace(/--[^\n]*/g, '')));
  check('db: role checks are null-safe', !/[^(]agent_caller_role\([^)]*\) NOT IN/.test(mig));

  const agents = fs.readFileSync(path.join(root, 'supabase/functions/penta-agents/agents.ts'), 'utf8');
  check('prompts carry the 2-hour window rule', /minus 1 hour to plus 1 hour/.test(agents));
  check('only Claire has the specialist-calling tools for all three',
    /callAgentTool\("claire", "scheduling"/.test(agents) && /callAgentTool\("claire", "client"/.test(agents) && /callAgentTool\("claire", "sales"/.test(agents));
  const browser = fs.readFileSync(path.join(root, 'supabase/functions/penta-agents/browser.ts'), 'utf8');
  check('MaidsCore login is done by code and records the result', /agent_get_maidscore_login/.test(browser) && /agent_record_maidscore_login/.test(browser));
  check('browser toolset leaves javascript_exec off', !/javascript_exec"?\s*:\s*\{\s*enabled:\s*true/.test(browser));

  // STOP list enforced at the send layer (both paths), before any bypass.
  const sms = fs.readFileSync(path.join(root, 'supabase/functions/send-sms/index.ts'), 'utf8');
  const iStop = sms.indexOf('"is_contact_suppressed"'), iGate = sms.indexOf('if (!allowUnknown && !isManagerTier)');
  check('send-sms checks STOP list before the contact gate / manager bypass', iStop > 0 && iGate > iStop);
  check('send-sms STOP check fails closed', /stop\.error\)\s*\{[\s\S]{0,200}return json\(503/.test(sms));
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const nat = html.slice(html.indexOf("if (provider === 'native_sms') {"), html.indexOf("window.location.href = 'sms:'"));
  check('native SMS path checks STOP list before opening the SMS app', /is_contact_suppressed/.test(nat) && /stopRes\.error\) throw/.test(nat));

  // Claire's text drafts: read-only texts tool, approval-gated sending.
  const texts = fs.readFileSync(path.join(root, 'supabase/functions/penta-agents/texts.ts'), 'utf8');
  check('texts tool only reads (no send-sms call)', !/send-sms/.test(texts) && /rc-inbox/.test(texts));
  check('texts tool marks STOP-list unknown as listed (fail closed)', /stop !== false/.test(texts));
  const m140 = fs.readFileSync(path.join(root, 'migrations/140_agent_text_approvals.sql'), 'utf8');
  check('outbound_sms moves to approval, never live', /SET mode = 'approval'/.test(m140) && !/'live'\s*$/m.test(m140.split('WHEN c.capability')[1] || ''));
  check('approve_agent_message checks approver role and pending status',
    /approver_roles/.test(m140) && /status <> 'pending_approval'/.test(m140));
  const drafts = html.slice(html.indexOf('window.PentaClaireDrafts'), html.indexOf('// ─── _loadInboxViaEdge()'));
  check('drafts UI sends only after approve_agent_message, through _sendSMS',
    drafts.indexOf("rpc('approve_agent_message'") > 0 && drafts.indexOf('_sendSMS(') > drafts.indexOf("rpc('approve_agent_message'"));
  // cd02: drafts now fill the conversation's reply box as a plain value, never as HTML.
  check('drafts UI never puts draft text in HTML', !/innerHTML[^;]*message_text/.test(drafts) && /ta\.value = \(cdraft\.payload && cdraft\.payload\.message_text\) \|\| ''/.test(html));
  check('conversation overlay is opaque', /#rc-conv-section, #staff-conv-section \{[^}]*background: #FFFFFF !important/.test(html));

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
