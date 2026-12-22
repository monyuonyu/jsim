/*
 * JaamSim Discrete Event Simulation
 * Copyright (C) 2002-2011 Ausenco Engineering Canada Inc.
 * Copyright (C) 2016-2023 JaamSim Software Inc.
 * TypeScript への移植 (C) 2026 shota
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * 事象の管理（Java 版 com.jaamsim.events.EventManager を移したもの）。
 *
 * Java 版はスレッドで「待つ」処理（waitTicks・waitUntil）にも対応しているが、部品の側は使っていない
 * （すべて scheduleTicks などの予約で書かれている）。そこでスレッドは持たず、
 * - startProcess・interruptEvent は、その場で process() を呼ぶ（Java 版も、呼んだ側は終わるまで待つ）
 * - 事象の順番は Java 版と同じ: 時刻 → 優先度（小さい方が先）→ 同じなら FIFO は後ろへ・LIFO は前へ
 * - 条件つきの事象（scheduleUntil）は、時刻を進める直前にまとめて調べる
 * 実時間での再生は、呼ぶ側が run() に渡す目標の時刻を少しずつ進めて行う。
 */

export abstract class ProcessTarget {
	abstract getDescription(): string;
	abstract process(): void;
	toString(): string {
		return this.getDescription();
	}
}

export interface Conditional {
	evaluate(): boolean;
}

/** 予約した事象を後から取り消したり、前倒ししたりするための札 */
export class EventHandle {
	/** @internal */
	event: BaseEvent | null = null;

	isScheduled(): boolean {
		return this.event !== null;
	}

	toString(): string {
		return String(this.isScheduled());
	}
}

abstract class BaseEvent {
	target: ProcessTarget | null = null;
	handle: EventHandle | null = null;
}

class Event extends BaseEvent {
	/** 待ち行列（ヒープ）の中の位置。入っていなければ -1 */
	pos = -1;
	constructor(readonly tick: number, readonly priority: number, readonly seq: number) {
		super();
	}
}

class ConditionalEvent extends BaseEvent {
	constructor(readonly cond: Conditional, target: ProcessTarget, handle: EventHandle | null) {
		super();
		this.target = target;
		this.handle = handle;
	}
}

/** a を b より先に実行するか。時刻 → 優先度（小さい方が先）→ 並び番号 */
function before(a: Event, b: Event): boolean {
	if (a.tick !== b.tick) return a.tick < b.tick;
	if (a.priority !== b.priority) return a.priority < b.priority;
	return a.seq < b.seq;
}

/**
 * 事象の待ち行列。事象が自分の位置を覚えている 4 分木のヒープ。
 *
 * Java 版は「時刻と優先度が同じ事象の束」を赤黒木に並べる。ここでは束を作らず、事象に並び番号を付けて同じ順番にする:
 * 後ろに並ぶもの（FIFO）には増えていく正の番号、前に割り込むもの（LIFO）には減っていく負の番号。
 * 入れる・取り出す・途中で取り消すのどれも、同じ時刻に事象がいくつ重なっていても O(log n)。
 */
class EventQueue {
	private readonly h: Event[] = [];
	private count = 0;

	get size(): number { return this.h.length; }
	peek(): Event | null { return this.h.length > 0 ? this.h[0] : null; }
	events(): readonly Event[] { return this.h; }

	add(tick: number, priority: number, fifo: boolean): Event {
		const n = ++this.count;
		const e = new Event(tick, priority, fifo ? n : -n);
		this.h.push(e);
		this.up(e, this.h.length - 1);
		return e;
	}

	remove(e: Event): void {
		const h = this.h, i = e.pos;
		if (i < 0 || h[i] !== e)
			throw new ProcessError("Tried to remove an event that could not be found");
		e.pos = -1;
		const last = h.pop()!;
		if (last === e) return;
		if (i > 0 && before(last, h[(i - 1) >> 2])) this.up(last, i);
		else this.down(last, i);
	}

