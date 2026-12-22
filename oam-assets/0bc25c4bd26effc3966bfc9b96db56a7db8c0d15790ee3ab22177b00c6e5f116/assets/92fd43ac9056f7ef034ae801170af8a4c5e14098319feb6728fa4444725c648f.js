const oamRouteData = JSON.parse(document.getElementById("oam-route-data").textContent);
const roomShortBookingHelp = '追加予約・個人練は、本日から明後日までの空いている時間枠を予約できます。';
const roomShortBookingError = '追加予約・個人練は、本日から明後日まで予約可能です。';
const roomStartedSlotError = 'すでに開始時刻に達している時間枠は予約できません。';

function roomIsShortBooking_(type) {
  return type === '追加予約' || type === '個人練';
}

function roomTokyoDate_(now, days = 0) {
  return new Date(now + (9 + days * 24) * 3600000).toISOString().slice(0,10);
}

function roomBookingDateError_(type, date, now) {
  const today = roomTokyoDate_(now);
  if (roomIsShortBooking_(type) && (date < today || date > roomTokyoDate_(now,2))) return roomShortBookingError;
  return date < today ? '過去の日付は予約できません。' : '';
}

function roomSlotHasStarted_(date, start, now) {
  return Date.parse(date + 'T' + start + ':00+09:00') <= now;
}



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

          var form = document.getElementById("roomForm");
          var button = document.getElementById("submitBtn");
          var message = document.getElementById("message");
          var bookingType = document.getElementById("bookingType");
          var members = document.getElementById("members");
          var timeSlot = document.getElementById("timeSlot");
          var timeSlotHint = document.getElementById("timeSlotHint");
          var useDateInput = document.querySelector('input[name="useDate"]');
          var loadingPanel = document.getElementById("loadingPanel");
          var scheduleMap = oamRouteData.schedule;


          function getDayType(dateText) {
            // 最優先：看後端是否有被設定為短縮日、土曜日等
            if (scheduleMap[dateText]) {
              if (scheduleMap[dateText].type === "shortened") return "sunday";
              return scheduleMap[dateText].type;
            }
            // 次優先：原生日曆判斷
            var date = new Date(dateText + "T00:00:00");
            var day = date.getDay();
            if (day === 0) return "sunday";
            if (day === 6) return "saturday";
            return "weekday";
          }

          var timeSlotsByDay = oamRouteData.slot_catalog;

          var dotInterval = null;
          var isFormSubmitting = false;
          let lastBooking, bookingPending=false, bookingAccepted=false;
          const bookingReceiptPanel=document.getElementById('bookingReceiptPanel');
          const receiptTitle=document.getElementById('bookingReceiptTitle');
          const receiptIcon=document.getElementById('bookingReceiptIcon');
          const receiptDetail=document.getElementById('bookingReceiptDetail');
          const receiptNote=document.getElementById('bookingReceiptNote');
          const receiptMyPage=document.getElementById('bookingReceiptMyPage');
          // Only a server receipt permits leaving a submitted, still-pending form without the draft prompt.
          window.oamCanLeave=dirty=>bookingAccepted || !dirty || window.confirm('未保存の変更を破棄しますか？');
          function renderBookingReceipt(state,canResume=true) {
            bookingReceiptPanel.hidden=!state;
            if (!state) { bookingAccepted=false; return; }
            const pending=state.status==='pending' || !!state.checking;
            const accepted=state.accepted===true;
            const success=state.status==='success';
            const unknown=state.status==='unknown';
            const failed=state.status==='failed';
            bookingAccepted=accepted && (pending || unknown);
            const phase=pending?(accepted?'accepted':'sending'):state.status;
            bookingReceiptPanel.dataset.state=phase;
            receiptIcon.className=pending?'spinner':'booking-receipt-symbol';
            receiptIcon.textContent=pending?'':success?'✓':'!';
            receiptTitle.textContent=pending?(accepted?'予約申請を受け付けました':'予約申請を処理中です'):
              success?'予約が確定しました':failed?'予約できませんでした':'予約結果を確認できませんでした';
            receiptDetail.textContent=pending?(accepted?'順番に処理しています。予約はまだ確定していません。':
              state.checking?'予約結果を確認しています。':state.queued || state.phase==='waiting'?'送信待ちです。まだ受付は完了していません。':'サーバーの応答を確認しています。'):
              state.message || (success?'予約が確定しました。':unknown?'予約結果はまだ確認できていません。':'予約内容をご確認ください。');
            receiptNote.textContent=pending && accepted?(canResume?
              '画面を閉じても処理は継続されます。後ほどマイページから予約状況をご確認いただけます。':
              '画面を閉じても処理は継続されます。予約確定後はマイページの「今後のウィホ予約」からご確認いただけます。'):
              success?'マイページの「今後のウィホ予約」から予約内容をご確認いただけます。':
              unknown && canResume?'再送せず、状況を再確認してください。後ほどマイページからも確認できます。':'';
            receiptNote.hidden=!receiptNote.textContent;
            receiptMyPage.hidden=!(success || accepted && (pending || unknown) || unknown && canResume);
          }
          function bookingRequestKey() {
            if (crypto.randomUUID) return crypto.randomUUID();
            return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>
              (Number(c)^crypto.getRandomValues(new Uint8Array(1))[0]&15>>Number(c)/4).toString(16));
          }

          function isSelectedDateBlocked() {
            var type = getDayType(useDateInput.value);
            return !!useDateInput.value && (type === "blocked" || (type === "custom" && !((scheduleMap[useDateInput.value] || {}).slots || []).length));
          }

          function setSubmitting(isSubmitting) {
            isFormSubmitting = isSubmitting;
            button.disabled = isSubmitting || bookingPending || isSelectedDateBlocked();
            // The shared status card replaces the separate loading panel in all modes.
            loadingPanel.classList.remove("show");

            if (isSubmitting) {
              button.textContent = bookingAccepted ? '受付済み・処理中' : '処理中…';
            } else {
              if (dotInterval) {
                clearInterval(dotInterval);
                dotInterval = null;
              }
              button.textContent = "申請する";
            }
          }

          function updateTimeSlotOptions() {
            var dateText = useDateInput.value;
            var isBlocked = isSelectedDateBlocked();
            timeSlot.innerHTML = "";
            timeSlot.disabled = isBlocked;
            button.disabled = isFormSubmitting || bookingPending || isBlocked;
            timeSlotHint.textContent = isBlocked
              ? "この日は予約不可です。"
              : "日付によって選択できる時間帯が変わります。";
            if (!isBlocked && message.textContent === "この日は予約不可です。") {
              message.textContent = "";
            }

            if (isBlocked) {
              timeSlot.innerHTML = '<option value="">この日は予約不可です。</option>';
              return;
            }

            if (!dateText) {
              timeSlot.innerHTML = '<option value="">先に使用日を選択してください</option>';
              return;
            }

            var dayType = getDayType(dateText);
            var slots = sortRoomSlots_(dayType === "custom" ? ((scheduleMap[dateText] || {}).slots || []) : (timeSlotsByDay[dayType] || []));
            if (dayType === "custom") timeSlotHint.textContent = "この日のカスタム時間帯から選択してください。";
            timeSlot.disabled = !slots.length;
            button.disabled = isFormSubmitting || bookingPending || !slots.length;
            if (!slots.length) timeSlotHint.textContent = "この日に選択できる時間帯はありません。";
            timeSlot.innerHTML = '<option value="">選択してください</option>';

            slots.forEach(function(slot) {
              var option = document.createElement("option");
              option.value = slot;
              option.textContent = slot.replace("-", " - ");
              timeSlot.appendChild(option);
            });
          }

          function updateMemberRule() {
            if (bookingType.value === "個人練") {
              members.required = false;
              members.placeholder = "個人練の場合は入力不要";
            } else {
              members.required = true;
              members.placeholder = "入室する人の名前を入力してください";
            }
          }

          function showCustomAlert(message, title) {
            document.getElementById("customAlertTitle").textContent = title || "お知らせ";
            document.getElementById("customAlertMessage").textContent = message;
            document.getElementById("customAlertOverlay").classList.add("show");
          }

          function closeCustomAlert() {
            document.getElementById("customAlertOverlay").classList.remove("show");
          }


          useDateInput.addEventListener("change", updateTimeSlotOptions);
          bookingType.addEventListener("change", updateMemberRule);
          updateTimeSlotOptions();
          updateMemberRule();

          const checkBookingButton=document.getElementById("checkBookingStatus");
          const bookingConfirmation=window.oamBindRoomBooking?.(state=>{
            if (!state) { renderBookingReceipt(null); return; }
            const pending=state.status==='pending' || !!state.checking;
            bookingPending=pending || state.status==='unknown';
            renderBookingReceipt(state);
            setSubmitting(pending);
            checkBookingButton.hidden=state.status!=='unknown' || !!state.checking;
            message.textContent='';
            if (!pending && state.status==='success') {
              form.reset();
              updateTimeSlotOptions();
              updateMemberRule();
            }
          });
          checkBookingButton.addEventListener('click',()=>bookingConfirmation?.check());

          form.addEventListener("submit", function(e) {
            e.preventDefault();

            if (isSelectedDateBlocked()) {
              message.textContent = "この日は予約不可です。";
              showCustomAlert("この日は予約不可です。");
              return;
            }

            if (isFormSubmitting || bookingPending) return;

            if (!timeSlot.value) {
              message.textContent = "使用時段を選択してください。";
              showCustomAlert("使用時段を選択してください。");
              return;
            }

            if (!["個人練","講習会"].includes(form.elements["bookingType"].value) && !form.elements["members"].value.trim()) {
              message.textContent = "個人練以外の場合は、入室人の名前を入力してください。";
              showCustomAlert("個人練以外の場合は、入室人の名前を入力してください。");
              return;
            }

            const now = Date.now();
            const date = useDateInput.value;
            const dateError = roomBookingDateError_(bookingType.value,date,now);
            if (dateError || roomSlotHasStarted_(date,timeSlot.value.split('-')[0],now)) {
              const error = dateError || roomStartedSlotError;
              message.textContent = error;
              showCustomAlert(error);
              updateTimeSlotOptions();
              return;
            }

            var slotValue = timeSlot.value;
            var times = slotValue.split("-");

            var data = {
              applicant: form.elements["applicant"].value.trim(),
              line_name: form.elements["line_name"].value.trim(),
              grade: form.elements["grade"].value,
              useDate: form.elements["useDate"].value,
              startTime: times[0],
              endTime: times[1],
              bandId: form.elements["bandId"].value,
              registeredName: "",
              category: bookingType.value === "講習会" ? "講習会" : (bandChoices.find(b=>b.id===bandSelect.value)?.category || form.elements["roomCategory"].value),
              bookingType: bookingType.value,
              members: form.elements["members"].value.trim(),
              note: form.elements["note"].value.trim()
            };

            if (bookingConfirmation) {
              bookingConfirmation.start({...data,requestKey:bookingRequestKey()});
              return;
            }

            const booking=JSON.stringify(data);
            if (lastBooking?.booking!==booking) lastBooking={booking,key:bookingRequestKey()};
            data.requestKey=lastBooking.key;
            message.textContent='';
            renderBookingReceipt({status:'pending'},false);
            setSubmitting(true);

            roomApiClient()
              .withSuccessHandler(function(result) {
                const success=result?.success===true && result.status==='Approved';
                const rejected=result?.success===false;
                renderBookingReceipt({status:success?'success':rejected?'failed':'unknown',
                  message:result?.message || (success?'予約が確定しました。':'予約結果をご確認ください。')},false);
                message.textContent='';
                if (success || rejected) lastBooking=null;
                if (success) form.reset();
                updateTimeSlotOptions();
                updateMemberRule();
                setSubmitting(false);
              })
              .withFailureHandler(function(error) {
                const definite=['ROOM_API_ERROR','ROOM_BOOKING_REJECTED','ROOM_REQUEST_CHANGED',
                  'WRITE_BUSY','WRITE_QUEUE_EXPIRED','MUTATION_REJECTED','ROOM_QUEUE_PAUSED'].includes(error?.code);
                const detail=definite?error.message:
                  '予約結果を確認できませんでした。同じ内容で再送すると、予約済みか確認できます。';
                renderBookingReceipt({status:definite?'failed':'unknown',accepted:bookingAccepted && !definite,message:detail},false);
                message.textContent='';
                setSubmitting(false);
              })
              .request("submitRoomApplication", { data: data }, (phase,queueId)=>{
                renderBookingReceipt({status:'pending',phase,accepted:!!queueId || bookingAccepted},false);
                setSubmitting(true);
                message.textContent='';
              });

          });
