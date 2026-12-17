#!/usr/bin/env python3
"""
Pure-Python sprite sheet extractor for Gojo_Sprite.png.
No external dependencies required (uses only Python stdlib: zlib, struct, collections, json).

Extracts all 32 sprites across the 4 rows:
  Row 0: idle_front (0..3), idle_side (4..7)
  Row 1: walk_row1 (0..7)
  Row 2: walk_row2 (0..7)
  Row 3: jump (0..7) -> start (0..1), rise (2..3), peak/float (4..5), land (6..7)

Outputs:
  - media/gojo-sprites.png  (transparent RGBA sprite sheet)
  - media/gojo-sprites.json (frame dimensions and named animations)
"""

import collections
import json
import os
import struct
import sys
import zlib


def read_png(path):
    with open(path, "rb") as f:
        data = f.read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Not a PNG file")
    pos = 8
    idat = bytearray()
    w = h = color_type = 0
    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            w, h, bit_depth, color_type, comp, flt, interlace = struct.unpack(
                ">IIBBBBB", chunk
            )
            if bit_depth != 8 or interlace != 0:
                raise ValueError("Unsupported PNG format")
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break

    raw = zlib.decompress(bytes(idat))
    bpp = 3 if color_type == 2 else 4
    stride = w * bpp
    img = bytearray(w * h * bpp)

    def paeth(a, b, c):
        p = a + b - c
        pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
        if pa <= pb and pa <= pc:
            return a
        return b if pb <= pc else c

    for y in range(h):
        ftype = raw[y * (stride + 1)]
        row_start = y * (stride + 1) + 1
        out_start = y * stride
        prev_start = (y - 1) * stride
        for x in range(stride):
            v = raw[row_start + x]
            a = img[out_start + x - bpp] if x >= bpp else 0
            b = img[prev_start + x] if y > 0 else 0
            c = img[prev_start + x - bpp] if (y > 0 and x >= bpp) else 0
            if ftype == 0:
                val = v
            elif ftype == 1:
                val = (v + a) & 0xFF
            elif ftype == 2:
                val = (v + b) & 0xFF
            elif ftype == 3:
                val = (v + ((a + b) >> 1)) & 0xFF
            elif ftype == 4:
                val = (v + paeth(a, b, c)) & 0xFF
            else:
                raise ValueError(f"Unknown PNG filter: {ftype}")
            img[out_start + x] = val

    return w, h, bpp, img


def write_png_rgba(path, w, h, rgba):
    def make_chunk(ctype, data):
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    raw = bytearray()
    stride = w * 4
    for y in range(h):
        raw.append(0)  # Filter type 0 (None)
        raw.extend(rgba[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    compressed = zlib.compress(bytes(raw), level=9)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + make_chunk(b"IHDR", ihdr)
        + make_chunk(b"IDAT", compressed)
        + make_chunk(b"IEND", b"")
    )
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png)


def is_bg_or_grid(r, g, b):
    """
    Returns True if a pixel looks like the light grey-blue background
    or the slate/blue grid lines (not Gojo's dark outline, suit, warm skin, or bright white hair).
    """
    lum = (r * 299 + g * 587 + b * 114) // 1000

    # Dark outline, hair outline, blindfold, or black suit -> keep!
    if lum < 115:
        return False

    # Warm skin tones (peach: R clearly > B and R >= G) -> keep!
    if r - b >= 14 and r >= g:
        return False

    # Bright white / lavender-white hair highlights -> keep!
    # Background maxes out around (210, 216, 220); hair is (220..255, 222..255, 232..255)
    if r >= 215 or g >= 220 or b >= 225:
        return False

    # 1. Background grey-blue: around (192..214, 200..219, 205..223)
    if 185 <= r <= 214 and 194 <= g <= 219 and 198 <= b <= 224 and (b - r) <= 24:
        return True

    # 2. Blue / slate grid lines: around (110..195, 130..205, 150..222) with cool tint
    if 105 <= r <= 198 and 125 <= g <= 208 and 145 <= b <= 224 and b >= r + 4:
        return True

    # 3. Neutral grey grid lines (like vertical dividers ~ (155, 165, 174))
    if 135 <= r <= 195 and 145 <= g <= 202 and 155 <= b <= 212 and abs(g - r) <= 16 and b >= r:
        return True

    return False


