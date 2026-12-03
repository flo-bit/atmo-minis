// Who may be shown. A mini-app is moderated by its author's account, as in the other atmo
// apps: by the labels Bluesky's moderation puts on the account, and by labels the record
// carries itself. The rule that matters most: nothing of a mini-app is shown, and it does not
// run, until its author's labels are known. A lookup that failed is not an empty list of labels.

export const HIDE_LABELS = new Set(['!takedown', '!hide', '!suspend', 'dmca-violation', 'doxxing']);

/** What a reader chose for a label, in Bluesky's words: show it, cover it, or leave it out. */
export type Choice = 'ignore' | 'warn' | 'hide';

type LabelRule = {
	/** What a covered mini-app says it is. */
	reason: string;
	/** Shown only to readers who switched adult content on (Bluesky's `adult` flag). */
	adult?: true;
	/** Bluesky's default. */
	choice: Choice;
	/** Not up to the reader. */
	fixed?: true;
	/** Not up to the reader: for a store whose items are code, never on a list or in the API. */
	store?: true;
	/** Its own page stays covered too, with no Show (and so no Install): code not to run. */
	lock?: true;
	/** The label a reader's choice is made for, where this is an older name of it. */
	as?: string;
};

/**
 * The labels that cover or leave out a mini-app, from its account or the record, with
 * Bluesky's defaults (its moderation service's own record: `fixtures/bluesky-moderation-labeler.json`,
 * checked by a test). Any other label changes nothing: there is no allowlist.
 */
export const LABELS: Record<string, LabelRule> = {
	porn: { reason: 'Adult content', adult: true, choice: 'hide' },
	sexual: { reason: 'Suggestive content', adult: true, choice: 'warn' },
	// Stricter than Bluesky, by decision: Bluesky counts nudity as not adult and shows it.
	nudity: { reason: 'Nudity', adult: true, choice: 'ignore' },
	'graphic-media': { reason: 'Graphic media', adult: true, choice: 'warn' },
	gore: { reason: 'Graphic media', adult: true, choice: 'warn', as: 'graphic-media' },
	'!warn': { reason: 'Content warning', choice: 'warn', fixed: true },
	// From Bluesky's moderation service, with its defaults.
	// Its record says `show`, which is no setting: Bluesky's own client library reads it as warn.
	'sexual-figurative': { reason: 'Suggestive (cartoon)', adult: true, choice: 'warn' },
	'self-harm': { reason: 'Self-harm', adult: true, choice: 'warn' },
	sensitive: { reason: 'Sensitive', adult: true, choice: 'warn' },
	intolerant: { reason: 'Intolerance', choice: 'warn' },
	misinformation: { reason: 'Misinformation', choice: 'warn' },
	rumor: { reason: 'Unconfirmed', choice: 'warn' },
	rude: { reason: 'Rude', choice: 'hide' },
	'engagement-farming': { reason: 'Engagement farming', choice: 'hide' },
	// Also Bluesky's, and stricter here: a mini-app is code that runs. Whatever a reader chose,
	// these keep it off every list and out of the API; the worst also off its own page.
	spam: { reason: 'Spam', choice: 'hide', store: true },
	impersonation: { reason: 'Impersonation', choice: 'hide', store: true },
	misleading: { reason: 'Misleading', choice: 'hide', store: true },
	inauthentic: { reason: 'Inauthentic account', choice: 'hide', store: true },
	scam: { reason: 'Scam', choice: 'hide', store: true, lock: true },
	security: { reason: 'Security concerns', choice: 'hide', store: true, lock: true },
	'unsafe-link': { reason: 'Unsafe link', choice: 'hide', store: true, lock: true },
	illicit: { reason: 'Illicit', choice: 'hide', store: true, lock: true },
	threat: { reason: 'Threats', adult: true, choice: 'hide', store: true, lock: true },
	extremist: { reason: 'Extremist', adult: true, choice: 'hide', store: true, lock: true }
};

/** A reader's label settings, as Bluesky keeps them (`adultContentPref`, `contentLabelPref`). */
export type LabelChoices = {
	adultContent: boolean;
	/** Only what differs from Bluesky's default. */
	labels: Partial<Record<string, Choice>>;
};

/**
 * Bluesky's defaults, for every reader, signed in or not: adult content off (so what is adult
 * only, `graphic-media` among it, is never shown; `nudity` too, by decision), the rest as
 * `LABELS` says. The reader's own settings live in their Bluesky preferences; reading them
 * would need another permission at sign-in (see `server/choices.ts`).
 */
export const DEFAULT_CHOICES: LabelChoices = Object.freeze({
	adultContent: false,
	labels: Object.freeze({})
});

/**
 * The same choices give the same lists: what a cache of lists for signed-in readers is kept
 * under. Bluesky's defaults (everyone, today) are one key.
 */
export function choicesKey(choices: LabelChoices): string {
	const labels = Object.entries(choices.labels)
		.filter(([, choice]) => choice)
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([label, choice]) => `${label}=${choice}`);
	return [choices.adultContent ? 'adult' : 'no-adult', ...labels].join(',');
}

