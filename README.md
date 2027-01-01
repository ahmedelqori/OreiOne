<p align="center"><img src="src-tauri/icons/128x128@2x.png" width="96" height="96" alt="OreiOne app icon"></p>

# OreiOne

A Mac desktop app for Salesforce work: orgs, data, Apex, logs, jobs, deployments, packages, sandboxes, users and backups, using buttons instead of commands. It runs the official Salesforce CLI (`sf`).

Made by Ahmed EL Qori. Not made by, endorsed by or affiliated with Salesforce.

## Roadmap

None of these exist yet:

- **Tableau Next:** building semantic models and dashboards. (Looking into them, editing formulas and deploying them to another org work today.)
- **MuleSoft:** API and MUnit testing. (Finding an ID in the logs of CloudHub 2.0 and Runtime Fabric apps works today, on the Data Cloud page.)

## Build and run

You need macOS 12 or later, Xcode's command line tools, [Node.js](https://nodejs.org) 22.12 or later, [Rust](https://rustup.rs) 1.92 or later, and the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli).

```sh
npm install
npm run dev            # the interface in a browser, with sample orgs only
npm run tauri dev      # the real app, with the orgs you are signed in to
npm run tauri build    # an app and a disk image for this Mac
```

### New versions

`npm run release 0.2.0 "What's new."` builds a version and puts three files in `release/0.2.0`: the signed update, `latest.json` that tells people's copies about it, and `OreiOne.zip` for people who don't have the app yet. It uploads nothing. You put the files where `latest.json` is expected: a public GitHub release, or any HTTPS folder that opens without a sign-in.

- **Updates are off until you set that address** in `plugins.updater.endpoints` of `src-tauri/tauri.conf.json`, for example `https://github.com/<you>/<repo>/releases/latest/download/latest.json`. Copies made before that never look for updates, so their owners need the new zip once.
- **Keep a copy of `updates-owner.key`** from OreiOne's settings folder somewhere safe and private. Copies of the app install only what it signed: without it you can't update them, and someone else who has it could.

### Checking designs

To work on the interface without building the app, run `npm run dev` and open http://localhost:1420. In a plain browser OreiOne uses a pretend Salesforce CLI with sample orgs, so every button can be tried safely. These address options help when checking designs:

| Option | Effect |
| --- | --- |
| `?lock=1` | Lock the pretend production org (its PIN is 2468; `?lock=pin` is a computer without Touch ID) |
| `?view=query` | Open that page (`connections`, `audit`, `business`, `wall`, `schema`, `dictionary`, `query`, `graphql`, `data`, `apex`, `tests`, `logs`, `recorder`, `clouds`, `sales`, `service`, `consent`, `configs`, `jobs`, `search`, `events`, `fields`, `rename`, `connected`, `flows`, `deploy`, `analyzer`, `packages`, `sandboxes`, `users`, `permissions`, `backup`, `terminal`, `commands`, `tableau`, `loyalty`, `agentforce`, `datacloud`, `journeys`, `channels`, `content`, `code`, `marketing`, `mcejourneys`, `workshop`, `mcechannels`, `mcecode`, `pardot`, `migrate`, `personalization`, `moveconsent`, `translate`, `interaction`, `movepersonalization`, `formhandlers`, `publiclinks`, `workspace`, `tasks`, `drawings`, `pipeline`, `release`, `drift`, `time`, `api` or `org`) |
| `?update=1` | Pretend a new OreiOne is out |
| `?platform=mac` or `?platform=windows` | Show that platform's look |
| `?theme=light` or `dark` | Start in that theme |
| `?accent=grape` | Start with that accent color |
| `?code=dracula` | Start with those code colors |
| `?firstrun=1` | Start as if the Salesforce CLI isn't installed |
| `?activate=1` | Start as if this computer isn't activated (the key is `demo`; `?activate=expired` had a key that ended; `?activate=owner` is the owner's computer) |
| `?empty=1` | Start with no connections |
| `?marketing=none` | The Marketing Cloud Engagement pages before the first sign-in |
| `?links=off` | Public links switched off in the pretend orgs |
| `?cmds=1` | Start with *Show sf commands* on |
| `?group=org` | Start with Connections grouped by org (`type`, `org` or `none`) |
| `?rail=1` | Start with the sidebar hidden |
| `?checked=1` | Start with every connection's status already checked |
| `?sandboxes=stopped` | Add a sandbox copy that Salesforce stopped |
| `?templates=unlisted` | Salesforce won't list the org's sandbox templates, so New sandbox asks for a template ID |
| `?active=acme-full` | Start with that connection active, by alias or username |
| `?port=signin` or `?port=app` | Browser sign-ins find port 1717 taken, by an earlier sign-in (which can be stopped) or by another app |

Checks:

```sh
npm run typecheck
npm test
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

### Adding an sf action

1. Add a function to `src-tauri/src/commands.rs` that builds the argument list from checked values (the `check_*` helpers in `sf.rs`). Never pass text from the window straight into the arguments.
2. Register it in `src-tauri/src/lib.rs`.
3. Add a wrapper in `src/lib/backend.ts`, and a pretend version in `src/lib/mock.ts`.

## What it does

OreiOne shows every Salesforce org your computer is signed in to, and gives you a page for each everyday job. Most pages work on the **active connection** you pick in the strip of orgs on the left.

| Page | What you do there | Shortcut |
| --- | --- | --- |
| **Connections** | See, add and tidy up your orgs, and create scratch orgs | ⌘1 |
| **Org Info** | Check security health, limits, storage, licenses and installed packages, or compare two orgs | ⌘2 |
| **Org Audit** | Run every check on an org, mark the findings, compare two orgs and save a report | |
| **Understand the Business** | What a company follows, how its records live, who does what, and what to ask, read from its org | |
| **Users** | Find a user, edit their fields, reset their password, freeze them, log in as them, manage their permission sets and see why they can or can't use something, as a picture too | ⌘3 |
| **Permissions** | Who in the org can do something, what a profile, set or group gives, and roles side by side in Excel | |
| **Sandboxes** | Create, clone, refresh and delete sandboxes, and follow each copy | ⌘4 |
| **Connected Apps** | See the apps that can get into an org, who signed in with each and who may, revoke sign-ins, and approve profiles and permission sets | |
| **Query** | Run SOQL, then sort, search, copy, save or delete the results | ⌘5 |
| **Schema** | Browse objects, fields, relationships and record types, or draw a diagram of how objects connect | ⌘6 |
| **GraphQL** | Run read-only GraphQL queries | ⌘7 |
| **API Client** | Send requests to any of the org’s APIs, its own Apex REST classes too | |
| **Search** | Find words in many objects at once (SOSL) | |
| **Event Monitor** | Watch platform events and change events as they happen | |
| **Import & Export** | Load CSV or Excel files into an object, export records, and copy records between production and its sandboxes | ⌘8 |
| **Rename a Field** | Give a custom field a new API name and label, even when Apex uses it: every place that names it first (also as a picture), then step by step | |
| **Custom Metadata** | See, edit, load and compare custom metadata records and custom settings, and copy them between orgs | |
| **Backup** | Back up an org's records, and if you like its files and metadata, to a folder, now or every day or week, and put deleted or changed records back from a backup | ⌘9 |
| **Field Creator** | Make many fields at once from a table or a CSV file, with who can see them | |
| **Anonymous Apex** | Run Apex scripts in tabs and read their debug log | ⌘0 |
| **Apex Tests** | Run tests, follow them live and check code coverage | |
| **Terminal** | Use your own shell in tabs, with `sf` set to the active connection | |
| **Commands** | Every `sf` command you have, with its flags and examples, ready to copy or put in the terminal | `sf plugins --core` |
| **Debug Logs** | Read and clean up logs, and turn logging on for a user | |
| **Bug Recorder** | Record while someone reproduces a bug, and get one report with the errors, the records changed and what ran | |
| **Jobs** | Watch batch, queueable, future and scheduled jobs, see why they failed, and abort them | |
| **Code Analyzer** | Scan a project with PMD, ESLint, RetireJS and more | |
| **Flows** | See every flow with its versions, check them for problems, turn many off or on, delete old versions, see one as a picture, and copy them to another org | |
| **Where Used** | Pick a field, class or another component and see every flow, class, page layout and report that uses it, or what it depends on, as a list or a picture | |
| **Org Dictionary** | Every object's fields: how full each one is, what uses it, how much would break, what runs on the object, and your own notes | Save as a document, Excel, CSV or JSON |
| **Pipeline** | Give each org a branch in GitHub or GitLab, save its metadata there, follow the merge requests, check whether one would deploy, and see what isn't the same everywhere | |
| **Release** | Compare two orgs, tick what to move, release it with the steps that go before and after, and undo it | |
| **Org Drift** | See what was changed in each org outside Git, who changed it and when, and what Git has that the org doesn't | |
| **Time Machine** | See what changed in an org since a day and who changed it, and put components back as they were | |
| **Deploy & Retrieve** | Compare your project with the org, deploy or retrieve, send one change to several orgs in order, and follow every deployment | |
| **Packages** | Build, release and install package versions | |
| **Tasks** | Your own board, like Jira's, with sprints, epics and reports, and what git knows about each task | |
| **Drawings** | Draw diagrams with Excalidraw, on their own or for a task | |
| **All Clouds** | Every Salesforce cloud in one place: which ones the org uses, what needs a look, what's set up, and how it differs from another org | |
| **Tableau Next** | Look into a workspace’s dashboards, visualizations and models, find what’s broken, edit formulas, compare numbers, query Data Cloud, and deploy or back up all of it | |
| **Sales Cloud** | See what changed in the pipeline since a day, the deals and leads that need a look, the story of one deal, and how sales is set up | |
| **Service Cloud** | See the open cases and what waits, the cases that need a look, the story of one case, how service is set up, and compare it with another org | |
| **Loyalty Cloud** | See a program's processes and rules, which are active and who switched them on, and each rule as a picture. Follow a transaction from its request through the rules to its points, with what went wrong. Look up members as profiles, see promotions on a timeline, find balances that don't match the ledger, see what the setup still needs, and compare it with another org's. It only reads | |
| **Agentforce** | Your agents and old bots, what may go wrong with them, conversations, tests, another org side by side, and cost | |
| **Data Cloud** | See what every data stream receives as it arrives, the newest rows, and what Data Cloud makes of them. Follow one ID from MuleSoft to the loyalty ledger, find fields that aren’t mapped, see everything another org has or lacks, see the mappings as a picture, and send test events to a sandbox. See what the credits go on, what would save some and what a new thing will cost | |
| **Journeys** (Marketing Cloud Next) | See how journeys do, the ones with a problem first: who entered, where they stopped, and what became of each message. See one as a picture with how many went each way. Find out why one person didn't get the message | |
| **Channels** (Marketing Cloud Next) | Email, SMS, WhatsApp and push: what failed and why, what's set up wrong, who can't be reached | |
| **Marketing Content** (Marketing Cloud Next) | See the emails, SMS, forms and pictures as people get them, find what to fix, compare two orgs, copy between them as drafts, and replace a text in many at once | |
| **Consent** (Marketing Cloud Next) | See whether Marketing Cloud Next will send to one person, and why: their consent in Salesforce and in Data Cloud, with an answer for each subscription. Build an insight to segment on consent | |
| **Form Handlers** (Marketing Cloud Next) | See whether every form works: what in its flow can lose people or save wrong data, try each one with a real submission, get the HTML for the website, and copy its flow to another org | |
| **Public Links** (Marketing Cloud Next) | See which files anybody can open without signing in and what stands out, replace a file behind its address, and make or end a link | |
| **Marketing Code** (Marketing Cloud Next) | Write, check and try Handlebars, and search the code of an org's emails, templates, blocks and messages | |
| **Personalization** (Marketing Cloud Next) | See an org's personalization points, experiments and recommenders and what needs a look, ask a point what it answers, and compare two orgs | |
| **Contacts & Data** (Marketing Cloud Engagement) | See what happened to one contact, which journeys run and what failed in them, last night's automations, the SQL behind them, and the rows of a data extension. See who writes and reads it, check rows before Salesforce refuses them, change queries and data extensions with a backup, and see what changed | |
| **Journeys** (Marketing Cloud Engagement) | See how a business unit's journeys do, the ones with a problem first, and what became of each message | |
| **Journey Workshop** (Marketing Cloud Engagement) | Check a journey before people get it, correct it, publish it, move it to another business unit with everything it needs, make one change in many journeys, and compare them | |
| **Channels** (Marketing Cloud Engagement) | A business unit's email, SMS, WhatsApp and push: what failed and why, what's set up wrong, who can't be reached | |
| **Marketing Code** (Marketing Cloud Engagement) | Write, check and try AMPscript, SSJS and GTL, and search all the code of a business unit | |
| **Interaction Studio** (Marketing Cloud Engagement) | Check a sitemap or a web template of Marketing Cloud Personalization, and count what an account has from its exports | |
| **Pardot** (Account Engagement) | Take stock of a Pardot account: what exists, what's used, and an audit to save in English or French | |
| **Move to Marketing Cloud Next** (Marketing Migration) | Plan and carry out a move from Pardot or Marketing Cloud Engagement: decide what goes over, see whether Data Cloud is ready, bring the missing fields in, make the data graph and segments, turn forms into draft flows and emails into drafts, and see what's left before the switch | |
| **Move Consent** (Marketing Migration) | Bring consent from Pardot, a CSV or Salesforce to Marketing Cloud Next, opt-outs first | |
| **Translate Code** (Marketing Migration) | Turn AMPscript, GTL or Pardot's merge fields into Handlebars, and compare the same people on both sides | |
| **Move Personalization** (Marketing Migration) | Plan the move from Interaction Studio to Salesforce Personalization, and get a first sitemap for Data Cloud | |
| **VS Code Project** | Pick a feature's components, watch the package.xml grow, and open them as a project in VS Code | |

The page shortcuts follow the sidebar's order until you pick your own in Settings → Shortcuts.

### Connections

- **Every org in one list**, grouped into Production, Developer orgs, Sandboxes and Scratch orgs. Each shows whether it's connected, needs sign-in, expires soon, expired, can't be reached or hasn't been used in a while.
- **Group by org** to see each production org with its sandboxes and the scratch orgs it made as a Dev Hub. OreiOne matches them by My Domain, by username and by the production org's own list of sandboxes, and you can move a connection to another family in its details.
- **Just start typing** on the page to find a connection by its alias or username, with no need to click the search box first. Esc clears the search.
- **Add a connection** with the **+** button. You sign in on Salesforce's own page in your browser, so your password never touches OreiOne.
- **Open an org**, its Setup or a private window with one click. Rename, sign out of several orgs at once, and clear out expired scratch orgs.
- **Copy a login link** to open an org in another browser or profile: it's in the right-click menu, in the connection's details and in ⌘K. The link signs in as you and works once, so make a new one each time and share it with care. (Versions of the Salesforce CLI from before one-time links make one that works until its session ends.)
- **Share access** to an org from its right-click menu, its details or ⌘K: copy a login link, the access token (for Postman and scripts) or the SFDX auth URL (for CI), or save a JSON login file someone can use with `sf org login sfdx-url --sfdx-url-file`. Each one signs in as you, so treat it like your password. For a production org, everything but the login link asks first.
- **Tell orgs apart at a glance**: each org has its own picture, with an outline and a label for its environment (DEV, SIT, UAT, PREPROD or PROD), found from its name. In an org's details, pick another environment, upload a picture of your own, or press **Shuffle** for another pattern.
- **Put orgs in your own order**: drag them up or down on Connections, or press ⌥↑ and ⌥↓. When the list is grouped by org, dragging the org that heads a family moves the whole family. The other lists of orgs follow the same order, and **My order** brings it back after sorting by a column.
- **Choose the active connection** for OreiOne's pages with a click on its tile in the strip on the left, or click its name to search: your three most recent connections come first, so ↵ goes back to the last one, or type a few letters to find another. Hover a connection there and press ↗, or press ⌘↵, to open it in your browser without switching to it. Right-click one for the menu the active connection has, plus **Make active**. It's separate from the sf CLI's default org, which you can also set with a switch.
- **Open the active connection in your browser** with **Open org** at the top, or with ⇧⌘O from any page. Right-click its tile, or press **…** next to its name, to open Setup or a private window, copy a login link or the username, or see its details. Right-click any connection on the Connections page for the same menu.
- **A project folder for each connection.** Set it in the connection's details, and Deploy & Retrieve, Code Analyzer and Packages open that folder whenever the connection is active.
- **Export and import.** A plain list of your connections is safe to share, since your team signs in with their own accounts. To move to another computer, include the sign-ins, locked with a password you choose.

### Scratch orgs

- **Create scratch orgs** from any Dev Hub: pick the edition, how many days it lasts and any of the 330 features, or use your project's definition file.
- **Delete a scratch org** you're done with, not only its connection: right-click it on the Connections page, open its details, or tick several to delete them together. Salesforce deletes the org through its Dev Hub, so the Dev Hub has to be one of your connections, and OreiOne asks first.
- **Pools keep scratch orgs ready.** Describe a pool once and **Fill pool** makes the missing orgs, within your Dev Hub's limits. **Take one** hands you the org with the most days left.
- **Expiry reminders** 1, 3 or 7 days before a scratch org expires: a banner, a dot in the sidebar, and a notification when OreiOne is in the background.

Don't use scratch orgs much? Hide pools in Settings → General.

### Data

- **Schema** lists standard, custom and Tooling API objects. Fields show readable types like `Lookup(Account)` and `Text(255)`, plus picklist values, formulas and help text. **Query this object** writes the `SELECT` for you.
- **Schema diagrams** draw the objects you tick as cards, with every lookup and master-detail as a line. Drag cards around, zoom, add an object's parents or children in one click, and save the picture as PNG or SVG, or copy it as Mermaid for a README or wiki.
- **Query** has autocomplete for objects, fields, relationships, picklist values and dates (⌃Space opens it). Mistakes are underlined as you type, with one-click fixes (`Nmae` → `Name`). Press ⌘↵ to run.
- **Results** sort and search (⌘F). Copy them for Excel, as CSV or as JSON, or save them to Downloads as a workbook, CSV or JSON file. Recent queries are one click away.
- **Reading is the default.** Anything other than `SELECT` is refused. To delete records, tick them in the results and confirm; OreiOne lists any Salesforce refused, with the reason.
- **Tooling API** queries metadata such as Apex classes, flows and debug logs.
- **GraphQL** (UI API) shows records in the same table, with the full JSON one click away. Mutations are refused.
- **Import** a CSV file or a sheet of an Excel workbook to insert, update, upsert or delete records with the Bulk API. OreiOne matches columns to fields by name, finds related records by an external ID (`Account.ERP_Id__c`), and checks every row first: rows with a bad date, number, email or picklist value are left out and can be saved to fix. It then follows the job and lists the rows Salesforce refused, with the reason.
- **Export** an object's records, or what a query selects, as CSV, Excel or JSON. The file goes to Downloads.
- **Copy between orgs** takes records from a production org to one of its sandboxes, back the other way, or from one sandbox to another, and keeps their relationships:
  - **Pick an object** and, if you like, a condition or only the newest few, then tick the related records to bring: an account's contacts, its opportunities, their products, and so on.
  - **A check comes first, only reading.** It shows how many records are new, how many are there already, which ones differ and in which fields, and which lookups would stay blank.
  - **Records already there aren't added twice.** OreiOne finds them by their Id (a sandbox keeps the Ids it was copied with), by a unique field or an external ID that only one record has, or because an earlier copy made them. They're updated only if you tick **Update**.
  - **Lookups point at the right record.** Parents go in first and records that point to each other are joined up at the end. A parent you didn't pick comes along when the other org doesn't have it, or its lookup stays blank if you prefer.
  - **Users, queues and record types are never copied**: records use the ones the other org has. Email addresses going to a sandbox get `.invalid` after them unless you turn that off, so nothing there writes to a real person.
  - A copy takes up to 50,000 records, and files and attachments aren't copied yet. Production asks first. Each copy saves a log in Downloads: a CSV per object with every record's Id in both orgs and what happened.
- **Open any record** by clicking its Id: every field in a side panel, with lookups you can follow. **Edit** shows exactly what will change, and in which org, before it saves.

### API client

- **Send any request** to the active connection's org: GET, POST, PATCH, PUT, DELETE or HEAD, with parameters, headers and a body. OreiOne signs in for you, and requests only go to that org. `{{version}}` becomes the org's newest API version.
- **Start from a list** of common requests, or press **Find them** to list the org's own Apex REST classes.
- **Save requests**, go back to earlier ones, and copy one as cURL. The access token is never in it.
- Production asks before anything that could change data, and before calling Apex REST.

### Apex and tests

- **Anonymous Apex in tabs.** Keep several scripts open, pin the ones you use often, and pick up where you left off. Autocomplete knows the org's objects and fields and your variables.
- **Run just the lines you select.** With part of a script selected, **Run** becomes **Run selection**. Errors and the debug log still point at the lines in the editor.
- **After a run** you see compile errors, any exception with its line, and the log. **Debug only** shows just your `System.debug` lines.
- **Apex tests** run class by class, with failures and stack traces as they come in. Results show the pass rate, the slowest tests and coverage. Rerun the failures with one click.
- **Code coverage** for the whole org, against the 75% production deploys need. See the classes below it, and the covered and missed lines of each.

Production orgs ask before the first Apex run and before saving a record edit.

### Terminal

- **Your own shell, inside the app**: the one your Mac uses, with your settings, colors, `sf` and `git`. Open as many tabs as you need, up to 12; they keep running while you use other pages. **⌃`** takes you there and back.
- A tab opens in the active connection's project folder, or your home folder, and `sf` commands use that connection. It's the one named on the tab, also when you switch connection later.
- Production is never made the default org, and no tab opens while the active connection is a locked production org.
- **The production lock can't stop what you type.** As in any terminal, a command with `--target-org` reaches every org you're signed in to.

