# Contributing to incommon

## Before you start

- Search existing issues before opening a new one.
- Use the bug report or feature request templates.
- Never include passwords, tokens, private messages, or other sensitive data
  in issues, pull requests, logs, or screenshots.

## Development

Use the package manager and scripts defined in the repository. Typical checks:

```bash
node scripts/check-i18n.mjs
```

Run the relevant web and API test suites and a production build before opening
a pull request. List the exact commands you ran in the pull request template.
Do not claim a check passed if you did not run it.

## Rules

- No hardcoded UI strings. New user-facing text must be translated in every
  supported language.
- Preserve existing functionality, privacy rules, and permissions.
- No placeholder features, dead buttons, or mock data in real interfaces.
- Keep changes focused. Avoid unrelated rewrites.
- Add regression tests for bug fixes where practical.
- Attach screenshots for visual changes and check light and dark mode.

## Pull requests

Fill in the pull request template completely. A pull request should explain
what changed, why, how it was verified, and what still needs live testing.
