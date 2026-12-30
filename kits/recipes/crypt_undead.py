"""The undead of ARPG's crypt (docs/crypt-undead.md): five figures on the shared humanoid skeleton.

Each is put together from released pieces that the build hands over as Blender-readable GLBs: a body (the Greyhaven
skeleton, this repository's own original sculpt, bone by bone on the shared joints; or the generic man, Quaternius, CC0,
made into another build), garments of the garment library and items of the equipment kit. What a figure is made of is an
entry of ``FIGURES``. Age is painted on here, and everything is baked into one atlas.

``arguments`` are the schema version and ``figure``. The inputs are ``sockets`` and one GLB for each name in ``needs(figure)``.

Blender's axes: Z up, a figure looks along -Y, its left is +X.
"""
import json
import math
import struct

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

RECIPE = "crypt-undead-v1"
SIDES = (".L", ".R")


def load(path):
    """Import a GLB and return its armature and meshes, without the importer's bone shape."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    new = [o for o in bpy.data.objects if o not in before]
    for o in [o for o in new if o.type == "MESH" and o.name.startswith("Icosphere")]:
        new.remove(o)
        bpy.data.objects.remove(o)
    return next(o for o in new if o.type == "ARMATURE"), [o for o in new if o.type == "MESH"]


def heads(armature):
    return {b.name: np.array(armature.matrix_world @ b.head_local) for b in armature.data.bones}


def weights(mesh):
    """Vertices by joints as one array, and the joints' names."""
    names = [g.name for g in mesh.vertex_groups]
    W = np.zeros((len(mesh.data.vertices), len(names)))
    for vertex in mesh.data.vertices:
        for g in vertex.groups:
            W[vertex.index, g.group] = g.weight
    W[W < 0.01] = 0
    return W / np.maximum(W.sum(1, keepdims=True), 1e-9), names


def positions(mesh):
    P = np.zeros(len(mesh.data.vertices) * 3)
    mesh.data.vertices.foreach_get("co", P)
    return P.reshape(-1, 3) @ np.array(mesh.matrix_world)[:3, :3].T + np.array(mesh.matrix_world)[:3, 3]


def put(mesh, P):
    mesh.parent = None
    mesh.matrix_world = Matrix()
    mesh.data.vertices.foreach_set("co", np.asarray(P, float).ravel())
    mesh.data.update()


def bind(mesh, armature, joints):
    """Weights as ``{joint: array}`` on the shared skeleton, at most four a vertex."""
    mesh.vertex_groups.clear()
    names = [n for n in joints if joints[n].max() > 0.01]
    W = np.stack([joints[n] for n in names], 1)
    cut = np.sort(W, 1)[:, -4][:, None] if len(names) > 4 else 0
    W = np.where(W >= np.maximum(cut, 0.01), W, 0)
    W /= W.sum(1, keepdims=True)
    for i, name in enumerate(names):
        group = mesh.vertex_groups.new(name=name)
        for index in np.nonzero(W[:, i])[0]:
            group.add([int(index)], float(W[index, i]), "REPLACE")
    for modifier in [m for m in mesh.modifiers if m.type == "ARMATURE"]:
        mesh.modifiers.remove(modifier)
    mesh.parent = armature
    mesh.modifiers.new("Armature", "ARMATURE").object = armature


def keep(mesh, chosen):
    """Drop every vertex that is not in ``chosen``."""
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not chosen[v.index]], context="VERTS")
    bm.to_mesh(mesh.data)
    bm.free()


# ---------------------------------------------------------------- the skeleton

def affine(rotation, scale, source, target):
    """x -> target + rotation @ scale @ (x - source)"""
    A = np.eye(4)
    A[:3, :3] = np.asarray(rotation) @ np.asarray(scale)
    A[:3, 3] = np.asarray(target) - A[:3, :3] @ np.asarray(source)
    return A


def along(a0, a1, b0, b1, thick):
    """Lay the span a0..a1 on b0..b1: the length fits, the thickness is ``thick`` times what it was."""
    a, b = a1 - a0, b1 - b0
    la, lb = np.linalg.norm(a), np.linalg.norm(b)
    d = a / la
    turn = np.array(Vector(a).rotation_difference(Vector(b)).to_matrix())
    return affine(turn, thick * np.eye(3) + (lb / la - thick) * np.outer(d, d), a0, b0)