### Commands

Every `sf` command on this computer, read from the installed CLI: its own, those of the plugins you added, and those it downloads the first time you run them.

- Search by name, by what a command does, or by a flag, like `--test-level`.
- Each command shows what it does, its flags (what each accepts, its default, what it needs or can't be with) and its examples.
- Build the command with the + beside a flag, or start from an example. **Copy** it, or **Put in Terminal**: that opens a new terminal with it typed in. Nothing runs until you press Return.
- The active connection is filled in as the target org, except when it's production.

It asks `sf plugins --core`, as `sf commands` fails for every command when one plugin has a faulty help text.

### Search, events, fields and flows

- **Search** looks for your words in the objects you pick, or runs the SOSL you type. Click a record to open it.
- **Event Monitor** listens to the channels you pick. Start with new events only, everything Salesforce still has (up to 3 days), or after a replay ID. Older events count toward the org's daily deliveries, so it warns first. It keeps the newest 2,000 until you switch connection or close the app.
- **Field Creator** takes rows you type, paste from a spreadsheet or read from a CSV file. It checks each row first, makes the fields, then gives the permission sets and profiles you ticked access to them.
- **Flows** reads flows from the org, so nothing has to be retrieved. **Check** finds queries and saves in loops, missing fault paths, record IDs written in the flow, elements nothing leads to and old API versions. Before it deletes old versions, it saves a copy of them unless you turn that off. A version with paused runs can't be deleted.
- **Query** has tabs, up to 12, and each runs on its own.
- **⌘K** also finds Setup pages and the active org's flows, profiles and permission sets.
- **Import** can use an assignment rule for leads and cases, and save records despite a duplicate alert. Those rows go 200 at a time, up to 50,000 a load.
- **Users → Details** changes a person's language and Lightning debug mode.

#### Copying flows to another org

**Copy to another org…** in Flows and Form Handlers brings flows over and changes what only exists in the org they were built in: record types, queues, campaigns, people, senders, subscriptions, content, segments, the form that starts them and the org's own links. Each gets a line with what it becomes there and how it was found; you pick when several fit or none does. Flows they call go along when they aren't there yet. **Check only** asks Salesforce, whose check doesn't look at IDs. Flows always arrive as drafts, what's on there stays on, and the first org isn't changed.

### Debug logs

- **Find the log you need** by user, type of work, status and time, or search them all.
- **Insights** show what matters first: the exception that stopped the run, queries in a loop, limits used and the slowest code.
- **Turn logging on** for a user, the Automated Process user or the Platform Integration user, from 30 minutes to 24 hours. Trace one Apex class or trigger, and stop any trace with one click.
- **Clean up** the logs you picked or all of them, and see how much of the org's 1,000 MB of log storage is used.

### Bug Recorder

Pick who reproduces the bug and press **Record**. OreiOne turns on debug logs for them for an hour at most, and shows what runs as it happens. Press **Stop**, and it turns logging off again and makes the report: errors with their code lines, flow errors, validation rules, failed jobs, the records that person changed, and everything that ran. If logging was already on for them, it uses that and leaves it on.

- Write the steps, what should happen and what happened, and add or paste screenshots. **Make a bug task** puts the report on your board, and **Share** saves it as a document, copies it as text, or saves the full logs.
- **Look again** reads background work that finished after you stopped.
- It looks for changed records in the objects the logs name and, when you record yourself, the ones you opened. A plain save by someone else, with no automation, can be missed. Old and new values need field history tracking.
- It sees what happens in Salesforce, not errors that stay in the browser, nor work that runs as another user, like Automated Process.
- A recording goes on if you close the app. The words, screenshots and report are kept only while the app is open, so save the report or make the task.

### All Clouds

Which clouds does this org use, which are set up but idle, and which are licensed and untouched? Open one for its numbers, its problems (worst first, with the records and what to do), its setup, the story of one record, and a comparison with another org by name.

It covers Experience, Field Service, Commerce, Revenue and CPQ, OmniStudio, CRM Analytics and the industry clouds, 222 checks in all. A check that can't run says so and never counts as fine. Clouds with their own page open it.

### Sales Cloud

Works in any org with opportunities, and only reads. It asks the org which fields your user can read and leaves out checks that need the others.

- **Pipeline:** the open amount on a past day, what moved it (new deals, amounts up or down, close dates moved in or out, won, lost) and the amount today. Click a row to see its deals. Pick deals closing this quarter or the next to see what slipped out of it. Quarters come from the org's fiscal year.
- **Deals:** open deals with a passed close date, an owner who left, no activity, no contact, no next step or no amount, and those stuck in a stage or pushed often.
- **A deal's story:** click a deal to see how long it stayed in each stage and what happened to it, from its history, tasks and meetings.
- **Leads:** open leads nobody worked, waiting in a queue, owned by someone who left, that look like duplicates, or have no email or phone.
- **Setup:** stages, sales processes, lead statuses and assignment, duplicate rules, price books, products without a price, and forecasts.

It reads up to 10,000 deals and 10,000 history rows. When the history has more, it asks for a shorter time instead of showing wrong totals. Other currencies are turned into the org's own at today's rates. Deleted deals aren't counted.

### Service Cloud

Works in any org with cases, and only reads. Parts that aren't switched on say so.

- **Now:** open cases by age, queue and team, new and closed per day, targets, Omni-Channel, chats and calls. Click a number to see its list.
- **Needs a look:** late, quiet, reopened or unanswered cases, and those whose owner left or whose queue is empty.
- **One case:** everything that happened, in order, and why it's late.
- **Setup check** and **Compare:** queues, rules, milestones, hours, Omni-Channel, email and messaging.

### Agentforce

See each agent's topics, actions and what's behind them. Check it for broken actions, rights that are missing or too wide, and unclear topics. Read conversations when session tracing is on, run and compare tests, and open what an agent needs in Release.

It only reads, unless you run a test: that uses credits, and its actions really run.

### Jobs

- **Apex jobs** lists the batch, queueable and future jobs that are running, queued or waiting in the flex queue, then the ones that finished in the last 7 days. A batch job shows how many of its batches are done and how many had errors.
- **Scheduled jobs** lists scheduled Apex, reports, dashboard refreshes, scheduled flows and data exports, with the schedule in plain words ("Weekdays at 6:00 AM", plus the time zone when it isn't yours), when each runs next and who scheduled it.
- **See why a job failed**: Salesforce's error for the job, the class behind it one click away, and a shortcut to its debug logs.
- **Abort jobs** that are waiting or running, or unschedule scheduled jobs, one or many at a time. A job that finished in the meantime is left as it was, and if Salesforce refuses one, OreiOne says which and why. Production orgs ask first.
- **Auto refresh** checks again every 15 seconds while jobs run or wait. The page also shows how much of the org's daily async Apex allowance is used.

### Tasks

- **Your own board**, kept in `tasks.json` in OreiOne's settings folder. It isn't connected to Jira, and nobody else sees it.
- **Stories, tasks, bugs, subtasks and epics**, with a priority, story points, labels, an assignee, a due date, the org it's for, links like *Is blocked by*, comments and a history of changes. The assignee is only a name: nobody is told.
- **Board** shows the running sprint, or everything when there's none. Drag cards between the columns, or up and down to set their order. **Backlog** plans sprints the same way.
- **Epics** shows how far each one is, **List** sorts everything, and **Reports** has each sprint's burndown and velocity. The burndown counts what's in the sprint now, as if it was there from the start.
- **Board settings** (under **…**) change the key (T-12), the columns and their limits. Work starts in the first column, and the last one means done.
- **Import from Jira** adds the issues of a CSV file and keeps their keys. Importing again adds only new ones. Sprints, comments, history and links stay in Jira.
- **Follow the work in git**, once a repository is connected in Pipeline: each task shows its branches, commits and merge requests, and which orgs' branches have all or some of it. OreiOne finds them by the task's key in branch names and commit messages, or by a branch you link. **Branches** lists those without a task.
- **Conflicts** warns when branches of different tasks change the same component, and whether git can merge them by itself. The task's card and window show it too. It compares work from the last 90 days that no org's branch has yet, and counts branches of one task, or with the same name for different orgs, as one.
- A cherry-picked commit counts when it has the same author and subject. A merge request shows only as merged or not merged: its approvals and checks are on the Pipeline page. OreiOne writes to the repository only when you press **Make it in GitLab** (or GitHub) for a new branch.
- Find a task by its key, title, notes, labels or assignee on the page, or from anywhere with ⌘K.

### Drawings

- **Excalidraw inside OreiOne**, with its shapes, library and Mermaid import. It works without the internet, and nothing you draw is sent anywhere.
- Drawings save themselves while you draw, as ordinary `.excalidraw` files in the `drawings` folder of OreiOne's settings folder. Drawing together live isn't included.
- Give a drawing a task, or press **New drawing** in a task's window, and it shows in both places.
- **Export** saves a PNG, an SVG or an `.excalidraw` file in Downloads. **Open a file…** brings in an `.excalidraw` file, or a PNG or SVG with a drawing inside.
- Chinese, Japanese and Korean text uses your Mac's own font instead of Excalidraw's hand-drawn one.

### Production lock

- **Production orgs start locked.** Touch ID, a PIN you set or your Mac's password opens them all at once.
- They lock again after 15 minutes without using OreiOne, when you quit, or when you click the lock beside the org in the sidebar. A release or backup that already started isn't stopped halfway.
- While they're locked, OreiOne still shows them in Connections, checks whether their sign-in works and what kind of org they are, and runs the backups you scheduled. Nothing else reaches them.
- Set the PIN, or turn the lock off, in Settings → General. Your Mac asks who you are first.

### Where Used

- **Find a custom field, class, object, Lightning component, Visualforce page or label** by a part of its name, or open a field from Schema, and see every flow, class, page layout, report and other component that uses it. It only reads.
- The answers are Salesforce's own dependency list. It leaves out standard fields, names written as text in code, and anything outside the org, like Tableau Next and integrations. So an empty list isn't proof that nothing uses it.
- Reports come from a bulk query and show some seconds after the rest.

### Org Dictionary

Pick an object to see its fields, the flows, triggers and validation rules that run on it, and what uses each field. **Count filled** counts how many records have a value, over all records, the last year or the last 90 days; use the shorter ones when a large object takes too long. **Check all** does this for every object in the list, and the **Clean-up list** gathers the fields nothing known depends on.

- Impact is a guide, not proof. Salesforce doesn't list what uses a standard field, names written as text in code, or what integrations read.
- Long text can't be counted, and a checkbox always has a value.
- Notes and decisions stay on this Mac. A company's production org and sandboxes share them, matched by their My Domain name.
- The page only reads. It never deletes a field.

### Pipeline

- **Connect a repository** by its HTTPS or SSH address, then pick a branch for each org, from development to production. OreiOne uses the git sign-in your computer already has, and refuses addresses with a password or token in them.
- **Save** compares an org with its branch, line by line. You pick what goes into the commit, and whether it goes to the org's branch or to a new one for review. What changed later in the branch than in the org starts unticked, so saving doesn't undo merged work.
- **See what differs** between the branches, component by component, and how many commits wait to move on.
- **Merge** opens the pull or merge request in your browser. **Requests** shows its approvals, checks and conflicts. Merging and approving there count only for the commit and branch you looked at: if either changed, OreiOne stops and shows the new version.
- **Deploy** compares a branch with its org and works like Release: the same review, check, production question and undo. The undo is in Release → History.
- Your own project folders are never touched, and nothing is force-pushed. If someone pushed since you compared, the save stops.

### Requests and alignment

- **Requests** lists open and recently merged requests by component, not by file. **Would it deploy?** lets Salesforce try one without keeping anything, and can write the result as a comment. You see the comment first.
- **Alignment** puts every branch and org in one table: the same, older, missing, or changed by hand.
- **Next release…** writes the notes, for the team or for the business.
- It uses GitHub's `gh` or GitLab's `glab`, with the sign-in you have there.

### Release

- **Compare two orgs** and see what's new, changed, the same or only in the target, with the difference line by line. Pick from nine areas, such as Apex, flows, fields or reports. Comparing only reads.
- **Flows as a picture:** both versions side by side, with new, changed and removed steps in color, and what changed in each. **Show the lines** goes back to the XML. Pipeline, Org Drift, Time Machine and History show flows the same way.
- **Tick what to move** by hand, from a `package.xml`, from the last release or from a list you saved. Filter by type, by who changed it and by when. You can also tick what only the target has, to delete it.
- **Review** warns about missing dependencies, things still in use, changes that are newer in the target, and fields that get shorter, change type or become required. It also suggests the Apex tests to run.
- **IDs written in files.** A flow or a class can name a record by its ID, like an email template or a queue. The other org has no record with that ID, so it deploys fine and then fails. Review lists them and looks each one up in the target.
- **Check** tries the release without changing anything. If the check ran tests and passed, releasing the same picks can skip them.
- **Release** first reads the picked components from the target again. It stops if someone changed one since you compared, and saves a copy for undo. Production asks you to confirm.
- **Steps** are what has to happen before or after a release: run Apex, load a CSV or Excel file (it updates or adds records by a key field), schedule a job, publish an Experience Cloud site, or a reminder for something you do by hand. Each is offered until it's done in that org, or with every release if you choose so. You can untick one in the release dialog. A step before that fails stops the release. A step after that fails stops the ones behind it, and you can try it again. Pipeline deploys offer them too. Your steps are kept on this Mac only.
- **Undo** puts back what changed or was deleted, and deletes what the release added. It shows you what it will do first, and an undo can be undone.
- **What undo can't do:** it doesn't take back what steps did, new flows and record types stay in the org, files that hold many entries (such as custom labels) go back only in part, and a deleted field comes back without its data.
- **Left out:** profiles and translations, because Salesforce only sends part of them, and components from installed packages.

### Org Drift

- **Every org against its branch**, from the ones you set on the Pipeline page. **Not in Git** is what someone made or changed in the org and never saved. **Not in the org** is what the branch has and the org doesn't, or has older. Each line says who changed it and when.
- **New** marks what wasn't there at your last check of that org.
- **Click a component** to see its lines. **Save to Git** and **Deploy from Git** open the Pipeline page's own steps, with their review and questions.
- **It only reads, and only when you press Check.** *Check all* skips a locked production org.
- **What it can't see:** something deleted in the org shows as *only in Git*, because Salesforce doesn't say it was deleted. For a file that both sides changed, the side that changed last decides the list it's in.

### Time Machine

- **Pick a day** to see the components and settings that changed since, by day, with who changed them. Salesforce only tells the last change of each component, and keeps Setup's history for 180 days.
- **Put a component back**: tick it, and OreiOne compares it with an earlier version, from the org's branch on the Pipeline page as it was that day, or from a backup with metadata. Then it's a release like any other: look at the difference, check it, release it and undo it. Production asks first. Salesforce keeps no earlier versions itself, so without a branch or a backup there's nothing to put back.
- Profiles show, but can't be put back, because Salesforce only sends part of one.

### Deploy and retrieve

- **Errors in plain words.** Under each error Salesforce gives, OreiOne says why it happened and what to do, when it's one it knows. On the Release and Pipeline pages it can also add the missing components and check again.

- **Pick what to move** from your project or straight from the org, type by type, or open a `package.xml` from the project. Copy or save what you picked as a `package.xml`.
- **Compare before anything changes.** OreiOne fetches the org's copy of what you picked and lists every file that is new, changed or only on one side, with a line-by-line diff. A file only the org has stays there, except inside a Lightning component or static resource you deploy: those are replaced whole. Nothing changes in the org or in your project.
- **Deploy or validate** with the tests you need: none, the ones you name, the relevant tests Salesforce picks (beta), local tests or all tests. Follow components and tests as they run, each in a ring with its count and errors, then see errors at their file and line, test failures and coverage warnings.
- **Several orgs** sends the components you picked to more than one org. Choose the orgs and their order. OreiOne compares each one first and shows how many lines the project doesn't have and the deploy would wipe. The first org goes alone; if it works, the other sandboxes follow together. Production waits for you, with its own tests and question. If the first fails or you stop it, nothing else starts.
- **Retrieve** writes the org's versions into your project and lists what was created and what changed.
- **Edit an Apex class or trigger** from the project list, with completion for your org's objects and fields. Save writes the file; Save and deploy sends that file alone, with the same test choices. If the file changed on disk since you opened it, OreiOne asks before writing over it.
- **A file sf can't read** (say, a field translation outside its object's folder) stops every deploy and retrieve in a project. OreiOne names it, says what's wrong, and can add it to the project's `.forceignore`.
- **Deployment status** lists the org's recent deployments, from OreiOne, the CLI, change sets or any other tool, with who started each one, how long it took and what failed. The one running comes first, then the ones waiting their turn (Salesforce runs one at a time in an org), then the finished ones. It updates every 5 seconds while one runs or waits, and checks every 15 seconds otherwise, so a deploy started from your IDE shows up by itself. It lists the newest 200, and says so when the org has more. Cancel one that's running, or quick deploy a validation that passed with tests in the last 10 days.

Production orgs ask before a deploy or quick deploy. Validating doesn't change anything, so it doesn't ask.

### Code Analyzer

- **Scan a project folder** with Salesforce Code Analyzer. Pick the engines: PMD, Copy/Paste Detector, ESLint, RetireJS, Regex, Flow Scanner, Graph Engine, ApexGuru and UI Bundle.
- **Tune it** with each engine's options, recommended or all rules, categories, severities, and folders to ignore. Your project's `code-analyzer.yml` is used if it has one.
- **Results** group by file, rule, severity or engine, with the code around each problem, fixes to copy and a link to the rule's docs.
- **Reports** save to Downloads as HTML, SARIF, CSV, JSON or XML.

OreiOne installs the Code Analyzer plugin on first use, and tells you when an engine needs Java or Python.

### Packages

- **See your Dev Hub's packages**, unlocked and managed, with every version's status and code coverage. Where there's no coverage number, hover to see why.
- **New version** builds one from your project. **Versions being built**, from OreiOne, the command line or CI, lead the list with the step Salesforce is on and how long recent builds took. OreiOne tells you when they're done.
- **Release** promotes a beta that's ready, or says why it isn't.
- **Install** any version, or any package by its 04t ID, in the active connection. Copy install links for production and sandboxes.
- **New package** creates one for a folder of your project and adds it to `sfdx-project.json`.

Packages are mostly for ISVs and teams that ship packages, so you can hide the page in Settings → General.

### Sandboxes

- **See a production org's sandboxes** with their type, when each was last copied and the connection that signs in to it, the same list as Setup. The page follows the active connection, or its production org when a sandbox is active, and says so when that production org isn't connected.
- **New sandbox** creates a Developer, Developer Pro, Partial Copy or Full sandbox, or clones one of your sandboxes. Pick a sandbox template from the org's list for a Partial Copy or Full sandbox, and add a description, an Apex class to run after each copy, field history and Chatter where Salesforce allows them.
- **Follow each copy** while Salesforce makes it, with its progress and how long it has taken so far, even from other pages. When a new sandbox is ready, OreiOne signs in to it and adds it to Connections, and tells you, with a system notification if you're in another app.
- **Refresh** from production or another sandbox, and choose whether the new copy goes live as soon as it's ready or waits for you to **Activate** it. OreiOne warns when the type's refresh interval hasn't passed yet.
- **Delete** a sandbox, and the connection that signed in to it. Refresh and delete ask you to type the sandbox's name first.

You need a production org with sandbox licenses, and the Manage Sandboxes permission.

### Users

- **Find anyone** by name, username or email, and show active, frozen, inactive or all users. Each tab shows how many users the org has of that kind. Each user has their profile, role, license and last login, with a badge when they're frozen, locked out, a partner or a system user.
- **Edit** opens every field of the user in the same panel Query uses for a record, ready to change: name, email, username, profile, role, manager, time zone, locale, active and the rest. You see each change before it's saved.
- **Permission sets and groups:** see what someone has, assign several at once or remove one. If Salesforce refuses one, for example because their license doesn't allow it, OreiOne says which and why and still assigns the rest. It shows when one ends, and marks what ends within 14 days.
- **Reset password** sends Salesforce's reset email, as Setup does, and shows a temporary password once in case the email doesn't arrive. **Unlock** lets in someone locked out after too many wrong passwords.
- **Freeze** stops someone logging in without deactivating them. **Unfreeze** lets them back in.
- **Log in as** opens the org in your browser as that user, in a private window if you like. The org has to let admins log in as any user.
- **Access** answers “why can't they see that?”. Pick an object, field, record, tab, app, Apex class, Visualforce page, flow or custom permission. You get the answer in a sentence, what gives each right (what a group mutes doesn't count), the exact grant that's missing, and the sets that give it with the least else. For objects, fields and records the answer is Salesforce's own. For the rest it's worked out from their profile, sets and groups. It changes nothing.
- **Logins** lists their last 20 login attempts, with the result, app, browser and IP address.

