// Scheduled Web Push dispatcher. Authenticates as a dedicated restricted Firebase UID.
// No Admin SDK, service-account key, user-email collection, or private text in notifications.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const keyOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
const timeOK=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const dateOK=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex').slice(0,32);
export function validEndpoint(value){
 try{
  if(typeof value!=='string'||value.length>1200)return false;
  const u=new URL(value);
  return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&u.pathname!=='/'&&/^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(u.hostname);
 }catch{return false;}
}
const dayOf=ms=>new Date(ms+9*3600000).toISOString().slice(0,10);
const addDay=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const atJST=(day,time)=>Date.parse(day+'T'+time+':00+09:00');
const defaultSettings={notificationsEnabled:false,notificationTime:'18:00',deadlinePrevious:true,deadlineToday:true,testTomorrow:true,studyToday:true,annual:true,deadlineTodayTime:'07:00',testTime:'20:00',studyTime:'17:00',studyLead:30};
export function currentMembership(m,p){
 return m?.active===true&&(m.year===p.year||(m.year===undefined&&p.year===2026))&&m.gradeId===p.gradeId&&Object.hasOwn(p.classes||{},m.classId);
}
export function currentRecords(collection){
 const out=[];
 for(const [id,r] of Object.entries(collection||{})){
  const v=r?.versions?.[r.head?.id],data=r?.payloads?.[v?.contentId];
  if(v?.state==='active'&&v.rev===r.head?.rev&&data&&typeof data==='object')out.push({...data,id});
 }
 return out;
}
function dailyDue(now,day,time){
 if(!timeOK(time))return false;
 const t=atJST(day,time);return now>=t&&now-t<90*60000;
}
export function notificationCandidates({now=Date.now(),platform,member,settings,shared=[],personal=[],exams=[],plans=[],progress={}}){
 const n={...defaultSettings,...settings};
 if(n.notificationsEnabled!==true||member?.active!==true)return [];
 const day=dayOf(now),tomorrow=addDay(day,1),result=[];
 const daily=(kind,count,title,body)=>{if(count>0)result.push({kind,day,keys:[kind],title,body});};
 // Annual notice is independent of re-enrollment, and only for 14 days after promotion.
 if(n.annual!==false&&platform.year>2026&&Number.isFinite(platform.updatedAt)&&now>=platform.updatedAt&&now-platform.updatedAt<14*86400000)
  result.push({kind:'annual',year:platform.year,title:'WaseCal131：年度更新',body:'新年度になりました。アプリを開いて所属クラスを確認してください。'});
 if(!currentMembership(member,platform))return result;
 const tasks=[...shared,...personal].filter(e=>e.tag==='task'&&progress[e.id]?.status!=='submitted');
 if(n.deadlinePrevious!==false&&dailyDue(now,day,n.notificationTime)){
  const count=tasks.filter(e=>e.date===tomorrow).length;daily('previous',count,'WaseCal131：明日の締切','明日が締切の未提出課題が'+count+'件あります。');
 }
 if(n.deadlineToday!==false&&dailyDue(now,day,n.deadlineTodayTime)){
  const count=tasks.filter(e=>e.date===day).length;daily('today',count,'WaseCal131：今日の締切','今日が締切の未提出課題が'+count+'件あります。');
 }
 if(n.testTomorrow!==false&&dailyDue(now,day,n.testTime)){
  const c=[...shared,...personal].filter(e=>e.tag==='test'&&e.date===tomorrow).length+exams.filter(e=>e.start<=tomorrow&&tomorrow<=e.end).length;
  daily('test',c,'WaseCal131：明日の試験','明日のテスト・試験予定を確認してください。');
 }
 if(n.studyToday!==false){
  const rows=plans.flatMap(w=>Object.entries(w.rows||{}).map(([id,r])=>({...r,id,group:w.id}))).filter(r=>r.done!==true);
  if(dailyDue(now,day,n.studyTime)){
   const count=rows.filter(r=>r.date===day&&!timeOK(r.startTime)).length;
   daily('study',count,'WaseCal131：勉強計画','今日の時刻未指定の未完了計画が'+count+'件あります。');
  }
  const lead=[15,30,60].includes(n.studyLead)?n.studyLead:30;
  for(const r of rows.filter(r=>dateOK(r.date)&&timeOK(r.startTime))){
   const start=atJST(r.date,r.startTime);
   if(now>=start-lead*60000&&now<start){
    result.push({kind:'studyStart',day:r.date,keys:['study-'+hash(r.group+'/'+r.id)],title:'WaseCal131：勉強計画',body:'もうすぐ開始予定の勉強計画があります。アプリで確認してください。'});
   }
  }
 }
 return result;
}
function validateDatabaseURL(s){
 const u=new URL(s);if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||u.pathname!=='/'||!/^([a-z0-9-]+\.firebaseio\.com|[a-z0-9-]+\.[a-z0-9-]+\.firebasedatabase\.app)$/.test(u.hostname))throw Error('databaseURLの設定を確認してください。');
 return u;
}
async function fetchJSON(url,options={}){
 const res=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!res.ok)throw Error('Firebase HTTP '+res.status);
 return res.json();
}
async function createClient(env){
 const database=validateDatabaseURL(env.FIREBASE_DATABASE_URL);
 if(!env.FIREBASE_API_KEY||!env.NOTIFY_EMAIL||!env.NOTIFY_PASSWORD||!keyOK(env.NOTIFY_UID))throw Error('Firebase配信アカウント設定が不足しています。');
 const authUrl=new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword');authUrl.searchParams.set('key',env.FIREBASE_API_KEY);
 const auth=await fetchJSON(authUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:env.NOTIFY_EMAIL,password:env.NOTIFY_PASSWORD,returnSecureToken:true})});
 if(auth.localId!==env.NOTIFY_UID||!auth.idToken)throw Error('通知専用UIDが一致しません。');
 const getURL=(path,query)=>{
  if(!path.split('/').every(keyOK))throw Error('不正なデータパス');
  const u=new URL(path+'.json',database);u.searchParams.set('auth',auth.idToken);
  for(const [k,v] of Object.entries(query||{}))u.searchParams.set(k,JSON.stringify(v));
  return u;
 };
 return {get:(path,query)=>fetchJSON(getURL(path,query)),put:(path,value)=>fetchJSON(getURL(path),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)})};
}
const receiptSent=(r,c)=>c.kind==='annual'?r.annualYear===c.year:c.keys.every(k=>r.sent?.[c.day]?.[k]===true);
function markReceipt(r,c,now){
 const next={...r,sent:{...(r.sent||{})}};const cutoff=addDay(dayOf(now),-2);
 for(const day of Object.keys(next.sent))if(day<cutoff)delete next.sent[day];
 if(c.kind==='annual')next.annualYear=c.year;
 else next.sent[c.day]={...(next.sent[c.day]||{}),...Object.fromEntries(c.keys.map(k=>[k,true]))};
 return next;
}
export async function dispatch({client,send,mode='dry-run',testUid='',now=Date.now()}){
 const stats={users:0,devices:0,candidates:0,sent:0,failed:0,skipped:0};
 const platform=await client.get('v2/platform');
 if(!platform?.year||!platform.classes)throw Error('年度設定がありません。');
 const members=await client.get('v2/members')||{};
 if(mode==='test'&&(!keyOK(testUid)||members[testUid]?.active!==true))throw Error('テスト対象には有効なUIDを指定してください。');
 const classCache=new Map();
 for(const [uid,m] of Object.entries(members)){
  if(!keyOK(uid)||m?.active!==true||(mode==='test'&&uid!==testUid))continue;
  stats.users++;
  try{
   const base='v2/users/'+uid;
   const settings=await client.get(base+'/settings');
   if(settings?.notificationsEnabled!==true)continue;
   const allDevices=await client.get(base+'/pushDevices')||{};
   const devices=Object.entries(allDevices).filter(([id,v])=>keyOK(id)&&validEndpoint(v?.endpoint)&&typeof v.p256dh==='string'&&typeof v.auth==='string').sort((a,b)=>(b[1].updatedAt||0)-(a[1].updatedAt||0)).slice(0,5);
   if(!devices.length)continue;
   let candidates;
   if(mode==='test')candidates=[{kind:'test-only',day:dayOf(now),keys:['manual-test'],title:'WaseCal131：通知テスト',body:'通知を受け取れました。'}];
   else{
    // Don't query private plan content unless the user opted into notifications
    // and belongs to the current year. Avoid scanning archived shared data.
    let shared=[],personal=[],exams=[],plans=[],progress={};
    if(currentMembership(m,platform)&&keyOK(m.classId)){
     const n={...defaultSettings,...settings},day=dayOf(now);
     const taskDue=(n.deadlinePrevious!==false&&dailyDue(now,day,n.notificationTime))||(n.deadlineToday!==false&&dailyDue(now,day,n.deadlineTodayTime));
     const testDue=n.testTomorrow!==false&&dailyDue(now,day,n.testTime);
     const classPath='v2/classes/'+m.classId;
     const classData=path=>{
      if(!classCache.has(path))classCache.set(path,client.get(path).then(currentRecords));
      return classCache.get(path);
     };
     [shared,personal,exams,plans,progress]=await Promise.all([
      taskDue||testDue?classData(classPath+'/events'):[],
      taskDue||testDue?client.get(base+'/events').then(currentRecords):[],
      testDue?classData(classPath+'/examinations'):[],
      n.studyToday!==false?client.get(base+'/weeklyPlans',{orderBy:'$key',startAt:addDay(day,-59),endAt:addDay(day,1)}).then(currentRecords):[],
      taskDue?client.get(base+'/progress').then(v=>v||{}):{}
     ]);
     if(taskDue&&keyOK(platform.gradeId)){
      const scopes=await classData('v2/grades/'+platform.gradeId+'/examScopes');
      const longTasks=scopes.filter(x=>x.scopeType==='long'&&dateOK(x.due)).map(x=>({tag:'task',date:x.due,id:'grade-'+x.id}));
      shared=shared.concat(longTasks);
     }
    }
    candidates=notificationCandidates({now,platform,member:m,settings,shared,personal,exams,plans,progress});
   }
   // Limit delivery to the five most recently registered devices per user.
   if(!candidates.length)continue;
   for(const [device,d] of devices){
    stats.devices++;
    const receiptPath='v2/deliveryReceipts/'+uid+'/'+device;
    let receipt=await client.get(receiptPath)||{};
    const endpointHash=hash(d.endpoint);
    if(receipt.expiredEndpointHash===endpointHash){stats.skipped++;continue;}
    // Check settings again before each device, so explicit opt-out takes effect quickly.
    const latest=await client.get(base+'/settings');
    if(latest?.notificationsEnabled!==true)continue;
    for(const candidate of candidates){
     if(mode!=='test'&&receiptSent(receipt,candidate)){stats.skipped++;continue;}
     stats.candidates++;
     if(mode==='dry-run')continue;
     try{
      await send({endpoint:d.endpoint,keys:{p256dh:d.p256dh,auth:d.auth}},candidate);
      stats.sent++;
      if(mode!=='test'){receipt=markReceipt(receipt,candidate,now);await client.put(receiptPath,receipt);}
     }catch(e){
      stats.failed++;
      if([404,410].includes(e?.statusCode)){receipt={...receipt,expiredEndpointHash:endpointHash};await client.put(receiptPath,receipt);break;}
      // Do not log endpoint URLs, error bodies, user IDs or private details.
     }
    }
   }
  }catch{stats.failed++;}
 }
 return stats;
}
async function main(){
 const env=process.env,mode=env.NOTIFY_MODE||'dry-run';
 if(!['dry-run','send','test'].includes(mode))throw Error('通知実行モードが不正です。');
 const client=await createClient(env);
 let send=async()=>{throw Error('送信無効');};
 if(mode!=='dry-run'){
  const {default:webpush}=await import('web-push');
  if(!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_KEY||!/^mailto:[^\s@]+@[^\s@]+$/.test(env.VAPID_SUBJECT||''))throw Error('VAPID設定が不足しています。');
  webpush.setVapidDetails(env.VAPID_SUBJECT,env.VAPID_PUBLIC_KEY,env.VAPID_PRIVATE_KEY);
  send=(sub,c)=>{
   if(!validEndpoint(sub.endpoint))throw Error('不許可の配信先');
   const data=JSON.stringify({title:c.title,body:c.body,tag:c.kind==='annual'?'annual-'+c.year:c.kind+'-'+hash((c.day||'')+(c.keys||[]).join(':')).slice(0,12)});
   return webpush.sendNotification(sub,data,{TTL:900,urgency:'normal',timeout:15000});
  };
 }
 const stats=await dispatch({client,send,mode,testUid:env.TEST_UID||''});
 console.log(JSON.stringify({mode,...stats})); // Counts only.
 if(stats.failed>0)process.exitCode=1;
 if(mode==='test'&&stats.sent===0)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('配信処理が失敗しました。通知専用アカウント・データベースURL・ルール・VAPIDの設定を確認してください。');process.exitCode=1;});