var roomPrefill=oamRouteData.prefill;
var bandChoices=[],bandSelect=document.createElement('select');bandSelect.name='bandId';bandSelect.id='bandId';var oldName=form.elements['registeredName'];oldName.replaceWith(bandSelect);bandSelect.appendChild(new Option('読み込み中…',''));members.readOnly=true;
updateMemberRule=function(){var personal=bookingType.value==='個人練',b=bandChoices.find(function(x){return x.id===bandSelect.value;});bandSelect.disabled=personal;bandSelect.required=!personal;members.required=false;members.value=personal?'個人練':b?(b.memberNames.join('、')||'メンバー未登録'):'';};
bookingType.addEventListener('change',updateMemberRule);bandSelect.addEventListener('change',updateMemberRule);
roomApiClient().withSuccessHandler(function(rows){bandChoices=rows;bandSelect.innerHTML='';bandSelect.appendChild(new Option('バンドを選択してください',''));rows.forEach(function(b){bandSelect.appendChild(new Option(b.name,b.id));});updateMemberRule();window.oamRouteReady?.('roomForm');}).withFailureHandler(function(e){message.textContent=e.message;}).request('bandList',{});
updateMemberRule();

var roomLifecycle=typeof roomPrefill!=='undefined' && roomPrefill.lifecycle===true;
var roomCategories=roomLifecycle?["講習会"]:["講習会","合同新歓","単独新歓","セッション大会","春企画","夏企画","秋企画","冬企画","前期定期演奏会","後期定期演奏会","フレッシュマンライブ","プレ前","アフ前","プレ後","アフ後","その他"];
var bandSearch=document.createElement('input'),bandOptions=document.createElement('datalist');
bandSearch.type='text';bandSearch.placeholder='バンド名を入力・選択してください';bandSearch.setAttribute('aria-label','バンド名を入力・選択');bandSearch.setAttribute('list','bandSearchOptions');bandSearch.autocomplete='off';bandOptions.id='bandSearchOptions';bandSelect.parentNode.insertBefore(bandSearch,bandSelect);bandSelect.parentNode.insertBefore(bandOptions,bandSelect);bandSelect.hidden=true;bandSelect.style.display='none';
var bandMemberRule=updateMemberRule;
updateMemberRule=function(){bandMemberRule();var personal=bookingType.value==='個人練';bandSelect.required=false;bandSearch.disabled=personal;bandSearch.required=!personal;bandOptions.innerHTML='';bandChoices.forEach(function(b){bandOptions.appendChild(new Option(b.name,b.name));});var chosen=bandChoices.find(function(b){return b.id===bandSelect.value;});bandSearch.setCustomValidity(!personal&&!chosen?'候補から登録済みのバンド名を選択してください。':'');};
bandSearch.addEventListener('input',function(){var text=bandSearch.value.trim().toLowerCase(),match=bandChoices.find(function(b){return b.name.toLowerCase()===text;});bandSelect.value=match?match.id:'';updateMemberRule();});
updateMemberRule();
var roomSlotVersion=0,roomRequestedSlot=typeof roomPrefill!=='undefined'?roomPrefill.slot:'';
useDateInput.removeEventListener('change',updateTimeSlotOptions);
const roomSlotSnapshots = new Map();
window.oamInvalidateDisplayCache = () => roomSlotSnapshots.clear();
function showRoomSlotChoices(slots, emptyLabel) {
  timeSlot.replaceChildren(new Option(slots.length?'選択してください':emptyLabel,''));
  slots.forEach(slot => timeSlot.appendChild(new Option(slot.replace('-',' - '),slot)));
}