	reset(): void {
		for (const e of this.h) e.pos = -1;
		this.h.length = 0;
		this.count = 0;
	}

	private up(e: Event, i: number): void {
		const h = this.h;
		while (i > 0) {
			const p = (i - 1) >> 2, q = h[p];
			if (!before(e, q)) break;
			h[i] = q;
			q.pos = i;
			i = p;
		}
		h[i] = e;
		e.pos = i;
	}

	private down(e: Event, i: number): void {
		const h = this.h, n = h.length;
		for (;;) {
			let c = 4 * i + 1;
			if (c >= n) break;
			let m = h[c];
			const end = c + 4 < n ? c + 4 : n;
			for (let k = c + 1; k < end; k++) {
				const x = h[k];
				if (before(x, m)) { m = x; c = k; }
			}
			if (!before(m, e)) break;
			h[i] = m;
			m.pos = i;
			i = c;
		}
		h[i] = e;
		e.pos = i;
	}
}

export class ProcessError extends Error {}

/** 事象の記録を受け取る相手（Java 版 EventTraceListener。事象の記録・照合に使う） */
export interface EventTraceListener {
	traceEvent(tick: number, priority: number, t: ProcessTarget): void;
	traceWait(tick: number, priority: number, t: ProcessTarget): void;
	traceSchedProcess(tick: number, priority: number, t: ProcessTarget): void;
	traceProcessStart(t: ProcessTarget): void;
	traceProcessEnd(): void;
	traceInterrupt(tick: number, priority: number, t: ProcessTarget): void;
	traceKill(tick: number, priority: number, t: ProcessTarget): void;
	traceWaitUntil(): void;
	traceSchedUntil(t: ProcessTarget): void;
	traceConditionalEval(t: ProcessTarget): void;
	traceConditionalEvalEnded(wakeup: boolean, t: ProcessTarget): void;
}

/** 時刻の進み・誤りを受け取る相手（Java 版 EventTimeListener） */
export interface EventTimeListener {
	tickUpdate(tick: number): void;
	timeRunning(): void;
	handleError(t: unknown): void;
}

const noopListener: EventTimeListener = {
	tickUpdate() {},
	timeRunning() {},
	handleError() {},
};

/** 内部の時刻の上限（Java 版の Long.MAX_VALUE の代わり。2^53 - 1） */
export const MAX_TICK = Number.MAX_SAFE_INTEGER;

let currentManager: EventManager | null = null;
let scheduleDisabled = false;

export class EventManager {
	private readonly queue = new EventQueue();
	private readonly condEvents: ConditionalEvent[] = [];

	private currentTick = 0;
	private nextTick = 0;
	private targetTick = MAX_TICK;
	private executeEvents = false;
	private running = false;
	private oneEvent = false;
	private oneSimTime = false;

	private ticksPerSecond = 0;
	private secsPerTick = 0;

	private timelistener: EventTimeListener = noopListener;
	private trcListener: EventTraceListener | null = null;

	constructor(readonly name: string) {
		this.setTickLength(1e-6);
	}

	setTimeListener(l: EventTimeListener | null): void {
		this.timelistener = l ?? noopListener;
	}

	setTraceListener(l: EventTraceListener | null): void {
		this.trcListener = l;
	}

	/** 記録の呼び出しの間は、予約を禁じる（Java 版の disableSchedule / enableSchedule） */
	private trace(fn: (l: EventTraceListener) => void): void {
		const l = this.trcListener;
		if (l === null)
			return;
		scheduleDisabled = true;
		try {
			fn(l);
		}
		finally {
			scheduleDisabled = false;
		}
	}

