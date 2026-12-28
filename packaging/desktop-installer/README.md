# Fieldwork Studio

Download Fieldwork for macOS, Windows or Linux with one command.

```sh
npx fieldwork-studio
```

Run from a terminal on the computer where you want the desktop app. The command chooses your operating system and processor, saves the installer in Downloads, verifies its SHA-256 checksum, then opens it. On macOS, drag Fieldwork into Applications. On Windows, complete the setup wizard. On Linux, the downloaded AppImage is the app itself. Keep it wherever you want to launch it.

This is a desktop preview. Apple has not notarized the Mac app. The Windows installer is unsigned. Your operating system may block these builds. Keep your security settings enabled.

Use `--download-only` to save the file without opening it or `--dir PATH` to select another folder. A global npm install only adds the `fieldwork` command. Run it once to download the app. The installer package has its own version and contains no web server. Video exports require FFmpeg and ffprobe.

[Direct downloads](https://tryfieldwork.vercel.app/#install) · [Releases and checksums](https://github.com/JeshuaCastro/fieldwork-studio/releases)

Fieldwork is an unofficial fork of T3 Code. It is not affiliated with, endorsed by, maintained by or supported by T3 Tools, Inc.
