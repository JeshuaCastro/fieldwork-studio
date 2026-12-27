# Fieldwork Studio

Make product videos, assemble ad variations and compare results in a local browser workspace.

**Fieldwork is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with, endorsed by, maintained by or supported by T3 Tools, Inc.**

## Start

Use Node.js 26 with npm. Install the command and check the tools on this computer.

```sh
npm install --global fieldwork-studio
fieldwork doctor --studio
fieldwork
```

For a one-time launch use `npx fieldwork-studio`. For a project-local install use `npm install fieldwork-studio` and then `npm exec --offline -- fieldwork` in that project. Alternatively, download the [release archive and checksum](https://github.com/JeshuaCastro/fieldwork-studio/releases/tag/v{{version}}), verify the checksum and run `npm install --global ./fieldwork-studio-{{version}}.tgz`. Run `fieldwork serve` for a terminal launch and follow the local pairing instructions. Keep the pairing link private. Press Ctrl+C in the terminal to stop the server.

## Make a first cut

Install [FFmpeg](https://ffmpeg.org/download.html) with ffprobe, libx264 and AAC on the host. In **Studio → Edit footage** choose local clips or open **Media → Find media** and search Wikimedia Commons. Set the order and framing, add a title, then choose **Make video**. Check the source license before publishing. You can use the timeline without an AI subscription.

- Bring in photos and videos through Google Drive, Dropbox, Pexels or Pixabay. Review each upload to a cloud account.
- Choose **Today → Import products** with a Shopify or WooCommerce CSV. Try the example, match local files by SKU or filename, then check the price and currency for your variant. You can also start with a connected Shopify or Printful account.
- Edit captions from SRT or WebVTT. Export **Editor.zip** with prepared footage, audio, subtitle tracks and project files for Resolve, Premiere, Final Cut, Blender, Bloodshot and HyperFrames. Use `zip` on macOS or Linux, or `tar.exe` on Windows.
- Match daily TikTok Ads or Google Ads reports to approved cuts in **Results**. Check currency, dates and attribution before comparing campaigns.

Install Blender 4.4+ or Bloodshot separately for optional renders. Set `FIELDWORK_BLENDER` to the Blender executable and `FIELDWORK_BLOODSHOT_DIR` to the folder with `project` and `project_render`. Run `fieldwork doctor --studio` to test available tools. It also lists the optional packages for Claude, Cursor and dictation cleanup. Install only the integrations you use, with the same npm prefix as Fieldwork.

## Keep control of your workspace

Start in a directory you trust. Agents and the terminal can access files and run commands as the host user. Keep the server on loopback. An agent account is required for agent chat. External services may charge for generation and uploads.

Data is stored under `~/.fieldwork` by default. To try a separate profile, run `fieldwork --base-dir /absolute/path/to/a/new/folder`. To upgrade, stop Fieldwork, back up your profile and install the new package using npm. `npm uninstall -g fieldwork-studio` removes the command and leaves projects on disk.

See the [Studio guide](https://github.com/JeshuaCastro/fieldwork-studio/blob/main/docs/user/studio.md), [MIT license](https://github.com/JeshuaCastro/fieldwork-studio/blob/main/LICENSE), [fork and library notices](https://github.com/JeshuaCastro/fieldwork-studio/blob/main/NOTICE.md) and [trademark policy](https://github.com/JeshuaCastro/fieldwork-studio/blob/main/TRADEMARK.md). The HEIC decoder and LAME audio encoder use the LGPL. The installed package includes their license texts, replacement instructions in `NOTICE.md` and bundled software notices in `dist/client/third-party-licenses.json`.
