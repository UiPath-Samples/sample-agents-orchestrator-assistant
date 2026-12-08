# Orchestrator Assistant

A sample UiPath solution: a chat assistant for UiPath Automation Cloud that answers questions about an
Orchestrator tenant, built from API workflows and agents in UiPath Agent Builder.

> This is sample code. It shows one way you could approach a read-only Orchestrator assistant. It is
> not production-ready and is not covered by UiPath product support.

## What you will build

A conversational agent, **Orchestrator Assistant**, that answers questions about your Orchestrator
estate: which jobs failed and why, which queues are backing up, which triggers did not fire, what is
installed in a folder. It is read-only. It looks things up through 13 `Get_*` API workflows (folders,
processes, packages, jobs, job logs, triggers, queues, queue items, assets, machines, robots, sessions,
storage buckets), a `Get_Access_Links` API workflow that links to the Orchestrator pages where its
access is granted, and four batch API workflows that summarise health across many folders. It has all
of them as tools, plus the report agent below and `SearchDocumentation`, which asks UiPath's
documentation through the solution's `uipath-docs` MCP server (UiPath Docs AI): 20 tools in total
(14 Get-style API workflows, four batch API workflows, the report agent and the documentation tool).
It uses the documentation to explain errors, settings and features. A second agent, **Service Health Report Agent**, writes a
service health report for a set of folders and a time window.

Everything is one solution, `OrchestratorAssistant.uipx`, at the root of this repository. You pack it
with the `uip` CLI and deploy the zip to your tenant (see Getting started).

## What it can read

The Get tools read these Orchestrator objects and ask Orchestrator only for an allow-listed set of
fields of each (`$select`): folders, processes, packages, jobs, job logs, triggers, queues, queue items,
assets, machines, robots, sessions and storage buckets. A field that Orchestrator returns but the request
did not select, such as an asset's per-robot values, is dropped before the answer leaves the tool.
Filter values cannot contain `%`, `&`, `#` or `+`: the HTTP step sends query values as written, so these
would change the request.

`SearchDocumentation` sends a question to UiPath Docs AI and returns an AI-written answer with the
documentation pages it used. It knows how UiPath products work, not what is in your tenant. The agent's
prompt tells it to put only the error text it needs explained into the question, never tenant, folder or
user names, and to show only source links that start with `https://docs.uipath.com/`.

`Get_Access_Links` reads only the robot account's own user Id, user name and tenant Id, and the tenant's
Orchestrator address. It returns links to the Orchestrator pages where an administrator grants that
robot account access (the Folders page, the Roles page, the robot account's tenant roles and, for a
given folder, its roles there or its assignment to that folder) and the permission and role scope each
tool needs, as listed in setup step 3.

The tools are built never to return the credentials, passwords or keys held in Orchestrator's credential
and secret fields: those fields cannot be selected, filtered or sorted on, and the values of credential,
secret and connection-string assets are left out. Keys whose names contain password, passwd, passphrase,
pass (but not words such as passive, passed or passport), pwd, secret, token, api key, private key, access key,
license key, credential, connection string or conn str, authorization, cookie, bearer or signature, keys named
auth, pin or sas, and keys such as auth header, `_pin`, sas token or sas url are also removed at any depth,
including inside JSON text in job arguments and queue item data. Other key names are not matched.

Text that your automations write is returned as written when someone asks for it: job arguments, job
and log messages, queue item data and text assets. Only key names are checked, so a password that a
process writes into such text, for example in a connection string argument, is returned with it. Keep
secrets in credential assets. Job messages and logs are treated as data, not instructions.

The API workflows defang links in the text they return: http:// and https:// come back as hxxp:// and
hxxps:// (also when written with backslashes or a single slash), `](` comes back as `] (`, HTML tags
such as `<img` and `<a` come back as `< img` and `< a`, and an autolink of any scheme, such as
`<javascript:...>` or `<ftp://...>`, comes back with a space after the `<`. This keeps images and links
planted in job messages or queue data from rendering in chat. Bare `www.` addresses and email addresses
are not changed, and a chat client may still show them as links. The one exception is the links `Get_Access_Links` builds itself from the Orchestrator address and
numeric ids: they are returned as working links, and the assistant shows them as text to copy.

Everyone who can open the chat reads with the robot account's rights, whatever their own rights in
Orchestrator. Limit who can use the agent, and assign the robot account only to folders that all of them
may see.

Every tool call runs as a job in the deployment folder, so the solution's own tool jobs appear in job
answers and job counts for that folder. The four summary tools pace their Orchestrator requests (about
80 a minute), check their runtime ceiling (at most 480 seconds) between pages, and report what they
covered. Job_Signal_Batch and Queue_Health_Batch retry a rate-limited page once, Trigger_Misfire_Batch
retries a rate-limited schedule read once, and Estate_Health_Batch reports a rate limit as a page error.

