"""Is this repository readable by anybody at all?

One question, two forges, and one reason it exists as its own module: the gate
in `routes.py` must not know which provider it is talking to. It asks whether a
repository is public and gets `True`, `False` or `None`; the dispatch happens
here.

It matters that this was a dispatch and not a GitHub call, because for a while
it was a GitHub call. `is_public_repository` returned `None` for every GitLab
coordinate — the honest answer for a function that only knows how to ask
github.com — and the gate reads `None` as *not known to be public*. The effect
was that a **public** GitLab project was refused exactly as firmly as a private
one, which was never the intent of a rule about private repositories.

Both implementations ask their forge **unauthenticated**, which is what makes
the answer worth having, and both check the host against configuration rather
than taking it from the coordinate, which is what keeps a client from aiming
this server's outbound requests wherever it likes.
"""
from __future__ import annotations

from server.config import get_settings
from server.rooms.coordinates import RoomCoordinate
from server.rooms.github_verifier import is_public_repository as _github_is_public
from server.rooms.gitlab_verifier import is_public_project as _gitlab_is_public


async def is_publicly_readable(coordinate: RoomCoordinate) -> bool | None:
    """True, False, or None for *cannot determine* — which is not False.

    The distinction is the whole point of the return type. A caller that
    collapses None into False refuses rooms during an outage; one that collapses
    it into True opens private ones. `routes.py` treats anything other than True
    as "not established as public", which is the direction that fails closed.
    """
    match coordinate.provider:
        case "github":
            return await _github_is_public(coordinate)
        case "gitlab":
            return await _gitlab_is_public(coordinate, host=get_settings().gitlab_host)
        case _:
            return None
