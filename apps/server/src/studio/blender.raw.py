"""Fieldwork -> Blender Video Sequencer. Run with --background in a fresh Blender process."""
import json
import os
from pathlib import Path
import re

import bpy

if not bpy.app.background:
    raise RuntimeError("Run this in a separate background Blender process. See README.txt.")
if bpy.app.version < (4, 4, 0):
    raise RuntimeError("Use Blender 4.4 or later.")

root = Path(__file__).resolve().parent
os.chdir(root)
out = root / "Fieldwork.blend"
if out.exists():
    raise RuntimeError("Move the existing Fieldwork.blend before rebuilding.")
data = json.loads((root / "timeline.json").read_text(encoding="utf-8"))
if not 1 <= len(data["clips"]) <= 100 or len(data["audio"]) > 3 or len(data["captions"]) > 1000 or len(data.get("titles", [])) > 100:
    raise ValueError("Unexpected track size")

def media(item):
    name = item["file"]
    if not re.fullmatch(r"(Plates/[0-9]{3}\.mp4|Audio/(clips|voice|music)\.wav|Titles/[0-9]{3}\.png)", name):
        raise ValueError("Unexpected media name")
    path = (root / name).resolve(strict=True)
    if not path.is_relative_to(root):
        raise ValueError("All media must be inside the export")
    # Blender stores fixed-length buffers. Assigning a shorter relative
    # reference later can leave fragments of the initial absolute path.
    return name

bpy.ops.wm.read_factory_settings(app_template="Video_Editing")
scene = bpy.context.scene
fmt = data["format"]
scene.name = data["name"][:60]
scene.frame_start = 1
scene.frame_end = data["duration"]
scene.render.fps = fmt["fps"]
scene.render.fps_base = 1.0
scene.render.resolution_percentage = 100
scene.render.resolution_x = fmt["width"]
scene.render.resolution_y = fmt["height"]
scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
scene.render.use_sequencer = True
scene.render.filepath = "//Render/Fieldwork"
scene.view_settings.view_transform = "Standard"
settings = scene.render.image_settings
if hasattr(settings, "media_type"):
    settings.media_type = "VIDEO"
settings.file_format = "FFMPEG"
scene.render.ffmpeg.format = "MPEG4"
scene.render.ffmpeg.codec = "H264"
scene.render.ffmpeg.audio_codec = "AAC"
scene.render.ffmpeg.audio_mixrate = 48000
editor = scene.sequence_editor_create()
strips = editor.strips

def trim(strip, start, length):
    if hasattr(strip, "left_handle"):
        strip.left_handle = start
        strip.right_handle = start + length
        bounds = (strip.left_handle, strip.right_handle)
    else:
        strip.frame_final_start = start
        strip.frame_final_end = start + length
        bounds = (strip.frame_final_start, strip.frame_final_end)
    if bounds != (start, start + length):
        raise ValueError("Media length does not match the edit")
    strip.select = False

for index, item in enumerate(data["clips"]):
    first = item["at"] + 1
    label = f'{index+1:03} · {item["name"][:46]}'
    strip = strips.new_movie(label, media(item), 1, first - item["in"])
    trim(strip, first, item["duration"])
    scene.timeline_markers.new(label, frame=first)
    strip.filepath = "//" + item["file"]

for index, item in enumerate(data["audio"]):
    first = item["at"] + 1
    sound = strips.new_sound(item["name"], media(item), 2 + index, first)
    trim(sound, first, item["duration"])
    sound.sound.filepath = "//" + item["file"]
    sound.show_waveform = True

for item in data.get("titles", []):
    first = item["at"] + 1
    picture = strips.new_image(item["name"][:56], media(item), 5, first)
    trim(picture, first, item["duration"])
    picture.directory = "//Titles/"
    picture.blend_type = "ALPHA_OVER"

for index, cue in enumerate(data["captions"]):
    first = cue["startFrame"] + 1
    length = cue["endFrame"] - cue["startFrame"]
    name = f'CC {index+1:03}'
    if "length" in strips.bl_rna.functions["new_effect"].parameters:
        title = strips.new_effect(name, "TEXT", 6, first, length=length)
    else:
        title = strips.new_effect(name, "TEXT", 6, first, frame_end=first + length)
    title.text = cue["text"]
    style = cue.get("appearance", {})
    light = style.get("style") == "light"
    title.font_size = max(6, round(min(fmt["height"], fmt["width"]) * .055))
    title.location = (0.5, {"top": .78, "center": .52}.get(style.get("position"), .235))
    title.wrap_width = 0.78
    title.use_bold = True
    title.color = (0, 0, 0, 1) if light else (1, 1, 1, 1)
    title.use_shadow = not light
    title.use_box = True
    title.box_color = (1, 1, 1, .94) if light else (0, 0, 0, .85)
    title.select = False

scene.frame_set(1)
if "FINISHED" not in bpy.ops.wm.save_as_mainfile(filepath=str(out), relative_remap=False, compress=False):
    raise RuntimeError("Could not save the Blender project")

