<p align="center">
  <img src="assets/icon.png" width="96" alt="Vibe Magic 아이콘">
</p>

<h1 align="center">Vibe Magic</h1>

<p align="center">
  구조를 안고 가는 바이브 코딩.<br>
  프로그램을 노드로 이어 그리면, AI가 그 도면을 읽고 한 단계씩 만들어 냅니다.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.1.2-e8743b" alt="버전 1.1.2">
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-3f6fae" alt="Windows 10, 11">
  <img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-4f8a5b" alt="PolyForm Noncommercial 라이선스">
  <img src="https://img.shields.io/badge/MCP-24%20tools-8a6a55" alt="MCP 도구 24개">
</p>

<p align="center">
  <a href="https://github.com/PLUTOv4/vibe-magic/releases/latest/download/VibeMagic.exe"><img src="https://img.shields.io/badge/Download-VibeMagic.exe%20for%20Windows-e8743b?style=for-the-badge" alt="VibeMagic.exe 내려받기"></a>
</p>

<p align="center">
  <a href="README.md">English</a> | 한국어
</p>

<p align="center">
  <a href="media/vibe-magic-demo.mp4"><img src="media/demo-poster.jpg" width="720" alt="Vibe Magic 소개 영상"></a><br>
  <a href="media/vibe-magic-demo.mp4"><b>▶ 소개 영상 보기</b></a> (2분 53초)
</p>

## 어떤 프로그램인가

긴 프롬프트 하나로 AI에게 프로그램을 통째로 맡기면 설계 없이 코드만 남습니다. 다음에 고칠 때는 처음부터 다시 설명해야 하고, 어느 부분이 무슨 일을 하는지 아무도 모릅니다. Vibe Magic은 도면을 남깁니다. 노드 하나가 프로그램의 한 부분(기능, 작업, 모듈, 함수, API, 데이터 모델, 화면, 테스트)이고, 노드에 적은 글이 곧 AI에게 주는 지시이며, 연결이 무엇이 먼저이고 무엇에 기대는지를 나타냅니다.

AI는 그 도면을 읽고 한 단계씩 만들면서 끝낸 노드를 완료로 바꾸고, 코드를 어느 파일 몇째 줄에 썼는지 남깁니다. 고칠 일이 생기면 그 부분의 노드 하나만 바꾸면 되고, 나머지 구조는 그대로입니다.

![예제 프로젝트를 연 Vibe Magic 편집 화면](media/editor-ko.png)

## 할 수 있는 것

