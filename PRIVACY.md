# Privacy

mdivo-sf is a desktop app for the Salesforce CLI. It has no account, no analytics and no ads, and it doesn't send information about you or your use of the app to its maintainer or to anyone else.

## What goes over the network

- **Your Salesforce orgs.** When you act (sign in, run a query, deploy, open a record and so on), mdivo-sf runs the official Salesforce CLI (`sf`), and the data goes between your computer and Salesforce. Salesforce's own privacy terms cover what it receives.
- **Salesforce CLI update checks.** Once a day mdivo-sf asks Salesforce's download site for the newest Salesforce CLI version (or the npm registry, if you installed the CLI with npm or Salesforce's site doesn't answer). You can turn this off in Settings.
- **Installing the Salesforce CLI.** If you ask mdivo-sf to install the CLI, it downloads Salesforce's installer from developer.salesforce.com.
- **ApexGuru** in Code Analyzer sends the code you choose to scan to the Salesforce org you're connected to, for Salesforce to analyze. Nothing else in Code Analyzer leaves your computer.

## What stays on your computer

- **Sign-ins** stay in the Salesforce CLI. mdivo-sf doesn't store passwords or tokens. There are two exceptions, both files you ask for: a connections file you export with sign-ins included, which is locked with a password you choose, and a login file from Share access, which isn't locked.
- **Settings, saved queries and scratch org pools** are files in mdivo-sf's settings folder on your computer.
- **Files you save**, such as query results, logs and reports, go to your Downloads folder.

[SECURITY.md](SECURITY.md) explains how mdivo-sf handles sign-ins and org data in more detail.
