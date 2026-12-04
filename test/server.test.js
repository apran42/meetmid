const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
test('server health and missing-key response',async()=>{
 const port=39000+Math.floor(Math.random()*1000);
 const child=spawn(process.execPath,[path.join(__dirname,'../server.js')],{env:{...process.env,PORT:String(port),KAKAO_REST_API_KEY:''},stdio:'ignore'});
 try{
  let ready=false;
  for(let i=0;i<30;i++){try{const r=await fetch('http://127.0.0.1:'+port+'/health');if(r.ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}
  assert.equal(ready,true);
  const health=await (await fetch('http://127.0.0.1:'+port+'/health')).json();
  assert.deepEqual(health,{ok:true,apiConfigured:false});
  const page=await (await fetch('http://127.0.0.1:'+port+'/')).text();
  assert.match(page,/sdk.js\?appkey=/);
  const response=await fetch('http://127.0.0.1:'+port+'/api/recommend',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({origins:[[37.57,126.98],[37.65,127.06]]})});
  assert.equal(response.status,503);
 }finally{child.kill()}
});