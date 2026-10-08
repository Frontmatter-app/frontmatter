"""Checking a claim against GitLab, using the server's own credential.

The GitHub counterpart of this module is `github_verifier.py`, and the shape is
deliberately the same: resolve the project, resolve the person, ask what they
may do, and treat every failure as *cannot determine* rather than as a denial.
What differs is the credential, because GitLab has no equivalent of a GitHub
App.

**Why a token, and which one.** There is no installable identity on GitLab that
a project owner grants and a server assumes. The nearest thing is a **group
access token** — a credential scoped to one group and every project beneath it,
created by a group owner, revocable in one click, and belonging to no human. A
project access token works for a single project; a bot user's personal token
works too and is the worst of the three, because it is scoped to everything that
account can see.

Whichever is used, it needs **`read_api` and nothing else**. That is the same
promise the GitHub App keeps by declining `Contents`: this server cannot write
to anybody's repository, because it does not hold a credential that could. A
token with `api` scope would break that promise, so the startup log names the
scope and `SELF_HOSTING.md` says it twice.

**One token, one host.** A verifier answers only for the host it was configured
with. A `gitlab.com` token knows nothing about a project on a self-hosted
instance that happens to share a path, and answering for it would be answering
about a different repository. It is also what keeps a coordinate from steering
this server's outbound requests: the host is checked against configuration, not
taken from the client.

**A failure is never a denial.** Every error path returns `None`. An outage at
GitLab must stop this server *upgrading* trust, not start withdrawing it.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from urllib.parse import quote

import httpx

from server.rooms.coordinates import RoomCoordinate
from server.rooms.verify import Claim, Verdict

logger = logging.getLogger("frontmatter.rooms")

GITLAB_HOST = "gitlab.com"

#: How long to remember a project's numeric id, and a login's numeric user id.
#: Both are stable for the life of the object; the cache exists so that opening
#: ten documents in a repository is not thirty requests.
_ID_TTL = 10 * 60

#: How long a negative answer is remembered, so a project this token cannot see
#: does not cost a round trip per document opened.
_MISS_TTL = 5 * 60


def access_level_to_verdict(level: int | None) -> Verdict:
    """GitLab's number for one person on one project, as a verdict.

    The levels are 50 (owner), 40 (maintainer), 30 (developer), 20 (reporter),
    10 (guest) and 5 (minimal access). The boundaries:

      * **30 and above can push**, so they are `write`. Above 50 is not a level
        GitLab defines, but rounding an unknown *high* number down to write
        rather than up costs nothing, since write is already the ceiling.
      * **10 and 20 are `read`**, not `none`. Reporter can read code outright.
        Guest cannot by default — but a GitLab 16.7+ custom role can grant a
        Guest `read_code`, and this endpoint does not report custom roles. So
        the choice is between occasionally granting read to a Guest who cannot
        use it, and locking out a reader who was legitimately entitled. This
        design takes the first every time; that is the same instinct that makes
        an error mean "cannot determine".
      * **5 and 0 are `none`.** Minimal Access is explicitly "a member of the
        group, with access to nothing in it", so reading it as any kind of
        access would be reading it backwards.

    None means no membership row at all, which is a real answer rather than a
    failure — the caller distinguishes the two by getting `None` back from
    `verify` instead.
    """
    if level is None:
        return "none"
    if level >= 30:
        return "write"
    if level >= 10:
        return "read"
    return "none"


def project_id(repo: str) -> str:
    """`acme/docs` → `acme%2Fdocs`.

    Required in every project path segment. Getting it wrong does not 404
    cleanly — an unencoded slash routes to a different endpoint entirely.
    """
    return quote(repo, safe="")


@dataclass
class _Cached:
    value: object
    expires_at: float

    @property
    def fresh(self) -> bool:
        return time.monotonic() < self.expires_at


class GitLabTokenVerifier:
    """Answers from a GitLab token, or says it cannot."""

    def __init__(
        self,
        *,
        token: str,
        host: str = GITLAB_HOST,
        timeout: float = 5.0,
    ) -> None:
        self._token = token
        self._host = host.lower().removeprefix("www.")
        self._api = f"https://{self._host}/api/v4"
        self._timeout = timeout

        self._projects: dict[str, _Cached] = {}
        self._users: dict[str, _Cached] = {}

    @property
    def _headers(self) -> dict[str, str]:
        # `Authorization: Bearer` rather than `PRIVATE-TOKEN`, because it is the
        # one header that works for a personal token, a project access token and
        # a group access token alike.
        return {"Authorization": f"Bearer {self._token}", "Accept": "application/json"}

    # ── resolution ───────────────────────────────────────────────────────────

    async def _visible_project(self, client: httpx.AsyncClient, repo: str) -> int | None:
        """The project's id, which doubles as "this token can see it".

        Both facts are needed, and one request settles them. Without the
        visibility half, the 404 from the membership lookup below would be
        ambiguous — "not a member" and "not a project I can see" arrive
        identically — and reading the second as the first would turn a
        misconfigured token into a wave of denials.
        """
        cached = self._projects.get(repo)
        if cached and cached.fresh:
            return cached.value  # type: ignore[return-value]

        response = await client.get(
            f"{self._api}/projects/{project_id(repo)}", headers=self._headers
        )

        if response.status_code in (403, 404):
            # This token is not on the project. Remembered, so a group that has
            # not added it does not pay a round trip per document.
            self._projects[repo] = _Cached(None, time.monotonic() + _MISS_TTL)
            return None

        if response.status_code >= 400:
            logger.warning(
                "gitlab: could not resolve the project %s (%s)", repo, response.status_code
            )
            return None

        identifier = response.json().get("id")
        if not isinstance(identifier, int):
            return None

        self._projects[repo] = _Cached(identifier, time.monotonic() + _ID_TTL)
        return identifier

    async def _user_id(self, client: httpx.AsyncClient, claim: Claim) -> int | None:
        """The person's numeric id, which is what the members API is keyed by.

        Taken from the claim when the client supplied one — it comes from the
        linked forge identity, so it costs nothing and cannot be wrong in a
        useful direction: an id that names somebody else simply returns that
        person's access level, which is then applied to *this* session and can
        only lower it. Falling back to a username lookup keeps the verifier
        working for a client that never linked an identity.
        """
        if claim.external_id and claim.external_id.isdigit():
            return int(claim.external_id)

        login = claim.login.lower()
        cached = self._users.get(login)
        if cached and cached.fresh:
            return cached.value  # type: ignore[return-value]

        response = await client.get(
            f"{self._api}/users",
            params={"username": login},
            headers=self._headers,
        )
        if response.status_code >= 400:
            logger.warning("gitlab: user lookup for %s failed (%s)", login, response.status_code)
            return None

        users = response.json()
        if not isinstance(users, list) or not users:
            # No such account. Cached as a miss rather than returned as a
            # denial: a login this instance has never heard of is not evidence
            # about who may edit the project.
            self._users[login] = _Cached(None, time.monotonic() + _MISS_TTL)
            return None

        identifier = users[0].get("id")
        if not isinstance(identifier, int):
            return None

        self._users[login] = _Cached(identifier, time.monotonic() + _ID_TTL)
        return identifier

    # ── the port ─────────────────────────────────────────────────────────────

    async def verify(self, *, coordinate: RoomCoordinate, claim: Claim) -> Verdict | None:
        if coordinate.provider != "gitlab" or coordinate.host != self._host:
            return None

        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                if await self._visible_project(client, coordinate.repo) is None:
                    return None

                user_id = await self._user_id(client, claim)
                if user_id is None:
                    return None

                # `members/all` rather than `members`: it includes membership
                # inherited from the group and any ancestor of it, which is how
                # most people actually have access to most projects. `members`
                # alone would deny every one of them.
                response = await client.get(
                    f"{self._api}/projects/{project_id(coordinate.repo)}/members/all/{user_id}",
                    headers=self._headers,
                )

                if response.status_code == 404:
                    # No membership row, on a project this token can see. That
                    # is a fact rather than a failure, which is exactly why the
                    # visibility lookup above had to come first.
                    return "none"

                if response.status_code >= 400:
                    logger.warning(
                        "gitlab: membership lookup for %s on %s failed (%s)",
                        claim.login,
                        coordinate.repo,
                        response.status_code,
                    )
                    return None

                level = response.json().get("access_level")
                return access_level_to_verdict(level if isinstance(level, int) else None)

        except Exception as error:
            # Timeouts, DNS, a token revoked mid-flight. None of them is
            # evidence that this person lacks access.
            logger.warning("gitlab: verification failed for %s: %s", coordinate.repo, error)
            return None


async def is_public_project(
    coordinate: RoomCoordinate, *, host: str = GITLAB_HOST, timeout: float = 5.0
) -> bool | None:
    """Whether anybody at all can read this project.

    Asked unauthenticated, for the same reason the GitHub version is: GitLab
    serves a public project to a request carrying no credential and 404s
    anything else. The client is never asked, because "is this repository
    private" is precisely the question a client has an incentive to answer
    wrongly.

    Note that **internal** counts as not public. An internal project is readable
    by any signed-in user of that GitLab instance, which is not the same set as
    the accounts on this server, so it gets the private treatment.

    The host is checked against configuration rather than taken from the
    coordinate. A client that could name the host could otherwise aim this
    server's outbound requests at anything it liked.

    Returns None when it cannot be determined, which callers must treat as *not
    known to be public* rather than as public.
    """
    host = host.lower().removeprefix("www.")
    if coordinate.provider != "gitlab" or coordinate.host != host:
        return None

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.get(
                f"https://{host}/api/v4/projects/{project_id(coordinate.repo)}",
                headers={"Accept": "application/json"},
            )
        if response.status_code in (403, 404):
            return False
        if response.status_code >= 400:
            return None
        return response.json().get("visibility") == "public"
    except Exception as error:
        logger.warning("could not determine visibility of %s: %s", coordinate.repo, error)
        return None