/** Asks apps not to show the account (or the record) to people who are not signed in. */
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
 * The labels Bluesky's API gives with a profile, by what they are on: the account itself (no
 * `uri`, or the DID), or its profile record (`app.bsky.actor.profile`: the avatar, banner and
 * name). As in Bluesky, a label on the profile record says something about those, not about
 * what the account publishes: of those only the hiding ones, the store's own (spam, scams
 * and the like), and `!no-unauthenticated` (a self-label on the profile record) count for its
 * mini-apps.
 */
export function splitAccountLabels(
	labels: unknown,
	did: string,
	now = Date.now()
): { account: string[]; profile: string[] } {
	if (!Array.isArray(labels)) return { account: [], profile: [] };
	const onProfile = (entry: unknown) => {
		const uri = entry && typeof entry === 'object' ? (entry as { uri?: unknown }).uri : undefined;
		return typeof uri === 'string' && uri.startsWith(`at://${did}/app.bsky.actor.profile/`);
	};
	return {
		account: extractAccountLabels(
			labels.filter((entry) => !onProfile(entry)),
			now
		),
		profile: extractAccountLabels(labels.filter(onProfile), now)
	};
}

/** Of a profile record's labels, the ones that count for the account's mini-apps. */
export const countsForContent = (label: string) =>
	HIDE_LABELS.has(label) || label === NO_UNAUTHENTICATED || !!LABELS[label]?.store;

/**
 * Whether a label covers a picture or a name: an author's avatar and display name are not
 * shown with one (Bluesky blurs the display name for `!warn` on a profile; here any covering
 * label does, and the handle names the account instead).
 */
export const coversPicture = (label: string) =>
	HIDE_LABELS.has(label) || Object.hasOwn(LABELS, label);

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
			/** When Bluesky's API says the account was made (ISO); not shown, used by Trending. */
			createdAt?: string;
			labels: string[];
	  }
	| { did: string; state: 'gone' }
	| { did: string; state: 'unknown' };

/**
 * Where a mini-app is shown. `list`: a card on a list, the library, an author's page. `page`:
 * its own page. `api`: the public API, the same for everyone, for apps that cover or leave out
 * by their own reader's settings.
 */
export type Context = 'list' | 'page' | 'api';

export type Verdict =
	/** Shown and playable. */
	| { action: 'allow' }
	/**
	 * Covered: nothing of it but `warning` (and its author) until the reader asks, which they may
	 * only when `override`. On a list it keeps its place; in the API a list has it as a stub.
	 * `labels`: the ones that cover it.
	 */
	| { action: 'warn'; warning: string; labels: string[]; override: boolean }
	/** Not shown at all, as if it did not exist. */
	| { action: 'hide' }
	/** Not shown for now: who published it could not be checked. */
	| { action: 'cover' };

/** What one label does for this reader: nothing, cover, leave out, or leave out for good. */
function treatment(label: string, choices: LabelChoices): Choice | 'locked' {
	const rule = LABELS[label];
	if (rule.lock || (rule.adult && !choices.adultContent)) return 'locked';
	if (rule.store || rule.fixed) return rule.choice;
	return choices.labels[rule.as ?? label] ?? rule.choice;
}

/**
 * The one decision every list, page and API method goes by. `recordLabels` are the record's own
 * self-labels. `signedIn`: whether this response is for a signed-in reader alone (never for a
 * list or an API answer that may be cached for everyone). `choices`: the reader's label
 * settings (`readerChoices`).
 */
export function verdict(
	author: Author | undefined,
	recordLabels: readonly string[] = [],
	{
		signedIn = false,
		context = 'list',
		choices = DEFAULT_CHOICES
	}: { signedIn?: boolean; context?: Context; choices?: LabelChoices } = {}
): Verdict {
	if (!author || author.state === 'unknown') return { action: 'cover' };
	if (author.state === 'gone') return { action: 'hide' };
	const labels = [...new Set([...author.labels, ...recordLabels])];
	if (labels.some((label) => HIDE_LABELS.has(label))) return { action: 'hide' };
	// Asked of the account, or by the record for itself.
	if (!signedIn && labels.includes(NO_UNAUTHENTICATED)) return { action: 'hide' };
	const found = labels.filter((label) => Object.hasOwn(LABELS, label));
	if (!found.length) return { action: 'allow' };
	const reasons = (of: string[]) =>
		[...new Set(of.map((label) => LABELS[label].reason))].join(', ');

	// Other apps decide by their own reader's settings: they get everything but the store's own.
	if (context === 'api')
		return found.some((label) => LABELS[label].store)
			? { action: 'hide' }
			: { action: 'warn', warning: reasons(found), labels: found, override: true };

	const applied = found.map((label) => [label, treatment(label, choices)] as const);
	const shown = applied.filter(([, how]) => how !== 'ignore').map(([label]) => label);
	if (!shown.length) return { action: 'allow' };
	const leftOut = applied.some(([, how]) => how === 'hide' || how === 'locked');
	if (context === 'list' && leftOut) return { action: 'hide' };
	return {
		action: 'warn',
		warning: reasons(shown),
		labels: shown,
		// Adult content stays covered for a reader who has it switched off, and code not to run.
		override: !applied.some(([, how]) => how === 'locked')
	};
}
