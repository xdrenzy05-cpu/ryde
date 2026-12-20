"""Build the DFD figures for RydeHaul (current system, with 2FA, guided booking, and OpenStreetMap place search).

Outputs (PNG + SVG) in docs/dfd/figures/:
  Figure-3-Context-Diagram.png / .svg   (Context Diagram, Level 0)
  Figure-4-DFD-Level-1.png / .svg       (Level 1 DFD)

This document is separate from the research paper folder (RydeHaul-Research).
Run from docs/dfd:  python build-dfd.py
"""
import math
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.abspath(__file__))
FIG = os.path.join(ROOT, "figures")
FONT_DIR = "C:/Windows/Fonts"
S = 2  # PNG scale

INK = "#111111"
ENT_FILL, ENT_LINE = "#EEEEEE", "#8A8A8A"
PROC_FILL, PROC_LINE = "#DCE6F5", "#2F5597"
STORE_LINE = "#2F5597"
LINE = "#444444"
NOTE = "#333333"


def font(size, bold=False):
    return ImageFont.truetype(os.path.join(FONT_DIR, "arialbd.ttf" if bold else "arial.ttf"), size)


class Canvas:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.img = Image.new("RGB", (w * S, h * S), "white")
        self.d = ImageDraw.Draw(self.img)
        self.svg = [
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">',
            f'<rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff"/>',
        ]
        self._fonts = {}

    def f(self, size, bold=False):
        key = (size, bold)
        if key not in self._fonts:
            self._fonts[key] = font(size, bold)
        return self._fonts[key]

    @staticmethod
    def sc(v):
        return int(round(v * S))

    @staticmethod
    def esc(t):
        return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    # ---- primitives ----
    def rect(self, x, y, w, h, fill="none", stroke=None, width=2, rx=0):
        if fill != "none":
            if rx:
                self.d.rounded_rectangle([self.sc(x), self.sc(y), self.sc(x + w), self.sc(y + h)], radius=self.sc(rx), fill=fill)
            else:
                self.d.rectangle([self.sc(x), self.sc(y), self.sc(x + w), self.sc(y + h)], fill=fill)
        if stroke:
            if rx:
                self.d.rounded_rectangle([self.sc(x), self.sc(y), self.sc(x + w), self.sc(y + h)], radius=self.sc(rx), outline=stroke, width=self.sc(width))
            else:
                self.d.rectangle([self.sc(x), self.sc(y), self.sc(x + w), self.sc(y + h)], outline=stroke, width=self.sc(width))
            self.svg.append(
                f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill if fill != "none" else "none"}" '
                f'stroke="{stroke}" stroke-width="{width}"/>'
            )

    def line(self, pts, stroke=LINE, width=2):
        self.d.line([(self.sc(px), self.sc(py)) for px, py in pts], fill=stroke, width=self.sc(width), joint="curve")
        p = " ".join(f"{round(px, 1)},{round(py, 1)}" for px, py in pts)
        self.svg.append(f'<polyline points="{p}" fill="none" stroke="{stroke}" stroke-width="{width}" stroke-linejoin="round"/>')

    def arrowhead(self, tip, frm, size=13, color=LINE):
        ang = math.atan2(tip[1] - frm[1], tip[0] - frm[0])
        a1, a2 = ang + math.radians(155), ang - math.radians(155)
        p1 = (tip[0] + size * math.cos(a1), tip[1] + size * math.sin(a1))
        p2 = (tip[0] + size * math.cos(a2), tip[1] + size * math.sin(a2))
        self.d.polygon([(self.sc(tip[0]), self.sc(tip[1])), (self.sc(p1[0]), self.sc(p1[1])), (self.sc(p2[0]), self.sc(p2[1]))], fill=color)
        self.svg.append(
            f'<polygon points="{tip[0]:.1f},{tip[1]:.1f} {p1[0]:.1f},{p1[1]:.1f} {p2[0]:.1f},{p2[1]:.1f}" fill="{color}"/>'
        )

    def arrow(self, pts, both=False, color=LINE, width=2):
        self.line(pts, color, width)
        self.arrowhead(pts[-1], pts[-2], color=color)
        if both:
            self.arrowhead(pts[0], pts[1], color=color)

    def bezier(self, p0, p1, p2, n=28):
        out = []
        for i in range(n + 1):
            t = i / n
            x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t ** 2 * p2[0]
            y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t ** 2 * p2[1]
            out.append((x, y))
        return out

    def bez_arrow(self, p0, p1, p2, both=False, color=LINE, width=2):
        pts = self.bezier(p0, p1, p2)
        self.arrow(pts, both=both, color=color, width=width)

    def text(self, x, y, s, size=19, bold=False, anchor="ls", color=INK, bg=False, pad=3):
        f = self.f(size, bold)
        if bg:
            l, t, r, b = f.getbbox(s, anchor=anchor)
            self.d.rectangle([self.sc(x + l - pad), self.sc(y + t - pad), self.sc(x + r + pad), self.sc(y + b + pad)], fill="white")
        self.d.text((self.sc(x), self.sc(y)), s, font=f, fill=color, anchor=anchor)
        self.svg.append(
            f'<text x="{x:.1f}" y="{y:.1f}" font-family="Arial, Helvetica, sans-serif" font-size="{size}" '
            f'font-weight="{"bold" if bold else "normal"}" fill="{color}" text-anchor="{ {"ls": "start", "ms": "middle", "rs": "end"}[anchor] }">{self.esc(s)}</text>'
        )

    def block(self, x, y, lines, size=19, anchor="ls", color=INK, lh=None, bg=True):
        """Multi-line text. y is the baseline of the first line."""
        lh = lh or int(size * 1.24)
        for i, s in enumerate(lines):
            self.text(x, y + i * lh, s, size=size, anchor=anchor, color=color, bg=bg)
        return y + len(lines) * lh

    def entity(self, x, y, w, h, name):
        self.rect(x, y, w, h, fill=ENT_FILL, stroke=ENT_LINE, width=2)
        self.text(x + w / 2, y + h / 2 + 2, name, size=20, bold=True, anchor="ms")

    def process(self, cx, cy, w, h, lines):
        x, y = cx - w / 2, cy - h / 2
        self.rect(x, y, w, h, fill=PROC_FILL, stroke=PROC_LINE, width=2, rx=14)
        n = len(lines)
        start = y + h / 2 - (n - 1) * 13 + 2
        for i, s in enumerate(lines):
            self.text(cx, start + i * 26, s, size=19, bold=(i == 0), anchor="ms")

    def store(self, x, y, w, h, label, size=19):
        # open-ended rectangle: top, left, bottom lines (right side open)
        self.svg.append(f'<path d="M {x+w} {y} H {x} V {y+h} H {x+w}" fill="none" stroke="{STORE_LINE}" stroke-width="2"/>')
        self.d.line([(self.sc(x + w), self.sc(y)), (self.sc(x), self.sc(y)), (self.sc(x), self.sc(y + h)), (self.sc(x + w), self.sc(y + h))],
                    fill=STORE_LINE, width=self.sc(2), joint="curve")
        self.text(x + 14, y + h / 2 + 7, label, size=size, bold=True, color=INK)

    def save(self, name):
        os.makedirs(FIG, exist_ok=True)
        png = os.path.join(FIG, name + ".png")
        svg = os.path.join(FIG, name + ".svg")
        self.img.save(png)
        with open(svg, "w", encoding="utf-8") as fh:
            fh.write("\n".join(self.svg + ["</svg>"]))
        print("saved:", png, self.img.size)


