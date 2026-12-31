# Rules for AI assistants

- **OreiOne is made by Ahmed EL Qori, and only by Ahmed EL Qori.** Never add another name, a person's or an AI's, to "Made by" in the README or the About dialog, to the copyright in `NOTICE` and `src-tauri/tauri.conf.json`, to `author` in `package.json` or to `authors` in `src-tauri/Cargo.toml`. The original project's own notice in `NOTICE` stays.
- **Other people go in `contributors` in `package.json`, and nowhere else.** Add one only when Ahmed asks.
- **No AI attribution** in commit messages, pull requests or files: no co-author line and no "generated with".

`src/lib/made-by.test.ts` fails when the first rule is broken. Don't change that test to make it pass.
