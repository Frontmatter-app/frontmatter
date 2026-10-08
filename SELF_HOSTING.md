# Self-hosting Frontmatter Sync

Frontmatter Sync is the collaboration server. It is one process with no cloud
dependencies: accounts, live editing sessions, and snapshots. Nothing else.

**You do not need it to use Frontmatter.** Writing, the draft/write/revise
workflow, prose linting, git, and publishing all work offline with no account.
A server is only needed for real-time collaboration.

## Quick start

```bash
git clone --recursive https://github.com/frontmatter-app/frontmatter.git
cd frontmatter
docker compose up
```

That is the whole setup. No Firebase project, no object storage, no identity
provider, no SMTP. Then in Frontmatter: **Settings → Account → Server URL** →
`http://localhost:8000`, and create an account.

Verify it independently at any time:

```bash
./scripts/verify-server.sh http://localhost:8000
```

This registers an account, signs in, opens two websockets, and checks that what
one peer writes reaches the other. It is the same script CI runs against the
built image.

## Before exposing it to a network

Two settings matter more than the rest.

**Set `FM_SECRET_KEY`.** Without it a random key is generated per boot, so every
restart signs everyone out, and two replicas reject each other's tokens. The
server warns about this on startup.

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

**Terminate TLS.** The websocket carries document content and bearer tokens. Put
Caddy or nginx in front and use `wss://`. A one-line Caddyfile:

```
sync.example.com {
    reverse_proxy localhost:8000
}
```

Then set `FM_PUBLIC_URL=https://sync.example.com` so password-reset links point
somewhere real, and `FM_CORS_ORIGINS` to your actual origins rather than `*`.

## Configuration

Every option is an environment variable prefixed `FM_`.

### Identity

| Variable | Default | Notes |
|---|---|---|
| `FM_IDENTITY` | `builtin` | `builtin`, `oidc`, or `forge` |
| `FM_ALLOW_REGISTRATION` | `true` | Set `false` after creating your accounts to close signups |
| `FM_REQUIRE_EMAIL_VERIFICATION` | `false` | Turn on only once mail works, or nobody can confirm an address |
| `FM_GITHUB_CLIENT_ID` | — | Offer "Continue with GitHub". Callback: `${FM_PUBLIC_URL}/auth/forge/github/callback` |
| `FM_GITHUB_CLIENT_SECRET` | — | Set both, or neither — the app hides the button unless the server reports it |
| `FM_ACCESS_TOKEN_LIFETIME_SECONDS` | `3600` | Short on purpose: a JWT cannot be revoked before it expires |
| `FM_REFRESH_TOKEN_LIFETIME_SECONDS` | `5184000` | Long on purpose: this one is stored, rotated on use, and revocable |

Signing in with GitHub asks for `read:user` and `user:email` and nothing more — it
cannot read code and cannot write. The credential that commits to repositories is
issued to the desktop app by its own device flow and is held in the operating
system keychain; it never reaches this server. That is what makes the threat model
below true rather than aspirational.
| `FM_SECRET_KEY` | random per boot | **Set this.** Signs session tokens |
| `FM_ACCESS_TOKEN_LIFETIME_SECONDS` | `604800` | Seven days |

`builtin` handles accounts in-process — signup, login, verification, password
reset — with no external service. It is a library, not a second container.

### Storage

| Variable | Default | Notes |
|---|---|---|
| `FM_DATABASE_URL` | SQLite at `/data/frontmatter.db` | Postgres: uncomment `asyncpg` in `server/requirements.txt` and use `postgresql+asyncpg://…` |
| `FM_SNAPSHOT_STORE` | `filesystem` | or `s3` |
| `FM_SNAPSHOT_PATH` | `/data/snapshots` | |
| `FM_S3_BUCKET`, `FM_S3_ENDPOINT_URL`, `FM_S3_ACCESS_KEY_ID`, `FM_S3_SECRET_ACCESS_KEY` | — | Any S3-compatible store: AWS, R2, MinIO |

SQLite is genuinely fine for a team. The database holds accounts and session
metadata — **not documents**, which are files in your git repository.

### Mail

| Variable | Default | Notes |
|---|---|---|
| `FM_MAILER` | `console` | Prints mail to the container log |
| `FM_SMTP_HOST`, `FM_SMTP_PORT`, `FM_SMTP_USERNAME`, `FM_SMTP_PASSWORD` | — | |
| `FM_MAIL_FROM` | `Frontmatter <noreply@localhost>` | |

`console` exists so a first boot can complete a password reset before SMTP is
configured. Read the link out of `docker compose logs server`.

## What to back up

The `/data` volume. It holds accounts and the snapshots of anything edited but
not yet committed to git — the durability boundary for in-flight work.

Your documents are not here. They are files in your repository.

## What this server holds, and what it never has

Worth stating plainly and accurately, because it shapes the threat model. Two of
these used to say "never", and collaboration made that untrue.

**It never has:**

- **Git credentials.** Commits are made by the desktop app using credentials in
  your operating system keychain. A compromised server cannot write to your
  repositories, and cannot read a repository nobody has opened on it.

**It does hold, while a document is being edited together:**

- **Live document state**, in memory and in snapshots on disk. A room is the
  document's text; the snapshot is what the next reader loads after a restart.
  For a private repository that means plaintext of files the server has no other
  business knowing. It is deleted when the room is evicted.
- **Room assets**, temporarily. An image pasted mid-session reaches the other
  people in the room through this server, because committing it first would take
  several seconds and is impossible for a collaborator with read access. The
  repository is still the durable copy; these expire after seven days
  (`server/rooms/blobs.py`).

The system of record is still git, and a clone is still complete on its own. But
a compromised server can read and alter documents being *actively edited on it*,
can read assets exchanged in those sessions, and can impersonate accounts. It
cannot reach your repository history.

