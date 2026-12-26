import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {visitorRequest} from './visitor.js';
import {cloudOfficeRequest} from './cloud-api.js';

function guest(day='2026-12-27'){
  let saved,round;
  const storage={load:()=>saved,commit:(version,state)=>{
    if((saved?.version??0)!==version)return false;
    saved={version:version+1,state:structuredClone(state)};
    return true;
  }};
  return async(path,body,expected=round,headers={})=>{
    const req=new Request('https://example.org/api/office/'+path,{method:body?'POST':'GET',
      headers:{...headers,'X-Visitor-Round':expected??'','Content-Type':'application/json'},body:JSON.stringify(body)});
    const response=await visitorRequest(req,storage,typeof day==='function'?day:()=>new Date(day+'T00:00:00Z'));
    assert.ok(response.ok);
    round=response.headers.get('X-Visitor-Round');
    assert.ok(round);
    return response.json();
  };
}
const resetBody=({instance_id,revision})=>({instance_id,revision,confirmed:true});
const confirm=card=>({plan_id:card.plan_id,proposal_id:card.id,space_id:card.candidates[0].id,confirmed:true,swap_id:card.downsize?.id});
const arrive=()=>({employee_id:'A',direction:'enter',locale:'ja',event_id:randomUUID()});

for(const day of ['2026-12-27','2026-12-28'])test('Visitor can repeat the seat and room journey on '+day,async()=>{
  const api=guest(day);
  for(let i=0;i<2;i++){
    const initial=await api('workspace');
    assert.equal(initial.today,day);
    assert.equal(initial.clock.time,'09:00');
    assert.equal(initial.reservations.length,40);
    assert.equal(initial.meetings.length,0);
    assert.equal(initial.google_calendar_connected,false);
    assert.equal(initial.room_swaps.count,0);
    const events=(await api('calendar')).events;
    assert.equal(events.length,3);
    assert.equal(events.filter(e=>e.date===day).length,2);
    assert.equal(events.filter(e=>e.date>day).length,1);
    const start=await api('proactive/check-calendar',{locale:'ja'});
    assert.deepEqual(start.cards.map(c=>c.people),[4,8]);
    assert.equal(start.google.connected,false);
    const arrival=await api('proactive/arrival',arrive());
    await api('proactive/confirm',confirm(arrival.cards.find(c=>c.kind==='desk')));
    const room=arrival.cards.find(c=>c.time==='13:00');
    assert.equal(room.candidates[0].name,'B');
    await api('proactive/confirm',confirm(room));
    const e=events.find(e=>e.id===room.event_id);
    const {date,time,end_time,notes}=e;
    await api('calendar',{action:'update',operation_id:randomUUID(),event_id:e.id,
      confirmed:true,expected_revision:arrival.sample_revision,event:{title:'[3人] 新しい企画会議',date,time,end_time,notes,people:3}});
    const after=await api('proactive/check-calendar',{locale:'ja'});
    const change=after.cards.find(c=>c.time==='13:00');
    assert.ok(change.downsize);
    assert.equal(change.candidates[0].name,'D');
    await api('proactive/confirm',confirm(change));
    const state=await api('workspace');
    const swapped=state.meetings.find(m=>m.calendar_event_id===e.id);
    assert.deepEqual((await api('proactive/booking-titles?date='+day)).titles,{[swapped.id]:'[3人] 新しい企画会議'});
    assert.equal(state.room_swaps.minutes,60);
    assert.equal(state.room_swaps.count,1);
    await assert.rejects(api('workspace/demo/reset',resetBody(initial)),{status:409});
    await api('workspace/demo/reset',resetBody(state));
    assert.notEqual((await api('workspace')).instance_id,initial.instance_id);
    await assert.rejects(api('proactive/arrival',arrive(),initial.instance_id),{status:409});
  }
});
test('Reset restores decisions, history and door playback without affecting another visitor',async()=>{
  const api=guest(),other=guest();
  const w=await api('workspace');
  await other('workspace');
  await other('proactive/arrival',arrive());
  await assert.rejects(api('workspace/demo/reset',{...resetBody(w),confirmed:false}),{status:400});
  const insights=await api('insights');
  assert.ok(insights.open_count);
  await api('insights/decision',{finding_id:insights.findings[0].finding_id,decision:'adopted'});
  assert.equal((await api('insights/import-batch',{})).batch_imported,true);
  const playing=await api('arrival-replay/play',{locale:'ja'});
  assert.ok(playing.replay.playing);
  await api('workspace/demo/reset',resetBody(await api('workspace')));
  const replay=await api('arrival-replay');
  assert.equal(replay.replay.playing,false);
  assert.equal(replay.clock.time,'09:00:00');
  const next=await api('insights');
  assert.equal(next.batch_imported,false);
  assert.equal(next.open_count,insights.open_count);
  assert.equal(next.findings[0].status,'open');
  assert.equal((await other('proactive')).arrival_status,'ready');
});
test('Visitor reports are synthetic and structured actions work without a model',async()=>{
  const api=guest();
  await api('workspace');
  for(const path of ['comfort','replay','equipment/status'])assert.equal((await api(path)).source,'synthetic');
  const comfort=await api('comfort');
  assert.deepEqual(comfort.items.map(x=>[x.location,x.hot_reports,x.cold_reports,x.sample_comments.length]),
    [['会議室B',0,2,2],['会議室D',2,0,2],['会議室E',1,1,2]]);
  assert.match(comfort.items[0].sample_comments[1].comment,/HDMI/);
  for(const path of ['proactive/google/connect','proactive/google/disconnect','workspace/reset'])await assert.rejects(api(path,{}),{status:404});
  for(const kind of ['desk','meeting']){
    const result=await api('day-plan',{mode:'preset',kind,duration:30,people:3});
    assert.equal(result.parser,'preset');
    assert.equal(result.proposals[0].activity.type,kind);
    assert.ok(result.proposals[0].candidates.length);
  }
  await assert.rejects(api('day-plan',{mode:'preset',kind:'meeting',people:200,duration:30}),{status:400});
});
test('Same-browser visitor and regular workspaces use independent cookies and namespaces',async()=>{
  const names=[];
  const env={OFFICE_WORKSPACES:{getByName(name){names.push(name);return {fetch:()=>new Response('{}')};}}};
  const get=(headers)=>cloudOfficeRequest(new Request('https://example.org/api/office/workspace',{headers}),env);
  const personal=(await get({})).headers.get('Set-Cookie').split(';')[0];
  const mode={'X-IntentSpace-Mode':'visitor'};
  const visitor=(await get({...mode,cookie:personal})).headers.get('Set-Cookie').split(';')[0];
  const cookie=personal+'; '+visitor;
  await get({cookie});await get({...mode,cookie});
  assert.notEqual(names[0],names[1]);assert.match(names[1],/^visitor:/);
  assert.deepEqual(names.slice(0,2),names.slice(2));
});

