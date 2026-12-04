const oamRouteData = JSON.parse(document.getElementById("oam-route-data").textContent);
const launch = oamRouteData.initial;
function oamRpcMessage(action, payload, traceId) {
  return {version:1,action,payload,traceId};
}

// An adapter's call(method, args) returns the unmodified, versioned response.
// Only a trusted bootstrap can install an adapter. The default uses HTML Service.
function invokeOamTransport_(method, ...args) {
  return new Promise((resolve,reject)=>{
    const adapter=typeof window!=='undefined' && window.oamTransport;
    if (adapter) {
      resolve(adapter.call(method,args));
    } else {
      google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[method](...args);
    }
  });
}

function sendGasApi(endpoint, action, payload) {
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
function callGasApi(endpoint, action, payload) {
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
    || (action === 'account' && ['home','profile','applications','payments','notifications','me','joins'].includes(payload.op))
    || (action === 'bands' && ['list','manage'].includes(payload.op))
    || (action === 'activityBoard' && ['manage','timetable','download'].includes(payload.op))
    || (action === 'ops' && ['stats','attendance','catalog','payments','liveList','billingInputs','billingPreview'].includes(payload.op))
    || (action === 'domainMaintenance' && ['finance','rooms','published'].includes(payload.op))
    || (action === 'account' && payload.op === 'directors')
    || (action === 'developerMaintenance' && payload.op === 'get')
    || ['oversightBundle','oversightRecords','roomReception'].includes(action);
  if (!read) {
    pendingGasReads.clear();
    if (typeof window !== 'undefined') window.oamInvalidateDisplayCache?.();
    pendingGasWrites++;
    const finish=typeof window !== 'undefined' ? window.oamProfileWrite?.(endpoint,action,payload) : null;
    return sendGasApi(endpoint, action, payload).finally(() => {
      pendingGasWrites--;
      finish?.();
    });
  }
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
    || (typeof polishRecordDrafts !== 'undefined' && polishRecordDrafts.size)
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
    const timeout=host.setTimeout(()=>unknown(task),timeoutMs);
    try {
      const result=await task.operation.reconcile(task.input);
      if (windowActive(task) && unsettled(task) && !accept(task,result)) unknown(task);
    } catch (_) {
      unknown(task);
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
    submit(owner,operation) {
      if (!owner || owner!==scope) return Promise.resolve(null);
      const {entityKey,idempotencyKey:key,revision}=operation;
      if (!entityKey || !key || typeof operation.confirm!=='function') throw Error('Invalid background mutation');
      const previous=tasks.get(key);
      if (previous && previous.state.status!=='failed') return previous.completion;
      let resolve;
      const completion=new Promise(done=>{resolve=done;});
      const task={scope,key,entityKey,operation,completion,resolve,started:false,
        input:Object.freeze({idempotencyKey:key,revision}),
        state:{status:'pending',queued:true,checking:false,message:''}};
      tasks.set(key,task);
      writes.push(task);
      publish(task);
      pumpWrites();
      return completion;
    },
    check(owner,key) {
      if (owner && owner===scope && tasks.has(key)) verify(tasks.get(key));
    },
    summary
  };
}

function createRoomCancellationActions(manager,send,onConfirmed=()=>{}) {
  const key=id=>'room:'+id+':cancel';
  const confirmed=(id,result)=>result?.id===id && result.status==='Cancelled' && result.cancelled===true;
  return {
    visibleRooms(scope,rooms) {
      return rooms.filter(room=>manager.state(scope,key(room.id))?.status!=='success');
    },
    bind(scope,reservation,render) {
      const id=reservation.id, idempotencyKey=key(id);
      const mutationActor=scope ? JSON.parse(scope)[0] : undefined;
      manager.observe(scope,idempotencyKey,render);
      return {
        start:()=>manager.submit(scope,{
          entityKey:'room:'+id,idempotencyKey,revision:reservation.revision,priority:1,
          // Room_DB already implements cancellation idempotency by owner and reservation ID.
          execute:({revision})=>send({op:'cancelRoom',id,revision,mutationActor}),
          reconcile:()=>send({op:'roomCancellationStatus',id,mutationActor}),
          confirm:result=>confirmed(id,result),
          isDefiniteFailure:error=>['ROOM_CANCEL_REJECTED','ROOM_CANCEL_STALE','MUTATION_REJECTED'].includes(error?.code),
          successMessage:result=>result.ownCancellation?'予約を取り消しました。':'予約は取消済みです。',
          unknownMessage:'取消結果を確認できません。状況を再確認してください。',
          onSuccess:result=>onConfirmed(scope,result)
        }),
        check:()=>manager.check(scope,idempotencyKey)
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
          if (!live(buffer) || buffer.status==='failed' || buffer.status==='unknown' || buffer.status==='checking') return;
          const draft=buffer.drafts.get(id), next={...draft?.patch,...patch};
          if (!buffer.batch && adapter.matches(buffer.base,id,next)) buffer.drafts.delete(id);
          else buffer.drafts.set(id,{patch:next,due:Math.max(draft?.due || 0,Date.now()+(typing?textDelay:toggleDelay))});
          if (!buffer.batch) buffer.status=buffer.drafts.size?'pending':'';
          unsent(buffer);
          render(buffer);
          schedule(buffer);
        },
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
  if (!viewer?.email || (!viewer.member && !viewer.roles?.includes('director'))) return '';
  return JSON.stringify([viewer.email,!!viewer.member,!!viewer.developer,[...(viewer.roles||[])].sort()]);
}

function profileWriteAffectsMemory_(endpoint,action,payload) {
  if (endpoint==='roomApi') return ['submitRoomApplication','applyReviewBatchDirect'].includes(action);
  if (action==='account') return ['saveProfile','addDirector','readNotifications'].includes(payload.op);
  if (action==='ops') return ['saveFees','savePayment','savePayments','saveLive','billingConfirm'].includes(payload.op);
  if (action==='domainMaintenance') return ['book','cancelBooking','saveFinance'].includes(payload.op);
  if (action==='polish') return ['recordsBatch','bandsBatch','bandRoomRepair','manualRoster'].includes(payload.op);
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
  home:{fresh:10000,expiry:45000},
  profile:{fresh:10000,expiry:120000},
  calendar:{fresh:10000,expiry:45000},
  roomForm:{fresh:30000,expiry:90000}
};

function routePacketScope(packet) {
  if (packet.chrome?.scope || packet.viewerScope) return packet.chrome?.scope || packet.viewerScope;
  return packet.page==='activity' ? profileMemoryScope_(JSON.parse(packet.data.boot).account) : '';
}

function routeCacheDeadline(packet,kind,at) {
  const expires=at+routeCachePolicy[kind].expiry;
  if (kind!=='home' || !packet.firstRead) return expires;
  const editions=JSON.parse(packet.firstRead.response).data?.dashboard?.editions || [];
  return editions.reduce((deadline,edition)=>Number.isFinite(edition.nextChangeAt)
    ? Math.min(deadline,edition.nextChangeAt) : deadline,expires);
}

function affectedDisplayRoutes(endpoint,action,payload) {
  if (endpoint==='roomApi') {
    return ['submitRoomApplication','applyReviewBatchDirect','saveRoomScheduleDays'].includes(action)
      ? ['calendar','roomForm','profile'] : [];
  }
  if (action==='account' && payload.op==='readNotifications') return ['home','profile'];
  if (action==='account' && payload.op==='saveProfile') return ['profile'];
  if (action==='ops' && ['savePayments','savePayment','saveFees','billingConfirm'].includes(payload.op)) return ['profile'];
  if (action==='polish' && ['bandsBatch','bandRoomRepair'].includes(payload.op) || action==='bands' && payload.op==='save') {
    return ['profile','calendar','roomForm'];
  }
  if (action==='saveRoomReception') return ['home','roomForm'];
  if (['saveDepartment','roster','developerMaintenance'].includes(action) ||
      action==='account' && payload.op==='addDirector') return ['home','profile','calendar','roomForm'];
  if (['submit','saveEdition','deleteEdition','saveRecord','saveSchema'].includes(action) ||
      action==='polish' && payload.op==='recordsBatch' ||
      action==='activityBoard' && payload.op==='save' ||
      action==='tentativeAttendance' && ['create','setOpen'].includes(payload.op)) return ['home','profile'];
  return profileWriteAffectsMemory_(endpoint,action,payload)?['profile']:[];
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
  host.replaceChildren(status('通知を読み込んでいます…','status'));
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

function createAppChrome_(go) {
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
    renderAccountInbox_(host,(op,fields)=>callGasApi('eventManagerApi','account',{...fields,op}),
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
      for (const tab of tabs.querySelectorAll('[data-tab]')) {
        if (tab.dataset.tab===key) tab.setAttribute('aria-current','page');
        else tab.removeAttribute('aria-current');
      }
    },
  };
}

const templates = new Map(), pendingRoutes = new Map(), scrollPositions = new Map();
const shellTentativeVotes = createTentativeVoteQueue(payload => sendGasApi('eventManagerApi','tentativeAttendance',payload),window);
const shellMutations=createGlobalMutationManager(window,{onChange:renderMutationStatus});
const backgroundSend=(action,payload)=>sendGasApi('eventManagerApi',action,payload);
const shellRoomCancellations=createRoomCancellationActions(shellMutations,
  payload=>backgroundSend('account',payload),applyRoomCancellation);
const shellAutoSaves=createBackgroundAutoSaves(shellMutations,window,backgroundSend,{
  deferMs:profilePrefetchDelay_,
  onCommit:key=>{ if (key.startsWith('payments:')) invalidateProfile(); }
});
let roomCancellationEpoch=0;
const statusBox = document.getElementById('status'), retry = document.getElementById('retry');
let current = launch.params, frame, version = 0, homePending = false;
const profileParams={page:'profile'};
const routeKey=params=>JSON.stringify(Object.entries(params).sort());
const profileKey=routeKey(profileParams);
const routeMemory=new Map(), cacheEpochs=new Map(), warmAttempts=new Map(), routeUses=new Map();
const warmRoutes={profile:profileParams,calendar:{page:'member_schedule'},roomForm:{type:'room'}};
let warmingRoute=false, lastHomeViewer, lastForegroundInput=-Infinity;
const prefetchEnabled=launch.prefetch===true;
const perfVisit=launch.visit;
const entryStarted=Number.isFinite(window.oamEntryStarted)?window.oamEntryStarted:performance.now();
const entryMode=launch.entryMode || 'embedded';
const appChrome=launch.appUx===true ? createAppChrome_(activateChromeRoute) : null;
let routeAnchor='', visualTab='';
let assetRelease=launch.assetRelease || '';
let profileScope='', accountEpoch=0, warmTimer=null;
let profileWrites=0;
const homeHref = new URL(launch.base).href.replace(/&/g,'&amp;').replace(/"/g,'&quot;');
const homeLink = '<a data-oam-home href="'+homeHref+'" target="_top">ホームへ戻る</a>';
const navStyles = '<style>'+
  '.oam-account-nav{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:4px 14px;text-align:right}'+
  '.oam-room-account-nav{padding:4px 20px}'+
  '.oam-account-nav>a:not([hidden]),.oam-account-nav>#homeLink:not([hidden]){display:inline-flex;align-items:center;box-sizing:border-box;min-height:44px;padding:7px 0;border:0;color:#285d73;font:400 13px/1.5 var(--font-ui,sans-serif);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:4px;white-space:nowrap}'+
  '.oam-account-nav>a:focus-visible{outline:3px solid #88bdd8;outline-offset:3px}'+
  '</style>';
function gas(method, ...args) {
  return invokeOamTransport_(method,...args);
}
function routeParams(url) {
  const base = new URL(launch.base), dest = new URL(url, base);
  return dest.origin === base.origin && dest.pathname === base.pathname && !dest.hash ? Object.fromEntries(dest.searchParams) : null;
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
  routeDiagnostic('cache/invalidate',kind,reason);
}
function invalidateProfile() { invalidateRoute('profile'); }

function storeRoute(packet,kind,source) {
  if (!prefetchEnabled || !kind || packet.inlineFallback || !profileScope ||
      routePacketScope(packet)!==profileScope || (kind==='profile' && profileWrites)) return;
  if (packet.firstRead ? !JSON.parse(packet.firstRead.response).ok : kind!=='roomForm') return;
  const at=Date.now(), expiry=routeCacheDeadline(packet,kind,at);
  if (expiry<=at) return;
  const month=kind==='calendar'?new Date(at+9*3600000).toISOString().slice(0,7):'';
  const payload=packet.firstRead?.payload;
  if (month && (!payload || Number(month.slice(0,4))!==payload.year || Number(month.slice(5))-1!==payload.month)) return;
  routeMemory.set(kind,{packet,scope:profileScope,at,expiry,source,month});
}
function readRouteCache(kind) {
  const entry=routeMemory.get(kind);
  if (!entry || entry.scope!==profileScope || (kind==='profile' && profileWrites)) return null;
  const age=Date.now()-entry.at;
  const stale=age>=routeCachePolicy[kind].fresh;
  if (entry.expiry<=Date.now() || (stale && profilePrefetchDelay_()) ||
      (kind==='calendar' && entry.month!==new Date(Date.now()+9*3600000).toISOString().slice(0,7))) {
    routeMemory.delete(kind);
    routeDiagnostic('cache/expired',kind);
    return null;
  }
  return {...entry,age,stale};
}
function setProfileScope(scope) {
  if (scope===profileScope) return;
  profileScope=scope;
  accountEpoch++;
  routeMemory.clear();
  warmAttempts.clear();
  routeUses.clear();
  lastHomeViewer=null;
  pendingRoutes.clear();
  scrollPositions.clear();
  frame?.contentWindow.oamClearSessionReads?.();
  shellAutoSaves.setScope(scope);
  shellMutations.setScope(scope);
  shellTentativeVotes.clearSession();
}

function updateProfileScope(packet) {
  if (packet.chrome?.scope || packet.viewerScope || packet.page==='activity') {
    setProfileScope(routePacketScope(packet));
  } else if (packet.page==='maintenance') setProfileScope('');
}

function renderMutationStatus({pending,unknown},result) {
  const notice=document.getElementById('mutationNotice');
  window.clearTimeout?.(renderMutationStatus.timer);
  notice.className='';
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

function applyRoomCancellation(scope,result) {
  roomCancellationEpoch++;
  const profile=routeMemory.get('profile');
  if (profile?.scope===scope) profile.packet=patchCancelledProfile(profile.packet);
  invalidateRoute('calendar','cancel');
  if (profileScope===scope && frame && !frame.hidden) frame.contentWindow.oamRefreshAffectedRoom?.(result.date);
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
  const request=gas('getPageRoute',params,Array.from(templates.keys()),month,id,{
    profileWarmup:warmup,profileWarmupDetails:false,background,diagnostics:!!perfVisit,
    prefetchScope:background?scope:'',roomFormShell:kind==='roomForm',assetRelease,initial,appUx:!!appChrome
  })
    .then(packet=>{
      if (session!==accountEpoch || epoch!==(cacheEpochs.get(kind)||0)) return {obsolete:true,id};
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

function backgroundSkip() {
  if (profilePrefetchDelay_()) return 'peak';
  if (document.hidden) return 'hidden';
  if (Date.now()-lastForegroundInput<750) return 'interaction';
  if (warmingRoute || profileWrites || pendingRoutes.size || shellMutations.summary().pending ||
      frame?.contentWindow.oamIsBusy?.()) return 'busy';
  return '';
}

function warmNextRoute() {
  const reason=backgroundSkip();
  const viewer=lastHomeViewer;
  if (reason) {
    routeDiagnostic('prefetch/skip','scheduler',reason);
    if (reason==='interaction' || reason==='busy') scheduleProfileWarmup(viewer);
    return;
  }
  if (!prefetchEnabled || !viewer || Object.keys(current).length || profileMemoryScope_(viewer)!==profileScope) return;
  const candidates=viewer.member?['profile','calendar','roomForm']:['profile'];
  candidates.sort((a,b)=>(routeUses.get(b)||0)-(routeUses.get(a)||0));
  const kind=candidates.find(key=>!readRouteCache(key) && Date.now()-(warmAttempts.get(key)||0)>30000);
  if (!kind) return;
  warmAttempts.set(kind,Date.now());
  warmingRoute=true;
  routeDiagnostic('prefetch/start',kind);
  const started=performance.now(), turn=version;
  fetchRoute(warmRoutes[kind],kind==='profile',true).then(({id,packet})=>{
    if (packet && !packet.deferred && routePacketScope(packet)===profileScope) {
      routeDiagnostic('prefetch/complete',kind,Math.round(performance.now()-started)+'ms');
      logRouteSample(id,kind+'-prefetch','background',{apiMs:performance.now()-started});
    } else routeDiagnostic('prefetch/skip',kind,packet?.reason || 'obsolete');
  }).catch(()=>routeDiagnostic('prefetch/skip',kind,'error')).finally(()=>{
    warmingRoute=false;
    if (turn===version) scheduleProfileWarmup(viewer);
  });
}

function scheduleProfileWarmup(viewer) {
  const turn=version, scope=profileMemoryScope_(viewer);
  if (!prefetchEnabled || !scope || scope!==profileScope || Object.keys(current).length || warmTimer!==null) return;
  lastHomeViewer=viewer;
  if (typeof window.setTimeout!=='function') return;
  requestAnimationFrame(()=>{
    if (turn!==version || warmTimer!==null) return;
    warmTimer=window.setTimeout(()=>{
      warmTimer=null;
      const run=()=>{if (turn===version) warmNextRoute();};
      if (window.requestIdleCallback) window.requestIdleCallback(run,{timeout:500});
      else run();
    },Math.max(1500,profilePrefetchDelay_()+20));
  });
}

document.addEventListener?.('visibilitychange',()=>{
  if (document.hidden) {for (const kind of routeMemory.keys()) invalidateRoute(kind,'hidden');return;}
  if (Object.keys(current).length===0) scheduleProfileWarmup(frame?.contentWindow.oamViewer?.());
});

function observeForegroundInput(doc) {
  const record=event=>{ if (event.isTrusted) lastForegroundInput=Date.now(); };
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
  child.oamTentativeVotes = shellTentativeVotes;
  child.oamRoomCancellations=shellRoomCancellations;
  child.oamBackgroundAutoSaves=shellAutoSaves;
  child.oamUpdateMutationViewer=viewer=>{
    if (child===frame?.contentWindow && !frame.hidden) setProfileScope(profileMemoryScope_(viewer));
  };
  child.oamClearMutationSession=()=>{
    if (child===frame?.contentWindow) {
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
    };
  };
  child.oamGo = url => {
    const params = routeParams(url);
    if (params) navigate(params);
    else window.top.location.assign(url);
  };
  const doc = child.document;
  observeForegroundInput(doc);
  frame.edits = trackPageEdits(doc);
  const linkParams = event => {
    const link = event.target.closest?.('a[href]');
    return link && !link.hasAttribute('download') ? routeParams(link.href) : null;
  };
  doc.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    const link = event.target.closest?.('a[data-oam-home]');
    if (link) {
      event.preventDefault();
      if (!homePending) return navigate({});
      return;
    }
    const p = linkParams(event);
    if (p) { event.preventDefault(); navigate(p); }
  });
}
function logRouteSample(requestId,action,op,metrics) {
  if (!perfVisit) return;
  console.info('[OAM SAMPLE] '+JSON.stringify({
    requestId,build:entryMode+'-'+(prefetchEnabled?'prefetch-on':'prefetch-off'),action,op,visit:perfVisit,...metrics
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
  if (!packet.cacheVisit && !packet.inlineFallback && !routeMemory.has(kind)) storeRoute(packet,kind,'navigation');
  let signaled=false;
  const routeReady=mode=>{
    if (signaled || turn!==version || mode!==(boot?.mode || kind)) return;
    signaled=true;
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
    assetRelease='';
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
    .replace(/<head\b[^>]*>/i, tag => tag + navStyles + '<script>parent.attach(window)'+watch+'<'+ '/script>');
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
function revalidateRoute(params,kind,cached,turn,delayed=false) {
  if (turn!==version) return;
  const reason=backgroundSkip();
  if (reason) {
    routeDiagnostic('prefetch/skip',kind,reason);
    if (reason==='interaction' && !delayed) window.setTimeout(()=>revalidateRoute(params,kind,cached,turn,true),760);
    return;
  }
  warmingRoute=true;
  fetchRoute(params,kind==='profile',true).then(({packet,id})=>{
    if (turn!==version || !packet || !frame) return;
    if (packet.deferred) {
      if (packet.reason==='access') {
        invalidateRoute(kind,'access');
        setProfileScope('');
        frame.hidden=true;
        navigate(params,false);
      }
      return;
    }
    if (routePacketScope(packet)!==cached.scope || packet.page==='maintenance') {
      display(packet,performance.now(),id);
      return;
    }
    routeDiagnostic('route/revalidated',kind);
    if (packet.firstRead?.response===cached.packet.firstRead?.response || frame.edits?.dirty()) return;
    const reply=JSON.parse(packet.firstRead?.response || '{}');
    if (kind==='calendar' && reply.ok) frame.contentWindow.oamApplyCalendarSnapshot?.(reply.data);
    if (kind==='home' && frame.contentWindow.oamCanLeave?.(false)) {
      display(packet,performance.now(),id,frame.contentWindow.scrollY || 0);
    }
    // Profile details may already be loading or edited. Its next visit uses the fresh packet.
  }).catch(()=>routeDiagnostic('prefetch/skip',kind,'refresh-error')).finally(()=>{warmingRoute=false;});
}

async function navigate(p, push = true, initial = false, focus = {}) {
  const visibleFrame = frame && !frame.hidden;
  const extraDirty = visibleFrame && frame.edits?.dirty();
  if (visibleFrame && (frame.contentWindow.oamCanLeave
    ? !frame.contentWindow.oamCanLeave(extraDirty)
    : extraDirty && !window.confirm('未保存の変更を破棄しますか？'))) {
    if (!push) google.script.history.replace(null, current);
    return;
  }
  if (warmTimer!==null) {
    window.clearTimeout(warmTimer);
    warmTimer=null;
  }
  const turn = ++version, started = initial ? entryStarted : performance.now();
  const traceId = Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  if (frame && !frame.hidden) {
    if (scrollPositions.size >= 20) scrollPositions.delete(scrollPositions.keys().next().value);
    scrollPositions.set(routeKey(current), frame.contentWindow.scrollY || 0);
  }
  if (push) google.script.history.push(null,p);
  current = p;
  routeAnchor=focus.anchor || '';
  selectVisualTab(focus.tab || currentTab(p));
  const fallback=document.querySelector?.('#oamAssetFallback a');
  if (fallback) {
    const url=new URL(launch.base);
    url.search=new URLSearchParams({...p,oamEntry:'embedded',...(!appChrome?{oamUi:'classic'}:{}),
      ...(perfVisit?{oamPerf:perfVisit}:{})});
    fallback.href=url.href;
  }
  if (frame) frame.hidden = true;
  const labels = {profile:'マイページ',member_schedule:'予約カレンダー',room_review:'ウィホ管理',room_schedule_settings:'短縮日・予約時間設定',activity_form:'申込フォーム',director_admin:'部長管理',admin:'管理画面',activity_fields:'フォーム設定'};
  const isHome = Object.keys(p).length === 0;
  homePending = isHome;
  document.getElementById('title').textContent = isHome ? 'ホーム' :
    labels[p.page] || (p.type === 'room' ? 'ウィホ予約申請' : '活動・申込管理');
  statusBox.hidden = false;
  retry.hidden = true;
  document.getElementById('routeLoading').hidden = false;
  document.getElementById('error').textContent = '';
  requestAnimationFrame(() => {
    if (turn !== version) return;
    const elapsed = Math.round(performance.now()-started);
    console.info('[OAM PERF] route/feedback ['+traceId+']: '+elapsed+' ms');
    if (isHome) console.info('[OAM PERF] route/home-shell ['+traceId+']: '+elapsed+' ms');
  });
  try {
    const key=routeKey(p), kind=cachedRouteKind(p);
    if (kind) routeUses.set(kind,(routeUses.get(kind)||0)+1);
    const cached=readRouteCache(kind);
    if (cached) {
      const {age,stale}=cached;
      const packet={...cached.packet,cacheVisit:cached.source==='prefetch'?'prefetch-hit':'cache-hit'};
      if (packet.firstRead && kind==='profile') {
        packet.firstRead={...packet.firstRead,profileCache:{stale,at:cached.at}};
      }
      routeDiagnostic('cache/hit',kind,packet.cacheVisit);
      routeDiagnostic('cache/age',kind,age+'ms');
      if (kind==='profile') console.info('[OAM PERF] profile/cache hit'+(stale?' stale':''));
      display(packet,started,traceId,push?0:scrollPositions.get(key));
      if (stale && kind!=='roomForm') revalidateRoute(p,kind,cached,turn);
      return;
    }
    routeDiagnostic('cache/miss',kind || 'other');
    if (kind==='profile') console.info('[OAM PERF] profile/cache '+(pendingRoutes.has(key)?'join':'miss'));
    const joinedWarmup=warmingRoute && pendingRoutes.has(key);
    let result;
    try { result=await fetchRoute(p,false,false,initial); }
    catch (err) {
      if (!joinedWarmup || turn!==version) throw err;
      result=await fetchRoute(p);
    }
    if (turn!==version) return;
    if (result.obsolete || result.packet.deferred) result=await fetchRoute(p);
    const {packet,id}=result;
    if (turn!==version || !packet) return;
    console.info('[OAM PERF] route/api ['+id+']: '+Math.round(performance.now()-started)+' ms');
    const route=p.page || (p.type==='room'?'room-form':'home');
    logRouteSample(id+'-route','route',/^[a-zA-Z0-9_-]{1,50}$/.test(route)?route:'other',{apiMs:performance.now()-started});
    display(packet,started,id,push ? 0 : scrollPositions.get(key));
  } catch (err) {
    if (turn !== version) return;
    document.getElementById('error').textContent = err.message;
    document.getElementById('routeLoading').hidden = true;
    retry.hidden = false;
  } finally {
    if (turn === version) homePending = false;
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
google.script.history.setChangeHandler(event => navigate(event.location.parameter || {},false));
if (launch.initial) {
  selectVisualTab(currentTab(current));
  display(launch.initial,entryStarted,launch.traceId);
}
if (perfVisit || !launch.initial) {
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    if (perfVisit) {
      performance.mark('oam:shell:ready');
      logRouteSample(launch.traceId+'-shell','entry','shell',{frameMs:performance.now()-entryStarted});
    }
    if (!launch.initial && version===0) navigate(current,false,true);
  }));
}