## Verifying who may open a document

When somebody opens a shared document, their app tells this server what its
permission on that repository is. That claim makes joining fast — no round trip
to GitHub while the socket is opening — and on its own it is worth nothing,
because a client can say whatever it likes. Something has to check it.

**Install the Frontmatter GitHub App on the repositories you collaborate on.**
It needs two permissions and no more:

| Permission | Why |
|---|---|
| `Metadata: read` | To see that the repository exists |
| `Members: read` | To answer "is this login a collaborator, and at what level" |

It deliberately has **no `Contents` permission**: it cannot read a line of your
code, and it cannot write anything at all. That is a different and much smaller
grant than the OAuth app used for signing in, which is itself different from the
token the desktop app uses to commit. Three credentials, three blast radii.

```
FM_GITHUB_APP_ID=123456
FM_GITHUB_APP_PRIVATE_KEY_PATH=/run/secrets/frontmatter-app.pem
# or, for a platform whose secret fields are single-line:
FM_GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----"
```

**A verifier can only lower access, never raise it.** If it says somebody has
read where they claimed write, they get read. If it cannot reach GitHub, the
claim stands and the room is reported to everyone in it as *unverified* — an
outage should stop the server trusting more, not start throwing people out.

### GitLab

GitLab has no installable App, so the credential is a token. Use a **group
access token**, which is the closest equivalent: scoped to one group and every
project beneath it, created by a group owner, revocable in one click, and
belonging to no human. A project access token works for a single project. A bot
user's personal token works too and is the worst of the three, because it is
scoped to everything that account can see.

**Give it `read_api` and nothing else** — the same restraint as declining
`Contents` on the GitHub App, and for the same reason: this server cannot write
to your repositories because it does not hold a credential that could. A token
with `api` scope breaks that.

The token also has to be a member of the projects it answers about, at Reporter
or above. It is answering "what is this person's access level here", which is a
question only a member can ask.

```
FM_GITLAB_TOKEN=glpat-xxxxxxxxxxxxxxxxxxxx
FM_GITLAB_HOST=gitlab.com          # or your own instance
```

`FM_GITLAB_HOST` is checked against the room's coordinate, so a `gitlab.com`
token never answers about a self-hosted project that happens to share a path —
and a client cannot use a coordinate to aim this server's outbound requests at
a host of its choosing.

Configure both forges, one, or neither. They compose: each declines every
coordinate outside its own forge and host, so at most one of them has an opinion
about any given room.

Access levels map as they do everywhere else in Frontmatter — Developer (30) and
above can write, Reporter (20) and Guest (10) read, Minimal Access (5) and no
membership are refused.

### Without a verifier

Public repositories still work: there is nothing to protect, since anybody can
read them already. **Private repositories are refused**, because with nothing
able to confirm access, any account on this server could claim write access to
a private repository it has merely heard the name of and be handed the live
session — contents included.

If every account on your server is already trusted with every repository — a
single team on a private network, say — you can say so:

```
FM_ALLOW_UNVERIFIED_PRIVATE_ROOMS=true
```

The startup log tells you which of the three states you are in.

## Permissions

A repository can carry `.frontmatter/permissions.toml`, which narrows what
Frontmatter's interface offers:

```toml
[defaults]
delete_files = false

[[rules]]
paths = ["handbook/**"]
write = false
```

**Rules may only restrict, never grant.** Your access is whatever the git
provider says it is — that ceiling is enforced by the provider and by this
server, and no file can raise it. A rule can say "nobody edits the handbook
directly"; it cannot hand somebody write access they do not have.

**Version 1 of this is client-enforced.** It shapes the app's interface for
people using Frontmatter. Somebody using `git` directly is bound by the
provider's answer and by nothing in this file. Treat it as a coordination tool
for a team that has agreed to it, not as a security boundary.

## Scaling

The server runs **one worker on purpose**. Rooms hold their Yjs document in
process memory, so every peer of a document must land in the same process — a
second worker would put two editors of one file in processes that never exchange
updates.

For a team this is not a constraint worth engineering around: a room is cheap
and idle rooms are evicted. Going beyond one process needs per-room affinity or
shared pub/sub, and the snapshot ownership rules change with it.

## Upgrading

```bash
git pull --recurse-submodules
docker compose up -d --build
```

**Schema changes are applied on boot, by Alembic.** There is no second command
to run: the server brings the database to the current revision during startup
and refuses to serve if it cannot. That is safe because the server is one
process by design (see *Scaling*).

The first upgrade past this release adopts your existing database rather than
touching it. Earlier versions built their schema with `create_all` and never
recorded a version, so the initial migration checks for each table before
creating it — your accounts, sessions and linked identities are left exactly
where they are.

Back up `/data` before upgrading, as always. To see what a release will do
before running it:

```bash
alembic -c server/alembic.ini upgrade head --sql
```

That renders the DDL without connecting to anything. Because it cannot inspect
your database, it assumes an empty one and prints the full schema — read it as
"what a new deployment gets", not as a diff against yours.

Rolling back one revision, if you ever need to:

```bash
alembic -c server/alembic.ini downgrade -1
```

## Troubleshooting

**Container restarts on boot.** `docker compose logs server`. A malformed `FM_`
value is the usual cause — the server fails loudly rather than starting with a
setting it could not parse.

**Editors do not see each other.** Both must point at the same server and be
signed in. Check `curl http://your-server/health` reports a room count above
zero while a document is open.

**Password reset link goes to localhost.** Set `FM_PUBLIC_URL`.

**"No collaboration server is configured."** The app has no server URL. Settings
→ Account. This is not an error state — it is what running Frontmatter standalone
looks like.
