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

function sortRoomSlots_(slots) {
  return (Array.isArray(slots) ? slots : []).map(function(slot, index) {
    const parts = String(slot).split(/[-:]/).map(Number);
    const start = parts[0] * 60 + parts[1];
    const end = parts[2] * 60 + parts[3];
    const valid = parts.length === 4 && Number.isFinite(start) && Number.isFinite(end) && end > start;
    return { slot: slot, start: valid ? start : Infinity, duration: valid ? end - start : Infinity, index: index };
  }).sort(function(a, b) {
    return a.duration - b.duration || a.start - b.start || a.index - b.index;
  }).map(function(item) { return item.slot; });
}


function roomApiClient() {
  let onSuccess = () => {};
  let onFailure = error => console.error(error.message);
  return {
    withSuccessHandler(handler) {
      onSuccess = handler;
      return this;
    },
    withFailureHandler(handler) {
      onFailure = handler;
      return this;
    },
    request(action, payload, onPhase) {
      callGasApi('roomApi', action, payload || {}, onPhase).then(
        data => onSuccess(data),
        error => onFailure(error)
      );
    }
  };
}

var settingsKey = oamRouteData.review_access;
var typeLabels = {weekday:"通常日程",saturday:"土曜日",sunday:"短縮日",blocked:"予約不可",custom:"カスタム"};
var weekdays = ["日","月","火","水","木","金","土"];
var now = new Date();
var activeMonth = now.getFullYear() + "-" + String(now.getMonth()+1).padStart(2,"0");
var loadedDays = [], originalDays = {}, drafts = {}, catalog = null, editing = null;
var loading = false, saving = false, loadVersion = 0, alertCallback = null, alertReturnFocus = null, editorReturnFocus = null;
function el(id){return document.getElementById(id);}
function setPageMessage(message,error){el("pageMessage").textContent=message||"";el("pageMessage").classList.toggle("error",!!error);}
function updateControls(){
  var count=Object.keys(drafts).length;
  ["prevMonth","nextMonth","reload"].forEach(function(id){el(id).disabled=loading||saving;});
  el("applyChanges").disabled=loading||saving||!count;
  el("applyChanges").innerHTML=saving?'一括更新中<span class="club-batch-dots" aria-hidden="true">...</span>':"一括更新"+(count?"（"+count+"日）":"");
  el("discardChanges").disabled=saving;
  el("pendingBar").hidden=!count;el("pendingBar").style.display=count?"flex":"none";
  el("pendingText").textContent=count+"日分の変更があります（未更新）";
  document.querySelectorAll(".day").forEach(function(button){button.disabled=saving;});
}
function showAlert(message,title,onConfirm,confirmText){
  alertReturnFocus=document.activeElement;alertCallback=onConfirm||null;
  el("alertTitle").textContent=title||"確認";el("alertBody").textContent=message;
  el("alertCancel").hidden=!onConfirm;el("alertConfirm").textContent=confirmText||"確認";
  el("alertOverlay").classList.add("show");(onConfirm?el("alertCancel"):el("alertConfirm")).focus();
}
function closeAlert(confirmed){
  var callback=alertCallback;alertCallback=null;el("alertOverlay").classList.remove("show");
  if(alertReturnFocus&&alertReturnFocus.isConnected)alertReturnFocus.focus();
  if(callback)callback(confirmed);
}
var monthButtonRestore=null;
function loadMonth(){
  if(loading||saving)return;
  var focus=document.activeElement;if(focus&&['prevMonth','nextMonth','reload','discardChanges'].indexOf(focus.id)>=0)monthButtonRestore=clubBusy(focus);
  var version=++loadVersion, requested=activeMonth;loading=true;updateControls();
  el("calendar").textContent="";el("loading").style.display="flex";el("weekdays").style.visibility="hidden";
  var parts=requested.split("-");el("monthTitle").textContent=parts[0]+"年 "+Number(parts[1])+"月";
  roomApiClient().withSuccessHandler(function(data){
    if(version!==loadVersion)return;
    if(!data||data.month!==requested||!Array.isArray(data.days)||!data.catalog){loadFailed("日程設定を読み込めませんでした。",version);return;}
    catalog=data.catalog;loadedDays=data.days;data.days.forEach(function(day){originalDays[day.dateStr]=day;});
    loading=false;if(monthButtonRestore){monthButtonRestore();monthButtonRestore=null;}el("loading").style.display="none";el("weekdays").style.visibility="visible";renderCalendar();updateControls();
  }).withFailureHandler(function(error){loadFailed(error.message,version);}).request("getRoomScheduleSettings",{reviewKey:settingsKey,monthStr:requested});
}
function loadFailed(message,version){if(version!==loadVersion)return;loading=false;if(monthButtonRestore){monthButtonRestore();monthButtonRestore=null;}el("loading").style.display="none";setPageMessage("読み込みに失敗しました："+message,true);updateControls();}
function effectiveDay(day){var draft=drafts[day.dateStr];return draft?{dateStr:day.dateStr,dayNumber:day.dayNumber,weekday:day.weekday,type:draft.type,slots:draft.type==="custom"?draft.slots:catalog.defaults[draft.type]}:day;}
function renderCalendar(){
  var fragment=document.createDocumentFragment();
  if(loadedDays.length)Array.from({length:loadedDays[0].weekday}).forEach(function(){var empty=document.createElement("div");empty.className="empty";fragment.appendChild(empty);});
  loadedDays.forEach(function(original){
    var day=effectiveDay(original),button=document.createElement("button");
    button.className="day "+day.type+(drafts[day.dateStr]?" changed":"");
    if(day.dateStr===now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0")+"-"+String(now.getDate()).padStart(2,"0"))button.classList.add("today");
    button.setAttribute("aria-label",day.dateStr+" "+typeLabels[day.type]+(drafts[day.dateStr]?" 未更新":""));
    var head=document.createElement("div");head.className="day-top";
    var number=document.createElement("span");number.className="number";number.textContent=day.dayNumber;
    var week=document.createElement("span");week.className="weekday-name";week.textContent="（"+weekdays[day.weekday]+"）";number.appendChild(week);head.appendChild(number);
    var label=document.createElement("span");label.className="type-label";label.textContent=typeLabels[day.type];head.appendChild(label);button.appendChild(head);
    var slots=document.createElement("div");slots.className="slots";
    if(!day.slots.length){var unavailable=document.createElement("div");unavailable.className="unavailable";unavailable.textContent="予約不可";slots.appendChild(unavailable);}
    day.slots.forEach(function(slot){var chip=document.createElement("span");chip.className="slot";chip.textContent=slot.replace("-","〜");slots.appendChild(chip);});
    button.appendChild(slots);
    if(drafts[day.dateStr]){var badge=document.createElement("span");badge.className="changed-badge";badge.textContent="未更新";button.appendChild(badge);}
    button.addEventListener("click",function(){openEditor(original.dateStr);});fragment.appendChild(button);
  });
  el("calendar").textContent="";el("calendar").appendChild(fragment);
}
function openEditor(dateStr){
  if(loading||saving)return;var original=originalDays[dateStr],day=effectiveDay(original);
  editing={dateStr:dateStr,type:day.type,customSlots:day.slots.filter(function(slot){return catalog.customOptions.indexOf(slot)!==-1;}).slice(0,3),expectedRevision:drafts[dateStr]?drafts[dateStr].expectedRevision:original.revision};
  editorReturnFocus=document.activeElement;el("editorTitle").textContent=dateStr+"（"+weekdays[original.weekday]+"）";
  el("typeOptions").textContent="";
  Object.keys(typeLabels).forEach(function(type){var label=document.createElement("label");label.className="type-option";var input=document.createElement("input");input.type="radio";input.name="dayType";input.value=type;input.checked=type===editing.type;input.addEventListener("change",function(){editing.type=type;renderEditorSlots();});label.appendChild(input);label.appendChild(document.createTextNode(typeLabels[type]));el("typeOptions").appendChild(label);});
  renderEditorSlots();el("editorOverlay").classList.add("show");el("closeEditor").focus();
}
function renderEditorSlots(){
  var custom=editing.type==="custom";el("customSection").hidden=!custom;el("fixedSection").hidden=custom;
  el("fixedSlots").textContent="";el("slotOptions").textContent="";
  if(!custom){(catalog.defaults[editing.type]||[]).forEach(function(slot){var chip=document.createElement("span");chip.className="slot";chip.textContent=slot.replace("-","〜");el("fixedSlots").appendChild(chip);});el("fixedHelp").textContent=editing.type==="blocked"?"この日は新しい予約を受け付けません。":"この日程の標準時間帯を適用します。時間帯を変更する場合は「カスタム」を選択してください。";}
  else catalog.customOptions.forEach(function(slot){var label=document.createElement("label");label.className="slot-choice";var input=document.createElement("input");input.type="checkbox";input.value=slot;input.checked=editing.customSlots.indexOf(slot)!==-1;input.addEventListener("change",function(){
    if(input.checked&&editing.customSlots.length>=3){input.checked=false;showAlert("カスタムは1日につき最大3個までです。別の時間帯を選ぶには、選択済みの時間帯を外してください。","時間帯の選択");return;}
    editing.customSlots=input.checked?editing.customSlots.concat([slot]):editing.customSlots.filter(function(item){return item!==slot;});updateSlotCount();
  });label.appendChild(input);label.appendChild(document.createTextNode(slot.replace("-","〜")));el("slotOptions").appendChild(label);});
  updateSlotCount();
}
function updateSlotCount(){var count=editing.customSlots.length;el("slotCount").textContent="選択中："+count+"個 / 1〜3個"+(count<1?"　あと"+(1-count)+"個選択してください。":"");el("stageChange").disabled=editing.type==="custom"&&(count<1||count>3);}
function closeEditor(){el("editorOverlay").classList.remove("show");editing=null;if(editorReturnFocus&&editorReturnFocus.isConnected)editorReturnFocus.focus();}
function stageChange(){
  if(!editing)return;var original=originalDays[editing.dateStr];var slots=editing.type==="custom"?editing.customSlots.slice().sort():[];
  if(editing.type==="custom"&&(slots.length<1||slots.length>3)){showAlert("1日につき1〜3個の時間帯を選択してください。","時間帯の選択");return;}
  var unchanged=editing.type===original.type&&(editing.type!=="custom"||JSON.stringify(slots)===JSON.stringify(original.slots.slice().sort()));
  if(unchanged)delete drafts[editing.dateStr];else drafts[editing.dateStr]={dateStr:editing.dateStr,type:editing.type,slots:slots,expectedRevision:editing.expectedRevision};
  closeEditor();renderCalendar();updateControls();setPageMessage("変更はまだ保存されていません。内容を確認して「一括更新」を押してください。");
}
function applyChanges(token,changes){
  if(saving&&!changes)return;
  var pending=changes||Object.keys(drafts).sort().map(function(key){return drafts[key];});if(!pending.length)return;
  saving=true;updateControls();setPageMessage("変更内容と既存の予約を確認しています...");
  roomApiClient().withSuccessHandler(function(result){
    if(result&&result.requiresConfirmation&&result.confirmationToken){
      showAlert(result.message,"既存の予約があります",function(confirmed){if(confirmed)applyChanges(result.confirmationToken,pending);else{saving=false;updateControls();setPageMessage("更新をキャンセルしました。変更内容は未更新のまま残っています。");}},"このまま一括更新");return;
    }
    if(!result||result.success!==true){saveFailed(result&&result.message?result.message:"更新できませんでした。");return;}
    drafts={};saving=false;updateControls();setPageMessage(result.message);showAlert(result.message,"更新完了");loadMonth();
  }).withFailureHandler(function(error){saveFailed(error.message);}).request("saveRoomScheduleDays",{reviewKey:settingsKey,changes:pending,confirmationToken:token||""});
}
function saveFailed(message){saving=false;updateControls();setPageMessage("更新に失敗しました："+message,true);showAlert(message,"更新エラー");}
function discardAndReload(){if(saving)return;if(!Object.keys(drafts).length){setPageMessage("");loadMonth();return;}showAlert("未更新の変更をすべて取り消して、保存済みの設定を読み込みますか？","変更の取り消し",function(yes){if(yes){drafts={};setPageMessage("");loadMonth();}},"取り消して再読み込み");}
function shiftMonth(offset){if(loading||saving)return;var parts=activeMonth.split("-");var date=new Date(Number(parts[0]),Number(parts[1])-1+offset,1);activeMonth=date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0");setPageMessage("");loadMonth();}
el("prevMonth").onclick=function(){shiftMonth(-1);};el("nextMonth").onclick=function(){shiftMonth(1);};el("reload").onclick=discardAndReload;el("discardChanges").onclick=discardAndReload;
el("applyChanges").onclick=function(){applyChanges();};el("stageChange").onclick=stageChange;el("closeEditor").onclick=closeEditor;el("cancelEditor").onclick=closeEditor;
el("alertConfirm").onclick=function(){closeAlert(true);};el("alertCancel").onclick=function(){closeAlert(false);};el("closeAlert").onclick=function(){closeAlert(false);};
el("backLink").onclick=function(event){if(saving){event.preventDefault();return;}if(Object.keys(drafts).length){event.preventDefault();showAlert("未更新の変更があります。保存せずにウィホ管理へ戻りますか？","ページを移動",function(yes){if(yes){drafts={};(window.oamGo || (url => window.top.location.assign(url)))(el("backLink").href);}},"保存せずに戻る");}};
window.addEventListener("beforeunload",function(event){if(Object.keys(drafts).length){event.preventDefault();event.returnValue="";}});
document.addEventListener("keydown",function(event){
  var overlay=el("alertOverlay").classList.contains("show")?el("alertOverlay"):el("editorOverlay").classList.contains("show")?el("editorOverlay"):null;
  if(!overlay)return;
  if(event.key==="Escape"){event.preventDefault();if(overlay===el("alertOverlay"))closeAlert(false);else closeEditor();}
  if(event.key==="Tab"){var buttons=Array.from(overlay.querySelectorAll("button,input")).filter(function(node){return !node.disabled&&!node.hidden&&node.offsetParent!==null;});var first=buttons[0],last=buttons[buttons.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}
});
loadMonth();
