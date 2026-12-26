import { ApiSession, isVisitorPage, visitorFetch, visitorResetText } from './session.js';
import { applyLanguage, translator, errorKey } from './ui-i18n.js';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const visitor=isVisitorPage(location);
const suffix=visitor?'&demo=1':'&mode=normal';
const requestOffice=visitor?visitorFetch:fetch;
const locale = query.get('lang') === 'en' ? 'en' : 'ja';
const en = locale === 'en';
const t = translator(locale);
const apiSession = new ApiSession();
apiSession.bindNavigation();
const strings = en ? {
  admin:'Admin',consentContinue:'Continue to Google',consentCancel:'Back',
  officeNavigation:'Office pages',
  consentCloud:'IntentSpace reads event titles, times and meeting details from your primary Google calendar to display schedules and suggest spaces. The server stores suggestion titles and edits in a workspace linked to this browser. Disconnecting clears these suggestions and edits. Simulated bookings remain. Google Calendar remains read-only.',
  consentLocal:'IntentSpace reads your primary calendar. While this page is open, the local Agent sends relevant event titles, descriptions, locations, times, headcounts and booking details to the configured OpenAI account when generating and updating room suggestions. You can disconnect from this page. Google Calendar remains read-only.',
  schedule:'Next day’s schedule',scheduleLoading:'Loading schedule…',scheduleEmpty:'No events scheduled.',
  scheduleError:'The schedule could not be loaded.',allDay:'All day',
  heading:'Today’s suggestions',manual:'Plan manually',calendar:'Calendar',connect:'Connect Google Calendar',disconnect:'Disconnect',
  simulation:'Arrival simulation',clock:'Simulated time ',demo:'Sample calendar',
  linked:'Google Calendar connected',reconnect:'Reconnect Google Calendar',waiting:'Waiting for arrival',
  googleAiLabel:'Analyze events with Demo AI',
  personalAiLabel:'Analyze events with my API Key',
  googleAiHint:'OpenAI receives titles, descriptions, locations, times, headcounts and booking details for the selected date.',
  demo_ai_unconfigured:'Demo AI is not configured.',
  demo_ai_quota_exhausted:'Today’s Demo AI quota has been used.',
  waitingHint:'When you arrive, your schedule will guide seat suggestions.',
  stale:'Your schedule changed',staleHint:'Select “Find a seat again” to update your suggestion.',update:'Find a seat again',
  calendarWaiting:'Add a meeting in Google Calendar to see room suggestions here.',
  calendarReady:'Meeting room suggestions from Google Calendar.',
  calendarRetry:'Refresh room suggestions',
  supplement:'Add meeting details',linkedReview:'Review your existing booking in manual planning.',
  analyzing:'Reading today’s calendar',analyzingHint:'Checking your schedule and available spaces.',
  ready:'Suggestions are ready',empty:'No seat available today',arrived:'Arrival at ',
  sampleSuffix:' · Sample calendar',googleSuffix:' · Google Calendar',expired:'Suggestions expired',
  expiredHint:'Select “Find a seat again” to check availability.',error:'Suggestions could not be generated',
  errorHint:'Check the calendar connection or select “Find a seat again”.',seat:'Seat',room:'Meeting room',
  confirmed:'Booked',in_progress:'In use',completed:'Finished',confirm:'Confirm booking',choice:'Space',next:'Before the next event',free:'Available in the simulation',
  seatReactions:'Seat preferences',seatReactionLabels:{focus:'I want to focus',talk:'I want to talk',cold:'I get cold easily',hot:'I get hot easily',other:'Another seat'},
  clearTemperature:'Clear temperature preference',reactionNoMatch:'No seat matched. Your original suggestion is still available to review.',
  arrival_reaction_invalid:'The seat preference could not be read. Try again.',
  arrival_reaction_unavailable:'This seat suggestion can no longer be changed. Review the latest suggestions.',
  noSlot:'No space is available for this time.',needsInput:'Check the attendee count and whether the meeting needs a room.',
  existing:'An existing booking matches this event.',connectFailed:'Google Calendar could not be connected.',
  google_auth:'Google Calendar access has expired. Reconnect it and try again.',
  google_config:'Google Calendar connection is unavailable at this address.',
  arrival_changed:'The calendar or workspace changed. Review the latest suggestions before confirming.',
  arrival_agent_unconfigured:'Set the server’s OpenAI Key to analyze the connected Google Calendar.',
  conflict:'This space or time changed. Check the latest suggestions and try again.',
  more:'Check Google Calendar for the remaining events.',google_unavailable:'Google Calendar could not be reached. Try again.',
  failed:'The request failed. Try again.',
  replayEvents:'Entry log',replayPlay:'Simulate arrival',replayPause:'Playing… Pause',replayContinue:'Resume replay',
  replayResume:'Simulate return',replayDone:'Replay complete',replayReset:'Rewind log only',
  replayKeep:'Suggestions and bookings stay in place.',
  replayFirst:'A arrived. Seat search triggered.',replayExisting:'A arrived. Existing suggestions kept.',
  returnSearch:'A returned. Checked for an available seat.',returnKept:'Your seat is still booked',
  returnReady:'Seat suggestion for your return',returnQuiet:'No desk needed right now',
  eventSoon:'Your next event starts soon',eventNow:'Your event is in progress',
  meetingSoon:'Your meeting starts soon',meetingNow:'Your meeting is in progress',
  entryLog:{keep:'Kept your seat booking.',meeting:'Checked your schedule.',quiet:'No seat needed now.',
    unchanged:'Kept the current workspace.',error:'Could not check your schedule.'},
  replay_unavailable:'The selected entry logs could not be loaded on this computer.',
} : {
  admin:'管理者',consentContinue:'Google で続ける',consentCancel:'戻る',
  officeNavigation:'オフィス画面',
  consentCloud:'主カレンダーの件名・時刻・会議情報を、予定表示と場所の提案に使います。提案に使った件名や補足内容は、このブラウザーに紐づくサーバー上のワークスペースに保存されます。接続を解除すると提案と補足は消去され、模擬予約は残ります。Google Calendar は読み取り専用です。',
  consentLocal:'主カレンダーの予定を読み取ります。この画面を開いている間、会議室の提案を作成・更新するときに、対象予定の件名・説明・場所・時刻・人数と予約情報を設定済みの OpenAI アカウントへ送信します。この画面で接続を解除できます。Google Calendar は読み取り専用です。',
  schedule:'次の予定',scheduleLoading:'カレンダーを確認しています。',scheduleEmpty:'予定はありません。',
  scheduleError:'カレンダーの予定を読み込めませんでした。',allDay:'終日',
  heading:'今日の提案',manual:'手動で予定を組む',calendar:'カレンダー',connect:'Google Calendar を接続',disconnect:'接続を解除',
  simulation:'入室シミュレーション',clock:'模擬時刻 ',demo:'サンプル日程',
  linked:'Google Calendar 接続済み',reconnect:'Google Calendar を再接続',waiting:'入室を待っています',
  googleAiLabel:'デモ用AIで日程を分析',
  personalAiLabel:'自分のAPI Keyで日程を分析',
  googleAiHint:'選択日の予定の件名・説明・場所・時刻・人数と予約情報を OpenAI に送信します。',
  demo_ai_unconfigured:'デモ用AIが設定されていません。',
  demo_ai_quota_exhausted:'本日のデモ用AIの利用枠を使い切りました。',
  waitingHint:'入室すると、日程に合わせて座席を提案します。',
  stale:'予定が変わりました',staleHint:'「座席を探し直す」で、今の予定に合う席を確認できます。',update:'座席を探し直す',
  calendarWaiting:'Google Calendar で会議の予定を作成すると、ここで会議室を提案します。',
  calendarReady:'Google Calendar の予定に基づく会議室の提案です。',
  calendarRetry:'会議室の提案を更新する',
  supplement:'予定の条件を補う',linkedReview:'手動画面で現在の予約内容を確認してください。',
  analyzing:'今日の予定を確認しています',analyzingHint:'日程とスペースの空きを調べています。',
  ready:'提案が届きました',empty:'今日の個人席の提案はありません',arrived:'入室 ',
  sampleSuffix:' ・ サンプル日程',googleSuffix:' ・ Google Calendar',expired:'提案の有効期限が切れました',
  expiredHint:'「座席を探し直す」で空きを確認してください。',error:'提案を作成できませんでした',
  errorHint:'カレンダーの接続を確認するか、「座席を探し直す」を押してください。',seat:'個人席',room:'会議室',
  confirmed:'予約済み',in_progress:'利用中',completed:'終了',confirm:'確認して予約',choice:'スペース',next:'次の予定まで',free:'この時間帯に空きがあります（模擬）',
  seatReactions:'席の希望',seatReactionLabels:{focus:'集中したい',talk:'人と話したい',cold:'少し寒がり',hot:'少し暑がり',other:'別の席'},
  clearTemperature:'寒さ・暑さの設定を解除',reactionNoMatch:'条件に合う席がありませんでした。元の提案のままです。',
  arrival_reaction_invalid:'席の希望を読み取れませんでした。もう一度お試しください。',
  arrival_reaction_unavailable:'この席の提案は変更できません。最新の提案を確認してください。',
  noSlot:'この時間帯に空きがありません。',needsInput:'参加人数や開催方法など、会議室の提案に必要な条件を確認してください。',
  existing:'この予定に合う予約がすでにあります。',connectFailed:'Google Calendar に接続できませんでした。',
  google_auth:'Google Calendar の認証が切れました。再接続してください。',
  google_config:'Google Calendar の接続設定を確認してください。',
  arrival_changed:'予定または予約状況が変わりました。最新の提案を確認してください。',
  arrival_agent_unconfigured:'接続した日程を分析するには、本機の OpenAI Key を設定してください。',
  conflict:'空き状況が変わりました。最新の提案を確認してから、もう一度お試しください。',
  more:'残りの予定は Google Calendar で確認してください。',google_unavailable:'Google Calendar にアクセスできませんでした。もう一度お試しください。',
  failed:'処理に失敗しました。もう一度お試しください。',
  replayEvents:'入室記録',replayPlay:'入室を体験する',replayPause:'再生中… 一時停止',replayContinue:'再生を再開',
  replayResume:'再入室を体験する',replayDone:'再生完了',replayReset:'ログだけ巻き戻す',
  replayKeep:'提案と予約はそのまま残ります。',
  replayFirst:'社員 A が入室。座席を検索しました。',replayExisting:'社員 A が入室。現在の提案を維持しました。',
  returnSearch:'社員 A が再入室。空席を再検索しました。',returnKept:'予約済みの席をそのまま使えます',
  returnReady:'再入室に合わせて席を提案します',returnQuiet:'今は座席の提案はありません',
  eventSoon:'まもなく次の予定です',eventNow:'予定の時間です',
  meetingSoon:'まもなく会議です',meetingNow:'会議の時間です',
  entryLog:{keep:'座席の予約を維持しました。',meeting:'直近の予定を確認しました。',quiet:'今は席を提案しません。',
    unchanged:'現在の状態を維持しました。',error:'予定を確認できませんでした。'},
  replay_unavailable:'このパソコンで対象の入室ログを読み込めませんでした。',
};
const api = '/api/office/proactive';
let state;
let demoAi = null;
let busy = false, requestingSuggestions = false;
let stateRead;
const calendarCheckInterval = 30000;
let lastCalendarCheck = 0;
let renderedCards = '';
let renderedReplayEvents = '';
let scheduleKey = '', scheduleRequest = 0;
const selected = new Map();
let roomDate, roomPage=0;
const calendarBody=()=>({locale,date:roomDate,page:roomPage});
const keptNotices=new Set(), keptRooms=new Set();
let renderedNotices='';
const dayLabel=date=>date===state.clock.date ? (en?'Today':'今日') : date;
const errorMessage = code => {
  if (code === 'google_authorization') return strings.google_auth;
  if (code==='date_range') return t('date_range');
  if (['record_changed','cancelled_replan','room_conflict','personal_conflict','state_changed','past_time','plan_expired'].includes(code)) return strings.conflict;
  return strings[code] ?? strings.failed;
};

