import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const file=new URL('../worker/src/index.js',import.meta.url);
const code=fs.readFileSync(file,'utf-8').replace(/import \{ DurableObject \} from 'cloudflare:workers';/,'').replace('export class CourtScoreRoom extends DurableObject','class CourtScoreRoom extends DurableObject').replace('export default {','const workerDefault = {')+'\nglobalThis.testing={CourtScoreRoom,workerDefault,validateModel,validateTransition,fresh};';
class FakeSql {
 constructor(){this.courts=new Map();this.ops=new Map()}
 exec(query,...args){
  if(query.startsWith('CREATE TABLE'))return{toArray:()=>[]};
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
const command=async (court,expectedRevision,opId,kind,model,role='court'+court)=>{const r=await room.fetch(new Request('https://internal/internal/command',{method:'POST',headers:{'x-ct-internal-role':role,'content-type':'application/json'},body:JSON.stringify({court,expectedRevision,opId,kind,model})}));return {status:r.status,data:await r.json()}};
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
