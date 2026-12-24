/* Local storage layer: gives the POS the same database and download calls it uses online,
   but keeps everything on this device (works offline). */
(function(){
 const K='wpos_',subs={};
 const load=c=>{try{return JSON.parse(localStorage.getItem(K+c)||'{}')}catch(e){return{}}};
 const save=(c,o)=>localStorage.setItem(K+c,JSON.stringify(o));
 const cp=o=>JSON.parse(JSON.stringify(o));
 const notify=c=>setTimeout(()=>(subs[c]||[]).forEach(f=>f()),0);
 window.addEventListener('storage',e=>{if(e.key&&e.key.indexOf(K)==0)notify(e.key.slice(K.length))});
 const db={collection:c=>({
  doc:id=>({
   set:async d=>{const o=load(c);o[id]=cp(d);save(c,o);notify(c)},
   delete:async()=>{const o=load(c);delete o[id];save(c,o);notify(c)},
   onSnapshot:cb=>{const f=()=>{const d=load(c)[id];cb({exists:!!d,data:()=>d?cp(d):d})};(subs[c]=subs[c]||[]).push(f);setTimeout(f,0)}}),
  onSnapshot:cb=>{const f=()=>cb({docs:Object.values(load(c)).map(d=>({data:()=>cp(d)}))});(subs[c]=subs[c]||[]).push(f);setTimeout(f,0)}})};
 const downloads={save:async({filename,data})=>{const b=data instanceof Blob?data:new Blob([data]);
  const f=new File([b],filename,{type:b.type});
  if(/iPhone|iPad/.test(navigator.userAgent)&&navigator.canShare&&navigator.canShare({files:[f]})){try{await navigator.share({files:[f],title:filename});return}catch(e){if(e&&e.name=='AbortError')return}}
  const u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)}};
 window.claude={use:async n=>n=='db'?db:n=='downloads'?downloads:null};
 window.deviceDump=()=>{const o={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k.indexOf(K)==0)o[k.slice(K.length)]=JSON.parse(localStorage.getItem(k))}return o};
 window.fullBackup=()=>{const n=new Date(),s=n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0');
  dl('workshop-pos-backup-'+s+'.json',JSON.stringify({app:'workshop-pos',version:1,data:window.deviceDump()}),'application/json')};
 window.restoreFile=inp=>{const f=inp.files&&inp.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{try{const j=JSON.parse(r.result);if(j.app!='workshop-pos'||!j.data)throw 0;
   Object.keys(j.data).forEach(c=>localStorage.setItem(K+c,JSON.stringify(j.data[c])));alert('Backup restored. Reloading...');setTimeout(()=>location.reload(),900)}catch(e){alert('Could not restore: this is not a Workshop POS backup file')}};r.readAsText(f)};
 if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
 if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
