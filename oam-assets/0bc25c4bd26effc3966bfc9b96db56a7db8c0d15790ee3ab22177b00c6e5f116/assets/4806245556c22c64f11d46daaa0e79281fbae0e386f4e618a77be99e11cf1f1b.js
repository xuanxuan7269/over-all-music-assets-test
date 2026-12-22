const oamRouteData = JSON.parse(document.getElementById("oam-route-data").textContent);


(function(){
 var active=new Map();
 window.clubBusy=function(el,label){
  if(!el)return function(){};
  if(active.has(el))return active.get(el);
  var nodes=Array.from(el.childNodes),disabled=el.disabled,busy=el.getAttribute('aria-busy');
  el.setAttribute('aria-busy','true');if(el.tagName==='BUTTON')el.disabled=true;
  const keepContent=el.classList.contains('card-link');
  if (!keepContent) {
   el.replaceChildren();
   var icon=document.createElement('span');
   icon.className='club-wait-icon';
   icon.setAttribute('aria-hidden','true');
   el.append(icon,document.createTextNode(' '+(label||'読み込み中…')));
  }
  var done=function(){if(!active.has(el))return;if(!keepContent)el.replaceChildren.apply(el,nodes);if(el.tagName==='BUTTON')el.disabled=disabled;if(busy===null)el.removeAttribute('aria-busy');else el.setAttribute('aria-busy',busy);active.delete(el);};
  active.set(el,done);return done;
 };
 document.addEventListener('click',function(ev){
  var a=ev.target.closest&&ev.target.closest('a[href]');if(!a||ev.defaultPrevented||ev.button>0||ev.ctrlKey||ev.metaKey||ev.altKey||ev.shiftKey||a.hasAttribute('download'))return;
  var href=a.getAttribute('href');if(!href||href.charAt(0)==='#'||!/^https?:/.test(a.href))return;
  if(active.has(a)){ev.preventDefault();ev.stopImmediatePropagation();return;}
  // 既存の確認ダイアログで移動が中止された場合は表示を変えません。
  setTimeout(function(){if(ev.defaultPrevented)return;var done=window.clubBusy(a,a.target==='_blank'?'開いています…':'読み込み中…');if(a.target==='_blank')setTimeout(done,1500);},0);
 },true);
 window.addEventListener('pageshow',function(){Array.from(active.values()).forEach(function(done){done();});});
})();

const boot=oamRouteData.boot;
const initialActivityBoot={...boot};
const visualApp = document.documentElement?.hasAttribute?.('data-oam-visual');

function visualIcon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('class', 'visual-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#oam-icon-'+name);
  icon.appendChild(use);
  return icon;
}

const $=id=>document.getElementById(id),app=$('app');
const groups={camp_live:'合宿live',camp:'合宿',project:'企画 Live',live:'校内Live',deputy:'副部長',membership:'入部',other:'その他',live_db:'Live',accounting:'会計'};
const statuses={received:'受付済み',confirmed:'確認済み',cancelled:'取消'};
function activityState(group, sequence=0){
 return {group:group||'camp',key:'',bundle:null,edition:null,records:[],fields:[],year:'',query:'',status:'',sequence,saving:false,schemaDirty:false};
}
let state=activityState(boot.group);
function node(tag,attrs,...children){const el=document.createElement(tag);Object.entries(attrs||{}).forEach(([k,v])=>{if(k==='class')el.className=v;else if(k.startsWith('on'))el.addEventListener(k.slice(2),v);else if(k in el)el[k]=v;else el.setAttribute(k,v);});children.flat().forEach(c=>{if(c!==null&&c!==undefined)el.appendChild(typeof c==='object'?c:document.createTextNode(String(c)));});if(tag==='a'&&attrs?.href&&String(attrs.class||'').split(/\s+/).includes('button'))bindNavigationLoading(el);return el;}
function replace(el,...children){el.replaceChildren(...children.flat().filter(c=>c!==null&&c!==undefined));}
const navigationLoading=new Map();
function startButtonLoading(el){const text=el.textContent;el.setAttribute('aria-busy','true');replace(el,node('span',{class:'spinner','aria-hidden':'true'}),' 読み込み中…');return ()=>{el.textContent=text;el.setAttribute('aria-busy','false');};}
function bindNavigationLoading(el){ /* 共通のリンク処理に委譲 */ }
window.addEventListener('pageshow',()=>{navigationLoading.forEach(restore=>restore());navigationLoading.clear();});
function button(text,fn,primary=false){return node('button',{type:'button',class:primary===true?'btn primary':primary?'btn '+primary:'btn',onclick:fn},text);}
 let foldSequence=0;

function createFold(list,{expanded=false}={}) {
  list.classList.add('fold-list');
  if (!list.id) list.id='oam-fold-'+(++foldSequence);
  const toggle=button('',()=>{
    expanded=!expanded;
    refresh();
  });
  toggle.setAttribute('aria-controls',list.id);
  const actions=node('div',{class:'btn-section fold-actions'},toggle);
  const content=node('div',{class:'fold'},list,actions);

  function refresh() {
    const items=Array.from(list.children);
    const extra=items.filter((item,index)=>index>=3 && item.dataset.foldKeep!=='true');
    if (!extra.length) {
      if (!actions.hidden && document.activeElement===toggle) {
        list.tabIndex=-1;
        list.focus();
      }
      expanded=false;
    }
    items.forEach((item,index)=>{ item.hidden=!expanded && index>=3 && item.dataset.foldKeep!=='true'; });
    actions.hidden=!extra.length;
    content.dataset.foldExpanded=String(expanded);
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.textContent=expanded?'閉じる':'もっと見る（残り'+extra.length+'件）';
  }

  refresh();
  return {content,refresh};
}
function uuid(){if(crypto.randomUUID)return crypto.randomUUID();return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));}
function oamRpcMessage(action, payload, traceId) {
  return {version:1,action,payload,traceId};
}

// An adapter's call(method, args) returns the unmodified, versioned response.
// Only a trusted bootstrap can install an adapter. The default uses HTML Service.
function invokeOamTransport_(method, ...args) {
  const done=typeof window!=='undefined' && window.oamTrackRequest?.();
  const request=new Promise((resolve,reject)=>{
    const adapter=typeof window!=='undefined' && window.oamTransport;
    if (adapter) {
      resolve(adapter.call(method,args));
    } else {
      google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[method](...args);
    }
  });
  return done?request.then(value=>{done(false);return value;},error=>{done(true);throw error;}):request;
}

const peakWriteQueue = [];
let peakWriteRunning = false;

function queuePeakWrite_(submit,onPhase) {
  if (peakWriteQueue.length>=8) {
    return Promise.reject(peakWriteError_());
  }
  return new Promise((resolve,reject)=>{
    const task={submit,resolve,reject,onPhase,queuedAt:Date.now()};
    task.timeout=setTimeout(()=>{
      const index=peakWriteQueue.indexOf(task);
      if (index<0) return;
      peakWriteQueue.splice(index,1);
      reject(peakWriteError_());
    },20000);
    onPhase?.('waiting');
    peakWriteQueue.push(task);
    drainPeakWrites_();
  });
}

function peakWriteError_() {
  return Object.assign(Error('送信待ちの上限に達しました。もう一度お試しください。'),{code:'WRITE_QUEUE_EXPIRED'});
}

async function drainPeakWrites_() {
  if (peakWriteRunning) return;
  peakWriteRunning=true;
  try {
    while (peakWriteQueue.length) {
      const task=peakWriteQueue.shift();
      clearTimeout(task.timeout);
      const wait=Date.now()-task.queuedAt;
      console.info('[OAM PERF] writeQueue/wait: '+wait+' ms');
      if (wait>=20000) {
        task.reject(peakWriteError_());
        continue;
      }
      try {
        let result;
        for (let attempt=0; attempt<3; attempt++) {
          task.onPhase?.('processing');
          try { result=await task.submit(); break; }
          catch (error) {
            if (error.code!=='WRITE_BUSY' || attempt===2) throw error;
            task.onPhase?.('waiting');
            await new Promise(resolve=>setTimeout(resolve,250*2**attempt+Math.floor(Math.random()*250)));
          }
        }
        task.resolve(result);
      } catch (error) {
        task.reject(error);
      } finally {
        console.info('[OAM PERF] writeQueue/total: '+(Date.now()-task.queuedAt)+' ms');
      }
    }
  } finally {
    peakWriteRunning=false;
  }
}

function sendGasApi(endpoint, action, payload, onPhase, receiptOnly=false) {
  const peakWrite=(endpoint==='roomApi' && action==='submitRoomApplication') ||
    (endpoint==='eventManagerApi' && (action==='submit' ||
      (action==='account' && payload?.op==='cancelRoom') ||
      (action==='tentativeAttendance' && payload?.op==='vote')));
  if (!peakWrite) {
    if (endpoint==='roomApi' && action==='roomQueueStatus') {
      const epoch=sessionReadEpoch;
      const key=JSON.stringify([endpoint,action,payload,epoch]);
      if (!pendingGasReads.has(key)) {
        const request=sendGasApiOnce_(endpoint,action,payload).finally(()=>{
          if (pendingGasReads.get(key)===request) pendingGasReads.delete(key);
        });
        pendingGasReads.set(key,request);
      }
      return pendingGasReads.get(key).then(data=>{
        if (epoch!==sessionReadEpoch) throw Error('ログイン状態が変更されました。');
        return data;
      });
    }
    return sendGasApiOnce_(endpoint,action,payload);
  }
  if (action==='tentativeAttendance' && !payload.requestKey && typeof crypto!=='undefined') {
    const requestKey=crypto.randomUUID ? crypto.randomUUID() :
      '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(Number(c)^crypto.getRandomValues(new Uint8Array(1))[0]&15>>Number(c)/4).toString(16));
    payload={...payload,requestKey};
  }
  const shared=typeof window!=='undefined' && window.oamQueuePeakWrite;
  return (shared || queuePeakWrite_)(async ()=>{
    const result=await sendGasApiOnce_(endpoint,action,payload);
    return result?.queued && !receiptOnly?followQueuedWrite_(result,onPhase):result;
  },onPhase);
}

async function followQueuedWrite_(result,onPhase,canCheck=()=>true) {
  const id=result.queueId;
  for (const delay of [900,1800,3600,6500,8500,10000,15000,17000]) {
    if (result.outcome?.error) throw Object.assign(Error(result.outcome.error.message),{code:result.outcome.error.code});
    if (result.outcome?.data) return result.outcome.data;
    onPhase?.(result.queueStatus==='waiting'?'waiting':'processing',id);
    await new Promise(resolve=>setTimeout(resolve,delay+Math.floor(Math.random()*250)));
    if (!canCheck()) break;
    try { result=await sendGasApi('roomApi','roomQueueStatus',{queueId:id,wake:true}); }
    catch (_) { /* Admission is durable; a lost status reply never resubmits a write. */ }
  }
  if (result.outcome?.error) throw Object.assign(Error(result.outcome.error.message),{code:result.outcome.error.code});
  if (result.outcome?.data) return result.outcome.data;
  throw Object.assign(Error('受付済みです。結果を確認できませんでした。受付ID：'+id),{code:'ROOM_QUEUE_UNKNOWN'});
}

function sendGasApiOnce_(endpoint, action, payload) {
  const startedAt = Date.now();
  const traceId = startedAt.toString(36)+'-'+Math.random().toString(36).slice(2,10);
  const op = /^[a-zA-Z]{1,40}$/.test(payload?.op || '') ? '/' + payload.op : '';
  const roomRequest = endpoint === 'roomApi';
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = JSON.stringify(oamRpcMessage(action,payload,traceId));
    } catch (error) {
      reject(roomRequest ? new Error('送信するデータをJSONに変換できませんでした。') : error);
      return;
    }

    invokeOamTransport_(endpoint,request).then(raw => {
        try {
          let response;
          if (roomRequest) {
            try {
              if (typeof raw !== 'string') throw new Error();
              response = JSON.parse(raw);
              if (!response || response.version !== 1 || typeof response.ok !== 'boolean') throw new Error();
            } catch {
              throw new Error('サーバーからの応答を読み取れませんでした。ページを再読み込みしてください。');
            }
          } else {
            response = JSON.parse(raw);
          }
          if (response.version !== 1 || !response.ok) {
            const error = new Error(response.error?.message || '処理に失敗しました。');
            error.code = roomRequest ? response.error?.code : response.error?.code || 'ERROR';
            if (!roomRequest) {
              error.roomAccess = response.error?.roomAccess || null;
              error.externalLinks = response.error?.externalLinks || [];
            }
            throw error;
          }
          resolve(response.data);
        } catch (error) {
          reject(error);
        }
      },error => reject(new Error(error?.message || (roomRequest
        ? '通信に失敗しました。'
        : '通信に失敗しました。もう一度お試しください。'))));
  }).finally(() => {
    const elapsed = Date.now() - startedAt;

    if (typeof console !== 'undefined' &&
        typeof console.info === 'function') {
      console.info(
        `[OAM PERF] ${endpoint}/${action}${op} [${traceId}]: ${elapsed} ms`
      );
    }
  });
}

const pendingGasReads = new Map();
function invalidateRoomRead_(action,match) {
  for (const key of pendingGasReads.keys()) {
    const [endpoint,method,payload]=JSON.parse(key);
    if (endpoint==='roomApi' && method===action && match(payload)) pendingGasReads.delete(key);
  }
}

let pendingGasWrites=0, sessionReadEpoch=0;
function callGasApi(endpoint, action, payload, onPhase) {
  const first = typeof window !== 'undefined' && window.oamFirstRead;
  if (first && first.endpoint === endpoint && first.action === action) delete window.oamFirstRead;
  if (first && first.endpoint === endpoint && first.action === action &&
      Object.keys(first.payload).length === Object.keys(payload).length &&
      Object.keys(first.payload).every(key => first.payload[key] === payload[key])) {
    const reply = JSON.parse(first.response);
    if (reply.ok) return Promise.resolve(reply.data);
    return Promise.reject(Object.assign(new Error(reply.error.message), reply.error));
  }
  const read = ['home','public','catalog','records','bundle','campBundle','departmentBundle','managementSession',
    'bandList','getRoomAvailableSlots','getMemberCalendarMonth','getRoomScheduleSettings','getRoomDaySchedule','getRoomRequestsByStatus'].includes(action)
    || (action === 'account' && ['home','profile','applications','payments','notifications','me','joins','bandHistory'].includes(payload.op))
    || (action === 'bands' && ['list','manage','memberSearch','memberDirectory','editions','freshman'].includes(payload.op))
    || (action === 'activityVideo' && ['editions','manage','folder','scan','stagePreview','publicationReview','audience','library','play'].includes(payload.op))
    || (action === 'activityAccess' && payload.op==='archive')
    || (action === 'activityBoard' && ['manage','timetable','download','preview','flyerList','driveAudience'].includes(payload.op))
    || (action === 'ops' && ['stats','attendance','catalog','payments','liveList','billingActivity','billingInputs','billingPreview'].includes(payload.op))
    || (action === 'domainMaintenance' && ['finance','rooms','published'].includes(payload.op))
    || (action === 'account' && payload.op === 'directors')
    || (action === 'developerMaintenance' && payload.op === 'get')
    || ['oversightBundle','oversightRecords','roomReception'].includes(action);
  if (!read) {
    pendingGasReads.clear();
    if (typeof window !== 'undefined') window.oamInvalidateDisplayCache?.();
    pendingGasWrites++;
    const finish=typeof window !== 'undefined' ? window.oamProfileWrite?.(endpoint,action,payload) : null;
    return sendGasApi(endpoint, action, payload, onPhase).finally(() => {
      pendingGasWrites--;
      finish?.();
    });
  }
  const shared=typeof window!=='undefined' && window.oamSharedRead?.(endpoint,action,payload);
  if (shared) return shared;
  let key;
  try { key = JSON.stringify([endpoint, action, payload]); }
  catch (error) { return Promise.reject(error); }
  if (!pendingGasReads.has(key)) {
    const result = sendGasApi(endpoint, action, payload).finally(() => {
      if (pendingGasReads.get(key) === result) pendingGasReads.delete(key);
    });
    pendingGasReads.set(key, result);
  }
  const epoch=sessionReadEpoch;
  return pendingGasReads.get(key).then(value=>{
    if (epoch!==sessionReadEpoch) throw Error('ログイン状態が変更されました。');
    return value==null ? value : JSON.parse(JSON.stringify(value));
  });
}

if (typeof window!=='undefined') window.oamClearSessionReads=()=>{
  sessionReadEpoch++;
  pendingGasReads.clear();
  delete window.oamFirstRead;
  window.oamInvalidateDisplayCache?.();
};

if (typeof window !== 'undefined') window.oamCanLeave = function (extraDirty) {
  if (pendingGasWrites) return false;
  const dirty = extraDirty || (typeof state !== 'undefined' && state.schemaDirty)
    || (typeof drafts !== 'undefined' && Object.keys(drafts).length)
    || (typeof pendingChanges !== 'undefined' && Object.keys(pendingChanges).length);
  return !dirty || window.confirm('未保存の変更を破棄しますか？');
};

let activityRpcPending = 0;
function rpc(action, payload) {
  if (action === 'tentativeAttendance' && payload.op === 'vote') {
    return sendGasApi('eventManagerApi',action,payload);
  }
  activityRpcPending++;
  return callGasApi('eventManagerApi', action, payload).finally(() => {
    activityRpcPending--;
    if (activityRpcPending === 0) setTimeout(flushActivityNavigation, 0);
  });
}

window.oamIsBusy = () => activityRpcPending>0 || pendingGasWrites>0;


function listSearchKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}
function authPayload(extra={}){return Object.assign({group:state.group,key:state.key,actor:state.actor||''},extra);}
function message(text,good=false){$('message').className=text?(good?'alert success':'alert'):'';$('message').textContent=text; if(text)$('message').classList.add('oam-message-enter');}
function loadingCard(label = '読み込み中…') {
  return node('div',{class:'loading-card',role:'status'},
    node('p',{class:'loading-card-label'},label),
    node('div',{class:'loading-card-lines','aria-hidden':'true'},node('span'),node('span'),node('span')));
}
function loading(){replace(app,loadingCard());}
async function run(btn,fn){if(btn.disabled)return;btn.disabled=true;const restore=startButtonLoading(btn);try{await fn();}catch(e){message(e.message);}finally{btn.disabled=false;restore();}}
function select(options,value,onchange){const el=node('select',{onchange});options.forEach(([v,label])=>el.appendChild(node('option',{value:v},label)));el.value=value;return el;}
function field(label,el,required=false){return node('label',{},label,required?node('span',{class:'req'},'必須'):null,el);}
function input(value='',type='text'){return node('input',{type,value});}
function textArea(value=''){return node('textarea',{value});}
function dateText(s){return (s||'未設定').replace('T',' ');}
function displayTime(s){const d=new Date(s);return isNaN(d.getTime())?s:d.toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'});}
function showDialog(title,body,actions=[]){$('modalTitle').textContent=title;replace($('modalBody'),body);const footer=$('modalActions');footer.className=actions.length===2?'btn-row':actions.length===1?'btn-center':'btn-grid';replace(footer,actions);$('modalError').hidden=true;if(!$('modal').open)$('modal').showModal();}
function dialogError(e){$('modalError').textContent=e.message;$('modalError').hidden=false;}
$('closeModal').onclick=()=>$('modal').close();
async function modalSave(btn,fn){if(btn.disabled)return;btn.disabled=true;const restore=startButtonLoading(btn);try{await fn();}catch(e){dialogError(e);}finally{btn.disabled=false;restore();}}
function confirmAction(title,text,fn,appearance=true){const go=button('続行する',()=>modalSave(go,async()=>{await fn();$('modal').close();}),appearance);showDialog(title,node('p',{},text),[button('戻る',()=>$('modal').close(),'btn-back'),go]);}
function login(){
 state.actor='';state.roleLabel='';managementSession=null;
 state.key='';state.bundle=null;state.edition=null;state.records=[];replace($('printArea'));state.sequence++;message('');
 const key=input('','password');key.autocomplete='off';key.placeholder='管理キーを入力';
 const unlock=button('管理画面を開く',()=>run(unlock,async()=>{state.key=key.value;await loadBundle();}),true);
 const form=node('form',{onsubmit:e=>{e.preventDefault();unlock.click();}},field(groups[state.group]+'の管理キー',key,true),unlock);
 const tabs=node('nav',{class:'tabs','aria-label':'管理区分'},Object.entries(groups).filter(([g])=>g!=='other'&&g!=='live'&&g!=='camp_live').filter(([g])=>boot.group==='membership'?g==='membership':g!=='membership'&&(boot.mode!=='designer'||(g!=='deputy'&&g!=='accounting'&&g!=='live_db'))).map(([g,label])=>button(label,()=>{state.group=g;login();})));
 tabs.classList.add('ops-login-tabs');[...tabs.children].forEach(b=>{if(b.textContent===groups.deputy)b.classList.add('ops-deputy-tab');if(b.textContent===groups[state.group])b.classList.add('active');});
 const panel=node('section',{class:'login-panel'},node('span',{class:'tag'},groups[state.group]),node('h2',{},boot.mode==='designer'?'フォーム設定':'担当者ログイン'),node('p',{},'担当する区分の管理キーでログインしてください。'),form,node('div',{class:'login-note'},'管理キーは担当者のみで保管してください。'));
 replace(app,tabs,node('div',{class:'login-layout'},panel));
}
async function loadBundle(){const seq=++state.sequence,group=state.group,key=state.key;loading();try{if(group==='deputy'){await loadDeputy(key);return;}if(group==='live_db'){state.actor='live_db';await opsLiveOpen();return;}if(group==='accounting'){state.actor='accounting';await opsAccountingOpen();return;}const data=await rpc('bundle',authPayload());if(seq!==state.sequence)return;state.bundle=data;if(group==='camp'&&await opsAttendanceFromLink())return;if(boot.mode==='designer'&&boot.editionId){const edition=data.editions.find(e=>e.id===boot.editionId);if(edition){state.edition=edition;renderDesigner();return;}}renderDashboard();}catch(e){if(seq===state.sequence){if(state.actor==='director'){directorAccessError(e);}else{login();message(e.message);}}}}
function adminTop(){if(state.developerPanel)return node('div',{class:'admin-top'},node('strong',{},groups[state.group]),
 node('div',{class:'actions'},button('開発者管理へ戻る',()=>{
   if(!state.schemaDirty||confirm('未保存の編集を破棄しますか？'))developerAdminHome();
 }),button('再読み込み',()=>loadBundle())));if(state.actor==='director'||state.actor==='deputy')return node('div',{class:'admin-top'},node('strong',{},(state.actor==='director'?'部長':state.roleLabel||'副部長')+' — '+groups[state.group]),node('div',{class:'actions'},button('管理メニューへ戻る',()=>{if(!state.schemaDirty||confirm('未保存の編集を破棄しますか？')){state.schemaDirty=false;if(state.actor==='director'){if(directorBundle)renderDirector();else loadDirector();}else renderDeputy();}}),button('再読み込み',()=>loadBundle())));return node('div',{class:'admin-top'},state.bundle?.maintenance?.enabled?node('span',{class:'badge'},'メンテナンス中・活動申込停止'):null,node('div',{class:'group-name'},node('span',{class:'group-dot'}),groups[state.group]),node('div',{class:'actions'},button('管理区分を切り替える',()=>{if(!state.schemaDirty||confirm('未保存の編集を破棄しますか？')){state.schemaDirty=false;login();}}),button('再読み込み',()=>loadBundle())));}
function renderDashboard(){state.edition=null;state.schemaDirty=false;message('');const data=state.bundle;const years=[...new Set(data.editions.map(e=>String(e.year)))].sort().reverse();if(!years.includes(state.year))state.year=years[0]||String(new Date().getFullYear());const year=select((years.length?years:[state.year]).map(y=>[y,y+'年']),state.year,()=>{state.year=year.value;renderDashboard();});const archive=input('','checkbox');const cards=node('div',{class:'edition-grid'});function draw(){const editions=data.editions.filter(e=>String(e.year)===state.year&&(archive.checked||!e.archived)).sort((a,b)=>(a.eventDate||'9999').localeCompare(b.eventDate||'9999')||a.name.localeCompare(b.name,'ja'));replace(cards,editions.length?editions.map(e=>node('article',{class:'card edition-card'},node('span',{class:'tag'},e.year+'年 / '+(e.periodCode||'')+' · '+(data.templates.find(t=>t.appId===e.appId)?.name||e.appId)),node('h3',{},e.name),node('p',{class:'muted'},'開催日：'+(e.eventDate||'未定')),node('div',{},node('span',{class:'badge '+(e.enabled&&!e.archived?'open':'closed')},e.archived?'非表示':(acceptanceLabels[e.acceptance]||(e.enabled?'自動受付':'受付停止')))),node('small',{},dateText(e.openAt)+' ～ '+dateText(e.closeAt)),node('div',{class:'actions'},button(boot.mode==='designer'?'フォーム設定':'申込一覧',()=>{state.edition=e;boot.mode==='designer'?renderDesigner():loadRecords(e);},true),button('活動設定',()=>editEdition(e)),button('複製',()=>duplicateEdition(e)),['project','live','camp_live'].includes(e.group)?opsButton('兼バン数をみる',()=>opsStatsStart(e)):null,e.group==='camp'?opsButton('名簿確認',()=>opsBusEdit(e)):null,node('a',{class:'button',href:boot.appUrl+'?page=activity_form&edition='+encodeURIComponent(e.id),target:'_blank',rel:'noopener'},'申込フォーム')))):node('div',{class:'card empty'},'この年の活動はありません。「活動を作成」から追加してください。'));}archive.onchange=draw;const filters=node('div',{class:'filters dashboard-filters'},field('開催年',year),state.group==='camp'?opsButton('名簿確認',opsAttendanceCards):null,node('label',{class:'check'},archive,'非表示の活動も表示'),button('活動を作成',()=>editEdition(),true));replace(app,adminTop(),node('div',{class:'section-heading'},node('div',{},node('span',{class:'eyebrow'},'活動管理'),node('h2',{},'活動一覧'),node('p',{},'表示する年と活動を選択してください。'))),dashboardMetrics(data.editions.filter(e=>String(e.year)===state.year)),filters,cards);draw();}
function dashboardMetrics(editions){
 const now=Date.now();const active=editions.filter(e=>e.enabled&&!e.archived&&now>=new Date(e.openAt+':00+09:00').getTime()&&now<new Date(e.closeAt+':00+09:00').getTime()).length;
 return node('div',{class:'metrics'},[[editions.length,'登録活動'],[active,'受付中'],[editions.filter(e=>e.archived).length,'非表示']].map(([value,label])=>node('div',{class:'metric'},node('strong',{},value),node('span',{},label))));
}
function duplicateEdition(edition) {
  state.group=edition.group;
  state.creationDraft={
    id:uuid(),copyOf:edition.id,group:edition.group,appId:edition.appId,
    year:edition.year,name:edition.name+'（コピー）',periodCode:'',eventDate:'',
    openAt:'',closeAt:'',enabled:false,archived:false,
    description:edition.description,closedMessage:edition.closedMessage,
    fields:(edition.fields || state.bundle.fields).filter(field=>!field[0].startsWith('account'))
  };
  editEdition();
}
function activityCloseNoticeFields(group,fields) {
  if (group==='membership') return state.bundle.closeNotifyFields || [];
  const applicant=boot.applicantFields || [];
  const extra=fields || (group==='camp_live'?state.bundle.campLiveFields:state.bundle.fields) || [];
  const ids=new Set(applicant.map(([id])=>id));
  return [...applicant,...extra.filter(([id])=>!ids.has(id))];
}

function activityCloseNotifyEditor(edition,schema) {
  const config={...state.bundle.closeNotifyDefaults,...edition.closeNotify};
  const custom=node('input',{type:'checkbox',checked:!!edition.closeNotify});
  const pairs=Object.fromEntries([['enabled','自動通知を有効にする'],['count','申込件数を記載する'],
    ['pdf','PDFを添付する'],['link','管理画面へのリンクを記載する'],['cancelled','取消済みの申込を含める']]
    .map(([key,label])=>{
      const control=node('input',{type:'checkbox',checked:config[key]===true});
      return [key,{control,view:node('label',{class:'check'},control,label)}];
    }));
  const to=select([['legacy','従来の担当区分'],['assigned','現在の担当者'],['directors','部長'],
    ['both','現在の担当者と部長']],config.recipient);
  const choose=node('input',{type:'checkbox',checked:Array.isArray(config.fields)});
  const options=node('div');
  const fieldset=node('fieldset',{class:'close-notify-group'},node('legend',{},'添付PDFの申込項目'),
    node('label',{class:'check'},choose,'PDFに含める項目を選ぶ（未選択は従来の報告書）'),options);
  const selected=new Map((config.fields||[]).map(id=>[id,true]));
  const isSelected=id=>selected.get(id) ?? !Array.isArray(config.fields);
  let fields;
  function setFields(schema) {
    const newFields=schema.map(([id,label])=>[id,label]);
    if (fields && JSON.stringify(newFields)===JSON.stringify(fields)) return;
    fields=newFields;
    replace(options,fields.map(([id,label])=>{
      const box=node('input',{type:'checkbox',checked:isSelected(id)});
      box.onchange=()=>selected.set(id,box.checked);
      return node('label',{class:'check'},box,label);
    }));
  }
  setFields(schema);
  const stateLabel=node('strong');
  const saveStatus=node('p',{role:'status','aria-live':'polite',class:'subtle'},'変更なし');
  const settings=node('div',{class:'close-notify-settings'},
    node('fieldset',{class:'close-notify-group'},node('legend',{},'配信'),pairs.enabled.view,field('通知先',to)),
    node('fieldset',{class:'close-notify-group'},node('legend',{},'通知内容'),
      pairs.count.view,pairs.link.view,pairs.cancelled.view),
    node('fieldset',{class:'close-notify-group'},node('legend',{},'添付ファイル'),pairs.pdf.view,fieldset));
  const view=node('fieldset',{class:'close-notify'},node('legend',{},'受付終了時の自動通知設定'),
    node('label',{class:'check'},custom,'この活動の通知を個別に設定する'),
    stateLabel,settings,saveStatus);
  function refresh() {
    settings.hidden=!custom.checked;
    fieldset.hidden=!pairs.pdf.control.checked;
    options.hidden=!choose.checked;
    stateLabel.textContent=!custom.checked?'従来の設定を使用':pairs.enabled.control.checked?'自動通知：オン':'自動通知：オフ';
  }
  function setSaving(status='saving') {
    const pending=status==='saving';
    view.disabled=pending;
    view.setAttribute('aria-busy',String(pending));
    saveStatus.textContent=({saving:'保存中…',saved:'保存済み',error:'保存できませんでした。入力は保持されています。',dirty:'未保存の変更があります'})[status];
  }
  refresh();
  view.addEventListener('change',()=>{refresh();setSaving('dirty');});
  return {setFields,setSaving,view,
    value:()=>custom.checked?{recipient:to.value,...Object.fromEntries(Object.entries(pairs)
      .map(([key,pair])=>[key,pair.control.checked])),
      ...(choose.checked?{fields:fields.map(([id])=>id).filter(isSelected)}:{})}:
      edition.closeNotify?null:undefined};
}

function projectDateEditor(d,start,end) {
  const stored=d.eventDates||[];
  const mode=select([['single','単日開催'],['range','連続開催'],['dates','複数日開催（非連続）']],
    stored.length?'dates':d.eventEnd && d.eventEnd!==d.eventDate?'range':'single');
  const startField=field('開催開始日（未定は空欄）',start);
  const endField=field('開催終了日',end);
  const picker=node('div');
  let entries=stored.map(day=>input(day,'date'));
  function draw() {
    startField.hidden=mode.value==='dates';
    endField.hidden=mode.value!=='range';
    picker.hidden=mode.value!=='dates';
    replace(picker,...entries.map((day,index)=>node('div',{class:'split'},
      field('開催日 '+(index+1),day),button('この日を削除',()=>{entries.splice(index,1);draw();}))),
      button('開催日を追加',()=>{
        if(entries.length>=14) return;
        const day=input('','date');
        entries.push(day);draw();day.focus();
      }),
      button('日付順に並べる',()=>{entries.sort((a,b)=>(a.value||'9999').localeCompare(b.value||'9999'));draw();}));
  }
  mode.onchange=()=>{
    if (mode.value==='dates' && !entries.length) {
      const first=start.value?Date.parse(start.value):NaN;
      const last=end.value?Date.parse(end.value):first;
      const span=Math.round((last-first)/86400000)+1;
      const days=span>0 && span<=14?Array.from({length:span},(_,i)=>
        new Date(first+i*86400000).toISOString().slice(0,10)):[...new Set([start.value,end.value].filter(Boolean))];
      entries=days.map(day=>input(day,'date'));
      while (entries.length<2) entries.push(input('','date'));
    } else if (mode.value!=='dates' && entries.length) {
      const days=entries.map(day=>day.value).filter(Boolean).sort();
      if (days.length) {start.value=days[0];end.value=days[days.length-1];}
    }
    draw();
  };
  draw();
  return {view:node('fieldset',{class:'project-dates'},node('legend',{},'開催日程'),
    field('開催方法',mode),startField,endField,picker),
    value(){
      if (mode.value!=='dates') return {eventDate:start.value,eventEnd:mode.value==='single'?start.value:end.value,eventDates:[]};
      const days=entries.map(day=>day.value).sort();
      if (days.length<2 || days.some(day=>!day) || new Set(days).size!==days.length)
        throw Error('重複のない開催日を2日以上設定してください。');
      return {eventDate:days[0],eventEnd:days[days.length-1],eventDates:days};
    }};
}

async function saveEditionWithDateImpact(edition) {
  try {return await rpc('saveEdition',authPayload({edition}));}
  catch (error) {
    if (!/^EDITION_TIMETABLE_[a-f0-9]{64}$/.test(error.code||'')) throw error;
    if (!window.confirm(error.message+'\nこの日程で保存しますか？')) return null;
    return rpc('saveEdition',authPayload({edition:{...edition,confirmTimetable:error.code}}));
  }
}

function editEdition(old){const d=old||state.creationDraft||{id:uuid(),year:Number(state.year)||new Date().getFullYear(),name:'',periodCode:'',appId:state.bundle.templates[0]?.appId||'',openAt:'',closeAt:'',enabled:true};
const notification=state.bundle.closeNotifyEnabled && !d.copyOf?
  activityCloseNotifyEditor(d,activityCloseNoticeFields(state.group,d.fields)):null;
const controls={appId:select(state.bundle.templates.map(t=>[t.appId,t.name]),d.appId),year:input(d.year,'number'),periodCode:input(d.periodCode||''),name:input(d.name),eventDate:input(d.eventDate||'','date'),openAt:input(d.openAt,'datetime-local'),closeAt:input(d.closeAt,'datetime-local'),reviewer:input(d.reviewer||''),description:textArea(d.description||''),closedMessage:textArea(d.closedMessage||'現在受付していません。'),enabled:input('','checkbox'),archived:input('','checkbox')};
if (boot.lifecycle) {
  controls.eventEnd=input(d.eventEnd||d.eventDate||'','date');
  controls.lifecycle=select([['active','開催予定'],['ended','手動終了'],['cancelled','開催中止']],d.lifecycle||'active');
  controls.confirmRange=input('','checkbox');
  if (state.bundle.campOptions?.length || ['camp','camp_live'].includes(state.group)) {
    controls.parentCampId=select([['','所属合宿を選択'],...(state.bundle.campOptions||[]).map(c=>[c.id,c.year+' '+c.name])],d.parentCampId||'');
    controls.performanceDate=input(d.performanceDate||'','date');
  }
}
const projectDates=boot.lifecycle && state.group==='project'?projectDateEditor(d,controls.eventDate,controls.eventEnd):null;
state.creationDraft=null;controls.appId.disabled=!!old||!!d.copyOf;controls.appId.onchange=()=>{
  if (!state.bundle.campLiveFields) return;
  const group=controls.appId.value==='camp_performance'?'camp_live':'camp';
  if (group!==state.group) delete d.fields;
  state.group=group;
  notification?.setFields(activityCloseNoticeFields(group,d.fields));
};controls.reviewer.disabled=state.actor==='deputy';controls.enabled.checked=d.enabled;controls.enabled.disabled=!!d.copyOf;controls.archived.checked=d.archived;const body=node('div',{},node('div',{class:'split'},field('フォーム種別',controls.appId,true),field('開催年（1月〜12月）',controls.year,true)),field('期別コード（例：SPRING01、SUMMER01）',controls.periodCode,true),node('p',{class:'subtle muted'},'受付ID：種類-年-期別コード-0001。申込後は年・期別コードを変更できません。'),field('活動名（例：2026 春企画 第1回）',controls.name,true),boot.lifecycle?node('div',{},
 projectDates?.view || node('div',{},field('開催開始日（未定なら両方空欄）',controls.eventDate),field('開催終了日（単日は省略可）',controls.eventEnd)),
 controls.parentCampId?field('合宿ライブのみ・所属合宿（日程を継承）',controls.parentCampId):null,
 controls.performanceDate?field('合宿ライブ出演日（任意）',controls.performanceDate):null,
 field('開催状態',controls.lifecycle),node('label',{class:'check'},controls.confirmRange,'既存申込を確認して日程を変更する')):
 field('開催日',controls.eventDate,!!d.copyOf),node('div',{class:'split'},field('受付開始（日本時間）',controls.openAt,true),field('締切（日本時間・この時刻に受付終了）',controls.closeAt,true)),node('p',{class:'subtle muted'},'開始日時になると自動で受付を開始し、締切日時になると終了します。チェックを外すと手動停止になります。'),field('担当者',controls.reviewer),field('フォームの説明',controls.description),field('受付停止中のメッセージ',controls.closedMessage),node('label',{class:'check'},controls.enabled,'受付時間に合わせて自動開閉する'),old?node('label',{class:'check'},controls.archived,'非表示にする（社員の一覧から除外・受付停止）'):null,notification?.view);const save=button(old?'保存する':'次へ',()=>modalSave(save,async()=>{const edition={id:d.id,revision:d.revision||''};if(notification)edition.closeNotify=notification.value();Object.entries(controls).forEach(([k,el])=>edition[k]=el.type==='checkbox'?el.checked:el.value);if(projectDates)Object.assign(edition,projectDates.value());if (boot.lifecycle && edition.lifecycle!=='active' && (!old || edition.lifecycle!==old.lifecycle)) {
 if (!confirm('終了・中止すると新規予約を停止します。中止時は今後の予約も取り消します。よろしいですか？')) return;
 edition.confirmEnd=true;
}
if(!old){if(d.copyOf){if(!edition.eventDate && !boot.lifecycle)throw Error('開催日を入力してください。');edition.copyOf=d.copyOf;}if(!edition.name.trim()||!edition.appId||!edition.openAt||!edition.closeAt||edition.openAt>=edition.closeAt||!Number.isInteger(Number(edition.year))||Number(edition.year)<2000||Number(edition.year)>2200||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(edition.periodCode))throw new Error('活動名・開催年・期別コード・受付期間を確認してください。');state.edition=Object.assign({},edition,{group:state.group,_creating:true,fields:JSON.parse(JSON.stringify(d.fields||(state.group==='camp_live'?state.bundle.campLiveFields:state.bundle.fields)))});$('modal').close();renderDesigner();return;}notification?.setSaving();
try {
 const result=await saveEditionWithDateImpact(edition);
 if (!result) {notification?.setSaving('dirty');return;}
 notification?.setSaving('saved');
 $('modal').close();await loadBundle();message('活動設定を保存しました。',true);
} catch(error){notification?.setSaving('error');throw error;}}),true);const actions=[save];if(old){const remove=button('活動を削除',()=>confirmEditionDelete(old));remove.classList.add('danger');actions.unshift(remove);}showDialog(old?'活動設定':'1 / 2 基本設定',body,actions);}
function confirmEditionDelete(edition){
 const inputName=input();inputName.placeholder=edition.name;inputName.autocomplete='off';
 const remove=button('この活動を削除',()=>modalSave(remove,async()=>{
  const result=await rpc('deleteEdition',authPayload({editionId:edition.id,revision:edition.revision,confirmName:inputName.value}));
  $('modal').close();state.edition=null;state.schemaDirty=false;await loadBundle();message(result.message,true);
 }));
 remove.classList.add('danger');remove.disabled=true;
 inputName.oninput=()=>{remove.disabled=inputName.value!==edition.name;};
 showDialog('活動を削除',node('div',{},node('p',{},edition.year+'年 / '+edition.periodCode+' / '+edition.name),node('p',{class:'notice'},'申込がない活動だけ削除できます。この操作は元に戻せません。申込がある場合は「非表示」を使用してください。'),field('確認のため活動名を入力してください',inputName)),[button('戻る',()=>editEdition(edition)),remove]);
}
async function loadRecords(e){const seq=++state.sequence;state.edition=e;state.query='';state.status='';loading();try{const data=await rpc('records',authPayload({editionId:e.id}));if(seq!==state.sequence)return;state.edition=data.edition;state.records=data.records;state.fields=data.fields;state.liveBandOptions=data.liveBandOptions;renderRecords();}catch(err){if(seq===state.sequence){renderDashboard();message(err.message);}}}
function renderRecords(){const e=state.edition;const query=input(state.query);query.placeholder='氏名・バンド名・受付IDなど';query.oninput=()=>{state.query=query.value;draw();};const status=select([['','すべての状態'],...Object.entries(statuses)],state.status,()=>{state.status=status.value;draw();});const count=node('span',{class:'badge'}),host=node('div');const csv=button('CSVを出力',()=>run(csv,()=>exportRecords(false)),'btn-download'),pdf=button('一覧を見る',()=>run(pdf,()=>opsOpenPdf(authPayload({editionId:state.edition.id,query:state.query,status:state.status}))));function draw(){const list=state.records.filter(r=>(!state.status||r.status===state.status)&&(!state.query||[r.id,...Object.values(r.answers)].join(' ').toLowerCase().includes(state.query.toLowerCase())));count.textContent=list.length+'件 / 全'+state.records.length+'件';replace(host,recordTable(list,state.fields,state.actor!=='deputy'||state.group==='other'||state.group==='live'));}const url=boot.appUrl+'?page=activity_form&edition='+encodeURIComponent(e.id);replace(app,adminTop(),button('← 活動一覧',renderDashboard),node('div',{class:'card record-overview'},node('div',{class:'tag'},e.year+'年 · '+groups[e.group]),node('h2',{},e.name),node('p',{},'開催日：'+(e.eventDate||'未定')+' / 期別：'+(e.periodCode||'')),node('div',{class:'actions'},node('a',{class:'button',href:url,target:'_blank',rel:'noopener'},'申込フォームを開く'),button('リンクを表示',()=>showDialog('この活動の申込リンク',field('共有用URL',node('input',{value:url,readOnly:true,onclick:ev=>ev.target.select()})))),state.actor==='deputy'&&state.group!=='other'&&state.group!=='live'?null:state.actor?button('フォーム設定',renderDesigner):node('a',{class:'button',href:boot.appUrl+'?page=activity_fields&edition='+e.id+'&group='+e.group},'フォーム設定'),button('活動設定',()=>editEdition(e)))),node('div',{class:'filters'},field('検索',query),field('状態',status),count,state.actor==='deputy'&&state.group!=='other'&&state.group!=='live'?null:csv,state.actor==='deputy'&&state.group!=='other'&&state.group!=='live'?null:pdf),node('p',{class:'subtle muted'},state.actor==='deputy'&&state.group!=='other'&&state.group!=='live'?'申込内容を確認できます。':(['project','live','camp_live'].includes(state.group)?'PDF：この活動の全申込と集計。検索条件はCSVにのみ反映します。':'出力対象：この活動の、現在の検索条件・状態に一致する申込。')),host);draw();}
function recordTable(records,fields,editable){
 if(!records.length)return node('div',{class:'card empty'},'該当する申込はありません。');
 const head=node('tr',{},['申込者 / 受付ID','受付日時','状態',''].map(t=>node('th',{},t)));
 const rows=records.map(r=>{
  const title=r.answers.name||r.answers.bandName||fields.map(f=>r.answers[f[0]]).find(Boolean)||'申込';
  const identity=node('td',{class:'identity'},node('strong',{},title),node('small',{},r.id));
  const time=node('td',{'data-label':'受付日時'},displayTime(r.submittedAt));
  const status=node('td',{'data-label':'状態'},node('span',{class:'badge '+(['received','confirmed','cancelled'].includes(r.status)?r.status:'closed')},statuses[r.status]||'未分類'));
  return node('tr',{},identity,time,status,node('td',{},editable?button('詳細・編集',()=>editRecord(r)):''));
 });
 return node('div',{class:'table-wrap'},node('table',{class:'records-table'},node('thead',{},head),node('tbody',{},rows)));
}
function answerInputs(fields,answers={}){const controls={},body=node('div',{class:'answer-fields'});fields.forEach(f=>{let el;if(f[3]==='select')el=select([['','選択してください'],...(f[4]||[]).map(v=>[v,v])],answers[f[0]]||'');else el=f[3]==='textarea'||['note','others','unavailableTime'].includes(f[0])?textArea(answers[f[0]]||''):input(answers[f[0]]||'',f[3]||'text');el.required=f[2];el.maxLength=f[0]==='note'?4000:1000;controls[f[0]]=el;body.appendChild(field(f[1],el,f[2]));});return {controls,body,values:()=>Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value]))};}
function editRecord(r){const fields=answerInputs(state.fields,r.answers),status=select(Object.entries(statuses),r.status);const oldFields=(r.schema||[]).filter(f=>!state.fields.some(current=>current[0]===f[0]));const body=node('form',{},node('small',{},'受付ID：'+r.id),field('状態',status),fields.body,oldFields.length?node('div',{class:'notice'},node('strong',{},'旧項目（回答を保管中）'),oldFields.map(f=>node('p',{},f[1]+'：'+(r.answers[f[0]]||'')))):null);const save=button('変更を保存',()=>{if(!body.reportValidity())return;modalSave(save,async()=>{await rpc('saveRecord',authPayload({editionId:state.edition.id,record:{id:r.id,revision:r.revision,status:status.value,answers:fields.values()}}));$('modal').close();await loadRecords(state.edition);message('申込を更新しました。',true);});},true);showDialog('申込の詳細・編集',body,[save]);}
function csvCell(value){let s=String(value==null?'':value);if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
function downloadCsv(data){const csv='\ufeff'+[data.headers,...data.rows].map(row=>row.map(csvCell).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=node('a',{href:url,download:data.title.replace(/[\\/:*?"<>|]/g,'_')+'.csv'});document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
async function exportRecords(){downloadCsv(await rpc('export',authPayload({editionId:state.edition.id,query:state.query,status:state.status})));}

function renderDesigner(){const e=state.edition;state.schemaDirty=!!e._creating;const applicantFields = boot.applicantFields;
const applicantIds = new Set(applicantFields.map(field => field[0]));
const savedFields = (e.fields || state.bundle.fields).filter(field => !applicantIds.has(field[0]));
const fields = JSON.parse(JSON.stringify(savedFields));
const notification=e._creating && state.bundle.closeNotifyEnabled && !e.copyOf?
  activityCloseNotifyEditor(e,activityCloseNoticeFields(e.group,fields)):null;

const list=node('div'),preview=node('div'),save=button(e.copyOf?'複製を保存':e._creating?'保存して公開':'フォーム設定を保存',()=>{confirmAction(e.copyOf?'複製を保存':e._creating?'フォームを保存して公開':'フォーム設定を更新',e.copyOf?'受付停止の新しい活動として保存します。':e._creating?'基本設定とフォーム項目を保存します。受付開始前は予告として表示され、受付期間に従って申込を受け付けます。':'新しい項目設定をこの活動のフォームに適用します。受信済みの回答は保管されます。',async()=>{const creating=!!e._creating;const result=creating?await rpc('saveEdition',authPayload({edition:{...e,fields,...(notification?{closeNotify:notification.value()}:{})}})):await rpc('saveSchema',authPayload({editionId:e.id,revision:e.revision,fields}));state.edition=result;state.schemaDirty=false;const index=state.bundle.editions.findIndex(x=>x.id===e.id);if(index<0)state.bundle.editions.push(result);else state.bundle.editions[index]=result;if(creating){renderDashboard();message(result.enabled?'フォームを保存しました。受付期間に合わせて公開します。':'フォームを保存しました。受付は停止中です。',true);}else{renderDesigner();message('フォーム設定を保存しました。',true);}});},true);function changed(){state.schemaDirty=true;save.disabled=false;notification?.setFields(activityCloseNoticeFields(e.group,fields));drawPreview();}function drawPreview() {
  const rendered = publicAnswerInputs({group:e.group, fields:applicantFields.concat(fields)});
  Object.values(rendered.controls).forEach(control => control.disabled = true);
  replace(preview,node('h2',{},'フォームのプレビュー'),rendered.body);
}function draw(){replace(list,fields.map((f,index)=>{const label=input(f[1]),type=select([['text','1行テキスト'],['textarea','複数行テキスト'],['select','プルダウン'],['tel','電話番号'],['email','メールアドレス']],f[3]||'text'),required=input('','checkbox'),options=textArea((f[4]||[]).join('\n'));required.checked=f[2];label.oninput=()=>{f[1]=label.value;changed();};required.onchange=()=>{f[2]=required.checked;changed();};options.oninput=()=>{f[4]=options.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);changed();};type.onchange=()=>{f[3]=type.value;changed();draw();};return node('div',{class:'field-card'},node('div',{class:'field-head'},node('strong',{},'項目 '+(index+1)),opsDragHandle(index,fields,changed,draw),button('削除',()=>{fields.splice(index,1);changed();draw();},'danger')),field('項目名',label),field('入力形式',type),node('label',{class:'check'},required,'必須項目'),type.value==='select'?field('選択肢（1行に1つ）',options):null); }));drawPreview();}save.disabled=!e._creating;replace(app,adminTop(),node('div',{class:'designer-back'},button(e._creating?'← 基本設定に戻る':'← 活動を選ぶ',()=>{if(e._creating){state.creationDraft={...e,fields:JSON.parse(JSON.stringify(fields)),
  ...(notification?{closeNotify:notification.value()}:{})};editEdition();return;}if(!state.schemaDirty||confirm('未保存の編集を破棄しますか？'))renderDashboard();})),node('div',{class:'card'},node('div',{class:'tag'},e.year+'年 '+groups[e.group]),node('h2',{},e.name+(e._creating?' — 2 / 2 フォーム設定':' — フォーム設定')),node('p',{class:'muted'},e._creating?'項目を確認し、必要に応じて追加してください。「保存して公開」まで活動は登録・公開されません。':'項目を追加・削除し、順番・必須設定・選択肢を編集できます。保存するまで公開フォームは変更されません。'),node('div',{class:'actions'},button('項目を追加',()=>{if(fields.length>=40){message('項目は最大40個です。');return;}fields.push(['custom_'+uuid().replace(/-/g,''),'新しい項目',false,'text',[]]);changed();draw();}),save),notification?.view),node('div',{class:'schema-layout'},list,node('div',{class:'card preview'},preview)));draw();}
window.addEventListener('beforeunload',e=>{if(state.schemaDirty){e.preventDefault();e.returnValue='';}});
async function publicForm(){loading();try{stopAcceptanceWatch();const e=await rpc('public',{editionId:boot.editionId});$('pageTitle').textContent=groups[e.group]+'申込';const intro=node('div',{class:'form-intro'},node('div',{class:'form-kicker'},'参加申込'),node('span',{class:'tag'},e.year+'年 / '+(e.periodCode||'')),node('h2',{},e.name),node('p',{class:'pre-wrap'},e.description||''),node('p',{class:'muted'},'開催日：'+editionDateLabel(e.eventDate,e.eventEnd,e.eventDates)),node('small',{},'受付：'+dateText(e.openAt)+' ～ '+dateText(e.closeAt)));if(!e.isOpen){replace(app,node('div',{id:'formHost',class:'card'},intro,node('div',{class:'notice form-notice'},e.acceptance==='upcoming'?'受付開始前です。開始日時までお待ちください。':e.closedMessage||'現在受付していません。')));if(e.acceptance==='upcoming')watchAcceptanceBoundary(e.nextChangeAt,e.serverNow,publicForm);return;}const fields=publicAnswerInputs(e),token=uuid();const linked=e.linkedBands?liveEntryEditor(e,fields):null;const band=!linked&&e.bandOptions?select([['','未選択'],...e.bandOptions.map(b=>[b.id,b.name])],''):null;let pending=false,submitted=false,expired=false;const submit=node('button',{type:'submit',class:'primary full'},'内容を確認して申し込む');const form=node('form',{onsubmit:async ev=>{ev.preventDefault();if(pending||submitted||expired||!form.reportValidity())return;const answers=fields.values(),selection=linked?linked.read(answers):{liveBandId:band?.value||''};
if(!selection){message('バンド名とバンマスを確認してください。');return;}
const liveBandId=selection.liveBandId;showDialog('申込内容の確認',node('div',{},node('h3',{},e.name),liveBandId?node('p',{},'登録バンド：'+e.bandOptions.find(b=>b.id===liveBandId).name):null,e.fields
  .filter(f => activityFieldVisible(e.group, f))
  .map(f => node('p', {},
    node('strong', {}, f[1]+'：'),
    answers[f[0]] || '未入力'
  ))),[button('修正する',()=>$('modal').close()),button('この内容で送信する',async ev=>{if(pending||submitted||expired)return;pending=true;submit.disabled=true;const btn=ev.currentTarget;await modalSave(btn,async()=>{try{const result=await rpc('submit',{editionId:e.id,formRevision:e.revision,token,answers,...selection});submitted=true;stopAcceptanceWatch();$('modal').close();replace(app,node('div',{id:'formHost',class:'card receipt-card'},node('h2',{},'申込を受け付けました'),node('p',{},e.year+'年 '+e.name),node('p',{},'受付IDを控えてください。'),node('div',{class:'notice wrap-anywhere'},result.requestId),node('a',{class:'button',href:boot.appUrl},'申込一覧へ戻る')));}finally{pending=false;submit.disabled=submitted||expired;}});},true)]);}},linked?linked.body:band?field('登録バンド（出演者との紐付け）',band):null,fields.body,submit);replace(app,node('div',{id:'formHost',class:'card'},intro,node('hr'),form));watchAcceptanceBoundary(e.nextChangeAt,e.serverNow,()=>{expired=true;submit.disabled=true;if(!submitted){$('modal').close();message('受付は終了しました。入力内容は画面に残っていますが、新しく送信することはできません。');}});}catch(e){if(e.code==='MAINTENANCE'){renderMaintenance(e);return;}replace(app,node('div',{class:'card'},e.message));}}
async function publicCatalog(){
 loading();stopAcceptanceWatch();
 try{
  const data=await rpc('catalog',{appId:boot.appId});
  $('pageTitle').textContent='活動を選んで申し込む';
  const cards=node('div',{class:'edition-grid'},
   data.editions.length?data.editions.map(activityApplicationCard):
    node('div',{class:'card empty'},'現在、案内できる活動はありません。担当者からの案内をお待ちください。'));
  replace(app,createFold(cards).content);
  watchHomeAcceptance(data,publicCatalog);
 }catch(e){if(e.code==='MAINTENANCE'){renderMaintenance(e);return;}message(e.message);}
}
function navigationCard(classes, options, ...content) {
  const {href, external, onOpen, label}=options;
  const attributes={class:classes+' card-link'+(external?' card-link-external':'')};
  if (label) attributes['aria-label']=label;
  if (external) Object.assign(attributes,{target:'_blank',rel:'noopener noreferrer'});
  if (href) return node('a',{...attributes,href},...content,cardLinkIcon(external));
  if (onOpen) return node('button',{...attributes,type:'button',onclick:onOpen},...content,cardLinkIcon(false));
  return node('article',{...attributes,'aria-disabled':'true'},...content);
}

function cardLinkIcon(external) {
  return node('span',{class:'card-link-icon'+(external?' is-external':''),'aria-hidden':'true'},visualApp?visualIcon(external?'external':'chevron'):external?'↗':'');
}

function receptionBadge(label, open = false, closed = false) {
  return node('span',{class:'badge'+(open?' open':closed?' closed':'')},label);
}

function activityApplicationCard(e) {
  const closed = e.acceptance === 'ended';
  return navigationCard('card',{
    href:closed?null:boot.appUrl+'?page=activity_form&edition='+encodeURIComponent(e.id)
  },node('div',{class:'card-reception-header'},
    node('div',{},node('span',{class:'tag'},e.year+'年 · '+groups[e.group]),node('h2',{},e.name)),
    receptionBadge(acceptanceLabels[e.acceptance]||(e.isOpen?'受付中':'受付開始前'),e.isOpen,closed)),
    node('p',{},'開催日：'+editionDateLabel(e.eventDate,e.eventEnd,e.eventDates)),
    node('p',{class:'subtle'},dateText(e.openAt)+' ～ '+dateText(e.closeAt)));
}

function homeEditionCards(data,expanded=false,inline=false){
 const available=data.editions.filter(e=>
  e.isOpen===true ||
  e.acceptance==='upcoming' ||
  (e.acceptance==='ended' && Number.isFinite(e.nextChangeAt)))
  .sort((a,b)=>(a.eventDate||'9999').localeCompare(b.eventDate||'9999'));

 const grid=node('div',{class:'edition-grid'},
  available.length?available.map(activityApplicationCard):
  node('div',{class:'card empty'},'現在、案内できる活動はありません。'));

 if(inline){
  grid.classList.add('home-edition-cards');
  grid.dataset.homeInline='true';
  return grid;
 }

 const fold=createFold(grid,{expanded});
 fold.content.classList.add('home-edition-cards');
 return fold.content;
}

async function publicHome(data,camps,tentativeAttendance,activityBoard,readVersion){
 opsHomeLinks();loading();
 try{
  $('pageTitle').textContent='申込一覧';
  const cards=homeEditionCards(data,false,visualApp);
  const other=data.other.map(t=>t.appId==='room'?(visualApp?visualRoomEntries(t):roomHomeCard(t)):
   node('article',{class:'card'},node('h2',{},t.name),
    t.open?node('a',{class:'button',href:boot.appUrl+'?type='+encodeURIComponent(t.appId)},'申請フォームを開く'):
     node('p',{class:'muted'},t.closedMessage)));
  const survey=tentativeAttendanceHome(tentativeAttendance,readVersion);
  const archive=boot.activityVisibility?node('div',{},loadingCard('活動を読み込んでいます…')):null;
  const board=archive || activityBoardHome(activityBoard);
  let home;
  if (visualApp) {
   replace($('pageTitle'),node('span',{class:'visual-home-heading'},'ホーム'),
     node('span',{class:'visual-activities-heading'},'活動'));
   home=node('div',{class:'member-home visual-home'},
    visualBookingSection(other,data.externalLinks),
    survey,
    node('div',{id:'memberActivities',class:'visual-activities'},board,
      node('section',{class:'visual-applications'},
        node('h2',{class:'visual-applications-heading',style:'display:block'},'活動申込'),
        cards)));
  } else {
   home=node('div',{class:'member-home'},studioReservationSection(other,data.externalLinks),survey,board,
     node('section',{class:'home-activities',id:'memberActivities'},node('h2',{},'活動申込'),cards));
  }
  replace(app,home,dmHomeCard(camps));
  watchHomeAcceptance(data);
  let dashboard=data, applications=[];
  function refreshApplications() {
   const list=home.querySelector('.home-edition-cards');
   const ids=new Set(dashboard.editions.map(edition=>edition.id));
   const combined={...dashboard,editions:dashboard.editions.concat(applications.filter(edition=>!ids.has(edition.id)))};
   list.replaceWith(homeEditionCards(combined,list.dataset.foldExpanded==='true',visualApp));
   watchHomeAcceptance(combined);
  }
  window.oamApplyHomeSnapshot=snapshot=>{
   if (!home.isConnected || !snapshot?.dashboard || app.contains(document.activeElement) || $('modal').open) return false;
   dashboard=snapshot.dashboard;
   refreshApplications();
   accountInboxBadge(snapshot.inbox);
   return true;
  };
  if (archive) {
   async function loadArchive() {
    if (!archive.isConnected) return;
    replace(archive,loadingCard('活動を読み込んでいます…'));
    try {
     const result=await callGasApi('eventManagerApi','activityAccess',{op:'archive',query:''});
     if (!archive.isConnected) return;
     applications=result.applications;
     replace(archive,activityBoardHome(result.boards));
     archive.hidden=!result.boards.length;
     refreshApplications();
    } catch (error) {
     if (archive.isConnected) replace(archive,node('p',{role:'alert'},error.message),button('再読み込み',loadArchive));
    }
   }
   setTimeout(loadArchive,0);
  }
 }catch(e){
  if(e.code==='MAINTENANCE'){renderMaintenance(e);return;}
  replace(app,node('div',{class:'card'},node('h2',{},'初期設定を確認してください'),node('p',{},e.message)));
  console.error('[HOME ERROR]',e.stack || e);
 }
}

function visualBookingSection(roomCards,externalLinks=[]) {
 const studios=externalLinks.filter(link=>link?.name && /^https?:\/\//i.test(link.url||''));
 const studioPanel=node('div',{class:'visual-studio-links',id:'visualStudioLinks',hidden:true},
  studios.map(({name,url})=>navigationCard('card studio-card',{
   href:url,external:true,label:name+'（新しいタブで開きます）'
  },node('h3',{},name))));
 const studioCard=studios.length?node('button',{type:'button',class:'card visual-shortcut visual-booking',
  'aria-controls':studioPanel.id,'aria-expanded':'false',onclick:event=>{
   studioPanel.hidden=!studioPanel.hidden;
   event.currentTarget.setAttribute('aria-expanded',String(!studioPanel.hidden));
  }},visualIcon('headphones'),node('strong',{},'スタジオ予約'),
  node('span',{class:'visual-shortcut-caption'},'予約サイト',visualIcon('chevron'))):null;
 const room=roomCards.find(item=>item?.room && item.band);
 return node('section',{class:'visual-bookings','aria-label':'練習室予約'},
  node('div',{class:'visual-bookings-grid'},studioCard,room?.room),
  studios.length?studioPanel:null,room?.band,
  roomCards.filter(item=>item!==room));
}

function roomHomeCard(info){
 return node('article',{class:'card reservation-card'},
  node('h2',{},info.name||'ウィホ予約'),
  node('p',{class:'reservation-period'},
   node('span',{class:'reservation-period-label'},'受付期間：'),
   node('span',{class:'reservation-dates'},
    node('span',{},info.startDisplay||'未設定'),
    node('span',{},'～ '+(info.endDisplay||'未設定')))),
  node('p',{class:'reservation-status '+(info.open?'is-open':'is-closed')},info.open?'受付中':'受付停止中'),
  info.open?node('a',{class:'button reservation-link',href:boot.appUrl+'?page=member_schedule'},'予約状況確認'):
   node('p',{class:'reservation-closed-message'},info.closedMessage||'現在受付していません。')
 );
}

function studioReservationSection(roomCards=[],externalLinks=[]){
 const studios=(Array.isArray(externalLinks)?externalLinks:[]).filter(link=>link&&link.name&&/^https?:\/\//i.test(link.url||''));
 return node('section',{class:'studio-reservation','aria-label':'Studio Reservation'},
  node('h2',{},'Studio Reservation'),
  studios.length?node('div',{class:'studio-grid'},studios.map(({name,url})=>navigationCard('studio-card',{
   href:url,external:true,label:name+'（新しいタブで開きます）'
  },node('h3',{},name)))):null,
  node('div',{class:'studio-room-grid'},roomCards));
}

function renderMaintenance(info){opsHomeLinks();
 $('pageTitle').textContent='調整中';
 const room=info.roomAccess||boot.roomAccess;
 const extra=String(info.message||'').trim();
 const oldDefault='現在メンテナンス中です。しばらくしてから再度アクセスしてください。';
 replace(app,node('section',{class:'card maintenance-card'},
  node('div',{class:'maintenance-mark','aria-hidden':'true'},node('span'),node('span'),node('span')),
  node('h2',{},'調整中'),
  node('p',{class:'maintenance-message'},'後日公開予定です。'),
  extra&&extra!==oldDefault&&extra!=='後日公開予定です。'?node('p',{class:'muted subtle pre-wrap'},extra):null),
  studioReservationSection(room?[roomHomeCard(room)]:[],info.externalLinks||boot.externalLinks||[]));
}

let directorBundle=null,oversightActor='',oversightKey='',oversightBundle=null,oversightSelection=null;
let managementSession=null;
function directorLogin(){
 directorBundle=null;oversightKey='';oversightBundle=null;state.key='';state.records=[];state.actor='director';state.sequence++;replace($('printArea'));
 $('pageTitle').textContent='部長管理';message('');loadDirector();
}
async function loadDirector(){
 const seq=++state.sequence;loading();try{const data=await rpc('departmentBundle',{});if(seq!==state.sequence)return;directorBundle=data;state.actor=state.developerDepartments?'developer':'director';state.key='';renderDirector();}catch(e){if(seq!==state.sequence)return;directorAccessError(e);}
}
function managementButtons(actor){return node('div',{class:'management-grid'},(actor==='director'?['membership','camp','project','live','other']:['camp','project','other']).map(g=>button(groups[g]+'フォームを管理',()=>{state.actor=actor;state.group=g;state.key=actor==='director'?'':oversightKey;loadBundle();})));}
function renderDirector(){
 state.actor='director';state.key='';state.records=[];replace($('printArea'));$('pageTitle').textContent='部長管理';
 const cards=directorBundle.departments.map(d=>node('article',{class:'card'},node('span',{class:'tag'},d.keyConfigured?'管理キー設定済み':'管理キー未設定'),node('h2',{},d.label),node('p',{style:'overflow-wrap:anywhere'},'現在の管理キー：'+(d.currentKey||'未設定')),node('p',{},'担当者：'+(d.managerName||'未登録')),node('p',{},'学籍番号：'+(d.studentId||'未登録')),node('div',{class:'actions'},button('担当者・管理キーを設定',()=>editDepartment(d)))));
 replace(app,node('div',{class:'admin-top'},node('strong',{},'部長専用'),node('div',{class:'actions'},button('再読み込み',loadDirector))),
 node('div',{class:'card'},node('h2',{},'管理メニュー'),opsDirectorManagement()),
 node('h2',{},'担当者・管理キー'),node('p',{class:'muted'},'部長は指定されたGoogleアカウントで認証します。男副部長・女副部長はそれぞれの管理キーを使用します。'),node('div',{class:'edition-grid'},cards));
}
async function loadDeputy(key){
 const seq=++state.sequence;loading();try{const data=await rpc('managementSession',{actor:'deputy',key});if(seq!==state.sequence)return;managementSession=data;state.actor='deputy';state.key=key;oversightKey=key;state.roleLabel=data.label;state.records=[];replace($('printArea'));if(await opsAttendanceFromLink())return;renderDeputy();}catch(e){if(seq===state.sequence){state.group='deputy';login();message(e.message);}}
}
function renderDeputy(){
 state.actor='deputy';state.key=oversightKey;state.records=[];replace($('printArea'));$('pageTitle').textContent=managementSession.label+'管理';
 replace(app,node('div',{class:'admin-top'},node('strong',{},managementSession.label),button('ログアウト',()=>{clearMutationSession();oversightKey='';state.group='deputy';login();})),node('div',{class:'card'},node('h2',{},'フォーム・バンド管理'),opsDeputyManagement()),
 node('div',{class:'ops-deputy-responsibilities'}, managementSession.role==='deputy_male'?node('div',{class:'card'},node('h2',{},'校内Live'),node('div',{class:'deputy-single-action'},button('校内Liveフォームを管理',()=>{state.actor='deputy';state.group='live';state.key=oversightKey;loadBundle();},true))):null,
 managementSession.role==='deputy_male'?node('div',{class:'card'},node('h2',{},'学生部へのウィホ予約'),managementSession.studentAffairsLink&&managementSession.studentAffairsLink.url?node('div',{class:'deputy-single-action'},node('a',{class:'button',href:managementSession.studentAffairsLink.url,target:'_blank',rel:'noopener noreferrer'},'学生部へのウィホ予約')):node('p',{class:'muted'},'リンク準備中')):null),
 managementSession.roomReviewUrl?node('div',{class:'card'},node('h2',{},'ウィホ予約'),node('div',{class:'btn-row btn-section room-management-actions'},node('a',{class:'button',href:managementSession.roomReviewUrl,target:'_blank',rel:'noopener noreferrer'},'ウィホ管理'),node('a',{class:'button',href:managementSession.roomReviewUrl.replace('page=room_review','page=room_schedule_settings'),target:'_blank',rel:'noopener noreferrer'},'短縮日設定'))):null);
}
async function loadDirectorDesigner(){state.actor='director';state.key='';state.group='membership';await loadBundle();}

function editDepartment(d){
 const ids=String(d.studentId||'').split(','),name=input(d.managerName),student=input(d.studentId),student2=input(ids[1]||''),key=input('','password'),confirm=input('','password');student2.maxLength=32;student2.oninput=()=>student2.value=student2.value.toLowerCase();
 const emailPreview=node('p',{class:'subtle','aria-live':'polite'});const updateEmail=()=>{student.value=student.value.toLowerCase();const id=student.value.trim();emailPreview.textContent=id?'通知先：'+id.split(/[\s,、;]+/).filter(Boolean).map(x=>x+'@rikkyo.ac.jp').join('、'):'学籍番号を入力すると通知先を自動設定します。';};student.addEventListener('input',updateEmail);updateEmail();
 student.autocomplete='off';student.maxLength=2000;key.autocomplete='new-password';confirm.autocomplete='new-password';
 const generate=button('新しいキーを生成',()=>{key.value=uuid();confirm.value=key.value;});
 const reveal=button('入力したキーを表示',()=>{const show=key.type==='password';key.type=confirm.type=show?'text':'password';reveal.textContent=show?'キーを隠す':'入力したキーを表示';});
 const form=node('form',{},field('担当者名（複数の場合は読点で区切る）',name),field('学籍番号（複数の場合はカンマで区切る）',student),node('p',{},'現在の管理キー：'+(d.currentKey||'未設定')),emailPreview,field('新しい管理キー（変更時のみ）',key),field('新しい管理キー（確認）',confirm),node('div',{class:'actions'},generate,reveal),node('p',{class:'subtle'},'空欄なら現在の管理キーを維持します。12〜128文字で自由に設定できます。空白は使用できません。記号や数字の組み合わせは必須ではありません。'));
 const save=button('設定を保存',()=>{
  if(!form.reportValidity())return;
  if(key.value!==confirm.value){dialogError(new Error('確認用の管理キーが一致しません。'));return;}
  const department={id:d.id,revision:d.revision,managerName:name.value,studentId:student.value,newKey:key.value,confirmNewKey:confirm.value};
  const perform=async()=>{const result=await rpc('saveDepartment',{department,confirmKeyChange:!!department.newKey});$('modal').close();await loadDirector();message(result.message,true);};
  if(!key.value){if(!state.developerDepartments || window.confirm('担当者と権限を変更しますか？'))modalSave(save,perform);return;}
  const go=button('キーを変更して保存',()=>modalSave(go,perform),true);
  showDialog('管理キーを変更',node('div',{},node('p',{},d.label+'の古い管理キーは使用できなくなります。新しいキーを控え、担当者に共有してください。'),node('p',{},'担当者：'+(name.value||'未登録')+' / 学籍番号：'+(student.value||'未登録'))),[button('戻る',()=>editDepartment(Object.assign({},d,{managerName:name.value,studentId:d.id==='accounting'?[student.value,student2.value].join(','):student.value}))),go]);
 },true);
 showDialog(d.label+' — 担当者・管理キー',form,[save]);
}
async function openOversight(actor,key){
 oversightActor=actor;oversightKey=key;loading();
 try{oversightBundle=await rpc('oversightBundle',{actor,key});renderOversight();}catch(e){if(actor==='director'){if(state.developerPanel)developerAdminHome();else renderDirector();message(e.message);}else{login();message(e.message);}}
}
function oversightPayload(extra){return Object.assign({actor:oversightActor,key:oversightKey},extra||{});}
function oversightTop(){if(state.developerPanel)return opsTitle('全区分の名簿の閲覧・出力',developerAdminHome);return node('div',{class:'admin-top'},node('strong',{},'部長'+' — 名簿の閲覧・出力'),button(oversightActor==='director'?'部長管理へ戻る':'ログアウト',()=>{oversightKey='';oversightBundle=null;if(oversightActor==='director')renderDirector();else{clearMutationSession();login();}}));}
function renderOversight(){
 $('pageTitle').textContent=state.developerPanel?'開発者管理画面':'部長管理';
 const group=select(oversightBundle.groups.map(g=>[g.id,g.label]),'camp'),years=[...new Set(oversightBundle.editions.map(e=>String(e.year)))].sort().reverse(),year=select(years.map(y=>[y,y+'年']),years[0]||''),cards=node('div');
 function draw(){const g=group.value;year.disabled=g==='room';let content;
  if(g==='room'){const month=input(new Date().toISOString().slice(0,7),'month');content=node('div',{class:'card'},field('使用月',month),button('予約名簿を表示',()=>loadOversightRecords({group:g,month:month.value}),true));}
  else{const list=oversightBundle.editions.filter(e=>e.group===g&&String(e.year)===year.value);content=node('div',{class:'edition-grid'},list.length?list.map(e=>node('article',{class:'card'},node('span',{class:'tag'},e.year+'年 / '+e.periodCode),node('h2',{},e.name),e.archived?node('span',{class:'badge'},'非表示'):null,button('名簿を確認',()=>loadOversightRecords({group:g,editionId:e.id}),true))):node('p',{},'この条件の活動はありません。'));}
  replace(cards,content);
 }
 group.onchange=draw;year.onchange=draw;
 replace(app,oversightTop(),node('div',{class:'filters'},field('区分',group),field('開催年',year)),cards);draw();
}
async function loadOversightRecords(selection){
 loading();try{const data=await rpc('oversightRecords',oversightPayload(selection));oversightSelection=selection;renderOversightRecords(data);}catch(e){renderOversight();message(e.message);}
}
function renderOversightRecords(data){
 const query=input('');query.placeholder='氏名・学籍番号・受付IDなど';const host=node('div');
 function draw(){const list=data.records.filter(r=>!query.value||[r.id,...Object.values(r.answers)].join(' ').toLowerCase().includes(query.value.toLowerCase()));replace(host,node('p',{class:'subtle'},list.length+'件'),node('div',{class:'table-wrap'},node('table',{},node('thead',{},node('tr',{},['受付ID','状態',...data.fields.map(f=>f[1])].map(h=>node('th',{},h)))),node('tbody',{},list.map(r=>node('tr',{},node('td',{},r.id),node('td',{},statuses[r.status]||r.status),data.fields.map(f=>node('td',{},r.answers[f[0]]||''))))))));}
 query.oninput=draw;
 const csv=button('CSVを出力',()=>run(csv,async()=>downloadCsv(await rpc('oversightExport',oversightPayload(Object.assign({},oversightSelection,{query:query.value}))))));
 const pdf=button('一覧を見る',()=>run(pdf,()=>opsOpenPdf(oversightPayload(Object.assign({},oversightSelection,{query:query.value,oversight:true})))));
 replace(app,oversightTop(),button('← 区分・活動を選ぶ',renderOversight),node('div',{class:'card'},node('h2',{},data.title),node('p',{class:'muted'},'この画面は閲覧・出力専用です。'),node('div',{class:'filters'},field('名簿を検索',query)),node('div',{class:'actions'},csv,pdf)),host);draw();
}

function directorAccessError(e){directorBundle=null;replace(app,node('div',{class:'card'},node('h2',{},'部長アカウントを確認してください'),node('p',{},e.message),button('もう一度確認する',loadDirector,true)));}

async function editRoomReception(){
 message('');loading();try{const data=await rpc('roomReception',{key:oversightKey});renderDeputy();
 const start=input(data.start,'datetime-local'),end=input(data.end,'datetime-local'),enabled=input('','checkbox'),text=node('textarea',{rows:3});enabled.checked=data.enabled;text.value=data.message;
 const save=button('保存する',()=>modalSave(save,async()=>{const result=await rpc('saveRoomReception',{key:oversightKey,start:start.value,end:end.value,enabled:enabled.checked,message:text.value,revision:data.revision});$('modal').close();renderDeputy();message(result.message,true);}),true);
 showDialog('ウィホ予約の受付設定',node('div',{},field('受付開始（日本時間）',start),field('受付終了（日本時間）',end),node('label',{class:'check'},enabled,'予約を受け付ける'),field('受付停止時のメッセージ',text)),[save]);
 }catch(e){renderDeputy();message(e.message);}
}

const acceptanceLabels={upcoming:'受付開始前',open:'受付中',ended:'受付終了',paused:'受付停止中'};
let acceptanceTimer=null;
function stopAcceptanceWatch(){if(acceptanceTimer!==null){clearTimeout(acceptanceTimer);acceptanceTimer=null;}}
function watchAcceptanceBoundary(nextChangeAt,serverNow,callback){
 stopAcceptanceWatch();if(!Number.isFinite(nextChangeAt)||!Number.isFinite(serverNow))return;
 const offset=serverNow-Date.now();
 function arm(){const remaining=nextChangeAt-(Date.now()+offset);if(remaining<=0){acceptanceTimer=null;callback();return;}acceptanceTimer=setTimeout(arm,Math.min(remaining+30,2147483000));}
 arm();
}
function watchHomeAcceptance(data,callback=publicHome){
 const next=data.editions.map(e=>e.nextChangeAt).filter(n=>Number.isFinite(n)&&n>data.serverNow);
 if(next.length)watchAcceptanceBoundary(Math.min(...next),data.serverNow,callback);else stopAcceptanceWatch();
}

function opsDirectorManagement(){const grid=managementButtons('director');grid.className+=' ops-director-grid';grid.append(opsButton('会計 — 入金確認',opsAccountingOpen),opsButton('Live — バンド資料',opsLiveOpen),button('全区分の名簿を確認',()=>openOversight('director','')));return grid;}
function opsDeputyManagement(){const grid=managementButtons('deputy');grid.className+=' ops-deputy-grid';grid.append(opsButton('Live — バンド資料を管理',opsLiveOpen));return grid;}
// 運営画面。すべての更新はバージョンを照合して保存します。
function opsCall(op,extra){return rpc('ops',Object.assign({},authPayload(),extra||{},{op}));}
function opsButton(label,fn,primary){const b=button(label,()=>run(b,fn),primary);return b;}
function opsTable(heads,rows){return node('div',{class:'table-wrap'},node('table',{},node('thead',{},node('tr',{},heads.map(h=>node('th',{},h)))),node('tbody',{},rows.map(r=>node('tr',{},r.map(v=>node('td',{},v)))))));}
function opsBack(){if(state.developerPanel)return developerAdminHome();if(state.actor==='director')renderDirector();else if(state.actor==='deputy')renderDeputy();else{state.group=state.actor==='live_db'?'live_db':'accounting';login();}}
function opsTitle(title,back){if(state.developerPanel && (back===accountProfile || back===renderDirector))back=developerAdminHome;return node('div',{class:'admin-top'},node('h2',{},title),button('← 戻る',back,'btn-back'));}
async function opsStatsStart(e){const data=await opsCall('stats',{editionId:e.id,group:e.group});const target=input(data.meta.value.target||'','number');target.min=1;target.max=10000;target.required=true;const go=button('兼バン数を見る',()=>modalSave(go,async()=>{const d=await opsCall('saveStats',{editionId:e.id,group:e.group,target:Number(target.value),revision:data.meta.revision});$('modal').close();opsStatsView(d);}),true);showDialog('何組のバンドを採用する予定ですか？',node('div',{},field('採用予定数',target),node('p',{class:'subtle'},'判断用の目安です。バンドの削除・選抜は行いません。')),[go]);}
function opsStatsView(d){const e=d.edition,s=d.stats;const refresh=()=>opsStatsStart(e);replace(app,opsTitle(e.name+' — 兼バン数',renderDashboard),node('div',{class:'card'},node('div',{class:'actions'},node('span',{class:'badge'},'申込 '+s.bands.length+'組 / 採用予定 '+s.target+'組 / 超過 '+s.excess+'組'),opsButton('採用予定数を変更',refresh)),node('p',{class:'notice'},'同じ活動・取消以外の申込を集計します。同じ人が同じバンドで複数の楽器を担当しても1回です。氏名の表記が違うと別人、同姓同名は同一人物になります。「メンバーを確認」で同じ人の表記を統一し、別人には識別できる表記を付けてください。代表者名は演奏者として自動加算しません。'),node('h3',{},'一人ずつの兼バン数'),opsTable(['氏名','兼バン数','参加バンド'],s.people.map(p=>[p.name,p.count,p.bands.join('、')]))),node('div',{class:'card'},node('h3',{},'各バンドの平均兼バン数'),...s.bands.map(b=>node('div',{class:'ops-row '+(b.average>3?'ops-high':'')},node('div',{},node('strong',{},b.name),node('p',{},(b.average==null?'メンバー未確認':b.average.toFixed(2))+' / '+b.members.length+'人')),opsButton('メンバーを確認',async()=>{const text=textArea(b.members.join('\n'));const save=button('集計用メンバーを保存',()=>modalSave(save,async()=>{const updated=await opsCall('saveStats',{editionId:e.id,group:e.group,target:s.target,revision:d.meta.revision,bandId:b.id,members:text.value});$('modal').close();opsStatsView(updated);}),true);showDialog(b.name,node('div',{},field('氏名（1行に1人・楽器名は除く）',text),node('p',{class:'subtle'},'集計用の補正です。元の申込回答は書き換えません。')),[save]);})))));}
async function opsAttendanceCards(){const e=state.bundle.editions;replace(app,opsTitle('合宿 — 名簿確認',renderDashboard),node('div',{class:'edition-grid'},e.map(x=>node('article',{class:'card'},node('span',{class:'tag'},x.year+'年'),node('h2',{},x.name),opsButton('点呼する',()=>opsBusEdit(x),true)))));}
async function opsAttendanceOpen(e,bus=0) {
  const scope=profileMemoryScope_(accountUser), key='attendance:'+e.id;
  const version=backgroundAutoSaves.version(scope,key);
  const data=await opsCall('attendance',{editionId:e.id,group:'camp'});
  bus=Number(bus)||0;
  if (bus>data.busCount) throw Error('この号車は現在の設定にありません。全員の点呼から開き直してください。');
  const query=input(''), host=node('div'), count=node('p',{class:'badge'}), status=node('p',{role:'status'});
  const recheck=button('結果を再確認',()=>controller.check());
  const controls=new Map();
  let resetting=false;
  const controller=backgroundAutoSaves.bind(scope,key,data,attendanceAutosave(e.id),()=>refresh(),version);
  if (!controller) throw Error('ログイン状態を確認してください。');
  const visible=()=>controller.base().rows.filter(row=>!bus || row.bus===bus);
  const checked=row=>controller.patch(row.id).checked ?? row.checked;
  query.placeholder='氏名で検索';

  function refresh() {
    if (!host.isConnected) return;
    const blocked=activityAutoSaveLabels(controller,status,recheck);
    const rows=visible();
    count.textContent=(bus?bus+'号車':'全員')+'：'+rows.filter(row=>row.checked).length+' / '+rows.length+
      '人 確認済み'+(controller.busy()?'（保存前の変更あり）':'');
    for (const row of rows) {
      const control=controls.get(row.id);
      if (!control) continue;
      control.checkbox.checked=checked(row);
      control.checkbox.disabled=resetting || blocked || !data.canWrite;
      control.item.classList.toggle('ops-green',row.checked);
    }
    reset.disabled=resetting || controller.busy() || blocked;
  }

  function draw() {
    controls.clear();
    replace(host,visible().filter(row=>!query.value || row.name.includes(query.value)).map(row=>{
      const checkbox=input('','checkbox');
      checkbox.setAttribute('aria-label',row.name+'の出席');
      checkbox.setAttribute('data-oam-autosave','');
      const item=node('div',{class:'ops-row'},node('label',{class:'ops-person ops-attendance-person'},
        node('span',{},node('strong',{},row.name),!bus?node('small',{},row.bus+'号車'):null),checkbox));
      controls.set(row.id,{item,checkbox});
      checkbox.onchange=()=>controller.stage(row.id,{checked:checkbox.checked});
      return item;
    }));
    refresh();
  }

  function reload() {
    if (controller.status()==='unknown' || controller.status()==='checking') return controller.check();
    if (controller.draftCount() && !confirm('未保存の変更を破棄しますか？')) return;
    if (controller.status()==='pending') return;
    return opsCall('attendance',{editionId:e.id,group:'camp'}).then(next=>{
      controller.refresh(next);
      if (host.isConnected) draw();
    });
  }

  const reset=button('すべてのチェックを外す',async()=>{
    if (controller.busy() || !confirm((bus?bus+'号車':'全員')+'の点呼をリセットしますか？')) return;
    resetting=true;
    refresh();
    try {
      const latest=controller.base();
      const result=await opsCall('resetAttendance',{editionId:e.id,group:'camp',splitRevision:latest.splitRevision,
        bus,revision:latest.attendanceRevision});
      controller.refresh(result);
    } catch (error) { if (host.isConnected) message(error.message); }
    finally { resetting=false;refresh(); }
  });
  query.oninput=draw;
  replace(app,opsTitle(data.edition.name+' — 点呼',()=>{state.group='camp';loadBundle();}),node('div',{class:'card'},
    node('div',{class:'actions'},...(data.busCount===1?[0]:[0,...Array.from({length:data.busCount},(_,i)=>i+1)]).map(n=>
      opsButton(n?n+'号車 ('+data.rows.filter(row=>row.bus===n).length+'人)':'全員 ('+data.rows.length+'人)',()=>opsAttendanceOpen(e,n),n===bus))),
    count,field('検索',query),status,recheck,node('div',{class:'actions'},data.canWrite?reset:null,
      opsButton('再読み込み',reload),opsButton('バスの台数・振り分け',()=>{
        if (controller.busy()) throw Error('点呼の保存結果を確認してください。');
        return opsBusEdit(e);
      }),button('点呼リンクを共有',()=>opsBusLinks(e,data.busCount)))),host);
  draw();
}
async function opsBusEdit(e){const d=await opsCall('attendance',{editionId:e.id,group:'camp'}),num=input(d.busCount||1,'number');num.min=1;num.max=20;num.step=1;const go=button('次へ',()=>modalSave(go,async()=>{const count=Number(num.value);if(!Number.isInteger(count)||count<1||count>20)throw new Error('1〜20台で入力してください。');if(count===1){await opsCall('saveBus',{editionId:e.id,group:'camp',revision:d.splitRevision,rosterIds:d.rows.map(r=>r.id),count:1,assignments:Object.fromEntries(d.rows.map(r=>[r.id,1]))});await opsAttendanceOpen(e);$('modal').close();}else{$('modal').close();opsBusAssign(e,d,count);}}),true);showDialog('バスは何台ですか？',node('div',{},field('バスの台数',num,true),node('p',{},'1台の場合は全員の点呼を開きます。2台以上の場合は乗車するバスを振り分けます。台数を減らすと、なくなる号車の人は1号車へ戻ります。')),[go]);}
function opsBusAssign(e,d,busCount){const assigned=new Map(d.rows.map(r=>[r.id,r.bus<=busCount?r.bus:1])),query=input(''),host=node('div'),counts=node('p',{class:'badge'});function updateCounts(){counts.textContent=Array.from({length:busCount},(_,i)=>(i+1)+'号車 '+[...assigned.values()].filter(n=>n===i+1).length+'人').join(' ／ ');}function draw(){updateCounts();replace(host,d.rows.filter(r=>!query.value||r.name.includes(query.value)).map(r=>{const bus=select(Array.from({length:busCount},(_,i)=>[String(i+1),(i+1)+'号車']),String(assigned.get(r.id)));bus.setAttribute('aria-label',r.name+'の号車');bus.className='ops-bus-select';bus.onchange=()=>{assigned.set(r.id,Number(bus.value));updateCounts();};return node('div',{class:'ops-row'},node('strong',{},r.name),bus);}));}query.oninput=draw;const save=opsButton('振り分けを保存',async()=>{await opsCall('saveBus',{editionId:e.id,group:'camp',revision:d.splitRevision,rosterIds:d.rows.map(r=>r.id),count:busCount,assignments:Object.fromEntries(assigned)});await opsAttendanceOpen(e);opsBusLinks(e,busCount);},true);replace(app,opsTitle(e.name+' — バスの振り分け',()=>opsAttendanceOpen(e)),node('div',{class:'card'},node('p',{},'名前の右側のプルダウンで乗車する号車を選び、最後に保存してください。新しい申込は1号車です。'),counts,field('氏名で検索',query),save),host);draw();}

function opsBusLinks(e,busCount){const body=node('div',{},node('p',{},'各担当者にリンクを共有してください。閲覧には合宿または副部長の管理キーでログインが必要です。リンクにキーは含まれません。'));Array.from({length:busCount},(_,i)=>i+1).forEach(bus=>{const url=opsBusUrl(e,bus),box=input(url);box.readOnly=true;const copy=button('リンクをコピー',async()=>{try{await navigator.clipboard.writeText(url);copy.textContent='コピーしました';}catch(err){box.focus();box.select();message('リンクを選択しました。コピーしてください。');}});body.append(node('div',{class:'card'},node('h3',{},bus+'号車'),field('点呼リンク',box),copy));});showDialog('車両別の点呼リンク',body,[button('閉じる',()=>$('modal').close())]);}
async function opsAttendanceFromLink(){if(!boot.attendanceId)return false;const id=boot.attendanceId,bus=boot.attendanceBus;await opsAttendanceOpen({id},bus);boot.attendanceId='';return true;}



let opsAccountingCategory='camp';
async function opsAccountingOpen(){loading();const items=await opsCall('catalog');const categories={camp:'合宿',project:'企画 Live',membership:'入部',live_db:'Live',other:'その他'};const host=node('div');function draw(){replace(host,node('div',{class:'edition-grid'},items.filter(e=>e.group===opsAccountingCategory).map(e=>node('article',{class:'card'},node('span',{class:'tag'},e.year+'年'),node('h2',{},e.name),node('div',{class:'accounting-card-dates'},node('div',{},'開催日：'+(e.eventDate||'未設定')),node('div',{},'最終更新日：'+(e.updatedAt?displayTime(e.updatedAt):'未記録'))),opsButton('入金確認',()=>opsPaymentOpen(e.id),true)))));}replace(app,opsTitle('会計 — 入金確認',opsBack),node('nav',{class:'tabs'},Object.entries(categories).map(([g,n])=>button(n,()=>{opsAccountingCategory=g;draw();}))),host);draw();}
function opsFeeDialog(d,after){const r=d.roster,cfg=d.fees.value,controls={};const content=node('div',{},node('p',{},r.managedLive?'指定学年の部員一人あたりの金額を設定します。初回保存で対象名簿を確定します。':r.group==='project'?'兼バン数ごとの一人分の支払総額を設定します。':'一人分の支払額を設定します。'));const counts=r.group==='project'?[...new Set(r.rows.map(x=>x.count))].sort((a,b)=>a-b):['perPerson'];counts.forEach(n=>{const val=r.group==='project'?(cfg.rates||{})[n]:cfg.perPerson;const el=input(val==null?'':val,'number');el.min=0;el.step=1;el.required=true;controls[n]=el;content.append(field(n==='perPerson'?'一人あたり（円）':n+'バンド参加（円）',el));});const save=button('金額を保存',()=>modalSave(save,async()=>{const values={};for(const [n,el]of Object.entries(controls)){if(el.value.trim()===''||!Number.isInteger(Number(el.value))||Number(el.value)<0)throw new Error('金額を整数で入力してください。');values[n]=Number(el.value);}if(r.managedLive&&!Array.isArray(cfg.liveRoster)&&!confirm('現在の対象名簿 '+r.rows.length+'人を確定しますか？確定後は対象学年を変更できません。'))return;await opsCall('saveFees',{editionId:r.id,revision:d.fees.revision,config:r.group==='project'?{rates:values}:{perPerson:values.perPerson}});await after();$('modal').close();message('費用を保存し、金額を更新しました。',true);}),true);showDialog(r.name+' — 費用設定',content,[save]);}
async function opsPaymentOpen(id,prefetched,readVersion) {
  const scope=profileMemoryScope_(accountUser), key='payments:'+id;
  const version=readVersion ?? backgroundAutoSaves.version(scope,key);
  const initial=prefetched || await opsCall('payments',{editionId:id}), roster=initial.roster;
  const query=input(''), host=node('div'), status=node('p',{role:'status'}), controls=new Map(), selected=new Set();
  const expanded=new Set();
  const selection=node('p',{role:'status'});
  const bulk=button('選択した入金を一括確認',()=>{
    if (controller.busy() || ['unknown','checking','failed'].includes(controller.status())) return;
    const rows=controller.base().roster.rows.filter(row=>selected.has(row.id) && canSelect(row));
    if (!rows.length || !confirm(rows.length+'人の入金を確認済みにしますか？')) return;
    selected.clear();
    controller.stageMany(rows.map(row=>[row.id,{status:'paid'}]));
  },true);
  const recheck=button('結果を再確認',()=>controller.check());
  const controller=backgroundAutoSaves.bind(scope,key,initial,paymentAutosave(id),()=>refresh(),version);
  if (!controller) throw Error('ログイン状態を確認してください。');
  query.placeholder='氏名で検索';

  function canSelect(row) {
    return row.amount>0 && row.status!=='paid' && controller.patch(row.id).status!=='paid';
  }

  function refresh() {
    if (!host.isConnected) return;
    const blocked=activityAutoSaveLabels(controller,status,recheck);
    const rows=controller.base().roster.rows;
    for (const row of rows) {
      const eligible=canSelect(row);
      if (!eligible) selected.delete(row.id);
      const control=controls.get(row.id);
      if (!control) continue;
      const patch=controller.patch(row.id);
      control.checkbox.checked=(patch.status ?? row.status)==='paid';
      control.checkbox.disabled=blocked;
      control.pick.checked=selected.has(row.id);
      control.pick.disabled=blocked || !eligible;
      control.note.disabled=blocked;
      control.hasNotice.disabled=blocked;
      control.reconfirm.hidden=!row.changed;
      control.reconfirm.disabled=blocked || row.amount===null;
      const note=patch.note ?? row.note;
      if (control.note!==document.activeElement || blocked) control.note.value=note;
      control.state.textContent=row.changed?'金額変更・要確認':
        ({paid:'入金確認済み',notice:'状況あり'})[row.status] || '未確認';
      control.item.classList.toggle('ops-yellow',row.changed || row.status==='notice');
      control.item.classList.toggle('ops-green',row.status==='paid' && !row.changed);
    }
    const all=rows.filter(row=>controls.has(row.id) && canSelect(row));
    selectAll.disabled=blocked || !all.length;
    selectAll.checked=!!all.length && all.every(row=>selected.has(row.id));
    selectAll.indeterminate=!selectAll.checked && all.some(row=>selected.has(row.id));
    bulk.disabled=blocked || controller.busy() || !selected.size;
    selection.textContent='入金確認の選択：'+selected.size+'人';
  }

  const selectAll=input('','checkbox');
  selectAll.onchange=()=>{
    for (const row of controller.base().roster.rows) {
      if (!controls.has(row.id) || !canSelect(row)) continue;
      if (selectAll.checked) selected.add(row.id);
      else selected.delete(row.id);
    }
    refresh();
  };

  function draw() {
    controls.clear();
    function paymentRow(row) {
      const checkbox=input('','checkbox'), note=textArea(controller.patch(row.id).note ?? row.note);
      const pick=input('','checkbox');
      pick.setAttribute('aria-label',row.name+'を一括確認の対象にする');
      pick.onchange=()=>{if(pick.checked) selected.add(row.id);else selected.delete(row.id);refresh();};
      note.maxLength=1000;
      note.setAttribute('data-oam-autosave','');
      checkbox.setAttribute('data-oam-autosave','');
      checkbox.setAttribute('aria-label',row.name+'の入金確認');
      checkbox.onchange=()=>{
        if (checkbox.checked && row.amount===null) {
          checkbox.checked=false;
          message('先に費用を設定してください。');
          return;
        }
        controller.stage(row.id,{status:checkbox.checked?'paid':'unpaid'});
      };
      note.oninput=()=>controller.stage(row.id,{note:note.value.trim()},true);
      const hasNotice=button('△ 状況あり',()=>controller.stage(row.id,{status:'notice'}));
      const reconfirm=button('変更後の金額で入金確認',()=>controller.stage(row.id,{status:'paid',reconfirm:true}));
      const state=node('span');
      const amount=row.amount===null?'金額未設定':row.amount.toLocaleString()+'円';
      const item=node('details',{class:'ops-row profile-band-fold accounting-payment-row',open:expanded.has(row.id)},
        node('summary',{},node('strong',{},row.name),
          node('small',{},(roster.managedLive?'':row.count+'バンド / ')+amount+' / ',state)),
        node('div',{class:'profile-band-body'},
          node('div',{class:'btn-row'},node('label',{class:'ops-person'},checkbox,'入金確認'),
            node('label',{class:'ops-person'},pick,'一括確認の対象')),
          field('連絡・状況メモ（会計用）',note),
          node('div',{class:'btn-row'},hasNotice,reconfirm)));
      item.addEventListener('toggle',()=>{
        if (controls.get(row.id)?.item!==item) return;
        if (item.open) expanded.add(row.id);
        else expanded.delete(row.id);
      });
      controls.set(row.id,{item,state,checkbox,note,hasNotice,reconfirm,pick});
      return item;
    }
    const visible=controller.base().roster.rows.filter(row=>!query.value || row.name.includes(query.value));
    const people=visible.filter(row=>!row.playbackOnly), playback=visible.filter(row=>row.playbackOnly);
    replace(host,
      people.length?node('section',{},node('h3',{},playback.length?'出演者・その他':'入金名簿'),people.map(paymentRow)):null,
      playback.length?node('section',{},node('h3',{},'同期製作者のみ'),playback.map(paymentRow)):null,
      !visible.length?node('p',{class:'muted'},query.value?'該当する対象者がいません。':'入金名簿がありません。活動状況と参加費設定を確認してください。'):null);
    refresh();
  }

  function requireSettled() {
    if (controller.busy() || controller.status()==='failed') throw Error('入金記録の保存結果を確認してください。');
  }

  const billing=supportsActivityBilling(roster.group)?managementCard('参加費の試算・確定','wallet',()=>{
    requireSettled();
    return activityBillingDialog(id,()=>opsPaymentOpen(id));
  }):null;
  const fees=managementCard('費用設定','wallet',()=>{
    requireSettled();
    return opsFeeDialog(controller.base(),()=>opsPaymentOpen(id));
  });
  const reload=opsButton('再読み込み',async()=>{
    if (controller.status()==='unknown' || controller.status()==='checking') return controller.check();
    if (controller.status()==='pending') return;
    if (controller.draftCount() && !confirm('未保存の変更を破棄しますか？')) return;
    const latest=await opsCall('payments',{editionId:id});
    controller.refresh(latest);
    if (host.isConnected) {selected.clear();draw();}
  });
  const activity=managementCard('活動状況・バンド・備考','guitar',()=>showAccountingActivity(id,activity));
  const summary=managementCard('総表・計算内訳','calendar',()=>{
    const {roster,fees}=controller.base();
    const rows=roster.rows;
    showDialog(roster.name+' — 総表',accountingPaymentSummary(rows,fees.value.billing),
      [button('支払額一覧を別タブで開く',()=>opsPaymentPreview(controller.base()))]);
  });
  query.oninput=draw;
  replace(app,opsTitle(roster.name+' — 参加費・入金管理',opsAccountingOpen),node('div',{class:'card'},
    node('div',{class:'management-card-grid'},activity,billing,summary,
      initial.fees.value.billing||['live','camp_live'].includes(roster.group)?null:fees),
    node('div',{class:'actions finance-secondary'},reload,recheck),status,field('氏名で検索',query),
    node('label',{class:'ops-person'},selectAll,'表示中の未確認入金をすべて選択'),selection,bulk),host);
  draw();
  if (!roster.managedLive && !billing && !controller.busy() && (!initial.fees.revision || roster.rows.some(row=>row.amount===null))) {
    opsFeeDialog(initial,()=>opsPaymentOpen(id));
  }
}

function opsPaymentPreview({roster}) {
  const w=window.open('','_blank');
  if (!w) {message('新しいタブを許可してください。');return;}
  w.opener=null;
  const title=roster.name+' — 支払額一覧';
  w.document.title=title;
  const style=w.document.createElement('style');
  style.textContent='body{font:16px sans-serif;color:#252032;padding:24px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:12px;border-bottom:1px solid #E0DCE8}';
  w.document.head.append(style);
  const heading=w.document.createElement('h1');
  heading.textContent=title;
  w.document.body.append(heading);
  const note=w.document.createElement('p');
  const omitCount=roster.group==='camp' || roster.managedLive;
  note.textContent=(omitCount?'氏名・支払額の確認用。':'氏名・バンド数・支払額の確認用。')+'入金状態・個別メモは掲載しません。';
  w.document.body.append(note);
  const playback=roster.rows.filter(row=>row.playbackOnly);
  const groups=playback.length
    ? [['出演者・その他',roster.rows.filter(row=>!row.playbackOnly)],['同期製作者のみ',playback]]
    : [['',roster.rows]];
  for (const [label,rows] of groups) {
    if (!rows.length) continue;
    if (label) {
      const section=w.document.createElement('h2');
      section.textContent=label;
      w.document.body.append(section);
    }
    const table=opsTable(omitCount?['氏名','支払額']:['氏名','バンド数','支払額'],rows.map(row=>[
      row.name,...(omitCount?[]:[row.count]),row.amount===null?'未設定':row.amount.toLocaleString()+'円'
    ]));
    w.document.body.append(w.document.importNode(table,true));
  }
}
async function opsLiveOpen(){if(boot.lifecycle)return managedLiveOpen();return legacyLiveOpen();}
async function legacyLiveOpen(){loading();const items=await opsCall('liveList');replace(app,opsTitle('Live — バンド資料',boot.lifecycle?managedLiveOpen:opsBack),node('div',{class:'card'},node('p',{},'フォームを公開せず、バンド名と参加者を登録します。部長・副部長・Live担当者が編集し、会計は入金確認用の名簿として参照します。'),boot.lifecycle?null:button('活動を作成',()=>opsLiveEdit())),node('div',{class:'edition-grid'},items.map(e=>node('article',{class:'card'},node('span',{class:'tag'},e.value.year+'年'),node('h2',{},e.value.name),node('p',{},e.value.bands.length+'バンド'),button('バンド資料を編集',()=>opsLiveEdit(e),true)))));}
function opsLiveEdit(item){const v=item?item.value:{name:'',year:new Date().getFullYear(),bands:[]},name=input(v.name),year=input(v.year,'number'),bands=JSON.parse(JSON.stringify(v.bands)),host=node('div');function draw(){replace(host,bands.map((b,i)=>{const bn=input(b.name),members=textArea(b.members.join('\n'));bn.oninput=()=>b.name=bn.value;members.oninput=()=>b.members=members.value.split('\n');return node('div',{class:'card'},field('バンド名',bn),field('メンバー（1行に1人・同じ人は同じ表記）',members),button('このバンドを削除',()=>{if(confirm('このバンドを資料から削除しますか？')){bands.splice(i,1);draw();}},'danger'));}));}const save=button('資料を保存',()=>run(save,async()=>{await opsCall('saveLive',{editionId:item?.id,revision:item?.revision||'',value:{name:name.value,year:Number(year.value),bands}});await legacyLiveOpen();}),true);replace(app,opsTitle('Live — バンド資料を編集',()=>{if(confirm('未保存の編集を破棄して戻りますか？'))legacyLiveOpen();}),node('div',{class:'card'},field('活動名',name),field('開催年',year),node('div',{class:'actions'},button('バンドを追加',()=>{bands.push({id:uuid(),name:'',members:[]});draw();}),save)),host);draw();}
async function opsOpenPdf(payload){
 const w=window.open('','_blank');
 if(!w)throw new Error('一覧を開くため、新しいタブを許可してください。');
 w.opener=null;w.document.title='一覧を読み込み中';w.document.body.textContent='一覧を読み込んでいます…';
 try{
  const d=await rpc('ops',Object.assign({},payload,{op:'view'}));
  if(w.closed)return;
  w.document.open();w.document.write(d.html);w.document.close();w.document.title=d.title;
 }catch(e){if(!w.closed)w.document.body.textContent='一覧を表示できませんでした：'+e.message;throw e;}
}
let opsCancelActiveDrag=null;
function opsDragHandle(index,fields,changed,draw){
 const handle=button('',()=>{});
 handle.classList.add('ops-drag');
 handle.setAttribute('title','ドラッグして並べ替え');
 handle.setAttribute('aria-label','項目 '+(index+1)+'を移動。上下キーでも移動、Escapeで中止できます。');
 let drag=null;
 const reduced=()=>window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 function finish(commit){
  const d=drag;if(!d||d.phase!=='dragging')return;
  d.phase='dropping';cancelAnimationFrame(d.frame);
  const moved=commit&&d.target!==index;
  function cleanup(){
   if(d.cleaned)return;d.cleaned=true;clearTimeout(d.timer);cancelAnimationFrame(d.frame);
   d.ghost.remove();d.card.style.height=d.originalHeight;d.cards.forEach(c=>{c.style.transform='';c.classList.remove('ops-shifting','ops-drag-placeholder');});
   document.body.classList.remove('ops-is-dragging');handle.removeAttribute('aria-pressed');
   window.removeEventListener('keydown',d.keydown);window.removeEventListener('blur',d.blur);
   if(opsCancelActiveDrag===d.cancel)opsCancelActiveDrag=null;
   drag=null;
   if(!d.card.isConnected)return;
   if(moved){fields.splice(d.target,0,fields.splice(index,1)[0]);changed();draw();}
   document.querySelectorAll('.ops-drag')[moved?d.target:index]?.focus({preventScroll:true});
  }
  d.cancel=cleanup;opsCancelActiveDrag=cleanup;
  if(!commit||reduced()||!d.card.isConnected){cleanup();return;}
  const slot=d.card.getBoundingClientRect();
  d.ghost.classList.add('ops-drag-settling');
  d.ghost.style.transform='translate3d(0,'+(slot.top-d.originTop)+'px,0) scale(1)';
  d.ghost.addEventListener('transitionend',ev=>{if(ev.target===d.ghost&&ev.propertyName==='transform')cleanup();},{once:true});
  d.timer=setTimeout(cleanup,240);
 }
 function paint(){
  const d=drag;if(!d||d.phase!=='dragging')return;
  if(!d.card.isConnected){finish(false);return;}
  const edge=72,viewport=window.innerHeight;
  const step=d.y<edge?-Math.min(18,(edge-d.y)/4):d.y>viewport-edge?Math.min(18,(d.y-viewport+edge)/4):0;
  if(step)window.scrollBy(0,step);
  const scroll=window.scrollY;
  const center=d.y-d.grabY+d.height/2+scroll;
  let target=0;
  d.boxes.forEach((box,i)=>{if(i!==index&&center>box.top+box.height/2)target++;});
  d.target=target;
  d.cards.forEach((card,i)=>{
   let dy=0;
   if(i===index){dy=target>index?d.boxes[target].top+d.boxes[target].height-d.height-d.boxes[index].top:d.boxes[target].top-d.boxes[index].top;}
   else if(target>index&&i>index&&i<=target)dy=-d.extent;
   else if(target<index&&i>=target&&i<index)dy=d.extent;
   card.style.transform='translate3d(0,'+dy+'px,0)';
  });
  d.ghost.style.transform='translate3d(0,'+(d.y-d.grabY-d.originTop)+'px,0) scale(1.012)';
  d.frame=requestAnimationFrame(paint);
 }
 handle.onkeydown=e=>{
  if(drag){if(e.key==='Escape'){e.preventDefault();finish(false);}return;}
  if(!['ArrowUp','ArrowDown'].includes(e.key))return;
  e.preventDefault();const next=index+(e.key==='ArrowUp'?-1:1);
  if(next<0||next>=fields.length)return;
  fields.splice(next,0,fields.splice(index,1)[0]);changed();draw();document.querySelectorAll('.ops-drag')[next]?.focus();
 };
 handle.onpointerdown=e=>{
  if(e.button!==0||e.isPrimary===false)return;
  if(opsCancelActiveDrag)opsCancelActiveDrag();
  if(!handle.isConnected)return;
  e.preventDefault();handle.focus({preventScroll:true});
  const card=handle.closest('.field-card'),cards=Array.from(card.parentNode.children).filter(el=>el.classList.contains('field-card'));
  const rect=card.getBoundingClientRect(),scroll=window.scrollY;
  const boxes=cards.map(c=>{const r=c.getBoundingClientRect();return {top:r.top+scroll,height:r.height};});
  const gap=index+1<boxes.length?boxes[index+1].top-boxes[index].top-rect.height:parseFloat(getComputedStyle(card).marginBottom)||0;
  const ghost=card.cloneNode(true);
  ghost.removeAttribute('id');ghost.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
  ghost.setAttribute('aria-hidden','true');ghost.inert=true;ghost.classList.add('ops-drag-ghost');
  Object.assign(ghost.style,{position:'fixed',left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',margin:'0',transform:'translate3d(0,0,0) scale(1.012)'});
  const originals=card.querySelectorAll('input,textarea,select');ghost.querySelectorAll('input,textarea,select').forEach((el,i)=>{el.value=originals[i].value;el.checked=originals[i].checked;});
  document.body.appendChild(ghost);
  const originalHeight=card.style.height;card.style.height=rect.height+'px';
  cards.forEach(c=>c.classList.add('ops-shifting'));card.classList.add('ops-drag-placeholder');
  document.body.classList.add('ops-is-dragging');handle.setAttribute('aria-pressed','true');
  drag={card,cards,boxes,ghost,originalHeight,phase:'dragging',height:rect.height,extent:rect.height+gap,originTop:rect.top,grabY:e.clientY-rect.top,y:e.clientY,target:index,pointerId:e.pointerId,frame:0};
  const d=drag;d.cancel=()=>finish(false);d.keydown=ev=>{if(ev.key==='Escape'){ev.preventDefault();finish(false);}};d.blur=()=>finish(false);
  opsCancelActiveDrag=d.cancel;window.addEventListener('keydown',d.keydown);window.addEventListener('blur',d.blur);
  handle.setPointerCapture(e.pointerId);d.frame=requestAnimationFrame(paint);
 };
 handle.onpointermove=e=>{if(drag&&drag.phase==='dragging'&&e.pointerId===drag.pointerId){e.preventDefault();drag.y=e.clientY;}};
 handle.onpointerup=e=>{if(drag&&e.pointerId===drag.pointerId){drag.y=e.clientY;cancelAnimationFrame(drag.frame);paint();finish(true);}};
 handle.onpointercancel=e=>{if(drag&&e.pointerId===drag.pointerId)finish(false);};
 handle.onlostpointercapture=()=>finish(false);
 return handle;
}
function opsHomeLinks(){const link=$('homeLink');link.hidden=true;let nav=$('opsHomeNav');if(!nav){nav=node('nav',{id:'opsHomeNav',class:'actions'},node('a',{href:boot.appUrl+'?page=admin'},'管理者用'),node('a',{href:boot.appUrl+'?page=director_admin'},'部長管理'));link.parentNode.append(nav);}}

function opsBusUrl(e,bus){return boot.appUrl+'?page=admin&attendance='+encodeURIComponent(e.id)+'&bus='+bus;}

async function managedLiveOpen(){
 const pending=loadingCard('Live活動を読み込んでいます…');replace(app,opsTitle('Live管理',opsBack),pending);
 try{const items=await opsCall('managedLiveList');if(!pending.isConnected)return;
  replace(app,opsTitle('Live管理',opsBack),node('section',{class:'card'},node('div',{class:'btn-row'},opsButton('活動を作成',()=>managedLiveEdit(),true),button('旧Liveバンド資料',legacyLiveOpen))),node('div',{class:'edition-grid'},items.map(e=>node('article',{class:'card'},node('span',{class:'tag'},e.year+'年'),node('h2',{},e.name),node('p',{},e.eventDate?editionDateLabel(e.eventDate,e.eventEnd):'開催日未定'),node('p',{class:'muted'},e.count+'バンド / '+({draft:'Web非公開',published:'Web公開中',archived:'Webアーカイブ'})[e.boardStatus]),node('p',{},'会計対象：'+(e.targetGrades.length?e.targetGrades.map(g=>g+'年生').join('、'):'未設定')+(e.feeLocked?'（確定済み）':'')),node('div',{class:'actions'},button('活動設定',()=>managedLiveEdit(e)),button('バンドリスト管理',()=>bandList({managedEditionId:e.id})),button('Web管理',()=>activityBoardManage(managedLiveOpen,e.id)))))));
 }catch(e){if(pending.isConnected)replace(pending,node('p',{role:'alert'},e.message),opsButton('再読み込み',managedLiveOpen));}
}
function managedLiveEdit(old){
 const e=old||{},id=e.id||uuid(),name=input(e.name||''),year=input(e.year||new Date().getFullYear(),'number'),start=input(e.eventDate||'','date'),end=input(e.eventEnd||'','date'),life=select([['active','開催予定'],['ended','手動終了'],['cancelled','開催中止']],e.lifecycle||'active');
 const grades=[1,2,3,4].map(g=>{const el=input('','checkbox');el.checked=(e.targetGrades||[]).includes(g);el.disabled=!!e.feeLocked;return [g,el];});
 const confirmRange=input('','checkbox');
 const save=opsButton('活動を保存',async()=>{
  if(life.value!=='active'&&life.value!==e.lifecycle&&!confirm('開催を終了・中止しますか？未開始のウィホ予約は取り消されます。'))return;
  await opsCall('saveManagedLive',{editionId:id,revision:e.revision||'',value:{name:name.value,year:Number(year.value),eventDate:start.value,eventEnd:end.value,lifecycle:life.value,targetGrades:grades.filter(([,el])=>el.checked).map(([g])=>g),confirmRange:confirmRange.checked,confirmEnd:true}});await managedLiveOpen();message('活動を保存しました。',true);
 },true);
 replace(app,opsTitle('Live活動設定',managedLiveOpen),node('section',{class:'card'},field('活動名',name,true),field('開催年',year,true),field('開催開始日（未定は空欄）',start),field('開催終了日',end),field('開催状態',life),node('label',{class:'check'},confirmRange,'既存予約を確認して日程を変更する'),node('h3',{},'会計対象学年（任意）'),...grades.map(([g,el])=>node('label',{class:'check'},el,g+'年生')),node('p',{class:'muted'},'未選択でも活動を作成できます。兼バン数は使用しません。費用設定の保存時に対象名簿を確定します。'),node('p',{class:'muted'},'Web管理は新規作成時に非公開で自動登録します。'),save));
}

// 合宿・会計拡張：既存ログインと同じ権限情報を送信します。
function dmCall(op,extra={}){return rpc('domainMaintenance',{...authPayload(),...extra,op});}
const dmDashboard=renderDashboard;renderDashboard=function(){dmDashboard();if(state.group==='camp'){const links=node('div',{class:'dm-camp-admin-actions'}),box=node('div',{class:'card'},node('h2',{},'合宿スタ予約'),links);state.bundle.editions.filter(e=>!e.archived).forEach(e=>links.append(opsButton(e.name+' — 予約設定',()=>dmRoomSettings(e))));app.append(box);}};
function dmHomeCard(camps){return camps.length?node('section',{class:'card dm-camp-home'},node('h2',{},'合宿スタ予約'),node('div',{class:'actions'},...camps.map(e=>opsButton(e.name,()=>dmRoomLogin(e),true)))):null;}
async function dmRoomSettings(e){const d=await dmCall('rooms',{editionId:e.id}),rooms=textArea((d.value.rooms||[]).join('\n')),slots=textArea((d.value.slots||[]).join('\n')),password=input('','password'),pub=input('','checkbox');pub.checked=d.value.published;const save=opsButton('設定を保存',async()=>{await dmCall('saveRooms',{editionId:e.id,revision:d.revision,rooms:rooms.value.split('\n').map(x=>x.trim()).filter(Boolean),slots:slots.value.split('\n').map(x=>x.trim()).filter(Boolean),password:password.value,published:pub.checked});await dmRoomSettings(e);message('保存しました。');},true);
 replace(app,opsTitle(e.name+' — 練習室設定',renderDashboard),node('div',{class:'card'},field('部屋名（1行に1室・最大30室）',rooms),node('p',{class:'subtle'},'入力した行数が部屋数です。'),field('使用できる開始日時（1行に1枠）',slots),node('p',{class:'subtle'},'例：2026-12-20T10:00　各枠は開始から1時間です（日本時間）。'),field('予約パスワード（8文字以上）',password),node('p',{class:'subtle'},d.value.hasPassword?'設定済み。変更しない場合は空欄にしてください。':'合宿参加者にだけ共有してください。'),node('label',{},pub,' ホームに公開する'),save),node('div',{class:'card'},node('h2',{},'予約一覧'),...d.bookings.map(b=>node('div',{class:'ops-row camp-booking-row'},node('div',{},node('strong',{},b.room+' / '+b.start.replace('T',' ')),node('p',{},b.band+' — '+b.name)),opsButton('取消',async()=>{if(!confirm('この予約を取り消しますか？'))return;await dmCall('cancelBooking',{editionId:e.id,id:b.id});await dmRoomSettings(e);})))));}
function dmRoomLogin(e){const pw=input('','password');replace(app,opsTitle(e.name+' — 練習室予約',publicHome),node('div',{class:'card login-panel'},field('合宿の予約パスワード',pw,true),opsButton('予約表を開く',()=>dmRoomView(e,pw.value),true)));}
async function dmRoomView(e,password,existing,selected){
 const d=existing || await dmCall('roomView',{editionId:e.id,password});
 const tabs=d.dates?.length?d.dates:null;
 const days=tabs?[selected||tabs[0]]:[...new Set(d.slots.map(s=>s.slice(0,10)))].sort(),times=[...new Set(d.slots.map(s=>s.slice(11,16)))].sort(),valid=new Set(d.slots);
 function choose(room,start){
  const name=input(''),band=input('');
  showDialog('合宿スタ予約',node('div',{},node('p',{class:'camp-selection'},room+' / '+start.slice(0,10)+' '+start.slice(11,16)+'（1時間）'),field('申込者の氏名',name,true),field('バンド名',band,true)),[
   opsButton('戻る',()=>$('modal').close()),
   opsButton('予約を確定',async()=>{
    if(!name.value.trim()||!band.value.trim())throw Error('氏名とバンド名を入力してください。');
    await dmCall('book',{editionId:e.id,password,name:name.value.trim(),band:band.value.trim(),room,start});
    $('modal').close();await dmRoomView(e,password);
   },true)
  ]);
 }
 const table=dmBookingTable(['時間',...days.map(day=>Number(day.slice(5,7))+'月'+Number(day.slice(8,10))+'日')],times.map(time=>[time,...days.map(day=>{
  const start=day+'T'+time;if(!valid.has(start))return node('span',{class:'muted'},'—');
  return node('div',{class:'camp-room-options'},...d.rooms.map(room=>{
   const booked=d.bookings.find(b=>b.room===room&&b.start===start);
   return node('button',{type:'button',class:'camp-room-choice '+(booked?'is-booked':'is-free'),'aria-label':day+' '+time+' '+room+' '+(booked?'予約済み '+booked.band:'空き'),onclick:()=>booked?showDialog('予約済み',node('div',{},node('p',{},room+' / '+day+' '+time),node('p',{},booked.band)),[opsButton('閉じる',()=>$('modal').close())]):choose(room,start)},node('strong',{},room));
  }));
 })]));
 table.classList.add('camp-date-grid');
 replace(app,opsTitle(e.name+' — 合宿スタ予約',publicHome),node('section',{class:'card camp-reservation'},node('div',{class:'camp-booking-toolbar'},node('p',{},'空いている部屋を選択してください。1枠1時間・先着順です。'),opsButton('再読み込み',()=>dmRoomView(e,password))),node('p',{class:'camp-room-legend'},node('span',{class:'free'},'緑：空き'),node('span',{class:'booked'},'赤：予約済み')),tabs?.length>1?node('nav',{class:'tabs'},...tabs.map(day=>{
 const tab=button(day.slice(5),()=>dmRoomView(e,password,d,day));
 tab.classList.toggle('active',days[0]===day);return tab;
 })):null,table));
}
const dmOldPayment=opsPaymentOpen;opsPaymentOpen=async function(id){
  const version=backgroundAutoSaves.version(profileMemoryScope_(accountUser),'payments:'+id);
  const d=await opsCall('payments',{editionId:id});
  if(d.roster.group==='camp')return dmFinanceView(id);
  return dmOldPayment(id,d,version);
};
async function dmFinanceView(id){loading();const d=await dmCall('finance',{editionId:id}),total=input(d.total===null?'':d.total,'number'),summary=node('div',{class:'dm-metrics'}),host=node('div'),people={};total.min=0;d.rows.forEach(r=>people[r.id]={...r});let dirty=false;function sums(){const n=d.rows.length,t=total.value===''?null:Number(total.value),u=t!==null&&n?Math.floor(t/n/100)*100:null;replace(summary,node('div',{class:'card'},node('small',{},'対象人数'),node('h2',{},n+'人')),node('div',{class:'card'},node('small',{},'1人あたり'),node('h2',{},u===null?'未設定':u.toLocaleString()+'円')),node('div',{class:'card'},node('small',{},'使用する部費'),node('h2',{},u===null?'未設定':(t-u*n).toLocaleString()+'円')));}
 total.oninput=()=>{dirty=true;sums();};function leave(){if(dirty&&!confirm('未保存の変更を破棄しますか？'))return;opsAccountingOpen();}
 const tailEnabled=input('','checkbox'),tailAmount=input(d.rows[0]?.balance||0,'number');tailEnabled.checked=d.rows.some(r=>r.balance>0);tailAmount.disabled=!tailEnabled.checked;tailEnabled.onchange=()=>{dirty=true;tailAmount.disabled=!tailEnabled.checked;};tailAmount.oninput=()=>{dirty=true;};const save=opsButton('保存',async()=>{if(total.value==='')throw Error('総額を入力してください。');const commonBalance=tailEnabled.checked?Number(tailAmount.value):0;if(!Number.isSafeInteger(commonBalance)||commonBalance<0)throw Error('後金を確認してください。');Object.values(people).forEach(p=>{p.balance=commonBalance;if(!commonBalance)p.balancePaid=false;});await dmCall('saveFinance',{editionId:id,revision:d.revision,total:Number(total.value),ids:d.rows.map(r=>r.id),people});dirty=false;await dmFinanceView(id);message('保存しました。');},true);
 function checkbox(v,fn){const b=input('','checkbox');b.checked=v;b.onchange=()=>{dirty=true;fn(b.checked);};return b;}
 replace(host,opsTable(['氏名','費用','入金確認','確認日時','支払方法','後金','後金徴収日','後金確認'],d.rows.map(r=>{const p=people[r.id],method=select([['','未設定'],['現金','現金'],['銀行振込','銀行振込'],['その他','その他']],r.method),balance=input(r.balance,'number'),date=input(r.balanceDate,'date');method.onchange=()=>{dirty=true;p.method=method.value;};balance.oninput=()=>{dirty=true;p.balance=Number(balance.value);};date.onchange=()=>{dirty=true;p.balanceDate=date.value;};return [r.name,r.amount===null?'未設定':r.amount+'円',checkbox(r.paid,x=>p.paid=x),r.confirmedAt||'—',method,node('span',{},r.balance+'円'),date,checkbox(r.balancePaid,x=>p.balancePaid=x)];})));
 replace(app,opsTitle(d.name+' — 会計',leave),node('div',{class:'actions batch-bar finance-save'},save),summary,node('div',{class:'card'},node('p',{class:'notice'},d.group==='camp'?'合宿担当者が「確認済み」にした申込だけを表示しています。':'活動の参加名簿を表示しています。'),field('総金額（円）',total),node('label',{class:'check'},tailEnabled,' 後金あり'),field('共通の後金（1人あたり・円）',tailAmount),node('p',{class:'subtle'},'1人あたりの金額は百円単位で切り捨て、差額を部費で補います。人数が変わると再計算されます。'),node('div',{class:'actions finance-secondary'},opsButton('公開用の一覧を見る',()=>{if(dirty)throw Error('先に変更を保存してください。');dmPublicList(d);}),opsButton('参加者に費用をメール送信',async()=>{if(dirty)throw Error('先に変更を保存してください。');if(!confirm(d.rows.length+'人に保存済みの費用を送信します。同じ保存版の再送は行いません。'))return;const r=await dmCall('sendMail',{editionId:id,revision:d.revision});message(r.sent+'件送信・'+r.skipped+'件送信済み／確認待ち');}))),node('div',{class:'card'},host));sums();}
function dmPublicList(d){const w=window.open('','_blank');if(!w)throw Error('新しいタブを許可してください。');w.opener=null;const doc=w.document;doc.title=d.name+' — 費用一覧';doc.body.innerHTML='';const style=doc.createElement('style');style.textContent='body{font:15px sans-serif;padding:32px;color:#172e3a}table{border-collapse:collapse;width:100%}th,td{padding:12px;border-bottom:1px solid #cadce5;text-align:left}th{background:#e8f1f5}@page{size:A4 landscape}';doc.head.append(style);function el(tag,text){const n=doc.createElement(tag);n.textContent=text;return n;}doc.body.append(el('h1',d.name+' — 費用一覧'));const t=doc.createElement('table'),heads=doc.createElement('tr');['氏名','金額','支払状況','確認日時','支払方法','後金','後金徴収日','後金確認'].forEach(h=>heads.append(el('th',h)));t.append(heads);d.rows.forEach(r=>{const tr=doc.createElement('tr');[r.name,r.amount===null?'未設定':r.amount+'円',r.paid?'支払済み':'未確認',r.confirmedAt||'—',r.method||'—',r.balance+'円',r.balanceDate||'—',r.balancePaid?'確認済み':'未確認'].forEach(v=>tr.append(el('td',v)));t.append(tr);});doc.body.append(t);}

const dmPerformanceDashboard=renderDashboard;renderDashboard=function(){dmPerformanceDashboard();if(state.group==='camp'&&(state.actor===''||!state.actor||state.actor==='director'))app.append(node('section',{class:'card'},node('h2',{},'合宿live'),node('div',{class:'dm-camp-admin-actions'},opsButton('合宿liveフォームを管理',async()=>{state.group='camp_live';await loadBundle();}))));if(state.group==='camp_live')app.prepend(node('div',{class:'actions'},opsButton('← 合宿管理',async()=>{state.group='camp';await loadBundle();})));};

function dmBookingTable(headers,rows){const table=opsTable(headers,rows);table.classList.add("camp-booking-scroll");table.setAttribute("tabindex","0");table.setAttribute("aria-label","練習室の予約状況。縦横にスクロールできます。");return table;}

function dmRangePicker(first,last,onChange){let start=first,end=last,month=new Date((first||new Date().toISOString().slice(0,10)).slice(0,7)+'-01T00:00:00Z');const host=node('div',{class:'dm-calendar'}),caption=node('p');function draw(){const year=month.getUTCFullYear(),m=month.getUTCMonth(),days=new Date(Date.UTC(year,m+1,0)).getUTCDate(),grid=node('div',{class:'dm-days'});['日','月','火','水','木','金','土'].forEach(x=>grid.append(node('small',{},x)));for(let i=0;i<month.getUTCDay();i++)grid.append(node('span'));for(let i=1;i<=days;i++){const date=year+'-'+String(m+1).padStart(2,'0')+'-'+String(i).padStart(2,'0'),b=button(String(i),()=>{if(!start||end){start=date;end='';}else if(date<start){end=start;start=date;}else end=date;draw();onChange(start,end);});b.className='dm-day'+(date===start||date===end?' selected':start&&end&&date>start&&date<end?' between':'');b.setAttribute('aria-label',date);grid.append(b);}replace(host,node('div',{class:'dm-calendar-head'},button('‹',()=>{month=new Date(Date.UTC(year,m-1,1));draw();}),node('strong',{},year+'年 '+(m+1)+'月'),button('›',()=>{month=new Date(Date.UTC(year,m+1,1));draw();})),grid,caption);caption.textContent=(start||'開始日を選択')+' ～ '+(end||'終了日を選択');}draw();return host;}
function dmHourWheel(value,label,end){const options=Array.from({length:end?25:24},(_,i)=>[String(i).padStart(2,'0')+':00',String(i).padStart(2,'0')+':00']),s=select(options,value);s.className='dm-hour-select';s.setAttribute('aria-label',label);return s;}
const dmSettingsPrior=dmRoomSettings;
dmRoomSettings=async function(e){const d=await dmCall('rooms',{editionId:e.id}),slots=d.value.slots||[],rooms=textArea((d.value.rooms||[]).join('\n')),password=input('','password'),pub=input('','checkbox');pub.checked=d.value.published;let from=slots[0]?.slice(0,10)||'',to=slots.at(-1)?.slice(0,10)||'',changed=false;const times=slots.map(x=>Number(x.slice(11,13))),start=dmHourWheel(String(times.length?Math.min(...times):9).padStart(2,'0')+':00','開始時間',false),end=dmHourWheel(String(times.length?Math.max(...times)+1:18).padStart(2,'0')+':00','終了時間',true),notice=node('p',{class:'subtle'});start.onchange=end.onchange=()=>{changed=true;};if(boot.lifecycle){from=e.eventDate||'';to=e.eventEnd||from;}
 const calendar=boot.lifecycle?node('p',{},editionDateLabel(from,to)):dmRangePicker(from,to,(a,b)=>{from=a;to=b;changed=true;});const save=opsButton('設定を保存',async()=>{let generated=slots;if(changed||!slots.length){if(!from||!to)throw Error('開始日と終了日を選択してください。');const count=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1,a=Number(start.value.slice(0,2)),b=Number(end.value.slice(0,2));if(count<1||count>31||b<=a)throw Error('期間は31日以内、終了時間は開始時間より後にしてください。');generated=[];for(let day=0;day<count;day++)for(let hour=a;hour<b;hour++)generated.push(new Date(Date.parse(from)+day*86400000).toISOString().slice(0,10)+'T'+String(hour).padStart(2,'0')+':00');}await dmCall('saveRooms',{editionId:e.id,revision:d.revision,rooms:rooms.value.split('\n').map(x=>x.trim()).filter(Boolean),slots:generated,password:password.value,published:pub.checked});await dmRoomSettings(e);message('保存しました。');},true);notice.textContent=boot.lifecycle?'開催日程は活動設定で変更できます。':'開始日と終了日を順に選択してください。同じ日を2回選ぶと1日だけ設定できます。時間は毎日共通・1枠1時間です。既存の個別枠は日時を変更するまで維持します。';replace(app,opsTitle(e.name+' — 練習室設定',renderDashboard),node('div',{class:'card dm-settings'},field('部屋名（1行に1室）',rooms),node('div',{class:'dm-schedule-grid'},node('section',{},node('h3',{},'日付の範囲'),calendar),node('section',{},node('h3',{},'毎日の使用時間'),node('div',{class:'dm-time-pair'},field('開始時間',start),field('終了時間',end)),notice)),field('予約パスワード（変更時のみ入力）',password),node('label',{class:'check'},pub,' ホームに公開する'),node('div',{class:'actions dm-save'},save)),node('div',{class:'card'},node('h2',{},'予約一覧'),...d.bookings.map(b=>node('div',{class:'ops-row camp-booking-row'},node('div',{},node('strong',{},b.room+' / '+b.start.replace('T',' ')),node('p',{},b.band+' — '+b.name)),opsButton('取消',async()=>{if(confirm('この予約を取り消しますか？')){await dmCall('cancelBooking',{editionId:e.id,id:b.id});await dmRoomSettings(e);}})))));};


function bandCall(op,p={}){return rpc('bands',{...authPayload(),...p,op});}
const bandHome=publicHome;publicHome=async function(){await bandHome();app.append(node('div',{class:'card'},node('h2',{},'バンド登録'),node('p',{},'ウィホのバンド練・追加予約には、バンドの登録が必要です。'),opsButton('バンドを登録',()=>bandForm(),true)));};
for(const name of []){}
const bandDirector=renderDirector;renderDirector=function(){bandDirector();app.append(node('div',{class:'card'},opsButton('バンドリスト管理',bandList)));};
const bandDeputy=renderDeputy;renderDeputy=function(){bandDeputy();app.append(node('div',{class:'card'},opsButton('バンドリスト管理',bandList)));};
const bandDashboard=renderDashboard;renderDashboard=function(){bandDashboard();if(state.group==='project')app.append(node('div',{class:'card'},opsButton('バンドリスト管理',bandList)));};
const bandLive=opsLiveOpen;opsLiveOpen=async function(){await bandLive();app.append(node('div',{class:'card'},opsButton('バンドリスト管理',bandList)));};
roomHomeCard=function(info){return node('article',{class:'card reservation-card'},node('h2',{},'ウィホ予約'),node('div',{class:'actions'},node('a',{class:'button',href:boot.appUrl+'?type=room'},'予約する'),node('a',{class:'button',href:boot.appUrl+'?page=member_schedule'},'予約カレンダー')));};

// Keep each part in the editable roster. Count and list distinct people.
function bandExplicitPeople_(members) {
  const byName = new Map();
  const entries = members.map(member => {
    const name = String(member.name || '').trim();
    const key = name.normalize('NFKC').replace(/\s+/g,'').toLowerCase();
    const id = String(member.studentId || '').trim().toLowerCase();
    if (key && id) {
      if (!byName.has(key)) byName.set(key,new Set());
      byName.get(key).add(id);
    }
    return {name,key,id};
  }).filter(member=>member.key);
  const people = new Map();
  for (const {name,key,id} of entries) {
    const matchingIds = byName.get(key);
    // Unlinked legacy entries can share a linked identity when it is unique.
    const linkedId = id || (matchingIds?.size === 1 ? matchingIds.values().next().value : '');
    const identity = linkedId ? 'id:'+linkedId : 'name:'+key;
    if (!people.has(identity)) people.set(identity,name);
  }
  return [...people.values()];
}

function bandMemberSearchKey_(value) {
  return String(value||'').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
}

// Shared by the GAS build and the activity page. Legacy aliases are for grouping
// saved rows and for normalizing old clients; the editor offers the canonical labels.
const bandPartGroups_=[
  {title:'Vocal',parts:['Vo.','Vo 2.','Vo 3.','Vo 4.','Vo 5.'],aliases:{Vo:'Vo.',Vocal:'Vo.'}},
  {title:'Guitar',parts:['Gt 1.','Gt 2.','Gt 3.','Gt 4.'],aliases:{Gt:'Gt 1.',Guitar:'Gt 1.'}},
  {title:'Bass',parts:['Ba.','Ba 1.'],aliases:{Ba:'Ba.',Bass:'Ba.'}},
  {title:'Drum',parts:['Dr.'],aliases:{Dr:'Dr.',Drum:'Dr.',Drums:'Dr.'}},
  {title:'Key',parts:['Key.'],aliases:{Key:'Key.',Keyboard:'Key.'}},
  {title:'同期',parts:['同期製作者'],aliases:{Playback:'同期製作者'}}
];
const bandLegacyPartGroup_={title:'旧パート',parts:[],aliases:{}};

function bandPartGroup_(part) {
  return bandPartGroups_.find(group=>group.parts.includes(part) || Object.prototype.hasOwnProperty.call(group.aliases,part))
    || bandLegacyPartGroup_;
}

function bandCanonicalPart_(part) {
  const group=bandPartGroup_(part);
  return group.parts.includes(part)?part:Object.prototype.hasOwnProperty.call(group.aliases,part)?group.aliases[part]:'';
}

function livePartAnswers_(bandName,bandMaster,members) {
  const answers={bandName,bandMaster,vocal:'',guitar1:'',guitar2:'',bass:'',drums:'',keyboard:'',others:''};
  for (const member of members) {
    const key=({'Vo.':'vocal','Gt 1.':'guitar1','Gt 2.':'guitar2','Ba.':'bass','Dr.':'drums','Key.':'keyboard'})[bandCanonicalPart_(member.part)] || 'others';
    const value=key==='others'?member.part+' '+member.name:member.name;
    answers[key]+=(answers[key]?'、':'')+value;
  }
  return answers;
}

function bandPartDetails(members) {
  const sorted=[...bandPartGroups_,bandLegacyPartGroup_].flatMap(group=>members.filter(member=>bandPartGroup_(member.part)===group));
  const list=node('div',{class:'band-preview-list'},sorted.map(member=>node('div',{class:'band-preview-row'},
    node('span',{class:'band-preview-part'},member.part||'—'),node('span',{},member.name))));
  return createFold(list).content;
}

// One authorized, minimal name/reading index per page session. Memory only.
// The form never waits for this request, and typing never sends a search RPC.
let bandDirectoryCache=null;
function bandDirectoryScope_() {
  const email=(typeof accountUser!=='undefined' && accountUser?.email) || boot.account?.email || '';
  return email+'|'+(typeof sessionReadEpoch==='undefined'?0:sessionReadEpoch);
}
function bandDirectoryLoad_() {
  const scope=bandDirectoryScope_();
  if (bandDirectoryCache?.scope===scope &&
      (bandDirectoryCache.pending || Date.now()<bandDirectoryCache.expires)) return bandDirectoryCache.promise;
  const entry={scope,pending:true,expires:0,index:null};
  bandDirectoryCache=entry;
  // A read-only background request, not an activity navigation/write blocker.
  entry.promise=Promise.resolve().then(()=>callGasApi('eventManagerApi','bands',authPayload({op:'memberDirectory'})))
    .then(rows=>{
      if (scope!==bandDirectoryScope_() || bandDirectoryCache!==entry) throw Error('ログイン状態が変更されました。');
      entry.index=rows.map(([name,readings])=>({name,keys:[bandMemberSearchKey_(name),...readings]}));
      entry.expires=Date.now()+300000;
      return entry.index;
    }).catch(error=>{entry.expires=Date.now()+15000;throw error;})
    .finally(()=>{entry.pending=false;});
  return entry.promise;
}
function bandDirectoryReady_() {
  const entry=bandDirectoryCache;
  return entry?.scope===bandDirectoryScope_() && Date.now()<entry.expires ? entry.index : null;
}
function bandDirectoryMatches_(index,query) {
  const matches=[];
  for (const row of index) {
    if (row.keys.some(key=>key.includes(query))) matches.push(row.name);
    if (matches.length===10) break;
  }
  return matches;
}

let bandMemberFieldSequence=0;

function createBandPartEditor(savedMembers) {
  const count=node('p',{class:'muted',role:'status'});
  const groups=node('div',{class:'band-part-groups'});
  const directoryStatus=node('p',{class:'muted',role:'status'});
  const directoryPanel=node('div',{class:'band-member-search',hidden:true},directoryStatus);
  const retryDirectory=button('部員名簿を再読み込み',()=>{
    const entry=bandDirectoryCache;
    if (entry?.scope===bandDirectoryScope_() && !entry.pending && !entry.index) bandDirectoryCache=null;
    loadDirectory().catch(()=>{});
  });
  const content=node('div',{},count,directoryPanel,groups);
  const members=savedMembers.map(member=>({...member}));
  let watchedDirectory;
  function loadDirectory() {
    const request=bandDirectoryLoad_();
    if (request===watchedDirectory) return request;
    watchedDirectory=request;
    directoryPanel.hidden=!!bandDirectoryReady_();
    replace(directoryPanel,directoryStatus);
    directoryStatus.textContent='部員名簿を読み込んでいます…';
    request.then(()=>{
      if (watchedDirectory===request) directoryPanel.hidden=true;
    },()=>{
      if (watchedDirectory!==request) return;
      directoryStatus.textContent='部員名簿を取得できませんでした。氏名は直接入力できます。';
      directoryPanel.append(retryDirectory);
    });
    return request;
  }
  loadDirectory().catch(()=>{});

  function updateCount() {
    count.textContent='メンバー '+bandExplicitPeople_(members).length+'人';
  }

  function memberRow(member,group,section,addButton,rows) {
    const legacy=!group.parts.includes(member.part);
    const options=group===bandLegacyPartGroup_?bandPartGroups_.flatMap(item=>item.parts):group.parts;
    const choices=[...(legacy?[[member.part,(member.part||'パート未設定')+'（登録済み）']]:[]),
      ...options.map(part=>[part,part])];
    const person=input(member.name,'text');
    person.placeholder='氏名・ふりがなで検索';
    person.autocomplete='off';
    person.maxLength=120;
    const choose=node('div',{class:'band-member-results',id:'band-member-results-'+(++bandMemberFieldSequence),role:'listbox',hidden:true});
    const searchStatus=node('p',{class:'muted',role:'status',hidden:true});
    person.setAttribute('role','combobox');
    person.setAttribute('aria-autocomplete','list');
    person.setAttribute('aria-expanded','false');
    person.setAttribute('aria-controls',choose.id);

    const part=select(choices,member.part,()=>{
      member.part=part.value;
      if (bandPartGroup_(member.part)!==group) {
        const replacement=sections.get(bandPartGroup_(member.part)).append(member);
        row.remove();
        if (!rows.children.length) section.remove();
        replacement.focus();
      }
    });
    const remove=button('×',()=>{
      const next=row.nextElementSibling || row.previousElementSibling;
      members.splice(members.indexOf(member),1);
      row.remove();
      updateCount();
      if (!rows.children.length && group===bandLegacyPartGroup_) section.remove();
      (next?.querySelector('select') || addButton || groups.querySelector('button'))?.focus();
    },'danger band-member-remove');
    remove.setAttribute('aria-label','このメンバーを削除');
    const searchPanel=node('div',{class:'band-member-search',hidden:true},searchStatus,choose);
    const row=node('div',{class:'band-member-row'},
      field('パート',part),field('部員',person),remove,
      searchPanel);

    let version=0,active=-1,names=[],touchPointer=null,selectedName=member.name;
    function clearSearch() {
      version++; active=-1; names=[]; touchPointer=null;
      replace(choose); choose.hidden=true;
      person.setAttribute('aria-expanded','false');
      person.removeAttribute('aria-activedescendant');
      searchStatus.hidden=true;searchStatus.classList.remove('oam-request-progress');
      searchPanel.hidden=true;
    }
    function selectName(name) {
      if (member.name!==name) delete member.studentId;
      selectedName=name;
      person.value=name;member.name=name;updateCount();clearSearch();person.focus();
    }
    function showStatus(text,pending=false) {
      searchPanel.hidden=false;searchStatus.hidden=false;
      searchStatus.textContent=text;searchStatus.classList.toggle('oam-request-progress',pending);
    }
    function drawMatches(index,query) {
      names=bandDirectoryMatches_(index,query);
      searchStatus.hidden=true;searchStatus.classList.remove('oam-request-progress');
      if (!names.length) {showStatus('一致する部員が見つかりません。氏名はそのまま入力できます。');return;}
      searchPanel.hidden=false;choose.hidden=false;
      person.setAttribute('aria-expanded','true');
      replace(choose,names.map((name,i)=>{
        const option=node('button',{type:'button',tabIndex:-1,id:choose.id+'-'+i,role:'option','aria-selected':'false'},name);
        option.addEventListener('pointerdown',event=>{
          if (event.button!==0 || !event.isPrimary) return;
          if (event.pointerType==='touch') touchPointer=event.pointerId;
          event.preventDefault();
        });
        // Mobile keyboards can blur the field before a tap finishes.
        option.addEventListener('pointerup',event=>{
          if (touchPointer!==event.pointerId) return;
          touchPointer=null;
          if (option.contains(document.elementFromPoint(event.clientX,event.clientY))) selectName(name);
          else if (document.activeElement!==person) clearSearch();
        });
        option.addEventListener('pointercancel',event=>{
          if (touchPointer!==event.pointerId) return;
          touchPointer=null;
          if (document.activeElement!==person) clearSearch();
        });
        option.addEventListener('click',()=>{
          if (choose.contains(option)) selectName(name);
        });
        return option;
      }));
    }
    function updatePerson(event) {
      if (touchPointer!==null) return;
      if (member.name!==person.value) {
        delete member.studentId;
        selectedName='';
      }
      member.name=person.value;updateCount();clearSearch();
      const query=bandMemberSearchKey_(person.value);
      if (event.isComposing || !query || person.value===selectedName) return;
      const ready=bandDirectoryReady_();
      if (ready) {drawMatches(ready,query);return;}
      const current=version;
      showStatus('部員情報を読み込んでいます…',true);
      loadDirectory().then(index=>{
        if (row.isConnected && current===version) drawMatches(index,query);
      }).catch(()=>{
        if (row.isConnected && current===version) showStatus('部員情報を取得できませんでした。氏名は直接入力できます。');
      });
    }
    person.addEventListener('input',updatePerson);
    person.addEventListener('compositionend',updatePerson);
    person.addEventListener('focus',updatePerson);
    person.addEventListener('blur',()=>{if (touchPointer===null) clearSearch();});
    person.addEventListener('keydown',event=>{
      if (event.isComposing || event.keyCode===229) return;
      if (event.key==='Escape' && !searchPanel.hidden) {event.stopPropagation();event.preventDefault();clearSearch();return;}
      if (!names.length) return;
      if (event.key==='ArrowDown' || event.key==='ArrowUp') {
        event.preventDefault();active=active<0?(event.key==='ArrowDown'?0:names.length-1):(active+(event.key==='ArrowDown'?1:-1)+names.length)%names.length;
        [...choose.children].forEach((item,i)=>item.setAttribute('aria-selected',String(i===active)));
        person.setAttribute('aria-activedescendant',choose.children[active].id);
        choose.children[active].scrollIntoView({block:'nearest'});
      } else if (event.key==='Enter' && active>=0) {event.preventDefault();selectName(names[active]);}
    });
    rows.append(row);
    return part;
  }

  const sections=new Map();
  for (const group of [...bandPartGroups_,bandLegacyPartGroup_]) {
    const initial=members.filter(member=>bandPartGroup_(member.part)===group);
    if (group===bandLegacyPartGroup_ && !initial.length) continue;
    const rows=node('div',{class:'band-member-rows'});
    const addButton=group===bandLegacyPartGroup_?null:button('＋ メンバーを追加',()=>{
      const used=new Set(members.map(member=>bandCanonicalPart_(member.part)));
      const member={part:group.parts.find(part=>!used.has(part)) || group.parts[0],name:''};
      members.push(member);
      append(member).focus();
    });
    const section=node('fieldset',{class:'band-member-group'},node('legend',{},group.title),rows,addButton);
    groups.append(section);
    const append=member=>memberRow(member,group,section,addButton,rows);
    sections.set(group,{append});
    initial.forEach(append);
  }
  updateCount();
  return {content,values:()=>members.filter(member=>member.name.trim())};
}

const bandCategories=["合同新歓","単独新歓","セッション大会","春企画","夏企画","秋企画","冬企画","前期定期演奏会","後期定期演奏会","フレッシュマンライブ","プレ前","アフ前","プレ後","アフ後","その他"];
function polishCall(op,p={}){return rpc('polish',{...authPayload(),...p,op});}
publicHome=bandHome;
roomHomeCard=function(t){
  const band=navigationCard('card practice-entry',{onOpen:()=>bandForm()},
    node('span',{class:'card-reception-header'},node('span',{class:'practice-title'},'バンド登録'),
      receptionBadge('受付中',true)));
  const room=navigationCard('card practice-entry',{href:boot.appUrl+'?page=member_schedule'},
    node('div',{class:'card-reception-header'},node('h2',{class:'practice-title'},'ウィホ予約'),
      receptionBadge(t.open?'受付中':'受付停止中',t.open,!t.open)));
  return node('section',{class:'practice-section'},node('h2',{},'練習室予約'),
    node('div',{class:'practice-grid'},band,room));
};
function visualRoomEntries(room) {
 const href=boot.appUrl+'?page=member_schedule';
 return {
  room:node('a',{href,class:'card visual-shortcut visual-booking'},visualIcon('calendar'),
   node('strong',{},'ウィホ予約'),
   node('span',{class:'visual-shortcut-caption'},room.open?'空き枠・予約':'受付停止中',visualIcon('chevron'))),
  band:node('button',{type:'button',class:'card visual-shortcut',onclick:()=>bandForm()},
   visualIcon('guitar'),node('strong',{},'バンド登録'),visualIcon('chevron')),
 };
}
async function bandForm(record,onApply,onBack,managedEditionId="") {
  let editions=[];
  const requestKey=uuid();
  const info=node('p',{role:'status'});
  const edition=select([['','活動を選択'],...editions.map(e=>[e.id,e.year+' '+e.name])],'',()=>{
    const e=editions.find(item=>item.id===edition.value);
    info.textContent=e?[editionDateLabel(e.start,e.end,e.eventDates),({open:'受付中',upcoming:'受付開始前 '+e.openAt,ended:'受付終了',paused:'受付停止'})[e.acceptance],'ウィホ予約対象'].join(' / '):'';
  });
  const category=boot.lifecycle?null:select([['','分類を選択してください'],...bandCategories.map(value=>[value,value])],record?.category||'');
  const name=input(record?.name||''), master=input(record?.master||'');
  const members=createBandPartEditor(record?.members||[]);
  const save=opsButton(onApply?'変更を仮保存':'バンドを登録',async()=>{
    if ((boot.lifecycle?!record&&!edition.value:!category.value) || !name.value.trim() || !master.value.trim()) throw Error('分類・バンド名・バンマスを入力してください。');
    const draft={...record,category:category?.value||record?.category||'',name:name.value,master:master.value,
      songs:record?.songs||'',members:members.values(),enabled:record?.enabled!==false};
    if (onApply) { onApply(draft); return; }
    await bandCall('save',{...draft,editionId:edition.value,requestKey});
    if (managedEditionId && onBack) await onBack(); else await publicHome();
    message('バンドを登録しました。',true);
  },true);
  replace(app,opsTitle(record?'バンド情報 — 編集 / 詳細':'バンド登録',onBack||(record?bandList:publicHome)),
    node('div',{class:'card'},boot.lifecycle?(record?node('p',{},record.edition||'旧登録・活動未連携'):node('div',{},field('参加予定の活動',edition,true),info)):field('分類',category,true),field('バンド名',name,true),
      field('バンマス（氏名）',master,true),node('h3',{},'メンバー・パート'),members.content,
      node('div',{class:'btn-section'},save)));
  // Render the form immediately. The activity selector is the only blocked field.
  if (boot.lifecycle && !record) {
    const loadEditions=async()=>{
      edition.disabled=true;save.disabled=true;
      info.classList.add('oam-request-progress');info.textContent='活動を読み込んでいます…';
      try {
        editions=await bandCall('editions');
        if (managedEditionId) editions=editions.filter(e=>e.id===managedEditionId);
        if (!edition.isConnected) return;
        replace(edition,node('option',{value:''},editions.length?'活動を選択':'登録可能な活動なし'),
          ...editions.map(e=>node('option',{value:e.id},e.year+' '+e.name)));
        if (managedEditionId && editions.length) {edition.value=managedEditionId;edition.dispatchEvent(new Event('change'));}
        edition.disabled=!!managedEditionId||!editions.length;save.disabled=!editions.length;
        info.textContent=editions.length?'':'現在登録可能な活動はありません。';
      } catch(err) {
        if (edition.isConnected) replace(info,node('span',{},err.message+' '),button('再読み込み',loadEditions));
      } finally {info.classList.remove('oam-request-progress');}
    };
    loadEditions();
  }

}
async function bandList(filters = {}) {
  const freshmanOnly=filters.freshmanOnly===true,managedEditionId=filters.managedEditionId||"";
  const drafts = new Map();
  const pending=loadingCard('バンドリストを読み込んでいます…');
  const heading=opsTitle('バンドリスト管理',back);
  replace(app,heading,pending);
  let data;
  try { data=freshmanOnly?(await bandCall('freshman')).bands:await bandCall('manage',{history:filters.history===true,managedEditionId}); }
  catch (error) {
    if (app.contains(pending)) replace(pending,node('p',{role:'alert'},error.message),opsButton('再読み込み',()=>bandList(filters)));
    return;
  }
  if (!app.contains(pending)) return;
  const choices=boot.lifecycle?[...new Map(data.map(b=>[b.editionId||'legacy',b.edition||'旧登録・活動未連携']))]:bandCategories.map(value => [value,value]);
  const category = select([['','すべての活動'],...choices],filters.category || '');
  const search = input(filters.query || '', 'search');
  search.placeholder = 'バンド名・バンマス・メンバー';
  const list = node('div',{class:'edition-grid band-grid'});
  const draftCount = node('span',{role:'status'});
  function back() {
    if (drafts.size && !confirm('未保存の変更を破棄しますか？')) return;
    state.schemaDirty = false;
    if (state.developerPanel) return developerAdminHome();
    if (freshmanOnly) return freshmanManagement();
    if (managedEditionId) return opsLiveOpen();
    if (state.actor === 'director') renderDirector();
    else if (state.actor === 'deputy') renderDeputy();
    else if (state.group === 'live_db') opsLiveOpen();
    else renderDashboard();
  }
  const reload = () => bandList({freshmanOnly,managedEditionId,history:filters.history===true,category:category.value,query:search.value});
  function confirmation(preview) {
    const manual = preview.needsReview ? '\nバンドを特定できない予約 '+preview.needsReview+'件は個別確認が必要です。 '+preview.manualIds.join('、') : '';
    const legacy = preview.legacy ? '\n取消済みの旧記録 '+preview.legacy+'件の表示を整理します。' : '';
    return '未使用のウィホ予約 '+preview.affected+'件を取り消します。'+legacy+manual;
  }
  function showResult(result, action, preview = {}) {
    const {needsReview,manualIds} = preview;
    if (result.repairRequired) {
      message('バンドは保存されました。予約の取消を「予約取消の修復」から再試行してください。');
      return;
    }
    const legacy = result.normalized ? ' 旧記録の表示整理 '+result.normalized+'件。' : '';
    const summary = action+'。予約取消 '+result.cancelled+'件。'+legacy;
    if (needsReview) {
      message(summary+' バンドを特定できない予約 '+needsReview+'件を個別に確認してください。 '+manualIds.join('、'));
      return;
    }
    message(summary,true);
  }
  const save = opsButton('変更を一括保存', async () => {
    if (!drafts.size || repair.disabled) return;
    const changes = [...drafts.values()];
    let preview;
    if (changes.some(band => !band.enabled)) {
      preview = await polishCall('bandsBatchPreview',{changes,freshmanOnly,managedEditionId});
      if (!confirm(confirmation(preview)+'\nバンドを無効化して保存しますか？')) return;
    }
    const result = await polishCall('bandsBatch',{changes,freshmanOnly,managedEditionId,token:preview?.token});
    state.schemaDirty = false;
    await reload();
    showResult(result,'保存しました',preview);
  },true);
  const repair = opsButton('予約取消の修復', async () => {
    if (save.disabled) return;
    if (drafts.size) throw Error('修復の前に未保存の変更を保存するか、一覧を開き直してください。');
    const preview = await polishCall('bandRoomRepairPreview');
    if (!preview.affected && !preview.legacy) {
      showResult({cancelled:0},'修復対象はありません',preview);
      return;
    }
    if (!confirm(confirmation(preview)+'\n修復を実行しますか？')) return;
    const result = await polishCall('bandRoomRepair',{token:preview.token});
    showResult(result,'修復を実行しました',preview);
  });
  function filter() {
    const query = listSearchKey(search.value);
    const matches = data.map(original => drafts.get(original.id) || original).filter(band => {
      if (category.value && category.value !== (boot.lifecycle?band.editionId||'legacy':band.category||'その他')) return false;
      return !query || [band.name,band.master,...band.members.map(member => member.name)]
        .some(value => listSearchKey(value).includes(query));
    });
    replace(list, ...(matches.length ? matches.map(renderBand) : [node('p',{class:'muted',role:'status'},'該当するバンドがありません。')]));
  }
  function renderBand(band) {
    const draftClass = drafts.has(band.id) ? (band._edited ? 'draft-yellow' : band.enabled ? 'draft-green' : 'draft-red') : '';
    function status(enabled) {
      drafts.set(band.id,{...band,enabled});
      updateDrafts();
    }
    const edit = button('編集 / 詳細',()=>bandForm(band, draft => {
      drafts.set(band.id,{...draft,_edited:true});
      showList();
    },showList));
    return node('article',{class:'card band-card '+draftClass},
      node('span',{class:'tag'},band.edition || band.category || 'その他'),node('h2',{},band.name),
      node('p',{},'バンマス：'+band.master),
      node('p',{class:'muted'},'メンバー '+bandExplicitPeople_(band.members).length+'人'),
      bandPartDetails(band.members),
      node('span',{class:'badge'},({archived:'活動終了',cancelled:'活動中止',withdrawn:'出演取消',unlinked:'活動未連携'})[band.lifecycleStatus] || (band.enabled?'有効':'無効')),
      ['archived','cancelled','withdrawn'].includes(band.lifecycleStatus)?null:node('div',{class:'band-switch-actions'},bandEnabledSwitch(band.enabled,status),edit));
  }
  function updateDrafts() {
    state.schemaDirty = drafts.size > 0;
    draftCount.textContent = '未保存 '+drafts.size+'件';
    filter();
  }
  function showList() {
    replace(app,heading,node('div',{class:'actions batch-bar'},save,freshmanOnly||managedEditionId?null:repair,draftCount,managedEditionId&&!filters.history?button('バンドを追加',()=>{if(!drafts.size||confirm('未保存の変更を破棄しますか？'))bandForm(null,null,reload,managedEditionId);}):null,boot.lifecycle&&!freshmanOnly&&!managedEditionId&&accountUser?.roles?.includes('director')?button('旧バンド移行',()=>{if(!drafts.size||confirm('未保存の変更を破棄しますか？'))legacyBandMigrationOpen();}):null,boot.lifecycle&&!freshmanOnly?button(filters.history?'現在のバンド':'過去のバンド',()=>{if (!drafts.size || confirm('未保存の変更を破棄しますか？')) bandList({managedEditionId,history:!filters.history});}):null),
      node('div',{class:'filters'},field('活動分類',category),field('バンドを検索',search)),list);
    updateDrafts();
  }
  category.onchange = filter;
  search.oninput = filter;
  showList();
}

let recordChangeReadVersion;
const loadRecordsForReview=loadRecords;
loadRecords=async function(edition) {
  recordChangeReadVersion=backgroundAutoSaves.version(profileMemoryScope_(accountUser),'recordChanges:'+edition.id);
  return loadRecordsForReview(edition);
};

recordTable=function(records,fields,editable) {
  const host=node('div',{class:'response-cards'}), status=node('p',{role:'status'}), controls=new Map();
  const edition=state.edition;
  const visibleFields = fields.filter(f =>
    activityFieldVisible(edition?.group, f)
  );
  const noteField=edition?.group==='project' && fields.find(field=>field[0]==='note' && ['text','textarea'].includes(field[3]||'text'));
  const recheck=button('結果を再確認',()=>changes?.check());
  recheck.hidden=true;
  const changes=editable && edition ? backgroundAutoSaves.bind(
    profileMemoryScope_(accountUser),'recordChanges:'+edition.id,state.records || records,
    recordChangesAutosave(edition),()=>refreshReview(),recordChangeReadVersion) : null;

  function refreshReview() {
    if (!changes || !app.contains(host) || state.edition?.id!==edition.id) return;
    const blocked=activityAutoSaveLabels(changes,status,recheck);
    state.records=changes.base();
    const rows=new Map(state.records.map(row=>[row.id,row]));
    for (const [id,card] of controls) {
      const row=rows.get(id);
      if (!row) continue;
      const patch=changes.patch(id);
      const pending=patch.status;
      card.state.textContent=statuses[row.status];
      card.pending.textContent=pending ? (blocked?'':pending==='confirmed'?'確認処理中':'取消処理中') : '';
      card.host.hidden=!!state.status && state.status!==row.status && !pending && document.activeElement!==card.note;
      card.confirm.disabled=blocked || (pending || row.status)==='confirmed';
      card.cancel.disabled=blocked || (pending || row.status)==='cancelled';
      card.edit.disabled=blocked || changes.busy();
      if (card.note) {
        card.note.disabled=blocked;
        if (document.activeElement!==card.note) card.note.value=patch.note ?? row.answers.note ?? '';
      }
    }
  }

  function mark(id,next) {
    const save=()=>changes.stage(id,{status:next});
    if (edition.group==='membership') {
      const detail=next==='confirmed'?'入部申込を確認し、部員名簿に登録します。':
        '入部申込の状態を取り消します。すでに登録した部員名簿の情報には別の操作が必要です。';
      confirmAction(next==='confirmed'?'入部申込を確認':'入部申込を取消',detail,save);
    } else if (boot.lifecycle && next==='cancelled' && ['live','project','camp_live'].includes(edition.group)) {
      confirmAction('出演申込を取り消す','バンドが無効になり、未開始のウィホ予約をすべて取り消します。再確認しても予約は復元されません。',save);
    } else save();
  }

  function editAnswer(id) {
    if (!changes || changes.busy() || ['unknown','checking','failed'].includes(changes.status())) return;
    const row=changes.base().find(item=>item.id===id);
    if (!row) return;
    const formFields = answerInputs(visibleFields, row.answers);
    const bands = state.liveBandOptions || [];
    const band=state.liveBandOptions?select([['','現在の紐付けを維持'],...bands.map(b=>[b.id,b.name])],row.liveBandId||''):null;
    const form=node('form',{},band?field('登録バンドの確認',band):null,formFields.body);
    const save=button('変更を保存',()=>modalSave(save,async()=>{
      if (!form.reportValidity()) return;
      const answers = formFields.values();

      for (const f of fields) {
        if (!activityFieldVisible(edition.group, f) &&
            Object.prototype.hasOwnProperty.call(row.answers, f[0])) {
          answers[f[0]] = row.answers[f[0]];
        }
      }
      const result=await rpc('saveRecord',authPayload({editionId:edition.id,group:edition.group,
        record:{id,revision:row.revision,status:row.status,answers:answers,liveBandId:band?.value||''}}));
      changes.refresh(changes.base().map(item=>item.id===id?result:item));
      $('modal').close();
      if (state.edition?.id===edition.id) renderRecords();
      message('変更を保存しました。',true);
    }),true);
    showDialog('申込内容を編集',form,[save]);
  }

  const scoped=new Map((changes?.base() || records).map(row=>[row.id,row]));
  replace(host,...records.map(original=>{
    const row=scoped.get(original.id)||original;
    const title = ['live', 'project', 'camp_live'].includes(edition?.group)
      ? row.answers.bandName || row.answers.accountLine || row.id
      : row.answers.name || row.answers.bandName || row.id;
    const details=node('details',{},node('summary',{},'詳細を見る'),
      ...visibleFields.filter(field=>!changes || !noteField || field[0]!=='note').map(field=>node('p',{},
        node('strong',{},field[1]+'：'),String(row.answers[field[0]]||'—'))),
      row.answers._oamLiveBand?node('p',{},'登録バンド：'+row.answers._oamLiveBand.name):null);
    const stateLabel=node('p',{},statuses[row.status]);
    const pending=node('span',{role:'status'});
    const confirm=changes?node('button',{type:'button',class:'btn primary confirm-action',onclick:()=>mark(row.id,'confirmed')},'確認'):null;
    const cancel=changes?node('button',{type:'button',class:'btn danger cancel-action',onclick:()=>mark(row.id,'cancelled')},'取消'):null;
    const edit=changes?button('内容を編集',()=>editAnswer(row.id)):null;
    const note=changes && noteField?textArea(changes.patch(row.id).note ?? row.answers.note ?? ''):null;
    if (note) {
      note.maxLength=4000;
      note.setAttribute('data-oam-autosave','');
      note.oninput=()=>{
        const value=note.value.trim();
        if (!noteField[2] || value) changes.stage(row.id,{note:value},true);
      };
    }
    const card=node('article',{class:'card response-card'},node('div',{},node('h3',{},title),
      node('small',{},row.id+' / '+displayTime(row.submittedAt)),stateLabel,pending),
      changes?node('div',{class:'response-status-actions'},confirm,cancel):null,
      details,note?field(noteField[1],note):null,edit);
    if (changes) controls.set(row.id,{host:card,state:stateLabel,pending,confirm,cancel,edit,note});
    return card;
  }));

  if (changes) Promise.resolve().then(refreshReview);
  const reload=changes?opsButton('再読み込み',async()=>{
    if (changes.status()==='unknown' || changes.status()==='checking') return changes.check();
    if (changes.status()==='pending') return;
    if (changes.draftCount() && !confirm('未保存の変更を破棄しますか？')) return;
    const fresh=await rpc('records',authPayload({editionId:edition.id,group:edition.group}));
    if (!app.contains(host)) return;
    changes.refresh(fresh.records);
    renderRecords();
  }):null;
  return node('div',{},changes?node('div',{class:'actions batch-bar'},reload,recheck,status):null,host);
};
opsAccountingOpen=async function(){
  const items=await opsCall('catalog');
  const categories={camp:'合宿',project:'企画 Live',live:'校内Live',camp_live:'合宿live',membership:'入部',live_db:'Live',
    manual:'入部費・継続費',other:'その他'};
  const years=[...new Set(items.map(edition=>String(edition.year)))].sort().reverse();
  const year=select([['','すべての年'],...years.map(value=>[value,value+'年'])],'');
  const grid=node('div',{class:'edition-grid'}),tabs=node('nav',{class:'tabs accounting-tabs'});
  function draw(){
    replace(tabs,Object.entries(categories).map(([group,label])=>{
      const tab=button(label,()=>{opsAccountingCategory=group;draw();});
      tab.classList.toggle('active',opsAccountingCategory===group);
      tab.setAttribute('aria-pressed',String(opsAccountingCategory===group));
      return tab;
    }));
    const editions=items.filter(edition=>edition.group===opsAccountingCategory && (!year.value || String(edition.year)===year.value));
    replace(grid,editions.map(edition=>{
      const label=node('span',{class:'accounting-edition-label'},
        node('span',{class:'tag'},edition.year+'年'),node('span',{class:'accounting-edition-title'},edition.name));
      const card=managementCard(label,null,()=>opsPaymentOpen(edition.id));
      card.classList.add('accounting-edition-card');
      return card;
    }));
  }
  const newRoster=opsButton('名簿を新規作成',()=>{
    const name=input(''), rosterYear=input(new Date().getFullYear(),'number'), names=textArea('');
    showDialog('入部費・継続費の名簿',node('div',{},field('名簿名',name,true),field('年度',rosterYear,true),
      field('氏名（1行に1人）',names,true)),[opsButton('作成',async()=>{
      await polishCall('manualRoster',{name:name.value,year:Number(rosterYear.value),names:names.value});
      $('modal').close();
      opsAccountingCategory='manual';
      await opsAccountingOpen();
    },true)]);
  },true);
  year.onchange=draw;
  replace(app,opsTitle('会計 — 活動と参加費',opsBack),tentativeAttendanceEntry(opsAccountingOpen),
    node('div',{class:'card accounting-filter'},field('開催年',year),newRoster),tabs,grid);
  draw();
};
const polishBaseLoadBundle=loadBundle;loadBundle=async function(){if((state.group==='camp'||state.group==='camp_live')&&state.actor!=='deputy'){state.group='camp';loading();try{const {camp,live}=await rpc('campBundle',authPayload());state.bundle={...camp,editions:[...camp.editions,...live.editions],templates:[...camp.templates,...live.templates],campLiveFields:live.fields};if(boot.mode==='designer'&&boot.editionId){const e=state.bundle.editions.find(e=>e.id===boot.editionId);if(e){state.edition=e;state.group=e.group;renderDesigner();return;}}renderDashboard();}catch(e){message(e.message);}return;}return polishBaseLoadBundle();};
const polishDashboard=dmDashboard;renderDashboard=function(){if((state.group==='camp'||state.group==='camp_live')&&state.actor!=='deputy')state.group='camp';polishDashboard();if(state.group==='camp'){const list=state.bundle.editions.filter(e=>e.group==='camp'&&!e.archived),box=node('section',{class:'card camp-studio-settings'},node('h2',{},'合宿スタ予約'),node('div',{class:'dm-camp-admin-actions'},opsButton('予約設定',()=>campReservationSettingsList())));const filters=app.querySelector('.filters');if(list.length)app.insertBefore(box,filters);const attendance=tentativeAttendanceEntry(renderDashboard);if(attendance)app.insertBefore(attendance,filters);}if(state.group==='project'){const attendance=tentativeAttendanceEntry(renderDashboard);if(attendance)app.insertBefore(attendance,app.querySelector('.filters'));app.append(node('div',{class:'card'},opsButton('バンドリスト管理',bandList)));}};
const polishEditEdition=editEdition;editEdition=function(e){if(e)state.group=e.group;else if(state.bundle?.campLiveFields)state.group=state.creationDraft?.group||'camp';polishEditEdition(e);};
const polishRecordsLoader=loadRecords;loadRecords=async function(e){state.group=e.group;return polishRecordsLoader(e);};
const polishStatsStart=opsStatsStart;opsStatsStart=function(e){state.group=e.group;return polishStatsStart(e);};

function campReservationSettingsList(){const list=state.bundle.editions.filter(e=>e.group==='camp'&&!e.archived);replace(app,opsTitle('合宿スタ予約 — 合宿を選択',renderDashboard),node('div',{class:'edition-grid'},...list.map(e=>node('article',{class:'card uniform-card practice-card'},node('span',{class:'tag'},e.year+'年'),node('h2',{},e.name),opsButton('予約設定',()=>dmRoomSettings(e),true)))));}

function bandEnabledSwitch(enabled,onChange){const input=node('input',{type:'checkbox',role:'switch','aria-label':'バンドを有効にする'});input.checked=enabled;input.onchange=()=>onChange(input.checked);return node('label',{class:'band-enabled-switch'},input,node('span',{class:'switch-track','aria-hidden':'true'}),node('span',{},enabled?'有効':'無効'));}

// 三役のバンドリスト入口を既存の管理メニューへ統合します。
const layoutDirectorMenu=opsDirectorManagement;opsDirectorManagement=function(){const grid=layoutDirectorMenu();grid.append(opsButton('バンドリスト管理',bandList));grid.classList.add('officer-menu');return grid;};
const layoutDeputyMenu=opsDeputyManagement;opsDeputyManagement=function(){const grid=layoutDeputyMenu();grid.append(opsButton('バンドリスト管理',bandList));grid.classList.add('officer-menu');return grid;};
renderDirector=function(){bandDirector();};renderDeputy=function(){bandDeputy();};

function activityFieldVisible(group, f) {
  if (!['live', 'project', 'camp_live'].includes(group)) {
    return true;
  }

  const id = f[0];

  if (id === 'accountLine') return true;
  if (id.startsWith('account')) return false;

  return ![
    'studentId', 'name', 'grade',
    'kana', 'phone', 'nickname', 'email'
  ].includes(id);
}



function editionDateLabel(start,end,days) {
  if (days?.length) return days.join('、');
  if (!start) return '開催日程未定';
  return end && end!==start?start+' ～ '+end:start;
}

async function freshmanManagement() {
  const data=await bandCall('freshman');
  replace(app,opsTitle('フレッシュマンライブ仕切り',accountProfile),
    ...data.editions.map(e=>{
      const start=input(e.eventDate||'','date'),end=input(e.eventEnd||e.eventDate||'','date');
      const save=opsButton('日程を保存',async()=>{
        if (!confirm('既存申込と日程の変更内容を確認しましたか？')) return;
        await bandCall('freshmanDates',{editionId:e.id,revision:e.revision,eventDate:start.value,eventEnd:end.value,confirmRange:true});
        await freshmanManagement();
      });
      return node('section',{class:'card'},node('h2',{},e.name),field('開催開始日',start),field('開催終了日',end),save);
    }),opsButton('バンド管理',()=>bandList({freshmanOnly:true})));
}

function liveEntryEditor(e,fields) {
  const picker=select([['','登録済みバンドで申し込む'],...e.bandOptions.map(b=>[b.id,b.name]),
    ['new','新規バンドで申し込む']],boot.selectedBand||'');
  const name=input(''),master=input(''),parts=createBandPartEditor([]);
  const draft=node('section',{},field('バンド名',name),field('バンマス',master),parts.content);
  const preview=node('div');
  for (const key of Object.keys(livePartAnswers_('','',[]))) {
    const control=fields.controls[key];
    if (control) {
      control.required=false;
      const wrapper=control.closest('label');
      if (wrapper) wrapper.style.display='none';
    }
  }
  function draw() {
    draft.hidden=picker.value!=='new';
    draft.style.display=draft.hidden?'none':'';
    const band=e.bandOptions.find(b=>b.id===picker.value);
    replace(preview,...(band?[node('p',{},band.name+' / バンマス：'+band.master),bandPartDetails(band.members)]:[]));
  }
  picker.required=true;
  picker.onchange=draw;
  draw();
  return {body:node('div',{},field('出演バンド',picker,true),draft,preview),read(answers){
    const fresh=picker.value==='new';
    const band=fresh?{name:name.value.trim(),master:master.value.trim(),members:parts.values()}:
      e.bandOptions.find(b=>b.id===picker.value);
    if (!band?.name || !band.master) return null;
    Object.assign(answers,livePartAnswers_(band.name,band.master,band.members));
    return fresh?{newBand:band}:{liveBandId:band.id,bandRevision:band.revision};
  }};
}

async function legacyBandMigrationOpen(){
 const pending=loadingCard('旧活動・バンドを読み込んでいます…');replace(app,opsTitle('旧活動・バンド移行',bandList),pending);
 try {
  const data=await bandCall('migrationList');if(!pending.isConnected)return;
  const webCards=(data.legacyWeb||[]).map(b=>{
   const start=b.startDate||'',end=b.endDate||start;
   const matching=data.editions.filter(e=>['project','live'].includes(e.group)&&e.name===b.title&&e.eventDate===start&&e.eventEnd===end);
   const choice=select([['','連携先を選択'],...matching.map(e=>[e.id,e.year+' '+e.name]),['new','フォームなしのLive活動を作成']],'');
   const year=input(start?start.slice(0,4):String(new Date().getFullYear()),'number');year.disabled=true;
   choice.onchange=()=>{year.disabled=choice.value!=='new'||!!start;};
   const link=opsButton('Web活動を連携する',async()=>{
    if(!choice.value)throw Error('連携先を選択してください。');
    const create=choice.value==='new';
    if(!confirm(create?'既存のWeb内容と公開設定を維持し、Live担当者も管理できるフォームなし活動として登録しますか？':'既存のWeb内容・URL・公開設定を保持して活動に連携しますか？'))return;
    await bandCall('migrationWebLink',{boardId:b.id,revision:b.revision,editionId:create?'':choice.value,year:Number(year.value),confirmManagedLive:create});
    await legacyBandMigrationOpen();message('Web活動を連携しました。',true);
   });
   return node('article',{class:'card'},node('h3',{},b.title),node('p',{class:'muted'},(start?editionDateLabel(start,end):'開催日未定')+' / '+({draft:'非公開',published:'公開中',archived:'アーカイブ'})[b.status]),field('連携先',choice),field('開催年（新規活動の場合）',year),link);
  });
  const controls=new Map();
  const cards=data.bands.map(b=>{
   const choice=select([['','移行先を選択'],...data.editions.map(e=>[e.id,e.year+' '+e.name+(e.active?'':'（終了）')])],b.editionId||'');
   choice.disabled=!!b.editionId;
   const state=select([['registered','バンド登録のみ'],['confirmed','出演確定'] ],b.performanceConfirmed?'confirmed':'registered');state.disabled=b.hasRecord;
   const include=input('','checkbox');include.checked=false;include.disabled=!!(b.editionId&&b.hasRecord);
   if(!b.editionId)choice.onchange=()=>{include.checked=!!choice.value;};
   controls.set(b.bandId,{choice,state,include});
   const candidate=data.editions.find(e=>e.id===b.candidate);
   return node('article',{class:'card'},node('label',{class:'check'},include,b.editionId?'出演状態を更新する':'移行対象にする'),node('h3',{},b.name),node('p',{},'バンマス：'+b.master+' / 旧分類：'+b.category),node('p',{class:'muted'},b.conflicting?'複数の申込に紐付いています。要確認。':candidate?'申込記録の候補：'+candidate.name:'申込記録からは特定できません。'),field('移行先',choice),b.hasRecord?node('p',{class:'muted'},'出演状態は既存申込に従います。'):field('出演状態',state));
  });
  const save=opsButton('選択したバンドを保存',async()=>{
   const changes=data.bands.filter(b=>controls.get(b.bandId).include.checked).map(b=>{const {choice,state}=controls.get(b.bandId);return {bandId:b.bandId,bandRevision:b.bandRevision,metaRevision:b.metaRevision,editionId:choice.value,...(!b.hasRecord?{performanceConfirmed:state.value==='confirmed'}:{})};});
   if(!changes.length||changes.length>100||changes.some(c=>!c.editionId))throw Error('1〜100件の移行先を選択してください。');
   if(!confirm(changes.length+'件を選択した活動に連携・更新します。出演確定の設定と既存予約を確認してください。'))return;
   const result=await bandCall('migrationApply',{changes});await legacyBandMigrationOpen();message(result.saved+'件を保存しました。',true);
  },true);
  replace(app,opsTitle('旧活動・バンド移行',()=>bandList()),node('section',{class:'card'},node('h2',{},'1. 旧Web活動の連携'),node('p',{},'Webのみの活動は先に連携してください。元のURL・タイムテーブル・公開設定を保持します。'),...webCards),node('section',{class:'card'},node('h2',{},'2. バンド移行・出演状態'),node('p',{},'未連携 '+data.bands.filter(b=>!b.editionId).length+'件。移行済みバンドの出演状態も変更できます。'),save),...cards);
 }catch(e){if(pending.isConnected)replace(pending,node('p',{role:'alert'},e.message),opsButton('再読み込み',legacyBandMigrationOpen));}
}

function memberRosterMatches(row, query) {
  return !query || [row.name,row.id,row.kana,row.phone,row.lineName,row.nickname]
    .some(value => listSearchKey(value).includes(query));
}

function memberRosterExportData(rows){return {title:'部員名簿',headers:['学年','学籍番号','名前','読み方','電話番号','LINE名','呼び方'],rows:rows.map(r=>[r.grade,r.id,r.name,r.kana,r.phone||'',r.lineName||'',r.nickname||''])};}
function memberRosterList(rows){
 const w=window.open('','_blank');if(!w)throw Error('ポップアップを許可してください。');w.opener=null;
 const doc=w.document;doc.title='部員名簿';const style=doc.createElement('style');style.textContent='body{font-family:Arial,sans-serif;color:#172f3a;padding:24px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:10px;border-bottom:1px solid #ccdce4}th{background:#e5eff4}h1{font-size:24px}@media print{@page{size:A4;margin:15mm}body{padding:0}thead{display:table-header-group}tr{break-inside:avoid}}';doc.head.append(style);
 const title=doc.createElement('h1');title.textContent='部員名簿';
 const searchLabel=doc.createElement('label'),search=doc.createElement('input');
 search.type='search';searchLabel.className='roster-search';searchLabel.textContent='部員を検索 ';
 search.placeholder='氏名・学籍番号・読み方など';searchLabel.append(search);
 const empty=doc.createElement('p');empty.textContent='該当する部員がいません。';
 const data=memberRosterExportData(rows),table=doc.createElement('table'),head=doc.createElement('thead'),body=doc.createElement('tbody');
 const tableRows=[data.headers,...data.rows].map((values,i)=>{
   const tr=doc.createElement('tr');
   values.forEach(value=>{const cell=doc.createElement(i?'td':'th');cell.textContent=String(value||'');tr.append(cell);});
   (i?body:head).append(tr);
   return tr;
 }).slice(1);
 function filter() {
   const query=listSearchKey(search.value);
   tableRows.forEach((tr,i)=>{tr.hidden=!memberRosterMatches(rows[i],query);});
   empty.hidden=tableRows.some(tr=>!tr.hidden);
 }
 search.oninput=filter;
 style.textContent+='@media print{.roster-search{display:none}}';
 table.append(head,body);doc.body.append(title,searchLabel,empty,table);filter();
}
async function memberRosterOpen(){
 const d=await rpc('roster',{op:'list'}),saved=d.rows.map(r=>({...r})),host=node('div',{class:'member-roster'}),notice=node('p',{class:'muted'},'変更は「変更を一括保存」で反映されます。CSV・一覧は保存済みの名簿を出力します。');
 const search=input('','search'),empty=node('p',{class:'muted',role:'status'},'該当する部員がいません。');
 search.placeholder='氏名・学籍番号・読み方など';
 let rowElements=[];
 function filter(){
  const query=listSearchKey(search.value);
  rowElements.forEach(({record,element})=>{element.hidden=!memberRosterMatches(record,query);});
  empty.hidden=rowElements.some(({element})=>!element.hidden);
 }
 search.oninput=filter;
 function dirty(){state.schemaDirty=true;notice.textContent='未保存の変更があります。「変更を一括保存」を押してください。CSV・一覧は保存済みの内容です。';}
 function draw(){rowElements=d.rows.map((r,i)=>{
  const id=input(r.id),name=input(r.name),kana=input(r.kana),phone=input(r.phone||'','tel'),line=input(r.lineName||''),nickname=input(r.nickname||''),summary=node('summary',{class:'roster-summary'}),row=node('details',{class:'roster-row'});
  function label(){replace(summary,node('span',{},r.grade?(r.grade==='OB・OG'?r.grade:r.grade+'年'):'未保存'),node('span',{},r.id||'学籍番号未入力'),node('strong',{},r.name||'新しい部員'),node('span',{},r.kana||'—'),node('span',{class:'roster-edit-label'},'編集'));}
  id.oninput=()=>{r.id=id.value;dirty();label();};name.oninput=()=>{r.name=name.value;dirty();label();};kana.oninput=()=>{r.kana=kana.value;dirty();label();};phone.oninput=()=>{r.phone=phone.value;dirty();};line.oninput=()=>{r.lineName=line.value;dirty();};nickname.oninput=()=>{r.nickname=nickname.value;dirty();};label();
  row.append(summary,node('div',{class:'roster-editor'},field('学籍番号',id,true),field('名前',name,true),field('読み方',kana),field('電話番号',phone),field('LINE名',line),field('呼び方',nickname),button('削除',()=>{d.rows.splice(i,1);dirty();draw();},'danger')));if(!r.id)row.open=true;return {record:r,element:row};
 });replace(host,...rowElements.map(({element})=>element));filter();}
 draw();replace(app,opsTitle('部員名簿',()=>{if(state.schemaDirty&&!confirm('未保存の変更を破棄して戻りますか？'))return;state.schemaDirty=false;if(state.developerPanel)developerAdminHome();else renderDirector();}),node('p',{},'学年は毎年4月を境に学籍番号から計算します。5年目以降はOB・OGです。'),node('div',{class:'actions'},button('部員を追加',()=>{d.rows.push({id:'',name:'',kana:''});search.value='';dirty();draw();}),opsButton('変更を一括保存',async()=>{await rpc('roster',{op:'save',revision:d.revision,rows:d.rows});state.schemaDirty=false;await memberRosterOpen();message('保存しました。');},true),opsButton('CSVを出力',()=>downloadCsv(memberRosterExportData(saved))),opsButton('一覧を見る',()=>memberRosterList(saved))),notice,node('div',{class:'filters'},field('部員を検索',search)),empty,host);
}

const rosterDirector=renderDirector;renderDirector=function(){rosterDirector();const menu=app.querySelector('.officer-menu');(menu||app).append(button('部員名簿',memberRosterOpen));};
const contextualTitle=opsTitle;opsTitle=function(title,back){$('pageTitle').textContent=title;return contextualTitle(title,back);};
const contextualDashboard=renderDashboard;renderDashboard=function(){contextualDashboard();$('pageTitle').textContent=(groups[state.group]||'活動')+'管理';};


function createTentativeVoteQueue(send, host) {
  const votes = new Map();
  let version = 0;

  function beforeUnload(event) {
    if (![...votes.values()].some(vote => vote.pending)) return;
    event.preventDefault();
    event.returnValue = '';
  }
  host.addEventListener?.('beforeunload',beforeUnload);

  async function save(vote) {
    vote.pending = true;
    vote.render?.(vote);
    try {
      while (vote.desired !== vote.confirmed) {
        const target = vote.desired;
        const result = await send({op:'vote',id:vote.id,attending:target});
        if (vote.retired) return;
        vote.confirmed = result.attending === true;
        if (vote.desired === target) vote.desired = vote.confirmed;
        vote.version = ++version;
        vote.render?.(vote);
      }
    } catch (error) {
      if (vote.retired) return;
      vote.desired = vote.confirmed;
      vote.closed = error.code === 'TENTATIVE_CLOSED';
      vote.error = vote.closed ? '受付は終了しました。' : '保存できませんでした。もう一度お試しください。';
      vote.version = ++version;
    } finally {
      vote.pending = false;
      vote.render?.(vote);
    }
  }

  return {
    version: () => version,
    pending: () => [...votes.values()].some(vote=>vote.pending),
    clearSession() {
      for (const vote of votes.values()) { vote.retired=true; vote.render=null; }
      votes.clear();
      version++;
    },
    clearViews() { for (const vote of votes.values()) vote.render = null; },
    bind(owner, poll, readVersion, render) {
      const key = JSON.stringify([owner,poll.id]);
      let vote = votes.get(key);
      if (!vote) {
        vote = {id:poll.id,version:0,pending:false,error:''};
        votes.set(key,vote);
      }
      if (!vote.pending && readVersion >= vote.version) {
        vote.desired = vote.confirmed = poll.attending === true;
        vote.closed = poll.open === false;
      }
      vote.render = render;
      render(vote);
      return () => {
        if (vote.closed || vote.retired) return;
        vote.desired = !vote.desired;
        vote.error = '';
        vote.version = ++version;
        if (vote.pending) vote.render?.(vote);
        else return save(vote);
      };
    }
  };
}

const tentativeVoteQueue = window.oamTentativeVotes ||
  createTentativeVoteQueue(payload => rpc('tentativeAttendance',payload),window);

function tentativeAttendanceHome(polls = [], readVersion = tentativeVoteQueue.version()) {
  if (!polls.length) return null;
  const owner = (accountUser || boot.account)?.email || '';
  return node('section',{class:'home-activities'},node('h2',{},visualApp?'参加意向調査':'仮出欠'),
    node('div',{class:'edition-grid'},polls.map(poll => {
      const status = node('p',{role:'status',hidden:true});
      const reception = receptionBadge('受付中',true);
      if (visualApp) reception.classList.add('visual-poll-status');
      const checkbox = node('span',{class:'tentative-choice-check','aria-hidden':'true'},visualApp?visualIcon('check'):null);
      const toggle = node('button',{type:'button',class:'card-reception-header',
        'aria-label':poll.name+'の仮出欠',onclick:event=>{
          const clickedAt = event.timeStamp;
          if (clickedAt > 0 && typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => console.info('[OAM PERF] tentativeAttendance/vote/feedback: ' +
              Math.round(performance.now()-clickedAt) + ' ms'));
          }
          return change();
        }},
        visualApp?node('span',{class:'visual-poll-title'},node('strong',{},poll.name),reception):node('span',{},poll.name),
        node('span',{class:'tentative-choice-controls'},visualApp?null:reception,checkbox));
      const card = node('article',{class:'card tentative-choice'},node('h3',{},toggle),status);
      const change = tentativeVoteQueue.bind(owner,poll,readVersion,vote=>{
        reception.classList.toggle('open',!vote.closed);
        reception.classList.toggle('closed',vote.closed);
        reception.textContent = vote.closed ? '受付終了' : '受付中';
        card.classList.toggle('card-success',vote.desired);
        toggle.setAttribute('aria-pressed',String(vote.desired));
        toggle.disabled = vote.closed;
        status.textContent = vote.error;
        status.hidden = !vote.error;
      });
      return card;
    })));
}

function tentativeAttendanceEntry(back) {
  if (!accountUser?.roles.some(role => ['director','accounting','camp','project'].includes(role))) return null;
  return node('div',{class:'card'},opsButton('仮出欠',()=>tentativeAttendanceManage(back)));
}

async function tentativeAttendanceManage(back) {
  loading();
  try {
    const polls = await rpc('tentativeAttendance',{op:'manage'});
    replace(app,opsTitle('仮出欠',back),node('div',{class:'filters'},
      opsButton('仮出欠を作成',() => {
        const name = input('');
        showDialog('仮出欠を作成',field('活動名',name,true),[
          opsButton('受付を開始',async () => {
            await rpc('tentativeAttendance',{op:'create',name:name.value});
            $('modal').close();
            await tentativeAttendanceManage(back);
          },true),
        ]);
      },true)),
      node('div',{class:'edition-grid'},polls.length ? polls.map(poll =>
        node('article',{class:'card'},node('h3',{},poll.name),
          node('span',{class:'badge'},poll.open?'受付中':'受付終了'),
          tentativeAttendanceSummary(poll,
            opsButton(poll.open?'受付を終了':'受付を再開',async () => {
              await rpc('tentativeAttendance',{op:'setOpen',id:poll.id,revision:poll.revision,open:!poll.open});
              await tentativeAttendanceManage(back);
            })
          ))) : node('p',{class:'muted'},'仮出欠はまだありません。')));
  } catch (e) {
    replace(app,opsTitle('仮出欠',back),node('p',{class:'notice',role:'alert'},e.message));
  }
}


function tentativeAttendanceSummary(poll, action = null) {
  const yes = node('strong',{},'出席予定 '+poll.attending+' 人');
  const no = node('span',{class:'muted'},'不出席 '+poll.absent+' 人');
  const count = node('p',{class:'tentative-count'},yes,no);

  if (!Array.isArray(poll.participants)) {
    return action ? node('div',{},count,action) : count;
  }

  const view = button('一覧を見る',()=>tentativeAttendanceList(poll,data=>{
    yes.textContent='出席予定 '+data.attending+' 人';
    no.textContent='不出席 '+data.absent+' 人';
  }));

  if (!action) {
    return node('div',{class:'tentative-summary'},count,view);
  }

  return node('div',{},
    count,
    node('div',{class:'btn-row btn-section'},view,action)
  );
}

async function tentativeAttendanceList(poll,onRead) {
  const body=node('div',{},loadingCard('参加予定者一覧を読み込んでいます…'));
  showDialog('参加予定者一覧',body);
  const current=()=>$('modal').open && $('modalBody').contains(body);
  try {
    const data=await rpc('tentativeAttendance',{op:'participants',id:poll.id});
    if (!current()) return;
    onRead(data);
    const output=node('p',{role:'status','aria-live':'polite'});
    const downloads=node('div',{class:'btn-row btn-section tentative-downloads'});
    let objectUrl='';
    $('modal').addEventListener('close',()=>{
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },{once:true});
    for (const [format,label] of [['xlsx','Excel ダウンロード'],['pdf','PDF ダウンロード']]) {
      const control=button(label,()=>modalSave(control,async()=>{
        const file=await rpc('tentativeAttendance',{op:'download',id:poll.id,version:data.version,format});
        if (!current()) return;
        const bytes=Uint8Array.from(atob(file.base64),char=>char.charCodeAt(0));
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl=URL.createObjectURL(new Blob([bytes],{type:file.mime}));
        replace(output,node('a',{class:'btn',href:objectUrl,download:file.filename,target:'_self'},'保存する（'+format.toUpperCase()+'）'));
      }));
      control.classList.add('btn-download','file-'+format);
      downloads.appendChild(control);
    }
    replace(body,node('h3',{},data.name),node('p',{},'出席予定 '+data.attending+' 人 ／ 出力日 '+data.date),
      data.rows.length?null:node('p',{class:'muted'},'参加予定者はいません。'),
      downloads,output,opsTable(data.headers,data.rows));
  } catch (error) {
    if (current()) replace(body,node('p',{role:'alert'},error.message),button('再読み込み',()=>tentativeAttendanceList(poll,onRead)));
  }
}


function activityBoardHome(boards = []) {
  if (!Array.isArray(boards) || !boards.length) return null;

  const cards = boards.map(board => {
    const date = editionDateLabel(
      board.startDate,
      board.endDate,
      board.eventDates
    ) || '未定';

    const title = node('h3', {}, board.title);
    const dateLabel = node(
      'p',
      {class: 'muted visual-board-date'},
      visualApp ? date.replace(/-/g, '.') : date
    );

    const links = [
      managementCard('活動・タイムテーブル', 'clock', () => {
        activityBoardOverview(board, date);
      })
    ];

    if (board.hasFlyer) {
      links.push(managementCard('フライヤー', 'file', () => {
        return activityBoardFlyers(board);
      }));
    }

    if (boot.activityVideo && board.editionId) {
      links.push(managementCard('ライブ映像', 'music', () => {
        return showActivityVideos(board.editionId);
      }));
    }

    const heading = visualApp
      ? node('div', {class: 'visual-board-title'},
          node('div', {}, title, dateLabel),
          visualIcon('music'))
      : node('div', {}, title, dateLabel);

    const card = node('article', {class: 'card'},
      heading,
      board.announcement ? node('p', {class: 'muted'}, 'お知らせあり') : null,
      node('div', {class: 'management-card-grid btn-section'}, links),
      node('p', {class: 'subtle visual-board-updated'},
        '最終更新：' + dateText(board.updatedAt))
    );

    if (board.announcement) card.dataset.foldKeep = 'true';
    return card;
  });

  return node('section', {class: 'home-activities' + (visualApp ? ' visual-board' : ''), 'aria-label':'活動掲示板'},
    createFold(node('div', {class: 'edition-grid'}, cards)).content
  );
}

function activityBoardOverview(board, date) {
  const actions = [];

  if (board.hasTimetable) {
    actions.push(button('タイムテーブルを見る', () => activityBoardTimetable(board)));
  }

  if (board.hasPdf) {
    if (boot.boardDrivePreview || board.drivePdf) {
      actions.push(
        button('パンフレットをプレビュー', () => activityBoardPreview(board, false)),
        button('パンフレットをダウンロード', () => activityBoardPreview(board, true))
      );
    } else {
      actions.push(button('パンフレットをダウンロード', () => activityBoardDownload(board)));
    }
  }

  showDialog('活動・タイムテーブル', node('div', {},
    node('h3', {}, board.title),
    node('p', {class: 'muted'}, date),
    board.announcement
      ? node('section', {},
          node('h4', {}, 'お知らせ'),
          node('p', {class: 'pre-wrap'}, board.announcement))
      : null,
    actions.length
      ? node('div', {class: 'btn-grid btn-section'}, actions)
      : null
  ));
}

async function activityBoardTimetable(board) {
  const body = node('div',{},
    loadingCard('タイムテーブルを読み込んでいます…'));

  showDialog('タイムテーブル',body);

  const current = () =>
    $('modal').open && $('modalBody').contains(body);

  try {
    const data = await rpc('activityBoard',{
      op:'timetable',
      id:board.id
    });

    if (!current()) return;

    const days = data.days || [];
    const content = node('div',{});
    const tabs = node('nav',{
      class:'tabs btn-grid activity-board-tabs',
      'aria-label':'開催日'
    });

    function draw(index) {
      const day = days[index];

      [...tabs.children].forEach((tab,i)=>{
        tab.classList.toggle('active',i===index);
        tab.setAttribute('aria-pressed',String(i===index));
      });

      replace(content,
        day ? node('h3',{},day.date) : null,
        day && day.rows.length
          ? opsTable(
              ['開始','終了','内容','備考'],
              day.rows.map(row=>[
                row.start,
                row.end,
                row.content,
                row.note || ''
              ])
            )
          : node('p',{class:'muted'},
              'タイムテーブルはまだありません。')
      );
    }

    days.forEach((day,index)=>{
      tabs.appendChild(button(
        (index+1)+'日目（'+day.date.slice(5).replace('-','/')+'）',
        ()=>draw(index)
      ));
    });

    replace(body,
      node('h3',{},board.title),
      days.length>1 ? tabs : null,
      content
    );

    draw(0);

  } catch(error) {
    if(current()){
      replace(body,node('p',{role:'alert'},error.message));
    }
  }
}

async function activityBoardFlyers(board) {
  const body=node('div',{},loadingCard('フライヤーを読み込んでいます…'));
  showDialog('フライヤー',body);
  try {
    const files=await rpc('activityBoard',{op:'flyerList',id:board.id});
    if (!$('modal').open || !$('modalBody').contains(body)) return;
    if (!files.length) {
      replace(body,node('p',{},'フライヤーはありません。'));
      return;
    }
    const preview=node('div',{'aria-live':'polite'});
    const show=(file,download=false)=>activityBoardPreview(board,download,'flyer',file.id,preview);
    replace(body,node('div',{class:'edition-grid'},files.map(f=>node('article',{class:'card'},
      node('p',{class:'wrap-anywhere'},f.name),
      node('div',{class:'btn-row btn-section'},
        button('プレビュー',()=>show(f)),
        button('ダウンロード',()=>show(f,true)))))),preview);
    if (files.length===1) await show(files[0]);
  } catch(error) {
    if ($('modal').open && $('modalBody').contains(body)) replace(body,node('p',{role:'alert'},error.message));
  }
}

async function activityBoardPreview(board,download,kind='pdf',attachmentId='',container) {
  const label=kind==='flyer'?'フライヤー':'パンフレット';
  const body=node('div',{},loadingCard(label+'を読み込んでいます…'));
  if (container) replace(container,body);
  else showDialog(label,body);
  const current=()=>$('modal').open && $('modalBody').contains(body);
  try {
    const file=await rpc('activityBoard',{op:'preview',id:board.id,kind,...(attachmentId?{attachmentId}:{})});
    if(!current()) return;
    const link=(href,text)=>node('a',{class:'btn',href,target:'_blank',rel:'noopener noreferrer'},text);
    const actions=node('div',{class:'btn-row btn-section'},link(file.open,'Drive で開く'),link(file.download,'ダウンロード'));
    if(download){replace(body,node('h3',{},file.filename),actions);return;}
    const status=node('p',{role:'status'},'表示されない場合は「Drive で開く」を選んでください。');
    const frame=node('iframe',{src:file.preview,title:file.filename,class:'board-pdf-preview',referrerPolicy:'no-referrer'});
    frame.addEventListener('error',()=>{status.textContent='プレビューを表示できません。Drive で開いてください。';});
    $('modal').addEventListener('close',()=>frame.remove(),{once:true});
    replace(body,node('h3',{},file.filename),frame,status,actions);
  } catch(error) {
    if(current()) replace(body,node('p',{role:'alert'},error.message || 'プレビューを取得できませんでした。'));
  }
}

async function activityBoardDownload(board) {
  const body = node('div',{},
    loadingCard('パンフレットを読み込んでいます…'));

  showDialog('パンフレット',body);

  const current = () =>
    $('modal').open && $('modalBody').contains(body);

  try {
    const file = await rpc('activityBoard',{
      op:'download',
      id:board.id
    });

    if(!current()) return;

    if (file.open && file.download) {
      replace(body,node('h3',{},file.filename),node('div',{class:'btn-row btn-section'},
        node('a',{class:'btn',href:file.open,target:'_blank',rel:'noopener noreferrer'},'Driveで開く'),
        node('a',{class:'btn',href:file.download,target:'_blank',rel:'noopener noreferrer'},'ダウンロード')));
      return;
    }
    const bytes = Uint8Array.from(
      atob(file.base64),char=>char.charCodeAt(0));

    const url = URL.createObjectURL(
      new Blob([bytes],{type:'application/pdf'}));

    $('modal').addEventListener('close',()=>{
      URL.revokeObjectURL(url);
    },{once:true});

    replace(body,
      node('h3',{},board.title),
      node('p',{class:'wrap-anywhere'},file.filename),
      node('a',{
        class:'btn btn-download file-pdf',
        href:url,
        download:file.filename
      },'PDFを保存する')
    );

  } catch(error) {
    if(current()){
      replace(body,node('p',{role:'alert'},error.message));
    }
  }
}


// The internal output is intentionally only a heading and two columns.
function activityBoardSimpleSchedule(title,rows) {
  const active=rows.filter(r=>!r.inactive).sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'));
  const multi=new Set(active.map(r=>r.date).filter(Boolean)).size>1;
  const time=r=>[multi&&r.date?r.date.slice(5).replace('-','/'):null,
    r.start&&r.end?r.start+' – '+r.end:r.start||r.end||'未定'].filter(Boolean).join(' ');
  const table=node('table',{class:'staff-timetable','aria-label':'バンド名と出演時間'},node('tbody',{},active.map(r=>
    node('tr',{},node('th',{scope:'row'},r.content),node('td',{},time(r))))));
  const content=node('section',{class:'staff-timetable-output'},node('h2',{},title),table);
  function download() {
    const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const html='<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>body{font:16px system-ui,sans-serif;color:#222;background:#fff;margin:0 auto;padding:16px;max-width:680px}h1{font-size:1.35rem;overflow-wrap:anywhere;margin:0 0 18px}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border-bottom:1px solid #ddd;padding:12px 4px;vertical-align:top;overflow-wrap:anywhere}th{text-align:left;font-weight:600;width:53%}td{text-align:right;font-variant-numeric:tabular-nums}@media(max-width:400px){body{padding:12px}th,td{font-size:14px}}@media print{body{padding:0}tr{break-inside:avoid}}</style><h1>'+esc(title)+'</h1><table aria-label="バンド名と出演時間"><tbody>'+active.map(r=>'<tr><th scope="row">'+esc(r.content)+'</th><td>'+esc(time(r))+'</td></tr>').join('')+'</tbody></table></html>';
    const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
    const a=node('a',{href:url,download:(title||'timetable').replace(/[\\/:*?"<>|]/g,'_')+'_タイムテーブル.html'});
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  showDialog('タイムテーブル',content,[button('ファイル出力',download)]);
}

async function activityBoardStaffTimetable(board) {
  const pending=loadingCard('タイムテーブルを読み込んでいます…');
  showDialog('タイムテーブル',pending);
  try {
    const data=await rpc('activityBoard',{op:'staffTimetable',id:board.id});
    if (pending.isConnected && $('modal').open) activityBoardSimpleSchedule(data.title,data.rows||[]);
  } catch(error) {if(pending.isConnected) replace(pending,node('p',{role:'alert'},error.message));}
}

async function activityBoardManage(back = accountProfile, scope = "", reopenId='') {
  const pending = loadingCard('活動掲示板を読み込んでいます…');

  replace(app,opsTitle('Web管理',back),pending);

  try {
    const response=await rpc('activityBoard',{op:'manage',editionId:scope});
    const boards=response.boards||response,editions=response.editions,driveOwner=response.driveImportOwner||'';
    if (!app.contains(pending)) return;

    if (reopenId) {
      const found=boards.find(b=>b.id===reopenId);
      if (found) return activityBoardEdit(found,back,editions,scope,driveOwner,found.autoShare===true);
    }
    const labels = {
      draft:'非公開',
      published:'公開中',
      archived:'アーカイブ'
    };

    replace(app,
      opsTitle('Web管理',back),

      node('section',{class:'card'},
        node('h2',{},'活動掲示板'),
        node('div',{class:'btn-row btn-section'},
          boot.activityVideo && ((accountUser||boot.account)?.developer || (accountUser||boot.account)?.roles?.some(r=>r==='director'||r==='photographer'))
            ?opsButton('撮影管理',()=>videoManagement(()=>activityBoardManage(back,scope))):null,
          scope&&boards.length?null:opsButton('新規作成',
            ()=>activityBoardEdit(null,back,editions,scope,driveOwner,response.autoShare===true),true))
      ),

      node('div',{class:'edition-grid'},
        boards.length
          ? boards.map(b=>node('article',{class:'card'},
              node('h3',{class:'wrap-anywhere'},b.title),
              receptionBadge(
                labels[b.status] || '非公開',
                b.status==='published',
                b.status==='archived'
              ),
              node('p',{class:'muted'},
                editionDateLabel(b.startDate,b.endDate,b.eventDates)),
              node('p',{class:'subtle'},
                '最終更新：'+dateText(b.updatedAt)),
              node('div',{class:'btn-row btn-section'},
                opsButton('編集する',()=>activityBoardEdit(b,back,editions,scope,driveOwner,b.autoShare===true)),
                opsButton('タイムテーブル出力',()=>activityBoardStaffTimetable(b)))
            ))
          : node('p',{class:'muted'},
              '活動掲示板はまだありません。')
      )
    );
  } catch(error) {
    if (app.contains(pending)) {
      replace(app,
        opsTitle('Web管理',back),
        node('p',{role:'alert'},error.message),
        opsButton('再読み込み',
          ()=>activityBoardManage(back,scope))
      );
    }
  }
}

function activityBoardEdit(old,back,editions,scope="",driveOwner="",autoShare=old?.autoShare===true) {
  const b = old || {};
  const id = b.id || uuid();

  const title = input(b.title || '');
  const start = input(b.startDate || '','date');
  const end = input(b.endDate || '','date');
  let removeFlyer=false;
  const flyerName=node('p',{class:'muted wrap-anywhere'},b.flyerName||'未登録');
  const edition=editions?select([['','活動を選択'],...editions.map(e=>[e.id,e.year+' '+e.name])],b.editionId||scope||''):null;
  function syncEdition() {
    const e=editions?.find(e=>e.id===edition.value);
    title.readOnly=start.readOnly=end.readOnly=!!e;
    title.value=e?e.name:b.title||'';
    start.value=e?e.eventDate||'':b.startDate||'';
    end.value=e?e.eventEnd||e.eventDate||'':b.endDate||'';
    drivePdfPanel.hidden=!e;legacyPdfPanel.hidden=!!e;flyerPanel.hidden=!e;
    draw();
    syncConfirmed();
  }
  if (edition) {
    edition.disabled=!!b.editionId||!!scope;
    edition.onchange=()=>{
      drivePdf.value='';driveFlyers.value='';pdf.value='';uploadTasks.clear();replace(selectedFlyers);removePdf=false;pdfName.textContent=b.pdfName||'未登録';
      syncEdition();
    };
  }
  const announcement = textArea(b.announcement || '');

  const pdf = node('input',{
    type:'file',
    accept:'.pdf,application/pdf'
  });

  const pdfName = node('p',{class:'muted wrap-anywhere'},
    b.pdfName || '未登録');

  pdf.addEventListener('change',()=>{if(pdf.files[0]){removePdf=false;pdfName.textContent=pdf.files[0].name;}});
  const drivePdf=node('input',{type:'file',accept:'.pdf,application/pdf'});
  const driveFlyers=node('input',{type:'file',accept:'.pdf,application/pdf',multiple:true});
  const uploadTasks=new Map();
  const selectedFlyers=node('div',{class:'muted subtle','aria-live':'polite'});
  const flyerRemovals=new Set();
  const openDrive=(href,label)=>node('a',{class:'btn',href,target:'_blank',rel:'noopener noreferrer'},label);
  const driveHint=node('div',{class:'muted subtle'},
    node('p',{},'端末からPDFを選択し、非公開で保存してください。活動別フォルダへアップロードされます。完了まで画面を閉じないでください。'),
    node('p',{},autoShare?'公開時に閲覧対象の学校アカウントへ自動で共有します。':'保存後にDriveの閲覧権限を設定してから公開してください。'));
  const sharingHint=(url)=>autoShare?null:url?openDrive(url,'保存済みPDFのDrive共有設定'):
    node('p',{class:'muted subtle'},'Driveの所有者に閲覧権限の設定を依頼してください。');
  function flyerAttachmentRow(f) {
    const state=node('p',{class:'wrap-anywhere'},f.name);
    const toggle=button('登録解除',()=>{
      if(saving)return;
      if (flyerRemovals.has(f.id)) {flyerRemovals.delete(f.id);toggle.textContent='登録解除';state.textContent=f.name;}
      else {flyerRemovals.add(f.id);toggle.textContent='元に戻す';state.textContent=f.name+'（保存時に登録解除）';}
    });
    return node('article',{class:'card'},state,node('div',{class:'btn-row btn-section'},sharingHint(f.manageUrl),toggle));
  }
  drivePdf.addEventListener('change',()=>{
    uploadTasks.delete('pdf');
    if(drivePdf.files[0]){removePdf=false;pdfName.textContent=drivePdf.files[0].name+'（保存時にアップロード）';}
    else pdfName.textContent=removePdf?'未登録':b.pdfName||'未登録';
  });
  driveFlyers.addEventListener('change',()=>{
    for(const key of uploadTasks.keys()) if(key.startsWith('flyer:')) uploadTasks.delete(key);
    replace(selectedFlyers,...Array.from(driveFlyers.files).map(file=>node('p',{class:'wrap-anywhere'},file.name+'（'+(file.size/1048576).toFixed(1)+' MB）')));
  });
  const audienceButton=!autoShare && (b.drivePdfManageUrl || b.flyerAttachments?.some(f=>f.manageUrl))?opsButton('Drive閲覧対象を確認',async()=>{
    const list=await rpc('activityBoard',{op:'driveAudience',id:b.id});
    const addresses=textArea(list.join(', '));addresses.readOnly=true;
    showDialog('Driveの閲覧対象',node('div',{},node('p',{},'下のアドレスをコピーし、保存済みPDFのDrive共有画面で閲覧者として追加してください。一般的なアクセスは制限付きのままにしてください。'),field('閲覧者（'+list.length+'名）',addresses)));
  }):null;
  const status = node('p',{role:'status','aria-live':'polite'});
  const rows = (b.timetable || []).map(r=>({...r}));

  const timetable = node('div',{});
  const syncStatus=node('p',{class:'muted subtle',role:'status','aria-live':'polite'});
  let syncToken=0,syncPending=false,syncedEdition='',syncError=false;
  function mergeConfirmed(bands) {
    const byKey=new Map(bands.map(b=>[b.sourceKey,b])),seen=new Set();
    for (const row of rows) if(row.sourceKey) {
      const band=byKey.get(row.sourceKey);seen.add(row.sourceKey);
      row.inactive=!band;if(band)row.content=band.content;
    }
    for (const band of bands) if(!seen.has(band.sourceKey))
      rows.push({...band,date:start.value||'',start:'',end:'',note:'',inactive:false});
  }
  async function syncConfirmed() {
    const id=edition?.value||'',token=++syncToken;
    if (!id) {syncPending=false;syncError=false;syncStatus.textContent='';return;}
    if (syncedEdition && syncedEdition!==id) {
      // A new unsaved board can switch activities; never move source rows between them.
      for(let i=rows.length-1;i>=0;i--)if(rows[i].sourceKey)rows.splice(i,1);
      draw();
    }
    syncedEdition=id;syncPending=true;syncError=false;
    syncStatus.textContent='確認済みバンドを読み込んでいます…';
    try {
      const bands=await rpc('activityBoard',{op:'confirmedBands',editionId:id});
      if(token!==syncToken || !app.contains(timetable))return;
      if(opsCancelActiveDrag)opsCancelActiveDrag();
      mergeConfirmed(bands);
      const manualDuplicates=rows.some(r=>!r.sourceKey && bands.some(b=>b.content===r.content));
      syncStatus.textContent=bands.length+'件の出演バンドを連携しました。'+(manualDuplicates?' 同名の手入力項目があります。時間を確認し、不要な項目を削除してください。':'');draw();
    } catch(error) {
      if(token===syncToken){syncError=true;syncStatus.textContent=error.message||'バンドを取得できませんでした。';}
    } finally {if(token===syncToken)syncPending=false;}
  }
  let selected = '';
  let removePdf = false;
  let saving = false;

  function dates() {
    const actual=editions?.find(e=>e.id===edition?.value)?.eventDates;
    if (actual) return actual;
    const first = new Date(start.value+'T00:00:00Z');
    const last = new Date(end.value+'T00:00:00Z');

    if (!Number.isFinite(first.getTime()) ||
        !Number.isFinite(last.getTime()) ||
        first > last) return [];

    const result = [];

    while (first <= last) {
      result.push(first.toISOString().slice(0,10));
      if (result.length > 14) return [];
      first.setUTCDate(first.getUTCDate()+1);
    }

    return result;
  }

  function draw() {
    const days = dates();

    const linked=!!edition?.value;
    if (!days.length && !linked) {
      replace(timetable,node('p',{class:'muted'},'開催日を設定してください。'));
      return;
    }
    if (!days.includes(selected)) selected = days[0]||'';
    const tabs = node('nav',{class:'tabs btn-grid activity-board-tabs','aria-label':'開催日'},days.map((date,i)=>{
      const tab=button((i+1)+'日目（'+date.slice(5).replace('-','/')+'）',()=>{selected=date;draw();});
      tab.classList.toggle('active',date===selected);tab.setAttribute('aria-pressed',String(date===selected));return tab;
    }));
    // Unassigned/out-of-range rows remain visible on the first day for repair.
    const items=rows.filter(r=>r.date===selected || (selected===(days[0]||'') && !days.includes(r.date)));
    function reorder() {
      const slots=rows.map((r,i)=>items.includes(r)?i:-1).filter(i=>i>=0);
      slots.forEach((slot,i)=>rows[slot]=items[i]);
    }
    const cards=items.map((r,i)=>{
      const from=input(r.start||'','time'),to=input(r.end||'','time'),content=input(r.content||''),note=input(r.note||'');
      from.oninput=()=>r.start=from.value;to.oninput=()=>r.end=to.value;
      content.oninput=()=>r.content=content.value;note.oninput=()=>r.note=note.value;
      content.readOnly=!!r.sourceKey;
      const day=days.length?select([['','日付未定'],...days.map(d=>[d,d])],r.date||''):null;
      if(day)day.onchange=()=>{r.date=day.value;draw();};
      const remove=(!r.sourceKey||r.inactive)?button('削除',()=>{rows.splice(rows.indexOf(r),1);draw();},'danger'):null;
      return node('div',{class:'card field-card activity-board-item'},
        node('div',{class:'field-head'},node('strong',{class:'wrap-anywhere'},(i+1)+'. '+(r.content||'項目')),
          opsDragHandle(i,items,reorder,draw),remove||node('span',{})),
        r.inactive?node('p',{class:'notice'},'出演対象外（出力されません）'):null,
        !days.includes(r.date)&&r.date?node('p',{class:'notice'},'開催期間外の日付です。日付を選び直してください。'):null,
        day&&(days.length>1||r.date!==selected)?field('開催日',day):null,
        node('div',{class:'btn-row activity-board-fields'},field('開始',from),field('終了',to)),
        r.sourceKey?null:field('内容',content),field('備考',note));
    });
    replace(timetable,linked?node('div',{class:'board-sync-bar'},syncStatus,button('出演バンドを再読込',syncConfirmed)):null,
      days.length>1?tabs:null,node('h3',{},selected||'開催日程未定'),
      node('div',{class:'edition-grid activity-board-items'},cards),
      node('div',{class:'btn-section'},button('＋ 項目を追加',()=>{
        if(rows.length>=150){status.textContent='150項目以内にしてください。';return;}
        rows.push({date:selected,start:'',end:'',content:'',note:''});draw();
      })));
  }

  start.onchange = ()=>{
    if (!end.value || end.value<start.value) {
      end.value=start.value;
    }
    draw();
  };

  end.onchange = draw;

  pdf.onchange = ()=>{
    const file = pdf.files[0];
    if (file) {
      removePdf=false;
      pdfName.textContent=file.name;
    }
  };

  function preview() {
    const days = dates();

    if (!days.length && !edition?.value) {
      status.textContent='開催日を確認してください。';
      return;
    }

    const body = node('div',{},
      node('h3',{},title.value),
      node('p',{class:'muted'},
        editionDateLabel(start.value,end.value,dates())),
      node('p',{class:'pre-wrap'},announcement.value),
      node('p',{class:'wrap-anywhere'},'パンフレット：'+pdfName.textContent),
      ...days.map(date=>
        node('section',{},
          node('h3',{},date),
          opsTable(
            ['開始','終了','内容','備考'],
            rows.filter(r=>r.date===date && !r.inactive)
              .map(r=>[r.start,r.end,r.content,r.note])
          )
        )
      )
    );

    showDialog('プレビュー',body);
  }

  async function readPdf(source=pdf) {
    const file = source.files[0];
    if (!file) return null;

    if (!/\.pdf$/i.test(file.name) ||
        file.size > 5*1024*1024) {
      throw Error('5MB以内のPDFを選択してください。');
    }

    return new Promise((resolve,reject)=>{
      const reader = new FileReader();

      reader.onload = ()=>resolve({
        filename:file.name,
        base64:String(reader.result).split(',')[1]
      });

      reader.onerror = ()=>reject(
        Error('ファイルを読み込めませんでした。')
      );

      reader.readAsDataURL(file);
    });
  }

  function boardChunkBase64(blob) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.onerror=()=>reject(Error('ファイルを読み込めませんでした。'));
      reader.readAsDataURL(blob);
    });
  }

  async function uploadLocalPdf(file,kind,key,position,total,editionId,editionRevision) {
    if (!file || !/\.pdf$/i.test(file.name) || file.size<5) throw Error('PDFファイルを選択してください。');
    let task=uploadTasks.get(key);
    if (!task) {
      status.textContent='アップロード準備中（'+position+'/'+total+'）：'+file.name;
      const start=await rpc('activityBoard',{op:'uploadBegin',id,revision:b.revision||'',editionId,editionRevision,kind,
        filename:file.name,size:file.size});
      if (!start.token || !Number.isSafeInteger(start.chunkBytes) || start.chunkBytes<1) throw Error('アップロードを開始できません。');
      task={token:start.token,chunkBytes:start.chunkBytes,next:0,receipt:null};
      uploadTasks.set(key,task);
    }
    let stalled=0;
    while (!task.receipt) {
      if (!app.contains(status)) throw Error('アップロードを再開するにはファイルを選び直してください。');
      const offset=task.next;
      status.textContent='アップロード中（'+position+'/'+total+'）：'+file.name+' '+Math.floor(offset/file.size*100)+'%';
      const base64=await boardChunkBase64(file.slice(offset,Math.min(file.size,offset+task.chunkBytes)));
      let result;
      for (let attempt=0;attempt<3;attempt++) {
        try {result=await rpc('activityBoard',{op:'uploadChunk',token:task.token,offset,pdf:{base64}});break;}
        catch(error) {
          if (attempt===2 || !app.contains(status)) throw error;
          await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
        }
      }
      if (!Number.isSafeInteger(result.next) || result.next<offset || result.next>file.size ||
          (result.next===file.size && !result.receipt)) throw Error('アップロードの結果を確認できません。');
      stalled=result.next===offset?stalled+1:0;
      if(stalled>=3) throw Error('アップロードが中断しました。もう一度保存してください。');
      task.next=result.next;task.receipt=result.receipt||null;
    }
    status.textContent='アップロード完了（'+position+'/'+total+'）：'+file.name;
    return task.receipt;
  }

  async function save(boardStatus) {
    if (saving) return;

    saving=true;
    saveButtons.forEach(btn=>btn.disabled=true);
    const lockedInputs=[drivePdf,driveFlyers,pdf,...(edition?[edition]:[])].map(el=>[el,el.disabled]);
    lockedInputs.forEach(([el])=>el.disabled=true);
    status.textContent='保存しています…';

    try {
      if (edition && !b.id && !edition.value) throw Error('活動を選択してください。');
      if (!dates().length && !edition?.value) {
        throw Error('開催日を確認してください。');
      }

      if (edition?.value && (syncPending || syncError)) throw Error('出演バンドの読み込みを完了してください。');
      const driveMode=!!edition?.value;
      const brochure=driveMode?drivePdf.files[0]:null,flyerSelections=driveMode?Array.from(driveFlyers.files):[];
      const total=Number(!!brochure)+flyerSelections.length;
      if (flyerSelections.length+(b.flyerAttachments||[]).length-flyerRemovals.size>20)
        throw Error('フライヤーは20件まで登録できます。');
      if (total && boardStatus!=='draft') throw Error('先に「非公開で保存」を選択してください。');
      if (total && b.status==='published' && !confirm('活動掲示板を非公開にしてPDFを登録します。よろしいですか？')) {status.textContent='保存を取り消しました。';return;}
      if ([brochure,...flyerSelections].filter(Boolean).some(file=>!(/\.pdf$/i.test(file.name))||file.size<5))
        throw Error('PDFファイルを選択してください。');
      const editionId=edition?.value||'',editionRevision=editions?.find(e=>e.id===editionId)?.revision||'';
      let position=0;
      const uploadPdf=brochure?await uploadLocalPdf(brochure,'pdf','pdf',++position,total,editionId,editionRevision):null;
      const uploadFlyers=[];
      for (let i=0;i<flyerSelections.length;i++) {
        uploadFlyers.push(await uploadLocalPdf(flyerSelections[i],'flyer','flyer:'+i,++position,total,editionId,editionRevision));
      }
      status.textContent='保存しています…';
      await rpc('activityBoard',{
        op:'save',syncConfirmed:!!edition?.value,
        id,
        revision:b.revision || '',
        editionId:edition?.value||'',
        editionRevision:editions?.find(e=>e.id===edition.value)?.revision||'',
        removeFlyer,uploadPdf,uploadFlyers,removeFlyerAttachments:[...flyerRemovals],
        title:title.value,
        startDate:start.value,
        endDate:end.value,
        announcement:announcement.value,
        timetable:rows,
        status:boardStatus,
        removePdf,
        pdf:driveMode?null:await readPdf()
      });

      await activityBoardManage(back,scope,total?id:'');

    } catch(error) {
      status.textContent=error.message;
    } finally {
      saving=false;
      lockedInputs.forEach(([el,disabled])=>el.disabled=disabled);
      saveButtons.forEach(btn=>btn.disabled=false);
    }
  }

  const draft = button('非公開で保存',()=>save('draft'));
  const publish = button(autoShare && b.status==='published'?'公開内容・閲覧権限を更新':'公開する',()=>save('published'),true);
  const archive = button('アーカイブ',()=>save('archived'));
  const saveButtons = [draft,publish,archive];

  const drivePdfPanel=node('div',{hidden:!edition?.value},
    driveHint,field('PDFファイルを選択',drivePdf),
    b.drivePdf?sharingHint(b.drivePdfManageUrl):null);
  const legacyPdfPanel=node('div',{hidden:!!edition?.value},field('PDFファイル',pdf),
    node('p',{class:'muted subtle'},'旧活動：PDF形式・5MB以内'));
  const flyerPanel=node('section',{class:'card',hidden:!edition?.value},
    node('h2',{},'フライヤー'),
    b.flyerName?node('div',{},flyerName,button('旧フライヤーを下げる',()=>{if(saving)return;removeFlyer=true;flyerName.textContent='保存時に登録解除';},'danger')):null,
    (b.flyerAttachments||[]).map(flyerAttachmentRow),
    field('PDFファイルを選択（複数選択可）',driveFlyers),selectedFlyers,
    node('p',{class:'muted subtle'},autoShare?'各PDFの閲覧権限は公開・公開停止に合わせて更新されます。':'複数のPDFを登録できます（20件まで）。パンフレットと同じ方法で共有してください。'),
    audienceButton);

  replace(app,
    opsTitle('活動掲示板を編集',
      ()=>activityBoardManage(back,scope)),

    node('div',{class:'activity-board-editor'},node('section',{class:'card'},
      edition?field('連携する活動',edition,!b.id):null,
      field('活動名',title,true),

      node('div',{class:'btn-row activity-board-fields'},
        field('開始日',start,true),
        field('終了日',end,true)
      ),

      field('お知らせ',announcement)
    ),

    node('section',{class:'card'},
      node('h2',{},'パンフレット'),
      pdfName,
      drivePdfPanel,legacyPdfPanel,
      button('パンフレットを削除',()=>{
        if(saving)return;removePdf=true;
        uploadTasks.delete('pdf');pdf.value='';drivePdf.value='';
        pdfName.textContent='未登録';
      },'danger')
    ),

    edition?flyerPanel:null,
    node('section',{class:'card'},
      node('h2',{},'タイムテーブル'),
      button('簡易タイムテーブル出力',()=>{if(syncPending||syncError){status.textContent='出演バンドの読み込みを完了してください。';return;}activityBoardSimpleSchedule(title.value,rows);}),
      timetable
    ),

    node('section',{class:'card'},
      status,
      node('div',{class:b.id?'btn-row':'btn-grid'},
        button('プレビュー',preview),
        b.id ? archive : null),
      node('div',{class:'btn-row btn-section'},draft,publish)
    ))
  );

  if (edition) syncEdition(); else draw();
}

// This module has no initialization, upload transport, or prefetch.
function videoGroups_(rows) {
  const groups=new Map();
  for (const row of rows) {
    if (!groups.has(row.bandId)) groups.set(row.bandId,{name:row.bandName,rows:[]});
    groups.get(row.bandId).rows.push(row);
  }
  return [...groups.values()];
}

function videoFillPlayer_(host,file,title,retry) {
  const open=node('a',{class:'btn',href:file.open,target:'_blank',rel:'noopener noreferrer'},'Driveで開く');
  replace(host,file.processing
    ?node('p',{role:'status'},'動画を処理中です')
    :node('iframe',{class:'board-pdf-preview',title,src:file.preview,loading:'lazy',
      allowFullscreen:true,referrerPolicy:'no-referrer'}),
    node('div',{class:'btn-grid'},open,file.processing?opsButton('再試行',retry):null));
}

function openStageVideoPreview_(load,title) {
  const host=node('div');
  const modal=$('modal');
  const current=()=>modal.open && host.isConnected;
  let version=0;
  async function fetchPreview() {
    const request=++version;
    replace(host,loadingCard('動画を確認しています…'));
    try {
      const file=await load();
      if (current() && request===version) videoFillPlayer_(host,file,title,fetchPreview);
    } catch(e) {
      if (current() && request===version) replace(host,node('p',{role:'alert'},e.message),opsButton('再試行',fetchPreview));
    }
  }
  showDialog(title,host);
  modal.addEventListener('close',()=>{
    if (!modal.open) {version++;replace(host);}
  },{once:true});
  return fetchPreview();
}

async function showActivityVideos(editionId) {
  const host=node('div',{},loadingCard('ライブ映像を読み込んでいます…'));
  const modal=$('modal');
  showDialog('ライブ映像',host);
  const current=()=>modal.open && host.isConnected;
  let version=0,activePlayer;
  modal.addEventListener('close',()=>{
    if (!modal.open) {version++;replace(host);}
  },{once:true});
  try {
    const rows=await rpc('activityVideo',{op:'library',editionId});
    if (!current()) return;
    function videoCard(row) {
      const player=node('div');
      async function play() {
        const request=++version;
        if (activePlayer) replace(activePlayer);
        activePlayer=player;
        replace(player,loadingCard('動画を確認しています…'));
        try {
          const file=await rpc('activityVideo',{op:'play',editionId,id:row.id});
          if (current() && request===version) videoFillPlayer_(player,file,row.title,play);
        } catch(e) {
          if (current() && request===version) replace(player,node('p',{role:'alert'},e.message),opsButton('再試行',play));
        }
      }
      return node('article',{class:'card'},node('strong',{class:'wrap-anywhere'},row.title),
        row.angle?node('p',{class:'muted'},'撮影アングル：'+row.angle):null,opsButton('再生',play),player);
    }
    replace(host,rows.length?node('div',{class:'video-review-grid'},videoGroups_(rows).map(group=>
      node('section',{class:'card'},node('h3',{class:'wrap-anywhere'},group.name),...group.rows.map(videoCard)))):
      node('p',{},'公開中の映像はありません。'));
  } catch(e) {
    if (current()) replace(host,node('p',{role:'alert'},e.message));
  }
}

async function videoManagement(back=accountProfile) {
  const pending=loadingCard('担当する活動を読み込んでいます…');
  replace(app,opsTitle('撮影管理',back),pending);
  const editions=await rpc('activityVideo',{op:'editions'});
  if (!pending.isConnected) return;
  const selection=select([['','活動を選択'],...editions.map(e=>[e.id,e.name])],'');
  const screen=node('div');
  const viewer=accountUser||boot.account;
  const isDirector=viewer?.developer || viewer?.roles?.includes('director');
  const render=async(retained=null)=>{
    const id=selection.value;
    if (!id) {replace(screen);return;}
    const waiting=loadingCard('動画の登録状況を読み込んでいます…');
    replace(screen,waiting);
    try {
      const data=await rpc('activityVideo',{op:'manage',editionId:id});
      if (!waiting.isConnected) return;
      videoManagementEdition(screen,id,data,render,retained);
    } catch(e) {
      if (waiting.isConnected) replace(screen,node('p',{role:'alert'},e.message),opsButton('再読み込み',render));
    }
  };
  selection.onchange=()=>render();
  replace(app,opsTitle('撮影管理',back),node('section',{class:'card'},field('活動',selection),
    isDirector?opsButton('部員の入部年度',activityAdmissionEditor):null),screen);
  if (editions.length===1) {selection.value=editions[0].id;await render();}
}

function videoManagementEdition(host,editionId,data,reload,retained=null) {
  const {bands,rows,rights,settings,revision,angles}=data;
  const call=(op,props={})=>rpc('activityVideo',{...props,op,editionId,revision});
  const nameOf=id=>bands.find(band=>band.id===id)?.name||'未割り当て';
  const taken=new Set(rows.map(row=>row.bandId));
  const missing=bands.filter(band=>!taken.has(band.id));
  const drafts=rows.filter(row=>row.status==='draft');
  const editableDrafts=drafts.filter(row=>row.canEdit!==false);
  const published=rows.filter(row=>row.status==='published');
  const candidates=node('div');
  const selectBand=id=>select([['','未割り当て'],...bands.map(b=>[b.id,b.name])],id);
  const selectAngle=value=>select(angles.map(angle=>[angle,angle||'未設定']),value||'');
  let staged=retained||[],scanned=retained!==null,writing=false,scanning=false;
  const save=async(op,p,discard=[])=>{
    if (writing) throw Error('保存中です。');
    writing=true;
    try {
      await call(op,p);
      if (host.isConnected) await reload(scanned?staged.filter(file=>!discard.includes(file.id)):null);
    } finally { writing=false; }
  };
  const stateLabel=row=>row.status==='published'?'公開中':'下書き';
  const states=rows.map(row=>{
    const band=selectBand(row.bandId),title=input(row.title),order=input(row.order,'number'),angle=selectAngle(row.angle);
    return node('article',{class:'card'},node('h3',{class:'wrap-anywhere'},row.title),
      node('p',{},stateLabel(row)+(row.processing?' · Drive処理中の場合あり':'')),
      row.canEdit===false?node('p',{class:'muted'},row.bandName+' ／ '+(row.angle||'未設定')):
        node('div',{},field('出演バンド',band),field('タイトル',title),field('表示順',order),field('撮影アングル',angle)),
      !data.autoShare && settings && row.manageUrl?node('a',{class:'btn',href:row.manageUrl,target:'_blank',rel:'noopener noreferrer'},'Drive共有を設定'):null,
      node('div',{class:'btn-grid'},
        row.canEdit===false?null:opsButton('変更を保存',()=>save('edit',{ids:[row.id],bandId:band.value,title:title.value,order:order.value,angle:angle.value})),
        rights.publish?opsButton(row.status==='published'?'公開を停止':'公開前確認',()=>row.status==='published'
          ?confirmAction('公開を停止','この動画の閲覧権限を解除します。',()=>save('unpublish',{ids:[row.id]}))
          :publicationReview([row.id])):null,
        rights.remove && row.canEdit!==false && row.status==='draft'?opsButton('関連を外す',()=>{
          if (confirm('動画ファイルを残し、登録だけを解除しますか？')) return save('remove',{ids:[row.id]});
        }):null));
  });
  async function openUpload(memberId='') {
    const file=await call('folder',memberId?{memberId}:{});
    if (host.isConnected) showDialog('動画をアップロード',node('p',{},'Driveで複数の動画を選び、アップロードが完了してから一覧を取得してください。'),
      [node('a',{class:'btn primary',href:file.url,target:'_blank',rel:'noopener noreferrer'},'Google Driveを開く')]);
  }
  const upload=opsButton('一括アップロード',()=>{
    const choices=data.uploadChoices||[];
    if (choices.length<2) return openUpload(choices[0]?.id);
    const staff=select([['','担当者を選択'],...choices.map(person=>[person.id,person.name||person.id])],'');
    const next=opsButton('フォルダを確認',()=>openUpload(staff.value),true);
    next.disabled=true;
    staff.onchange=()=>next.disabled=!staff.value;
    showDialog('アップロード先を選択',field('撮影担当',staff),[next]);
  });

  const summary=node('p',{role:'status'});
  const fileGrid=node('div',{class:'video-review-grid'});
  const empty=node('p',{},'対象の動画はありません。');
  const filter=select([['all','すべて'],['unassigned','未割り当て'],['assigned','割り当て済み']],'all');
  filter.onchange=()=>drawCandidates();
  const register=opsButton('一括登録',confirmRegistration,true);
  let cards=[];
  function drawCandidates() {
    const assigned=staged.filter(file=>file.bandId).length;
    const selected=staged.filter(file=>file.bandId && file.selected).length;
    summary.textContent='動画 '+staged.length+'件 ／ 割り当て済み '+assigned+'件 ／ 未割り当て '+(staged.length-assigned)+'件 ／ 登録対象 '+selected+'件';
    register.disabled=!selected;
    let visible=0;
    for (const {file,card} of cards) {
      card.hidden=filter.value!=='all' && (filter.value==='assigned')!==!!file.bandId;
      if (!card.hidden) visible++;
    }
    empty.hidden=visible>0;
  }
  function showCandidates() {
    cards=staged.map(file=>{
      const pick=selectBand(file.bandId),title=input(file.title),include=input('','checkbox'),angle=selectAngle(file.angle);
      const replaceDraft=rights.remove?select([['','新規登録'],...editableDrafts.map(r=>[r.id,r.title])],file.replaceId||''):null;
      title.maxLength=160;
      include.disabled=!pick.value;
      include.checked=!!pick.value && file.selected;
      include.onchange=()=>{file.selected=include.checked;drawCandidates();};
      pick.onchange=()=>{
        file.bandId=pick.value;file.selected=include.checked=false;include.disabled=!pick.value;drawCandidates();
      };
      angle.onchange=()=>file.angle=angle.value;
      title.oninput=()=>file.title=title.value;
      if (replaceDraft) replaceDraft.onchange=()=>file.replaceId=replaceDraft.value;
      const img=file.thumbnail?node('img',{class:'video-thumbnail',src:file.thumbnail,loading:'lazy',
        referrerPolicy:'no-referrer',alt:''}):null;
      if (img) img.onerror=()=>img.remove();
      const seconds=file.durationMs?Math.floor(file.durationMs/1000):null;
      const duration=seconds===null?'長さ未取得':Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      const bytes=new Intl.NumberFormat('ja-JP',{maximumFractionDigits:1}).format(file.size/1048576);
      const preview=opsButton('プレビュー',()=>openStageVideoPreview_(()=>call('stagePreview',{fileId:file.id}),file.name));
      return {file,card:node('article',{class:'card'},img,node('strong',{class:'wrap-anywhere'},file.name),
        node('p',{class:'muted'},bytes+' MiB ／ '+duration),preview,
        file.uploader?node('p',{class:'muted wrap-anywhere'},'アップロード担当：'+file.uploader):null,
        file.suggestion?node('p',{class:'muted'},'ファイル名の候補：'+file.suggestion):null,
        field('出演バンド',pick),field('撮影アングル',angle),field('タイトル',title),
        replaceDraft?field('差し替え先',replaceDraft):null,node('label',{class:'check'},include,'登録する'))};
    });
    replace(fileGrid,...cards.map(item=>item.card),empty);
    replace(candidates,node('section',{class:'card'},node('h2',{},'未登録の動画'),summary,
      staged.length?field('絞り込み',filter):null,fileGrid,staged.length?register:null));
    drawCandidates();
  }
  function confirmRegistration() {
    const batch=staged.filter(file=>file.bandId && file.selected);
    if (!batch.length) return;
    if (batch.some(file=>!file.title.trim())) throw Error('タイトルを入力してください。');
    if (batch.length>20) throw Error('一度に登録できる動画は20件までです。');
    const counts=new Map();
    batch.forEach(file=>counts.set(file.bandId,(counts.get(file.bandId)||0)+1));
    const replacements=batch.filter(file=>file.replaceId).map(file=>
      node('li',{class:'wrap-anywhere'},file.name+' → '+(rows.find(row=>row.id===file.replaceId)?.title||'対象なし')));
    const proceed=button('下書きとして登録',()=>modalSave(proceed,async()=>{
      await save('register',{files:batch.map(({id,bandId,title,replaceId,angle})=>({fileId:id,bandId,title,replaceId,angle}))},
        batch.map(file=>file.id));
      $('modal').close();
    }),true);
    showDialog('一括登録の確認',node('div',{},node('p',{},batch.length+'件を下書きとして登録します。'),
      node('ul',{},[...counts].map(([id,count])=>node('li',{},nameOf(id)+'：'+count+'件'))),
      node('p',{},'未割り当て：'+staged.filter(file=>!file.bandId).length+'件'),
      replacements.length?node('section',{},node('h3',{},'差し替え対象'),node('ul',{},replacements)):null),[proceed]);
  }
  const scan=opsButton('アップロード済み動画を取得',async()=>{
    if (scanning || writing) return;
    scanning=true;
    const indicator=loadingCard('Driveを確認しています…');
    candidates.prepend(indicator);
    try {
      const files=await call('scan');
      if (!candidates.isConnected) return;
      const old=new Map(staged.map(file=>[file.id,file]));
      staged=files.map(file=>{
        const previous=old.get(file.id);
        return {...file,bandId:previous?.bandId||'',title:previous?.title??file.name.slice(0,160),
          angle:previous?.angle||'',selected:previous?.selected===true,replaceId:previous?.replaceId||''};
      });
      scanned=true;
      showCandidates();
    } catch(e) {if (candidates.isConnected) candidates.prepend(node('p',{role:'alert'},e.message));}
    finally {indicator.remove();scanning=false;}
  });

  async function publicationReview(ids,refresh=false) {
    const body=node('div',{},loadingCard('Driveの閲覧権限を確認しています…'));
    showDialog('公開前確認',body);
    const current=()=>$('modal').open && body.isConnected;
    try {
      const review=await call('publicationReview',{ids});
      if (!current()) return;
      const checks=new Map(review.checks.map(item=>[item.id,item]));
      const assigned=new Set(staged.filter(file=>file.bandId).map(file=>file.id));
      const pending=review.unregistered.filter(file=>!assigned.has(file.id));
      const byBand=new Map(videoGroups_(review.rows).map(group=>[group.rows[0].bandId,group]));
      const groups=[...bands.map(band=>byBand.get(band.id)||{name:band.name,rows:[]}),
        ...[...byBand].filter(([id])=>!bands.some(band=>band.id===id)).map(([,group])=>group)];
      const warn=!refresh && (missing.length || pending.length);
      const acknowledged=input('','checkbox');
      const publish=button(refresh?'閲覧権限を更新':'公開する',()=>modalSave(publish,async()=>{
        if (warn && !acknowledged.checked) throw Error('未登録・未割り当ての内容を確認してください。');
        await save('publish',{ids,confirm:true});
        $('modal').close();
      }),true);
      const blocked=review.checks.some(check=>!check.ok);
      publish.disabled=blocked || !!warn;
      acknowledged.onchange=()=>publish.disabled=blocked || (warn && !acknowledged.checked);
      replace(body,node('p',{},'閲覧対象：現在の活動閲覧条件を満たす登録部員 '+review.recipientCount+'人'),
        node('p',{role:'status'},blocked?'共有設定の確認が必要です。':review.automatic?'確認後、対象の学校アカウントへ自動で共有します。':'選択した動画のDrive共有を確認しました。'),
        ...groups.map(group=>node('section',{class:'card'},node('h3',{},group.name+' · '+group.rows.length+'件'),
          group.rows.length?node('ul',{},group.rows.map(row=>{
            const check=checks.get(row.id);
            return node('li',{class:'wrap-anywhere'},row.title+' ／ '+(row.angle||'未設定')+' ／ '+stateLabel(row),
              check?node('p',{class:'muted'},check.ok?((review.automatic?'閲覧権限：更新 '+check.changes+'件':'閲覧権限：確認済み')+(check.processing?' ／ 動画を処理中です':'')):check.message):null);
          })):node('p',{role:'status'},'動画未登録'))),
        node('p',{},'未登録 '+review.unregistered.length+'件 ／ 未割り当て '+pending.length+'件'),
        pending.length?node('details',{},node('summary',{},'未割り当ての動画'),
          node('ul',{},pending.map(file=>node('li',{class:'wrap-anywhere'},file.name)))):null,
        warn?node('label',{class:'check'},acknowledged,'未登録・未割り当てを確認し、選択した動画だけ公開する'):null,
        blocked?opsButton('権限を再確認',()=>publicationReview(ids,refresh)):null);
      replace($('modalActions'),publish);
    } catch(e) {
      if (current()) replace(body,node('p',{role:'alert'},e.message),opsButton('再試行',()=>publicationReview(ids,refresh)));
    }
  }

  replace(host,node('section',{class:'card'},
    data.uploadIssue?node('p',{role:'alert'},data.uploadIssue):null,
    node('p',{},'出演 '+bands.length+'組 ／ 登録 '+rows.length+'件 ／ 未登録 '+missing.length+'組'),
    node('div',{class:'btn-grid'},data.hasFolder?upload:null,data.hasFolder?scan:null,
      rights.publish && drafts.length?opsButton('一括公開',()=>publicationReview(drafts.map(row=>row.id)),true):null,
      rights.publish && published.length?opsButton('一括公開停止',()=>confirmAction('一括公開停止',
        published.length+'件の閲覧権限を解除します。',()=>save('unpublish',{ids:published.map(row=>row.id)}))):null,
      data.autoShare && rights.publish && published.length?opsButton('公開中の閲覧権限を更新',()=>publicationReview(published.map(row=>row.id),true)):null,
      opsButton('公開プレビュー',()=>showActivityVideos(editionId)),
      opsButton('管理情報を再読み込み',async()=>{
        if (staged.some(file=>file.bandId || file.selected) &&
            !confirm('未保存の割り当てを破棄して再読み込みしますか？')) return;
        await reload();
      }),
      settings?opsButton('撮影担当設定',()=>videoSettingsEditor(settings,save)):null,
      settings?opsButton('活動の閲覧年度',()=>activityVisibilityEditor(editionId)):null,
      settings && !data.autoShare?opsButton('Drive閲覧対象を確認',async()=>{
        const readers=await call('audience');
        if (host.isConnected) showDialog('Drive閲覧対象',readers.length
          ?node('ul',{},readers.map(email=>node('li',{class:'wrap-anywhere'},email)))
          :node('p',{},'対象の部員がいません。'));
      }):null)),
    node('section',{class:'card'},node('h2',{},'出演順'),node('ol',{},bands.map(b=>node('li',{},[b.date,b.start,b.name].filter(Boolean).join(' '))))),
    candidates,node('div',{class:'video-review-grid'},states));
  if (scanned) showCandidates();
}

function videoSettingsEditor(settings,save) {
  const stage=input(settings.stage),staff=textArea(settings.staff.map(s=>[s.id,s.publish?'公開':'',s.remove?'解除':''].join(',')).join('\n'));
  if (settings.stage) stage.readOnly=true;
  showDialog('撮影担当設定',node('div',{},
    field('担当者（学籍番号,公開,解除。1行1名）',staff),
    node('p',{class:'muted'},'アップロード先は担当者ごとに自動で準備します。'),
    node('details',{},node('summary',{},'従来のアップロード先（詳細設定）'),
      field('既存DriveフォルダID',stage))),[opsButton('保存',async()=>{
      const rows=staff.value.split('\n').map(line=>line.trim()).filter(Boolean).map(line=>{
        const [id,...options]=line.split(',').map(s=>s.trim());
        return {id,publish:options.includes('公開'),remove:options.includes('解除')};
      });
      await save('configure',{...(stage.value.trim()?{stage:stage.value.trim()}:{}),staff:rows});
      $('modal').close();
    },true)]);
}

async function activityVisibilityEditor(editionId) {
  const record=await rpc('activityAccess',{op:'visibility',editionId});
  const year=input(record.value.academicYear||'','number'),all=input('','checkbox');
  all.checked=record.value.allMembers===true;
  showDialog('活動の閲覧年度',node('div',{},node('p',{},record.inferred?'開催日程による年度：'+record.inferred:'開催年度を確認してください。'),
    field('例外となる開催年度',year),node('label',{class:'check'},all,'全登録部員に公開（新歓など）')),
    [opsButton('保存',async()=>{
      await rpc('activityAccess',{op:'saveVisibility',editionId,revision:record.revision,academicYear:year.value,allMembers:all.checked});
      $('modal').close();
    },true)]);
}

function activityAdmissionEditor() {
  const member=input(''),details=node('div');
  showDialog('部員の入部年度',node('div',{},field('学籍番号',member),opsButton('検索',async()=>{
    const memberId=member.value.trim();
    const record=await rpc('activityAccess',{op:'admission',memberId});
    if (!details.isConnected || memberId!==member.value.trim()) return;
    const year=input(record.value.year||'','number'),date=input(record.value.date||'','date');
    replace(details,field('実際の入部年度',year),field('入部日（入力時は年度を計算）',date),
      opsButton('保存',async()=>{
        await rpc('activityAccess',{op:'saveAdmission',memberId,revision:record.revision,year:year.value,date:date.value});
        $('modal').close();
      },true));
  }),details));
}

function supportsActivityBilling(group) {
  return ['project','live','camp_live','manual'].includes(group);
}

function accountingActivityDetails(activity) {
  const counts=activity.registered===undefined?null:node('p',{},
    activity.confirmed===undefined?'名簿 '+activity.registered+'人':
      '申込 '+activity.registered+'件 ／ 確認済み '+activity.confirmed+'件 ／ 未確認 '+
      (activity.registered-activity.confirmed-activity.cancelled)+'件 ／ 取消 '+activity.cancelled+'件');
  const labels={received:'受付済み',confirmed:'確認済み',cancelled:'取消済み',registered:'登録済み'};
  const statusBadge=status=>status?node('span',{class:'badge'},labels[status]||status):null;
  const noteBlock=note=>node('div',{},node('strong',{},'申込時の備考'),
    node('div',{class:'accounting-band-note'},note || '記入なし'));
  return node('div',{},
    activity.date?node('p',{},editionDateLabel(activity.date,activity.end,activity.dates)):null,counts,
    activity.bands.length?node('div',{class:'edition-grid band-grid'},activity.bands.map(band=>{
      const count=bandExplicitPeople_([...band.performance,...band.playback]).length;
      return node('article',{class:'card band-card'},node('h2',{},band.name),
        band.master?node('p',{},'バンマス：'+band.master):null,
        count?node('p',{class:'muted'},'メンバー '+count+'人'):
          node('p',{class:'muted'},'申込時のパート別名簿はありません。'),
        band.performance.length?bandPartDetails(band.performance):null,
        band.playback.length?node('div',{},node('strong',{},'同期製作者'),bandPartDetails(band.playback)):null,
        band.note!=null?noteBlock(band.note):null,
        statusBadge(band.status));
    })):null,
    activity.remarks?.length?node('div',{class:'edition-grid'},activity.remarks.map(row=>node('article',{class:'card band-card'},
      node('h2',{},row.name),noteBlock(row.note),statusBadge(row.status)))):null);
}

async function showAccountingActivity(editionId, source) {
  const activity=await opsCall('billingActivity',{editionId});
  if (source && !source.isConnected) return;
  showDialog(activity.name+' — 活動状況',accountingActivityDetails(activity));
}

function accountingPersonWeights(data,current) {
  const entries=data.people.map(person=>{
    const prior=current?.adjustments?.[person.id];
    const weight=input(prior===undefined?'':prior/1000,'number');
    weight.step='0.001';
    weight.min='0';
    weight.placeholder='既定';
    return {...person,weight,selected:input('','checkbox')};
  });
  const batch=input('','number');
  batch.step='0.001';
  batch.min='0';
  const apply=button('選択した人に適用',()=>{
    const selection=entries.filter(row=>row.selected.checked);
    if (!selection.length) return dialogError(Error('対象者を選択してください。'));
    if (!/^\d{1,4}(?:\.\d{1,3})?$/.test(batch.value)) return dialogError(Error('負担係数を入力してください。'));
    selection.forEach(row=>{row.weight.value=batch.value;});
    $('modalError').hidden=true;
  });
  const reset=button('選択した人を既定に戻す',()=>{
    entries.filter(row=>row.selected.checked).forEach(row=>{row.weight.value='';});
  });
  const group=(title,rows)=>{
    if (!rows.length) return null;
    const all=input('','checkbox');
    all.onchange=()=>rows.forEach(row=>{row.selected.checked=all.checked;});
    return node('section',{},node('h4',{},title),
      node('label',{class:'ops-person'},all,title+'をすべて選択'),
      opsTable(['選択','氏名','バンド数','個別の負担係数'],rows.map(row=>{
        row.selected.setAttribute('aria-label',row.name+'を選択');
        row.weight.setAttribute('aria-label',row.name+'の負担係数');
        return [row.selected,row.name,row.count,row.weight];
      })));
  };
  const playback=entries.filter(row=>row.playbackOnly);
  const waive=playback.length?button('同期のみの係数を一括で0にする',()=>{
    playback.forEach(row=>{row.weight.value='0';});
  }):null;
  const content=node('details',{},node('summary',{class:'btn'},'個別・一括調整（同期のみ・出演曲数など）'),
    node('p',{class:'muted'},'空欄はバンド数別の係数を使用します。免除にする場合は個別の係数に0を設定します。'),
    field('一括で設定する係数',batch),node('div',{class:'btn-grid'},apply,reset,waive),
    group('出演者・パート未確認',entries.filter(row=>!row.playbackOnly)),
    group('同期製作者のみ',playback));
  return {content,values:()=>Object.fromEntries(entries.filter(row=>row.weight.value!=='')
    .map(row=>[row.id,row.weight.value]))};
}

async function activityBillingDialog(editionId, after) {
  const data=await opsCall('billingInputs',{editionId});
  const current=data.fee.value.billing;
  const total=input(current?.total ?? data.fee.value.perPerson ?? '','number');
  total.min='0';
  const due=input(current?.due || '','date');
  const form=node('div',{},
    field(data.group==='manual'?'一人あたり（円）':'総支出（円）',total,true),
    field('支払期限',due,true));
  const controls=new Map();
  let adjustments;
  if (data.group==='manual') {
    for (const person of data.people) {
      const id=input(person.studentId);
      controls.set(person.id,id);
      form.append(field(person.name+' — 学籍番号',id,true));
    }
  } else {
    for (const count of data.counts) {
      const stored=current?.weights?.[count];
      const weight=input(stored===undefined
        ? (current?.rows.find(row=>row[2]===count && current.adjustments?.[row[0]]===undefined)?.[3] ?? count)
        : stored/1000,'number');
      weight.step='0.001';
      weight.min='0';
      controls.set(count,weight);
      form.append(field(count+'バンド出演の負担係数',weight,true));
    }
    adjustments=accountingPersonWeights(data,current);
    form.append(node('details',{},node('summary',{class:'btn'},'活動状況・バンド・申込時の備考'),accountingActivityDetails(data.activity)),
      adjustments.content);
    if (data.estimates?.length) {
      const estimate=select([['','仮出欠を選択'],...data.estimates.map(poll=>[poll.id,poll.name])],'');
      const count=node('p',{class:'muted',role:'status'});
      estimate.onchange=()=>{
        const poll=data.estimates.find(poll=>poll.id===estimate.value);
        count.textContent=poll?'出席予定 '+poll.count+' 人（参考）':'';
      };
      form.append(field('仮出欠の見込み',estimate),count);
    }
    if (data.sourceChanged) form.append(node('p',{class:'notice'},'出演者名簿が確定時から変わっています。再確定するまで公開金額は変わりません。'));
    if (data.unresolved) form.append(node('p',{class:'notice'},'登録バンド・学籍番号の確認が必要な申込：'+data.unresolved+'件'));
  }
  const previewButton=button('計算をプレビュー',()=>modalSave(previewButton,async()=>{
    if (!total.value.trim() || !due.value) throw Error('金額と支払期限を入力してください。');
    const values=Object.fromEntries([...controls].map(([key,control])=>[key,control.value]));
    const payload={editionId,total:Number(total.value),due:due.value,
      ...(data.group==='manual'?{links:values}:{weights:values,adjustments:adjustments.values()})};
    const preview=await opsCall('billingPreview',payload);
    const confirmButton=button('金額を確定して公開',()=>modalSave(confirmButton,async()=>{
      const saved=await opsCall('billingConfirm',{...payload,revision:preview.revision,version:preview.version});
      if (!saved.saved) throw Error('金額を確定できませんでした。');
      $('modal').close();
      await after();
      message('支払金額を確定しました。',true);
    }),true);
    showDialog(preview.name+' — 支払金額の確認',node('div',{},
      node('p',{},'支払期限：'+preview.due),
      preview.weightTotal!==null?node('p',{},'総支出 '+preview.total.toLocaleString()+'円 ／ 徴収予定 '+
        (preview.total-preview.subsidy).toLocaleString()+'円 ／ サークル負担 '+preview.subsidy.toLocaleString()+'円'):null,
      opsTable(['氏名','学籍番号','区分','バンド数','負担係数','金額'],preview.rows.map(row=>
        [row.name,row.studentId,preview.group==='manual'?'—':row.playbackOnly?'同期のみ':'出演者・未確認',
          preview.group==='manual'?'—':row.count,preview.group==='manual'?'—':row.weight,row.amount.toLocaleString()+'円'])),
      node('p',{class:'muted'},'確定すると対象者本人のマイページに表示されます。')),
      [button('設定へ戻る',()=>showDialog('費用の確定',form,[previewButton])),confirmButton]);
  }),true);
  showDialog('費用の確定',form,[previewButton]);
}

function accountingPaymentTotals(rows) {
  return rows.reduce((totals,row)=>{
    if (row.amount===null) totals.unpriced++;
    else totals.expected+=row.amount;
    if (row.status==='paid' && row.paidAmount===null) totals.unknownPaid++;
    const paid=row.status==='paid' && Number.isFinite(row.paidAmount)?row.paidAmount:0;
    totals.paid+=paid;
    if (row.amount!==null && !(row.status==='paid' && row.paidAmount===null)) {
      totals.balance+=Math.max(0,row.amount-paid);
      totals.excess+=Math.max(0,paid-row.amount);
    }
    if (row.changed || row.status==='notice') totals.review++;
    return totals;
  },{expected:0,paid:0,balance:0,excess:0,review:0,unpriced:0,unknownPaid:0});
}

function accountingPaymentSummary(rows,billing) {
  const {expected,paid,balance,excess,review,unpriced,unknownPaid}=accountingPaymentTotals(rows);
  const yen=amount=>amount.toLocaleString('ja-JP')+'円';
  const figures=[['徴収予定',yen(expected)],['確認済み入金',yen(paid)],['未収',yen(balance)],
    ['過入金',yen(excess)],['要確認',review+'人'],['金額未設定',unpriced+'人']];
  if (billing && billing.weightTotal!==null) figures.push(['総支出',yen(billing.total)],['サークル負担',yen(billing.subsidy)]);
  const display=amount=>amount===null?'—':yen(amount);
  return node('div',{},opsTable(['項目','集計'],figures),
    unknownPaid?node('p',{class:'notice'},'入金額が記録されていない '+unknownPaid+' 人は入金・差額の集計から除外しています。'):null,
    rows.length?node('details',{},node('summary',{class:'btn'},'対象者ごとの内訳'),
      opsTable(['氏名','区分','支払額','確認済み入金','差額'],rows.map(row=>{
        const actual=row.status==='paid'?row.paidAmount:0;
        const difference=row.amount===null||actual===null?null:row.amount-actual;
        return [row.name,row.playbackOnly?'同期のみ':'—',display(row.amount),display(actual),display(difference)];
      }))):null);
}

function accountPaymentRows(rows) {
  const labels={paid:'入金確認済み',unpaid:'未確認',notice:'確認中'};
  if (visualApp) return rows.map(row=>node('article',{class:'visual-payment'},
    node('h3',{},row.name),
    node('p',{class:'visual-payment-status','data-state':row.changed?'notice':row.status},
      row.changed?'金額変更・要確認':labels[row.status]||'未確認'),
    node('p',{class:'muted'},'お支払い金額'),
    node('strong',{class:'visual-amount'},'￥'+row.amount.toLocaleString('ja-JP')),
    node('dl',{class:'visual-profile-facts'},
      row.count?node('div',{},node('dt',{},'出演バンド数'),node('dd',{},row.count)):null,
      node('div',{},node('dt',{},'支払期限'),node('dd',{},row.due||'未設定'))),
    row.count?node('details',{class:'visual-breakdown'},
      node('summary',{class:'btn'},'計算明細を見る'),
      node('p',{class:'muted'},row.weightTotal===0?'支払額は0円です。':
        row.total.toLocaleString('ja-JP')+'円 × '+row.weight+' ÷ '+row.weightTotal+'（百円未満切り捨て）')):null));
  return rows.map(row=>node('article',{},
    node('h3',{},row.name),
    node('p',{},row.amount.toLocaleString()+' 円 ／ 支払期限 '+row.due+' ／ '+(row.changed?'金額変更・要確認':labels[row.status]||'未確認')),
    row.count?node('p',{class:'muted'},row.weightTotal===0?'支払額は0円です。':
      row.count+'バンド ／ '+row.total.toLocaleString()+'円 × '+row.weight+' ÷ '+row.weightTotal+'（百円未満切り捨て）'):null));
}

async function renderAccountInbox_(host,request,onUnread,isCurrent) {
  const doc=host.ownerDocument;
  const element=(tag,text,className)=>{
    const node=doc.createElement(tag);
    if (text) node.textContent=text;
    if (className) node.className=className;
    return node;
  };
  const control=(label,action)=>{
    const button=element('button',label,'btn');
    button.type='button';
    button.onclick=action;
    return button;
  };
  const status=(text,role)=>{
    const message=element('p',text);
    message.setAttribute('role',role);
    return message;
  };
  const loading=status('通知を読み込んでいます…','status');
  loading.className='oam-request-progress';
  host.replaceChildren(loading);
  let data;
  try { data=await request('notifications'); }
  catch (error) {
    if (isCurrent()) host.replaceChildren(status(error.message,'alert'),
      control('再読み込み',()=>renderAccountInbox_(host,request,onUnread,isCurrent)));
    return;
  }
  if (!isCurrent()) return;
  onUnread(data.unread);
  let pending=false;
  async function mark(ids) {
    if (pending || !isCurrent()) return;
    pending=true;
    const buttons=Array.from(host.querySelectorAll('button'));
    buttons.forEach(button=>{button.disabled=true;});
    host.setAttribute('aria-busy','true');
    try {
      const result=await request('readNotifications',{ids});
      if (!isCurrent()) return;
      const read=new Set(result.read);
      data.rows.forEach(row=>{if (read.has(row.id)) row.read=true;});
      onUnread(result.unread);
      draw();
    } catch (error) {
      if (isCurrent()) host.prepend(status(error.message,'alert'));
    } finally {
      pending=false;
      buttons.forEach(button=>{button.disabled=false;});
      host.removeAttribute('aria-busy');
    }
  }
  function draw() {
    const rows=data.rows, unread=rows.filter(row=>!row.read);
    const content=unread.length?[control('すべて既読',()=>mark(unread.map(row=>row.id)))]:[];
    for (const row of rows) {
      const card=element('article',null,'card'+(row.read?'':' is-unread'));
      const stamp=new Date(row.at);
      const time=Number.isNaN(stamp.getTime()) ? row.at : stamp.toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'});
      card.append(element('strong',row.label),element('p',row.title),element('p',time,'muted'),
        row.read ? element('span','既読','badge') : control('既読にする',()=>mark([row.id])));
      content.push(card);
    }
    host.replaceChildren(...(content.length?content:[element('p','通知はありません。')]));
  }
  draw();
}

function accountInboxBadge(count) {
  const home=$('homeLink');
  if (!home?.parentNode) return;
  let inbox=$('memberInbox');
  if (window.oamSetUnread) {
    if (inbox) inbox.hidden=true;
    window.oamSetUnread(accountUser?.email,count);
    return;
  }
  if (!accountUser?.member || count == null) {
    if (inbox) inbox.hidden=true;
    return;
  }
  if (!inbox) {
    inbox=button('',openAccountInbox,'btn-small');
    inbox.id='memberInbox';
    home.parentNode.appendChild(inbox);
  }
  inbox.hidden=false;
  inbox.textContent='🔔'+(count?' '+count:'');
  inbox.setAttribute('aria-label','通知、未読 '+count+' 件');
}

function openAccountInbox() {
  const content=node('div');
  showDialog('通知一覧',content);
  return renderAccountInbox_(content,(op,fields)=>rpc('account',{...fields,op}),accountInboxBadge,
    ()=>$('modal').open && $('modalBody').contains(content));
}

function profilePrefetchDelay_(now = Date.now()) {
  const jst = new Date(now + 9*3600000);
  const day=jst.getUTCDate(), minute=jst.getUTCHours()*60+jst.getUTCMinutes();
  if ((day===14 && minute>=1435) || (day===15 && minute<15)) {
    return ((day===14?1455:15)-minute)*60000-jst.getUTCSeconds()*1000-jst.getUTCMilliseconds();
  }
  return 0;
}

function profileMemoryScope_(viewer) {
  if (!viewer?.email || (!viewer.member && !viewer.developer && !viewer.roles?.includes('director'))) return '';
  return JSON.stringify([viewer.email,!!viewer.member,!!viewer.developer,[...(viewer.roles||[])].sort()]);
}

function profileWriteAffectsMemory_(endpoint,action,payload) {
  if (endpoint==='roomApi') return ['submitRoomApplication','applyReviewBatchDirect'].includes(action);
  if (action==='account') return ['saveProfile','addDirector','readNotifications'].includes(payload.op);
  if (action==='ops') return ['saveFees','savePayment','savePayments','saveLive','billingConfirm'].includes(payload.op);
  if (action==='domainMaintenance') return ['book','cancelBooking','saveFinance'].includes(payload.op);
  if (action==='polish') return ['recordsBatch','bandsBatch','bandRoomRepair','manualRoster'].includes(payload.op);
  if (action==='bands' && ['freshmanDates','finalCancel','saveOwnMembers'].includes(payload.op)) return true;
  if (['activityBoard','bands','roster','developerMaintenance'].includes(action)) return payload.op==='save';
  return ['submit','saveRecord','saveEdition','deleteEdition','import','saveDepartment','saveRoomReception'].includes(action);
}

/* A task belongs to one authenticated scope and one entity. Only a server reply
   or an authoritative status lookup may settle a task as successful. */
function createGlobalMutationManager(host,{timeoutMs=30000,onChange=()=>{}}={}) {
  const tasks=new Map(), observers=new Map(), drafts=new Set(), writes=[], checks=[];
  let scope='', activeWrite=null, activeCheck=null;
  const windowActive=task=>scope===task.scope && tasks.get(task.key)===task;
  const unsettled=task=>task.state.status==='pending' || task.state.status==='unknown';

  function summary() {
    const pending=new Set(drafts);
    let unknown=0;
    for (const {state,entityKey} of tasks.values()) {
      if (state.status==='pending' || state.checking) pending.add(entityKey);
      if (state.status==='unknown') unknown++;
    }
    return {pending:pending.size,unknown};
  }

  function callListener(listener,...args) {
    try { listener?.(...args); }
    catch (_) { console.warn('Background mutation view could not be updated.'); }
  }

  function publish(task) {
    if (!windowActive(task)) return;
    callListener(task.operation.onState,task.state);
    callListener(observers.get(task.key),task.state);
    callListener(onChange,summary(),task.state);
  }

  function update(task,patch) {
    task.state={...task.state,...patch};
    publish(task);
  }

  function settle(task,status,message,result) {
    if (!windowActive(task) || !unsettled(task)) return;
    update(task,{status,message,checking:false,queued:false});
    task.resolve(task.state);
    if (status==='success' && windowActive(task)) callListener(task.operation.onSuccess,result);
  }

  function unknown(task) {
    if (windowActive(task) && unsettled(task)) {
      settle(task,'unknown',task.operation.unknownMessage || '保存結果を確認できません。');
    }
  }

  function accept(task,result) {
    if (!task.operation.confirm(result)) return false;
    settle(task,'success',task.operation.successMessage?.(result) || '保存しました。',result);
    return true;
  }

  function verify(task) {
    if (!windowActive(task) || !unsettled(task) || !task.started ||
        activeCheck===task || checks.includes(task)) return;
    if (!task.operation.reconcile) { unknown(task); return; }
    checks.push(task);
    update(task,{checking:true});
    pumpChecks();
  }

  async function runCheck(task) {
    let timeout;
    try {
      const expired=new Promise(resolve=>{
        timeout=host.setTimeout(()=>resolve(null),task.operation.checkTimeoutMs || timeoutMs);
      });
      const result=await Promise.race([task.operation.reconcile(task.input),expired]);
      if (windowActive(task) && unsettled(task) && !accept(task,result)) unknown(task);
    } catch (error) {
      if (task.operation.isDefiniteFailure?.(error) && unsettled(task)) {
        settle(task,'failed',error.message || '保存できませんでした。');
      } else unknown(task);
    } finally {
      host.clearTimeout(timeout);
      activeCheck=null;
      pumpChecks();
      pumpWrites();
    }
  }

  function pumpChecks() {
    if (activeCheck) return;
    while (checks.length) {
      const task=checks.shift();
      if (!windowActive(task) || !unsettled(task)) continue;
      activeCheck=task;
      void runCheck(task);
      return;
    }
  }

  async function runWrite(task) {
    task.started=true;
    const timeout=host.setTimeout(()=>verify(task),timeoutMs);
    try {
      const result=await task.operation.execute(task.input);
      if (windowActive(task) && unsettled(task) && !accept(task,result)) verify(task);
    } catch (error) {
      if (windowActive(task) && unsettled(task)) {
        if (task.operation.isDefiniteFailure?.(error)) {
          settle(task,'failed',error.message || '保存できませんでした。');
        } else verify(task);
      }
    } finally {
      host.clearTimeout(timeout);
      activeWrite=null;
      pumpWrites();
    }
  }

  function pumpWrites() {
    if (activeWrite) return;
    const blocked=new Set([...tasks.values()].filter(task=>task.started && unsettled(task)).map(task=>task.entityKey));
    let index=-1;
    for (const [i,task] of writes.entries()) {
      if (blocked.has(task.entityKey)) continue;
      blocked.add(task.entityKey); // FIFO within the entity, even when priorities differ.
      if (index<0 || (task.operation.priority || 0)>(writes[index].operation.priority || 0)) index=i;
    }
    if (index<0) return;
    const [task]=writes.splice(index,1);
    activeWrite=task;
    update(task,{queued:false});
    void runWrite(task);
  }

  host.addEventListener?.('beforeunload',event=>{
    if (!drafts.size && !Array.from(tasks.values()).some(({state})=>state.status==='pending' || state.checking)) return;
    event.preventDefault();
    event.returnValue='';
  });

  return {
    setScope(next) {
      if (scope===next) return;
      scope=next;
      for (const task of tasks.values()) task.resolve(null);
      tasks.clear();
      observers.clear();
      drafts.clear();
      writes.length=checks.length=0;
      // A retired transport still occupies its slot until it settles.
      callListener(onChange,summary(),null);
    },
    setDraft(owner,entityKey,pending) {
      if (!owner || owner!==scope || drafts.has(entityKey)===pending) return;
      if (pending) drafts.add(entityKey);
      else drafts.delete(entityKey);
      callListener(onChange,summary(),null);
    },
    clearViews() { observers.clear(); },
    state(owner,key) { return owner && owner===scope ? tasks.get(key)?.state : undefined; },
    observe(owner,key,render) {
      if (!owner || owner!==scope) return;
      observers.set(key,render);
      render(tasks.get(key)?.state);
    },
    submit(owner,operation,checkOnly=false,replaceSuccess=false) {
      if (!owner || owner!==scope) return Promise.resolve(null);
      const {entityKey,idempotencyKey:key,revision}=operation;
      if (!entityKey || !key || typeof operation.confirm!=='function') throw Error('Invalid background mutation');
      const previous=tasks.get(key);
      if (previous && previous.state.status!=='failed' && !(replaceSuccess && previous.state.status==='success')) return previous.completion;
      let resolve;
      const completion=new Promise(done=>{resolve=done;});
      const task={scope,key,entityKey,operation,completion,resolve,started:false,
        input:Object.freeze({idempotencyKey:key,revision}),
        state:{status:'pending',queued:true,checking:false,message:''}};
      tasks.set(key,task);
      if (checkOnly) {
        task.started=true;
        verify(task);
      } else {
        writes.push(task);
        publish(task);
        pumpWrites();
      }
      return completion;
    },
    setPhase(owner,key,phase) {
      const task=tasks.get(key);
      if (task && owner===scope && unsettled(task)) update(task,{phase});
    },
    check(owner,key) {
      if (owner && owner===scope && tasks.has(key)) verify(tasks.get(key));
    },
    summary
  };
}

function createRoomCancellationActions(manager,send,onConfirmed=()=>{},host) {
  const key=id=>'room:'+id+':cancel';
  const confirmed=(id,result)=>result?.id===id && result.status==='Cancelled' && result.cancelled===true;
  const storageKey='oam.room-cancel.pending.v1';
  let scope='', lastOnlineCheck=-Infinity;

  function records() {
    try { return JSON.parse(host?.localStorage.getItem(storageKey)||'{}') || {}; }
    catch (_) { return {}; }
  }
  const actor=owner=>owner?JSON.parse(owner)[0]:'';
  const recordKey=(owner,id)=>JSON.stringify([actor(owner),id]);
  function save(owner,reservation,remove=false) {
    if (!host || !owner) return;
    const all=records(), name=recordKey(owner,reservation.id);
    if (remove) delete all[name];
    else all[name]={id:reservation.id,revision:reservation.revision,
      requestKey:reservation.requestKey,queueId:reservation.queueId};
    try { host.localStorage.setItem(storageKey,JSON.stringify(all)); } catch (_) {}
  }
  function pending(owner) {
    if (!owner) return [];
    return Object.entries(records()).filter(([name,record])=>
      typeof record?.id==='string' && name===recordKey(owner,record.id)).map(([,record])=>record);
  }
  function operation(owner,reservation) {
    const {id,revision,requestKey}=reservation, mutationActor=actor(owner);
    let beganCheck;
    const reportPhase=(phase,queueId)=>{
      if (queueId) {
        reservation.queueId=queueId;
        save(owner,reservation);
      }
      manager.setPhase(owner,key(id),phase);
    };
    return {
      entityKey:'room:'+id,idempotencyKey:key(id),revision,priority:1,checkTimeoutMs:90000,
      execute:async()=>{
        save(owner,reservation);
        const result=await send({op:'cancelRoom',id,revision,requestKey,mutationActor},true);
        if (result?.queued) reportPhase(result.queueStatus,result.queueId);
        return result;
      },
      reconcile:async()=>{
        beganCheck=Date.now();
        if (host?.navigator?.onLine===false) return null;
        let result=reservation.queueId
          ? {queued:true,queueId:reservation.queueId,queueStatus:'waiting'}
          : await send({op:'roomCancellationStatus',id,revision,requestKey,mutationActor});
        if (result?.queued) {
          reportPhase(result.queueStatus,result.queueId);
          result=await followQueuedWrite_(result,reportPhase,()=>scope===owner && manager.state(owner,key(id))?.checking && host?.navigator?.onLine!==false);
        }
        return result;
      },
      confirm:result=>confirmed(id,result),
      isDefiniteFailure:error=>['ROOM_CANCEL_REJECTED','ROOM_CANCEL_STALE','MUTATION_REJECTED','WRITE_BUSY','WRITE_QUEUE_EXPIRED'].includes(error?.code),
      successMessage:result=>result.ownCancellation?'予約を取り消しました。':'予約は取消済みです。',
      unknownMessage:'取消結果を確認できませんでした。状況を再確認してください。',
      onState:state=>{
        if (['success','failed'].includes(state.status)) save(owner,reservation,true);
        else if (state.status==='unknown' && lastOnlineCheck>beganCheck) {
          beganCheck=lastOnlineCheck;
          Promise.resolve().then(()=>manager.check(owner,key(id)));
        }
      },
      onSuccess:result=>onConfirmed(owner,result)
    };
  }

  function resume(owner) {
    for (const receipt of pending(owner)) {
      if (!manager.state(owner,key(receipt.id))) manager.submit(owner,operation(owner,receipt),true);
      else if (manager.state(owner,key(receipt.id))?.status==='unknown') manager.check(owner,key(receipt.id));
    }
  }
  host?.addEventListener?.('online',()=>{
    if (Date.now()-lastOnlineCheck<15000) return;
    lastOnlineCheck=Date.now();
    resume(scope);
  });

  return {
    setScope(owner) {
      if (scope===owner) return;
      scope=owner;
      if (owner && host?.navigator?.onLine!==false) resume(owner);
    },
    visibleRooms(owner,rooms) {
      return rooms.filter(room=>manager.state(owner,key(room.id))?.status!=='success');
    },
    bind(owner,reservation,render) {
      const id=reservation.id, idempotencyKey=key(id);
      manager.observe(owner,idempotencyKey,render);
      return {
        start:()=>manager.submit(owner,operation(owner,{id,revision:reservation.revision,
          requestKey:host?.crypto?.randomUUID?.()})),
        check:()=>manager.check(owner,idempotencyKey)
      };
    }
  };
}

// Coalesce unsent patches only. A submitted batch retains its payload and revision.
function createBackgroundAutoSaves(manager,host,send,{textDelay=800,toggleDelay=160,deferMs=()=>0,onCommit=()=>{}}={}) {
  const buffers=new Map();
  let scope='', sequence=0, readSequence=0;
  const live=buffer=>scope===buffer.scope && buffers.get(buffer.key)===buffer;
  const clone=value=>JSON.parse(JSON.stringify(value));

  function render(buffer) {
    if (!live(buffer)) return;
    buffer.render?.();
  }

  function unsent(buffer) {
    manager.setDraft(buffer.scope,buffer.key,buffer.drafts.size>0);
  }

  function stage(buffer,changes,typing=false) {
    if (!live(buffer) || ['failed','unknown','checking'].includes(buffer.status)) return;
    const due=Date.now()+(typing?textDelay:toggleDelay);
    for (const [id,patch] of changes) {
      const draft=buffer.drafts.get(id),next={...draft?.patch,...patch};
      if (!buffer.batch && buffer.adapter.matches(buffer.base,id,next)) buffer.drafts.delete(id);
      else buffer.drafts.set(id,{patch:next,due:Math.max(draft?.due || 0,due)});
    }
    if (!buffer.batch) buffer.status=buffer.drafts.size?'pending':'';
    unsent(buffer);
    render(buffer);
    schedule(buffer);
  }

  function schedule(buffer) {
    host.clearTimeout(buffer.timer);
    if (buffer.batch || !buffer.drafts.size || buffer.status==='failed') return;
    let due=0;
    for (const draft of buffer.drafts.values()) due=Math.max(due,draft.due);
    buffer.timer=host.setTimeout(()=>flush(buffer),Math.max(0,due-Date.now()));
  }

  function flush(buffer) {
    if (!live(buffer) || buffer.batch || !buffer.drafts.size || buffer.status==='failed') return;
    const delay=deferMs();
    if (delay>0) {buffer.timer=host.setTimeout(()=>flush(buffer),delay+20);return;}
    const patches=Object.fromEntries([...buffer.drafts].map(([id,{patch}])=>[id,patch]));
    const key='autosave:'+buffer.key+':'+(++sequence);
    const {adapter,base}=buffer;
    const request=adapter.request(base,patches);
    if (!request) { buffer.drafts.clear(); buffer.status=''; unsent(buffer); render(buffer); return; }
    buffer.batch={key,patches};
    buffer.drafts.clear();
    manager.submit(buffer.scope,{
      entityKey:buffer.key,idempotencyKey:key,revision:request.revision,
      execute:()=>send(request.action,request.payload),
      reconcile:async()=>adapter.reconcile(await send(request.readAction||request.action,request.readPayload),base,patches,request),
      confirm:adapter.confirm,
      isDefiniteFailure:error=>error?.code==='MUTATION_REJECTED',
      onState(result) {
        if (!live(buffer)) return;
        buffer.status=result.checking?'checking':result.status;
        buffer.message=result.message;
        if (result.status==='failed') buffer.batch=null;
        render(buffer);
      },
      onSuccess(receipt) {
        if (!live(buffer)) return;
        buffer.base=adapter.commit(base,receipt);
        buffer.generation++;
        onCommit(buffer.key);
        buffer.batch=null;
        for (const [id,{patch}] of buffer.drafts) {
          if (adapter.matches(buffer.base,id,patch)) buffer.drafts.delete(id);
        }
        if (buffer.drafts.size) buffer.status='pending';
        unsent(buffer);
        render(buffer);
        schedule(buffer);
      }
    });
    unsent(buffer);
  }

  return {
    setScope(next) {
      if (scope===next) return;
      for (const buffer of buffers.values()) host.clearTimeout(buffer.timer);
      buffers.clear();
      scope=next;
    },
    clearViews() { for (const buffer of buffers.values()) buffer.render=null; },
    version(owner,key) {
      return {generation:owner===scope ? buffers.get(key)?.generation || 0 : 0,request:++readSequence};
    },
    bind(owner,key,base,adapter,listener,readVersion) {
      if (!owner || owner!==scope) return null;
      let buffer=buffers.get(key);
      if (!buffer) {
        buffer={scope:owner,key,adapter,base:clone(base),drafts:new Map(),batch:null,status:'',message:'',generation:0,lastRead:readVersion?.request || 0};
        buffers.set(key,buffer);
      } else if (!buffer.batch && !buffer.drafts.size && readVersion?.generation===buffer.generation &&
          readVersion.request>buffer.lastRead) {
        buffer.base=clone(base);
        buffer.lastRead=readVersion.request;
        buffer.status=buffer.message='';
      }
      buffer.render=listener;
      return {
        base:()=>buffer.base,
        patch(id) {
          return {...buffer.batch?.patches[id],...buffer.drafts.get(id)?.patch};
        },
        status:()=>buffer.status,
        draftCount:()=>buffer.drafts.size,
        message:()=>buffer.message,
        busy:()=>!!buffer.batch || buffer.drafts.size>0,
        stage(id,patch,typing=false) {
          stage(buffer,[[id,patch]],typing);
        },
        stageMany:changes=>stage(buffer,changes),
        refresh(next) {
          if (!live(buffer) || buffer.batch) return;
          host.clearTimeout(buffer.timer);
          buffer.base=clone(next);
        buffer.generation++;
          buffer.drafts.clear();
          buffer.status=buffer.message='';
          unsent(buffer);
          render(buffer);
        },
        check() { if (buffer.batch) manager.check(owner,buffer.batch.key); }
      };
    }
  };
}

function activityAutoSaveLabels(controller,status,recheck) {
  const phase=controller.status();
  status.classList.toggle('oam-request-progress',phase==='pending'||phase==='checking');
  status.textContent={pending:'保存中…',success:'保存済み',failed:'保存失敗',checking:'確認中…',unknown:'確認中 — 結果を再確認してください。'}[phase] || '';
  if (phase==='failed' && controller.message()) status.textContent+=' · '+controller.message();
  recheck.hidden=phase!=='unknown';
  return ['unknown','failed','checking'].includes(phase);
}

function backgroundAccountAuth(extra) {
  return {...authPayload(),mutationActor:accountUser?.email,...extra};
}

function attendanceAutosave(editionId) {
  const readPayload=backgroundAccountAuth({op:'attendance',group:'camp',editionId});
  return {
    matches:(data,id,patch)=>data.rows.some(row=>row.id===id && row.checked===patch.checked),
    request(data,patches) {
      const changes=data.rows.filter(row=>patches[row.id] && patches[row.id].checked!==row.checked)
        .map(row=>({id:row.id,before:row.checked,checked:patches[row.id].checked}));
      if (!changes.length) return null;
      return {action:'ops',readPayload,revision:data.splitRevision,
        payload:{...readPayload,op:'saveAttendance',splitRevision:data.splitRevision,changes}};
    },
    reconcile(data,base,patches) {
      return data.splitRevision===base.splitRevision &&
        Object.entries(patches).every(([id,patch])=>this.matches(data,id,patch)) ? data : null;
    },
    confirm:data=>Array.isArray(data?.rows) && typeof data.attendanceRevision==='string',
    commit:(_base,result)=>result
  };
}

function paymentAutosave(editionId) {
  const readPayload=backgroundAccountAuth({op:'payments',editionId});
  return {
    matches:(data,id,patch)=>data.roster.rows.some(row=>row.id===id &&
      !patch.reconfirm && Object.entries(patch).every(([key,value])=>row[key]===value)),
    request(data,patches) {
      const changes=data.roster.rows.filter(row=>patches[row.id] && !this.matches(data,row.id,patches[row.id]))
        .map(row=>{
          const patch=patches[row.id];
          return {personId:row.id,revision:row.revision,amount:row.amount,status:patch.status ?? row.status,
            note:patch.note ?? row.note,noteOnly:patch.status===undefined};
        });
      if (!changes.length) return null;
      return {action:'ops',readPayload,revision:data.fees.revision,
        payload:{...readPayload,op:'savePayments',feeRevision:data.fees.revision,changes}};
    },
    reconcile(data,base,_patches,request) {
      if (data.fees.revision!==base.fees.revision) return null;
      const rows=new Map(data.roster.rows.map(row=>[row.id,row]));
      const changes=request.payload.changes;
      const initial=new Map(base.roster.rows.map(row=>[row.id,row]));
      const verified=changes.map(change=>rows.get(change.personId));
      const matches=(row,change)=>row && row.status===change.status && row.note===change.note &&
        row.amount===change.amount && row.paidAmount===(change.noteOnly?initial.get(row.id)?.paidAmount:
          change.status==='paid'?change.amount:null);
      return verified.every((row,i)=>matches(row,changes[i])) ? {saved:changes.length,rows:verified} : null;
    },
    confirm:result=>Array.isArray(result?.rows) && result.saved===result.rows.length && result.saved>0,
    commit(base,result) {
      const patches=new Map(result.rows.map(row=>[row.id,row]));
      return {...base,roster:{...base.roster,rows:base.roster.rows.map(row=>({...row,...patches.get(row.id)}))}};
    }
  };
}

function recordChangesAutosave(edition) {
  const readPayload=backgroundAccountAuth({group:edition.group,editionId:edition.id});
  const receipt=row=>({id:row.id,revision:row.revision,status:row.status,note:row.answers.note||''});
  const matches=(row,patch)=>!!row &&
    (patch.status===undefined || patch.status===row.status) &&
    (patch.note===undefined || patch.note===(row.answers.note||''));
  return {
    matches:(data,id,patch)=>matches(data.find(row=>row.id===id),patch),
    request(data,patches) {
      const changes=data.filter(row=>patches[row.id] && !matches(row,patches[row.id]))
        .map(row=>({id:row.id,revision:row.revision,...patches[row.id]}));
      if (!changes.length) return null;
      return {action:'polish',readAction:'records',readPayload,revision:changes.map(row=>row.revision),
        payload:{...readPayload,op:'recordsBatch',approvalOnly:true,changes}};
    },
    reconcile(data,_base,_patches,request) {
      const byId=new Map(data.records.map(row=>[row.id,row]));
      const changes=request.payload.changes;
      if (!changes.every(change=>matches(byId.get(change.id),change))) return null;
      return {saved:changes.length,rows:changes.map(change=>receipt(byId.get(change.id)))};
    },
    confirm:result=>Array.isArray(result?.rows) && result.saved===result.rows.length && result.saved>0,
    commit(base,result) {
      const patches=new Map(result.rows.map(row=>[row.id,row]));
      return base.map(row=>{
        const patch=patches.get(row.id);
        return patch ? {...row,revision:patch.revision,status:patch.status,
          answers:patch.note===undefined?row.answers:{...row.answers,note:patch.note}} : row;
      });
    }
  };
}

const localMutations=window.oamRoomCancellations ? null : createGlobalMutationManager(window,{
  onChange(_summary,result){ if (result && result.status!=='pending') message(result.message,result.status==='success'); }
});
const sendBackground=(action,payload)=>sendGasApi('eventManagerApi',action,payload);
const roomCancellations=window.oamRoomCancellations ||
  createRoomCancellationActions(localMutations,(payload,receiptOnly)=>
    sendGasApi('eventManagerApi','account',payload,undefined,receiptOnly),undefined,window);
const backgroundAutoSaves=window.oamBackgroundAutoSaves ||
  createBackgroundAutoSaves(localMutations,window,sendBackground);
function updateMutationViewer(viewer) {
  const scope=profileMemoryScope_(viewer);
  localMutations?.setScope(scope);
  if (localMutations) roomCancellations.setScope(scope);
  if (localMutations) backgroundAutoSaves.setScope(scope);
  window.oamUpdateMutationViewer?.(viewer);
  return scope;
}
function clearMutationSession() {
  updateMutationViewer(null);
  if (localMutations) tentativeVoteQueue.clearSession();
  window.oamClearSessionReads?.();
}
function accountApplicationsCard(prefetched) {
  const title=profileSectionTitle('申込状況','clipboard');
  const box=node('section',{class:'card'},title,loadingCard('申込状況を読み込んでいます…'));
  const payTitle=profileSectionTitle('お支払い情報','wallet');
  const payments=node('section',{class:'card'},payTitle,loadingCard('お支払い情報を読み込んでいます…'));
  async function load() {
    replace(box,title,loadingCard('申込状況を読み込んでいます…'));
    try {
      const result=prefetched ?? await rpc('account',{op:'applications',withPayments:true});
      prefetched=null;
      // A prefetched result may be synchronous before the two sections are attached.
      await Promise.resolve();
      if (!box.isConnected) return;
      const bills=accountPaymentRows(result.payments||[]);
      bills.forEach((bill,index)=>{
        const row=result.payments[index];
        if (row.changed || row.status!=='paid') bill.dataset.foldKeep='true';
      });
      replace(payments,payTitle,bills.length?createFold(node('div',{},bills)).content:
        node('p',{},'確定済みのお支払いはありません。'));
      for (const label of app.querySelectorAll('[data-band-result]')) {
        const found=result.rows.find(row=>row.bandId===label.dataset.bandResult && row.editionId===label.dataset.edition && row.status!=='cancelled');
        if (found) replace(label,statuses[found.status]||found.status);
      }
      const body=result.rows.map(row=>{
        const metadata=[groups[row.group]||row.group,row.bandName,row.submittedAt&&displayTime(row.submittedAt)].filter(Boolean);
        const label=statuses[row.status]||row.status;
        const card=visualApp?node('div',{class:'profile-list-row'},node('strong',{},row.name),
          node('p',{class:'visual-payment-status','data-state':row.status},label),
          node('p',{class:'muted'},metadata.join(' / '))):node('div',{},
          node('strong',{},row.name),node('p',{},[groups[row.group]||row.group,row.bandName,label,row.submittedAt&&displayTime(row.submittedAt)].filter(Boolean).join(' / ')));
        if (row.status==='received') card.dataset.foldKeep='true';
        return card;
      });
      const notice=result.partial?'一部の申込状況を読み込めませんでした。':
        result.limited?'受付中と最近の申込の一部を表示しています。':'';
      replace(box,title,body.length?createFold(node('div',{},body)).content:null,notice?node('p',{role:'status'},notice):
        !body.length?node('p',{},'表示対象の申込はありません。'):null,
        result.partial?button('再読み込み',load):null);
    } catch (_) {
      if (payments.isConnected) replace(payments,payTitle,node('p',{role:'status'},'お支払い情報を読み込めませんでした。'),button('再読み込み',load));
      if (box.isConnected) replace(box,title,node('p',{role:'status'},'申込状況を読み込めませんでした。'),button('再読み込み',load));
    }
  }
  load();
  return [payments,box];
}

function accountBookingList(id) {
  const list=node('div',{id});
  const empty=node('p',{},'今後の予約はありません。');
  const fold=createFold(list), entries=new Map();
  function update() {
    empty.hidden=entries.size>0;
    fold.refresh();
  }
  return {
    content:node('div',{},fold.content,empty),
    add(key,start,render) {
      if (entries.has(key)) return;
      const entry=render(update);
      entry.dataset.start=start;
      const next=Array.from(list.children).find(item=>item.dataset.start>start);
      list.insertBefore(entry,next || null);
      entries.set(key,entry);
      update();
    },
    remove(key) {
      entries.get(key)?.remove();
      entries.delete(key);
      update();
    }
  };
}

function accountRoomBookingRow(reservation,scope,onRemove,onUpdate) {
  const caption=reservation.date+' '+reservation.start+'〜'+reservation.end+' / '+reservation.band;
  const row=node('div',{class:'profile-room-booking'},node('p',{},caption));
  if (!reservation.canCancel) return row;
  const cancel=button('予約取消',()=>{
    showDialog('予約取消',node('p',{},caption+' の予約を取り消しますか？'),[
      button('戻る',()=>$('modal').close(),'btn-back'),
      button('予約を取り消す',()=>{
        const started=performance.now();
        $('modal').close();
        controls.start();
        requestAnimationFrame(()=>console.info('[OAM PERF] roomCancel/feedback: '+Math.round(performance.now()-started)+' ms'));
      },'danger')
    ]);
  },'profile-room-cancel');
  const verify=button('状況を再確認',()=>controls.check());
  verify.hidden=true;
  const status=node('span',{role:'status'});
  row.append(cancel,verify,status);
  const controls=roomCancellations.bind(scope,reservation,state=>{
    if (state?.status==='success') {
      if (row.isConnected) onRemove(row);
      return;
    }
    cancel.hidden=state?.status==='unknown' && !state?.checking;
    cancel.disabled=state?.status==='pending' || !!state?.checking;
    verify.hidden=state?.status!=='unknown' || !!state?.checking;
    verify.disabled=!!state?.checking;
    status.textContent=state?.checking || state?.status==='pending'
      ? state?.phase==='waiting'?'取消処理待ち…':state?.checking && !state?.phase?'取消結果を確認中…':'取消処理中'
      :state?.message || '';
    status.hidden=!status.textContent;
    row.dataset.foldKeep=String(Boolean(status.textContent));
    if (row.isConnected) onUpdate?.();
  });
  return row;
}

let accountUser=boot.account||null;
if (localMutations) updateMutationViewer(accountUser);
let profileView;
window.oamViewer=()=>accountUser;
window.oamCanRefreshProfile=()=>!!profileView?.isConnected && !$('modal').open && !window.oamIsBusy?.();
function accountHeader(){const host=$('homeLink');if(!host||!accountUser)return;host.textContent=accountUser.name+' / '+accountUser.id;host.href=boot.appUrl+'?page=profile';host.onclick=ev=>{if(ev.metaKey||ev.shiftKey||ev.ctrlKey||ev.altKey||ev.button>0)return;ev.preventDefault();if(accountUser.member||accountUser.roles.includes('director')){if(!activityNavigate({page:'profile'}))accountProfile();}else accountPending();};}
opsHomeLinks=accountHeader;
function accountRoleLabel(role){return ({director:'部長',camp:'合宿',project:'企画 Live',deputy_male:'男副部長',deputy_female:'女副部長',accounting:'会計',live_db:'Live',web:'Web担当',freshman_live:'フレッシュマンライブ仕切り',photographer:'撮影係り'})[role]||role;}
async function accountEnter(role){
  message('');
  state.key='role:'+role;
  state.actor='';
  state.group=role;

  if(role==='photographer') return videoManagement();
  if(role==='freshman_live') return freshmanManagement();
  if(role==='web'){
    await activityBoardManage(accountProfile);
    return;
  }

  if(role==='director'){
    await loadDirector();
    return;
  }

  if(role.startsWith('deputy_')){
    state.group='deputy';
    await loadDeputy('role:'+role);
    return;
  }

  await loadBundle();
}
function canManageActivityBoard(roles = []){
  return roles.some(role =>
    ['director','web','deputy_male','project'].includes(role)
  );
}

function managementCard(label,icon,action) {
  const children=[icon?visualIcon(icon):null,node('strong',{},label),visualIcon('chevron')];
  if (typeof action==='string') return node('a',{class:'card visual-shortcut management-card',href:action},children);
  const card=node('button',{type:'button',class:'card visual-shortcut management-card'},children);
  card.addEventListener('click',async()=>{
    if (card.disabled) return;
    await run(card,action);
    replace(card,children);
  });
  return card;
}

function accountManagementActions(roles=[],developer=false) {
  if (developer) return [managementCard('開発者管理画面','theme',boot.appUrl+'?page=developer')];
  const icons={director:'user',deputy_male:'user',deputy_female:'user',project:'music',camp:'headphones',
    accounting:'wallet',live_db:'guitar',freshman_live:'music'};
  const cards=[...new Set(roles)].filter(role=>!['web','photographer'].includes(role))
    .map(role=>managementCard(accountRoleLabel(role)+'管理',icons[role]||'clipboard',()=>accountEnter(role)));
  if (roles.some(role=>role==='director'||role==='deputy_female'))
    cards.push(managementCard('ウィホ管理','calendar',boot.appUrl+'?page=room_review'));
  if (canManageActivityBoard(roles))
    cards.push(managementCard('Web管理','file',()=>accountEnter('web')));
  if (boot.activityVideo && roles.some(role=>role==='director'||role==='photographer'))
    cards.push(managementCard('撮影管理','music',()=>videoManagement()));
  return cards;
}

function profileSectionTitle(label,icon){
  return node('h2',{class:visualApp?'visual-card-title':''},visualApp?visualIcon(icon):null,label);
}

async function accountProfile(){
  message('');
  const ready=window.oamRouteReady;
  const warm=window.oamFirstRead?.profileWarmup;
  const previous=window.oamFirstRead?.profileCache;
  profileView=null;
  localMutations?.clearViews();
  const pending=loadingCard('マイページを読み込んでいます…');
  const title=visualApp?'MyPage':'マイページ';
  replace(app,opsTitle(title,activityHome),pending);
  let timer;
  try {
    const d=await Promise.race([rpc('account',{op:'profile'}),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('読み込みに時間がかかっています。少し待ってから再試行してください。')),30000);
    })]);
    if (!app.contains(pending)) return;
    accountUser=d;
    const mutationScope=updateMutationViewer(d);
    accountHeader();
    if (warm) accountInboxBadge(warm.inbox);
    const m=d.member||{};
    const kana=input(m.kana||''),phone=input(m.phone||'','tel'),line=input(m.lineName||''),nickname=input(m.nickname||'');
    profileView=opsTitle(title,activityHome);
    const identity=[
      node('h2',{},d.name+' / '+d.id),
      node('p',{class:'account-wrap'},(d.titles||[]).join('・')||'部員'),
      node('p',{class:d.developer?'flush-end':''},d.email)
    ];
    const fields=[
      field('ふりがな',kana),field('電話番号',phone),field('LINE名',line),field('呼び方',nickname),
      opsButton('個人情報を保存',async()=>{
        await rpc('account',{op:'saveProfile',revision:d.revision,kana:kana.value,phone:phone.value,lineName:line.value,nickname:nickname.value});
        await accountProfile();
        message('保存しました。');
      },true)
    ];
    const summary=node('section',{class:'card'+(visualApp?' visual-profile-identity':''),id:'profileDetails'},
      ...(visualApp?[
        node('div',{class:'visual-profile-person'},node('span',{class:'visual-avatar'},visualIcon('user')),
          node('div',{},node('h2',{},d.name),node('p',{class:'muted'},
            [m.grade&&(/^\d+$/.test(m.grade)?m.grade+'年生':m.grade),(d.titles||[]).join('・')||'一般部員'].filter(Boolean).join(' · ')))),
        node('dl',{class:'visual-profile-facts'},
          node('div',{},node('dt',{},'所属バンド'),node('dd',{},d.bands.length+' バンド')),
          d.member?node('div',{},node('dt',{},'登録状態'),node('dd',{class:'visual-payment-status','data-state':'confirmed'},'登録済み')):null)
      ]:[...identity,...fields]));
    const details=visualApp?node('section',{class:'card visual-profile-edit'},
      profileSectionTitle('個人情報を編集','user'),node('p',{class:'muted account-wrap'},d.id+' / '+d.email),...fields):null;
    let mobileSettings=null;
    if (visualApp && window.oamBindThemeControl) {
      const theme=select([['system','システム設定に合わせる'],['light','ライトモード'],['dark','ダークモード']],'system');
      theme.setAttribute('data-theme-select','');
      window.oamBindThemeControl(theme);
      mobileSettings=node('section',{class:'card mobile-profile-settings'},profileSectionTitle('設定','user'),field('テーマ設定',theme));
    }
    const managementCards=accountManagementActions(d.roles,d.developer);
    const management=managementCards.length?node('section',{class:'card',id:'profileManagement'},
      node('h2',{},'担当する管理画面'),
      node('div',{class:'management-card-grid'},managementCards)):null;
    function bandCard(b) {
      const e=b.activity;
      if (!e && !b.editRevision) return node('p',{},b.name);
      const result=e?node('div',{'data-band-result':b.id,'data-edition':e.id},
        e.acceptance==='open'?node('a',{class:'btn',href:boot.appUrl+'?page=activity_form&edition='+encodeURIComponent(e.id)+'&band='+encodeURIComponent(b.id)},'出演申込'):
          e.acceptance==='upcoming'?'受付開始：'+dateText(e.openAt):null):null;
      const label=({archived:'活動終了',cancelled:'活動中止',withdrawn:'出演取消'})[b.status]||'';
      const details=node('div',{},bandPartDetails(b.members||[]));
      const count=node('small');
      const updateCount=()=>{count.textContent=bandExplicitPeople_(b.members||[]).length+'人'+
        (b.master?' / バンマス：'+b.master:'')+(label?' / '+label:'');};
      updateCount();
      const edit=!label&&b.editRevision?button('メンバーを編集',()=>{
        const editor=createBandPartEditor(b.members||[]);
        const save=button('メンバーを保存',()=>modalSave(save,async()=>{
          const saved=await rpc('bands',{op:'saveOwnMembers',id:b.id,revision:b.editRevision,
            members:editor.values().map(({name,part})=>({name,part}))});
          b.members=saved.members;
          b.editRevision=saved.revision;
          replace(details,bandPartDetails(b.members));
          updateCount();
          if (details.isConnected && editor.content.isConnected) {
            $('modal').close();
            message('バンドメンバーを保存しました。',true);
          }
        }),true);
        showDialog(b.name+' — メンバーを編集',node('div',{},
          e?node('p',{class:'muted'},'提出済みの出演申込を変更する場合は、活動の担当者に連絡してください。'):null,
          editor.content),[save]);
      }):null;
      return node('details',{class:'profile-band-fold'},node('summary',{},
        e?node('span',{class:'profile-band-event'},e.name+' / '+editionDateLabel(e.start,e.end,e.eventDates)):null,
        node('strong',{},b.name),count),
        node('div',{class:'profile-band-body'},details,label?null:node('div',{class:'btn-row'},
          e?node('a',{class:'btn',href:boot.appUrl+'?page=member_schedule'},'ウィホ予約'):null,result,edit)));
    }
    const historyBody=node('div');
    const history=boot.lifecycle?node('details',{class:'profile-band-fold'},node('summary',{},'過去のバンド・出演取消'),historyBody):null;
    if (history) {
      let loaded=false,busy=false;
      const load=async()=>{
        if (!history.open || loaded || busy) return;
        busy=true;replace(historyBody,loadingCard('過去のバンドを読み込んでいます…'));
        try {const rows=await rpc('account',{op:'bandHistory'});if (!history.isConnected) return;
          replace(historyBody,...(rows.length?rows.map(bandCard):[node('p',{},'過去のバンドはありません。')]));loaded=true;
        } catch(e) {replace(historyBody,node('p',{},e.message),button('再読み込み',load));}
        finally {busy=false;}
      };
      history.addEventListener('toggle',load);
    }
    const bands=node('section',{class:'card'},profileSectionTitle('参加しているバンド','guitar'),
      d.bands.length?node('div',{class:'profile-band-stack'},d.bands.map(bandCard)):
        node('p',{},'登録されているバンドはありません。'),history);
    const managed=d.managedBands?.length?node('section',{class:'card'},profileSectionTitle('登録したバンド','guitar'),
      node('div',{class:'profile-band-stack'},d.managedBands.map(bandCard))):null;
    const roomList=accountBookingList('profileRoomBookings');
    const addRoom=reservation=>roomList.add(reservation.id,reservation.date+'T'+reservation.start,
      refresh=>accountRoomBookingRow(reservation,mutationScope,()=>roomList.remove(reservation.id),refresh));
    roomCancellations.visibleRooms(mutationScope,d.rooms).forEach(addRoom);
    window.oamApplyBookedRoom=reservation=>{
      if (roomList.content.isConnected && reservation?.id) addRoom(reservation);
    };
    const rooms=node('section',{class:'card'},profileSectionTitle('今後のウィホ予約','calendar'),roomList.content);
    // The shell owns the existing receipt reconciliation; this is only a view.
    if (window.oamBindRoomBooking) {
      const receiptTitle=node('strong',{});
      const receiptMessage=node('p',{});
      const receiptCheck=node('button',{type:'button',class:'btn',hidden:true},'状況を再確認');
      const receiptCard=node('div',{class:'profile-booking-receipt',hidden:true},
        node('div',{role:'status','aria-live':'polite'},receiptTitle,receiptMessage),receiptCheck);
      rooms.insertBefore(receiptCard,roomList.content);
      const binding=window.oamBindRoomBooking(state=>{
        receiptCard.hidden=!state;
        if (!state) return;
        const checking=!!state.checking;
        const pending=state.status==='pending' || checking;
        const accepted=state.accepted===true;
        receiptCard.dataset.state=pending?(accepted?'accepted':'sending'):state.status;
        receiptTitle.textContent=pending?(accepted?'予約申請を受け付けました':'予約申請を処理中です'):
          state.status==='success'?'予約が確定しました':state.status==='failed'?'予約できませんでした':'予約結果を確認できませんでした';
        receiptMessage.textContent=pending?(accepted?'順番に処理しています。予約はまだ確定していません。':
          checking?'予約結果を確認しています。':state.queued || state.phase==='waiting'?'送信待ちです。まだ受付は完了していません。':'サーバーの応答を確認しています。'):
          state.message || '';
        receiptCheck.hidden=state.status!=='unknown' || checking;
      });
      receiptCheck.addEventListener('click',()=>binding?.check());
    }
    const applications=d.member?accountApplicationsCard(warm?.details):[];
    const campList=accountBookingList('profileCampBookings');
    d.camps.forEach((r,index)=>campList.add(index,r.start,
      ()=>node('p',{},r.start.replace('T',' ')+' / '+r.room+' / '+r.band)));
    const camps=node('section',{class:'card'},profileSectionTitle('今後の合宿スタ予約','headphones'),campList.content);
    profileView.classList.toggle('visual-profile-top',visualApp);
    replace(app,profileView,previous?.stale?node('p',{class:'muted',role:'status'},'前回取得した内容を表示しています。'):null,
      ...(visualApp?[node('div',{class:'visual-profile'},summary,management,...applications,rooms,bands,managed,camps,details,mobileSettings)]:
        [summary,management,...applications,bands,managed,rooms,camps]));
    ready?.('profile');
  } catch(e) {
    if (app.contains(pending)) replace(app,opsTitle(title,activityHome),node('section',{class:'card'},
      node('p',{},e.message||'読み込めませんでした。'),opsButton('再読み込み',accountProfile),opsButton('ホームへ',publicHome)));
  } finally {clearTimeout(timer);}
}
async function accountPending(joins){loading();joins=joins||await rpc('account',{op:'joins'});replace(app,opsTitle('入部申請',()=>publicHome()),node('section',{class:'card'},node('h2',{},'部員名簿への登録が必要です'),node('p',{},'入部申請を送信し、部長の確認をお待ちください。'),...joins.map(e=>node('p',{},node('a',{class:'button',href:boot.appUrl+'?page=activity_form&edition='+encodeURIComponent(e.id)},e.name))),!joins.length?node('p',{},'現在、入部受付はありません。部長にお問い合わせください。'):null));}
const accountHome=publicHome;
publicHome=async function(){
 const ready=window.oamRouteReady;
 loading();
 try {
  const readVersion = window.oamFirstRead?.voteVersion ?? tentativeVoteQueue.version();
  const data=await rpc('account',{op:'home'});
  accountUser=data.viewer;
  updateMutationViewer(accountUser);
  accountHeader();
  accountInboxBadge(data.inbox);
  if(data.joins){
    await accountPending(data.joins);
    ready?.('home');
    return;
  }
  await accountHome(
  data.dashboard,
  data.camps,
  data.tentativeAttendance,
  data.activityBoard,
  readVersion
);
  ready?.('home');
  window.oamScheduleWarmup?.(accountUser);
 } catch(e) {
  if(e.code==='MAINTENANCE'){renderMaintenance(e);return;}
  replace(app,node('div',{class:'card'},e.message));
 }
};
login=async function(){try{accountUser=await rpc('account',{op:'me'});updateMutationViewer(accountUser);accountHeader();if(!accountUser.member&&!accountUser.developer&&!accountUser.roles.includes('director'))return await accountPending();replace(app,opsTitle('管理画面',publicHome),node('section',{class:'card'},node('h2',{},'担当する管理画面'),accountUser.developer||accountUser.roles.length?node('div',{class:'management-card-grid'},...accountManagementActions(accountUser.roles,accountUser.developer)):null,!accountUser.developer&&!accountUser.roles.length?node('p',{},'担当職務は登録されていません。'):null));}catch(e){message(e.message);}};
renderDirector=function(){const section=state.developerDepartments;state.actor=section?'developer':'director';state.key='';$('pageTitle').textContent=section?'担当者編集・権限設定':'部長管理';message('');const menu=section?node('div'):opsDirectorManagement();menu.append(opsButton('部員名簿',memberRosterOpen),opsButton('歴代部長・引継ぎ',accountDirectorsOpen));replace(app,opsTitle(section?'担当者編集・権限設定':'部長管理',section?developerAdminHome:accountProfile),section?null:node('section',{class:'card'},node('h2',{},'管理メニュー'),menu),node('h2',{},'幹部の担当設定'),node('p',{},'部員名簿に登録された学籍番号で権限を設定します。管理キーは使用しません。'),node('div',{class:'edition-grid'},...directorBundle.departments.map(d=>node('article',{class:'card account-assignee-card'},node('h3',{},d.label),node('p',{class:'account-wrap'},d.managerName||'未登録'),node('div',{class:'account-id-list'},...String(d.studentId||'').split(/[\s,;、]+/).filter(Boolean).map(id=>node('span',{},id))),opsButton('担当者を設定',()=>editDepartment(d),true)))));accountHeader();};
editDepartment=function(d){const ids=input(d.studentId||'');showDialog(d.label+' — 担当設定',node('div',{},field('学籍番号（複数の場合はカンマ区切り）',ids),node('p',{},'氏名は部員名簿から取得します。')),[opsButton('保存',async()=>{await rpc('saveDepartment',{department:{id:d.id,revision:d.revision,studentId:ids.value}});$('modal').close();await loadDirector();},true)]);};
editRoomReception=async function(){const d=await rpc('roomReception',{}),enabled=input('','checkbox'),text=textArea(d.message||'');enabled.checked=d.enabled;showDialog('ウィホ予約の受付設定',node('div',{},node('label',{class:'check'},enabled,'予約を受け付ける'),field('受付停止時のメッセージ',text)),[opsButton('保存',async()=>{await rpc('saveRoomReception',{enabled:enabled.checked,message:text.value,revision:d.revision});$('modal').close();message('保存しました。');},true)]);};
const accountDeputy=renderDeputy;renderDeputy=function(){accountDeputy();if(managementSession.role==='deputy_female'&&!app.textContent.includes('予約受付を設定'))app.append(node('section',{class:'card'},node('h2',{},'ウィホ予約'),opsButton('予約受付を設定',editRoomReception)));accountHeader();};
const accountDesigner=renderDesigner;renderDesigner=function(){if(state.group==='membership'){const e=state.edition;replace(app,opsTitle('入部フォーム（固定項目）',renderDashboard),node('section',{class:'card'},node('h2',{},e?e.name:'入部フォーム'),node('p',{},'項目は固定です。受付期間・年度・公開状態は活動設定で変更できます。'),node('ul',{},...['学籍番号（Googleアカウントから取得）','氏名','ふりがな','呼び方','学部','学科','電話番号','LINE名','学校メール（自動取得）'].map(v=>node('li',{},v))),e&&e._creating?opsButton('保存して公開',async()=>{await rpc('saveEdition',authPayload({edition:e}));state.edition=null;await loadBundle();message('入部フォームを公開しました。');},true):button('活動一覧へ',renderDashboard)));return;}accountDesigner();};
function publicAnswerInputs(edition) {
  const viewer = accountUser || boot.account || {};
  const member = viewer.member || {};
  // Fixed enrollment identity is verified against the school account on submit.
  const defaults = edition.group === 'membership'
    ? { studentId: viewer.id, email: viewer.email }
    : {
        accountId: viewer.id,
        accountName: member.name || viewer.name,
        accountGrade: member.grade,
        accountKana: member.kana,
        accountPhone: member.phone,
        accountLine: member.lineName,
        accountNickname: member.nickname,
      };
  const rendered = answerInputs(edition.fields, defaults);
    for (const id of Object.keys(defaults)) {
    const el = rendered.controls[id];
    if (!el) continue;

    el.readOnly = true;

    if (!activityFieldVisible(edition.group, [id])) {
      const wrapper = el.closest('label');

      if (wrapper) wrapper.style.display = 'none';
    }
  }

  return rendered;
}
accountHeader();

async function accountDirectorsOpen(){message('');loading();try{const data=await rpc('account',{op:'directors'});replace(app,opsTitle('歴代部長・引継ぎ',renderDirector),node('section',{class:'card'},node('h2',{},'歴代部長'),node('p',{},'登録済みの部長は、引継ぎ後も部長管理を利用できます。23入学＝50期、24入学＝51期として自動設定します。'),opsButton('新任部長を追加',accountDirectorAdd)),node('div',{class:'edition-grid'},...data.rows.map(d=>node('article',{class:'card account-assignee-card'},node('h3',{},d.term?d.term+'期部長':'登録済み部長'),node('p',{class:'account-wrap'},d.name||d.id),node('p',{class:'account-wrap'},d.email)))));}catch(e){replace(app,opsTitle('歴代部長・引継ぎ',renderDirector),node('section',{class:'card'},e.message,opsButton('再読み込み',accountDirectorsOpen)));}}
function accountDirectorAdd(){const id=input(''),name=input(''),term=node('p',{},'学籍番号を入力すると期が表示されます。');id.oninput=()=>{const v=id.value.trim(),n=Number(v.slice(0,2));term.textContent=/^\d{2}/.test(v)&&n>=23?(n-23+50)+'期部長':'23以降で始まる学籍番号を入力してください。';};showDialog('新任部長を追加',node('div',{},field('学籍番号',id),term,field('氏名',name),node('p',{},'この学校アカウントに部長管理の全権限を付与します。既存の部長も引き続き利用できます。')),[opsButton('部長として登録',async()=>{await rpc('account',{op:'addDirector',studentId:id.value,name:name.value});$('modal').close();await accountDirectorsOpen();message('部長を追加しました。');},true)]);}

async function accountMaintenanceOpen(back=developerAdminHome){message('');loading();try{const d=await rpc('developerMaintenance',{op:'get'}),enabled=input('','checkbox'),start=input(String(d.start||'').slice(0,16),'datetime-local'),end=input(String(d.end||'').slice(0,16),'datetime-local'),text=textArea(d.message||'');enabled.checked=d.enabled;replace(app,opsTitle('メンテナンス設定',back),node('section',{class:'card'},node('label',{class:'check'},enabled,'メンテナンスを有効にする'),field('開始日時（日本時間）',start),field('終了予定日時（日本時間）',end),field('閉鎖メッセージ',text),node('p',{},'開閉は上のスイッチで切り替えます。日時は利用者への表示用です。維持中も開発者はこの設定を変更できます。'),opsButton('設定を保存',async()=>{if(!confirm('メンテナンス設定を変更しますか？'))return;await rpc('developerMaintenance',{op:'save',confirm:true,revision:d.revision,enabled:enabled.checked,start:start.value,end:end.value,message:text.value});await accountMaintenanceOpen(back);message('設定を保存しました。');},true)));}catch(e){replace(app,node('section',{class:'card'},e.message,opsButton('再読み込み',accountMaintenanceOpen)));}}

function developerAdminHome() {
  if ((accountUser||boot.account)?.developer!==true) {
    replace(app,node('p',{role:'alert'},'開発者のみ操作できます。'));
    return;
  }
  state=activityState('camp',state.sequence+1);
  const open=fn=>()=>{
    state.developerPanel=true;
    return fn();
  };
  const link=(page,label)=>managementCard(label,'calendar',boot.appUrl+'?page='+page);
  const card=(label,icon,fn)=>managementCard(label,icon,open(fn));
  const systems=[
    card('メンテナンス設定','theme',()=>accountMaintenanceOpen(developerAdminHome)),
    card('通知設定','bell',developerNotificationOpen),
    card('予約処理設定（Queue / Batch / Atomic）','calendar',developerQueueOpen),
    card('システム状態・エラー診断','clipboard',developerStatusOpen)
  ];
  const operations=[
    link('room_review','ウィホ管理'),
    card('担当者編集・権限設定','user',()=>{state.developerDepartments=true;return loadDirector();}),
    card('部員名簿管理','clipboard',memberRosterOpen),
    card('バンド管理','guitar',bandList),
    card('企画管理','music',()=>accountEnter('project')),
    card('合宿管理','headphones',()=>accountEnter('camp')),
    card('Live管理','music',opsLiveOpen),
    card('会計管理','wallet',opsAccountingOpen),
    card('Web管理','file',()=>activityBoardManage(developerAdminHome)),
    boot.activityVideo?card('撮影管理','music',()=>videoManagement(developerAdminHome)):null,
    card('校内Live・出演申込管理','music',()=>accountEnter('live')),
    card('入部申込管理','user',()=>accountEnter('membership')),
    card('その他の活動管理','clipboard',()=>accountEnter('other')),
    card('予約受付・短縮日設定','calendar',()=>accountEnter('deputy_female')),
    card('全区分の名簿を確認','clipboard',()=>openOversight('director',''))
  ];
  $('pageTitle').textContent='開発者管理画面';
  replace(app,opsTitle('開発者管理画面',()=>{
    if(!activityNavigate({page:'profile'})) window.top.location.assign(boot.appUrl+'?page=profile');
  }),
    node('section',{class:'card'},node('h2',{},'システム管理'),node('div',{class:'management-card-grid'},systems)),
    node('section',{class:'card'},node('h2',{},'運営管理'),node('div',{class:'management-card-grid'},operations)));
}

async function developerPanelLoad(title,op,draw) {
  const pending=loadingCard('設定を読み込んでいます…');
  replace(app,opsTitle(title,developerAdminHome),pending);
  try {
    const data=await rpc('developerAdmin',{op});
    if (app.contains(pending)) pending.replaceWith(draw(data));
  } catch (error) {
    if (app.contains(pending)) replace(pending,node('p',{role:'alert'},error.message),
      opsButton('再読み込み',()=>developerPanelLoad(title,op,draw)));
  }
}

function developerNotificationOpen() {
  return developerPanelLoad('通知設定','notifications',data=>node('div',{},
    node('p',{},'定期通知トリガー：'+(data.triggerConfigured?'設定済み':'未設定')),
    node('p',{},'活動別通知：'+(data.activitySettings?'設定可能':'従来の通知設定を使用')),
    data.activitySettings?node('p',{},'活動を選び、「活動設定」から受付終了時の通知を変更できます。'):null,
    data.activitySettings?node('div',{class:'management-card-grid'},[['project','企画'],['camp','合宿・合宿Live'],
      ['live','校内Live'],['membership','入部'],['other','その他']].map(([group,label])=>
        managementCard(label+'の活動設定','bell',()=>accountEnter(group)))):null));
}

const developerQueueModes=[['native','通常（Native）'],['atomic','単件 Atomic'],
  ['batch','サーバー Queue・固定 Batch'],['adaptive','Adaptive Queue・空き時 Atomic']];

function developerQueueDetails(data) {
  return opsTable(['項目','状態'],[
    ['処理方式',developerQueueModes.find(([id])=>id===data.mode)?.[1]||data.mode],
    ['バッチ上限',String(data.size)],['待機窓',data.wait+' ms'],
    ['未処理件数',data.pending===null?'未初期化':String(data.pending)],
    ['受付',data.paused?'一時停止中':'通常'],
    ['結果不明の処理',data.fenced || data.atomicPending?'要照合':'なし'],
    ['デプロイ URL',data.binding?'一致':'未設定または不一致'],
    ['処理トリガー',data.triggerVisible?'確認済み':'実行者から未確認']
  ]);
}

function developerQueueOpen() {
  return developerPanelLoad('予約処理設定','queue',data=>{
    const mode=select(developerQueueModes,data.mode);
    return node('div',{},developerQueueDetails(data),data.editable?node('div',{},
      (!data.enabled &&
        (data.pending===null || !data.triggerVisible))
        ? opsButton('キューを初期化',()=>
            confirmAction(
              'キューの初期化',
              '隔離環境の予約キューと処理トリガーを設定します。',
              async()=>{
                await rpc('developerAdmin',{
                  op:'setupQueue',
                  confirm:true
                });
                developerQueueOpen();
                message('キューを初期化しました。',true);
              }
            ))
        : null,
      field('隔離環境の処理方式',mode),
      opsButton('変更を確認',()=>confirmAction('予約処理方式を変更',
        '隔離環境の方式を「'+developerQueueModes.find(([id])=>id===mode.value)[1]+'」に変更します。',
        async()=>{
          await rpc('developerAdmin',{op:'saveQueue',mode:mode.value,revision:data.revision,confirm:true});
          developerQueueOpen();
          message('処理方式を更新しました。',true);
        }))):node('p',{role:'status'},'参照専用です。正式環境の方式は発行手順から管理してください。'));
  });
}

function developerStatusOpen() {
  return developerPanelLoad(
    'システム状態・エラー診断','status',
    data=>node('div',{},
      node('p',{},'メンテナンス：'+
        (data.maintenance?'有効':'停止中')),
      node('p',{},'定期通知：'+
        (data.notificationConfigured?'設定済み':'未設定')),
      node('p',{class:'wrap-anywhere'},
        'Hybrid 版：'+(data.release||'未設定（Embedded）')),

      developerQueueDetails(data.queue),

      node('section',{class:'card'},
        node('h2',{},'Script Properties'),
        node('table',{},
          node('thead',{},
            node('tr',{},
              node('th',{},'プロパティ'),
              node('th',{},'設定値')
            )
          ),
          node('tbody',{},
            ...(data.properties||[]).map(p=>
              node('tr',{},
                node('td',{class:'wrap-anywhere'},p.key),
                node('td',{},p.value)
              )
            )
          )
        ),
        node('p',{},
          'Snapshot 実効状態：'+
          (data.snapshotStatus||'未確認'))
      ),

      node('p',{},
        '実行エラーの詳細は Apps Script の「実行数」から確認できます。結果不明の予約は同じ受付IDで照合してください。'),
      opsButton('状態を再取得',developerStatusOpen)
    )
  );
}

let activeActivityParams;
let queuedActivityNavigation;

function activityRoute(params) {
  if (params.type || params.key) return null;
  switch (params.page || '') {
    case '': return { mode: 'home', group: 'camp' };
    case 'profile': return { mode: 'profile', group: 'camp' };
    case 'developer': return {mode:'developer',group:'camp'};
    case 'director_admin': return { mode: 'director', group: 'camp' };
    case 'activity_form': return { mode: 'form', selectedBand: params.band || '', editionId: params.edition || '', group: 'camp' };
    case 'activity_fields': return { mode: 'designer', editionId: params.edition || '', group: Object.prototype.hasOwnProperty.call(groups, params.group) ? params.group : 'camp' };
    case 'admin':
    case 'live_stats':
    case 'project_stats':
    case 'event_stats': return {
      mode: 'admin',
      group: ['accounting', 'live_db'].includes(params.group) ? params.group :
        ['deputy', 'president'].includes(params.group) ? 'deputy' :
        params.page === 'live_stats' ? 'deputy' :
        params.page === 'project_stats' ? 'project' : 'camp',
      attendanceId: params.attendance || '',
      attendanceBus: Number(params.bus) || 0,
    };
    default: return null;
  }
}

function renderActivityRoute() {
  switch (boot.mode) {
    case 'developer': return developerAdminHome();
    case 'profile': return accountProfile();
    case 'director': return boot.account?.developer && !boot.account.roles.includes('director')?developerAdminHome():directorLogin();
    case 'maintenance': return renderMaintenance({ message: boot.maintenanceMessage });
    case 'home': return publicHome();
    case 'form': return publicForm();
    case 'catalog': return publicCatalog();
    case 'designer':
      if (boot.group === 'membership') return loadDirectorDesigner();
      $('pageTitle').textContent = 'フォーム設定';
      return login();
    default: return login();
  }
}

function activityHistory() {
  return typeof google === 'undefined' ? null : google.script?.history;
}

function flushActivityNavigation() {
  if (!queuedActivityNavigation || activityRpcPending) return;
  const { params, route, push } = queuedActivityNavigation;
  queuedActivityNavigation = null;
  if (state.schemaDirty && !confirm('未保存の変更を破棄しますか？')) {
    if (!push && activeActivityParams) activityHistory().replace(null, activeActivityParams);
    return;
  }
  if (push) activityHistory().push(null, params);
  activeActivityParams = params;
  stopAcceptanceWatch();
  if ($('modal').open) $('modal').close();
  state = activityState(route.group, state.sequence + 1);
  directorBundle = null;
  managementSession = null;
  Object.assign(boot, initialActivityBoot, route);
  $('pageTitle').textContent = '活動・申込管理';
  message('');
  if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  Promise.resolve(renderActivityRoute()).catch(error => message(error.message));
}

function activityNavigate(params, push=true) {
  if (window.oamNavigate) { window.oamNavigate(params, push); return true; }
  if (!activityHistory() || initialActivityBoot.mode === 'maintenance') return false;
  const route = activityRoute(params);
  if (!route) return false;
  queuedActivityNavigation = { params, route, push };
  flushActivityNavigation();
  return true;
}

function activityHome() {
  if (!activityNavigate({})) return publicHome();
}

function activityLinkParams(href) {
  if (!href || !boot.appUrl) return null;
  try {
    const base = new URL(boot.appUrl);
    const target = new URL(href, base);
    if (target.origin !== base.origin || target.pathname !== base.pathname || target.hash) return null;
    const params = Object.fromEntries(target.searchParams);
    const known = ['page', 'edition', 'band', 'group', 'attendance', 'bus', 'pli'];
    return Object.keys(params).every(key => known.includes(key)) ? params : null;
  } catch (_) {
    return null;
  }
}

function startActivityRouter() {
  $('homeLink').href = boot.appUrl;
  const history = activityHistory();
  if (history) {
    const initialPages = { developer:'developer',profile:'profile', director:'director_admin', form:'activity_form', designer:'activity_fields', admin:'admin' };
    const page = initialPages[boot.mode];
    activeActivityParams = page ? { page } : {};
    if (boot.editionId) activeActivityParams.edition = boot.editionId;
    if (boot.selectedBand) activeActivityParams.band=boot.selectedBand;
    if (boot.group && page) activeActivityParams.group = boot.group;
    if (boot.attendanceId) activeActivityParams.attendance = boot.attendanceId;
    if (boot.attendanceBus) activeActivityParams.bus = String(boot.attendanceBus);
    history.setChangeHandler(event => activityNavigate(event.location?.parameter || {}, false));
    document.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.metaKey || event.altKey || event.ctrlKey) return;
      const link = event.target.closest?.('a[href]');
      if (!link || link.hasAttribute('download') || !['', '_top', '_self'].includes(link.target)) return;
      const params = activityLinkParams(link.href);
      if (params && activityNavigate(params)) event.preventDefault();
    });
  }
  Promise.resolve(renderActivityRoute()).catch(error => message(error.message));
}


if (typeof window !== 'undefined') window.oamRenderActivity = function (nextBoot, firstRead) {
  const inline = ['home','profile','form','director'];
  if (activityRpcPending || !inline.includes(boot.mode) || !inline.includes(nextBoot.mode) ||
      (accountUser && nextBoot.account?.email !== accountUser.email)) return false;
  stopAcceptanceWatch();
  if ($('modal').open) $('modal').close();
  state = activityState(nextBoot.group, state.sequence + 1);
  directorBundle = null;
  managementSession = null;
  Object.assign(boot, nextBoot);
  accountUser = nextBoot.account;
  window.oamFirstRead = firstRead;
  message('');
  window.scrollTo(0,0);
  Promise.resolve(renderActivityRoute()).catch(error => message(error.message));
  return true;
};

startActivityRouter();
