#!/usr/bin/env python3
"""
Generate an EER diagram (SVG + Mermaid) for the live `library_management`
database by reading information_schema.  READ-ONLY: only SELECT statements
are sent to MySQL; no table, row or setting is changed.

Usage:
    python3 generate_eer.py              # prompts for the MySQL root password
    MYSQL_PWD=... python3 generate_eer.py

Output (next to this script):
    library_management_eer.svg   - the diagram
    library_management_eer.mmd   - Mermaid erDiagram version of the same model
"""
import datetime
import getpass
import html
import os
import re
import subprocess
import sys
from collections import defaultdict

SCHEMA = "library_management"
MYSQL = "/usr/local/mysql/bin/mysql"
HOST, PORT, USER = "127.0.0.1", "3306", "root"
OUT_DIR = os.path.dirname(os.path.abspath(__file__))

# --------------------------------------------------------------------------
# Layout: (column, row) on a grid. Every live table must appear here, and
# every table here must exist live, otherwise the script stops.
# --------------------------------------------------------------------------
LAYOUT = {
    "publishers":   (0, 0), "books":        (1, 0), "book_authors": (2, 0), "authors": (3, 0),
    "categories":   (0, 1), "book_copies":  (1, 1), "reservations": (2, 1), "members": (3, 1),
    "staff":        (0, 2), "loans":        (1, 2),
    "fines":        (1, 3),
}
# Optional table added later (sql/03_staff_accounts.sql): drawn under `staff` when present.
OPTIONAL_LAYOUT = {"staff_accounts": (0, 3)}
GROUPS = {  # header colour per functional group
    "Reference data": (("publishers", "categories", "authors"),            "#5b6b8c"),
    "Catalogue":      (("books", "book_authors", "book_copies"),           "#2f7d6d"),
    "People":         (("members", "staff", "staff_accounts"),                               "#8a5a2b"),
    "Circulation":    (("loans", "reservations", "fines"),                 "#8c3b4a"),
}

BOX_W, HEAD_H, ROW_H, PAD_B = 300, 30, 21, 8
COL_GAP, ROW_GAP = 120, 70
MARGIN_X, TOP_Y = 40, 96


