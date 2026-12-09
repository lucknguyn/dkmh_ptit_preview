#!/usr/bin/env python3
"""Export a.xlsx → courses.json for the registration tool."""
import json
import os
import re
from openpyxl import load_workbook

DAY_MAP = {"Thứ 2": 0, "Thứ 3": 1, "Thứ 4": 2, "Thứ 5": 3, "Thứ 6": 4, "Thứ 7": 5}
SLOT_RE = re.compile(r"^(Thứ \d),tiết (\d+)->(\d+),(?:GV ([^,]+),)?(.+)$")
HERE = os.path.dirname(os.path.abspath(__file__))
XLSX = os.path.join(HERE, "..", "a.xlsx")
OUT = os.path.join(HERE, "courses.json")


def parse_date(s):
    m = re.match(r"(\d{2})/(\d{2})/(\d{2})", s.strip())
    if not m:
        return None
    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    return f"20{y:02d}-{mo:02d}-{d:02d}"


def parse_slot(line):
    m = SLOT_RE.match(line.strip())
    if not m:
        return None
    day_label, start, end, teacher, rest = m.groups()
    day = DAY_MAP.get(day_label)
    if day is None:
        return None
    rest = rest.strip()
    slot_type = "TH" if "(TH)" in rest else "LT"
    rest = rest.replace(" (TH)", "").strip()
    if " đến " in rest:
        a, b = rest.split(" đến ", 1)
        date_start, date_end = parse_date(a), parse_date(b)
    else:
        date_start = date_end = parse_date(rest)
    return {
        "day": day,
        "dayLabel": day_label,
        "start": int(start),
        "end": int(end),
        "teacher": teacher or "",
        "type": slot_type,
        "dateStart": date_start,
        "dateEnd": date_end,
        "raw": line.strip(),
    }


def main():
    wb = load_workbook(XLSX)
    ws = wb.active
    courses = []
    for r in range(2, ws.max_row + 1):
        code = ws.cell(r, 1).value or ""
        group = str(ws.cell(r, 3).value or "")
        team = str(ws.cell(r, 4).value or "") if ws.cell(r, 4).value else ""
        tkb = ws.cell(r, 9).value or ""
        slots = [s for line in tkb.split("\n") if line.strip() for s in [parse_slot(line)] if s]
        remaining = ws.cell(r, 8).value
        cid = f"{code}-{group}-{team}" if team else f"{code}-{group}"
        courses.append({
            "id": cid,
            "code": code,
            "name": ws.cell(r, 2).value or "",
            "group": group,
            "team": team,
            "credits": int(ws.cell(r, 5).value or 0),
            "class": ws.cell(r, 6).value or "",
            "capacity": int(ws.cell(r, 7).value or 0),
            "remaining": int(remaining) if remaining is not None else 0,
            "slots": slots,
        })
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(courses, f, ensure_ascii=False, indent=2)
    print(f"Wrote {len(courses)} courses → {OUT}")


if __name__ == "__main__":
    main()
