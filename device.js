/* Local storage layer for the POS, with optional end-to-end encrypted cloud sync (Supabase).
   Without sync it keeps everything on this device. With sync it keeps every device in step
   and still works offline (changes upload when the connection returns). */
(function(){
 const K='wpos_',MK='wpos__meta',CK='wpos__sync',CUR='wpos__cur',subs={};
 const lsGet=(k,d)=>{try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch(e){return d}};
 const lsSet=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
 const load=c=>lsGet(K+c,{}),save=(c,o)=>lsSet(K+c,o),cp=o=>JSON.parse(JSON.stringify(o));
 const gm=()=>lsGet(MK,{}),sm=m=>{try{lsSet(MK,m)}catch(e){}};
 const notify=c=>setTimeout(()=>(subs[c]||[]).forEach(f=>f()),0);
 const isCol=k=>k.indexOf(K)==0&&k.indexOf('wpos__')!=0;
 window.addEventListener('storage',e=>{if(e.key&&isCol(e.key))notify(e.key.slice(K.length))});
 const S={cfg:lsGet(CK,null),ns:'',key:null,last:0,err:null,busy:false,t:null};
 const enc=new TextEncoder(),dec=new TextDecoder(),hex=u=>[...u].map(x=>x.toString(16).padStart(2,'0')).join('');
 const b64=u=>{let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));return btoa(s)},unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const normCode=c=>String(c||'').trim().replace(/\s+/g,'');
 async function deriveKey(code){const km=await crypto.subtle.importKey('raw',enc.encode(code),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt:enc.encode('wpos-sync-v1'),iterations:150000,hash:'SHA-256'},km,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
 async function nsOf(code){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('ns:'+code))).subarray(0,8))}
 async function encJ(o,key){const iv=crypto.getRandomValues(new Uint8Array(12)),ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(o)))),out=new Uint8Array(12+ct.length);out.set(iv);out.set(ct,12);return b64(out)}
 async function decJ(s,key){const u=unb64(s),pt=await crypto.subtle.decrypt({name:'AES-GCM',iv:u.slice(0,12)},key,u.slice(12));return JSON.parse(dec.decode(pt))}
 async function apiWith(url,key,path,opt){let r;try{r=await fetch(url.replace(/\/+$/,'')+'/rest/v1/'+path,{...opt,headers:{apikey:key,Authorization:'Bearer '+key,...(opt&&opt.headers||{})}})}catch(e){throw new Error('Cannot reach the cloud database (check the internet and the project URL)')}
  if(!r.ok){const t=await r.text().catch(()=>'');throw new Error(r.status==404?'The "docs" table was not found. Run the SQL from CLOUD-SYNC-SETUP.txt in Supabase first.':(r.status==401||r.status==403?'The cloud database refused the key. Check the anon public key and the SQL policies.':'Cloud error '+r.status+' '+t.slice(0,100)))}return r}
 const api=(path,opt)=>apiWith(S.cfg.url,S.cfg.key,path,opt);
 const initP=S.cfg?(async()=>{const c=normCode(S.cfg.code);S.ns=await nsOf(c);S.key=await deriveKey(c)})():Promise.resolve();
 // ---- local database
 function touch(c,id,del){const m=gm(),k=c+'/'+id,e=m[k]||{};m[k]={...e,dirty:true,del:!!del,v:(e.v||0)+1};sm(m);sched()}
 (function adopt(){try{const m=gm();let ch=false;for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!isCol(k))continue;const c=k.slice(K.length);for(const id of Object.keys(load(c))){if(!m[c+'/'+id]){m[c+'/'+id]={dirty:true,v:1};ch=true}}}if(ch)sm(m)}catch(e){}})();
 const readyP=S.cfg?Promise.race([initP.then(()=>syncNow()).catch(()=>{}),new Promise(r=>setTimeout(r,4000))]):Promise.resolve();
 const db={collection:c=>({
  doc:id=>({
   set:async d=>{const o=load(c);o[id]=cp(d);save(c,o);touch(c,id,false);notify(c)},
   delete:async()=>{const o=load(c);delete o[id];save(c,o);touch(c,id,true);notify(c)},
   onSnapshot:cb=>{const f=()=>{const d=load(c)[id];cb({exists:!!d,data:()=>d?cp(d):d})};(subs[c]=subs[c]||[]).push(f);readyP.then(()=>setTimeout(f,0))}}),
  onSnapshot:cb=>{const f=()=>cb({docs:Object.values(load(c)).map(d=>({data:()=>cp(d)}))});(subs[c]=subs[c]||[]).push(f);readyP.then(()=>setTimeout(f,0))}})};
 const downloads={save:async({filename,data})=>{const b=data instanceof Blob?data:new Blob([data]);
  const f=new File([b],filename,{type:b.type});
  if(/iPhone|iPad/.test(navigator.userAgent)&&navigator.canShare&&navigator.canShare({files:[f]})){try{await navigator.share({files:[f],title:filename});return}catch(e){if(e&&e.name=='AbortError')return}}
  const u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)}};
 window.claude={use:async n=>n=='db'?db:n=='downloads'?downloads:null};
 // ---- sync engine
 function applyPage(rows){const m=gm(),cols={},dirtyCols={};
  for(const r of rows){const key=r.c+'/'+r.id,e=m[key]||{};if(e.r===r.updated_at)continue;
   if(e.dirty&&e.r!==undefined){m[key]={...e,r:r.updated_at};continue}
   const docs=cols[r.c]||(cols[r.c]=load(r.c));
   if(r.deleted){if(docs[r.id]){delete docs[r.id];dirtyCols[r.c]=1}m[key]={r:r.updated_at,v:e.v||0};continue}
   const cur=docs[r.id];if(!cur||JSON.stringify(cur)!==JSON.stringify(r.doc)){docs[r.id]=r.doc;dirtyCols[r.c]=1}
   m[key]={r:r.updated_at,v:e.v||0}}
  Object.keys(dirtyCols).forEach(c=>save(c,cols[c]));sm(m);Object.keys(dirtyCols).forEach(notify)}
 async function pull(){let cur=lsGet(CUR,''),guard=0;
  for(;;){const q='docs?select=col,id,data,deleted,updated_at&col=like.'+encodeURIComponent(S.ns+'.*')+(cur?'&updated_at=gte.'+encodeURIComponent(cur):'')+'&order=updated_at.asc,col.asc,id.asc&limit=500',rows=await (await api(q)).json(),out=[];
   for(const r of rows){try{const doc=await decJ(r.data,S.key);out.push({c:r.col.slice(S.ns.length+1),id:r.id,deleted:r.deleted,doc,updated_at:r.updated_at})}catch(e){}}
   applyPage(out);const last=rows.length?rows[rows.length-1].updated_at:cur;
   if(rows.length<500||last===cur||++guard>200){if(last)lsSet(CUR,last);break}cur=last;lsSet(CUR,cur)}}
 async function push(){const m=gm(),keys=Object.keys(m).filter(k=>m[k].dirty).slice(0,100);if(!keys.length)return 0;const snap={},rows=[];
  for(const k of keys){const i=k.indexOf('/'),c=k.slice(0,i),id=k.slice(i+1),e=m[k];snap[k]=e.v;
   if(e.del)rows.push({col:S.ns+'.'+c,id,data:await encJ(null,S.key),deleted:true});
   else{const d=load(c)[id];if(d)rows.push({col:S.ns+'.'+c,id,data:await encJ(d,S.key),deleted:false});else snap[k]=-1}}
  if(rows.length)await api('docs?on_conflict=col,id',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows)});
  const m2=gm();for(const k of keys){if(m2[k]&&(m2[k].v===snap[k]||snap[k]===-1)&&m2[k].v===(m[k]||{}).v)m2[k].dirty=false}sm(m2);return keys.length}
 async function syncNow(){if(!S.cfg||S.busy)return;S.busy=true;try{await initP;await pull();let n;do{n=await push()}while(n>=100);S.last=Date.now();S.err=null}catch(e){S.err=e.message||String(e)}finally{S.busy=false}}
 function sched(){if(!S.cfg)return;clearTimeout(S.t);S.t=setTimeout(syncNow,400)}
 if(S.cfg){setInterval(()=>{if(!document.hidden&&navigator.onLine!==false)syncNow()},5000);window.addEventListener('online',syncNow);document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncNow()})}
 const pending=()=>Object.values(gm()).filter(e=>e.dirty).length;
 async function check(url,key,code){code=normCode(code);const ns=await nsOf(code),r=await apiWith(url,key,'docs?select=col&col=like.'+encodeURIComponent(ns+'.*')+'&limit=1000');const rows=await r.json();return{ns,found:rows.length>=1000?'1000+':rows.length}}
 async function connect(url,key,code){code=normCode(code);await check(url,key,code);lsSet(CK,{url:url.replace(/\/+$/,''),key,code});S.cfg=lsGet(CK,null);S.ns=await nsOf(code);S.key=await deriveKey(code);localStorage.removeItem(CUR);
  const m={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!isCol(k))continue;const c=k.slice(K.length);for(const id of Object.keys(load(c)))m[c+'/'+id]={dirty:true,v:1}}sm(m);
  await syncNow();if(S.err)throw new Error(S.err)}
 window.wposSync={state:S,now:syncNow,pending,check,connect,disconnect:()=>{localStorage.removeItem(CK);localStorage.removeItem(CUR);const m=gm();Object.keys(m).forEach(k=>{m[k]={dirty:true,v:1}});sm(m)}};
 // ---- sync screens (used by the login page and Settings)
 const E=s=>window.esc?window.esc(s):String(s);
 window.syncLoginHtml=()=>S.cfg?`<p class='mu'>Cloud sync: <b>on</b> (shop ${S.ns||''})${S.err?' - offline, changes will upload when you are connected':''}</p>`:`<p class='mu'>Accounts are stored on this device only. <a href='#' onclick='am("sync");return false'>Set up cloud sync</a> to use the same accounts on every device and browser.</p>`;
 window.syncFormHtml=modal=>{const d=window.WPOS_SYNC_DEFAULTS||{};return `<h2>Cloud sync</h2><p class='mu'>Keeps accounts and all records the same on every phone, PC and browser, and still works offline. Needs a free Supabase project (see CLOUD-SYNC-SETUP.txt). Everything is encrypted with your sync code before it leaves the device.</p><label>Project URL<input id='syu' value='${E(d.url||'')}' placeholder='https://xxxx.supabase.co'></label><label>Anon public key<input id='syk' value='${E(d.key||'')}'></label><label>Shop sync code<input id='syc' placeholder='the same code on every device'></label><button class='b s' type='button' onclick='syGen()'>Generate a new code</button><button class='b' type='button' onclick='syCheck()'>Check connection</button><div id='syres'></div><p><button class='b s' type='button' onclick='${modal?'cl()':'am("login")'}'>${modal?'Cancel':'Back to login'}</button></p>`};
 window.syGen=()=>{const a='abcdefghjkmnpqrstuvwxyz23456789',r=crypto.getRandomValues(new Uint8Array(20));const c=[0,1,2,3].map(i=>[...r.slice(i*5,i*5+5)].map(x=>a[x%a.length]).join('')).join('-');$('#syc').value=c;$('#syres').innerHTML='<p><b>Write this code down and keep it safe.</b> You need it on every device. If it is lost, the cloud data can no longer be read.</p>'};
 window.syCheck=async()=>{const url=$('#syu').value.trim(),key=$('#syk').value.trim(),code=normCode($('#syc').value);if(!/^https?:\/\//.test(url)||!key||code.length<8)return alert('Enter the project URL, the anon key, and a sync code of at least 8 characters');$('#syres').innerHTML='Checking...';
  try{const r=await check(url,key,code);window._sy={url,key,code};$('#syres').innerHTML=`<p>Shop ID <b>${r.ns}</b>. ${r.found?`Found <b>${r.found}</b> records in the cloud for this code.`:'<b>Nothing found for this code.</b> If this is your first device, continue. If you already use cloud sync, check the code.'}</p><p class="mu">Keep this sync code safe and enter the same code on every device. If it is lost, the cloud data cannot be read.</p><button class="b" onclick="syConnect()">Use this code and connect</button>`}catch(e){$('#syres').innerHTML='<p class="Unpaid">'+E(e.message)+'</p>'}};
 window.syConnect=async()=>{const y=window._sy;if(!y)return;try{await connect(y.url,y.key,y.code);alert('Connected. Reloading...');setTimeout(()=>location.reload(),700)}catch(e){alert('Could not connect: '+e.message)}};
 window.syncBoxHtml=()=>{const p=pending();return `<div class='box'><b>Cloud sync</b> ${S.cfg?`<p>Status: <b class='Paid'>on</b> - shop ${S.ns||''}. ${S.last?'Last sync '+new Date(S.last).toLocaleTimeString()+'.':'Not synced yet.'} ${p?p+' change(s) waiting to upload.':'Everything is uploaded.'} ${S.err?'<span class="Unpaid">'+E(S.err)+'</span>':''}</p><button class='b' onclick='sySync()'>Sync now</button><button class='b s' onclick='syShow()'>Show sync code</button><button class='b d' onclick='syOff()'>Disconnect this device</button><p id='sycode' class='mu'></p>`:`<p class='mu'>Not connected. Accounts and records are stored on this device only. Connect to a free cloud database to share them across every device and browser, with offline use.</p><button class='b' onclick='syOpen()'>Set up cloud sync</button>`}</div>`};
 window.sySync=async()=>{await syncNow();window._f=0;render();alert(S.err?'Could not sync: '+S.err:'Synced')};
 window.syShow=()=>{$('#sycode').textContent='Sync code: '+S.cfg.code};
 window.syOff=()=>{if(!cf('syoff'))return;wposSync.disconnect();alert('Disconnected. Reloading...');setTimeout(()=>location.reload(),600)};
 window.syOpen=()=>{$('#modal').style.display='flex';$('#mb').innerHTML=window.syncFormHtml(true)};
 if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
 if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
