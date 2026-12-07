"""Parse staff timetable PDFs (Civica portal export) into public/data.json.

Usage: python3 scripts/parse.py
Reads every timetables/*.pdf. Drop new PDFs in that folder and re-run.
"""
import json
import re
import sys
from pathlib import Path

import pdfplumber

ROOT = Path(__file__).resolve().parent.parent
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
TIME = re.compile(r"^\d{2}:\d{2}$")


def parse_pdf(path):
    page = pdfplumber.open(path).pages[0]
    words = page.extract_words()

    code = name = week = None
    for i, w in enumerate(words):
        if w["text"] == "Code" and i > 0 and words[i - 1]["text"] == "Staff":
            code = words[i + 1]["text"]
            line = [x for x in words[i + 2:] if abs(x["top"] - w["top"]) < 2]
            name = " ".join(x["text"] for x in line)
        if w["text"] == "beginning":
            week = words[i + 1]["text"]

    # Column borders: midpoints between day header centres.
    heads = {w["text"]: (w["x0"] + w["x1"]) / 2 for w in words if w["text"] in DAYS}
    centres = [heads[d] for d in DAYS]
    borders = [(a + b) / 2 for a, b in zip(centres, centres[1:])]

    def day_of(x):
        for d, b in zip(DAYS, borders):
            if x < b:
                return d
        return DAYS[-1]

    # Block starts: "HH:MM - HH:MM in ROOM"
    starts = []
    for i in range(len(words) - 4):
        a, dash, b, inn, room = words[i:i + 5]
        if (TIME.match(a["text"]) and dash["text"] == "-" and TIME.match(b["text"])
                and inn["text"] == "in" and abs(a["top"] - room["top"]) < 2):
            starts.append(dict(x=a["x0"], top=a["top"], start=a["text"],
                               end=b["text"], room=room["text"]))

    lessons = []
    for s in starts:
        # Right limit: nearest other block to the right that overlaps vertically.
        right = min([o["x"] for o in starts if o["x"] > s["x"] + 5
                     and abs(o["top"] - s["top"]) < 20] + [page.width])
        lines = {}
        for w in words:
            if s["x"] - 1 <= w["x0"] < right - 1 and s["top"] + 3 < w["top"] < s["top"] + 16:
                lines.setdefault(round(w["top"]), []).append(w)
        rows = [" ".join(w["text"] for w in sorted(v, key=lambda w: w["x0"]))
                for _, v in sorted(lines.items())]
        raw = rows[0] if rows else ""
        title = rows[1] if len(rows) > 1 else ""
        m = re.match(r"\(?([A-Z0-9/-]+)\)?\s*(.*)", raw)
        cls = m.group(1) if m else raw
        if m and m.group(2):  # e.g. "ACA-PPR-QSA replacement classroo"
            title = (m.group(2) + " " + title).strip()
        lessons.append(dict(day=day_of(s["x"] + 2), start=s["start"], end=s["end"],
                            room=s["room"], code=cls, title=title))
    lessons.sort(key=lambda l: (DAYS.index(l["day"]), l["start"]))
    return dict(code=code, name=name, week=week, source=path.name, lessons=lessons)


def main():
    staff = [parse_pdf(p) for p in sorted((ROOT / "timetables").glob("*.pdf"))]
    out = ROOT / "public" / "data.json"
    out.write_text(json.dumps({"staff": staff}, indent=1))
    n = sum(len(s["lessons"]) for s in staff)
    print(f"{len(staff)} staff, {n} lessons -> {out}", file=sys.stderr)


if __name__ == "__main__":
    main()
