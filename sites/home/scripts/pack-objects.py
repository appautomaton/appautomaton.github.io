"""Pack CC0 models from Poly Haven into the small meshes that the posters draw.

    uv run --no-project --with numpy --with fast-simplification scripts/pack-objects.py [key ...]

Reads site/artwork.json. Without keys it packs every model that has no file yet. Nothing
but the result is written. One file is gzip around: uint32 header length, JSON header,
positions as int16, normals as int8, one part number per vertex, triangles as uint16.
"""

import gzip
import hashlib
import json
import struct
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import fast_simplification
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site/assets/posters/objects"
TRIANGLES = 8000
CREASE = np.cos(np.radians(38))
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
KIND = {5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}


def fetch(url: str, md5: str | None = None) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "AppAutomatonArtwork/2.0"})
    data = urllib.request.urlopen(request, timeout=90).read()
    if md5 and hashlib.md5(data).hexdigest() != md5:
        raise ValueError(f"checksum mismatch: {url}")
    return data


def rotation(q: list[float]) -> np.ndarray:
    x, y, z, w = q
    return np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
    )


def load(name: str, only: list[str]) -> list[np.ndarray]:
    """Return the triangles of each separate piece of a model."""
    package = json.loads(fetch(f"https://api.polyhaven.com/files/{name}"))["gltf"]["1k"]["gltf"]
    scene = json.loads(fetch(package["url"], package["md5"]))
    parts = package["include"]
    buffers = [fetch(parts[b["uri"]]["url"], parts[b["uri"]]["md5"]) for b in scene["buffers"]]

    def values(index: int) -> np.ndarray:
        accessor = scene["accessors"][index]
        view = scene["bufferViews"][accessor["bufferView"]]
        width, kind = WIDTH[accessor["type"]], np.dtype(KIND[accessor["componentType"]])
        size = width * kind.itemsize
        start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        raw = np.frombuffer(buffers[view["buffer"]], np.uint8)[start:]
        rows = np.lib.stride_tricks.as_strided(raw, (accessor["count"], size), (view.get("byteStride") or size, 1))
        return np.frombuffer(rows.tobytes(), kind).reshape(-1, width)

    pieces = []

    def walk(index: int, outer: np.ndarray) -> None:
        node, inner = scene["nodes"][index], np.eye(4)
        if "matrix" in node:
            inner = np.array(node["matrix"]).reshape(4, 4).T
        else:
            inner[:3, :3] = rotation(node.get("rotation", [0, 0, 0, 1])) * np.array(node.get("scale", [1, 1, 1]))
            inner[:3, 3] = node.get("translation", [0, 0, 0])
        inner = outer @ inner
        if "mesh" in node and (not only or node.get("name") in only):
            for primitive in scene["meshes"][node["mesh"]]["primitives"]:
                points = values(primitive["attributes"]["POSITION"]) @ inner[:3, :3].T + inner[:3, 3]
                pieces.append(points[values(primitive["indices"]).reshape(-1, 3).astype(int)])
        for child in node.get("children", []):
            walk(child, inner)

    for index in scene["scenes"][scene.get("scene", 0)]["nodes"]:
        walk(index, np.eye(4))
    return pieces


def islands(faces: np.ndarray, count: int) -> np.ndarray:
    """Number the connected pieces of a welded mesh, one number per vertex."""
    parent = np.arange(count)
    while True:
        low = parent[faces].min(axis=1)
        new = parent.copy()
        for k in range(3):
            np.minimum.at(new, faces[:, k], low)
        new = new[new]
        if (new == parent).all():
            return np.unique(parent, return_inverse=True)[1]
        parent = new


def pack(model: dict) -> str:
    corners = np.concatenate(load(model["sourceId"], model.get("objects", [])))
    corners = corners - (corners.reshape(-1, 3).max(0) + corners.reshape(-1, 3).min(0)) / 2
    corners /= np.linalg.norm(corners.reshape(-1, 3), axis=1).max()
    points, faces = np.unique(corners.reshape(-1, 3).round(5), axis=0, return_inverse=True)
    faces = faces.reshape(-1, 3)
    if len(faces) > TRIANGLES:
        points, faces = fast_simplification.simplify(
            points.astype(np.float32), faces.astype(np.int32), target_count=TRIANGLES, agg=5
        )
    part = islands(faces, len(points)) % 251

    cross = np.cross(points[faces[:, 1]] - points[faces[:, 0]], points[faces[:, 2]] - points[faces[:, 0]])
    area = np.linalg.norm(cross, axis=1, keepdims=True)
    faces, cross, area = faces[area[:, 0] > 1e-12], cross[area[:, 0] > 1e-12], area[area[:, 0] > 1e-12]
    flat = cross / area
    around = [[] for _ in points]
    for face, triple in enumerate(faces):
        for vertex in triple:
            around[vertex].append(face)
    corners = []
    for face, triple in enumerate(faces):
        for vertex in triple:
            near = np.array(around[vertex])
            near = near[flat[near] @ flat[face] > CREASE]
            normal = cross[near].sum(axis=0)
            normal /= np.linalg.norm(normal) or 1
            corners.append([*np.round(points[vertex] * 32767), *np.round(normal * 24) * 5, part[vertex]])
    rows, index = np.unique(np.array(corners, np.int32), axis=0, return_inverse=True)
    if len(rows) > 65535:
        raise ValueError(f"too many vertices: {model['key']}")
    header = json.dumps({"vertices": len(rows), "triangles": len(faces)}, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    body = [
        struct.pack("<I", len(header)),
        header,
        rows[:, :3].T.astype("<i2").tobytes(),
        rows[:, 3:6].T.astype(np.int8).tobytes(),
        rows[:, 6].astype(np.uint8).tobytes(),
        index.astype("<u2").tobytes(),
    ]
    target = OUT / f"{model['key']}.bin.gz"
    target.write_bytes(gzip.compress(b"".join(body), 9, mtime=0))
    return f"{model['key']}: {len(faces)} triangles, {target.stat().st_size / 1024:.0f} KB"


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = set(sys.argv[1:])
    models = json.loads((ROOT / "site/artwork.json").read_text())["models"]
    todo = [m for m in models if (m["key"] in wanted if wanted else not (OUT / f"{m['key']}.bin.gz").exists())]
    with ThreadPoolExecutor(6) as pool:
        for line in pool.map(pack, todo):
            print(line)
