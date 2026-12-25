export const DEFAULT_MODEL = 'gpt-5.4';
export const DEMO_AI_MODEL = 'gpt-5.4-2026-03-05';
const handoffPrefix = 'intentspace.api-handoff:';
const workspacePages = new Set(['/','/home.html','/office.html','/admin','/arrival-replay']);

// The printed QR opens the unmarked home page. Old employee and admin
// bookmarks remain regular workspaces. An explicit demo never inherits a key.
export function isVisitorPage({pathname,search}){
  const params=new URLSearchParams(search);
  if(params.get('demo')==='1')return true;
  return (pathname==='/'||pathname==='/home.html') && params.get('mode')!=='normal' && !params.has('google');
}

export class ApiSession {
  #key = '';
  #model = '';
  #controller = null;
  #history = [];
  #localAvailable = false;
  #localModel = DEFAULT_MODEL;
  #demo = false;

  configureLocal({available=false,model=DEFAULT_MODEL}={}) {
    if(typeof available!=='boolean'||!/^gpt-[a-zA-Z0-9.-]{1,90}$/.test(model))throw new Error('local_config_invalid');
    this.#localAvailable=available;
    this.#localModel=model;
  }

  configure(key, model) {
    if (!/^[A-Za-z0-9_-]{16,256}$/.test(key)) throw new Error('OpenAI API Key の形式を確認してください');
    if (!/^gpt-[a-zA-Z0-9.-]{1,90}$/.test(model)) throw new Error('GPT のモデル名を確認してください');
    this.clear();
    this.#key = key;
    this.#model = model;
  }

  configureDemo() {
    this.clear();
    this.#demo = true;
  }

  selectDefaultAi(demo) {
    if(this.source==='demo' && !(demo?.configured && demo.available))this.clear();
    if(!this.configured && demo?.configured && demo.available)this.configureDemo();
  }

