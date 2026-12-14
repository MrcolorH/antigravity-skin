// Local usage ledger. Never stores prompts, credentials or raw request IDs.
import {readFile,writeFile,mkdir,rename,readdir,unlink} from 'node:fs/promises';
import {existsSync,statSync,readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {tokenCount,requestCacheMetrics} from './metrics.mjs';
import {platformPaths} from './compat/platform.mjs';
const HASH=/^[a-f0-9]{64}$/,GUID=/^[a-f0-9-]{36}$/i;
const hash=value=>createHash('sha256').update(value).digest('hex');
const keys=['uncached','cacheRead','cacheWrite','output'];
const cleanModel=value=>String(value||'Unknown').replace(/[\x00-\x1f\x7f]/g,'').slice(0,120);
const stamp=value=>typeof value==='string'&&/^20\d\d-\d\d-\d\dT/.test(value)&&Number.isFinite(Date.parse(value))?Date.parse(value):null;
const sum=r=>keys.reduce((n,k)=>n+(r[k]??0),0);
export function localConversationIds(home=homedir()){
  const ids=new Set();
  const roots=[
    join(home,'.gemini','antigravity','conversations'),
    join(home,'.gemini','antigravity','brain'),
    join(home,'.gemini','antigravity-ide','conversations'),
    join(home,'.gemini','antigravity-ide','brain'),
  ];
  for(const root of roots){
    try{
      for(const f of readdirSync(root)){
        const id=f.replace(/\.db$/,'');
        if(GUID.test(id))ids.add(id.toLowerCase());
      }
    }catch{}
  }
  return [...ids];
}
export function dateKey(time,zone='Asia/Shanghai'){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(time);
  const get=key=>parts.find(p=>p.type===key).value;return `${get('year')}-${get('month')}-${get('day')}`;
}
export function usageRecords(raw,conversationId){
  const trajectory=raw?.trajectory||{},rows=new Map(),steps=trajectory.steps||[];
  for(const [index,g] of (trajectory.generatorMetadata||[]).entries()){
    const chat=g.chatModel,u=chat?.usage;if(!u)continue;
    const output=tokenCount(u.outputTokens),cache=requestCacheMetrics(u);
    const uncached=cache?.uncachedTokens??tokenCount(u.inputTokens);
    const read=tokenCount(u.cacheReadTokens)??(u.cacheReadTokens===undefined?0:null);
    const write=tokenCount(u.cacheWriteTokens)??(u.cacheWriteTokens===undefined?0:null);
    // Empty failed-attempt records have no reported consumption.
    if([uncached,read,write,output].every(n=>n===null||n===0))continue;
    const planners=(g.stepIndices||[]).map(i=>Number.isInteger(i)&&i>=0?steps[i]:null).filter(s=>/PLANNER_RESPONSE/.test(String(s?.type||'')));
    const times=planners.map(s=>stamp(s.metadata?.createdAt)).filter(t=>t!==null);
    const at=stamp(chat.chatStartMetadata?.createdAt)??(times.length?Math.min(...times):null);
    const identity=u.responseId?`response:${u.apiProvider||''}:${u.responseId}`:u.messageId?`message:${u.apiProvider||''}:${u.messageId}`:
      `fallback:${conversationId}:${JSON.stringify(g.stepIndices||[index])}:${at??'undated'}`;
    const row={id:hash(identity),at,model:cleanModel(chat.modelDisplayName||chat.responseModel||u.model||chat.model),
      uncached,cacheRead:read,cacheWrite:write,output,partial:uncached===null||read===null||write===null||output===null||!cache&&uncached>0,
      timeBasis:stamp(chat.chatStartMetadata?.createdAt)!==null?'request-start':at!==null?'planner-created':'unknown'};
    const old=rows.get(row.id);
    if(!old||sum(row)>sum(old))rows.set(row.id,row);
  }
  return [...rows.values()];
}
const validRow=r=>r&&HASH.test(r.id)&&typeof r.model==='string'&&r.model.length<=120&&
  (r.at===null||Number.isSafeInteger(r.at)&&r.at>=0)&&keys.every(k=>r[k]===null||Number.isSafeInteger(r[k])&&r[k]>=0);
export class UsageLedger{
  constructor(directory=join(platformPaths().data,'usage-v1'),{timeZone='Asia/Shanghai',source='desktop-local'}={}){this.directory=directory;this.timeZone=timeZone;this.source=source;}
  queue=Promise.resolve();revision=0;cache=new Map();ownerIndex=null;
  file(scope,id){if(!HASH.test(scope)||!GUID.test(id))throw Error('Invalid usage scope');return join(this.directory,scope,hash(id.toLowerCase())+'.json');}
  async _listScopesRaw(){
    let entries=[];try{entries=await readdir(this.directory,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return [];throw e;}
    const items=[];
    for(const entry of entries){
      if(!entry.isDirectory()||!HASH.test(entry.name))continue;
      let mtime=0;try{mtime=statSync(join(this.directory,entry.name)).mtimeMs;}catch{}
      items.push({scope:entry.name,mtime});
    }
    items.sort((a,b)=>b.mtime-a.mtime||a.scope.localeCompare(b.scope));
    return items.map(item=>item.scope);
  }
  async _ensureOwnerIndex(){
    if(this.ownerIndex)return this.ownerIndex;
    const index=new Map(),scopes=await this._listScopesRaw();
    for(const s of scopes){
      const seen=new Map();
      await this._readScopeRecords(s,seen);
      for(const rid of seen.keys()){
        let set=index.get(rid);
        if(!set){set=new Set();index.set(rid,set);}
        set.add(s);
      }
    }
    this.ownerIndex=index;
    return index;
  }
  ingest(scope,id,raw){
    if(!scope)return Promise.resolve();
    const rows=usageRecords(raw,id),file=this.file(scope,id);
    const pending=this.queue.catch(()=>{}).then(async()=>{
      const ownersMap=await this._ensureOwnerIndex();
      let previous;try{previous=JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('Usage ledger cannot be read');}
      if(previous&&(previous.schema!==1||previous.account!==scope||!Array.isArray(previous.records)||!previous.records.every(validRow)))throw Error('Invalid usage ledger');
      const merged=new Map((previous?.records||[]).map(r=>[r.id,r]));
      for(const row of rows){
        const existingOwners=ownersMap.get(row.id);
        if(existingOwners&&existingOwners.size>0&&!existingOwners.has(scope))continue;
        const old=merged.get(row.id),record={...row,at:row.at??old?.at??null,timeBasis:row.at===null&&old?.at!==null&&old?.at!==undefined?old.timeBasis:row.timeBasis};
        for(const key of keys)record[key]=row[key]??old?.[key]??null;
        merged.set(row.id,record);
      }
      const records=[...merged.values()].sort((a,b)=>a.id.localeCompare(b.id));
      if(previous&&JSON.stringify(previous.records)===JSON.stringify(records))return;
      if(!previous&&records.length===0)return;
      await mkdir(join(this.directory,scope),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';
      try{await writeFile(temp,JSON.stringify({schema:1,account:scope,records}),{mode:0o600});await rename(temp,file);}
      catch(e){await unlink(temp).catch(()=>{});throw e;}
      for(const r of records){
        let set=ownersMap.get(r.id);
        if(!set){set=new Set();ownersMap.set(r.id,set);}
        set.add(scope);
      }
      this.revision++;this.cache.clear();
    });this.queue=pending;return pending;
  }
  async _readScopeRecords(scope,seen){
    let unreadable=0,files=[];
    try{files=await readdir(join(this.directory,scope));}catch(e){if(e.code!=='ENOENT')throw e;}
    for(const name of files.filter(name=>/^[a-f0-9]{64}\.json$/.test(name))){
      try{
        const text=await readFile(join(this.directory,scope,name),'utf8');if(text.length>16*1024*1024)throw Error('Ledger too large');
        const record=JSON.parse(text);if(record.schema!==1||record.account!==scope||!Array.isArray(record.records)||!record.records.every(validRow))throw Error('Invalid ledger');
        for(const r of record.records){const previous=seen.get(r.id);if(!previous||sum(r)>sum(previous))seen.set(r.id,r);}
      }catch{unreadable++;}
    }
    return unreadable;
  }
  _aggregateSummary(accountKey,seen,unreadable,now){
    const today=dateKey(now,this.timeZone),daily=new Map(),models=new Set();let unknownTokens=0,unknownRequests=0,partialRequests=0;
    for(const r of seen.values()){
      models.add(r.model);if(r.partial)partialRequests++;
      if(r.at===null){unknownTokens+=sum(r);unknownRequests++;continue;}
      const date=dateKey(r.at,this.timeZone);if(!daily.has(date))daily.set(date,{date,models:{}});
      const day=daily.get(date);day.models[r.model]||={uncached:0,cacheRead:0,cacheWrite:0,output:0,total:0,requests:0};
      const bucket=day.models[r.model];for(const key of keys)bucket[key]+=r[key]??0;bucket.total+=sum(r);bucket.requests++;
    }
    const days=[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date));
    const total=day=>Object.values(day.models).reduce((n,r)=>n+r.total,0);
    return {accountKey,timeZone:this.timeZone,today,days,models:[...models].sort(),todayTokens:days.filter(d=>d.date===today).reduce((n,d)=>n+total(d),0),
      weekTokens:days.filter(d=>d.date>=weekStart(today)&&d.date<=today).reduce((n,d)=>n+total(d),0),
      monthTokens:days.filter(d=>d.date.slice(0,7)===today.slice(0,7)&&d.date<=today).reduce((n,d)=>n+total(d),0),
      totalTokens:days.reduce((n,d)=>n+total(d),0)+unknownTokens,unknownTokens,unknownRequests,partialRequests,unreadableFiles:unreadable,
      requests:seen.size,firstDate:days[0]?.date||null,updatedAt:new Date(now).toISOString(),source:this.source};
  }
  async listScopes(){
    await this.queue.catch(()=>{});
    return this._listScopesRaw();
  }
  async summary(scope,now=Date.now()){
    await this.queue.catch(()=>{});
    if(!scope||!HASH.test(scope))return null;
    const today=dateKey(now,this.timeZone),cacheKey=scope+':'+today;
    const cached=this.cache.get(cacheKey);
    if(cached&&cached.revision===this.revision)return cached.value;
    const seen=new Map(),unreadable=await this._readScopeRecords(scope,seen);
    const value=this._aggregateSummary(scope,seen,unreadable,now);
    this.cache.set(cacheKey,{revision:this.revision,value});return value;
  }
  async summaryAll(now=Date.now()){
    await this.queue.catch(()=>{});
    const today=dateKey(now,this.timeZone),cacheKey='all:'+today;
    const cached=this.cache.get(cacheKey);
    if(cached&&cached.revision===this.revision)return cached.value;
    const scopes=await this._listScopesRaw(),seen=new Map();let unreadable=0;
    for(const s of scopes)unreadable+=await this._readScopeRecords(s,seen);
    const value=this._aggregateSummary('all',seen,unreadable,now);
    this.cache.set(cacheKey,{revision:this.revision,value});return value;
  }
  async splitSummary(currentScope,now=Date.now()){
    await this.queue.catch(()=>{});
    const today=dateKey(now,this.timeZone),cacheKey='split:'+(currentScope||'')+':'+today;
    const cached=this.cache.get(cacheKey);
    if(cached&&cached.revision===this.revision)return cached.value;
    const scopes=await this._listScopesRaw();
    const orderedScopes=currentScope?[currentScope,...scopes.filter(s=>s!==currentScope)]:scopes;
    const allSeen=new Map(),owners=new Map(),unreadableByScope=new Map();
    let totalUnreadable=0;
    for(const s of orderedScopes){
      const scopeSeen=new Map();
      const bad=await this._readScopeRecords(s,scopeSeen);
      unreadableByScope.set(s,bad);
      totalUnreadable+=bad;
      for(const [rid,r] of scopeSeen.entries()){
        const prev=allSeen.get(rid);
        if(!prev||sum(r)>sum(prev))allSeen.set(rid,r);
        let set=owners.get(rid);
        if(!set){set=new Set();owners.set(rid,set);}
        set.add(s);
      }
    }
    const perScope=new Map(orderedScopes.map(s=>[s,new Map()]));
    const sharedSeen=new Map();
    for(const [rid,r] of allSeen.entries()){
      const set=owners.get(rid);
      if(set&&set.size===1){
        const owner=nextFirst(set);
        perScope.get(owner)?.set(rid,r);
      }else{
        sharedSeen.set(rid,r);
      }
    }
    const all=this._aggregateSummary('all',allSeen,totalUnreadable,now);
    const accounts=[];
    for(const s of orderedScopes){
      const sMap=perScope.get(s)||new Map();
      if(s!==currentScope&&sMap.size===0)continue;
      accounts.push({accountKey:s,isCurrent:s===currentScope,isShared:false,summary:this._aggregateSummary(s,sMap,unreadableByScope.get(s)||0,now)});
    }
    if(sharedSeen.size>0){
      accounts.push({accountKey:'shared',isCurrent:false,isShared:true,summary:this._aggregateSummary('shared',sharedSeen,0,now)});
    }
    const result={all,accounts};
    this.cache.set(cacheKey,{revision:this.revision,value:result});
    return result;
  }
  labelsFile(){return join(dirname(this.directory),'account-labels.json');}
  async loadLabels(){
    const labels={};
    if(this.directory.includes('.gemini')){
      try{
        const aliasPath=join(homedir(),'.gemini','antigravity','token_tracker_accounts.json');
        const aliasData=JSON.parse(await readFile(aliasPath,'utf8'));
        if(aliasData&&typeof aliasData==='object')for(const [k,v]of Object.entries(aliasData))if(HASH.test(k)&&typeof v==='string'&&v.trim())labels[k]=v.trim().slice(0,80);
      }catch{}
    }
    try{
      const saved=JSON.parse(await readFile(this.labelsFile(),'utf8'));
      if(saved&&typeof saved==='object')for(const [k,v]of Object.entries(saved))if(HASH.test(k)&&typeof v==='string'&&v.trim())labels[k]=v.trim().slice(0,80);
    }catch{}
    return labels;
  }
  async saveLabel(scope,label){
    if(!HASH.test(scope)||typeof label!=='string')return;
    const clean=label.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,80);
    if(!clean)return;
    try{
      let current={};
      try{const parsed=JSON.parse(await readFile(this.labelsFile(),'utf8'));if(parsed&&typeof parsed==='object')current=parsed;}catch{}
      if(current[scope]===clean)return;
      current[scope]=clean;
      await mkdir(dirname(this.labelsFile()),{recursive:true});
      const temp=this.labelsFile()+'.'+randomUUID()+'.tmp';
      try{await writeFile(temp,JSON.stringify(current,null,2),{mode:0o600});await rename(temp,this.labelsFile());}
      catch(e){await unlink(temp).catch(()=>{});}
    }catch{}
  }
}
export function weekStart(date){const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.toISOString().slice(0,10);}
const nextFirst=set=>{for(const v of set)return v;return null;};

export class DesktopUsage{
  constructor(store,ledger=new UsageLedger(),{getLocalIds=null}={}){
    this.store=store;this.ledger=ledger;
    const isLive=getLocalIds!==null||ledger.directory.includes('.gemini');
    this.getLocalIds=getLocalIds||(isLive?localConversationIds:()=>[]);
    this.fingerprints=new Map();
  }
  syncing=false;lastSync=0;status='waiting';missingConversations=0;scope=null;initialSynced=false;
  async ingest(scope,id,raw){await this.ledger.ingest(scope,id,raw);}
  async fetchRaw(id){
    if(typeof this.store.client?.call==='function'){
      try{
        const [g,s]=await Promise.all([
          this.store.client.call('GetCascadeTrajectoryGeneratorMetadata',{cascadeId:id,generatorMetadataOffset:0,includeMessages:false}),
          this.store.client.call('GetCascadeTrajectorySteps',{cascadeId:id,stepOffset:0,trajectoryVerbosity:3})
        ]);
        return {trajectory:{cascadeId:id,steps:s.steps||[],generatorMetadata:g.generatorMetadata||g.generatorMetadatas||[]}};
      }catch{}
    }
    if(typeof this.store.client?.trajectory==='function'){
      try{return await this.store.client.trajectory(id);}catch{}
    }
    return null;
  }
  sync(forceFull=false){
    if(this.pending)return this.pending;
    const syncScope=this.store.identity,syncEpoch=this.store.epoch;
    this.syncing=true;this.status='syncing';
    this.pending=(async()=>{
      if(!this.store.identity&&typeof this.store.refreshQuota==='function'){
        try{await this.store.refreshQuota();}catch{}
      }
      const scope=this.store.identity,epoch=this.store.epoch;if(!scope)return;
      const current=()=>scope===this.store.identity&&epoch===this.store.epoch;
      let missing=0;

      const shouldFull=forceFull||!this.initialSynced;
      if(shouldFull){
        this.initialSynced=true;
        const allIds=this.getLocalIds();
        for(const id of allIds){
          if(!current())return;
          const file=this.ledger.file(scope,id);
          if(!forceFull&&existsSync(file))continue;
          try{
            const raw=await this.fetchRaw(id);
            if(!current())return;
            if(raw)await this.ingest(scope,id,raw);
          }catch{missing++;}
        }
      }

      const conversations=await this.store.listConversations(true);
      for(const c of conversations){
        if(!current())return;
        const key=scope+':'+c.id,mark=c.modifiedAt+':'+c.status;
        if(this.fingerprints.get(key)===mark&&!/RUNNING/.test(c.status||''))continue;
        try{const raw=await this.store.client.trajectory(c.id,{summary:{stepCount:c.stepCount,lastModifiedTime:c.modifiedAt,status:c.status,lastUserInputStepIndex:c.lastUserInputStepIndex}});if(!current())return;await this.ingest(scope,c.id,raw);this.fingerprints.set(key,mark);}
        catch{missing++;}
      }
      if(current()){this.missingConversations=missing;this.status=missing?'partial':'ready';this.lastSync=Date.now();}
    })().catch(()=>{if(syncScope===this.store.identity&&syncEpoch===this.store.epoch)this.status='offline';}).finally(()=>{this.lastSync=syncScope===this.store.identity&&syncEpoch===this.store.epoch?Date.now():0;this.syncing=false;this.pending=null;});return this.pending;
  }
  async snapshot(){
    if(!this.store.identity)return null;
    if(this.scope!==this.store.identity){this.scope=this.store.identity;this.lastSync=0;this.status='waiting';this.missingConversations=0;this.initialSynced=false;}
    if(Date.now()-this.lastSync>60000)void this.sync();
    const scope=this.store.identity;
    if(this.store.accountLabel)void this.ledger.saveLabel(scope,this.store.accountLabel);
    const [{all,accounts},labels]=await Promise.all([this.ledger.splitSummary(scope),this.ledger.loadLabels()]);
    if(scope!==this.store.identity)return null;
    const labeledAccounts=accounts.map(a=>({...a,label:a.isShared?null:(a.isCurrent&&this.store.accountLabel?this.store.accountLabel:labels[a.accountKey]||null)}));
    return {...all,currentAccountKey:scope,accounts:labeledAccounts,syncing:this.syncing,status:this.status,missingConversations:this.missingConversations,persistenceError:this.store.usagePersistenceError===true};
  }
}