def bones(greyhaven, sculpt, man, skull=1.08):
    """The Greyhaven skeleton's bones on the man's joints. It leaves its sword behind."""
    g, h = heads(greyhaven), heads(man)
    W, names = weights(sculpt)
    keep(sculpt, W[:, names.index("Weapon")] < 0.5)
    W, names = weights(sculpt)
    P = positions(sculpt)
    middle = g["Hips"][0]
    trunk = affine(np.eye(3), np.diag((1.16, 1.14, (h["neck_01"][2] - h["thigh_l"][2]) / (g["Neck"][2] - g["Thigh.L"][2]))),
                   (middle, g["Thigh.L"][1], g["Thigh.L"][2]), (0, h["thigh_l"][1], h["thigh_l"][2]))
    neck = affine(np.eye(3), np.eye(3) * 1.1, g["Neck"], h["neck_01"])
    head = affine(np.eye(3), np.eye(3) * skull, g["Head"], h["Head"] + np.array((0, .012, 0)))
    T = {"Hips": trunk, "Spine": trunk, "Chest": trunk, "Neck": neck, "Head": head, "Jaw": head}
    for side, s in zip(SIDES, "lr"):
        lower = trunk.copy()
        lower[2, 3] -= 0.03
        T["Shoulder" + side] = lower
        T["UpperArm" + side] = along(g["UpperArm" + side], g["Forearm" + side], h[f"upperarm_{s}"], h[f"lowerarm_{s}"], 1.15)
        T["Forearm" + side] = along(g["Forearm" + side], g["Hand" + side], h[f"lowerarm_{s}"], h[f"hand_{s}"], 1.15)
        T["Hand" + side] = T["Fingers" + side] = along(g["Hand" + side], g["Fingers" + side], h[f"hand_{s}"], h[f"middle_01_{s}"], 1.2)
        T["Thigh" + side] = along(g["Thigh" + side], g["Shin" + side], h[f"thigh_{s}"], h[f"calf_{s}"], 1.15)
        T["Shin" + side] = along(g["Shin" + side], g["Foot" + side], h[f"calf_{s}"], h[f"foot_{s}"], 1.15)
        T["Foot" + side] = along(g["Foot" + side], g["Toe" + side], h[f"foot_{s}"], h[f"ball_{s}"], 1.12)
        T["Toe" + side] = affine(np.eye(3), np.eye(3) * 1.12, g["Toe" + side], h[f"ball_{s}"])
    Q = np.concatenate([P, np.ones((len(P), 1))], 1)
    out = sum(W[:, i:i + 1] * (Q @ T[n].T)[:, :3] for i, n in enumerate(names) if n in T)
    out[:, 2] -= min(0.0, out[:, 2].min())

    joints = {}
    add = lambda name, w: joints.__setitem__(name, joints.get(name, 0) + w)
    split = (h["spine_02"][2] + h["spine_03"][2]) / 2
    for i, n in enumerate(names):
        w, side = W[:, i], n[-1].lower()
        if n == "Spine":
            add("spine_01", w * (out[:, 2] < h["spine_02"][2]))
            add("spine_02", w * (out[:, 2] >= h["spine_02"][2]))
        elif n in ("Hand.L", "Hand.R", "Fingers.L", "Fingers.R"):
            add(f"hand_{side}", w)
        elif n in T:
            add({"Hips": "pelvis", "Chest": "spine_03", "Neck": "neck_01", "Head": "Head", "Jaw": "Head"}.get(n) or
                {"Shoulder": "clavicle", "UpperArm": "upperarm", "Forearm": "lowerarm", "Thigh": "thigh", "Shin": "calf", "Foot": "foot", "Toe": "ball"}[n[:-2]] + f"_{side}", w)
    put(sculpt, out)
    bind(sculpt, man, joints)
    sculpt.name = sculpt.data.name = "bones"
    return sculpt


# ---------------------------------------------------------------- a man made into something else

def swell(anchor, axis, length, thick, to):
    """Scale about ``anchor``: ``length`` along ``axis``, ``thick`` across it, and move the anchor to ``to``."""
    d = np.asarray(axis, float) / np.linalg.norm(axis)
    return affine(np.eye(3), thick * np.eye(3) + (length - thick) * np.outer(d, d), anchor, to)


def reshaping(h, shape):
    """One affine per joint that turns the man's build into ``shape``'s, joint by joint from the ground up."""
    s, up = shape, np.array((0.0, 0.0, 1.0))
    T, at = {}, {}
    leg = s["leg"]
    for side in "lr":
        sign = 1 if side == "l" else -1
        at[f"ball_{side}"] = h[f"ball_{side}"] * (1, s["foot"], s["foot"]) + (sign * s["stance"], 0, 0)
        at[f"foot_{side}"] = h[f"foot_{side}"] * (1, s["foot"], s["foot"]) + (sign * s["stance"], 0, 0)
        shin, thigh = h[f"foot_{side}"] - h[f"calf_{side}"], h[f"calf_{side}"] - h[f"thigh_{side}"]
        at[f"calf_{side}"] = at[f"foot_{side}"] - shin * leg
        at[f"thigh_{side}"] = at[f"calf_{side}"] - thigh * leg
        T[f"ball_{side}"] = swell(h[f"ball_{side}"], up, s["foot"], s["foot"], at[f"ball_{side}"])
        T[f"foot_{side}"] = swell(h[f"foot_{side}"], up, s["foot"], s["foot"], at[f"foot_{side}"])
        T[f"calf_{side}"] = swell(h[f"foot_{side}"], shin, leg, s["shin"], at[f"foot_{side}"])
        T[f"thigh_{side}"] = swell(h[f"calf_{side}"], thigh, leg, s["thigh"], at[f"calf_{side}"])
    base, lift = (h["thigh_l"] + h["thigh_r"]) / 2, (at["thigh_l"] + at["thigh_r"]) / 2
    trunk = lambda wide, deep, tall: affine(np.eye(3), np.diag((wide, deep, tall)), base, lift)
    levels = (("pelvis", "hip"), ("spine_01", "waist"), ("spine_02", "belly"), ("spine_03", "chest"))
    for joint, key in levels:
        T[joint] = trunk(s[key], s[key + "Deep"], s["tall"])
        T[joint][:3, 3] += np.array((0, s["lean"] * (h[joint][2] - base[2]), 0))
        at[joint] = (T[joint] @ np.append(h[joint], 1))[:3]
    chest = lambda p: (T["spine_03"] @ np.append(p, 1))[:3]
    at["neck_01"] = chest(h["neck_01"]) + s["neckAt"]
    at["Head"] = at["neck_01"] + (h["Head"] - h["neck_01"]) * s["neck"] + s["headAt"]
    T["neck_01"] = swell(h["neck_01"], up, s["neck"], s["neckThick"], at["neck_01"])
    T["Head"] = swell(h["Head"], up, s["head"], s["head"], at["Head"])
    for side in "lr":
        sign = 1 if side == "l" else -1
        T[f"clavicle_{side}"] = T["spine_03"].copy()
        T[f"clavicle_{side}"][:3, 3] += np.array((sign * s["shoulderOut"], 0, s["shoulderUp"]))
        at[f"clavicle_{side}"] = (T[f"clavicle_{side}"] @ np.append(h[f"clavicle_{side}"], 1))[:3]
        at[f"upperarm_{side}"] = (T[f"clavicle_{side}"] @ np.append(h[f"upperarm_{side}"], 1))[:3]
        for joint, child, long, thick in (("upperarm", "lowerarm", "upperarm", "upperarmThick"), ("lowerarm", "hand", "forearm", "forearmThick")):
            a, b = h[f"{joint}_{side}"], h[f"{child}_{side}"]
            T[f"{joint}_{side}"] = swell(a, b - a, s[long], s[thick], at[f"{joint}_{side}"])
            at[f"{child}_{side}"] = at[f"{joint}_{side}"] + (b - a) * s[long]
        T[f"hand_{side}"] = swell(h[f"hand_{side}"], up, s["hand"], s["hand"], at[f"hand_{side}"])
        for joint in h:
            if joint.endswith("_" + side) and joint.split("_")[0] in ("thumb", "index", "middle", "ring", "pinky"):
                T[joint] = T[f"hand_{side}"]
        T[f"ball_leaf_{side}"] = T[f"ball_{side}"]
    T["root"] = np.eye(4)
    size = np.diag((s["size"],) * 3 + (1,))
    return {joint: size @ A for joint, A in T.items()}