  get configured() { return Boolean(this.source); }
  get source() { return this.#demo?'demo':this.#key?'page':this.#localAvailable?'local':null; }
  get localAvailable() { return this.#localAvailable; }
  get model() { return this.#demo?DEMO_AI_MODEL:this.#key?this.#model:this.#localModel; }

  requestHeaders() {
    if (this.#key) return {Authorization:`Bearer ${this.#key}`};
    return this.source ? {'X-IntentSpace-Key-Source':this.source} : {};
  }

  // The next workspace document consumes the handoff once. The active Key stays in memory.
  transferTo(url, browser = window) {
    if ((!this.#key && !this.#demo) || url.origin !== browser.location.origin || !workspacePages.has(url.pathname)) return;
    if(isVisitorPage(browser.location)!==isVisitorPage(url))return;
    browser.name = handoffPrefix+JSON.stringify({destination:url.pathname+url.search,expires:Date.now()+30000,
      key:this.#key,model:this.#model,demo:this.#demo});
  }

  bindNavigation(browser = window) {
    if (browser.name?.startsWith(handoffPrefix)) {
      const saved = browser.name.slice(handoffPrefix.length);
      browser.name = '';
      try {
        const handoff = JSON.parse(saved);
        if (handoff.destination === browser.location.pathname+browser.location.search && handoff.expires > Date.now() &&
            browser.performance.getEntriesByType('navigation')[0]?.type === 'navigate') {
          if (handoff.demo) this.configureDemo();
          else this.configure(handoff.key,handoff.model);
        }
      } catch { /* Invalid handoffs leave the page unconfigured. */ }
    }
    browser.addEventListener('click',event=>{
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('a[href]');
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const url = new URL(link.href);
      if (url.pathname === browser.location.pathname && url.search === browser.location.search && url.hash) return;
      this.transferTo(url,browser);
    });
  }

  begin(message) {
    if (!this.configured) throw new Error('API 設定で Key を入力してください');
    this.#controller?.abort();
    this.#controller = new AbortController();
    return {
      signal: this.#controller.signal,
      headers: { 'Content-Type': 'application/json', ...this.requestHeaders() },
      body: JSON.stringify({ message, model: this.model, history: this.#history }),
    };
  }

  remember(message, answer) {
    if (!this.configured) return;
    this.#history.push({ role: 'user', content: message }, { role: 'assistant', content: answer.slice(0, 6000) });
    this.#history = this.#history.slice(-6);
  }

  clear() {
    this.#controller?.abort();
    this.#controller = null;
    this.#key = '';
    this.#model = '';
    this.#demo = false;
    this.#history = [];
  }
}

function validateReviewSnapshot(snapshot) {
  const invalid = () => { throw new Error('比較用データが不完全または無効です。再確認してください。'); };
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  if (!snapshot || snapshot.schema_version !== 1 || typeof snapshot.metric_version !== 'string' || !snapshot.metric_version ||
      !/^[a-f0-9]{64}$/.test(snapshot.dataset_scope) || !/^[a-f0-9]{64}$/.test(snapshot.data_hash)) invalid();
  const {scope, rule, items} = snapshot;
  if (!scope || !date(scope.start_date) || !date(scope.end_date) || scope.start_date > scope.end_date ||
      !(scope.space_id === null || (typeof scope.space_id === 'string' && scope.space_id.length > 0))) invalid();
  if (!rule || !integer(rule.min_reservations) || rule.min_reservations < 1 || rule.min_reservations > 100000 ||
      !integer(rule.min_unused) || rule.min_unused < 1 || rule.min_unused > 100000 ||
      !Number.isFinite(rule.min_unused_percent) || rule.min_unused_percent < 0 || rule.min_unused_percent > 100) invalid();
  if (!Array.isArray(items) || snapshot.total_spaces !== items.length || !integer(snapshot.total_spaces)) invalid();
  const seen = new Set();
  for (const item of items) {
    if (!item || typeof item.space_id !== 'string' || !item.space_id || seen.has(item.space_id) || typeof item.name !== 'string' ||
        !integer(item.eligible_reservations) || !integer(item.unused_count) || item.unused_count > item.eligible_reservations || !integer(item.excluded_unknown)) invalid();
    const expected = item.eligible_reservations < rule.min_reservations ? 'insufficient_data'
      : item.unused_count >= rule.min_unused && item.unused_count * 100 >= item.eligible_reservations * rule.min_unused_percent ? 'review' : 'below_threshold';
    if (item.status !== expected) invalid();
    seen.add(item.space_id);
  }
}

export function compareReviewSnapshots(previous, current) {
  validateReviewSnapshot(current);
  const counts = {new:0, ongoing:0, no_longer_matches:0, uncertain:0, unchanged:0};
  if (!previous) return {state:'baseline', reason:null, data_changed:false, counts, total_spaces:current.total_spaces, items:[]};
  validateReviewSnapshot(previous);
  const mismatch = previous.dataset_scope !== current.dataset_scope ? 'dataset_changed'
    : previous.metric_version !== current.metric_version ? 'metric_changed'
    : ['start_date','end_date','space_id'].some(key => previous.scope[key] !== current.scope[key]) ? 'scope_changed'
    : ['min_reservations','min_unused','min_unused_percent'].some(key => previous.rule[key] !== current.rule[key]) ? 'rule_changed' : null;
  if (mismatch) return {state:'incomparable', reason:mismatch, data_changed:false, counts, total_spaces:0, items:[]};
  const before = new Map(previous.items.map(item => [item.space_id,item]));
  const after = new Map(current.items.map(item => [item.space_id,item]));
  const items = [...new Set([...before.keys(),...after.keys()])].sort().map(spaceId => {
    const old = before.get(spaceId), next = after.get(spaceId);
    const reason = !old || !next ? 'missing_record'
      : old.status === 'insufficient_data' || next.status === 'insufficient_data' ? 'insufficient_data'
      : old.excluded_unknown > 0 || next.excluded_unknown > 0 ? 'unknown_status' : null;
    const change = reason ? 'uncertain' : next.status === 'review' ? old.status === 'review' ? 'ongoing' : 'new'
      : old.status === 'review' ? 'no_longer_matches' : 'unchanged';
    counts[change]++;
    return {space_id:spaceId, name:next?.name ?? old.name, change, reason, previous:old ?? null, current:next ?? null};
  });
  return {state:'compared', reason:null, data_changed:previous.data_hash !== current.data_hash, counts, total_spaces:items.length, items};
}

export class ReviewComparison {
  #previous = null;

  check(snapshot) {
    const result = compareReviewSnapshots(this.#previous, snapshot);
    // A changed query must not silently replace a comparable baseline.
    if (result.state !== 'incomparable') this.#previous = structuredClone(snapshot);
    return result;
  }

  setBaseline(snapshot) {
    const result = compareReviewSnapshots(null, snapshot);
    this.#previous = structuredClone(snapshot);
    return result;
  }

  clear() { this.#previous = null; }
}

// The signed-in workspace and the poster demo never share write requests.
// Only keep a round identifier in page memory. A reset invalidates open tabs.
let visitorRound;
export async function visitorFetch(path,options={}){
  const headers=new Headers(options.headers);
  headers.set('X-IntentSpace-Mode','visitor');
  if(visitorRound)headers.set('X-Visitor-Round',visitorRound);
  const response=await fetch(path,{...options,headers});
  const round=response.headers.get('X-Visitor-Round');
  if(response.ok && path!=='/api/office/config'){
    if(!round)throw new Error('state_changed');
    if(visitorRound && round!==visitorRound && path!=='/api/office/workspace/demo/reset'){
      location.reload();
      throw new Error('state_changed');
    }
    visitorRound=round;
  }
  return response;
}
export const visitorResetText=en=>en
  ?'Reset this browser’s demo to 09:00? Sample meetings, bookings, feedback, admin decisions and replay will restart. Your regular workspace, Google Calendar and other visitors are unaffected. AI quota is not restored.'
  :'このブラウザーの体験を今日の9時からやり直します。予定・予約・好み・管理者の判断・入室ログ再生が初期状態に戻ります。通常画面、Google カレンダー、他の方の体験には影響しません。AI 利用枠は戻りません。';
