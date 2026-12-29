# Google AI Studio ↔ GitHub Synchronization Guide

**Canonical Production Repository:** `https://github.com/asadhacker35/dera-shanwari-super-app`  
**Default Branch (Source of Truth):** `main`

---

## Important Reality Check

Google AI Studio does **not** automatically push every edit directly into GitHub `main` on its own, and this workspace container does not have a live `.git` remote or GitHub personal access token attached. Therefore, use one of the two supported, safe synchronization procedures below.

---

## Option 1: Built-in AI Studio GitHub Panel (Recommended for Quick Sync)

1. Click the **GitHub** button inside Google AI Studio (or open the workspace GitHub integration panel).
2. Authenticate with the GitHub account that has write access to `asadhacker35/dera-shanwari-super-app`.
3. Confirm the target repository is **`asadhacker35/dera-shanwari-super-app`** and the target branch is **`main`** (never create a duplicate repo).
4. Review the diff list before confirming push:
   - Ensure `.env`, `.env.local`, `*service-account*.json`, `**/app/google-services.json`, and `public/assets/aistudio/` are **not** included.
5. Enter a clear commit message (e.g. `feat: add CI/CD workflows, Firebase Hosting deploy, and audit fixes`).
6. Confirm the push, then open the repository on GitHub and verify:
   - The latest commit SHA appears on `main`.
   - The **CI** and **Validate Repository** checks start automatically under the **Actions** tab.
   - Only after **CI** succeeds does **Deploy Firebase Hosting** run.

---

## Option 2: Safe Local Git Sync Procedure (Full Control & Conflict Safety)

Use this when syncing the exported **GitHub-ready ZIP** or reconciling concurrent changes from multiple tools (AI Studio, Antigravity, Cursor, local editor):

```bash
# 1. Clone the existing repository (first time only)
git clone https://github.com/asadhacker35/dera-shanwari-super-app.git
cd dera-shanwari-super-app

# 2. Verify branch and fetch latest remote commits BEFORE modifying anything
git branch --show-current          # must be: main
git fetch origin
git status
git pull --rebase origin main      # safely pull newer GitHub changes first

# 3. Extract the updated GitHub-ready ZIP over the working tree
#    (Never copy node_modules/, dist/, .env, google-services.json, or service accounts)

# 4. Inspect every change and check for conflicts
git status
git diff --stat

# 5. Run local checks BEFORE committing
npm ci
npm run lint
npm run lint:eslint
npm run lint:rules
npm test
npm run build

# 6. Verify no forbidden files are staged
git status --short | grep -E '\.env($|\.)|service-account|firebase-adminsdk|google-services\.json|assets/aistudio' && echo "STOP: secret staged!" || echo "Safe"

# 7. Commit with a descriptive message (or push on a branch + PR)
git add -A
git commit -m "chore(ci): configure GitHub Actions CI, Firebase Hosting deploy, and audit fixes"

# 8. Safe push — NEVER force-push to main!
git push origin main

# 9. Confirm the remote commit SHA matches local HEAD
git rev-parse HEAD
git ls-remote origin refs/heads/main
```

### Handling Conflicts Safely

- If `git pull --rebase origin main` reports conflicts:
  1. Do **not** run `git push --force`.
  2. Open each conflicted file (`git diff --name-only --diff-filter=U`).
  3. Preserve newer production business logic from `main` alongside your intended changes.
  4. Re-run `npm run lint`, `npm run lint:eslint`, `npm test`, and `npm run build`.
  5. Run `git rebase --continue`, then `git push origin main`.
- If a push fails (auth expired, branch protection, rejected non-fast-forward):
  - Copy the exact Git error message.
  - Your local changes remain preserved in your working tree / commit history.
  - Resolve authentication or branch rules (for example, push to a feature branch and open a Pull Request into `main`).

---

## Recommended GitHub Branch Protection Settings

In **GitHub → Settings → Branches → Branch protection rules** for `main`:
- Require status checks to pass before merging:
  - `Typecheck, Lint, Test & Build` (`ci.yml`)
  - `Repository Structure, Rules & Secret Guardrails` (`validate-repository.yml`)
- Disallow force pushes (`main`).
- Disallow branch deletions (`main`).