	clear(): void {
		this.currentTick = 0;
		this.nextTick = 0;
		this.oneEvent = false;
		this.oneSimTime = false;
		this.targetTick = MAX_TICK;
		this.trcListener = null;
		for (const e of this.queue.events()) {
			if (e.handle !== null) {
				e.handle.event = null;
				e.handle = null;
			}
		}
		this.queue.reset();
		for (const c of this.condEvents) {
			if (c.handle !== null)
				c.handle.event = null;
		}
		this.condEvents.length = 0;
	}

	// ---- 実行 ----

	/**
	 * 目標の時刻（tick）まで事象を実行する。事象が無くなるか、目標に着くか、pause() で止まる。
	 * Java 版 resumeTicks + execute の、スレッドを除いたもの。
	 */
	resumeTicks(targetTicks: number, doOneEvent = false, doOneTime = false): void {
		if (doOneEvent)
			this.oneEvent = true;
		if (doOneTime)
			this.oneSimTime = true;
		if (this.currentTick < targetTicks)
			this.targetTick = targetTicks;
		else
			this.targetTick = MAX_TICK;
		this.executeEvents = true;
		this.execute();
	}

	resumeSeconds(simTime: number, doOneEvent = false, doOneTime = false): void {
		this.resumeTicks(this.secondsToNearestTick(simTime), doOneEvent, doOneTime);
	}

	pause(): void {
		this.executeEvents = false;
	}

	isRunning(): boolean {
		return this.running;
	}

	private execute(): void {
		const prev = currentManager;
		currentManager = this;
		this.running = true;
		this.timelistener.timeRunning();
		try {
			for (;;) {
				const next = this.queue.peek();
				if (next === null || this.currentTick >= this.targetTick)
					this.executeEvents = false;

				if (!this.executeEvents)
					break;

				// 次の事象が今の時刻なら実行する
				if (next!.tick === this.currentTick) {
					const nextTarget = next!.target!;
					if (this.trcListener !== null)
						this.trace(l => l.traceEvent(next!.tick, next!.priority, nextTarget));
					this.removeEvent(next!);
					if (this.oneEvent) {
						this.oneEvent = false;
						this.executeEvents = false;
					}
					if (!this.executeTarget(nextTarget))
						break;
					continue;
				}

				// 時刻を進める前に、条件つきの事象を調べる
				if (next!.tick > this.nextTick) {
					if (this.condEvents.length > 0) {
						this.evaluateConditions();
						if (!this.executeEvents)
							continue;
					}
					this.nextTick = this.queue.peek()!.tick;
					if (this.nextTick === this.currentTick)
						continue;
					if (this.oneSimTime) {
						this.executeEvents = false;
						this.oneSimTime = false;
						continue;
					}
				}

				// 次の事象の時刻へ進める
				if (this.targetTick < this.nextTick)
					this.currentTick = this.targetTick;
				else
					this.currentTick = this.nextTick;
				this.timelistener.tickUpdate(this.currentTick);
			}
		}
		finally {
			this.running = false;
			currentManager = prev;
		}
		this.timelistener.timeRunning();
	}

	/** 処理を実行する。誤りが起きたら止めて false を返す */
	private executeTarget(t: ProcessTarget): boolean {
		try {
			t.process();
			if (this.trcListener !== null)
				this.trace(l => l.traceProcessEnd());
			return true;
		}
		catch (e) {
			this.executeEvents = false;
			this.timelistener.handleError(e);
			return false;
		}
	}

	private evaluateConditions(): void {
		scheduleDisabled = true;
		try {
			for (let i = 0; i < this.condEvents.length;) {
				const c = this.condEvents[i];
				this.trcListener?.traceConditionalEval(c.target!);
				const bool = c.cond.evaluate();
				this.trcListener?.traceConditionalEvalEnded(bool, c.target!);
				if (bool) {
					this.condEvents.splice(i, 1);
					const evt = this.queue.add(this.currentTick, 0, true);
					evt.target = c.target;
					evt.handle = c.handle;
					if (evt.handle !== null)
						evt.handle.event = evt;
					continue;
				}
				i++;
			}
		}
		catch (e) {
			this.executeEvents = false;
			this.timelistener.handleError(e);
		}
		finally {
			scheduleDisabled = false;
		}
	}

