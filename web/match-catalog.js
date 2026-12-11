/* CAMPEADOR · V0.6 · Catálogo LOCAL de lectura: nunca escribe en la liga. */
(function(){'use strict';
const clean=x=>String(x??'').trim();
function parse(raw){
 if(!raw||typeof raw!=='object')throw Error('Archivo JSON incorrecto');
 const d=(raw.data&&typeof raw.data==='object'&&raw.data.fixtures)?raw.data:(raw.state?.fixtures?raw.state:raw);
 if(!d.fixtures || typeof d.fixtures!=='object')throw Error('No aparecen fixtures; exporta un JSON compatible de Campeador');
 const slots=Object.values(d.slots||{}).flatMap(x=>Array.isArray(x)?x:[]);
 const slotById=new Map(slots.filter(x=>x&&x.id).map(x=>[String(x.id),x]));
 const bookings=d.bookings||d.reservations||{};
 const result=[];
 for(const [key,fixtures] of Object.entries(d.fixtures)){
  if(!Array.isArray(fixtures))continue;
  for(const f of fixtures){if(!f||!clean(f.a)||!clean(f.b))continue;
   const id=clean(f.id)||key+'-'+result.length;
   const bk=bookings[id]||Object.values(bookings).find(b=>b&&String(b.matchId||b.fixtureId||'')===id)||null;
   const slot=bk?slotById.get(String(bk.slotId||'')):null;
   const cat=clean(key.split('|').slice(1).join(' · '))||clean(f.category)||'LIGA';
   const courtText=clean(slot?.court||bk?.court||'');
   const courtMatch=courtText.match(/(?:pista|court)\s*([12])|^\s*([12])\s*$/i);
   const court=courtMatch?Number(courtMatch[1]||courtMatch[2]):null;
   const date=clean(slot?.date||bk?.date||'');const time=clean(slot?.time||bk?.time||'');
   const deferred=d.postponed?.[id];
   result.push({id,a:clean(f.a),b:clean(f.b),category:cat,week:clean(key.split('|')[0]),date,time,court,booked:!!bk,postponed:!!deferred,source:'liga'});
  }
 }
 const unique=[...new Map(result.map(x=>[x.id,x])).values()];
 unique.sort((a,b)=>(a.date+' '+a.time).localeCompare(b.date+' '+b.time));
 return unique;
}
window.CampeadorCatalog={parse};
})();
