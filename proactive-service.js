import { arrivalReplayPath, isArrivalReplayPath, doorLog, controlDoorLog } from './real-replay.js';
import { createHash } from 'node:crypto';
import { environmentScenarios, rankArrivalSeats } from './seat-comfort.js';
import { z } from 'zod';
import { HttpError, json, readJson } from './http-utils.js';
import { allocateDayPlan, assertToday, clock, minutes, validateDayPlan } from './day-plan.js';
import { calendarProposal } from './calendar-service.js';
import { withMcpClient } from './mcp-client.js';
import { readApiKey } from './llm.js';
import { DEFAULT_MODEL, DEMO_AI_MODEL } from './session.js';
import { activeArrivalReactions, applyArrivalReaction, arrivalReactionReason, arrivalReactions,
  clearArrivalTemperature, isTemperatureReaction } from './arrival-reactions.js';

const prefix = '/api/office/proactive';
const localeInput=z.object({locale:z.enum(['ja','en']).default('ja')}).strict();
const analysisInput = localeInput.extend({model:z.string().regex(/^gpt-[a-zA-Z0-9.-]{1,90}$/).optional()});
const arrivalInput = analysisInput.extend({
  event_id:z.string().uuid(), employee_id:z.literal('A'), direction:z.literal('enter'),
});
const confirmInput = z.object({
  plan_id:z.string().uuid(), proposal_id:z.string().uuid(), space_id:z.string().min(1).max(100), confirmed:z.literal(true),swap_id:z.string().uuid().optional()
}).strict();
const reactionInput = localeInput.extend({
  plan_id:z.string().uuid(), proposal_id:z.string().uuid(), reaction:z.enum([...arrivalReactions,'ranking']),
  ranking:z.object({scenario:z.enum(environmentScenarios),history:z.boolean()}).strict().optional(),
  space_id:z.string().min(1).max(100).optional()
}).refine(value=>(!value.space_id || value.reaction==='other') &&
  (value.reaction==='ranking')===Boolean(value.ranking));
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>value>='1900-01-01'&&value<='2100-12-31'&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value);
const calendarInput=analysisInput.extend({date:dateField.optional(),page:z.number().int().min(0).max(1000).default(0)});
const withinHorizon=(date,today)=>date>=today && Date.parse(date)-Date.parse(today)<=30*86400000;
const timeField = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const googleCalendarEdit = z.object({
  id:z.string().uuid(),source_version:z.string().max(200),revision:z.number().int().nonnegative(),date:dateField,
  title:z.string().trim().min(1).max(160),time:timeField,end_time:timeField,
  people:z.number().int().min(1).max(100).nullable(),notes:z.string().trim().max(1200),
  format:z.enum(['unspecified','in_person','online','hybrid'])
}).strict().refine(event=>event.time<event.end_time);
const fit = (item, date) => item.date === date && !item.deleted && ['reserved','in_progress'].includes(item.status);
const calendarFingerprint = events => createHash('sha256').update(JSON.stringify(events)).digest('hex');

// Seat checks omit descriptions. Compare only fields shared by both calendar reads.
const scheduleKey=events=>calendarFingerprint(events.map(({notes,...event})=>event));

function roomAvailability(snapshot,date,planId) {
  return calendarFingerprint(snapshot.reservations.filter(r=>r.date===date && r.request?.kind!=='desk' &&
    !r.deleted && r.status!=='cancelled' && (!planId || r.plan_id!==planId)).map(r=>[r.id,r.version,r.space_id,r.start,r.end]));
}