- **노드로 기획합니다.** 코드, 흐름, 논리, 스토리·게임, AI 자료용 노드 29종(시작, 기능, 작업, 모듈, 함수, API, 데이터 모델, 화면, 테스트, 결과, 이슈, 프롬프트, AI 규칙 등)과 연결 8종(흐름, 유발, 필요, 사용, 관계, 대립, 참조, AI 참고), 그룹이 있습니다.
- **AI 규칙과 언어 노드.** 모든 AI가 지켜야 할 규칙은 빌드 계획 맨 앞에 나옵니다. 프로그래밍 언어 노드로 언어와 버전, 프레임워크, 코드 스타일을 정하고, 연결하지 않으면 프로젝트 전체에, 연결하면 그 부분에만 적용됩니다.
- **MCP로 AI 코딩 도구와 연결.** Claude Code, Codex CLI, Gemini CLI가 내장 MCP 서버(도구 24개)로 계획을 읽고 코드를 쓰며, 끝낸 노드를 완료로 바꾸고 코드 위치를 알려 줍니다.
- **내장 Claude 채팅.** 내 Claude API 키를 넣으면 채팅 패널이 보드에서 바로 일합니다. *노드 보고 구현*은 계획대로 한 단계씩 만들고, *빈약한 부분 보강*은 계획에서 모자란 곳을 먼저 보여 주고 승인하기 전에는 아무것도 바꾸지 않습니다. 파일 도구는 출력 폴더 안에서만 동작하고, 명령은 승인한 뒤에만 실행됩니다. 대화마다 토큰 사용량과 예상 비용이 보입니다.
- **초보자 모드.** 모든 노드를 쉬운 말로 풀어 줍니다. 노드를 누르고 바꾸고 싶은 것을 말하면, 적용하기 전에 무엇이 바뀌는지 글과 바뀌기 전·후 그림으로 보여 줍니다. *실행*을 누르면 보드 전체가 웹 페이지 하나가 되어 격리된 창에서 열립니다.
- **한 도면을 여섯 가지로 봅니다.** 캔버스, 순서(AI가 받는 단계 순서), 구조(필드마다 누가 읽고 쓰는지), 행렬(쓰기 충돌), 시간(이벤트와 상태), 증거(계획과 코드 비교).
- **만들기 전에 흐름을 확인합니다.** F11을 누르면 빛이 연결을 따라 흐르며 실행되고, 한 번도 닿지 않은 노드를 알려 줍니다. 노드를 누르면 앞 노드는 금색, 뒤 노드는 주황색으로 빛나고, T를 누르면 앞뒤 흐름 전체를 따라갑니다.
- **결과 노드와 이슈 노드.** 결과 노드는 앞 단계들이 만들어 내는 결과를 보여 줍니다. 결과가 틀리면 고칠 점은 옆의 이슈 노드에 들어가고, 앞 단계는 건드리지 않습니다.
- **완료에는 증거가 붙습니다.** 테스트, 커밋, 출력 같은 증거가 붙은 완료는 "검증된 완료"로, 증거가 없으면 "자기 보고"로 표시됩니다.
- **다른 곳에서 온 보드는 검토 모드로.** Vibe Magic 밖에서 만들었거나 바뀐 보드는 검토하기 전까지 AI 작업이 잠기고, 노드 글에 숨은 수상한 지시는 강조해서 보여 줍니다.
- **내보내기.** 계획을 Markdown이나 PDF로, 보드를 PNG로 저장하거나 빌드 계획을 복사해 아무 AI 채팅에나 붙여 넣을 수 있습니다.
- 화면 언어는 한국어와 영어 중에서 고릅니다.

프로젝트는 `WorkFlow` 폴더에 일반 JSON 파일(`*.vibemagic.json`)로 저장되므로 백업하거나 git으로 관리하기 쉽습니다.

| 실행: 빛이 모든 갈래를 지나감 | 흐름 추적: 앞은 금색, 뒤는 주황색 |
|---|---|
| ![실행 완료](media/run-ko.png) | ![흐름 추적](media/trace-ko.png) |

## 시작하기

### 내려받기