test('Visitor day follows JST midnight, retaining same-day progress and rejecting stale writes',async()=>{
  let instant='2026-12-27T14:58:00Z';
  const api=guest(()=>new Date(instant));
  const initial=await api('workspace');
  assert.equal(initial.today,'2026-12-27');
  const a=await api('proactive/arrival',arrive());
  await api('proactive/confirm',confirm(a.cards.find(c=>c.kind==='desk')));
  await api('insights/import-batch',{});
  await api('arrival-replay/play',{locale:'ja'});
  instant='2026-12-27T14:59:59Z';
  const before=await api('workspace');
  assert.equal(before.instance_id,initial.instance_id);
  assert.equal(before.meetings.length,1);
  instant='2026-12-27T15:00:00Z';
  await assert.rejects(api('proactive/arrival',arrive()),{status:409});
  const home=await api('proactive');
  assert.equal(home.clock.date,'2026-12-28');
  assert.equal(home.clock.time,'09:00');
  const after=await api('workspace');
  assert.notEqual(after.instance_id,before.instance_id);
  assert.equal(after.meetings.length,0);
  assert.equal(after.reservations.length,40);
  assert.equal((await api('insights')).batch_imported,false);
  assert.equal((await api('arrival-replay')).replay.playing,false);
  assert.deepEqual((await api('calendar')).events.map(e=>e.date),['2026-12-28','2026-12-28','2026-12-29']);
  assert.deepEqual((await api('proactive/check-calendar',{locale:'ja'})).cards.map(c=>c.time),['10:30','13:00']);
  await assert.rejects(api('workspace/demo/reset',resetBody(before),before.instance_id),{status:409});
  assert.equal((await api('workspace')).instance_id,after.instance_id);
});

