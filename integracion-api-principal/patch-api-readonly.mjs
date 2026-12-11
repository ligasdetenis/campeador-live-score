// CAMPEADOR · Aditivo y reversible. NO despliega ni modifica reservas.
// Uso: node patch-api-readonly.mjs RUTA/AL/API_WORKER/src/index.js
import fs from 'node:fs';
const file=process.argv[2];if(!file||!fs.existsSync(file)){console.error('Indica la ruta del archivo index.js ACTUAL de la API principal.');process.exit(1)}
const original=fs.readFileSync(file,'utf8');
if(original.includes('action === "readScoreToday"')){console.log('El endpoint readScoreToday ya está instalado. No se modificó.');process.exit(0)}
const anchor='      if (action === "read") {';
if(!original.includes(anchor)||!original.includes('listReservations(env)')||!original.includes('getState(env)')){console.error('La estructura de la API principal es diferente. No se ha modificado.');process.exit(2)}
const snippet=`      // CAMPEADOR LIVE SCORE · Consulta INTERNA de solo lectura, con secreto dedicado.
      if (action === "readScoreToday") {
        const bridgeSecret = String(env.SCORE_BRIDGE_TOKEN || "");
        const supplied = String(request.headers.get("x-score-bridge") || "");
        if (bridgeSecret.length < 32 || supplied.length !== bridgeSecret.length) return json({ ok:false, error:"Acceso interno no autorizado" }, 403, corsHeaders);
        const h = async v => new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v)));
        const h1 = await h(supplied), h2 = await h(bridgeSecret);let difference=0;
        for (let i=0;i<h1.length;i++) difference|=h1[i]^h2[i];
        if (difference) return json({ ok:false, error:"Acceso interno no autorizado" }, 403, corsHeaders);
        const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Madrid",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
        const state = await getState(env);
        const reservations = await listReservations(env);
        const fixtures = new Map();
        for (const [section, list] of Object.entries(state.fixtures || {})) {
          if (!Array.isArray(list)) continue;
          for (const fixture of list) {
            if (!fixture || !fixture.id || !fixture.a || !fixture.b) continue;
            const id = String(fixture.id);
            fixtures.set(id,{id,a:String(fixture.a).slice(0,110),b:String(fixture.b).slice(0,110),category:String(fixture.category||section.split("|").slice(1).join(" · ")||"LIGA").slice(0,150)});
          }
        }
        const matches=[];
        for (const [id, booking] of Object.entries(reservations || {})) {
          if (!booking || typeof booking !== "object") continue;
          // La FECHA de la reserva es el único criterio temporal; ni hora ni pista restringen.
          if (String(booking.date||"").slice(0,10)!==today) continue;
          const fixture=fixtures.get(String(id));if(!fixture)continue;
          matches.push({...fixture,date:today,time:String(booking.time||"").slice(0,30),court:String(booking.court||"").slice(0,40),booked:true});
        }
        matches.sort((a,b)=>a.time.localeCompare(b.time)||a.a.localeCompare(b.a,"es"));
        // NO devolver fotografías, PIN, perfiles, mensajes, teléfonos ni demás datos privados.
        return json({ok:true,date:today,matches},200,corsHeaders);
      }
`;
const backup=file+'.backup-antes-score-readonly';
if(fs.existsSync(backup)){console.error('Ya existe la copia de seguridad: '+backup+'; no se modifica nada.');process.exit(3)}
fs.writeFileSync(backup,original,{flag:'wx'});
fs.writeFileSync(file,original.replace(anchor,snippet+anchor));
console.log('Parche añadido. Copia de seguridad: '+backup);console.log('Revisa el diff y despliega únicamente después de validar la versión actual.');
