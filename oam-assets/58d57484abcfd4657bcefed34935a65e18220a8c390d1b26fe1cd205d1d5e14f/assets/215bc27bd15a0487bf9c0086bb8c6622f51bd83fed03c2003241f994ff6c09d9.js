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
let pendingGasWrites = 0;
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
  return pendingGasReads.get(key).then(value => value == null ? value : JSON.parse(JSON.stringify(value)));
}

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
        vote.confirmed = result.attending === true;
        if (vote.desired === target) vote.desired = vote.confirmed;
        vote.version = ++version;
        vote.render?.(vote);
      }
    } catch (error) {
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
        if (vote.closed) return;
        vote.desired = !vote.desired;
        vote.error = '';
        vote.version = ++version;
        if (vote.pending) vote.render?.(vote);
        else return save(vote);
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
  if (action==='account') return ['saveProfile','cancelRoom','addDirector','readNotifications'].includes(payload.op);
  if (action==='ops') return ['saveFees','savePayment','savePayments','saveLive','billingConfirm'].includes(payload.op);
  if (action==='domainMaintenance') return ['book','cancelBooking','saveFinance'].includes(payload.op);
  if (action==='polish') return ['recordsBatch','bandsBatch','bandRoomRepair','manualRoster'].includes(payload.op);
  if (['activityBoard','bands','roster','developerMaintenance'].includes(action)) return payload.op==='save';
  return ['submit','saveRecord','saveEdition','deleteEdition','import','saveDepartment','saveRoomReception'].includes(action);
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
const statusBox = document.getElementById('status'), retry = document.getElementById('retry');
let current = launch.params, frame, version = 0, homePending = false;
const profileParams={page:'profile'};
const routeKey=params=>JSON.stringify(Object.entries(params).sort());
const profileKey=routeKey(profileParams);
const profileFreshMs=10000, profileExpiryMs=35000;
const prefetchEnabled=launch.prefetch===true;
const perfVisit=launch.visit;
const entryStarted=Number.isFinite(window.oamEntryStarted)?window.oamEntryStarted:performance.now();
const entryMode=launch.entryMode || 'embedded';
const appChrome=launch.appUx===true ? createAppChrome_(activateChromeRoute) : null;
let routeAnchor='', visualTab='';
let assetRelease=launch.assetRelease || '';
let profileScope='', profileMemory=null, profileEpoch=0, warmTimer=null, warmingProfile=false;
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
function invalidateProfile() {
  profileEpoch++;
  profileMemory=null;
  pendingRoutes.delete(profileKey);
}

function updateProfileScope(packet) {
  if (packet.chrome?.scope || packet.page==='activity') {
    const scope=packet.chrome?.scope || profileMemoryScope_(JSON.parse(packet.data.boot).account);
    if (scope!==profileScope) {
      invalidateProfile();
      profileScope=scope;
    }
  } else if (packet.page==='maintenance') {
    invalidateProfile();
    profileScope='';
  }
}

function fetchRoute(params, warmup = false, background = false, initial = false) {
  const key=routeKey(params);
  if (pendingRoutes.has(key)) return pendingRoutes.get(key);
  const id=(initial && launch.traceId) || Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  const month=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
  const voteVersion=shellTentativeVotes.version();
  const epoch=profileEpoch, scope=profileScope;
  const request=gas('getPageRoute',params,Array.from(templates.keys()),month,id,{
    profileWarmup:warmup,background,diagnostics:!!perfVisit,assetRelease,initial,appUx:!!appChrome
  })
    .then(packet=>{
      if (packet.firstRead) packet.firstRead.voteVersion=voteVersion;
      if (warmup && packet.firstRead?.profileWarmup && epoch===profileEpoch && !profileWrites) {
        const nextScope=profileMemoryScope_(JSON.parse(packet.data.boot).account);
        if (nextScope && nextScope===scope) profileMemory={packet,scope,at:Date.now()};
        else invalidateProfile();
      } else if (warmup && !packet.deferred && epoch===profileEpoch) {
        invalidateProfile();
      }
      return {packet,id};
    }).finally(()=>{
      if (pendingRoutes.get(key)===request) pendingRoutes.delete(key);
    });
  pendingRoutes.set(key,request);
  return request;
}

function warmProfile() {
  if (!prefetchEnabled || warmingProfile || profileWrites || profilePrefetchDelay_() || document.hidden ||
      pendingRoutes.size || frame?.contentWindow.oamIsBusy?.()) return;
  const started=performance.now();
  warmingProfile=true;
  fetchRoute(profileParams,true,true).then(({id})=>{
    console.info('[OAM PERF] profile/prefetch ['+id+']: '+Math.round(performance.now()-started)+' ms');
    logRouteSample(id,'profile-prefetch','background',{apiMs:performance.now()-started});
  }).catch(()=>{}).finally(()=>{warmingProfile=false;});
}

function scheduleProfileWarmup(viewer) {
  const turn=version, scope=profileMemoryScope_(viewer);
  if (!prefetchEnabled || !scope || scope!==profileScope || Object.keys(current).length || warmTimer!==null) return;
  if (profileMemory) {
    if (Date.now()-profileMemory.at<profileExpiryMs) return;
    profileMemory=null;
  }
  if (typeof window.setTimeout!=='function') return;
  // Request the data only after the homepage has had an opportunity to paint.
  requestAnimationFrame(()=>{
    if (turn!==version || warmTimer!==null) return;
    warmTimer=window.setTimeout(()=>{
      warmTimer=null;
      if (turn===version) warmProfile();
    },Math.max(1500,profilePrefetchDelay_()+20));
  });
}

document.addEventListener?.('visibilitychange',()=>{
  if (document.hidden) {invalidateProfile();return;}
  if (Object.keys(current).length===0) scheduleProfileWarmup(frame?.contentWindow.oamViewer?.());
});

function trackPageEdits(doc) {
  const edits = new Map();
  const value = control => ['radio','checkbox'].includes(control.type) ? control.checked : control.value;
  const visible = control => control.isConnected && control.getClientRects().length > 0;
  const track = event => {
    const control = event.target;
    if (!event.isTrusted || !control.matches?.('input, select, textarea') || control.readOnly || control.disabled ||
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
    if (!profileWriteAffectsMemory_(endpoint,action,payload)) return null;
    profileWrites++;
    invalidateProfile();
    return ()=>{profileWrites--;};
  };
  child.oamGo = url => {
    const params = routeParams(url);
    if (params) navigate(params);
    else window.top.location.assign(url);
  };
  const doc = child.document;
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
  const boot=packet.page==='activity' ? JSON.parse(packet.data.boot) : null;
  let signaled=false;
  const routeReady=mode=>{
    if (signaled || turn!==version || mode!==boot?.mode) return;
    signaled=true;
    if (routeAnchor && visualTab!=='activities' && frame && !frame.hidden) scrollRouteAnchor(frame.contentWindow,routeAnchor);
    if (!perfVisit) return;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if (turn!==version) return;
      performance.mark('oam:'+mode+':ready');
      const op=packet.firstRead?.profileCache ? 'cache-hit' : packet.firstRead?.profileWarmup ? 'prefetch' : 'first-read';
      logRouteSample(traceId+'-ready',mode,op,{readyMs:performance.now()-started});
    }));
  };
  updateProfileScope(packet);
  appChrome?.update(packet.chrome);
  if (packet.inlineFallback) {
    assetRelease='';
    templates.clear();
    invalidateProfile();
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
    frame.remove();
  }
  frame = next;
  statusBox.hidden = true;
  const viewport=document.getElementById('routeViewport');
  (viewport?.append ? viewport : document.body).append(next);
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
    const key=routeKey(p), isProfile=key===profileKey;
    if (profileMemory && Date.now()-profileMemory.at>=profileExpiryMs) profileMemory=null;
    const cached=isProfile && profileMemory?.scope===profileScope && !profileWrites &&
      Date.now()-profileMemory.at < (profilePrefetchDelay_()?profileFreshMs:profileExpiryMs) ? profileMemory : null;
    if (cached) {
      const stale=Date.now()-cached.at>=profileFreshMs;
      const packet={...cached.packet,firstRead:{...cached.packet.firstRead,profileCache:{stale,at:cached.at}}};
      console.info('[OAM PERF] profile/cache hit'+(stale?' stale':''));
      display(packet,started,traceId,push?0:scrollPositions.get(key));
      if (stale && prefetchEnabled && !warmingProfile && !profilePrefetchDelay_()) {
        warmingProfile=true;
        const epoch=profileEpoch;
        fetchRoute(p,true,true).then(({packet:latest,id})=>{
          if (turn!==version || latest.deferred || !frame) return;
          const boot=latest.page==='activity' ? JSON.parse(latest.data.boot) : null;
          const revoked=!boot || boot.mode!=='profile' || profileMemoryScope_(boot.account)!==cached.scope;
          if (revoked || (epoch===profileEpoch && !frame.edits?.dirty() &&
              frame.contentWindow.oamCanRefreshProfile?.())) {
            display(latest,started,id,frame.contentWindow.scrollY || 0);
          }
        }).catch(()=>{}).finally(()=>{warmingProfile=false;});
      }
      return;
    }
    if (isProfile) console.info('[OAM PERF] profile/cache '+(pendingRoutes.has(key)?'join':'miss'));
    const joinedWarmup=isProfile && warmingProfile && pendingRoutes.has(key);
    let result;
    try { result=await fetchRoute(p,false,false,initial); }
    catch (err) {
      if (!joinedWarmup || turn!==version) throw err;
      result=await fetchRoute(p);
    }
    if (result.packet.deferred && turn===version) result=await fetchRoute(p);
    const {packet,id}=result;
    if (turn !== version) return;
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