test('Home cards follow actual start and finish, including an early finish',async()=>{
  const api=guest();
  await api('workspace');
  const a=await api('proactive/arrival',arrive());
  const card=a.cards.find(c=>c.kind==='desk');
  const {booking}=await api('proactive/confirm',confirm(card));
  const read=async()=>(await api('proactive')).cards.find(c=>c.kind==='desk');
  assert.equal((await read()).status,'confirmed');
  await api('transition',{meeting_id:booking.id,action:'start'});
  assert.equal((await read()).status,'in_progress');
  await api('transition',{meeting_id:booking.id,action:'finish',end_time:'09:25'});
  const finished=await read();
  assert.equal(finished.status,'completed');
  assert.equal(finished.end_time,'09:25');
  assert.equal(finished.booking.name,booking.name);
  assert.equal((await api('workspace')).current_meetings.length,0);
});

test('Door replay uses visitor calendar, manual arrival, bookings and reset in one round',async()=>{
  let instant=Date.parse('2026-12-27T00:00:00Z');
  const api=guest(()=>new Date(instant));
  await api('workspace');
  const rooms=await api('proactive/check-calendar',{locale:'ja'});
  const first=await api('arrival-replay/play',{locale:'ja'});
  instant+=1000;
  const result=await api('arrival-replay/tick',{play_id:first.replay.play_id});
  const desk=result.cards.find(c=>c.kind==='desk');
  assert.equal(desk.time,'09:07');
  assert.equal(desk.end_time,'10:30');
  assert.equal(result.arrival.source,'sample');
  assert.equal(result.cards.length,rooms.cards.length+1);
  assert.equal((await api('proactive/arrival',arrive())).plan_id,desk.plan_id);
  await api('proactive/confirm',confirm(desk));
  await api('proactive/confirm',confirm(result.cards.find(c=>c.time==='13:00')));
  const current=await api('workspace');
  assert.equal(current.meetings.length,2);
  assert.equal(current.reservations.length,42);
  await api('arrival-replay/reset',{});
  const replay=await api('arrival-replay/play',{});
  instant+=1500;
  const kept=await api('arrival-replay/tick',{play_id:replay.replay.play_id});
  assert.equal(kept.replay.entries[0].suggestion_triggered,false);
  assert.equal(kept.cards.filter(c=>c.status==='confirmed').length,2);
  await api('workspace/demo/reset',resetBody(current));
  const fresh=await api('proactive');
  assert.equal(fresh.replay.entries.length,0);
  assert.equal(fresh.arrival_status,'waiting');
  assert.equal((await api('workspace')).reservations.length,40);
});

function doorScenario() {
  let instant=Date.parse('2026-12-27T00:00:00Z');
  const api=guest(()=>new Date(instant));
  const enter=async()=>{
    const play=await api('arrival-replay/play',{locale:'ja'});
    instant+=5000;
    return api('arrival-replay/tick',{play_id:play.replay.play_id});
  };
  const shift=async(index,time,end_time)=>{
    const {events,revision}=await api('calendar');
    const {id,title,date,people,notes}=events[index];
    await api('calendar',{action:'update',operation_id:randomUUID(),event_id:id,confirmed:true,
      expected_revision:revision,event:{title,date,time,end_time,notes,people}});
  };
  return {api,enter,shift};
}

for(const usage of ['unconfirmed','reserved','in_progress']) test('Visitor return at 11:28 with a '+usage+' morning desk',async()=>{
  const {api,enter}=doorScenario();
  await api('workspace');
  await api('proactive/check-calendar',{locale:'ja'});
  const first=await enter(),desk=first.cards[0];
  assert.equal(first.replay.next_time,'11:28');
  if(usage!=='unconfirmed'){
    const {booking}=await api('proactive/confirm',confirm(desk));
    if(usage==='in_progress') await api('transition',{action:'start',meeting_id:booking.id});
  }
  const next=await enter();
  assert.equal(next.arrival.returning,true);
  assert.equal(next.arrival.decision,'search');
  assert.deepEqual(next.cards.map(c=>[c.kind,c.time,c.end_time]),[['desk','11:28','13:00'],['meeting','13:00','14:00']]);
  assert.equal(next.cards[0].next_event.time,'13:00');
  assert.equal((await api('proactive/check-calendar',{})).arrival_status,'ready');
  const w=await api('workspace');
  assert.equal(w.meetings.length,usage==='unconfirmed'?0:1);
  if(usage==='reserved')assert.equal(w.meetings[0].actual_end,null);
  if(usage==='in_progress')assert.equal(w.meetings[0].actual_end,'10:30');
  await assert.rejects(api('proactive/confirm',confirm(desk)),{status:409});
  const {booking}=await api('proactive/confirm',confirm(next.cards[0]));
  assert.equal(booking.time,'11:28');
  await api('transition',{action:'start',meeting_id:booking.id});
  const live=await api('workspace');
  assert.equal(live.meetings.length,w.meetings.length+1);
  await api('workspace/demo/reset',resetBody(live));
  assert.equal((await api('proactive')).arrival_status,'waiting');
});

