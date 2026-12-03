import { describe, expect, it } from 'vitest';
import { actorSearchProviders } from '@atmo-dev/kit';
import { moderatorDids } from './contrail.config.js';
import { legalDocuments } from './legal.js';

describe('the privacy page', () => {
	it('names the service account suggestions really come from', () => {
		// The layout calls createActorSearch() with no provider: Kit's default, Bluesky's.
		const text = JSON.stringify(legalDocuments.privacy);
		expect(text).toContain(new URL(actorSearchProviders.bluesky.host).host);
		expect(text).not.toContain('cove.town');
	});
});

describe('MODERATOR_DIDS', () => {
	it('leaves out what is not a DID, and says so, instead of failing to start', () => {
		const said: string[] = [];
		const log = { error: (message: string) => void said.push(message) };
		const good = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
		expect(moderatorDids(` ${good}, did:plc:short,,alice.test ${good}`, log)).toEqual([good]);
		expect(said).toHaveLength(2);
		expect(moderatorDids(undefined, log)).toEqual([]);
	});
});
