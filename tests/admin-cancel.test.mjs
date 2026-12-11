import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const file=new URL('../worker/src/index.js',import.meta.url);
const code=fs.readFileSync(file,'utf8').replace(/import \{ DurableObject \} from 'cloudflare:workers';/,'').replace('export class CourtScoreRoom extends DurableObject','class CourtScoreRoom extends DurableObject').replace('export default {','const workerDefault = {')+'\nglobalThis.testqr={CourtScoreRoom,workerDefault};';
class Sql{
 constructor(){this.courts=new Map();this.gens=new Map();this.sessions=new Map();this.friends=new Map();this.invites=new Map();this.ops=new Map();this.done=new Map()}
 exec(q,...a){let rows=[],n=0;
 if(q.startsWith('CREATE TABLE')){}else if(q.startsWith('INSERT OR IGNORE INTO guest_generation')){if(!this.gens.has(a[0]))this.gens.set(a[0],0)}else if(q.startsWith('INSERT OR IGNORE INTO courts')){if(!this.courts.has(a[0]))this.courts.set(a[0],{rev:a[1],payload:a[2]})}
 else if(q.startsWith('SELECT friendly_id FROM completed_friendlies WHERE friendly_id=')){const r=this.done.get(a[0]);rows=r?[{friendly_id:a[0]}]:[]}
 else if(q.startsWith('SELECT friendly_id FROM completed_friendlies'))rows=[...this.done.keys()].map(friendly_id=>({friendly_id}));
 else if(q.startsWith('INSERT OR IGNORE INTO completed_friendlies')){if(!this.done.has(a[0]))this.done.set(a[0],a[1]);n=1}
 else if(q.startsWith('SELECT rev,payload FROM courts'))rows=[this.courts.get(a[0])];
 else if(q.startsWith('SELECT generation FROM guest_generation'))rows=[{generation:this.gens.get(a[0])}];
 else if(q.startsWith('UPDATE guest_generation'))this.gens.set(a[0],this.gens.get(a[0])+1);
 else if(q.startsWith('DELETE FROM guest_invites WHERE court')){for(const [id,r] of this.invites)if(r.court===a[0])this.invites.delete(id)}
 else if(q.startsWith('DELETE FROM guest_sessions WHERE court')){for(const [id,r] of this.sessions)if(r.court===a[0])this.sessions.delete(id)}
 else if(q.startsWith('INSERT INTO guest_sessions')){this.sessions.set(a[0],{court:a[1],generation:a[2],expires:a[3]})}
 else if(q.startsWith('SELECT court,generation,expires FROM guest_sessions')){const r=this.sessions.get(a[0]);rows=r?[r]:[]}
 else if(q.startsWith('INSERT INTO friendlies(')){this.friends.set(a[0],{id:a[0],a:a[1],b:a[2],category:a[3],format:a[4],createdAt:a[5]});n=1}
 else if(q.startsWith('SELECT id,a,b,category,format FROM friendlies WHERE id=')){const r=this.friends.get(a[0]);rows=r?[r]:[]}
 else if(q.startsWith('SELECT id,a,b,category,format,created_at AS createdAt FROM friendlies'))rows=[...this.friends.values()];
 else if(q.startsWith('UPDATE courts SET')){const r=this.courts.get(a[2]);assert.equal(r.rev,a[3]);this.courts.set(a[2],{rev:a[0],payload:a[1]});n=1}
 else if(q.startsWith('SELECT response FROM operations')){const r=this.ops.get(a[0]);rows=r?[r]:[]}
 else if(q.startsWith('INSERT INTO cancelled_matches')){n=1}
 else if(q.startsWith('INSERT INTO operations'))this.ops.set(a[0],{response:a[3]});
 else throw Error('SQL non mocked: '+q);
 return{toArray:()=>rows,rowsWritten:n}
 }
}
const sql=new Sql();const ctx={storage:{sql,transactionSync:f=>f()},getWebSockets:()=>[]};const global={DurableObject:class{constructor(ctx,env){this.ctx=ctx;this.env=env}},structuredClone,Date,JSON,Number,Math,URL,Response,Request,WebSocketPair:class{},console,crypto:globalThis.crypto,TextEncoder,Uint8Array};vm.runInNewContext(code,global);const room=new global.testqr.CourtScoreRoom(ctx,{});
async function post(p,v){const r=await room.fetch(new Request('https://internal'+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(v)}));return{status:r.status,data:await r.json()}}
let options=await room.fetch(new Request('https://internal/internal/court/options'));assert.equal(options.status,200);

const created=await post('/internal/friendlies',{a:'María',b:'Diego',category:'AMISTOSO',format:'best3'});
assert.equal(created.status,201);
const fid=created.data.friendly.id;
const start=await post('/internal/court/start',{court:1,choice:'saved',id:fid});
assert.equal(start.status,200);assert.equal(room.read(1).model.state,'playing');
const start2=await post('/internal/court/start',{court:2,choice:'new',a:'Alba',b:'Nora',format:'best3'});assert.equal(start2.status,200);
const stale=await post('/internal/admin/cancel',{court:1,expectedRevision:start.data.revision-1});assert.equal(stale.status,409);
const wrong=await post('/internal/admin/cancel',{court:1,expectedRevision:start2.data.revision+12});assert.equal(wrong.status,409);
const cancel=await post('/internal/admin/cancel',{court:1,expectedRevision:start.data.revision});assert.equal(cancel.status,200,JSON.stringify(cancel.data));
assert.equal(cancel.data.model.state,'ready');assert.equal(room.read(2).model.state,'playing');
assert.equal(sql.sessions.size,1);
const available=await (await room.fetch(new Request('https://internal/internal/court/options'))).json();assert.equal(available.friendlies.some(f=>f.id===fid),false);
const again=await post('/internal/admin/cancel',{court:1,expectedRevision:cancel.data.revision});assert.equal(again.status,409);
const newgame=await post('/internal/court/start',{court:1,choice:'new',a:'Roberto',b:'Diego',format:'best3'});assert.equal(newgame.status,200);
console.log('OK: cancelar pista en juego, revisión obsoleta bloqueada, QR revocado, amistoso archivado, otra pista intacta y nuevo inicio.');