def on_circle(c, r, deg):
    a = math.radians(deg)
    return (c[0] + r * math.cos(a), c[1] + r * math.sin(a))


# ----------------------------------------------------------------------------
# Figure 3 (NEW): Context Diagram with 2FA
# ----------------------------------------------------------------------------
def build_context():
    W, H = 1780, 780
    cv = Canvas(W, H)
    C, R = (800, 430), 110

    # system process (circle)
    cv.d.ellipse([cv.sc(C[0] - R), cv.sc(C[1] - R), cv.sc(C[0] + R), cv.sc(C[1] + R)], fill=PROC_FILL, outline=PROC_LINE, width=cv.sc(2))
    cv.svg.append(f'<circle cx="{C[0]}" cy="{C[1]}" r="{R}" fill="{PROC_FILL}" stroke="{PROC_LINE}" stroke-width="2"/>')
    cv.text(C[0], C[1] - 4, "0", size=22, bold=True, anchor="ms")
    cv.text(C[0], C[1] + 24, "RydeHaul System", size=21, bold=True, anchor="ms")

    # entities
    cv.entity(20, 406, 170, 48, "Renter")
    cv.entity(1530, 156, 170, 48, "Car Owner")
    cv.entity(1530, 610, 170, 48, "Admin")
    cv.entity(690, 18, 220, 48, "Authenticator App")
    cv.entity(560, 660, 250, 48, "OpenStreetMap")

    # Renter -> System (upper arrow)
    cv.bez_arrow((190, 412), (430, 390), on_circle(C, R, 190))
    cv.block(200, 232, [
        "account details, privacy consent,",
        "login: password + 6-digit code",
        "or recovery code",
        "ID photo + selfie",
        "booking request, driver choice",
        "typed contract name, payment method",
        "GPS location, review",
    ], size=19, lh=23)
    # System -> Renter (lower arrow)
    cv.bez_arrow(on_circle(C, R, 170), (420, 520), (190, 444))
    cv.block(200, 500, [
        "setup key + 8 recovery codes",
        "quote and price breakdown",
        "booking status, payment record",
        "trip map and ETA",
        "ID verification status",
    ], size=19, lh=23)

    # System -> Car Owner: curve up, then straight into the box
    pts = cv.bezier(on_circle(C, R, -50), (1080, 180), (1180, 180)) + [(1530, 180)]
    cv.arrow(pts)
    cv.block(1165, 56, [
        "setup key + 8 recovery codes",
        "booking requests",
        "live map and off-route alerts",
        "driver list, OR/CR status",
        "revenue reports and service reminders",
    ], size=19, lh=24)

    # Car Owner -> System: straight left, then curve down into the circle
    pts = [(1530, 204), (1530, 318), (1180, 318)] + cv.bezier((1180, 318), (1050, 318), on_circle(C, R, -20))
    cv.arrow(pts)
    cv.block(1165, 352, [
        "login: password + 6-digit code",
        "or recovery code",
        "vehicle details, OR + CR photos",
        "driver details + license photo",
        "approve / reject / start booking",
        "return inspection, maintenance, expenses",
    ], size=19, lh=22)

    # System -> Admin: curve down, then straight into the box
    pts = cv.bezier(on_circle(C, R, 30), (1080, 610), (1180, 610)) + [(1530, 610)]
    cv.arrow(pts)
    cv.block(1165, 500, [
        "setup key + 8 recovery codes",
        "pending documents to review",
        "system summary, audit log",
    ], size=19, lh=24)

    # Admin -> System: straight left, then curve up into the circle
    pts = [(1530, 634), (1180, 634)] + cv.bezier((1180, 634), (1050, 634), on_circle(C, R, 50))
    cv.arrow(pts)
    cv.block(1165, 668, [
        "login: password + 6-digit code",
        "or recovery code",
        "verify or reject ID, OR/CR, driver license",
    ], size=19, lh=24)

    # System -> Authenticator App (up arrow, left side)
    up_from = (770, C[1] - math.sqrt(R * R - (770 - C[0]) ** 2))
    cv.arrow([up_from, (770, 68)])
    cv.block(754, 176, ["setup key /", "(otpauth link)"], size=19, anchor="rs")
    # Authenticator App -> System (down arrow, right side)
    dn_to = (850, C[1] - math.sqrt(R * R - (850 - C[0]) ** 2))
    cv.arrow([(850, 68), dn_to])
    cv.block(866, 176, ["6-digit code", "(typed by the user)"], size=19)

    # System -> OpenStreetMap: the place search query goes down to the box
    cv.arrow([(745, 525), (640, 660)])
    cv.block(832, 590, ["place search query"], size=19)
    # OpenStreetMap -> System: matching places come back up
    cv.arrow([(720, 660), (819, 538)])
    cv.block(832, 618, ["matching places", "(name, address, coordinates)"], size=19, lh=23)

    cv.text(20, 758, "Legend:  rectangle = external entity    |    circle = process    |    arrow = data flow.  No data stores are shown in a Context Diagram.",
            size=17, color=NOTE)
    cv.save("Figure-3-Context-Diagram")


