# Fieldwork Studio

Create a product video from a catalog, cut your own footage, send an editable project to a collaborator and track which version performs best. Fieldwork is an Electron desktop app for macOS, Windows and Linux. It stores projects locally.

**Fieldwork is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with, endorsed by, maintained by or supported by T3 Tools, Inc.**

## Download Fieldwork

[Choose your desktop installer](https://tryfieldwork.vercel.app/#install) or [view release checksums](https://github.com/JeshuaCastro/fieldwork-studio/releases/tag/v0.1.75). The desktop app includes its own runtime. No terminal or separate Node.js installation is required to open it.

| Platform | Downloads | First launch |
| --- | --- | --- |
| macOS | Apple silicon or Intel disk image | Drag Fieldwork to Applications. Apple has not notarized this preview. |
| Windows | x64 or ARM64 installer | Run the installer, then open Fieldwork from Start. The installer is unsigned. |
| Linux | x64 or ARM64 AppImage and Debian package | Install the Debian package or mark the AppImage executable and open it. |

Video exports require FFmpeg with ffprobe, libx264 and AAC. Bring your own subscriptions for AI tools. This preview requires manual updates.

## Optional terminal and browser version

Use Node.js 26 with npm. The [Fieldwork Studio package](https://www.npmjs.com/package/fieldwork-studio) includes the local server and browser app. Start in a directory you trust.

```sh
npm install --global fieldwork-studio
fieldwork doctor --studio
fieldwork
```

For a one-time launch, run `npx fieldwork-studio`. npm caches the download.

For video rendering, install [FFmpeg](https://ffmpeg.org/download.html) with ffprobe, libx264 and AAC. The doctor command also checks editor ZIP support and optional integrations.

The server opens your browser. For a terminal-only launch run `fieldwork serve` and open its private pairing link. Use Ctrl+C to stop. Projects live under `~/.fieldwork` by default. Use `fieldwork --base-dir /absolute/path/to/another/profile` to try a separate workspace. To remove the global command, stop Fieldwork and run `npm uninstall --global fieldwork-studio`. Your workspace and project files stay on disk.

<details>
<summary>Install the verified GitHub archive for v0.1.74</summary>

The [release archive](https://github.com/JeshuaCastro/fieldwork-studio/releases/download/v0.1.74/fieldwork-studio-0.1.74.tgz) matches the [npm package for 0.1.74](https://www.npmjs.com/package/fieldwork-studio/v/0.1.74). Download the `.tgz` and `.tgz.sha256` from [GitHub Releases](https://github.com/JeshuaCastro/fieldwork-studio/releases/tag/v0.1.74). From that folder run `shasum -a 256 -c fieldwork-studio-0.1.74.tgz.sha256` on macOS or `sha256sum -c fieldwork-studio-0.1.74.tgz.sha256` on Linux. On Windows compare `Get-FileHash .\fieldwork-studio-0.1.74.tgz -Algorithm SHA256` with the supplied checksum. Then run `npm install --global ./fieldwork-studio-0.1.74.tgz`.

</details>

## Your first product video

1. From **Today**, choose **Import products**. Select a Shopify or WooCommerce product export, or download the example in the dialog.
2. Choose **Match local media** and select your files. Fieldwork matches the image filename or SKU, so `0002.jpg` matches SKU `0002`. You can also pick a variant first and attach photos or video by hand.
3. Check the variant and currency. Choose whether to show the price on the last shot. Add a product page link if desired. Select **Edit product video**.
4. Adjust timing and framing. In **Captions** add your own text or import SRT or WebVTT. Choose **Make video** to render a review copy, then **Download** for the finished file or **Export** for an editable handoff.

You can also choose **Edit footage** to start directly with media. Local editing, rendering and CSV import need no store, model account or subscription. Keep the server on loopback. Agents and the terminal can access files and run commands on the host.

## Creative workflows

- **Plan** with Today, briefs, recurring characters, shot boards and agent chat. Use your own provider accounts for AI-assisted cuts or generation.
- **Find media** in Wikimedia Commons, Pexels, Pixabay, Google Drive and Dropbox. Check licenses and permissions before posting.
- **Sell** with product exports, a connected Shopify store or Printful variants. Review price, rights, destination and inventory before distribution.
- **Hand off** to editors with prepared shots, audio stems, subtitles, OTIO, Premiere XML, Final Cut XML, Blender, HyperFrames and Bloodshot files. Blender and Bloodshot rendering use separate installations.
- **Measure** by matching TikTok Ads and Google Ads reports to approved cuts in Results. Keep currency, date range and attribution consistent when comparing campaigns.

## Learn more

Read the [Studio guide](./docs/user/studio.md), [development and testing instructions](./CONTRIBUTING.md) and [security guidance](./SECURITY.md). The open-source release contains the web app and CLI. Some parts of the guide refer to features specific to local desktop builds.

The [MIT license](./LICENSE) applies to the code. The [fork notice](./NOTICE.md) and [upstream trademark policy](./TRADEMARK.md) explain attribution, branding and third-party materials. The [HEIC decoder and LAME audio encoder](./NOTICE.md#replaceable-media-libraries) are separate LGPL libraries. Provider accounts, subscriptions, models and externally installed tools have their own terms.