function updateRoomDateBounds(now = Date.now()) {
  useDateInput.min = roomTokyoDate_(now);
  useDateInput.max = roomIsShortBooking_(bookingType.value) ? roomTokyoDate_(now,2) : '';
}

updateTimeSlotOptions = function () {
  const now = Date.now();
  updateRoomDateBounds(now);
  const date = useDateInput.value, type = bookingType.value, version = ++roomSlotVersion;
  const previousSlot = timeSlot.value;
  timeSlot.replaceChildren(new Option(date?'空き枠を確認中…':'先に使用日を選択してください',''));
  timeSlot.disabled = button.disabled = true;
  timeSlotHint.textContent = roomIsShortBooking_(type) ? roomShortBookingHelp : '現在空いている時間枠だけを表示しています。';
  if (!date) return;
  const dateError = roomBookingDateError_(type,date,now);
  if (dateError) {
    showRoomSlotChoices([],dateError);
    timeSlotHint.textContent = dateError;
    return;
  }
  const cacheKey = date + '/' + type;
  const snapshot = roomSlotSnapshots.get(cacheKey);
  if (snapshot && Date.now()-snapshot.at < 15000) {
    showRoomSlotChoices(snapshot.slots.filter(slot=>!roomSlotHasStarted_(date,slot.split('-')[0],now)),'空き枠を再確認しています…');
    timeSlotHint.textContent = '前回の空き枠を表示しています。最新状況を確認中…';
  }
  const started = performance.now();

  roomApiClient().withSuccessHandler(function (result) {
    if (version !== roomSlotVersion) return;
    const slots = result.slots.filter(slot=>!roomSlotHasStarted_(date,slot.split('-')[0],Date.now()));
    scheduleMap[date] = {type:result.dayType,slots};
    if (roomSlotSnapshots.size >= 8) roomSlotSnapshots.delete(roomSlotSnapshots.keys().next().value);
    roomSlotSnapshots.set(cacheKey,{at:Date.now(),slots});
    showRoomSlotChoices(slots,'空き枠はありません');
    const selected = roomRequestedSlot || previousSlot;
    if (slots.includes(selected)) timeSlot.value = selected;
    roomRequestedSlot = '';
    timeSlot.disabled = !slots.length;
    button.disabled = isFormSubmitting || bookingPending || !slots.length;
    timeSlotHint.textContent = roomIsShortBooking_(type) ? roomShortBookingHelp : '現在空いている時間枠だけを表示しています。';
    requestAnimationFrame(() => {
      if (version === roomSlotVersion) console.info('[OAM PERF] roomSlots/ready: '+Math.round(performance.now()-started)+' ms');
    });
  }).withFailureHandler(function (error) {
    if (version !== roomSlotVersion) return;
    roomSlotSnapshots.delete(cacheKey);
    message.textContent = error.message;
    timeSlot.replaceChildren(new Option('空き枠を取得できませんでした',''));
  }).request('getRoomAvailableSlots',{date,bookingType:type});
};
window.oamRefreshAffectedRoom=date=>{
  for (const key of roomSlotSnapshots.keys()) {
    if (key.startsWith(date+'/')) roomSlotSnapshots.delete(key);
  }
  invalidateRoomRead_('getRoomAvailableSlots',payload=>payload.date===date);
  if (useDateInput.value===date) updateTimeSlotOptions();
};
useDateInput.addEventListener('change',updateTimeSlotOptions);
if(typeof roomPrefill!=='undefined'&&/^\d{4}-\d{2}-\d{2}$/.test(roomPrefill.date))useDateInput.value=roomPrefill.date;

