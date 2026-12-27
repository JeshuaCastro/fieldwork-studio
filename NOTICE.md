# Fieldwork Studio

Fieldwork is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with, endorsed by, maintained by or supported by T3 Tools, Inc.

The original source is copyright © 2026 T3 Tools Inc. The [MIT license](./LICENSE) and [upstream trademark policy](./TRADEMARK.md) accompany this distribution. The upstream base is [92ad0e69](https://github.com/pingdotgg/t3code/commit/92ad0e69fd5b585be3c54539e54649e816b3b215). Fieldwork adds the creative studio, editing and publishing workflows, store integrations and local delivery tools. The CLI name, profile, web icons and release process are independent. Internal protocol and workspace identifiers remain for compatibility.

## Third-party materials

The installed web app lists notices under **Settings → Legal → View licenses**. The npm package also contains these notices at `dist/client/third-party-licenses.json`. The software license covers the code. It grants no rights to upstream marks, external services, provider logos, stock media or third-party content. Review the terms and usage rights for media before publishing a campaign.

The host provides external tools such as FFmpeg and Blender. Service accounts, provider subscriptions and generated or downloaded media are separate from the package. Optional provider SDKs and their platform packages retain their own licenses and terms.


### Replaceable media libraries

Fieldwork uses the [heic-to 1.5.2 decoder](https://github.com/hoppergee/heic-to/tree/f37af866f9aa6212ddc84b67a279c9f2386aba4f) for HEIC images. Its unmodified CSP module loads separately at runtime. The [source package with build scripts](https://registry.npmjs.org/heic-to/-/heic-to-1.5.2.tgz) includes instructions for building the underlying [libheif 1.22.2](https://github.com/strukturag/libheif/tree/v1.22.2). The speech worker uses [LAME](https://lame.sourceforge.io/) through the separately installed [@breezystack/lamejs 1.2.7](https://github.com/shijinyu/lamejs/tree/1fb0ef5fa177413107e2e107d054a9b994e3f79c). These libraries are covered by the [GNU LGPL and GPL version 3 texts](./third-party-licenses/LGPL-3.0-and-GPL-3.0.txt). The graphics worker uses [resvg-wasm 2.6.2](https://github.com/yisibl/resvg-js/tree/9ca058462ac529120c8cc84ddcd6fef644cc5406) under the [Mozilla Public License 2.0](./third-party-licenses/resvg-wasm-2.6.2.txt).

For the corresponding application source and build instructions, see [Fieldwork Studio releases](https://github.com/JeshuaCastro/fieldwork-studio/releases) and [Contributing](https://github.com/JeshuaCastro/fieldwork-studio/blob/main/CONTRIBUTING.md). To use a compatible modified HEIC module, replace the separate `dist/client/assets/heic-to-*.js` in the installed package, keeping the filename, then restart and reload the browser. For a build from source, point the dependency in `apps/web/package.json` or `apps/server/package.json` at your local implementation and run `pnpm install --no-frozen-lockfile` followed by `npm run build`. Fieldwork places no restriction on modification or reverse engineering for debugging changes to these libraries.