document.documentElement.lang = locale;
applyLanguage(locale);
document.title = strings.heading + ' | IntentSpace';
for (const [id,key] of Object.entries({arrivalHeading:'heading',manualLink:'manual',sourceHeading:'calendar',
  connectGoogle:'connect',disconnectGoogle:'disconnect',simulationHeading:'simulation',playArrivalReplay:'replayPlay',
  nextScheduleHeading:'schedule',nextScheduleStatus:'scheduleLoading',homeAdminLink:'admin',
  calendarConsentTitle:'connect',consentContinue:'consentContinue',consentCancel:'consentCancel',
  googleAiLabel:'googleAiLabel',googleAiHint:'googleAiHint',refreshCalendarSuggestions:'calendarRetry'})) {
  $(id).textContent = strings[key];
}
$('clockLabel').firstChild.textContent = strings.clock;
function manualUrl(date,eventId) {
  const params = new URLSearchParams({lang:locale});
  if(visitor)params.set('demo','1');else params.set('mode','normal');
  if(date)params.set('calendar',date);
  if(eventId)params.set('event',eventId);
  return '/office.html?'+params;
}
$('manualLink').href = manualUrl();
$('homeAdminLink').href = '/admin?lang='+locale+suffix;
$('arrivalActions').setAttribute('aria-label',strings.officeNavigation);
$('arrivalBrand').href = '/?lang='+locale+suffix;
// Some edges may briefly serve the previous two-button markup during deployment.
$('simulateArrival')?.remove();
$('playArrivalReplay').classList.add('primary');
$('replayTimelineHeading').textContent=strings.replayEvents;
$('resetArrivalReplay').textContent=strings.replayReset;
$('replayResetHint').textContent=strings.replayKeep;
if (location.pathname==='/arrival-replay') history.replaceState(null,'',$('arrivalBrand').href);

