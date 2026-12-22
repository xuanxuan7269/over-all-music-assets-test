const oamRouteData = JSON.parse(document.getElementById("oam-route-data").textContent);
const launch = oamRouteData.initial;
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

// Keep only the submission and receipt IDs. No form answers survive a reload.
function createRoomBookingConfirmation(manager,host,send,onConfirmed) {
  const task='room:booking';
  let scope='', receipt=null, onlineAt=0;
  const actor=owner=>JSON.parse(owner)[0];
  const prefix=owner=>'oam.room-booking.pending.v1:'+actor(owner)+':';

  function save(owner,value,remove=false) {
    try {
      const key=prefix(owner)+value.requestKey;
      if (remove) host.localStorage.removeItem(key);
      else host.localStorage.setItem(key,JSON.stringify(value));
    } catch (_) { /* Continue in memory when storage is unavailable. */ }
  }

  function resume(replaceSuccess=false) {
    if (!scope || receipt) return;
    try {
      const storage=host.localStorage;
      for (let i=0;i<storage.length;i++) {
        const key=storage.key(i);
        if (!key?.startsWith(prefix(scope))) continue;
        const value=JSON.parse(storage.getItem(key));
        if (typeof value?.requestKey!=='string' || key!==prefix(scope)+value.requestKey) continue;
        receipt=value;
        manager.submit(scope,operation(scope,value),true,replaceSuccess);
        return;
      }
    } catch (_) { /* Storage is optional. */ }
  }

  function operation(owner,pending,data) {
    let acknowledgement, checkedAt=0;
    const phase=(name,id)=>{
      if (scope!==owner || receipt!==pending) return;
      if (id) {
        pending.queueId=id;
        save(owner,pending);
      }
      manager.setPhase(owner,task,name);
    };
    const canCheck=()=>scope===owner && receipt===pending &&
      manager.state(owner,task)?.checking && host.navigator?.onLine!==false;
    const assertResult=result=>{
      if (result && !result.queued && !result.success) {
        throw Object.assign(Error(result.message),{code:'ROOM_BOOKING_REJECTED'});
      }
      return result;
    };
    return {
      entityKey:task,idempotencyKey:task,priority:2,checkTimeoutMs:90000,
      execute:async()=>{
        save(owner,pending);
        acknowledgement=await send('submitRoomApplication',{data:{...data,mutationActor:actor(owner)}},phase,true);
        if (acknowledgement?.queued) phase(acknowledgement.queueStatus,acknowledgement.queueId);
        return assertResult(acknowledgement);
      },
      reconcile:async()=>{
        checkedAt=Date.now();
        let result=acknowledgement;
        if (!result && pending.queueId) {
          result={queued:true,queueId:pending.queueId,queueStatus:'waiting'};
        }
        for (const delay of [0,1800,3600,6500]) {
          if (result || !canCheck()) break;
          if (delay) await new Promise(resolve=>host.setTimeout(resolve,delay));
          if (!canCheck()) break;
          // A missing reply during reconciliation is never proof that admission failed.
          result=acknowledgement || await send('roomBookingStatus',{
            requestKey:pending.requestKey,mutationActor:actor(owner)
          }).catch(()=>null);
        }
        if (!result?.queued) return assertResult(result);
        const terminal=await followQueuedWrite_(result,phase,canCheck);
        return assertResult(terminal);
      },
      confirm:result=>result?.success===true && result.status==='Approved',
      successMessage:result=>result.message || '予約が確定しました。',
      unknownMessage:'予約結果を確認できませんでした。再送せず、状況を再確認してください。',
      isDefiniteFailure:error=>['ROOM_API_ERROR','ROOM_BOOKING_REJECTED','ROOM_REQUEST_CHANGED',
        'WRITE_BUSY','WRITE_QUEUE_EXPIRED','MUTATION_REJECTED','ROOM_QUEUE_PAUSED'].includes(error?.code),
      onState:state=>{
        if (['success','failed'].includes(state.status)) {
          save(owner,pending,true);
          receipt=null;
          Promise.resolve().then(()=>{if (scope===owner) resume(true);});
        } else if (state.status==='unknown' && onlineAt>checkedAt) {
          checkedAt=onlineAt;
          Promise.resolve().then(()=>manager.check(owner,task));
        }
      },
      onSuccess:result=>onConfirmed(owner,result)
    };
  }

  host.addEventListener?.('online',()=>{
    if (!receipt || Date.now()-onlineAt<15000) return;
    onlineAt=Date.now();
    manager.check(scope,task);
  });
  return {
    setScope(owner) {
      if (scope===owner) return;
      scope=owner;
      receipt=null;
      resume();
    },
    bind(render) {
      const owner=scope;
      if (!owner) return null;
      // A local send queue is not a server acknowledgement. Only a saved server receipt is.
      manager.observe(owner,task,state=>render(state && {...state,accepted:!!receipt?.queueId}));
      return {
        start(data) {
          if (scope!==owner || receipt) return;
          receipt={requestKey:data.requestKey};
          return manager.submit(owner,operation(owner,receipt,data),false,true);
        },
        check:()=>manager.check(owner,task)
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

// Only exact, allowlisted routes may retain authenticated packets in memory.
function cachedRouteKind(params) {
  const keys=Object.keys(params);
  if (!keys.length) return 'home';
  if (keys.length!==1) return '';
  if (params.page==='profile') return 'profile';
  if (params.page==='member_schedule') return 'calendar';
  return params.type==='room'?'roomForm':'';
}

const routeCachePolicy={
  home:{fresh:60000,expiry:300000},
  activities:{fresh:90000,expiry:300000},
  profile:{fresh:75000,expiry:300000},
  calendar:{fresh:45000,expiry:300000},
  roomForm:{fresh:30000,expiry:300000},
  bandManage:{fresh:120000,expiry:300000},
  notifications:{fresh:15000,expiry:30000}
};

function cacheTiming(kind,packet,at,random=Math.random) {
  const data=packet.firstRead ? JSON.parse(packet.firstRead.response).data : null;
  const account=packet.page==='activity'?JSON.parse(packet.data.boot).account:null;
  const contacts=member=>['kana','phone','lineName','nickname'].some(key=>!!member?.[key]);
  let safetyFresh=Infinity, safetyExpiry=Infinity;
  if (kind==='bandManage') safetyFresh=safetyExpiry=30000;
  if (kind==='profile' && (contacts(data?.member) || data?.roles?.length ||
      data?.rooms?.length || data?.camps?.length || packet.firstRead?.profileWarmup?.details)) {
    safetyFresh=10000;
    safetyExpiry=120000;
  }
  if (kind==='roomForm' && (contacts(JSON.parse(packet.data.room_profile || 'null')) ||
      Array.isArray(data) && data.some(band=>band.memberNames?.length || band.members?.length))) {
    safetyExpiry=45000;
  }
  if (kind==='home' && (account?.roles?.length || data?.viewer?.roles?.length)) {
    safetyFresh=30000;
    safetyExpiry=45000;
  }
  const jitter=0.9+0.2*random();
  const policy=routeCachePolicy[kind];
  const expiry=Math.min(at+safetyExpiry,routeCacheDeadline(data,kind,at));
  const refresh=period=>Math.min(at+Math.round(period*jitter),at+safetyFresh,expiry);
  return {expiry,refreshAt:refresh(policy.fresh),activitiesRefreshAt:kind==='home'?refresh(routeCachePolicy.activities.fresh):null};
}

function minimizeRoutePacket(packet,kind) {
  if (kind==='home' && packet.page==='activity') {
    const boot=JSON.parse(packet.data.boot);
    const reply=JSON.parse(packet.firstRead.response);
    for (const viewer of [boot.account,reply.data?.viewer]) {
      if (!viewer?.member) continue;
      const {id,name,grade}=viewer.member;
      viewer.member={id,name,grade};
    }
    return {...packet,data:{...packet.data,boot:JSON.stringify(boot)},
      firstRead:{...packet.firstRead,response:JSON.stringify(reply)}};
  }
  return packet;
}

// The scheduler inspects entries without touching recency. Only consumption moves an entry.
function createRouteMemory(limitBytes,activeKind,onEvict=()=>{}) {
  const entries=new Map();
  let bytes=0;
  function remove(key) {
    const previous=entries.get(key);
    if (!previous) return;
    bytes-=previous.bytes;
    entries.delete(key);
  }
  return {
    get size() {return entries.size;},
    bytes:()=>bytes,
    get(key,touch=false) {
      const entry=entries.get(key);
      if (entry && touch) { entries.delete(key); entries.set(key,entry); }
      return entry;
    },
    has:key=>entries.has(key),
    keys:()=>entries.keys(),
    delete:remove,
    clear() {entries.clear();bytes=0;},
    set(key,entry) {
      const encoded=JSON.stringify(entry);
      const size=typeof TextEncoder==='function'?new TextEncoder().encode(encoded).length:encoded.length*3;
      const active=activeKind(), pinned=active===key?0:entries.get(active)?.bytes || 0;
      if (size+pinned>limitBytes) return false;
      remove(key);
      for (const old of entries.keys()) {
        if (bytes+size<=limitBytes) break;
        if (old!==active) {remove(old);onEvict(old);}
      }
      entries.set(key,{...entry,bytes:size});
      bytes+=size;
      return true;
    }
  };
}

function routePacketScope(packet) {
  if (packet.chrome?.scope || packet.viewerScope) return packet.chrome?.scope || packet.viewerScope;
  return packet.page==='activity' ? profileMemoryScope_(JSON.parse(packet.data.boot).account) : '';
}

function routeCacheDeadline(data,kind,at) {
  const expires=at+routeCachePolicy[kind].expiry;
  if (kind!=='home') return expires;
  const dashboard=data?.dashboard;
  const offset=Number.isFinite(dashboard?.serverNow)?at-dashboard.serverNow:0;
  return (dashboard?.editions || []).reduce((deadline,edition)=>Number.isFinite(edition.nextChangeAt)
    ? Math.min(deadline,edition.nextChangeAt+offset) : deadline,expires);
}

function affectedDisplayRoutes(endpoint,action,payload) {
  if (endpoint==='roomApi') {
    return ['submitRoomApplication','applyReviewBatchDirect','saveRoomScheduleDays'].includes(action)
      ? ['calendar','roomForm','profile','home','notifications'] : [];
  }
  if (action==='account' && payload.op==='readNotifications') return ['home','profile','notifications'];
  if (action==='account' && payload.op==='saveProfile') return ['profile'];
  if (action==='ops' && payload.op==='saveFees') return ['profile'];
  if (action==='polish' && ['bandsBatch','bandRoomRepair'].includes(payload.op) || action==='bands' && payload.op==='save') {
    return ['profile','calendar','roomForm','bandManage'];
  }
  if (action==='bands' && ['freshmanDates','finalCancel'].includes(payload.op) ||
      action==='saveEdition' && payload.edition?.lifecycle ||
      action==='submit' && (payload.newBand || payload.liveBandId))
    return ['home','profile','notifications','calendar','roomForm','bandManage'];
  if (action==='saveRecord' || action==='polish' && payload.op==='recordsBatch') return ['home','profile','notifications','calendar','roomForm','bandManage'];
  if (action==='saveRoomReception') return ['home','roomForm'];
  if (['saveDepartment','roster','developerMaintenance'].includes(action) ||
      action==='account' && payload.op==='addDirector') return Object.keys(routeCachePolicy);
  if (['submit','saveEdition','deleteEdition','saveRecord','saveSchema'].includes(action) ||
      action==='polish' && payload.op==='recordsBatch' ||
      action==='activityBoard' && payload.op==='save' ||
      action==='tentativeAttendance' && ['create','setOpen'].includes(payload.op)) return ['home','profile','notifications'];
  if (action==='ops' && ['savePayment','savePayments','billingConfirm'].includes(payload.op)) return ['profile','home','notifications'];
  return profileWriteAffectsMemory_(endpoint,action,payload)?['profile']:[];
}

function sharedReadKind(endpoint,action,payload) {
  if (endpoint!=='eventManagerApi') return '';
  if (action==='account' && payload.op==='notifications' && Object.keys(payload).length===1) return 'notifications';
  if (action==='bands' && payload.op==='manage' &&
      Object.keys(payload).every(key=>['op','group','key','actor'].includes(key))) return 'bandManage';
  return '';
}

// Fills a pinned template with data from an authenticated GAS response.
function bindProtectedTemplate_(html,jsonFields,data) {
  const read = key => {
    if (!Object.prototype.hasOwnProperty.call(data,key)) throw Error('画面の設定が不足しています。');
    return data[key];
  };
  const boot = JSON.stringify(Object.fromEntries(jsonFields.map(key=>[key,JSON.parse(read(key))])))
    .replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  return html.replace(/__OAM_PRIVATE_BOOT__|__OAM_DATA_([a-z_]+)__/g,(_token,key)=>key ? String(read(key)) : boot);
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

function createAppChrome_(go,readInbox) {
  const el=id=>document.getElementById(id);
  const header=el('appHeader'), tabs=el('appTabs'), manage=el('appManage');
  const notice=el('appNotice'), badge=el('appUnread'), inbox=el('appInbox'), body=el('appInboxBody');
  let viewer=null, unread=null, opened=0;
  const links={
    home:{params:{}},
    room:{params:{page:'member_schedule'}},
    activities:{params:{},anchor:'memberActivities'},
    profile:{params:{page:'profile'}},
    manage:{params:{page:'profile'},anchor:'profileManagement'},
  };
  function activate(key) {
    if (!viewer || (key==='manage' && !viewer.manages)) return;
    go(links[key].params,links[key].anchor,key==='manage'?'profile':key);
  }
  for (const item of document.querySelectorAll('[data-tab]')) {
    item.addEventListener('click',()=>activate(item.dataset.tab));
  }
  manage.onclick=()=>activate('manage');

  function paint() {
    header.hidden=!viewer;
    tabs.hidden=!viewer;
    notice.hidden=!viewer?.member;
    manage.hidden=!viewer?.manages;
    badge.hidden=unread===null || unread===0;
    badge.textContent=unread===null?'':String(unread);
    notice.setAttribute('aria-label',unread===null?'通知':'通知、未読 '+unread+' 件');
  }
  function update(next) {
    if (next?.scope!==viewer?.scope) {
      unread=null;
      opened++;
      if (inbox.open) inbox.close();
      body.replaceChildren();
    }
    viewer=next || null;
    paint();
  }
  function setUnread(email,count) {
    if (!viewer?.member || viewer.email!==email || !Number.isInteger(count) || count<0) return;
    unread=count;
    paint();
  }
  notice.onclick=()=>{
    if (!viewer?.member || inbox.open) return;
    const {email,scope}=viewer, turn=++opened;
    const host=body.ownerDocument.createElement('div');
    body.replaceChildren(host);
    inbox.showModal();
    renderAccountInbox_(host,readInbox,
      count=>setUnread(email,count),()=>inbox.open && turn===opened && viewer?.scope===scope);
  };
  inbox.addEventListener('close',()=>{if(!inbox.open){opened++;body.replaceChildren();}});

  const viewport=window.visualViewport;
  const updateViewport=()=>{
    if (!viewport || viewport.scale!==1) {
      document.body.style.removeProperty('--app-visual-height');
      document.body.removeAttribute('data-app-keyboard');
      return;
    }
    document.body.style.setProperty('--app-visual-height',Math.round(viewport.height)+'px');
    document.body.toggleAttribute('data-app-keyboard',window.innerHeight-viewport.height>140);
  };
  document.body.setAttribute('data-app-chrome','');
  viewport?.addEventListener('resize',updateViewport);
  updateViewport();
  return {
    update,setUnread,
    select(key) {
      header.dataset.appTab=key;
      header.querySelector('.app-mobile-title').textContent={
        home:'ホーム',room:'予約',activities:'活動',profile:'MyPage'
      }[key] || '管理画面';
      for (const tab of tabs.querySelectorAll('[data-tab]')) {
        if (tab.dataset.tab===key) tab.setAttribute('aria-current','page');
        else tab.removeAttribute('aria-current');
      }
    },
  };
}

function createThemePreference(host, document, activeFrame) {
  const key='oam-theme';
  const root=document.documentElement;
  if (root?.dataset?.themeChoice!=='on') {
    const apply=doc=>doc?.documentElement?.setAttribute('data-theme','light');
    apply(document);
    return {apply};
  }
  const systemLight=host.matchMedia?.('(prefers-color-scheme: light)');
  const normalize=value=>value==='light'?'light':value==='dark'||value==='abyss'?'dark':'system';
  let mode=normalize(root?.dataset?.themeMode);
  let theme;
  const controls=document.querySelectorAll?.('[data-theme-select]') || [];
  const apply=doc=>doc?.documentElement?.setAttribute('data-theme',theme);

  function render() {
    theme=mode==='light' || (mode==='system' && systemLight?.matches)?'light':'abyss';
    if (root?.dataset) root.dataset.themeMode=mode;
    apply(document);
    apply(activeFrame());
    for (const control of controls) control.value=mode;
    for (const control of activeFrame()?.querySelectorAll?.('[data-theme-select]') || []) control.value=mode;
  }

  function bind(control) {
    control.value=mode;
    control.addEventListener('change',()=>{
      mode=normalize(control.value);
      try { host.localStorage.setItem(key,mode); } catch (_) {}
      render();
    });
  }
  for (const control of controls) bind(control);
  const onSystemChange=()=>{if (mode==='system') render();};
  if (systemLight?.addEventListener) systemLight.addEventListener('change',onSystemChange);
  else systemLight?.addListener?.(onSystemChange);

  host.addEventListener?.('storage',event=>{
    if (event.key!==key && event.key!==null) return;
    mode=normalize(event.newValue);
    render();
  });

  render();
  return {apply,bind};
}

function mountEdgeDiagnostics(config, entryMode) {
  const root = document.documentElement;
  const body = document.body;
  const viewport = document.getElementById('routeViewport');
  const style = document.createElement('style');
  style.textContent = `
    .edge-probe-panel {
      position: fixed; z-index: 20; inset-inline-end: max(8px, env(safe-area-inset-right));
      inset-block-start: 35%; inline-size: max-content; max-inline-size: min(370px, 94vw);
      padding: 6px 10px; border: 1px solid var(--line); border-radius: var(--radius-sm);
      color: var(--ink); background: var(--surface); font: 13px/1.5 var(--font-ui);
    }
    .edge-probe-panel summary { cursor: pointer; }
    .edge-probe-panel pre {
      max-block-size: 28dvh; overflow: auto; white-space: pre-wrap;
      overflow-wrap: anywhere; font-size: 11px;
    }
    .edge-probe-panel label { display: block; }
    .edge-probe-layer { display: none; pointer-events: none; }
    :root[data-oam-edge-mode="root"] { background: var(--edge-probe-top, var(--paper)); }
    :root[data-oam-edge-mode="root"] body { background: var(--edge-probe-bottom, var(--paper)); }
    :root[data-oam-edge-mode="shell"] #routeViewport { background: var(--edge-probe-top, var(--paper)); }
    :root:is([data-oam-edge-mode="fixed"],[data-oam-edge-mode="sticky"]) body { isolation: isolate; }
    :root:is([data-oam-edge-mode="fixed"],[data-oam-edge-mode="sticky"]) .edge-probe-layer {
      display: block; z-index: -1; flex: none; inset-inline: 0;
      block-size: max(44px, var(--edge-probe-safe)); inline-size: 100%;
      background: var(--edge-probe-fill);
    }
    :root[data-oam-edge-mode="fixed"] .edge-probe-layer { position: fixed; }
    :root[data-oam-edge-mode="sticky"] .edge-probe-layer { position: sticky; margin-inline-start: calc(0px - var(--app-safe-left)); inline-size: calc(100% + var(--app-safe-left) + var(--app-safe-right)); }
    .edge-probe-layer:first-child {
      inset-block-start: 0; --edge-probe-safe: env(safe-area-inset-top, 0px);
      --edge-probe-fill: var(--edge-probe-top, var(--paper));
    }
    .edge-probe-bottom {
      inset-block-end: 0; --edge-probe-safe: env(safe-area-inset-bottom, 0px);
      --edge-probe-fill: var(--edge-probe-bottom, var(--paper));
    }
    :root[data-oam-edge-mode="sticky"] .edge-probe-layer:first-child {
      margin-block-start: calc(0px - var(--app-safe-top));
      margin-block-end: calc(var(--app-safe-top) - max(44px, var(--edge-probe-safe)));
    }
    :root[data-oam-edge-mode="sticky"] .edge-probe-bottom {
      margin-block-end: calc(0px - var(--app-safe-bottom));
      margin-block-start: calc(var(--app-safe-bottom) - max(44px, var(--edge-probe-safe)));
    }
    :root[data-oam-edge-transparent] .edge-probe-layer { background: transparent; }
    :root[data-oam-edge-blur] .edge-probe-layer {
      -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
    }
    :root[data-oam-edge-colors] { --edge-probe-top: #ff00be; --edge-probe-bottom: #00dd73; }
    :root[data-oam-edge-mode="scroll"] { overflow-y: auto; }
    :root[data-oam-edge-mode="scroll"] body[data-app-chrome],
    :root[data-oam-edge-mode="scroll"] body {
      height: auto; min-height: calc(100vh + 144px); min-height: calc(100dvh + 144px);
    }
    :root[data-oam-edge-mode="scroll"] #routeViewport { overflow: visible; }
  `;
  document.head.append(style);

  const panel = document.createElement('details');
  panel.className = 'edge-probe-panel';
  panel.innerHTML = `
    <summary>Edge A/B</summary>
    <label>比較モード <select data-edge-field="mode">
      <option value="baseline">A · 既存レイアウト</option>
      <option value="root">B · Root Background</option>
      <option value="shell">C · App Shell Background</option>
      <option value="fixed">D · Fixed Edge Layer</option>
      <option value="sticky">E · Sticky Edge Layer</option>
      <option value="scroll">F · Root Scroll</option>
    </select></label>
    <label><input type="checkbox" data-edge-field="colors"> 識別色（上：マゼンタ／下：緑）</label>
    <label><input type="checkbox" data-edge-field="transparent"> Edge を透明にする</label>
    <label><input type="checkbox" data-edge-field="blur"> Edge の Blur ON（初期値 OFF）</label>
    <button type="button" data-edge-update>計測を更新</button>
    <pre data-edge-report></pre>
  `;
  for (const isBottom of [false,true]) {
    const layer = document.createElement('div');
    layer.className = 'edge-probe-layer'+(isBottom?' edge-probe-bottom':'');
    layer.setAttribute('aria-hidden','true');
    if (isBottom) body.append(layer);
    else body.prepend(layer);
  }
  body.append(panel);

  const fields = Object.fromEntries([...panel.querySelectorAll('[data-edge-field]')]
    .map(input => [input.dataset.edgeField,input]));
  const report = panel.querySelector('[data-edge-report]');
  const dimension = value => Number.isFinite(value)?Math.round(value):'—';
  function describe(label, element) {
    if (!element) return label+' · 要素なし';
    const css = element.ownerDocument.defaultView.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return label+' · '+css.backgroundColor+' · y='+dimension(rect.top)+' h='+dimension(rect.height)
      +' · overflowY='+css.overflowY+' · scroll='+dimension(element.scrollTop)+'/'+element.scrollHeight;
  }
  function measure() {
    const vv = window.visualViewport;
    const shellCss = getComputedStyle(body);
    const route = viewport.querySelector('iframe');
    const page = route?.contentDocument;
    const nav = document.getElementById('appTabs');
    const localViewport = document.querySelector('meta[name="viewport"]')?.content;
    report.textContent = [
      'Entry: '+entryMode+' · top-level: '+(window===window.top?'yes':'no'),
      'HtmlOutput requested: viewport-fit='+(config.coverViewport?'cover':'auto'),
      'Shell viewport meta: '+(localViewport || 'なし'),
      ...(window!==window.top?['GAS outer viewport / native UI: frame から計測不可']:[]),
      'Layout: '+innerWidth+' × '+innerHeight+' · screen: '+screen.width+' × '+screen.height,
      'VisualViewport: '+(vv?[dimension(vv.width)+' × '+dimension(vv.height),
        'offset='+dimension(vv.offsetTop),'scale='+vv.scale].join(' · '):'なし'),
      'Safe Area 上/右/下/左: '+['top','right','bottom','left'].map(side=>shellCss.getPropertyValue('--app-safe-'+side).trim()).join(' / '),
      describe('Shell html',root),describe('Shell body',body),describe('#routeViewport',viewport),
      describe('Page iframe',route),describe('Page html',page?.documentElement),describe('Page body',page?.body),
      describe('Page scroller',page?.scrollingElement),describe('App Navigation',nav),
      describe('Top edge',body.firstElementChild),describe('Bottom edge',panel.previousElementSibling),
      ...(['fixed','sticky'].includes(fields.mode.value)?['Shell 端との距離 (px) 上 / 下: '+
        dimension(body.firstElementChild.getBoundingClientRect().top)+' / '+
        dimension(innerHeight-panel.previousElementSibling.getBoundingClientRect().bottom)]:[]),
      'Display: '+(matchMedia('(display-mode: standalone)').matches || navigator.standalone?'standalone':'browser'),
      'CSS theme: '+root.dataset.themeMode+' / '+root.dataset.theme
    ].join('\n');
  }
  panel.addEventListener('toggle',()=>{if (panel.open) measure();});
  panel.querySelector('[data-edge-update]').addEventListener('click',measure);
  panel.addEventListener('change',()=>{
    root.dataset.oamEdgeMode=fields.mode.value;
    for (const field of ['colors','transparent','blur']) {
      root.toggleAttribute('data-oam-edge-'+field,fields[field].checked);
    }
    measure();
  });
}

const templates = new Map(), pendingRoutes = new Map(), scrollPositions = new Map();
const shellTentativeVotes = createTentativeVoteQueue(payload =>
  sendGasApi('eventManagerApi','tentativeAttendance',payload).finally(()=>scheduleBackground()),window);
const shellMutations=createGlobalMutationManager(window,{onChange:renderMutationStatus});
const backgroundSend=(action,payload)=>sendGasApi('eventManagerApi',action,payload);
const shellRoomCancellations=createRoomCancellationActions(shellMutations,
  (payload,receiptOnly)=>sendGasApi('eventManagerApi','account',payload,undefined,receiptOnly),applyRoomCancellation,window);
const shellRoomBooking=createRoomBookingConfirmation(shellMutations,window,
  (action,payload,phase,receiptOnly)=>sendGasApi('roomApi',action,payload,phase,receiptOnly),applyRoomBooking);
const shellAutoSaves=createBackgroundAutoSaves(shellMutations,window,backgroundSend,{
  deferMs:profilePrefetchDelay_,
  onCommit:key=>{
    if (key.startsWith('payments:') || key.startsWith('recordChanges:')) {
      for (const kind of ['home','profile','notifications']) invalidateRoute(kind);
    }
    scheduleBackground();
  }
});
let roomCancellationEpoch=0;
const statusBox = document.getElementById('status'), retry = document.getElementById('retry');
const refreshNotice=document.getElementById('refreshNotice');
const routeStaleNotice=document.getElementById('routeStaleNotice');
let current = launch.params, frame, version = 0, homePending = false;
const themePreference=createThemePreference(window,document,()=>frame?.contentDocument);
const profileParams={page:'profile'};
const routeKey=params=>JSON.stringify(Object.entries(params).sort());
const profileKey=routeKey(profileParams);
const cacheBudget=Number(launch.cacheBudgetBytes);
const routeMemory=createRouteMemory(Number.isSafeInteger(cacheBudget) && cacheBudget>0?cacheBudget:5*1024*1024,
  ()=>cachedRouteKind(current),kind=>{
    warmAttempts.set(kind,Date.now());
    routeDiagnostic('cache/evict',kind,'capacity');
  });
const cacheEpochs=new Map(), warmAttempts=new Map(), routeUses=new Map();
const warmRoutes={profile:profileParams,calendar:{page:'member_schedule'},roomForm:{type:'room'}};
const pendingShared=new Map(), runningBackground=new Set(), refreshQueue=new Map(), warmIntent=new Set(), candidateSince=new Map(), routeCosts=new Map();
const prefetchBatch=launch.prefetchBatch!==false;
const backgroundMax=[1,2,3].includes(launch.prefetchParallel)?launch.prefetchParallel:2;
let backgroundLimit=backgroundMax, backgroundBackoff=0, queuedAt=0;
let lastWorkEvent=-Infinity, lastSkip='', idleScheduled=false;
let foregroundRequests=0, lastHomeViewer, lastForegroundInput=-Infinity;
const prefetchEnabled=launch.prefetch===true;
const perfVisit=launch.visit;
const entryStarted=Number.isFinite(window.oamEntryStarted)?window.oamEntryStarted:performance.now();
const entryMode=launch.entryMode || 'embedded';
const entrySettings={
  oamEntry:entryMode,
  oamPrefetch:prefetchEnabled?'on':'off',
  oamPrefetchBatch:prefetchBatch?'on':'off',
  oamPrefetchParallel:String(backgroundMax),
  oamCacheBudgetKB:String(Math.floor((cacheBudget || 5*1024*1024)/1024)),
  ...(perfVisit?{oamPerf:perfVisit}:{}),
  ...(launch.edgeDiagnostics?{oamEdge:'on',oamEdgeViewport:launch.edgeDiagnostics.coverViewport?'cover':'auto'}:{}),
  ...(launch.appUx===false?{oamUi:'classic'}:{})
};
const routeSettings=params=>Object.fromEntries(Object.entries(params).filter(([key])=>!Object.hasOwn(entrySettings,key) &&
  key!=='oamPerf' && key!=='oamUi'));
const historySettings=params=>({...params,...entrySettings});
const appChrome=launch.appUx===true ? createAppChrome_(activateChromeRoute, readInbox) : null;
let routeAnchor='', visualTab='';
let assetRelease=launch.assetRelease || '';
let profileScope='', accountEpoch=0, warmTimer=null;
let profileWrites=0;
const homeHref = new URL(launch.base).href.replace(/&/g,'&amp;').replace(/"/g,'&quot;');
const homeLink = '<a data-oam-home href="'+homeHref+'" target="_top">ホームへ戻る</a>';
const firstSurface = document.getElementById('oam-first-surface').outerHTML;
if (launch.edgeDiagnostics) mountEdgeDiagnostics(launch.edgeDiagnostics,entryMode);
const navStyles = '<style>'+
  '.oam-account-nav{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:4px 14px;text-align:right}'+
  '.oam-room-account-nav{padding:4px 20px}'+
  '.oam-account-nav>a:not([hidden]),.oam-account-nav>#homeLink:not([hidden]){display:inline-flex;align-items:center;box-sizing:border-box;min-height:44px;padding:7px 0;border:0;color:var(--accent);font:400 13px/1.5 var(--font-ui,sans-serif);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:4px;white-space:nowrap}'+
  // The legacy room header emits an inline link color.
  ':root[data-theme="light"] .oam-room-account-nav>a[style]{color:var(--accent)!important}'+
  '.oam-account-nav>a:focus-visible{outline:3px solid var(--focus-ring);outline-offset:3px}'+
  '</style>';
function gas(method, ...args) {
  return invokeOamTransport_(method,...args);
}
function internalDestination(url) {
  let dest;
  try { dest=new URL(url,launch.base); } catch (_) { return null; }
  const base=new URL(launch.base);
  if (base.origin!==dest.origin) return null;
  const deployment=path=>/^\/(?:a\/[^/]+\/)?macros\/s\/([^/]+)\/(exec|dev)\/?$/.exec(path)?.slice(1).join('/');
  const sameDeployment=deployment(base.pathname) && deployment(base.pathname)===deployment(dest.pathname);
  return base.pathname===dest.pathname || sameDeployment ? dest : null;
}

function routeParams(url) {
  const dest=internalDestination(url);
  return dest?routeSettings(Object.fromEntries(dest.searchParams)):null;
}

function addEntrySettings(link) {
  if (!link || link.hasAttribute('download') || !link.getAttribute('href') || link.getAttribute('href').startsWith('#')) return;
  const dest=internalDestination(link.href);
  if (dest) {
    dest.search=new URLSearchParams(historySettings(routeSettings(Object.fromEntries(dest.searchParams))));
    if (link.href!==dest.href) link.href=dest.href;
  }
}
function currentTab(params) {
  if (params.type==='room' || ['member_schedule','room_review','room_schedule_settings'].includes(params.page)) return 'room';
  if (params.page==='profile') return 'profile';
  if (params.page==='activity_form') return 'activities';
  return Object.keys(params).length===0 ? 'home' : '';
}
function scrollRouteAnchor(child,anchor) {
  const section=child.document.getElementById(anchor);
  if (section) section.scrollIntoView({block:'start'});
}
function activateChromeRoute(params,anchor,tab) {
  const same=routeKey(params)===routeKey(current);
  const doc=frame && !frame.hidden ? frame.contentWindow.document : null;
  const visible=tab==='profile' ? doc?.getElementById('profileDetails') :
    tab==='room' ? doc : doc?.querySelector('.member-home');
  if (same && (visible || homePending || pendingRoutes.has(routeKey(params)))) {
    routeAnchor=anchor || '';
    selectVisualTab(tab);
    if (!Object.keys(params).length && lastHomeViewer) {
      const cached=readRouteCache('home',true,tab);
      if (!cached) return navigate(params,false,false,{anchor,tab});
      if (cached.stale) revalidateRoute('home',cached,version);
      scheduleProfileWarmup(lastHomeViewer);
    }
    if (frame && !frame.hidden) {
      if (anchor && tab!=='activities') scrollRouteAnchor(frame.contentWindow,anchor);
      else frame.contentWindow.scrollTo?.(0,0);
    }
    return;
  }
  navigate(params,true,false,{anchor,tab});
}
function selectVisualTab(tab) {
  visualTab=tab;
  if (!appChrome) return;
  appChrome.select(tab);
  const doc=frame?.contentDocument;
  if (!doc?.documentElement?.hasAttribute('data-oam-visual')) return;
  doc.documentElement.dataset.oamVisualTab=tab;
  const forms=doc.querySelector('.visual-applications');
  if (forms && (tab==='activities' || tab==='home')) forms.open=tab==='activities';
}
function routeDiagnostic(event,kind,extra='') {
  if (perfVisit || prefetchEnabled) console.info('[OAM PERF] '+event+' '+kind+(extra?' '+extra:''));
}
function invalidateRoute(kind,reason='write') {
  cacheEpochs.set(kind,(cacheEpochs.get(kind)||0)+1);
  routeMemory.delete(kind);
  if (kind==='home') pendingRoutes.delete(routeKey({}));
  else if (warmRoutes[kind]) pendingRoutes.delete(routeKey(warmRoutes[kind]));
  pendingShared.delete(kind);
  warmAttempts.delete(kind);
  routeDiagnostic('cache/invalidate',kind,reason);
}
function invalidateProfile() { invalidateRoute('profile'); }

function storeRoute(packet,kind,source) {
  if (!prefetchEnabled || !kind || packet.inlineFallback || !profileScope ||
      routePacketScope(packet)!==profileScope || (kind==='profile' && profileWrites)) return;
  if (packet.firstRead ? !JSON.parse(packet.firstRead.response).ok : kind!=='roomForm') return;
  const at=Date.now(), timing=cacheTiming(kind,packet,at);
  if (timing.expiry<=at) return;
  packet=minimizeRoutePacket(packet,kind);
  const month=kind==='calendar'?new Date(at+9*3600000).toISOString().slice(0,7):'';
  const payload=packet.firstRead?.payload;
  if (month && (!payload || Number(month.slice(0,4))!==payload.year || Number(month.slice(5))-1!==payload.month)) return;
  // Static templates and dynamic packets have separate lifetimes.
  const {template,jsonFields,...data}=packet;
  if (template) templates.set(packet.page,{html:template,jsonFields});
  if (!routeMemory.set(kind,{packet:data,scope:profileScope,at,...timing,source,month})) {
    routeDiagnostic('cache/skip',kind,'capacity');
    return;
  }
  routeCosts.set(kind,routeMemory.get(kind).bytes);
  routeDiagnostic('cache/bytes',kind,String(routeMemory.bytes()));
  candidateSince.delete(kind);
  warmAttempts.delete(kind);
  return true;
}
function readRouteCache(kind,touch=false,tab=visualTab) {
  const entry=routeMemory.get(kind);
  if (!entry || entry.scope!==profileScope || (kind==='profile' && profileWrites)) return null;
  const age=Date.now()-entry.at;
  const stale=Date.now()>=(kind==='home' && tab==='activities'?entry.activitiesRefreshAt:entry.refreshAt);
  if (entry.expiry<=Date.now() || (stale && profilePrefetchDelay_()) ||
      (kind==='calendar' && entry.month!==new Date(Date.now()+9*3600000).toISOString().slice(0,7))) {
    routeMemory.delete(kind);
    routeDiagnostic('cache/expired',kind);
    return null;
  }
  if (touch) routeMemory.get(kind,true);
  return {...entry,age,stale};
}
function setProfileScope(scope) {
  if (scope===profileScope) return;
  profileScope=scope;
  accountEpoch++;
  routeMemory.clear();
  warmAttempts.clear();
  routeUses.clear();
  candidateSince.clear();
  warmIntent.clear();
  lastSkip='';
  routeCosts.clear();
  lastHomeViewer=null;
  queuedAt=0;
  pendingRoutes.clear();
  pendingShared.clear();
  refreshQueue.clear();
  if (refreshNotice) refreshNotice.hidden=true;
  if (routeStaleNotice) routeStaleNotice.hidden=true;
  if (warmTimer!==null) {window.clearTimeout(warmTimer);warmTimer=null;}
  scrollPositions.clear();
  frame?.contentWindow.oamClearSessionReads?.();
  shellAutoSaves.setScope(scope);
  shellMutations.setScope(scope);
  shellRoomCancellations.setScope(scope);
  shellRoomBooking.setScope(scope);
  shellTentativeVotes.clearSession();
}

function updateProfileScope(packet) {
  if (packet.chrome?.scope || packet.viewerScope || packet.page==='activity') {
    setProfileScope(routePacketScope(packet));
  } else if (packet.page==='maintenance') setProfileScope('');
}

function renderMutationStatus({pending,unknown},result) {
  if (!pending) scheduleBackground();
  const notice=document.getElementById('mutationNotice');
  window.clearTimeout?.(renderMutationStatus.timer);
  notice.className=result?.checking || pending?'pending':'';
  if (result?.checking) notice.textContent='確認中…';
  else if (pending) notice.textContent='保存中'+(pending>1?'（'+pending+'件）':'')+'…';
  else if (unknown) notice.textContent='確認中の操作があります。元の画面で結果を再確認してください。';
  else {
    const success=result?.status==='success', failed=result?.status==='failed';
    notice.textContent=success?'保存済み · '+result.message:failed?'保存失敗 · '+result.message:'';
    if (success) notice.className='success';
    if (success || failed) renderMutationStatus.timer=window.setTimeout(()=>{notice.textContent='';},6000);
  }
}

function patchCancelledProfile(packet) {
  const first=packet.firstRead;
  if (first?.action!=='account' || first.payload?.op!=='profile') return packet;
  const response=JSON.parse(first.response);
  if (!response.ok || !Array.isArray(response.data?.rooms)) return packet;
  const rooms=shellRoomCancellations.visibleRooms(profileMemoryScope_(response.data),response.data.rooms);
  if (rooms.length===response.data.rooms.length) return packet;
  return {...packet,firstRead:{...first,response:JSON.stringify({...response,data:{...response.data,rooms}})}};
}

function applyRoomBooking(scope,result) {
  roomCancellationEpoch++;
  for (const kind of ['calendar','home','profile']) invalidateRoute(kind,'booking');
  if (profileScope===scope && frame && !frame.hidden) {
    frame.contentWindow.oamApplyBookedRoom?.(result.reservation);
    frame.contentWindow.oamRefreshAffectedRoom?.(result.date);
  }
}

function applyRoomCancellation(scope,result) {
  roomCancellationEpoch++;
  const profile=routeMemory.get('profile');
  if (profile?.scope===scope) routeMemory.set('profile',{...profile,packet:patchCancelledProfile(profile.packet)});
  invalidateRoute('calendar','cancel');
  invalidateRoute('home','cancel');
  invalidateRoute('notifications','cancel');
  if (profileScope===scope && frame && !frame.hidden) frame.contentWindow.oamRefreshAffectedRoom?.(result.date);
}

function unpackProfileRead(packet) {
  const first=packet.firstRead;
  if (first?.encoding!=='profile-v1') return packet;
  const {encoding,response,...meta}=first;
  const data=response.data;
  const rooms=data.rooms.map(([id,date,start,end,band,status,revision])=>({
    id,date,start,end,band,status,canCancel:revision!==undefined,...(revision!==undefined?{revision}:{})
  }));
  const camps=data.camps.map(([room,start,band])=>({room,start,band}));
  return {...packet,firstRead:{...meta,response:JSON.stringify({...response,data:{...data,rooms,camps}})}};
}

function fetchRoute(params, warmup = false, background = false, initial = false) {
  const key=routeKey(params), kind=cachedRouteKind(params);
  if (pendingRoutes.has(key)) {
    routeDiagnostic('request/dedup',kind || 'other');
    return pendingRoutes.get(key);
  }
  const id=(initial && launch.traceId) || Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  const month=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
  const voteVersion=shellTentativeVotes.version();
  const epoch=cacheEpochs.get(kind)||0, session=accountEpoch, scope=profileScope, roomEpoch=roomCancellationEpoch;
  const release=assetRelease;
  const sent=perfVisit?performance.now():0, sentAt=perfVisit?Date.now():0;
  const request=(background?gas:foregroundGas)('getPageRoute',params,Array.from(templates.keys()),month,id,{
    profileWarmup:warmup,profileWarmupDetails:false,background,diagnostics:!!perfVisit,profileWire:1,
    prefetchScope:background?scope:'',roomFormShell:kind==='roomForm',assetRelease,initial,appUx:!!appChrome
  })
    .then(packet=>{
      if (perfVisit) {
        const bridgeMs=performance.now()-sent;
        const timing=packet.routeTiming;
        const gasMs=timing?timing.sentAt-timing.enteredAt:null;
        const first=packet.firstRead;
        logRouteSample(id,'route-rpc',kind || 'other',{
          sentAt,callbackAt:Date.now(),bridgeMs,gasMs,outerMs:gasMs===null?null:bridgeMs-gasMs,
          server:timing || null,
          encoding:first?.encoding || 'json-string',
          packetBytes:new TextEncoder().encode(JSON.stringify(packet)).length,
          firstReadWireBytes:first?new TextEncoder().encode(JSON.stringify(first.response)).length:0
        });
      }
      if (session!==accountEpoch || release!==assetRelease || epoch!==(cacheEpochs.get(kind)||0)) return {obsolete:true,id};
      packet=unpackProfileRead(packet);
      packet.roomCancellationEpoch=roomEpoch;
      packet=patchCancelledProfile(packet);
      if (packet.firstRead) packet.firstRead.voteVersion=voteVersion;
      if (!packet.deferred && scope===profileScope) storeRoute(packet,kind,background?'prefetch':'navigation');
      return {packet,id};
    }).finally(()=>{
      if (pendingRoutes.get(key)===request) pendingRoutes.delete(key);
    });
  pendingRoutes.set(key,request);
  return request;
}

function trackForeground() {
  foregroundRequests++;
  const started=performance.now();
  return failed=>{
    foregroundRequests--;
    if (runningBackground.size && (failed || performance.now()-started>2000)) {
      lowerBackgroundLimit(failed?'foreground-error':'foreground-slow');
    }
    scheduleBackground();
  };
}

function foregroundGas(method,...args) {
  const done=trackForeground();
  return gas(method,...args).then(value=>{done(false);return value;},error=>{done(true);throw error;});
}

function lowerBackgroundLimit(reason) {
  backgroundLimit=Math.max(1,backgroundLimit-1);
  backgroundBackoff=Date.now()+5000;
  routeDiagnostic('prefetch/throttle','scheduler',reason+' limit='+backgroundLimit);
}

function backgroundSkip() {
  if (profilePrefetchDelay_()) return 'peak';
  if (document.hidden) return 'hidden';
  if (Date.now()<backgroundBackoff) return 'backoff';
  if (foregroundRequests || profileWrites || peakWriteRunning || shellMutations.summary().pending ||
      shellTentativeVotes.pending?.() || frame?.contentWindow.oamIsBusy?.()) return 'busy';
  // Idle gestures defer low priority work; actual foreground requests always win.
  if (Date.now()-lastForegroundInput<750 && Date.now()-queuedAt<4000) return 'interaction';
  return '';
}

function warmCandidates() {
  const viewer=lastHomeViewer;
  if (!viewer) return [];
  const candidates=viewer.member?['roomForm','calendar','profile','home']:['profile','home'];
  if (!viewer.developer && viewer.roles.some(role=>['director','project','live_db','deputy_male','deputy_female'].includes(role))) {
    candidates.push('bandManage');
  }
  if (viewer.member) candidates.push('notifications');
  return candidates;
}

function pendingForKind(kind) {
  const params=kind==='home'?{}:warmRoutes[kind];
  return params?pendingRoutes.get(routeKey(params)):pendingShared.get(kind);
}

function handleBackgroundAccess(session) {
  if (session!==accountEpoch || !profileScope) return;
  setProfileScope('');
  appChrome?.update(null);
  if (frame) frame.hidden=true;
  // Authorization and maintenance changes take precedence over showing an old packet.
  navigate(current,false);
}

function fetchBundle(kinds) {
  const id=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  const session=accountEpoch, scope=profileScope, roomEpoch=roomCancellationEpoch;
  const voteVersion=shellTentativeVotes.version();
  const epochs=new Map(kinds.map(kind=>[kind,cacheEpochs.get(kind)||0]));
  const release=assetRelease;
  const started=performance.now();
  const response=gas('getPrefetchBundle',kinds,Array.from(templates.keys()),id,{
    prefetchScope:scope,assetRelease,appUx:!!appChrome,diagnostics:!!perfVisit,profileWire:1
  }).then(bundle=>{
    if (perfVisit) logRouteSample(id,'prefetch-bundle',kinds.join('+'),{
      apiMs:performance.now()-started,bytes:new TextEncoder().encode(JSON.stringify(bundle)).length,
      parallel:backgroundLimit,inFlight:runningBackground.size
    });
    return bundle;
  });
  const reads=kinds.map(kind=>{
    const params=kind==='home'?{}:warmRoutes[kind];
    const entries=params?pendingRoutes:pendingShared;
    const key=params?routeKey(params):kind;
    const read=response.then(bundle=>{
      if (session!==accountEpoch || assetRelease!==release || epochs.get(kind)!==(cacheEpochs.get(kind)||0)) {
        return {id,obsolete:true};
      }
      let packet=bundle.deferred?bundle:
        bundle.scope===scope?bundle.packets?.[kind]:{deferred:true,reason:'access'};
      if (!packet) return {id,obsolete:true};
      if (packet.deferred) return {id,packet};
      packet=unpackProfileRead(packet);
      packet.roomCancellationEpoch=roomEpoch;
      if (packet.firstRead) packet.firstRead.voteVersion=voteVersion;
      const safePacket=patchCancelledProfile(packet);
      storeRoute(safePacket,kind,'prefetch');
      return {id,packet:safePacket};
    }).finally(()=>{if (entries.get(key)===read) entries.delete(key);});
    entries.set(key,read);
    return read;
  });
  return Promise.all(reads);
}

function readShared(endpoint,action,payload) {
  const kind=sharedReadKind(endpoint,action,payload);
  if (!prefetchEnabled || !kind || !profileScope) return null;
  routeUses.set(kind,(routeUses.get(kind)||0)+1);
  const session=accountEpoch, epoch=cacheEpochs.get(kind)||0;
  const currentSession=()=>session===accountEpoch && epoch===(cacheEpochs.get(kind)||0);
  const expired=()=>Object.assign(Error('ログイン状態またはデータが変更されました。再読み込みしてください。'),{code:'STALE_READ'});
  const cached=readRouteCache(kind,true);
  if (cached) {
    if (cached.stale) revalidateRoute(kind,cached,version);
    routeDiagnostic('cache/hit',kind,cached.source);
    return Promise.resolve().then(()=>{
      if (!currentSession()) throw expired();
      return JSON.parse(cached.packet.firstRead.response).data;
    });
  }
  const send=()=>{
    const done=trackForeground();
    return sendGasApi(endpoint,action,payload).then(data=>{
      done(false);
      if (!currentSession()) throw expired();
      return data;
    },error=>{done(true);throw error;});
  };
  const existing=pendingShared.get(kind);
  if (existing) {
    routeDiagnostic('request/dedup',kind);
    return existing.catch(()=>null).then(result=>{
      if (!currentSession()) throw expired();
      if (result?.packet?.deferred && result.packet.reason==='access') {
        handleBackgroundAccess(session);
        throw expired();
      }
      const first=result?.packet?.firstRead;
      const reply=first && JSON.parse(first.response);
      return reply?.ok?reply.data:send();
    });
  }
  const request=send().then(data=>{
    const packet={viewerScope:profileScope,firstRead:{endpoint,action,payload,response:JSON.stringify({ok:true,data})}};
    storeRoute(packet,kind,'navigation');
    return {packet};
  }).finally(()=>{if (pendingShared.get(kind)===request) pendingShared.delete(kind);});
  pendingShared.set(kind,request);
  return request.then(({packet})=>JSON.parse(packet.firstRead.response).data);
}

function readInbox(op,fields) {
  const payload={...fields,op};
  if (op==='readNotifications') {
    for (const kind of ['home','profile','notifications']) invalidateRoute(kind);
  }
  const shared=readShared('eventManagerApi','account',payload);
  if (shared) return shared;
  const done=trackForeground();
  return callGasApi('eventManagerApi','account',payload).then(value=>{done(false);return value;},
    error=>{done(true);throw error;}).finally(()=>{
    if (op==='readNotifications') {
      for (const kind of ['home','profile','notifications']) invalidateRoute(kind,'settled');
      scheduleBackground();
    }
  });
}

function startBackground(kinds,refresh) {
  const started=performance.now(), session=accountEpoch;
  const path=kinds.join('+');
  const marker={};
  runningBackground.add(marker);
  lastSkip='';
  if (refresh && refreshNotice) refreshNotice.hidden=false;
  let slowed=false;
  const watchdog=window.setTimeout(()=>{
    if (session===accountEpoch) {
      slowed=true;
      lowerBackgroundLimit('background-timeout');
    }
  },6000);
  for (const kind of kinds) {
    warmIntent.delete(kind);
    warmAttempts.set(kind,Date.now());
  }
  routeDiagnostic('prefetch/start',path,'inFlight='+runningBackground.size+' waitMs='+(Date.now()-queuedAt));
  const kind=kinds[0];
  const params=kind==='home'?{}:warmRoutes[kind];
  const run=(refresh || !prefetchBatch) && params
    ? fetchRoute(params,kind==='profile',true).then(result=>[result])
    : fetchBundle(kinds);
  run.then(results=>{
    if (session!==accountEpoch) return;
    const elapsed=performance.now()-started;
    if (!slowed && (elapsed>3500 || results.some(({packet})=>packet?.reason==='error'))) {
      lowerBackgroundLimit(elapsed>3500?'background-slow':'background-error');
    }
    results.forEach(({packet,id},i)=>{
      if (packet?.deferred && packet.reason==='access') {
        handleBackgroundAccess(session);
        return;
      }
      const name=kinds[i];
      if (packet?.deferred || !packet || !routeMemory.has(name)) {
        if (packet?.reason==='budget') warmAttempts.delete(name);
        routeDiagnostic('prefetch/skip',name,packet?.reason || 'obsolete');
        return;
      }
      if (refresh) applyRevalidation(refresh,packet);
      routeDiagnostic('prefetch/complete',name,Math.round(elapsed)+'ms inFlight='+runningBackground.size+
        ' crossRoute='+(cachedRouteKind(current)!==name));
      logRouteSample(id+'-'+name,name+'-prefetch','background',{apiMs:elapsed,chars:JSON.stringify(packet).length,parallel:backgroundLimit});
    });
  }).catch(()=>{if(!slowed && session===accountEpoch) lowerBackgroundLimit('background-error');})
    .finally(()=>{
      window.clearTimeout(watchdog);
      if (refresh?.turn===version && refreshNotice) refreshNotice.hidden=true;
      runningBackground.delete(marker);
      scheduleBackground();
    });
}

function warmNextRoute() {
  if (!prefetchEnabled || !lastHomeViewer || !profileScope || !warmIntent.size && !refreshQueue.size) return;
  const now=Date.now();
  if (now-lastWorkEvent>=30000) {
    warmIntent.clear();
    refreshQueue.clear();
    candidateSince.clear();
    queuedAt=0;
    return;
  }
  const reason=backgroundSkip();
  if (reason) {
    if (reason!==lastSkip) routeDiagnostic('prefetch/skip','scheduler',reason+' inFlight='+runningBackground.size);
    lastSkip=reason;
    // Outstanding foreground/mutation work wakes the scheduler on completion.
    const retry=reason==='peak'?profilePrefetchDelay_()+20:
      reason==='backoff'?backgroundBackoff-now:reason==='interaction'?750:0;
    if (retry>0 && now+retry-lastWorkEvent<30000) scheduleBackground(retry);
    return;
  }
  while (runningBackground.size<backgroundLimit) {
    for (const [kind,task] of refreshQueue) {
      if (task.turn!==version || routeMemory.get(kind)?.at!==task.cached.at) refreshQueue.delete(kind);
    }
    const refresh=Array.from(refreshQueue.values()).find(task=>!pendingForKind(task.kind));
    if (refresh) {
      refreshQueue.delete(refresh.kind);
      startBackground([refresh.kind],refresh);
      continue;
    }
    const next={roomForm:'calendar',calendar:'roomForm',profile:'notifications'}[cachedRouteKind(current)];
    const kinds=warmCandidates().map((kind,index)=>{
      if (!warmIntent.has(kind)) return null;
      if (readRouteCache(kind)) {warmIntent.delete(kind);candidateSince.delete(kind);return null;}
      if (pendingForKind(kind)) return null;
      if (now-(warmAttempts.get(kind)||0)<=30000) {warmIntent.delete(kind);return null;}
      const since=candidateSince.get(kind) ?? now;
      candidateSince.set(kind,since);
      const score=-index*2+Math.min(6,routeUses.get(kind)||0)+
        (next===kind?1:0)+(now-since)/10000-Math.min(2,(routeCosts.get(kind)||0)/32000);
      return {kind,score};
    }).filter(Boolean).sort((a,b)=>b.score-a.score).map(job=>job.kind);
    if (!kinds.length) {
      if (!runningBackground.size) queuedAt=0;
      break;
    }
    startBackground(kinds.slice(0,prefetchBatch?2:1));
  }
}

function scheduleBackground(delay=150) {
  if (!prefetchEnabled || !lastHomeViewer || !profileScope || warmTimer!==null || idleScheduled || document.hidden ||
      !warmIntent.size && !refreshQueue.size || Date.now()-lastWorkEvent>=30000) return;
  if (typeof window.setTimeout!=='function') return;
  if (!queuedAt) queuedAt=Date.now();
  const session=accountEpoch;
  warmTimer=window.setTimeout(()=>{
    warmTimer=null;
    if (!window.requestIdleCallback) return warmNextRoute();
    idleScheduled=true;
    window.requestIdleCallback(()=>{
      idleScheduled=false;
      if (session===accountEpoch) warmNextRoute();
      else scheduleBackground();
    },{timeout:500});
  },delay);
}

function scheduleProfileWarmup(viewer) {
  const scope=profileMemoryScope_(viewer);
  if (!prefetchEnabled || !scope || scope!==profileScope || Object.keys(current).length) return;
  const first=!lastHomeViewer;
  lastHomeViewer=viewer;
  lastWorkEvent=Date.now();
  for (const kind of warmCandidates()) {
    if (!pendingForKind(kind) && !readRouteCache(kind)) warmIntent.add(kind);
  }
  if (first) {
    const session=accountEpoch;
    requestAnimationFrame(()=>{if (session===accountEpoch) scheduleBackground(1500);});
  } else {
    scheduleBackground();
  }
}

document.addEventListener?.('visibilitychange',()=>{
  if (document.hidden) {
    warmIntent.clear();
    refreshQueue.clear();
    for (const kind of routeMemory.keys()) invalidateRoute(kind,'hidden');
    return;
  }
  if (!Object.keys(current).length && lastHomeViewer) scheduleProfileWarmup(lastHomeViewer);
});

function observeForegroundInput(doc) {
  const record=event=>{
    if (!event.isTrusted) return;
    lastForegroundInput=lastWorkEvent=Date.now();
    scheduleBackground();
  };
  doc.addEventListener?.('pointerdown',record,true);
  doc.addEventListener?.('keydown',record,true);
}

observeForegroundInput(document);

function trackPageEdits(doc) {
  const edits = new Map();
  const value = control => ['radio','checkbox'].includes(control.type) ? control.checked : control.value;
  const visible = control => control.isConnected && control.getClientRects().length > 0;
  const track = event => {
    const control = event.target;
    if (!event.isTrusted || control.hasAttribute?.('data-oam-autosave') || !control.matches?.('input, select, textarea') || control.readOnly || control.disabled ||
        ['hidden','search','submit','reset','button'].includes(control.type)) return;
    if (!control.closest('form, dialog, [role="dialog"], #editBox') &&
        (!control.closest('#app') || control.closest('.filters, .search-box'))) return;
    for (const item of edits.keys()) if (!item.isConnected) edits.delete(item);
    edits.set(control,value(control));
  };
  doc.addEventListener('input',track,true);
  doc.addEventListener('change',track,true);
  doc.addEventListener('reset',event=>{
    for (const item of edits.keys()) if (event.target.contains(item)) edits.delete(item);
  });
  return {
    dirty:()=>Array.from(edits).some(([control,draft])=>visible(control) && value(control) === draft),
    clear:()=>edits.clear(),
  };
}
function attach(child) {
  if (child !== frame?.contentWindow) return;
  themePreference.apply(child.document);
  if (appChrome && themePreference.bind) child.oamBindThemeControl=themePreference.bind;
  child.oamQueuePeakWrite=(submit,onPhase)=>{
    const session=accountEpoch;
    return queuePeakWrite_(()=>{
      if (session!==accountEpoch) {
        throw Object.assign(Error('ログイン状態が変更されました。'),{code:'MUTATION_REJECTED'});
      }
      return submit();
    },onPhase);
  };
  child.oamTentativeVotes = shellTentativeVotes;
  child.oamRoomCancellations=shellRoomCancellations;
  child.oamBindRoomBooking=render=>shellRoomBooking.bind(render);
  child.oamBackgroundAutoSaves=shellAutoSaves;
  child.oamUpdateMutationViewer=viewer=>{
    if (child===frame?.contentWindow && !frame.hidden) setProfileScope(profileMemoryScope_(viewer));
  };
  child.oamClearMutationSession=()=>{
    if (child===frame?.contentWindow) {
      appChrome?.update(null);
      setProfileScope('');
      child.oamClearSessionReads?.();
    }
  };
  child.oamFirstRead = frame.firstRead;
  delete frame.firstRead;
  child.google = {script:{get run(){return google.script.run;}}};
  if (window.oamTransport) child.oamTransport=window.oamTransport;
  child.oamNavigate = navigate;
  child.oamScheduleWarmup = scheduleProfileWarmup;
  child.oamRouteReady = frame.routeReady;
  if (appChrome) {
    child.oamSetUnread=(email,count)=>{
      if (child===frame?.contentWindow && !frame.hidden) appChrome.setUnread(email,count);
    };
  }
  child.oamReportAssetFailure = () => {
    if (child===frame?.contentWindow) window.oamReportAssetFailure?.();
  };
  child.oamProfileWrite = (endpoint,action,payload)=>{
    const kinds=affectedDisplayRoutes(endpoint,action,payload);
    if (!kinds.length) return null;
    if (kinds.includes('profile')) profileWrites++;
    for (const kind of kinds) invalidateRoute(kind);
    return ()=>{
      if (kinds.includes('profile')) profileWrites--;
      for (const kind of kinds) invalidateRoute(kind,'settled');
      scheduleBackground();
    };
  };
  child.oamSharedRead=(endpoint,action,payload)=>{
    if (child===frame?.contentWindow && !frame.hidden) return readShared(endpoint,action,payload);
    return null;
  };
  child.oamTrackRequest=()=>{
    if (child===frame?.contentWindow && !frame.hidden) return trackForeground();
    return null;
  };
  child.oamGo = url => {
    const params = routeParams(url);
    if (params) navigate(params);
    else window.top.location.assign(url);
  };
  const doc = child.document;
  observeForegroundInput(doc);
  frame.edits = trackPageEdits(doc);
  const eventLink=event=>event.target.closest?.('a[href]');
  for (const type of ['pointerdown','focusin','contextmenu']) {
    doc.addEventListener(type,event=>addEntrySettings(eventLink(event)),true);
  }
  doc.addEventListener('click', event => {
    const link=eventLink(event);
    if (!link || link.hasAttribute('download') || link.getAttribute('href')?.startsWith('#')) return;
    addEntrySettings(link);
    if (event.defaultPrevented || event.button || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
        link.target==='_blank') return;
    const dest=internalDestination(link.href);
    if (!dest) return;
    event.preventDefault();
    if (link.hasAttribute('data-oam-home') && homePending) return;
    const params=link.hasAttribute('data-oam-home')?{}:routeSettings(Object.fromEntries(dest.searchParams));
    return navigate(params,true,false,{anchor:dest.hash.slice(1)});
  });
}
function logRouteSample(requestId,action,op,metrics) {
  if (!perfVisit) return;
  console.info('[OAM SAMPLE] '+JSON.stringify({
    requestId,entryMode,assetMode:assetRelease?'pinned':'inline',build:entryMode+'-'+(prefetchEnabled?'prefetch-on':'prefetch-off'),action,op,visit:perfVisit,...metrics
  }));
}

function display(packet, started, traceId = 'initial', restore = 0) {
  const log = () => console.info('[OAM PERF] route/frame ['+traceId+']: '+Math.round(performance.now()-started)+' ms');
  const turn=version;
  updateProfileScope(packet);
  packet=patchCancelledProfile(packet);
  if (packet.firstRead?.action==='getMemberCalendarMonth' && (packet.roomCancellationEpoch || 0)!==roomCancellationEpoch) {
    packet={...packet,firstRead:null};
  }
  const boot=packet.page==='activity' ? JSON.parse(packet.data.boot) : null;
  const kind=cachedRouteKind(current);
  const needsCache=kind && !packet.cacheVisit && !packet.inlineFallback;
  const seedAfterPaint=needsCache && !lastHomeViewer;
  const entryEpoch=cacheEpochs.get(kind)||0, entryScope=profileScope;
  if (needsCache && !seedAfterPaint && !routeMemory.has(kind)) storeRoute(packet,kind,'navigation');
  let signaled=false;
  const routeReady=mode=>{
    if (signaled || turn!==version || mode!==(boot?.mode || kind)) return;
    signaled=true;
    if (seedAfterPaint) requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if (entryScope===profileScope && entryEpoch===(cacheEpochs.get(kind)||0) && !routeMemory.has(kind)) {
        storeRoute(packet,kind,'navigation');
      }
    }));
    if (routeAnchor && visualTab!=='activities' && frame && !frame.hidden) scrollRouteAnchor(frame.contentWindow,routeAnchor);
    if (!perfVisit) return;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if (turn!==version) return;
      performance.mark('oam:'+mode+':ready');
      const op=packet.cacheVisit || 'first-read';
      routeDiagnostic('route/ready',mode,op+' '+Math.round(performance.now()-started)+'ms');
      logRouteSample(traceId+'-ready',mode,op,{readyMs:performance.now()-started});
    }));
  };
  appChrome?.update(packet.chrome);
  if (packet.inlineFallback) {
    console.info('[OAM PERF] assets/fallback '+(packet.fallbackReason || 'release-mismatch'));
    assetRelease='';
    pendingRoutes.clear();
    pendingShared.clear();
    templates.clear();
    routeMemory.clear();
  }
  if (packet.template) templates.set(packet.page,{html:packet.template,jsonFields:packet.jsonFields});
  if (boot && frame) frame.contentWindow.oamRouteReady=routeReady;
  if (!packet.inlineFallback && boot && frame?.contentWindow.oamRenderActivity?.(boot, packet.firstRead)) {
    frame.edits?.clear();
    statusBox.hidden = true;
    frame.hidden = false;
    frame.contentWindow.scrollTo?.(0,restore);
    log();
    return;
  }
  const template = templates.get(packet.page);
  if (!template) throw Error('画面を取得できませんでした。');
  const html = template.jsonFields
    ? bindProtectedTemplate_(template.html,template.jsonFields,packet.data)
    : template.html.replace(/__OAM_DATA_([a-z_]+)__/g, (_, key) => String(packet.data[key]));
  const next = document.createElement('iframe');
  next.firstRead = packet.firstRead;
  next.routeReady = routeReady;
  next.title = 'OVER ALL MUSIC';
  const watch=template.jsonFields ?
    ';document.addEventListener("error",function(e){if(e.target.hasAttribute?.("data-oam-asset"))oamReportAssetFailure()},true)' : '';
  const visualHtml = appChrome && packet.chrome ? html.replace(/<html\b/i,'$& data-oam-visual data-oam-visual-tab="'+visualTab+'"') : html;
  next.srcdoc = visualHtml.replace('<!-- OAM_HOME_LINK -->',()=>homeLink)
    .replace(/<head\b[^>]*>/i, tag => tag + firstSurface + navStyles + '<script>parent.attach(window)'+watch+'<'+ '/script>');
  next.onload = () => {
    if (next !== frame) return;
    if (!routeAnchor || !signaled) next.contentWindow.scrollTo?.(0,restore);
    log();
  };
  if (frame) {
    shellTentativeVotes.clearViews();
    shellMutations.clearViews();
    shellAutoSaves.clearViews();
    frame.remove();
  }
  frame = next;
  statusBox.hidden = true;
  const viewport=document.getElementById('routeViewport');
  (viewport?.append ? viewport : document.body).append(next);
}
function revalidateRoute(kind,cached,turn) {
  if (!lastHomeViewer) return;
  lastWorkEvent=Date.now();
  refreshQueue.set(kind,{kind,cached,turn});
  scheduleBackground();
}