function demoCalendar(workspace, date) {
  const entries = workspace.employeeCalendar().events.filter(event => event.date === date);
  const active = entries.filter(event => event.status === 'active').map(event => ({
    ...event, blocking:true, timed:true, kind:'default',
    room:false, video:false
  }));
  if (entries.length) return active.sort((a,b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  return [{
    id:'de40b8eb-f7a1-4be9-aefb-f25b90abfc11', version:1, date, status:'active',
    title:'企画ミーティング / Planning meeting', time:'10:30', end_time:'11:00', people:4,
    blocking:true, timed:true, kind:'default', room:false, video:false, location:'オフィス'
  }];
}

const minDeskMinutes=15;
const officeClose=18*60;
function deskSlot(arrival, events, meetings) {
  const intervals = [
    ...events.filter(event => event.blocking).map(event => [minutes(event.time),minutes(event.end_time)]),
    ...meetings.filter(item => fit(item,arrival.date)).map(item => [item.start,item.end])
  ].sort(([a],[b]) => a-b);
  let start = minutes(arrival.time);
  for (const [left,right] of intervals) {
    if (right <= start) continue;
    if (left-start >= minDeskMinutes) return [start,Math.min(left,officeClose)];
    start = Math.max(start,right);
  }
  return [start,officeClose];
}

// A door event concerns the current gap only. Do not silently skip a meeting
// to suggest an unrelated desk later in the day.
function entryContext(run,events,meetings) {
  const now=minutes(run.time);
  const bookings=meetings.filter(b=>fit(b,run.date) && b.end>now);
  const cutoff=now+minDeskMinutes;
  const soon=bookings.filter(b=>b.start<cutoff).sort((a,b)=>a.start-b.start);
  const blocks=events.filter(e=>e.blocking && e.end_time>run.time && minutes(e.time)<cutoff);
  const unavailable=blocks.some(e=>e.timed===false || e.kind==='outOfOffice');
  const desk=soon.find(b=>b.request.kind==='desk');
  // A moved or cancelled meeting may leave a room booked at the old time.
  // It still blocks the slot, but must never direct the employee to the old room.
  const linkedEvent=b=>blocks.find(e=>e.id===b.calendar_event_id && e.time===b.time && e.end_time===b.end_time);
  const room=soon.find(b=>b.request.kind==='meeting' && (!b.calendar_event_id || linkedEvent(b)));
  const event=room ? linkedEvent(room) ?? room : blocks.find(e=>e.kind==='default' && e.people!==1);
  let reminder;
  if (!unavailable && event) {
    reminder={title:event.title,time:event.time,end_time:event.end_time,
      ...(room?{room:room.name}:{}),ongoing:event.time<=run.time,
      meeting:Boolean(room || event.people>1 || event.room || event.video)};
  }
  if (desk) return {decision:'keep',bookingId:desk.id,reminder};
  if (reminder) return {decision:'meeting',reminder};
  if (soon.length || blocks.length || cutoff>officeClose) return {decision:'quiet'};
  return null;
}

function relevantEvents(events, arrival) {
  return events.filter(event => {
    const duration = minutes(event.end_time)-minutes(event.time);
    return event.timed && event.blocking && event.kind === 'default' && !event.room && event.format !== 'online' &&
      event.time >= arrival.time && event.end_time <= '18:00' && duration >= 15 && duration <= 480;
  });
}

function privateGoogleInterpretation(event) {
  const physical=event.format==='in_person'||event.format==='hybrid'||/(?:オフィス|対面|現地|\boffice\b|on[- ]site|in[- ]person|办公室|线下|现场)/iu.test(event.location);
  if(event.people===1)return {type:'focus',people:1,features:[],unclear:[]};
  if(!physical||!event.people)return {
    type:'focus',people:event.people,features:[],
    unclear:[...(!physical?['meeting_format']:[]),...(!event.people?['people']:[])]
  };
  const notes=event.notes??'';
  const features=[];
  if(/モニタ|monitor|显示器/iu.test(notes))features.push('monitor');
  if(/ホワイトボード|whiteboard|白板/iu.test(notes))features.push('whiteboard');
  if(/プロジェクタ|projector|投影/iu.test(notes))features.push('projector');
  if(event.format==='hybrid'||event.video||/ビデオ会議|video conferencing|视频会议/iu.test(notes))features.push('video');
  return {type:'meeting',people:event.people,features,unclear:[]};
}

function card(proposal, eventTitle, nextEvent = null) {
  const {id,activity,status,issues,candidates} = proposal;
  return {
    id, date:activity.date, downsize:proposal.downsize, evidence:{
      features:activity.features, total:proposal.total_candidates ?? candidates.length,
      tools:[...new Set((proposal.trace??[]).map(step=>step.name))],
      model:proposal.model_interpreted===true
    }, kind:activity.type === 'desk' ? 'desk' : 'meeting', title:eventTitle,
    time:activity.time, end_time:clock(minutes(activity.time)+activity.duration),
    people:activity.people, status, issues, next_event:nextEvent,
    candidates:candidates.slice(0,12).map(({id,name,area,capacity,simulation,visits}) => ({id,name,area,capacity,simulation,visits}))
  };
}

async function analyzeEvents({events, pending, snapshot, date, locale, dataset, checkCurrent, signal, recommend, calendarAgent, modelConfig, privateGoogle, googleAi, interpretations, force}) {
  const proposals = new Map();
  // Cache only validated intent. Rebuild proposals from current reservations on every miss of the plan cache.
  const byId = new Map();
  const blocks = events.filter(event => event.blocking);
  async function propose(event, interpretation, modelInterpreted=false) {
    checkCurrent();
    // Individual activities remain in the calendar. A separate rule finds the first seat window.
    if (interpretation.type === 'desk') interpretation = {...interpretation,type:'focus'};
    const people = modelInterpreted && interpretation.type === 'meeting' ? event.people ?? interpretation.people : event.people;
    const calendarEntry = {...event,people,title:event.sample?event.title:'Google Calendar'};
    const result = await calendarProposal(calendarEntry,interpretation,{
      snapshot,events:blocks,today:date,recommend,allowDownsize:true
    });
    checkCurrent();
    const {calendar_event,...proposal}=result;
    proposal.calendar_event={...calendar_event,private:true};
    proposal.model_interpreted=modelInterpreted;
    proposals.set(event.id,proposal);
    return {event_id:event.id,event_version:event.version,proposal:{
      status:proposal.status,issues:proposal.issues,candidates:proposal.candidates.slice(0,3).map(({id,name,capacity}) => ({id,name,capacity}))
    }};
  }
  if (!pending.length) return proposals;
  const useModel = !privateGoogle||googleAi;
  const config = useModel ? await modelConfig() : null;
  if (!useModel||(!privateGoogle&&!config?.key&&!googleAi)) {
    for (const event of pending) await propose(event,privateGoogleInterpretation(event));
    return proposals;
  }
  const {key,model} = config;
  if (!key) throw new HttpError(401,'arrival_agent_unconfigured');
  const cacheKey=event=>calendarFingerprint([model,locale,event]);
  for (const event of pending) {
    const hash=cacheKey(event);
    const intent=!force && interpretations.get(hash);
    if (!intent) {
      byId.set(event.id,event);
      continue;
    }
    await propose(event,intent,true);
    interpretations.delete(hash);
    interpretations.set(hash,intent);
  }
  if (!byId.size) return proposals;
  const calendarData = dataset(date,snapshot.reservations);
  calendarData.calendarContext = {
    get_calendar_events(args) {
      if (args.date !== date) throw new HttpError(400,'calendar_invalid');
      checkCurrent();
      return {date,events:[...byId.values()].map(({id,version,status,title,time,end_time,people,location,video,notes,format}) =>
        ({id,version,status,title,time,end_time,people,location,video,notes,format}))};
    },
    get_employee_bookings(args) {
      if (args.date !== date) throw new HttpError(400,'calendar_invalid');
      checkCurrent();
      return {date,bookings:snapshot.meetings.filter(item => fit(item,date)).map(({date,time,end_time,name}) => ({date,time,end_time,name}))};
    },
    async recommend_calendar_event(args) {
      const event = byId.get(args.event_id);
      if (!event || event.version !== args.event_version) throw new HttpError(409,'calendar_changed');
      const result=await propose(event,args,true);
      const {type,people,features,unclear}=args;
      interpretations.set(cacheKey(event),{type,people,features,unclear});
      return result;
    }
  };
  await withMcpClient(calendarData, client => calendarAgent(client,key,{date,model,locale,arrival:true},{checkCurrent,signal}));
  if (pending.some(event => !proposals.has(event.id))) throw new HttpError(502,'calendar_incomplete');
  return proposals;
}

// Transport-independent arrival handler. The preview has one workspace and one demo identity.
export function createProactiveService({workspace, google, modelConfig, dataset, calendarAgent, recommend, stored=false, loadLog, elapsed=Date.now}) {
  const runs = new Map();
  let active=workspace.getArrivalRun(), calendarRun=workspace.getCalendarRun();
  const calendar = async (date,source,signal,includeDescription) => source === 'sample' ? google.readDay(date,signal) : source === 'google'
    ? workspace.applyGoogleCalendarEdits(await google.readDay(date,signal,{includeDescription}))
    : demoCalendar(workspace,date);

  async function nextSchedule(request) {
    const today=workspace.referenceDate();
    const first=new Date(today+'T00:00:00Z');
    first.setUTCDate(first.getUTCDate()+1);
    const dates=[first.toISOString().slice(0,10)];
    while(first.getUTCDay()===6||first.getUTCDay()===0){
      first.setUTCDate(first.getUTCDate()+1);
      dates.push(first.toISOString().slice(0,10));
    }
    const connection=google.status();
    const entries=google.sample||connection.connected||connection.reauthorize
      ? await google.readDays(dates[0],dates.at(-1),AbortSignal.any([request.signal,AbortSignal.timeout(15000)]))
      : workspace.employeeCalendar().events;
    const active=entries.filter(event=>event.status==='active'&&event.kind!=='workingLocation');
    const date=dates.find(day=>active.some(event=>event.date===day))??dates.at(-1);
    const events=active.filter(event=>event.date===date)
      .sort((a,b)=>a.time.localeCompare(b.time)||a.id.localeCompare(b.id))
      .map(({title,time,end_time,timed})=>({title,time,end_time,all_day:timed===false}));
    return json({today,date,events});
  }

  // Resolve private titles for the employee view only. Never copy them into
  // the shared booking, admin exports, activity log or downstream prompts.
  async function bookingTitles(request,url) {
    const date=dateField.safeParse(url.searchParams.get('date'));
    if (!date.success) throw new HttpError(400,'calendar_invalid');
    const {meetings,instance_id,reset_generation}=workspace.snapshot();
    const linked=meetings.filter(b=>b.calendar_event_private && b.calendar_event_id &&
      !b.deleted && b.assigned_to==='A' && b.date===date.data);
    const titles={};
    if (linked.length && (google.sample || google.status().connected)) {
      const events=await calendar(date.data,google.sample?'sample':'google',
        AbortSignal.any([request.signal,AbortSignal.timeout(15000)]),false);
      const byId=new Map(events.filter(e=>e.status==='active' && e.date===date.data).map(e=>[e.id,e.title]));
      for (const b of linked) {
        const title=byId.get(b.calendar_event_id);
        if (title) titles[b.id]=title;
      }
    }
    return json({instance_id,reset_generation,titles});
  }

  async function editCalendar(request,url){
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(15000)]);
    if(request.method==='GET'){
      const start=dateField.safeParse(url.searchParams.get('start')),end=dateField.safeParse(url.searchParams.get('end'));
      if(!start.success||!end.success||end.data<start.data||Date.parse(end.data)-Date.parse(start.data)>41*86400000)
        throw new HttpError(400,'calendar_invalid');
      const entries=await google.readDays(start.data,end.data,signal);
      return json({source:'google',revision:workspace.googleCalendarRevision(),events:workspace.applyGoogleCalendarEdits(entries)});
    }
    if(request.method!=='POST')throw new HttpError(405,'method');
    const parsed=googleCalendarEdit.safeParse(await readJson(request,5000));
    if(!parsed.success)throw new HttpError(400,'calendar_invalid');
    const {id,date,source_version,revision,...fields}=parsed.data;
    assertToday(date,workspace.referenceDate());
    const entries=await google.readDay(date,signal);
    assertToday(date,workspace.referenceDate());
    const original=entries.find(event=>event.id===id);
    if(!original||original.source_version!==source_version||workspace.googleCalendarRevision()!==revision)
      throw new HttpError(409,'calendar_changed');
    if(!original.timed||original.end_time==='24:00')throw new HttpError(400,'calendar_invalid');
    const defaults={...original,notes:original.notes??'',format:'unspecified'};
    const patch=Object.fromEntries(Object.entries(fields).filter(([key,value])=>defaults[key]!==value));
    workspace.saveGoogleCalendarEdit(date,id,Object.keys(patch).length ? {...patch,source_version} : {});
    const [entry]=workspace.applyGoogleCalendarEdits([original]);
    return json({source:'google',revision:workspace.googleCalendarRevision(),entry});
  }

  function current(snapshot, kind = 'arrival') {
    const run = kind === 'calendar' ? calendarRun : active;
    return run && (kind==='calendar' ? (run.anchor??run.date) : run.date) === workspace.referenceDate() && run.reset === snapshot.reset_generation &&
      (run.source !== 'google' || run.connectionVersion === google.version()) &&
      (snapshot.clock.date+' '+snapshot.clock.time >= run.date+' '+run.time || kind === 'calendar') ? run : null;
  }

  function runStatus(run, kind) {
    if (!run) return 'waiting';
    if (run.status !== 'ready') return run.status;
    if (run.bookingId && !workspace.snapshot().meetings.some(b=>b.id===run.bookingId && !b.deleted && b.status!=='cancelled')) return 'stale';
    if (kind === 'calendar' && run.editRevision !== workspace.googleCalendarRevision()) return 'stale';
    if (run.planId && workspace.hasCancelledPlan(run.planId)) return 'stale';
    if (run.planId) {
      try { workspace.getPlan(run.planId); }
      catch (error) {
        if (error.message !== 'plan_expired') throw error;
        return 'expired';
      }
    }
    return 'ready';
  }

  function runCards(run, status, kind, snapshot, locale) {
    if (status !== 'ready') return [];
    if (kind==='desk' && run.bookingId) {
      const b=snapshot.meetings.find(b=>b.id===run.bookingId);
      return [{kind,id:b.id,date:b.date,title:b.title,time:b.time,end_time:b.actual_end??b.end_time,
        status:b.status==='reserved'?'confirmed':b.status,booking:{id:b.id,name:b.name}}];
    }
    return run.cards.filter(item => item.kind === kind &&
      (kind!=='meeting' || item.date!==snapshot.clock.date || item.time>=snapshot.clock.time)).map(item => {
      const booking = snapshot.meetings.find(record => record.plan_id === run.planId && record.proposal_id === item.id && !record.deleted && record.status !== 'cancelled');
      const reactions = item.reactions ?? [];
      const feedback = kind === 'desk' ? {reactions,reason:arrivalReactionReason(reactions,locale ?? run.locale ?? 'ja',
        {rememberedTemperature:item.remembered_temperature})} : {};
      const card={...item,...feedback,plan_id:run.planId};
      if (!booking) return card;
      return {...card, status:booking.status==='reserved'?'confirmed':booking.status,
        end_time:booking.actual_end ?? booking.end_time, booking:{id:booking.id,name:booking.name}};
    });
  }

  function view(locale) {
    const snapshot = workspace.snapshot(), date = workspace.referenceDate();
    const time = snapshot.clock.date === date ? snapshot.clock.time : '09:00';
    const seat = current(snapshot), room = current(snapshot,'calendar');
    const arrivalStatus = runStatus(seat,'arrival'), calendarStatus = runStatus(room,'calendar');
    const arrival = seat ? {date:seat.date,time:seat.time,source:seat.source,event_id:seat.eventId,
      decision:seat.decision,reminder:seat.reminder,returning:seat.returning} : undefined;
    return {
      clock:{date,time},google:google.status(),replay:doorLog(workspace,elapsed()),
      ...(google.sample?{sample_schedule:workspace.employeeCalendar().events.filter(e=>e.date===date&&e.status==='active'),sample_revision:snapshot.calendar_revision,swaps:snapshot.room_swaps}:{}),deployment:stored?'cloud':'local',
      status:seat ? arrivalStatus : calendarStatus,arrival,arrival_status:arrivalStatus,calendar_status:calendarStatus,
      error:seat?.error ?? room?.error,arrival_error:seat?.error,calendar_error:room?.error,
      plan_id:(arrivalStatus==='ready' ? seat.planId : null) ?? (calendarStatus==='ready' ? room.planId : null),
      calendar_date:room?.date ?? date, calendar_page:room?.page ?? 0, more_events:room?.moreEvents ?? 0,
      notices:(room?.notices??[]).filter(n=>snapshot.meetings.some(r=>r.id===n.id && r.version===n.version && !r.deleted && r.status==='reserved')),
      cards:[...runCards(seat,arrivalStatus,'desk',snapshot,locale),...runCards(room,calendarStatus,'meeting',snapshot)]
    };
  }

  function assertCurrent(run, snapshot, kind) {
    const latest = workspace.snapshot();
    if (current(latest,kind) !== run || latest.revision !== snapshot.revision)
      throw new HttpError(409,'state_changed');
  }

  function complete(run, proposals, cards) {
    run.planId = proposals.some(item => item.status === 'proposed')
      ? workspace.savePlan({proposals,questions:[],arrival_origin:true}) : null;
    run.cards = cards;
    run.status = 'ready';
  }

  async function analyzeSeat(run, snapshot, locale) {
    const signal = AbortSignal.timeout(15000);
    const events = await calendar(run.date,run.source,signal,false);
    assertCurrent(run,snapshot,'arrival');
    if (run.door) {
      const room=current(snapshot,'calendar');
      if (room?.date===run.date && room.source===run.source && room.status==='ready' &&
          room.scheduleKey!==scheduleKey(events)) {
        room.status='stale';
        workspace.saveCalendarRun(room);
      }
      const context=entryContext(run,events,snapshot.meetings);
      if (context) {
        Object.assign(run,context);
        complete(run,[],[]);
        return;
      }
      run.decision='search';
    }
    const [start,end] = deskSlot(run,events,snapshot.meetings);
    const duration = Math.min(end-start,480);
    if (duration < minDeskMinutes) {
      complete(run,[],[]);
      return;
    }
    const title = locale === 'en' ? 'Individual workspace' : '個人作業席';
    const temperature = workspace.arrivalTemperaturePreference();
    const activity = {
      type:'desk',title,date:run.date,time:clock(start),duration,people:1,window_start:null,window_end:null,
      features:temperature ? applyArrivalReaction([],temperature) : [],participants:[],existing_id:null,unclear:[]
    };
    const result = await allocateDayPlan(validateDayPlan({activities:[activity],questions:[]},run.date),
      snapshot.meetings,run.date,recommend,{notBefore:run});
    assertCurrent(run,snapshot,'arrival');
    const proposal = result.proposals[0];
    if (proposal.status==='no_slot') run.emptyKey=calendarFingerprint([start,end,snapshot.revision]);
    const next = events.find(event => event.blocking && event.time === clock(start+duration));
    complete(run,[proposal],[{...card(proposal,title,next ? {title:next.title,time:next.time} : null),
      reactions:activeArrivalReactions(activity.features),remembered_temperature:Boolean(temperature)}]);
  }

  function fail(run,error) {
    run.status = 'error';
    run.error = error instanceof HttpError ? error.message : error.name === 'TimeoutError' ? 'agent_timeout' : 'arrival_unavailable';
  }

  async function replayArrival(input,entryTime,returning) {
    const changed=await receiveArrival(input,entryTime,{returning});
    if (!changed) return {suggestion_triggered:false,decision:'unchanged'};
    const run=current(workspace.snapshot());
    if (run?.eventId!==input.event_id) throw new HttpError(409,'state_changed');
    const decision=run.status==='error'?'error':run.decision;
    return {suggestion_triggered:decision==='search',decision};
  }

  function receiveArrival(input,entryTime='09:05',door=null) {
    const snapshot = workspace.snapshot(), previous = current(snapshot);
    const prior = active?.eventId===input.event_id?active:runs.get(input.event_id);
    if (prior && prior.reset === snapshot.reset_generation) return false;
    const status=runStatus(previous,'arrival');
    // Rewinding the log must not rewind the office clock or replace the current suggestion.
    if (status==='analyzing' || (status==='ready' && (!door || entryTime<=previous.time))) return false;
    const date = workspace.referenceDate();
    const time = snapshot.clock.date === date && snapshot.clock.time > entryTime ? snapshot.clock.time : entryTime;
    // Wrap up only sessions explicitly started in the simulator. A reservation
    // alone is never evidence of attendance.
    if (door) {
      for (const booking of snapshot.meetings) {
        if (booking.status==='in_progress' && booking.date===date && booking.end_time<=time)
          workspace.transition(booking.id,'finish');
      }
    }
    workspace.recordArrival(date,time);
    const next = workspace.snapshot(), connection = google.status();
    const run = {date,time,locale:input.locale,reset:next.reset_generation,eventId:input.event_id,status:'analyzing',
      source:google.sample?'sample':connection.connected || connection.reauthorize ? 'google' : 'demo',connectionVersion:google.version()};
    if (door || previous?.door) {
      run.door=true;
      run.returning=door?.returning ?? previous.returning;
    }
    active = run;
    runs.set(input.event_id,run);
    if (runs.size > 30) runs.delete(runs.keys().next().value);
    const task = analyzeSeat(run,next,input.locale).catch(error=>fail(run,error)).then(()=>{
      if (current(workspace.snapshot()) === run) workspace.saveArrivalRun(run);
      return true;
    });
    if (stored || door) return task;
    void task;
    return true;
  }

  function overlapsCalendar(seat, events) {
    return events.some(event => event.blocking && event.time < seat.end_time && seat.time < event.end_time);
  }

  function changes(snapshot,date,events) {
    const byId = new Map(events.map(event=>[event.id,event]));
    return snapshot.meetings.flatMap(record=>{
      if (record.date!==date || !record.calendar_event_private || record.deleted || record.status!=='reserved') return [];
      const event=byId.get(record.calendar_event_id);
      if (event && event.time===record.time && event.end_time===record.end_time) return [];
      return [{id:record.id,version:record.version,date,name:record.name,time:record.time,end_time:record.end_time,
        moved:event ? {time:event.time,end_time:event.end_time} : null}];
    });
  }

  async function release(input, signal) {
    const snapshot=workspace.snapshot(), run=current(snapshot,'calendar');
    const matches=n=>n.id===input.id && n.version===input.version;
    const notice=run?.notices?.find(matches);
    if (!notice || !input.confirmed) throw new HttpError(409,'arrival_changed');
    const events=await calendar(run.date,'google',AbortSignal.any([signal,AbortSignal.timeout(15000)]),false);
    assertCurrent(run,snapshot,'calendar');
    const fresh=changes(snapshot,run.date,events).find(matches);
    if (!fresh || JSON.stringify(fresh)!==JSON.stringify(notice)) throw new HttpError(409,'arrival_changed');
    workspace.transition(notice.id,'cancel');
    run.status='stale';
    workspace.saveCalendarRun(run);
  }

  async function checkCalendar({locale,date:requested,page,model}, signal, googleAi, requestModelConfig, force, useDemo) {
    if (!google.sample && !google.status().connected) {
      if (force) throw new HttpError(401,'google_authorization');
      return false;
    }
    const snapshot = workspace.snapshot(), previous = current(snapshot,'calendar');
    if (previous?.status === 'analyzing') return false;
    const anchor = workspace.referenceDate(), date=requested??anchor;
    if (!withinHorizon(date,anchor)) throw new HttpError(400,'date_range');
    const time = snapshot.clock.date === date ? snapshot.clock.time : '09:00';
    const connectionVersion = google.version();
    const includeDescription = !stored || googleAi;
    const events = await calendar(date,'google',AbortSignal.any([signal,AbortSignal.timeout(15000)]),includeDescription);
    assertCurrent(previous,snapshot,'calendar');
    if (google.version() !== connectionVersion || anchor !== workspace.referenceDate()) throw new HttpError(409,'state_changed');

    const seat = current(snapshot);
    let seatChanged=false;
    if (seat && runStatus(seat,'arrival')==='ready') {
      const seatEvents=seat.date===date ? events :
        await calendar(seat.date,'google',AbortSignal.any([signal,AbortSignal.timeout(15000)]),false);
      assertCurrent(previous,snapshot,'calendar');
      assertCurrent(seat,snapshot,'arrival');
      const desk=runCards(seat,'ready','desk',snapshot)[0];
      if (seat.source!=='google' && seat.source!=='sample') {
        if (!desk?.booking) {
          seat.status='stale';
          seatChanged=true;
        }
      } else if (seat.door && seat.decision!=='search') {
        const context=entryContext(seat,seatEvents,snapshot.meetings);
        if (seat.decision!==context?.decision || seat.bookingId!==context?.bookingId) {
          seat.status='stale';
          seatChanged=true;
        } else if (JSON.stringify(seat.reminder)!==JSON.stringify(context?.reminder)) {
          seat.reminder=context.reminder;
          seatChanged=true;
        }
      } else if (desk?.status==='proposed' && overlapsCalendar(desk,seatEvents)) {
        seat.status='stale';
        seatChanged=true;
      } else if (!desk || desk.status==='no_slot') {
        const [start,end]=deskSlot({...seat,time:snapshot.clock.time},seatEvents,snapshot.meetings);
        if (end-start>=minDeskMinutes && seat.emptyKey!==calendarFingerprint([start,end,snapshot.revision])) {
          seat.status='stale';
          seatChanged=true;
        }
      } else {
        const next=seatEvents.find(event=>event.blocking && event.time===desk.end_time);
        const nextEvent=next ? {title:next.title,time:next.time} : null;
        if (JSON.stringify(nextEvent)!==JSON.stringify(desk.next_event)) {
          seat.cards[0].next_event=nextEvent;
          seatChanged=true;
        }
      }
      if (seatChanged) workspace.saveArrivalRun(seat);
    }

    const fingerprint = calendarFingerprint(events), editRevision = workspace.googleCalendarRevision();
    const eligible = relevantEvents(events,{time}).filter(event=>event.people!==1);
    const index=Math.min(page,Math.max(0,Math.ceil(eligible.length/12)-1));
    const notices=changes(snapshot,date,events);
    const analysisScope=JSON.stringify([locale,useDemo?'demo':googleAi?'personal':stored?'rules':'local',model]);
    if (!force && previous?.analysisScope===analysisScope && previous.date===date && previous.page===index &&
        previous.availability===roomAvailability(snapshot,date,previous.planId) && !['expired','stale'].includes(runStatus(previous,'calendar')) &&
        previous.fingerprint === fingerprint && previous.editRevision === editRevision &&
        previous.googleAi === googleAi && previous.eligibleCount===eligible.length) return seatChanged;

    const run = {date,anchor,analysisScope,page:index,availability:roomAvailability(snapshot,date),notices,eligibleCount:eligible.length,time,reset:snapshot.reset_generation,source:google.sample?'sample':'google',connectionVersion,status:'analyzing',
      googleAi,includeDescription,fingerprint,scheduleKey:scheduleKey(events),editRevision};
    calendarRun = run;
    const checkCurrent = () => assertCurrent(run,snapshot,'calendar');
    const pending = eligible.slice(index*12,index*12+12);
    run.moreEvents = eligible.length - index*12 - pending.length;
    // current() already scopes this data to the workspace, reset, connection and JST day.
    const interpretations=new Map(previous?.analysisScope===analysisScope ? previous.interpretations : []);
    run.interpretations=[...interpretations];
    try {
      const interpreted = await analyzeEvents({events,pending,snapshot,date,locale,dataset,checkCurrent,
        signal:AbortSignal.any([signal,AbortSignal.timeout(110000)]),recommend,calendarAgent,
        modelConfig:requestModelConfig,privateGoogle:stored,googleAi,interpretations,force});
      const proposals = [], cards = [];
      for (const event of pending) {
        const proposal = interpreted.get(event.id);
        if (proposal.status === 'note') continue;
        proposals.push(proposal);
        cards.push({...card(proposal,event.title),kind:'meeting',event_id:event.id});
      }
      checkCurrent();
      complete(run,proposals,cards);
      run.interpretations=[...interpretations].slice(-48);
    } catch (error) {
      // A racing state change gets another clean attempt on the next calendar check.
      if (signal.aborted || error.message === 'state_changed') {
        if (calendarRun === run) calendarRun = previous;
        throw error;
      }
      fail(run,error);
    }
    if (current(workspace.snapshot(),'calendar') === run) workspace.saveCalendarRun(run);
    return true;
  }

  async function confirm(input, signal) {
    const snapshot = workspace.snapshot();
    const seat = current(snapshot), room = current(snapshot,'calendar');
    const kind = room?.planId === input.plan_id ? 'calendar' : 'arrival';
    const run = kind === 'calendar' ? room : seat;
    const cardKind = kind === 'calendar' ? 'meeting' : 'desk';
    const offered = run?.cards?.find(item=>item.id===input.proposal_id && item.kind===cardKind);
    if (runStatus(run,kind) !== 'ready' || run.planId !== input.plan_id || !offered)
      throw new HttpError(409,'arrival_changed');
    if (input.swap_id!==offered.downsize?.id) throw new HttpError(400,'confirmation_required');
    const existing = snapshot.meetings.find(record => record.plan_id === input.plan_id && record.proposal_id === input.proposal_id && !record.deleted && record.status !== 'cancelled');
    if (!existing) {
      const events = await calendar(run.date,run.source,AbortSignal.any([signal,AbortSignal.timeout(15000)]),run.includeDescription ?? false);
      assertCurrent(run,snapshot,kind);
      if (kind === 'calendar' ? calendarFingerprint(events) !== run.fingerprint : overlapsCalendar(offered,events))
        throw new HttpError(409,'arrival_changed');
    }
    const today=workspace.referenceDate();
    if (!withinHorizon(run.date,today)) throw new HttpError(409,'arrival_changed');
    const result=await workspace.confirm(input,recommend,today,{
      arrivalVerified:true,todayOnly:kind!=='calendar',
      verifySwap:()=>{if(current(workspace.snapshot(),'calendar')!==run)throw new HttpError(409,'arrival_changed');}
    });
    if (offered.downsize && !result.reused) {
      // The same booking now belongs to this plan. Keep its confirmed card
      // without re-running the model on the next unchanged poll.
      run.availability=roomAvailability(workspace.snapshot(),run.date,run.planId);
      workspace.saveCalendarRun(run);
    }
    return result;
  }

  async function react(input, signal) {
    const snapshot = workspace.snapshot(), run = current(snapshot);
    const state = view(input.locale);
    const selected = state.cards.find(item => item.id === input.proposal_id && item.plan_id === input.plan_id);
    if (!selected) throw new HttpError(409,'arrival_changed');
    if (selected.kind !== 'desk' || selected.status !== 'proposed') throw new HttpError(409,'arrival_reaction_unavailable');
    const plan = workspace.getPlan(input.plan_id);
    const previous = plan.proposals.find(item => item.id === selected.id);
    if (!plan.arrival_origin || previous?.status !== 'proposed' || previous.request?.kind !== 'desk')
      throw new HttpError(409,'arrival_changed');

    const {time,duration} = previous.request;
    const temperatureReaction = isTemperatureReaction(input.reaction);
    // Selecting the active temperature reaction again clears the saved preference.
    const clear = temperatureReaction && selected.reactions.includes(input.reaction);
    const temperature = temperatureReaction ? (clear ? null : input.reaction) : workspace.arrivalTemperaturePreference();
    const ranking=input.ranking??selected.ranking;
    const features = input.ranking ? previous.activity.features :
      clear ? clearArrivalTemperature(previous.activity.features) : applyArrivalReaction(previous.activity.features,input.reaction);
    const activity = {...previous.activity,time,duration,features};
    const exclude = input.reaction === 'other' ? input.space_id ?? previous.candidates[0].id : null;
    if (exclude && !selected.candidates.some(item=>item.id===exclude)) throw new HttpError(409,'arrival_changed');
    const rejected = new Set(previous.rejected??[]);
    if (exclude) rejected.add(exclude);
    const recommendAlternative = async (...args) => {
      const result = await recommend(...args);
      const available=result.candidates.filter(item=>!rejected.has(item.id));
      return {...result,candidates:ranking ? rankArrivalSeats(available,features,ranking,snapshot.meetings) : available};
    };
    const result = await allocateDayPlan({activities:[activity],questions:[]},snapshot.meetings,run.date,
      recommendAlternative,{notBefore:snapshot.clock});
    signal.throwIfAborted();
    if (current(workspace.snapshot()) !== run || runStatus(run,'arrival') !== 'ready' ||
        workspace.currentRevision() !== snapshot.revision)
      throw new HttpError(409,'arrival_changed');
    const proposal = result.proposals[0];
    if (proposal.status !== 'proposed') return {...state,status:'no_match'};

    const reactions = activeArrivalReactions(features);
    if (exclude) reactions.push('other');
    proposal.rejected=[...rejected];
    const replacement = {...card(proposal,selected.title,selected.next_event),reactions,ranking,
      remembered_temperature:!temperatureReaction && selected.remembered_temperature===true};
    workspace.replaceArrivalProposal(input.plan_id,selected.id,proposal,temperature);
    run.cards = run.cards.map(item => item.id === selected.id ? replacement : item);
    workspace.saveArrivalRun(run);
    return view(input.locale);
  }

  async function handler(request) {
    const url = new URL(request.url);
    if (isArrivalReplayPath(url.pathname)) {
      const action=url.pathname.slice(arrivalReplayPath.length);
      if (!action && request.method==='GET') {
        const replay=doorLog(workspace,elapsed());
        return json({clock:{date:workspace.referenceDate(),time:replay.time},replay});
      }
      if (request.method!=='POST' || !['/play','/pause','/reset','/tick'].includes(action))
        throw new HttpError(404,'invalid_action');
      const schema=action==='/tick'||action==='/pause'?localeInput.extend({play_id:z.string().uuid()}):localeInput;
      const input=schema.safeParse(await readJson(request,500));
      if (!input.success) throw new HttpError(400,'arrival_invalid');
      await controlDoorLog(workspace,action,input.data,{now:elapsed,loadLog,arrive:replayArrival});
      return json(view(input.data.locale));
    }
    if (url.pathname === prefix && request.method === 'GET') {
      const locale = url.searchParams.get('locale');
      return json(view(locale === 'ja' || locale === 'en' ? locale : undefined));
    }
    if (url.pathname === prefix+'/booking-titles' && request.method === 'GET') return bookingTitles(request,url);
    if (url.pathname === prefix+'/next-calendar' && request.method === 'GET') return nextSchedule(request);
    if (url.pathname === prefix+'/calendar')return editCalendar(request,url);
    if (request.method !== 'POST') throw new HttpError(405,'method');
    const useDemo = request.headers.get('x-intentspace-key-source') === 'demo';
    const googleAi = useDemo || request.headers.has('authorization');
    const configFor = model => googleAi
      ? () => ({key:readApiKey(request),model:useDemo ? DEMO_AI_MODEL : model ?? DEFAULT_MODEL})
      : modelConfig;
    if (url.pathname === prefix+'/arrival') {
      const input = arrivalInput.safeParse(await readJson(request,1800));
      if (!input.success) throw new HttpError(400,'arrival_invalid');
      const changed = await receiveArrival(input.data);
      return json(view(input.data.locale),changed ? 202 : 200);
    }
    if ([prefix+'/check-calendar',prefix+'/refresh'].includes(url.pathname)) {
      const input = calendarInput.safeParse(await readJson(request,500));
      if (!input.success) throw new HttpError(400,'arrival_invalid');
      const changed = await checkCalendar(input.data,request.signal,googleAi,configFor(input.data.model),url.pathname===prefix+'/refresh',useDemo);
      return json(view(input.data.locale),changed ? 202 : 200);
    }
    if (url.pathname === prefix+'/release') {
      const input=z.object({id:z.string().uuid(),version:z.number().int(),confirmed:z.literal(true)}).strict().safeParse(await readJson(request,500));
      if (!input.success) throw new HttpError(400,'confirmation_required');
      await release(input.data,request.signal);
      return json(view());
    }
    if (url.pathname === prefix+'/confirm') {
      const input = confirmInput.safeParse(await readJson(request,1800));
      if (!input.success) throw new HttpError(400,'confirmation_required');
      return json(await confirm(input.data,request.signal));
    }
    if (url.pathname === prefix+'/react') {
      const input = reactionInput.safeParse(await readJson(request,1800));
      if (!input.success) throw new HttpError(400,'arrival_reaction_invalid');
      return json(await react(input.data,request.signal));
    }
    if (url.pathname === prefix+'/google/connect') {
      const input=localeInput.safeParse(await readJson(request,500));
      if(!input.success)throw new HttpError(400,'google_config');
      const {url:target,cookie} = google.connect(url.origin,input.data.locale);
      const response = json({url:target});
      response.headers.set('Set-Cookie',cookie);
      return response;
    }
    if (url.pathname === prefix+'/google/disconnect') {
      google.disconnect();
      workspace.clearGoogleEdits();
      if (active?.source === 'google') {active=null;workspace.saveArrivalRun(null);}
      calendarRun=null;
      workspace.saveCalendarRun(null);
      return json(view());
    }
    throw new HttpError(404,'invalid_action');
  }
  return handler;
}
