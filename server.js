const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');

const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const stations = [
 ['홍대입구',37.5572,126.9254],['신촌',37.5551,126.9368],['서울역',37.5547,126.9707],
 ['시청',37.5657,126.9771],['종각',37.5702,126.9831],['을지로입구',37.5661,126.9821],
 ['동대문역사문화공원',37.5651,127.0079],['건대입구',37.5404,127.0692],['노원',37.6563,127.0614],
 ['강남',37.4979,127.0276],['잠실',37.5133,127.1002],['혜화',37.5821,127.0019],
 ['고속터미널',37.5049,127.0049],['왕십리',37.5615,127.0377],['합정',37.5495,126.9138],
 ['여의도',37.5215,126.9244],['교대',37.4934,127.0145],['삼각지',37.5346,126.9739],
 ['성수',37.5446,127.0557],['종로3가',37.5715,126.9918]
];
const rooms = new Map();
const routeCache = new Map();
const lookupCache = new Map();
const lookupRates = new Map();
const purposes = new Set(['식사','술','카페','산책']);
const maxAge = 24 * 60 * 60 * 1000;
const id = bytes => randomBytes(bytes).toString('base64url');
const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
  && p[0] >= 37 && p[0] <= 38 && p[1] >= 126 && p[1] <= 128;
