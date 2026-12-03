import { describe, expect, it } from 'vitest';
import { limitKey } from './limit-key.js';

describe('rate limit key', () => {
	it('keeps IPv4 addresses as they are', () => {
		expect(limitKey('203.0.113.7')).toBe('203.0.113.7');
	});

	it('takes an IPv4 address written as IPv6 for itself', () => {
		expect(limitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
		expect(limitKey('::FFFF:198.51.100.2')).toBe('198.51.100.2');
	});

	it('counts an IPv6 /64 as one client, however it is written', () => {
		const key = '2001:db8:0:1::/64';
		for (const address of [
			'2001:db8:0:1::1',
			'2001:db8:0:1:ffff:ffff:ffff:ffff',
			'2001:0db8:0000:0001:0000:0000:0000:0002',
			'2001:DB8:0:1:a:b:c:d',
			'2001:db8:0:1::1%eth0'
		])
			expect(limitKey(address)).toBe(key);
		expect(limitKey('2001:db8:0:2::1')).not.toBe(key);
		expect(limitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
		expect(limitKey('::1')).toBe('0:0:0:0::/64');
	});
});