var roomCategory=document.createElement('select'),roomCategoryLabel=document.createElement('label');
roomCategory.name='roomCategory';roomCategory.id='roomCategory';
roomCategoryLabel.textContent='分類 *';roomCategoryLabel.htmlFor='roomCategory';
roomCategory.appendChild(new Option('分類を選択してください',''));
var workshopCategory;
roomCategories.forEach(function(category){
 var option=new Option(category,category);
 if(category==='講習会')workshopCategory=option;
 roomCategory.appendChild(option);
});
var bandNameLabel=bandSearch.previousElementSibling;
form.insertBefore(roomCategoryLabel,bandNameLabel);form.insertBefore(roomCategory,bandNameLabel);
var categoryBeforeWorkshop='', workshopCategoryLocked=false;
var allCategoryBands=[],filteredCategoryBands=null,categoryMemberRule=updateMemberRule;
var bookingTypeLabel=bookingType.previousElementSibling;
var useDateLabel=useDateInput.previousElementSibling;
form.insertBefore(bookingTypeLabel,useDateLabel);form.insertBefore(bookingType,useDateLabel);
var membersLabel=members.previousElementSibling,membersHint=members.nextElementSibling;
updateMemberRule=function(){
 var personal=bookingType.value==='個人練',workshop=bookingType.value==='講習会',omit=personal||workshop;
 workshopCategory.hidden=workshopCategory.disabled=!workshop;
 if(workshop){
  if(!workshopCategoryLocked)categoryBeforeWorkshop=roomCategory.value;
  roomCategory.value='講習会';
 }else if(roomCategory.value==='講習会'){
  roomCategory.value=categoryBeforeWorkshop;
 }
 workshopCategoryLocked=workshop;
 if(bandChoices!==filteredCategoryBands){
  allCategoryBands=bandChoices;
  if (roomLifecycle || allCategoryBands.some(b=>b.editionId)) {
   roomCategoryLabel.textContent='参加予定の活動 *';
   var previousCategory=roomCategory.value;
   var labels=new Map(allCategoryBands.map(b=>[b.editionId||(roomLifecycle?'legacy':b.category||'その他'),b.edition||(roomLifecycle?'旧登録・活動未連携':b.category||'その他')]));
   roomCategory.replaceChildren(new Option(labels.size?'活動を選択してください':'現在予約可能な活動はありません',''),workshopCategory);
   labels.forEach((label,id)=>roomCategory.appendChild(new Option(label,id)));
   if (workshop) roomCategory.value='講習会';
   else if (labels.has(previousCategory)) roomCategory.value=previousCategory;
  }
 }
 filteredCategoryBands=allCategoryBands.filter(function(b){return (b.editionId||(roomLifecycle?'legacy':b.category||'その他'))===roomCategory.value;});bandChoices=filteredCategoryBands;categoryMemberRule();
 roomCategory.hidden=personal;roomCategoryLabel.hidden=personal;roomCategory.required=!omit;roomCategory.disabled=omit;
 bandSearch.hidden=omit;if(bandNameLabel)bandNameLabel.hidden=omit;
 members.hidden=omit;membersLabel.hidden=omit;if(membersHint)membersHint.hidden=omit;
 if(omit){
  bandSelect.value='';bandSearch.required=false;bandSearch.disabled=true;bandSearch.setCustomValidity('');
  if(workshop)bandSearch.value='';
  members.value=personal?'個人練':'';
 }
};
roomCategory.addEventListener('change',function(){bandSelect.value='';bandSearch.value='';updateMemberRule();updateTimeSlotOptions();});
form.addEventListener('reset',function(){setTimeout(function(){categoryBeforeWorkshop='';workshopCategoryLocked=false;bandSearch.value='';updateMemberRule();},0);});
updateMemberRule();

bookingType.addEventListener("change",function(){updateMemberRule();updateTimeSlotOptions();});
useDateInput.addEventListener('focus',()=>updateRoomDateBounds());
window.addEventListener('pageshow',()=>updateRoomDateBounds());
updateTimeSlotOptions();

var ownProfile=oamRouteData.room_profile;function fillOwnProfile(){if(!ownProfile)return;var f=document.querySelector('form');if(!f)return;[['applicant',ownProfile.name],['line_name',ownProfile.lineName||'未設定'],['grade',ownProfile.grade]].forEach(function(pair){var el=f.elements[pair[0]];if(!el)return;if(el.tagName==='SELECT'&&!Array.from(el.options).some(function(o){return o.value===pair[1];}))el.add(new Option(pair[1],pair[1]));el.value=pair[1];el.defaultValue=pair[1];if(el.tagName==='SELECT')Array.from(el.options).forEach(function(o){o.defaultSelected=o.value===pair[1];});el.readOnly=true;if(el.tagName==='SELECT')el.disabled=true;});}fillOwnProfile();document.querySelector('form').addEventListener('reset',function(){setTimeout(fillOwnProfile,0);});
        