Every change asks first. On production, OreiOne checks with the org itself and says so before anything changes, as it does for Apex.

### Connected Apps

- **Each app** with who can use it, its sign-ins and when it was last used. **To look at** marks sign-ins nobody used for 90 days, those of people who are switched off, apps open to anybody, and apps nobody is approved for.
- **Revoke** the sign-ins you tick, or every unused one at once. It can't be undone. Your own are left out unless you ask, as OreiOne may be using one. Afterwards the org is read again, to see that they're gone.
- **Approve** profiles and permission sets for an app, or take it away from them.
- **In Setup:** an app's policies and blocking it. Salesforce's API can't change those here, so the page opens Setup for you.
- Salesforce shows other people's sign-ins only if you may customize the application, and up to 2,500 of them. An external client app shows by its sign-ins only.

### Permissions

- **Who can:** ask who can delete an object, see a field, open an app or has a system permission. You see how many people, what gives it to them and who they are.
- **What it gives:** open a profile, permission set or group to see everything it gives and who has it. Groups count with muting applied.
- **Side by side:** tick up to 12 roles, show only where they differ, and save the table for the business as Excel.

Access that has expired or needs a session activation shows apart. It's about permissions, not about which records people can open. Nothing is changed.

### Rename a Field

Salesforce refuses a new API name while Apex uses the field. OreiOne gets around that with a temporary field: it copies the values, points the code at the temporary field, renames the real one in place, points the code back and deletes the temporary one. The field keeps its ID, its history and its data.

