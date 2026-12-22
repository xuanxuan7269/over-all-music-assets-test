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

          const calendarLayout = window.matchMedia("(max-width: 600px)");
          const weekDayNames = ["日", "月", "火", "水", "木", "金", "土"];
          let currentYear, currentMonth, lastCalendarResult;
          let currentDays = [];
          const visualCalendar = document.documentElement?.hasAttribute?.('data-oam-visual');
          let selectedCalendarDate = '';
          const showCompactCalendar = () => !visualCalendar && calendarLayout.matches;

          function selectTokyoMonth() {
            const [year, month] = roomTokyoDate_(Date.now()).split("-").map(Number);
            currentYear = year;
            currentMonth = month - 1;
          }

          function setNavDisabled(disabled) {
            document.getElementById("prevBtn").disabled = disabled;
            document.getElementById("thisBtn").disabled = disabled;
            document.getElementById("nextBtn").disabled = disabled;
          }

          function showLoading() {
            document.body.classList.toggle("calendar-compact", showCompactCalendar());
            var loadingHtml =
              '<div class="loading-card">' +
                '<div class="spinner"></div>' +
                '<div>読み込み中...</div>' +
              '</div>';

            var calendar = document.getElementById("calendar");
            calendar.className = "calendar";
            calendar.innerHTML = loadingHtml;

            var weekList = document.getElementById("weekList");
            if (weekList) {
              weekList.innerHTML = loadingHtml;
            }
          }

          function showError(message) {
            var errorHtml = '<div class="error-card">読み取り失敗：' + escapeHtml(message || "") + '</div>';

            var calendar = document.getElementById("calendar");
            calendar.className = "calendar";
            calendar.innerHTML = errorHtml;

            var weekList = document.getElementById("weekList");
            if (weekList) {
              weekList.innerHTML = errorHtml;
            }
          }

          var calendarLoading=false,calendarRequestVersion=0,calendarRestore=null;
          function finishCalendarLoading(){calendarLoading=false;setNavDisabled(false);if(calendarRestore){calendarRestore();calendarRestore=null;}}
          function loadCalendar(refresh=false) {
            if(calendarLoading && !refresh)return;
            calendarLoading=true;var version=++calendarRequestVersion;
            if (!refresh || !lastCalendarResult) {
              lastCalendarResult=undefined;
              currentDays=[];
              showLoading();
            }
            document.getElementById("detailBox").style.display = "none";
            var clicked=document.activeElement;
            if(clicked&&['prevBtn','thisBtn','nextBtn'].indexOf(clicked.id)>=0)calendarRestore=clubBusy(clicked);
            setNavDisabled(true);
            document.getElementById("monthTitle").textContent =
              currentYear + "年 " + (currentMonth + 1) + "月";

            roomApiClient()
              .withSuccessHandler(function(result) {
                if(version!==calendarRequestVersion)return;
                try{renderCalendar(result);window.oamRouteReady?.('calendar');}catch(e){showError(e.message);}finally{finishCalendarLoading();}
              })
              .withFailureHandler(function(err) {
                // 這裡也記得替換成呼叫 showError
                if(version!==calendarRequestVersion)return;
                showError(err.message);finishCalendarLoading();
              })
              .request("getMemberCalendarMonth", { year: currentYear, month: currentMonth });
          }

          window.oamApplyCalendarSnapshot=result=>{
            if (calendarLoading || result.year!==currentYear || result.monthIndex!==currentMonth) return;
            renderCalendar(result);
          };
          window.oamRefreshAffectedRoom=date=>{
            if (lastCalendarResult && !currentDays.some(day=>day.dateStr===date)) return;
            invalidateRoomRead_('getMemberCalendarMonth',payload=>payload.year===currentYear && payload.month===currentMonth);
            loadCalendar(true);
          };

          function prevMonth() {
            if(calendarLoading)return;
            currentMonth--;

            if (currentMonth < 0) {
              currentMonth = 11;
              currentYear--;
            }

            loadCalendar();
          }

          function nextMonth() {
            if(calendarLoading)return;
            currentMonth++;

            if (currentMonth > 11) {
              currentMonth = 0;
              currentYear++;
            }

            loadCalendar();
          }

          function goToday() {
            if(calendarLoading)return;
            selectTokyoMonth();
            loadCalendar();
          }


          function renderCalendar(result) {
            if (!result || !Array.isArray(result.days)) throw Error("予約表のデータを読み取れませんでした。");
            lastCalendarResult = result;
            currentDays = result.days;

            document.getElementById("monthTitle").textContent =
              result.monthLabel || (currentYear + "年 " + (currentMonth + 1) + "月");

            const compact = showCompactCalendar();
            const calendar = document.getElementById("calendar");
            const weekList = document.getElementById("weekList");
            calendar.innerHTML = "";
            weekList.innerHTML = "";

            // The active view and its visibility must change together when a new
            // iframe is laid out. CSS should never show the unpopulated view.
            document.body.classList.toggle("calendar-compact", compact);
            if (!currentDays.length) {
              const activeView = compact ? weekList : calendar;
              activeView.innerHTML = '<div class="loading-card"><div>表示できる予約表がありません。</div></div>';
              return;
            }

            if (visualCalendar) {
              renderVisualMonth(calendar);
              return;
            }
            if (compact) {
              renderWeekList(weekList);
              return;
            }
            var fragment = document.createDocumentFragment();
            currentDays.forEach(function(day, index) {
              var div = document.createElement("div");
              var dayClass = "day";

              if (!day.isCurrentMonth) dayClass += " other-month";
              if (day.isToday) dayClass += " today";

              if (day.dayType === "blocked") dayClass += " color-blocked";
              else if (day.dayType === "custom") dayClass += " color-custom";
              else if (day.dayType === "shortened") dayClass += " color-shortened";
              else if (day.dayType === "saturday") dayClass += " color-saturday";
              else if (day.dayType === "sunday") dayClass += " color-sunday";
              else dayClass += " color-weekday";

              div.className = dayClass;

              var slotStatus = getSlotStatus(day);

              var innerHtml =
                '<div class="day-number">' + escapeHtml(day.dayNumber) + '</div>' +
                '<div class="slot-status ' + slotStatus.className + '" title="' + slotStatus.label + '">' +
                  escapeHtml(slotStatus.mark) +
                '</div>';

              var reservedItems=(day.items||[]).filter(function(item){return !item.free;});if (reservedItems.length) {
                var maxShow = 2;

                reservedItems.slice(0, maxShow).forEach(function(item) {
                  innerHtml +=
                    '<div class="event-pill">' +
                      escapeHtml(item.registeredName || "未登録") +
                    '</div>';
                });

                if (reservedItems.length > maxShow) {
                  innerHtml += '<div class="more">+' + (reservedItems.length - maxShow) + '件</div>';
                }
              }

              div.innerHTML = innerHtml;
              div.onclick = function() {
                showDayDetail(index);
              };

              fragment.appendChild(div);
            });
            calendar.appendChild(fragment);
          }

          function renderVisualMonth(calendar) {
            const visibleDays = currentDays.map((day,index)=>({day,index})).filter(({day})=>day.isCurrentMonth);
            if (!visibleDays.length) return;
            const fragment = document.createDocumentFragment();
            // The classic grid starts Sunday. The App grid groups dates from Monday.
            const start = (new Date(visibleDays[0].day.dateStr+'T12:00:00Z').getUTCDay()+6) % 7;
            for (let i=0;i<start;i++) fragment.appendChild(document.createElement('span'));
            const active = visibleDays.find(({day})=>day.dateStr===selectedCalendarDate) ||
              visibleDays.find(({day})=>day.isToday) || visibleDays[0];
            selectedCalendarDate = active.day.dateStr;
            for (const {day,index} of visibleDays) {
              const button=document.createElement('button');
              const status=getSlotStatus(day);
              button.type='button';
              button.className='visual-calendar-date '+status.className;
              button.textContent=day.dayNumber;
              if (['○','△','×'].includes(status.mark)) {
                const mark=document.createElement('span');
                mark.className='visual-slot-mark';
                mark.setAttribute('aria-hidden','true');
                mark.textContent=status.mark;
                button.appendChild(mark);
              }
              button.setAttribute('aria-label',day.dateStr+' '+status.label);
              button.setAttribute('aria-pressed',String(day.dateStr===selectedCalendarDate));
              button.setAttribute('aria-controls','detailBox');
              if (day.isToday) button.setAttribute('aria-current','date');
              button.addEventListener('click',()=>{
                calendar.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
                button.setAttribute('aria-pressed','true');
                selectedCalendarDate=day.dateStr;
                showDayDetail(index,false);
              });
              fragment.appendChild(button);
            }
            calendar.appendChild(fragment);
            showDayDetail(active.index,false);
          }

          function showDayDetail(index,scroll = true) {
            var day = currentDays[index];
            var box = document.getElementById("detailBox");
            var title = document.getElementById("detailTitle");
            var content = document.getElementById("detailContent");

            if (!day) return;

            // ✨ 【修正部分】自動計算日期與星期，防止出現 undefined
            var weekDays = ["日", "月", "火", "水", "木", "金", "土"];
            if (day.dateLabel && day.weekday) {
              title.textContent = day.dateLabel + "（" + day.weekday + "）";
            } else {
              // 如果後端沒給標題，就用目前的常數動態計算
              var dateObj = new Date(day.dateStr + "T00:00:00");
              title.textContent = (dateObj.getMonth() + 1) + "月" + dateObj.getDate() + "日（" + weekDays[dateObj.getDay()] + "）";
            }

            if (visualCalendar) title.textContent += 'の予約状況';
            const now = Date.now();
            if (!day.items || !day.items.length) {
              content.innerHTML = '<div class="empty-detail">この日の予約はありません。</div>';
            } else {
              var html = "";

              day.items.forEach(function(item) {
                if(item.free){
                  if (roomSlotHasStarted_(day.dateStr,item.startTime,now)) return;
                  const slotLabel = roomBookingDateError_('個人練',day.dateStr,now)
                    ? '空き枠 → バンド練などの予約' : '空き枠 → 予約する';
                  const visualLabel=visualCalendar?'予約可能':slotLabel;
                  const bookingUrl=oamRouteData.app_url+'?type=room&date='+encodeURIComponent(day.dateStr)+
                    '&slot='+encodeURIComponent(item.startTime+'-'+item.endTime);
                  html+='<a target="_top" href="'+escapeHtml(bookingUrl)+'" class="free-slot summary-row">'+
                    '<span class="time">'+escapeHtml(item.startTime+' - '+item.endTime)+'</span>'+
                    '<span class="name">'+visualLabel+'</span></a>';
                  return;
                }
                var timeText = escapeHtml((item.startTime || "") + " - " + (item.endTime || ""));
                var nameText = escapeHtml(item.registeredName || "未登録");

                html +=
                  '<details class="reserved-slot">' +
                    '<summary>' +
                      '<span class="summary-row">' +
                        '<span class="time">' + timeText + '</span>' +
                        '<span class="name">' + nameText + '</span>' +
                        (visualCalendar?'<span class="visual-reserved-label">予約済み</span>':'') +
                      '</span>' +
                    '</summary>' +
                    '<div class="line"><span class="label">予約種類：</span>' + escapeHtml(item.bookingType) + '</div>' +
                  '</details>';
              });

              content.innerHTML = html || '<div class="empty-detail">予約できる空き枠はありません。</div>';
            }

            if (day.dayType === "custom") {
              const upcoming = day.allowedSlots.filter(slot=>!roomSlotHasStarted_(day.dateStr,slot.split('-')[0],now));
              if (upcoming.length) {
                content.innerHTML = '<div class="blocked-day-notice">設定時間帯：' + escapeHtml(upcoming.join(" / ")) + '</div>' + content.innerHTML;
              }
            }
            if (day.dayType === "blocked") {
              content.innerHTML = '<div class="blocked-day-notice">この日は予約不可です。</div>' + content.innerHTML;
            }

            box.style.display = "block";
            if (scroll) box.scrollIntoView({ behavior: "smooth" });
          }

          function syncCalendarLayout() {
            if (lastCalendarResult && !calendarLoading &&
                showCompactCalendar() !== document.body.classList.contains("calendar-compact")) {
              renderCalendar(lastCalendarResult);
            }
          }

          function getGridStartDate() {
            // 月曆網格一定是從「當月1號所在那週的週日」開始排列
            var firstOfMonth = new Date(currentYear, currentMonth, 1);
            var start = new Date(firstOfMonth);
            start.setDate(start.getDate() - firstOfMonth.getDay());
            return start;
          }

          function getBaseSlotsForDay(day) {
            if(Array.isArray(day.allowedSlots))return day.allowedSlots;
            var dayType = day.dayType || "";
            if (dayType === "blocked") return [];
            if (dayType === "custom") return Array.isArray(day.allowedSlots) ? day.allowedSlots : [];
            if (dayType === "shortened") dayType = "sunday";

            if (dayType === "sunday") return ["13:00-15:00", "15:00-17:00"];
            if (dayType === "saturday") return ["13:00-16:00", "16:00-19:00"];
            return ["17:00-19:00", "19:00-21:00"];
          }

          function getSlotStatus(day) {
            var baseSlots = getBaseSlotsForDay(day);
            if (!baseSlots.length) {
              return { mark: "予約不可", className: "slot-blocked", label: "予約不可" };
            }
            const now = Date.now();
            baseSlots = baseSlots.filter(slot=>!roomSlotHasStarted_(day.dateStr,slot.split('-')[0],now));
            if (!baseSlots.length) {
              return { mark: "受付終了", className: "slot-blocked", label: "すべての時間枠が開始済み" };
            }
            var booked = {};
            baseSlots.forEach(function(slot) { booked[slot] = false; });

            (day.items || []).filter(function(item){return !item.free;}).forEach(function(item) {
              var start = String(item.startTime || "").slice(0, 5);
              var end = String(item.endTime || "").slice(0, 5);
              var range = start + "-" + end;

              baseSlots.forEach(function(slot) {
                var parts = slot.split("-");
                if (start < parts[1] && end > parts[0]) booked[slot] = true;
                if (range === slot) booked[slot] = true;
              });
            });

            var bookedCount = baseSlots.filter(function(s) { return booked[s]; }).length;

            if (bookedCount === 0) return { mark: "○", className: "slot-open", label: "全空" };
            if (bookedCount >= baseSlots.length) return { mark: "×", className: "slot-full", label: "全満" };
            return { mark: "△", className: "slot-half", label: "一部予約済み" };
          }

          // 手機版：直向列表方式，一次顯示「整個月」的資料，靠捲動瀏覽（不再限制單一週）
          function renderWeekList(container) {
            var gridStart = getGridStartDate();
            var fragment = document.createDocumentFragment();

            currentDays.forEach(function(day, index) {
              // 只顯示當月份的日期，避免把上個月/下個月的補齊格子也列出來
              if (!day.isCurrentMonth) return;

              var cellDate = new Date(gridStart);
              cellDate.setDate(cellDate.getDate() + index);

              var row = document.createElement("div");
              var rowClass = "week-day-row" + (day.isToday ? " today" : "");

              if (day.dayType === "blocked") rowClass += " color-blocked";
              else if (day.dayType === "custom") rowClass += " color-custom";
              else if (day.dayType === "shortened") rowClass += " color-shortened";
              else if (day.dayType === "saturday") rowClass += " color-saturday";
              else if (day.dayType === "sunday") rowClass += " color-sunday";

              row.className = rowClass;

              var slotStatus = getSlotStatus(day);

              var eventsHtml = "";
              var reservedItems=(day.items||[]).filter(function(item){return !item.free;});if (reservedItems.length) {
                var maxShow = 3;
                reservedItems.slice(0, maxShow).forEach(function(item) {
                  eventsHtml += '<span class="event-pill">' +
                    escapeHtml(item.registeredName || "未登録") +
                  '</span>';
                });
                if (reservedItems.length > maxShow) {
                  eventsHtml += '<div class="more">+' + (reservedItems.length - maxShow) + '件</div>';
                }
              } else {
                eventsHtml = '<span class="week-day-empty">予約なし</span>';
              }

              row.innerHTML =
                '<div class="week-day-date">' +
                  '<div class="week-day-weekday">' + weekDayNames[cellDate.getDay()] + '</div>' +
                  '<div class="week-day-number">' + day.dayNumber + '</div>' +
                '</div>' +
                '<div class="week-day-events">' + eventsHtml + '</div>' +
                '<div class="week-slot-status ' + slotStatus.className + '" title="' + slotStatus.label + '">' +
                  escapeHtml(slotStatus.mark) +
                '</div>';

              row.onclick = function() {
                showDayDetail(index);
              };

              fragment.appendChild(row);
            });
            container.appendChild(fragment);
          }

          function escapeHtml(text) {
            return String(text || "")
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")
              .replace(/"/g, "&quot;")
              .replace(/'/g, "&#039;");
          }

          // The script is at the end of the iframe body. Its nodes and the
          // router's first-read response are ready without waiting for load.
          if (calendarLayout.addEventListener) calendarLayout.addEventListener("change", syncCalendarLayout);
          else calendarLayout.addListener(syncCalendarLayout);
          window.addEventListener("resize", syncCalendarLayout);
          selectTokyoMonth();
          loadCalendar();
