// Who may be shown. A mini-app is moderated by its author's account, as in the other atmo
// apps: by the labels Bluesky's moderation puts on the account, and by labels the record
// carries itself. The rule that matters most: nothing of a mini-app is shown, and it does not
// run, until its author's labels are known. A lookup that failed is not an empty list of labels.

const HIDE_LABELS = new Set(['!takedown', '!hide', '!suspend', 'dmca-violation', 'doxxing']);

const WARN_LABELS: Record<string, string> = {
	porn: 'Adult content',
	sexual: 'Suggestive content',
	nudity: 'Nudity',
	'graphic-media': 'Graphic media',
	gore: 'Graphic media',
	'!warn': 'Content warning'
};

/** Asks apps not to show the account to people who are not signed in. */
const NO_UNAUTHENTICATED = '!no-unauthenticated';

/** Extracts `com.atproto.label.defs#selfLabels` values from any record. */
export function extractSelfLabels(record: unknown): string[] {
	if (!record || typeof record !== 'object') return [];
	const labels = (record as { labels?: unknown }).labels;
	if (!labels || typeof labels !== 'object') return [];
	const type = (labels as { $type?: unknown }).$type;
	if (type !== undefined && type !== 'com.atproto.label.defs#selfLabels') return [];
	const values = (labels as { values?: unknown }).values;
	if (!Array.isArray(values)) return [];
	const found = new Set<string>();
	for (const entry of values.slice(0, 20)) {
		const val = entry && typeof entry === 'object' ? (entry as { val?: unknown }).val : undefined;
		if (typeof val === 'string' && val.trim()) found.add(val.trim().toLowerCase());
	}
	return [...found];
}

/** Active (not negated, not expired) labels on an account, as Bluesky's API gives them. */
export function extractAccountLabels(labels: unknown, now = Date.now()): string[] {
	if (!Array.isArray(labels)) return [];
	const active = new Set<string>();
	const negated = new Set<string>();
	for (const entry of labels) {
		if (!entry || typeof entry !== 'object') continue;
		const { val, neg, exp } = entry as { val?: unknown; neg?: unknown; exp?: unknown };
		if (typeof val !== 'string' || !val.trim()) continue;
		if (typeof exp === 'string') {
			const expires = Date.parse(exp);
			if (Number.isFinite(expires) && expires <= now) continue;
		}
		const normalized = val.trim().toLowerCase();
		if (neg === true) negated.add(normalized);
		else active.add(normalized);
	}
	for (const val of negated) active.delete(val);
	return [...active];
}

/**
 * What is known of an author. `unknown`: the lookup failed, so nothing is known. `gone`: there
 * is no such account to show (taken down, suspended, deactivated, deleted, or never seen).
 */
export type Author =
	| {
			did: string;
			state: 'known';
			/** Missing when the account's handle does not resolve; it is then named by its DID. */
			handle?: string;
			displayName?: string;
			avatar?: string;
			labels: string[];
	  }
	| { did: string; state: 'gone' }
	| { did: string; state: 'unknown' };

export type Verdict =
	/** Shown and playable. */
	| { action: 'allow' }
	/** Shown only on its own pages, covered until the reader asks; never on a list or in the API. */
	| { action: 'warn'; warning: string }
	/** Not shown at all, as if it did not exist. */
	| { action: 'hide' }
	/** Not shown for now: who published it could not be checked. */
	| { action: 'cover' };

/**
 * The one decision every list, page and API method goes by. `recordLabels` are the record's own
 * self-labels. `signedIn`: whether this response is for a signed-in reader alone (never for a
 * list or an API answer that may be cached for everyone).
 */
export function verdict(
	author: Author | undefined,
	recordLabels: readonly string[] = [],
	{ signedIn = false } = {}
): Verdict {
	if (!author || author.state === 'unknown') return { action: 'cover' };
	if (author.state === 'gone') return { action: 'hide' };
	const labels = [...new Set([...author.labels, ...recordLabels])];
	if (labels.some((label) => HIDE_LABELS.has(label))) return { action: 'hide' };
	if (!signedIn && author.labels.includes(NO_UNAUTHENTICATED)) return { action: 'hide' };
	const warned = labels.filter((label) => Object.hasOwn(WARN_LABELS, label));
	if (warned.length)
		return { action: 'warn', warning: [...new Set(warned.map((l) => WARN_LABELS[l]))].join(', ') };
	return { action: 'allow' };
}