function applyRevalidation({turn,kind,cached},packet) {
  if (turn!==version || !frame) return;
  if (routePacketScope(packet)!==cached.scope || packet.page==='maintenance') return;
  routeDiagnostic('route/revalidated',kind);
  if (packet.firstRead?.response===cached.packet.firstRead?.response) {
    if (routeStaleNotice) routeStaleNotice.hidden=true;
    return;
  }
  if (frame.edits?.dirty()) return;
  const reply=JSON.parse(packet.firstRead?.response || '{}');
  if (kind==='calendar' && reply.ok) {
    frame.contentWindow.oamApplyCalendarSnapshot?.(reply.data);
    if (routeStaleNotice) routeStaleNotice.hidden=true;
  }
  if (kind==='home' && reply.ok && frame.contentWindow.oamApplyHomeSnapshot?.(reply.data)) {
    if (routeStaleNotice) routeStaleNotice.hidden=true;
  }
  // Profile, form and editor snapshots are for the next visit. Keep live drafts in place.
}

async function navigate(p, push = true, initial = false, focus = {}) {
  const visibleFrame = frame && !frame.hidden;
  const extraDirty = visibleFrame && frame.edits?.dirty();
  if (visibleFrame && (frame.contentWindow.oamCanLeave
    ? !frame.contentWindow.oamCanLeave(extraDirty)
    : extraDirty && !window.confirm('未保存の変更を破棄しますか？'))) {
    if (!push) google.script.history.replace(null, historySettings(current));
    return;
  }
  refreshQueue.clear();
  if (refreshNotice) refreshNotice.hidden=true;
  if (routeStaleNotice) routeStaleNotice.hidden=true;
  lastForegroundInput=lastWorkEvent=Date.now();
  const turn = ++version, started = initial ? entryStarted : performance.now();
  const traceId = Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  if (frame && !frame.hidden) {
    if (scrollPositions.size >= 20) scrollPositions.delete(scrollPositions.keys().next().value);
    scrollPositions.set(routeKey(current), frame.contentWindow.scrollY || 0);
  }
  if (push) google.script.history.push(null,historySettings(p));
  current = p;
  routeAnchor=focus.anchor || '';
  selectVisualTab(focus.tab || currentTab(p));
  const fallback=document.querySelector?.('#oamAssetFallback a');
  if (fallback) {
    const url=new URL(launch.base);
    url.search=new URLSearchParams({...historySettings(p),oamEntry:'embedded'});
    fallback.href=url.href;
  }
  if (frame) frame.hidden = true;
  const labels = {profile:'マイページ',member_schedule:'予約カレンダー',room_review:'ウィホ管理',room_schedule_settings:'短縮日・予約時間設定',activity_form:'申込フォーム',director_admin:'部長管理',admin:'管理画面',activity_fields:'フォーム設定'};
  const isHome = Object.keys(p).length === 0;
  homePending = isHome;
  document.getElementById('title').textContent = isHome ? 'ホーム' :
    labels[p.page] || (p.type === 'room' ? 'ウィホ予約申請' : '活動・申込管理');
  retry.hidden = true;
  const loading=document.getElementById('routeLoading');
  document.getElementById('error').textContent = '';
  requestAnimationFrame(() => {
    if (turn !== version) return;
    const elapsed = Math.round(performance.now()-started);
    console.info('[OAM PERF] route/feedback ['+traceId+']: '+elapsed+' ms');
    logRouteSample(traceId+'-feedback','route',isHome?'home':'feedback',{feedbackMs:elapsed});
    if (isHome) console.info('[OAM PERF] route/home-shell ['+traceId+']: '+elapsed+' ms');
  });
  try {
    const key=routeKey(p), kind=cachedRouteKind(p);
    if (kind) routeUses.set(kind,(routeUses.get(kind)||0)+1);
    const cached=readRouteCache(kind,true);
    if (cached) {
      const {age,stale}=cached;
      const packet={...cached.packet,cacheVisit:cached.source==='prefetch'?'prefetch-hit':'cache-hit'};
      if (kind==='home' && age>=routeCachePolicy.notifications.expiry && packet.firstRead) {
        const reply=JSON.parse(packet.firstRead.response);
        delete reply.data.inbox;
        packet.firstRead={...packet.firstRead,response:JSON.stringify(reply)};
      }
      if (packet.firstRead && kind==='profile') {
        packet.firstRead={...packet.firstRead,profileCache:{stale,at:cached.at}};
      }
      routeDiagnostic('cache/hit',kind,packet.cacheVisit);
      routeDiagnostic('cache/age',kind,age+'ms');
      if (kind==='profile') console.info('[OAM PERF] profile/cache hit'+(stale?' stale':''));
      loading.hidden=true;
      display(packet,started,traceId,push?0:scrollPositions.get(key));
      if (routeStaleNotice) routeStaleNotice.hidden=!stale;
      if (stale) revalidateRoute(kind,cached,turn);
      if (isHome && lastHomeViewer) scheduleProfileWarmup(lastHomeViewer);
      return;
    }
    statusBox.hidden = false;
    if (loading.dataset) loading.dataset.shape=kind || (focus.tab==='activities' || !isHome?'list':'home');
    loading.hidden=false;
    routeDiagnostic('cache/miss',kind || 'other');
    if (kind==='profile') console.info('[OAM PERF] profile/cache '+(pendingRoutes.has(key)?'join':'miss'));
    const joinedWarmup=runningBackground.size>0 && pendingRoutes.has(key);
    let result;
    try { result=await fetchRoute(p,false,false,initial); }
    catch (err) {
      if (!joinedWarmup || turn!==version) throw err;
      result=await fetchRoute(p);
    }
    if (turn!==version) return;
    if (result.obsolete || result.packet.deferred) {
      if (result.packet?.reason==='access') {
        setProfileScope('');
        appChrome?.update(null);
      }
      result=await fetchRoute(p);
    }
    if (result.obsolete || result.packet?.deferred) return;
    const {packet,id}=result;
    if (turn!==version || !packet) return;
    console.info('[OAM PERF] route/api ['+id+']: '+Math.round(performance.now()-started)+' ms');
    const route=p.page || (p.type==='room'?'room-form':'home');
    logRouteSample(id+'-route','route',/^[a-zA-Z0-9_-]{1,50}$/.test(route)?route:'other',{apiMs:performance.now()-started});
    display(packet,started,id,push ? 0 : scrollPositions.get(key));
  } catch (err) {
    if (turn !== version) return;
    statusBox.hidden = false;
    document.getElementById('error').textContent = err.message;
    document.getElementById('routeLoading').hidden = true;
    retry.hidden = false;
  } finally {
    if (turn === version) {homePending = false;scheduleBackground();}
  }
}
window.addEventListener?.('pagehide',event=>{
  if (event.persisted) setProfileScope('');
});
window.addEventListener?.('pageshow',event=>{
  if (event.persisted) {
    if (frame) frame.hidden=true;
    navigate(current,false);
  }
});
retry.onclick = () => navigate(current,false);
google.script.history.setChangeHandler(event => navigate(routeSettings(event.location.parameter || {}),false));
if (launch.initial) {
  selectVisualTab(currentTab(current));
  display(launch.initial,entryStarted,launch.traceId);
}
if (launch.fallbackReason) console.info('[OAM PERF] entry/fallback '+launch.fallbackReason);
if (perfVisit || !launch.initial) {
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    if (perfVisit) {
      performance.mark('oam:shell:ready');
      const paints=Object.fromEntries((performance.getEntriesByType?.('paint') || []).map(entry=>[entry.name,entry.startTime]));
      logRouteSample(launch.traceId+'-shell','entry','shell',{
        frameMs:performance.now()-entryStarted,firstPaintMs:paints['first-paint'],
        firstContentfulPaintMs:paints['first-contentful-paint']
      });
    }
    if (!launch.initial && version===0) navigate(current,false,true);
  }));
}

