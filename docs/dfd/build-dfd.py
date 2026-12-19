"""Build the DFD figures for RydeHaul (current system, with 2FA and guided booking).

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

    cv.text(20, 758, "Legend:  rectangle = external entity    |    circle = process    |    arrow = data flow.  No data stores are shown in a Context Diagram.",
            size=17, color=NOTE)
    cv.save("Figure-3-Context-Diagram")


# ----------------------------------------------------------------------------
# Figure 4 (NEW): Level 1 DFD with 2FA
# ----------------------------------------------------------------------------
def build_level1():
    W, H = 1680, 1100
    cv = Canvas(W, H)

    PX, PW = 430, 300           # process column (left edge, width)
    SX, SW, SH = 1270, 350, 34  # data store column (left edge, width, height)
    EX, EW, EH = 20, 170, 30    # entity column

    procs = {
        "1.0": (121, 206, ["1.0 Manage Accounts,", "Login and Two-Factor", "Authentication"]),
        "2.0": (275, 82, ["2.0 Verify Renter Identity"]),
        "3.0": (387, 82, ["3.0 Manage Vehicles and OR/CR"]),
        "4.0": (497, 82, ["4.0 Manage Drivers and Licenses"]),
        "5.0": (607, 82, ["5.0 Manage Bookings, Contract", "and Payment"]),
        "6.0": (717, 82, ["6.0 Track Trip and Geofence", "Alerts"]),
        "7.0": (813, 58, ["7.0 Inspect Return, Maintenance", "and Reports"]),
        "8.0": (921, 82, ["8.0 Manage Reviews"]),
        "9.0": (1013, 58, ["9.0 Log Audits"]),
    }
    # store: (label, cy)
    stores = {
        "D1": ("D1  USERS", 121),
        "D2": ("D2  RENTER_VERIFICATIONS", 275),
        "D4": ("D4  VEHICLES", 366),
        "D5": ("D5  VEHICLE_DOCUMENTS", 410),
        "D3": ("D3  DRIVERS", 497),
        "D6": ("D6  BOOKINGS", 582),
        "D7": ("D7  CONTRACTS", 626),
        "D8": ("D8  PAYMENTS", 670),
        "D10": ("D10  LOCATIONS", 702),
        "D11": ("D11  ALERTS", 744),
        "D9": ("D9  INSPECTIONS", 795),
        "D12": ("D12  MAINTENANCE_LOGS", 838),
        "D13": ("D13  EXPENSES", 881),
        "D14": ("D14  REVIEWS", 921),
        "D15": ("D15  AUDIT_LOGS", 1013),
    }

    # connections: (process, store, mode, label, label_y)   mode: both | write | read
    conns = [
        # process -> its own stores
        ("1.0", "D1", "both", "users, 2FA data", None),
        ("2.0", "D2", "both", "ID photos, status", None),
        ("3.0", "D4", "both", "vehicles, rates, safe zone", None),
        ("3.0", "D5", "both", "OR and CR photos", None),
        ("4.0", "D3", "both", "drivers, licenses, status", None),
        ("5.0", "D6", "both", "bookings", None),
        ("5.0", "D7", "write", "signed contracts", None),
        ("5.0", "D8", "write", "payment records", None),
        ("6.0", "D10", "write", "GPS points", None),
        ("6.0", "D11", "both", "off-route alerts", None),
        ("7.0", "D9", "both", "return inspections", None),
        ("7.0", "D12", "both", "service logs", None),
        ("7.0", "D13", "both", "expenses", None),
        ("8.0", "D14", "write", "reviews, ratings", None),
        ("9.0", "D15", "write", "audit records", None),
        # reads / updates between other processes and stores
        ("5.0", "D2", "read", "renter status", 390),
        ("5.0", "D3", "read", "verified driver", 526),
        ("5.0", "D4", "read", "rate, safe zone", 470),
        ("6.0", "D4", "read", "vehicle, safe zone", 606),
        ("6.0", "D6", "read", "active booking, route", 640),
        ("7.0", "D8", "read", "payments", 742),
        ("7.0", "D11", "read", "geofence alerts", 758),
        ("7.0", "D4", "write", "updated mileage", 452),
        ("8.0", "D6", "read", "completed booking", 858),
    ]
    own_stores = {"1.0": ["D1"], "2.0": ["D2"], "3.0": ["D4", "D5"], "4.0": ["D3"],
                  "5.0": ["D6", "D7", "D8"], "6.0": ["D10", "D11"], "7.0": ["D9", "D12", "D13"],
                  "8.0": ["D14"], "9.0": ["D15"]}

    # ---- processes ----
    for p, (cy, h, lines) in procs.items():
        cv.rect(PX, cy - h / 2, PW, h, fill=PROC_FILL, stroke=PROC_LINE, width=2, rx=14)
        n = len(lines)
        start = cy - (n - 1) * 12 + 2
        for i, s in enumerate(lines):
            cv.text(PX + PW / 2, start + i * 24, s, size=18, bold=True, anchor="ms")

    # ---- data stores ----
    for d, (label, cy) in stores.items():
        cv.store(SX, cy - SH / 2, SW, SH, label, size=17)

    # ---- lanes ----
    lanes = {}
    for p, ds in own_stores.items():
        for i, d in enumerate(ds):
            lanes[(p, d, "own")] = 746 + i * 22
    cross_i = 0
    for (p, d, mode, label, ly) in conns:
        if d not in own_stores[p]:
            lanes[(p, d, "cross")] = 840 + cross_i * 40
            cross_i += 1

    # ---- ports ----
    pconns = {p: [] for p in procs}
    sconns = {d: [] for d in stores}
    for c in conns:
        p, d = c[0], c[1]
        pconns[p].append(c)
        sconns[d].append(c)
    pport, sport = {}, {}
    for p, cs in pconns.items():
        cy, h, _ = procs[p]
        cs = sorted(cs, key=lambda c: lanes[(c[0], c[1], "own" if c[1] in own_stores[p] else "cross")])
        n = len(cs)
        for i, c in enumerate(cs):
            py = cy if n == 1 else (cy - h / 2 + 14) + i * ((h - 28) / (n - 1))
            pport[(c[0], c[1])] = py
    for d, cs in sconns.items():
        dcy = stores[d][1]
        cs = sorted(cs, key=lambda c: procs[c[0]][0])
        n = len(cs)
        for i, c in enumerate(cs):
            sy = dcy if n == 1 else (dcy - 12) + i * (24 / (n - 1))
            sport[(c[0], c[1])] = sy

    # ---- arrows between processes and stores (all lines first, then all labels) ----
    for c in conns:
        p, d, mode, label, ly = c
        is_own = d in own_stores[p]
        lane = lanes[(p, d, "own" if is_own else "cross")]
        py, sy = pport[(p, d)], sport[(p, d)]
        pts = [(PX + PW, py), (lane, py), (lane, sy), (SX, sy)]
        cv.arrow(pts, both=(mode == "both"))
    for c in conns:
        p, d, mode, label, ly = c
        is_own = d in own_stores[p]
        lane = lanes[(p, d, "own" if is_own else "cross")]
        py, sy = pport[(p, d)], sport[(p, d)]
        if is_own:
            cv.text(SX - 12, sy - 7, label, size=16, anchor="rs", bg=True)
        elif label == "completed booking":
            cv.text(lane - 8, ly, label, size=16, anchor="rs", bg=True)
        else:
            mid_y = ly if ly else (py + sy) / 2 + 2
            cv.text(lane + 8, mid_y, label, size=16, anchor="ls", bg=True)

    # ---- entities and their arrows (all horizontal, so labels stay clear) ----
    def ent(cy, name):
        cv.rect(EX, cy - EH / 2, EW, EH, fill=ENT_FILL, stroke=ENT_LINE, width=2)
        cv.text(EX + EW / 2, cy + 2, name, size=17, bold=True, anchor="ms")

    def pair(cy, in_label, out_label):
        """Entity at center cy: data in to process (top arrow) and out (bottom arrow)."""
        cv.arrow([(EX + EW, cy - 6), (PX, cy - 6)])
        cv.text(EX + EW + 8, cy - 11, in_label, size=16)
        cv.arrow([(PX, cy + 6), (EX + EW, cy + 6)])
        cv.text(EX + EW + 8, cy + 22, out_label, size=16)

    def single(cy, out_label):
        """Entity at center cy: one arrow from process to entity."""
        cv.arrow([(PX, cy), (EX + EW, cy)])
        cv.text(EX + EW + 8, cy - 6, out_label, size=16)

    def one_in(cy, in_label):
        """Entity at center cy: one arrow from entity to process."""
        cv.arrow([(EX + EW, cy), (PX, cy)])
        cv.text(EX + EW + 8, cy - 6, in_label, size=16)

    # 1.0: all four entities (login and 2FA setup)
    for cy, name, ins, outs in [
        (42, "Authenticator App", "6-digit code", "setup key / otpauth link"),
        (94, "Renter", "login: password + code", "recovery codes, session"),
        (146, "Car Owner", "login: password + code", "recovery codes, session"),
        (198, "Admin", "login: password + code", "recovery codes, session"),
    ]:
        ent(cy, name)
        pair(cy, ins, outs)

    # 2.0
    ent(250, "Renter")
    pair(250, "ID photo + selfie", "ID status")
    ent(300, "Admin")
    one_in(300, "verify / reject ID")

    # 3.0
    ent(362, "Car Owner")
    pair(362, "vehicle details, OR/CR", "OR/CR status")
    ent(412, "Admin")
    one_in(412, "verify / reject OR/CR")

    # 4.0
    ent(472, "Car Owner")
    pair(472, "driver details + license", "driver list, status")
    ent(522, "Admin")
    one_in(522, "verify / reject license")

    # 5.0
    ent(582, "Renter")
    pair(582, "booking request, contract", "quote, status, payment")
    ent(632, "Car Owner")
    pair(632, "approve / reject / start", "booking request")

    # 6.0
    ent(692, "Renter")
    pair(692, "GPS location points", "trip map, ETA")
    ent(742, "Car Owner")
    single(742, "live map, off-route alert")

    # 7.0
    ent(813, "Car Owner")
    pair(813, "inspection, service, expense", "refund, reports, reminders")

    # 8.0
    ent(896, "Renter")
    pair(896, "review + rating", "rating")
    ent(946, "Car Owner")
    pair(946, "review + rating", "rating")

    # 9.0
    ent(1013, "Admin")
    single(1013, "audit log")

    cv.text(20, 1066, "Legend:  rectangle = external entity (drawn again near each process for clarity)   |   rounded box = process   |   open rectangle = data store   |   arrow = data flow.",
            size=15, color=NOTE)
    cv.text(20, 1084, "Processes 1.0 to 8.0 also send audit records to 9.0 Log Audits (arrows left out to keep the diagram clear). Full list of flows is in the tables.",
            size=15, color=NOTE)
    cv.save("Figure-4-DFD-Level-1")


def main():
    build_context()
    build_level1()


if __name__ == "__main__":
    main()