def reshape_mesh(mesh, T):
    W, names = weights(mesh)
    P = np.concatenate([positions(mesh), np.ones((len(W), 1))], 1)
    put(mesh, sum(W[:, i:i + 1] * (P @ T[n].T)[:, :3] for i, n in enumerate(names) if n in T))


def reshape_rig(armature, T):
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    for bone in armature.data.edit_bones:
        A = T[bone.name]
        head, tail = (A @ np.append(np.array(bone.head), 1))[:3], (A @ np.append(np.array(bone.tail), 1))[:3]
        roll = bone.z_axis.copy()
        bone.use_connect = False
        bone.head, bone.tail = head, tail
        bone.align_roll(roll)
    bpy.ops.object.mode_set(mode="OBJECT")


SHAPES = {
    # Long arms, a hump, a small sunken head: it goes at its prey with its hands.
    "ghoul": {"size": 1.12, "leg": .88, "foot": 1.12, "stance": .035, "shin": 1.12, "thigh": 1.1, "hip": 1.12, "hipDeep": 1.08, "waist": 1.1, "waistDeep": 1.14,
              "belly": 1.26, "bellyDeep": 1.24, "chest": 1.36, "chestDeep": 1.34, "tall": 1.04, "lean": -.10, "neck": .55, "neckThick": 1.35, "neckAt": (0, -.05, -.03),
              "head": .94, "headAt": (0, -.045, -.01), "shoulderOut": .015, "shoulderUp": .012, "upperarm": 1.16, "upperarmThick": 1.34, "forearm": 1.3, "forearmThick": 1.42, "hand": 1.42},
    # A big heavy man, upright.
    "executioner": {"size": 1.19, "leg": .97, "foot": 1.06, "stance": .02, "shin": 1.12, "thigh": 1.12, "hip": 1.14, "hipDeep": 1.16, "waist": 1.2, "waistDeep": 1.26,
                    "belly": 1.24, "bellyDeep": 1.26, "chest": 1.2, "chestDeep": 1.2, "tall": 1.0, "lean": -.02, "neck": .75, "neckThick": 1.3, "neckAt": (0, -.01, -.01),
                    "head": .93, "headAt": (0, -.012, 0), "shoulderOut": .01, "shoulderUp": 0, "upperarm": 1.0, "upperarmThick": 1.22, "forearm": 1.02, "forearmThick": 1.22, "hand": 1.16},
}


# ---------------------------------------------------------------- what they are made of

def zone(texture, tint, metres, metal=0.0, rough=0.9, rust=0.0):
    return {"texture": texture, "tint": tint, "metres": metres, "metal": metal, "rough": rough, "rust": rust}


