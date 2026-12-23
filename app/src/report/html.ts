/* 流した結果の報告書。1 枚の HTML（外の物を読まない）にまとめる */
import { getLang, t } from "../i18n.ts";
import type { Finding, Row, Span, Trace } from "./flow.ts";

export interface Report {
	title: string; made: Date; span: Span; perHour: number;
	rows: Row[]; findings: Finding[]; trace: Trace;
	/** 3D の絵（data: の文字列）。無ければ載せない */
	picture: string | null;
	label(type: string): string;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const place = (): string => (getLang() === "ja" ? "ja-JP" : "en-US");
const comma = (v: number, digits = 0): string => v.toLocaleString(place(), { minimumFractionDigits: digits, maximumFractionDigits: digits });

const hoursOf = (v: number): string => t("{0} hours", comma(v, v % 1 === 0 ? 0 : 1));

/** 時間の内訳に並べる順と色の番号。空きは「色の無い」灰色にする */
const ORDER: [string, string][] = [["Working", "s1"], ["Blocked", "s2"], ["Setup", "s3"], ["Maintenance", "s4"], ["Breakdown", "s5"], ["Stopped", "s6"], ["Idle", "rest"]];
/** 待ちの動きを載せる列の数。多すぎると読めないので、平均の長い順に選ぶ */
const LINES = 8;

/** 0 から始まる目盛りの上の端。切りのよい数にする */
export function niceTop(v: number): number {
	if (!(v > 0)) return 1;
	const unit = 10 ** Math.floor(Math.log10(v));
	return [1, 2, 5, 10].map(k => k * unit).find(x => x >= v * 0.999)!;
}

function findings(list: Finding[]): string {
	return `<ul class="findings">${list.map(f => `<li class="${f.kind}"><p>${esc(f.text)}</p>${f.advice === undefined ? "" : `<p class="advice">${esc(t("What to do: {0}", f.advice))}</p>`}</li>`).join("")}</ul>`;
}

/** 部品ごとの、時間の内訳（全部で 100% の横の棒） */
function stateBars(rows: Row[]): string {
	const list = rows.filter(r => Object.keys(r.states).length > 0);
	if (list.length === 0) return "";
	const known = new Set(ORDER.map(([k]) => k)), used = ORDER.filter(([k]) => list.some(r => (r.states[k] ?? 0) > 0));
	const others = list.some(r => Object.keys(r.states).some(k => !known.has(k)));
	const pieces = (r: Row): [string, string, number][] => [...used.map(([k, c]): [string, string, number] => [t(k), c, r.states[k] ?? 0]), ...Object.entries(r.states).filter(([k]) => !known.has(k)).map(([k, v]): [string, string, number] => [k, "other", v])];
	const legend = [...used.map(([k, c]) => [t(k), c]), ...(others ? [[t("Others"), "other"]] : [])];
	return `<section><h2>${t("How the stations spent their time")}</h2><p class="sub">${t("Shares of the whole run. The number on the right is the working share")}</p>
<div class="legend">${legend.map(([n, c]) => `<span><i class="${c}"></i>${esc(n)}</span>`).join("")}</div>
<div class="bars">${list.map(r => `<div class="name">${esc(r.name)}</div><div class="bar">${pieces(r).filter(([, , v]) => v > 0).map(([n, c, v]) => `<i class="${c}" style="flex-grow:${v.toFixed(5)}" data-tip="${esc(`${r.name}\n${n} ${(v * 100).toFixed(1)}%`)}"></i>`).join("")}</div><div class="value">${((r.states.Working ?? 0) * 100).toFixed(0)}%</div>`).join("")}</div></section>`;
}

/** 折れ線 1 つ。値は x の並びに 1 つずつ */
function plot(name: string, note: string, hours: number[], values: number[], total: number, unit: string, digits: number): string {
	const top = niceTop(Math.max(...values)), xy = values.map((v, i) => `${(hours[i] / total * 1000).toFixed(1)},${(200 - v / top * 200).toFixed(1)}`);
	const data = esc(JSON.stringify({ x: hours.map(h => +(h / total).toFixed(4)), h: hours.map(h => +h.toFixed(2)), y: values.map(v => +v.toFixed(digits)), top, unit }));
	return `<figure class="plot"><figcaption><b>${esc(name)}</b><span>${esc(note)}</span></figcaption>
<div class="frame"><div class="axis"><span>${comma(top)}</span><span>${comma(top / 2, top / 2 % 1 === 0 ? 0 : 1)}</span><span>0</span></div>
<div class="area" data-line="${data}"><svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true"><path class="wash" d="M${(hours[0] / total * 1000).toFixed(1)},200L${xy.join("L")}L${(hours[hours.length - 1] / total * 1000).toFixed(1)},200Z"/><path class="line" d="M${xy.join("L")}"/></svg></div></div>
<div class="ends"><span>${hoursOf(0)}</span><span>${hoursOf(total)}</span></div></figure>`;
}

function plots(r: Report): string {
	const { hours, arrived, lines } = r.trace, total = r.span.hours, step = 5;
	// 出来高は、続く 5 点ごとにまとめて 1 時間あたりに直す
	const ends = hours.map((_, i) => i).filter(i => (i + 1) % step === 0), rate = ends.map(i => (arrived[i] - (i < step ? 0 : arrived[i - step])) / (hours[i] - (i < step ? 0 : hours[i - step])));
	const flow = arrived[arrived.length - 1] > 0 ? `<section><h2>${t("Items reaching the exit over time")}</h2>${plot(t("Items per hour"), t("average {0}", comma(r.perHour, 1)), ends.map(i => hours[i]), rate, total, t("/hour"), 1)}</section>` : "";
	const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
	const busy = lines.filter(l => Math.max(...l.length) > 0).sort((a, b) => mean(b.length) - mean(a.length)), shown = busy.slice(0, LINES);
	if (shown.length === 0) return flow;
	const more = busy.length > shown.length ? t("The {0} longest. The other {1} are in the table below. ", LINES, busy.length - LINES) : "";
	return `${flow}<section><h2>${t("Items waiting")}</h2><p class="sub">${more}${t("Each graph has its own vertical scale")}</p><div class="plots">${shown.map(l => {
		const row = r.rows.find(x => x.name === l.name);
		return plot(l.name, row?.average == null ? "" : t("average {0}, most {1}", comma(row.average, 1), comma(row.maximum ?? 0)), hours, l.length, total, t("items"), 0);
	}).join("")}</div></section>`;
}

const HEAD = ["Object", "Type", "In", "Out", "Left inside", "Waiting, average", "Waiting, most", "Wait (s)", "Utilization"];
function rowsTable(r: Report): string {
	const cell = (v: number | null, digits: number) => (v === null ? "" : comma(v, digits));
	return `<section><h2>${t("Results by object")}</h2><div class="scroll"><table><thead><tr>${HEAD.map(h => `<th>${t(h)}</th>`).join("")}</tr></thead><tbody>${r.rows.map(x =>
		`<tr><th>${esc(x.name)}</th><td>${esc(r.label(x.type))}</td>${[cell(x.in, 0), cell(x.out, 0), cell(x.content, 0), cell(x.average, 2), cell(x.maximum, 0), cell(x.wait_s, 1), x.utilization === null ? "" : `${(x.utilization * 100).toFixed(1)}%`].map(v => `<td class="n">${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
}

export function reportHtml(r: Report): string {
	const arrived = r.rows.filter(x => x.type === "sink").reduce((a, x) => a + (x.in ?? 0), 0);
	const top = r.rows.filter(x => x.utilization !== null && x.type !== "resource").sort((a, b) => b.utilization! - a.utilization!)[0];
	const line = r.rows.filter(x => x.average !== null).sort((a, b) => b.average! - a.average!)[0];
	const tiles: [string, string, string][] = [
		[t("Items reaching the exit"), `${comma(r.perHour, 1)}<small>${t("/hour")}</small>`, t("{1} in {0}", hoursOf(r.span.hours), comma(arrived))],
		...(top === undefined ? [] : [[t("Busiest station"), `${(top.utilization! * 100).toFixed(0)}<small>%</small>`, top.name] as [string, string, string]]),
		...(line === undefined || line.average === 0 ? [] : [[t("Longest line"), `${comma(line.average!, 1)}<small>${t("items (average)")}</small>`, line.name] as [string, string, string]]),
	];
	const day = r.made.toLocaleString(place(), { dateStyle: "long", timeStyle: "short" });
	return `<!doctype html>
<html lang="${getLang()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t("{0} – report", r.title))}</title><style>${CSS}</style></head>
<body><main>
<header><h1>${esc(r.title)}</h1><p class="sub">${t("Made on {0}. {1} simulated", day, hoursOf(r.span.hours))}${r.span.warmup > 0 ? t(" (not counting the first {0} of warm-up)", hoursOf(r.span.warmup)) : ""}</p></header>
<div class="tiles">${tiles.map(([n, v, s]) => `<div><span>${n}</span><strong>${v}</strong><span>${esc(s)}</span></div>`).join("")}</div>
${r.findings.length === 0 ? "" : `<section><h2>${t("What we found")}</h2>${findings(r.findings)}</section>`}
${r.picture === null ? "" : `<img src="${r.picture}" alt="${esc(t("3D picture of {0}", r.title))}">`}
${stateBars(r.rows)}
${plots(r)}
${rowsTable(r)}
<footer>${t("These numbers come from a single random sequence. To choose between plans, use the averages of many runs (the Experiment tab, or jsim exp).")}</footer>
</main><div id="tip" hidden></div><script>${script()}</script></body></html>
`;
}

const DARK = "color-scheme:dark;--page:#111;--card:#191919;--ink:#efefef;--soft:#9c9c9c;--rule:#303030;--rest:#3a3a3a;--other:#777;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--s6:#9887ef;";
const CSS = `
:root{color-scheme:light;--page:#f5f6f7;--card:#fff;--ink:#191919;--soft:#666;--rule:#e4e6e8;--rest:#dfe2e5;--other:#999;--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;--s5:#ee7fac;--s6:#6a4ce2}
@media screen and (prefers-color-scheme:dark){:root{${DARK}}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:15px/1.7 system-ui,"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic UI",Meiryo,sans-serif}
main{max-width:1040px;margin:0 auto;padding:36px 20px 48px;display:grid;gap:20px;grid-template-columns:minmax(0,1fr)}
h1{font-size:26px;line-height:1.35;margin:0;overflow-wrap:anywhere}h2{font-size:17px;margin:0 0 4px}p{margin:0}.sub,footer{color:var(--soft);font-size:13px}
section,.tiles>div{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:20px 22px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}.tiles span{display:block;color:var(--soft);font-size:13px;overflow-wrap:anywhere}
.tiles strong{display:block;font-size:34px;line-height:1.3;font-weight:650}.tiles small{font-size:14px;font-weight:400;color:var(--soft);margin-left:4px}
.findings{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:12px}.findings li{padding-left:14px;border-left:3px solid var(--rest)}
.findings .bottleneck,.findings .growing,.findings .blocked,.findings .starved{border-color:var(--s2)}.advice{color:var(--soft);font-size:14px}
img{display:block;width:100%;border-radius:12px;border:1px solid var(--rule)}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;margin:10px 0 12px;font-size:13px;color:var(--soft)}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
.s1{background:var(--s1)}.s2{background:var(--s2)}.s3{background:var(--s3)}.s4{background:var(--s4)}.s5{background:var(--s5)}.s6{background:var(--s6)}.rest{background:var(--rest)}.other{background:var(--other)}
.bars{display:grid;grid-template-columns:minmax(64px,max-content) minmax(0,1fr) 44px;gap:8px 12px;align-items:center;font-size:14px}.bars .name{max-width:200px;overflow-wrap:anywhere;line-height:1.35}
.bar{display:flex;gap:2px;height:18px}.bar i{flex:0 1 0;min-width:1px}.bar i:last-child{border-radius:0 4px 4px 0}.bars .value{text-align:right;font-variant-numeric:tabular-nums}
.plots{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:22px 28px;margin-top:14px}.plot{margin:8px 0 0;min-width:0}
figcaption{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 12px;font-size:14px;margin-bottom:6px}figcaption b{font-weight:600;overflow-wrap:anywhere}figcaption span,.axis,.ends{color:var(--soft);font-size:12px;font-variant-numeric:tabular-nums}
.frame{display:flex;gap:8px;height:120px}.axis{display:flex;flex-direction:column;justify-content:space-between;text-align:right;min-width:26px;line-height:1;margin:-6px 0}
.area{flex:1;position:relative;min-width:0;background:linear-gradient(var(--rule),var(--rule)) 0 0/100% 1px no-repeat,linear-gradient(var(--rule),var(--rule)) 0 50%/100% 1px no-repeat,linear-gradient(var(--soft),var(--soft)) 0 100%/100% 1px no-repeat}
.area svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}.line{fill:none;stroke:var(--s1);stroke-width:2;vector-effect:non-scaling-stroke;stroke-linejoin:round}.wash{fill:var(--s1);opacity:.1}
.area u{position:absolute;top:0;bottom:0;width:1px;background:var(--soft);pointer-events:none}.area u::after{content:"";position:absolute;left:-4px;top:var(--y);width:9px;height:9px;margin-top:-4px;border-radius:50%;background:var(--s1);box-shadow:0 0 0 2px var(--card)}
.ends{display:flex;justify-content:space-between;padding-left:34px;margin-top:6px}
.scroll{overflow-x:auto;margin-top:8px}table{border-collapse:collapse;width:100%;font-size:13.5px;white-space:nowrap}th,td{padding:6px 10px;border-bottom:1px solid var(--rule);text-align:left;font-weight:400}thead th{color:var(--soft);font-size:12.5px}thead th:nth-child(n+3),.n{text-align:right;font-variant-numeric:tabular-nums}tbody th{font-weight:600}
#tip{position:fixed;z-index:9;pointer-events:none;white-space:pre;background:var(--ink);color:var(--card);font-size:12.5px;line-height:1.5;padding:6px 10px;border-radius:7px}
@media print{body{background:#fff}main{padding:0;max-width:none}section,.tiles>div,img,.plot{break-inside:avoid}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;

/** なぞった所の値を出す */
const script = (): string => `
const tip=document.getElementById("tip");
const say=(e,s)=>{tip.hidden=false;tip.textContent=s;const r=tip.getBoundingClientRect();tip.style.left=Math.max(4,Math.min(e.clientX+14,innerWidth-r.width-4))+"px";tip.style.top=(e.clientY-r.height-12<4?e.clientY+18:e.clientY-r.height-12)+"px"};
for(const x of document.querySelectorAll("[data-tip]")){x.onpointermove=e=>say(e,x.dataset.tip);x.onpointerleave=()=>tip.hidden=true}
for(const a of document.querySelectorAll("[data-line]")){const d=JSON.parse(a.dataset.line),u=document.createElement("u");u.hidden=true;u.style.display="none";a.append(u);
a.onpointermove=e=>{const r=a.getBoundingClientRect(),f=(e.clientX-r.left)/r.width;let k=0;d.x.forEach((x,i)=>{if(Math.abs(x-f)<Math.abs(d.x[k]-f))k=i});
u.style.display="";u.style.left=d.x[k]*100+"%";u.style.setProperty("--y",(1-d.y[k]/d.top)*100+"%");say(e,${t("{0} hours").split("{0}").map(x => JSON.stringify(x)).join("+d.h[k]+")}+"\\n"+d.y[k].toLocaleString("${place()}")+" "+d.unit)};
a.onpointerleave=()=>{tip.hidden=true;u.style.display="none"}}
`;