	private removeEvent(evt: Event): void {
		this.queue.remove(evt);
		evt.target = null;
		if (evt.handle !== null) {
			evt.handle.event = null;
			evt.handle = null;
		}
	}

	// ---- 予約（Java 版の static 関数と同じく、実行中の EventManager に対して行う） ----

	static current(): EventManager {
		if (currentManager === null)
			throw new ProcessError("Non-process thread called Process.current()");
		return currentManager;
	}

	static hasCurrent(): boolean {
		return currentManager !== null;
	}

	static canSchedule(): boolean {
		return currentManager !== null && !scheduleDisabled;
	}

	static simTicks(): number {
		return EventManager.current().currentTick;
	}

	static simSeconds(): number {
		return EventManager.current().getSeconds();
	}

	static scheduleTicks(waitLength: number, eventPriority: number, fifo: boolean,
	                     t: ProcessTarget, handle: EventHandle | null): void {
		EventManager.current()._scheduleTicks(waitLength, eventPriority, fifo, t, handle);
	}

	static scheduleSeconds(secs: number, eventPriority: number, fifo: boolean,
	                       t: ProcessTarget, handle: EventHandle | null): void {
		const evt = EventManager.current();
		evt._scheduleTicks(evt.secondsToNearestTick(secs), eventPriority, fifo, t, handle);
	}

	static scheduleUntil(t: ProcessTarget, cond: Conditional, handle: EventHandle | null): void {
		EventManager.current()._schedUntil(t, cond, handle);
	}

	/** 処理をその場で実行する（Java 版は別のスレッドで始め、終わるまで待つ） */
	static startProcess(t: ProcessTarget): void {
		const em = EventManager.current();
		em.assertCanSchedule();
		if (em.trcListener !== null) em.trace(l => l.traceProcessStart(t));
		t.process();
		if (em.trcListener !== null) em.trace(l => l.traceProcessEnd());
	}

	/** 予約した事象を、実行せずに取り消す */
	static killEvent(handle: EventHandle | null): void {
		const em = EventManager.current();
		em.assertCanSchedule();
		if (handle === null || handle.event === null)
			return;
		em.traceHandle(handle, (l, tick, prio, t) => l.traceKill(tick, prio, t));
		em.getTargetFromHandle(handle);
	}

	/** 予約した事象を取り消して、その場で実行する */
	static interruptEvent(handle: EventHandle | null): void {
		const em = EventManager.current();
		em.assertCanSchedule();
		if (handle === null || handle.event === null)
			return;
		em.traceHandle(handle, (l, tick, prio, t) => l.traceInterrupt(tick, prio, t));
		em.getTargetFromHandle(handle).process();
		em.trace(l => l.traceProcessEnd());
	}

	/** 札の事象の時刻と優先度を記録に渡す（条件つきの事象は -1, -1。Java 版 trcKill・trcInterrupt） */
	private traceHandle(handle: EventHandle,
	                    fn: (l: EventTraceListener, tick: number, prio: number, t: ProcessTarget) => void): void {
		const ev = handle.event!;
		if (ev instanceof Event)
			this.trace(l => fn(l, ev.tick, ev.priority, ev.target!));
		else
			this.trace(l => fn(l, -1, -1, ev.target!));
	}

	/** 実行中でないときに外から予約する（Java 版 scheduleProcessExternal） */
	scheduleProcessExternal(waitLength: number, eventPriority: number, fifo: boolean,
	                        t: ProcessTarget, handle: EventHandle | null): void {
		const schedTick = this.calculateEventTime(waitLength);
		this.addEvent(schedTick, eventPriority, fifo, t, handle);
		const next = this.queue.peek()!;
		if (this.nextTick > next.tick)
			this.nextTick = next.tick;
	}

