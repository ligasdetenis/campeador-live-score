import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const src=fs.readFileSync(new URL('../worker/src/index.js',import.meta.url),'utf8')
  .replace(/import \{ DurableObject \} from 'cloudflare:workers';/,'')
  .replace('export class CourtScoreRoom extends DurableObject','class CourtScoreRoom extends DurableObject')
  .replace('export default {','const workerDefault = {')
  +'\nglobalThis.verify={CourtScoreRoom,validateTransition,validateModel,fresh};';
const globals={DurableObject:class{},structuredClone,Date,JSON,Number,Math,URL,Response,Request,WebSocketPair:class{},console,crypto:globalThis.crypto,TextEncoder,Uint8Array};
vm.runInNewContext(src,globals);
const {validateTransition,validateModel,fresh}=globals.verify;
const before=fresh(1);
const assigned={...structuredClone(before),a:'Jugador real 1',b:'Jugador real 2',category:'Primera categoría',source:'liga',fixtureId:'fixture-123'};
assert.equal(validateModel(assigned,1),null);
assert.equal(validateTransition(before,assigned,'assign','admin'),null);
assert.match(validateTransition(before,assigned,'assign','court1'),/Solo administración/);
const playing={...structuredClone(before),state:'playing',startedAt:new Date().toISOString()};
assert.match(validateTransition(playing,assigned,'assign','admin'),/en juego/);
const ended={...structuredClone(playing),state:'finished',finishedAt:new Date().toISOString(),outcome:'wo',winnerSide:'a',retiredSide:'b'};
assert.equal(validateTransition(ended,assigned,'assign','admin'),null);
const bad={...structuredClone(assigned),sets:[{a:1,b:0,tb:null}]};
assert.match(validateTransition(before,bad,'assign','admin'),/reiniciar/);
const resumed={...structuredClone(assigned),state:'playing',startedAt:new Date().toISOString(),history:[{...structuredClone(assigned),history:undefined}]};
assert.equal(validateTransition(assigned,resumed,'start','court1'),null);
const tampered={...structuredClone(resumed),a:'Otro nombre'};
assert.match(validateTransition(resumed,tampered,'game','court1'),/solo los modifica/);
console.log('OK: asignación solo admin, formato, protección en juego, reinicio, partido terminado, inicio por pista y protección de identidad.');