def is_solid_sprite_core(r, g, b):
    """Pixels that clearly belong to Gojo (dark outline/suit, warm skin, or bright white hair)."""
    lum = (r * 299 + g * 587 + b * 114) // 1000
    if lum < 95:
        return True
    if r - b >= 16 and r >= g and lum >= 100:
        return True
    if r >= 220 and g >= 222 and b >= 230:
        return True
    return False


def extract_cell(w, h, bpp, img, x0, y0, x1, y1):
    """Extract a single sprite from bounding box [x0, x1) x [y0, y1) with background removed."""
    cw = x1 - x0
    ch = y1 - y0

    def get_rgb(lx, ly):
        i = ((y0 + ly) * w + (x0 + lx)) * bpp
        return img[i], img[i + 1], img[i + 2]

    # Step 1: Flood-fill from all 4 borders of the cell through bg/grid pixels
    bg = bytearray(cw * ch)
    q = collections.deque()

    def try_seed(lx, ly):
        idx = ly * cw + lx
        if bg[idx]:
            return
        r, g, b = get_rgb(lx, ly)
        if is_bg_or_grid(r, g, b):
            bg[idx] = 1
            q.append((lx, ly))

    for lx in range(cw):
        try_seed(lx, 0)
        try_seed(lx, ch - 1)
    for ly in range(ch):
        try_seed(0, ly)
        try_seed(cw - 1, ly)

    while q:
        lx, ly = q.popleft()
        for nx, ny in ((lx - 1, ly), (lx + 1, ly), (lx, ly - 1), (lx, ly + 1)):
            if 0 <= nx < cw and 0 <= ny < ch:
                nidx = ny * cw + nx
                if not bg[nidx]:
                    r, g, b = get_rgb(nx, ny)
                    if is_bg_or_grid(r, g, b):
                        bg[nidx] = 1
                        q.append((nx, ny))

    # Step 2: Find bounding box of core sprite pixels so we know where the head vs body is
    core_ys = [ly for ly in range(ch) for lx in range(cw) if not bg[ly * cw + lx] and is_solid_sprite_core(*get_rgb(lx, ly))]
    if not core_ys:
        return cw, ch, bytearray(cw * ch * 4), (0, 0, cw, ch)
    top_y = min(core_ys)
    bot_y = max(core_ys)
    body_split_y = top_y + int((bot_y - top_y) * 0.36)  # Below hair/blindfold

    # Step 3: Remove any enclosed background/grid pockets in the lower body (e.g. between legs/arms)
    for ly in range(body_split_y, ch):
        for lx in range(cw):
            idx = ly * cw + lx
            if not bg[idx]:
                r, g, b = get_rgb(lx, ly)
                if is_bg_or_grid(r, g, b):
                    bg[idx] = 1

    # Step 4: Clean up isolated small non-core speckles (e.g. stray border/grid fragments)
    # Keep only connected components that contain at least 20 solid sprite core pixels
    visited = bytearray(cw * ch)
    keep = bytearray(cw * ch)
    for ly in range(ch):
        for lx in range(cw):
            idx = ly * cw + lx
            if bg[idx] or visited[idx]:
                continue
            comp = []
            core_count = 0
            cq = collections.deque([(lx, ly)])
            visited[idx] = 1
            while cq:
                cx, cy = cq.popleft()
                cidx = cy * cw + cx
                comp.append(cidx)
                if is_solid_sprite_core(*get_rgb(cx, cy)):
                    core_count += 1
                for nx, ny in (
                    (cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1),
                    (cx - 1, cy - 1), (cx + 1, cy - 1), (cx - 1, cy + 1), (cx + 1, cy + 1),
                ):
                    if 0 <= nx < cw and 0 <= ny < ch:
                        nidx = ny * cw + nx
                        if not bg[nidx] and not visited[nidx]:
                            visited[nidx] = 1
                            cq.append((nx, ny))
            if core_count >= 25:
                for cidx in comp:
                    keep[cidx] = 1

    # Step 5: Soften / strip 1px bluish grid fringe touching background
    rgba = bytearray(cw * ch * 4)
    min_x, min_y, max_x, max_y = cw, ch, -1, -1
    for ly in range(ch):
        for lx in range(cw):
            idx = ly * cw + lx
            if not keep[idx]:
                continue
            r, g, b = get_rgb(lx, ly)
            # Check if adjacent to transparent pixel AND looks like blue/grey halo
            touches_bg = False
            for nx, ny in ((lx - 1, ly), (lx + 1, ly), (lx, ly - 1), (lx, ly + 1)):
                if nx < 0 or nx >= cw or ny < 0 or ny >= ch or not keep[ny * cw + nx]:
                    touches_bg = True
                    break
            lum = (r * 299 + g * 587 + b * 114) // 1000
            if touches_bg and 100 <= lum <= 215 and r < 210 and b < 224 and b >= r + 8 and not (r - b >= 14):
                # Strip blue-ish grid anti-alias halo pixel on outer edge (never white hair)
                continue
            p = idx * 4
            rgba[p] = r
            rgba[p + 1] = g
            rgba[p + 2] = b
            rgba[p + 3] = 255
            if lx < min_x:
                min_x = lx
            if lx > max_x:
                max_x = lx
            if ly < min_y:
                min_y = ly
            if ly > max_y:
                max_y = ly

    return cw, ch, rgba, (min_x, min_y, max_x, max_y)


