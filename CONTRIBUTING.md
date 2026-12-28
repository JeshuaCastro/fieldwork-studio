# Contributing to Fieldwork Studio

This repository contains the Electron app, its renderer, the local Node service, shared packages and their Studio tests. Changes to the fork belong here. Please use small, focused patches, describe the creator workflow they affect and include a regression test. Use synthetic data in reports and fixtures.

## Run the development server from a clean checkout

Use Node.js 26.14.0 and pnpm 12.26.0 as pinned in `package.json`. On a system with npm, `npm install --global pnpm@12.26.0` installs the project package manager. On Windows, use WSL for development if you need the Unix test fixtures. Native dependencies may require a compiler and Python if prebuilt binaries are unavailable.

```sh
pnpm install --frozen-lockfile
npm run build
npm start
```

This starts a development server. Distributed apps use Electron. Use a temporary profile for testing. Stop the first server with Ctrl+C before starting another on the same port.

```sh
npm start -- --base-dir /absolute/path/to/your/test-profile
```

## Build the Electron installers

Use the target operating system and architecture. Start from a frozen pnpm install and install stable Rust and the host build tools. Use Xcode 26 on macOS and Visual Studio Build Tools with C++ support and Python on Windows. See the [native build jobs](.github/workflows/desktop.yml) for Linux packages and the ARM64 variants. Run the matching command from the repository root.

```sh
pnpm run dist:desktop --platform mac --target dmg --arch arm64 --output-dir release
pnpm run dist:desktop --platform win --target nsis --arch x64 --output-dir release
pnpm run dist:desktop --platform linux --target AppImage --arch x64 --output-dir release
```

Use `--arch x64` on Intel Macs or `--arch arm64` on Windows and Linux ARM64. The Linux job also produces a Debian package. The release jobs unpack or install the app, then run a first-launch test in an isolated profile. Local builds do not include distribution signing credentials.

## Run checks

- `npm test` runs the scoped CLI, Studio, import, provider and integration tests. Local service doubles replace paid and account-dependent operations.
- `npm run test:media` also exercises FFmpeg and ffprobe. Install FFmpeg with libx264 and AAC and a ZIP utility. Set `FIELDWORK_TEST_BLENDER=1` or `FIELDWORK_TEST_BLOODSHOT=1` only when the corresponding integration is installed and configured.
- `npm run test:browser` runs web components in Chromium. Install the matching Playwright Chromium runtime with `pnpm --dir apps/web exec playwright install chromium` first.
- `npm run typecheck` checks the full browser and server TypeScript projects in sequence. `npm run check` checks Studio formatting, lint and types. Update translated UI strings along with their English source.
- `npm run verify:studio` tests the desktop downloader and checks that all eight release files have pinned checksums.

### Release the desktop downloader

Only `packaging/desktop-installer` is intended for npm. The server and renderer are private development components. Keep generated builds, keys, original campaign assets and profiles out of commits.

After the six first-launch jobs pass, verify all eight artifacts against the release checksums. Use the app version and the verified SHA256SUMS file to prepare the launcher. Bump its own package version for each npm release.

```sh
node packaging/desktop-installer/manifest.mjs 0.1.75 /path/to/SHA256SUMS
npm run verify:studio
npm run pack:studio
```

Review the exact archive and notices before publishing. After publication, compare `npm view fieldwork-studio@latest version dist.integrity` with the published archive. Test `npx fieldwork-studio --download-only` in a clean directory and confirm that its installer matches the release checksum.

## Where to work

| Area | Location |
| --- | --- |
| Today, project board, edit, review, reports | `apps/web/src/components/studio` |
| Catalog, store setup and site editing | `apps/web/src/components/store` |
| Campaign data, tools and rendering | `apps/server/src/studio` |
| Agent tools | `apps/server/src/mcp/toolkits/studio` |
| RPC schemas and media contracts | `packages/contracts/src` |
| Shared editing and import rules | `packages/shared/src/studio` and `packages/client-runtime/src/studioEdit.ts` |

Keep the MIT notice and the [upstream branding policy](./TRADEMARK.md) with distributions. Use your own identity when publishing a fork. See [NOTICE.md](./NOTICE.md) for provenance and [SECURITY.md](./SECURITY.md) for private reports.


## Optional Bloodshot renderer

The editor writes Bloodshot project files without the renderer. For a local render on an Apple silicon Mac with FFmpeg and Git installed, use the pinned Bloodshot source and review its setup script before running it. These commands use a new directory under the current user's home.

```sh
export FIELDWORK_TOOLS="$HOME/.fieldwork-tools"
mkdir -p "$FIELDWORK_TOOLS"
git clone https://github.com/anomalyco/bloodshot.git "$FIELDWORK_TOOLS/bloodshot-source"
git -C "$FIELDWORK_TOOLS/bloodshot-source" checkout --detach ff7732d4d40683674059ffa9d87e336167136947
(cd "$FIELDWORK_TOOLS/bloodshot-source" && ./scripts/bloodshot setup)
node scripts/prepare-studio-bloodshot.mjs "$FIELDWORK_TOOLS/bloodshot-source"
export FIELDWORK_BLOODSHOT_DIR="$FIELDWORK_TOOLS/bloodshot-v0.1.1-mac-arm64"
npm start -- doctor --studio
```

Launch Fieldwork with the same environment. The helper checks the source revision and keeps the renderer binaries with their notices. After a successful check, the temporary Bloodshot source checkout and its build output can be removed. Keep the directory named in `FIELDWORK_BLOODSHOT_DIR`.
