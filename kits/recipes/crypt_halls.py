"""Halls of a crypt seen from above (kits/crypt-halls.md): the stones, slabs, gates, lights and things of ARPG's dungeon.

A game that owns its layout as boxes builds its look from it with these pieces: walls are laid from single blocks in
half-metre courses, so any length fits without stretching and a wall can be cut down to its first course where it hides a
fight. Every piece lies inside the box it stands for.

One run makes every piece as a node of one GLB, all on one baked atlas; ``arguments`` are the schema version. The inputs are
the CC0 Poly Haven stone and planks (``stoneColour``, ``stoneHeight``, ``woodColour``) and ``nodes``, the undead's
recipe, whose shader arithmetic this one borrows.

Blender's axes: Z up; a piece's front looks along -Y (glTF +Z). The origin is the middle of its foot, or the hinge of what turns.
"""
import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

RECIPE = "crypt-halls-v1"
ATLAS = 2048
GLOW = (1.0, .56, .16)


class Piece:
    """One node: closed shapes with a paint each and a shade per stone."""

    def __init__(self, name, seed=0):
        self.name = name
        self.bm = bmesh.new()
        self.shade = self.bm.faces.layers.float.new("shade")
        self.paints = []
        self.random = random.Random(f"{name}/{seed}")
        self.extras = {}

    def slot(self, paint):
        if paint not in self.paints:
            self.paints.append(paint)
        return self.paints.index(paint)

    def take(self, made, paint, shade=None, matrix=None):
        """Everything new in the mesh gets the paint."""
        verts = [v for v in made if v.is_valid]
        if matrix is not None:
            bmesh.ops.transform(self.bm, matrix=matrix, verts=verts)
        shade = self.random.uniform(.78, 1.14) if shade is None else shade
        faces = {f for v in verts for f in v.link_faces}
        for face in faces:
            face.material_index = self.slot(paint)
            face[self.shade] = shade
        return faces

    def box(self, lo, hi, paint="stone", bevel=.022, rough=0.0, chips=0, shade=None, matrix=None):
        """A dressed block from ``lo`` to ``hi``; ``rough`` pulls its corners in, ``chips`` knocks some off."""
        before = set(self.bm.verts)
        lo, hi = Vector(lo), Vector(hi)
        size, middle = hi - lo, (hi + lo) / 2
        bmesh.ops.create_cube(self.bm, size=1, matrix=Matrix.Translation(middle) @ Matrix.Diagonal((*size, 1)))
        new = [v for v in self.bm.verts if v not in before]
        for v in new:
            for axis in range(3):
                v.co[axis] -= math.copysign(self.random.uniform(0, rough), v.co[axis] - middle[axis])
        if chips:
            for v in self.random.sample(new, chips):
                bmesh.ops.bevel(self.bm, geom=[v], offset=self.random.uniform(.05, .10), segments=1, affect="VERTICES")
            new = [v for v in self.bm.verts if v not in before]
        if bevel:
            edges = list({e for v in new for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=min(bevel, min(size) * .3), segments=1, affect="EDGES", clamp_overlap=True)
        return self.take([v for v in self.bm.verts if v not in before], paint, shade, matrix)

    def lathe(self, profile, paint, sides=10, shade=None, matrix=None, soft=True):
        """[(radius, height)] turned about Z; a zero radius closes it."""
        before = set(self.bm.verts)
        rings = []
        for radius, height in profile:
            rings.append([self.bm.verts.new((0, 0, height))] if radius <= 0 else
                         [self.bm.verts.new((radius * math.cos(math.tau * (i + .5) / sides), radius * math.sin(math.tau * (i + .5) / sides), height)) for i in range(sides)])
        for a, b in zip(rings, rings[1:]):
            for i in range(sides):
                j = (i + 1) % sides
                corners = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
                self.bm.faces.new(list(dict.fromkeys(corners)))
        for ring, flip in ((rings[0], True), (rings[-1], False)):
            if len(ring) > 1:
                self.bm.faces.new(ring[::-1] if flip else ring)
        faces = self.take([v for v in self.bm.verts if v not in before], paint, shade, matrix)
        for face in faces:
            face.smooth = soft and len(face.verts) <= 4
        return faces

    def rod(self, a, b, radius, paint, sides=6, shade=None, ends=1.0):
        a, b = Vector(a), Vector(b)
        way = b - a
        turn = Vector((0, 0, 1)).rotation_difference(way).to_matrix().to_4x4()
        return self.lathe([(radius * ends, 0), (radius, way.length)], paint, sides, shade, Matrix.Translation(a) @ turn)

    def finish(self):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        if self.name.split("-")[0] in ("floor", "block", "cap", "post", "slab", "threshold", "niche", "crate", "chest", "hatch", "rubble") and self.name != "chest-lid":
            # Nobody looks at them from below.
            bmesh.ops.delete(self.bm, geom=[f for f in self.bm.faces if f.normal.z < -.6], context="FACES")
        bmesh.ops.triangulate(self.bm, faces=[f for f in self.bm.faces if len(f.verts) > 4])
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


at = lambda x=0, y=0, z=0, turn=0, tilt=0, roll=0: Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Rotation(math.radians(tilt), 4, "X") @ Matrix.Rotation(math.radians(roll), 4, "Y")
GAP = .006


# ---------------------------------------------------------------- walls

def block(name, length, seed, chips=0):
    p = Piece(name, seed)
    h = length / 2
    p.box((-h + GAP, -.25, GAP), (h - GAP, .25, .5 - GAP), bevel=.026, rough=.012, chips=chips, shade=1)
    return p


def cap(name, length, seed):
    """A coping stone on top of the wall, a hand wider than it."""
    p = Piece(name, seed)
    h = length / 2
    p.box((-h + GAP, -.29, 0), (h - GAP, .29, .13), bevel=.035, rough=.014, chips=1, shade=1.05)
    return p


def post():
    """A gate post: four dressed stones, a cap and room for a bowl of fire on it."""
    p = Piece("post")
    for i in range(4):
        inset = .012 if i % 2 else 0
        p.box((-.25 + inset, -.25 + inset, i * .5 + GAP), (.25 - inset, .25 - inset, i * .5 + .5 - GAP), bevel=.03, rough=.006, chips=i == 2)
    p.box((-.31, -.31, 2.0), (.31, .31, 2.12), bevel=.03, rough=.008)
    p.box((-.23, -.23, 2.12), (.23, .23, 2.2), bevel=.03)
    return p


def skull(p, matrix, shade=None):
    p.lathe([(0, 0), (.055, .012), (.083, .05), (.088, .09), (.066, .135), (.03, .155), (0, .158)], "bone", 8, shade, matrix @ Matrix.Diagonal((.9, 1.12, 1, 1)))
    p.box((-.045, -.095, -.012), (.045, -.02, .05), "bone", .012, shade=shade, matrix=matrix)
    for x in (-.034, .034):
        p.lathe([(0, -.016), (.021, 0), (0, .016)], "void", 6, 1, matrix @ at(x, -.082, .068, tilt=90))


def bone(p, a, b, thick=.016):
    a, b = Vector(a), Vector(b)
    p.rod(a, b, thick, "bone", 5)
    for end in (a, b):
        p.lathe([(0, -.026), (.027, -.008), (.027, .008), (0, .026)], "bone", 6, None, Matrix.Translation(end))


def candle(p, x, y, z, height, radius=.022):
    p.lathe([(radius * 1.15, 0), (radius, .02), (radius * .95, height), (0, height - .006)], "wax", 7, None, at(x, y, z))
    p.lathe([(0, 0), (.011, .016), (.006, .036), (0, .052)], "glow", 5, 1, at(x, y, z + height + .004))


def niche():
    """A burial niche, two courses high: bones and a candle behind a stone lip."""
    p = Piece("niche")
    p.box((-.7 + GAP, -.25, GAP), (.7 - GAP, .25, .13), rough=.006)
    p.box((-.7 + GAP, -.25, .86), (.7 - GAP, .25, 1 - GAP), rough=.006, chips=1)
    for side in (-1, 1):
        x0, x1 = sorted((side * (.7 - GAP), side * .45))
        p.box((x0, -.25, .13), (x1, .25, .86), rough=.006)
    p.box((-.46, .12, .12), (.46, .25, .87), bevel=0, shade=.7)
    p.box((-.46, -.2, .12), (.46, .14, .135), "void", 0, shade=1)
    skull(p, at(-.24, -.02, .135, turn=12))
    skull(p, at(.02, .02, .135, turn=-20))
    skull(p, at(-.12, .04, .27, turn=5, tilt=8))
    for i, (x, turn) in enumerate(((.18, 10), (.24, -14), (.13, 24))):
        d = Vector((math.sin(math.radians(turn)), 1, 0)) * .13
        bone(p, Vector((x, -.02, .165 + i * .03)) - d, Vector((x, -.02, .165 + i * .03)) + d)
    candle(p, .34, -.12, .13, .13)
    candle(p, .39, -.05, .13, .08)
    p.extras["light"] = [.34, .32, .14]
    return p


# ---------------------------------------------------------------- floor

SLABS = {
    "floor-a": [(0, 0, 1.2, .8), (1.2, 0, .8, .8), (0, .8, .7, 1.2), (.7, .8, 1.3, .55), (.7, 1.35, .75, .65), (1.45, 1.35, .55, .65)],
    "floor-b": [(0, 0, .75, .65), (.75, 0, 1.25, .65), (0, .65, 1.35, .7), (1.35, .65, .65, .7), (0, 1.35, .6, .65), (.6, 1.35, 1.4, .65)],
    "floor-c": [(0, 0, 1, 1), (1, 0, 1, .5), (1, .5, .55, .5), (1.55, .5, .45, .5), (0, 1, .5, 1), (.5, 1, .8, 1), (1.3, 1, .7, 1)],
    "floor-grave": [(0, 0, .5, 1.1), (0, 1.1, .5, .9), (1.5, 0, .5, .8), (1.5, .8, .5, 1.2)],
}


def floor(name):
    """Two metres square of old slabs. Their tops are the ground, within a centimetre."""
    p = Piece(name)
    for x, y, w, d in SLABS[name]:
        sink = p.random.uniform(0, .009)
        p.box((x - 1 + .008, y - 1 + .008, -.12), (x - 1 + w - .008, y - 1 + d - .008, -sink), "floor", .014, .005, chips=p.random.random() < .5)
    if name == "floor-grave":
        # Somebody's ledger stone, its cross worn by feet.
        p.box((-.49, -.99, -.12), (.49, .99, -.004), "floor", .016, .002, shade=1.16)
        p.box((-.06, -.62, -.01), (.06, .72, .010), "floor", .006, shade=1.22)
        for side in (-1, 1):
            x0, x1 = sorted((side * .055, side * .27))
            p.box((x0, .28, -.01), (x1, .40, .010), "floor", .006, shade=1.22)
        p.box((-.34, -.86, -.01), (.34, -.74, .008), "floor", .006, shade=1.0)
    p.box((-1, -1, -.13), (1, 1, -.045), "mortar", 0, shade=1)
    return p


def slab(name, seed):
    """What platforms, steps, bridges and ramps are paved with."""
    p = Piece(name, seed)
    p.box((-.325 + GAP, -.325 + GAP, 0), (.325 - GAP, .325 - GAP, .15), "floor", .02, .006, chips=1, shade=1.1)
    return p


# ---------------------------------------------------------------- gate, hatch, crate, chest

def threshold():
    p = Piece("threshold")
    for y0, y1 in ((-.25, -.045), (.045, .25)):
        p.box((-.9, y0, -.12), (.9, y1, .006), "floor", .012, .003, shade=1.1)
    p.box((-.9, -.05, -.12), (.9, .05, -.05), "void", 0, shade=1)
    return p


def gate():
    """An iron grate as wide as the doorway. It stands in the slot of its threshold and sinks into the floor."""
    p = Piece("gate")
    for i in range(8):
        x = -.84 + i * .24
        p.box((x - .02, -.02, 0), (x + .02, .02, 1.86), "iron", .006)
        p.lathe([(.034, 0), (.020, .03), (0, .15)], "iron", 4, None, at(x, 0, 1.85, turn=45), soft=False)
    for z in (.12, .66, 1.2, 1.7):
        p.box((-.89, -.032, z), (.89, .032, z + .065), "iron", .008)
        for i in range(8):
            p.lathe([(.022, 0), (.014, .014), (0, .018)], "iron", 5, None, at(-.84 + i * .24, -.032, z + .032, tilt=90))
    return p


def hatch():
    """The way out: an iron-bound double door in the floor, over a stair one never sees."""
    p = Piece("hatch")
    for x0, y0, x1, y1 in ((-.62, -.62, .62, -.5), (-.62, .5, .62, .62), (-.62, -.5, -.5, .5), (.5, -.5, .62, .5)):
        p.box((x0 + .004, y0 + .004, -.1), (x1 - .004, y1 - .004, .03), "floor", .014, .003, shade=1.15)
    for side in (-1, 1):
        for i in range(3):
            x0 = side * (.008 + i * .163)
            x1 = side * (.008 + i * .163 + .157)
            p.box((min(x0, x1), -.49, -.02), (max(x0, x1), .49, .028), "wood", .008, .002)
        for y in (-.36, .36):
            x0, x1 = sorted((side * .02, side * .48))
            p.box((x0, y - .035, .024), (x1, y + .035, .042), "iron", .005)
        ring = [Vector((side * .1 + .055 * math.cos(a), .055 * math.sin(a), .045)) for a in [math.tau * i / 8 for i in range(8)]]
        for a, b in zip(ring, ring[1:] + ring[:1]):
            p.rod(a, b, .009, "iron", 4)
    return p


def crate():
    """Two iron-cornered crates, one on the other: half a metre square and a metre high."""
    p = Piece("crate")
    for level, turn in ((0, 0), (.5, 0)):
        M = at(0, 0, level, turn)
        p.box((-.225, -.225, .02), (.225, .225, .48), "wood", .004, matrix=M, shade=.75)
        for x in (-.222, .222):
            for y in (-.222, .222):
                p.box((x - .028, y - .028, .004), (x + .028, y + .028, .496), "wood",  0, matrix=M)
        for z in (.03, .465):
            for sign in (-1, 1):
                p.box((-.2, sign * .235 - .013, z - .026), (.2, sign * .235 + .013, z + .026), "wood", 0, matrix=M)
                p.box((sign * .235 - .013, -.2, z - .026), (sign * .235 + .013, .2, z + .026), "wood", 0, matrix=M)
        for quarter in (0, 90, 180, 270):
            p.box((-.265, -.012, 0), (.265, .012, .05), "wood", .005, matrix=M @ at(0, 0, .25, quarter) @ at(0, -.236, 0, roll=36) @ at(0, 0, -.025))
        for x in (-.232, .232):
            for y in (-.232, .232):
                p.box((x - .022, y - .022, .43), (x + .022, y + .022, .499), "iron", 0, matrix=M)
    return p


def splinter(name, size):
    p = Piece(name)
    w, d, h = size
    p.box((-w / 2, -d / 2, -h / 2), (w / 2, d / 2, h / 2), "wood", .004, .012)
    return p


def chest():
    p = Piece("chest")
    p.box((-.33, -.2, .03), (.33, .2, .3), "wood", .012, shade=.95)
    p.box((-.295, -.165, .26), (.295, .165, .305), "void", 0, shade=1)
    for x in (-.31, 0, .31):
        p.box((x - .032, -.212, .0), (x + .032, .212, .302), "iron", .006)
    p.box((-.34, -.21, .262), (.34, -.185, .305), "iron", .004)
    p.box((-.34, .185, .262), (.34, .21, .305), "iron", .004)
    p.box((-.06, -.235, .19), (.06, -.205, .31), "gold", .008)
    p.extras["hinge"] = [0, .305, -.2]
    return p


def chest_lid():
    """The lid about its hinge: closed it reaches forward from there."""
    p = Piece("chest-lid")
    turns = [math.pi * i / 6 for i in range(7)]
    for i, (a, b) in enumerate(zip(turns, turns[1:])):
        outer = [(-.2 - .2 * math.cos(t), .17 * math.sin(t)) for t in (a, b)]
        middle = ((outer[0][0] + outer[1][0]) / 2, (outer[0][1] + outer[1][1]) / 2)
        length = math.dist(*outer)
        lean = math.degrees(math.atan2(outer[1][1] - outer[0][1], outer[1][0] - outer[0][0]))
        M = Matrix.Translation((0, middle[0], middle[1])) @ Matrix.Rotation(math.radians(lean), 4, "X")
        p.box((-.33, -length / 2 - .004, -.024), (.33, length / 2 + .004, .008), "wood", .004, matrix=M)
        for x in (-.31, 0, .31):
            p.box((x - .032, -length / 2 - .006, -.028), (x + .032, length / 2 + .006, .02), "iron", .004, matrix=M)
    for side in (-1, 1):
        x0, x1 = sorted((side * .325, side * .3))
        before = set(p.bm.verts)
        rim = [(-.2 - .19 * math.cos(t), .16 * math.sin(t)) for t in turns]
        inner, outer = [[p.bm.verts.new((x, y, z)) for y, z in rim] for x in (x0, x1)]
        p.bm.faces.new(inner)
        p.bm.faces.new(outer[::-1])
        for a in range(7):
            b = (a + 1) % 7
            p.bm.faces.new((inner[a], outer[a], outer[b], inner[b]))
        p.take([v for v in p.bm.verts if v not in before], "wood", .8)
    p.box((-.045, -.425, -.03), (.045, -.395, .05), "gold", .006)
    return p


def gold():
    """A small heap of coins."""
    p = Piece("gold")
    p.lathe([(.15, 0), (.13, .02), (.075, .06), (0, .085)], "gold", 9, 1, Matrix.Diagonal((1, .85, 1, 1)), soft=False)
    for i in range(20):
        a, r = p.random.uniform(0, math.tau), .19 * math.sqrt(p.random.random())
        z = max(0, .085 * (1 - r / .15)) + .004
        p.lathe([(.028, 0), (.028, .007)], "gold", 7, None, at(r * math.cos(a), r * math.sin(a), z, p.random.uniform(0, 90), p.random.uniform(-28, 28) if r < .15 else 0, p.random.uniform(-28, 28) if r < .15 else 0), soft=False)
    return p


def chest_gold():
    p = Piece("chest-gold")
    p.lathe([(.16, 0), (.14, .03), (.08, .07), (0, .09)], "gold", 10, 1, Matrix.Diagonal((1.75, .98, 1, 1)), soft=False)
    for i in range(26):
        x, y = p.random.uniform(-.24, .24), p.random.uniform(-.13, .13)
        z = max(.01, .085 * (1 - math.hypot(x / 1.75, y) / .16))
        p.lathe([(.027, 0), (.027, .007)], "gold", 7, None, at(x, y, z, 0, p.random.uniform(-35, 35), p.random.uniform(-35, 35)), soft=False)
    return p


# ---------------------------------------------------------------- light and litter

def bowl():
    """An iron bowl of coals, for a post."""
    p = Piece("bowl")
    p.lathe([(.09, 0), (.055, .03), (.05, .06), (.13, .1), (.2, .19), (.21, .23), (.18, .23), (.15, .17), (0, .15)], "iron", 10, .9)
    for i in range(9):
        a, r = p.random.uniform(0, math.tau), .13 * math.sqrt(p.random.random())
        p.box((-.035, -.03, -.025), (.035, .03, .03), "ember", .01, .008, matrix=at(r * math.cos(a), r * math.sin(a), .185, p.random.uniform(0, 90), p.random.uniform(-30, 30)))
    p.extras["light"] = [0, .34, 0]
    return p


def torch():
    """A torch in an iron bracket. The origin is where the bracket meets the wall."""
    p = Piece("torch")
    p.box((-.05, -.022, -.16), (.05, 0, .12), "iron", .008)
    p.rod((0, -.01, -.1), (0, -.11, -.02), .013, "iron", 5)
    p.rod((0, -.085, -.2), (0, -.15, .17), .020, "wood", 6)
    M = Matrix.Translation((0, -.15, .17)) @ Matrix.Rotation(math.radians(10), 4, "X")
    p.lathe([(.022, -.02), (.05, .02), (.052, .09), (.03, .125), (0, .13)], "ember", 8, 1, M)
    for i in range(4):
        a = math.tau * i / 4
        p.rod(M @ Vector((.03 * math.cos(a), .03 * math.sin(a), -.02)), M @ Vector((.066 * math.cos(a), .066 * math.sin(a), .1)), .007, "iron", 4)
    p.lathe([(.03, -.03), (.03, -.012)], "iron", 7, None, M)
    p.extras["light"] = [0, .33, .175]
    return p


def bones_pile(name, seed):
    p = Piece(name, seed)
    skull(p, at(p.random.uniform(-.1, .1), 0, .02, turn=p.random.uniform(-40, 40), tilt=-12))
    if seed:
        skull(p, at(.2, .05, .01, turn=70, roll=40))
    for i in range(7):
        a, r = p.random.uniform(0, math.pi), p.random.uniform(.07, .24)
        x, y, z = r * math.cos(a * 2), r * .45 * math.sin(a * 2), .024 + p.random.uniform(0, .03)
        d = Vector((math.cos(a), math.sin(a) * .6, p.random.uniform(-.06, .06))) * .13
        bone(p, Vector((x, y, z)) - d, Vector((x, y, z)) + d, .013)
    return p


def candles():
    p = Piece("candles")
    p.lathe([(.13, 0), (.12, .008), (0, .012)], "wax", 9, .9)
    for x, y, height in ((0, .02, .2), (.055, -.01, .13), (-.05, -.02, .15), (.01, -.06, .08), (-.07, .04, .06)):
        candle(p, x, y, .006, height)
    p.extras["light"] = [0, .3, 0]
    return p


def rubble():
    p = Piece("rubble")
    for x, y, s in ((-.18, .03, .09), (-.05, -.03, .13), (.12, .04, .08), (.2, -.03, .05), (.03, .08, .06), (-.27, -.04, .04)):
        p.box((-s, -s * .8, -s * .55), (s, s * .8, s * .6), "stone", .015, s * .45, 1, matrix=at(x, y, s * .42, p.random.uniform(0, 180), p.random.uniform(-14, 14)))
    return p


# ---------------------------------------------------------------- a bow and what it shoots

def bow():
    """A long bow without its string, held at the origin: the game draws the string from the tips to the fingers."""
    p = Piece("bow")
    points = [Vector((0, .165 * t * t, .75 * t)) for t in [i / 5 - 1 for i in range(11)]]
    for i, (a, b) in enumerate(zip(points, points[1:])):
        thick = .017 - .010 * abs(i - 4.5) / 4.5
        p.rod(a, b, thick, "wood", 6, 1.15)
    p.rod((0, 0, -.07), (0, 0, .07), .021, "leather", 7, 1)
    for t in (-1, 1):
        p.rod((0, .150, .72 * t), (0, .172, .765 * t), .009, "bone", 5)
    p.extras["tips"] = [[0, .74, -.162], [0, -.74, -.162]]
    p.extras["nock"] = [0, 0, -.165]
    return p


def arrow():
    """From the nock at the origin along the front."""
    p = Piece("arrow")
    p.rod((0, 0, 0), (0, -.72, 0), .0075, "wood", 5, 1.3)
    p.lathe([(.0, .0), (.024, .03), (0, .12)], "iron", 4, 1.2, at(0, -.70, 0, tilt=90), soft=False)
    for quarter in (0, 120, 240):
        p.box((-.0015, -.13, .006), (.0015, -.012, .036), "bone", 0, shade=1.25, matrix=Matrix.Rotation(math.radians(quarter), 4, "Y"))
    return p


PIECES = {
    "bow": bow, "arrow": arrow,     "block-a": lambda: block("block-a", .9, 1), "block-b": lambda: block("block-b", .9, 2, 2), "block-c": lambda: block("block-c", .7, 3),
    "block-d": lambda: block("block-d", .7, 4, 1), "block-e": lambda: block("block-e", .5, 5), "block-f": lambda: block("block-f", .5, 6, 1),
    "cap-a": lambda: cap("cap-a", .9, 1), "cap-b": lambda: cap("cap-b", .65, 2), "post": post, "niche": niche,
    **{name: (lambda name=name: floor(name)) for name in SLABS}, "slab-a": lambda: slab("slab-a", 1), "slab-b": lambda: slab("slab-b", 2),
    "threshold": threshold, "gate": gate, "hatch": hatch, "crate": crate, "splinter-a": lambda: splinter("splinter-a", (.42, .09, .02)),
    "splinter-b": lambda: splinter("splinter-b", (.27, .07, .025)), "chest": chest, "chest-lid": chest_lid, "chest-gold": chest_gold, "gold": gold,
    "bowl": bowl, "torch": torch, "bones-a": lambda: bones_pile("bones-a", 0), "bones-b": lambda: bones_pile("bones-b", 1), "candles": candles, "rubble": rubble,
}


# ---------------------------------------------------------------- paint and bake

def paints(Nodes, images):
    """Each paint's source material and what picks its output for a pass."""
    out = {}

    def paint(name, build):
        mat = bpy.data.materials.new(name)
        n = Nodes(mat)
        shade = n.add("ShaderNodeAttribute", (), 2, attribute_name="shade")
        crease = n.add("ShaderNodeAmbientOcclusion", {"Distance": .22}, 1, samples=16)
        colour, rough, metal, relief = build(n, shade)
        colour = n.mix(1.0, colour, n.mix(n.step(crease, .1, .95), (.16, .15, .15), (1, 1, 1)), "MULTIPLY")
        surface = n.add("ShaderNodeCombineColor", (1.0, rough, metal))
        lights = {key: n.add("ShaderNodeEmission", (value,)) for key, value in (("colour", colour), ("surface", surface))}
        lights["relief"] = n.add("ShaderNodeBsdfDiffuse", {"Normal": relief} if relief is not None else ())
        end = n.tree.nodes.new("ShaderNodeOutputMaterial")
        out[name] = (mat, lambda what: n.tree.links.new(lights[what], end.inputs["Surface"]))

    def picture(n, image, metres, shift, data=False):
        """Laid on from the three sides, elsewhere on every stone."""
        if data:
            image.colorspace_settings.name = "Non-Color"
        where = n.add("ShaderNodeVectorMath", (n.add("ShaderNodeNewGeometry"), (1 / metres,) * 3), operation="MULTIPLY")
        where = n.add("ShaderNodeVectorMath", (where, n.add("ShaderNodeCombineXYZ", (n.math("MULTIPLY", shift, 7.3), n.math("MULTIPLY", shift, 3.1), n.math("MULTIPLY", shift, 5.7)))), operation="ADD")
        return n.add("ShaderNodeTexImage", (where,), image=image, projection="BOX", projection_blend=.25)

    def bump(n, height, depth, radius):
        round_ = n.add("ShaderNodeBevel", {"Radius": radius}, samples=8)
        return n.add("ShaderNodeBump", {"Strength": 1.0, "Distance": depth, "Height": height, "Normal": round_}), round_

    def worn(n, round_):
        """Edges: where the rounded normal leaves the flat one."""
        flat = n.add("ShaderNodeNewGeometry", (), 3)
        return n.step(n.add("ShaderNodeVectorMath", (flat, round_), 1, operation="DOT_PRODUCT"), .995, .93)

    def stone(tint, wet, deep):
        def build(n, shade):
            height = picture(n, images["stoneHeight"], 1.5, shade, True)
            colour = picture(n, images["stoneColour"], 1.5, shade)
            colour = n.add("ShaderNodeHueSaturation", {"Saturation": .35, "Value": 1.0, "Color": colour})
            colour = n.mix(1.0, colour, tint, "MULTIPLY")
            colour = n.mix(1.0, colour, n.add("ShaderNodeCombineColor", (shade, shade, shade)), "MULTIPLY")
            relief, round_ = bump(n, n.math("ADD", height, n.math("MULTIPLY", n.noise(22, 5, 2.0), .35)), deep, .03)
            colour = n.mix(n.math("MULTIPLY", worn(n, round_), .5), colour, n.mix(1.0, colour, (1.7, 1.65, 1.55), "MULTIPLY"))
            damp = n.math("MULTIPLY", n.step(n.noise(2.6, 5, 7.0), .5, .68), wet)
            colour = n.mix(n.math("MULTIPLY", damp, .62), colour, (.030, .038, .026))
            return colour, n.lerp(damp, .9, .62), 0.0, relief
        return build

    def wood(n, shade):
        planks = picture(n, images["woodColour"], 1.1, shade)
        height = n.add("ShaderNodeRGBToBW", (planks,))
        colour = n.mix(1.0, planks, (.62, .50, .40), "MULTIPLY")
        colour = n.mix(1.0, colour, n.add("ShaderNodeCombineColor", (shade, shade, shade)), "MULTIPLY")
        relief, round_ = bump(n, height, .012, .008)
        return n.mix(n.math("MULTIPLY", worn(n, round_), .45), colour, (.30, .21, .13)), .85, 0.0, relief

    def iron(n, shade):
        spots = n.step(n.math("ADD", n.math("MULTIPLY", n.noise(14, 5, 1.0), .6), n.math("MULTIPLY", n.noise(60, 3, 4.0), .4)), .47, .6)
        relief, round_ = bump(n, n.noise(45, 4, 9.0), .006, .007)
        colour = n.mix(n.math("MULTIPLY", worn(n, round_), .6), (.050, .050, .052), (.20, .20, .20))
        return n.mix(n.math("MULTIPLY", spots, .8), colour, (.10, .042, .018)), n.lerp(spots, .5, .9), n.lerp(spots, .85, .1), relief

    def plain(colour, rough, metal=0.0, scale=30, depth=.004, radius=.006):
        def build(n, shade):
            relief, _ = bump(n, n.noise(scale, 4, 3.0), depth, radius)
            mottled = n.mix(n.step(n.noise(scale * .4, 4, 6.0), .4, .7), colour, tuple(c * .62 for c in colour))
            return n.mix(1.0, mottled, n.add("ShaderNodeCombineColor", (shade, shade, shade)), "MULTIPLY"), rough, metal, relief
        return build

    paint("stone", stone((.66, .70, .76), .8, .035))
    paint("floor", stone((.41, .425, .46), 1.0, .026))
    paint("mortar", plain((.030, .029, .028), .95, scale=60, depth=.01))
    paint("void", lambda n, shade: (n.mix(0.0, (.006, .006, .007), (0, 0, 0)), 1.0, 0.0, None))
    paint("wood", wood)
    paint("iron", iron)
    paint("leather", plain((.085, .045, .026), .8, scale=50))
    paint("bone", plain((.46, .40, .29), .75))
    paint("wax", plain((.62, .55, .40), .5, depth=.002))
    paint("gold", plain((.86, .56, .17), .3, 1.0, 40, .002))
    paint("ember", lambda n, shade: (n.mix(n.step(n.noise(26, 3, 5.0), .42, .58), (.05, .03, .02), (.95, .28, .05)), .9, 0.0, None))
    paint("glow", lambda n, shade: (n.mix(0.0, GLOW, (0, 0, 0)), .9, 0.0, None))
    return out


def bake(objects, looks, size):
    scene = bpy.context.scene
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
        obj.data.uv_layers.new(name="atlas")
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(58), island_margin=0)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=.0022, rotate=True, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    images = {}
    for what, edge in (("colour", size), ("relief", size // 2), ("surface", size // 4)):
        image = images[what] = bpy.data.images.new(f"crypt-halls.{what}", edge, edge, alpha=False, is_data=what != "colour")
        for mat, show in looks.values():
            show(what)
            node = mat.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = image
            mat.node_tree.nodes.active = node
        bpy.ops.object.bake(type="NORMAL" if what == "relief" else "EMIT", use_clear=True, margin=5)
        image.file_format = "PNG"
        image.pack()
    final = bpy.data.materials.new("crypt-halls")
    glow = bpy.data.materials.new("crypt-halls.glow")
    for mat in (final, glow):
        mat.use_nodes = True
        mat.use_backface_culling = True
    next(n for n in glow.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (*GLOW, 1)
    tree = final.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def show(what):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = images[what]
        return node.outputs[0]
    tree.links.new(show("colour"), shader.inputs["Base Color"])
    bend = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(show("relief"), bend.inputs["Color"])
    tree.links.new(bend.outputs[0], shader.inputs["Normal"])
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(show("surface"), split.inputs[0])
    tree.links.new(split.outputs[1], shader.inputs["Roughness"])
    tree.links.new(split.outputs[2], shader.inputs["Metallic"])
    for obj in objects:
        shines = [slot.material == looks["glow"][0] for slot in obj.material_slots]
        lit = [int(shines[p.material_index]) for p in obj.data.polygons]
        obj.data.materials.clear()
        obj.data.materials.append(final)
        if any(lit):
            obj.data.materials.append(glow)
        obj.data.polygons.foreach_set("material_index", lit)
        obj.data.attributes.remove(obj.data.attributes["shade"])


def build(images, Nodes, size=ATLAS, names=None):
    looks, objects, extras = paints(Nodes, images), [], {}
    for index, name in enumerate(names or PIECES):
        piece = PIECES[name]()
        extras[name] = piece.extras
        used = piece.paints
        obj = piece.finish()
        for paint in used:
            obj.data.materials.append(looks[paint][0])
        obj.data.set_sharp_from_angle(angle=math.radians(40))
        # Apart while they are painted: a piece shades only itself.
        obj.location = ((index % 6) * 4, (index // 6) * 4, 0)
        objects.append(obj)
    bake(objects, looks, size)
    for obj in objects:
        obj.location = (0, 0, 0)
    return objects, extras


def generate(output_path, arguments, inputs):
    if arguments != {"schemaVersion": 1}:
        raise ValueError("crypt_halls takes schemaVersion 1")
    if set(inputs) != {"nodes", "stoneColour", "stoneHeight", "woodColour"}:
        raise ValueError("crypt_halls takes the inputs nodes, stoneColour, stoneHeight and woodColour")
    Nodes = inputs.load_source("nodes")["Nodes"]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objects, extras = build({name: bpy.data.images.load(inputs[name]) for name in ("stoneColour", "stoneHeight", "woodColour")}, Nodes)
    bpy.ops.object.select_all(action="DESELECT")
    pieces = {}
    for obj in objects:
        obj.select_set(True)
        obj.data.calc_loop_triangles()
        P = np.array([v.co for v in obj.data.vertices])[:, (0, 2, 1)] * (1, 1, -1)
        pieces[obj.name] = {"triangles": len(obj.data.loop_triangles), "bounds": {"min": P.min(0).round(4).tolist(), "max": P.max(0).round(4).tolist()}, **extras[obj.name]}
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_vertex_color="NONE", export_image_format="AUTO", export_animations=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "unit": "meter", "axes": "right-handed-y-up", "pieces": pieces, "triangleCount": sum(p["triangles"] for p in pieces.values())}
