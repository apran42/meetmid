const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
test('room hides other participants locations and times',async()=>{
 const port=39000+Math.floor(Math.random()*1000);
 const child=spawn(process.execPath,[path.join(__dirname,'../server.js')],{env:{...process.env,PORT:String(port),KAKAO_REST_API_KEY:'',SHARE_BASE_URL:'https://example.test'},stdio:'ignore'});
 const base='http://127.0.0.1:'+port;
 const request=async(url,method='GET',data,token)=>{
  const response=await fetch(base+url,{method,headers:{...(data?{'content-type':'application/json'}:{}),...(token?{'x-room-token':token}:{})},body:data?JSON.stringify(data):undefined});
  return {status:response.status,data:await response.json()};
 };
 try{
  let ready=false;
  for(let i=0;i<30;i++){try{if((await request('/health')).status===200){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}
  assert.equal(ready,true);
  const page=await (await fetch(base+'/')).text();
  assert.match(page,/https%3A%2F%2Fexample.test/);
  const created=await request('/api/rooms','POST',{capacity:2,purpose:'식사'});
  assert.equal(created.status,201);
  const {code,token:alice}=created.data;
  const joined=await request('/api/rooms/'+code+'/join','POST');
  assert.equal(joined.status,201);
  const bob=joined.data.token;
  const first=await request('/api/rooms/'+code+'/origin','POST',{origin:[37.579,126.936],label:'비공개 집 근처',availableAt:'2026-12-06T18:00'},alice);
  assert.equal(first.status,200);
  const seenByBob=await request('/api/rooms/'+code,'GET',null,bob);
  assert.equal(seenByBob.data.participants[0].hasPlace,true);
  assert.equal(seenByBob.data.participants[0].hasTime,true);
  assert.equal(seenByBob.data.mine.origin,null);
  assert.equal(JSON.stringify(seenByBob.data).includes('비공개 집 근처'),false);
  assert.equal(JSON.stringify(seenByBob.data).includes('37.579'),false);
  assert.equal(JSON.stringify(seenByBob.data).includes('2026-12-06T18:00'),false);
  const unauthorized=await request('/api/rooms/'+code);
  assert.equal(unauthorized.status,403);
  const second=await request('/api/rooms/'+code+'/origin','POST',{origin:[37.655,127.062],label:'노원역',availableAt:'2026-12-06T19:00'},bob);
  assert.equal(second.data.ready,true);
  const full=await request('/api/rooms/'+code+'/join','POST');
  assert.equal(full.status,409);
 }finally{child.kill()}
});