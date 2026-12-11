import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const file=new URL('../worker/src/index.js',import.meta.url);
const code=fs.readFileSync(file,'utf8').replace(/import \{ DurableObject \} from 'cloudflare:workers';/,'').replace('export class CourtScoreRoom extends DurableObject','class CourtScoreRoom extends DurableObject').replace('export default {','const workerDefault = {')+'\nglobalThis.testqr={CourtScoreRoom,workerDefault};';
class Sql{
 constructor(){this.courts=new Map();this.gens=new Map();this.sessions=new Map();this.friends=new Map();this.invites=new Map();this.ops=new Map()}
 exec(q,...a){let rows=[],n=0;
 if(q.startsWith('CREATE TABLE')){}else if(q.startsWith('INSERT OR IGNORE INTO guest_generation')){if(!this.gens.has(a[0]))this.gens.set(a[0],0)}else if(q.startsWith('INSERT OR IGNORE INTO courts')){if(!this.courts.has(a[0]))this.courts.set(a[0],{rev:a[1],payload:a[2]})}
 else if(q.startsWith('SELECT rev,payload FROM courts'))rows=[this.courts.get(a[0])];
 else if(q.startsWith('SELECT generation FROM guest_generation'))rows=[{generation:this.gens.get(a[0])}];
 else if(q.startsWith('UPDATE guest_generation'))this.gens.set(a[0],this.gens.get(a[0])+1);
 else if(q.startsWith('DELETE FROM guest_invites WHERE court')){for(const [id,r] of this.invites)if(r.court===a[0])this.invites.delete(id)}
 else if(q.startsWith('DELETE FROM guest_sessions WHERE court')){for(const [id,r] of this.sessions)if(r.court===a[0])this.sessions.delete(id)}
 else if(q.startsWith('INSERT INTO guest_sessions')){this.sessions.set(a[0],{court:a[1],generation:a[2],expires:a[3]})}
 else if(q.startsWith('SELECT court,generation,expires FROM guest_sessions')){const r=this.sessions.get(a[0]);rows=r?[r]:[]}
 else if(q.startsWith('SELECT id,a,b,category,format FROM friendlies WHERE id=')){const r=this.friends.get(a[0]);rows=r?[r]:[]}
 else if(q.startsWith('SELECT id,a,b,category,format,created_at AS createdAt FROM friendlies'))rows=[...this.friends.values()];
 else if(q.startsWith('UPDATE courts SET')){const r=this.courts.get(a[2]);assert.equal(r.rev,a[3]);this.courts.set(a[2],{rev:a[0],payload:a[1]});n=1}
 else if(q.startsWith('SELECT response FROM operations')){const r=this.ops.get(a[0]);rows=r?[r]:[]}
 else if(q.startsWith('INSERT INTO operations'))this.ops.set(a[0],{response:a[3]});
 else throw Error('SQL non mocked: '+q);
 return{toArray:()=>rows,rowsWritten:n}
 }
}
const sql=new Sql();const ctx={storage:{sql,transactionSync:f=>f()},getWebSockets:()=>[]};const global={DurableObject:class{constructor(ctx,env){this.ctx=ctx;this.env=env}},structuredClone,Date,JSON,Number,Math,URL,Response,Request,WebSocketPair:class{},console,crypto:globalThis.crypto,TextEncoder,Uint8Array};vm.runInNewContext(code,global);const room=new global.testqr.CourtScoreRoom(ctx,{});
async function post(p,v){const r=await room.fetch(new Request('https://internal'+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(v)}));return{status:r.status,data:await r.json()}}
let options=await room.fetch(new Request('https://internal/internal/court/options'));assert.equal(options.status,200);
const started=await post('/internal/court/start',{court:1,choice:'new',a:'Alba',b:'Diego',format:'super'});assert.equal(started.status,200,JSON.stringify(started.data));assert.equal(started.data.model.state,'playing');assert.match(started.data.token,/^[a-f0-9]{64}$/);
const blocked=await post('/internal/court/start',{court:1,choice:'new',a:'Ana',b:'Luis',format:'super'});assert.equal(blocked.status,409);assert.equal((await post('/internal/court/start',{court:2,choice:'new',a:'Ana',b:'Luis',format:'super'})).status,200);
const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(started.data.token)))).map(x=>x.toString(16).padStart(2,'0')).join('');assert.equal(sql.sessions.has(hash),true);
// Una retirada termina el partido y el controlador revoca inmediatamente todos los tokens de esa pista.
const state=started.data.model;const prior=structuredClone(state);delete prior.history;const final=structuredClone(state);final.history=[prior];final.state='finished';final.outcome='retirement';final.retiredSide='b';final.winnerSide='a';final.finishedAt=new Date().toISOString();
const x=await room.fetch(new Request('https://internal/internal/command',{method:'POST',headers:{'x-ct-internal-role':'guest','x-ct-internal-guest-token':started.data.token,'content-type':'application/json'},body:JSON.stringify({court:1,expectedRevision:started.data.revision,kind:'retirement',opId:'qrtestretire_123456',model:final})}));const y=await x.json();assert.equal(x.status,200,JSON.stringify(y));assert.equal(sql.sessions.has(hash),false);
const replay=await room.fetch(new Request('https://internal/internal/command',{method:'POST',headers:{'x-ct-internal-role':'guest','x-ct-internal-guest-token':started.data.token,'content-type':'application/json'},body:JSON.stringify({court:1,expectedRevision:started.data.revision,kind:'retirement',opId:'qrtestretire_123457',model:final})}));assert.equal(replay.status,403);
const fresh=await post('/internal/court/start',{court:1,choice:'new',a:'Nuria',b:'Pedro',format:'best3'});assert.equal(fresh.status,200);
console.log('OK: QR fijo, amistoso sin reserva, ocupación exclusiva, separación de pistas, fin y revocación del móvil, reutilización del QR fijo.');
