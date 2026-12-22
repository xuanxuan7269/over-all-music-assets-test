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

          var reviewKey = document.getElementById("reviewKeyHolder").value;
          function statusLabel(status) { return ({Pending:"承認待ち",Approved:"承認済み",Rejected:"却下",Cancelled:"キャンセル済み"})[status] || status || ""; }
          var currentStatus = "Pending";
          var currentItems = [];
          var isProcessing = false;
          var pendingChanges = {};
          var batchDotInterval = null;
          var editOriginalReservation = null;
          var editDayType = null;
          var editDayLoadedDate = "";
          var editDayRequestVersion = 0;
          var editDayLoading = false;

          // 一括更新中：鎖住 リフレッシュ／短縮日設定／分頁按鈕，並在「承認/一括更新」按鈕上跑點點動畫
          function setBatchProcessing(isBusy) {
            var applyBtn = document.getElementById("applyBtn");
            var otherButtons = document.querySelectorAll(".refresh:not(#applyBtn), .tabs button");

            otherButtons.forEach(function(b) { b.disabled = isBusy; });

            if (!applyBtn) return;

            if (isBusy) {
              applyBtn.disabled = true;
              applyBtn.innerHTML = '一括更新中<span class="club-batch-dots" aria-hidden="true">...</span>';
            } else {
              if (batchDotInterval) {
                clearInterval(batchDotInterval);
                batchDotInterval = null;
              }
              applyBtn.disabled = false;
              applyBtn.textContent = "承認 / 一括更新";
            }
          }

          var reviewLoading=false,reviewVersion=0,reviewLoadRestores=[];
          function finishReviewLoading(){reviewLoading=false;reviewLoadRestores.forEach(function(done){done();});reviewLoadRestores=[];}
          function loadStatus(status) {
            if(reviewLoading||isProcessing)return;
            reviewLoading=true;var version=++reviewVersion;
            document.querySelectorAll('.refresh, .tabs button').forEach(function(b){
              var disabled=b.disabled;
              if(b===document.activeElement&&!b.closest(".tabs")){var done=clubBusy(b);reviewLoadRestores.push(done);}
              else {b.disabled=true;reviewLoadRestores.push(function(){b.disabled=disabled;});}
            });
            currentStatus = status;

            // 安全防禦選取器
            var btn = document.getElementById("btn" + status);
            document.querySelectorAll(".tabs button").forEach(function(b) { b.classList.remove("active"); });
            if (btn) btn.classList.add("active");

            // 切換分頁時，清掉舊的紅字提示，避免殘留
            var batchMessage = document.getElementById("batchMessage");
            if (batchMessage) batchMessage.textContent = "";

            var allMonthFilter = document.getElementById("allMonthFilter");
            if (allMonthFilter) {
              allMonthFilter.style.display = (status === 'All') ? 'block' : 'none';
            }

            var filterInput = document.getElementById("reviewMonthFilter");
            var monthFilter = filterInput ? filterInput.value : "";

            var list = document.getElementById("list");
            if (list) {
              list.innerHTML = '<div class="loading-row"><div class="spinner"></div> 読み込み中...</div>';
            }

            closeEditBox();

            roomApiClient()
              .withSuccessHandler(function(items) {
                if(version!==reviewVersion)return;
                try{currentItems=items||[];renderList();}finally{finishReviewLoading();}
              })
              .withFailureHandler(function(e) {
                if(version!==reviewVersion)return;
                finishReviewLoading();
                var listEl = document.getElementById("list");
                if (listEl) {
                  listEl.innerHTML = "<div class='card'>エラーが発生しました：" + escapeHtmlClient(e.message) + "</div>";
                }
              })
              .request("getRoomRequestsByStatus", { reviewKey: reviewKey, status: status, monthFilter: monthFilter });
          }

          function escapeHtmlClient(text) {
            return String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          }

          function renderList() {
            var list = document.getElementById("list");
            if (!list) return;

            var searchInput = document.getElementById("searchInput");
            var keyword = searchInput ? searchInput.value.trim().toLowerCase() : "";

            var itemsToShow = currentItems || [];

            if (keyword) {
              itemsToShow = itemsToShow.filter(function(item) {
                var applicant = (item.applicant || "").toLowerCase();
                var registeredName = (item.registeredName || "").toLowerCase();
                var members = (item.members || "").toLowerCase();
                var lineName = (item.lineName || "").toLowerCase();

                return applicant.indexOf(keyword) !== -1 ||
                      registeredName.indexOf(keyword) !== -1 ||
                      members.indexOf(keyword) !== -1 ||
                      lineName.indexOf(keyword) !== -1;
              });
            }

            list.innerHTML = "";
            if (!itemsToShow || itemsToShow.length === 0) {
              list.innerHTML = "<div class='card'>データがありません。</div>";
              return;
            }

            itemsToShow.forEach(function(item, index) {
              var card = document.createElement("div");
              card.className = "card";
              card.setAttribute("data-request-id", item.requestId || "");

              var innerHtml =
                '<div class="card-head">' +
                  '<div class="title">' + escapeHtmlClient(item.applicant) + ' - ' + escapeHtmlClient(item.bookingType) + '</div>' +
                  '<div class="submitted-time">' + escapeHtmlClient(item.submittedAt || "") + '</div>' +
                '</div>' +
                '<div class="summary-line">使用日：' + escapeHtmlClient(item.useDate || "") + '</div>' +
                '<div class="summary-line">時間：' + escapeHtmlClient(item.startTime || "") + ' ～ ' + escapeHtmlClient(item.endTime || "") + '</div>' +
                '<div class="summary-line">状態：<b class="status-text">' + escapeHtmlClient(statusLabel(item.status)) + '</b></div>' +

                '<div id="detail-' + index + '" class="detail-area">' +
                  '<div class="line">申請ID：' + escapeHtmlClient(item.requestId || "") + '</div>' +
                  '<div class="line">LINE名前：' + escapeHtmlClient(item.lineName || "") + '</div>' +
                  '<div class="line">学年：' + escapeHtmlClient(item.grade || "") + '</div>' +
                  '<div class="line">登録名：' + escapeHtmlClient(item.registeredName || "") + '</div>' +
                  '<div class="line">予約種類：' + escapeHtmlClient(item.bookingType || "") + '</div>' +
                  '<div class="line">利用者：' + escapeHtmlClient(formatMembersForDisplay(item.members)) + '</div>' +
                  '<div class="line">備考：' + escapeHtmlClient(item.note || "なし") + '</div>' +
                '</div>';

              var buttonsDiv = document.createElement("div");
              buttonsDiv.className = "buttons btn-row";

              var btnDetail = document.createElement("button");
              btnDetail.className = "detail";
              btnDetail.textContent = "詳細";
              btnDetail.onclick = function() {
                var area = document.getElementById("detail-" + index);
                if (area) {
                  if (area.classList.contains("open")) {
                    area.classList.remove("open");
                    btnDetail.textContent = "詳細";
                  } else {
                    area.classList.add("open");
                    btnDetail.textContent = "閉じる";
                  }
                }
              };
              buttonsDiv.appendChild(btnDetail);

              var btnEdit = document.createElement("button");
              btnEdit.className = "edit";
              btnEdit.textContent = "編集";
              btnEdit.onclick = function() { showEditFormFromItem(item.requestId); };
              buttonsDiv.appendChild(btnEdit);

              if (item.status === "Pending") {
                var btnApprove = document.createElement("button");
                btnApprove.className = "approve btn primary";
                btnApprove.textContent = "承認";
                btnApprove.onclick = function() { updateStatus(item.appRow, "Approved", item.requestId); };

                var btnReject = document.createElement("button");
                btnReject.className = "reject btn danger";
                btnReject.textContent = "却下";
                btnReject.onclick = function() { updateStatus(item.appRow, "Rejected", item.requestId); };
                buttonsDiv.appendChild(btnReject);
                buttonsDiv.appendChild(btnApprove);
              }


              card.innerHTML = innerHtml;
              card.appendChild(buttonsDiv);
              list.appendChild(card);
            });
          }

          function updateEditTimeSlotOptions(selectedSlot) {
            var editTimeSlot = document.getElementById("editTimeSlot");
            var dateText = document.getElementById("editUseDate").value;
            var dayMessage = document.getElementById("editDayMessage");
            var submitButton = document.getElementById("editSubmitButton");
            var requestVersion = ++editDayRequestVersion;
            if (!editTimeSlot) return;

            editDayType = null;
            editDayLoadedDate = "";
            editDayLoading = !!dateText;
            editTimeSlot.disabled = true;
            submitButton.disabled = true;
            dayMessage.textContent = "";
            editTimeSlot.innerHTML = dateText
              ? '<option value="">予約可否を確認しています...</option>'
              : '<option value="">先に使用日を選択してください</option>';
            if (!dateText) return;

            roomApiClient()
              .withSuccessHandler(function(schedule) {
                if (requestVersion !== editDayRequestVersion || document.getElementById("editUseDate").value !== dateText) return;
                var dayType = schedule.dayType;
                editDayLoading = false;
                editDayType = dayType;
                editDayLoadedDate = dateText;
                if (["weekday", "saturday", "sunday", "short", "shortened", "blocked", "custom"].indexOf(dayType) === -1) {
                  editDayType = null;
                  dayMessage.textContent = "予約可否を確認できませんでした。編集画面を開き直してください。";
                  return;
                }

                if (dayType === "blocked") {
                  editTimeSlot.innerHTML = "";
                  var original = editOriginalReservation;
                  var option = document.createElement("option");
                  if (original && original.useDate === dateText) {
                    option.value = original.timeSlot;
                    option.textContent = original.timeSlot + "（既存の予約・予約不可日）";
                    editTimeSlot.appendChild(option);
                    editTimeSlot.value = original.timeSlot;
                    submitButton.disabled = false;
                    dayMessage.textContent = "この日は予約不可です。既存の予約の文字情報、承認、却下・キャンセルは変更できます。時間の変更と予約の再開はできません。";
                  } else {
                    option.value = "";
                    option.textContent = "予約不可";
                    editTimeSlot.appendChild(option);
                    dayMessage.textContent = "この日は予約不可です。この日に予約を移動することはできません。";
                  }
                  return;
                }

                editTimeSlot.innerHTML = '<option value="">選択してください</option>';
                var allowedSlots = (schedule.allowedSlots || []).slice();
                if (editOriginalReservation && editOriginalReservation.useDate === dateText && allowedSlots.indexOf(editOriginalReservation.timeSlot) === -1) allowedSlots.push(editOriginalReservation.timeSlot);
                sortRoomSlots_(allowedSlots).forEach(function(slot) {
                  var option = document.createElement("option");
                  option.value = slot;
                  option.textContent = slot.replace("-", " - ");
                  editTimeSlot.appendChild(option);
                });
                if (selectedSlot) editTimeSlot.value = selectedSlot;
                editTimeSlot.disabled = false;
                submitButton.disabled = false;
              })
              .withFailureHandler(function(err) {
                if (requestVersion !== editDayRequestVersion || document.getElementById("editUseDate").value !== dateText) return;
                editDayLoading = false;
                editTimeSlot.innerHTML = '<option value="">予約可否を確認できませんでした</option>';
                dayMessage.textContent = "エラー：" + (err && err.message ? err.message : "編集画面を開き直してください。");
              })
              .request("getRoomDaySchedule", { reviewKey: reviewKey, dateStr: dateText });
          }

          document.addEventListener("change", function(e) {
            if (e.target && e.target.id === "editUseDate") { updateEditTimeSlotOptions(""); }
          });

          function showEditFormFromItem(requestId) {
            var item = currentItems.find(function(i) { return String(i.requestId) === String(requestId); });
            if (!item) return;

            var editBox = document.getElementById("editBox");
            if (!editBox) return;

            editBox.style.display = "block";

            // 安全防護網設置
            var safeSetText = function(id, text) { var el = document.getElementById(id); if (el) el.textContent = text; };
            var safeSetValue = function(id, val) { var el = document.getElementById(id); if (el) el.value = val; };

            safeSetText("editRequestIdText", "申請ID：" + (item.requestId || ""));
            safeSetText("editStatusText", "状態：" + statusLabel(item.status));
            safeSetValue("editAppRow", item.appRow || "");
            safeSetValue("editApplicant", item.applicant || "");
            safeSetValue("editLineName", item.lineName || "");
            safeSetValue("editGrade", item.grade || "1");

            var d = item.useDateInput || item.useDate;
            safeSetValue("editUseDate", d ? d.replace(/\//g, "-") : "");

            var timeVal = (item.startTimeInput || item.startTime) + "-" + (item.endTimeInput || item.endTime);
            editOriginalReservation = {
              useDate: document.getElementById("editUseDate").value,
              timeSlot: timeVal,
              status: item.status || "Pending"
            };
            updateEditTimeSlotOptions(timeVal);

            safeSetValue("editRegisteredName", item.registeredName || "");
            safeSetValue("editBookingType", item.bookingType || "個人練");
            safeSetValue("editMembers", item.members || "");
            safeSetValue("editStatus", item.status || "Pending");
            safeSetValue("editNote", item.note || "");
            safeSetText("editMessage", "");

            editBox.scrollIntoView({ behavior: 'smooth' });
          }

          // 安全優化：加入防護網，絕對不會因為找不到元件而崩潰
          function closeEditBox() {
            editDayRequestVersion++;
            editDayLoading = false;
            editDayType = null;
            editDayLoadedDate = "";
            editOriginalReservation = null;
            var editBox = document.getElementById("editBox");
            if (editBox) editBox.style.display = "none";

            var editMessage = document.getElementById("editMessage");
            if (editMessage) editMessage.textContent = "";
          }

          function submitEdit() {
            if (isProcessing) return;
            if (editDayLoading || !editDayType || editDayLoadedDate !== document.getElementById("editUseDate").value) {
              showCustomAlert("使用日の予約可否を確認してから更新してください。");
              return;
            }
            if (editDayType === "blocked") {
              var original = editOriginalReservation;
              var nextStatus = document.getElementById("editStatus").value;
              var activeStatus = nextStatus === "Pending" || nextStatus === "Approved";
              var originalActive = original && (original.status === "Pending" || original.status === "Approved");
              if (!original || document.getElementById("editUseDate").value !== original.useDate ||
                  document.getElementById("editTimeSlot").value !== original.timeSlot || (activeStatus && !originalActive)) {
                showCustomAlert("この日は予約不可です。予約の移動、時間の変更、却下・キャンセル済み予約の再開はできません。");
                return;
              }
            }

            var appRowEl = document.getElementById("editAppRow");
            if (!appRowEl || !appRowEl.value) return;
            var appRow = appRowEl.value;

            var timeSlotEl = document.getElementById("editTimeSlot");
            var timeVal = timeSlotEl ? timeSlotEl.value : "";
            if (!timeVal) {
              showCustomAlert("使用時間帯を選択してください。");
              return;
            }

            var times = timeVal.split("-");
            var getValueSafe = function(id) { var el = document.getElementById(id); return el ? el.value.trim() : ""; };

            var data = {
              appRow: Number(appRow),
              applicant: getValueSafe("editApplicant"),
              line_name: getValueSafe("editLineName"),
              grade: document.getElementById("editGrade") ? document.getElementById("editGrade").value : "1",
              useDate: getValueSafe("editUseDate"),
              startTime: times[0] || "",
              endTime: times[1] || "",
              registeredName: getValueSafe("editRegisteredName"),
              bookingType: document.getElementById("editBookingType") ? document.getElementById("editBookingType").value : "個人練",
              members: getValueSafe("editMembers"),
              status: document.getElementById("editStatus") ? document.getElementById("editStatus").value : "Pending",
              note: getValueSafe("editNote")
            };

            isProcessing = true;
            var editMessage = document.getElementById("editMessage");
            if (editMessage) editMessage.textContent = "処理を受け付けています...";

            var btns = document.querySelectorAll("#editBox button");
            btns.forEach(function(b) { b.disabled = true; });

            var requestIdTextEl = document.getElementById("editRequestIdText");
            var requestIdText = requestIdTextEl ? requestIdTextEl.textContent : "";
            var requestId = requestIdText.replace("申請ID：", "").trim();

            pendingChanges[requestId] = {
              action: "EDIT",
              requestId: requestId,
              appRow: Number(appRow),
              data: data
            };

            var card = document.querySelector('[data-request-id="' + requestId + '"]');
            if (card) {
              card.classList.remove("pending-approve", "pending-reject", "pending-edit");
              card.classList.add("pending-edit");

              var statusText = card.querySelector(".status-text");
              if (statusText) statusText.textContent = statusLabel(data.status) + "（編集未更新）";
            }

            isProcessing = false;
            btns.forEach(function(b) { b.disabled = false; });
            closeEditBox();

            var batchMessage = document.getElementById("batchMessage");
            if (batchMessage) {
              batchMessage.textContent = "未更新の編集があります。一括更新を押してください。";
            }
          }

          function updateStatus(appRow, status, requestId) {
            var card = document.querySelector('[data-request-id="' + requestId + '"]');
            if (!card) return;

            card.classList.remove("pending-approve", "pending-reject", "pending-edit");

            if (status === "Approved") {
              card.classList.add("pending-approve");
            } else if (status === "Rejected") {
              card.classList.add("pending-reject");
            } else if (status === "Pending") {
              card.classList.add("pending-edit");
            }

            var statusText = card.querySelector(".status-text");
            if (statusText) statusText.textContent = statusLabel(status) + "（未更新）";

            pendingChanges[requestId] = {
              action: "STATUS",
              requestId: requestId,
              appRow: Number(appRow),
              status: status
            };

            var batchMessage = document.getElementById("batchMessage");
            if (batchMessage) {
              batchMessage.textContent = "未更新の変更があります。承認/一括更新を押してください。";
            }
          }

          function applyPendingChanges() {
            if(reviewLoading)return;
            var changes = Object.keys(pendingChanges).map(function(key) { return pendingChanges[key]; });
            var batchMessage = document.getElementById("batchMessage");

            if (changes.length === 0) {
              showCustomAlert("更新する変更はありません。");

              if (batchMessage) batchMessage.textContent = "";
              return;
            }

            if (isProcessing) return;
            isProcessing = true;
            setBatchProcessing(true);
            if (batchMessage) batchMessage.textContent = "";

            roomApiClient()
              .withSuccessHandler(function(res) {
                isProcessing = false;
                setBatchProcessing(false);
                pendingChanges = {};
                showCustomAlert(res.message || "一括更新しました。");
                if (batchMessage) batchMessage.textContent = "";

                loadStatus(currentStatus);
              })
              .withFailureHandler(function(err) {
                isProcessing = false;
                setBatchProcessing(false);
                if (batchMessage) batchMessage.textContent = "エラー：" + err.message;
                showCustomAlert("エラー：" + err.message);
              })
              .request("applyReviewBatchDirect", { reviewKey: reviewKey, changes: changes });

          }

          function returnToDeputy(button) {
            if (isProcessing) { showCustomAlert('更新処理が完了するまでお待ちください。'); return; }
            var edit = document.getElementById('editBox');
            if ((Object.keys(pendingChanges).length || (edit && edit.style.display === 'block')) &&
                !window.confirm('未保存の変更があります。変更を破棄して副部長管理へ戻りますか？')) return;
            button.disabled = true;
            button.innerHTML = '<span class="spinner inline-spinner"></span> 読み込み中...';
            (window.oamGo || (url => window.top.location.assign(url)))(oamRouteData.admin_url);
          }

          function openScheduleSettingsPage(button) {
            if (isProcessing) return;
            button.disabled = true;
            button.innerHTML = '<span class="spinner inline-spinner"></span> 読み込み中...';
            (window.oamGo || (url => window.top.location.assign(url)))(oamRouteData.settings_url);
          }

          function showCustomAlert(message, title) {
            document.getElementById("customAlertTitle").textContent = title || "お知らせ";
            document.getElementById("customAlertMessage").textContent = message;
            document.getElementById("customAlertOverlay").classList.add("show");
          }

          function closeCustomAlert() {
            document.getElementById("customAlertOverlay").classList.remove("show");
          }

          function formatMembersForDisplay(text) {
            return String(text || "").split(/\r\n|\r|\n/)
              .map(function(name) { return name.trim(); }).filter(Boolean).join("、");
          }

          window.onload = function() { loadStatus("Approved"); };
        