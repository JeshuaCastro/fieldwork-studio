# Security

Fieldwork Studio is a local development and media server. It can run programs, open terminals, edit project files and use accounts you connect. Treat anyone who can pair with it as someone you trust with access to the host. Use a separate OS account or an isolated VM for untrusted projects. Keep the server on loopback. Do not publish a pairing link, forward its port to the internet or commit the Fieldwork home directory.

## Report a vulnerability

Use [private vulnerability reporting](https://github.com/JeshuaCastro/fieldwork-studio/security/advisories/new). Include the Fieldwork and Node versions, OS, reproduction steps with synthetic data, and the effect. Remove pairing links, credentials, customer data, prompts and private media. If the private form is unavailable, open a public issue requesting a private contact channel without details of the vulnerability.

This repository maintains the latest published Fieldwork Studio release. It is independent of T3 Tools, Inc. Report problems with this fork here.

## Operating safely

- Review the files, external service, price, target account and scope of each operation. Start in a directory you trust. Review agent tool permissions before enabling integrations.
- The CSV importer reads the catalog in the browser. Selected product details and chosen files are copied to the Fieldwork host when you create an edit. Opening third-party links and using remote media, models, uploads, commerce or publishing services involves those services.
- Keep backups of your profile and source footage. Stop the local server before copying its database. Check exported ZIPs for sensitive text, credits and media before sharing. Review scripts before running an editor project from someone else.
- Install releases from this repository or the exact npm package `fieldwork-studio`. The executable is `fieldwork`. Check downloaded archives with the supplied SHA-256 file.
