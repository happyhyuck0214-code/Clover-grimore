# 클로버 그리모어 (웹 버전)

변두리에서 태어난 한 사람이, 바꿀 수 없는 마도서 한 권을 받아 마법제까지 올라가는 이야기 — 1차 플레이 슬라이스.

**웹사이트:** https://happyhyuck0214-code.github.io/clover-grimoire/

## 이 폴더에 대해

`clover-kingdom/app/`(Flask 백엔드가 붙은 원본 슬라이스)를 **서버 없이 GitHub Pages에서 돌도록**
옮긴 정적 배포본이다.

| 파일 | 역할 |
|---|---|
| `index.html` · `style.css` | 화면과 디자인 (원본과 동일) |
| `data.js` · `engine.js` · `engine2d.js` · `three.module.js` | 게임 본체 (원본과 동일) |
| `game.js` | 원본과 거의 동일. `Net`이 `api/*`를 서버 대신 `local-api.js`로 넘기는 부분만 다르다 |
| `local-api.js` | **정적 웹용 백엔드.** `app.py`와 같은 규칙으로 브라우저 `localStorage`에서 계정·뽑기·캐릭터·판정을 처리한다 |

## 알아 둘 것

- 저장 단위는 **브라우저 하나**다. 계정은 그 브라우저의 `localStorage`에만 남고, 다른 기기·다른 브라우저와
  이어지지 않는다. 브라우저 데이터를 지우면 진행도 함께 지워진다.
- 등급 확률 75 / 23 / 2%, 속성 17종, 뽑기 30분 고정(새로고침 리롤 방지), 처치 경험치 20×몬스터 레벨,
  스탯 포인트 투자, 새로고침 이어하기 — 규칙은 `app.py`와 같다.
- WebGL을 못 여는 기기에서는 자동으로 2D 호환 모드로 플레이된다.

## 배포

`main` 브랜치 루트를 GitHub Pages 소스로 쓰고 있다. 이 폴더의 파일을 고쳐 커밋·푸시하면 바로 반영된다.

## 원본(개발용, Flask)

`clover-kingdom/app/` — `python3 app.py`로 띄워 로컬에서 서버 저장 방식으로 돌려 볼 수 있다.
