#!/usr/bin/env python3
"""Convert data.txt (tab-separated QLĐT export) → courses.json."""
import argparse
import json
import os
import re

DAY_MAP = {"Thứ 2": 0, "Thứ 3": 1, "Thứ 4": 2, "Thứ 5": 3, "Thứ 6": 4, "Thứ 7": 5, "Chủ nhật": 6, "CN": 6}
# Hỗ trợ cả 2 định dạng: "Thứ 7,tiết 1->2,GV X,..." (cũ) và "Thứ 2, tiết 13 → 16, GV X, ..." (mới)
SLOT_RE = re.compile(
    r"^(Thứ \d|Chủ nhật|CN)\s*,\s*tiết\s*(\d+)\s*(?:->|→|-)\s*(\d+)\s*,\s*(?:GV\s+([^,]+?)\s*,\s*)?(.+)$"
)
COURSE_RE = re.compile(r"^[A-Z]+\d+\t")

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_IN = os.path.join(HERE, "data.txt")
DEFAULT_OUT = os.path.join(HERE, "courses.json")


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
    rest = re.sub(r"\s*\(TH\)", "", rest).strip()
    if re.search(r"\s+đến\s+", rest):
        a, b = re.split(r"\s+đến\s+", rest, maxsplit=1)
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


def make_course(parts, schedule_lines):
    code = parts[0]
    group = parts[2]
    team = parts[3] if len(parts) > 3 else ""
    remaining = parts[7] if len(parts) > 7 else "0"
    cid = f"{code}-{group}-{team}" if team else f"{code}-{group}"
    slots = []
    for line in schedule_lines:
        s = parse_slot(line)
        if s:
            slots.append(s)
    return {
        "id": cid,
        "code": code,
        "name": parts[1],
        "group": group,
        "team": team,
        "credits": int(parts[4]) if parts[4] else 0,
        "class": parts[5] if len(parts) > 5 else "",
        "capacity": int(parts[6]) if len(parts) > 6 and parts[6] else 0,
        "remaining": int(remaining) if remaining != "" else 0,
        "slots": slots,
    }


def parse_lines(lines):
    courses = []
    schedule_lines = []
    failed = []
    parts = None

    def flush():
        nonlocal parts, schedule_lines
        if not parts:
            return
        courses.append(make_course(parts, schedule_lines))
        schedule_lines = []

    for raw in lines:
        line = raw.rstrip("\n\r")
        if not line.strip():
            flush()
            parts = None
            continue
        if line.startswith("Mã MH"):
            continue
        if COURSE_RE.match(line):
            flush()
            row = line.split("\t")
            parts = (row + [""] * 9)[:9]
            schedule_lines = [parts[8]] if parts[8] else []
        elif line.startswith("Thứ"):
            schedule_lines.append(line)
        elif parts is not None:
            schedule_lines.append(line)
        else:
            failed.append(line)
    flush()
    return courses, failed


def parse_txt(path):
    with open(path, encoding="utf-8") as f:
        return parse_lines(f)


def parse_txt_text(text):
    return parse_lines(text.splitlines())


def convert(in_path=DEFAULT_IN, out_path=DEFAULT_OUT):
    courses, failed = parse_txt(in_path)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(courses, f, ensure_ascii=False, indent=2)
    return courses, failed


def convert_text(text, out_path=DEFAULT_OUT):
    courses, failed = parse_txt_text(text)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(courses, f, ensure_ascii=False, indent=2)
    return courses, failed


def main():
    p = argparse.ArgumentParser(description="Convert data.txt → courses.json")
    p.add_argument("-i", "--input", default=DEFAULT_IN, help="Input .txt file")
    p.add_argument("-o", "--output", default=DEFAULT_OUT, help="Output .json file")
    args = p.parse_args()
    courses, failed = convert(args.input, args.output)
    print(f"Wrote {len(courses)} courses → {args.output}")
    if failed:
        print(f"Warning: {len(failed)} unrecognized lines")
        for line in failed[:5]:
            print(f"  {line}")


if __name__ == "__main__":
    main()
