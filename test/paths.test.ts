// ファイルの場所: URI の道（/C:/…）と、OS が開ける道の行き来
import assert from "node:assert/strict";
import { test } from "node:test";
import { JFile } from "../src/jaamsim/internal.ts";

test("Windows の場所は、先頭の / を取ってから開く", () => {
	const uri = JFile.toURI("C:\\Users\\試験 者\\行.cfg", false);
	assert.equal(uri.getPath(), "/C:/Users/試験 者/行.cfg");
	assert.equal(JFile.osPath(uri.getPath() as string, true), "C:/Users/試験 者/行.cfg");
});
test("ほかの OS の場所は、そのまま", () => {
	assert.equal(JFile.osPath("/home/a/行.cfg", false), "/home/a/行.cfg");
	assert.equal(JFile.osPath("/C:/本当にこの名前の場所", false), "/C:/本当にこの名前の場所");
	assert.equal(JFile.osPath("/srv/共有/行.cfg", true), "/srv/共有/行.cfg");
});
