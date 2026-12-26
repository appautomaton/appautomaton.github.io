"""Take the shapes for the homepage from finished calculations.

    python making/shapes.py trajectory.npz view.pdb molecule.sdf chignolin.pdb site/public/home

The page is a drawing, not a playback. `protein.bin.gz` holds one arrangement of a
solvated DHFR and the four slowest motions of the protein. The page moves the water by
itself. `specimens.json` holds four small still shapes in angstrom. Needs NumPy.

`protein.bin.gz` is gzip. Inside are a little-endian uint32 with the header length, a
JSON header, one element byte per protein atom, the distance from each water to the
protein in quarters of an angstrom as uint8, every position as uint16, and the motions
as int8.
"""

import gzip
import json
import struct
import sys
from pathlib import Path

import numpy as np

QUANTUM = 0.002  # angstrom
MOTIONS = 4
ELEMENTS = {"C": 0, "N": 1, "O": 2, "S": 3}


def turned_onto(moving: np.ndarray, fixed: np.ndarray) -> np.ndarray:
    """Rotate centred coordinates onto a centred reference."""
    u, _, vt = np.linalg.svd(moving.T @ fixed)
    flip = np.diag([1.0, 1.0, np.sign(np.linalg.det(u @ vt))])
    return moving @ (u @ flip @ vt)


def level(places: np.ndarray) -> np.ndarray:
    """Return axes that lay the longest direction level and the shortest towards the viewer."""
    _, axes = np.linalg.eigh(np.cov(places.T))
    axes = axes[:, ::-1].T
    axes[2] *= np.sign(np.linalg.det(axes))
    return axes


def specimen(elements: list[str], places: np.ndarray, turn: bool = True) -> dict:
    """Centre one still shape and turn its widest side to the viewer."""
    places = places - (places.max(axis=0) + places.min(axis=0)) / 2
    if turn:
        places = places @ level(places).T
    return {"elements": elements, "places": places.round(2).ravel().tolist()}


def silicon(length: float = 5.4609, cells: int = 2) -> dict:
    """Build a closed block of diamond silicon."""
    corners = np.array([[0, 0, 0], [0, 2, 2], [2, 0, 2], [2, 2, 0]])
    basis = np.concatenate([corners, corners + 1])
    steps = np.stack(np.meshgrid(*[range(cells + 1)] * 3), axis=-1).reshape(-1, 1, 3) * 4
    places = np.unique((basis + steps).reshape(-1, 3), axis=0)
    places = places[(places <= cells * 4).all(axis=1)]
    return specimen(["Si"] * len(places), places * length / 4, turn=False)


def drop(symbols: np.ndarray, places: np.ndarray, oxygen: np.ndarray, away: np.ndarray, box: np.ndarray) -> dict:
    """Cut a round drop out of the water, as far from the protein as the box allows."""
    middle = away + box / 2
    offset = places[oxygen] - middle
    offset -= np.round(offset / box) * box
    chosen = oxygen[np.linalg.norm(offset, axis=1) < 6.6]
    elements, atoms = [], []
    for index in chosen:
        for atom in range(index, index + 3):
            shift = places[atom] - middle
            elements.append(str(symbols[atom]))
            atoms.append(shift - np.round((places[index] - middle) / box) * box)
    assert elements[:3] == ["O", "H", "H"], "water is stored in another order"
    return specimen(elements, np.array(atoms), turn=False)


def main() -> None:
    trajectory, view, molecule, chignolin, folder = map(Path, sys.argv[1:])
    data = np.load(trajectory)
    symbols = data["symbols"]
    atoms = [line for line in view.read_text().splitlines() if line.startswith(("ATOM", "HETATM"))]
    assert [line[76:78].strip() for line in atoms] == symbols.tolist(), "different systems"
    is_water = np.array([line[17:20] == "HOH" for line in atoms])
    protein = np.flatnonzero(~is_water & (symbols != "H"))
    oxygen = np.flatnonzero(is_water & (symbols == "O"))

    samples = data["sampled_positions"]
    last = samples[-1]
    centre = last[protein].mean(axis=0)
    box = data["cell_history"][-1].diagonal()
    folded = last[protein] - centre
    water = last[oxygen] - centre
    water -= np.round(water / box) * box

    path = samples[100:, protein].astype(float)
    path -= path.mean(axis=1, keepdims=True)
    path = np.stack([turned_onto(frame, folded) for frame in path])
    path = (path - path.mean(axis=0)).reshape(len(path), -1)
    _, size, motions = np.linalg.svd(path / np.sqrt(len(path)), full_matrices=False)
    motions = motions[:MOTIONS] * size[:MOTIONS, None]
    reach = np.abs(motions).max(axis=1)

    gap = np.array([np.linalg.norm(folded - place, axis=1).min() for place in water])
    axes = level(folded)

    places = np.concatenate([folded, water])
    origin = places.min(axis=0)
    header = json.dumps(
        {
            "protein": len(protein),
            "water": len(oxygen),
            "quantum": QUANTUM,
            "origin": origin.round(3).tolist(),
            "box": box.round(3).tolist(),
            "axes": axes.round(4).ravel().tolist(),
            "reach": reach.round(3).tolist(),
        },
        separators=(",", ":"),
    ).encode()
    header += b" " * (-len(header) % 4)
    body = [
        struct.pack("<I", len(header)),
        header,
        np.array([ELEMENTS[s] for s in symbols[protein]], np.uint8).tobytes(),
        np.minimum(gap * 4, 240).astype(np.uint8).tobytes(),
        np.round((places - origin) / QUANTUM).astype("<u2").tobytes(),
        np.round(motions / reach[:, None] * 127).astype(np.int8).tobytes(),
    ]
    target = folder / "protein.bin.gz"
    target.write_bytes(gzip.compress(b"".join(body), 9, mtime=0))
    print(f"{len(places)} atoms, reach {reach.round(2)} A, {target.stat().st_size / 1024:.0f} KB")

    lines = molecule.read_text().splitlines()
    ligand = [line.split() for line in lines[4 : 4 + int(lines[3][:3])]]
    peptide = [line for line in chignolin.read_text().splitlines() if line.startswith("ATOM")]
    shapes = {
        "water": drop(symbols, last, oxygen, centre, box),
        "silicon": silicon(),
        "molecule": specimen([row[3] for row in ligand], np.array([row[:3] for row in ligand], float)),
        "chignolin": specimen(
            [line[76:78].strip() for line in peptide],
            np.array([[line[30:38], line[38:46], line[46:54]] for line in peptide], float),
        ),
    }
    target = folder / "specimens.json"
    target.write_text(json.dumps(shapes, separators=(",", ":")) + "\n")
    for name, shape in shapes.items():
        size = np.ptp(np.array(shape["places"]).reshape(-1, 3), axis=0).round(1)
        print(name, len(shape["elements"]), sorted(set(shape["elements"])), size)
    print(f"{target.stat().st_size / 1024:.1f} KB")


if __name__ == "__main__":
    main()