const distance = (a,b) => Math.hypot((a[0]-b[0])*111,(a[1]-b[1])*111*Math.cos((a[0]+b[0])/2*Math.PI/180));
function send(res,status,body){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body))}
function fail(res,status,message){return send(res,status,{error:message})}
async function body(req){
 let raw='';
 for await (const part of req){raw += part;if(raw.length > 3000)throw new Error('요청이 너무 큽니다.')}
 return JSON.parse(raw || '{}');
}
function roomFor(code){
 const room=rooms.get(code);
 if(!room || Date.now()-room.createdAt > maxAge){rooms.delete(code);return null}
 return room;
}
function participant(room,token){return room.participants.find(p=>p.token===token)}
function state(room,person){
 return {
  capacity:room.capacity,purpose:room.purpose,joined:room.participants.length,
  slot:room.participants.indexOf(person)+1,
  participants:room.participants.map((p,i)=>({slot:i+1,me:p===person,hasPlace:!!p.origin,hasTime:!!p.availableAt})),
  mine:{label:person.label,origin:person.origin,availableAt:person.availableAt},
  ready:room.participants.length===room.capacity && room.participants.every(p=>p.origin && p.availableAt),
  candidates:room.candidates
 };
}
async function kakao(url){
 if(!process.env.KAKAO_REST_API_KEY)throw new Error('카카오 REST API 키 설정이 필요합니다.');
 const response=await fetch(url,{headers:{Authorization:'KakaoAK '+process.env.KAKAO_REST_API_KEY},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error('카카오 API 응답 오류: '+response.status);
 return response.json();
}
async function keyword(query,position,radius=0,size=8){
 const url=new URL('https://dapi.kakao.com/v2/local/search/keyword.json');
 url.searchParams.set('query',query);url.searchParams.set('size',size);
 if(position){url.searchParams.set('x',position[1]);url.searchParams.set('y',position[0]);url.searchParams.set('radius',radius);url.searchParams.set('sort','distance')}
 const data=await kakao(url);
 return data.documents.map(d=>({label:d.place_name,detail:d.road_address_name||d.address_name,origin:[Number(d.y),Number(d.x)],kind:d.category_group_name||'장소'}));
}
async function nearby(position){
 const key=position.map(v=>v.toFixed(3)).join(',');
 const cached=lookupCache.get(key);
 if(cached && Date.now()-cached.at<3600000)return cached.options;
 const addressUrl=new URL('https://dapi.kakao.com/v2/local/geo/coord2address.json');
 addressUrl.searchParams.set('x',position[1]);addressUrl.searchParams.set('y',position[0]);
 const [address,subway,bus,buildings]=await Promise.all([
  kakao(addressUrl),keyword('지하철역',position,450,3),keyword('버스정류장',position,350,3),keyword('빌딩',position,300,3)
 ]);
 const options=[];
 const doc=address.documents[0];
 if(doc){
  const road=doc.road_address;
  const label=road?.building_name || road?.address_name || doc.address?.address_name;
  if(label)options.push({label,detail:road?.address_name||doc.address?.address_name||'',origin:position,kind:road?.building_name?'건물':'주소'});
 }
 options.push(...subway,...bus,...buildings);
 const unique=[...new Map(options.map(o=>[o.label+o.detail,o])).values()].slice(0,10);
 lookupCache.set(key,{at:Date.now(),options:unique});
 if(lookupCache.size>200)lookupCache.delete(lookupCache.keys().next().value);
 return unique;
}
async function route(a,b){
 const key=a.map(n=>n.toFixed(3)).join(',')+'|'+b.map(n=>n.toFixed(3)).join(',');
 const hit=routeCache.get(key);
 if(hit && Date.now()-hit.at<3600000)return hit.value;
 const url=new URL('https://dapi.kakao.com/v2/routing/publictraffic');
 url.searchParams.set('start_x',a[1]);url.searchParams.set('start_y',a[0]);
 url.searchParams.set('end_x',b[1]);url.searchParams.set('end_y',b[0]);
 const data=await kakao(url);
 const value=data.status==='OK'?Math.min(...data.routes.map(r=>r.properties.totalTime)):null;
 routeCache.set(key,{at:Date.now(),value});
 if(routeCache.size>500)routeCache.delete(routeCache.keys().next().value);
 return value;
}
async function places(station,purpose){
 const query=station.name+' '+({식사:'음식점',술:'술집',카페:'카페',산책:'볼거리'}[purpose]);
 const url=new URL('https://dapi.kakao.com/v2/local/search/keyword.json');
 url.searchParams.set('query',query);
 url.searchParams.set('x',station.lng);url.searchParams.set('y',station.lat);
 url.searchParams.set('radius','900');
 url.searchParams.set('category_group_code',({식사:'FD6',술:'FD6',카페:'CE7',산책:'AT4'}[purpose]));
 url.searchParams.set('sort','distance');url.searchParams.set('size','4');
 const data=await kakao(url);
 return data.documents.slice(0,3).map(d=>({name:d.place_name,address:d.road_address_name||d.address_name,url:d.place_url}));
}
async function recommend(room){
 const origins=room.participants.map(p=>p.origin);
 const near=stations.map(s=>({s,score:Math.max(...origins.map(o=>distance(o,[s[1],s[2]])))}))
  .sort((a,b)=>a.score-b.score).slice(0,4);
 const results=[];
 for(const {s} of near){
  const times=await Promise.all(origins.map(o=>route(o,[s[1],s[2]])));
  if(times.some(t=>t===null))continue;
  results.push({name:s[0],lat:s[1],lng:s[2],
   score:Math.max(...times)-Math.min(...times)+Math.max(...times)*0.2});
 }
 const top=results.sort((a,b)=>a.score-b.score).slice(0,3);
 for(const c of top)c.places=await places(c,room.purpose);
 return top.map(({score,...rest})=>rest);
}
http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(req.method==='GET' && url.pathname==='/health')return send(res,200,{ok:true,apiConfigured:!!process.env.KAKAO_REST_API_KEY});
 if(req.method==='GET' && url.pathname==='/'){
  res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
  return res.end(page.replace('__KAKAO_JS_KEY__',encodeURIComponent(process.env.KAKAO_JS_KEY||'')).replace('__SHARE_BASE_URL__',encodeURIComponent(process.env.SHARE_BASE_URL||'')));
 }
 try{
  if(req.method==='POST' && url.pathname==='/api/rooms'){
   const data=await body(req);
   if(!Number.isInteger(data.capacity)||data.capacity<2||data.capacity>8||!purposes.has(data.purpose))return fail(res,400,'인원은 2~8명, 목적은 식사·술·카페·산책 중에서 골라 주세요.');
   const code=id(12),token=id(24);
   const room={createdAt:Date.now(),capacity:data.capacity,purpose:data.purpose,participants:[{token,origin:null,label:null,availableAt:null}],candidates:null,pending:null};
   rooms.set(code,room);return send(res,201,{code,token,state:state(room,room.participants[0])});
  }
  const match=url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]+)(?:\/(join|origin|recommend))?$/);
  if(match){
   const room=roomFor(match[1]);if(!room)return fail(res,404,'모임을 찾을 수 없거나 만료됐어요.');
   if(req.method==='POST' && match[2]==='join'){
    if(room.participants.length>=room.capacity)return fail(res,409,'모임 정원이 찼어요.');
    const person={token:id(24),origin:null,label:null,availableAt:null};
    room.participants.push(person);
    return send(res,201,{token:person.token,state:state(room,person)});
   }
   const token=req.headers['x-room-token'];
   const person=participant(room,token);
   if(!person)return fail(res,403,'이 모임의 참가자만 볼 수 있어요.');
   if(req.method==='GET' && !match[2])return send(res,200,state(room,person));
   if(req.method==='POST' && match[2]==='origin'){
    const data=await body(req);
    if(!validPoint(data.origin)||typeof data.label!=='string'||!data.label.trim()||data.label.length>100||typeof data.availableAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(data.availableAt))return fail(res,400,'출발 장소와 가능한 시간을 입력해 주세요.');
    person.origin=data.origin;person.label=data.label.trim();person.availableAt=data.availableAt;
    room.candidates=null;room.pending=null;
    return send(res,200,state(room,person));
   }
   if(req.method==='POST' && match[2]==='recommend'){
    if(room.participants.length!==room.capacity || room.participants.some(p=>!p.origin||!p.availableAt))return fail(res,409,'모든 참가자가 장소와 시간을 입력하면 추천할 수 있어요.');
    if(!room.candidates){
     if(!room.pending)room.pending=recommend(room).then(c=>{room.candidates=c;return c}).finally(()=>{room.pending=null});
     await room.pending;
    }
    return send(res,200,state(room,person));
   }
  }
  if(req.method==='GET' && (url.pathname==='/api/search'||url.pathname==='/api/nearby')){
   const lookupRoom=roomFor(url.searchParams.get('room')||'');
   const lookupToken=req.headers['x-room-token'];
   if(!lookupRoom||!participant(lookupRoom,lookupToken))return fail(res,403,'모임 참가자만 장소를 찾을 수 있어요.');
   const usage=lookupRates.get(lookupToken)||{at:Date.now(),count:0};
   if(Date.now()-usage.at>60000){usage.at=Date.now();usage.count=0}
   if(++usage.count>20)return fail(res,429,'장소 검색은 잠시 후 다시 시도해 주세요.');
   lookupRates.set(lookupToken,usage);
  }
  if(req.method==='GET' && url.pathname==='/api/search'){
   const query=(url.searchParams.get('q')||'').trim();
   if(query.length<2||query.length>60)return fail(res,400,'검색어는 2~60자로 입력해 주세요.');
   return send(res,200,{options:await keyword(query,null,0,10)});
  }
  if(req.method==='GET' && url.pathname==='/api/nearby'){
   const point=[Number(url.searchParams.get('lat')),Number(url.searchParams.get('lng'))];
   if(!validPoint(point))return fail(res,400,'서울 주변 지도에서 선택해 주세요.');
   return send(res,200,{options:await nearby(point)});
  }
  return fail(res,404,'페이지를 찾을 수 없어요.');
 }catch(error){return fail(res,502,error.message)}
}).listen(process.env.PORT||3000,'0.0.0.0');