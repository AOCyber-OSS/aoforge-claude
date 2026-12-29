# Developer Secrets with 1Password

How to keep developer credentials in 1Password and give Claude Code (and AOForge agents) access to them without putting secret values in shell profiles, committed files, or the model's context.

This is guidance, not something AOForge enforces. It reflects 1Password's developer documentation as of December 2026 (CLI 2.41+, Claude Code 2.1.273+). Links to the primary sources are at the end.

---

## The two 1Password building blocks

1Password has two separate places to keep secrets. Choose the right one for each kind of secret.

| | **Vault** | **Environment** |
|---|---|---|
| Holds | Items (logins, API credentials, documents) with fields | A flat set of `NAME=value` variables for one project or stage |
| Read with | Secret references: `op://<vault>/<item>/<field>` via `op read`, `op inject`, `op run --env-file` | `op run --environment <id> -- <cmd>`, a mounted local `.env` file, or the SDKs |
| Good for | Infrastructure credentials, shared service logins, anything with structure | Application env vars: API keys, tokens, webhook secrets, per-stage config |
| Share with | Vault permissions | **Manage environment → Manage access** |

Environments live under **Developer → Environments** in the 1Password desktop app. A vault named like an environment (`<Org>-Staging`) is still a vault. Check with `op vault list` and `op environment list`.

---

## Recommendation 1: move developer keys out of your shell profile

Plain `export FOO_KEY=…` lines in `~/.zshrc` or `~/.bashrc` work, but every process you start inherits every key, including every agent session. You also have no single place to rotate a key and no audit trail.

**Recommended layout:**

- **One personal developer Environment per person** (for example `<Org> - Developer (<name>)`), kept unshared. It holds the keys that are genuinely yours: personal AI provider keys and personal API tokens.
- **One Environment per project and stage** (for example `<Project> - Local`, `<Project> - Staging`), shared with the team. Test-mode payment keys, webhook secrets and per-project service tokens go here, not in the personal one.
- **Vaults stay for infrastructure and CI** (cluster credentials, registry tokens, deploy keys), read through secret references.

**Import** existing values without pasting them anywhere:

```sh
op environment create "<Org> - Developer (<name>)"

# Pipe each value as JSON so it never appears in argv or shell history
printf '{"value":"%s"}' "$SOME_KEY" | op environment secret create SOME_KEY - --environment "<env name or id>"
```

You can also use **Import .env file** in the desktop app, or let the 1Password Claude Code plugin do it (see below).

**Use** the keys one of three ways:

1. **Per command.** The variables exist only while the child process runs:
   ```sh
   op run --environment <environmentID> -- npm run dev
   ```
   You can pass more than one `--environment`; the last one wins on duplicate names. Combine with `--env-file` for `op://` references.
2. **Per repository: mounted `.env`** (macOS and Linux only). In the app, open the Environment, then **Connect to → Local .env file → Mount**. The path behaves like a normal `.env` for dotenv libraries, but it is a pipe. Nothing is written to disk, and each read triggers a 1Password authorization prompt.
   Caveats: at most 10 mounts per device. Concurrent reads can fail. File watchers (Vite and similar) can loop on the pipe. An editor holding the file open can block the app.
3. **In code**, with the 1Password SDKs (Go, JavaScript, Python).

**Verify, then remove the plaintext.** Once `op run --environment <id> -- env` shows the expected names, delete the corresponding `export` lines from your shell profile. If you depend on a few keys in every interactive shell, it is reasonable to keep only those few and move the rest.

> Importing into 1Password does not undo earlier exposure. If a key was ever committed or shared off-machine, rotate it.

---

## Recommendation 2: give Claude Code access through the desktop app, not a token

For an **interactive Claude Code session on your own machine**, 1Password's documented path is the desktop app integration plus the official plugin. Each access is approved with Touch ID or your system auth, and the agent never needs a long-lived token.

**Install the 1Password Developer Tools plugin** (user scope covers every project):

```text
/plugin marketplace add 1Password/1password-claude-plugin
/plugin install 1password@1password
```

or from a shell: `claude plugin marketplace add 1Password/1password-claude-plugin && claude plugin install 1password@1password --scope user`.

Then, in the 1Password desktop app: **Settings → Developer → Integrate with MCP clients**. On an Enterprise account an admin controls this under **Policies → Agentic permissions → Local MCP server**.

On macOS 27, if `/mcp` shows `MCP error -32000: Connection closed`, open **System Settings → Privacy & Security → Files & Folders**, select the app that runs Claude Code (terminal, IDE, or the Claude app), and turn on the setting that starts with **"Data shared by 1Password"**. Then restart that app.

**What the plugin gives the agent:**

- An MCP server that can list Environments, list secret **names**, create Environments, add secrets and set up local `.env` mounts. Every action raises a 1Password authorization prompt. **It never returns secret values to the agent.**
- A `1password-environments` skill with the end-to-end workflows (import a `.env`, create or resolve an Environment, mount it).

**How the agent should use secrets in commands:** wrap the individual command, not the session.

