import { DEFAULT_CHOICES, type LabelChoices } from '../moderation.js';

/**
 * The label settings a list or page is made for: Bluesky's defaults, for every reader.
 *
 * A reader's own settings are in their Bluesky preferences (`app.bsky.actor.getPreferences`).
 * Reading them needs one more permission at sign-in, `rpc:app.bsky.actor.getPreferences?aud=*`,
 * which hands over the whole preferences blob, birth date and muted words included; it is not
 * asked for. Plugging them in means reading them here for `did` (only the adult-content switch
 * and the global `contentLabelPref` choices, kept in memory a few minutes), and falling back to
 * the defaults whenever that fails. Nothing else changes: lists for signed-in readers are
 * already never cached for anyone else.
 */
export async function readerChoices(did: string | null): Promise<LabelChoices> {
	void did;
	return DEFAULT_CHOICES;
}
