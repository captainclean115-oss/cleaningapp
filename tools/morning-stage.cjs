// Standalone synthetic staging. Only serves one page, never repository files.
const fs=require('node:fs'), path=require('node:path');
function sample() {
  const teams=['B1','B2','M1','M2'].map(id=>({id,office:'Main',point:[0,0]}));
  const people=['Ana','Jean','Iris','Bo','Sam','Nia','Lee','Rosa','Jo','Max','Faye','Tess'].map((name,i)=>({
    id:name,name,team:teams[Math.floor(i/3)].id,driver:[0,3,5,6,9].includes(i),lead:[1,4,7,8,10,11].includes(i),
    out:i===0||i===7,ready:i===10?555:0
  }));
  const jobs=['Ash','Birch','Cedar','Dove','Elm','Fern','Grove','Hazel','Ivy','Juniper','Lake','Maple'].map((name,i)=>{
    const k=Math.floor(i/3), slot=i%3, start=[510,655,810][slot];
    return {id:name,name:name+' House',team:teams[k].id,start,work:210,
      point:[[10,6],[14,8],[-12,7],[-15,6]][k].map(v=>v+slot*2),
      cancelled:i===4||i===8,hard:slot===0?[495,555]:null,
      required:i===0?'B1':null,preferred:i===7?'M1':null,avoid:i===6?['Faye']:[]};
  });
  return {teams,people,jobs,date:'Tuesday, January 5, 2027',open:450,close:1020,demo:true,
    leg:(a,b)=>({mins:Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])*1.3),est:true})};
}
function html() {
  const code=fs.readFileSync(path.join(__dirname,'morning.js'),'utf8');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>Penta · Morning coverage staging</title>
<body style="margin:0;background:#f4f6f2"><div id="app"></div><script>
${code}
${sample.toString()}
PentaMorning.mount(document.getElementById('app'),sample());
</script></body></html>`;
}
module.exports={sample,html};
if(require.main===module) {
  if(process.argv[2]==='--export') fs.writeFileSync(process.argv[3],html());
  else require('node:http').createServer((req,res)=>{
    if(req.url!=='/'||req.headers.host!=='127.0.0.1:48731'){res.writeHead(404);return res.end();}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY'});
    res.end(html());
  }).listen(48731,'127.0.0.1',()=>console.log('http://127.0.0.1:48731/'));
}
