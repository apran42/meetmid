const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const page=fs.readFileSync(path.join(__dirname,'index.html'));
const stations=[['홍대입구',37.5572,126.9254],['신촌',37.5551,126.9368],['서울역',37.5547,126.9707],['시청',37.5657,126.9771],['종각',37.5702,126.9831],['을지로입구',37.5661,126.9821],['동대문역사문화공원',37.5651,127.0079],['건대입구',37.5404,127.0692],['노원',37.6563,127.0614],['강남',37.4979,127.0276],['잠실',37.5133,127.1002],['혜화',37.5821,127.0019],['고속터미널',37.5049,127.0049],['왕십리',37.5615,127.0377],['합정',37.5495,126.9138],['여의도',37.5215,126.9244],['교대',37.4934,127.0145],['삼각지',37.5346,126.9739],['성수',37.5446,127.0557],['종로3가',37.5715,126.9918]];
const cache=new Map();
const distance=(a,b)=>Math.hypot((a[0]-b[0])*111,(a[1]-b[1])*111*Math.cos((a[0]+b[0])/2*Math.PI/180));
function send(res,status,body){res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))}
async function route(a,b){
 const key=a.map(n=>n.toFixed(3)).join(',')+'|'+b.map(n=>n.toFixed(3)).join(',');
 const hit=cache.get(key);if(hit&&Date.now()-hit.at<3600000)return hit.value;
 const url=new URL('https://dapi.kakao.com/v2/routing/publictraffic');
 url.searchParams.set('start_x',a[1]);url.searchParams.set('start_y',a[0]);url.searchParams.set('end_x',b[1]);url.searchParams.set('end_y',b[0]);
 const response=await fetch(url,{headers:{Authorization:'KakaoAK '+process.env.KAKAO_REST_API_KEY},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error('경로 API 응답 오류: '+response.status);
 const data=await response.json();
 const value=data.status==='OK'?Math.min(...data.routes.map(r=>r.properties.totalTime)):null;
 cache.set(key,{at:Date.now(),value});if(cache.size>500)cache.delete(cache.keys().next().value);
 return value;
}
async function recommend(origins){
 const near=stations.map(s=>({s,score:Math.max(...origins.map(o=>distance(o,[s[1],s[2]])))})).sort((a,b)=>a.score-b.score).slice(0,6);
 const results=[];
 for(const {s} of near){const times=await Promise.all(origins.map(o=>route(o,[s[1],s[2]])));if(times.some(t=>t===null))continue;results.push({name:s[0],lat:s[1],lng:s[2],minutes:times.map(t=>Math.round(t/60)),score:Math.max(...times)-Math.min(...times)+Math.max(...times)*0.2})}
 return results.sort((a,b)=>a.score-b.score).slice(0,3);
}
async function places(station,purpose){
 const url=new URL('https://dapi.kakao.com/v2/local/search/keyword.json');
 url.searchParams.set('query',station.name+' '+({식사:'음식점',술:'술집',카페:'카페',산책:'볼거리'}[purpose]||'음식점'));
 url.searchParams.set('x',station.lng);url.searchParams.set('y',station.lat);
 url.searchParams.set('radius','900');url.searchParams.set('category_group_code',({식사:'FD6',술:'FD6',카페:'CE7',산책:'AT4'}[purpose]||'FD6'));url.searchParams.set('sort','distance');url.searchParams.set('size','4');
 const response=await fetch(url,{headers:{Authorization:'KakaoAK '+process.env.KAKAO_REST_API_KEY},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error('장소 API 응답 오류: '+response.status);
 const data=await response.json();
 return data.documents.slice(0,3).map(d=>({name:d.place_name,address:d.road_address_name||d.address_name,url:d.place_url,distance:d.distance}));
}
http.createServer(async(req,res)=>{
 if(req.url==='/health')return send(res,200,{ok:true,apiConfigured:!!process.env.KAKAO_REST_API_KEY});
 if(req.url==='/'&&req.method==='GET'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(page.toString().replace('__KAKAO_JS_KEY__',encodeURIComponent(process.env.KAKAO_JS_KEY||'')));return}
 if(req.url==='/api/recommend'&&req.method==='POST'){
  if(!process.env.KAKAO_REST_API_KEY)return send(res,503,{error:'카카오 REST API 키 설정이 필요합니다.'});
  try{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>3000)return send(res,413,{error:'요청이 너무 큽니다.'})}
   const {origins,purpose}=JSON.parse(raw);
   if(!Array.isArray(origins)||origins.length<2||origins.length>8||origins.some(p=>!Array.isArray(p)||p.length!==2||!Number.isFinite(p[0])||!Number.isFinite(p[1])||p[0]<37||p[0]>38||p[1]<126||p[1]>128))return send(res,400,{error:'서울 주변 출발지 2~8곳을 선택해 주세요.'});
   const candidates=await recommend(origins);for(const c of candidates)c.places=await places(c,purpose);return send(res,200,{candidates});
  }catch(e){return send(res,502,{error:e.message})}
 }
 res.writeHead(404);res.end();
}).listen(process.env.PORT||3000,'0.0.0.0');