```sh
# Good: the value reaches only this process
op run --environment <environmentID> -- ./scripts/migrate.sh

# Good: MCP server config without hardcoded tokens
{ "command": "op", "args": ["run", "--environment", "<environmentID>", "--", "npx", "-y", "<mcp-server>"] }

# Avoid: every secret lives in the agent process for the entire session
op run --environment <environmentID> -- claude
```

GUI hosts may not inherit your shell `PATH`. If `op` is not found in an MCP config, use its absolute path (`which op`).

**Things the agent can still see.** A mounted `.env` can be read by the agent like any file once you approve the prompt. `op read`, `op item get --reveal`, and `op environment secret list --reveal` print values to stdout, which lands in the transcript. Prefer `op run` and `op inject` to the reveal commands. Never paste secret values into the chat.

---

## Recommendation 3: service accounts are for unattended agents

A 1Password **service account** is a scoped bearer token (`ops_…`). Use one when no human is present to approve a prompt: scheduled or cloud agents, cron jobs, CI, remote build hosts. Do not use one for an interactive session where the desktop app is available.

**Rules for an agent service account:**

- **Dedicated and narrow.** Create it for the agent (for example `<org>-agent-dev`), with **read-only** access to a dev-only Environment and, if needed, one dev-only vault. Never grant it production vaults. 1Password does not allow service accounts on Personal, Private, Employee, or the default Shared vault.
- **Decide scope up front.** Vault access, Environment access and permissions cannot be changed after creation. To change scope, revoke the account and create a new one. Environment access is read-only and must be granted in the web wizard. The CLI (`op service-account create … --vault <name>:read_items`) covers vaults only.
- **Expire it.** Use `--expires-in` (for example `90d`) and rotate on a schedule. Review the service account usage report periodically.
- **Set the variable per command, not globally.** The CLI only reads `OP_SERVICE_ACCOUNT_TOKEN`. While it is set, `op` acts as the service account instead of you, so a global export silently replaces your Touch ID-gated access in that shell:
  ```sh
  OP_SERVICE_ACCOUNT_TOKEN="$(<fetch from your launcher>)" op run --environment <id> -- ./job.sh
  ```
  `OP_CONNECT_HOST` / `OP_CONNECT_TOKEN`, if set, take precedence over the service account token. Check which identity is active with `op whoami` (look for `User Type: SERVICE_ACCOUNT`).
- **Store the token in 1Password itself**, and have the launcher (the scheduler, CI secret store, or a wrapper script) supply it. Avoid a shell profile, where every interactive session would inherit it.
- **Expect limits.** Service accounts are rate-limited and cannot run admin commands (`op user provision/suspend/delete`, `op group`, `op vault edit`, `op events-api`, `op connect`). If you see "Environment was not found", check that the account was actually granted that Environment.

For agents in GitHub Actions or other OIDC-capable pipelines, look at 1Password's **Credential Broker** (public preview). It issues secrets without a stored token at all.

---

## Quick decision table

| Situation | Use |
|---|---|
| You at the keyboard, running Claude Code | Desktop app integration + 1Password plugin; `op run --environment` per command |
| A dev server that reads `.env` | Mounted local `.env` from a project Environment |
| MCP server that needs an API key | `"command": "op", "args": ["run", "--environment", "<id>", "--", …]` |
| Scheduled / cloud / headless agent | Dedicated read-only service account, token supplied per run, short expiry |
| GitHub Actions | 1Password GitHub Action with a service account, or Credential Broker (OIDC) |
| Infrastructure credentials | Vault items via `op://` references |

---

## Checklist

- [ ] Personal developer Environment created; shell-profile keys imported and verified with `op run --environment <id> -- env`
- [ ] Plaintext `export` lines removed (or reduced to an explicit, short list)
- [ ] Project Environments created and shared with the team; `.env` files replaced by mounts or `op run`
- [ ] 1Password Developer Tools plugin installed; **Integrate with MCP clients** enabled; `/mcp` shows it connected
- [ ] No `OP_SERVICE_ACCOUNT_TOKEN` exported in interactive shell profiles
- [ ] Any agent service account is read-only, dev-only, expiring, and recorded with its scope
- [ ] MCP configs reference `op run --environment` instead of literal tokens

---

## Sources

- [1Password developer quickstart](https://www.1password.dev/get-started/developer-quickstart)
- [Programmatic access to Environments](https://www.1password.dev/environments/programmatic-access)
- [`op run` reference](https://www.1password.dev/cli/reference/commands/run)
- [Secure secrets for AI agents and tools](https://www.1password.dev/get-started/secure-ai-access)
- [Use 1Password with AI agents](https://www.1password.dev/security-for-ai)
- [1Password Developer Tools plugin for Claude Code](https://www.1password.dev/environments/claude-plugin)
- [Get started with service accounts](https://www.1password.dev/service-accounts/get-started)
- [Use service accounts with 1Password CLI](https://www.1password.dev/service-accounts/use-with-1password-cli)
- [Integrate the SDKs with AI agents](https://www.1password.dev/sdks/ai-agent)
- [1Password CLI best practices](https://www.1password.dev/cli/best-practices)