$('useGoogleAi').checked=false;
if(visitor){
  $('tourIntro').hidden=false;
  $('tourTitle').textContent=en?'Visitor demo':'体験モード';
  $('tourHint').textContent=en?'Book the 13:00 meeting, then change 8 people to 3. The demo starts fresh each day (Japan time).':'入室・予約後、13時の会議を8人から3人に変更できます。体験データは毎日0時（日本時間）に更新されます。';
  document.body.classList.add('visitor');
  $('tourCalendar').textContent=en?'Edit sample calendar':'サンプル日程を編集';
  $('tourCalendar').hidden=false;
  $('manualLink').textContent=en?'Employee / AI planning':'社員・AI に相談';
  $('homeAdminLink').textContent=en?'Admin / Insights':'総務・改善提案';
  strings.calendarReady=en?'Based on the sample calendar.':'サンプル日程に基づく提案です。';
  strings.calendarWaiting=en?'No meetings to suggest for this date.':'この日に提案できる会議はありません。';
}
// Both modes reset only the workspace belonging to this page.
const homeReset=$('tourReset');
if(!visitor) $('playArrivalReplay').after(homeReset);
homeReset.textContent=t('resetClock');
homeReset.hidden=false;
homeReset.onclick=()=>perform(async()=>{
  const snapshot=await workspaceApi('workspace');
  const prompt=visitor?visitorResetText(en):en
    ?'Reset this regular workspace to 09:00 today? This clears simulated bookings (including active ones), sample events, suggestions, entry logs and admin decisions. The 40 initial records will be restored. Your Google Calendar and connection, visitor demo and AI quota are unaffected.'
    :'通常モードを今日の09:00に戻しますか？ 利用中を含む模擬予約・サンプル予定・提案・入室ログ・管理者の判断を消去し、初期の40件を復元します。Google カレンダーの予定と接続、体験モード、AI 利用枠は変わりません。';
  if(!window.confirm(prompt))return;
  await workspaceApi('workspace/demo/reset',{instance_id:snapshot.instance_id,revision:snapshot.revision,confirmed:true});
  if(visitor){
    apiSession.clear();
    location.replace('/?lang='+locale+suffix);
    return;
  }
  // Keep the current API session, but require fresh consent before sending calendar details.
  clearInterval(replayTimer);
  selected.clear();
  keptRooms.clear();
  keptNotices.clear();
  roomDate=undefined;
  roomPage=0;
  lastCalendarCheck=0;
  scheduleKey='';
  $('useGoogleAi').checked=false;
  state=await call('?locale='+locale);
});

