/** プリンエンジン（engine.js）のうち、jsim の画面が使う所の型 */
export type V3 = [number, number, number];
export type Quat = [number, number, number, number];
/** 部品 1 つ。k: 形、s: 大きさ、at: 位置、r: 向き（度）、c: 色、m: 材質、ns: 影を落とさない、pow: 光る強さ */
export interface Part {
	k: "box" | "ball" | "cyl" | "cone" | "capsule" | "vase" | "mug" | "pin" | "purin" | "custom" | "mesh";
	/** k が mesh の時の形 */
	mesh?: { pos: Int16Array; norm: Int8Array; index: Uint32Array };
	s: V3; c: string; m?: string; at?: V3; r?: V3; ro?: number; b?: number; pow?: number; ns?: boolean; thin?: number; prof?: [number, number][];
}
export interface Thing { id?: number; parts: Part[] }
export interface DrawItem { e: Thing; p: V3; q: Quat; sel?: boolean }
export interface View { eye: V3; dir: V3; fov?: number; ta?: number; near?: number; far?: number }
export interface Body { e: Thing; lo: V3; hi: V3 }
/** 描く細かさ。shadow: 影の絵の大きさ、msaa: ふちを滑らかにする回数、post: すき間の暗がりと光のにじみ、low: 材質の模様を省く */
export interface Quality { shadow?: number; msaa?: number; post?: boolean; low?: boolean }
export class Renderer {
	constructor(canvas: HTMLCanvasElement, opt?: Quality);
	quality(q: Quality): void;
	readonly gl: WebGL2RenderingContext;
	scale: number;
	draw(list: DrawItem[], view: View, set: { sky?: string; range?: number; fog?: number }, opt?: { grid?: boolean; focus?: V3 | null }): void;
	free(keep: Set<unknown>): void;
	ray(x: number, y: number): { o: V3; d: V3 };
	project(p: V3): [number, number] | null;
}
export class Physics {
	constructor(g: number);
	add(b: Body): Body;
	ray(o: V3, d: V3, max?: number): { t: number; n: V3; p: V3; e: Thing; b: Body } | null;
}
declare const PE: {
	Renderer: typeof Renderer; Physics: typeof Physics;
	makeBody(e: { p: V3; r: V3; parts: Part[]; body: "fix" }): Body | null;
	qe(r: V3): Quat;
	SKIES: Record<string, { n: string }>;
};
export default PE;
