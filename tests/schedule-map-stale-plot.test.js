// Switching days on the schedule map while the previous day's address
// lookups are still in flight must not leave that day's pins on the map.
// Also: no CARTO tiles (they need an API key since Aug 2026).
if (/cartocdn/.test(require('fs').readFileSync(require('path').join(__dirname,'..','index.html'),'utf8'))) { console.error('FAIL: CARTO tiles still referenced'); process.exit(1); }
const fs=require('fs'),vm=require('vm');
const s=fs.readFileSync(require('path').join(__dirname,'..','index.html'),'utf8');
function grab(name){const i=s.indexOf('function '+name+'(');let d=0,j=s.indexOf('{',i);for(let k=j;k<s.length;k++){if(s[k]=='{')d++;else if(s[k]=='}'){d--;if(!d)return s.slice(i,k+1);}}}
const added=[];
const fakeLayer=(kind)=>({kind,addTo(m){added.push({kind,map:m});return this},bindPopup(){return this},getLatLng(){return {lat:0,lng:0}}});
const ctx={console,setTimeout,
 L:{divIcon:()=>({}),marker:()=>fakeLayer('marker'),polyline:()=>fakeLayer('line'),geoJSON:()=>fakeLayer('line'),latLngBounds:()=>({extend(){},isValid(){return false}})},
 window:{PentaOffices:{listSync:()=>[{name:'Abington',lat:1,lng:1,teams:['B1']},{name:'Marlborough',lat:2,lng:2,teams:['M1']}]},PentaClients:{getClient:()=>null}},
 localStorage:{getItem:()=>null,setItem(){}},
 fetch:()=>Promise.reject(new Error('offline')),
 pending:[], getClientAddrForJob:j=>j.addr,
};
ctx.geocodeAddress=(a,cb)=>ctx.pending.push(()=>cb({lat:3,lng:3}));
const saved=[];ctx.saved=saved;ctx._osrmCacheGet=()=>null; ctx._osrmCacheSet=()=>{}; ctx._osrmFetch=()=>Promise.reject(new Error('offline'));
vm.createContext(ctx);
ctx.isManagerRole=()=>true;ctx.window.PentaClients={getClient:id=>({id:'c-'+id}),updateClient:(id,p)=>saved.push([id,p])};
vm.runInContext('var _inlineDataLayers=[];var _inlinePlotGen=0;var _mapCoordsSaved={};'+grab('_saveMapFoundCoords')+grab('_plotInlineMapData'),ctx);
const map={fitBounds(){}};
const mon=[{id:'a',clientId:'a',team:'B1',addr:'x'},{id:'b',clientId:'b',team:'B1',addr:'y'}];
const tue=[{id:'c',clientId:'c',team:'B1',addr:'z'}];
ctx._plotInlineMapData(map,mon,'2026-12-07',null,true);   // Monday lookups in flight
const monCbs=ctx.pending.splice(0);
ctx._plotInlineMapData(map,tue,'2026-12-08',null,true);   // user switches to Tuesday
ctx.pending.splice(0).forEach(f=>f());                     // Tuesday resolves
monCbs.forEach(f=>f());                                    // Monday resolves late
setTimeout(()=>{const pins=added.filter(a=>a.kind==='marker').length;console.log('job pins drawn:',pins-4,'(offices excluded) expect 1');const ids=saved.map(x=>x[0]).sort().join(',');console.log('locations saved for:',ids,'expect c-a,c-b,c-c');process.exit(pins-4===1&&ids==='c-a,c-b,c-c'?0:1)},50);