RAGS = zone("linen.poor", (.20, .17, .125), .5)
SHROUD = zone("wool.poor", (.085, .08, .078), .7)
IRON = zone("iron", (.40, .39, .38), .15, metal=.85, rough=.5, rust=.55)
OLD_LEATHER = zone("leather.dark", (.13, .085, .055), .5, rough=.8)
FIGURES = {
    # Nothing but bones, a rag and a notched blade: the lightest and the fastest.
    "skirmisher": {
        "body": "bones", "wears": ["wraps.forearm"], "holds": [("sword.falchion", "hand_r.weapon", "weapon")],
        "zones": {"cloth": RAGS, "trim": RAGS},
    },
    # Hooded, a torn mantle, a bow as tall as itself.
    "archer": {
        "body": "bones", "skull": .96, "wears": ["hood", "mantle.tattered", "belt.rope"],
        "holds": [("bow.long", "hand_l.bow", "bow"), ("quiver.back", "back.quiver", "quiver"), ("arrow", "hand_r.arrow", "arrow")],
        "zones": {"cloth": zone("wool.poor", (.075, .095, .085), .7), "trim": RAGS, "lining": SHROUD, "leather": zone("horn", (.62, .55, .42), .2, rough=.6), "metal": IRON},
    },
    # A knight who was buried in his plate, behind a shield as wide as a door.
    "defender": {
        "body": "bones", "bones": ("Head", "neck_01"), "skull": .87,  # it has to go into a helm
        "wears": ["plate.helm", "plate.cuirass", "plate.pauldrons", "plate.vambraces", "plate.gauntlets", "plate.legs", "plate.sabatons", "tabard"],
        "holds": [("mace.flanged", "hand_r.weapon", "weapon"), ("shield.tower", "hand_l.shield", "shield")],
        "zones": {"cloth": zone("wool.poor", (.16, .035, .03), .7), "trim": zone("wool.poor", (.20, .15, .07), .7), "lining": SHROUD, "patch": zone("linen.poor", (.42, .37, .27), .5),
                  "leather": OLD_LEATHER, "sole": OLD_LEATHER, "metal": IRON},
    },
    # The executioner: broad, hooded and masked, bare arms, a leather apron, a two-handed axe.
    "bruiser": {
        "body": "man", "shape": "executioner", "hides": ["body.hips", "body.thighs", "body.shins", "body.feet"],
        "wears": ["cowl", "peasant.trousers", "ranger.boots", "leather.apron", "ranger.bracers", "plate.pauldrons"],
        "holds": [("axe.great.double", "hand_r.weapon", "weapon")],
        "zones": {"cloth": zone("wool.poor", (.05, .045, .045), .7), "trim": OLD_LEATHER, "lining": SHROUD, "patch": zone("wool.poor", (.10, .02, .018), .7),
                  "leather": zone("leather.dark", (.16, .075, .045), .5, rough=.7), "metal": IRON},
        "blood": True,
    },
    # A hulk that goes for its prey with its hands.
    "brute": {
        "body": "man", "shape": "ghoul", "hides": ["body.hips", "body.thighs"], "wears": ["peasant.trousers", "belt.rope"], "holds": [], "claws": True,
        "zones": {"cloth": RAGS, "trim": RAGS},
        "blood": True,
    },
}
# The cold light in every dead eye.
GLOW = (.30, .95, .48)
FAMILY = {"wool": "cloth", "linen": "cloth", "leather": "leather", "horn": "leather", "iron": "metal", "steel": "metal", "brass": "metal"}


def needs(figure):
    """The build's inputs for a figure: input name to (release, entry)."""
    spec = FIGURES[figure]
    out = {"man": ("humanoid-body-male", "humanoid.body.male")}
    if spec["body"] == "bones":
        out["greyhaven"] = ("greyhaven-monsters", "greyhaven.monster.skeleton")
    for name in spec["wears"]:
        out["wear_" + name.replace(".", "_")] = ("humanoid-clothing", "humanoid-clothing." + name)
    for name, _, _ in spec["holds"]:
        out["hold_" + name.replace(".", "_")] = ("humanoid-equipment", "equipment." + name)
    for family in sorted({FAMILY[z["texture"].split(".")[0]] for z in spec["zones"].values()}):
        out["texture_" + family] = ("humanoid-clothing", "humanoid-clothing.textures." + family)
    return out


# ---------------------------------------------------------------- reading what the importer turns

def pose(translation, rotation, scale=(1, 1, 1)):
    x, y, z, w = rotation
    A = np.eye(4)
    A[:3, :3] = np.array(Quaternion((w, x, y, z)).normalized().to_matrix()) @ np.diag(scale)
    A[:3, 3] = translation
    return A


def gltf_places(path):
    """World matrices of a GLB's nodes by name, in glTF's own frame."""
    data = open(path, "rb").read()
    length = struct.unpack_from("<I", data, 12)[0]
    nodes = json.loads(data[20:20 + length])["nodes"]
    out = {}

    def walk(index, parent):
        n = nodes[index]
        local = np.array(n["matrix"], float).reshape(4, 4).T if "matrix" in n else \
            pose(n.get("translation", (0, 0, 0)), n.get("rotation", (0, 0, 0, 1)), n.get("scale", (1, 1, 1)))
        world = parent @ local
        out[n.get("name", str(index))] = world
        for child in n.get("children", []):
            walk(child, world)
    for index in set(range(len(nodes))) - {c for n in nodes for c in n.get("children", [])}:
        walk(index, np.eye(4))
    return out


UP = np.array(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)), float)  # glTF to Blender


# ---------------------------------------------------------------- materials to bake from

