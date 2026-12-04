# 우리 어디서 만날까?

여러 출발지를 지도에서 선택하면 각자의 대중교통 이동 시간을 비교해 만남역을 추천하고 주변 장소를 보여주는 시제품입니다.

## 로컬 실행

Node.js 24 이상이 필요합니다. 카카오디벨로퍼스에서 카카오맵 API를 활성화하고 REST API 키와 JavaScript 키를 발급받습니다. JavaScript 키에는 접속 주소를 JavaScript SDK 도메인으로 등록합니다.

프로젝트 폴더의 .env 파일에 다음 값을 넣습니다. 키 파일은 Git에서 제외됩니다.

    KAKAO_REST_API_KEY=...
    KAKAO_JS_KEY=...

    node --env-file=.env server.js

기본 주소는 http://localhost:3000 입니다.

## 검사

    npm run check
    npm test

현재 후보역은 서울의 주요 역 20곳에서 고릅니다. 대중교통 이동 시간은 카카오맵 경로 API를 사용하며 장소는 키워드 검색 결과입니다. 실제 영업 여부나 맛집 평가는 제공하지 않습니다.