# AWSsist Release Notes

## v0.3.2 — SSO import as a sync, clean session removal, Linux fixes · 2026-12-22

Importing from an SSO session no longer trips over duplicate names or
re-imports what you already have, and removing a session can take its
profiles with it.

### Fixes

- **Import failed with "Duplicate profile names" on multi-role accounts.**
  Default names were built from the account name alone, so every role of
  an account got the same name. Accounts with one role now get
  `<account>`, accounts with several get `<account>-<role>` (e.g.
  `prod-administrator-access`), and anything still colliding gets `-2`,
  `-3`, … Taken, duplicate or empty names are flagged on the row before
  you click Import. ([#6](https://github.com/petro-t/awssist/issues/6))
- **Discover accounts re-imported existing profiles as duplicates.** A
  row counted as imported only if its suggested name matched an existing
  profile, so renamed profiles, or ones made with `aws configure sso`, were
  offered again. Rows are now matched by session, account ID and role.
  Import also refuses any name that's taken or any account/role that's
  already imported, so nothing is overwritten or duplicated.
  ([#7](https://github.com/petro-t/awssist/issues/7))
- **Removing an SSO session left its profiles behind.** They stayed in the
  list but could no longer sign in.
  ([#8](https://github.com/petro-t/awssist/issues/8))
- **Broken `.desktop` entry in the Linux AppImage.** It contained a stray
  `entry=[object Object]` line and a description split across several
  lines. ([#5](https://github.com/petro-t/awssist/issues/5))

### New

- **Discover accounts works as a sync.** The picker shows
  `N new · N imported · N no longer available`. Already-imported pairs
  show their profile name and are marked **Imported**. Profiles whose
  account/role SSO no longer returns (a revoked permission set, a closed
  account) are listed under **No longer available**, where you can remove
  them. Add **Show only new** to hide the rest.
- **Remove session dialog.** Lists the profiles that use the session and
  offers **Remove session and N profiles** or **Remove session only**.
  Removing profiles also clears their cached credentials and aliases,
  stops their tunnels and ends their active sessions. `~/.aws/config` is
  first backed up to `~/.aws/config.awssist-bak`.
- **Orphaned profiles are marked.** Profiles whose SSO session no longer
  exists get a **session removed** badge, and their group has a
  **Remove N orphaned profiles** button.

### Changed

- Removing a single profile now also stops its tunnels and ends its
  session.
- The SSO session's token in `~/.aws/sso/cache` is deleted when the
  session is removed.

### Linux

- **Ubuntu 24.04+ crash at startup** ("The SUID sandbox helper binary was
  found, but is not configured correctly"). This is Ubuntu's AppArmor
  restriction on user namespaces, not an AWSsist bug. The README now
  explains it, with an AppArmor profile that fixes it while keeping the
  sandbox on, and `--no-sandbox` as a last resort.
  ([#5](https://github.com/petro-t/awssist/issues/5))

## v0.3.1 — tunnel dialog no longer hangs after Stop · 2026-12-17

### Fixes

- **Tunnel dialog stuck on "Establishing tunnel…" after Stop.** Stopped
  tunnels are removed from the list about 1.5 seconds after they stop, and
  the dialog then lost track of its tunnel and fell back to the starting
  view. The tunnel itself had stopped and freed its port; only the dialog
  was wrong. It now shows **Tunnel stopped**, with **Close** and
  **Start again** (back to the form with the same bastion and port).

## v0.3.0 — tunnels fail fast, resource labels, RDS Proxy / MQ / Redshift · 2026-12-16

Tunnels no longer get stuck when the local port is taken, every resource
can carry your own label, and the resources tab now finds RDS Proxy,
Amazon MQ, Redshift and standalone RDS instances.

### Fixes

- **Tunnel stuck in "starting" on a taken port.** The pre-flight check
  only tried to bind `127.0.0.1:<port>`. On macOS that bind succeeds even
  when another process listens on the wildcard address or on `::1`, so
  `session-manager-plugin` was spawned anyway, failed to bind, and kept
  retrying forever. The check now also tries to connect to `127.0.0.1`
  and `::1`, and refuses a port already used by another AWSsist tunnel.

### Changed

- **No automatic retry.** A tunnel is killed and marked failed on the
  first bind failure, "address already in use", or retry/reconnect line
  in its output.
- **5-second startup timeout** (was 30 seconds). A tunnel that hasn't
  come up by then is killed and reported.
- **Manual retry.** The tunnel dialog offers **Retry** (same bastion and
  port) and **Change port**. Failed tunnels stay on the Tunnels tab with
  **Retry** and a dismiss button instead of vanishing after 8 seconds.
- The **RDS / Redis** tab is now **Databases & MQ**. Each service loads
  on its own, so a missing permission shows an error in that section
  instead of blanking the page.

### New

- **Custom labels.** Hover any resource and click the pencil. Labels are
  stored by ARN in `~/.aws/awssist.json`, so they stay put across
  profiles, and they become the tunnel's name.
- **RDS Proxy** — every endpoint (default + custom read-only/read-write).
- **Amazon MQ** — ActiveMQ and RabbitMQ brokers, one tunnel button per
  endpoint on each broker instance, plus the web console.
- **Redshift** — provisioned clusters and Serverless workgroups.
- **Standalone RDS instances** (non-cluster databases weren't listed
  before).

Discovering the new services needs these read permissions:
`rds:DescribeDBProxies`, `rds:DescribeDBProxyEndpoints`,
`mq:ListBrokers`, `mq:DescribeBroker`, `redshift:DescribeClusters`,
`redshift-serverless:ListWorkgroups`.

---

## v0.2.4 — dep detection, shell fallback, remembered tunnel ports · 2026-08-07

Small quality-of-life release for macOS/Linux users on non-Homebrew
installs and for anyone who runs the same tunnels every day.

### Fixes

- **"Missing: aws-cli" false positive on macOS.** GUI-launched Electron
  apps don't inherit your login shell's PATH, so an `aws` installed via
  pyenv, pipx, asdf, or the official `/usr/local/aws-cli/aws` bundle was
  invisible to the deps check even though it worked fine in Terminal.
  Startup now asks the login shell (`$SHELL -ilc 'printf $PATH'`) for its
  PATH and merges it in. `checkBin` also probes well-known absolute paths
  as a fallback, so the deps status can no longer lie.

- **ECS exec fails on containers without bash.** The default `--command`
  was `/bin/bash`, which killed the session on images that only ship
  `/bin/sh` (busybox, alpine, distroless-ish). The new default is
  `/bin/sh` — near-universally present. Containers that only have bash
  can be flipped over with the new dropdown (below).

### New

- **Per-container shell override.** ECS tasks now show a compact
  `auto / bash / sh / ash` dropdown next to each container. The choice
  is persisted per container name in `localStorage` and survives app
  restarts — set once and forget.

- **Remembered local tunnel ports.** The tunnel dialog now remembers
  the last local port you used for each `(profile, host, remotePort)`
  target. Change it once from the default (e.g. Postgres → `15432`)
  and it prefills that way for every subsequent connection to the same
  target. A small "reset to N" link puts it back to the built-in
  default; a "Remembered from last time." hint makes it clear when the
  input is coming from memory vs. the default.

---

## v0.2.3 — fix Linux AppImage EIO crash · 2026-06-16

Hotfix for Linux. The AppImage crashed with **"A JavaScript error occurred
in the main process — Error: write EIO"** on Linux Mint / Cinnamon (and
likely any DE) when launched from the application menu or by double-click.

### Cause

AppImages launched without a terminal have no connected stdout / stderr.
The first `console.log` after startup throws `EIO`, and AWSsist's log-bridge
(which wraps console to broadcast logs into the renderer DevTools)
propagated the exception instead of swallowing it. Result: the main process
died before the window was ever created.

### Fix

Two layers of defense:

1. The log-bridge `console.{log,warn,error}` wrapper now catches stdout
   write failures so the renderer broadcast still happens (and the app
   doesn't die) when stdout isn't writable.
2. A process-level `error` listener is attached to `process.stdout` and
   `process.stderr` at the very top of main, swallowing `EPIPE` / `EIO` so
   nothing — Electron internals, transitive deps, our own code — can crash
   the app on a broken pipe.

### Affected platforms

Linux only. macOS and Windows weren't impacted (their packaged-app launch
flows attach functional stdout/stderr).

---

## v0.2.2 — ECR tab, tunnel status, session rehydration · 2026-06-16

A feature-and-polish release focused on day-to-day workflow ergonomics.

### New

- **ECR tab.** New sidebar entry between ECS and Tunnels. Lists every ECR
  repository in the selected profile/region, with live search across name
  and URI. Expand a repo to see its images: tags as colour-coded chips,
  digest, size in MB, "pushed Xd ago" relative time. Per-row actions:
  **Copy URI**, **Copy docker login** (full `aws ecr get-login-password …`
  one-liner), and **Copy ref** per image (`<uri>:<tag>` or `<uri>@<digest>`,
  ready for `docker pull`).

- **Live tunnel status dialog.** Click **Start tunnel** and the dialog now
  switches to a status view instead of closing. Three states render
  inline:
  - **Establishing tunnel…** (yellow, spinner) while `aws ssm start-session`
    boots.
  - **Tunnel established** (green) with the concrete
    `127.0.0.1:<port> → <host>:<remotePort>` mapping, so you know exactly
    when to point psql/redis-cli at it.
  - **Tunnel failed to start** (red) with the actual error from
    session-manager-plugin — credentials, port conflicts, IAM, etc. — instead
    of having to switch to the Tunnels tab to discover what went wrong.

  The dialog stays open until you close it explicitly; closing leaves the
  tunnel running in the background (existing Tunnels-tab lifecycle).

- **Pre-flight local port check.** Before spawning the AWS CLI, AWSsist
  briefly binds `127.0.0.1:<port>` to confirm it's free. If something else
  is listening, the dialog flips red immediately with
  `Local port N is already in use…` rather than the previous behavior of
  spinning forever in "Establishing…" (the AWS CLI wrapper doesn't always
  exit when session-manager-plugin can't bind). 30-second startup safety
  net covers the rare AWS-side stall on top.

- **Session rehydration on startup.** Active sessions now survive an app
  restart. On launch, AWSsist scans `~/.aws/credentials` for profiles
  carrying `aws_session_token`, validates each via STS GetCallerIdentity,
  and re-populates the Sessions tab. Entries whose credentials have
  expired since last quit are silently dropped (the file is left alone;
  only the in-memory list filters them out). Rehydrated sessions show
  `expiry — (rehydrated)` instead of a countdown — the credentials file
  doesn't carry the exact expiry timestamp, so we honestly mark it as
  unknown.

### Polish

- The Profiles list badge for rehydrated sessions renders as `session · —`.
- Tunnels rows that hit a startup error now auto-clear from the Tunnels
  tab after 8 seconds, so retry attempts don't pile up.

### No upgrade actions required

`brew upgrade --cask awssist` is the recommended path. The
`~/.aws/credentials` rehydration is transparent — sessions you started in
v0.2.1 will reappear on first launch of v0.2.2 if their tokens are still
alive.

---

## v0.2.1 — credential fix for terminal sessions · 2026-06-01

A targeted bugfix for `ExpiredTokenException` (and `config profile ()`)
errors when opening ECS exec / EC2 SSM sessions and RDS/Redis tunnels.

### The bug

"Start session" writes short-lived STS credentials into `~/.aws/credentials`
under the profile name. Once those expired (~1 hour), launching a terminal
session or tunnel passed `--profile <name>` to the AWS CLI, which found the
stale static-style entry in `~/.aws/credentials` and used it — shadowing the
SSO config in `~/.aws/config`. The SSM/KMS handshake then failed with
`ExpiredTokenException`. It affected any profile a session had been started
on, and got worse over time as more profiles accumulated stale entries.

### The fix

ECS exec, EC2 SSM, and RDS/Redis tunnels no longer pass `--profile`. Instead
AWSsist resolves **fresh** credentials through its own refresh-aware resolver
(silent SSO token refresh → `GetRoleCredentials`) and injects them as
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` env vars,
with `AWS_PROFILE` unset. The stale `~/.aws/credentials` file is never
consulted for these flows.

- Credentials are resolved in-process; if the SSO session is genuinely
  expired you get a clear in-app error *before* the terminal opens instead of
  a terminal flashing an expired-token message.
- On macOS/Linux the temp launch script self-deletes (`rm "$0"`) before
  exec, with a 15-second main-process backstop, so injected credentials don't
  linger on disk.

### Note for affected users

No action needed — the fix is automatic. If you want to tidy the stale
entries `~/.aws/credentials` accumulated, end each session from the Sessions
tab (or just delete the file; AWSsist and the AWS CLI both regenerate what
they need).

---

## v0.2.0 — EC2, cross-platform installers, themes · 2026-05-26

The second drop. v0.1.0 was the first end-to-end build; v0.2.0 broadens the
surface area (new tab, new platforms, new theme) and replaces the SSO sign-in
flow with one that actually keeps you signed in for the long haul.

### New features

- **EC2 tab** — list every running / stopped instance in the active
  profile + region with name, id, type, state, AZ, private + public IPs.
  Live search across all of those fields and tag values. Per-row **SSM**
  button opens `aws ssm start-session` in your native terminal.
- **Windows + Linux installers** built from the same macOS host. Ships
  Windows NSIS installers (x64 + arm64), a Windows portable .exe, and Linux
  AppImage (x64 + arm64). `.deb` is left to Linux hosts because of a known
  fpm bug on Apple Silicon.
- **Dark / Light / System theme** with full token-based theming — every
  surface honours the active theme; toggle in the sidebar footer or
  Settings → Appearance. Follows macOS appearance when set to "System".
- **App icon and brand artwork.** Shield mark for the Dock / Applications /
  Finder; matching dark + light wordmark logos.
- **Sign Out action** on SSO sessions — deletes the cached SSO token
  (same as `aws sso logout`) and flushes the in-memory credential cache for
  every profile that uses that session.
- **Bastion + port modal** for tunnels — proper dialog with bastion picker
  (radio list when more than one) and a real local-port input. Replaces the
  silent-no-op `window.prompt()` flow.
- **Per-instance SSM into EC2** — the same one-click terminal experience
  ECS exec already had, now for arbitrary EC2 hosts.

### Auth & sessions

- **Switched SSO sign-in from device flow to `authorization_code` + PKCE.**
  Device flow refresh tokens were short-lived and often non-renewable; PKCE
  registers the OIDC client with `grantTypes=['authorization_code', 'refresh_token']`,
  spawns a localhost HTTP listener for the OAuth callback, and exchanges
  the resulting code for a long-lived refresh token. Browser-already-signed-in
  case is one click on Allow.
- **Silent token refresh** — `ensureFreshToken` exchanges the cached refresh
  token for a new access token whenever you're within 5 minutes of expiry.
  Effective session length is now the refresh-token TTL (~90 days for the
  standard `sso:account:access` scope), not the access-token TTL (~1 hour).
- **Custom SSO credential resolver** in `src/main/aws/credentials.ts` —
  bypasses `fromIni`'s lazy-require of `@aws-sdk/credential-provider-sso`,
  which was unreliable in a bundled Electron main process. Fixes "Could not
  resolve credentials using profile" errors on otherwise-valid SSO profiles.
- **Cache file `awssistFlow` marker** distinguishes refresh-capable caches
  from legacy device-flow ones; on a successful refresh we *promote* the
  marker so even older caches upgrade themselves the first time they need
  to renew.

### Reliability

- **Tunnel teardown actually kills the SSM plugin.** Spawning with
  `detached: true` puts the `aws ssm start-session` wrapper and its
  `session-manager-plugin` grandchild into a shared process group; Stop
  signals the whole group (SIGTERM, escalating to SIGKILL after 3 s).
  Stale `session-manager-plugin` processes holding port 5432 / 6380 are
  no longer a thing.
- **Removed `node-pty` and the embedded xterm.** ECS exec and SSM both open
  the OS-native terminal now (Terminal.app on macOS, `cmd.exe`/Windows
  Terminal on Windows, the user's detected terminal on Linux). No PTY
  emulation in-app, so sessions can't freeze or desync.
- **Main-process → renderer log bridge.** `console.{log,warn,error}` in main
  is patched to also broadcast each line to the renderer; appears in
  DevTools with a `[main]` prefix. Otherwise main-process output is
  invisible in a packaged app launched via `open`.
- **Reinstall script** (`scripts/reinstall-mac.sh`, exposed as
  `npm run reinstall:mac` and `npm run build:reinstall:mac`) replaces
  `/Applications/AWSsist.app` on every dev iteration so Spotlight /
  Launchpad / ⌘-Tab always show exactly one AWSsist.

### Internal

- **Electron 33 → 42**, bundling **Node 22**. Heads off the AWS SDK
  v3 deprecation notice that kicked in for Node < 22 starting January 2027.
- **Build matrix** — `dist:mac`, `dist:win`, `dist:linux`, `dist:all`,
  plus `build:reinstall:mac` for dev. `.deb` available via `dist:linux:full`
  on Linux hosts only.
- **Renamed bundle id** to `com.awssist.app` and product name to AWSsist.
  v0.1.0 was distributed under both `AWSnator` and `AWSsist` for one build;
  this is the first build under the single canonical name end-to-end.

### Known limitations carried over from v0.1.0

- **No code signing.** macOS Gatekeeper still flags downloads as
  "damaged" — workaround `xattr -cr /Applications/AWSsist.app`. The
  electron-builder config is wired for Developer ID + notarization;
  drop the five env vars in (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) and `npm run dist:mac`
  produces a signed + notarized DMG. Tracked in our internal task list.
- **Windows installers unsigned** — SmartScreen warns on first launch.
- **Bastion auto-detection** still keys off `Name=*bastion*` tag.

### Upgrading from v0.1.0

- macOS: download the new `.dmg`, drag to Applications (replacing v0.1.0).
  Run `xattr -cr /Applications/AWSsist.app` once to clear the Gatekeeper
  quarantine flag.
- Windows / Linux: download and install the new artifact; previous version
  uninstall is optional but recommended.
- Existing SSO sessions in `~/.aws/sso/cache/*.json` will continue to work
  but won't gain refresh-token longevity until you click Sign In once on
  the SSO card (writes a new refresh-capable cache with the
  `awssistFlow: 'auth_code_pkce'` marker).

---

## v0.1.0 — first release · 2026-05-25

The initial public build. AWSsist replaces the team's collection of shell
scripts (`login.sh`, `connect_db.sh`, `connect_redis.sh`, `connect_task_shell.sh`,
etc.) with a single desktop app that talks to `~/.aws/config` directly and
opens shells / tunnels through your native terminal.

### Highlights

- **Single sign-in, every account at once.** Add your SSO start URL once,
  click Sign in, then bulk-import every account × role pair you have access
  to as profiles in `~/.aws/config` — name them how you want, no more typing
  out account IDs by hand.
- **EC2 / ECS / RDS / Redis browsers** across all profiles and regions, with
  live STS identity verification so you always know whose credentials are in
  flight.
- **Native-terminal sessions** for SSM (EC2) and ECS exec — Terminal.app on
  macOS, your DE's terminal on Linux, `cmd.exe` on Windows. No embedded
  pseudo-TTY, so sessions can't freeze or desync.
- **One-click SSM port-forwarding tunnels** for RDS (writer/reader) and
  ElastiCache (Redis/Valkey) endpoints. Auto-detects bastion EC2 hosts by
  tag and lets you pick when more than one exists.
- **Clean tunnel teardown** — Stop kills the whole `aws` + `session-manager-plugin`
  process group, so the local port is reusable immediately. No more
  orphaned listeners holding 5432/6380.
- **Cross-platform installers** built from a single macOS host: `.dmg` for
  macOS, `.exe` (NSIS installer + portable) for Windows, AppImage for Linux.
- **Dark / Light / System theme** with proper token-based theming — every
  surface honours the active theme.

### What's included

| Area | Detail |
| --- | --- |
| Auth | SSO via OIDC device-authorization flow (in-process), shared `~/.aws/sso/cache` with aws CLI / boto3 / SDKs |
| Profiles | SSO (federated), IAM User (with optional MFA), Role chain (with optional MFA + external ID); per-profile region; optional Session Alias persisted to `~/.aws/awssist.json` |
| Sessions | Short-lived STS creds written to `~/.aws/credentials` for external tools; auto-expiry tracker |
| EC2 | List, search by name/id/IP/tag, per-instance SSM session in native terminal |
| ECS | Cluster / service / task / container browser, container shell in native terminal |
| RDS | Aurora / RDS cluster listing with reader + writer endpoints |
| ElastiCache | Redis / Valkey node listing |
| Tunnels | SSM port-forwarding via bastion EC2; bastion picker modal; live status; clean teardown |
| Theme | Light / System / Dark, CSS-variable tokens |
| App icon | Shield artwork — Apple-style rounded square in Finder / Dock / Applications |

### Build matrix

| Platform | File | Arch |
| --- | --- | --- |
| macOS | `AWSsist-0.1.0-arm64.dmg` | Apple Silicon |
| Windows | `AWSsist-Setup-0.1.0-x64.exe` | x64 NSIS |
| Windows | `AWSsist-Setup-0.1.0-arm64.exe` | arm64 NSIS |
| Windows | `AWSsist-0.1.0-portable-x64.exe` | x64 portable |
| Linux | `AWSsist-0.1.0-x86_64.AppImage` | x64 |
| Linux | `AWSsist-0.1.0-arm64.AppImage` | arm64 |

### External requirements

Both runtime dependencies are detected on startup; the sidebar surfaces a
warning when either is missing.

- **AWS CLI v2** — used for SSM port-forwarding tunnels, SSM sessions, and
  ECS `execute-command`. AWSsist talks to the SDK directly for everything
  else (listing, credentials, SSO sign-in).
- **`session-manager-plugin`** — required by AWS for any `aws ssm start-session`
  invocation. Bundled separately from the aws CLI on every platform.

### Known limitations

- **No code signing.** Builds are unsigned to keep the repo portable. macOS
  Gatekeeper and Windows SmartScreen will warn on first open; users have to
  right-click → Open (macOS) or click "More info → Run anyway" (Windows).
- **`.deb` not cross-compiled.** The upstream `fpm` shipped with
  electron-builder produces invalid `.deb` archives on Apple Silicon; the
  default Linux build only ships AppImage (which works on every distro).
  Run `npm run dist:linux:full` on a Linux host if you specifically need
  `.deb`.
- **Bastion auto-detection requires a `Name=*bastion*` tag.** If your hosts
  use a different naming convention, you'll see "No bastion EC2 instances
  found" in the tunnel dialog. Workaround: rename / re-tag the host, or
  open an issue and we'll add a tag-key setting.
- **MFA-protected static profiles only get the MFA ARN written** — AWSsist
  doesn't prompt for a TOTP code yet; tools that respect `mfa_serial` will
  prompt themselves.

### Roadmap (open for prioritisation)

- AWS Console deep-link per profile (federated sign-in URL → specific
  account/role, not the SSO start page).
- Settings: customisable bastion-detection tag.
- Per-profile region override for resource tabs (currently a global region
  picker per tab).
- AWS account alias (display name) discovery from the SSO API so the
  importer can pre-fill nicer defaults.
- Apple Developer + Authenticode signing in CI for public distribution.
- Auto-update via electron-builder's `latest-*.yml` channel.
- Windows Terminal (`wt.exe`) detection on Windows for nicer in-terminal
  sessions when present.

### Acknowledgements

The script names and account-naming conventions are inherited from the
team's existing `social-api/toolbox/` collection — AWSsist is a UI on top
of that workflow, not a replacement.
