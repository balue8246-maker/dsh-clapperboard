"""Blender 5.3: read only the normalized job prepared by product_shot.py."""

import json
import sys
import time
from math import cos, pi, radians, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector

root = Path(sys.argv[-1])
job = json.loads((root / "job.json").read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
render = s.render
render.engine = "BLENDER_EEVEE"
s.eevee.taa_render_samples = 12
render.resolution_x, render.resolution_y = job["size"]
render.resolution_percentage = 100
render.image_settings.file_format = "PNG"
render.image_settings.color_mode = "RGBA"
render.image_settings.compression = 10
render.film_transparent = job["stage"] == "clear"
render.dither_intensity = 0
s.view_settings.view_transform = "Standard"
s.world = bpy.data.worlds.new("Studio")
dark = job["light"] == "side"
s.world.color = (0.035,) * 3 if dark else (0.32,) * 3
body = job["body"]
height = body["height"]
H = height + job.get("cap", {}).get("height", 0)
objects = []


def rgb(hexcode):
    def linear(b):
        v = b / 255
        return v / 12.92 if v < 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    return (*map(linear, bytes.fromhex(hexcode[1:])), 1)


def material(kind, color):
    m = bpy.data.materials.new(kind)
    m.use_nodes = True
    shader = m.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = rgb(color)
    shader.inputs["Roughness"].default_value = {
        "glass": 0.09,
        "gloss": 0.18,
        "matte": 0.47,
        "metal": 0.26,
        "paper": 0.78,
    }[kind]
    shader.inputs["Metallic"].default_value = 0.86 if kind == "metal" else 0
    if kind == "glass":
        # Fast clear coat over a separate tinted fill, not ray-traced refraction.
        shader.inputs["Alpha"].default_value = 0.21
        shader.inputs["Coat Weight"].default_value = 1
        shader.inputs["Specular IOR Level"].default_value = 1.6
        m.surface_render_method = "BLENDED"
        m.use_backface_culling = True
    return m


def put(obj, mat, bevel=0, product=True):
    obj.data.materials.append(mat)
    if product:
        objects.append(obj)
    if bevel:
        b = obj.modifiers.new("Edges", "BEVEL")
        b.width, b.segments, b.harden_normals = bevel, 6, True
        obj.modifiers.new("Normals", "WEIGHTED_NORMAL")
    return obj


def box(w, d, h, z, mat, bevel):
    bpy.ops.mesh.primitive_cube_add(location=(0, 0, z + h / 2))
    obj = bpy.context.object
    obj.dimensions = w, d, h
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return put(obj, mat, bevel)


def mesh(name, points, faces):
    data = bpy.data.meshes.new(name)
    data.from_pydata(points, [], faces)
    obj = bpy.data.objects.new(name, data)
    s.collection.objects.link(obj)
    return obj


def turn(profile, mat, bevel=0):
    n = 192
    points = [
        (r * sin(i * tau / n), -r * cos(i * tau / n), z)
        for r, z in profile
        for i in range(n)
    ]
    faces = []
    for k in range(len(profile) - 1):
        for i in range(n):
            a, b = k * n + i, k * n + (i + 1) % n
            faces.append((a, b, b + n, a + n))
    faces.extend([list(reversed(range(n))), list(range(len(points) - n, len(points)))])
    obj = mesh("Turned", points, faces)
    for f in obj.data.polygons[:-2]:
        f.use_smooth = True
    for e in obj.data.edges:
        if e.vertices[0] // n == e.vertices[1] // n:
            e.use_edge_sharp = True
    return put(obj, mat, bevel)


mat = material(body["material"], body["color"])
profile = body.get("profile")
if profile:
    turn(profile, mat)
else:
    box(body["width"], body["depth"], height, 0, mat, body["bevel"])
if body["material"] == "glass":
    fill = material("gloss", body["liquid"])
    if profile:
        line = 0.78 * height
        inner = []
        for r, z in profile:
            if z >= line:
                r0, z0 = profile[len(inner) - 1]
                inner.append((0.93 * (r0 + (r - r0) * (line - z0) / (z - z0)), line))
                break
            inner.append((0.93 * r, z))
        inner[0] = inner[0][0], min(height * 0.045, inner[1][1] * 0.5)
        turn(inner, fill)
    else:
        box(
            0.92 * body["width"],
            0.92 * body["depth"],
            0.79 * height,
            0.05 * height,
            fill,
            body["bevel"],
        )
if body["shape"] == "can":
    r = body["radius"]
    silver = material("metal", "#ddddda")
    for z in [0.018 * height, 0.982 * height]:
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.854 * r,
            minor_radius=min(0.036 * r, 0.018 * height),
            location=(0, 0, z),
            major_segments=128,
        )
        put(bpy.context.object, silver)
    turn([(0.84 * r, 0.97 * height), (0.84 * r, 0.989 * height)], silver)
if cap := job.get("cap"):
    r, h = cap["radius"], cap["height"]
    turn(
        [(r, height), (r, height + h)],
        material(cap["material"], cap["color"]),
        min(r, h) * 0.045,
    )