## Prerequisites

- A paid Automation Cloud tenant with Agents enabled and Claude Opus 5 offered in Agent Builder.
- Platform Units or Agent Units on the tenant. Serverless API workflows and agents consume them; with
  none, jobs fault with "Not enough Platform Units".
- Rights to create a robot account and custom roles, and to deploy solutions.
- UiPath Docs AI offered on the tenant as a Platform MCP service, for `SearchDocumentation`. Check with
  `uip agenthub platform-services list`, which lists it as `docsai`.
- An Orchestrator folder for the deployment (the deployment creates it) that has a serverless machine
  template and no robot account other than this solution's, for example a new top-level folder. See
  setup step 3.
- The `uip` CLI, signed in to your tenant (`uip login`), to pack the solution.
- Node.js 20 or later, only to run the tests.

## Repo layout

| Path | Contents |
| --- | --- |
| `OrchestratorAssistant.uipx` | The solution file. Pack the repository root to build the deployable zip. |
| `Get_*/` | The 14 Get-style API workflows. The 13 Orchestrator readers are generated from `spec/`. |
| `*_Batch/` | The four summary API workflows. Their step code is in `<Tool>/steps/*.js`. |
| `Orchestrator Assistant/`, `Service Health Report Agent/` | The two agents. Their prompts are in `prompt/`. |
| `resources/` | The solution's resources: the Orchestrator connection and the `uipath-docs` MCP server. |
| `spec/`, `tools/`, `scripts/` | The tool specification, the shared step code and the generator. |
| `tests/` | Offline tests for the tools, the agents and the generator. |

## Getting started

1. **Build the solution zip.** Clone this repo and pack the solution:
   ```bash
   git clone https://github.com/UiPath-Samples/sample-agents-orchestrator-assistant.git
   cd sample-agents-orchestrator-assistant
   uip login
   uip solution pack . dist
   ```
   This writes `dist/OrchestratorAssistant_1.0.0.zip`. The CLI records the packing user's name and email
   in the zip's `solutionMetadata.json`.
1. **Upload and deploy.** In Automation Cloud open Solutions, upload the zip and deploy it to a new
   folder. The deployment stops at "needs setup" because the Orchestrator connection is not authorised
   yet. That is expected, not a failure. Continue with step 3.
1. **Create the robot account and its roles.** In Admin, create a robot account. An
   Orchestrator role is either a Tenant or a Folder role, so the read-only role is a pair. Create both
   and assign them:

   Folder role, assigned to the robot account in the deployment folder and in each folder people may
   ask about:

   `Assets.View, Buckets.View, Connections.View, Jobs.View, Logs.View, Processes.View, Queues.View,
   Schedules.View, SubFolders.View, Transactions.View`

   Tenant role, assigned to the robot account at tenant level:

   `Units.View, Machines.View, Robots.View, Packages.View`

   Names that need a gloss: Schedules = triggers, Buckets = storage buckets, Transactions = queue
   items, SubFolders = folders inside an assigned folder, Units = the tenant folder list, Packages = the
   tenant package feed behind processes.

   One more Folder role, with `Jobs.Create` and `MCPServers.View` only, assigned to the robot account
   in the deployment folder only. The agents run each tool call as a job in that folder, and without
   `Jobs.Create` the first tool call fails with "You are not authorized!". `MCPServers.View` lets the
   agent load the `uipath-docs` MCP server the deployment creates in that folder; without it
   `SearchDocumentation` fails with HTTP 403. The robot account can then start jobs in the deployment
   folder and nowhere else, and the only processes there are this solution's read-only tools and its
   two agents.

   The deployment folder must have no robot account other than this solution's. The agent starts each
   tool as a job in that folder, and Orchestrator runs the job as any robot account assigned to the
   folder, so a robot account inherited from a parent folder (for example the tenant's default robot
   under Shared) can end up running the tools with its own rights. Deploy to a folder that inherits no
   other robot account, for example a new top-level folder with a serverless machine template
   assigned, or remove the other robot accounts from it.

   Then check that a serverless machine template is assigned to the deployment folder and assign it if
   it is missing. A new top-level folder inherits none.
1. **Link the Orchestrator connection.** Open Tenant › Solutions › Deployments, open the deployment
   and choose Setup activation. Create or link an Orchestrator connection in the deployment folder (or
   another folder the robot account from step 3 is assigned to), never in a Personal Workspace, then
   authorise it. Authorising is a browser consent step.