test('Visitor return keeps a valid desk and shows the booked room for an imminent meeting',async()=>{
  const {api,enter,shift}=doorScenario();
  await api('workspace');
  await shift(0,'11:36','12:00');
  await api('proactive/check-calendar',{});
  const first=await enter();
  const desk=await api('proactive/confirm',confirm(first.cards[0]));
  const room=await api('proactive/confirm',confirm(first.cards[1]));
  const next=await enter();
  assert.equal(next.arrival.decision,'keep');
  assert.equal(next.arrival.reminder.room,room.booking.name);
  assert.equal(next.cards[0].booking.id,desk.booking.id);
  assert.equal(next.replay.entries[1].suggestion_triggered,false);
  assert.equal((await api('proactive/check-calendar',{})).arrival_status,'ready');
  assert.equal((await api('workspace')).meetings.length,2);
  await api('transition',{action:'cancel',meeting_id:desk.booking.id});
  assert.equal((await api('proactive')).arrival_status,'stale');
});

for (const [time,expected] of [['11:20','meeting'],['11:42','meeting'],['11:43','search'],['12:30','search']]) {
  test('Visitor re-reads a changed calendar on return, meeting at '+time,async()=>{
    const {api,enter,shift}=doorScenario();
    await api('workspace');
    await enter();
    await shift(1,time,'14:00');
    const next=await enter();
    assert.equal(next.arrival.decision,expected);
    const check=await api('proactive/check-calendar',{});
    assert.equal(check.arrival_status,'ready');
    if (expected==='meeting'){
      assert.equal(next.arrival.reminder.time,time);
      assert.equal(next.arrival.reminder.ongoing,time==='11:20');
      assert.equal(check.cards.some(c=>c.kind==='desk'),false);
      await shift(1,'13:00','14:00');
      assert.equal((await api('proactive/check-calendar',{})).arrival_status,'stale');
      assert.equal((await api('proactive/arrival',arrive())).cards[0].end_time,'13:00');
    }else assert.equal(next.cards[0].end_time,time);
  });
}

test('A moved meeting never directs a returning employee to a stale room',async()=>{
  const {api,enter,shift}=doorScenario();
  await api('workspace');
  await shift(0,'11:35','12:00');
  const rooms=await api('proactive/check-calendar',{});
  await api('proactive/confirm',confirm(rooms.cards[0]));
  await enter();
  await shift(0,'11:38','12:05');
  const next=await enter();
  assert.equal(next.calendar_status,'stale');
  assert.equal(next.cards.some(c=>c.time==='11:35'),false);
  assert.equal(next.arrival.reminder.time,'11:38');
  assert.equal(next.arrival.reminder.room,undefined);
  assert.equal((await api('workspace')).meetings.length,1);
  const check=await api('proactive/check-calendar',{});
  assert.equal(check.notices[0].moved.time,'11:38');
});

test('Manual proposals resume only with their workspace and pointer, before booking or expiry',async()=>{
  let clock=Date.parse('2026-12-27T00:00:00Z');
  const api=guest(()=>new Date(clock));
  await api('workspace');
  const draft=()=>api('day-plan',{mode:'preset',kind:'meeting',duration:30,people:3});
  const resume=(id,client=api)=>client('workspace',undefined,undefined,{'X-Office-Plan':id});
  const p=await draft();
  assert.equal((await api('workspace')).resume,undefined);
  assert.equal((await resume(p.plan_id,guest())).resume,undefined);
  const restored=(await resume(p.plan_id)).resume;
  assert.equal(restored.proposals[0].id,p.proposals[0].id);
  assert.equal(restored.proposals[0].trace,undefined);
  await api('confirm',confirm({...restored.proposals[0],plan_id:p.plan_id}));
  assert.equal((await resume(p.plan_id)).resume,undefined);
  const next=await draft();
  clock+=30*60*1000;
  assert.equal((await resume(next.plan_id)).resume,undefined);
});