[VibeMagic.exe 내려받기](https://github.com/PLUTOv4/vibe-magic/releases/latest/download/VibeMagic.exe)(Windows 10, 11 64비트)를 눌러 받은 파일을 실행하면 됩니다. 압축을 풀거나 설치할 필요가 없습니다.

- 처음 실행할 때만 `%LOCALAPPDATA%\VibeMagic`에 프로그램을 푸느라 몇 초 걸리고, 그다음부터는 바로 켜집니다.
- 프로젝트는 `문서\VibeMagic\WorkFlow`에 저장됩니다.
- 한국어로 시작합니다. 오른쪽 위 버튼을 누르면 영어로 바뀌고, 다음 실행에도 그대로 유지됩니다.
- 코드 서명이 없는 프로그램이라 처음 실행할 때 Windows가 경고할 수 있습니다. *추가 정보*를 누른 다음 *실행*을 누르세요.

### 소스에서 빌드하기

Windows 10 또는 11(x64)과 [Node.js](https://nodejs.org) 18 이상이 필요합니다.

1. 이 저장소를 클론합니다.
2. `Build.bat`을 실행합니다.

바탕 화면에 다음 폴더가 만들어집니다. 이미 있으면 갱신됩니다.

```
Desktop\VibeMagic\
  VibeMagic.exe   Vibe Magic 실행
  WorkFlow\       내 프로젝트(*.vibemagic.json), 다시 빌드해도 그대로 유지
  app\            실행 환경(Electron)
```

처음 빌드할 때만 패키징 도구를 `%LOCALAPPDATA%\VibeMagic-build`에 설치하고 Electron을 한 번 내려받습니다. 그다음부터는 인터넷 없이도 빌드됩니다.

그 밖의 옵션:

- `node scripts/build.js --out=D:\Apps\VibeMagic` 다른 폴더에 빌드
- `node scripts/build.js --lang=ko` 한국어로 시작하는 빌드
- `node scripts/build.js portable` 실행 파일 하나짜리 `VibeMagic.exe`를 `dist\`에 만들기
- `npm start` 빌드하지 않고 소스에서 바로 실행(빌드를 한 번 한 뒤)

## AI 도구 연결하기

오른쪽 위의 **AI 연결**을 누르면 이 컴퓨터의 경로가 들어간 명령이 나옵니다. 대략 다음과 같습니다.

<details>
<summary>Claude Code</summary>

```bash
claude mcp add vibemagic -s user -e ELECTRON_RUN_AS_NODE=1 -- "C:\Users\you\AppData\Local\VibeMagic\app\VibeMagic.exe" "C:\Users\you\AppData\Local\VibeMagic\app\resources\app\mcp\server.js"
```
</details>

<details>
<summary>Codex CLI</summary>

```bash
codex mcp add vibemagic --env ELECTRON_RUN_AS_NODE=1 -- "C:\Users\you\AppData\Local\VibeMagic\app\VibeMagic.exe" "C:\Users\you\AppData\Local\VibeMagic\app\resources\app\mcp\server.js"
```
</details>

<details>
<summary>Gemini CLI</summary>

```bash
gemini mcp add -s user -e ELECTRON_RUN_AS_NODE=1 vibemagic "C:\Users\you\AppData\Local\VibeMagic\app\VibeMagic.exe" "C:\Users\you\AppData\Local\VibeMagic\app\resources\app\mcp\server.js"
```
</details>

<details>
<summary>그 밖의 MCP 클라이언트 (JSON)</summary>

```json
{
  "mcpServers": {
    "vibemagic": {
      "command": "C:\\Users\\you\\AppData\\Local\\VibeMagic\\app\\VibeMagic.exe",
      "args": ["C:\\Users\\you\\AppData\\Local\\VibeMagic\\app\\resources\\app\\mcp\\server.js"],
      "env": { "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```
</details>

이 명령들은 Vibe Magic에 들어 있는 실행 환경을 쓰기 때문에 Node.js가 없어도 됩니다. 소스에서 직접 빌드했다면 경로가 `Desktop\VibeMagic\app`으로 바뀝니다.

연결한 뒤에는 코드를 만들 폴더에서 터미널을 열고 AI에게 이렇게 요청하면 됩니다.

> "vibemagic" MCP 서버를 사용해서 프로젝트 "할 일 앱"의 vibemagic_build_plan을 호출하고, 계획대로 프로그램을 만들어 줘. AI 규칙을 지키고, 끝난 노드는 상태를 "done"으로 바꿔 줘.

툴바의 **AI로 만들기**를 누르면 이 문장을 바로 복사할 수 있습니다.

![AI로 만들기](media/build-with-ai-ko.png)

## Claude 채팅 패널

오른쪽 위의 **Claude 채팅**을 눌러 열고 Claude API 키를 붙여 넣습니다. 키는 가벼운 API 호출로 확인한 뒤 이 PC에 암호화해 보관하며, 화면 쪽으로는 전달되지 않습니다. 채팅은 모델(Opus, Sonnet, Haiku)을 스스로 고르거나 내가 고른 모델을 쓰고, MCP 서버와 같은 도구 24개를 부르기 때문에 바꾼 내용이 캔버스에 바로 보입니다.

- *노드 보고 구현*: 열린 프로젝트를 계획대로 시작 노드의 출력 폴더에 만듭니다.
- *빈약한 부분 보강*: 계획에서 모자란 곳을 보여 주고, 고칠 점마다 승인을 기다립니다.
- 명령 승인: *매번 묻기*, *이번 대화 동안 자동*, *항상 자동* 중에서 고릅니다.

## 계획이 코드가 되는 과정

AI는 캔버스를 직접 보지 않습니다. Vibe Magic이 노드를 정리해서 만든 빌드 계획을 읽습니다.

1. 가장 먼저 AI 규칙이 나오고, 이어서 시작 노드의 프로젝트 설정(목표, 기술 스택, 출력 폴더, 실행 명령)과 연결되지 않은 프로그래밍 언어 노드의 언어 설정이 나옵니다.
2. 시작 노드에서 출발해 흐름, 유발, 필요 연결을 따라가며 단계에 번호를 매깁니다. 갈림길은 `[참]`, `[거짓]`처럼 포트 이름과 함께 적힙니다.
3. 단계마다 프롬프트, 스펙, 데이터와 함께 그 단계에 연결된 것들이 붙습니다. 적용되는 프롬프트와 언어 노드, 먼저 해야 할 일, 사용하는 것, 다음 단계가 여기에 들어갑니다. 그룹에 연결하면 그룹 안의 모든 노드에 연결한 것과 같습니다.
4. 흐름 밖에 있는 모듈, 함수, API, 데이터 모델, 화면은 구성 요소로 따로 정리되어 경로와 시그니처가 지켜지도록 합니다.
5. 결과 노드는 점검 지점으로 들어가고, 마지막 결과도 함께 적힙니다.

같은 내용을 **AI로 만들기 → 계획 미리보기**에서 볼 수 있고, AI는 `vibemagic_build_plan`으로 받아 갑니다.

## MCP 도구

| 도구 | 하는 일 |
|---|---|
| `vibemagic_status` | 프로젝트, 보드, 출력 폴더, 기술 스택, AI 규칙 전체. AI가 가장 먼저 호출합니다. |
| `vibemagic_ai_rules` | AI 규칙만 따로 |
| `vibemagic_build_plan` | 위에서 설명한 빌드 계획(Markdown) |
| `vibemagic_read_board` | 보드의 노드, 필드, 연결, 그룹, 결과 전체 |
| `vibemagic_search` | 제목, 본문, 필드 검색 |
| `vibemagic_list_projects` | WorkFlow 폴더의 프로젝트 목록 |
| `vibemagic_add_nodes` | 노드 추가. `after`, `port`로 기존 노드와 바로 연결 |
| `vibemagic_update_node` | 제목, 프롬프트, 종류, 상태, 필드, 포트, 증거 수정 |
| `vibemagic_link` | 노드나 그룹 연결 |
| `vibemagic_delete` | 노드, 연결, 그룹 삭제(그룹을 지워도 안의 노드는 남음) |
| `vibemagic_group` | 노드를 묶어 새 그룹 만들기 |
| `vibemagic_update_group` | 그룹 이름·색 변경, 노드 넣기·빼기, 틀 다시 맞추기 |
| `vibemagic_duplicate_group` | 그룹을 안의 노드와 연결까지 복제 |
| `vibemagic_set_data` | 노드에 구조화된 데이터(설정값, 상수, 샘플 데이터) |
| `vibemagic_define_object` | 재사용할 데이터 객체 정의 |
| `vibemagic_add_image` | 노드에 이미지 첨부(원본 화질 그대로 저장) |
| `vibemagic_report_result` | 결과 노드 채우기. 틀린 결과의 수정안은 이슈 노드로 |
| `vibemagic_map_code` | 단계가 코드의 어디에 있는지 기록(파일, 줄, 심볼) |
| `vibemagic_report_interactions` | 코드에서 찾은 호출·읽기·쓰기를 보고해 연결과 비교 |
| `vibemagic_diff_plan` | 계획과 달라진 점마다 관련 노드에 이어진 이슈 노드 만들기 |
| `vibemagic_add_board` | 보드 추가 |
| `vibemagic_new_project` | WorkFlow 폴더에 새 프로젝트 만들기 |
| `vibemagic_open` | 다음 호출들이 쓸 프로젝트 정하기 |
| `vibemagic_export` | 계획을 Markdown이나 PDF로 내보내기 |

## 노드 종류

<details>
<summary>노드 29종 전체 보기</summary>

| 노드 | 종류 | 쓰임 |
|---|---|---|
| **흐름** | | |
| 시작 | `start` | 시작점, 프로그램이나 기획 그 자체 |
| 기능 | `feature` | 프로그램이 해야 하는 일 |
| 작업 | `task` | 구체적인 구현 단계 |
| 이벤트 | `event` | 트리거, 이벤트, 컷신 |
| 릴리스 | `ending` | 마일스톤, 흐름의 끝 |
| **논리** | | |
| 분기 | `choice` | 사용자 선택에 따라 갈라짐 |
| 조건 | `condition` | 참과 거짓으로 갈라짐 |
| 반복 | `loop` | 반복, 순회, 재시도 |
| 목표 | `quest` | 목표, 퀘스트, 미션 |
| **코드** | | |
| 프로그래밍 언어 | `lang` | AI가 코드를 작성할 언어(연결하지 않으면 프로젝트 전체) |
| 모듈 | `module` | 파일, 패키지, 컴포넌트 |
| 함수 | `function` | 함수, 메서드, 핸들러 |
| API | `api` | 엔드포인트, 외부 인터페이스, IPC |
| 데이터 모델 | `data` | 스키마, 테이블, 타입, 파일 형식 |
| 화면 | `ui` | 화면, 페이지, 대화상자, 뷰 |
| 테스트 | `test` | 테스트, 완료 확인 |
| 결과 | `result` | 앞 단계들이 만들어 내는 결과. AI가 채움 |
| 이슈 | `bug` | 버그, 고칠 문제 |
| **스토리·게임** | | |
| 장면 | `scene` | 장면, 컷, 스테이지 |
| 대사 | `dialogue` | 캐릭터 대사, 대화 |
| 캐릭터 | `character` | 캐릭터, NPC, 사용자 페르소나 |
| 장소 | `location` | 장소, 맵, 지역 |
| 아이템 | `item` | 아이템, 단서, 열쇠, 에셋 |
| 설정 | `lore` | 세계관, 배경 지식 |
| **AI·메모** | | |
| 프롬프트 | `prompt` | AI에게 주는 지시. 적용할 곳에 연결 |
| 문서 | `doc` | 스펙, 요구사항, 참고 파일이나 URL |
| 메모 | `note` | 사람이 보는 자유 메모 |
| AI 노트 | `ainote` | 모델, 프롬프트, 설정, 참고 자료 기록 |
| AI 규칙 | `aiguide` | 모든 AI가 모든 작업에서 따르는 규칙 |

</details>

## 단축키

| 키 | 동작 |
|---|---|
| F11 또는 P | 흐름 실행(Esc로 멈춤) |
| T | 선택한 노드의 흐름 추적 |
| 더블클릭 | 빈 곳은 노드 추가, 노드는 제목·프롬프트 편집 |
| Enter | 선택한 노드의 프롬프트 편집 |
| Ctrl+N / Ctrl+O / Ctrl+S | 새 프로젝트(WorkFlow 안), 열기, 저장 |
| Ctrl+Z / Ctrl+Y | 실행 취소, 다시 실행 |
| Ctrl+C / Ctrl+V / Ctrl+D | 복사, 붙여넣기, 복제 |
| Ctrl+G | 선택한 노드를 그룹으로 묶기 |
| Ctrl+F | 노드 찾기 |
| F / 0 / L | 화면에 맞추기, 100%, 자동 정렬 |
| Ctrl+B / Ctrl+J | 왼쪽 패널, 속성 패널 |
| F1 | 단축키 전체 보기 |

## 폴더 구성

```
src/         편집기(프레임워크 없는 순수 JavaScript)
             app.js(화면), views.js(순서·구조·행렬·시간·증거 관점), beginner.js(초보자 모드),
             catalog.js(노드 종류), fields.js(데이터), spec.js(빌드 계획·PDF), styles.css
electron/    메인 프로세스와 preload: 파일, PDF, 결과 노드용 AI 도구 실행,
             chat.js(Claude 채팅), beginner.js(초보자 모드), agent-tools.js(출력 폴더 전용 도구)
mcp/         MCP 서버(stdio JSON-RPC, 의존성 없음): server.js, tools.js, model.js, rpc.js, trust.js
launcher/    작은 VibeMagic.exe 실행기(C#, Windows에 들어 있는 컴파일러로 빌드)
i18n/        ko.json 한국어 번역. 빌드할 때 scripts/i18n.js가 적용
scripts/     build.js, i18n.js
assets/      앱 아이콘
media/       소개 영상과 스크린샷
```

화면 문구는 `src/`에 영어로 씁니다. 한국어판은 빌드할 때 `i18n/ko.json`으로 만들어지고, `node scripts/i18n.js extract ko`로 아직 번역이 없는 문구를 볼 수 있습니다.

## 보안과 개인정보

- Vibe Magic에는 서버도 계정도 없습니다. 프로젝트는 내 PC에만 있습니다.
- 앱이 직접 인터넷에 접속하는 것은 Claude 채팅 패널과 초보자 모드가 내 키로 Claude API를 부를 때뿐입니다. MCP로 연결한 AI 도구는 각자의 로그인을 쓰고, 노드 내용은 그 도구를 통해서만 AI 회사로 전달됩니다.
- Claude API 키는 Windows 데이터 보호(Electron safeStorage)로 암호화해 `%APPDATA%\VibeMagic`에 보관합니다. 프로젝트, WorkFlow 폴더, 대화 기록에는 들어가지 않습니다. 암호화를 쓸 수 없는 PC에서는 앱을 닫을 때까지 메모리에만 둡니다.
- 채팅의 파일 도구는 시작 노드의 출력 폴더 안에서만 동작하고 Vibe Magic 자신의 폴더에는 쓰지 못합니다. 명령은 승인한 뒤에만 실행됩니다(자동 승인 모드를 고르지 않은 경우).
- 초보자 모드에서 만든 프로그램은 Node.js도, 네트워크도, 파일 접근도 없는 격리된 창에서 실행됩니다.
- 새 프로젝트에는 비밀 키를 코드에 넣지 말라는 AI 규칙이 기본으로 들어 있습니다. 노드에도 비밀 키를 적지 마세요. 노드 내용은 빌드 계획, 내보낸 문서, AI 요청에 들어갑니다.

## 라이선스

Vibe Magic은 [PolyForm Noncommercial License 1.0.0](LICENSE)으로 배포됩니다. 개인 프로젝트, 공부, 연구, 취미처럼 상업 목적이 아닌 곳에서는 자유롭게 쓰고 고치고 나눌 수 있고, 학교나 비영리 단체, 공공기관에서도 쓸 수 있습니다. 상업적으로 쓰려면 저작권자에게 따로 허락을 받아야 합니다.

함께 들어 있는 Pretendard 글꼴(SIL Open Font License 1.1), html-to-image(MIT), Electron, 그리고 npm으로 설치하는 Claude API SDK(Apache-2.0)는 각자의 라이선스를 따릅니다. 전체 고지는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있습니다.