class Nodes:
    """Shader arithmetic in a line."""

    def __init__(self, material):
        material.use_nodes = True
        self.tree = material.node_tree
        self.tree.nodes.clear()

    def add(self, kind, inputs=(), out=0, **settings):
        node = self.tree.nodes.new(kind)
        for key, value in settings.items():
            setattr(node, key, value)
        for key, value in (inputs.items() if isinstance(inputs, dict) else enumerate(inputs)):
            socket = node.inputs[key]
            if isinstance(value, bpy.types.NodeSocket):
                self.tree.links.new(value, socket)
            elif value is not None:
                socket.default_value = (*value, 1) if hasattr(value, "__len__") and len(value) == 3 and socket.type == "RGBA" else value
        return node.outputs[out]

    def math(self, how, a, b=0.0):
        return self.add("ShaderNodeMath", (a, b), operation=how)

    def mix(self, t, a, b, how="MIX"):
        return self.add("ShaderNodeMix", {0: t, 6: a, 7: b}, 2, data_type="RGBA", blend_type=how)

    def lerp(self, t, a, b):
        return self.math("ADD", self.math("MULTIPLY", b, t), self.math("MULTIPLY", a, self.math("SUBTRACT", 1.0, t)))

    def step(self, value, low, high):
        return self.add("ShaderNodeMapRange", (value, low, high, 0.0, 1.0), interpolation_type="SMOOTHSTEP")

    def axis(self, index):
        return self.add("ShaderNodeSeparateXYZ", (self.add("ShaderNodeNewGeometry"),), index)

    def noise(self, scale, detail=4.0, offset=0.0):
        at = self.add("ShaderNodeVectorMath", (self.add("ShaderNodeNewGeometry"), (offset, offset * 1.7, offset * .6)), operation="ADD")
        return self.add("ShaderNodeTexNoise", {"Vector": at, "Scale": scale, "Detail": detail})

    def picture(self, image, metres=None, data=False):
        uv = self.add("ShaderNodeUVMap", uv_map="UVMap")
        if metres:
            uv = self.add("ShaderNodeVectorMath", (uv, (1 / metres,) * 3), operation="MULTIPLY")
        if data:
            image.colorspace_settings.name = "Non-Color"
        return self.add("ShaderNodeTexImage", (uv,), image=image)


def pictures_of(material):
    """The images an imported material uses (colour, normal, glow) and its plain numbers."""
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")

    def upstream(socket):
        for link in socket.links:
            if link.from_node.type == "TEX_IMAGE":
                return link.from_node.image
            for inner in link.from_node.inputs:
                image = upstream(inner)
                if image:
                    return image
        return None
    found = {key: image for key, name in (("colour", "Base Color"), ("normal", "Normal"), ("glow", "Emission Color")) if (image := upstream(shader.inputs[name]))}
    return {**found, "factor": tuple(shader.inputs["Base Color"].default_value)[:3], "metal": shader.inputs["Metallic"].default_value, "rough": shader.inputs["Roughness"].default_value}


def aged(name, kind, images, look=None, blood=False):
    """A source material and what picks its output: ``colour``, ``surface`` (roughness, metal) as light,
    ``relief`` on a plain shader. Age lies on top: dirt from the ground up and in the creases, rust, pallor, old blood."""
    mat = bpy.data.materials.new(name)
    n = Nodes(mat)
    height = n.axis(2)
    crease = n.add("ShaderNodeAmbientOcclusion", {"Distance": 0.16}, 1, samples=12)
    broad, fine = n.noise(5.0, 5.0, 3.1), n.noise(34.0, 4.0, 8.3)
    rough, metal = images.get("rough", .8), images.get("metal", 0.0)
    if look:
        colour = n.mix(1.0, n.picture(images["colour"], look["metres"]), look["tint"], "MULTIPLY")
        rough, metal = look["rough"], look["metal"]
    elif "colour" in images:
        colour = n.picture(images["colour"])
    else:
        colour = n.mix(0.0, images["factor"], (0, 0, 0))
    if kind == "bone":
        # Brown old bone, green-black where it lay in the wet.
        colour = n.mix(1.0, colour, (.74, .69, .58), "MULTIPLY")
        colour = n.mix(n.math("MULTIPLY", n.step(broad, .46, .68), .55), colour, (.075, .065, .04))
    if kind == "skin":
        # The warmth goes, the veins and the livor come: grey-green above, dark violet where the blood sank.
        grey = n.add("ShaderNodeHueSaturation", {"Saturation": .25, "Value": .72, "Color": colour})
        colour = n.mix(1.0, grey, (.80, .92, .84), "MULTIPLY")
        colour = n.mix(n.math("MULTIPLY", n.step(broad, .45, .66), .6), colour, (.085, .055, .085))
        veins = n.math("ABSOLUTE", n.math("SUBTRACT", n.noise(9.0, 3.0, 5.5), .5))
        colour = n.mix(n.math("MULTIPLY", n.math("SUBTRACT", 1.0, n.step(veins, .0, .022)), .5), colour, (.05, .07, .085))
        hands = n.step(n.math("ABSOLUTE", n.axis(0)), .62, .98)
        colour = n.mix(n.math("MULTIPLY", hands, .82), colour, (.035, .028, .03))
        rough = .55
    if not look and kind in ("wood", "iron"):
        # An item's plain paint, faded and grey.
        colour = n.add("ShaderNodeHueSaturation", {"Saturation": .55 if kind == "wood" else .25, "Value": .62, "Color": n.mix(n.math("MULTIPLY", fine, .8), colour, (.06, .05, .04))})
    rust = look["rust"] if look else .5 if kind == "iron" else 0.0
    if rust:
        spots = n.step(n.math("ADD", n.math("MULTIPLY", broad, .6), n.math("MULTIPLY", fine, .4)), .56 - rust * .12, .66)
        colour = n.mix(spots, colour, n.mix(fine, (.115, .045, .018), (.22, .10, .045)))
        rough, metal = n.lerp(spots, rough, .92), n.lerp(spots, metal, .05)
    # Grave dust from below, dark in every crease.
    dirt = n.math("MULTIPLY", n.math("SUBTRACT", 1.0, n.step(height, .02, .75)), n.step(broad, .30, .62))
    colour = n.mix(n.math("MULTIPLY", dirt, .7), colour, (.062, .05, .036))
    colour = n.mix(1.0, colour, n.mix(n.step(crease, .15, .95), (.26, .23, .22), (1, 1, 1)), "MULTIPLY")
    if blood:
        front = n.step(n.math("MULTIPLY", n.axis(1), -1.0), .02, .16)
        spill = n.math("MULTIPLY", front, n.step(n.noise(7.0, 5.0, 14.2), .57, .63))
        spill = n.math("MULTIPLY", spill, n.math("MULTIPLY", n.step(height, .45, .9), n.math("SUBTRACT", 1.0, n.step(height, 1.6, 1.75))))
        colour = n.mix(n.math("MULTIPLY", spill, .85), colour, (.075, .006, .005))
        rough = n.lerp(spill, rough, .35)
    surface = n.add("ShaderNodeCombineColor", (1.0, rough, metal))
    lights = {key: n.add("ShaderNodeEmission", (value,)) for key, value in (("colour", colour), ("surface", surface))}
    lights["relief"] = n.add("ShaderNodeBsdfDiffuse")
    if "normal" in images:
        bend = n.add("ShaderNodeNormalMap", {"Strength": 1.0, "Color": n.picture(images["normal"], look["metres"] if look else None, data=True)}, uv_map="UVMap")
        n.tree.links.new(bend, lights["relief"].node.inputs["Normal"])
    out = n.tree.nodes.new("ShaderNodeOutputMaterial")
    return mat, lambda what: n.tree.links.new(lights[what], out.inputs["Surface"])


