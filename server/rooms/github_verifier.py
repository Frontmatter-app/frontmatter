"""Checking a claim against GitHub, using the server's own credential.

The client tells this server what its permission on a repository is. That claim
buys a fast join and is worth nothing on its own — anybody can say anything. This
is the authority that checks it afterwards.

**Why a GitHub App and not a token.** The server must be able to ask "is this
login a collaborator on this repository, and at what level" without ever holding
a user's token, because `src/forge/ports.ts` promises that a compromised sync
server cannot write to anybody's repository and the way that promise is kept is
by never giving it the means. A GitHub App has a credential of its own, scoped by
what a repository administrator installed it on. Ours needs exactly two
permissions — `Metadata: read` and `Members: read` — and **no `Contents`**: it
cannot read a line of code and cannot write anything at all.

**The three-step dance, and why each step is cached.** Asking GitHub takes an App
JWT, then an installation token for the repository, then the permission lookup.
Done naively that is three round trips on the path of opening a document. The
installation id for a repository changes when somebody uninstalls the App, and an
installation token lasts an hour; both are cached accordingly, so the steady
state is one request.

**A failure is never a denial.** Every error path returns `None`, meaning *cannot
determine* — which leaves the claim standing and the room marked unverified. An
outage at GitHub must not lock people out of documents they can legitimately
edit; it should stop *upgrading* trust, not start withdrawing it.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass
import httpx
import jwt

from server.rooms.coordinates import RoomCoordinate
from server.rooms.verify import Claim, Verdict

logger = logging.getLogger("frontmatter.rooms")

GITHUB_API = "https://api.github.com"

#: GitHub refuses an App JWT more than ten minutes old, and clock skew between
#: this host and theirs is the usual reason a valid one is rejected. Nine
#: minutes leaves a minute of slack in the direction that matters.
_APP_JWT_TTL = 9 * 60

#: Installation tokens last an hour. Renewed early for the same reason.
_INSTALLATION_TOKEN_TTL = 50 * 60

#: How long to remember which installation covers a repository. Short enough
#: that uninstalling the App takes effect within an editing session.
_INSTALLATION_ID_TTL = 10 * 60

#: How long a negative answer is remembered, so a repository the App is not
#: installed on does not cost a round trip per document opened.
_MISS_TTL = 5 * 60


def permission_to_verdict(permission: str | None) -> Verdict:
    """GitHub's permission word for one person on one repository.

    `/collaborators/{login}/permission` answers `admin`, `write`, `read` or
    `none`, and can answer `triage` or `maintain` for the two middle roles.
    They map the same way they do in the client adapter: `triage` cannot push
    so it is read, `maintain` can so it is write. An unrecognised role is read,
    never write — the same round-down rule as everywhere else.
    """
    match (permission or "").lower():
        case "admin" | "maintain" | "write":
            return "write"
        case "none" | "":
            return "none"
        case _:
            return "read"


@dataclass
class _Cached:
    value: object
    expires_at: float

    @property
    def fresh(self) -> bool:
        return time.monotonic() < self.expires_at


class GitHubAppVerifier:
    """Answers from a GitHub App installation, or says it cannot."""

    def __init__(
        self,
        *,
        app_id: str,
        private_key: str,
        api: str = GITHUB_API,
        timeout: float = 5.0,
    ) -> None:
        self._app_id = app_id
        self._private_key = private_key
        self._api = api.rstrip("/")
        self._timeout = timeout

        self._installations: dict[str, _Cached] = {}
        self._tokens: dict[int, _Cached] = {}

    # ── credentials ──────────────────────────────────────────────────────────

    def _app_jwt(self) -> str:
        now = int(time.time())
        return jwt.encode(
            # Backdated by a minute: GitHub rejects a token whose `iat` is in
            # their future, and a host clock a few seconds fast is the single
            # most common reason App authentication fails.
            {"iat": now - 60, "exp": now + _APP_JWT_TTL, "iss": self._app_id},
            self._private_key,
            algorithm="RS256",
        )

    async def _installation_id(self, client: httpx.AsyncClient, repo: str) -> int | None:
        cached = self._installations.get(repo)
        if cached and cached.fresh:
            return cached.value  # type: ignore[return-value]

        response = await client.get(
            f"{self._api}/repos/{repo}/installation",
            headers={
                "Authorization": f"Bearer {self._app_jwt()}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            },
        )

        if response.status_code == 404:
            # The App is not installed on this repository. Remembered, so a team
            # that has not installed it does not pay a round trip per document.
            self._installations[repo] = _Cached(None, time.monotonic() + _MISS_TTL)
            return None

        if response.status_code >= 400:
            logger.warning(
                "github app: could not resolve the installation for %s (%s)",
                repo,
                response.status_code,
            )
            return None

        installation_id = response.json().get("id")
        if not isinstance(installation_id, int):
            return None

        self._installations[repo] = _Cached(
            installation_id, time.monotonic() + _INSTALLATION_ID_TTL
        )
        return installation_id

    async def _installation_token(
        self, client: httpx.AsyncClient, installation_id: int
    ) -> str | None:
        cached = self._tokens.get(installation_id)
        if cached and cached.fresh:
            return cached.value  # type: ignore[return-value]

        response = await client.post(
            f"{self._api}/app/installations/{installation_id}/access_tokens",
            headers={
                "Authorization": f"Bearer {self._app_jwt()}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            },
        )
        if response.status_code >= 400:
            logger.warning(
                "github app: could not mint an installation token (%s)", response.status_code
            )
            return None

        token = response.json().get("token")
        if not isinstance(token, str):
            return None

        self._tokens[installation_id] = _Cached(
            token, time.monotonic() + _INSTALLATION_TOKEN_TTL
        )
        return token

    # ── the port ─────────────────────────────────────────────────────────────

    async def verify(
        self, *, coordinate: RoomCoordinate, claim: Claim
    ) -> Verdict | None:
        # One App, one host. A GitHub Enterprise deployment needs its own
        # verifier pointed at its own API, and answering for it from github.com
        # would be answering about a different repository that happens to share
        # a name.
        if coordinate.provider != "github":
            return None

        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                installation_id = await self._installation_id(client, coordinate.repo)
                if installation_id is None:
                    return None

                token = await self._installation_token(client, installation_id)
                if token is None:
                    return None

                response = await client.get(
                    f"{self._api}/repos/{coordinate.repo}/collaborators/{claim.login}/permission",
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Accept": "application/vnd.github+json",
                        "X-GitHub-Api-Version": "2022-11-28",
                    },
                )

                if response.status_code == 404:
                    # GitHub answers 404 both for "no such collaborator" and for
                    # a repository this installation cannot see. The first is a
                    # real denial; the second is not ours to judge, and the
                    # installation lookup above already established we can see
                    # it — so this is the first.
                    return "none"

                if response.status_code >= 400:
                    logger.warning(
                        "github app: permission lookup for %s on %s failed (%s)",
                        claim.login,
                        coordinate.repo,
                        response.status_code,
                    )
                    return None

                return permission_to_verdict(response.json().get("permission"))

        except Exception as error:
            # Timeouts, DNS, a malformed private key. None of them is evidence
            # that this person lacks access.
            logger.warning("github app: verification failed for %s: %s", coordinate.repo, error)
            return None


async def is_public_repository(
    coordinate: RoomCoordinate, *, api: str = GITHUB_API, timeout: float = 5.0
) -> bool | None:
    """Whether anybody at all can read this repository.

    Answered unauthenticated, which is what makes it trustworthy: GitHub serves
    a public repository to a request carrying no credential and 404s a private
    one. The client is never asked, because "is this repository private" is
    exactly the question a client would have an incentive to answer wrongly —
    it is the gate on collaborating without verification.

    Returns None when it cannot be determined, which callers must treat as
    *not known to be public* rather than as public.
    """
    if coordinate.provider != "github" or coordinate.host != "github.com":
        return None

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.get(
                f"{api}/repos/{coordinate.repo}",
                headers={
                    "Accept": "application/vnd.github+json",
                    "X-GitHub-Api-Version": "2022-11-28",
                },
            )
        if response.status_code == 404:
            return False
        if response.status_code >= 400:
            return None
        return response.json().get("private") is False
    except Exception as error:
        logger.warning("could not determine visibility of %s: %s", coordinate.repo, error)
        return None


def load_private_key(raw: str | None, path: str | None) -> str | None:
    """The App's signing key, from an environment variable or a file.

    Both, because neither alone is comfortable: a PEM has newlines that most
    environment plumbing mangles, and a file needs somewhere to put it. The
    variable accepts `\\n` escapes, which is the convention every hosting
    platform's secret field expects.
    """
    if path:
        try:
            with open(path, encoding="utf-8") as handle:
                return handle.read()
        except OSError as error:
            logger.error("could not read the GitHub App private key at %s: %s", path, error)
            return None

    if not raw:
        return None
    return raw.replace("\\n", "\n")
