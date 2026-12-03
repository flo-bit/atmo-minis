import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readerChoices } from './server/choices.js';
import {
	DEFAULT_CHOICES,
	HIDE_LABELS,
	LABELS,
	choicesKey,
	extractSelfLabels,
	verdict,
	type Author,
	type LabelChoices
} from './moderation.js';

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

	it('shows signed-in-only accounts and records to signed-in readers alone', () => {
		expect(verdict(known(['!no-unauthenticated']))).toEqual({ action: 'hide' });
		expect(verdict(known(['!no-unauthenticated']), [], { signedIn: true })).toEqual({
			action: 'allow'
		});
		// A record can ask that for itself.
		expect(verdict(known(), ['!no-unauthenticated'])).toEqual({ action: 'hide' });
		expect(verdict(known(), ['!no-unauthenticated'], { signedIn: true })).toEqual({
			action: 'allow'
		});
		expect(verdict(known(['!no-unauthenticated']), [], { context: 'api' })).toEqual({
			action: 'hide'
		});
	});

	const list = (labels: string[], record: string[] = [], choices?: LabelChoices) =>
		verdict(known(labels), record, { context: 'list', choices });
	const page = (labels: string[], record: string[] = [], choices?: LabelChoices) =>
		verdict(known(labels), record, { context: 'page', choices });
	const api = (labels: string[], record: string[] = []) =>
		verdict(known(labels), record, { context: 'api' });

	it('adult content, switched off for every reader: off lists, its page covered with no Show', () => {
		// Graphic media is adult content in Bluesky too.
		for (const label of ['porn', 'sexual', 'nudity', 'graphic-media', 'gore']) {
			expect(list([label]), label).toEqual({ action: 'hide' });
			expect(list([], [label]), label).toEqual({ action: 'hide' });
			expect(page([label]), label).toMatchObject({ action: 'warn', override: false });
		}
		expect(page(['porn'])).toEqual({
			action: 'warn',
			warning: 'Adult content',
			labels: ['porn'],
			override: false
		});
	});

	it('!warn: covered on lists and on its page, with Show', () => {
		expect(list(['!warn'])).toEqual({
			action: 'warn',
			warning: 'Content warning',
			labels: ['!warn'],
			override: true
		});
		expect(list([], ['!warn'])).toMatchObject({ action: 'warn', warning: 'Content warning' });
		expect(page(['!warn'])).toMatchObject({ action: 'warn', override: true });
		expect(page([], ['gore', 'graphic-media'])).toMatchObject({
			warning: 'Graphic media',
			override: false
		});
	});

	it('several labels: the strictest wins, and every reason is said', () => {
		expect(list(['graphic-media'], ['porn'])).toEqual({ action: 'hide' });
		expect(page(['graphic-media'], ['porn'])).toEqual({
			action: 'warn',
			warning: 'Graphic media, Adult content',
			labels: ['graphic-media', 'porn'],
			override: false
		});
	});

	it('spam, impersonation, scams and the like: never on a list or in the API, whatever a reader chose', () => {
		const anything: LabelChoices = { adultContent: true, labels: { spam: 'ignore' } };
		for (const label of ['spam', 'impersonation', 'misleading', 'inauthentic']) {
			expect(list([label], [], anything), label).toEqual({ action: 'hide' });
			expect(list([], [label]), label).toEqual({ action: 'hide' });
			expect(api([label]), label).toEqual({ action: 'hide' });
			expect(page([label]), label).toMatchObject({ action: 'warn', override: true });
		}
		// Code not to run: its own page has no Show either, and so no Install.
		for (const label of ['scam', 'security', 'unsafe-link', 'illicit', 'threat', 'extremist']) {
			expect(list([label], [], anything), label).toEqual({ action: 'hide' });
			expect(api([label]), label).toEqual({ action: 'hide' });
			expect(page([label], [], anything), label).toMatchObject({ action: 'warn', override: false });
		}
	});

	it('the rest of Bluesky’s moderation labels, with its defaults', () => {
		for (const label of ['intolerant', 'misinformation', 'rumor'])
			expect(list([label]), label).toMatchObject({ action: 'warn', override: true });
		for (const label of ['rude', 'engagement-farming']) {
			expect(list([label]), label).toEqual({ action: 'hide' });
			expect(page([label]), label).toMatchObject({ action: 'warn', override: true });
			expect(api([label]), label).toMatchObject({ action: 'warn', labels: [label] });
		}
		for (const label of ['self-harm', 'sensitive', 'sexual-figurative']) {
			expect(list([label]), label).toEqual({ action: 'hide' });
			expect(page([label]), label).toMatchObject({ action: 'warn', override: false });
		}
		const adult: LabelChoices = { adultContent: true, labels: {} };
		expect(list(['sexual-figurative'], [], adult)).toMatchObject({ action: 'warn' });
		expect(list(['self-harm'], [], adult)).toMatchObject({ action: 'warn', override: true });
	});

	it('handles every label Bluesky’s moderation service gives, as its own record defines them', () => {
		const service = JSON.parse(
			readFileSync(new URL('./fixtures/bluesky-moderation-labeler.json', import.meta.url), 'utf8')
		) as {
			labelValues: string[];
			labelValueDefinitions: { identifier: string; defaultSetting: string; adultOnly?: boolean }[];
		};
		for (const value of service.labelValues)
			expect(Object.hasOwn(LABELS, value) || HIDE_LABELS.has(value), value).toBe(true);
		// As @atproto/api's interpretLabelValueDefinition reads it: anything else is warn.
		const choice = (setting: string) =>
			setting === 'hide' || setting === 'ignore' ? setting : 'warn';
		for (const definition of service.labelValueDefinitions) {
			const rule = LABELS[definition.identifier];
			expect(rule, definition.identifier).toBeDefined();
			expect(!!rule.adult, definition.identifier).toBe(!!definition.adultOnly);
			// Here only ever stricter: a store's labels leave out what Bluesky would only cover.
			if (rule.store) expect(rule.choice, definition.identifier).toBe('hide');
			else expect(rule.choice, definition.identifier).toBe(choice(definition.defaultSetting));
		}
	});

	it('the API covers what a label covers, adult content included, for other apps to decide', () => {
		expect(api(['porn'])).toEqual({
			action: 'warn',
			warning: 'Adult content',
			labels: ['porn'],
			override: true
		});
		expect(api([], ['nudity'])).toMatchObject({ action: 'warn', labels: ['nudity'] });
		expect(api(['graphic-media', '!warn'])).toMatchObject({ labels: ['graphic-media', '!warn'] });
		expect(api(['!hide'])).toEqual({ action: 'hide' });
	});

	it('goes by the reader’s choices once there are any: Bluesky’s defaults with adult content on', () => {
		const adult: LabelChoices = { adultContent: true, labels: {} };
		expect(list(['porn'], [], adult)).toEqual({ action: 'hide' });
		expect(page(['porn'], [], adult)).toMatchObject({ action: 'warn', override: true });
		expect(list(['sexual'], [], adult)).toMatchObject({ action: 'warn', override: true });
		expect(list(['nudity'], [], adult)).toEqual({ action: 'allow' });
		expect(list(['graphic-media'], [], adult)).toMatchObject({
			action: 'warn',
			warning: 'Graphic media',
			override: true
		});
		const chosen: LabelChoices = {
			adultContent: false,
			labels: { 'graphic-media': 'hide', '!warn': 'ignore' }
		};
		expect(list(['gore'], [], chosen)).toEqual({ action: 'hide' });
		// Not the reader's to change.
		expect(list(['!warn'], [], chosen)).toMatchObject({ action: 'warn' });
		const shown: LabelChoices = { adultContent: true, labels: { 'graphic-media': 'ignore' } };
		expect(list(['graphic-media'], [], shown)).toEqual({ action: 'allow' });
	});

	it('keys lists by the choices that made them, not by who asked', () => {
		expect(choicesKey(DEFAULT_CHOICES)).toBe('no-adult');
		expect(
			choicesKey({ adultContent: true, labels: { sexual: 'ignore', 'graphic-media': 'hide' } })
		).toBe(
			choicesKey({ adultContent: true, labels: { 'graphic-media': 'hide', sexual: 'ignore' } })
		);
		expect(choicesKey({ adultContent: true, labels: { sexual: 'ignore' } })).toBe(
			'adult,sexual=ignore'
		);
	});

	it('today every reader gets Bluesky’s defaults', async () => {
		expect(await readerChoices('did:plc:aaaaaaaaaaaaaaaaaaaaaaaa')).toEqual(DEFAULT_CHOICES);
		expect(await readerChoices(null)).toEqual({ adultContent: false, labels: {} });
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
