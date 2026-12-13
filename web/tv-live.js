/* CAMPEADOR LIVE SCORE · TV v0.5.0 · solo lectura WebSocket */
(function(){
 'use strict';
 const query=new URLSearchParams(location.search);
 if(query.get('modo')!=='live')return;
 let snapshot=null,lastResponseAt=0,stale=true;
 const byId=id=>document.getElementById(id);
 function dur(ms){const n=Math.max(0,Math.floor(ms/1000));return [Math.floor(n/3600),Math.floor((n%3600)/60),n%60].map(v=>String(v).padStart(2,'0')).join(':')}
 function initials(n){return String(n||'').trim().split(/\s+/).slice(0,2).map(s=>(s[0]||'')).join('').toUpperCase()}
 function drawCourt(number,wrapped){
  const obj=wrapped?.model;
  if(!obj||obj.state==='ready')return {court:number,state:'free'};
  const ended=obj.finishedAt?Date.parse(obj.finishedAt):Date.now();
  const duration=obj.startedAt?dur(ended-Date.parse(obj.startedAt)):'00:00:00';
  const sets=Array.isArray(obj.sets)?obj.sets:[];
  const results={a:0,b:0};
  for(const s of sets){if(s.super){if(Math.max(s.a,s.b)>=10&&Math.abs(s.a-s.b)>=2)results[s.a>s.b?'a':'b']++}
   else if((Math.max(s.a,s.b)>=6&&Math.abs(s.a-s.b)>=2)||(Math.max(s.a,s.b)===7&&Math.min(s.a,s.b)>=5))results[s.a>s.b?'a':'b']++}
  const winner=obj.winnerSide||(obj.state==='finished'&&results.a!==results.b?(results.a>results.b?'a':'b'):null);
  return {court:number,state:obj.state==='finished'?'finished':'live',category:obj.category||'PARTIDO DE PRUEBA',duration,
    set:Math.min(3,sets.length),players:['a','b'].map((side,i)=>({name:obj[side],initial:initials(obj[side]),
     sub:obj.state==='finished'&&obj.retiredSide===side?(obj.outcome==='wo'?'WO':'RET'):(winner===side?'GANADOR':''),winner:winner===side,
     sets:sets.slice(0,3).map(s=>s.super?s[side]:s[side]),tb:sets.slice(0,3).map(s=>s.tb&&((s.a<s.b&&side==='a')||(s.b<s.a&&side==='b'))?Math.min(s.tb.a,s.tb.b):null)}))};
 }
 function repaint(){
  if(!snapshot)return;
  const rooms=[1,2].map(n=>drawCourt(n,snapshot.courts?.[String(n)]));
  const ongoing=rooms.filter(x=>x.state==='live').length;
  const active=rooms.filter(x=>x.state!=='free').length;
  updateCompetitionBadge(rooms);
  const el=byId('boards');if(!el)return;
  if(!active){render('none')}else{const solo=active===1;el.className=solo?'one':'';el.dataset.otherCourt=solo?'PISTA '+(rooms.find(x=>x.state==='free')?.court||'')+' LIBRE':'';el.innerHTML=rooms.filter(x=>!solo||x.state!=='free').map(x=>board(x,solo)).join('')}
  const last=byId('lastSync');
  const timestamp=snapshot.serverTime?new Date(snapshot.serverTime):new Date(lastResponseAt);
  last.textContent=timestamp.toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'});last.dataset.fixed='1';
  byId('footerText').textContent=ongoing?`EN DIRECTO · ${ongoing} PARTIDO${ongoing>1?'S':''}`:'CLUB DE TENIS CAMPEADOR · BURGOS';
  setSignal(stale?'offline':'saved',stale?'DATOS NO ACTUALIZADOS':'CONECTADO');
 }
 function setSignal(state,message){const sig=byId('signal');if(sig)sig.dataset.state=state==='saved'?'online':'offline';byId('signalText').textContent=message;document.body.dataset.offline=state==='saved'?'0':'1'}
 if(!window.CampeadorLive){setSignal('offline','SIN CONFIGURAR');return}
 const client=window.CampeadorLive.createTV(data=>{snapshot={...(snapshot||{}),...data,courts:{...(snapshot?.courts||{}),...(data.courts||{})}};lastResponseAt=Date.now();stale=false;repaint()},(state,message)=>{stale=state!=='saved';setSignal(state,message);if(snapshot)repaint()});
 client.start();setInterval(()=>{if(snapshot)repaint()},1000);
})();