You see every file and line that names the field first, and which ones you have to check yourself. You can stop between steps and come back, or go back until the rename itself. Rename it in every org, and change the files in your project before you deploy them again, or the old field comes back empty.

### Custom Metadata

Every custom metadata type and custom setting, with its records in a grid.

- **Change** in place, paste rows from Excel or load a file. Nothing is sent before you've seen every change as old → new.
- **Saving** reads the records again first. If somebody changed one in the meantime, nothing is sent. **Undo** puts the last save back until you switch org.
- **Not saved yet?** Your changes wait for you when you switch org, until you close OreiOne.
- **Compare** shows the same records in your other orgs, only where they differ, and copies the ones you tick across.
- **Where it's used** finds the Apex, flows and formulas that read a type.

Custom metadata is saved with a deployment, custom settings directly. Values that look like keys or passwords stay hidden until you ask.

### Backup

- **Back up every record** of the active connection to a folder you choose. Each backup gets a folder of its own, with a CSV file for each object, exported with the Bulk API. OreiOne counts each object's records first, backs up everything that has some, and lets you leave out any object. Objects added to the org later are picked up by themselves.
- **Files are opt-in.** Turn them on to download attachments, documents and the latest version of every Salesforce File, with a list that says which record each belongs to. They're off unless you ask, since they can take hours and a lot of disk space.
- **Metadata too, if you like:** objects, fields, flows, Apex, layouts, profiles and the rest, retrieved with the Metadata API in a format you can deploy back.
- **Every day or every week** at a time you pick, while OreiOne is open (even in the background). A backup missed while it was closed runs when it opens, and a system notification says how it went.
- **Copy only what changed.** After a full backup, the next ones copy just the records created, changed or deleted since, which takes minutes instead of hours. A full backup is made again once a week.
- **Keep the newest 3, 7, 14, 30 or 90** backups, or all of them. Older ones are deleted after a backup finishes, but the newest full backup and everything after it always stay.
- **Zip each backup** into one `.zip` file if you like. Records shrink a lot zipped. History, comparing, copying only what changed and keeping the newest few all work the same with zipped backups.
- **History** lists the backups in the folder with their size, records and how long they took. Open one to see what it copied object by object, or how many records each object gained or lost since the full backup before it.
- **Follow a backup** from any page, and stop it when you like: what it copied so far stays. Objects Salesforce refuses, and files that wouldn't download, are listed with the reason.
- **Restore** from any backup in History. Pick the org (the one backed up, or a sandbox copied from it) and the objects, and OreiOne compares the backup with the org first, only reading: how many records were deleted since, how many are still in the Recycle Bin, and how many changed, field by field. Then tick what to do per object:
  - **Put back** deleted records: ones still in the Recycle Bin are undeleted with their Ids; the rest are inserted again, parents first, with lookups pointed at the new records and their attachments and files attached again. They keep their Created By and Created Date when your user may set audit fields (Setup › User Interface › “Set Audit Fields upon Record Creation”, plus that permission); otherwise they show you and the restore's date.
  - **Roll back** changed records to the backup's values, in every field that differs or only the fields you pick.

  A backup of changes is restored together with the full backup before it. Production asks first. Each restore writes a log next to the backup: a CSV per object with every record's old Id, new Id and what happened.

Backups only read from the org; only a restore you confirm writes to it. Each backup has a `backup.json` describing what it holds, so it explains itself later.

### Tableau Next

- **Explore** shows everything in a workspace: fields with their formulas in plain text, Data Cloud tables, relationships, parameters, and what uses what. Search looks inside formulas too. From here you can get a measure's value, edit a model's calculated field, duplicate an asset, add a workspace, save an asset as JSON, or open it in Salesforce.
- **Check** goes through the whole workspace for broken formulas, fields that don't exist, broken widgets, assets and calculated fields nobody uses, and fields with the same name but another formula in another model. It can save every field and formula to Excel or CSV.
- **Numbers** runs all of a model's measures, with your own values for its parameters, and sets a second org next to the first with the difference. These are totals over all the model's rows, without a dashboard's filters.
- **SQL** queries Data Cloud, and starts a query from any table the workspace uses. It only reads.
- **Backups** saves a whole workspace to Downloads as JSON. The version an edit, an update or a restore replaces is saved too, and each can be put back in the org it came from, after showing what that changes.
- **Reading a workspace takes about a second per asset**, once; then all tabs share it. Changes are live in Salesforce as soon as they're saved. Production asks first.

**Deploy** is the first tab. It copies dashboards, visualizations and semantic models between any two of your orgs:

- **Compare** a whole workspace, or only what you tick. It only reads, and shows each asset as new, changed, up to date, or not deployable because the other org lacks Data Cloud fields, listed by name. The button between the two orgs swaps them.
- **See every change** before it goes: pick a changed asset for each value before and after, with formulas line by line.
- **The map** draws which dashboard needs which visualization and model, and follows a deployment while it runs.
- **Two Salesforce releases** can be compared too: each org's release shows on the route, both are read at the newest version they share, and what needs the newer release is marked as not deployable. Settings of an asset that OreiOne doesn't deploy are listed on it.
- **Edited later in the other org?** Each asset shows when it was last edited in both orgs and by whom, with a warning before a later version is replaced.
- **What's needed comes along** by itself when the other org doesn't have it, in the right order. If something needed is there in another version, OreiOne says so and offers to update it too.
- **Updates replace the other org's version**, including fields and widgets only it has. That version is saved first, in *mdivo-sf Tableau Next backups* in Downloads. You can also back up the whole workspace first, or stop at the first problem.
- **After deploying**, it compares again to check the result, can try what failed again, compare the numbers in both orgs, and save a report. If Salesforce refuses an asset, only what needs it is skipped. Production asks first.
- **History** keeps the last 30 deployments on this Mac. **Undo** puts back the versions that were replaced. What a deployment created stays: OreiOne doesn't delete assets.
- **Not deployed:** the data itself, sharing, permissions, a dashboard's saved views, and the Lightning components a dashboard uses, which have to be there first.

Both orgs need Tableau Next, on an API version that can read the assets (68.0 for recent ones).

### Marketing Cloud Next

Marketing on your Salesforce org itself. These pages work on the active connection.

#### Journeys

Shows what needs a look first: a journey that runs but sends nothing, fails for many, or missed its schedule. Open one to see how far people came, step by step. Compare several, or save one page for a meeting.

**Look for one person**, in the list or in a journey: type an email address, a phone number or a record ID. One sentence says why the message didn't come, with what led to it and what to do. When the data can't tell, it says what's ruled out.

Message results, the look for one person and the numbers of journeys that are always on, like those a form starts, come from Data Cloud and use your org's credits. Until it has all their runs, you see Salesforce's totals, with the day they count from.

#### Channels

Pick a channel. Failures are grouped by reason, with what to do about each. **Set up right?** looks at senders, domains and apps, and **Templates** shows a message on a phone with its empty values in red. **Explain a code** works without an org.

It only reads. Phone numbers and addresses are masked until you show them.

#### Marketing Content

Shows the workspaces you're a member of: what each email looks like, on a phone or a desktop, and what to fix in it. Links aren't opened.

Copies and replacements are always drafts; publishing is its own button. A copy brings its pictures and content blocks, and swaps keys and addresses; the plan lists what it can't swap. Forms have to be made by hand.

#### Consent

Type an email address, a phone number or a record ID. You see who it is, their consent in Salesforce and in Data Cloud, and for each subscription: will be sent, won't be sent, or can't be told from here, with what to do about it. A send checks a cache that nothing outside Salesforce can read, so an answer that rests on finding nothing says “not certain”. **What happened** lists every change Data Cloud kept for that address: when, from what to what, and what made it. It only reads. The Data Cloud queries use the org's credits, and nothing you type is kept.

