# Preview a connected folder

1. Sign in at [Atmo Minis](https://apps.atmo.tools/new).
2. Select [Lately](../examples/lately) unchanged. Check the public reads in its manifest.
3. Press **Run**. Your public DID stands in for both publisher and viewer. The preview receives no credentials and can only read declared public data.
4. Press **Stop** before changing folders. The files stay local until you publish.

Signed out, you can select and preview a folder, but not upload or publish it. Only explicit DIDs work without an account. [Field card](../examples/field-card) shows how to name a fixed repository. Published playback never exposes the viewer’s identity.

For local development use Node 24, the pinned pnpm and `VITE_PUBLIC_MINI_READS=1 pnpm dev`, then open `http://127.0.0.1:5610/new`. The preview uses the deployed runtime and can fetch public data after Run. See [Connected minis](connected-minis.md) for the read boundaries.
