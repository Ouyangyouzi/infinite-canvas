import assert from "node:assert/strict";
import test from "node:test";
import { clampVideoSeconds, videoSecondsMinimumForScript } from "../src/lib/media-size";

test("Tela-H3 最短视频时长为 1 秒，其他模型保持 4 秒", () => {
    assert.equal(videoSecondsMinimumForScript("tela-h3:video"), 1);
    assert.equal(videoSecondsMinimumForScript("other:video"), 4);
    assert.equal(clampVideoSeconds("1", 1), "1");
    assert.equal(clampVideoSeconds("1"), "4");
    assert.equal(clampVideoSeconds("61", 1), "60");
});
