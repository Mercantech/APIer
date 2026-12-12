"""Small offline upstream responses for the seed controllers."""
import json
from pathlib import Path


def write_sources(root: Path):
    records = {
        "/latest/plugins/rcp-be-lol-game-data/global/default/v1/champion-summary.json": [],
        "/abduznik/terraria-fetcher/main/data/items.json": [
            {"id": "1", "name": "Test pick", "type": "Tool", "recipes": [{"amount": 1, "station": "Desk"}]}
        ],
        "/abduznik/terraria-fetcher/main/data/npcs.json": [{"id": "1", "name": "King Slime"}],
    }
    for kind in ("people", "planets", "films", "species", "starships"):
        records[f"/api/{kind}.json"] = [
            {"url": f"https://swapi.info/api/{kind}/1", "name": "Test", "title": "Test", "episode_id": 1}
        ]
    for kind in ("character", "location", "episode"):
        records[f"/api/{kind}.json"] = {"info": {"next": None}, "results": [{"id": 1, "name": "Test"}]}

    for path, data in records.items():
        target = root / path.lstrip("/")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(data), encoding="utf-8")
