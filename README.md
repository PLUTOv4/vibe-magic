<p align="center">
  <img src="assets/icon.png" width="96" alt="Vibe Magic icon">
</p>

<h1 align="center">Vibe Magic</h1>

<p align="center">
  Vibe coding that keeps its structure.<br>
  Draw the program as connected nodes, and an AI builds it from that plan, one step at a time.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.1.2-e8743b" alt="Version 1.1.2">
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-3f6fae" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-4f8a5b" alt="PolyForm Noncommercial license">
  <img src="https://img.shields.io/badge/MCP-24%20tools-8a6a55" alt="MCP server with 24 tools">
</p>

<p align="center">
  <a href="https://github.com/PLUTOv4/vibe-magic/releases/latest/download/VibeMagic.exe"><img src="https://img.shields.io/badge/Download-VibeMagic.exe%20for%20Windows-e8743b?style=for-the-badge" alt="Download VibeMagic.exe for Windows"></a>
</p>

<p align="center">
  English | <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <a href="media/vibe-magic-demo.mp4"><img src="media/demo-poster.jpg" width="720" alt="Vibe Magic demo video"></a><br>
  <a href="media/vibe-magic-demo.mp4"><b>▶ Watch the demo video</b></a> (2 min 53 s, Korean)
</p>

## What it is

When an AI writes a whole program from one long prompt, the result is code without a plan: the next change starts from scratch, and nobody can say which part does what. Vibe Magic keeps the plan. Each node is one piece of the program (a feature, a task, a module, a function, an API, a data model, a screen, a test), its text is the instruction for the AI, and the links say what comes first and what depends on what.

The AI reads that plan and builds it step by step, marking each node as done and leaving the file and line where it put the code. When something has to change, you change the one node it concerns and the rest of the program stays as it is.

![The Vibe Magic editor with the example project open](media/editor-en.png)

## Features

- **Plan with nodes.** 29 node types for code, flow, logic, story and game, and AI material: Start, Feature, Task, Module, Function, API, Data Model, Screen, Test, Result, Issue, Prompt, AI Rules and more. 8 link types (flow, triggers, requires, uses, relation, conflict, reference, AI reference) and groups.
- **AI Rules and language nodes.** Rules every AI must follow come first in every plan. A Programming language node sets the language, version, frameworks and code style for the whole project or only for the parts it is linked to.
- **Build with an AI coding tool over MCP.** Claude Code, Codex CLI and Gemini CLI connect to the built-in MCP server (24 tools). The AI reads the build plan, writes the code, marks the nodes as done and reports where the code is.
- **Built-in Claude chat.** With your own Claude API key the chat panel works on the board directly: *Implement from nodes* builds the project step by step, *Fill thin spots* lists the weak parts of the plan and changes nothing until you approve. File tools only reach the output folder, and every command waits for your approval unless you choose otherwise. Token use and an estimated cost are shown per chat.
- **Beginner mode.** Every node is explained in plain words. Click a node and say what should change; you see the change, and a before and after picture, before it is applied. *Run* turns the board into a single web page that opens in a sandboxed window.
- **Six views of one plan.** Canvas, Order (the steps in the order the AI gets them), Structure (who reads and writes each field), Matrix (write conflicts), Time (events and states) and Evidence (plan versus code).
- **Check the flow before building.** F11 runs the flow as light moving along the links and lists nodes that were never reached. Click a node to see what comes before it (gold) and after it (orange), or press T to trace the whole chain.
- **Result and Issue nodes.** A Result node shows what the steps before it produce. If the result is wrong, the fix goes into an Issue node next to it, and the steps themselves are not touched.
- **Done needs evidence.** A node marked done with tests, commits or output attached shows as verified; without them it stays self-reported.
- **Review mode for boards from elsewhere.** A board made outside Vibe Magic, or changed outside it, is locked until you review it. Suspicious instructions hidden in node text are highlighted.
- **Export** the plan as Markdown or PDF, the board as PNG, or copy the build plan into any AI chat.
- English and Korean interface.

Projects are plain JSON files (`*.vibemagic.json`) in the `WorkFlow` folder, so they are easy to back up or keep in git.

| Run: the light goes through every branch | Trace: gold before the selection, orange after |
|---|---|
| ![Run finished](media/run-en.png) | ![Trace](media/trace-en.png) |

## Getting started

### Download