# --------------------------------------------------------------------------
# 1. Read metadata (SELECT only)
# --------------------------------------------------------------------------
def query(sql, pwd):
    env = dict(os.environ, MYSQL_PWD=pwd)
    r = subprocess.run(
        [MYSQL, "--no-defaults", "-u", USER, "-h", HOST, "-P", PORT,
         "-B", "-N", "--raw", "-e", sql],
        env=env, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit("MySQL error: " + r.stderr.strip())
    return [line.split("\t") for line in r.stdout.splitlines() if line]


def read_model(pwd):
    s = SCHEMA
    tables = [r[0] for r in query(
        f"SELECT table_name FROM information_schema.tables "
        f"WHERE table_schema='{s}' AND table_type='BASE TABLE' ORDER BY table_name", pwd)]
    if not tables:
        sys.exit(f"Database '{s}' has no tables (or does not exist).")

    cols = defaultdict(list)
    for t, name, pos, ctype, nullable, key in query(
            f"SELECT table_name, column_name, ordinal_position, column_type, is_nullable, column_key "
            f"FROM information_schema.columns WHERE table_schema='{s}' "
            f"ORDER BY table_name, ordinal_position", pwd):
        cols[t].append({"name": name, "type": ctype, "null": nullable == "YES",
                        "pk": False, "fk": False, "uq": False, "ix": False})

    idx = defaultdict(lambda: defaultdict(list))   # table -> index -> [(seq, col, non_unique)]
    for t, iname, non_unique, seq, cname in query(
            f"SELECT table_name, index_name, non_unique, seq_in_index, column_name "
            f"FROM information_schema.statistics WHERE table_schema='{s}' "
            f"ORDER BY table_name, index_name, seq_in_index", pwd):
        idx[t][iname].append((int(seq), cname, non_unique == "1"))

    fks = defaultdict(lambda: {"cols": [], "pcols": []})
    for cname_, t, c, pt, pc, dele, upd in query(
            f"SELECT k.constraint_name, k.table_name, k.column_name, k.referenced_table_name, "
            f"k.referenced_column_name, r.delete_rule, r.update_rule "
            f"FROM information_schema.key_column_usage k "
            f"JOIN information_schema.referential_constraints r "
            f"  ON r.constraint_schema=k.constraint_schema AND r.constraint_name=k.constraint_name "
            f"WHERE k.table_schema='{s}' AND k.referenced_table_name IS NOT NULL "
            f"ORDER BY k.table_name, k.constraint_name, k.ordinal_position", pwd):
        fk = fks[cname_]
        fk.update(name=cname_, child=t, parent=pt, on_delete=dele, on_update=upd)
        fk["cols"].append(c)
        fk["pcols"].append(pc)

    # flag columns
    for t in tables:
        by_name = {c["name"]: c for c in cols[t]}
        for iname, parts in idx[t].items():
            names = [p[1] for p in sorted(parts)]
            unique = not parts[0][2]
            if iname == "PRIMARY":
                for n in names:
                    by_name[n]["pk"] = True
            elif unique and len(names) == 1:
                by_name[names[0]]["uq"] = True
            else:
                by_name[names[0]]["ix"] = True
        for fk in fks.values():
            if fk["child"] == t:
                for n in fk["cols"]:
                    by_name[n]["fk"] = True

    # child-side cardinality: 0..1 if the FK columns are exactly a unique key
    for fk in fks.values():
        uniq_sets = [sorted(p[1] for p in parts) for iname, parts in idx[fk["child"]].items()
                     if not parts[0][2]]
        fk["child_max_one"] = sorted(fk["cols"]) in uniq_sets
        fk["mandatory"] = all(not c["null"] for c in cols[fk["child"]] if c["name"] in fk["cols"])

    return tables, cols, sorted(fks.values(), key=lambda f: (f["child"], f["name"]))


# --------------------------------------------------------------------------
# 2. Geometry
# --------------------------------------------------------------------------
def short_type(t):
    t = t.upper()
    if t.startswith("ENUM("):
        return f"ENUM({t.count(',') + 1})"
    return t


def build_boxes(tables, cols):
    for t, pos in OPTIONAL_LAYOUT.items():
        if t in tables:
            LAYOUT[t] = pos
    missing = set(LAYOUT) - set(tables)
    extra = set(tables) - set(LAYOUT)
    if missing or extra:
        sys.exit(f"Live tables differ from the expected layout. Missing: {sorted(missing)} "
                 f"Unexpected: {sorted(extra)}")
    rows = max(r for _, r in LAYOUT.values()) + 1
    row_h = [0] * rows
    for t, (c, r) in LAYOUT.items():
        row_h[r] = max(row_h[r], HEAD_H + ROW_H * len(cols[t]) + PAD_B)
    row_y = [TOP_Y]
    for r in range(1, rows):
        row_y.append(row_y[-1] + row_h[r - 1] + ROW_GAP)
    boxes = {}
    for t, (c, r) in LAYOUT.items():
        x = MARGIN_X + c * (BOX_W + COL_GAP)
        h = HEAD_H + ROW_H * len(cols[t]) + PAD_B
        boxes[t] = {"x": x, "y": row_y[r], "w": BOX_W, "h": h, "col": c, "row": r}
    return boxes, row_y, row_h


def col_y(box, cols_t, name):
    i = [c["name"] for c in cols_t].index(name)
    return box["y"] + HEAD_H + ROW_H * i + ROW_H / 2


def route(fks, boxes, cols):
    """Orthogonal routes. Edges between columns use a lane in the gap next to the parent."""
    gap_users = defaultdict(list)
    for i, fk in enumerate(fks):
        cb, pb = boxes[fk["child"]], boxes[fk["parent"]]
        if cb["col"] != pb["col"]:
            gap = pb["col"] if pb["col"] < cb["col"] else pb["col"] - 1
            gap_users[gap].append(i)
    lane_x = {}
    for gap, users in gap_users.items():
        center = MARGIN_X + (gap + 1) * BOX_W + gap * COL_GAP + COL_GAP / 2
        n = len(users)
        for k, i in enumerate(users):
            lane_x[i] = center + (k - (n - 1) / 2) * 18

    for i, fk in enumerate(fks):
        cb, pb = boxes[fk["child"]], boxes[fk["parent"]]
        if cb["col"] == pb["col"]:                       # vertical, same column
            x = cb["x"] + BOX_W / 2
            if cb["row"] > pb["row"]:
                pts = [(x, cb["y"]), (x, pb["y"] + pb["h"])]
            else:
                pts = [(x, cb["y"] + cb["h"]), (x, pb["y"])]
        else:
            cy = col_y(cb, cols[fk["child"]], fk["cols"][0])
            py = col_y(pb, cols[fk["parent"]], fk["pcols"][0])
            if pb["col"] < cb["col"]:
                cx, px = cb["x"], pb["x"] + BOX_W
            else:
                cx, px = cb["x"] + BOX_W, pb["x"]
            lx = lane_x[i]
            pts = [(cx, cy), (px, py)] if abs(cy - py) < 0.5 else \
                  [(cx, cy), (lx, cy), (lx, py), (px, py)]
        fk["pts"] = pts


# --------------------------------------------------------------------------
# 3. SVG rendering
# --------------------------------------------------------------------------
def esc(s):
    return html.escape(str(s), quote=True)


def unit(a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    ln = (dx * dx + dy * dy) ** 0.5 or 1
    return dx / ln, dy / ln


def bar(p, d, dist, half=7):
    cx, cy = p[0] + d[0] * dist, p[1] + d[1] * dist
    nx, ny = -d[1], d[0]
    return (f'<line x1="{cx + nx * half:.1f}" y1="{cy + ny * half:.1f}" '
            f'x2="{cx - nx * half:.1f}" y2="{cy - ny * half:.1f}"/>')


def circle(p, d, dist, r=4.5):
    return (f'<circle cx="{p[0] + d[0] * dist:.1f}" cy="{p[1] + d[1] * dist:.1f}" r="{r}" '
            f'fill="#ffffff"/>')


def crow(p, d, length=15, half=8):
    tip = (p[0] + d[0] * length, p[1] + d[1] * length)
    nx, ny = -d[1], d[0]
    out = []
    for k in (-1, 0, 1):
        ex, ey = p[0] + nx * half * k, p[1] + ny * half * k
        out.append(f'<line x1="{tip[0]:.1f}" y1="{tip[1]:.1f}" x2="{ex:.1f}" y2="{ey:.1f}"/>')
    return "".join(out)


def render_svg(tables, cols, fks, boxes, row_y, row_h):
    group_of = {t: (g, colr) for g, (ts, colr) in GROUPS.items() for t in ts}
    n_cols = max(c for c, _ in LAYOUT.values()) + 1
    width = 2 * MARGIN_X + n_cols * BOX_W + (n_cols - 1) * COL_GAP

    # legend placed to the right of `fines` (bottom row, columns 2-3)
    last = len(row_y) - 1
    leg_x = MARGIN_X + 2 * (BOX_W + COL_GAP)
    leg_y = row_y[last]
    leg_w = 2 * BOX_W + COL_GAP
    leg_h = 46 + 22 * len(fks) + 12
    key_x, key_y = MARGIN_X, row_y[last]
    if "staff_accounts" in boxes:                  # notation key goes below staff_accounts
        key_y = boxes["staff_accounts"]["y"] + boxes["staff_accounts"]["h"] + 40
    key_h = 300
    height = max(leg_y + leg_h, key_y + key_h, row_y[last] + row_h[last]) + 40

    o = []
    o.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
             f'viewBox="0 0 {width} {height}" font-family="Helvetica Neue, Helvetica, Arial, sans-serif">')
    o.append('<style>'
             '.t{font-size:12.5px;fill:#1f2328}.pk{font-weight:700}.ty{font-size:11px;fill:#656d76}'
             '.h{font-size:14px;font-weight:700;fill:#fff}.b{font-size:8.5px;font-weight:700;fill:#fff}'
             '.edge{fill:none;stroke:#3d4a5c;stroke-width:1.6}.m line,.m circle{stroke:#3d4a5c;stroke-width:1.6}'
             '.n{font-size:10px;font-weight:700;fill:#fff}.lg{font-size:12px;fill:#1f2328}'
             '.lgs{font-size:11px;fill:#656d76}</style>')
    o.append(f'<rect width="{width}" height="{height}" fill="#f6f8fa"/>')
    ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    o.append(f'<text x="{MARGIN_X}" y="44" font-size="24" font-weight="700" fill="#1f2328">'
             f'Library Management System — EER Diagram</text>')
    o.append(f'<text x="{MARGIN_X}" y="70" font-size="13" fill="#656d76">'
             f'Schema <tspan font-weight="700">{SCHEMA}</tspan> · {len(tables)} tables · '
             f'{len(fks)} foreign keys · reverse-engineered from live information_schema '
             f'(MySQL {HOST}:{PORT}) on {ts}</text>')

    # edges first (under boxes)
    for i, fk in enumerate(fks, 1):
        pts = fk["pts"]
        d_path = "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in pts)
        tip = (f'{fk["name"]}: {fk["child"]}.{",".join(fk["cols"])} → '
               f'{fk["parent"]}.{",".join(fk["pcols"])}')
        o.append(f'<g><title>{esc(tip)}</title><path class="edge" d="{d_path}"/>')
        o.append('<g class="m">')
        # child end
        c0, dc = pts[0], unit(pts[0], pts[1])
        if fk["child_max_one"]:
            o.append(bar(c0, dc, 10) + circle(c0, dc, 20))       # zero or one
        else:
            o.append(crow(c0, dc) + circle(c0, dc, 21))          # zero or many
        # parent end
        p0, dp = pts[-1], unit(pts[-1], pts[-2])
        if fk["mandatory"]:
            o.append(bar(p0, dp, 8) + bar(p0, dp, 14))           # exactly one
        else:
            o.append(bar(p0, dp, 8) + circle(p0, dp, 18))        # zero or one
        o.append('</g>')
        # number badge on the longest segment
        segs = list(zip(pts, pts[1:]))
        a, b = max(segs, key=lambda s: abs(s[0][0] - s[1][0]) + abs(s[0][1] - s[1][1]))
        mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        o.append(f'<circle cx="{mx:.1f}" cy="{my:.1f}" r="9" fill="#3d4a5c"/>'
                 f'<text class="n" x="{mx:.1f}" y="{my + 3.5:.1f}" text-anchor="middle">{i}</text></g>')

    # table boxes
    badge_col = {"PK": "#b8860b", "FK": "#b23b3b", "UQ": "#2f6db5", "IX": "#6b7280"}
    for t in LAYOUT:
        bx = boxes[t]
        g, colr = group_of[t]
        x, y, w, h = bx["x"], bx["y"], bx["w"], bx["h"]
        o.append(f'<g><title>{esc(t)} ({g})</title>')
        o.append(f'<rect x="{x + 2}" y="{y + 3}" width="{w}" height="{h}" rx="7" fill="#000" opacity="0.08"/>')
        o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="7" fill="#fff" stroke="{colr}" stroke-width="1.5"/>')
        o.append(f'<path d="M{x},{y + HEAD_H} V{y + 7} Q{x},{y} {x + 7},{y} H{x + w - 7} '
                 f'Q{x + w},{y} {x + w},{y + 7} V{y + HEAD_H} Z" fill="{colr}"/>')
        o.append(f'<text class="h" x="{x + 12}" y="{y + 20}">{esc(t)}</text>')
        for k, c in enumerate(cols[t]):
            ry = y + HEAD_H + ROW_H * k
            if k % 2:
                o.append(f'<rect x="{x + 1}" y="{ry}" width="{w - 2}" height="{ROW_H}" fill="#f3f5f8"/>')
            bxp = x + 10
            for tag, on in (("PK", c["pk"]), ("FK", c["fk"]), ("UQ", c["uq"] and not c["pk"]),
                            ("IX", c["ix"] and not (c["pk"] or c["fk"] or c["uq"]))):
                if on:
                    o.append(f'<rect x="{bxp}" y="{ry + 5}" width="20" height="12" rx="3" fill="{badge_col[tag]}"/>'
                             f'<text class="b" x="{bxp + 10}" y="{ry + 14}" text-anchor="middle">{tag}</text>')
                    bxp += 23
            name_x = x + 10 + 23 * 2 + 4
            nn = "◆" if not c["null"] else "◇"
            cls = "t pk" if c["pk"] else "t"
            o.append(f'<text class="{cls}" x="{name_x}" y="{ry + 15}">'
                     f'<tspan fill="{colr}" font-size="10">{nn}</tspan> {esc(c["name"])}</text>')
            o.append(f'<text class="ty" x="{x + w - 10}" y="{ry + 15}" text-anchor="end">'
                     f'<title>{esc(c["type"])}{" NULL" if c["null"] else " NOT NULL"}</title>'
                     f'{esc(short_type(c["type"]))}</text>')
        o.append('</g>')

    # relationship legend
    o.append(f'<rect x="{leg_x}" y="{leg_y}" width="{leg_w}" height="{leg_h}" rx="7" fill="#fff" stroke="#d0d7de"/>')
    o.append(f'<text x="{leg_x + 14}" y="{leg_y + 26}" font-size="14" font-weight="700" fill="#1f2328">'
             f'Relationships (foreign keys)</text>')
    for i, fk in enumerate(fks, 1):
        ly = leg_y + 46 + 22 * (i - 1)
        card = "1 : 0..1" if fk["child_max_one"] else "1 : N"
        o.append(f'<circle cx="{leg_x + 22}" cy="{ly - 4}" r="9" fill="#3d4a5c"/>'
                 f'<text class="n" x="{leg_x + 22}" y="{ly - 0.5}" text-anchor="middle">{i}</text>')
        o.append(f'<text class="lg" x="{leg_x + 40}" y="{ly}"><tspan font-weight="700">{esc(fk["name"])}</tspan>'
                 f'  {esc(fk["child"])}.{esc(",".join(fk["cols"]))} → {esc(fk["parent"])}.{esc(",".join(fk["pcols"]))}'
                 f'</text>')
        o.append(f'<text class="lgs" x="{leg_x + leg_w - 14}" y="{ly}" text-anchor="end">{card} · '
                 f'DEL {esc(fk["on_delete"])} · UPD {esc(fk["on_update"])}</text>')

    # notation key
    kx, ky = key_x, key_y
    o.append(f'<rect x="{kx}" y="{ky}" width="{BOX_W}" height="{key_h}" rx="7" fill="#fff" stroke="#d0d7de"/>')
    o.append(f'<text x="{kx + 14}" y="{ky + 26}" font-size="14" font-weight="700" fill="#1f2328">Notation</text>')
    yy = ky + 50
    for tag, txt in (("PK", "Primary key"), ("FK", "Foreign key"), ("UQ", "Unique key"), ("IX", "Indexed column")):
        o.append(f'<rect x="{kx + 14}" y="{yy - 10}" width="20" height="12" rx="3" fill="{badge_col[tag]}"/>'
                 f'<text class="b" x="{kx + 24}" y="{yy - 1}" text-anchor="middle">{tag}</text>'
                 f'<text class="lg" x="{kx + 44}" y="{yy}">{txt}</text>')
        yy += 20
    o.append(f'<text class="lg" x="{kx + 14}" y="{yy}">◆ NOT NULL    ◇ nullable</text>')
    yy += 26
    o.append('<g class="m">')
    for label, kind in (("exactly one (parent)", "one"), ("zero or many (child)", "many"),
                        ("zero or one (child)", "zo")):
        a, b = (kx + 20, yy - 4), (kx + 80, yy - 4)
        o.append(f'<line x1="{a[0]}" y1="{a[1]}" x2="{b[0]}" y2="{b[1]}"/>')
        d = (-1, 0)
        if kind == "one":
            o.append(bar(b, d, 8) + bar(b, d, 14))
        elif kind == "many":
            o.append(crow(b, d) + circle(b, d, 21))
        else:
            o.append(bar(b, d, 10) + circle(b, d, 20))
        o.append(f'</g><text class="lg" x="{kx + 92}" y="{yy}">{label}</text><g class="m">')
        yy += 24
    o.append('</g>')
    yy += 6
    for g, (_, colr) in GROUPS.items():
        o.append(f'<rect x="{kx + 14}" y="{yy - 11}" width="14" height="14" rx="3" fill="{colr}"/>'
                 f'<text class="lg" x="{kx + 36}" y="{yy}">{g}</text>')
        yy += 20

    o.append('</svg>')
    return "\n".join(o)


# --------------------------------------------------------------------------
# 4. Mermaid
# --------------------------------------------------------------------------
def mermaid_type(t):
    base = t.split()[0]
    base = re.sub(r"\(.*", "", base) if ("," in base or "'" in base) else base
    return base.replace("(", "_").replace(")", "")


def render_mermaid(tables, cols, fks):
    o = ["---", f"title: {SCHEMA} EER diagram (generated from live information_schema)", "---",
         "erDiagram"]
    for fk in fks:
        right = "o|" if fk["child_max_one"] else "o{"
        left = "||" if fk["mandatory"] else "|o"
        o.append(f'    {fk["parent"]} {left}--{right} {fk["child"]} : "{fk["name"]}"')
    for t in LAYOUT:
        o.append(f"    {t} {{")
        for c in cols[t]:
            keys = [k for k, on in (("PK", c["pk"]), ("FK", c["fk"]), ("UK", c["uq"] and not c["pk"])) if on]
            note = "NULL" if c["null"] else "NOT NULL"
            o.append(f'        {mermaid_type(c["type"])} {c["name"]}'
                     f'{" " + ", ".join(keys) if keys else ""} "{note}"')
        o.append("    }")
    return "\n".join(o) + "\n"


def main():
    pwd = os.environ.get("MYSQL_PWD") or getpass.getpass("MySQL root password: ")
    tables, cols, fks = read_model(pwd)
    boxes, row_y, row_h = build_boxes(tables, cols)
    route(fks, boxes, cols)
    svg_path = os.path.join(OUT_DIR, f"{SCHEMA}_eer.svg")
    mmd_path = os.path.join(OUT_DIR, f"{SCHEMA}_eer.mmd")
    with open(svg_path, "w", encoding="utf-8") as f:
        f.write(render_svg(tables, cols, fks, boxes, row_y, row_h))
    with open(mmd_path, "w", encoding="utf-8") as f:
        f.write(render_mermaid(tables, cols, fks))
    print(f"tables: {len(tables)}  columns: {sum(len(v) for v in cols.values())}  foreign keys: {len(fks)}")
    for fk in fks:
        print(f"  {fk['name']:<24} {fk['child']}.{','.join(fk['cols'])} -> "
              f"{fk['parent']}.{','.join(fk['pcols'])}  "
              f"{'1:0..1' if fk['child_max_one'] else '1:N'}")
    print("wrote", svg_path)
    print("wrote", mmd_path)


if __name__ == "__main__":
    main()
