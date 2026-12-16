"""Conservative, persistent collection inference for loose NAM/IR files."""
from __future__ import annotations

import hashlib
from pathlib import Path
import re
import unicodedata
from typing import Any

# A short shared name needs arrival-time evidence; an amp/cab model name does not.
ARRIVAL_WINDOW_SECONDS = 120
_MAKERS = {"fender", "marshall", "mesa", "vox", "orange", "peavey", "bogner", "soldano"}
_GENERIC_WORDS = {
    "amp", "amps", "cab", "cabs", "cabinet", "capture", "captures", "clean",
    "crunch", "drive", "gain", "high", "ir", "low", "model", "nam", "pedal",
    "preset", "sample", "test", "tone", "fender", "marshall", "mesa", "vox",
    "orange", "peavey", "bogner", "soldano", "guitar", "bass",
}


def _words(name: str) -> list[str]:
    # Collision suffixes belong to the file, not to the amp/cab identity.
    name = re.sub(r"\s*\(\d+\)$", "", name)
    name = re.sub(r"\b(?:[^\W\d_]\.){2,}[^\W\d_]?", lambda match: match[0].replace(".", ""), name)
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", name), re.UNICODE)


def _common(left: list[str], right: list[str]) -> list[str]:
    result = []
    for a, b in zip(left, right):
        if a.casefold() != b.casefold():
            break
        result.append(a)
    return result


def _match(prefix: list[str], nearby: bool) -> bool:
    tokens = [word.casefold() for word in prefix]
    # Generic words or a maker alone are not enough, even within one USB copy.
    if tokens and tokens[-1] in _MAKERS:
        return False
    if not any(word not in _GENERIC_WORDS and len(word) >= 2 for word in tokens):
        return False
    if len(tokens) >= 2 and sum(map(len, tokens)) >= 6:
        return True
    if len(tokens) == 1 and len(tokens[0]) >= 4:
        model_number = any(c.isalpha() for c in tokens[0]) and any(c.isdigit() for c in tokens[0])
        return model_number or nearby
    return False


def is_fallback_collection(collection: dict[str, Any], kind: str) -> bool:
    """Only migrate buckets created by our older automatic fallback paths."""
    identity = str(collection.get("id") or "")
    return identity == f"existing:{kind}" or identity == "downloads:individual-downloads" or (
        identity.startswith(f"imports:{kind}:")
        and (collection.get("name") in {f"Imported {kind.upper()}s", "TONE3000 Downloads"}
             or identity == f"imports:{kind}:t3k:plugin")
    )


def group_loose_assets(
    asset_dir: Path,
    kind: str,
    paths: list[str],
    collections: list[dict[str, Any]],
    provenance: dict[str, str],
    arrival_times: dict[str, float] | None = None,
) -> None:
    """Append or extend inferred collections without moving files or claiming provenance.

    Persist the first observed filesystem creation/change time so a reload or
    rename cannot change the evidence used for a short-name match. Explicit
    archive/user collections are never candidates for automatic reassignment.
    """
    candidates = [item for item in collections
                  if isinstance(item.get("grouping"), dict)
                  and item["grouping"].get("method") == "name-v1"
                  and item.get("source", "other") == provenance.get("source", "other")
                  and item.get("origin") == provenance.get("origin")]
    for relative in sorted(paths, key=lambda value: (value.casefold(), value)):
        path = asset_dir / relative
        try:
            stat = path.stat()
        except OSError:
            continue
        arrival = (arrival_times or {}).get(relative, getattr(stat, "st_birthtime", stat.st_ctime))
        words = _words(path.stem)
        role = Path(relative).parts[0].casefold() if kind == "nam" and len(Path(relative).parts) > 1 else ""
        matches = []
        for candidate in candidates:
            grouping = candidate["grouping"]
            if grouping.get("role", "") != role:
                continue
            prefix = _common(grouping["tokens"], words)
            distance = abs(arrival - grouping["firstSeenAt"])
            short_name = len(prefix) == 1 and len(words) <= 3 and len(grouping["tokens"]) <= 3
            if _match(prefix, short_name and distance <= ARRIVAL_WINDOW_SECONDS):
                matches.append((len(prefix), -distance, candidate, prefix))
        matches.sort(key=lambda item: (item[0], item[1]), reverse=True)
        # Do not pick arbitrarily between equally plausible collections.
        if matches and (len(matches) == 1 or matches[0][:2] != matches[1][:2]):
            _, _, collection, prefix = matches[0]
            grouping = collection["grouping"]
            grouping["tokens"] = prefix
            grouping["firstSeenAt"] = min(grouping["firstSeenAt"], arrival)
            grouping["lastSeenAt"] = max(grouping["lastSeenAt"], arrival)
            collection["name"] = " ".join(prefix)
            collection["files"].append(relative)
            collection["files"].sort(key=str.casefold)
        else:
            seed = f"{kind}:{relative}:{provenance}:{arrival}"
            collection = {
                "id": f"inferred:{kind}:{hashlib.sha256(seed.encode()).hexdigest()[:16]}",
                "name": " ".join(words) or path.stem,
                "sourceArchive": None,
                **provenance,
                "files": [relative],
                "grouping": {"method": "name-v1", "tokens": words, "role": role,
                             "firstSeenAt": arrival, "lastSeenAt": arrival},
            }
            collections.append(collection)
            candidates.append(collection)