# ---------------------------------------------------------------- putting one together

def claws(T, h):
    """A hooked nail on every finger of the reshaped man."""
    bm = bmesh.new()
    layer = bm.verts.layers.deform.new()
    joints = []
    for side in "lr":
        for finger in ("thumb", "index", "middle", "ring", "pinky"):
            joint = f"{finger}_03_{side}"
            base, tip = ((T[joint] @ np.append(h[j], 1))[:3] for j in (joint, f"{finger}_04_leaf_{side}"))
            d = (tip - base) / np.linalg.norm(tip - base)
            across = np.cross(d, (0, 0, 1))
            across /= np.linalg.norm(across)
            down = np.cross(across, d)
            down *= -np.sign(down[2])
            joints.append(joint)
            rings = []
            for reach, radius, drop in ((-.006, .012, 0), (.030, .0095, .004), (.062, .0, .020)):
                centre = tip + d * reach + down * drop
                ring = [bm.verts.new(centre + (across * math.cos(a) + down * math.sin(a)) * radius) for a in (math.pi / 6, math.pi * 5 / 6, math.pi * 1.5)] if radius else [bm.verts.new(centre)]
                for vertex in ring:
                    vertex[layer][len(joints) - 1] = 1.0
                rings.append(ring)
            for a, b in zip(rings, rings[1:]):
                for i in range(3):
                    j = (i + 1) % 3
                    bm.faces.new((a[i], a[j], b[j], b[i]) if len(b) == 3 else (a[i], a[j], b[0]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for i, loop in enumerate(face.loops):
            loop[uv].uv = ((0, 0), (1, 0), (1, 1), (0, 1))[i]
    mesh = bpy.data.meshes.new("claws")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("claws", mesh)
    bpy.context.scene.collection.objects.link(obj)
    for joint in joints:
        obj.vertex_groups.new(name=joint)
    return obj


def unfold(obj):
    """UVs for a piece that came in plain colours."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    obj.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=.01)
    bpy.ops.object.mode_set(mode="OBJECT")


def lights(sculpt):
    """The vertices of the Greyhaven skull where its paint glows: the backs of the two sockets."""
    image = pictures_of(sculpt.material_slots[0].material)["glow"]
    pixels = np.array(image.pixels[:]).reshape(image.size[1], image.size[0], 4)[..., :3].max(2)
    uv = sculpt.data.uv_layers[0].uv
    lit = {loop.vertex_index for loop in sculpt.data.loops if pixels[int(uv[loop.index].vector[1] % 1 * (image.size[1] - 1)), int(uv[loop.index].vector[0] % 1 * (image.size[0] - 1))] > .5}
    return sorted(lit)


def eyeballs(where, sculpt):
    """Two small lights in the sockets, on the head."""
    P = positions(sculpt)[where]
    bm = bmesh.new()
    layer = bm.verts.layers.deform.new()
    for side in (-1, 1):
        half = P[P[:, 0] * side > 0]
        centre = half.mean(0) + (0, -.012, 0)
        made = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=.017, matrix=Matrix.Translation(centre))
        for vertex in made["verts"]:
            vertex[layer][0] = 1.0
    uv = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for i, loop in enumerate(face.loops):
            loop[uv].uv = ((0, 0), (.01, 0), (0, .01))[i]
    mesh = bpy.data.meshes.new("eyes")
    bm.to_mesh(mesh)
    bm.free()
    eyes = bpy.data.objects.new("eyes", mesh)
    bpy.context.scene.collection.objects.link(eyes)
    eyes.vertex_groups.new(name="Head")
    mesh.materials.append(bpy.data.materials.new("eyes"))
    return eyes


def thin(obj, share):
    """Fewer triangles where a mesh has more than the camera sees."""
    if share >= 1:
        return
    for modifier in list(obj.modifiers):
        obj.modifiers.remove(modifier)
    bpy.context.view_layer.objects.active = obj
    modifier = obj.modifiers.new("thin", "DECIMATE")
    modifier.ratio, modifier.use_collapse_triangulate = share, True
    bpy.ops.object.modifier_apply(modifier=modifier.name)


# Garments are made for a hero seen from near.
WORN = .7
# The generic man's regions carry fingers and a face for close-ups.
SHARES = {"body.hands": .24, "body.feet": .4, "SuperHero_Male": .55, "body.forearms": .6, "body.torso": .75, "Eyes": .3, "body.shins": .6}
plain = lambda name: name.rsplit(".0", 1)[0] if name[-4:-3] == "." and name[-3:].isdigit() else name


def swatches(path):
    """The pictures of a texture family by the texture's name."""
    objects, materials = set(bpy.data.objects), set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=str(path))
    out = {plain(m.name): pictures_of(m) for m in set(bpy.data.materials) - materials if m.use_nodes and any(n.type == "BSDF_PRINCIPLED" for n in m.node_tree.nodes)}
    for o in set(bpy.data.objects) - objects:
        bpy.data.objects.remove(o)
    return out


def assemble(figure, path, sockets):
    """The figure's parts on one rig, each with the source material its paint is baked from."""
    spec, blood = FIGURES[figure], FIGURES[figure].get("blood", False)
    man, parts = load(path("man"))
    h, places = heads(man), gltf_places(path("man"))
    pictures = {}
    for name in needs(figure):
        if name.startswith("texture_"):
            pictures.update(swatches(path(name)))
    shown, looks, T = [], {}, None

    def dress(mesh, choose):
        """Swap a mesh's materials for the ones to bake from."""
        for slot in mesh.material_slots:
            key, make = choose(slot.material)
            if key not in looks:
                looks[key] = make()
            slot.material = looks[key][0]
        shown.append(mesh)

    if spec["body"] == "bones":
        rig, meshes = load(path("greyhaven"))
        where = lights(meshes[0])
        sculpt = bones(rig, meshes[0], man, spec.get("skull", 1.08))
        eyes = eyeballs(where, sculpt)
        if "bones" in spec:
            W, names = weights(sculpt)
            keep(sculpt, W[:, [names.index(n) for n in spec["bones"]]].sum(1) > .5)
        thin(sculpt, .8)
        for old in (*parts, rig):
            bpy.data.objects.remove(old)
        dress(sculpt, lambda m: ("bone", lambda: aged("bone", "bone", pictures_of(m))))
        dress(eyes, lambda m: ("glow", lambda: aged("glow", "glow", {"factor": GLOW})))
    else:
        T = reshaping(h, SHAPES[spec["shape"]])
        for part in parts:
            name = plain(part.name)
            if name in spec["hides"] or name == "Eyebrows":
                bpy.data.objects.remove(part)
                continue
            thin(part, SHARES.get(name, 1))
            if name == "Eyes":
                dress(part, lambda m: ("glow", lambda: aged("glow", "glow", {"factor": GLOW})))
            else:
                dress(part, lambda m: ("skin", lambda: aged("skin", "skin", pictures_of(m), blood=blood)))
    for name in spec["wears"]:
        for garment in load(path("wear_" + name.replace(".", "_")))[1]:
            thin(garment, WORN)
            def look_of(m):
                key = plain(m.name)
                look = spec["zones"][key]
                return "zone." + key, lambda: aged("zone." + key, FAMILY[look["texture"].split(".")[0]], pictures[look["texture"]], look, blood=blood and key == "leather")
            dress(garment, look_of)
    if T:
        for mesh in shown:
            reshape_mesh(mesh, T)
        reshape_rig(man, T)
        if spec.get("claws"):
            nails = claws(T, h)
            nails.data.materials.append(bpy.data.materials.new("nail"))
            dress(nails, lambda m: ("claw", lambda: aged("claw", "claw", {"factor": (.055, .045, .035), "rough": .4})))
    for mesh in shown:
        W, names = weights(mesh)
        put(mesh, positions(mesh))
        bind(mesh, man, {n: W[:, i] for i, n in enumerate(names)})

    # What it holds gets joints of its own, so that it can come loose.
    joints_of, extra = {}, {}
    for name, socket, joint in spec["holds"]:
        at = next(s for s in sockets if s["id"] == socket)
        world = UP @ places[at["joint"]] @ pose(at["translation"], at["rotation"])
        source = path("hold_" + name.replace(".", "_"))
        item_places = gltf_places(source)
        frame = item_places.get("grip", np.eye(4))
        A = world @ np.linalg.inv(frame)
        if T:
            # The hand moved and grew: the item goes with it, in the figure's size.
            A = affine(np.eye(3), np.eye(3) * SHAPES[spec["shape"]]["size"], world[:3, 3], (T[at["joint"]] @ np.append(world[:3, 3], 1))[:3]) @ A
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(source))
        new = [o for o in bpy.data.objects if o not in before]
        for item in [o for o in new if o.type == "MESH" and not o.name.startswith("Icosphere")]:
            W, names = weights(item) if item.vertex_groups else (np.ones((len(item.data.vertices), 1)), ["grip"])
            P = positions(item) @ UP[:3, :3]  # back to glTF's frame
            put(item, (np.concatenate([P, np.ones((len(P), 1))], 1) @ A.T)[:, :3])
            joints_of[item] = {joint: W[:, [i for i, n in enumerate(names) if n != "nock"]].sum(1)}
            extra[joint] = (at["joint"], A @ frame)
            if "nock" in names:
                joints_of[item]["nock"] = W[:, names.index("nock")]
                extra["nock"] = (joint, A @ item_places["nock"])
            if not item.data.uv_layers:
                unfold(item)

            def look_of(m, name=name):
                images, word = pictures_of(m), plain(m.name)
                kind = "iron" if images["metal"] > .5 or "steel" in word or "iron" in word else "wood"
                return f"{name}.{word}", lambda: aged(f"{name}.{word}", kind, images)
            dress(item, look_of)
        for o in [o for o in new if o not in joints_of]:
            bpy.data.objects.remove(o)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = man
    bpy.ops.object.mode_set(mode="EDIT")
    for joint in sorted(extra, key=lambda j: j == "nock"):
        parent, world = extra[joint]
        bone = man.data.edit_bones.new(joint)
        axes = world[:3, :3] / np.linalg.norm(world[:3, :3], axis=0)
        # An exported joint's axes are its bone's: Y along the item, as its grip has it.
        bone.head, bone.tail = world[:3, 3], world[:3, 3] + axes[:, 1] * .1
        bone.align_roll(Vector(axes[:, 2]))
        bone.parent = man.data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for item, joints in joints_of.items():
        bind(item, man, joints)
    return man, shown, looks