	private _scheduleTicks(waitLength: number, eventPriority: number, fifo: boolean,
	                       t: ProcessTarget, handle: EventHandle | null): void {
		this.assertCanSchedule();
		const schedTick = this.calculateEventTime(waitLength);
		// Java 版は、札の検査の後・事象を束に入れる前に記録する
		if (handle !== null && handle.isScheduled())
			throw new ProcessError("Tried to schedule using an EventHandle already in use");
		if (this.trcListener !== null)
			this.trace(l => l.traceSchedProcess(schedTick, eventPriority, t));
		this.addEvent(schedTick, eventPriority, fifo, t, handle);
	}

	private addEvent(schedTick: number, eventPriority: number, fifo: boolean,
	                 t: ProcessTarget, handle: EventHandle | null): void {
		if (handle !== null && handle.isScheduled())
			throw new ProcessError("Tried to schedule using an EventHandle already in use");
		const evt = this.queue.add(schedTick, eventPriority, fifo);
		evt.target = t;
		evt.handle = handle;
		if (handle !== null)
			handle.event = evt;
	}

	private _schedUntil(t: ProcessTarget, cond: Conditional, handle: EventHandle | null): void {
		this.assertCanSchedule();
		const evt = new ConditionalEvent(cond, t, handle);
		if (handle !== null) {
			if (handle.isScheduled())
				throw new ProcessError("Tried to scheduleUntil using a handle already in use");
			handle.event = evt;
		}
		this.condEvents.push(evt);
		this.trace(l => l.traceSchedUntil(t));
	}

	private getTargetFromHandle(handle: EventHandle): ProcessTarget {
		const base = handle.event!;
		const t = base.target!;
		handle.event = null;
		base.handle = null;
		if (base instanceof Event) {
			this.removeEvent(base);
		}
		else {
			const i = this.condEvents.indexOf(base as ConditionalEvent);
			if (i >= 0)
				this.condEvents.splice(i, 1);
		}
		return t;
	}

	private calculateEventTime(waitLength: number): number {
		if (waitLength < 0)
			throw new ProcessError("Negative duration wait is invalid, waitLength = " + waitLength);
		const t = this.currentTick + waitLength;
		return t > MAX_TICK ? MAX_TICK : t;
	}

	private assertCanSchedule(): void {
		if (scheduleDisabled)
			throw new ProcessError("Schedule operations are not allowed during conditional evaluation");
	}

	// ---- 時刻 ----

	getTicks(): number {
		return this.currentTick;
	}

	getSeconds(): number {
		return this.currentTick * this.secsPerTick;
	}

	setTickLength(tickLength: number): void {
		this.secsPerTick = tickLength;
		this.ticksPerSecond = Math.round(1e9 / this.secsPerTick) / 1e9;
	}

	/** 秒を、いちばん近い tick に丸める（Java 版と同じ計算） */
	secondsToNearestTick(seconds: number): number {
		// Java の Math.round(double) と JavaScript の Math.round は、.5 の扱い（正の方向へ）も同じ
		const ticks = Math.round(seconds * this.ticksPerSecond);
		return Math.max(-MAX_TICK, Math.min(MAX_TICK, ticks));
	}

	ticksToSeconds(ticks: number): number {
		// MAX_TICK は Java の Long.MAX_VALUE（「来ない」の印）の代わり。秒にするときは Java と同じ値にする
		if (ticks === MAX_TICK)
			return 9223372036854775807 * this.secsPerTick;
		return ticks * this.secsPerTick;
	}

	/** 予約されている事象の一覧（時刻・優先度・説明） */
	getEventDataList(): { ticks: number; priority: number; description: string }[] {
		return [...this.queue.events()].sort((a, b) => (before(a, b) ? -1 : 1))
			.map(e => ({ ticks: e.tick, priority: e.priority, description: e.target!.getDescription() }));
	}

	toString(): string {
		return this.name;
	}
}
