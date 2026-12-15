# Releasing

Firefox only installs add-ons signed by Mozilla. This project is signed as an
**unlisted** (self-distributed) add-on: Mozilla signs it, but it does not
appear on addons.mozilla.org. Installed copies update themselves from
`updates.json` in this repository.

## One-time setup

1. Create an account on [addons.mozilla.org](https://addons.mozilla.org) and
   generate API credentials under **Developer Hub → Manage API Keys**.
2. In this repository on GitHub, open **Settings → Secrets and variables →
   Actions** and add two secrets:
   - `AMO_JWT_ISSUER`: the "JWT issuer" value
   - `AMO_JWT_SECRET`: the "JWT secret" value
3. Under **Settings → Actions → General → Workflow permissions**, allow
   **Read and write permissions**, so the release workflow can publish releases
   and update `updates.json`.

The add-on ID in `extension/manifest.json` is permanent once the first version
is signed. Changing it later makes a different add-on that existing installs
will not update to.

## Releasing a version

1. Raise `version` in `extension/manifest.json`. Mozilla refuses a version
   number it has signed before.
2. Add an entry to `CHANGELOG.md`.
3. Commit, then tag and push:

   ```sh
   git tag v0.8.1
   git push origin main v0.8.1
   ```

The **Release** workflow then:

1. checks the tag matches the manifest version, runs the tests and lints the
   add-on,
2. sends it to Mozilla for signing,
3. publishes a GitHub release with the signed `.xpi`,
4. adds the version to `updates.json` on `main`.

Installed copies pick up the new version at Firefox's next update check,
usually within a day. To check at once: `about:addons` → gear icon → **Check
for Updates**.

## Releasing by hand

If the workflow is not set up or fails:

```sh
export WEB_EXT_API_KEY=<JWT issuer>
export WEB_EXT_API_SECRET=<JWT secret>
npx web-ext sign --channel unlisted --source-dir extension --artifacts-dir dist
```

Then create a GitHub release tagged `v<version>`, attach the signed file as
`ytm-ai-skip-<version>.xpi`, and run:

```sh
node scripts/add-update.mjs <version>
git commit -am "Add <version> to updates.json" && git push
```

The file name matters: `updates.json` points at
`releases/download/v<version>/ytm-ai-skip-<version>.xpi`.