def find_row_segments(w, h, bpp, img, y0, y1):
    segs = []
    in_seg = False
    start = 0
    for x in range(48, w - 4):
        dark_cnt = 0
        for y in range(y0, y1):
            i = (y * w + x) * bpp
            if img[i] < 75 and img[i + 1] < 75 and img[i + 2] < 75:
                dark_cnt += 1
        if dark_cnt >= 3 and not in_seg:
            in_seg = True
            start = x
        elif dark_cnt < 3 and in_seg:
            in_seg = False
            if x - start > 15:
                segs.append((start, x))
    if in_seg and (w - 4) - start > 15:
        segs.append((start, w - 4))
    return segs


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    src_path = os.path.join(root, "Gojo_Sprite.png")
    out_png = os.path.join(root, "media", "gojo-sprites.png")
    out_json = os.path.join(root, "media", "gojo-sprites.json")
    preview_path = sys.argv[1] if len(sys.argv) > 1 else None

    w, h, bpp, img = read_png(src_path)

    # Row vertical bands (excluding text labels and thick section borders)
    row_defs = [
        ("stand", 128, 303),
        ("walk1", 347, 511),
        ("walk2", 516, 686),
        ("jump", 744, 982),
    ]

    extracted_rows = []
    max_sprite_w = 0
    max_sprite_h = 0

    for row_name, y0, y1 in row_defs:
        segs = find_row_segments(w, h, bpp, img, y0, y1)
        if len(segs) != 8:
            raise RuntimeError(f"Expected 8 sprites in {row_name}, found {len(segs)}: {segs}")
        row_frames = []
        for sx0, sx1 in segs:
            pad_x = 12
            cx0 = max(48, sx0 - pad_x)
            cx1 = min(w - 2, sx1 + pad_x)
            cw, ch, rgba, bbox = extract_cell(w, h, bpp, img, cx0, y0, cx1, y1)
            min_x, min_y, max_x, max_y = bbox
            sw = max_x - min_x + 1
            sh = max_y - min_y + 1
            max_sprite_w = max(max_sprite_w, sw)
            max_sprite_h = max(max_sprite_h, sh)
            row_frames.append((cw, ch, rgba, bbox))
        extracted_rows.append((row_name, row_frames))
        print(f"Row {row_name}: extracted {len(row_frames)} frames")

    # Uniform cell dimensions with comfortable padding
    cell_w = max_sprite_w + 16
    cell_h = max_sprite_h + 16
    # Make even dimensions
    cell_w += cell_w % 2
    cell_h += cell_h % 2
    print(f"Max sprite size: {max_sprite_w}x{max_sprite_h} -> cell size: {cell_w}x{cell_h}")

    cols = 8
    rows = 4
    sheet_w = cols * cell_w
    sheet_h = rows * cell_h
    sheet = bytearray(sheet_w * sheet_h * 4)

    for r_idx, (row_name, row_frames) in enumerate(extracted_rows):
        for c_idx, (cw, ch, rgba, (min_x, min_y, max_x, max_y)) in enumerate(row_frames):
            sw = max_x - min_x + 1
            sh = max_y - min_y + 1
            # Center horizontally; align feet near bottom (with 6px margin)
            # For jump rise/peak frames (row 3, cols 2..5), center vertically so floating looks smooth!
            dst_x0 = c_idx * cell_w + (cell_w - sw) // 2
            if row_name == "jump" and c_idx in (2, 3, 4, 5):
                dst_y0 = r_idx * cell_h + (cell_h - sh) // 2
            else:
                dst_y0 = r_idx * cell_h + (cell_h - 6 - sh)

            for sy in range(sh):
                src_y = min_y + sy
                dst_y = dst_y0 + sy
                for sx in range(sw):
                    src_x = min_x + sx
                    sp = (src_y * cw + src_x) * 4
                    a = rgba[sp + 3]
                    if a == 0:
                        continue
                    dp = (dst_y * sheet_w + (dst_x0 + sx)) * 4
                    sheet[dp : dp + 4] = rgba[sp : sp + 4]

    write_png_rgba(out_png, sheet_w, sheet_h, sheet)
    print(f"Wrote transparent sprite sheet: {out_png} ({sheet_w}x{sheet_h})")

    meta = {
        "frameWidth": cell_w,
        "frameHeight": cell_h,
        "columns": cols,
        "rows": rows,
        "defaultFacing": "right",
        "animations": {
            "idleFront": {"frames": [[0, 0], [0, 1], [0, 2], [0, 3]], "fps": 4},
            "idleSide": {"frames": [[0, 4], [0, 5], [0, 6], [0, 7]], "fps": 4},
            "walk": {
                "frames": [
                    [1, 4], [1, 5], [1, 6], [1, 7],
                    [2, 4], [2, 5], [2, 6], [2, 7]
                ],
                "fps": 9,
            },
            "walkAlt": {
                "frames": [
                    [1, 0], [1, 1], [1, 2], [1, 3],
                    [2, 0], [2, 1], [2, 2], [2, 3]
                ],
                "fps": 9,
            },
            "float": {
                "frames": [[3, 2], [3, 3], [3, 4], [3, 5]],
                "fps": 4,
            },
            "jumpStart": {"frames": [[3, 0], [3, 1]], "fps": 6},
            "jumpLand": {"frames": [[3, 6], [3, 7]], "fps": 6},
        },
    }
    with open(out_json, "w") as f:
        json.dump(meta, f, indent=2)
    print(f"Wrote metadata: {out_json}")

    if preview_path:
        # Render on a dark/medium checkerboard with subtle grid lines to inspect alpha cleanly
        prev = bytearray(sheet_w * sheet_h * 4)
        for y in range(sheet_h):
            for x in range(sheet_w):
                is_cell_border = (x % cell_w == 0) or (y % cell_h == 0)
                if is_cell_border:
                    br, bg_c, bb = 90, 90, 110
                else:
                    checker = ((x // 10) + (y // 10)) % 2
                    br, bg_c, bb = (35, 38, 48) if checker == 0 else (52, 56, 68)
                p = (y * sheet_w + x) * 4
                a = sheet[p + 3]
                if a > 0:
                    prev[p : p + 4] = sheet[p : p + 4]
                else:
                    prev[p] = br
                    prev[p + 1] = bg_c
                    prev[p + 2] = bb
                    prev[p + 3] = 255
        write_png_rgba(preview_path, sheet_w, sheet_h, prev)
        print(f"Wrote preview: {preview_path}")


if __name__ == "__main__":
    main()