A segment can't filter on consent by itself. **For segments** writes the calculated insight that can: it checks your data first, shows what the insight would hold, and creates it when you say so.

#### Form Handlers

Reads the flow behind each form and lists what can go wrong, the worst first. **Try it** sends real submissions, one or one for each identifier, and shows what became of them. **Take the test away** deletes the leads, contacts and campaign members they made, never someone who was there before. Consent, sent emails, accounts and tasks stay.

#### Public Links

Lists the public links to files you have access to; Salesforce hides the others. Replacing a file adds a version: the page's address stays, while the file's own address changes and the old one stops working. **Look in emails** finds the emails and pages that have an address, and **Dead in an email** the ones whose address opens nothing any more. It never deletes a file.

For a public link to a file in a library, your role there needs “Deliver Content”, even if you manage the library.

#### Marketing Code

Paste an email or a message and see what a person gets, without sending anything.

- **Write:** an editor that knows Handlebars. Beside it: the result for a person, as seen or with where each piece comes from, several people at once with the worst first, what's wrong, and help on every helper. Code of Marketing Cloud Engagement is recognized, and opens there in one click.
- **Library:** find a text or a secret in the org's emails, templates, blocks and messages, check everything at once, and save a version to compare with later. It changes nothing. Marketing Content opens any of them in the editor.

#### Personalization

Reads Salesforce Personalization in the org. **Try it** asks for a real decision and uses credits.

### Marketing Cloud Engagement

These pages need no Salesforce org. They have their own sign-in: an installed package with Read on Journeys, Automations, Data Extensions and Email. Add one for each business unit. **Show me how to create it** goes through every step in Marketing Cloud, with the boxes to tick for what you want to do, a message to send to the admin, and what to do when it doesn't work.

#### Contacts & Data

- **Contact:** type a contact key and see each journey step they went through, newest first, with the whole error where one failed.
- **Journeys:** which ones run, their steps in order, what they write to Salesforce, and what failed in the last hour, day, week or month. A draft whose older version still runs says so.
- **Automations:** did last night's run work, when they run, their steps, and the SQL and target of each query.
- **Data extensions:** find one by name, see its fields and rows, look a row up, and save them.
- **Impact:** who writes a data extension, in the order they run, who reads it, and which writers undo each other.
- **Check rows** of a data extension, a CSV or pasted ones against the Salesforce object a journey step writes to, before Salesforce refuses them, with the causes grouped.
- **Change safely:** queries, scripts, automations and data extensions. OreiOne saves what was there, changes it, and reads it again. Before clearing a data extension it saves every row, reads them all a second time and compares. Running an automation once lists what each step does, and stops if that changed. How long rows are kept can only be changed where each row is deleted on its own day. Needs Write on Automations and Data Extensions, and Execute on Automations.
- **What changed:** take a picture of the setup, by hand or every day, and compare two dates or two business units.

It only reads, unless you allow changes for that account. Marketing Cloud keeps 30 days of journey history.

#### Journeys

Works as in Marketing Cloud Next, for the journeys of a business unit. It needs Read under Journeys and Email.

#### Journey Workshop

Open a Package Manager file or a journey's JSON, or pick a journey from a business unit. OreiOne says what's wrong, what it does to people and what it can correct. A file gets a corrected copy next to it.

In an account every change asks first, saves a backup and makes a draft; publishing is a separate click. You allow changes for each account yourself, and can take that back. Reading messages needs Read under Documents and Images; the guide lists what to tick for saving and publishing.

**Move** finds everything a journey needs, compares it with another business unit, shows every change first, and makes what's missing. The journey arrives as a draft, and data extensions arrive empty. What a move made can be taken back until you leave it, except what something else uses by then.

- A package file gets the list of what to choose in Package Manager, and a script that sets it.
- A campaign of Marketing Cloud Next gets the list of what the other org lacks.

#### Channels

Works as in Marketing Cloud Next, for the messages a business unit sends. It needs Read under Email, SMS, Push, OTT, and Documents and Images. **Explain a code** works without signing in.

#### Marketing Code

Works as in Marketing Cloud Next, with AMPscript, SSJS, GTL and CloudPages. Functions that write or call something never run: it says what they would do. SSJS isn't run at all.

**Library** finds a text, a data extension or a secret in all emails, blocks, messages, CloudPages, scripts and queries of a business unit. It changes nothing.

#### Interaction Studio

Works from pasted text and files, without a connection: nothing is run or sent. It checks a sitemap and a web template line by line, and reads what an account has from its exports.

### Account Engagement (Pardot)

Reads an account through its API, or from its CSV exports when you have no access. The API needs a connection with the `pardot_api` scope: the page signs in with the consumer key of your own connected app.

It only reads. Prospects are counted, never shown or kept. Pardot's API doesn't give completion actions, rules or program steps; the page says where to look.

### Marketing Migration

What you do once, on the way to Marketing Cloud Next.

#### Move to Marketing Cloud Next

Start from the Pardot page's reading or its exports. Accept suggestions, group forms into families, make their form handler, and send each family's flow as a draft after Salesforce checked it. Activating the flow publishes the form handler. Many forms can share one handler: each page passes only which form it is, and the campaign, product and other fixed values are in the flow or on the campaign. You say which box is the consent: a field that's hidden or already filled in can't be it, because nobody was asked. Each submission gives one email with every answer. An answer that doesn't fit its field is left out and named there, and when Salesforce refuses a step the others still run, and the email says what to do by hand. If it refuses a new lead, the lead is saved with the name, company and address. Documents go into Salesforce Files, each with a public link as its new address. You see their names first, and another try makes no second copy. Forms, pictures and drafts belong to one org: in production you choose or move them again. **Ready?** lists what's left. A move is one file on your Mac: save it to share, and add a colleague's copy. The newer reading of each account counts, and the move as it was is kept beside it. Read the source again at any time: what can't be read that day stays, with the day it was last read.

**Data Cloud** shows what the move needs and where each field is today. It adds what's missing after a review, and only ever adds. What was sent without an answer is looked up, not sent again, until you say it isn't there.

It also starts from Marketing Cloud Engagement: what each data extension, query, script and journey becomes, with hours, waves, a draft flow for each journey, and a two-page summary.

#### Move Consent

Takes a Data Cloud object, a Pardot CSV or your contacts and leads to Marketing Cloud Next in five steps, and then checks what arrived. It goes as import files, which keep the original dates, or as a data transform with a flow that runs for each row and that OreiOne builds in the org. You switch that flow on, five addresses go first, and everybody else can follow once those have arrived. An opt-out counts wherever Data Cloud has it, a data stream included, and an opt-in replaces it only when it's known to be newer. Opt-ins without a date are left out until you choose one, and when Data Cloud can't be read only opt-outs are saved.

#### Translate Code

AMPscript, GTL or Pardot's merge fields become Handlebars for Marketing Cloud Next. What has no equal is marked with why and what to do, and the same people are compared on both sides. **Open in Marketing Code** takes the result to the editor.

#### Move Personalization

Takes what you pasted in Interaction Studio and shows what each part becomes in Salesforce Personalization. The first sitemap it writes for Data Cloud is a start: look for CHECK.

### VS Code Project

Type a word of the feature and tick what belongs to it, or pick by type, by what changed lately, or from a `package.xml`. OreiOne finds what it needs and its tests, makes the folder, gets the files, starts a Git history and opens your editor. Later, bring it up to date, add to it or compare it with the org. The org never changes.

### Data Cloud

Works in any org with Data Cloud (Data 360), from the data streams that org lists.

- **Live** shows each data stream with its source, last run, rows received and status, and an Arrivals list that grows as data comes in. The first streams show while the rest are still read, and it reads them all again every 20 seconds while it shows, or less often when the org takes longer to answer. Turn on **Tell me when a stream fails or goes quiet** to have OreiOne look every 10 minutes while it's open. For streamed data, Salesforce decides when its counts go up, so they can be a little behind.
- **Data** shows a stream's newest 100 rows, by the date you pick. They're read again when something arrives, or every 10 seconds if you like. Every read is a Data Cloud query, which uses the org's credits.
- **Click a row** to follow one record. **Payload** shows it with the field names its source uses, rebuilt from the stored row, because Salesforce doesn't keep the original request. **DLO to DMO** sets each field next to where it's mapped in the data model, looks the record up there (one query), and marks values that differ.
- **Send a test event** to an Ingestion API stream, from the stream's rows. It starts from the newest record with a new key, can have Data Cloud only check it, and then looks for it in the data lake and the data model. It never sends to production. The connection has to come from a Connected App with the `api` and `cdp_ingest_api` scopes, which the Salesforce CLI's own sign-in doesn't have.
- **Trace** takes an ID, like a correlation ID or an order or member number, and shows each place it reached with the time and values: MuleSoft's logs, the data lake, the data model, Salesforce records and the loyalty ledger. The place it didn't get to is in red. It looks for the exact value, in the fields that look like IDs of up to five streams you pick, and only when you press **Trace**. For the logs, sign in with a Connected App from Anypoint Platform; its secret is kept in the Mac's Keychain.
- **Mappings** lists the fields of each stream that go to no data model object. A mapping Salesforce itself can't read is named, and the rest still show.
- **Compare** sets another org next to this one: data streams and the fields they bring in, data model objects and their custom fields, mappings, identity resolution rules, segments, calculated insights, and data actions. A missing field names the Tableau Next models that read it. Each section says what it leaves out, like data graph objects and Salesforce's own fields. **Save as Excel** has every gap. It takes a minute or two and a few hundred of each org's daily API requests.
- **Processing** lists identity resolution rulesets, calculated insights and segments, with their last run.
- **Credits** shows what's used on each Digital Wallet card, read from a production org, with the pace and the day it runs out. It estimates what each stream, transform, insight, ruleset, segment and activation costs, lists easy savings, and prices something you're planning. Prices are Salesforce's published ones until you type your own.
- **SQL** queries any stream's table.

Apart from test events, it never starts a stream or changes anything.

### Org Info

