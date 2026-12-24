/* 取り込んだ形に貼る絵。ブラウザの絵を開く機能を使うので、Node では何もしない */
import type { Film, PictureFile, Skin } from "purin-engine";
import { t } from "../i18n.ts";
import type { RawMesh, Shape3D } from "./mesh.ts";

/** .cfg に入れる絵の、長いほうの辺 */
const MOST = 512;
const able = () => typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function";

/** 大きい絵を縮める。.cfg が重くならないように、取り込む時に 1 度だけ使う */
async function smaller(f: PictureFile): Promise<PictureFile> {
	const bitmap = await createImageBitmap(new Blob([f.data as BlobPart], { type: f.type }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
	const k = Math.min(1, MOST / Math.max(bitmap.width, bitmap.height)), canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k))), pen = canvas.getContext("2d")!;
	pen.imageSmoothingQuality = "high";
	pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.92 });
	return k === 1 && blob.size >= f.data.length ? f : { type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) };
}
/** 開けない絵は外し、notes に書く */
export async function shrinkPictures(meshes: RawMesh[], notes: string[]): Promise<RawMesh[]> {
	if (!able()) return meshes;
	const files = new Map<PictureFile, Promise<PictureFile | undefined>>(), films = new Map<Film, Promise<Film>>();
	const file = (f: PictureFile) => { let p = files.get(f); if (p === undefined) files.set(f, p = smaller(f).catch(() => { notes.push(t("A picture could not be opened, so it was left out ({0}).", f.type)); return undefined; })); return p; };
	const film = (f: Film) => {
		let p = films.get(f);
		if (p === undefined) films.set(f, p = (async () => {
			const [color, normal, mixed] = await Promise.all([f.color, f.normal, f.mixed].map(x => x && file(x)));
			return { strength: f.strength, rough: f.rough, metal: f.metal, ...(color ? { color } : {}), ...(normal ? { normal } : {}), ...(mixed ? { mixed } : {}) };
		})());
		return p;
	};
	return Promise.all(meshes.map(async m => (m.look?.film ? { ...m, look: { ...m.look, film: await film(m.look.film) } } : m)));
}

/** 絵を開いて、描ける材質にする。種類が多い時は、GPU のメモリを使いすぎないよう粗くする */
export async function developPictures(s: Shape3D): Promise<void> {
	const films = [...new Set(s.groups.flatMap(g => g.look?.film ?? []))];
	if (films.length === 0 || !able()) return;
	const { developFilm } = await import("purin-engine"), size = films.length > 24 ? 256 : MOST, skins = new Map<Film, Skin>();
	for (const f of films) skins.set(f, await developFilm(f, { size }));
	for (const g of s.groups) if (g.look?.film) g.skin = skins.get(g.look.film);
}
