import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const file=new URL('../worker/src/index.js',import.meta.url);
const code=fs.readFileSync(file,'utf-8').replace(/import \{ DurableObject \} from 'cloudflare:workers';/,'').replace('export class CourtScoreRoom extends DurableObject','class CourtScoreRoom extends DurableObject').replace('export default {','const workerDefault = {')+'\nglobalThis.testing={CourtScoreRoom,workerDefault,validateModel,validateTransition,fresh};';
class FakeSql {
 constructor(){this.courts=new Map();this.ops=new Map();this.gens=new Map();this.invites=new Map();this.sessions=new Map()}
 exec(query,...args){
  if(query.startsWith('CREATE TABLE'))return{toArray:()=>[]};
  if(query.startsWith('INSERT OR IGNORE INTO guest_generation')){if(!this.gens.has(args[0]))this.gens.set(args[0],0);return {toArray:()=>[]}}
  if(query.startsWith('SELECT generation FROM guest_generation'))return {toArray:()=>[{generation:this.gens.get(args[0])}]};
  if(query.startsWith('UPDATE guest_generation')){this.gens.set(args[0],this.gens.get(args[0])+1);return {toArray:()=>[]}};
  if(query.startsWith('INSERT INTO guest_invites')){this.invites.set(args[0],{court:args[1],generation:args[2],expires:args[3],used:0});return {toArray:()=>[]}};
  if(query.startsWith('SELECT court,generation,expires,used FROM guest_invites'))return {toArray:()=>this.invites.has(args[0])?[this.invites.get(args[0])]:[]};
  if(query.startsWith('UPDATE guest_invites SET used')){const v=this.invites.get(args[0]);if(v&&!v.used){v.used=1;return{rowsWritten:1}}return{rowsWritten:0}};
  if(query.startsWith('INSERT INTO guest_sessions')){this.sessions.set(args[0],{court:args[1],generation:args[2],expires:args[3]});return{toArray:()=>[]}};
  if(query.startsWith('SELECT court,generation,expires FROM guest_sessions'))return{toArray:()=>this.sessions.has(args[0])?[this.sessions.get(args[0])]:[]};
  if(query.startsWith('DELETE FROM guest_invites WHERE expires<')){for(const [k,v] of this.invites)if(v.expires<args[0])this.invites.delete(k);return{toArray:()=>[]}};
  if(query.startsWith('DELETE FROM guest_sessions WHERE expires<')){for(const [k,v] of this.sessions)if(v.expires<args[0])this.sessions.delete(k);return{toArray:()=>[]}};
  if(query.startsWith('DELETE FROM guest_invites')){for(const [k,v] of this.invites)if(v.court===args[0])this.invites.delete(k);return{toArray:()=>[]}};
  if(query.startsWith('DELETE FROM guest_sessions')){for(const [k,v] of this.sessions)if(v.court===args[0])this.sessions.delete(k);return{toArray:()=>[]}};
  if(query.startsWith('INSERT OR IGNORE INTO courts')){if(!this.courts.has(args[0]))this.courts.set(args[0],{rev:0,payload:args[2]});return{toArray:()=>[]}}
  if(query.startsWith('SELECT rev,payload FROM courts'))return{toArray:()=>[this.courts.get(args[0])]};
  if(query.startsWith('SELECT response FROM operations'))return{toArray:()=>this.ops.has(args[0])?[{response:this.ops.get(args[0]).response}]:[]};
  if(query.startsWith('UPDATE courts SET')){const row=this.courts.get(args[2]);assert.equal(row.rev,args[3]);this.courts.set(args[2],{rev:args[0],payload:args[1]});return{toArray:()=>[]}}
  if(query.startsWith('INSERT INTO operations')){this.ops.set(args[0],{revision:args[2],response:args[3]});return{toArray:()=>[]}}
  throw Error('SQL no simulado: '+query)
 }
}
const sql=new FakeSql();
const ctx={storage:{sql,transactionSync:f=>f()},getWebSockets:()=>[]};
const globals={DurableObject:class{constructor(ctx,env){this.ctx=ctx;this.env=env}},structuredClone,Date,JSON,Number,Math,URL,Response,Request,WebSocketPair:class{},console,crypto:globalThis.crypto,TextEncoder,Uint8Array};
vm.runInNewContext(code,globals);
const {CourtScoreRoom}=globals.testing;
const room=new CourtScoreRoom(ctx,{});
const read=async n=>(await (await room.fetch(new Request('https://internal/internal/state'))).json()).courts[n];
const snap=m=>{const{history,...x}=m;return structuredClone(x)};
const command=async (court,expectedRevision,opId,kind,model,role='court'+court,guestToken='')=>{const r=await room.fetch(new Request('https://internal/internal/command',{method:'POST',headers:{'x-ct-internal-role':role,'x-ct-internal-guest-token':guestToken,'content-type':'application/json'},body:JSON.stringify({court,expectedRevision,opId,kind,model})}));return {status:r.status,data:await r.json()}};
let current=await read('1');assert.equal(current.revision,0);assert.equal(current.model.state,'ready');
let started=structuredClone(current.model);started.history.push(snap(current.model));started.startedAt=new Date().toISOString();started.state='playing';
let r=await command(1,0,'op_test_start_1','start',started);assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.revision,1);
// Repetir la misma operación no duplica el registro.
r=await command(1,0,'op_test_start_1','start',started);assert.equal(r.status,200);assert.equal(r.data.revision,1);
current=await read('1');let game=structuredClone(current.model);game.history.push(snap(current.model));game.sets[0].a=1;
r=await command(1,1,'op_test_game_2','game',game);assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.revision,2);
// Conflictos y permisos.
r=await command(1,1,'op_test_stale_3','game',game);assert.equal(r.status,409);
r=await command(1,2,'op_test_wrong_4','undo',game,'court2');assert.equal(r.status,403);
// Un intento de incrementar dos juegos a la vez es rechazado.
current=await read('1');let cheating=structuredClone(current.model);cheating.history.push(snap(current.model));cheating.sets[0].a=3;
r=await command(1,2,'op_test_invalid_5','game',cheating);assert.equal(r.status,400);
// Deshacer después de guardar, retorna a 0 y baja el historial.
current=await read('1');let undo=structuredClone(current.model.history.at(-1));undo.history=current.model.history.slice(0,-1);
r=await command(1,2,'op_test_undo_6','undo',undo);assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.revision,3);assert.equal(r.data.model.sets[0].a,0);
// La pista 2 sigue intacta.
const other=await read('2');assert.equal(other.revision,0);
console.log('OK: estado inicial, inicio, idempotencia, juego, conflicto, autorización, tanteo inválido, deshacer y aislamiento entre pistas.');