1. **Activate.** Back on the deployment, activate it. The processes, both agents and the `uipath-docs`
   MCP server appear in the folder.
1. **Open the chat.** Go to Agents › Conversational › Orchestrator Assistant and choose Chat, or open
   `https://cloud.uipath.com/<org>/<tenant>/autopilotforeveryone_/conversational-agents/?agentId=<release id>`.
   Ask, for example, "Which jobs failed in the last 24 hours?"

### When something cannot be read

When the robot account lacks a permission or folder access, the assistant says what it could not read,
names the robot account and the permission it needs, and gives a link to the Orchestrator page where you
grant it: the robot account's roles in that folder, its assignment to the folder, or its tenant roles.
The link is shown as text to copy. Grant the permission, then reply "retry" and the assistant repeats
the failed call once.

### Optional: scheduled health report

The Service Health Report Agent takes five inputs, all optional:

- `folders`: comma-separated Orchestrator folder paths to cover, with their child folders, or `tenant`
  for every folder the robot account can see. Default `tenant`.
- `windowHours`: the reporting window in hours, ending at `to`, 1 to 720. Default 24.
- `to`: the UTC end of the window, ISO 8601, such as `2026-09-15T06:00:00Z`. Default now.
- `focus`: an area to prioritise: a process, queue, host, folder or business area.
- `template`: your instructions for structure, section names, owner groups, categories and thresholds.
  It shapes the report and is never a source of facts.

Start it from the folder's Processes list to run it once, or add a time trigger on it (for example
daily) in the same folder. It runs as the folder's robot account. The report is in the job's output.

The report is written by the agent's model from the tools' defanged output, and only its prompt keeps
it from rebuilding a link. Treat it as untrusted text before you email or post it.

## Tested with

| Component | Version |
| --- | --- |
| UiPath Automation Cloud | December 2026 |
| `uip` CLI | 1.207.0 |
| Agent Builder model | Claude Opus 5 |
| Node.js (tests only) | 20 or later |

## Troubleshooting

- **The deployment stops at "needs setup".** Expected: link and authorise the Orchestrator connection
  (step 4), then activate.
- **Jobs fault with "Not enough Platform Units".** Allocate Platform Units or Agent Units to the tenant.
- **The first tool call fails with "You are not authorized!".** The robot account has no `Jobs.Create`
  role in the deployment folder (step 3).
- **`SearchDocumentation` fails with HTTP 403.** The robot account's role in the deployment folder lacks
  `MCPServers.View` (step 3). A change to a role can take a few minutes to apply.
- **Answers show folders or data the robot account should not see.** Another robot account is assigned
  to the deployment folder, often inherited from a parent folder, and is running the tool jobs. Remove
  it, or deploy to a new top-level folder.
- **Studio Web shows "No debug overwrite configured".** This appears if you open the solution source in
  Studio Web for debugging. Select an existing Orchestrator connection for the solution to debug with.

## Tests

You need Node.js 20 or later. No packages to install.

```
npm test
node scripts/generate-tools.mjs --check
```

`npm test` runs every `tests/test-*.mjs`: the generator, per-tool validation (allowed and refused
fields, secret fields, caps), redaction, the agents, the batch workflows and the leak gate. The leak gate
test uses `git` if it is installed.

## Add or change a tool

The Get tools are generated from `spec/orchestrator-objects.json`; `Get_Access_Links` and the four batch
tools are written by hand, with their step code in `<Tool>/steps/*.js` rendered into `Workflow.json` by
`scripts/render-workflow-steps.mjs`. Edit the spec (endpoint, fields,
filterable and sortable fields, default selection), then:

```
node scripts/generate-tools.mjs
npm test
```

The generator rewrites the tool's API workflow project and the agent resources. `--check` fails if any
generated file is stale. The agents' prompts live in each agent's `prompt/` folder and are copied into
`agent.json` by the generator.

Studio Web type-checks the step code and flags property reads it cannot type. The step code reads other
steps' outputs, workflow inputs and caught errors through an `untyped()` pass-through, reads outputs
exported under a shared name with bracket access (`$context.outputs?.["Queue_State"]`), and avoids
`Object.prototype`, `Object.defineProperty` and `String.prototype.localeCompare`, which its type library
does not have.

`scripts/leak-gate.mjs` scans the tree for email addresses, tenant URLs and ids that the solution does not
mint, with an optional `--deny <file>` of extra patterns. Run it before you publish a change:

```
node scripts/leak-gate.mjs .
```

---

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. **Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/)**.

---

## License

This sample code is licensed under the MIT License. See the [LICENSE](LICENSE) file.
