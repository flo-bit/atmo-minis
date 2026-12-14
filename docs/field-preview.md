# Preview a connected folder

Use [Atmo Minis](https://apps.atmo.tools/new) in a signed-out Chromium profile, or run the preview locally with Node 24 and the pinned pnpm:

```sh
pnpm install --frozen-lockfile
VITE_PUBLIC_MINI_READS=1 pnpm dev
```

1. Copy [`examples/lately`](../examples/lately) to a temporary folder. Keep `manifest.json` and `index.html` at its root.
2. In the copy’s `manifest.json`, replace every `repos=author` with `repos=` followed by the **same public DID**. Use a DID, not a handle or profile URL. No HTML changes are needed. To check the missing-publisher state instead, leave the original scopes alone.
3. Check the accounts, collections and any record keys in `manifest.json` before selecting the folder. The preview distinguishes named accounts from the publisher, but does not list the scopes. Open `http://127.0.0.1:5610/new`, choose the copied folder and select **Run**. No sign-in, backfill or publication is needed. A profile can appear even if the repository has no writing, text posts or photos.
4. **Stop** before changing folders. To test a different subject, edit the copy and select it again. Stop Vite with Ctrl+C.

Public reads are experimental. A folder has no publisher. For a dashboard that follows its publisher, restore `repos=author` before publishing. See [Connected minis](connected-minis.md) for a minimal example and the read boundaries.

The preview uses the tile loading service and can make anonymous public reads after Run. It is not an offline simulation. A failed connection, an unsupported host or a denied read should leave fallback text rather than invented data. The older [`field-card`](../examples/field-card) fixture names a particular repository in its manifest; that subject is not a host default or a requirement for other minis.
