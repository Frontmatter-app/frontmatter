"""Checking claims, and refusing to guess.

Two things are under test. The **verifier** turns GitHub's answer into a verdict,
and every one of its failure paths must produce "cannot determine" rather than a
denial — an outage at GitHub must not throw people out of documents they can
legitimately edit. The **gate** refuses to open a shared session for a private
repository nothing can vouch for, which is the one case the optimistic-join
design cannot absorb on its own.
"""
from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import get_settings
from server.rooms import github_verifier, gitlab_verifier
from server.rooms.coordinates import canonicalize
from server.rooms.github_verifier import (
    GitHubAppVerifier,
    is_public_repository,
    load_private_key,
    permission_to_verdict,
)
from server.rooms.gitlab_verifier import (
    GitLabTokenVerifier,
    access_level_to_verdict,
    is_public_project,
    project_id,
)
from server.rooms.verify import (
    ChainVerifier,
    Claim,
    NullVerifier,
    apply_verdict,
    set_repo_verifier,
)

# A throwaway RSA key, generated for this file. Signing has to actually work —
# a fake key would test the mock rather than the JWT.
_PRIVATE_KEY = None


def private_key() -> str:
    global _PRIVATE_KEY
    if _PRIVATE_KEY is None:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import rsa

        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        _PRIVATE_KEY = key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        ).decode()
    return _PRIVATE_KEY


COORDINATE = canonicalize(
    provider="github", host="github.com", repo="acme/handbook", branch="main", path="a.md"
)
CLAIM = Claim(permission="write", login="ada")


class TestPermissionMapping:
    """GitHub's word for one person on one repository, as a verdict."""

    def test_write_roles_map_to_write(self) -> None:
        for role in ("admin", "maintain", "write"):
            assert permission_to_verdict(role) == "write"

    def test_read_roles_map_to_read(self) -> None:
        # `triage` cannot push, so it is read — the same round-down rule the
        # client adapter uses.
        for role in ("read", "triage"):
            assert permission_to_verdict(role) == "read"

    def test_no_access_maps_to_none(self) -> None:
        assert permission_to_verdict("none") == "none"
        assert permission_to_verdict("") == "none"
        assert permission_to_verdict(None) == "none"

    def test_an_unknown_role_rounds_down(self) -> None:
        # A custom organisation role nobody here has heard of. Guessing upward
        # would hand somebody write access on the strength of a word.
        assert permission_to_verdict("release-manager") == "read"


class TestApplyVerdict:
    """The asymmetry that is the whole security property."""

    def test_an_unavailable_verifier_leaves_the_claim_standing(self) -> None:
        assert apply_verdict("write", None) == "write"

    def test_a_verdict_can_lower_a_claim(self) -> None:
        assert apply_verdict("write", "read") == "read"

    def test_a_verdict_can_revoke_a_claim(self) -> None:
        assert apply_verdict("write", "none") == "none"

    def test_a_verdict_can_never_raise_a_claim(self) -> None:
        # Somebody who asked for read does not become a writer because the
        # verifier says they could have been.
        assert apply_verdict("read", "write") == "read"


