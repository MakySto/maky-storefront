/**
 * A phone photo made smaller in the browser before it is sent: faster on mobile data, and the place and time
 * stored inside the file never leave the phone. A picture the browser cannot read goes as it is; the CMS
 * decides then, and cleans every file again.
 */
const LONGEST = 2_400;
const SMALL_ENOUGH = 1_500_000;
export const LARGEST_PHOTO = 8 * 1024 * 1024;

export async function shrunk(file: File): Promise<Blob> {
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
	} catch {
		return file;
	}
	try {
		const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
		if (scale === 1 && file.size <= SMALL_ENOUGH) return file;
		const canvas = document.createElement("canvas");
		canvas.width = Math.round(bitmap.width * scale);
		canvas.height = Math.round(bitmap.height * scale);
		canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		const made = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
		return made && made.size < file.size ? made : file;
	} finally {
		bitmap.close();
	}
}
