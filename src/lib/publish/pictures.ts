// Pictures made or measured in the browser, for the publish form.

/** A 512×512 PNG with the name's first letter: the icon of a mini-app that has none. */
export async function letterIcon(name: string): Promise<Uint8Array> {
	const size = 512;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const context = canvas.getContext('2d')!;
	context.fillStyle = '#18181b';
	context.fillRect(0, 0, size, size);
	context.fillStyle = '#fafafa';
	context.font = `600 ${size * 0.56}px "Figtree Variable", ui-sans-serif, system-ui, sans-serif`;
	context.textAlign = 'center';
	context.textBaseline = 'alphabetic';
	const letter = Array.from(name.trim())[0]?.toUpperCase() ?? '?';
	const box = context.measureText(letter);
	// Centred on the letter's own ink, not on the font's line.
	const y = size / 2 + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2;
	context.fillText(letter, size / 2, y);
	const blob = await new Promise<Blob>((resolve, reject) =>
		canvas.toBlob((made) => (made ? resolve(made) : reject(new Error('No icon'))), 'image/png')
	);
	return new Uint8Array(await blob.arrayBuffer());
}

/** `800x1200`, or nothing when the bytes are not a picture the browser can read. */
export async function sizesOf(bytes: Uint8Array, type: string): Promise<string | undefined> {
	try {
		const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
		const sizes = `${bitmap.width}x${bitmap.height}`;
		bitmap.close();
		return sizes;
	} catch {
		return undefined;
	}
}

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const isPicture = (type: string) => PICTURE_TYPES.includes(type);
export const extensionOf = (type: string) =>
	({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[type] ??
	'bin';
