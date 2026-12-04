# 🖥️ Electron SvelteKit App

A simple **Electron** application built with **SvelteKit** for the frontend and **Express.js** for the backend.

---

## 🚀 Features
- **Electron** for desktop application
- **SvelteKit** for frontend (SPA mode)
- **Express.js** for backend API
- **Built-in routing & state management**
- This project only ensures in a **Windows environment**

---

## 📦 Installation

## **Pre install ACE.OLEDB.12.0 Provider**
### This need for using mdb file

https://www.microsoft.com/ko-kr/download/details.aspx?id=54920/

### 1️⃣ **Clone the Repository**

```sh
git clone https://github.com/onyx-ken/simple-income-expense-management.git
cd simple-income-expense-management
```

### 2️⃣ Install Dependencies

```sh
npm ci
npm --prefix backend ci
npm --prefix frontend ci
```

Dependencies, generated builds, caches, IDE metadata, and local database backups are excluded from Git. Install dependencies for all three packages after cloning. Active MDB files and Excel import files remain tracked.

### 3️⃣ Run in Development Mode

```sh
npm run start:dev
```
- This command starts the frontend (SvelteKit), backend (Express.js), and Electron application simultaneously.
- The Electron app window should open automatically.


### 4️⃣ Build for Production

```sh
npm run build
```

- After the build is complete, the executable file (.exe) will be located in the dist_electron/ folder.
- You must place the tre{xxxx}.mdb file in the same location as the .exe executable file.
- Run the .exe file to launch the application.

## 통장 엑셀 자동입력

- 분석할 때마다 선택한 연도의 현재 장부와 예산을 읽습니다. 같은 이름·적요의 기존 계정/과목을 우선 추천하고, 건축·차량·음향 헌금 등의 계정은 실제 예산 등록값을 사용합니다.
- 명확한 거래 규칙이나 일치하는 장부 이력이 없거나, 같은 내용이 여러 과목에 쓰인 거래는 `확인 필요`로 표시하며 자동 선택하지 않습니다. 계정/과목과 선택 여부는 저장 전에 수정할 수 있습니다.
- 지출 화면에서도 이자·체크카드 할인 입금을 수입으로 함께 저장할 수 있습니다. 그 밖의 입금은 내부이체·환급 여부를 확인한 후 선택합니다. 현행 장부에서는 이자·할인 수입에 `일반 / 기타헌금`을 사용합니다.
- 같은 날짜·시각에 이자와 원천세가 명확히 연결되면 세후 이자를 수입으로 추천하며 원천세 행을 별도 지출에서 제외합니다. 세전 금액과 차감액은 추천 사유에 표시합니다.
- `선택 입력` 후 화면 안의 `입력 확인`으로 저장합니다. 취소·완료·오류 후에도 일반 입력을 계속할 수 있고, 일부 저장 실패 시 실패 행을 수정하여 재입력할 수 있습니다. 연도를 바꾸면 이전 분석 결과를 비웁니다.

회귀 테스트: `npm test`. Windows Electron 통합 검증은 프런트엔드 빌드 후 `node tests/electron-smoke.cjs`로 실행합니다. Playwright가 별도 경로에 설치되어 있으면 `PLAYWRIGHT_MODULE_PATH`를 지정하고, 실제 통장 파일을 함께 검사하려면 `ET_AM_BANK_FIXTURES_DIR`를 지정합니다. 통합 검증은 임시 MDB 복사본만 수정하며 원본 체크섬을 확인합니다. `ET_AM_MDB_DIR`로 별도 DB 폴더를 지정할 수 있으며, 지정하지 않으면 기존 DB 경로 규칙을 따릅니다.

2026-12-04 개선 실행본은 `start-updated.cmd`로 실행합니다. 이 실행 스크립트는 `dist_electron/settlement-20261204/win-unpacked`의 새 프로그램과 `backend/mdb`의 기존 회계 DB를 연결합니다. 별도 DB 복사본으로 운영하지 않습니다.

## 결산보고서

- `통계` 오른쪽의 노란색 `결산`에서 조회합니다. 작업연도에 따라 전년도 12월 1일부터 해당 연도 11월 30일까지 기본 선택하며, 시작일·종료일을 직접 변경할 수 있습니다.
- 결산보고와 세부항목을 수정된 최종 양식 기반 DOCX로 각각 저장하거나 직접 인쇄합니다. 0원 과목은 숨기며, 삭제된 잔고·비고 필드는 다시 추가하지 않습니다.
- 과목·소계·기초잔액을 누르면 날짜, 이름·적요, 금액, 원장 연도와 ID를 확인합니다. 검색, 금액순 정렬, 적요별·월별 합계, 50건 단위 목록을 지원합니다.
- 세부 설명은 실제 장부 적요로 자동 작성하며, 수정한 설명은 작업연도·기간별로 자동 저장합니다. 설명 수정은 원장 금액이나 계정 분류를 변경하지 않습니다.
- 전년도 이월을 영업 수입에서 분리하고 시작일 전 증감을 기초잔액에 반영합니다. 전년도 12월 개별 거래와 다음 해 이관 월합계를 대조하고 한 번만 합산합니다. 원장이 없는 달, 월 중간을 나눌 수 없는 월합계, 이관 불일치는 출력 전에 해결해야 합니다. 연도별 MDB는 같은 DB 폴더에 보관하세요.
- `검증 및 원장`에서 기간 연결, 합계, 미등록 과목, 동일 내용·음수 거래를 확인합니다. 통장과 증빙 대조를 대신하는 검사는 아닙니다. 출력 직전 원장을 다시 읽으며 조회 후 장부가 바뀌면 새로 조회하도록 안내합니다.

검증: `npm test` 및 프런트엔드 빌드 후 `node tests/electron-settlement.cjs`. 통합 검증은 Windows ACE와 Playwright가 필요하고, 실제 MDB의 임시 복사본을 사용합니다. 배포본은 `ET_AM_PACKAGED_EXE`로 선택할 수 있습니다.

## 📜 License
### This project is licensed under the MIT License.