[Download VibeMagic.exe](https://github.com/PLUTOv4/vibe-magic/releases/latest/download/VibeMagic.exe) (Windows 10 or 11, 64-bit) and run it. There is nothing to unzip or install.

- The first start takes a few seconds while Vibe Magic unpacks itself into `%LOCALAPPDATA%\VibeMagic`. After that it starts right away.
- Projects are saved in `Documents\VibeMagic\WorkFlow`.
- The download starts in Korean, like the demo. The button in the top right corner switches to English, and the choice is remembered.
- Windows SmartScreen may warn you the first time because the app is not code-signed. Choose *More info* and then *Run anyway*.

### Build from source

You need Windows 10 or 11 (x64) and [Node.js](https://nodejs.org) 18 or newer.

1. Clone this repository.
2. Run `Build.bat`.

The build creates or updates a folder on your desktop:

```
Desktop\VibeMagic\
  VibeMagic.exe   start Vibe Magic here
  WorkFlow\       your projects (*.vibemagic.json), never touched by a rebuild
  app\            the runtime (Electron)
```

The first build installs the packaging tools into `%LOCALAPPDATA%\VibeMagic-build` and downloads Electron once. After that it works offline.

Other options:

- `node scripts/build.js --out=D:\Apps\VibeMagic` builds into another folder.
- `node scripts/build.js --lang=ko` makes Korean the starting language.
- `node scripts/build.js portable` makes the single `VibeMagic.exe` in `dist\`.
- `npm start` runs Vibe Magic straight from the source (after one build).

## Connecting an AI tool

Click **Connect AI** in the top right corner. It shows the exact commands for your machine, with the paths filled in. They look like this:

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
<summary>Other MCP clients (JSON)</summary>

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

These commands use Vibe Magic's own runtime, so Node.js is not needed. If you built Vibe Magic from source, the paths point to `Desktop\VibeMagic\app` instead.

Then open a terminal in the folder where the code should go and ask your AI, for example:

> Use the "vibemagic" MCP server. Call vibemagic_build_plan for the project "Todo App" and build the program it describes. Follow the AI Rules and set each node's status to "done" when it is finished.

**Build with AI** in the toolbar has this prompt ready to copy.

![Build with AI](media/build-with-ai-en.png)

## The Claude chat panel

Open it with **Claude chat** in the top right corner and paste a Claude API key. The key is checked with a small API call and then kept encrypted on this PC; the window itself never receives it. The chat picks a model by itself (Opus, Sonnet or Haiku) or uses the one you choose, and it calls the same 24 tools as the MCP server, so its changes appear on the canvas right away.

- *Implement from nodes* builds the open project from its plan, in the Start node's output folder.
- *Fill thin spots* lists what the plan is missing and waits for you to approve each fix.
- Approval: *Ask every time*, *Auto for this chat* or *Always auto* for the commands it wants to run.

## How a plan turns into code

The AI does not look at the canvas. It reads a build plan that Vibe Magic writes from your nodes:

1. The AI Rules come first, followed by the project settings from the Start node (goal, tech stack, output folder, run command) and the language from an unlinked Programming language node.
2. Starting at the Start node, Vibe Magic follows flow, trigger and requires links and numbers the steps. Branches are listed with their port names, such as `[True]` and `[False]`.
3. Every step carries its prompt, its spec fields, its data, and whatever is linked to it: prompts and language nodes that apply to it, what it requires, what it uses, and what comes next. A link to a group counts for every node inside the group.
4. Modules, functions, APIs, data models and screens outside the flow are listed as components, so their paths and signatures are kept.
5. Result nodes appear as check points, together with their last result.

You can read the same text under **Build with AI → Preview plan**, and the AI gets it from `vibemagic_build_plan`.

## MCP tools

| Tool | What it does |
|---|---|
| `vibemagic_status` | Project, boards, output folder, stack and the full AI Rules. The AI calls this first. |
| `vibemagic_ai_rules` | The AI Rules on their own |
| `vibemagic_build_plan` | The build plan described above, as Markdown |
| `vibemagic_read_board` | Every node, field, link, group and result on a board |
| `vibemagic_search` | Search titles, text and fields |
| `vibemagic_list_projects` | Projects in the WorkFlow folder |
| `vibemagic_add_nodes` | Add nodes; `after` and `port` link them to an existing node |
| `vibemagic_update_node` | Change title, prompt, type, status, fields, ports or evidence |
| `vibemagic_link` | Link nodes or groups |
| `vibemagic_delete` | Delete nodes, links or groups (deleting a group keeps its nodes) |
| `vibemagic_group` | Put nodes into a new group |
| `vibemagic_update_group` | Rename or recolor a group, add or remove nodes, refit the frame |
| `vibemagic_duplicate_group` | Copy a group with its nodes and inner links |
| `vibemagic_set_data` | Structured data on a node (settings, constants, sample data) |
| `vibemagic_define_object` | Reusable data objects |
| `vibemagic_add_image` | Attach an image to a node, stored at full quality |
| `vibemagic_report_result` | Fill in a Result node; fixes for a wrong result go into an Issue node |
| `vibemagic_map_code` | Record where a step lives in the code (file, line, symbol) |
| `vibemagic_report_interactions` | Report the calls, reads and writes found in the code, to compare with the links |
| `vibemagic_diff_plan` | Turn each departure from the plan into an Issue node tied to the nodes it affects |
| `vibemagic_add_board` | Add a board |
| `vibemagic_new_project` | Create a project in the WorkFlow folder |
| `vibemagic_open` | Choose the project for later calls |
| `vibemagic_export` | Export the plan as Markdown or PDF |

## Node types

<details>
<summary>All 29 node types</summary>

| Node | Type | Used for |
|---|---|---|
| **Flow** | | |
| Start | `start` | Entry point; the program or plan itself |
| Feature | `feature` | Something the program must do |
| Task | `task` | A concrete implementation step |
| Event | `event` | Trigger, event, cutscene |
| Release | `ending` | Milestone; end of a flow |
| **Logic** | | |
| Branch | `choice` | Splits on a user choice |
| Condition | `condition` | If / else |
| Loop | `loop` | Repeat, iterate, retry |
| Goal | `quest` | Objective, quest, mission |
| **Code** | | |
| Programming language | `lang` | The language the AI writes in (unlinked means the whole project) |
| Module | `module` | File, package, component |
| Function | `function` | Function, method, handler |
| API | `api` | Endpoint, external interface, IPC |
| Data Model | `data` | Schema, table, type, file format |
| Screen | `ui` | Screen, page, dialog, view |
| Test | `test` | Test, acceptance check |
| Result | `result` | What the steps before it produce, filled in by the AI |
| Issue | `bug` | Bug or problem to fix |
| **Story and game** | | |
| Scene | `scene` | Scene, cut, stage |
| Dialogue | `dialogue` | Character lines, conversation |
| Character | `character` | Character, NPC, user persona |
| Location | `location` | Place, map, area |
| Item | `item` | Item, clue, key, asset |
| Lore | `lore` | World and background knowledge |
| **AI and notes** | | |
| Prompt | `prompt` | An instruction for the AI; link it to what it applies to |
| Doc | `doc` | Spec, requirements, reference file or URL |
| Note | `note` | Free-form note for people |
| AI Note | `ainote` | Model, prompt, settings and references |
| AI Rules | `aiguide` | Rules every AI follows in every task |

</details>

## Keyboard shortcuts

| Key | Action |
|---|---|
| F11 or P | Run the flow (Esc stops) |
| T | Trace the flow of the selected node |
| Double-click | Add a node on empty canvas, or edit a node's title or prompt |
| Enter | Edit the selected node's prompt |
| Ctrl+N / Ctrl+O / Ctrl+S | New project (in WorkFlow), open, save |
| Ctrl+Z / Ctrl+Y | Undo, redo |
| Ctrl+C / Ctrl+V / Ctrl+D | Copy, paste, duplicate |
| Ctrl+G | Group the selected nodes |
| Ctrl+F | Find a node |
| F / 0 / L | Fit to screen, 100 %, auto layout |
| Ctrl+B / Ctrl+J | Side panel, inspector |
| F1 | All shortcuts |

## Project layout

```
src/         the editor, plain JavaScript without a framework
             app.js (UI), views.js (Order, Structure, Matrix, Time, Evidence), beginner.js,
             catalog.js (node types), fields.js (data), spec.js (build plan and PDF), styles.css
electron/    main process and preload: files, PDF, AI tools for Result nodes,
             chat.js (Claude chat), beginner.js (beginner mode), agent-tools.js (output-folder tools)
mcp/         the MCP server (stdio JSON-RPC, no dependencies): server.js, tools.js, model.js, rpc.js, trust.js
launcher/    the small VibeMagic.exe launchers (C#, compiled with the compiler that comes with Windows)
i18n/        ko.json, the Korean translation, applied at build time by scripts/i18n.js
scripts/     build.js, i18n.js
assets/      app icon
media/       demo video and screenshots
```

UI text is written in English in `src/`; the Korean version is generated from `i18n/ko.json` at build time. `node scripts/i18n.js extract ko` lists text that has no translation yet.

## Security and privacy

- Vibe Magic has no server and no account. Projects stay on your PC.
- The app itself goes online only for the Claude chat panel and beginner mode, which call the Claude API with your own key. AI tools connected over MCP use their own sign-in; node text reaches their provider only through those tools.
- The Claude API key is stored encrypted with Windows' data protection (Electron safeStorage) in `%APPDATA%\VibeMagic`. It never goes into projects, the WorkFlow folder or chat logs. If the PC offers no encryption, the key is kept in memory only until the app closes.
- The chat's file tools work only inside the Start node's output folder and never in Vibe Magic's own folders. Commands run only after you approve them, unless you choose an automatic approval mode.
- Programs made in beginner mode run in a sandboxed window with no Node.js, no network access and no files.
- New projects start with an AI rule that forbids hard-coding secrets. Do not put secrets into nodes: node text goes into the build plan, exports and AI requests.

## License

Vibe Magic is released under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for any noncommercial purpose, such as personal projects, study, research and hobbies, and organizations like schools, charities and public institutions may use it too. Commercial use needs a separate license from the copyright holder.

Vibe Magic ships with the Pretendard font (SIL Open Font License 1.1), html-to-image (MIT) and Electron, and installs the Claude API SDK (Apache-2.0) from npm. They keep their own licenses; the full notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