# ----------------------------------------------------------------------------
# Figure 4 (NEW): Level 1 DFD with 2FA
# ----------------------------------------------------------------------------
def build_level1():
    W = 1450

    EX, EW, EH = 8, 180, 28
    PX, PW = 425, 350
    SX, SW, SH = 1100, 340, 30
    ESP = 54          # space between entity boxes in one group
    TOP = 14
    GAP = 22

    rows = [
        {"p": "1.0", "h": 120, "lines": ["1.0 Manage Accounts,", "Login and Two-Factor", "Authentication"],
         "ents": [("Authenticator App", "6-digit code", "setup key / link"),
                  ("Renter", "login: password + code", "recovery codes, session"),
                  ("Car Owner", "login: password + code", "recovery codes, session"),
                  ("Admin", "login: password + code", "recovery codes, session")]},
        {"p": "2.0", "h": 64, "lines": ["2.0 Verify Renter Identity"],
         "ents": [("Renter", "ID photo + selfie", "ID status"),
                  ("Admin", "verify / reject ID", None)]},
        {"p": "3.0", "h": 64, "lines": ["3.0 Manage Vehicles", "and OR/CR"],
         "ents": [("Car Owner", "vehicle details, OR/CR", "OR/CR status"),
                  ("Admin", "verify / reject OR/CR", None)]},
        {"p": "4.0", "h": 64, "lines": ["4.0 Manage Drivers", "and Licenses"],
         "ents": [("Car Owner", "driver details + license", "driver list, status"),
                  ("Admin", "verify / reject license", None)]},
        {"p": "5.0", "h": 88, "lines": ["5.0 Manage Bookings,", "Contract and Payment"],
         "ents": [("Renter", "booking request, name", "quote, status, payment"),
                  ("Car Owner", "approve / reject / start", "booking request"),
                  ("OpenStreetMap", "matching places", "place search query")]},
        {"p": "6.0", "h": 88, "lines": ["6.0 Track Trip and", "Geofence Alerts"],
         "ents": [("Renter", "GPS location points", "trip map, ETA"),
                  ("Car Owner", None, "live map, alerts")]},
        {"p": "7.0", "h": 70, "lines": ["7.0 Inspect Return,", "Maintenance and Reports"],
         "ents": [("Car Owner", "inspection + expenses", "refund, reports")]},
        {"p": "8.0", "h": 64, "lines": ["8.0 Manage Reviews"],
         "ents": [("Renter", "review + rating", "rating"),
                  ("Car Owner", "review + rating", "rating")]},
        {"p": "9.0", "h": 64, "lines": ["9.0 Log Audits"],
         "ents": [("Admin", None, "audit log")]},
    ]

    # ---- place rows top to bottom ----
    procs = {}
    y = TOP
    for r in rows:
        n = len(r["ents"])
        span = (n - 1) * ESP + EH
        cy = y + span / 2
        procs[r["p"]] = (cy, r["h"], r["lines"], y)
        r["top"] = y
        r["span"] = span
        r["cy"] = cy
        y += span + (GAP + 4 if r["p"] == "6.0" else GAP)

    H = y + 68
    cv = Canvas(W, H)

    # ---- processes ----
    for p, (cy, h, lines, _) in procs.items():
        cv.rect(PX, cy - h / 2, PW, h, fill=PROC_FILL, stroke=PROC_LINE, width=2, rx=14)
        n = len(lines)
        start = cy - (n - 1) * 11 + 7
        for i, s in enumerate(lines):
            cv.text(PX + PW / 2, start + i * 23, s, size=20, bold=True, anchor="ms")

    # ---- entities and their arrows ----
    def ent(cy, name):
        cv.rect(EX, cy - EH / 2, EW, EH, fill=ENT_FILL, stroke=ENT_LINE, width=2)
        cv.text(EX + EW / 2, cy + 6, name, size=17, bold=True, anchor="ms")

    LX = EX + EW + 8  # label x (right of the entity box)

    def pair(cy, in_label, out_label):
        cv.arrow([(EX + EW, cy - 7), (PX, cy - 7)])
        cv.text(LX, cy - 10, in_label, size=17)
        cv.arrow([(PX, cy + 7), (EX + EW, cy + 7)])
        cv.text(LX, cy + 22, out_label, size=17)

    def single(cy, out_label):
        cv.arrow([(PX, cy), (EX + EW, cy)])
        cv.text(LX, cy - 6, out_label, size=17)

    def one_in(cy, in_label):
        cv.arrow([(EX + EW, cy), (PX, cy)])
        cv.text(LX, cy - 6, in_label, size=17)

    for r in rows:
        top = r["top"]
        for i, (name, in_label, out_label) in enumerate(r["ents"]):
            cy = top + EH / 2 + i * ESP
            ent(cy, name)
            if in_label and out_label:
                pair(cy, in_label, out_label)
            elif in_label:
                one_in(cy, in_label)
            elif out_label:
                single(cy, out_label)

    # ---- data stores ----
    rc = {p: procs[p][0] for p in procs}
    store_at = {
        "D1": ("D1  USERS", "1.0", -9),
        "D2": ("D2  RENTER_VERIFICATIONS", "2.0", -18),
        "D4": ("D4  VEHICLES", "3.0", -43),
        "D5": ("D5  VEHICLE_DOCUMENTS", "3.0", -5),
        "D3": ("D3  DRIVERS", "4.0", -26),
        "D6": ("D6  BOOKINGS", "5.0", -49),
        "D7": ("D7  CONTRACTS", "5.0", -13),
        "D8": ("D8  PAYMENTS", "6.0", -81),
        "D10": ("D10  LOCATIONS", "6.0", -45),
        "D11": ("D11  ALERTS", "6.0", -9),
        "D9": ("D9  INSPECTIONS", "7.0", -56),
        "D12": ("D12  MAINTENANCE_LOGS", "7.0", -20),
        "D13": ("D13  EXPENSES", "7.0", 16),
        "D14": ("D14  REVIEWS", "8.0", -23),
        "D15": ("D15  AUDIT_LOGS", "9.0", -34),
    }
    stores = {d: (label, rc[r] + off) for d, (label, r, off) in store_at.items()}
    for d, (label, cy) in stores.items():
        cv.store(SX, cy - SH / 2, SW, SH, label, size=19)

    # connections: (process, store, mode, label)
    conns = [
        ("1.0", "D1", "both", "users, 2FA data"),
        ("2.0", "D2", "both", "ID photos, status"),
        ("3.0", "D4", "both", "vehicles, safe zone"),
        ("3.0", "D5", "both", "OR and CR photos"),
        ("4.0", "D3", "both", "drivers, licenses"),
        ("5.0", "D6", "both", "bookings"),
        ("5.0", "D7", "write", "signed contracts"),
        ("5.0", "D8", "write", "payment records"),
        ("6.0", "D10", "write", "GPS points"),
        ("6.0", "D11", "both", "off-route alerts"),
        ("7.0", "D9", "both", "return inspections"),
        ("7.0", "D12", "both", "service logs"),
        ("7.0", "D13", "both", "expenses"),
        ("8.0", "D14", "write", "reviews, ratings"),
        ("9.0", "D15", "write", "audit records"),
        # cross reads / updates
        ("5.0", "D2", "read", "renter status"),
        ("5.0", "D4", "read", "rate + zone"),
        ("5.0", "D3", "read", "verified driver"),
        ("6.0", "D4", "read", "vehicle data"),
        ("6.0", "D6", "read", "active booking"),
        ("7.0", "D8", "read", "payments"),
        ("7.0", "D11", "read", "route alerts"),
        ("7.0", "D4", "write", "updated mileage"),
        ("8.0", "D6", "read", "completed trips"),
    ]
    own_stores = {"1.0": ["D1"], "2.0": ["D2"], "3.0": ["D4", "D5"], "4.0": ["D3"],
                  "5.0": ["D6", "D7", "D8"], "6.0": ["D10", "D11"], "7.0": ["D9", "D12", "D13"],
                  "8.0": ["D14"], "9.0": ["D15"]}

    # ---- lanes (vertical runs between process column and stores) ----
    lanes = {}
    for p, ds in own_stores.items():
        for i, d in enumerate(ds):
            lanes[(p, d)] = 786 + i * 14
    j = 0
    for p, d, mode, label in conns:
        if d not in own_stores[p]:
            lanes[(p, d)] = 826 + j * 18
            j += 1

    # ---- ports ----
    pconns = {p: [] for p in procs}
    sconns = {d: [] for d in stores}
    for c in conns:
        pconns[c[0]].append(c)
        sconns[c[1]].append(c)
    pport, sport = {}, {}
    for p, cs in pconns.items():
        cy, h, _, _ = procs[p]
        cs = sorted(cs, key=lambda c: lanes[(c[0], c[1])])
        n = len(cs)
        for i, c in enumerate(cs):
            py = cy if n == 1 else (cy - h / 2 + 12) + i * ((h - 24) / (n - 1))
            pport[(c[0], c[1])] = py
    for d, cs in sconns.items():
        dcy = stores[d][1]
        cs = sorted(cs, key=lambda c: procs[c[0]][0])
        n = len(cs)
        for i, c in enumerate(cs):
            sy = dcy if n == 1 else (dcy - 12) + i * (24 / (n - 1))
            sport[(c[0], c[1])] = sy

    # ---- arrows ----
    for c in conns:
        p, d, mode, label = c
        lane = lanes[(p, d)]
        py, sy = pport[(p, d)], sport[(p, d)]
        pts = [(PX + PW, py), (lane, py), (lane, sy), (SX, sy)]
        cv.arrow(pts, both=(mode == "both"))

    # ---- flow labels ----
    # cross-flow labels are placed by hand so they stay clear of the lines
    cross_lbl = {
        ("5.0", "D2"): ("ls", 832, 425),
        ("5.0", "D4"): ("ls", 850, 500),
        ("5.0", "D3"): ("ls", 868, 608),
        ("6.0", "D4"): ("ls", 886, 395),
        ("6.0", "D6"): ("ls", 904, 633),
        ("7.0", "D8"): ("ls", 922, 681),
        ("7.0", "D11"): ("ls", 940, 772),
        ("7.0", "D4"): ("rs", 946, 561),
        ("8.0", "D6"): ("ls", 976, 405),
    }
    for c in conns:
        p, d, mode, label = c
        is_own = d in own_stores[p]
        py, sy = pport[(p, d)], sport[(p, d)]
        if is_own:
            cv.text(SX - 10, sy - 6, label, size=16, anchor="rs", bg=True)
        else:
            anchor, lx, ly = cross_lbl[(p, d)]
            cv.text(lx, ly, label, size=15, anchor=anchor, bg=True)

    cv.text(8, y + 18,
            "Legend:  rectangle = external entity (drawn again near each process for clarity)   |   rounded box = process   |   open box = data store   |   arrow = data flow.",
            size=14, color=NOTE)
    cv.text(8, y + 36,
            "Processes 1.0 to 8.0 also send audit records to 9.0 Log Audits (arrows left out to keep the diagram clear). The full list of flows is in the tables.",
            size=14, color=NOTE)
    cv.text(8, y + 54,
            "All 15 data stores and all uploaded documents (.enc) keep 3 rotated backup copies inside the system; the server restores the newest valid copy when a file is damaged or missing.",
            size=14, color=NOTE)
    cv.save("Figure-4-DFD-Level-1")


def main():
    build_context()
    build_level1()


if __name__ == "__main__":
    main()
