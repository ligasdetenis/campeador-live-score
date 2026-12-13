// CAMPEADOR LIVE SCORE · v0.7.8 iniciar partido preparado desde QR fijo
// Worker y Durable Object completamente independientes de la liga existente.
import { DurableObject } from 'cloudflare:workers';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const MAX_PAYLOAD = 30000;
const MADRID_DAY=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const guestHex=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const secureCode=()=>{const v=new Uint8Array(32);crypto.getRandomValues(v);return Array.from(v).map(x=>x.toString(16).padStart(2,'0')).join('');};
const clean = v => typeof v === 'string' ? v.trim() : '';
const respond = (data, status=200, headers={}) => new Response(JSON.stringify(data), {status, headers: {...JSON_HEADERS,...headers}});
const fresh = court => ({ version:4, court, a: court===1?'JUGADOR DEMO A':'JUGADOR DEMO C', b:court===1?'JUGADOR DEMO B':'JUGADOR DEMO D', category:'PARTIDO DE PRUEBA', format:'super', state:'ready', startedAt:null,finishedAt:null,sets:[{a:0,b:0,tb:null}],updatedAt:null,lastSaveAt:null,outcome:'normal',retiredSide:null,winnerSide:null,history:[] });
const formats=new Set(['super','best3','single','short','two']);
function isISO(v) {return typeof v==='string' && !Number.isNaN(Date.parse(v)) && v.length<50;}
function validSet(a,b,format) {
 if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<0) return false;
 const hi=Math.max(a,b),lo=Math.min(a,b);
 return format==='short' ? (hi===4&&lo<=2)||(hi===5&&(lo===3||lo===4)) : (hi===6&&lo<=4)||(hi===7&&(lo===5||lo===6));
}
function wins(s,format) {let a=0,b=0;for(const x of s){if(x.super){if(Math.max(x.a,x.b)>=10&&Math.abs(x.a-x.b)>=2)x.a>x.b?a++:b++;}else if(validSet(x.a,x.b,format)){x.a>x.b?a++:b++;}}return {a,b};}
function complete(m) {
 const sc=wins(m.sets,m.format),normal=m.sets.filter(s=>!s.super).length;
 if(m.format==='two')return normal===2&&m.sets.every(x=>validSet(x.a,x.b,m.format));
 return sc.a>=(m.format==='single'?1:2)||sc.b>=(m.format==='single'?1:2);
}
function validateModel(m,court) {
 if(!m || typeof m!=='object' || m.version!==4 || m.court!==court) return 'Identificación de pista incorrecta';
 if(!formats.has(m.format)||!['ready','playing','finished'].includes(m.state))return 'Formato o estado incorrecto';
 if(typeof m.a!=='string'||typeof m.b!=='string'||m.a.length>110||m.b.length>110||!m.a.trim()||!m.b.trim())return 'Jugadores no válidos';
 if(typeof m.category!=='string'||m.category.length>150)return 'Categoría incorrecta';
 if(m.fixtureId!==undefined&&(typeof m.fixtureId!=='string'||m.fixtureId.length>120))return 'ID de partido incorrecto';
 if(m.source!==undefined&&!['liga','amistoso','manual','demo'].includes(m.source))return 'Origen incorrecto';
 if(m.friendlyId!==undefined&&!/^[a-f0-9]{32}$/.test(m.friendlyId))return 'ID de amistoso incorrecto';
 if(!Array.isArray(m.sets)||!m.sets.length||m.sets.length>3)return 'Número de sets incorrecto';
 if(!Array.isArray(m.history)||m.history.length>60)return 'Historial incorrecto';
 for(const x of m.sets){if(!x||!Number.isInteger(x.a)||!Number.isInteger(x.b)||x.a<0||x.b<0||x.a>99||x.b>99)return 'Tanteo no válido';
  if(!x.super&&(x.a>(m.format==='short'?5:7)||x.b>(m.format==='short'?5:7)))return 'Juegos fuera de rango';
  if(x.super&&(m.format!=='super'||Math.max(x.a,x.b)>99))return 'Super tie-break incorrecto';
  if(x.tb!=null){if(!Number.isInteger(x.tb.a)||!Number.isInteger(x.tb.b)||Math.max(x.tb.a,x.tb.b)<7||Math.abs(x.tb.a-x.tb.b)<2||!validSet(x.a,x.b,m.format)|| (x.tb.a>x.tb.b)!==(x.a>x.b))return 'Tie-break incorrecto';}
 }
 if(m.state==='playing'&&!isISO(m.startedAt))return 'Falta hora de inicio';
 if(m.state==='finished'&&!isISO(m.finishedAt))return 'Falta hora de finalización';
 if(!['normal','retirement','wo'].includes(m.outcome))return 'Tipo de cierre incorrecto';
 if(m.state==='finished'&&m.outcome==='normal'&&!complete(m))return 'El partido todavía no está completado';
 if(m.state==='finished'&&m.outcome!=='normal'&&(!['a','b'].includes(m.retiredSide)||m.winnerSide!==(m.retiredSide==='a'?'b':'a')))return 'Ganador de retirada/WO incorrecto';
 if(m.state==='finished'&&m.outcome==='retirement'&&!isISO(m.startedAt))return 'La retirada exige partido iniciado';
 return null;
}
const withoutHistory = x => {if(!x)return x;const {history,updatedAt,lastSaveAt,...rest}=x;return rest;};
const equal = (a,b) => JSON.stringify(a)===JSON.stringify(b);
function validateTransition(before,after,kind,role) {
 if(kind==='assign'){
  if(role!=='admin')return 'Solo administración puede asignar partidos';
  if(before.state==='playing')return 'No se puede sustituir un encuentro en juego';
  if(after.state!=='ready'||after.startedAt!==null||after.finishedAt!==null||after.history.length!==0||after.sets.length!==1||!equal(after.sets[0],{a:0,b:0,tb:null})||after.outcome!=='normal'||after.retiredSide!==null||after.winnerSide!==null)return 'La asignación debe reiniciar el marcador';
  if(before.state==='ready'&&!equal(before.sets,[{a:0,b:0,tb:null}]))return 'Marcador preparado con juegos: pide una revisión antes de sustituirlo';
  return null;
 }
 if(role==='admin')return null;
 if(!equal([before.a,before.b,before.category,before.format,before.fixtureId,before.source,before.friendlyId],[after.a,after.b,after.category,after.format,after.fixtureId,after.source,after.friendlyId]))return 'Los datos del encuentro solo los modifica Administración';
 if(!['start','game','superpoint','undo','tiebreak','finish','retirement','wo'].includes(kind))return 'Acción no permitida';
 const prevHist=before.history||[],nextHist=after.history||[];
 if(kind==='undo'){
  const back=prevHist.at(-1);
  if(!back||!equal(withoutHistory(after),withoutHistory(back))||!equal(nextHist.map(withoutHistory),prevHist.slice(0,-1).map(withoutHistory)))return 'Deshacer no coincide con el historial guardado';
  return null;
 }
 // Las acciones normales deben conservar un checkpoint exacto.
 const expected=[...prevHist.slice(-59),(({history,...x})=>x)(before)];
 if(!equal(nextHist.map(withoutHistory),expected.map(withoutHistory)))return 'Historial de cambios incoherente';
 if(kind==='start'){
  if(before.state!=='ready'||after.state!=='playing'||!isISO(after.startedAt)||!equal(before.sets,after.sets))return 'Inicio no permitido';
 } else if(kind==='game') {
  if(!equal([before.finishedAt,before.outcome,before.retiredSide,before.winnerSide],[after.finishedAt,after.outcome,after.retiredSide,after.winnerSide]))return 'Un juego no puede cambiar la finalización';
  if(before.state!=='playing'||after.state!=='playing'||before.startedAt!==after.startedAt)return 'El partido no está en juego';
  let original=before.sets,modified=after.sets;
  if(modified.length!==original.length&&modified.length!==original.length+1)return 'Cambio de set incoherente';
  const idx=original.length-1,old=original[idx],now=modified[idx];
  if(old.super||!now||now.super||(!equal(original.slice(0,idx),modified.slice(0,idx))))return 'Set incorrecto';
  if(Math.abs(now.a-old.a)+Math.abs(now.b-old.b)!==1)return 'Solo se permite un juego por pulsación';
  if(modified.length===original.length+1&&(!validSet(now.a,now.b,after.format)||!equal(modified[idx+1],modified[idx+1].super?{a:0,b:0,super:true}:{a:0,b:0,tb:null})))return 'Cambio de set incorrecto';
 } else if(kind==='superpoint') {
  if(before.state!=='playing'||after.state!=='playing'||before.startedAt!==after.startedAt||after.format!=='super')return 'Super tie-break no permitido';
  if(before.sets.length!==3||after.sets.length!==3||!equal(before.sets.slice(0,-1),after.sets.slice(0,-1)))return 'Sets alterados';
  const old=before.sets[2],now=after.sets[2];
  if(!old.super||!now.super||Math.abs(old.a-now.a)+Math.abs(old.b-now.b)!==1||Math.max(old.a,old.b)>=10&&Math.abs(old.a-old.b)>=2)return 'Puntos del super tie-break incorrectos';
  if(!equal([before.finishedAt,before.outcome,before.retiredSide,before.winnerSide],[after.finishedAt,after.outcome,after.retiredSide,after.winnerSide]))return 'Fin de partido alterado';
 } else if(kind==='tiebreak') {
  if(!equal([before.startedAt,before.finishedAt,before.outcome,before.retiredSide,before.winnerSide],[after.startedAt,after.finishedAt,after.outcome,after.retiredSide,after.winnerSide]))return 'Datos de partido alterados';
  if(before.state!=='playing'||after.state!=='playing'||after.sets.length!==before.sets.length)return 'Tie-break no permitido';
  let changes=0;
  for(let i=0;i<before.sets.length;i++){
   if(!equal(before.sets[i],after.sets[i])){
    const old=before.sets[i],now=after.sets[i];
    if(old.super||!equal({...old,tb:now.tb},now)||old.tb)return 'Cambio de tie-break incorrecto';changes++;
   }
  }if(changes!==1)return 'Tie-break incorrecto';
 } else if(kind==='finish'){
  if(before.state!=='playing'||after.state!=='finished'||after.outcome!=='normal'||!complete(after))return 'Finalización incorrecta';
  const lastB=before.sets.at(-1),lastA=after.sets.at(-1);
  if(before.sets.length!==after.sets.length||!equal(before.sets.slice(0,-1),after.sets.slice(0,-1)))return 'No se permiten cambios de sets al finalizar';
  if(lastB.super){if(!lastA.super||Math.max(lastA.a,lastA.b)<10||Math.abs(lastA.a-lastA.b)<2)return 'Super tie-break sin completar';}
  else if(!equal(lastB,lastA))return 'Tanteo modificado al finalizar';
 } else if(kind==='retirement'||kind==='wo'){
  if(before.state!==(kind==='wo'?'ready':'playing')||after.state!=='finished'||after.outcome!==kind)return 'Retirada/WO incorrecto';
  if(!equal(before.sets,after.sets))return 'La retirada no debe modificar los juegos';
 }
 return null;
}
function sanitizeState(obj){const v=structuredClone(obj);delete v.history;return v;}
export class CourtScoreRoom extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.env=env;this.sql=ctx.storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS courts (court INTEGER PRIMARY KEY, rev INTEGER NOT NULL, payload TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS guest_generation (court INTEGER PRIMARY KEY, generation INTEGER NOT NULL DEFAULT 0)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS guest_invites (code_hash TEXT PRIMARY KEY, court INTEGER NOT NULL, generation INTEGER NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS guest_sessions (token_hash TEXT PRIMARY KEY, court INTEGER NOT NULL, generation INTEGER NOT NULL, expires INTEGER NOT NULL)');
  for(const n of [1,2])this.sql.exec('INSERT OR IGNORE INTO guest_generation(court,generation) VALUES(?,0)',n);
  this.sql.exec('CREATE TABLE IF NOT EXISTS operations (op_id TEXT PRIMARY KEY, court INTEGER NOT NULL, revision INTEGER NOT NULL, response TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS friendlies (id TEXT PRIMARY KEY, a TEXT NOT NULL, b TEXT NOT NULL, category TEXT NOT NULL, format TEXT NOT NULL, created_at TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS completed_friendlies (friendly_id TEXT PRIMARY KEY, finished_at TEXT NOT NULL)');
  this.sql.exec('CREATE TABLE IF NOT EXISTS cancelled_matches (id INTEGER PRIMARY KEY AUTOINCREMENT, court INTEGER NOT NULL, revision INTEGER NOT NULL, cancelled_at TEXT NOT NULL, payload TEXT NOT NULL)');
  for(const n of [1,2])this.sql.exec('INSERT OR IGNORE INTO courts(court,rev,payload) VALUES(?,?,?)',n,0,JSON.stringify(fresh(n)));
 }
 read(court){const r=this.sql.exec('SELECT rev,payload FROM courts WHERE court=?',court).toArray()[0];return {revision:r.rev,model:JSON.parse(r.payload)};}

 generation(court){return this.sql.exec('SELECT generation FROM guest_generation WHERE court=?',court).toArray()[0]?.generation??0;}
 validGuestRow(row,court){return !!row&&row.court===court&&row.generation===this.generation(court)&&row.expires>Date.now()&&this.read(court).model.state==='playing';}
 async guestAuthorized(token,court){if(!/^[a-f0-9]{64}$/.test(String(token||'')))return false;const hash=await guestHex(token);const row=this.sql.exec('SELECT court,generation,expires FROM guest_sessions WHERE token_hash=?',hash).toArray()[0];return this.validGuestRow(row,court);}
 async guestAction(request,path){
  const body=await request.json().catch(()=>({}));const court=Number(body.court);if(![1,2].includes(court))return respond({ok:false,error:'Pista incorrecta'},400);
  if(path==='/internal/guest/invite'){
   if(this.read(court).model.state!=='playing')return respond({ok:false,error:'Inicia el partido antes de generar el QR'},409);
   this.sql.exec('DELETE FROM guest_invites WHERE expires<?',Date.now());this.sql.exec('DELETE FROM guest_sessions WHERE expires<?',Date.now());
   const code=secureCode(),expires=Date.now()+10*60*1000;
   this.sql.exec('INSERT INTO guest_invites(code_hash,court,generation,expires,used) VALUES(?,?,?,?,0)',await guestHex(code),court,this.generation(court),expires);
   return respond({ok:true,court,code,expiresAt:new Date(expires).toISOString()});
  }
  if(path==='/internal/guest/revoke'){
   this.ctx.storage.transactionSync(()=>{this.sql.exec('DELETE FROM guest_invites WHERE court=?',court);this.sql.exec('DELETE FROM guest_sessions WHERE court=?',court);});
   return respond({ok:true,court,revoked:true});
  }
  if(path==='/internal/guest/claim'){
   const code=String(body.code||'');if(!/^[a-f0-9]{64}$/.test(code))return respond({ok:false,error:'QR no válido'},400);
   const hash=await guestHex(code);const row=this.sql.exec('SELECT court,generation,expires,used FROM guest_invites WHERE code_hash=?',hash).toArray()[0];
   if(!row||row.court!==court||row.used||!this.validGuestRow(row,court))return respond({ok:false,error:'QR caducado, utilizado o partido no disponible'},403);
   const session=secureCode(),expires=Math.min(Date.now()+120*60*1000,Date.now()+4*60*60*1000);
   const sessionHash=await guestHex(session);
   this.ctx.storage.transactionSync(()=>{const updated=this.sql.exec('UPDATE guest_invites SET used=1 WHERE code_hash=? AND used=0',hash);if(updated.rowsWritten!==1)throw Error('QR ya utilizado');this.sql.exec('INSERT INTO guest_sessions(token_hash,court,generation,expires) VALUES(?,?,?,?)',sessionHash,court,this.generation(court),expires);});
   return respond({ok:true,court,token:session,expiresAt:new Date(expires).toISOString()});
  }
  return respond({ok:false,error:'Acción desconocida'},404);
 }
 publicState(){return {ok:true,serverTime:new Date().toISOString(),courts:{'1':this.read(1),'2':this.read(2)}};}
 broadcast(state){const msg=JSON.stringify({type:'state',...state});for(const s of this.ctx.getWebSockets()){try{s.send(msg)}catch(e){}}}
 async fetch(request){const path=new URL(request.url).pathname;
  if(path==='/internal/state')return respond(this.publicState());
  if(path==='/internal/court/options'&&request.method==='GET'){
   const archived=new Set(this.sql.exec('SELECT friendly_id FROM completed_friendlies').toArray().map(x=>x.friendly_id));
   const friendlies=this.sql.exec('SELECT id,a,b,category,format,created_at AS createdAt FROM friendlies ORDER BY created_at DESC LIMIT 300').toArray().filter(x=>!archived.has(x.id)).slice(0,100);
   return respond({ok:true,friendlies});
  }
  if(path==='/internal/court/start'&&request.method==='POST'){
   const v=await request.json().catch(()=>({})),court=Number(v.court);
   if(![1,2].includes(court))return respond({ok:false,error:'Pista incorrecta'},400);
   const old=this.read(court);
   if(old.model.state==='playing')return respond({ok:false,error:'Esta pista ya tiene un partido en juego. No se puede sustituir.',code:'OCCUPIED'},409);
   // Un partido asignado por Administración en estado 'ready' se inicia desde el QR fijo.
   // No reemplazamos los datos elegidos por Administración: solo se adquiere el control temporal.
   if(v.choice==='prepared'){
    const m=old.model;
    if(m.state!=='ready'||m.a==='PISTA DISPONIBLE'||m.category==='PARTIDO DE PRUEBA'||!m.a||!m.b)
     return respond({ok:false,error:'No hay ningún encuentro preparado en esta pista.'},409);
    if(v.expectedRevision!==old.revision)return respond({ok:false,error:'El encuentro preparado ha cambiado. Actualiza el QR e inténtalo de nuevo.',code:'CONFLICT'},409);
    const other=this.read(court===1?2:1).model;
    if(m.fixtureId&&other.state==='playing'&&other.fixtureId===m.fixtureId)
     return respond({ok:false,error:'Ese enfrentamiento ya está en juego en la otra pista.'},409);
    const now=new Date().toISOString(),token=secureCode(),tokenHash=await guestHex(token),expires=Date.now()+4*60*60*1000;
    const model={...m,state:'playing',startedAt:now,finishedAt:null,updatedAt:now,lastSaveAt:now,history:[]};
    const error=validateModel(model,court);if(error)return respond({ok:false,error},400);
    const revision=old.revision+1;
    this.ctx.storage.transactionSync(()=>{
     const latest=this.read(court);
     if(latest.revision!==old.revision||latest.model.state!=='ready')throw Error('El partido ha cambiado antes de iniciarse');
     this.sql.exec('UPDATE guest_generation SET generation=generation+1 WHERE court=?',court);
     this.sql.exec('DELETE FROM guest_invites WHERE court=?',court);
     this.sql.exec('DELETE FROM guest_sessions WHERE court=?',court);
     this.sql.exec('UPDATE courts SET rev=?,payload=? WHERE court=? AND rev=?',revision,JSON.stringify(model),court,old.revision);
     this.sql.exec('INSERT INTO guest_sessions(token_hash,court,generation,expires) VALUES(?,?,?,?)',tokenHash,court,this.generation(court),expires);
    });
    this.broadcast({ok:true,courts:{[String(court)]:{revision,model}},serverTime:now});
    return respond({ok:true,court,token,expiresAt:new Date(expires).toISOString(),revision,model});
   }
   let a='',b='',category='',format='',source='',fixtureId='',friendlyId='';
   if(v.choice==='saved'){
    const f=this.sql.exec('SELECT id,a,b,category,format FROM friendlies WHERE id=?',clean(v.id)).toArray()[0];
    if(!f)return respond({ok:false,error:'Amistoso no encontrado'},404);
    if(this.sql.exec('SELECT friendly_id FROM completed_friendlies WHERE friendly_id=?',f.id).toArray().length)return respond({ok:false,error:'Este amistoso ya ha finalizado; crea otro encuentro si queréis volver a jugar'},409);
    ({a,b,category,format}=f);source='amistoso';friendlyId=f.id;
   }else if(v.choice==='new'){
    a=clean(v.a);b=clean(v.b);category='PARTIDO AMISTOSO';format=clean(v.format)||'super';source='amistoso';
   }else if(v.choice==='liga'){
    const verified=v.verified;
    if(!verified||verified.booked!==true||verified.date!==MADRID_DAY())return respond({ok:false,error:'Encuentro no comprobado en las reservas de hoy'},403);
    a=clean(verified.a);b=clean(verified.b);category=clean(verified.category)||'LIGA';format='super';fixtureId=clean(verified.id);source='liga';
    if(this.read(court===1?2:1).model.state==='playing'&&this.read(court===1?2:1).model.fixtureId===fixtureId)return respond({ok:false,error:'Ese enfrentamiento ya está en juego en la otra pista'},409);
   }else return respond({ok:false,error:'Opción incorrecta'},400);
   if(!a||!b||a.length>110||b.length>110||a.toLocaleLowerCase('es')===b.toLocaleLowerCase('es')||!formats.has(format)||category.length>150||fixtureId.length>120)return respond({ok:false,error:'Jugadores o formato incorrectos'},400);
   const now=new Date().toISOString(),token=secureCode(),tokenHash=await guestHex(token);
   const expires=Date.now()+4*60*60*1000;
   const model={...fresh(court),a,b,category,format,source,fixtureId,...(friendlyId?{friendlyId}:{}),state:'playing',startedAt:now,updatedAt:now,lastSaveAt:now,history:[]};
   const error=validateModel(model,court);if(error)return respond({ok:false,error},400);
   const rev=old.revision+1;
   this.ctx.storage.transactionSync(()=>{
    // La operación de alta, bloqueo y revocación del encuentro anterior es atómica.
    if(this.read(court).revision!==old.revision||this.read(court).model.state==='playing')throw Error('La pista se ha ocupado');
    this.sql.exec('UPDATE guest_generation SET generation=generation+1 WHERE court=?',court);
    this.sql.exec('DELETE FROM guest_invites WHERE court=?',court);
    this.sql.exec('DELETE FROM guest_sessions WHERE court=?',court);
    this.sql.exec('UPDATE courts SET rev=?,payload=? WHERE court=? AND rev=?',rev,JSON.stringify(model),court,old.revision);
    this.sql.exec('INSERT INTO guest_sessions(token_hash,court,generation,expires) VALUES(?,?,?,?)',tokenHash,court,this.generation(court),expires);
   });
   this.broadcast({ok:true,courts:{[String(court)]:{revision:rev,model}},serverTime:now});
   return respond({ok:true,court,token,expiresAt:new Date(expires).toISOString(),revision:rev,model});
  }
  if(path==='/internal/admin/cancel'&&request.method==='POST'){
   const v=await request.json().catch(()=>({})),court=Number(v.court),expected=Number(v.expectedRevision);
   if(![1,2].includes(court)||!Number.isSafeInteger(expected)||expected<0)return respond({ok:false,error:'Pista o revisión incorrecta'},400);
   const before=this.read(court);
   if(before.revision!==expected)return respond({ok:false,error:'El marcador cambió. Actualiza las pistas e inténtalo de nuevo.',code:'CONFLICT'},409);
   if(!['ready','playing'].includes(before.model.state)||before.model.a==='PISTA DISPONIBLE')return respond({ok:false,error:'Esta pista ya está libre o no tiene un encuentro asignado'},409);
   const now=new Date().toISOString(),revision=before.revision+1;
   const next={...fresh(court),a:'PISTA DISPONIBLE',b:'SIN PARTIDO',category:'ESPERANDO ENCUENTRO',updatedAt:now,lastSaveAt:now};
   this.ctx.storage.transactionSync(()=>{
    const latest=this.read(court);
    if(latest.revision!==expected||!['ready','playing'].includes(latest.model.state)||latest.model.a==='PISTA DISPONIBLE')throw Error('El marcador se modificó durante la operación');
    this.sql.exec('INSERT INTO cancelled_matches(court,revision,cancelled_at,payload) VALUES(?,?,?,?)',court,expected,now,JSON.stringify(before.model));
    if(before.model.state==='playing'&&before.model.friendlyId)this.sql.exec('INSERT OR IGNORE INTO completed_friendlies(friendly_id,finished_at) VALUES(?,?)',before.model.friendlyId,now);
    this.sql.exec('UPDATE guest_generation SET generation=generation+1 WHERE court=?',court);
    this.sql.exec('DELETE FROM guest_invites WHERE court=?',court);
    this.sql.exec('DELETE FROM guest_sessions WHERE court=?',court);
    this.sql.exec('UPDATE courts SET rev=?,payload=? WHERE court=? AND rev=?',revision,JSON.stringify(next),court,expected);
   });
   this.broadcast({ok:true,courts:{[String(court)]:{revision,model:next}},serverTime:now});
   return respond({ok:true,court,revision,cancelled:true,model:next});
  }
  if(path==='/internal/friendlies'&&request.method==='GET'){
   const archived=new Set(this.sql.exec('SELECT friendly_id FROM completed_friendlies').toArray().map(x=>x.friendly_id));
   const friendlies=this.sql.exec('SELECT id,a,b,category,format,created_at AS createdAt FROM friendlies ORDER BY created_at DESC LIMIT 300').toArray().filter(x=>!archived.has(x.id));
   return respond({ok:true,friendlies});
  }
  if(path==='/internal/friendlies'&&request.method==='POST'){
   const v=await request.json().catch(()=>({}));
   const a=clean(v.a),b=clean(v.b),category=clean(v.category)||'PARTIDO AMISTOSO',format=clean(v.format);
   if(!a||!b||a.length>110||b.length>110||a.toLocaleLowerCase('es')===b.toLocaleLowerCase('es')||category.length>150||!formats.has(format))return respond({ok:false,error:'Datos del amistoso no válidos'},400);
   const id=secureCode().slice(0,32),createdAt=new Date().toISOString();
   this.sql.exec('INSERT INTO friendlies(id,a,b,category,format,created_at) VALUES(?,?,?,?,?,?)',id,a,b,category,format,createdAt);
   return respond({ok:true,friendly:{id,a,b,category,format,createdAt}},201);
  }
  if(path==='/internal/friendlies/delete'&&request.method==='POST'){
   const v=await request.json().catch(()=>({})),id=clean(v.id);
   if(!/^[a-f0-9]{32}$/.test(id))return respond({ok:false,error:'Identificador incorrecto'},400);
   const result=this.sql.exec('DELETE FROM friendlies WHERE id=?',id);
   return respond({ok:true,deleted:result.rowsWritten===1});
  }
  if(['/internal/guest/invite','/internal/guest/revoke','/internal/guest/claim'].includes(path))return this.guestAction(request,path);
  if(path==='/internal/ws'){
   if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return respond({ok:false,error:'WebSocket requerido'},426);
   const pair=new WebSocketPair(),client=pair[0],server=pair[1];this.ctx.acceptWebSocket(server);
   server.serializeAttachment({access:'public'});
   server.send(JSON.stringify({type:'state',...this.publicState()}));
   return new Response(null,{status:101,webSocket:client});
  }
  if(path!=='/internal/command')return respond({ok:false,error:'No encontrado'},404);
  const payload=await request.json().catch(()=>({})),role=request.headers.get('x-ct-internal-role');
  if(!['court1','court2','admin','guest'].includes(role))return respond({ok:false,error:'No autorizado'},403);
  const court=Number(payload.court);
  if(court!==1&&court!==2)return respond({ok:false,error:'Pista no válida'},400);
  if(role==='guest'&&!await this.guestAuthorized(request.headers.get('x-ct-internal-guest-token'),court))return respond({ok:false,error:'Acceso temporal caducado o revocado'},403);
  if(role!=='admin'&&role!=='guest'&&role!=='court'+court)return respond({ok:false,error:'Sin permisos para esta pista'},403);
  if(role==='guest'&&!['game','superpoint','undo','tiebreak','finish','retirement'].includes(payload.kind))return respond({ok:false,error:'Acción no permitida desde el QR'},403);
  if(role==='guest'&&payload.kind==='undo'&&this.read(court).model.history?.at(-1)?.state!=='playing')return respond({ok:false,error:'Un jugador no puede deshacer el inicio del partido'},403);
  if(!/^[a-zA-Z0-9_-]{10,90}$/.test(String(payload.opId||'')))return respond({ok:false,error:'Identificador de acción no válido'},400);
  const replay=this.sql.exec('SELECT response FROM operations WHERE op_id=?',payload.opId).toArray()[0];if(replay)return respond(JSON.parse(replay.response));
  if(payload.kind==='assign'&&payload.model?.source==='liga'&&payload.model.fixtureId){const other=this.read(court===1?2:1).model;if(other.state!=='finished'&&other.fixtureId===payload.model.fixtureId)return respond({ok:false,error:'Este enfrentamiento ya está asignado a la otra pista'},409);}
  const before=this.read(court),expected=Number(payload.expectedRevision);
  if(!Number.isSafeInteger(expected)||expected<0)return respond({ok:false,error:'Versión obligatoria'},400);
  if(expected!==before.revision)return respond({ok:false,error:'Conflicto de versión',current:before,code:'CONFLICT'},409);
  const next=payload.model,err=validateModel(next,court);if(err)return respond({ok:false,error:err},400);
  const transition=validateTransition(before.model,next,String(payload.kind||''),role);
  if(transition)return respond({ok:false,error:transition},400);
  const now=new Date().toISOString();next.updatedAt=now;next.lastSaveAt=now;
  const revision=before.revision+1;const answer={ok:true,revision,court,model:next,serverTime:now,opId:payload.opId};
  // Operación de escritura síncrona y atómica en SQLite, con registro de idempotencia.
  this.ctx.storage.transactionSync(() => {
   const latest=this.read(court);
   if(latest.revision!==expected)throw new Error('Concurrent revision mismatch');
   this.sql.exec('UPDATE courts SET rev=?,payload=? WHERE court=? AND rev=?',revision,JSON.stringify(next),court,before.revision);
   this.sql.exec('INSERT INTO operations(op_id,court,revision,response) VALUES(?,?,?,?)',payload.opId,court,revision,JSON.stringify(answer));
   if(['finish','retirement','wo'].includes(payload.kind)&&before.model.friendlyId){
    this.sql.exec('INSERT OR IGNORE INTO completed_friendlies(friendly_id,finished_at) VALUES(?,?)',before.model.friendlyId,now);
   }
  });
  if(['finish','retirement','wo'].includes(payload.kind)){this.sql.exec('DELETE FROM guest_invites WHERE court=?',court);this.sql.exec('DELETE FROM guest_sessions WHERE court=?',court);}
  if(payload.kind==='assign'){this.sql.exec('UPDATE guest_generation SET generation=generation+1 WHERE court=?',court);this.sql.exec('DELETE FROM guest_invites WHERE court=?',court);this.sql.exec('DELETE FROM guest_sessions WHERE court=?',court);}
  this.broadcast({ok:true,courts:{[String(court)]:{revision,model:next}},serverTime:now});
  return respond(answer);
 }
 webSocketMessage(ws,message){if(message==='ping'){try{ws.send(JSON.stringify({type:'pong',serverTime:new Date().toISOString()}))}catch(e){}}}
 webSocketClose(ws,code,reason){try{ws.close(code,reason)}catch(e){}}
}
const cors = (origin, env) => {
 const allowed=String(env.ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean);
 return allowed.includes(origin)?{'access-control-allow-origin':origin,'vary':'Origin','access-control-allow-headers':'Authorization, Content-Type','access-control-allow-methods':'GET,POST,OPTIONS','access-control-max-age':'7200'}:null;
};
async function hashSecret(value){const bytes=new TextEncoder().encode(value);return new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));}
async function safeEquals(a,b){if(!a||!b)return false;const x=await hashSecret(a),y=await hashSecret(b);let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;}
async function roleOf(request,env){const auth=clean(request.headers.get('Authorization')).replace(/^Bearer\s+/i,'');if(auth.length<28||auth.length>256)return null;
 for(const [role,key] of [['admin','ADMIN_TOKEN'],['court1','PISTA1_TOKEN'],['court2','PISTA2_TOKEN']]){
  if(await safeEquals(auth,env[key]))return role;
 }return null;
}
export default {
 async fetch(request,env){
  const url=new URL(request.url),origin=request.headers.get('Origin')||'',allow=cors(origin,env);
  // CORS fail-closed: solo se permite acceso navegador desde los orígenes declarados.
  if(origin&&!allow)return respond({ok:false,error:'Origen no autorizado'},403);
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:allow||{}});
  const id=env.SCORE_ROOM.idFromName('CT_CAMPEADOR_SCORE_FASE3_TEST'),stub=env.SCORE_ROOM.get(id);
  if(url.pathname==='/api/health')return respond({ok:true,service:'campeador-live-score-v0.7.8',scope:'independent-test'},200,allow||{});
  if(url.pathname==='/api/state'&&request.method==='GET'){
   const result=await stub.fetch('https://internal/internal/state');return new Response(result.body,{status:result.status,headers:{...JSON_HEADERS,...(allow||{})}});
  }
  if(url.pathname==='/api/ws'&&request.headers.get('Upgrade')?.toLowerCase()==='websocket'){
   // WebSocket público y estrictamente de lectura. Sin comandos de escritura por este canal.
   return stub.fetch(new Request('https://internal/internal/ws',{headers:{Upgrade:'websocket'}}));
  }
  if(url.pathname==='/api/court/options'&&request.method==='GET'){
   const court=Number(url.searchParams.get('court'));
   if(![1,2].includes(court))return respond({ok:false,error:'Pista inválida'},400,allow||{});
   const data=await (await stub.fetch('https://internal/internal/court/options')).json();
   let matches=[],leagueAvailable=false;
   // La API principal NO se consulta sin el binding y el secreto de lectura privados.
   if(env.LEAGUE_API&&env.SCORE_BRIDGE_TOKEN){try{
    const date=MADRID_DAY(),res=await env.LEAGUE_API.fetch('https://ct-campeador-api.internal/',{method:'POST',headers:{'content-type':'application/json','x-score-bridge':env.SCORE_BRIDGE_TOKEN},body:JSON.stringify({action:'readScoreToday',date})});
    if(res.ok){const v=await res.json();if(v.ok!==false&&Array.isArray(v.matches)){leagueAvailable=true;matches=v.matches.filter(x=>x.date===date&&x.booked===true).map(x=>({id:String(x.id).slice(0,120),a:String(x.a).slice(0,110),b:String(x.b).slice(0,110),category:String(x.category||'LIGA').slice(0,150),date,source:'liga'}));}}
   }catch(e){}}
   return respond({ok:true,court,today:MADRID_DAY(),leagueAvailable,matches,friendlies:data.friendlies},200,allow||{});
  }
  if(url.pathname==='/api/court/start'&&request.method==='POST'){
   const raw=await request.text();if(raw.length>1500)return respond({ok:false,error:'Datos demasiado largos'},413,allow||{});
   let body;try{body=JSON.parse(raw)}catch{return respond({ok:false,error:'Datos incorrectos'},400,allow||{})}
   if(body.choice==='liga'){
    // El ID se comprueba de nuevo en el servidor justo al seleccionar el partido.
    if(!env.LEAGUE_API||!env.SCORE_BRIDGE_TOKEN)return respond({ok:false,error:'Consulta de liga no habilitada'},503,allow||{});
    try{const date=MADRID_DAY(),r=await env.LEAGUE_API.fetch('https://ct-campeador-api.internal/',{method:'POST',headers:{'content-type':'application/json','x-score-bridge':env.SCORE_BRIDGE_TOKEN},body:JSON.stringify({action:'readScoreToday',date})});
     const data=await r.json();if(!r.ok||data.ok===false)return respond({ok:false,error:'No se han podido verificar las reservas'},503,allow||{});
     const f=(Array.isArray(data.matches)?data.matches:[]).find(x=>x.id===body.id&&x.date===date&&x.booked===true);
     if(!f)return respond({ok:false,error:'Este partido ya no figura entre los reservados de hoy'},403,allow||{});
     body.verified={id:String(f.id),a:String(f.a),b:String(f.b),category:String(f.category||'LIGA'),date,booked:true};
    }catch(e){return respond({ok:false,error:'No se pueden verificar las reservas'},503,allow||{})}
   }
   const result=await stub.fetch('https://internal/internal/court/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
   return new Response(result.body,{status:result.status,headers:{...JSON_HEADERS,...(allow||{})}});
  }
  if(url.pathname==='/api/fixtures/today'&&request.method==='GET'){
   if(await roleOf(request,env)!=='admin')return respond({ok:false,error:'Solo administración puede consultar las reservas de liga'},403,allow||{});
   if(!env.LEAGUE_API||!env.SCORE_BRIDGE_TOKEN)return respond({ok:false,error:'Falta configurar la conexión privada con la API de la liga; consulta LEEME'},503,allow||{});
   try{
    const date=MADRID_DAY();
    const res=await env.LEAGUE_API.fetch('https://ct-campeador-api.internal/',{method:'POST',headers:{'content-type':'application/json','x-score-bridge':env.SCORE_BRIDGE_TOKEN},body:JSON.stringify({action:'readScoreToday',date})});
    const data=await res.json();if(!res.ok||data.ok===false)return respond({ok:false,error:data.error||'La API de liga no ofrece aún la lectura privada (falta instalar el parche)'},503,allow||{});
    // Filtrado defensivo adicional; NUNCA filtrar por hora o número de pista.
    const matches=(Array.isArray(data.matches)?data.matches:[]).filter(x=>x.date===date&&x.booked===true).map(x=>({id:String(x.id).slice(0,120),a:String(x.a).slice(0,110),b:String(x.b).slice(0,110),category:String(x.category||'LIGA').slice(0,150),date,time:String(x.time||''),court:String(x.court||''),booked:true,source:'liga'}));
    return respond({ok:true,date,matches,source:'ct-campeador-api'},200,allow||{});
   }catch(e){return respond({ok:false,error:'No se ha podido consultar la API interna de la liga'},503,allow||{})}
  }
  if(['/api/friendlies','/api/friendlies/delete'].includes(url.pathname)&&['GET','POST'].includes(request.method)){
   if(await roleOf(request,env)!=='admin')return respond({ok:false,error:'Solo administración puede gestionar amistosos'},403,allow||{});
   if(request.method==='GET'&&url.pathname!=='/api/friendlies')return respond({ok:false,error:'Método no permitido'},405,allow||{});
   const raw=request.method==='POST'?await request.text():'';
   if(raw.length>2048)return respond({ok:false,error:'Datos demasiado largos'},413,allow||{});
   const path=url.pathname==='/api/friendlies/delete'?'/internal/friendlies/delete':'/internal/friendlies';
   const result=await stub.fetch('https://internal'+path,{method:request.method,...(raw?{headers:{'content-type':'application/json'},body:raw}:{})});
   return new Response(result.body,{status:result.status,headers:{...JSON_HEADERS,...(allow||{})}});
  }
  if(url.pathname==='/api/admin/cancel'&&request.method==='POST'){
   if(await roleOf(request,env)!=='admin')return respond({ok:false,error:'Solo administración puede liberar una pista ocupada'},403,allow||{});
   const raw=await request.text();if(raw.length>1024)return respond({ok:false,error:'Datos demasiado largos'},413,allow||{});
   let v;try{v=JSON.parse(raw)}catch{return respond({ok:false,error:'Solicitud incorrecta'},400,allow||{})}
   if(v.confirm!==true)return respond({ok:false,error:'Confirmación explícita obligatoria'},400,allow||{});
   const result=await stub.fetch('https://internal/internal/admin/cancel',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({court:v.court,expectedRevision:v.expectedRevision})});
   return new Response(result.body,{status:result.status,headers:{...JSON_HEADERS,...(allow||{})}});
  }
  if(url.pathname==='/api/guest/claim'&&request.method==='POST'){
   const body=await request.json().catch(()=>({}));const result=await stub.fetch('https://internal/internal/guest/claim',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return new Response(result.body,{status:result.status,headers:{...JSON_HEADERS,...(allow||{})}});
  }
  if(['/api/guest/invite','/api/guest/revoke'].includes(url.pathname)&&request.method==='POST'){
   if(await roleOf(request,env)!=='admin')return respond({ok:false,error:'Solo administración puede generar o revocar un QR'},403,allow||{});
   const raw=await request.text();if(raw.length>2048)return respond({ok:false,error:'Solicitud demasiado larga'},413,allow||{});
   const result=await stub.fetch('https://internal/internal/guest/'+url.pathname.split('/').pop(),{method:'POST',headers:{'content-type':'application/json'},body:raw});return new Response(result.body,{status:result.status,headers:{...JSON_HEADERS,...(allow||{})}});
  }
  if(url.pathname==='/api/command'&&request.method==='POST'){
   let role=await roleOf(request,env);const guestToken=clean(request.headers.get('Authorization')).replace(/^Bearer\s+/i,'');if(!role&&/^[a-f0-9]{64}$/.test(guestToken))role='guest';if(!role)return respond({ok:false,error:'Credencial de pista, administrador o jugador no válida'},401,allow||{});
   const length=Number(request.headers.get('content-length')||0);if(length>MAX_PAYLOAD)return respond({ok:false,error:'Petición demasiado grande'},413,allow||{});
   const raw=await request.text();if(raw.length>MAX_PAYLOAD)return respond({ok:false,error:'Petición demasiado grande'},413,allow||{});
   let body;try{body=JSON.parse(raw)}catch{return respond({ok:false,error:'JSON incorrecto'},400,allow||{})}
   const forwarded=await stub.fetch(new Request('https://internal/internal/command',{method:'POST',headers:{'content-type':'application/json','x-ct-internal-role':role,...(role==='guest'?{'x-ct-internal-guest-token':guestToken}:{})},body:JSON.stringify(body)}));
   return new Response(forwarded.body,{status:forwarded.status,headers:{...JSON_HEADERS,...(allow||{})}});
  }
  return respond({ok:false,error:'Endpoint inexistente'},404,allow||{});
 }
};
