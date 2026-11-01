# IDX-765 — Product groups (research only)

Checked 2026-11-01. No product code. Tags: **M** measured in a file we opened · **D** vendor doc or changelog fetched today · **G** guess.

A product here is one thing a person ships that is made of several folders: microservices, a website plus phone plus desktop, one monorepo or many repos, some folders with git and some without. Agents work across them. Some pieces are attached read-only because they belong to another product.

## 1. Peers (live, 2026-11-01)

| Peer | Groups projects | Links them | Agent edits several repos | Read-only attach | Source |
| --- | --- | --- | --- | --- | --- |
| Orca (stablyai) | Importing a parent folder of git repos makes a **project group**. A "folder workspace" sits on the parent and picks one child as the task source (GitHub/GitLab/Linear/Jira). | Hand: the parent folder you import. Shared paths, `orca.yaml` `worktree.sharedDirectories`, `.worktreeinclude` for files copied into each worktree (literal paths only). | One worktree per task **inside one repo**. The group only lines siblings up in the sidebar. | Not described as a permission. Shared dirs are copies or links for installs, not a locked library. | [Worktrees](https://www.onorca.dev/docs/model/worktrees) **D** (page fetched 2026-11-01; multi-repo section in that doc) |
| T3 Code | A project is a home folder plus **tracked folders** (scan one level, or one `.code-workspace`). PR #26254, branch `t3/multi-repo-project-ux`, opened 2026-10-28, still open when fetched. | Hand checklist, rescan, or a VS Code workspace file. | Writable roots where the CLI allows it (Codex, Claude, OpenCode, Muse, ACP that advertises it). "New worktree" makes one worktree per selected git repo on the same branch, same relative layout. | Folders outside the home are **read-only reference** and are never writable roots. | [PR 26254](https://github.com/pingdotgg/t3code/pull/26254) **D** 2026-10-28. Discussion #7041 is older and not the same design. |
| T3 Chat | Not a repo tool. | — | — | — | No code-workspace docs found 2026-11-01 **D** (absence). |
| Cursor | Agents Window is multi-workspace (3.0, 2026-04-02). 3.2 (2026-04-24) adds a reusable **multi-root** workspace (`.code-workspace`) so one agent session spans folders. | Hand, via the workspace file (same shape as VS Code). | One session can edit every folder. **Worktrees and cloud agents are off inside multi-root** (docs re-checked by a secondary write-up 2026-09-01 against Cursor docs). | No separate read-only member. | [changelog 3.2](https://cursor.com/changelog/04-24-26) **D** 2026-04-24. Worktree-off claim: [AI Catchup](https://aicatchup.com/news/cursor-3-2-multitask-multi-root) quoting Cursor docs **S** 2026-09-01. |
| Claude Code | No product object. Extra dirs via `--add-dir`, `/add-dir`, or `permissions.additionalDirectories`. | Hand, every time or in settings. | Added dirs are readable and editable. Session root, hooks, and permissions stay on the launch dir. `--add-dir` loads skills; it loads that dir's `CLAUDE.md` only if `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`. Settings `additionalDirectories` never loads `CLAUDE.md`. | You can narrow with `permissions.blockReadsOutsideWorkingDirectories`. There is no first-class "this folder is a library, writes refused" distinct from deny rules. | [settings](https://code.claude.com/docs/en/settings) **D** page dated 2026-10-30; [large codebases (zh)](https://code.claude.com/docs/zh-CN/large-codebases) **D** 2026-10-27. |
| Codex | A project is one folder. `--add-dir` grants **write** on more paths. Worktrees are per git repo, one checkout per task. | Hand flag or config. | Yes, by adding writable dirs. No multi-repo worktree set. | Sandbox `read-only` is the whole session, not one folder. `.git` inside a writable root stays read-only. | [CLI reference](https://developers.openai.com/codex/cli/reference) **D** (page dated 2026-07-01, still the live reference 2026-11-01). [Worktrees](https://developers.openai.com/codex/app/worktrees) **D**. |
| Zed | Threads sidebar holds many projects. One project can be **multi-root**: agents read and write every folder in one thread. | Hand: multi-select in the folder picker, or "Add Folder to this Project". | Yes, across those folders. Worktree isolation is **one git worktree for a thread**, detached HEAD, not one worktree per root. | No read-only root type on the multi-root page. | [Parallel agents](https://zed.dev/docs/ai/parallel-agents) **D** fetched 2026-11-01. |
| VS Code | Multi-root workspace: File > Add Folder, save as `.code-workspace`. | Hand. The file is the link. | No agent of its own. | No read-only root. | [Multi-root workspaces](https://code.visualstudio.com/docs/editor/multi-root-workspaces) **D** fetched 2026-11-01. |
| JetBrains | Air (2026-08-19): several projects in **one window**, tasks grouped by project, agents in parallel. IntelliJ: libraries (global / project / module) for compiled code. Git worktrees UI is **single-repo only** (2026.1); hidden when the project has several git roots (IJPL-239027). | Hand open. Libraries are dependency entries, not repos. | Air runs an agent **in a project**, not one agent across the window. | Libraries are not source checkouts you edit. | [Air blog](https://blog.jetbrains.com/air/2026/08/new-in-air-multiproject-view-and-improved-markdown/) **D** 2026-08-19. [Worktrees KB](https://youtrack.jetbrains.com/articles/SUPPORT-A-3701/Git-Worktrees-do-not-work-in-my-project) **D** 2026-09-07. |
| Nx | One workspace. Project graph from `project.json`, workspace `package.json`, and imports. | Read from code. `nx graph` shows which file made an edge. | Not an editor. `nx affected` limits tasks. | Tags are lint boundaries, not file locks. | [Explore graph](https://nx.dev/docs/features/explore-graph) **D** fetched 2026-11-01. |
| Turborepo | One workspace. Package graph from internal package installs. Task graph from `turbo.json` `dependsOn`. | Read from the package manager. | Not an editor. | No. | [Package and task graphs](https://turborepo.dev/docs/core-concepts/package-and-task-graph) **D** fetched 2026-11-01. |
| Bazel | One repo (or a carefully externalised set). `BUILD` files are the links. `bazel query` / `allpaths`. | Hand-written `BUILD` plus implicit tool deps. | Not an editor. | `visibility` is build-time, not an agent write lock. | [Query guide](https://bazel.build/query/guide) **D** page dated 2026-10-20. |
| Backstage | A **System** is components plus resources plus public APIs. `partOf` / `hasPart` from `spec.system`. | Hand YAML (`catalog-info.yaml`), references like `group:pet-managers`. | Catalog only. No worktrees, no PRs. | No. | [System model](https://backstage.io/docs/features/software-catalog/system-model) **D** 2026-10-29. [Relations](https://backstage.io/docs/features/software-catalog/well-known-relations) **D** 2026-10-20. |
| Sourcegraph / Cody | Code search across hosts. **Batch Changes**: one spec, many repos, one changeset (PR) each, tracked until merge. Agentic Batch Changes can exclude repos with context filters (2026-10-21). | Search query or YAML batch spec, not a living product object. | Agents run in per-repo workspaces for a batch, then publish. Not a daily multi-repo cockpit. | Context filters hide repos from the agent. | [Batch Changes](https://sourcegraph.com/docs/batch-changes) **D** fetched 2026-11-01. [Changelog](https://sourcegraph.com/changelog) **D** 2026-10-21. |
| Devin | Environment snapshot. Settings can add **many repos** at once; they clone under `~/repos/`. | Hand pick in Settings > Repositories. | One session IDE sees the cloned repos together. No documented per-repo worktree for one task. | Not documented. | [Repository setup](https://docs.devin.ai/onboard-devin/new-repo-setup) **D** fetched 2026-11-01. |
| Conductor | **1 project = 1 repository.** Many workspaces (one branch and worktree each). | `/add-dir` inside a workspace, pointed at **other workspaces**. | That one agent can then read and edit the linked workspaces. No product record, no matched worktree set. | Not a separate mode; the link grants access. | [Multiple repositories](https://www.conductor.build/docs/guides/repositories/linking-multiple-directories) **D** fetched 2026-11-01. [Workspaces](https://www.conductor.build/docs/concepts/workspaces-and-branches) **D**. |
| Crystal | Deprecated Feb 2026, replaced by **Nimbalyst**. Last Crystal release called out as 0.3.5 on 2026-02-26. | Was one git repo per project, worktree per session. | — | — | [stravu/crystal](https://github.com/stravu/crystal) **D** fetched 2026-11-01. |
| Nimbalyst (Crystal's replacement) | **Multi-folder project**: up to **eight** extra folders on a primary. | Hand attach. | Agents read and write every attached folder. Git status is **per repo**. "Commit with AI" proposes one commit per repo. | No read-only attach on that page. Worktrees are one session, one branch, not a set. | [Multi-folder projects](https://docs.nimbalyst.com/file-management/multi-folder-projects) **D** 2026-09-10. [Worktrees](https://nimbalyst.com/docs/developer-features/worktrees/) **D** fetched 2026-11-01. |

**What nobody does.** No peer ships all four of these together:

1. A product that mixes git repos, one monorepo, and folders with no git.
2. A member that is **read-only on purpose** (reused from another product) while siblings stay writable.
3. One task that opens a **matching worktree (or branch) in every writable git member**, leaves non-git members in place, and opens **one PR per repo**.
4. The same group on the phone, with the same permission.

Closest, and not shipped as of this check: T3 PR #26254 (writable tracked repos, read-only outside folders, one worktree per repo, no phone, PR still open 2026-10-28). Cursor has (1) and (3)'s edit half, and **turns worktrees off** when the workspace is multi-root. Conductor has a manual `/add-dir` and a strict one-repo project. Nx, Turborepo, and Bazel link **inside one repo** and do not run the agent. Backstage names the system and does not edit. Sourcegraph batches PRs and does not keep a daily workspace.

## 2. Our history (read only)

| What | Evidence | Worked? | What happened |
| --- | --- | --- | --- |
| Yantra **project group** = one product. `rootPath` plus ordered `subPaths`. Last focused sub-path remembered. | `ProjectGroup` in `ide-research/desktop/src/shared/types.ts` **M**. Concept brief §4, file dated in-repo as the design for groups **M**: `desktop/docs/design/YANTRA-CONCEPT-BRIEF.md` lines 117–121. | Yes for switching. Cmd+1–9 groups, Cmd+Option+1–9 sub-projects. Feature reference still lists it. | Not copied into IDX. 2026-10-10 memory: new app, not a Yantra restyle (`user_workflow_priorities.md`) **M**. |
| Two-row tab bar (group, then sub-project). Sidebar list with unlink. | Timeline v2 and feature-reference **M** (`docs/archive/project-timeline-v2.md`, `docs/core/feature-reference.md`). | Shipped from about v0.3 (2026-03). | Stayed in Yantra. IDX projects are a flat list (`Project` in `packages/protocol/src/schemas/entities.ts`) **M**. |
| **Sandbox as a sub-project** of any group (2026-03-23, commits cited in the timeline: `0d6c212`, `6ed8611`). Promote a good sandbox; archive a dead one. | `project-timeline-v2.md` **M**. Concept brief §4 **M**. | Used. 2026-09-29 restatement: project switching and sandbox projects are core (`user_workflow_priorities.md`) **M**. | IDX kept sandboxes as their own `kind: 'sandbox'` projects, not children of a group **M**. |
| Git worktrees auto-added as sub-projects. | `YANTRA-TIMELINE-v0.25.0.md` **M**. | Existed. | IDX worktrees are per chat (`cwdFor`, IDX-625), not sub-projects **M** (`CLAUDE.md`). |
| Pain that is not the group model: detached window would not re-attach; restart restored only the main window (2026-09-29). | `user_workflow_priorities.md` **M**. | — | Do not rebuild groups in a way that breaks per-project windows. |
| `~/ide-research` and `~/yantra*` | Not on disk 2026-11-01 **M**. The tree that is present is `~/Library/Application Support/UWM/sandbox/ide-research`. | — | Nothing copied out of it. |

Nothing in those notes says the group model failed. It was left behind because IDX started clean. The behaviour he used was: one product, several folders, jump straight to one, remember the last one, sandboxes can sit inside the product.

## 3. What IDX already has

| Piece | Where | How a product group would use it |
| --- | --- | --- |
| Project | `packages/protocol/src/schemas/entities.ts` `Project`: id, path, `kind` `repo` or `sandbox`, pin, archive. Flat. | A member pointer. Do not merge projects into one path. |
| Project service | `apps/host/src/projects/project-service.ts` | Create and list members. |
| Found folders | `apps/host/src/found/found-scan.ts` (IDX-725). Walks roots, stops at `.git` or a manifest, groups a linked worktree under its main repo. Labs `projects.found-folders`, off by default (`CLAUDE.md`). | Suggest members. Never auto-add (already the rule). |
| Chat cwd | `SessionService.cwdFor` / `workspaceFor` (IDX-625). A chat runs in its workspace, not always `project.path` (`CLAUDE.md`, `docs/DEVELOPING.md`). | A cross-repo task is N workspaces, one per writable git member. |
| Try it N ways | `apps/host/src/compare/compare-service.ts` (IDX-597). One task, N chats, one worktree per lane on one base commit. | Same shape, but the lanes are **repos**, not model variants. |
| Orchestration plan | `docs/design/orchestration/plan.md` (IDX-704, 2026-10-31). Child chat has `parent_id`, `workspace: new-worktree \| share \| read-only`. | A product task is a parent chat plus one child per writable member. Read-only members use `read-only`. |
| Try-N study | `docs/design/orchestration/try-n-ways-study.md` (2026-10-31). | Isolation and snapshot rules already written. |
| Context layers | `docs/design/context-layer/plan.md`. One view over Jira, Confluence, memory, git. `context.read` keyed by `chatId` or `projectId` (`docs/DEVELOPING.md`). | Roll context up to the group id as well as the project id. |
| Phone | `apps/phone`, `apps/mobile`. No group. | A later switch. The group is a list of projects the phone already knows how to open one at a time. |

## 4. Three options

Hours are one person who already knows this repo, after a Labs switch, tests included. **G**.

### A — Group is a tag

| | |
| --- | --- |
| User sees | A chip on the project card ("Shop"). Filter the sidebar. No new window. |
| Links | Hand-typed tag only. No read of package files. |
| Cross-repo task | None. The person still opens one project. Agents do not gain roots. |
| Permissions | Unchanged. A tag cannot say read-only. |
| Phone | Filter only. |
| Cost | 8–16 h **G**. |
| Risks | Looks like the feature and does not do the job. Two products that share a library both "have" it with no write lock. |

### B — Group is a first-class list of projects (recommended)

Stored in IDX (a row of project ids plus a role), the way Yantra stored `ProjectGroup` and the way T3 stores tracked folders. Not a directory the user has to create. A parent folder scan is only a way to **fill** the list.

| | |
| --- | --- |
| User sees | A product row in the sidebar (Shop). Under it: website, api, mobile, design-notes. A filled dot on the one he last opened. Click the product to see every chat in it. A member can also stay in the flat project list. Sandbox can be added as a member. |
| Links | Default **hand**: add a project he already has, or accept a suggestion. Suggestions (**off** until he confirms): found-folders scan of a parent; inside a member, read `package.json` `dependencies` that match a sibling folder, `pnpm-workspace.yaml`, Nx `project.json`, `turbo.json`, Bazel `BUILD` deps, OpenAPI `servers` / proto imports. Show the edge and the file. He checks the box. |
| Cross-repo task | One task name. For each **writable git** member, IDX-625 creates a worktree and branch `idx/<key>-<slug>` from that repo's default branch. Non-git writable members are edited in place (say so). Read-only members are passed as `--add-dir` or the CLI's read-only root, never as a worktree. Review is one diff per repo. PR is one per repo, titles share the key. Try-N and IDX-704 children stay the workers. |
| Permissions | Role on the membership: `write` or `read`. Read cannot be raised by the chat's permission mode. A folder with no git can be write (notes) or read (a dump). Removing a member does not delete the project. |
| Phone | Product is a section. Opening it shows chats. Starting work still asks which members are in the task, default the ones he starred. |
| Cost | 50–80 h **G**: schema and migration ~12, sidebar ~16, suggestion scan ~12, task that opens N worktrees ~24, phone section ~8, tests the rest. |
| Risks | N worktrees cost disk and installs (Orca's shared `node_modules` is the known patch; copy that later). Same branch name in every repo will confuse him if one repo already has it. Agents will still wander into read-only dirs unless the CLI flag is tested per adapter. Cursor's own failure mode (worktrees disabled once many roots are open) is why the **task** owns worktrees, not a single multi-root checkout. |

### C — Group is a manifest file in a repo

Example: `idx-product.json` committed in one repo, listing relative or absolute paths and roles.

| | |
| --- | --- |
| User sees | He opens the repo that holds the file. IDX offers "open this product". |
| Links | The file is hand-written. A button can fill it from package files, then he commits. |
| Cross-repo task | Same as B, if every path in the file exists on this machine. |
| Permissions | Roles live in the file, so they travel with git. A read-only path is still only enforced if IDX honours it. |
| Phone | Only after the manifest repo is on that machine. |
| Cost | 70–110 h **G**. Everything in B, plus path rewriting per machine, review of a committed file, and a story for folders that are not in any repo. |
| Risks | The product often **is** the set of repos; there is no honest repo to commit the file into. Absolute paths leak machines. A manifest cannot list a non-git folder that lives only on his Mac without lying. Backstage already showed teams abandon a catalog they must edit by hand. |

**Recommend B.** It matches Yantra, which he used, and the only peer designs that are real (T3 tracked folders, Nimbalyst attached folders, Orca's group). C is a useful **export** later ("write this list into a file"), not the source of truth. A does not let an agent cross a boundary.

Build notes if B is chosen: Labs switch, default off. Wording and caps (max members, suggestion depth) in `packages/protocol/src/config.ts`. Do not auto-add from a scan. One writer per folder, already the orchestration rule.

## 5. Open questions

1. Is the product always a **subset of projects he already opened**, or should opening a parent folder create the projects that are missing?
2. When one library is in two products, is read-only **per membership** (Shop can write it, Billing cannot), or one global lock?
3. For a task, does he want **one chat that sees every member**, or one parent chat plus a child chat per repo (IDX-704)?
4. Should non-git folders (Figma export, a notes folder) be members, or only git?
5. On the phone, is a product only a way to **find** a chat, or can he start a cross-repo task there?
6. Does a product survive if a member path moves or the repo is archived, and who repairs the list?
