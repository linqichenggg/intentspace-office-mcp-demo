// Isolated, cookie-scoped visitor sessions. No Google credentials or enterprise files.
import {randomUUID} from 'node:crypto';
import {createMeetingState, historicalDemoReservations, HISTORICAL_DEMO_ANCHOR, jstDate} from './meeting-state.js';
import {officeRooms, handleStoredOfficeRequest} from './office-service.js';
import {createArrivalReplay, createRealReplay, isArrivalReplayPath} from './real-replay.js';
import {createEquipmentFeedback} from './equipment-feedback.js';
import {summarizeEnterpriseComfort} from './seat-comfort.js';
import {HttpError, json, readJson, assertSameOrigin} from './http-utils.js';

export const isVisitor = request => request.headers.get('X-IntentSpace-Mode')==='visitor';
const isoDay=(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);

function initialState(now) {
  const workspace=createMeetingState({rooms:officeRooms,now});
  workspace.initializeDemoHistory();
  const date=workspace.referenceDate();
  const events=[
    {date,title:'設計レビュー / Design review',time:'10:30',end_time:'11:00',people:4,notes:'対面。モニター必須。'},
    {date,title:'企画会議 / Planning meeting',time:'13:00',end_time:'14:00',people:8,notes:'対面。モニター必須。'},
    {date:isoDay(date,1),title:'チーム定例 / Team sync',time:'11:00',end_time:'11:30',people:5,notes:'対面。モニター必須。'}
  ];
  for(const [index,event] of events.entries()) workspace.changeCalendar({
    action:'create',operation_id:randomUUID(),confirmed:true,expected_revision:index,event
  });
  workspace.refreshInsights();
  return workspace.exportState();
}

// Reuse the actual calendar recommendation, conflict and swap code with a simulated source.
function visitorCalendar(workspace){
  const readDays=async(start,end)=>workspace.employeeCalendar().events
    .filter(e=>e.status==='active' && e.date>=start && e.date<=end)
    .map(e=>({...e,sample:true,timed:true,blocking:true,kind:'default',format:'in_person',room:false,video:false,location:'オフィス'}))
    .sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  return {sample:true,version:()=>1,readDays,readDay:date=>readDays(date,date),
    status:()=>({connected:false,configured:false,reauthorize:false,sample:true})};
}

function visitorReports(){
  const spaceRows=['B','D','E'].map(id=>({organization_id:'demo',space_id:id,space_name:'会議室'+id}));
  const samples=[
    ['B',4,'モニターの接続が何度か切れました。'],['D',8,'静かで打ち合わせやすいです。'],
    ['E',5,'奥の席から画面が見えにくいです。'],['B',3,'HDMI ケーブルが緩んでいました。'],
    ['D',6,'ホワイトボードのペンがかすれます。'],['E',7,'午前中は少し寒く感じました。']
  ];
  const satisfactionRows=samples.map(([space_id,score,comment],i)=>({space_id,score,comment,
    satisfaction_id:'demo-'+i,organization_id:'demo',satisfaction_setting_id:'demo',
    answered_date_jst:'2026-10-'+[16,19,19,20,21,22][i]}));
  const airconRows=satisfactionRows.map((r,i)=>({'場所':'会議室'+r.space_id,'投稿時間':r.answered_date_jst+' 10:00','状態':i%2?'ちょっと寒い':'ちょっと暑い'}));
  const comfortSummary={...summarizeEnterpriseComfort({airconRows,spaceRows,satisfactionRows}),source:'synthetic'};
  const equipmentData=createEquipmentFeedback({spaceRows,satisfactionRows,sources:{simulation:true}});
  equipmentData.source='synthetic';
  for(const row of equipmentData.records)row.source.file='demo-feedback';
  const rooms=new Map(officeRooms.map(r=>[r.id,r]));
  const rows=historicalDemoReservations(HISTORICAL_DEMO_ANCHOR,officeRooms)
    .filter(r=>r.request.kind==='meeting' && r.status==='completed')
    .map(r=>({space_name:'会議室'+r.name,total_people_count:r.people,capacity:rooms.get(r.space_id).capacity,
      is_used:true,base_condition_start_time_jst:r.date+' '+r.time,base_condition_end_time_jst:r.date+' '+r.end_time}));
  const replay=createRealReplay(rows);
  const replayData={day:replay.day,summary:()=>({...replay.summary(),source:'synthetic',local_only:false,
    limitations:['Simulated meetings only. Headcounts are planned. Equipment not checked for alternatives.']})};
  return {comfortSummary,equipmentData,replayData};
}
let reports;
const beforePlay={date:'2026-04-08',gateName:'デモ入口 / Demo entrance',times:['09:07:18.150','11:28:31.200']};

// One optimistic transaction covers both the office and door replay. A reset
// changes the instance ID, invalidating old tabs and in-flight confirmations.
export async function visitorRequest(request,storage,now=()=>new Date()) {
  assertSameOrigin(request);
  const path=new URL(request.url).pathname;
  const get=request.method==='GET';
  const saved=storage.load();
  if(!saved && !get)throw new HttpError(409,'state_changed');
  const version=saved?.version??0;
  // A simulated clock can advance independently of the real day. Old saves
  // predate visitor_day, so use their saved clock date during migration.
  const today=jstDate(now());
  const savedDay=saved?.state.visitor_day ?? saved?.state.clock.date;
  const newDay=Boolean(saved && savedDay<today);
  if(newDay && !get)throw new HttpError(409,'state_changed');
  let state=!saved || newDay ? initialState(now) : saved.state;
  const round=state.instance_id;
  if(!get && request.headers.get('X-Visitor-Round')!==round)throw new HttpError(409,'state_changed');
  let changed=!saved || newDay;
  let response;
  if(path==='/api/office/workspace/demo/reset' && request.method==='POST'){
    const body=await readJson(request,1000);
    if(body?.confirmed!==true)throw new HttpError(400,'confirmation_required');
    if(body.instance_id!==round || body.revision!==state.revision)throw new HttpError(409,'state_changed');
    state=initialState(now);
    changed=true;
    response=json({reset:true});
  }else if(isArrivalReplayPath(path)){
    const replay=createArrivalReplay(beforePlay,{source:'synthetic',storage:{
      load:()=>state.replay,commit:(_,v)=>{state={...state,replay:v};changed=true;return true;}
    }});
    response=await replay(request);
  }else{
    if(path.includes('/google/')||path.endsWith('/proactive/calendar')||path.endsWith('/workspace/reset'))
      throw new HttpError(404,'invalid_action');
    reports??=visitorReports();
    response=await handleStoredOfficeRequest(request,{
      load:()=>({version,state}),
      commit:(_,next)=>{state={...next,replay:state.replay};changed=true;return true;}
    },{now,storedProactive:true,visitorCalendar,...reports});
  }
  if(response.ok && (changed?!storage.commit(version,{...state,visitor_day:today}):(storage.load()?.version??0)!==version))throw new HttpError(409,'state_changed');
  response.headers.set('X-Visitor-Round',state.instance_id);
  return response;
}
