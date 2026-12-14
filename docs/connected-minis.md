# Build a mini with public data

[Lately](../examples/lately) is a two-file dashboard. It shows the publisher’s Bluesky profile and recent text posts, a Grain photograph and titles from Standard.site. The files contain no account, tokens, sample content or remote assets. The same folder can describe a different person when published from a different repository.

Public reads are **experimental**. Try a folder on [Atmo Minis](https://apps.atmo.tools/new) or start the development host with `VITE_PUBLIC_MINI_READS=1` (see [folder preview](field-preview.md)). A declaration is not a grant. Other hosts, including hosts without the experiment, may not support it.

## Start with one record

Put these two files at the root of a folder. No bundler or client dependency is needed.

`manifest.json`

```json
{
	"name": "Byline",
	"protocols": {
		"atproto": {
			"scopes": ["repo:app.bsky.actor.profile?action=read&repos=author&rkey=self"]
		}
	}
}
```

`index.html`

```html
<!doctype html>
<html lang="en">
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>Byline</title>
	<p role="status">No public profile available.</p>
	<script type="module">
		const line = document.querySelector('p');
		try {
			const api = await import('/.well-known/web-tiles/atproto.js');
			const context = await new Promise((resolve) => {
				api.addContextHandler(resolve);
				api.listen();
			});
			const repo = context.author?.did || context.params?.repo;
			if (repo) {
				const reply = await api.getRecord({
					repo,
					collection: 'app.bsky.actor.profile',
					rkey: 'self'
				});
				if (reply.result === 'ready') {
					const name = reply.value.value.displayName;
					if (typeof name === 'string' && name.trim()) line.textContent = name;
				}
			}
		} catch {
			// The static text also works without the protocol module.
		}
	</script>
</html>
```

**For a folder**, replace `repos=author` in the manifest with `repos=` followed by a real public repository DID. Use the same DID in every scope. The folder has no author; the host supplies `params.repo` for a single literal DID. Neither the file picker nor the signed-in account supplies a publisher. See [the local walkthrough](field-preview.md).

**For a publisher dashboard**, restore `repos=author` everywhere before [publishing](publishing.md). On Play, `context.author.did` identifies the repository publishing the tile, not the visitor, installer or page embedding it. A literal DID stays fixed and is public in the manifest. For an intentionally fixed-subject published mini, request that exact DID rather than preferring the publisher in the sample above. Changing scopes changes the manifest CID.

## Add a collection or image

Each scope has the form `repo:<collection>?action=read&repos=<author-or-DID>` with optional `&rkey=<key>`. Keep this order. `rkey=self` is the Bluesky profile’s record key, not permission to read the visitor. A key-specific scope does not authorize listing the collection. Declare only what the mini uses.

For example, add `repo:social.grain.photo?action=read&repos=author` and, with the same `api` and `repo`, read one photo:

```js
const page = await api.listRecords({ repo, collection: 'social.grain.photo', limit: 1 });
const record = page.result === 'ready' && page.value.records[0];
const cid = record?.value.photo?.ref?.$link;
if (cid) {
	const image = await api.getBlob({ uri: record.uri, cid });
	if (image.result === 'ready') {
		const img = new Image();
		img.alt = record.value.alt || 'Photo on Grain';
		const url = URL.createObjectURL(image.value);
		img.onload = img.onerror = () => URL.revokeObjectURL(url);
		img.src = url;
		document.body.append(img);
	}
}
```

`getRecord` returns a record envelope in `reply.value`; `listRecords` returns envelopes in `reply.value.records`. Read the lexicon fields inside each envelope’s `value`. `getBlob` needs the citing record’s **URI** and the image blob’s **CID**, not the record CID or a CDN URL. Use only supported images and handle missing or rejected bytes.

[Lately’s source](../examples/lately/index.html) also reads `app.bsky.actor.profile` (`displayName`, `description`, `avatar`), `app.bsky.feed.post` (`text`, `createdAt`) and `site.standard.document` (`title`, `publishedAt`). It requests small pages, not an indexed feed. It skips posts without text, renders sections independently and hides unavailable images. No records, unavailable reads and a missing publisher have different fallbacks.

## Boundaries

- Use the reserved module above, supplied by the tile loader. Register the handler before `listen()`. Do not bundle a substitute or call the network directly. Reads start in the running tile after **Run** or **Play**, not while browsing, choosing files or inspecting the manifest.
- Public repository reads only. No wildcard repositories, `repos=self`, visitor identity, sign-in flow, private spaces, writes, arbitrary XRPC or arbitrary blob downloads. A publisher’s permission to publish the tile is separate from the tile’s runtime access.
- Treat every response as optional. Check `result === 'ready'` before using `value`. Expect limits on requests, page sizes, response bytes, time and image formats. Keep a useful static fallback if the module or context never arrives. Do not retry indefinitely.
- Public data is not trusted HTML or a moderated feed. Render text with `textContent`, not `innerHTML`. Don’t load URLs found in records. The browser may contact the loading service and public repository infrastructure; anonymous reads are not private or offline. Stopping the tile ends the session.
