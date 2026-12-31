# Privacy

OreiOne is a desktop app for the Salesforce CLI. It has no account, no analytics and no ads, and it doesn't send information about you or your use of the app to its maintainer or to anyone else.

## What goes over the network

- **Your Salesforce orgs.** When you act (sign in, run a query, deploy, open a record and so on), OreiOne runs the official Salesforce CLI (`sf`), and the data goes between your computer and Salesforce. Salesforce's own privacy terms cover what it receives.
- **Your Marketing Cloud Engagement account**, if you sign in to one on its pages. OreiOne sends it your package's ID and secret, and the contact keys and values you look up. What it reads stays on your computer. It's saved when you press Save, and in a move to Marketing Cloud Next, which is kept after every change with the content and code it read.
- **Your repository's site** (github.com, gitlab.com or your own GitLab), through `git`, `gh` or `glab`, when you use the Pipeline page.
- **Your computer's DNS server**, about the domains you send email from, when you check them in Channels. SMS and WhatsApp files you open there stay in memory.
- **Journey files** you open stay on your computer, and backups go to the folder you pick. If you allow changes in a Marketing Cloud account, OreiOne sends it the journey, the message or the contact keys you confirm.
- **The sites an email's pictures are on**, when you click **Load pictures** in Marketing Content, or bring Pardot's pictures and documents over in a move to Marketing Cloud Next. They can see your IP address.
- **Your Pardot account**, if you read one on its page, with the connection's own sign-in. If you ask it to try redirects or pictures, your computer contacts those addresses.
- **Salesforce CLI update checks.** Once a day OreiOne asks Salesforce's download site for the newest Salesforce CLI version (or the npm registry, if you installed the CLI with npm or Salesforce's site doesn't answer). You can turn this off in Settings.
- **Installing the Salesforce CLI.** If you ask OreiOne to install the CLI, it downloads Salesforce's installer from developer.salesforce.com.
- **ApexGuru** in Code Analyzer sends the code you choose to scan to the Salesforce org you're connected to, for Salesforce to analyze. Nothing else in Code Analyzer leaves your computer.

## What stays on your computer

- **Sign-ins** stay in the Salesforce CLI. OreiOne doesn't store passwords or tokens. The secret of a Marketing Cloud or MuleSoft sign-in is in your Mac's Keychain. There are two exceptions, both files you ask for: a connections file you export with sign-ins included, which is locked with a password you choose, and a login file from Share access, which isn't locked.
- **Settings, saved queries, scratch org pools and moves to Marketing Cloud Next** are files in OreiOne's settings folder on your computer. Before a colleague's copy is added to a move, the move as it was is kept beside it.
- **Files you save**, such as query results, logs and reports, go to your Downloads folder.
- **Copying flows** keeps the matches you picked on this Mac, as IDs and API names, for each pair of orgs.
- **Form Handlers tests** use made-up answers at example.com unless you type others. They go only to the org you chose, and are forgotten when OreiOne closes, unless you save the Excel file.

[SECURITY.md](SECURITY.md) explains how OreiOne handles sign-ins and org data in more detail.