@pytest.mark.anyio
class TestGitHubAppVerifier:
    async def test_it_reports_the_permission_github_gives(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path.endswith("/installation"):
                return httpx.Response(200, json={"id": 42})
            if "access_tokens" in request.url.path:
                return httpx.Response(201, json={"token": "ghs_installation"})
            assert request.url.path == "/repos/acme/handbook/collaborators/ada/permission"
            assert request.headers["Authorization"] == "Bearer ghs_installation"
            return httpx.Response(200, json={"permission": "write"})

        verifier = GitHubAppVerifier(app_id="1234", private_key=private_key())
        _route(monkeypatch, handler)

        assert await verifier.verify(coordinate=COORDINATE, claim=CLAIM) == "write"

    async def test_a_stranger_is_denied(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path.endswith("/installation"):
                return httpx.Response(200, json={"id": 42})
            if "access_tokens" in request.url.path:
                return httpx.Response(201, json={"token": "ghs_installation"})
            return httpx.Response(200, json={"permission": "none"})

        verifier = GitHubAppVerifier(app_id="1234", private_key=private_key())
        _route(monkeypatch, handler)

        assert await verifier.verify(coordinate=COORDINATE, claim=CLAIM) == "none"

    async def test_an_uninstalled_app_cannot_determine(self, monkeypatch) -> None:
        # Not a denial. The App simply has not been installed on this
        # repository, which says nothing about who may edit it.
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(404, json={"message": "Not Found"})

        verifier = GitHubAppVerifier(app_id="1234", private_key=private_key())
        _route(monkeypatch, handler)

        assert await verifier.verify(coordinate=COORDINATE, claim=CLAIM) is None

    async def test_an_outage_cannot_determine(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(500, json={"message": "boom"})

        verifier = GitHubAppVerifier(app_id="1234", private_key=private_key())
        _route(monkeypatch, handler)

        assert await verifier.verify(coordinate=COORDINATE, claim=CLAIM) is None

    async def test_a_network_failure_cannot_determine(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("no route to host")

        verifier = GitHubAppVerifier(app_id="1234", private_key=private_key())
        _route(monkeypatch, handler)

        assert await verifier.verify(coordinate=COORDINATE, claim=CLAIM) is None

    async def test_it_declines_to_answer_for_another_provider(self, monkeypatch) -> None:
        # A GitHub App knows nothing about a GitLab project that happens to
        # share a name.
        gitlab = canonicalize(
            provider="gitlab", host="gitlab.com", repo="acme/handbook", branch="main", path="a.md"
        )
        verifier = GitHubAppVerifier(app_id="1234", private_key=private_key())
        assert await verifier.verify(coordinate=gitlab, claim=CLAIM) is None

    async def test_the_installation_is_looked_up_once(self, monkeypatch) -> None:
        calls = {"installation": 0, "token": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path.endswith("/installation"):
                calls["installation"] += 1
                return httpx.Response(200, json={"id": 42})
            if "access_tokens" in request.url.path:
                calls["token"] += 1
                return httpx.Response(201, json={"token": "ghs_installation"})
            return httpx.Response(200, json={"permission": "read"})

        verifier = GitHubAppVerifier(app_id="1234", private_key=private_key())
        _route(monkeypatch, handler)

        for _ in range(3):
            await verifier.verify(coordinate=COORDINATE, claim=CLAIM)

        # Otherwise opening ten documents in a repository is thirty requests.
        assert calls["installation"] == 1
        assert calls["token"] == 1


@pytest.mark.anyio
class TestVisibility:
    async def test_a_public_repository_is_public(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            # Asked with no credential, which is what makes the answer mean
            # something: GitHub serves a public repository to anybody.
            assert "Authorization" not in request.headers
            return httpx.Response(200, json={"private": False})

        _route(monkeypatch, handler)
        assert await is_public_repository(COORDINATE) is True

    async def test_a_private_repository_is_not(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(404, json={"message": "Not Found"})

        _route(monkeypatch, handler)
        assert await is_public_repository(COORDINATE) is False

    async def test_an_outage_is_unknown_rather_than_public(self, monkeypatch) -> None:
        # The direction matters: "unknown" must not open the gate.
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(503)

        _route(monkeypatch, handler)
        assert await is_public_repository(COORDINATE) is None

    async def test_another_host_is_unknown(self, monkeypatch) -> None:
        enterprise = canonicalize(
            provider="github", host="github.acme.com", repo="a/b", branch="main", path="a.md"
        )
        assert await is_public_repository(enterprise) is None


class TestPrivateKeyLoading:
    def test_it_unescapes_a_single_line_variable(self) -> None:
        # Every secret field on every hosting platform stores a PEM this way.
        assert load_private_key("-----BEGIN-----\\nabc\\n-----END-----", None) == (
            "-----BEGIN-----\nabc\n-----END-----"
        )

    def test_it_reads_a_file(self, tmp_path) -> None:
        path = tmp_path / "key.pem"
        path.write_text("-----BEGIN-----\nabc\n-----END-----")
        assert load_private_key(None, str(path)) == "-----BEGIN-----\nabc\n-----END-----"

    def test_a_missing_file_is_not_fatal(self, tmp_path) -> None:
        # Logged and refused, so the server starts with verification off rather
        # than not starting at all.
        assert load_private_key(None, str(tmp_path / "absent.pem")) is None

    def test_nothing_configured_is_nothing(self) -> None:
        assert load_private_key(None, None) is None


def _route(monkeypatch, handler, module=github_verifier) -> None:
    """Points every `httpx.AsyncClient` in `module` at `handler`.

    `module` reads as a per-module patch and is not one: every verifier imports
    the same `httpx`, so this rebinds `httpx.AsyncClient` globally and a second
    call replaces the first rather than adding to it. A test that needs both
    forges answering at once routes on the request instead — see `_by_host`.
    """
    transport = httpx.MockTransport(handler)
    original = httpx.AsyncClient

    def patched(*args, **kwargs):
        kwargs["transport"] = transport
        return original(*args, **kwargs)

    monkeypatch.setattr(module.httpx, "AsyncClient", patched)


def _raw_path(request: httpx.Request) -> str:
    """The path as it went on the wire, `%2F` intact.

    `request.url.path` percent-*decodes*, so a project id asserted through it
    would pass whether or not the encoding the GitLab API requires was ever
    applied.
    """
    return request.url.raw_path.decode().split("?")[0]


GITLAB_COORDINATE = canonicalize(
    provider="gitlab", host="gitlab.com", repo="acme/handbook", branch="main", path="a.md"
)


class TestGitLabAccessLevels:
    """GitLab's number for one person on one project, as a verdict."""

    def test_developer_and_above_can_write(self) -> None:
        for level in (30, 40, 50):
            assert access_level_to_verdict(level) == "write"

    def test_guest_and_reporter_can_read(self) -> None:
        # Reporter outright; Guest because a 16.7+ custom role can grant one
        # `read_code` and this endpoint does not report custom roles. Locking
        # out a reader who was entitled is the worse of the two errors.
        for level in (10, 20):
            assert access_level_to_verdict(level) == "read"

    def test_minimal_access_is_no_access(self) -> None:
        # "A member of the group, with access to nothing in it." Reading that
        # as any kind of access would be reading it backwards.
        assert access_level_to_verdict(5) == "none"
        assert access_level_to_verdict(0) == "none"

    def test_no_membership_is_none(self) -> None:
        assert access_level_to_verdict(None) == "none"

    def test_an_unknown_high_level_rounds_down_to_write(self) -> None:
        # Write is already the ceiling, so there is nothing above it to round
        # up into.
        assert access_level_to_verdict(60) == "write"


class TestProjectEncoding:
    def test_a_path_becomes_one_segment(self) -> None:
        # An unencoded slash does not 404 cleanly — it routes somewhere else
        # entirely.
        assert project_id("acme/docs") == "acme%2Fdocs"

    def test_a_subgroup_encodes_every_slash(self) -> None:
        assert project_id("acme/team/docs") == "acme%2Fteam%2Fdocs"


@pytest.mark.anyio
class TestGitLabTokenVerifier:
    def _handler(self, *, project=200, member=None, members_status=200):
        def handler(request: httpx.Request) -> httpx.Response:
            path = _raw_path(request)
            if "/members/all/" in path:
                if members_status != 200:
                    return httpx.Response(members_status, json={"message": "404 Not found"})
                return httpx.Response(200, json={"access_level": member})
            if path.startswith("/api/v4/users"):
                return httpx.Response(200, json=[{"id": 7, "username": "ada"}])
            # The slash has to survive as `%2F`. Unencoded it does not 404
            # cleanly — it routes to a different endpoint entirely.
            assert path == "/api/v4/projects/acme%2Fhandbook"
            if project != 200:
                return httpx.Response(project, json={"message": "boom"})
            return httpx.Response(200, json={"id": 99, "visibility": "private"})

        return handler

    async def test_it_reports_the_level_gitlab_gives(self, monkeypatch) -> None:
        _route(monkeypatch, self._handler(member=30), gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM) == "write"

    async def test_a_reporter_is_lowered_to_read(self, monkeypatch) -> None:
        _route(monkeypatch, self._handler(member=20), gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM) == "read"

    async def test_a_stranger_is_denied(self, monkeypatch) -> None:
        # No membership row, on a project the token *can* see. That is a fact,
        # which is exactly why the project lookup has to come first.
        _route(monkeypatch, self._handler(members_status=404), gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM) == "none"

    async def test_a_project_the_token_cannot_see_is_undetermined(self, monkeypatch) -> None:
        # The misconfiguration case. Read as a denial it would deny everybody
        # on the project at once.
        _route(monkeypatch, self._handler(project=404), gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM) is None

    async def test_an_outage_cannot_determine(self, monkeypatch) -> None:
        _route(monkeypatch, lambda request: httpx.Response(500), gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM) is None

    async def test_a_network_failure_cannot_determine(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("no route to host")

        _route(monkeypatch, handler, gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM) is None

    async def test_it_declines_another_provider(self, monkeypatch) -> None:
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=COORDINATE, claim=CLAIM) is None

    async def test_it_declines_another_host(self, monkeypatch) -> None:
        # A gitlab.com token knows nothing about a self-hosted project that
        # happens to share a path. It is also what stops a coordinate steering
        # this server's outbound requests.
        self_hosted = canonicalize(
            provider="gitlab", host="git.acme.com", repo="acme/handbook", branch="main", path="a.md"
        )
        verifier = GitLabTokenVerifier(token="glpat-x")
        assert await verifier.verify(coordinate=self_hosted, claim=CLAIM) is None

    async def test_a_linked_identity_skips_the_user_lookup(self, monkeypatch) -> None:
        seen: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request.url.path)
            if "/members/all/" in request.url.path:
                return httpx.Response(200, json={"access_level": 40})
            return httpx.Response(200, json={"id": 99})

        _route(monkeypatch, handler, gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        claim = Claim(permission="write", login="ada", external_id="7")

        assert await verifier.verify(coordinate=GITLAB_COORDINATE, claim=claim) == "write"
        assert not any(path.startswith("/api/v4/users") for path in seen)
        assert seen[-1].endswith("/members/all/7")

    async def test_the_project_and_user_are_looked_up_once(self, monkeypatch) -> None:
        calls = {"project": 0, "user": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            if "/members/all/" in request.url.path:
                return httpx.Response(200, json={"access_level": 30})
            if request.url.path.startswith("/api/v4/users"):
                calls["user"] += 1
                return httpx.Response(200, json=[{"id": 7}])
            calls["project"] += 1
            return httpx.Response(200, json={"id": 99})

        _route(monkeypatch, handler, gitlab_verifier)
        verifier = GitLabTokenVerifier(token="glpat-x")
        for _ in range(3):
            await verifier.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM)

        # Otherwise opening ten documents in a project is thirty requests.
        assert calls == {"project": 1, "user": 1}


@pytest.mark.anyio
class TestGitLabVisibility:
    async def test_a_public_project_is_public(self, monkeypatch) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            assert "Authorization" not in request.headers
            return httpx.Response(200, json={"visibility": "public"})

        _route(monkeypatch, handler, gitlab_verifier)
        assert await is_public_project(GITLAB_COORDINATE) is True

    async def test_an_internal_project_is_not_public(self, monkeypatch) -> None:
        # Internal means "any signed-in user of that instance", which is not the
        # same set as the accounts on this server.
        _route(
            monkeypatch,
            lambda request: httpx.Response(200, json={"visibility": "internal"}),
            gitlab_verifier,
        )
        assert await is_public_project(GITLAB_COORDINATE) is False

    async def test_a_private_project_is_not(self, monkeypatch) -> None:
        _route(monkeypatch, lambda request: httpx.Response(404), gitlab_verifier)
        assert await is_public_project(GITLAB_COORDINATE) is False

    async def test_an_outage_is_unknown_rather_than_public(self, monkeypatch) -> None:
        _route(monkeypatch, lambda request: httpx.Response(503), gitlab_verifier)
        assert await is_public_project(GITLAB_COORDINATE) is None

    async def test_another_host_is_unknown(self, monkeypatch) -> None:
        self_hosted = canonicalize(
            provider="gitlab", host="git.acme.com", repo="a/b", branch="main", path="a.md"
        )
        assert await is_public_project(self_hosted) is None


@pytest.mark.anyio
class TestTheChain:
    """Two authorities, neither of which answers for the other's forge."""

    async def test_each_forge_reaches_its_own_verifier(self, monkeypatch) -> None:
        def by_host(request: httpx.Request) -> httpx.Response:
            if request.url.host == "gitlab.com":
                if _raw_path(request).startswith("/api/v4/users"):
                    return httpx.Response(200, json=[{"id": 7}])
                return httpx.Response(200, json={"id": 99, "access_level": 30})
            # GitHub is having an outage, and must not be able to turn that
            # into an answer about somebody's GitLab project.
            return httpx.Response(500)

        _route(monkeypatch, by_host)
        chain = ChainVerifier(
            [
                GitHubAppVerifier(app_id="1234", private_key=private_key()),
                GitLabTokenVerifier(token="glpat-x"),
            ]
        )

        # The GitHub verifier is first and is having an outage, but it declines
        # the GitLab coordinate before making a request at all.
        assert await chain.verify(coordinate=GITLAB_COORDINATE, claim=CLAIM) == "write"

    async def test_an_unanswered_coordinate_is_undetermined(self, monkeypatch) -> None:
        chain = ChainVerifier([GitLabTokenVerifier(token="glpat-x")])
        # A GitHub room on a deployment that configured only GitLab.
        assert await chain.verify(coordinate=COORDINATE, claim=CLAIM) is None

    async def test_an_empty_chain_determines_nothing(self) -> None:
        assert await ChainVerifier([]).verify(coordinate=COORDINATE, claim=CLAIM) is None


class TestTheGate:
    """Refusing to open a private room nothing can vouch for."""

    @pytest.fixture(autouse=True)
    def trusted_off(self):
        settings = get_settings()
        before = settings.allow_unverified_private_rooms
        settings.allow_unverified_private_rooms = False
        set_repo_verifier(NullVerifier())
        yield
        settings.allow_unverified_private_rooms = before

    def test_an_unverifiable_private_repository_is_refused(self, monkeypatch) -> None:
        _route(monkeypatch, lambda request: httpx.Response(404))

        with TestClient(create_app()) as client:
            token = _sign_in(client)
            response = _ask_for_a_grant(client, token)

        assert response.status_code == 403
        # The message has to tell an operator what to do about it.
        assert "GitHub App" in response.json()["detail"]

    def test_a_public_repository_is_allowed_unverified(self, monkeypatch) -> None:
        # Nothing to expose: anybody can read it already.
        _route(monkeypatch, lambda request: httpx.Response(200, json={"private": False}))

        with TestClient(create_app()) as client:
            token = _sign_in(client)
            response = _ask_for_a_grant(client, token)

        assert response.status_code == 200
        assert response.json()["verification"] == "unverified"

    def test_the_escape_hatch_opens_it(self, monkeypatch) -> None:
        get_settings().allow_unverified_private_rooms = True
        # No visibility lookup should even be attempted.
        _route(monkeypatch, lambda request: httpx.Response(500))

        with TestClient(create_app()) as client:
            token = _sign_in(client)
            response = _ask_for_a_grant(client, token)

        assert response.status_code == 200


def _sign_in(client: TestClient) -> str:
    client.post(
        "/auth/register",
        json={"email": "gate@example.com", "password": "a-long-enough-password"},
    )
    token = client.post(
        "/auth/jwt/login",
        data={"username": "gate@example.com", "password": "a-long-enough-password"},
    )
    return token.json()["access_token"]


def _ask_for_a_grant(client: TestClient, token: str):
    return client.post(
        "/rooms/grant",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "coordinate": {
                "provider": "github",
                "host": "github.com",
                "repo": "acme/gated",
                "branch": "main",
                "path": "notes.md",
            },
            "claim": {"permission": "write", "login": "ada"},
        },
    )