if tag := job.get("label"):
    # Outside-facing strips; U increases to camera right on the front, V upwards.
    # Arc length (not chord length) equals the printed width.
    z, w = tag["bottom"], tag["width"]
    angle = radians({"front": 0, "right": 90, "back": 180, "left": -90}[tag["face"]])
    n = 256 if profile else 1
    points = []
    for i in range(n + 1):
        x = (i / n - 0.5) * w
        radius = tag["distance"]
        if profile:
            a = angle + x / radius
            px, py = radius * 1.001 * sin(a), -radius * 1.001 * cos(a)
        else:
            px = x * cos(angle) + (radius + H * 0.0001) * sin(angle)
            py = x * sin(angle) - (radius + H * 0.0001) * cos(angle)
        points.extend([(px, py, z), (px, py, z + tag["height"])])
    obj = mesh("Print", points, [(i, i + 2, i + 3, i + 1) for i in range(0, 2 * n, 2)])
    uv = obj.data.uv_layers.new()
    for loop in obj.data.loops:
        j = loop.vertex_index
        uv.data[loop.index].uv = (j // 2 / n, j % 2)
    ink = bpy.data.materials.new("Original")
    ink.use_nodes = True
    tree = ink.node_tree
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(root / "label.png"))
    tex.image.colorspace_settings.name = "sRGB"
    tex.extension = "EXTEND"
    em = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(tex.outputs["Color"], em.inputs["Color"])
    mix = tree.nodes.new("ShaderNodeMixShader")
    tree.links.new(tex.outputs["Alpha"], mix.inputs[0])
    tree.links.new(
        tree.nodes.new("ShaderNodeBsdfTransparent").outputs[0], mix.inputs[1]
    )
    tree.links.new(em.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], tree.nodes.get("Material Output").inputs[0])
    ink.use_backface_culling = True
    # Write depth before the transparent glass pass: reflected light must not cover the ink.
    ink.surface_render_method = "DITHERED"
    put(obj, ink)

# Curved seamless sweep follows camera azimuth so the horizon stays out of view.
back = None
if not render.film_transparent:
    ground = material("paper", job["background"])
    path = (
        [(-40, 0)]
        + [(1.2 + cos(i * pi / 40), 1 + sin(i * pi / 40)) for i in range(-20, 1)]
        + [(2.2, 20)]
    )
    back = mesh(
        "Sweep",
        [(x * H, y * H, z * H) for y, z in path for x in (-40, 40)],
        [(i, i + 1, i + 3, i + 2) for i in range(0, 2 * len(path) - 2, 2)],
    )
    put(back, ground, product=False)
    for face in back.data.polygons:
        face.use_smooth = True
    if job["stage"] in ("wood", "stone"):
        wood = job["stage"] == "wood"
        table = material("paper", job["background"])
        back.data.materials.append(table)
        back.data.polygons[0].material_index = 1
        tree = table.node_tree
        noise = tree.nodes.new("ShaderNodeTexNoise")
        scale = tree.nodes.new("ShaderNodeVectorMath")
        scale.operation = "MULTIPLY"
        scale.inputs[1].default_value = (
            (0.3 / H, 14 / H, 1) if wood else (5 / H, 5 / H, 1)
        )
        tree.links.new(
            tree.nodes.new("ShaderNodeTexCoord").outputs["Object"], scale.inputs[0]
        )
        tree.links.new(scale.outputs[0], noise.inputs["Vector"])
        ramp = tree.nodes.new("ShaderNodeValToRGB")
        color = rgb(job["background"])
        ramp.color_ramp.elements[0].color = tuple(
            c * (0.23 if wood else 0.53) for c in color[:3]
        ) + (1,)
        ramp.color_ramp.elements[1].color = color
        tree.links.new(noise.outputs[0], ramp.inputs[0])
        tree.links.new(ramp.outputs[0], tree.nodes.get("Principled BSDF").inputs[0])

center = Vector((0, 0, H / 2))
for xyz, power, width in [
    ((-1.2, -0.85, 1.65), 47, 0.85),
    ((1, 0.45, 1.1), 26, 0.25),
    ((0.45, -1.35, 0.86), 1 if dark else 14, 0.6),
]:
    bpy.ops.object.light_add(type="AREA", location=Vector(xyz) * H)
    light = bpy.context.object
    light.rotation_euler = (center - light.location).to_track_quat("-Z", "Y").to_euler()
    light.data.energy = power * H * H
    light.data.shape = "RECTANGLE"
    light.data.size, light.data.size_y = width * H, 1.8 * H
    if job["light"] == "warm":
        light.data.color = (1, 0.76, 0.53)

bpy.ops.object.camera_add()
s.camera = camera = bpy.context.object
camera.data.sensor_fit = "VERTICAL"
camera.data.sensor_height, camera.data.lens = 24, 72
camera.data.clip_start, camera.data.clip_end = H * 0.02, H * 120
for mask in range(1 + job["mask"]):
    if mask:
        render.engine = "BLENDER_WORKBENCH"
        render.film_transparent = True
        if back:
            back.hide_render = True
        s.display.shading.light = "FLAT"
        s.display.shading.color_type = "SINGLE"
    for i, t in enumerate(job["times"]):
        start = time.monotonic()
        t = t * t * (3 - 2 * t)
        yaw, pitch, distance = [
            a + (b - a) * t for a, b in zip(job["start"], job["end"])
        ]
        yaw, pitch = radians(yaw), radians(pitch)
        camera.location = center + distance * Vector(
            (sin(yaw) * cos(pitch), -cos(yaw) * cos(pitch), sin(pitch))
        )
        camera.rotation_euler = (
            (center - camera.location).to_track_quat("-Z", "Y").to_euler()
        )
        if back:
            back.rotation_euler.z = yaw
        for obj in objects:
            obj.rotation_euler.z = radians(job["spin"] * t)
        render.filepath = str(root / f"{mask}-{i:05}.png")
        bpy.ops.render.render(write_still=True)
        print("PRODUCT_FRAME", time.monotonic() - start, flush=True)
