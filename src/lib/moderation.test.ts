import { describe, expect, it } from 'vitest';
import { extractSelfLabels, verdict, type Author } from './moderation.js';

const known = (labels: string[] = []): Author => ({
	did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
	state: 'known',
	handle: 'a.test',
	labels
});

describe('verdict', () => {
	it('covers while the author is not known', () => {
		expect(verdict(undefined)).toEqual({ action: 'cover' });
		expect(verdict({ did: 'did:plc:x', state: 'unknown' })).toEqual({ action: 'cover' });
	});

	it('hides accounts that are gone or carry a hiding label', () => {
		expect(verdict({ did: 'did:plc:x', state: 'gone' })).toEqual({ action: 'hide' });
		for (const label of ['!takedown', '!hide', '!suspend', 'dmca-violation', 'doxxing'])
			expect(verdict(known([label])), label).toEqual({ action: 'hide' });
	});

	it('a hiding label on the record itself hides it, and wins over a warning', () => {
		expect(verdict(known(['porn']), ['!hide'])).toEqual({ action: 'hide' });
	});

	it('warns for adult and graphic labels, from the account or the record', () => {
		expect(verdict(known(['porn']))).toEqual({ action: 'warn', warning: 'Adult content' });
		expect(verdict(known(), ['gore', 'graphic-media'])).toEqual({
			action: 'warn',
			warning: 'Graphic media'
		});
	});

	it('shows signed-in-only accounts to signed-in readers alone', () => {
		expect(verdict(known(['!no-unauthenticated']))).toEqual({ action: 'hide' });
		expect(verdict(known(['!no-unauthenticated']), [], { signedIn: true })).toEqual({
			action: 'allow'
		});
		// A record cannot ask for that on its author's behalf, nor lift it.
		expect(verdict(known(), ['!no-unauthenticated'])).toEqual({ action: 'allow' });
	});

	it('allows everything else: there is no allowlist', () => {
		expect(verdict(known())).toEqual({ action: 'allow' });
		expect(verdict(known(['bot', 'some-badge']))).toEqual({ action: 'allow' });
	});
});

describe('self-labels', () => {
	it('reads the standard shape only', () => {
		const labels = (values: unknown, $type?: string) => ({
			labels: { ...($type ? { $type } : {}), values }
		});
		expect(extractSelfLabels(labels([{ val: 'Porn ' }, { val: 'porn' }, { val: '' }]))).toEqual([
			'porn'
		]);
		expect(extractSelfLabels(labels([{ val: 'porn' }], 'something.else'))).toEqual([]);
		expect(extractSelfLabels({ labels: ['porn'] })).toEqual([]);
		expect(extractSelfLabels(null)).toEqual([]);
	});
});