async function workspaceApi(path,body){
  const response=await requestOffice('/api/office/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error);
  return result;
}
function changeParty(eventId){
  return perform(async()=>{
    const e=state.sample_schedule.find(item=>item.id===eventId);
    if(e?.people!==8)throw new Error('state_changed');
    const {title,date,time,end_time,notes}=e;
    await workspaceApi('calendar',{action:'update',operation_id:crypto.randomUUID(),event_id:e.id,
      confirmed:true,expected_revision:state.sample_revision,event:{title,date,time,end_time,notes,people:3}});
    state=await call('/check-calendar',calendarBody(),true);
    renderCards();
    $('arrivalCards').querySelector('.roomChange')?.scrollIntoView({block:'center'});
  });
}

function notify(message = '') {
  $('arrivalError').textContent = message;
  $('arrivalError').hidden = !message;
}

async function call(path = '', body, googleAnalysis = false) {
  const headers = {'Content-Type':'application/json'};
  if (googleAnalysis && state && (visitor || state.google.connected) &&
      (state.deployment === 'cloud' || apiSession.source==='demo' ? $('useGoogleAi').checked : apiSession.source==='page')) {
    if (apiSession.source === 'page') {
      Object.assign(headers,apiSession.requestHeaders());
      body = {...body,model:apiSession.model};
    } else {
      headers['X-IntentSpace-Key-Source'] = 'demo';
    }
  }
  const response = await requestOffice(api+path,body === undefined ? {cache:'no-store'} : {
    method:'POST',headers,body:JSON.stringify(body),cache:'no-store'
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function renderSettings() {
  const status = {page:'pageKeyConfigured',demo:'demoAiBadge',local:'localKeyConfigured'}[apiSession.source] ?? 'keyNotConfigured';
  $('keyConfigBadge').textContent = t(status);
  $('keyConfigBadge').classList.toggle('connected',apiSession.configured);
  $('googleAiLabel').textContent = strings[apiSession.source === 'page' ? 'personalAiLabel' : 'googleAiLabel'];
  $('demoAiControls').hidden = !demoAi;
  $('useDemoAi').disabled = !demoAi?.configured || !demoAi.available || apiSession.source === 'demo';
  if (!demoAi) return;
  const number = value => value.toLocaleString(locale);
  const quota = t('demoAiQuota').replace('{model}',demoAi.model).replace('{free}',number(demoAi.free_group_tokens))
    .replace('{mode}',t(demoAi.mode==='visitor'?'demoVisitorBudget':'demoNormalBudget'))
      .replace('{cap}',number(demoAi.limit_tokens)).replace('{left}',number(demoAi.remaining_tokens));
  $('demoAiQuota').textContent = quota + (!demoAi.configured ? ' '+t('demo_ai_unconfigured') : !demoAi.available ? ' '+t('demo_ai_quota_exhausted') : '');
}

async function loadSettings(initial=false) {
  const response = await requestOffice('/api/office/config',{cache:'no-store'});
  const config = await response.json();
  if (!response.ok) throw new Error(config.error);
  apiSession.configureLocal({available:config.local_key_available === true,model:config.local_model});
  demoAi = config.demo_ai ?? null;
  if(initial)apiSession.selectDefaultAi(demoAi);
  if(apiSession.source!=='page')$('model').value=apiSession.model;
  renderSettings();
}

function settingsError(error) {
  $('keyStatus').textContent = t(errorKey(error));
}

function selectSettings(activate, message) {
  try {
    activate();
    $('key').value = '';
    $('useGoogleAi').checked = false;
    lastCalendarCheck = 0;
    $('keyStatus').textContent = t(message);
    renderSettings();
  } catch (error) {
    settingsError(error);
  }
}

renderSettings();
const initialSettings=loadSettings(true).catch(settingsError);
$('openSettings').addEventListener('click',()=>{
  $('model').value = apiSession.model;
  $('keyStatus').textContent = '';
  $('settingsDialog').showModal();
  initialSettings.then(()=>loadSettings()).catch(settingsError);
});
$('closeSettings').addEventListener('click',()=>$('settingsDialog').close());
$('settingsDialog').addEventListener('close',()=>{$('key').value = '';});
$('keyForm').addEventListener('submit',event=>{
  event.preventDefault();
  selectSettings(()=>apiSession.configure($('key').value.trim(),$('model').value.trim()),'keyReady');
});
$('useDemoAi').addEventListener('click',()=>{
  selectSettings(()=>apiSession.configureDemo(),'demoAiReady');
  $('model').value = apiSession.model;
});
$('clearKey').addEventListener('click',()=>{
  selectSettings(()=>apiSession.clear(),apiSession.localAvailable ? 'localKeyRestored' : 'keyCleared');
  $('model').value = apiSession.model;
});

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content) element.textContent = content;
  return element;
}

function renderSchedule(schedule, status) {
  const date = $('nextScheduleDate');
  date.hidden = !schedule;
  if (schedule) {
    date.dateTime = schedule.date;
    date.textContent = new Intl.DateTimeFormat(en?'en':'ja',{
      month:'short',day:'numeric',weekday:'short',timeZone:'UTC'
    }).format(new Date(schedule.date+'T00:00:00Z'));
  }
  $('nextScheduleStatus').hidden = !status;
  $('nextScheduleStatus').textContent = status ?? '';
  const list = $('nextScheduleEvents');
  const events = schedule?.events ?? [];
  list.hidden = events.length === 0;
  list.replaceChildren(...events.map(event=>{
    const row = node('li');
    const time = node('span','nextScheduleTime',event.all_day?strings.allDay:event.time+'–'+event.end_time);
    row.append(time,node('span','',event.title));
    return row;
  }));
}

async function refreshSchedule(force = false) {
  const key = [state.clock.date,state.google.connected,state.google.reauthorize].join(':');
  if (!force && key === scheduleKey) return;
  if (key !== scheduleKey) renderSchedule(null,strings.scheduleLoading);
  scheduleKey = key;
  const request = ++scheduleRequest;
  try {
    const schedule = await call('/next-calendar');
    if (request === scheduleRequest && schedule.today === state.clock.date)
      renderSchedule(schedule,schedule.events.length?null:strings.scheduleEmpty);
  } catch {
    if (request === scheduleRequest) renderSchedule(null,strings.scheduleError);
  }
}

function renderDeskReactions(card, planId) {
  const reactions = card.reactions ?? [];
  const controls = node('div','arrivalReactionButtons');
  controls.setAttribute('role','group');
  controls.setAttribute('aria-label',strings.seatReactions);
  const react = (reaction,ranking) => perform(async()=>{
    const space_id=reaction==='other' ? selected.get(card.id)??card.candidates[0].id : undefined;
    const result = await call('/react',{plan_id:planId,proposal_id:card.id,reaction,locale,space_id,ranking});
    if (result.status === 'no_match') {
      notify(strings.reactionNoMatch);
      return;
    }
    selected.delete(card.id);
    state = result;
  });
  for (const [reaction,label] of Object.entries(strings.seatReactionLabels)) {
    const button = node('button','',label);
    button.type = 'button';
    button.dataset.arrivalReaction = reaction;
    button.setAttribute('aria-pressed',String(reactions.includes(reaction)));
    button.addEventListener('click',()=>react(reaction));
    controls.append(button);
  }
  const temperature = reactions.find(reaction=>reaction === 'cold' || reaction === 'hot');
  if (temperature) {
    const clear = node('button','arrivalClearTemperature',strings.clearTemperature);
    clear.type = 'button';
    clear.dataset.arrivalReaction = 'clear';
    clear.addEventListener('click',()=>react(temperature));
    controls.append(clear);
  }
  const options=node('details','arrivalRanking');
  options.open=Boolean(card.ranking);
  options.append(node('summary','',en?'Simulated environment and seat history':'温度・騒音のシミュレーションと利用履歴'));
  const scenario=node('select');
  const scenarios=en?['Off','Typical day','Busy east wing','Busy west wing']:['使用しない','通常時','東エリア混雑','西エリア混雑'];
  ['off','normal','east_busy','west_busy'].forEach((key,i)=>scenario.add(new Option(scenarios[i],key)));
  scenario.value=card.ranking?.scenario??'off';
  const area=node('label','',en?'Simulated readings':'模擬環境');
  area.append(scenario);
  const history=node('input');
  history.type='checkbox';
  history.checked=card.ranking?.history??false;
  const preference=node('label');
  preference.append(history,en?'Prefer familiar seats in ties (last 20 completed desk bookings)':'同条件ならよく使う席を優先（利用済みの直近20件）');
  const apply=node('button','',en?'Update ranking':'並び替える');
  apply.dataset.arrivalReaction='ranking';
  apply.onclick=()=>react('ranking',{scenario:scenario.value,history:history.checked});
  options.append(area,preference,apply);
  if (card.ranking?.scenario && card.ranking.scenario!=='off')
    options.append(node('p','arrivalBasis',en?'Simulated, not sensor readings. Quieter areas closer to your target temperature rank higher.':'実測値ではありません。希望の温度に近く、騒音が少ないエリアを優先します。'));
  controls.append(options);
  return controls;
}

function evidenceFor(card) {
  const details=node('details','arrivalEvidence');
  details.append(node('summary','',en?'Why this suggestion?':'提案の理由を見る'));
  const list=node('ul');
  const add=text=>list.append(node('li','',text));
  const {model,features,total,tools}=card.evidence;
  if (card.kind==='meeting') {
    const source=model ? (en?'AI analysis':'AI による解析') : (en?'Calendar rules':'日程の条件照合');
    add(source+' · '+card.people+(en?' people':'人'));
  }
  const labels={avoid_cold:en?'Less cold':'寒さを避ける',avoid_hot:en?'Less heat':'暑さを避ける',
    area_connect:en?'Conversation area':'会話エリア'};
  if (features.length) add((en?'Preferences · ':'条件 ・ ')+features.map(f=>labels[f]??t(f)).join(' / '));
  if (tools.includes('search_spaces') && tools.includes('query_reservations'))
    add(en?'MCP checked capacity and space availability against simulated bookings.':'MCP で定員と模擬予約の重複を確認しました。');
  add(en?total+' matches. Showing up to 12.':total+'件の候補から最大12件を表示しています。');
  if (card.kind==='meeting') add(en?'Smaller rooms that fit the group are listed first.':'人数に合う定員の小さい会議室から表示します。');
  details.append(list);
  if (card.kind==='meeting' && card.candidates.length) details.append(node('p','',card.candidates.slice(0,3)
    .map(c=>c.name+' ('+c.capacity+(en?' seats':'席')+')').join('  /  ')));
  return details;
}

function renderNotices() {
  const notices=(state.notices??[]).filter(n=>!keptNotices.has(JSON.stringify(n)));
  const key=JSON.stringify(notices);
  if (key!==renderedNotices) {
    renderedNotices=key;
    $('bookingNotices').replaceChildren(...notices.map(n=>{
      const article=node('article','arrivalCard bookingNotice');
      const text=n.moved ? (en?'New meeting time · ':'予定の変更先 ・ ')+n.moved.time+'–'+n.moved.end_time
        : en?'The event is no longer on this date.':'この日のカレンダーに予定が見つかりません。';
      const booking=n.name+' · '+n.date+' '+n.time+'–'+n.end_time;
      article.append(node('h3','',text),node('p','',(en?'Still booked · ':'予約中 ・ ')+booking));
      const controls=node('div','arrivalCardActions');
      const cancel=node('button','',en?'Release booking':'模擬予約を取り消す');
      cancel.onclick=()=>perform(async()=>{
        if (!window.confirm((en?'Release this simulated booking?':'この模擬予約を取り消しますか？')+'\n'+booking)) return;
        state=await call('/release',{id:n.id,version:n.version,confirmed:true});
        state=await call('/check-calendar',calendarBody(),true);
      });
      const keep=node('button','',en?'Keep booking':'予約を維持する');
      keep.onclick=()=>{keptNotices.add(JSON.stringify(n));renderNotices();};
      controls.append(keep,cancel);
      article.append(controls);
      return article;
    }));
  }
  for (const button of $('bookingNotices').querySelectorAll('button')) button.disabled=busy;
}

function roomChange(card) {
  const old=card.downsize;
  const panel=node('div','roomChange');
  const count=n=>n+(en?' people':'人');
  panel.append(node('strong','',en?'Smaller room available':'小さい会議室に変更できます'),
    node('p','',(en?'Group size · ':'参加人数 ・ ')+count(old.people)+' → '+count(card.people)),
    node('p','',(en?'Current room · ':'予約中 ・ ')+old.name+' ('+count(old.capacity)+')'),
    node('p','arrivalBasis',en?'Free up '+old.name+' for '+old.minutes+' minutes. Time and required equipment stay the same.':
      '時間と必要な設備を維持したまま、'+old.name+' を'+old.minutes+'分間空けられます。'));
  return panel;
}

function renderCards() {
  const cards = state.cards ?? [];
  const planId = state.plan_id;
  const key = JSON.stringify([planId,cards,state.sample_revision]);
  if (renderedCards === key) return;
  renderedCards = key;
  $('arrivalCards').replaceChildren(...cards.map(card => {
    const article = node('article','arrivalCard');
    article.dataset.kind = card.kind;
    const head = node('header','arrivalCardHeader');
    const times = node('span','arrivalTimes',(card.date ? dayLabel(card.date)+' · ' : '')+card.time+'–'+card.end_time);
    const kind = node('span','arrivalKind',card.kind === 'desk' ? strings.seat : strings.room);
    head.append(times,kind);
    const title = node('h3','',card.title);
    article.append(head,title);
    if(visitor && card.kind==='meeting'){
      article.append(node('p','arrivalBasis',card.people+(en?' people':'人')+
        (card.evidence?.features?.includes('monitor')?(en?' · Monitor':' ・ モニター必須'):'')));
      const e=state.sample_schedule?.find(ev=>ev.id===card.event_id);
      if(e?.people===8 && card.people===8 && ['confirmed','existing'].includes(card.status)){
        const change=node('button','tourChange',en?'Change attendees from 8 to 3':'参加者を8人から3人に変更');
        change.dataset.confirmArrival='';
        change.onclick=()=>changeParty(e.id);
        article.append(change);
      }
    }
    if (card.booking && ['confirmed','in_progress','completed'].includes(card.status)) {
      article.append(node('p','arrivalBooked',strings[card.status]+' · '+card.booking.name));
      if (card.downsize) article.append(node('p','arrivalBasis',card.downsize.name+' → '+card.booking.name+
        (en?' · Released '+card.downsize.minutes+' min (simulation)':' ・ 元の部屋を'+card.downsize.minutes+'分解放しました（模擬）')));
      return article;
    }
    if (card.status !== 'proposed') {
      if (card.issues.includes('no_smaller_room')) {
        article.append(node('p','arrivalBasis',en?'No smaller room meets all requirements. Your booking is unchanged.':
          '条件に合う小さい会議室がないため、現在の予約を維持しています。'));
        return article;
      }
      const linkedReview=card.issues.includes('calendar_booking_changed');
      const messages = {needs_input:linkedReview?strings.linkedReview:strings.needsInput,existing:strings.existing};
      article.append(node('p','arrivalBasis',messages[card.status] ?? strings.noSlot));
      if(card.status==='needs_input'&&card.event_id&&!linkedReview&&card.date===state.clock.date){
        const link=node('a','arrivalLink',strings.supplement);
        link.href=manualUrl(state.clock.date,card.event_id);
        article.append(link);
      }
      return article;
    }
    if (card.downsize && keptRooms.has(card.id)) {
      const review=node('button','',en?'Review suggestion':'変更案をもう一度見る');
      review.dataset.confirmArrival='';
      review.onclick=()=>{keptRooms.delete(card.id);renderedCards='';renderCards();};
      article.append(node('p','arrivalBooked',strings.confirmed+' · '+card.downsize.name),review);
      return article;
    }
    if (card.downsize) article.append(roomChange(card));
    const reason = card.next_event
      ? strings.next+' · '+card.next_event.time+' '+card.next_event.title
      : strings.free;
    if (!card.downsize) article.append(node('p','arrivalBasis',reason));
    if (card.kind === 'desk') {
      if (card.reason) article.append(node('p','arrivalReactionReason',card.reason));
      article.append(renderDeskReactions(card,card.plan_id ?? planId));
    }
    if (card.evidence) article.append(evidenceFor(card));
    const actions = node('div','arrivalCardActions');
    const label = node('label','',card.downsize?(en?'New room':'変更先'):strings.choice);
    const list = node('select');
    for (const candidate of card.candidates) {
      const reading=candidate.simulation;
      const extra=card.kind==='meeting' ? ' · '+candidate.capacity+(en?' people':'人') :
        (reading?' · '+reading.celsius+'°C / '+reading.decibels+' dB':'')+
        (candidate.visits?' · '+candidate.visits+(en?' visits':'回'):'');
      const option = node('option','',candidate.name+extra);
      option.value = candidate.id;
      list.append(option);
    }
    if (card.candidates.some(candidate => candidate.id === selected.get(card.id))) list.value = selected.get(card.id);
    list.addEventListener('change',()=>selected.set(card.id,list.value));
    label.append(list);
    const button = node('button','primary',card.downsize?(en?'Confirm room change':'会議室を変更する'):strings.confirm);
    button.dataset.confirmArrival = '';
    button.addEventListener('click',()=>perform(async()=>{
      await call('/confirm',{plan_id:card.plan_id ?? planId,proposal_id:card.id,space_id:list.value,confirmed:true,swap_id:card.downsize?.id});
      await refresh();
    }));
    actions.append(label,button);
    if (card.downsize) {
      const keep=node('button','',en?'Keep current room':'今の部屋を維持');
      keep.dataset.confirmArrival='';
      keep.onclick=()=>{keptRooms.add(card.id);renderedCards='';renderCards();};
      actions.append(keep);
    }
    article.append(actions);
    return article;
  }));
}

function render() {
  if (!state) return;
  homeReset.disabled=busy;
  if(visitor){
    $('tourCalendar').href=manualUrl(state.clock.date);
    if(state.swaps?.count)$('tourHint').textContent=en
      ?'Room changes: '+state.swaps.count+' · '+state.swaps.minutes+' min released. Open Admin to review suggestions.'
      :'部屋の変更 '+state.swaps.count+' 件、元の部屋を '+state.swaps.minutes+' 分解放。次は「総務・改善提案」へ。';
  }
  const arrival = state.arrival;
  const phase = requestingSuggestions?'analyzing':(state.arrival_status ?? state.status);
  $('officeDate').textContent = state.clock.date;
  $('officeClock').textContent = state.clock.time;
  $('arrivalStatusPanel').dataset.phase = phase;
  const reminder=phase==='ready' && arrival?.reminder;
  const desk=state.cards?.find(card=>card.kind==='desk');
  let heading=strings[phase];
  if (phase==='ready') {
    if (reminder) {
      heading=reminder.meeting ? (reminder.ongoing?strings.meetingNow:strings.meetingSoon)
        : (reminder.ongoing?strings.eventNow:strings.eventSoon);
    } else if (desk?.status==='completed') heading=strings.completed;
    else if (arrival.decision==='keep') heading=desk.time>state.clock.time?strings.confirmed:strings.returnKept;
    else if (arrival.decision==='quiet') heading=strings.returnQuiet;
    else if (!desk) heading=strings.empty;
    else if (arrival.returning && desk.status==='proposed') heading=strings.returnReady;
    else if (desk.booking) heading=strings[desk.status];
  }
  if ($('arrivalStatus').textContent !== heading) $('arrivalStatus').textContent = heading;
  const source = arrival?.source === 'google' ? strings.googleSuffix : strings.sampleSuffix;
  const hint = phase === 'ready'
    ? reminder ? [reminder.time+'–'+reminder.end_time,reminder.title,reminder.room && (en?'Room ':'会議室 ')+reminder.room].filter(Boolean).join(' · ')
      : (arrival.returning?(en?'Returned ':'再入室 '):strings.arrived)+arrival.time+source
    : phase === 'error' ? (state.arrival_error || state.error ? errorMessage(state.arrival_error ?? state.error) : strings.errorHint)
    : strings[phase+'Hint'];
  if ($('arrivalHint').textContent !== hint) $('arrivalHint').textContent = hint;
  renderReplay(phase);
  const {google} = state;
  $('calendarSource').textContent = google.connected ? strings.linked : google.reauthorize ? strings.reconnect : strings.demo;
  $('connectGoogle').hidden = !google.configured || google.connected;
  $('disconnectGoogle').hidden = visitor || !google.connected && !google.reauthorize;
  $('googleAiControls').hidden = (state.deployment !== 'cloud' && apiSession.source!=='demo') || !(visitor || google.connected);
  $('useGoogleAi').disabled = busy || phase === 'analyzing';
  $('connectGoogle').disabled = busy || phase === 'analyzing';
  $('disconnectGoogle').disabled = busy || phase === 'analyzing';
  renderNotices();
  $('roomDay').hidden=!(visitor || google.connected);
  $('roomDate').min=state.clock.date;
  $('roomDate').max=new Date(Date.parse(state.clock.date)+30*86400000).toISOString().slice(0,10);
  if (roomDate && roomDate<state.clock.date) {roomDate=undefined;roomPage=0;lastCalendarCheck=0;}
  const day=roomDate??state.clock.date;
  if ($('roomDate').value!==day && document.activeElement!==$('roomDate')) $('roomDate').value=day;
  $('roomDate').disabled=busy;
  $('roomToday').disabled=busy || (day===state.clock.date && !roomPage);
  $('arrivalHeading').textContent=day===state.clock.date ? strings.heading : (en?'Space suggestions':'座席・会議室の提案');
  $('roomPages').hidden=!(visitor || google.connected) || (!state.calendar_page && !state.more_events);
  $('previousRooms').disabled=busy || !state.calendar_page;
  $('nextRooms').disabled=busy || !state.more_events;
  $('pageLabel').textContent=(state.calendar_page+1)+(en?' · Remaining ':' ページ ・ 残り ')+state.more_events;
  const calendarStatus = $('calendarSuggestionStatus');
  const calendarMessage = state.calendar_status === 'error' ? errorMessage(state.calendar_error)
    : state.cards?.some(card=>card.kind==='meeting')
      ? strings.calendarReady : state.more_events ? strings.more : strings.calendarWaiting;
  calendarStatus.hidden = !(visitor || google.connected);
  if (calendarStatus.textContent !== calendarMessage) calendarStatus.textContent = calendarMessage;
  $('refreshCalendarSuggestions').hidden = !(visitor || google.connected) || state.calendar_status !== 'error';
  $('refreshCalendarSuggestions').disabled = busy;
  renderCards();
  void refreshSchedule();
  for (const button of document.querySelectorAll('[data-confirm-arrival], [data-arrival-reaction]')) button.disabled = busy;
}

// Animate locally and ask the server to reconcile only at a door event.
// The ordinary homepage refresh also restores an in-progress log after reload.
let replayTimer, lastReplay;
function renderReplay(phase) {
  const {replay}=state;
  const button=$('playArrivalReplay');
  if (!replay) {button.disabled=true;return;}
  // A changed calendar or an expired proposal must remain recoverable even
  // after the last entry, without rewinding the log or creating a booking.
  const retry=!replay.playing && (['stale','expired','error'].includes(phase) ||
    (phase==='waiting' && replay.entries.length>0));
  button.dataset.action=replay.playing?'pause':retry?'retry':'play';
  button.disabled=busy || phase==='analyzing' || (replay.finished && !retry);
  button.textContent=replay.playing?strings.replayPause:retry?strings.update:
    replay.finished?strings.replayDone:replay.entries.length?[strings.replayResume,replay.next_time].filter(Boolean).join(' · '):
    replay.time!=='09:00:00'?strings.replayContinue:strings.replayPlay;
  $('resetArrivalReplay').disabled=busy;
  $('replayTimeline').hidden=!replay.playing && !replay.entries.length && replay.time==='09:00:00';
  if (lastReplay===replay) return;
  lastReplay=replay;
  clearInterval(replayTimer);
  $('replayGate').textContent=replay.source==='synthetic'?(en?'Demo entrance · Simulated':'デモ入口 ・ 模擬ログ'):replay.gate;
  $('replayClock').textContent=replay.time;
  if (replay.playing) {
    const start=performance.now(), origin=Date.parse('2000-01-01T'+replay.time+'Z');
    const replayDeadline=start+replay.remaining_ms;
    replayTimer=setInterval(()=>{
      if (busy || stateRead || document.hidden) return;
      const now=performance.now();
      if (now>=replayDeadline) {
        clearInterval(replayTimer);
        void controlReplay('tick');
      } else $('replayClock').textContent=new Date(origin+(now-start)*replay.speed).toISOString().slice(11,19);
    },100);
  }
  const key=JSON.stringify(replay.entries);
  if (key===renderedReplayEvents) return;
  renderedReplayEvents=key;
  $('replayEvents').replaceChildren(...replay.entries.map((event,index)=>{
    const row=node('li');
    row.append(node('time','',event.time.slice(0,8)),
      node('span','',strings.entryLog[event.decision] ??
        (event.suggestion_triggered?(index?strings.returnSearch:strings.replayFirst):strings.replayExisting)));
    return row;
  }));
}

function controlReplay(action) {
  const {play_id}=state.replay;
  return perform(async()=>{
    try {
      state=await workspaceApi('arrival-replay/'+action,{
        locale,...(action==='tick'||action==='pause'?{play_id}:{})
      });
    } catch (error) {
      // A reset or a tick from another tab may have invalidated this timer.
      if (error.message!=='state_changed') throw error;
      state=await call('?locale='+locale);
    }
    if (action==='tick' && state.replay.entries.length && !state.replay.playing) {
      // Refresh only changed room suggestions, in the same serialized UI action.
      if (state.calendar_status==='stale' && (visitor || state.google.connected)) {
        state=await call('/check-calendar',calendarBody(),true);
        lastCalendarCheck=Date.now();
      }
      requestAnimationFrame(()=>$('arrivalStatusPanel').scrollIntoView({block:'start'}));
    }
  });
}

function refresh(checkOnReturn = false) {
  if (!stateRead) {
    const checkCalendar = state && !document.hidden && !busy && (visitor || state?.google.connected) &&
      (checkOnReturn || Date.now() - lastCalendarCheck >= calendarCheckInterval);
    if (checkCalendar) lastCalendarCheck = Date.now();
    const request = checkCalendar ? call('/check-calendar',calendarBody(),true) : call('?locale='+locale);
    stateRead = request.then(data=>{
      if ((visitor || data.google.connected) && !busy) {
        if (checkCalendar || !state) {
          roomDate=data.calendar_date;
          roomPage=data.calendar_page;
        } else if (roomDate && data.calendar_date!==roomDate && data.clock.date===state.clock.date) {
          lastCalendarCheck=0;
          return;
        }
      }
      state=data;
      render();
    }).finally(()=>{stateRead = undefined;});
  }
  return stateRead;
}

async function perform(action) {
  if (busy) return;
  busy = true;
  notify();
  render();
  try {
    if (stateRead) await stateRead.catch(()=>{});
    await action();
  } catch (error) {
    notify(errorMessage(error.message));
  } finally {
    busy = false;
    render();
  }
}

function retrySeatSearch() {
  return perform(async()=>{
    selected.clear();
    requestingSuggestions=true;render();
    try{
      state = await call('/arrival',{event_id:crypto.randomUUID(),employee_id:'A',direction:'enter',locale});
    }finally{requestingSuggestions=false;}
    if(visitor && state.arrival_status==='ready')requestAnimationFrame(()=>{
      document.querySelector('[data-kind="desk"]')?.scrollIntoView({block:'center'});
    });
  });
}
if (en) {
  $('roomDayLabel').textContent='Room suggestions for';
  $('roomToday').textContent='Today';
  $('previousRooms').textContent='Previous events';
  $('nextRooms').textContent='Next events';
}
function selectDay(date,page=0) {
  return perform(async()=>{
    const result=await call('/check-calendar',{locale,date,page},true);
    if (result.calendar_date!==date) throw new Error('state_changed');
    roomDate=date;
    roomPage=result.calendar_page;
    state=result;
    lastCalendarCheck=Date.now();
  });
}
$('roomDate').onchange=()=>{
  if ($('roomDate').reportValidity()) selectDay($('roomDate').value);
};
$('roomToday').onclick=()=>selectDay(state.clock.date);
$('previousRooms').onclick=()=>selectDay(state.calendar_date,state.calendar_page-1);
$('nextRooms').onclick=()=>selectDay(state.calendar_date,state.calendar_page+1);
$('useGoogleAi').addEventListener('change',()=>{lastCalendarCheck=0;});
$('refreshCalendarSuggestions').addEventListener('click',()=>perform(async()=>{
  state = await call('/refresh',calendarBody(),true);
}));
$('playArrivalReplay').onclick=event=>{
  const action=event.currentTarget.dataset.action;
  return action==='retry'?retrySeatSearch():controlReplay(action);
};
$('resetArrivalReplay').onclick=()=>controlReplay('reset');
$('connectGoogle').addEventListener('click',()=>{
  $('calendarConsentText').textContent=state.deployment==='cloud'?strings.consentCloud:strings.consentLocal;
  $('calendarConsent').showModal();
});
$('consentCancel').addEventListener('click',()=>$('calendarConsent').close());
$('consentContinue').addEventListener('click',()=>perform(async()=>{
  $('calendarConsent').close();
  const result = await call('/google/connect',{locale});
  location.assign(result.url);
}));
$('disconnectGoogle').addEventListener('click',()=>perform(async()=>{
  if (!window.confirm(en?'Disconnect and clear calendar suggestions and edits? Simulated bookings will remain.':'接続を解除し、予定の提案と補足を消去しますか？ 模擬予約は残ります。')) return;
  state = await call('/google/disconnect',{});
  roomDate=undefined;
  roomPage=0;
  $('useGoogleAi').checked = false;
}));
window.addEventListener('pagehide',()=>{apiSession.clear();$('key').value = '';});
window.addEventListener('pageshow',event=>{
  if (!event.persisted) return;
  location.reload();
});
if (query.get('google') === 'error') notify(strings.connectFailed);
if (query.has('google')) history.replaceState(null,'','/?lang='+locale+suffix);
refresh().then(()=>{
  if ((visitor || state?.google.connected) && !document.hidden && !busy) return refresh(true);
}).catch(error=>{notify(errorMessage(error.message));renderSchedule(null,strings.scheduleError);});
document.addEventListener('visibilitychange',async()=>{
  if (document.hidden || busy) return;
  const previous = scheduleKey;
  try {
    if (stateRead) await stateRead.catch(()=>{});
    await refresh(true);
    if (scheduleKey === previous) void refreshSchedule(true);
  } catch (error) {
    notify(errorMessage(error.message));
  }
});
// Keep replay and asynchronous seat feedback responsive without polling an idle workspace every two seconds.
let lastHomeRead=Date.now();
setInterval(()=>{
  if (document.hidden || busy || stateRead) return;
  const now=Date.now();
  const calendarDue=(visitor || state?.google.connected) && now-lastCalendarCheck>=calendarCheckInterval;
  if (!calendarDue && state?.arrival_status!=='analyzing' && now-lastHomeRead<10000) return;
  lastHomeRead=now;
  refresh().catch(error=>notify(errorMessage(error.message)));
},1000);