- **At a glance:** edition, instance and release, active users (and who hasn't signed in for 90 days), API requests and storage.
- **Health Check:** Salesforce's Security Health Check score and every setting it checks, plus what it leaves out: admins who haven't signed in for 90 days, who can change or see all data, idle users and unassigned licenses, limits over 80%, Apex coverage under 75%, code saved at API versions over three years old, Process Builder processes still running, and Apex jobs that failed this week.
- **Limits and licenses:** what's closest to running out, every limit by area, and licenses that are full or expiring.
- **Installed packages** and active users by profile.
- **Compare** sets another org next to the active one: what each is, org-wide and per-class Apex coverage, limits, licenses and installed packages, with what differs first. Handy before a deploy, or to check that a sandbox still matches production. It compares how much of the Apex is tested, not the code: Release does that.
- **Digital Wallet** shows Data 360 credits and other consumption cards, with their alerts. It needs Enterprise or Unlimited Edition with Data 360 and the View Consumption permission.

### Org Audit

Press **Run the audit**. It looks at access, automation, code, data, recent changes, Data Cloud and limits, and lists what it finds, worst first, each with why it matters, what to do and a way to the page that shows it. A check that can't run says why, and is never counted as fine.

- **Mark** each finding as To do, Accepted (with your reason) or Not a problem here. Run it again to see what's new and what's fixed.
- **Compare** with another org.
- **Save a report** as a document or as Excel, in English or French, with or without people's names.

It only reads. If a journey that's always on had errors, it asks Data Cloud once which are from this week, and that uses your org's credits. Changes made in Setup and deployments can't be told apart, and the page says so.

### Understand the Business

First day at a new client? **Read this org** tells you in a minute or two what they follow, how a record moves, who works in it, what runs by itself and which words they use, each with its proof. It ends with questions for the workshop.

- **Your answers** and your own questions stay on this Mac.
- **Take it with you** as a document or Excel, in English or French, or copy a brief for an AI assistant after seeing exactly what's in it.
- **Guesses say so.** Areas come from the words in object names, and very big objects are counted over the last 90 days only.

### Mission Control

How every org is doing, on one page, made to be shown on a big screen. The first line says whether production has a problem. Under it are the figures of all orgs together, each with something to compare it with: deployments, how many succeeded, how long they took, failed Apex jobs, jobs running, and how many people signed in to production today.

Each org then has a row, production first:

- **A timeline** of the last 24 hours, 7 days or 14 days, as you pick at the top: deployments, checks, what failed, and what is under way. Over 7 and 14 days each day is one block with its number of deployments, and on a busy day those that would overlap share a block. Click a block for the list of what's in it, with their size, tests and time, and filters for deployments, checks and failed ones. Click one there to see what it deployed and its errors on the right, without leaving the page; ↑ and ↓ go through the rest, and a button opens it in Deploy & Retrieve.
- **Status:** the problem if there is one, or how far a deployment is.
- **Figures:** people signed in today, Apex coverage, and the share of API requests, data and file storage used. Those shares turn amber at 75% and red at 90%. A wide window also has the share of Salesforce licenses in use and the last test run.

Below are the last 14 days: deployments a day, people in production a day, and who deployed. Checks and canceled deployments don't count there. Then come the orgs that need attention, what's scheduled next, and the latest activity, including Setup changes. Click an org, or use ↑ and ↓, for its details; click a deployment to see it on the right, or a job to open it. The activity can show only problems, deployments, jobs or Setup changes. **Full screen** fills the display, makes everything bigger and keeps the display on.

**Customize** picks the orgs, the parts of the page, a title, and whether orgs with a problem come before production. Turn off **People's names** to show the page without saying who did what. **Share** copies a summary to paste in a message, or saves the activity as CSV, without names when they're off.

It only reads: one request a minute for each org, or every 10 seconds while something deploys there, plus the last 14 days, scheduled jobs and Setup changes every 5 minutes. A locked production org is left alone until you unlock it.

### Everywhere

- **⌘K** switches connection, opens an org, goes to a page, runs an action or loads something you saved.
- **The bell** at the top of the sidebar lists what happened, newest first: deploys, checks, releases, test runs, scheduled or long backups, sandbox copies, failed Apex jobs, data streams that failed or went quiet, due tasks and scratch orgs that expire soon. A dot means something is new, red when something failed. Click one to open its page, in its org. It keeps the last 100, for 30 days, on your computer. **Check now** looks for failed Apex jobs and data streams with a problem right away, and **Send a test** shows whether Mac notifications get through.
- **Mac notifications** when a deploy, check, release, test run or backup you started here ends, when an Apex job fails in the active org, and once a day when tasks are due. OreiOne has to be open. It looks for failed jobs every 5 minutes, and never in a locked production org. Each kind has its own sound: done, failed, or needs attention. Turn each one, or the sounds, off in Settings → General, where you can also hear them.
- **⌘1 to ⌘9 and ⌘0** open the pages you choose in Settings → Shortcuts, from the number row or the number keypad.
- **Hide what you don't use.** Settings → General takes a marketing product you don't have, like Pardot, out of the sidebar and ⌘K. The marketing products share one Marketing group in the sidebar. A click on a group's name closes the group.
- **⌘R** refreshes the page you're on, as in a browser: it presses the page's refresh button, or the record panel's when that's open.
- **Code colors.** Every editor colors SOQL, Apex and GraphQL. Pick the colors in Settings → Appearance: OreiOne, Visual Studio Code, GitHub, One Light and One Dark, Xcode and Solarized follow light and dark mode; Dracula, Monokai, Nord and Tokyo Night stay dark.
- **Saved queries and scripts.** Every editor has a **Saved** menu (⌘S saves), plus **Format** (⇧⌥F) and **Copy**. Saved items work on any org and stay on your computer.
- **Editor shortcuts, as in IntelliJ.** ⌘/ comments the line or the selected lines in and out: `//` in Apex and SOQL, `#` in GraphQL. In Apex, ⌥⌘/ adds a `/* */` block comment. The keypad's / works for both. ⌘D duplicates the line, ⌥⇧↑ and ⌥⇧↓ move lines, Tab and ⇧Tab indent every selected line, and ⌘⌫ deletes the line on macOS. Salesforce doesn't allow comments in SOQL, so OreiOne takes them out before a query runs.
- **Updates** for OreiOne and the Salesforce CLI show at the bottom of the sidebar, only when there is one. OreiOne's is installed when you press Update and opens after a restart.
- **Activation:** OreiOne does nothing until its owner gives this computer a key. It shows a code, the owner turns it into a key in Settings → Keys, and the key works once, on that computer only. The owner chooses how long: after its last day, OreiOne closes itself and shows a new code. No server is involved.
- **First run:** if the Salesforce CLI isn't installed, OreiOne downloads Salesforce's official installer, checks its signature and runs it.
- **See the commands if you want.** Turn on *Show sf commands* in Settings → Advanced (⇧⌘.) to see the `sf` command behind every button. The last one that ran stays at the bottom of the window, with a button to copy it and one to show all of it.
- **You always see which org you're in**: it stays at the top of the sidebar and under every page title, with a red badge when it's production.
- **Your own look**: a Liquid Glass window your desktop shows through (a blur before macOS 26), light or dark, eight backgrounds, six accent colors, or your own colors for the background, the sidebar and the accent. Hide the sidebar with ⌃⌘S.
- **A live log in Tableau Next**: every step and request shows at the bottom of the page while it runs, with a button to copy it.
- **Pictures** of Data Cloud mappings, flows, journeys, access and what uses a component: search, zoom, pick a box for its details, read it as a list, copy it, or save it as PNG or SVG. What couldn't be read is written on it.

## How it works, and what it never does

OreiOne is a thin, friendly layer over the official [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli). Actions on an org run a real `sf` command on your computer, and the Pipeline page runs `git`.

- **No passwords or tokens are stored by OreiOne.** The Salesforce CLI keeps your sign-ins, encrypted, exactly as it does when you use it in Terminal. OreiOne removes tokens from sf's sign-in details before the window ever sees them.
- **Only a fixed list of commands can run.** The window can't ask for arbitrary commands; every button maps to one named action, and every value (aliases, usernames, sign-in addresses, object names, queries, scripts) is checked first. Commands run directly, never through a shell.
- **Sign-in happens in your browser**, on Salesforce's own page.
- **Sign-ins leave the Salesforce CLI only when you ask.** An export with sign-ins is locked with your password (Argon2id and XChaCha20-Poly1305), and nothing in it, not even the usernames, can be read without it. OreiOne never keeps the password.
- **Nothing is sent anywhere else.** The only network calls OreiOne makes itself are the check for a newer Salesforce CLI (Salesforce's download site, or the npm registry) and the CLI installer from Salesforce's download site when you choose to install the CLI. If you connect a repository on the Pipeline page, `git` fetches from it, and pushes to it only when you save or make a branch.

See [SECURITY.md](SECURITY.md) for details.

## Project layout

| Path | What's there |
| --- | --- |
| `src/` | The interface: React and TypeScript |
| `src/lib/org-look.ts` | Each org's environment, and its uploaded or drawn picture |
| `src/lib/orgs.ts` | Turns `sf org list` output into what the app shows |
| `src/lib/soql-complete.ts`, `soql-lint.ts` | SOQL autocomplete, and the checks that underline mistakes as you type |
| `src/lib/highlight.ts`, `code-themes.ts` | Code colors for Apex, SOQL and GraphQL, and the color themes |
| `src/lib/backend.ts` | The only place the interface talks to the Rust core |
| `src-tauri/src/sf.rs` | Finds `sf`, runs it safely, removes secrets from its sign-in output |
| `src-tauri/src/commands.rs` | The fixed list of actions the window may ask for |
| `src-tauri/src/pools.rs` | Scratch org pools: filling them and handing out orgs |
| `src-tauri/src/transfer.rs` | The connections file for export and import, and its password lock |
| `src-tauri/src/devtools.rs` | Debug logs, trace flags, Apex test runs and code coverage |
| `src-tauri/src/jobs.rs` | Apex jobs and scheduled jobs, and aborting them |
| `src-tauri/src/analyzer.rs` | Salesforce Code Analyzer: engines, rules, its config file, runs and reports |
| `src-tauri/src/deploy.rs` | Deploy and retrieve: metadata types, `package.xml`, comparing with the org, deploys and their status |
| `src-tauri/src/tasks.rs` | The Tasks page's board: its file, sprints, history and import |
| `src-tauri/src/terminal.rs`, `src/components/Terminal.tsx` | The Terminal page and its shells |
| `src-tauri/src/cli_help.rs`, `src/lib/sf-commands.ts`, `src/components/Commands.tsx` | Every sf command, its flags and examples |
| `src-tauri/src/events.rs`, `src/lib/events.ts`, `src/components/Events.tsx` | Listening to events over CometD |
| `src/lib/connected-apps.ts`, `src/components/ConnectedApps.tsx` | The connected apps of an org, their sign-ins and who's approved |
| `src-tauri/src/batches.rs` | Imports that need an assignment rule or allow duplicates |
| `src/lib/direct.ts`, `src/components/Direct.tsx` | Requests to the org's APIs from a page, and the question before a change in production |
| `src/lib/flows.ts`, `src/lib/fields.ts`, `src/lib/search.ts`, `src/lib/setup-pages.ts` | The rules of the Flows, Field Creator and Search pages, and the Setup pages ⌘K knows |
| `src-tauri/src/drawings.rs` | The Drawings page's files and their list |
| `src/components/DrawingEditor.tsx` | Excalidraw itself, loaded when a drawing opens. Its fonts are bundled in `vite.config.ts` |
| `src/lib/tasks.ts` | The Tasks page's rules: finding tasks, the burndown, reading a Jira CSV file, branch names and links |
| `src-tauri/src/activation.rs` | Activation: this computer's code, checking a key, and making keys on the owner's Mac |
| `scripts/make-owner-key.mjs` | Makes the owner's key pair, once. Another owner needs their own to build an app they can give keys for |
| `src-tauri/src/wall.rs`, `src/lib/wall.ts`, `src/components/Wall.tsx` | Mission Control: what it reads from each org, what needs attention, and the timeline |
| `src-tauri/src/prod_lock.rs` | The production lock: which commands it holds back, the PIN and Touch ID |
| `src/lib/prod-lock.ts` | The lock in the window: asks to unlock, then runs what you clicked again |
| `src-tauri/src/release/track.rs` | What git knows about each task: branches, commits, merge requests and the stages that have them |
| `src-tauri/src/release/conflicts.rs` | Components that branches of different tasks both change, and whether git can merge them |
| `src-tauri/src/uses.rs`, `src/lib/uses.ts` | The Where Used page: finding a component, and Salesforce's list of what uses it |
| `src/lib/access-check.ts`, `src/lib/access-load.ts`, `src/components/UserAccess.tsx` | The Access tab in Users: who gives what in an org, what that means for one person, and where to add what's missing |
| `src/lib/permissions.ts`, `src/lib/permissions-load.ts`, `src/components/Permissions.tsx` | The Permissions page: who can do something in the whole org, what one role gives, and roles side by side |
| `src-tauri/src/release/rename.rs`, `src/lib/rename*.ts`, `src/components/Rename*.tsx` | The Rename a Field page: finding every place, and the steps |
| `src-tauri/src/configs.rs`, `src/lib/configs.ts`, `src/lib/configs-load.ts`, `src/components/Config*.tsx` | The Custom Metadata page: the grid, the review before saving, and comparing orgs |
| `src/lib/datacloud-compare.ts`, `src/components/DataCloudCompare.tsx` | Data Cloud's Compare tab: reading both orgs section by section, and matching what they have by name |
| `src/lib/credits*.ts`, `src/state/credit-watch.ts`, `src/components/DataCloudCredits.tsx` | Data Cloud's Credits tab: the wallet's readings, what uses credits, savings and prices |
| `src-tauri/src/marketing.rs`, `src/lib/marketing.ts`, `src/components/Marketing*.tsx` | Contacts & Data: Marketing Cloud Engagement's own sign-in, for all its pages, and reading journeys, automations and data extensions |
| `src/lib/consent*.ts`, `src/components/Consent*.tsx` | The Consent page: one person's answer for each subscription, and the insight for segments. The Move Consent page |
| `src/lib/flow-copy*.ts`, `src/components/FlowCopy.tsx` | Copying flows to another org: what belongs to an org, its match there, the swap and its proof |
| `src/lib/form-desk*.ts`, `src/components/FormDesk*.tsx` | The Form Handlers page: the checks, the test submissions, the website code |
| `src-tauri/src/cms.rs`, `src/lib/cms*.ts`, `src/components/Content*.tsx` | The Marketing Content page: reading, checking, copying and replacing |
| `src-tauri/src/files.rs`, `src/lib/public-links*.ts`, `src/components/PublicLink*.tsx` | The Public Links page, and the documents of a move |
| `src/lib/journeys*.ts`, `src/components/Journey*.tsx` | The two Journeys pages: both clouds in one shape, and what needs a look |
| `src/lib/page-groups.ts` | The marketing products of the sidebar: which page is for which, their names in ⌘K, and hiding one |
| `src-tauri/src/pardot.rs`, `src/lib/pardot*.ts`, `src/lib/asset-store.ts`, `src/components/Pardot*.tsx` | The Pardot page: reading an account or its exports, and the audit |
| `src-tauri/src/workspace.rs`, `src/lib/workspace.ts`, `src/components/Workspace*.tsx` | The VS Code Project page |
| `src/lib/sales.ts`, `src/components/Sales.tsx` | Sales Cloud: the pipeline's changes, the deal and lead checks, a deal's story and the setup check |
| `src/lib/recorder.ts`, `src/components/Recorder.tsx` | The Bug Recorder: what the logs say, the records changed and the report |
| `src/lib/document.ts` | The page style of saved documents |
| `src/lib/dictionary.ts`, `src/components/Dictionary.tsx` | The Org Dictionary: fields, how full they are, impact, notes and the saved document |
| `src/components/Notes.tsx`, `src/state/notes.ts` | The bell and its list |
| `src-tauri/src/notices.rs`, `src/state/notices.ts` | System notifications: their words, and watching for failed jobs, data streams and due tasks |
| `src-tauri/src/release/pipeline.rs` | The Pipeline page's git work: its own copy of the repository, comparing an org with a branch or an earlier version, commits and pushes |
| `src-tauri/src/release/requests.rs`, `src-tauri/src/release/changes.rs`, `src/lib/requests.ts`, `src/lib/align.ts`, `src/components/Pipeline*.tsx` | The Pipeline page's requests and alignment |
| `src/lib/pipeline.ts` | The Pipeline page's rules: which branch fits which org, how branches differ, and links to GitHub and GitLab |
| `src/lib/drift.ts`, `src/components/Drift.tsx` | The Org Drift page: which side is ahead, and what's new since the last check |
| `src-tauri/src/updates.rs`, `scripts/release.mjs` | Updates of OreiOne: finding and installing one, and making one |
| `src-tauri/src/release/ids.rs` | Finding record IDs written in the files of a release, and looking them up in the target |
| `src/lib/ship.ts`, `src/components/Ship.tsx` | Sending one change to several orgs: their order, what may start next and what happened in each |
| `src-tauri/src/release.rs` | Releases between two orgs: comparing them, saving what the target had, deploying the picks, checking them afterwards and undoing |
| `src/lib/deploy-steps.ts`, `src/components/DeploySteps.tsx`, `src-tauri/src/steps.rs` | A release's steps: which are due in an org, the page and dialogs, and loading a file or publishing a site |
| `src/lib/flow-picture.ts`, `src/components/FlowPicture.tsx` | Flows as a picture: reading and laying one out, and what changed between two versions |
| `src/lib/picture.ts`, `src/components/Picture.tsx` | Every other picture: laying out boxes and lines, search, zoom, and saving one as PNG or SVG. `datacloud-picture.ts`, `journeys-picture.ts`, `access-picture.ts` and `uses-picture.ts` make them |
| `src/lib/release.ts` | The Release page's rules: filters, warnings, missing dependencies, suggested tests and `package.xml` |
| `src/lib/diff.ts` | The line-by-line diff shown when comparing files |
| `src/lib/orgcompare.ts` | Matches two orgs' details, coverage, limits, licenses and packages for Compare |
| `src-tauri/src/packages.rs` | Packages, versions, builds, releases and installs from a Dev Hub |
| `src-tauri/src/sandboxes.rs` | A production org's sandboxes and their copies: creating, cloning, refreshing, activating, signing in and deleting |
| `src-tauri/src/users.rs` | Users: finding and counting them, permission set assignments, freezing, password resets and logging in as them |
| `src-tauri/src/backup.rs` | Backups: counting records, Bulk API exports, file downloads, backups of changes and `backup.json` |
| `src-tauri/src/backup_plan.rs`, `backup_meta.rs`, `backup_zip.rs` | Each connection's backup plan and schedule, history and retention, the metadata part of a backup, and zipped backups |
| `src-tauri/src/restore.rs` | Restoring from a backup: comparing it with the org, undeleting, inserting again with new Ids, re-pointing lookups, rolling back fields, and the log |
| `src-tauri/src/orginfo.rs` | Org details, limits, licenses, installed packages and Digital Wallet |
| `src-tauri/src/health.rs` | The Health Check: Salesforce's score and settings, and the checks OreiOne adds |
| `src-tauri/src/records.rs` | Deleting the records picked in query results |
| `src-tauri/src/dataio.rs` | Reading CSV and Excel files, checking their rows, and Bulk API loads and exports |
| `src-tauri/src/orgcopy.rs`, `orgcopy_rules.rs` | Copying records between orgs of the same family: reading, matching, re-pointing lookups and the log; and the rules that need no org to test |
| `src-tauri/src/tableau/tools.rs` | The other Tableau Next tabs: reading a workspace, measures, Data Cloud SQL, formulas, duplicates and saved versions. `src/lib/tableau-workspace.ts` has the checks and the search, `src/lib/tableau-deploy.ts` the order, the map and the history of Deploy |
| `src-tauri/src/tableau/datacloud.rs` | The Data Cloud page: streams, a data lake object's fields, rows, mappings, test events and processing. `src/lib/datacloud.ts` has its rules, `src/lib/trace.ts` those of Trace |
| `src-tauri/src/direct.rs` | Requests straight to an org, without starting `sf` each time: the API Client page and Data Cloud. `src/lib/api-client.ts` has the page's rules |
| `src-tauri/src/mule.rs` | The Anypoint sign-in and searching the logs of Mule apps |
| `src/lib/time-machine.ts`, `src/lib/deploy-doctor.ts` | What changed in an org since a day, and what a deploy's errors mean |
| `src-tauri/src/tableau.rs` | Deploying Tableau Next assets to another org: how they compare, what they need, what the other org lacks, and creating or updating them there |
| `src-tauri/src/guard.rs` | Checks with the org itself whether it is production before Apex runs |
| `src-tauri/src/install.rs` | First-run download and signature check of the CLI installer |
| `src-tauri/src/net.rs` | The few web requests OreiOne makes itself: the CLI's latest version and its installer |

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE).