def join(meshes, name):
    bpy.ops.object.select_all(action="DESELECT")
    for mesh in meshes:
        for layer in list(mesh.data.uv_layers)[1:]:
            mesh.data.uv_layers.remove(layer)
        mesh.data.uv_layers[0].name = "UVMap"
        for attribute in list(mesh.data.color_attributes):
            mesh.data.color_attributes.remove(attribute)
        mesh.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = out.data.name = name
    return out


def bake(body, looks, name, sizes, samples=16):
    """One atlas for everything the figure is and wears: its own islands laid out again, and the aged looks baked onto them."""
    scene = bpy.context.scene
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    atlas = body.data.uv_layers.new(name="atlas", do_init=True)
    body.data.uv_layers.active = atlas
    atlas.active_render = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=.004, rotate=True, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    # A triangle without room in the atlas has no tangent: it gets a texel.
    uv = np.zeros(len(body.data.loops) * 2)
    body.data.uv_layers["atlas"].uv.foreach_get("vector", uv)
    uv = uv.reshape(-1, 3, 2)
    a, b = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    flat = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) < 1e-9
    uv[flat] = uv[flat].mean(1, keepdims=True) + np.array(((0, 0), (1, 0), (0, 1))) / sizes["colour"]
    body.data.uv_layers["atlas"].uv.foreach_set("vector", uv.ravel())
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    images = {}
    for what, size in sizes.items():
        image = images[what] = bpy.data.images.new(f"{name}.{what}", size, size, alpha=False, is_data=what in ("relief", "surface"))
        for mat, show in looks.values():
            show(what)
            node = mat.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = image
            mat.node_tree.nodes.active = node
        bpy.ops.object.bake(type="NORMAL" if what == "relief" else "EMIT", use_clear=True, margin=6)
        image.file_format = "PNG"
        image.pack()
    final = bpy.data.materials.new(name)
    final.use_nodes = True
    tree = final.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def picture(what):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = images[what]
        return node.outputs[0]
    tree.links.new(picture("colour"), shader.inputs["Base Color"])
    bend = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(picture("relief"), bend.inputs["Color"])
    tree.links.new(bend.outputs[0], shader.inputs["Normal"])
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(picture("surface"), split.inputs[0])
    tree.links.new(split.outputs[1], shader.inputs["Roughness"])
    tree.links.new(split.outputs[2], shader.inputs["Metallic"])
    # The eyes shine: a material of their own, whose name tells the game.
    shines = [slot.material == looks["glow"][0] for slot in body.material_slots]
    lit = [int(shines[p.material_index]) for p in body.data.polygons]
    glow = bpy.data.materials.new("crypt-undead.glow")
    glow.use_nodes = True
    next(n for n in glow.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (*GLOW, 1)
    body.data.materials.clear()
    body.data.materials.append(final)
    body.data.materials.append(glow)
    body.data.polygons.foreach_set("material_index", lit)
    body.data.uv_layers.remove(body.data.uv_layers["UVMap"])
    return final


SIZES = {"colour": 1024, "relief": 512, "surface": 256}


def build(figure, path, sockets, sizes=SIZES):
    """The rig and its meshes: the body with what it wears and holds, and an arrow the game shows while the bow is drawn."""
    man, shown, looks = assemble(figure, path, sockets)
    body = join(shown, figure)
    bake(body, looks, f"crypt-undead.{figure}", sizes)
    man.name = man.data.name = "rig"
    if "arrow" not in body.vertex_groups:
        return man, [body]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    body.vertex_groups.active = body.vertex_groups["arrow"]
    bpy.ops.object.vertex_group_select()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    arrow = next(o for o in bpy.context.selected_objects if o != body)
    arrow.name = arrow.data.name = "drawn-arrow"
    return man, [body, arrow]


def triangles(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def generate(output_path, arguments, inputs):
    if type(arguments) is not dict or set(arguments) != {"schemaVersion", "figure"} or arguments["schemaVersion"] != 1 or arguments["figure"] not in FIGURES:
        raise ValueError(f"crypt_undead takes schemaVersion 1 and a figure of {sorted(FIGURES)}")
    figure = arguments["figure"]
    if set(inputs) != {"sockets", *needs(figure)}:
        raise ValueError(f"{figure} takes the inputs sockets and {sorted(needs(figure))}")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with open(inputs["sockets"], encoding="utf-8") as file:
        sockets = json.load(file)["sockets"]
    man, meshes = build(figure, lambda name: inputs[name], sockets)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in (man, *meshes):
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_vertex_color="NONE", export_image_format="AUTO", export_skins=True, export_influence_nb=4, export_def_bones=False, export_morph=False,
        export_animations=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "unit": "meter", "axes": "right-handed-y-up", "figure": figure, "height": round(float(max(positions(m)[:, 2].max() for m in meshes)), 4),
            "joints": [b.name for b in man.data.bones], "triangleCount": sum(triangles(m) for m in meshes)}
