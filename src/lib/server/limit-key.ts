/** IPv4 as it is; IPv6 by its /64, which anyone with a server can rotate addresses within. */
export function limitKey(address: string) {
	if (!address.includes(':')) return address;
	// An IPv4 address written as IPv6 (`::ffff:a.b.c.d`) is that IPv4 address, not a shared /64.
	const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
	if (mapped) return mapped[1];
	const [head, tail = ''] = address.toLowerCase().split('%')[0].split('::');
	const left = head ? head.split(':') : [];
	const right = address.includes('::') && tail ? tail.split(':') : [];
	const groups = address.includes('::')
		? [...left, ...Array(Math.max(8 - left.length - right.length, 0)).fill('0'), ...right]
		: left;
	return `${groups
		.slice(0, 4)
		.map((group) => group.replace(/^0+(?=.)/, ''))
		.join(':')}::/64`;
}