// Generación QR real con token opaco, un solo canje y revocación.
const guestCall=async(path,body)=>{const r=await room.fetch(new Request('https://internal/internal/guest/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r.status,data:await r.json()}};
let invite=await guestCall('invite',{court:1});assert.equal(invite.status,200,JSON.stringify(invite.data));assert.match(invite.data.code,/^[a-f0-9]{64}$/);
let claim=await guestCall('claim',{court:1,code:invite.data.code});assert.equal(claim.status,200,JSON.stringify(claim.data));
let repeated=await guestCall('claim',{court:1,code:invite.data.code});assert.equal(repeated.status,403);
current=await read('1');game=structuredClone(current.model);game.history.push(snap(current.model));game.sets[0].a=1;
r=await command(1,current.revision,'op_guest_valid_7','game',game,'guest',claim.data.token);assert.equal(r.status,200,JSON.stringify(r.data));
let denial=await command(2,0,'op_guest_wrong_court','start',structuredClone(other.model),'guest',claim.data.token);assert.equal(denial.status,403);
let revoked=await guestCall('revoke',{court:1});assert.equal(revoked.data.ok,true);
current=await read('1');game=structuredClone(current.model);game.history.push(snap(current.model));game.sets[0].a=2;
r=await command(1,current.revision,'op_guest_revoked_8','game',game,'guest',claim.data.token);assert.equal(r.status,403);
console.log('OK: QR de un solo uso, permisos del invitado por pista, modificación autorizada y revocación.');
// Consulta de reservas: solo admin, solo fecha de Madrid, SIN filtrar por hora o pista.
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const env={SCORE_ROOM:{idFromName:()=>1,get:()=>room},ADMIN_TOKEN:'Z'.repeat(40),ALLOWED_ORIGINS:'https://ligasdetenis.github.io',SCORE_BRIDGE_TOKEN:'K'.repeat(44),LEAGUE_API:{fetch:async(url,opts)=>{assert.equal(opts.headers['x-score-bridge'],env.SCORE_BRIDGE_TOKEN);return new Response(JSON.stringify({ok:true,matches:[{id:'one',a:'A',b:'B',category:'LIGA',date:today,time:'08:00',court:'2',booked:true},{id:'other',a:'C',b:'D',date:'1999-01-01',booked:true}] }),{headers:{'content-type':'application/json'}})}}};
let listing=await globals.testing.workerDefault.fetch(new Request('https://score.test/api/fixtures/today',{headers:{authorization:'Bearer '+env.ADMIN_TOKEN}}),env);
assert.equal(listing.status,200);let view=await listing.json();assert.equal(view.matches.length,1);assert.equal(view.matches[0].court,'2');assert.equal(view.matches[0].time,'08:00');
listing=await globals.testing.workerDefault.fetch(new Request('https://score.test/api/fixtures/today'),env);assert.equal(listing.status,403);
console.log('OK: integración de solo lectura restringida a ADMIN_TOKEN y filtro únicamente por fecha.');
