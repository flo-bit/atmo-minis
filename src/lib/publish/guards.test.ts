import { afterEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_MS, guardPreview } from './guards.js';

function setupGuards() {
	const calls: { kind: string; frame: unknown; options: unknown; stopped: boolean }[] = [];
	const make = (kind: string) => (_tile: unknown, frame: unknown, options: unknown) => {
		const call = { kind, frame, options, stopped: false };
		calls.push(call);
		return { stop: () => void (call.stopped = true), focus() {}, expect() {} };
	};
	const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as string });
	const hidden = vi.fn();
	const frame = {} as HTMLIFrameElement;
	const stop = guardPreview(
		{ guardFocus: make('focus'), guardScroll: make('scroll') } as never,
		{} as never,
		frame,
		{ name: 'Paper Aces', onHidden: hidden, doc: doc as never }
	);
	const show = (state: string) => {
		doc.visibilityState = state;
		doc.dispatchEvent(new Event('visibilitychange'));
	};
	return { calls, frame, hidden, stop, show };
}

afterEach(() => vi.useRealTimers());

describe('the preview’s guards', () => {
	it('guards focus and scrolling on the preview’s frame, and stops both with it', () => {
		const { calls, frame, stop } = setupGuards();
		expect(calls.map((c) => [c.kind, c.frame === frame])).toEqual([
			['scroll', true],
			['focus', true]
		]);
		expect(calls[0].options).toEqual({ own: 'patch' });
		expect(calls[1].options).toEqual({ enterLabel: 'Use the keyboard in Paper Aces' });
		stop();
		expect(calls.every((c) => c.stopped)).toBe(true);
	});

	it('stops a preview left running in a tab nobody looks at', () => {
		vi.useFakeTimers();
		const { hidden, show, stop } = setupGuards();
		show('hidden');
		vi.advanceTimersByTime(HIDDEN_MS - 1);
		show('visible');
		vi.advanceTimersByTime(HIDDEN_MS);
		expect(hidden).not.toHaveBeenCalled();
		show('hidden');
		vi.advanceTimersByTime(HIDDEN_MS);
		expect(hidden).toHaveBeenCalledOnce();
		stop();
		show('hidden');
		vi.advanceTimersByTime(HIDDEN_MS);
		expect(hidden).toHaveBeenCalledOnce();
	});
});
