/* CAMPEADOR LIVE SCORE · v0.5.0. Transporte autónomo (sin API de la liga). */
(function(){
 'use strict';
 const apiKey='ct-score-v0.5-api',revKey=n=>`ct-score-v0.5-revision-court-${n}`,pendingKey=n=>`ct-score-v0.5-pending-court-${n}`;
 function api(){return String(localStorage.getItem(apiKey)||'').trim().replace(/\/+$/,'');}
 function secret(c){return localStorage.getItem(`ct-score-v0.5-token-court-${c}`)||'';}
 function validApi(url){try{const u=new URL(url);return (u.protocol==='https:'||(['localhost','127.0.0.1'].includes(u.hostname)&&u.protocol==='http:'))&&!u.username&&!u.password&&!u.search&&!u.hash}catch{return false}}
 const copied = v => JSON.parse(JSON.stringify(v));
 const idem=()=>{try{return crypto.randomUUID().replace(/-/g,'')}catch{return `${Date.now()}_${Math.random().toString(36).slice(2)}`}};
 async function request(url,opts={}){const res=await fetch(url,{cache:'no-store',...opts});const data=await res.json().catch(()=>({ok:false,error:'Respuesta no JSON'}));if(!res.ok||data.ok===false){const err=new Error(data.error||`Error HTTP ${res.status}`);err.status=res.status;err.data=data;throw err}return data;}
 function configure(url,c,token){if(!validApi(url))throw Error('Indica una URL HTTPS válida del Worker');if(c&&!token)throw Error('Introduce la credencial de la pista');localStorage.setItem(apiKey,url.replace(/\/+$/,''));if(c)localStorage.setItem(`ct-score-v0.5-token-court-${c}`,token);}
 function createTablet({court,onRemote,onStatus,onConflict}){
  const base=api(),token=secret(court),isConfigured=!!(validApi(base)&&token);
  let revision=Number(localStorage.getItem(revKey(court))||0),pending=[];
  try{const x=JSON.parse(localStorage.getItem(pendingKey(court))||'[]');if(Array.isArray(x))pending=x;}catch(e){}
  let ready=false,busy=false,conflict=false,ws=null,retryHandle=null,lastAck=null,remoteVersion=null;
  function status(mode,message){onStatus?.(mode,message)}
  function store(){try{localStorage.setItem(revKey(court),String(revision));localStorage.setItem(pendingKey(court),JSON.stringify(pending));return true}catch(e){status('error','No se puede guardar la cola local');return false}}
  function createSocket(){if(!ready||!navigator.onLine||!base)return;
   try{
    const u=new URL(base+'/api/ws');u.protocol=u.protocol==='https:'?'wss:':'ws:';ws=new WebSocket(u.href);
    ws.onmessage=e=>{let x;try{x=JSON.parse(e.data)}catch{return}if(x.type==='state'&&x.courts?.[court]){
      const state=x.courts[court];remoteVersion=state.revision;
      if(!pending.length&&!busy&&state.revision>revision){revision=state.revision;store();onRemote?.(copied(state.model));status('saved','Marcador actualizado desde el servidor');}
      else if(state.revision>revision&&pending.length&&!busy){conflict=true;status('conflict','Conflicto: otra tablet ha actualizado esta pista');onConflict?.(state)}
    }};
    ws.onclose=()=>{if(!conflict&&navigator.onLine)status('pending','Reconectando con el marcador…');retryHandle=setTimeout(createSocket,2500)};
    ws.onerror=()=>{};
   }catch(e){status('pending','Conexión WebSocket no disponible')}
  }
  async function flush(){if(!ready||busy||conflict||!navigator.onLine||!pending.length)return;
   busy=true;
   try{while(pending.length&&navigator.onLine&&!conflict){
    const item=pending[0];status('pending',`Sincronizando ${pending.length} cambio(s)…`);
    const data=await request(base+'/api/command',{method:'POST',headers:{'content-type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({court,expectedRevision:revision,opId:item.opId,kind:item.kind,model:item.model})});
    revision=data.revision;lastAck=data.model;pending.shift();store();
   }
   if(!pending.length)status('saved','Guardado en Cloudflare · TV actualizada');
   }catch(e){if(e.status===409){conflict=true;status('conflict','Otra tablet ha modificado la pista. No se sobrescribirán sus cambios.');onConflict?.(e.data?.current)}else if(e.status===400||e.status===401||e.status===403){conflict=true;status('error','Cambio rechazado por el servidor: '+e.message);onConflict?.(null)}else status('pending',`Cambios locales pendientes (${pending.length}). Esperando conexión…`);
   }finally{busy=false}
  }
  async function boot(){if(!isConfigured){status('error','Pista sin configurar. Abre setup.html y asigna una credencial.');return false}
   status('pending','Conectando con Cloudflare…');
   try{const x=await request(base+'/api/state');const remote=x.courts?.[court];if(!remote)throw Error('No existe esta pista');
    // La primera conexión adopta el servidor, no el estado de la demo.
    // Las operaciones pendientes se reenvían con el mismo opId; si el ACK se perdió, el servidor devuelve la respuesta idempotente.
    if(!pending.length){revision=remote.revision;lastAck=remote.model;onRemote?.(copied(remote.model))}
    store();ready=true;createSocket();if(pending.length)await flush();else status('saved','Conectada a Cloudflare · marcador actualizado');return true;
   }catch(e){if(pending.length){ready=true;status('pending','Sin conexión. Se conservarán los cambios pendientes.');return true}
    status('offline','Sin conexión. No se permite editar hasta recuperar el marcador del servidor.');return false}
  }
  function enqueue(kind,model){if(!ready||conflict)return false;
   const entry={opId:idem(),kind,model:copied(model)};pending.push(entry);
   if(!store()){pending.pop();return false}
   status('pending',navigator.onLine?'Sincronizando con televisión…':`Sin conexión · ${pending.length} cambio(s) pendientes`);
   flush();return true;
  }
  async function reconnect(){if(conflict)return false;if(!ready)return boot();return flush()}
  window.addEventListener('online',reconnect);
  window.addEventListener('offline',()=>status('pending',`Sin conexión · ${pending.length} cambio(s) pendientes`));
  return {isConfigured,boot,enqueue,get ready(){return ready},get conflict(){return conflict},get pending(){return pending.length},get revision(){return revision},reconnect,close(){if(ws)ws.close();clearTimeout(retryHandle)}};
 }
 function createTV(onState,onStatus){const base=api();let ws=null,timer=null,attempt=0,stopped=false;
  function status(mode,message){onStatus?.(mode,message)}
  async function poll(){if(!validApi(base)){status('offline','Configura la URL del Worker desde setup.html');return}
   try{const data=await request(base+'/api/state');onState?.(data);status('saved','CONECTADO');}catch(e){status('offline','SIN CONEXIÓN · Último tanteo conocido')}
  }
  function socket(){if(stopped||!validApi(base))return;
   try{const u=new URL(base+'/api/ws');u.protocol=u.protocol==='https:'?'wss:':'ws:';ws=new WebSocket(u.href);
    ws.onopen=()=>{attempt=0;status('saved','CONECTADO')};
    ws.onmessage=e=>{try{const v=JSON.parse(e.data);if(v.type==='state')onState?.(v)}catch(err){}};
    ws.onclose=()=>{status('offline','SIN CONEXIÓN · Último tanteo conocido');if(!stopped){attempt++;setTimeout(socket,Math.min(20000,1000*Math.pow(1.7,attempt)))}};
    ws.onerror=()=>{};
   }catch(e){status('offline','SIN CONEXIÓN');setTimeout(socket,5000)}
  }
  async function start(){await poll();socket();timer=setInterval(()=>{if(!ws||ws.readyState!==WebSocket.OPEN)poll()},12000)}
  return {start,close(){stopped=true;if(ws)ws.close();if(timer)clearInterval(timer)}};
 }
 window.CampeadorLive={api,secret,validApi,configure,createTablet,createTV};
})();
