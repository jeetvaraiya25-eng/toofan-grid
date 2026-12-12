"""Match a location hint to one known village. Ambiguous names stay unmatched."""

from uuid import UUID


def match_village(hint: str | None, text: str, villages: list[tuple[UUID, str]]) -> UUID | None:
    """Return a village id only when one known name is identified."""
    if hint:
        folded = hint.casefold().strip()
        exact = [village_id for village_id, name in villages if name.casefold() == folded]
        if len(exact) == 1:
            return exact[0]
        if len(folded) >= 4:
            contained = [village_id for village_id, name in villages if folded in name.casefold()]
            if len(contained) == 1:
                return contained[0]
        return None
    found = [village_id for village_id, name in villages if name.casefold() in text.casefold()]
    if len(found) == 1:
        return found[0]
    return None
