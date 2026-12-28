# ClearMic: rules for Claude

## Git and GitHub (set by the owner on 2026-12-25; replaces the earlier "don't push anything")

- Work only in this project's own repo (`~/Desktop/AI mic`). Never commit or push from the repo in
  the home folder.
- Remote: `origin` = https://github.com/MedAmine770/AI-Microphone.git, branch `main`.
- Commit email for this repo only (`git config --local user.email`):
  `149104739+MedAmine770@users.noreply.github.com` (the owner's GitHub noreply address, so commits
  count on GitHub). Don't change the global git config or the name. Commits before 2026-12-28
  used another email and are left as they are.
- GitHub may have commits this Mac doesn't (see the daily check-in below). Pull from `main` with a
  merge, never a rebase (`git pull --no-rebase origin main`), before starting work and before every push.
- After every prompt that changes files:
  1. Run `npm run typecheck` and `npm test`.
  2. Review what is staged (`git status`, `git diff --cached --stat`). Never commit secrets, API
     keys, `.env` files, voice recordings, or downloaded test speech (LibriSpeech, e2e fixtures).
  3. Commit with a short message saying what changed, then push.
  - Tests fail or the work is unfinished: push to branch `wip` instead, keep `main` working, and
    say what's broken.
  - Nothing changed: no empty commit. The only exception is the daily check-in workflow
    (`.github/workflows/daily-commit.yml`), which adds an empty "Daily check-in (no code changes)"
    commit on days with no other commit credited to MedAmine770, to keep the owner's streak.
- Never force-push, rewrite history or delete branches unless the owner asks.
- If a push fails, report why; don't work around it. If GitHub needs a sign-in, give the owner the
  steps. Never ask for a password or token in chat.
- End each reply with: branch, commit message, and whether the push succeeded.

## Project

- Stage 1 = Chrome extension (`packages/extension`) + audio chain (`packages/dsp`). Stage 2 (desktop
  virtual mic) must not start until the owner approves Stage 1. Milestone by milestone; wait for approval.
- Only measurements may ever go to a cloud model (never audio), and only after the user opts in.
  Never put API keys in the extension.
- Report real results, including where the output got worse.
